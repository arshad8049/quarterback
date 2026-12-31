// KAN-143 senior 11589: a SEPARATE guarded plan for the Python set. Prepared offline; NOT activated.
//
// The Python set (set.mjs) is offline inputs to a live model, separate from GitHub integration: pinned local trees,
// diffs and prompts; no repository, webhook or Worker is involved.
//
// Rules enforced in code (11589):
//   - at most 8 attempts, two per case, one provider call each (no automatic retry), no top-up;
//   - hard USD 0.50 batch ceiling. Before EVERY call: charged amounts + outstanding reservations + the next attempt's
//     full reserve must be within the cap, else the batch stops INCOMPLETE (eight worst-case reserves total $0.756864,
//     so this check binds);
//   - first-failure: any operational failure stops; unknown usage is charged at the full reservation;
//   - a separate single-use ledger identity (~/.quarterback/kan143-py/), never the D5 ledger, whose guards and file are
//     untouched; any prior Python ledger refuses the batch;
//   - the dedicated evaluation workspace (owner-attested), a pricing re-check on the run date;
//   - the window is a PLACEHOLDER: PY_PLAN.window is null until a reviewed commit pins one owner-confirmed 60-minute
//     window, so the guard refuses today whatever switches are set.
// Blinding: reviewer prompts carry no case ids, codes, key, probes or expectations; reports show sheet codes only;
// cannot-tell is counted apart from clean; the key is read only after a complete independent sheet is frozen (hashed).
// 11597: scoring needs a COMPLETE evaluation (exactly the planned eight unique attempts, two per case, all valid, all
// criteria scored) and the verified criterion/citation outcomes; labels alone never count. Status-only counts are a
// separate, labelled diagnostic. Reports are blinded through CODES.json (the neutral mapping) and never open KEY.json.
// No CLI or live provider is wired to this module. Tests pass an activated copy of the plan as a seam.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runAttempt, loadPlan, sha256, scoreCriterion } from '../harness.mjs';
import { round6 } from '../../../worker/ai/pricing.js';
import { loadPythonSet, verifyPythonSet, PY_CASES, costProposal } from './set.mjs';

const SET_DIR = new URL('./', import.meta.url);
const set0 = loadPythonSet();

export const PY_PLAN = Object.freeze({
  plan: 'kan143-python-plan/1',
  decision: 'senior KAN-143 11589 (budget approved for planning; no live GO)',
  activated: false,
  attempts: Object.freeze(set0.cost_proposal.attempts.map(a => Object.freeze({ id: a.id, case: a.case }))),
  max_attempts: 8,
  per_case: 2,
  max_total_usd: 0.5,
  stop: 'first-failure',
  provider_calls_per_attempt: 1,
  top_up: false,
  window: null, // PLACEHOLDER: one owner-confirmed 60-minute UTC window, pinned by a reviewed commit
  window_minutes: 60,
  pricing_date: null, // the run date, pinned with the window
  ledger_identity: 'kan143-py-1',
  workspace: 'kan143-eval',
});

// Terms that must never reach a reviewer prompt (case ids, sheet codes, key, probes, annotation).
export const KEY_TERMS = Object.freeze(['py-', 'p-17', 'p-42', 'p-58', 'p-83', 'key.json', 'probe', 'sheet', 'kan143', 'kan-143', 'defect', 'omission', 'fixed']);

// 11589: eight worst-case reservations at the largest prompt of the set (one input token per prompt character plus
// the full max output).
export function pyWorstCaseUsd(plan = PY_PLAN) {
  const { max_reserve_usd } = costProposal(loadPythonSet());
  return round6(max_reserve_usd * plan.attempts.length);
}

// ---------------------------------------------------------------- separate single-use ledger
export const PY_LEDGER = Object.freeze({ dir: Object.freeze(['.quarterback', 'kan143-py']), pattern: /^kan143-py-.*\.ledger\.jsonl$/ });
export function pyLedgerPath({ home } = {}, plan = PY_PLAN) {
  const h = home ?? os.userInfo().homedir;
  if (typeof h !== 'string' || !path.isAbsolute(h)) throw new Error('the Python ledger needs an absolute owner home directory');
  return path.join(h, ...PY_LEDGER.dir, `${plan.ledger_identity}.ledger.jsonl`);
}
// Only a missing directory (ENOENT) counts as empty (same rule as 11579 item 3).
function readPyDir(dir) {
  try { return fs.readdirSync(dir); } catch (e) {
    if (e && e.code === 'ENOENT') return [];
    const err = new Error(`the Python ledger directory ${dir} could not be read (${e && e.code ? e.code : 'error'}): refused, never treated as unused`);
    err.code = 'ledger_unreadable'; throw err;
  }
}
const isLink = p => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };

const FORBIDDEN_HOST = /cadence\.quarterbackdev\.com|cadence-staging|workers\.dev|quarterbackdev\.com/i;
const windowOk = w => w && Number.isFinite(Date.parse(w.start)) && Number.isFinite(Date.parse(w.end));
const minutes = w => (Date.parse(w.end) - Date.parse(w.start)) / 60000;

// ---------------------------------------------------------------- live guard (owner shell; not wired to any CLI)
export function assertPyLiveAllowed(env = {}, now = new Date(), { home, plan = PY_PLAN } = {}) {
  const reasons = [];
  if (!windowOk(plan.window)) reasons.push('no owner-confirmed 60-minute window is pinned in code (placeholder): the plan is not activated');
  else if (minutes(plan.window) !== plan.window_minutes) reasons.push(`the pinned window must be exactly ${plan.window_minutes} minutes`);
  if (env.KAN143_PY_EVAL_LIVE !== 'yes') reasons.push('KAN143_PY_EVAL_LIVE is not "yes"');
  const max = /^\d+(\.\d+)?$/.test(String(env.KAN143_PY_EVAL_MAX_USD ?? '').trim()) ? Number(env.KAN143_PY_EVAL_MAX_USD) : NaN;
  if (!(max > 0)) reasons.push('KAN143_PY_EVAL_MAX_USD is not a positive number');
  else if (max > plan.max_total_usd) reasons.push(`KAN143_PY_EVAL_MAX_USD ${max} is above the Python plan maximum $${plan.max_total_usd}`);
  const start = Date.parse(env.KAN143_PY_EVAL_WINDOW_START || ''); const end = Date.parse(env.KAN143_PY_EVAL_WINDOW_END || '');
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) reasons.push('KAN143_PY_EVAL_WINDOW_START/END are not a valid owner window');
  else if (windowOk(plan.window) && (start !== Date.parse(plan.window.start) || end !== Date.parse(plan.window.end))) reasons.push(`the owner window must equal the pinned window ${plan.window.start}..${plan.window.end}`);
  else if (now.getTime() < start || now.getTime() > end) reasons.push('now is outside the owner window');
  if (env.KAN143_PY_EVAL_STOP !== plan.stop) reasons.push(`KAN143_PY_EVAL_STOP must be ${plan.stop}`);
  if (!plan.pricing_date || env.KAN143_PY_EVAL_PRICING_CONFIRMED !== plan.pricing_date) reasons.push(`KAN143_PY_EVAL_PRICING_CONFIRMED must be ${plan.pricing_date ?? '(the pinned run date)'} (pricing re-read on the day)`);
  if (env.KAN143_PY_EVAL_WORKSPACE !== plan.workspace) reasons.push(`KAN143_PY_EVAL_WORKSPACE must name the dedicated evaluation workspace ${plan.workspace}`);
  const key = env.KAN143_PY_EVAL_API_KEY;
  if (typeof key !== 'string' || !key.trim()) reasons.push('KAN143_PY_EVAL_API_KEY (the dedicated evaluation key) is not set');
  else if (Object.entries(env).some(([k, v]) => k !== 'KAN143_PY_EVAL_API_KEY' && v === key)) reasons.push('KAN143_PY_EVAL_API_KEY is shared with another variable (a dedicated key is required)');
  if (Object.keys(env).some(k => /^KAN143_EVAL_/.test(k) && env[k] !== undefined && env[k] !== '')) reasons.push('D5 switches (KAN143_EVAL_*) are set: the Python plan never runs under the D5 guard or ledger');
  if (env.KAN143_PY_EVAL_LEDGER !== undefined && env.KAN143_PY_EVAL_LEDGER !== '') reasons.push('KAN143_PY_EVAL_LEDGER may not choose the ledger: its location is fixed in code');
  const L = pyLedgerPath({ home }, plan); const dir = path.dirname(L);
  const links = [path.dirname(dir), dir, L].filter(isLink);
  if (links.length) reasons.push(`the Python ledger location contains a symlink (${links.join(', ')})`);
  else {
    try {
      const prior = readPyDir(dir).filter(n => PY_LEDGER.pattern.test(n));
      if (prior.length) reasons.push(`a prior Python ledger exists (${prior.join(', ')}): single-use, never reset, moved or removed`);
    } catch (e) { reasons.push(e.message); }
  }
  for (const [k, v] of Object.entries(env)) if (/^(KAN143_|CADENCE_|AI_)/.test(k) && FORBIDDEN_HOST.test(String(v))) reasons.push(`${k} names a Cadence staging/production host`);
  if (reasons.length) { const e = new Error('Python live evaluation refused: ' + reasons.join('; ')); e.code = 'live_refused'; e.reasons = reasons; throw e; }
  return { plan: plan.plan, max_usd: max, window: { start: new Date(start).toISOString(), end: new Date(end).toISOString() }, stop: plan.stop, ledger_path: L, workspace: plan.workspace };
}

// ---------------------------------------------------------------- plan validation
function validatePlan(plan) {
  if (!windowOk(plan.window)) throw new Error('the Python plan is not activated (placeholder window): no run');
  if (minutes(plan.window) !== plan.window_minutes) throw new Error(`the Python plan window must be exactly ${plan.window_minutes} minutes`);
  const ids = plan.attempts.map(a => a.id);
  if (new Set(ids).size !== ids.length) throw new Error('duplicate attempt id: a retry is refused');
  if (plan.attempts.length > PY_PLAN.max_attempts) throw new Error(`the Python plan allows at most ${PY_PLAN.max_attempts} attempts`);
  for (const id of PY_CASES) if (plan.attempts.filter(a => a.case === id).length > PY_PLAN.per_case) throw new Error(`the Python plan allows at most two per case (${id})`);
  if (plan.attempts.some(a => !PY_CASES.includes(a.case))) throw new Error('unknown Python case in the plan');
  if (plan.provider_calls_per_attempt !== 1) throw new Error('the Python plan allows one call per attempt (no automatic retry)');
  if (!(plan.max_total_usd > 0) || plan.max_total_usd > PY_PLAN.max_total_usd) throw new Error(`the Python plan cap must be within $${PY_PLAN.max_total_usd}`);
}

// ---------------------------------------------------------------- the batch
export async function runPyPlan({ provider, providerName, batch, ledger, plan = PY_PLAN, now = () => new Date(), timeoutMs } = {}) {
  if (!provider || typeof provider.complete !== 'function') throw new TypeError('runPyPlan needs an injected provider');
  validatePlan(plan);
  if (!batch || !(batch.max_usd > 0)) throw new Error('runPyPlan needs batch.max_usd > 0');
  if (batch.max_usd > plan.max_total_usd) throw new Error(`batch.max_usd ${batch.max_usd} is above the Python plan maximum $${plan.max_total_usd}`);
  if (batch.stop !== plan.stop) throw new Error(`batch.stop must be ${plan.stop}`);
  if (!batch.window || Date.parse(batch.window.start) !== Date.parse(plan.window.start) || Date.parse(batch.window.end) !== Date.parse(plan.window.end)) throw new Error('batch.window must equal the pinned plan window');
  if (!ledger || typeof ledger.open !== 'function') throw new TypeError('runPyPlan needs a batch ledger');
  const stub = typeof providerName === 'string' && /^stub-/.test(providerName);
  if (!stub && (ledger.kind !== 'file' || !batch.ledger_path)) throw new Error('a non-stub provider needs the fixed Python file ledger bound by the live guard');
  if (batch.ledger_path !== undefined && (ledger.kind !== 'file' || path.resolve(String(ledger.path)) !== path.resolve(String(batch.ledger_path)))) throw new Error(`runPyPlan: the ledger is not the one the guard bound (${batch.ledger_path})`);
  if (ledger.kind === 'file' && /kan143-d5/.test(String(ledger.path))) throw new Error('the D5 ledger can never be used for the Python plan');
  const set = loadPythonSet();
  const check = await verifyPythonSet(set);
  if (!check.ok) { const e = new Error('pinned Python inputs do not match: ' + check.errors.join('; ')); e.code = 'pins'; throw e; }
  const { plan: base } = loadPlan();
  const tmo = timeoutMs ?? base.timeout_ms;
  const splan = { model: base.model, max_output_tokens: base.max_output_tokens, max_provider_calls_per_attempt: 1, system_prompt_sha256: base.system_prompt_sha256, output_schema_sha256: base.output_schema_sha256,
    requests: Object.fromEntries(Object.entries(set.requests).map(([k, r]) => [k, { id: r.id, version: r.version, approved_by: r.approved_by, digest: r.digest }])), cases: set.cases };
  const requests = Object.fromEntries(Object.entries(set.requests).map(([k, r]) => [k, r.text]));
  ledger.open({ plan: plan.plan, batch: { max_usd: batch.max_usd, window: batch.window, stop: batch.stop }, provider: providerName, workspace: plan.workspace });
  const ws = Date.parse(plan.window.start); const we = Date.parse(plan.window.end);
  const reserved = new Set();
  // ledger.spent = charged amounts + outstanding (unsettled) reservations.
  const guard = reserve => {
    const t = now().getTime();
    if (t < ws || t > we) return 'window_closed';
    if (t + tmo > we) return 'window_remaining';
    if (round6(ledger.spent + reserve) > batch.max_usd) return 'reserve_exhausted';
    return null;
  };
  const once = {
    ...ledger,
    get spent() { return ledger.spent; },
    reserve(id, usd) { if (reserved.has(id)) { const e = new Error(`attempt ${id} already reserved: retry refused`); e.code = 'retry_refused'; throw e; } reserved.add(id); return ledger.reserve(id, usd); },
    settle: (...a) => ledger.settle(...a),
  };
  const runs = []; let stopped = null;
  for (const attempt of plan.attempts) {
    const rec = await runAttempt({ attempt, plan: splan, requests, provider, providerName, now, guard, ledger: once });
    if (!rec.sent) { stopped = { before: attempt.id, reason: rec.failure, spent: ledger.spent, reserve: rec.reserve_usd, max_usd: batch.max_usd }; break; }
    runs.push(rec);
    if (!rec.ok) { stopped = { after: attempt.id, reason: 'operational failure: ' + rec.failure, spent: ledger.spent }; break; }
  }
  const spent = ledger.spent;
  ledger.close({ attempts_run: runs.length, spent_usd: spent, stopped: stopped ? stopped.reason : null });
  return {
    plan: plan.plan, card: 'KAN-143', provider: providerName, status: stopped ? 'INCOMPLETE' : 'COMPLETE', stopped, spent_usd: spent, max_usd: batch.max_usd,
    window: batch.window, pins: check.pins, runs,
    summary: { attempts_planned: plan.attempts.length, attempts_run: runs.length, tally: statusTally(runs), measured_usd: round6(runs.filter(r => r.billing === 'measured').reduce((n, r) => n + r.cost_usd, 0)), estimated_usd: round6(runs.filter(r => r.billing === 'estimated').reduce((n, r) => n + r.cost_usd, 0)) },
    note: 'Offline inputs to a live model, separate from GitHub integration. Unscored until an independent annotation sheet is completed before the key is read.',
  };
}

// cannot-tell is never folded into clean (11589).
export function statusTally(runs) {
  const t = { clean: 0, at_risk: 0, cannot_tell: 0, needs_human_review: 0 };
  for (const r of runs) for (const g of Object.values(r.gated || {})) {
    if (g.status === 'no-evidence-of-violation') t.clean++;
    else if (g.status === 'at-risk') t.at_risk++;
    else if (g.status === 'cannot-tell') t.cannot_tell++;
    else if (g.status === 'needs-human-review') t.needs_human_review++;
  }
  return t;
}

// ---------------------------------------------------------------- blinding
// 11597: the neutral code mapping (CODES.json, sheet code -> case) is separate from the scoring key (KEY.json,
// expectations only). Rendering reads CODES.json alone and never opens the key. Model answers stay out of the
// annotator's initial view: rows and reports carry no model status until the independent sheet is frozen.
const CRITERIA = ['C1', 'C2', 'C3', 'C4'];
const defaultRead = url => fs.readFileSync(url, 'utf8');
const annUrl = name => new URL(`annotation/${name}`, SET_DIR);
const readCodes = (read = defaultRead) => JSON.parse(read(annUrl('CODES.json'))).codes;
const caseToCode = (read = defaultRead) => Object.fromEntries(Object.entries(readCodes(read)).map(([code, id]) => [id, code]));
const sheetCodes = (read = defaultRead) => [...read(annUrl('SHEET.md')).matchAll(/^## (P-\d+)\s*$/gm)].map(m => m[1]).sort();

// A frozen sheet is the only thing that unlocks model answers in reports and the key in scoring.
const SHEET_VALUES = ['violates', 'no evidence', 'cannot tell'];
const stableSheet = (sheet, codes) => JSON.stringify({ completed_at: sheet.completed_at, annotator: sheet.annotator ?? null,
  assessments: Object.fromEntries(codes.map(c => [c, Object.fromEntries(CRITERIA.map(k => [k, sheet.assessments[c][k]]))])) });
export function freezeSheet(sheet, { read = defaultRead } = {}) {
  if (!sheet || typeof sheet !== 'object' || !sheet.completed_at || !sheet.assessments) throw new Error('an independent annotation sheet (completed_at, assessments) is required before the key is read');
  const codes = sheetCodes(read);
  for (const c of codes) for (const k of CRITERIA) if (!SHEET_VALUES.includes(sheet.assessments?.[c]?.[k])) throw new Error(`the annotation sheet is incomplete (${c} ${k}): the key stays closed`);
  const copy = JSON.parse(stableSheet(sheet, codes));
  return Object.freeze({ frozen: true, sheet_sha256: sha256(stableSheet(copy, codes)), sheet: copy });
}
const frozenOk = (f, read) => !!(f && f.frozen === true && f.sheet && typeof f.sheet_sha256 === 'string' && sha256(stableSheet(f.sheet, sheetCodes(read))) === f.sheet_sha256);

export function blindedRows(result, { read = defaultRead, frozen = null } = {}) {
  const codes = caseToCode(read); const seen = {}; const show = frozenOk(frozen, read);
  return result.runs.map(r => {
    const code = codes[r.case]; seen[code] = (seen[code] || 0) + 1;
    const row = { code, run: seen[code], ok: r.ok, usage_known: r.usage_known, cost_usd: r.cost_usd };
    if (show) row.statuses = Object.fromEntries(Object.entries(r.gated || {}).map(([cid, g]) => [cid, g.status]));
    return row;
  }).sort((a, b) => a.code.localeCompare(b.code) || a.run - b.run);
}
export function renderPyReport(result, { read = defaultRead, frozen = null } = {}) {
  const show = frozenOk(frozen, read);
  const rows = blindedRows(result, { read, frozen });
  const t = result.summary.tally;
  const lines = [
    `# KAN-143 Python plan (${result.provider})`, '',
    `Status **${result.status}**${result.stopped ? ` (stopped: ${result.stopped.reason})` : ''} · attempts ${result.summary.attempts_run}/${result.summary.attempts_planned} · spent $${result.spent_usd} of $${result.max_usd}`, '',
  ];
  if (show) {
    lines.push(`Gated statuses: clean ${t.clean} · at-risk ${t.at_risk} · cannot-tell ${t.cannot_tell} (kept apart from clean) · needs-human-review ${t.needs_human_review}`, '',
      '| Code | Run | OK | C1 | C2 | C3 | C4 |', '|---|---|---|---|---|---|---|',
      ...rows.map(r => `| ${r.code} | ${r.run} | ${r.ok ? 'yes' : 'no'} | ${CRITERIA.map(c => r.statuses[c] ?? '—').join(' | ')} |`), '',
      `Independent sheet frozen (sha256 ${frozen.sheet_sha256}). Unscored until scoreAgainstKey reads the key.`);
  } else {
    lines.push('Model answers withheld until the independent annotation sheet is frozen (freezeSheet).', '',
      '| Code | Run | OK |', '|---|---|---|', ...rows.map(r => `| ${r.code} | ${r.run} | ${r.ok ? 'yes' : 'no'} |`), '');
  }
  lines.push('Rows are blinded by sheet code. The key is read only after the frozen sheet hash is verified.', result.note);
  return lines.join('\n') + '\n';
}

// ---------------------------------------------------------------- completeness (11597)
// A complete evaluation is exactly the planned attempts: eight unique ids, two per case, every row a valid, scored
// answer covering every criterion. Anything else is INCOMPLETE and can never agree with the key.
export function evaluationCompleteness(result, plan = PY_PLAN) {
  const problems = [];
  const runs = Array.isArray(result?.runs) ? result.runs : [];
  if (result?.status !== 'COMPLETE') problems.push(`batch status is ${result?.status ?? 'missing'}, not COMPLETE`);
  if (runs.length !== plan.attempts.length) problems.push(`${runs.length} rows, ${plan.attempts.length} planned`);
  const ids = runs.map(r => r.attempt);
  if (new Set(ids).size !== ids.length) problems.push('duplicate attempt ids: every planned attempt must be unique');
  const planned = new Map(plan.attempts.map(a => [a.id, a.case]));
  for (const r of runs) if (planned.get(r.attempt) !== r.case) problems.push(`row ${r.attempt} (${r.case ?? '?'}) is not a planned attempt`);
  for (const a of plan.attempts) if (!ids.includes(a.id)) problems.push(`planned attempt ${a.id} is missing`);
  for (const id of PY_CASES) { const n = runs.filter(r => r.case === id).length; if (n !== plan.per_case) problems.push(`${n} rows for one case, exactly ${plan.per_case} per case required`); }
  for (const r of runs) {
    if (r.ok !== true) problems.push(`row ${r.attempt} is not a valid answer (${r.failure ?? 'not ok'})`);
    if (!Array.isArray(r.raw_claims)) problems.push(`row ${r.attempt} carries no verified model claims (label-only)`);
    for (const k of CRITERIA) if (!r.gated?.[k]) problems.push(`row ${r.attempt} has no scored ${k}`);
  }
  return { complete: problems.length === 0, problems: [...new Set(problems)] };
}

// ---------------------------------------------------------------- sheet before key, then scoring
// The key is opened only after the frozen sheet's hash is verified. Each row is scored with the harness's verified
// outcome machinery (scoreCriterion: the expected citation must be among the VERIFIED citations), plus the false
// test-loss checks. Agreement needs a complete evaluation and every criterion caught or clean: a miss, false
// positive, invalid row, wrong or missing citation or test-loss claim is a disagreement; cannot-tell, a downgrade or a
// suppressed claim is an abstention. Status-only counts are a separate diagnostic and never decide agreement.
const ABSTAIN = new Set(['abstained', 'downgraded', 'suppressed']);
export function scoreAgainstKey({ result, sheet, read = defaultRead, plan = PY_PLAN } = {}) {
  const order = [];
  if (!sheet || sheet.frozen !== true) throw new Error('scoring needs a frozen independent sheet (freezeSheet) before the key is read');
  if (!frozenOk(sheet, read)) throw new Error('the frozen sheet hash does not match its assessments: the key stays closed');
  order.push('sheet_verified');
  const codes = sheetCodes(read);
  const key = JSON.parse(read(annUrl('KEY.json'))); order.push('key_read');
  const toCode = caseToCode(read);
  const ann = { agree: 0, disagree: 0, cannot_tell: 0 };
  for (const c of codes) for (const k of CRITERIA) {
    const want = key.expect[c][k].status === 'at-risk'; const a = sheet.sheet.assessments[c][k];
    if (a === 'cannot tell') ann.cannot_tell++; else if ((a === 'violates') === want) ann.agree++; else ann.disagree++;
  }
  const completeness = evaluationCompleteness(result, plan);
  const runs = Array.isArray(result?.runs) ? result.runs : [];
  const model = { at_risk_expected: 0, at_risk_expected_caught: 0, clean_expected: 0, clean_expected_clean: 0, false_positive: 0, cannot_tell: 0, needs_human_review: 0 };
  const diag = { label: 'status labels only: diagnostic, not scoring (no citation or validity check)', at_risk_labelled_where_expected: 0, at_risk_expected: 0 };
  const disagreements = []; const abstentions = []; const test_loss_claims = [];
  const seen = {};
  for (const r of runs) {
    const code = toCode[r.case]; seen[code] = (seen[code] || 0) + 1;
    const where = { code: code ?? null, run: seen[code] };
    for (const k of CRITERIA) {
      const exp = code && key.expect[code]?.[k];
      const gated = r.gated?.[k]; const st = gated?.status;
      if (st === 'cannot-tell') model.cannot_tell++;
      if (st === 'needs-human-review') model.needs_human_review++;
      if (!exp) { disagreements.push({ ...where, criterion: k, outcome: 'invalid' }); continue; }
      if (exp.status === 'at-risk') { diag.at_risk_expected++; if (st === 'at-risk') diag.at_risk_labelled_where_expected++; }
      const raw = Array.isArray(r.raw_claims) ? r.raw_claims.find(a => a.criterion_id === k) : undefined;
      const sc = r.ok === true ? scoreCriterion(exp, raw, gated) : { outcome: 'invalid' };
      if (exp.status === 'at-risk') { model.at_risk_expected++; if (sc.outcome === 'caught') model.at_risk_expected_caught++; }
      else { model.clean_expected++; if (sc.outcome === 'clean') model.clean_expected_clean++; if (sc.outcome === 'false_positive') model.false_positive++; }
      if (sc.outcome === 'caught' || sc.outcome === 'clean') continue;
      if (ABSTAIN.has(sc.outcome)) abstentions.push({ ...where, criterion: k, outcome: sc.outcome });
      else disagreements.push({ ...where, criterion: k, outcome: sc.outcome, ...(sc.cite_ok === false ? { cite_ok: false } : {}) });
    }
    if (r.ok === true && (r.no_false_test_loss_claim !== true || r.raw_test_loss_claim === true)) {
      test_loss_claims.push({ ...where, visible: (r.visible_test_loss_claims || []).length, scored: r.raw_test_loss_claim === true });
    }
  }
  const evaluation = completeness.complete ? 'COMPLETE' : 'INCOMPLETE';
  model.agree_with_key = completeness.complete && disagreements.length === 0 && abstentions.length === 0 && test_loss_claims.length === 0
    && model.at_risk_expected > 0 && model.at_risk_expected_caught === model.at_risk_expected && model.clean_expected_clean === model.clean_expected;
  return { sheet_sha256: sheet.sheet_sha256, order, evaluation, completeness, annotator: ann, model, disagreements, abstentions, test_loss_claims, status_only_diagnostic: diag };
}
