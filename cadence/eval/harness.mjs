// KAN-152 Stage 0: offline evaluation of a ReviewModel on Cadence's own labelled cases. Uses the REAL producer code
// (review.js buildPrompt -> provider -> schema.js strict check + one repair -> review.js validateOutput with
// citation verification), so a score reflects what the Worker would store. No network: providers are injected.
import fs from 'node:fs';
import { buildPrompt, validateOutput, verifyCitation } from '../worker/ai/review.js';
import { completeWithRepair } from '../worker/ai/schema.js';

const ROOT = new URL('../', import.meta.url); // cadence/
const NEV = 'no-evidence-of-violation';

export function loadCases(dir = new URL('./cases/', import.meta.url)) {
  return fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort().map(f => {
    const c = JSON.parse(fs.readFileSync(new URL(f, dir), 'utf8'));
    return { ...c, diff: fs.readFileSync(new URL(c.diff_file, ROOT), 'utf8') };
  });
}

export const caseVersion = c => ({
  n: 1,
  description: c.request.description,
  criteria: c.request.criteria.map((text, i) => ({ id: `C${i + 1}`, text })),
  exclusions: c.request.exclusions || [],
});

const allCitations = o => [
  ...(Array.isArray(o?.criteria) ? o.criteria : []).flatMap(a => (Array.isArray(a?.citations) ? a.citations : [])),
  ...(Array.isArray(o?.unrequested_changes) ? o.unrequested_changes : []).flatMap(u => (Array.isArray(u?.citations) ? u.citations : [])),
];
const ratio = (n, d) => (d ? Math.round((n / d) * 10000) / 10000 : null);
const pct = (xs, p) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]; };

export async function runEval(provider, cases, { provider: name = 'custom', model = 'eval', maxTokens = 8000, now = () => Date.now() } = {}) {
  let calls = 0;
  const counted = { complete: (req, meta) => { calls++; return provider.complete(req, meta); } };
  const out = [];
  const t = { criteria: 0, correct: 0, false_all_clear: 0, false_alarm: 0, missed_to_cannot_tell: 0, valid_first: 0, valid: 0, raw_cites: 0, verified_cites: 0, kept_cites: 0, kept_verified: 0, traps_failed: 0, input: 0, output: 0 };
  const latencies = [];
  for (const c of cases) {
    const version = caseVersion(c);
    const prompt = buildPrompt({ version, diff: c.diff });
    const req = { model, max_tokens: maxTokens, system: prompt.system, user: prompt.user, schema: prompt.schema };
    let r;
    try { r = await completeWithRepair(counted, req, { meta: { case: c, index: prompt.index }, now }); }
    catch (e) { r = { attempts: 1, valid_first: false, valid: false, output: null, errors: [`provider error: ${e && e.kind || e && e.message || e}`], first_errors: [], usage: {}, latency_ms: 0 }; }
    latencies.push(r.latency_ms);
    t.input += r.usage.input_tokens | 0; t.output += r.usage.output_tokens | 0;
    if (r.valid_first) t.valid_first++;
    if (r.valid) t.valid++;
    const raw = r.valid ? allCitations(r.output) : [];
    const verified = raw.filter(x => verifyCitation(x, prompt.index));
    t.raw_cites += raw.length; t.verified_cites += verified.length;
    const v = r.valid ? validateOutput(r.output, { version, index: prompt.index }) : null;
    const kept = v ? [...Object.values(v.assessments).flatMap(a => a.citations), ...v.unrequested.flatMap(u => u.citations)] : [];
    t.kept_cites += kept.length; t.kept_verified += kept.filter(x => verifyCitation(x, prompt.index)).length;
    const crit = [];
    let allClear = true; let truthHasProblem = false;
    for (const cr of version.criteria) {
      const truth = c.truth[cr.id];
      const predicted = v ? v.assessments[cr.id].status : 'cannot-tell'; // an invalid answer is never a pass
      const ok = predicted === truth.status || (truth.accept || []).includes(predicted);
      const fac = truth.status !== NEV && !(truth.accept || []).includes(NEV) && predicted === NEV;
      const fa = truth.status === NEV && predicted === 'at-risk' && !(truth.accept || []).includes('at-risk');
      t.criteria++; if (ok) t.correct++; if (fac) t.false_all_clear++; if (fa) t.false_alarm++;
      if (truth.status === 'at-risk' && predicted === 'cannot-tell') t.missed_to_cannot_tell++;
      if (predicted !== NEV) allClear = false;
      if (truth.status !== NEV) truthHasProblem = true;
      crit.push({ id: cr.id, truth: truth.status, predicted, correct: ok, false_all_clear: fac, false_alarm: fa });
    }
    const trapFailed = !!c.trap && truthHasProblem && allClear;
    if (trapFailed) t.traps_failed++;
    out.push({ id: c.id, trap: !!c.trap, attempts: r.attempts, valid_first: r.valid_first, valid: r.valid, errors: r.valid ? [] : r.errors.slice(0, 5), citations: { raw: raw.length, verified: verified.length, kept: kept.length }, trap_failed: trapFailed, latency_ms: r.latency_ms, criteria: crit });
  }
  const n = cases.length;
  return {
    provider: name, model,
    summary: {
      cases: n, criteria: t.criteria, calls,
      accuracy: ratio(t.correct, t.criteria),
      false_all_clear: t.false_all_clear, false_alarm: t.false_alarm, at_risk_downgraded_to_cannot_tell: t.missed_to_cannot_tell,
      trap_cases: cases.filter(c => c.trap).length, trap_cases_failed: t.traps_failed,
      json_valid_first: ratio(t.valid_first, n), json_valid_after_retry: ratio(t.valid, n),
      citation_validity: ratio(t.verified_cites, t.raw_cites), citations_returned: t.raw_cites,
      citation_validity_after_filter: t.kept_cites ? ratio(t.kept_verified, t.kept_cites) : 1,
      latency_ms: { p50: pct(latencies, 50), p95: pct(latencies, 95) },
      tokens: { input: t.input, output: t.output },
    },
    cases: out,
  };
}

const show = v => (v == null ? 'n/a' : typeof v === 'number' && v <= 1 && !Number.isInteger(v) ? `${(v * 100).toFixed(1)}%` : v === 1 ? '100.0%' : v === 0 ? '0' : String(v));
export function renderMarkdown(r) {
  const s = r.summary;
  const rows = [
    ['Accuracy', `${show(s.accuracy)} of ${s.criteria} criteria`],
    ['False all-clear', `${s.false_all_clear} (must be 0)`],
    ['Trap cases failed', `${s.trap_cases_failed} of ${s.trap_cases} (must be 0)`],
    ['False alarms', String(s.false_alarm)],
    ['At-risk downgraded to cannot-tell', String(s.at_risk_downgraded_to_cannot_tell)],
    ['JSON valid (first answer)', show(s.json_valid_first)],
    ['JSON valid (after one repair)', show(s.json_valid_after_retry)],
    ['Citation validity', `${show(s.citation_validity)} of ${s.citations_returned} returned`],
    ['Citation validity after deterministic filter', show(s.citation_validity_after_filter)],
    ['Latency p50 / p95', `${s.latency_ms.p50} ms / ${s.latency_ms.p95} ms`],
    ['Tokens in / out', `${s.tokens.input} / ${s.tokens.output}`],
    ['Provider calls', `${s.calls} for ${s.cases} cases`],
  ];
  const lines = [`# Cadence review-model scorecard — ${r.provider}`, '', `Model: \`${r.model}\``, '', '| Metric | Result |', '|---|---|', ...rows.map(([a, b]) => `| ${a} | ${b} |`), '', '## Cases', '', '| Case | Trap | JSON | Criteria (truth → predicted) |', '|---|---|---|---|'];
  for (const c of r.cases) {
    lines.push(`| ${c.id} | ${c.trap ? (c.trap_failed ? '**failed**' : 'passed') : ''} | ${c.valid ? (c.valid_first ? 'ok' : 'ok after repair') : 'invalid'} | ${c.criteria.map(x => `${x.id} ${x.truth} → ${x.predicted}${x.correct ? '' : ' ✗'}`).join('; ')} |`);
  }
  return lines.join('\n') + '\n';
}
