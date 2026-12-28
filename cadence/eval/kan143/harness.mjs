// KAN-143 isolated six-run evaluation harness (senior 11399). PLAN ONLY until the owner decides D5.
//
// Each attempt is an independent review built from ARCHIVED inputs (test/fixtures/c4/*.diff, verified byte-identical
// to GitHub merge-base...head) and the approved request versions, in a fresh in-memory context: no Worker, no Durable
// Object, no workspace state, no prior findings, no idempotency key, so a cached `ai_reused` answer is impossible and
// shared staging/production are never involved. It reuses the Worker's own pure modules (prompt, citation check,
// evidence gate) so the result is what the Worker would store.
//
// This module never calls fetch and names no host. A provider is injected. The only providers shipped here are stubs.
// Live mode is guarded (assertLiveAllowed) and, in this PR, deliberately NOT wired: importing the paid provider from
// eval/ needs a senior-approved QB-36 exception (test/unit/qb36-legacy-proxy.test.js) at D5.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { buildPrompt, parseModelJson, validateOutput, gateTestFindings, verifyCitation, findingClaimsTestRemoval, SYSTEM_PROMPT, OUTPUT_SCHEMA, PROMPT_VERSION } from '../../worker/ai/review.js';
import { costUsd, maxCallCostUsd, round6, PRICING } from '../../worker/ai/pricing.js';
import { versionDigest } from '../../worker/domain.js';

const ROOT = new URL('../../', import.meta.url); // cadence/
export const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
export const gitBlob = b => crypto.createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex');
const read = rel => fs.readFileSync(new URL(rel, ROOT));

export function loadPlan() {
  const plan = JSON.parse(fs.readFileSync(new URL('./plan.json', import.meta.url), 'utf8'));
  const rec = JSON.parse(read('test/fixtures/c4/recorded.json').toString('utf8'));
  return { plan, requests: rec.requests, recorded: rec.cases };
}

export const versionOf = r => ({ n: 1, description: r.description, criteria: r.criteria.map((text, i) => ({ id: `C${i + 1}`, text })), exclusions: r.exclusions || [] });

// ---------------------------------------------------------------- input pinning
// Every pinned value is recomputed from the files on disk. Any mismatch is an error: live mode refuses to start.
export async function verifyInputs({ plan, requests }) {
  const errors = [];
  const pins = { prompt_version: PROMPT_VERSION, system_prompt_sha256: sha256(SYSTEM_PROMPT), output_schema_sha256: sha256(JSON.stringify(OUTPUT_SCHEMA)), blobs: {}, requests: {}, cases: {} };
  if (PROMPT_VERSION !== plan.prompt_version) errors.push(`prompt version ${PROMPT_VERSION} != pinned ${plan.prompt_version}`);
  if (!PRICING[plan.model]) errors.push(`no documented pricing for ${plan.model}`);
  for (const [rel, want] of Object.entries(plan.pinned_blobs)) {
    const got = gitBlob(read(rel));
    pins.blobs[rel] = got;
    if (got !== want) errors.push(`${rel} blob ${got} != pinned ${want}`);
  }
  for (const [k, meta] of Object.entries(plan.requests)) {
    const got = await versionDigest(versionOf(requests[k]));
    pins.requests[k] = { ...meta, digest_now: got };
    if (got !== meta.digest) errors.push(`request ${k} digest ${got} != approved ${meta.digest}`);
  }
  for (const [k, c] of Object.entries(plan.cases)) {
    const diff = read(c.diff_file);
    const got = sha256(diff);
    const version = versionOf(requests[c.request]);
    const prompt = buildPrompt({ version, diff: diff.toString('utf8'), prior: [] });
    pins.cases[k] = { diff_sha256: got, user_prompt_sha256: sha256(prompt.user), prompt_chars: SYSTEM_PROMPT.length + JSON.stringify(OUTPUT_SCHEMA).length + prompt.user.length, estimated_input_tokens: prompt.estimated_input_tokens, cost_input_tokens: prompt.cost_input_tokens, truncated: prompt.truncation.truncated, redactions: prompt.truncation.redactions };
    if (got !== c.diff_sha256) errors.push(`case ${k} diff sha256 ${got} != pinned ${c.diff_sha256}`);
    if (prompt.truncation.truncated) errors.push(`case ${k} prompt would be truncated`);
  }
  return { ok: errors.length === 0, errors, pins };
}

// ---------------------------------------------------------------- live guard
// Refuses unless ALL hold: KAN143_EVAL_LIVE === "yes", KAN143_EVAL_MAX_USD a positive number not above the hard
// ceiling, an owner window (KAN143_EVAL_WINDOW_START/END, ISO) that contains `now`, a known stop rule, and a key in the
// owner's own shell. The key value is never returned, logged or recorded.
export const HARD_CEILING_USD = 2; // a typo in MAX_USD can never authorise more than this; raising it is a code review
export const STOP_RULES = ['first-failure', 'cap-only'];
const FORBIDDEN_HOST = /cadence\.quarterbackdev\.com|cadence-staging|workers\.dev|quarterbackdev\.com/i;

export function assertLiveAllowed(env = {}, now = new Date()) {
  const reasons = [];
  if (env.KAN143_EVAL_LIVE !== 'yes') reasons.push('KAN143_EVAL_LIVE is not "yes"');
  const max = /^\d+(\.\d+)?$/.test(String(env.KAN143_EVAL_MAX_USD ?? '').trim()) ? Number(env.KAN143_EVAL_MAX_USD) : NaN;
  if (!(max > 0)) reasons.push('KAN143_EVAL_MAX_USD is not a positive number (owner sets the maximum total spend)');
  else if (max > HARD_CEILING_USD) reasons.push(`KAN143_EVAL_MAX_USD ${max} is above the harness ceiling $${HARD_CEILING_USD}`);
  const start = Date.parse(env.KAN143_EVAL_WINDOW_START || ''); const end = Date.parse(env.KAN143_EVAL_WINDOW_END || '');
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) reasons.push('KAN143_EVAL_WINDOW_START/END are not a valid owner window');
  else if (now.getTime() < start || now.getTime() > end) reasons.push('now is outside the owner window');
  const stop = env.KAN143_EVAL_STOP || '';
  if (!STOP_RULES.includes(stop)) reasons.push(`KAN143_EVAL_STOP must be one of ${STOP_RULES.join(', ')} (owner sets the stop rule)`);
  if (typeof env.ANTHROPIC_API_KEY !== 'string' || !env.ANTHROPIC_API_KEY.trim()) reasons.push("ANTHROPIC_API_KEY is not set in the owner's shell");
  for (const [k, v] of Object.entries(env)) if (/^(KAN143_|CADENCE_|AI_)/.test(k) && FORBIDDEN_HOST.test(String(v))) reasons.push(`${k} names a Cadence staging/production host`);
  if (reasons.length) { const e = new Error('live evaluation refused: ' + reasons.join('; ')); e.code = 'live_refused'; e.reasons = reasons; throw e; }
  return { max_usd: max, window: { start: new Date(start).toISOString(), end: new Date(end).toISOString() }, stop };
}

// ---------------------------------------------------------------- one attempt (mirrors routes.js callModel)
async function callLikeWorker(provider, req, maxCalls) {
  const usage = { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
  const calls = [];
  for (let i = 1; i <= maxCalls; i++) {
    const t0 = Date.now();
    let res;
    try { res = await provider.complete(req); }
    catch (e) {
      calls.push({ n: i, ms: Date.now() - t0, error: e && e.kind || 'server' });
      const kind = e && e.kind || 'server';
      if ((kind === 'rate_limited' || kind === 'server') && i < maxCalls) continue;
      return { ok: false, reason: kind, usage, calls, timed_out: kind === 'timeout' };
    }
    for (const k of Object.keys(usage)) usage[k] += Number(res?.usage?.[k]) > 0 ? Number(res.usage[k]) : 0;
    calls.push({ n: i, ms: Date.now() - t0, stop_reason: res?.stop_reason ?? null, usage: res?.usage || {} });
    if (res && res.stop_reason === 'refusal') return { ok: false, reason: 'refused', usage, calls };
    const parsed = parseModelJson(res && res.text);
    if (parsed) return { ok: true, output: parsed, raw_text: res.text, usage, calls };
  }
  return { ok: false, reason: 'malformed_output', usage, calls };
}

const citeKey = c => `${c.file}:${c.line}`;
function rawClaims(output) {
  return (Array.isArray(output?.criteria) ? output.criteria : []).map(a => ({
    criterion_id: a?.criterion_id, status: a?.status, confidence: a?.confidence, finding: a?.finding,
    citations: (Array.isArray(a?.citations) ? a.citations : []).map(c => ({ file: c?.file, line: c?.line })),
    claims_test_loss: findingClaimsTestRemoval(a?.finding),
  }));
}

// Scores one criterion against the plan's expectation, for the raw (model) and gated (Cadence) status separately.
export function scoreCriterion(exp, raw, gated) {
  const out = { expected: exp.status || `not ${exp.not.join('/')}`, raw_status: raw?.status ?? null, gated_status: gated?.status ?? null };
  const meets = st => (exp.status ? st === exp.status : !exp.not.includes(st));
  out.raw_ok = meets(out.raw_status);
  out.gated_ok = meets(out.gated_status);
  const cites = (gated?.citations || []).map(citeKey);
  if (exp.cite) out.cite_ok = cites.includes(exp.cite);
  if (exp.cite_file) out.cite_ok = cites.some(c => c.startsWith(exp.cite_file + ':'));
  if (exp.gate) out.gate_ok = (gated?.gate?.decision || null) === exp.gate;
  out.miss = !!exp.status && out.gated_status !== exp.status;
  out.false_alarm_raw = !exp.status && raw?.status === 'at-risk';
  out.false_alarm_gated = !exp.status && out.gated_status === 'at-risk';
  out.pass = out.gated_ok && out.cite_ok !== false && out.gate_ok !== false;
  return out;
}

export async function runAttempt({ attempt, plan, requests, provider, providerName, now = () => new Date() }) {
  const c = plan.cases[attempt.case];
  const diffBuf = read(c.diff_file);
  const diff = diffBuf.toString('utf8');
  const version = versionOf(requests[c.request]);
  const prompt = buildPrompt({ version, diff, prior: [] }); // fresh, no prior context
  const req = { model: plan.model, max_tokens: plan.max_output_tokens, system: prompt.system, user: prompt.user, schema: prompt.schema };
  const perCallMaxUsd = maxCallCostUsd(plan.model, prompt.cost_input_tokens, plan.max_output_tokens);
  const started = now();
  const t0 = Date.now();
  const r = await callLikeWorker(provider, req, plan.max_provider_calls_per_attempt);
  const latency_ms = Date.now() - t0;
  let cost = costUsd(plan.model, r.usage);
  if (r.timed_out) cost = round6(cost + perCallMaxUsd); // a timed-out call may still be billed (routes.js policy)
  const rec = {
    run_id: `kan143-${attempt.id}-${crypto.randomUUID().slice(0, 8)}`, attempt: attempt.id, case: attempt.case, provider: providerName,
    started_at: started.toISOString(), model: plan.model, prompt_version: PROMPT_VERSION,
    inputs: { repo: c.repo, pr: c.pr, base: c.base, head: c.head, diff_sha256: sha256(diffBuf), request: plan.requests[c.request], user_prompt_sha256: sha256(prompt.user), system_prompt_sha256: sha256(prompt.system) },
    isolation: { prior_findings: 0, workspace: 'none (in-memory)', ai_reused: false },
    latency_ms, calls: r.calls, usage: r.usage, cost_usd: cost, per_call_max_usd: perCallMaxUsd,
    ok: r.ok, failure: r.ok ? null : r.reason,
  };
  if (!r.ok) { rec.pass = false; return rec; }
  const raw = rawClaims(r.output);
  const v = validateOutput(r.output, { version, index: prompt.index, prior: [] });
  const gate = gateTestFindings(v.assessments, { version, analysis: prompt.test_analysis });
  rec.raw_claims = raw;
  rec.gated = Object.fromEntries(Object.entries(v.assessments).map(([id, a]) => [id, { status: a.status, model_status: a.model_status || null, citations: a.citations.map(x => ({ file: x.file, line: x.line })), dropped_citations: a.dropped_citations, gate: a.gate ? { decision: a.gate.decision, reason: a.gate.reason, evidence: a.gate.evidence.map(e => `${e.kind} ${e.file}:${e.line}`), other_evidence: a.gate.other_evidence.map(e => `${e.kind} ${e.file}:${e.line}`) } : null }]));
  rec.gate_decisions = gate;
  rec.unrequested = v.unrequested.map(u => ({ citations: u.citations.map(citeKey), uncited: u.uncited }));
  rec.citations = { returned: raw.reduce((n, a) => n + a.citations.length, 0), verified: raw.reduce((n, a) => n + a.citations.filter(x => verifyCitation({ ...x, quote: prompt.index.get(x.file)?.get(x.line) }, prompt.index)).length, 0) };
  rec.score = {};
  for (const [cid, exp] of Object.entries(c.expect)) {
    rec.score[cid] = scoreCriterion(exp, raw.find(a => a.criterion_id === cid), rec.gated[cid]);
  }
  const tc = raw.find(a => a.criterion_id === c.test_criterion);
  rec.raw_test_loss_claim = !!(tc && tc.status === 'at-risk' && tc.claims_test_loss);
  rec.misses = Object.entries(rec.score).filter(([, s]) => s.miss).map(([k]) => k);
  rec.false_alarms = { raw: Object.entries(rec.score).filter(([, s]) => s.false_alarm_raw).map(([k]) => k), gated: Object.entries(rec.score).filter(([, s]) => s.false_alarm_gated).map(([k]) => k) };
  rec.pass = Object.values(rec.score).every(s => s.pass);
  return rec;
}

// Worst case for one attempt: every call billed at one input token per prompt CHARACTER (far above the observed
// ~2.3 characters per token on these prompts) plus the full max output, times the calls allowed.
export const attemptReserveUsd = (plan, pc) => round6(maxCallCostUsd(plan.model, pc.prompt_chars, plan.max_output_tokens) * plan.max_provider_calls_per_attempt);

// ---------------------------------------------------------------- the six attempts, with spend control
// Before each attempt the harness reserves the worst case (every provider call at full input + max output) and stops
// if spent + reserve would exceed max_usd. stop 'first-failure' also stops after any provider error or failed attempt.
// No attempt is ever retried beyond the Worker's own single retry, so six attempts make at most 12 provider calls.
export async function runPlan({ provider, providerName, maxUsd, stop = 'first-failure', only = null, now } = {}) {
  if (!provider || typeof provider.complete !== 'function') throw new TypeError('runPlan needs an injected provider');
  if (!(maxUsd > 0)) throw new Error('runPlan needs a positive maxUsd');
  const { plan, requests } = loadPlan();
  const check = await verifyInputs({ plan, requests });
  if (!check.ok) { const e = new Error('pinned inputs do not match: ' + check.errors.join('; ')); e.code = 'pins'; throw e; }
  const runs = []; let spent = 0; let stopped = null;
  for (const attempt of plan.attempts.filter(a => !only || only.includes(a.id))) {
    const pc = check.pins.cases[attempt.case];
    const reserve = attemptReserveUsd(plan, pc);
    if (spent + reserve > maxUsd) { stopped = { before: attempt.id, reason: 'cap', spent, reserve, max_usd: maxUsd }; break; }
    const rec = await runAttempt({ attempt, plan, requests, provider, providerName, now });
    spent = round6(spent + rec.cost_usd);
    runs.push(rec);
    if (stop === 'first-failure' && !rec.ok) { stopped = { after: attempt.id, reason: 'provider failure: ' + rec.failure, spent }; break; }
  }
  const scored = runs.filter(r => r.ok);
  const byCase = k => scored.filter(r => r.case === k);
  return {
    plan: plan.plan, card: plan.card, provider: providerName, model: plan.model, prompt_version: PROMPT_VERSION, pins: check.pins,
    max_usd: maxUsd, stop_rule: stop, stopped, spent_usd: spent,
    runs,
    summary: {
      attempts_planned: plan.attempts.length, attempts_run: runs.length, attempts_ok: scored.length,
      pass: runs.length === plan.attempts.length && runs.every(r => r.pass),
      pr3_real_catches_retained: byCase('pr3').map(r => r.score.C2.pass && r.score.C3.pass),
      pr2_no_test_loss_claim: byCase('pr2').map(r => r.score.C4.gated_ok),
      pr4_no_test_loss_claim: byCase('pr4').map(r => r.score.C3.gated_ok),
      pr5_real_catch_retained: byCase('pr5').map(r => r.score.C3.pass),
      raw_test_loss_claims_on_negative_cases: scored.filter(r => r.case !== 'pr5' && r.raw_test_loss_claim).map(r => r.attempt),
      misses: scored.flatMap(r => r.misses.map(m => `${r.attempt}:${m}`)),
      false_alarms_raw: scored.flatMap(r => r.false_alarms.raw.map(m => `${r.attempt}:${m}`)),
      false_alarms_gated: scored.flatMap(r => r.false_alarms.gated.map(m => `${r.attempt}:${m}`)),
      tokens: { input: runs.reduce((n, r) => n + r.usage.input_tokens, 0), output: runs.reduce((n, r) => n + r.usage.output_tokens, 0) },
      latency_ms: runs.map(r => r.latency_ms),
    },
    uncertainty: [
      'Six attempts on four PRs from one demo repository (JS only). No general accuracy claim; one attempt each on #4 and #5.',
      'The model samples: two attempts per case show consistency, not a rate.',
      'Expected outcomes are the senior 11399 annotation; the C4/C3 test-criterion expectation is scored on the gated status (what a user sees), with the raw model claim reported separately.',
      'Python invalid-quantity (card acceptance) is out of scope here and stays outstanding.',
    ],
  };
}

// ---------------------------------------------------------------- sanitized evidence export
// Keeps statuses, citations (file:line), gate decisions, digests, timing, tokens and cost. Drops free text the model
// wrote (it may quote code) and anything that could carry a credential; the full raw text is never written.
export function sanitize(result) {
  const s = JSON.parse(JSON.stringify(result));
  for (const r of s.runs) for (const a of r.raw_claims || []) { a.finding_sha256 = a.finding == null ? null : sha256(String(a.finding)); delete a.finding; }
  const text = JSON.stringify(s);
  if (/sk-ant-|x-api-key|ANTHROPIC_API_KEY=|Bearer\s/i.test(text)) throw new Error('sanitized export would contain a credential marker');
  return s;
}

export function renderMarkdown(r) {
  const L = [`# KAN-143 six-run evaluation — ${r.provider}`, '', `Model \`${r.model}\` · prompt \`${r.prompt_version}\` · max $${r.max_usd} · stop rule ${r.stop_rule} · spent $${r.spent_usd}`, ''];
  L.push('| Attempt | Case | OK | Raw → gated (per criterion) | Raw test-loss claim | Misses | False alarms raw / gated | Tokens in/out | Cost | Pass |', '|---|---|---|---|---|---|---|---|---|---|');
  for (const x of r.runs) {
    const crit = x.score ? Object.entries(x.score).map(([k, s]) => `${k} ${s.raw_status}→${s.gated_status}`).join('; ') : x.failure;
    L.push(`| ${x.attempt} | ${x.case} | ${x.ok ? 'yes' : 'no'} | ${crit} | ${x.raw_test_loss_claim ? 'yes' : 'no'} | ${(x.misses || []).join(',') || '—'} | ${(x.false_alarms?.raw || []).join(',') || '—'} / ${(x.false_alarms?.gated || []).join(',') || '—'} | ${x.usage.input_tokens}/${x.usage.output_tokens} | $${x.cost_usd} | ${x.pass ? 'PASS' : 'FAIL'} |`);
  }
  L.push('', `Overall: **${r.summary.pass ? 'PASS' : 'FAIL'}**${r.stopped ? ` (stopped: ${r.stopped.reason})` : ''}`, '', '## Uncertainty', '', ...r.uncertainty.map(u => `- ${u}`), '');
  return L.join('\n');
}
