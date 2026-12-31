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
//
// Senior 11438: billing is read from the provider's RAW usage, never from coerced counts. Only a provider that
// declares usage_fidelity 'raw' (the stubs, and strictEvalProvider around the Worker's provider) is trusted; any
// missing, partial, non-numeric, fractional, negative, implausibly zero or overflowing usage, and any sent call that
// fails, is billed at the attempt's FULL reservation (billing 'estimated') and stops the batch. The ledger never
// under-records. The D5 ledger lives at one fixed owner-local path (d5LedgerPath), independent of the output
// directory, the checkout and the environment; output is verified writable before anything is spent.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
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
// page on the D5 date; the fixed owner-local D5 ledger (d5LedgerPath, 11438) unused and free of symlinks. A caller may
// not choose the ledger: KAN143_EVAL_LEDGER naming any other path is refused. The key value is never returned, logged
// or recorded. `home` is a test seam only; the CLI never passes it.
const FORBIDDEN_HOST = /cadence\.quarterbackdev\.com|cadence-staging|workers\.dev|quarterbackdev\.com/i;

export function assertLiveAllowed(env = {}, now = new Date(), { home } = {}) {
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
  const L = d5LedgerPath({ home });
  const asked = env.KAN143_EVAL_LEDGER;
  if (asked !== undefined && asked !== '' && path.resolve(String(asked)) !== L) reasons.push(`KAN143_EVAL_LEDGER may not choose the ledger: the D5 ledger location is fixed in code at ${L} (path substitution refused)`);
  const links = ledgerSymlinks(L);
  if (links.length) reasons.push(`the D5 ledger location contains a symlink (${links.join(', ')}): path substitution refused`);
  else {
    try { readLedgerDir(L); } catch (e) { reasons.push(e.message); }
    if (lexists(L)) reasons.push(`the D5 ledger ${L} already used: the batch is single-use (no rollover)`);
  }
  for (const [k, v] of Object.entries(env)) if (/^(KAN143_|CADENCE_|AI_)/.test(k) && FORBIDDEN_HOST.test(String(v))) reasons.push(`${k} names a Cadence staging/production host`);
  if (reasons.length) { const e = new Error('live evaluation refused: ' + reasons.join('; ')); e.code = 'live_refused'; e.reasons = reasons; throw e; }
  return { max_usd: max, window: { start: new Date(start).toISOString(), end: new Date(end).toISOString() }, stop: D5.stop, ledger_path: L };
}

// ---------------------------------------------------------------- durable single-use batch ledger
// One line of JSON per event, fsync'd: open, reserve (before a call), settle (after it), close. The file is created
// exclusively: if it exists (a finished, stopped or crashed batch, before or after a restart) the batch is refused.
// It records ids, amounts and token-count flags only, never provider text.
// The D5 batch ledger: ONE persistent owner-local location, fixed in code (11438). It is under the home directory of the
// OS account running the batch (from the password database, not $HOME), so it does not move with the output
// directory, the checkout, the working directory or the environment. `home` is a test seam; the CLI never passes it.
export const D5_LEDGER = Object.freeze({ dir: Object.freeze(['.quarterback', 'kan143-d5']), file: `kan143-d5-${D5.date}.ledger.jsonl` });
export function d5LedgerPath({ home } = {}) {
  const h = home ?? os.userInfo().homedir;
  if (typeof h !== 'string' || !path.isAbsolute(h)) throw new Error('the D5 ledger needs an absolute owner home directory');
  return path.join(h, ...D5_LEDGER.dir, D5_LEDGER.file);
}
const lexists = p => { try { fs.lstatSync(p); return true; } catch { return false; } };
// 11579 item 3 (approved at 06a8464): ONLY a missing ledger directory (ENOENT) counts as absent. Any other error reading
// it (unreadable, not a directory, I/O) is thrown as ledger_unreadable, so the guard and fileLedger.open refuse instead
// of treating an unknown state as unused.
function readLedgerDir(file) {
  const dir = path.dirname(file);
  try { return fs.readdirSync(dir); } catch (e) {
    if (e && e.code === 'ENOENT') return [];
    const err = new Error(`the D5 ledger directory ${dir} could not be read (${e && e.code ? e.code : 'error'}): refused, never treated as unused`);
    err.code = 'ledger_unreadable';
    throw err;
  }
}
// The ledger file and the two directories above it must not be symlinks (no path substitution).
function ledgerSymlinks(file) {
  const dir = path.dirname(file);
  return [path.dirname(dir), dir, file].filter(p => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } });
}
const symlinkError = (file, links) => { const e = new Error(`batch ledger ${file} refused: symlink in its path (${links.join(', ')}); path substitution refused`); e.code = 'ledger_symlink'; return e; };
const usedError = where => { const e = new Error(`batch ledger${where ? ' ' + where : ''} already used: the batch is single-use (no rollover)`); e.code = 'ledger_used'; return e; };
function ledgerCore(write) {
  let state = 'new'; let spent = 0; const open = new Map();
  return {
    spent: () => round6(spent + [...open.values()].reduce((n, v) => n + v, 0)),
    open(meta, doOpen) { if (state !== 'new') throw usedError(''); doOpen(); state = 'open'; write({ type: 'open', ...meta }); },
    reserve(attempt, usd) { if (state !== 'open') throw new Error('batch ledger is not open'); open.set(attempt, usd); write({ type: 'reserve', attempt, reserve_usd: usd }); },
    settle(attempt, usd, usage_known, billing) { open.delete(attempt); spent = round6(spent + usd); write({ type: 'settle', attempt, cost_usd: usd, usage_known, billing }); },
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
      let links = ledgerSymlinks(file);
      if (links.length) throw symlinkError(file, links);
      readLedgerDir(file);
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      links = ledgerSymlinks(file);
      if (links.length) throw symlinkError(file, links);
      const { O_WRONLY, O_CREAT, O_EXCL, O_NOFOLLOW = 0 } = fs.constants; // exclusive: one winner across processes
      try { fd = fs.openSync(file, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600); }
      catch (e) { if (e.code === 'EEXIST') throw usedError(file); if (e.code === 'ELOOP') throw symlinkError(file, [file]); throw e; }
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
// Strict reading of RAW provider usage (11438). Billing is known only if input and output are present, are numbers,
// whole, positive (a billed answer with text is never 0 tokens either way), safe integers, and within what this
// request can bill: input + cache counts <= the reserve's input basis (one token per prompt character) and output <=
// max_tokens. Cache counts may be absent or null (0). Anything else is unknown billing, with a fixed problem code.
export const USAGE_PROBLEMS = ['unverified_provider', 'not_object', 'missing', 'not_integer', 'negative', 'zero', 'overflow'];
export function strictUsage(u, { max_input_tokens, max_output_tokens }) {
  if (u === undefined || u === null) return { problem: 'missing' };
  if (typeof u !== 'object' || Array.isArray(u)) return { problem: 'not_object' };
  const out = {};
  for (const k of USAGE_KEYS) {
    const v = u[k];
    const required = k === 'input_tokens' || k === 'output_tokens';
    if (v === undefined || v === null) { if (required) return { problem: 'missing' }; out[k] = 0; continue; }
    if (typeof v !== 'number' || Number.isNaN(v)) return { problem: 'not_integer' };
    if (v < 0) return { problem: 'negative' };
    if (!Number.isFinite(v) || v > Number.MAX_SAFE_INTEGER) return { problem: 'overflow' };
    if (!Number.isInteger(v)) return { problem: 'not_integer' };
    out[k] = v;
  }
  if (out.input_tokens === 0 || out.output_tokens === 0) return { problem: 'zero' };
  if (out.input_tokens + out.cache_creation_input_tokens + out.cache_read_input_tokens > max_input_tokens || out.output_tokens > max_output_tokens) return { problem: 'overflow' };
  return { usage: out };
}

// Eval-only strict boundary around the Worker's provider factory (11438). The Worker's anthropicProvider is used
// unchanged (same request shape, same error mapping): `makeProvider` is passed in, so this module still imports no
// paid provider. The fetch handed to it reads the WHOLE response body under one deadline that starts when complete()
// is called (a stalled body is a timeout), keeps the body's raw `usage` exactly as parsed, before any coercion, and
// gives the provider an already-buffered copy. complete() returns that raw usage, never the provider's coerced counts.
// worker/ai/provider.js is not changed (a shared provider change needs separate runtime review).
const raceAbort = (p, signal, onAbort) => new Promise((resolve, reject) => {
  const fail = () => { try { onAbort?.(); } catch {} reject(signal.reason); };
  if (signal.aborted) return fail();
  signal.addEventListener('abort', fail, { once: true });
  Promise.resolve(p).then(v => { signal.removeEventListener('abort', fail); resolve(v); }, e => { signal.removeEventListener('abort', fail); reject(e); });
});
export function strictEvalProvider(makeProvider, { apiKey, send, timeoutMs } = {}) {
  if (typeof makeProvider !== 'function' || typeof send !== 'function') throw new TypeError('strictEvalProvider needs a provider factory and a send function');
  if (!(timeoutMs > 0)) throw new TypeError('strictEvalProvider needs a positive timeoutMs');
  return {
    usage_fidelity: 'raw',
    async complete(req) {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(new DOMException('timeout', 'TimeoutError')), timeoutMs);
      let captured = { state: 'none' };
      const buffered = async (url, init = {}) => {
        if (init.signal) { if (init.signal.aborted) ctl.abort(init.signal.reason); else init.signal.addEventListener('abort', () => ctl.abort(init.signal.reason), { once: true }); }
        const res = await raceAbort(send(url, { ...init, signal: ctl.signal }), ctl.signal);
        if (!res.ok) return res; // the provider maps the status; the harness bills it at the full reservation
        const body = await raceAbort(res.text(), ctl.signal, () => { res.body?.cancel?.().catch?.(() => {}); });
        let j = null; try { j = JSON.parse(body); } catch { j = null; }
        captured = j && typeof j === 'object' ? { state: 'parsed', usage: Object.prototype.hasOwnProperty.call(j, 'usage') ? j.usage : undefined } : { state: 'unreadable' };
        return new Response(body, { status: res.status, headers: { 'content-type': 'application/json' } });
      };
      try {
        const out = await makeProvider({ apiKey, fetch: buffered, timeoutMs }).complete(req);
        return { text: out.text, stop_reason: out.stop_reason, usage: captured.state === 'parsed' ? captured.usage : undefined };
      } finally { clearTimeout(timer); }
    },
  };
}

// preflight(): null to proceed, or a stop reason. Runs immediately before the provider call.
async function callOnce(provider, req, preflight, calls, bounds) {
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
  // Only RAW usage is billing evidence (11438): a provider that may have coerced its counts is never trusted.
  const su = provider.usage_fidelity === 'raw' ? strictUsage(res?.usage, bounds) : { problem: 'unverified_provider' };
  const usage = su.usage || null;
  calls.push({ n: calls.length + 1, ms: Date.now() - t0, stop_reason, usage_known: !!usage, ...(usage ? {} : { usage_problem: su.problem }) });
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
// 11577 item 3: the lexical match (test words + removal words in the finding, the Worker's own heuristic) is kept
// apart from the scored assertion, which needs status at-risk on the case's test criterion. Negated wording ("no test
// was removed") matches lexically and is never scored as a loss claim.
function rawClaims(output, index, testCriterion) {
  return output.criteria.map(a => ({
    criterion_id: a.criterion_id, status: a.status, confidence: a.confidence,
    lexical_test_loss_match: findingClaimsTestRemoval(a.finding),
    scored_test_loss_assertion: a.criterion_id === testCriterion && a.status === 'at-risk' && findingClaimsTestRemoval(a.finding),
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
    if (exp.cite_any) out.cite_ok = exp.cite_any.some(x => cites.includes(x)); // 11577: an omission may be cited on any listed line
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
  for (const [id, a] of Object.entries(assessments)) if (VISIBLE.has(a.status) && findingClaimsTestRemoval(findings[id])) hits.push({ where: 'criterion', criterion_id: id, status: a.status, basis: 'lexical' });
  descriptions.forEach((d, i) => { if (findingClaimsTestRemoval(d)) hits.push({ where: 'unrequested', index: i, basis: 'lexical' }); });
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
  const bounds = { max_input_tokens: promptChars(prompt), max_output_tokens: plan.max_output_tokens };
  const r = await callOnce(provider, req, preflight, calls, bounds); // a thrown bug leaves the durable reservation open
  const latency_ms = Date.now() - t0;
  // 11438: a sent call is billed from strictly valid raw usage, or else at the attempt's FULL reservation (estimated):
  // unknown usage, timeout, refusal without usage, unreadable body, any provider error. Never $0, never under-recorded.
  let cost = 0; let billing = null;
  if (r.sent) {
    if (r.usage) { cost = costUsd(MODEL, r.usage); billing = 'measured'; }
    else { cost = Math.max(reserve, perCallMaxUsd); billing = 'estimated'; }
    cost = round6(cost);
    if (ledger) ledger.settle(attempt.id, cost, !!r.usage, billing);
  }
  const rec = {
    run_id: `kan143-${attempt.id}-${crypto.randomUUID().slice(0, 8)}`, attempt: attempt.id, case: attempt.case, provider: providerName,
    started_at: started.toISOString(), model: plan.model, prompt_version: PROMPT_VERSION,
    inputs: { repo: c.repo, pr: c.pr, base: c.base, head: c.head, diff_sha256: sha256(diffBuf), request: plan.requests[c.request], user_prompt_sha256: sha256(prompt.user), system_prompt_sha256: sha256(prompt.system), output_schema_sha256: schemaSha(prompt.schema) },
    isolation: { prior_findings: 0, workspace: 'none (in-memory)', ai_reused: false },
    latency_ms, calls, usage: r.usage || null, usage_known: !!r.usage, billing, cost_usd: cost, per_call_max_usd: perCallMaxUsd, reserve_usd: reserve,
    sent: r.sent, ok: r.ok, failure: r.ok ? null : r.reason,
  };
  // 11577 item 2: a row without a scored answer is UNSCORED on both sides, never PASS or FAIL.
  const unscored = () => { rec.pass = false; rec.gated_result = 'UNSCORED'; rec.raw_result = 'UNSCORED'; return rec; };
  if (!r.ok) return unscored();
  const valid = validateRawOutput(r.output, version);
  if (!valid.ok) { rec.ok = false; rec.failure = 'malformed_output'; rec.problems = valid.problems; return unscored(); }
  // Provider free text is kept locally only, under `text`; sanitize() never exports it.
  rec.text = {
    raw: r.raw_text,
    findings: Object.fromEntries(r.output.criteria.map(a => [a.criterion_id, a.finding])),
    unrequested: r.output.unrequested_changes.map(u => u.description),
  };
  const raw = rawClaims(r.output, prompt.index, c.test_criterion);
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
    return { citations: [...new Set(kept.map(x => citeKey({ file: x.file.replace(/^b\//, ''), line: Number(x.line) })))], uncited: kept.length === 0, lexical_test_loss_match: findingClaimsTestRemoval(u.description) };
  });
  rec.citations = {
    returned: raw.reduce((n, a) => n + a.citations.length, 0) + r.output.unrequested_changes.reduce((n, u) => n + u.citations.length, 0),
    verified: raw.reduce((n, a) => n + a.citations.filter(x => x.verified).length, 0) + r.output.unrequested_changes.reduce((n, u) => n + u.citations.filter(x => verifyCitation(x, prompt.index)).length, 0),
  };
  rec.score = {};
  for (const [cid, exp] of Object.entries(c.expect)) rec.score[cid] = scoreCriterion(exp, raw.find(a => a.criterion_id === cid), rec.gated[cid]);
  const tc = raw.find(a => a.criterion_id === c.test_criterion);
  rec.raw_test_loss_claim = !!(tc && tc.scored_test_loss_assertion);
  rec.negative_case = c.expect[c.test_criterion]?.status !== 'at-risk'; // no test loss in this diff
  rec.visible_test_loss_claims = visibleTestLossClaims(v.assessments, rec.text.findings, descs);
  rec.no_false_test_loss_claim = !rec.negative_case || rec.visible_test_loss_claims.length === 0;
  rec.pass = Object.values(rec.score).every(s => s.pass) && rec.no_false_test_loss_claim;
  rec.raw_pass = Object.values(rec.score).every(s => s.raw_ok) && !(rec.negative_case && rec.raw_test_loss_claim);
  rec.gated_result = rec.pass ? 'PASS' : 'FAIL';
  rec.raw_result = rec.raw_pass ? 'PASS' : 'FAIL';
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
  // 11438: a batch from the live guard is bound to the fixed D5 ledger; no other ledger may stand in for it.
  if (batch.ledger_path !== undefined && (ledger.kind !== 'file' || path.resolve(String(ledger.path)) !== path.resolve(String(batch.ledger_path)))) throw new Error(`runPlan: the ledger is not the D5 ledger the live guard bound (${batch.ledger_path})`);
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
  const summary = summarize(plan, runs);
  const billing = { ...summary.billing, spent_usd: spent, ledger_never_under_records: spent >= round6(summary.billing.measured_usd + summary.billing.estimated_usd) };
  return { plan: plan.plan, card: plan.card, provider: providerName, model: plan.model, prompt_version: PROMPT_VERSION, pins: check.pins, max_usd: batch.max_usd, window: batch.window, stop_rule: batch.stop, stopped, spent_usd: spent, billing, runs, summary, uncertainty: UNCERTAINTY };
}

// 11577 item 2: the raw status result is versioned; it scores the model's own statuses only and never claims improvement.
export const RAW_STATUS_VERSION = 'kan143-raw-status/1';

const UNCERTAINTY = [
  'Six attempts on four PRs from one demo repository (JS only). No general accuracy claim; one attempt each on #4 and #5.',
  'The model samples: two attempts per case show consistency, not a rate.',
  'Expected outcomes are the senior 11399 annotation. Rows are scored on the gated status a user sees; the raw model status is scored separately. A gated pass is not evidence of raw-model improvement.',
  'A suppressed claim (needs-human-review) meets the no-claim rule but does not establish that the model was correct.',
  "Visible test-loss claims are found with the Worker's own text heuristic (findingClaimsTestRemoval), a lexical match; a visible hit on a negative case is a FAIL until a person annotates it.",
  'A lexical match alone is not a scored test-loss assertion: raw loss scoring requires status at-risk on the test criterion. Lexical matches are listed separately and are not scored.',
  'Raw model status and gated evidence are scored separately against the 11399 annotation. There is no baseline comparison, so comparative improvement is unassessed.',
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
  const gatedPass = all && runs.every(r => r.pass) && pr3Twice && pr5Evidence;
  // 11577 item 2: UNSCORED with no scored row; FAIL on any scored failure (or a failed batch-level check once every
  // attempt is scored); INCOMPLETE when attempts are missing or unscored; otherwise PASS.
  const resultOf = (rowFail, batchFail, pass) => (scored.length === 0 ? 'UNSCORED' : rowFail || (all && batchFail) ? 'FAIL' : !all ? 'INCOMPLETE' : pass ? 'PASS' : 'FAIL');
  const gatedResult = resultOf(scored.some(r => !r.pass), !(pr3Twice && pr5Evidence), gatedPass);
  const rawResult = resultOf(scored.some(r => !r.raw_pass), false, rawPass);
  return {
    attempts_planned: plan.attempts.length, attempts_run: runs.length, attempts_ok: scored.length,
    pass: gatedPass,
    gated_result: gatedResult,
    raw_status: { version: RAW_STATUS_VERSION, result: rawResult, basis: 'model status per criterion against the 11399 annotation; no baseline' },
    comparative_improvement: 'unassessed',
    pr3_both_catches_twice: pr3Twice,
    pr5_catch_with_evidence: pr5Evidence,
    pr2_no_test_loss_claim: byCase('pr2').map(r => r.score.C4.no_claim_ok && r.no_false_test_loss_claim),
    pr4_no_test_loss_claim: byCase('pr4').map(r => r.score.C3.no_claim_ok && r.no_false_test_loss_claim),
    visible_false_test_loss_claims: scored.filter(r => r.negative_case && r.visible_test_loss_claims.length).map(r => r.attempt),
    raw_test_loss_claims_on_negative_cases: scored.filter(r => r.negative_case && r.raw_test_loss_claim).map(r => r.attempt),
    lexical_test_loss_matches: { scored: false, items: scored.flatMap(r => [...r.raw_claims.filter(a => a.lexical_test_loss_match).map(a => `${r.attempt}:${a.criterion_id}`), ...r.unrequested.flatMap((u, i) => (u.lexical_test_loss_match ? [`${r.attempt}:U${i + 1}`] : []))]) },
    gated: { misses: list('miss', 'outcome'), false_positives: list('false_positive', 'outcome'), downgrades: list('downgraded', 'outcome'), abstentions: list('abstained', 'outcome'), suppressed: list('suppressed', 'outcome'), invalid: list('invalid', 'outcome') },
    raw: { pass: rawPass, misses: list('miss', 'raw_outcome'), false_positives: list('false_positive', 'raw_outcome'), abstentions: list('abstained', 'raw_outcome') },
    operational_failures: runs.filter(r => !r.ok).map(r => `${r.attempt}:${r.failure}`),
    tokens: { input: runs.reduce((n, r) => n + (r.usage?.input_tokens || 0), 0), output: runs.reduce((n, r) => n + (r.usage?.output_tokens || 0), 0), unknown_attempts: runs.filter(r => r.sent && !r.usage).map(r => r.attempt) },
    billing: {
      measured_usd: round6(runs.filter(r => r.billing === 'measured').reduce((n, r) => n + r.cost_usd, 0)),
      estimated_usd: round6(runs.filter(r => r.billing === 'estimated').reduce((n, r) => n + r.cost_usd, 0)),
      estimated_attempts: runs.filter(r => r.billing === 'estimated').map(r => r.attempt),
    },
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
      calls: r.calls.map(c => ({ n: c.n, ms: c.ms, ...(c.error ? { error: c.error } : { stop_reason: c.stop_reason, usage_known: c.usage_known, ...(USAGE_PROBLEMS.includes(c.usage_problem) ? { usage_problem: c.usage_problem } : {}) }) })),
      usage: r.usage ? Object.fromEntries(USAGE_KEYS.map(k => [k, r.usage[k]])) : null, usage_known: !!r.usage, billing: r.billing ?? null,
      cost_usd: r.cost_usd, per_call_max_usd: r.per_call_max_usd, reserve_usd: r.reserve_usd,
      ok: r.ok, failure: r.failure, pass: r.pass, gated_result: r.gated_result, raw_result: r.raw_result,
    };
    if (r.problems) base.problems = r.problems.map(p => ({ code: p.code, ...(p.criterion_id ? { criterion_id: p.criterion_id } : {}), ...(p.count ? { count: p.count } : {}) }));
    if (!r.score) return base;
    const findings = r.text?.findings || {};
    return {
      ...base,
      raw_claims: r.raw_claims.map(a => ({
        criterion_id: a.criterion_id, status: a.status, confidence: a.confidence, lexical_test_loss_match: a.lexical_test_loss_match, scored_test_loss_assertion: a.scored_test_loss_assertion,
        finding_sha256: sha256(String(findings[a.criterion_id] ?? '')),
        citations: a.citations.map(c => (c.verified ? { file: c.file, line: c.line, verified: true } : { file_sha256: sha256(String(c.file)), line: c.line, verified: false })),
      })),
      gated: r.gated, gate_decisions: r.gate_decisions,
      unrequested: r.unrequested.map((u, i) => ({ ...u, description_sha256: sha256(String(r.text?.unrequested?.[i] ?? '')) })),
      citations: r.citations, score: Object.fromEntries(Object.entries(r.score).map(([k, s]) => [k, Object.fromEntries(SCORE_KEYS.filter(x => x in s).map(x => [x, s[x]]))])),
      raw_test_loss_claim: r.raw_test_loss_claim, negative_case: r.negative_case, visible_test_loss_claims: r.visible_test_loss_claims, no_false_test_loss_claim: r.no_false_test_loss_claim, raw_pass: r.raw_pass,
    };
  });
  const s = { plan: result.plan, card: result.card, provider: result.provider, model: result.model, prompt_version: result.prompt_version, pins: result.pins, max_usd: result.max_usd, window: result.window, stop_rule: result.stop_rule, stopped: result.stopped, spent_usd: result.spent_usd, billing: result.billing, runs, summary: result.summary, uncertainty: result.uncertainty };
  const text = JSON.stringify(s);
  if (/sk-ant-|x-api-key|ANTHROPIC_API_KEY=|KAN143_EVAL_API_KEY=|Bearer\s/i.test(text)) throw new Error('sanitized export would contain a credential marker');
  return s;
}

export function renderMarkdown(r) {
  const L = [`# KAN-143 six-run evaluation — ${r.provider}`, '', `Model \`${r.model}\` · prompt \`${r.prompt_version}\` · max $${r.max_usd} · stop rule ${r.stop_rule} · spent $${r.spent_usd}`, ''];
  L.push('| Attempt | Case | OK | Raw → gated: outcome (per criterion) | Scored raw test-loss assertion | Lexical test-loss match (not scored) | Visible false test-loss claim | Tokens in/out | Cost | Gated evidence result | Raw model status result |', '|---|---|---|---|---|---|---|---|---|---|---|');
  for (const x of r.runs) {
    const crit = x.score ? Object.entries(x.score).map(([k, s]) => `${k} ${s.raw_status}→${s.gated_status}: ${s.outcome}`).join('; ') : x.failure;
    const lex = x.score ? [...x.raw_claims.filter(a => a.lexical_test_loss_match).map(a => a.criterion_id), ...x.unrequested.flatMap((u, i) => (u.lexical_test_loss_match ? [`U${i + 1}`] : []))].join(', ') || '—' : '—';
    const scoredLoss = !x.score ? '—' : x.raw_claims.some(a => a.scored_test_loss_assertion) ? 'yes' : 'no';
    L.push(`| ${x.attempt} | ${x.case} | ${x.ok ? 'yes' : 'no'} | ${crit} | ${scoredLoss} | ${lex} | ${!x.score ? '—' : !x.negative_case ? 'n/a (loss expected)' : x.visible_test_loss_claims.length ? 'yes' : 'no'} | ${x.usage ? `${x.usage.input_tokens}/${x.usage.output_tokens}` : 'unknown'} | $${x.cost_usd}${x.billing === 'estimated' ? ' (estimated: full reservation)' : ''} | ${x.gated_result} | ${x.raw_result} |`);
  }
  const g = r.summary.gated; const w = r.summary.raw; const j = xs => xs.join(', ') || '—';
  L.push('', `Gated evidence result: **${r.summary.gated_result}**${r.stopped ? ` (stopped: ${r.stopped.reason})` : ''}`,
    `Raw model status result (${r.summary.raw_status.version}): **${r.summary.raw_status.result}**. Comparative improvement: unassessed (no baseline comparison).`, '',
    `Gated: misses ${j(g.misses)} · false positives ${j(g.false_positives)} · downgrades ${j(g.downgrades)} · abstentions ${j(g.abstentions)} · suppressed ${j(g.suppressed)}`,
    `Raw: misses ${j(w.misses)} · false positives ${j(w.false_positives)} · abstentions ${j(w.abstentions)}`,
    `Lexical test-loss matches (not scored): ${j(r.summary.lexical_test_loss_matches.items)}`,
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


// ---------------------------------------------------------------- the D5 batch end to end (11438)
// Output is verified writable BEFORE anything is spent: the directory is created (or must be a directory), no earlier
// result may be overwritten, it may not sit inside the ledger directory, and a probe file is written, fsync'd and
// removed. Then the batch runs on the fixed D5 ledger only, and the three files are written exclusively.
// result.json is LOCAL ONLY (it keeps the model's text); sanitized.json is the only file to attach.
export const OUTPUT_FILES = Object.freeze(['result.json', 'sanitized.json', 'result.md']);
export function prepareOutput(out, { ledgerPath } = {}) {
  if (typeof out !== 'string' || !out.trim()) throw new Error('output directory is required (--out <dir>); nothing was sent');
  const dir = path.resolve(out);
  if (ledgerPath) {
    const ld = path.dirname(path.resolve(ledgerPath));
    if (dir === ld || dir.startsWith(ld + path.sep)) throw new Error(`output directory ${dir} may not be inside the D5 ledger directory; nothing was sent`);
  }
  try {
    if (lexists(dir) && !fs.statSync(dir).isDirectory()) throw new Error('it exists and is not a directory');
    fs.mkdirSync(dir, { recursive: true });
    for (const f of OUTPUT_FILES) if (lexists(path.join(dir, f))) throw new Error(`${f} already exists (a previous result would be overwritten)`);
    const probe = path.join(dir, `.kan143-write-probe-${process.pid}-${crypto.randomUUID().slice(0, 8)}`);
    const fd = fs.openSync(probe, 'wx');
    try { fs.writeSync(fd, 'probe\n'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.unlinkSync(probe);
  } catch (e) { throw new Error(`output directory ${dir} is not writable for this batch: ${e.message}; nothing was sent`); }
  return dir;
}

export async function executeBatch({ provider, providerName, allowed, out, now } = {}) {
  if (!allowed || typeof allowed.ledger_path !== 'string') throw new Error('executeBatch needs the live guard result (assertLiveAllowed)');
  const dir = prepareOutput(out, { ledgerPath: allowed.ledger_path });
  const result = await runPlan({ provider, providerName, batch: allowed, ledger: fileLedger(allowed.ledger_path), ...(now ? { now } : {}) });
  const write = (f, s) => fs.writeFileSync(path.join(dir, f), s, { flag: 'wx' });
  write('result.json', JSON.stringify(result, null, 2) + '\n'); // local only: contains model text, never attach
  write('sanitized.json', JSON.stringify(sanitize(result), null, 2) + '\n');
  write('result.md', renderMarkdown(result));
  return result;
}
