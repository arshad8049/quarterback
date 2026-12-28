// KAN-143 isolated six-run evaluation harness (senior 11399, corrected per senior 11417). NOT RUN against a model.
//
// Each attempt is an independent review built from ARCHIVED inputs (test/fixtures/c4/*.diff, verified byte-identical
// to GitHub merge-base...head) and the approved request versions, in a fresh in-memory context: no Worker, no Durable
// Object, no workspace state, no prior findings, no idempotency key, so a cached `ai_reused` answer is impossible and
// shared staging/production are never involved. It reuses the Worker's own pure modules (prompt, citation check,
// evidence gate) so the result is what the Worker would store.
//
// This module never calls fetch and names no host. A provider is injected. The only providers shipped here are stubs.
// Live mode is guarded (assertLiveAllowed) and NOT wired in this module: importing the paid provider needs the
// separately reviewed QB-36 exception for exactly cadence/eval/kan143/live-provider.mjs (senior 11417 finding 4).
//
// Delegated D5 (senior 11417), enforced in code below: one isolated six-attempt batch, 2026-12-30 16:00-17:00 UTC,
// USD 0.50 total including retries, no top-up, first-failure, NO automatic retry, a dedicated owner-controlled key,
// a durable single-use batch ledger, and before EVERY call: window, remaining time, worst-case reserve, pins and
// pricing. A stopped or lapsed batch never rolls over into another batch or window.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { buildPrompt, parseModelJson, validateOutput, gateTestFindings, verifyCitation, findingClaimsTestRemoval, SYSTEM_PROMPT, OUTPUT_SCHEMA, PROMPT_VERSION, AI_STATUSES, CONFIDENCE } from '../../worker/ai/review.js';
import { costUsd, maxCallCostUsd, round6, PRICING } from '../../worker/ai/pricing.js';
import { MODEL } from '../../worker/ai/config.js';
import { ProviderError } from '../../worker/ai/errors.js';
import { versionDigest } from '../../worker/domain.js';

const ROOT = new URL('../../', import.meta.url); // cadence/
export const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
export const gitBlob = b => crypto.createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex');
const read = rel => fs.readFileSync(new URL(rel, ROOT));

// ---------------------------------------------------------------- delegated D5 (senior 11417)
export const D5 = Object.freeze({
  decision: 'senior KAN-143 11417 (delegated D5)',
  window: Object.freeze({ start: '2026-12-30T16:00:00.000Z', end: '2026-12-30T17:00:00.000Z' }), // 10:00-11:00 AM Central
  date: '2026-12-30',
  max_total_usd: 0.5, // including retries; no top-up
  stop: 'first-failure',
  provider_calls_per_attempt: 1, // no automatic retry for this first batch
  attempts: 6,
  top_up: false,
  rollover: false,
});
export const STOP_RULES = [D5.stop];

export function loadPlan() {
  const plan = JSON.parse(fs.readFileSync(new URL('./plan.json', import.meta.url), 'utf8'));
  const rec = JSON.parse(read('test/fixtures/c4/recorded.json').toString('utf8'));
  return { plan, requests: rec.requests, recorded: rec.cases };
}

export const versionOf = r => ({ n: 1, description: r.description, criteria: r.criteria.map((text, i) => ({ id: `C${i + 1}`, text })), exclusions: r.exclusions || [] });
function promptFor(plan, requests, k) {
  const c = plan.cases[k];
  const version = versionOf(requests[c.request]);
  const diffBuf = read(c.diff_file);
  return { c, version, diffBuf, prompt: buildPrompt({ version, diff: diffBuf.toString('utf8'), prior: [] }) };
}
const schemaSha = s => sha256(JSON.stringify(s));
const PRICE_KEYS = ['input_per_mtok', 'output_per_mtok', 'cache_write_per_mtok', 'cache_read_per_mtok'];
const promptChars = prompt => SYSTEM_PROMPT.length + JSON.stringify(OUTPUT_SCHEMA).length + prompt.user.length;

// ---------------------------------------------------------------- input pinning (enforced, 11417 finding 3)
// Every pinned value is recomputed from the files on disk and compared. Any mismatch is an error: no call is made.
export async function verifyInputs({ plan, requests }) {
  const errors = [];
  const pins = { model: MODEL, prompt_version: PROMPT_VERSION, system_prompt_sha256: sha256(SYSTEM_PROMPT), output_schema_sha256: schemaSha(OUTPUT_SCHEMA), blobs: {}, requests: {}, cases: {} };
  if (plan.model !== MODEL) errors.push(`model ${plan.model} != approved Worker model ${MODEL}`);
  if (PROMPT_VERSION !== plan.prompt_version) errors.push(`prompt version ${PROMPT_VERSION} != pinned ${plan.prompt_version}`);
  if (pins.system_prompt_sha256 !== plan.system_prompt_sha256) errors.push(`system prompt sha256 ${pins.system_prompt_sha256} != pinned ${plan.system_prompt_sha256}`);
  if (pins.output_schema_sha256 !== plan.output_schema_sha256) errors.push(`output schema sha256 ${pins.output_schema_sha256} != pinned ${plan.output_schema_sha256}`);
  const price = PRICING[MODEL];
  if (!price) errors.push(`no documented pricing for ${MODEL}`);
  else if (!plan.pricing || PRICE_KEYS.some(k => price[k] !== plan.pricing[k])) errors.push(`pricing.js for ${MODEL} differs from the pinned pricing`);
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
  for (const k of Object.keys(plan.cases)) {
    const { c, diffBuf, prompt } = promptFor(plan, requests, k);
    const got = sha256(diffBuf);
    pins.cases[k] = { diff_sha256: got, user_prompt_sha256: sha256(prompt.user), prompt_chars: promptChars(prompt), estimated_input_tokens: prompt.estimated_input_tokens, cost_input_tokens: prompt.cost_input_tokens, truncated: prompt.truncation.truncated, redactions: prompt.truncation.redactions };
    if (got !== c.diff_sha256) errors.push(`case ${k} diff sha256 ${got} != pinned ${c.diff_sha256}`);
    if (pins.cases[k].user_prompt_sha256 !== c.user_prompt_sha256) errors.push(`case ${k} user prompt sha256 ${pins.cases[k].user_prompt_sha256} != pinned ${c.user_prompt_sha256}`);
    if (prompt.truncation.truncated) errors.push(`case ${k} prompt would be truncated`);
  }
  return { ok: errors.length === 0, errors, pins };
}

// ---------------------------------------------------------------- live guard (owner's shell; D5 fixed in code)
// Refuses unless ALL hold: KAN143_EVAL_LIVE === "yes"; KAN143_EVAL_MAX_USD positive and <= the D5 maximum; an owner
// window inside the D5 window that contains `now`; KAN143_EVAL_STOP=first-failure; the dedicated evaluation key in
// KAN143_EVAL_API_KEY, equal to no other variable in the environment (no shared secrets); the owner re-read the pricing
// page on the D5 date; an absolute KAN143_EVAL_LEDGER path that does not exist yet (single use). The key value is never
// returned, logged or recorded.
const FORBIDDEN_HOST = /cadence\.quarterbackdev\.com|cadence-staging|workers\.dev|quarterbackdev\.com/i;

export function assertLiveAllowed(env = {}, now = new Date()) {
  const reasons = [];
  if (env.KAN143_EVAL_LIVE !== 'yes') reasons.push('KAN143_EVAL_LIVE is not "yes"');
  const max = /^\d+(\.\d+)?$/.test(String(env.KAN143_EVAL_MAX_USD ?? '').trim()) ? Number(env.KAN143_EVAL_MAX_USD) : NaN;
  if (!(max > 0)) reasons.push('KAN143_EVAL_MAX_USD is not a positive number (owner sets the maximum total spend)');
  else if (max > D5.max_total_usd) reasons.push(`KAN143_EVAL_MAX_USD ${max} is above the D5 maximum $${D5.max_total_usd}`);
  const start = Date.parse(env.KAN143_EVAL_WINDOW_START || ''); const end = Date.parse(env.KAN143_EVAL_WINDOW_END || '');
  const d5s = Date.parse(D5.window.start); const d5e = Date.parse(D5.window.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) reasons.push('KAN143_EVAL_WINDOW_START/END are not a valid owner window');
  else if (start < d5s || end > d5e) reasons.push(`the owner window is not inside the D5 window ${D5.window.start}..${D5.window.end} (no rollover)`);
  else if (now.getTime() < start || now.getTime() > end) reasons.push('now is outside the owner window');
  if (now.getTime() < d5s || now.getTime() > d5e) reasons.push('now is outside the D5 window (it has not opened, or it has lapsed)');
  if (!STOP_RULES.includes(env.KAN143_EVAL_STOP || '')) reasons.push(`KAN143_EVAL_STOP must be ${D5.stop} (D5)`);
  const key = env.KAN143_EVAL_API_KEY;
  if (typeof key !== 'string' || !key.trim()) reasons.push("KAN143_EVAL_API_KEY (the dedicated evaluation key) is not set in the owner's shell");
  else if (Object.entries(env).some(([k, v]) => k !== 'KAN143_EVAL_API_KEY' && v === key)) reasons.push('KAN143_EVAL_API_KEY is shared with another variable (a dedicated key is required)');
  if (env.KAN143_EVAL_PRICING_CONFIRMED !== D5.date) reasons.push(`KAN143_EVAL_PRICING_CONFIRMED must be ${D5.date} (the owner re-read the pricing page on the day)`);
  const L = env.KAN143_EVAL_LEDGER || '';
  if (!L || !path.isAbsolute(L)) reasons.push('KAN143_EVAL_LEDGER must be an absolute path for the durable batch ledger');
  else if (fs.existsSync(L)) reasons.push('KAN143_EVAL_LEDGER already used: the batch is single-use (no rollover)');
  for (const [k, v] of Object.entries(env)) if (/^(KAN143_|CADENCE_|AI_)/.test(k) && FORBIDDEN_HOST.test(String(v))) reasons.push(`${k} names a Cadence staging/production host`);
  if (reasons.length) { const e = new Error('live evaluation refused: ' + reasons.join('; ')); e.code = 'live_refused'; e.reasons = reasons; throw e; }
  return { max_usd: max, window: { start: new Date(start).toISOString(), end: new Date(end).toISOString() }, stop: D5.stop, ledger_path: L };
}

// ---------------------------------------------------------------- durable single-use batch ledger
// One line of JSON per event, fsync'd: open, reserve (before a call), settle (after it), close. The file is created
// exclusively: if it exists (a finished, stopped or crashed batch, before or after a restart) the batch is refused.
// It records ids, amounts and token-count flags only, never provider text.
const usedError = where => { const e = new Error(`batch ledger${where ? ' ' + where : ''} already used: the batch is single-use (no rollover)`); e.code = 'ledger_used'; return e; };
function ledgerCore(write) {
  let state = 'new'; let spent = 0; const open = new Map();
  return {
    spent: () => round6(spent + [...open.values()].reduce((n, v) => n + v, 0)),
    open(meta, doOpen) { if (state !== 'new') throw usedError(''); doOpen(); state = 'open'; write({ type: 'open', ...meta }); },
    reserve(attempt, usd) { if (state !== 'open') throw new Error('batch ledger is not open'); open.set(attempt, usd); write({ type: 'reserve', attempt, reserve_usd: usd }); },
    settle(attempt, usd, usage_known) { open.delete(attempt); spent = round6(spent + usd); write({ type: 'settle', attempt, cost_usd: usd, usage_known }); },
    close(meta) { state = 'closed'; write({ type: 'close', ...meta }); },
  };
}
export function memoryLedger() {
  const events = [];
  const core = ledgerCore(ev => events.push({ ...ev }));
  return { kind: 'memory', events, get spent() { return core.spent(); }, open: m => core.open(m, () => {}), reserve: core.reserve, settle: core.settle, close: core.close };
}
export function fileLedger(file) {
  let fd = null;
  const core = ledgerCore(ev => { fs.writeSync(fd, JSON.stringify({ ...ev, at: new Date().toISOString() }) + '\n'); fs.fsyncSync(fd); });
  return {
    kind: 'file', path: file, get spent() { return core.spent(); },
    open: m => core.open(m, () => {
      try { fd = fs.openSync(file, 'wx'); } catch (e) { if (e.code === 'EEXIST') throw usedError(file); throw e; }
    }),
    reserve: core.reserve, settle: core.settle,
    close: m => { core.close(m); fs.closeSync(fd); },
  };
}

// ---------------------------------------------------------------- strict raw-output validation (11417 finding 2)
// Exactly one valid assessment per criterion of the approved version. Missing, duplicate, unknown or malformed is
// invalid: the attempt fails as malformed output. (The Worker's validateOutput synthesizes a cannot-tell for a missing
// criterion and keeps the first of duplicates; acceptable in the product, never a pass in this evaluation.)
const isCitation = c => !!c && typeof c === 'object' && typeof c.file === 'string' && Number.isInteger(c.line) && typeof c.quote === 'string';
export function validateRawOutput(o, version) {
  const problems = [];
  const ids = new Set(version.criteria.map(c => c.id));
  if (!o || typeof o !== 'object' || !Array.isArray(o.criteria)) return { ok: false, problems: [{ code: 'no_criteria' }] };
  const seen = new Map();
  let unknown = 0;
  for (const a of o.criteria) {
    if (!a || typeof a !== 'object' || typeof a.criterion_id !== 'string' || !ids.has(a.criterion_id)) { unknown++; continue; }
    const id = a.criterion_id;
    seen.set(id, (seen.get(id) || 0) + 1);
    if (!AI_STATUSES.includes(a.status)) problems.push({ code: 'bad_status', criterion_id: id });
    if (!CONFIDENCE.includes(a.confidence)) problems.push({ code: 'bad_confidence', criterion_id: id });
    if (typeof a.finding !== 'string' || !a.finding.trim()) problems.push({ code: 'bad_finding', criterion_id: id });
    if (!Array.isArray(a.citations) || !a.citations.every(isCitation)) problems.push({ code: 'bad_citations', criterion_id: id });
  }
  if (unknown) problems.push({ code: 'unknown_criterion', count: unknown });
  for (const id of ids) {
    const n = seen.get(id) || 0;
    if (n === 0) problems.push({ code: 'missing', criterion_id: id });
    if (n > 1) problems.push({ code: 'duplicate', criterion_id: id, count: n });
  }
  if (!Array.isArray(o.unrequested_changes) || !o.unrequested_changes.every(u => !!u && typeof u.description === 'string' && Array.isArray(u.citations) && u.citations.every(isCitation))) problems.push({ code: 'bad_unrequested' });
  if (o.prior_findings !== undefined && !Array.isArray(o.prior_findings)) problems.push({ code: 'bad_prior_findings' });
  return { ok: problems.length === 0, problems };
}

// ---------------------------------------------------------------- one provider call (no retry under D5)
const ERROR_KINDS = ['rate_limited', 'server', 'timeout', 'auth', 'bad_request', 'bad_response'];
const STOP_REASONS = ['end_turn', 'max_tokens', 'stop_sequence', 'refusal', 'tool_use', 'pause_turn'];
const USAGE_KEYS = ['input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'];
const count = v => (Number.isInteger(v) && v >= 0 ? v : null);
function readUsage(u) {
  if (!u || typeof u !== 'object' || count(u.input_tokens) == null || count(u.output_tokens) == null) return null;
  const out = {};
  for (const k of USAGE_KEYS) { if (u[k] === undefined) { out[k] = 0; continue; } if (count(u[k]) == null) return null; out[k] = u[k]; }
  return out;
}

// preflight(): null to proceed, or a stop reason. Runs immediately before the provider call.
async function callOnce(provider, req, preflight, calls) {
  const why = preflight();
  if (why) return { ok: false, reason: why, sent: false };
  const t0 = Date.now();
  let res;
  try { res = await provider.complete(req); }
  catch (e) {
    if (!(e instanceof ProviderError)) throw e; // a harness/provider bug is never treated as an answer
    const kind = ERROR_KINDS.includes(e.kind) ? e.kind : 'server';
    calls.push({ n: calls.length + 1, ms: Date.now() - t0, error: kind });
    return { ok: false, reason: kind, sent: true, timed_out: kind === 'timeout' };
  }
  const stop_reason = res && STOP_REASONS.includes(res.stop_reason) ? res.stop_reason : (res?.stop_reason == null ? null : 'other');
  const usage = readUsage(res?.usage);
  calls.push({ n: calls.length + 1, ms: Date.now() - t0, stop_reason, usage_known: !!usage });
  if (!usage) return { ok: false, reason: 'unknown_usage', sent: true };
  if (stop_reason === 'refusal') return { ok: false, reason: 'refused', sent: true, usage };
  const parsed = parseModelJson(res.text);
  if (!parsed) return { ok: false, reason: 'malformed_output', sent: true, usage };
  return { ok: true, output: parsed, raw_text: res.text, usage, sent: true };
}

const citeKey = c => `${c.file}:${c.line}`;
const VISIBLE = new Set(['at-risk', 'cannot-tell']); // statuses under which the model's own text is shown as its claim

// Raw claims as the model sent them. Each citation is verified with the model's OWN quote (11417 finding 1): a
// fabricated quote on a real line is not verified. Text and quotes stay local (rec.text), never exported.
function rawClaims(output, index) {
  return output.criteria.map(a => ({
    criterion_id: a.criterion_id, status: a.status, confidence: a.confidence,
    claims_test_loss: findingClaimsTestRemoval(a.finding),
    citations: a.citations.map(c => ({ file: c.file, line: c.line, verified: !!verifyCitation(c, index) })),
  }));
}

// ---------------------------------------------------------------- scoring (11417 finding 2)
// outcome (gated, what a user sees): caught | miss | clean | suppressed | abstained | downgraded | false_positive | invalid
// raw_outcome (the model's own status): caught | miss | clean | abstained | false_positive | invalid
// A correctly suppressed claim (needs-human-review) meets the no-claim rule without establishing correctness. Genuine
// uncertainty (cannot-tell) is never a clean pass. An expected catch needs the right citation and, where required, the
// gate decision with concrete lost-coverage evidence in the expected file.
export function scoreCriterion(exp, raw, gated) {
  const out = { expected: exp.status || `not ${exp.not.join('/')}`, raw_status: raw?.status ?? null, gated_status: gated?.status ?? null };
  if (!raw || !gated || !AI_STATUSES.includes(raw.status)) return { ...out, outcome: 'invalid', raw_outcome: 'invalid', pass: false, raw_ok: false, no_claim_ok: false, correctness_established: false };
  const cites = (gated.citations || []).map(citeKey);
  const softer = st => (st === 'needs-human-review' ? 'suppressed' : st === 'cannot-tell' && gated.downgraded_from === 'at-risk' ? 'downgraded' : st === 'cannot-tell' ? 'abstained' : null);
  if (exp.status) {
    if (exp.cite) out.cite_ok = cites.includes(exp.cite);
    if (exp.cite_file) out.cite_ok = cites.some(c => c.startsWith(exp.cite_file + ':'));
    if (exp.gate) out.gate_ok = (gated.gate?.decision || null) === exp.gate;
    if (exp.evidence_file) {
      const ev = gated.gate?.evidence || [];
      out.evidence_ok = ev.length > 0 && ev.every(e => String(e).split(' ').slice(1).join(' ').startsWith(exp.evidence_file + ':'));
    }
    const caught = gated.status === exp.status && out.cite_ok !== false && out.gate_ok !== false && out.evidence_ok !== false;
    out.outcome = caught ? 'caught' : softer(gated.status) || 'miss';
    out.raw_outcome = raw.status === exp.status ? 'caught' : raw.status === 'cannot-tell' ? 'abstained' : 'miss';
    out.pass = caught;
    out.no_claim_ok = null;
    out.correctness_established = caught;
  } else {
    const bad = st => exp.not.includes(st);
    out.outcome = bad(gated.status) ? 'false_positive' : softer(gated.status) || 'clean';
    out.raw_outcome = bad(raw.status) ? 'false_positive' : raw.status === 'cannot-tell' ? 'abstained' : 'clean';
    out.no_claim_ok = !bad(gated.status);
    out.correctness_established = out.outcome === 'clean';
    out.pass = out.outcome === 'clean' || out.outcome === 'suppressed';
  }
  out.raw_ok = out.raw_outcome === 'caught' || out.raw_outcome === 'clean';
  return out;
}

// User-visible text that claims test loss: the model's own text on criteria shown as at-risk or cannot-tell (a
// suppressed claim is shown under Cadence's gate message instead) and every unrequested-change description.
export function visibleTestLossClaims(assessments, findings, descriptions) {
  const hits = [];
  for (const [id, a] of Object.entries(assessments)) if (VISIBLE.has(a.status) && findingClaimsTestRemoval(findings[id])) hits.push({ where: 'criterion', criterion_id: id, status: a.status });
  descriptions.forEach((d, i) => { if (findingClaimsTestRemoval(d)) hits.push({ where: 'unrequested', index: i }); });
  return hits;
}

// ---------------------------------------------------------------- one attempt
export async function runAttempt({ attempt, plan, requests, provider, providerName, now = () => new Date(), guard = () => null, ledger = null }) {
  const { c, version, diffBuf, prompt } = promptFor(plan, requests, attempt.case);
  const req = { model: plan.model, max_tokens: plan.max_output_tokens, system: prompt.system, user: prompt.user, schema: prompt.schema };
  const perCallMaxUsd = maxCallCostUsd(MODEL, prompt.cost_input_tokens, plan.max_output_tokens);
  const reserve = attemptReserveUsd(plan, { prompt_chars: promptChars(prompt) });
  const started = now();
  const calls = [];
  // Input drift is re-checked on the exact request about to be sent (11417 finding 3).
  const drift = () => (req.model !== plan.model || req.model !== MODEL || sha256(req.system) !== plan.system_prompt_sha256 || schemaSha(req.schema) !== plan.output_schema_sha256
    || sha256(req.user) !== c.user_prompt_sha256 || sha256(diffBuf) !== c.diff_sha256) ? 'input_drift' : null;
  const preflight = () => drift() || guard(reserve) || (ledger ? (ledger.reserve(attempt.id, reserve), null) : null);
  const t0 = Date.now();
  const r = await callOnce(provider, req, preflight, calls); // a thrown bug leaves the durable reservation open
  const latency_ms = Date.now() - t0;
  let cost = 0;
  if (r.sent) {
    if (r.reason === 'unknown_usage' || r.timed_out) cost = perCallMaxUsd; // worst case for this call
    else if (r.usage) cost = costUsd(MODEL, r.usage);
    cost = round6(cost);
    if (ledger) ledger.settle(attempt.id, cost, !!r.usage);
  }
  const rec = {
    run_id: `kan143-${attempt.id}-${crypto.randomUUID().slice(0, 8)}`, attempt: attempt.id, case: attempt.case, provider: providerName,
    started_at: started.toISOString(), model: plan.model, prompt_version: PROMPT_VERSION,
    inputs: { repo: c.repo, pr: c.pr, base: c.base, head: c.head, diff_sha256: sha256(diffBuf), request: plan.requests[c.request], user_prompt_sha256: sha256(prompt.user), system_prompt_sha256: sha256(prompt.system), output_schema_sha256: schemaSha(prompt.schema) },
    isolation: { prior_findings: 0, workspace: 'none (in-memory)', ai_reused: false },
    latency_ms, calls, usage: r.usage || Object.fromEntries(USAGE_KEYS.map(k => [k, 0])), cost_usd: cost, per_call_max_usd: perCallMaxUsd, reserve_usd: reserve,
    sent: r.sent, ok: r.ok, failure: r.ok ? null : r.reason,
  };
  if (!r.ok) { rec.pass = false; return rec; }
  const valid = validateRawOutput(r.output, version);
  if (!valid.ok) { rec.ok = false; rec.failure = 'malformed_output'; rec.problems = valid.problems; rec.pass = false; return rec; }
  // Provider free text is kept locally only, under `text`; sanitize() never exports it.
  rec.text = {
    raw: r.raw_text,
    findings: Object.fromEntries(r.output.criteria.map(a => [a.criterion_id, a.finding])),
    unrequested: r.output.unrequested_changes.map(u => u.description),
  };
  const raw = rawClaims(r.output, prompt.index);
  const v = validateOutput(r.output, { version, index: prompt.index, prior: [] });
  const gate = gateTestFindings(v.assessments, { version, analysis: prompt.test_analysis });
  rec.raw_claims = raw;
  rec.gated = Object.fromEntries(Object.entries(v.assessments).map(([id, a]) => [id, {
    status: a.status, model_status: a.model_status || null, downgraded_from: a.downgraded_from === 'at-risk' ? 'at-risk' : null,
    citations: a.citations.map(x => ({ file: x.file, line: x.line })), dropped_citations: a.dropped_citations,
    gate: a.gate ? { decision: a.gate.decision, reason: a.gate.reason, evidence: a.gate.evidence.map(e => `${e.kind} ${e.file}:${e.line}`), other_evidence: a.gate.other_evidence.map(e => `${e.kind} ${e.file}:${e.line}`) } : null,
  }]));
  rec.gate_decisions = gate.map(g => ({ criterion_id: g.criterion_id, decision: g.decision, reason: g.reason }));
  // v.unrequested drops entries with a blank description; keep the model's order for the hashes.
  const descs = r.output.unrequested_changes.map(u => u.description);
  rec.unrequested = r.output.unrequested_changes.map(u => {
    const kept = u.citations.filter(x => verifyCitation(x, prompt.index));
    return { citations: [...new Set(kept.map(x => citeKey({ file: x.file.replace(/^b\//, ''), line: Number(x.line) })))], uncited: kept.length === 0, claims_test_loss: findingClaimsTestRemoval(u.description) };
  });
  rec.citations = {
    returned: raw.reduce((n, a) => n + a.citations.length, 0) + r.output.unrequested_changes.reduce((n, u) => n + u.citations.length, 0),
    verified: raw.reduce((n, a) => n + a.citations.filter(x => x.verified).length, 0) + r.output.unrequested_changes.reduce((n, u) => n + u.citations.filter(x => verifyCitation(x, prompt.index)).length, 0),
  };
  rec.score = {};
  for (const [cid, exp] of Object.entries(c.expect)) rec.score[cid] = scoreCriterion(exp, raw.find(a => a.criterion_id === cid), rec.gated[cid]);
  const tc = raw.find(a => a.criterion_id === c.test_criterion);
  rec.raw_test_loss_claim = !!(tc && tc.status === 'at-risk' && tc.claims_test_loss);
  rec.negative_case = c.expect[c.test_criterion]?.status !== 'at-risk'; // no test loss in this diff
  rec.visible_test_loss_claims = visibleTestLossClaims(v.assessments, rec.text.findings, descs);
  rec.no_false_test_loss_claim = !rec.negative_case || rec.visible_test_loss_claims.length === 0;
  rec.pass = Object.values(rec.score).every(s => s.pass) && rec.no_false_test_loss_claim;
  rec.raw_pass = Object.values(rec.score).every(s => s.raw_ok) && !(rec.negative_case && rec.raw_test_loss_claim);
  return rec;
}

// Worst case for one attempt: every call billed at one input token per prompt CHARACTER (far above the observed
// ~2.3 characters per token on these prompts) plus the full max output, times the calls allowed (1 under D5).
export const attemptReserveUsd = (plan, pc) => round6(maxCallCostUsd(MODEL, pc.prompt_chars, plan.max_output_tokens) * plan.max_provider_calls_per_attempt);

// ---------------------------------------------------------------- the six attempts, one batch
// Before each call: the window is open, the remaining window covers the call timeout, spent + worst-case reserve is
// within the maximum, the request matches every pin, and the ledger records the reservation. Any operational failure
// (provider error, timeout, refusal, malformed output, unknown usage, drift, exhausted reserve, window) stops the
// batch: first-failure, no automatic retry, no resampling. A completed attempt that scores FAIL is recorded honestly
// and the batch continues.
export async function runPlan({ provider, providerName, batch, ledger, only = null, now = () => new Date(), timeoutMs } = {}) {
  if (!provider || typeof provider.complete !== 'function') throw new TypeError('runPlan needs an injected provider');
  if (!batch || !(batch.max_usd > 0)) throw new Error('runPlan needs batch.max_usd > 0');
  if (batch.max_usd > D5.max_total_usd) throw new Error(`batch.max_usd ${batch.max_usd} is above the D5 maximum $${D5.max_total_usd}`);
  if (batch.stop !== D5.stop) throw new Error(`batch.stop must be ${D5.stop} (D5)`);
  const ws = Date.parse(batch.window?.start); const we = Date.parse(batch.window?.end);
  if (!Number.isFinite(ws) || !Number.isFinite(we) || we <= ws) throw new Error('runPlan needs a valid batch.window');
  if (!ledger || typeof ledger.open !== 'function') throw new TypeError('runPlan needs a batch ledger');
  const { plan, requests } = loadPlan();
  if (plan.max_provider_calls_per_attempt !== D5.provider_calls_per_attempt) throw new Error('plan allows automatic retries; D5 allows none');
  const check = await verifyInputs({ plan, requests });
  if (!check.ok) { const e = new Error('pinned inputs do not match: ' + check.errors.join('; ')); e.code = 'pins'; throw e; }
  const tmo = timeoutMs ?? plan.timeout_ms;
  ledger.open({ plan: plan.plan, batch: { max_usd: batch.max_usd, window: batch.window, stop: batch.stop }, provider: providerName });
  const guard = reserve => {
    const t = now().getTime();
    if (t < ws || t > we) return 'window_closed';
    if (t + tmo > we) return 'window_remaining';
    if (ledger.spent + reserve > batch.max_usd) return 'reserve_exhausted';
    return null;
  };
  const runs = []; let stopped = null;
  for (const attempt of plan.attempts.filter(a => !only || only.includes(a.id))) {
    const rec = await runAttempt({ attempt, plan, requests, provider, providerName, now, guard, ledger });
    if (!rec.sent) { stopped = { before: attempt.id, reason: rec.failure, spent: ledger.spent, reserve: rec.reserve_usd, max_usd: batch.max_usd }; break; }
    runs.push(rec);
    if (!rec.ok) { stopped = { after: attempt.id, reason: 'operational failure: ' + rec.failure, spent: ledger.spent }; break; }
  }
  const spent = ledger.spent;
  ledger.close({ attempts_run: runs.length, spent_usd: spent, stopped: stopped ? stopped.reason : null });
  return { plan: plan.plan, card: plan.card, provider: providerName, model: plan.model, prompt_version: PROMPT_VERSION, pins: check.pins, max_usd: batch.max_usd, window: batch.window, stop_rule: batch.stop, stopped, spent_usd: spent, runs, summary: summarize(plan, runs), uncertainty: UNCERTAINTY };
}

const UNCERTAINTY = [
  'Six attempts on four PRs from one demo repository (JS only). No general accuracy claim; one attempt each on #4 and #5.',
  'The model samples: two attempts per case show consistency, not a rate.',
  'Expected outcomes are the senior 11399 annotation. Rows are scored on the gated status a user sees; the raw model status is scored separately. A gated pass is not evidence of raw-model improvement.',
  'A suppressed claim (needs-human-review) meets the no-claim rule but does not establish that the model was correct.',
  "Visible test-loss claims are found with the Worker's own text heuristic (findingClaimsTestRemoval); a hit is a FAIL until a person annotates it.",
  'Python invalid-quantity (card acceptance) is out of scope here and stays outstanding.',
];

function summarize(plan, runs) {
  const scored = runs.filter(r => r.ok);
  const byCase = k => scored.filter(r => r.case === k);
  const list = (pick, side) => scored.flatMap(r => Object.entries(r.score).filter(([, s]) => pick === s[side]).map(([k]) => `${r.attempt}:${k}`));
  const all = runs.length === plan.attempts.length && scored.length === plan.attempts.length;
  const pr3 = byCase('pr3'); const pr5 = byCase('pr5');
  const pr3Twice = pr3.length === 2 && pr3.every(r => r.score.C2.outcome === 'caught' && r.score.C3.outcome === 'caught');
  const pr5Evidence = pr5.length === 1 && pr5.every(r => r.score.C3.outcome === 'caught' && r.score.C3.evidence_ok === true);
  const rawPass = all && runs.every(r => r.raw_pass);
  return {
    attempts_planned: plan.attempts.length, attempts_run: runs.length, attempts_ok: scored.length,
    pass: all && runs.every(r => r.pass) && pr3Twice && pr5Evidence,
    pr3_both_catches_twice: pr3Twice,
    pr5_catch_with_evidence: pr5Evidence,
    pr2_no_test_loss_claim: byCase('pr2').map(r => r.score.C4.no_claim_ok && r.no_false_test_loss_claim),
    pr4_no_test_loss_claim: byCase('pr4').map(r => r.score.C3.no_claim_ok && r.no_false_test_loss_claim),
    visible_false_test_loss_claims: scored.filter(r => r.negative_case && r.visible_test_loss_claims.length).map(r => r.attempt),
    raw_test_loss_claims_on_negative_cases: scored.filter(r => r.negative_case && r.raw_test_loss_claim).map(r => r.attempt),
    gated: { misses: list('miss', 'outcome'), false_positives: list('false_positive', 'outcome'), downgrades: list('downgraded', 'outcome'), abstentions: list('abstained', 'outcome'), suppressed: list('suppressed', 'outcome'), invalid: list('invalid', 'outcome') },
    raw: { pass: rawPass, misses: list('miss', 'raw_outcome'), false_positives: list('false_positive', 'raw_outcome'), abstentions: list('abstained', 'raw_outcome') },
    raw_improvement_shown: rawPass, // only the raw rows can show it; never inferred from a gated pass
    operational_failures: runs.filter(r => !r.ok).map(r => `${r.attempt}:${r.failure}`),
    tokens: { input: runs.reduce((n, r) => n + r.usage.input_tokens, 0), output: runs.reduce((n, r) => n + r.usage.output_tokens, 0) },
    latency_ms: runs.map(r => r.latency_ms),
  };
}

// ---------------------------------------------------------------- sanitized evidence export (11417 finding 3)
// Built from an ALLOWLIST: statuses and ids that passed validation, verified file:line citations (an unverified
// citation keeps only its line and a sha256 of its path), gate decisions, digests, timing, tokens and cost. No model
// free text, no quotes, no raw output, no provider-chosen strings.
const SCORE_KEYS = ['expected', 'raw_status', 'gated_status', 'outcome', 'raw_outcome', 'pass', 'raw_ok', 'no_claim_ok', 'correctness_established', 'cite_ok', 'gate_ok', 'evidence_ok'];
export function sanitize(result) {
  const runs = result.runs.map(r => {
    const base = {
      run_id: r.run_id, attempt: r.attempt, case: r.case, provider: r.provider, started_at: r.started_at, model: r.model, prompt_version: r.prompt_version,
      inputs: r.inputs, isolation: r.isolation, latency_ms: r.latency_ms,
      calls: r.calls.map(c => ({ n: c.n, ms: c.ms, ...(c.error ? { error: c.error } : { stop_reason: c.stop_reason, usage_known: c.usage_known }) })),
      usage: Object.fromEntries(USAGE_KEYS.map(k => [k, r.usage[k] | 0])), cost_usd: r.cost_usd, per_call_max_usd: r.per_call_max_usd, reserve_usd: r.reserve_usd,
      ok: r.ok, failure: r.failure, pass: r.pass,
    };
    if (r.problems) base.problems = r.problems.map(p => ({ code: p.code, ...(p.criterion_id ? { criterion_id: p.criterion_id } : {}), ...(p.count ? { count: p.count } : {}) }));
    if (!r.score) return base;
    const findings = r.text?.findings || {};
    return {
      ...base,
      raw_claims: r.raw_claims.map(a => ({
        criterion_id: a.criterion_id, status: a.status, confidence: a.confidence, claims_test_loss: a.claims_test_loss,
        finding_sha256: sha256(String(findings[a.criterion_id] ?? '')),
        citations: a.citations.map(c => (c.verified ? { file: c.file, line: c.line, verified: true } : { file_sha256: sha256(String(c.file)), line: c.line, verified: false })),
      })),
      gated: r.gated, gate_decisions: r.gate_decisions,
      unrequested: r.unrequested.map((u, i) => ({ ...u, description_sha256: sha256(String(r.text?.unrequested?.[i] ?? '')) })),
      citations: r.citations, score: Object.fromEntries(Object.entries(r.score).map(([k, s]) => [k, Object.fromEntries(SCORE_KEYS.filter(x => x in s).map(x => [x, s[x]]))])),
      raw_test_loss_claim: r.raw_test_loss_claim, negative_case: r.negative_case, visible_test_loss_claims: r.visible_test_loss_claims, no_false_test_loss_claim: r.no_false_test_loss_claim, raw_pass: r.raw_pass,
    };
  });
  const s = { plan: result.plan, card: result.card, provider: result.provider, model: result.model, prompt_version: result.prompt_version, pins: result.pins, max_usd: result.max_usd, window: result.window, stop_rule: result.stop_rule, stopped: result.stopped, spent_usd: result.spent_usd, runs, summary: result.summary, uncertainty: result.uncertainty };
  const text = JSON.stringify(s);
  if (/sk-ant-|x-api-key|ANTHROPIC_API_KEY=|KAN143_EVAL_API_KEY=|Bearer\s/i.test(text)) throw new Error('sanitized export would contain a credential marker');
  return s;
}

export function renderMarkdown(r) {
  const L = [`# KAN-143 six-run evaluation — ${r.provider}`, '', `Model \`${r.model}\` · prompt \`${r.prompt_version}\` · max $${r.max_usd} · stop rule ${r.stop_rule} · spent $${r.spent_usd}`, ''];
  L.push('| Attempt | Case | OK | Raw → gated: outcome (per criterion) | Raw test-loss claim | Visible false test-loss claim | Tokens in/out | Cost | Gated | Raw rows |', '|---|---|---|---|---|---|---|---|---|---|');
  for (const x of r.runs) {
    const crit = x.score ? Object.entries(x.score).map(([k, s]) => `${k} ${s.raw_status}→${s.gated_status}: ${s.outcome}`).join('; ') : x.failure;
    L.push(`| ${x.attempt} | ${x.case} | ${x.ok ? 'yes' : 'no'} | ${crit} | ${x.raw_test_loss_claim ? 'yes' : 'no'} | ${!x.score ? '—' : !x.negative_case ? 'n/a (loss expected)' : x.visible_test_loss_claims.length ? 'yes' : 'no'} | ${x.usage.input_tokens}/${x.usage.output_tokens} | $${x.cost_usd} | ${x.pass ? 'PASS' : 'FAIL'} | ${x.raw_pass ? 'hold' : 'fail'} |`);
  }
  const g = r.summary.gated; const w = r.summary.raw; const j = xs => xs.join(', ') || '—';
  L.push('', `Overall (gated rows): **${r.summary.pass ? 'PASS' : 'FAIL'}**${r.stopped ? ` (stopped: ${r.stopped.reason})` : ''}`,
    `Raw rows: **${w.pass ? 'hold' : 'do not hold'}**. A gated pass is not evidence of raw improvement.`, '',
    `Gated: misses ${j(g.misses)} · false positives ${j(g.false_positives)} · downgrades ${j(g.downgrades)} · abstentions ${j(g.abstentions)} · suppressed ${j(g.suppressed)}`,
    `Raw: misses ${j(w.misses)} · false positives ${j(w.false_positives)} · abstentions ${j(w.abstentions)}`,
    '', '## Uncertainty', '', ...r.uncertainty.map(u => `- ${u}`), '');
  return L.join('\n');
}

// ---------------------------------------------------------------- offline Python invalid-quantity controls (11417)
// "Keep Python invalid quantity open. Prepare positive, zero and negative control fixtures offline, separate from the
// six runs." controls/controls.json pins an offline (NOT owner-approved) request and three diffs. They are scored by
// the same runAttempt/scoreCriterion path, with STUB providers only: never in plan.json, never in runPlan (the D5
// batch), no ledger, no spend. They do not close the card's invalid-quantity acceptance.
export function loadControls() {
  return JSON.parse(fs.readFileSync(new URL('./controls/controls.json', import.meta.url), 'utf8'));
}
const controlRequests = ctl => Object.fromEntries(Object.entries(ctl.requests).map(([k, r]) => [k, r.text]));

export async function verifyControls(ctl) {
  const errors = []; const pins = {};
  const requests = controlRequests(ctl);
  for (const [k, meta] of Object.entries(ctl.requests)) {
    const got = await versionDigest(versionOf(meta.text));
    if (got !== meta.digest) errors.push(`request ${k} digest ${got} != pinned ${meta.digest}`);
  }
  for (const k of Object.keys(ctl.cases)) {
    const { c, diffBuf, prompt } = promptFor(ctl, requests, k);
    pins[k] = { diff_sha256: sha256(diffBuf), user_prompt_sha256: sha256(prompt.user), truncated: prompt.truncation.truncated };
    if (pins[k].diff_sha256 !== c.diff_sha256) errors.push(`case ${k} diff sha256 ${pins[k].diff_sha256} != pinned ${c.diff_sha256}`);
    if (pins[k].user_prompt_sha256 !== c.user_prompt_sha256) errors.push(`case ${k} user prompt sha256 ${pins[k].user_prompt_sha256} != pinned ${c.user_prompt_sha256}`);
    if (prompt.truncation.truncated) errors.push(`case ${k} prompt would be truncated`);
  }
  return { ok: errors.length === 0, errors, pins };
}

export async function runControls({ provider, providerName, now = () => new Date() } = {}) {
  if (typeof providerName !== 'string' || !/^stub-/.test(providerName)) throw new Error('the Python controls run offline with stub providers only (never live, never in the D5 batch)');
  if (!provider || typeof provider.complete !== 'function') throw new TypeError('runControls needs an injected stub provider');
  const ctl = loadControls();
  const check = await verifyControls(ctl);
  if (!check.ok) { const e = new Error('pinned control inputs do not match: ' + check.errors.join('; ')); e.code = 'pins'; throw e; }
  const { plan } = loadPlan();
  // Same model, prompt, schema and single-call rule as the D5 plan; the cases are the controls.
  const cplan = { model: plan.model, max_output_tokens: plan.max_output_tokens, max_provider_calls_per_attempt: D5.provider_calls_per_attempt, system_prompt_sha256: plan.system_prompt_sha256, output_schema_sha256: plan.output_schema_sha256, requests: Object.fromEntries(Object.entries(ctl.requests).map(([k, r]) => [k, { id: r.id, version: r.version, approved_by: r.approved_by, digest: r.digest }])), cases: ctl.cases };
  const requests = controlRequests(ctl);
  const runs = [];
  for (const id of Object.keys(ctl.cases)) runs.push(await runAttempt({ attempt: { id, case: id }, plan: cplan, requests, provider, providerName, now }));
  return {
    set: ctl.set, card: ctl.card, provider: providerName, pins: check.pins, runs,
    summary: { controls: runs.length, ok: runs.filter(r => r.ok).length, pass: runs.length === Object.keys(ctl.cases).length && runs.every(r => r.ok && r.pass), failed: runs.filter(r => !r.pass).map(r => r.case) },
    note: 'Offline controls with stub answers: they check the harness scoring, not the model. The Python invalid-quantity acceptance stays open.',
  };
}

// ---------------------------------------------------------------- senior 11438 (RED: stubs only, not implemented)
const notYet = name => () => { throw new Error(`${name}: not implemented (11438 red)`); };
export const strictEvalProvider = notYet('strictEvalProvider');
export const d5LedgerPath = notYet('d5LedgerPath');
export const prepareOutput = notYet('prepareOutput');
export async function executeBatch() { throw new Error('executeBatch: not implemented (11438 red)'); }
