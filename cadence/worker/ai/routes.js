// AI review endpoints (KAN-139/142), mounted into domain.js ROUTES via aiRoutes(helpers).
//   GET  /api/ai                 switch state, reasons, caps (proposed or configured), pricing, usage
//   POST /api/reviews/:id/ai     runs one bounded, advisory AI review of that review's PR head
// deps.ai = { config, reasons?, provider, ledger, sleep } (makeAiDeps in the Worker; fakes in tests).
// Privacy: console output is ids + error codes only. Prompts, diffs, model text and keys are never logged.

import { readAiConfig, CAPS_LABEL } from './config.js';
import { safeCode } from '../log.js';
import { reconcileReassessment, reassessmentBatch, shownFiles, reviewView } from '../rereview.js';
import { PRICING, PRICING_SOURCE, PRICING_READ_AT, costUsd, maxCallCostUsd, round6 } from './pricing.js';
import { buildPrompt, parseModelJson, validateOutput, gateTestFindings, AI_FINDING_LABEL, PROMPT_VERSION, GATED_STATUS } from './review.js';
import { compactAnalysis } from '../testpreserve.js';
import { userUsage, userReserve, userSettle, ledgerClient } from './ledger.js';
import { anthropicProvider } from './provider.js';
import { createReviewModel } from './model.js';
import { draftCriteria, buildDraftPrompt, DRAFT_NOTE, MAX_INTENT } from './draft.js'; // KAN-152 M3 (flag off everywhere) // KAN-152: providers are built through the ReviewModel factory (Anthropic only today)

export const MAX_ATTEMPTS = 2; // one retry, shared by malformed output and 429/5xx
// KAN-139 11350: admitted runs per review identity (the first run plus explicit retries of failed attempts).
export const MAX_RUNS_PER_REVIEW = 3;
export const BACKOFF_MS = 2000;
// KAN-139 11363: a "running" AI mark is in flight only while it is fresh (the provider window: every attempt's timeout
// plus a minute). An older mark is expired (a crashed or abandoned run): it never blocks, and never wins canonical
// selection over a completed result. Shared by creation dedupe and AI admission (domain.js canonicalOf).
export function runningFreshFn(deps) {
  const config = deps?.ai?.config || readAiConfig({});
  const nowMs = Date.parse(deps.now());
  return x => {
    const ms = x && x.ai && x.ai.status === 'running' ? Date.parse(x.ai.started_at) : NaN;
    return Number.isFinite(ms) && nowMs - ms < config.timeout_ms * MAX_ATTEMPTS + 60000;
  };
}
export const INCOMPLETE_TEXT = 'The stored AI result for this PR head is incomplete (it has no run id), so it cannot be reused. No model was called and nothing was reserved. To run AI review again, send this request with {"rerun_incomplete": true} on the canonical review; the run goes through the normal caps and is charged like any run.';
export const AI_DONE_NOTE = 'AI review is advisory: it never passes a criterion or completes a review.';
const CAP_TEXT = {
  user_daily_usd: 'your daily AI spending cap', user_daily_reviews: 'your daily AI review cap',
  global_daily_usd: 'the service-wide daily AI spending cap', global_monthly_usd: 'the service-wide monthly AI spending cap',
  caps_missing: 'the AI caps (not configured)', invalid: 'the AI caps',
};
const FAIL_TEXT = {
  provider_rate_limited: 'The model provider rate-limited this request twice.',
  provider_unavailable: 'The model provider was unavailable twice.',
  provider_timeout: 'The model did not answer in time.',
  provider_refused: 'The model declined to review this diff.',
  malformed_output: 'The model returned malformed JSON twice.',
  provider_auth: 'The model provider rejected the server credentials.',
  provider_bad_request: 'The model provider rejected the request.',
  provider_error: 'The model provider returned an unexpected response.',
};
const REASON_FOR = { rate_limited: 'provider_rate_limited', server: 'provider_unavailable', timeout: 'provider_timeout', refused: 'provider_refused', auth: 'provider_auth', bad_request: 'provider_bad_request', bad_response: 'provider_error' };

const errJson = (status, code, message, extra = {}) => ({ status, json: { error: { code, message, ...extra } } });

// Only a signed-in GitHub user (KAN-135 deps.user with a numeric github_id) may run AI review.
// Guest workspaces never reach the model, whatever the env switches say.
export const SIGN_IN_REASON = Object.freeze({ code: 'sign_in_required', message: 'Sign in with GitHub to use AI review; guest workspaces never reach the model.' });
export const signedInUser = user => (user && Number.isSafeInteger(user.github_id) && user.github_id > 0 ? user : null);
export const userKey = user => (signedInUser(user) ? 'gh:' + user.github_id : null);

// The gate: every condition, in one place. enabled only if ALL hold.
export function aiGate(env = {}, user) {
  const config = readAiConfig(env);
  const reasons = [];
  if (!signedInUser(user)) reasons.push({ ...SIGN_IN_REASON });
  reasons.push(...config.reasons);
  if (!env.USAGE) reasons.push({ code: 'ledger_unbound', message: 'The global usage ledger (USAGE Durable Object binding) is not configured.' });
  return { config, reasons, enabled: reasons.length === 0 };
}

// Worker wiring. The real provider is constructed ONLY when the gate is open (signed in + every switch).
export function makeAiDeps(env = {}, user, { fetch } = {}) {
  const { config, reasons } = aiGate(env, user);
  return {
    config,
    reasons,
    ledger: env.USAGE ? ledgerClient(env.USAGE) : null,
    provider: reasons.length === 0 ? createReviewModel(env, config, { anthropic: anthropicProvider, ...(fetch ? { fetch } : {}) }) : null,
    sleep: ms => new Promise(r => setTimeout(r, ms)),
  };
}

function switchState(ai, user) {
  const config = ai?.config || readAiConfig({});
  const reasons = [...(ai?.reasons || config.reasons)];
  if (!signedInUser(user) && !reasons.some(r => r.code === 'sign_in_required')) reasons.unshift({ ...SIGN_IN_REASON });
  if (!reasons.length && !ai?.provider) reasons.push({ code: 'no_provider', message: 'No model provider is configured.' });
  if (!reasons.length && !ai?.ledger) reasons.push({ code: 'ledger_unbound', message: 'The global usage ledger (USAGE Durable Object binding) is not configured.' });
  return { config, reasons, enabled: reasons.length === 0 };
}

async function status(state, deps) {
  const { config, reasons, enabled } = switchState(deps.ai, deps.user);
  const at = deps.now();
  let global = null;
  if (deps.ai?.ledger) { try { global = await deps.ai.ledger.status({ at }); } catch { global = null; } }
  return {
    status: 200,
    json: {
      ai: {
        enabled, beta_off: !!config.beta_off, reasons, model: config.model, advisory: true,
        pricing: { model: config.model, ...PRICING[config.model], source: PRICING_SOURCE, read_at: PRICING_READ_AT },
        caps: config.caps, caps_status: config.caps_status,
        caps_label: config.caps_status === 'proposed' ? CAPS_LABEL : 'configured by the owner',
        proposed_caps: config.proposed_caps, free_allowance: config.free_allowance,
        limits: { max_input_tokens: config.max_input_tokens, max_output_tokens: config.max_output_tokens, timeout_ms: config.timeout_ms, max_attempts: MAX_ATTEMPTS },
        usage: { user: userUsage(state, at, userKey(deps.user)), global },
      },
    },
  };
}

// Prior AI findings for re-assessment: only from earlier heads of the SAME pull request (same owner/repo/number,
// or the same fixture PR). Different PRs linked to one request are independent (KAN-143). Follows the KAN-140
// re-review chain (review.previous_review_id, set when a re-review binds a new head and supersedes the old
// review) back to the nearest review of an older head of that PR with a completed AI run. Without a chain
// (a review started by hand), falls back to the most recent earlier-head review of the same PR in the same request.
const prOf = (state, x) => {
  const q = state.requests.find(y => y.id === x.request_id);
  const l = q && q.links.find(y => y.id === x.link_id);
  return l ? `${l.source === 'fixture' ? 'fixture' : 'github'}:${l.pr.owner}/${l.pr.repo}#${l.pr.number}`.toLowerCase() : null;
};
function priorFindings(state, r, h) {
  const byId = id => (id ? state.reviews.find(x => x.id === id) : null);
  // KAN-140 11351: a re-review carries the earlier AI findings itself (prior head and identity kept through several
  // pushes); exactly those are reassessed, by their stable identity.
  if (r.previous_review_id && Array.isArray(r.carried_findings)) {
    // Senior 11365 c: the same bounded batch reconcileReassessment counts as assessed; the rest stays pending.
    const list = reassessmentBatch(r.carried_findings).map(p => ({
      id: p.identity || p.id, review_id: p.prior_review_id ?? null, head_sha: p.prior_head_sha ?? null, criterion_id: p.criterion_id ?? null,
      status: p.status ?? null, text: p.text, file: p.prior_citation ? p.prior_citation.file : null, line: p.prior_citation ? p.prior_citation.line : null,
    }));
    return { prev: byId(r.previous_review_id), list };
  }
  const key = prOf(state, r);
  const samePr = x => key !== null && x.request_id === r.request_id && prOf(state, x) === key;
  const aiDone = x => x && x.head_sha !== r.head_sha && h.validDone(x) && samePr(x); // senior 11375: same predicate
  let prev = null;
  const seen = new Set([r.id]);
  for (let p = byId(r.previous_review_id); p && !seen.has(p.id); p = byId(p.previous_review_id)) {
    seen.add(p.id);
    if (aiDone(p)) { prev = p; break; }
  }
  if (!prev && !r.previous_review_id) prev = state.reviews.find(x => x !== r && aiDone(x)) || null;
  if (!prev) return { prev: null, list: [] };
  const list = (prev.findings || []).filter(f => f.kind === 'ai' && (f.status === 'at-risk' || f.status === GATED_STATUS || f.subkind === 'unrequested')).slice(0, 30)
    .map(f => ({ id: f.id, review_id: prev.id, head_sha: prev.head_sha, criterion_id: f.criterion_id ?? null, status: f.status ?? null, text: f.text, file: f.file, line: f.line }));
  return { prev, list };
}

async function callModel(ai, prompt, config, perCallUsd) {
  const usage = { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
  const req = { model: config.model, max_tokens: config.max_output_tokens, system: prompt.system, user: prompt.user, schema: prompt.schema };
  let attempts = 0;
  let estimatedUsd = 0;
  const done = (x) => ({ usage, attempts, estimatedUsd, ...x });
  while (attempts < MAX_ATTEMPTS) {
    attempts++;
    let res;
    try { res = await ai.provider.complete(req); }
    catch (e) {
      const kind = e && e.kind ? e.kind : 'server';
      if ((kind === 'rate_limited' || kind === 'server') && attempts < MAX_ATTEMPTS) {
        await ai.sleep(Math.min(e && e.retryAfterMs ? e.retryAfterMs : BACKOFF_MS, 10000));
        continue;
      }
      // A timed-out call may still have been billed: charge it at the per-call maximum.
      if (kind === 'timeout') estimatedUsd += perCallUsd;
      return done({ ok: false, reason: REASON_FOR[kind] || 'provider_error' });
    }
    for (const k of Object.keys(usage)) usage[k] += Number(res?.usage?.[k]) > 0 ? Number(res.usage[k]) : 0;
    if (res && res.stop_reason === 'refusal') return done({ ok: false, reason: 'provider_refused' });
    const parsed = parseModelJson(res && res.text);
    if (parsed) return done({ ok: true, output: parsed });
    if (attempts >= MAX_ATTEMPTS) return done({ ok: false, reason: 'malformed_output' });
  }
  return done({ ok: false, reason: 'provider_error' });
}

async function runAi(state, deps, h, id, b) {
  const { config, reasons, enabled } = switchState(deps.ai, deps.user);
  if (!enabled && reasons.some(r => r.code === 'sign_in_required')) return errJson(403, 'sign_in_required', SIGN_IN_REASON.message, { reasons });
  if (!enabled) return errJson(403, 'ai_disabled', 'AI review is switched off: ' + reasons.map(r => r.message).join(' '), { reasons });
  const who = userKey(deps.user);
  const { r, q, link } = h.reviewParts(state, id);
  if (r.stale) return errJson(409, 'review_stale', 'This review is stale: ' + r.stale_reason + ' Start a new review.');
  if (!q || !link) return errJson(409, 'link_missing', 'The request or link for this review no longer exists.');
  // KAN-139 11350: atomic provider admission across every current review of the same identity (legacy duplicates
  // included). From here to the "running" mark below there is no await, so within one Durable Object a concurrent
  // call always sees the mark: one admitted run, before any budget reservation or provider call.
  const group = h.currentDuplicates(state, h.reviewIdentity(state, r));
  if (!group.includes(r)) group.push(r);
  // KAN-139 11363: one shared deterministic selection (domain.js canonicalOf, also used by POST /api/reviews): a fresh
  // running record (in flight) first, else a valid completed result, else the oldest; expired running never wins.
  const canonical = h.canonicalOf(state, group, deps) || r;
  if (h.runningFreshFn(deps)(canonical)) return errJson(409, 'ai_running', 'An AI review of this PR head is already running.', { canonical_review_id: canonical.id });
  // A completed run is never re-run implicitly: its result is returned (no reservation, no provider call).
  // Senior 11375: "completed" is the same predicate selection uses (domain.js validDone: done WITH a run id).
  if (h.validDone(canonical))
    // Senior 11365 d: the reused result goes through the same normalized public view as every other response
    // (carried items pending/resolved exactly as the done record holds them; the stored record is not rewritten).
    return { status: 200, json: { review: reviewView(canonical), ai_reused: true, canonical_review_id: canonical.id } };
  // Senior 11375: a terminal "done" record without provenance (no run id) and no valid completed sibling: the state is
  // incomplete. It is reported, never reused and never rerun implicitly (no reservation, no provider call). The explicit
  // recovery is the same POST with {"rerun_incomplete": true}, which continues through normal admission and caps below.
  const incomplete = group.filter(x => x.ai && x.ai.status === 'done' && !h.validDone(x));
  if (incomplete.length && !(b && typeof b === 'object' && b.rerun_incomplete === true))
    return errJson(409, 'ai_incomplete', INCOMPLETE_TEXT, { canonical_review_id: canonical.id, incomplete_review_ids: incomplete.map(x => x.id) });
  if (canonical !== r)
    return errJson(409, 'duplicate_review', 'Another review of this same request version, PR, base and head already exists; run AI review there.', { canonical_review_id: canonical.id });
  const runs = group.reduce((n, x) => n + (Number.isInteger(x.ai_runs) ? x.ai_runs : 0), 0);
  if (runs >= MAX_RUNS_PER_REVIEW)
    return errJson(409, 'ai_retry_limit', `AI review was already attempted ${runs} times on this PR head; no further run is admitted. Review the criteria by hand.`, { canonical_review_id: r.id });
  const diff = state.diffs[r.id];
  if (!diff) return errJson(409, 'no_diff', 'This review has no stored diff.');
  const version = q.versions[r.version - 1];
  const { prev, list: prior } = priorFindings(state, r, h);
  const prompt = buildPrompt({ version, diff, prior, maxInputTokens: config.max_input_tokens });
  if (!prompt.budget_ok) return errJson(413, 'prompt_too_large', 'The approved request alone exceeds the AI input budget.');

  const at = deps.now();
  const runId = 'run_' + deps.randomId();
  const perCallUsd = maxCallCostUsd(config.model, prompt.cost_input_tokens, config.max_output_tokens);
  const reserveUsd = round6(perCallUsd * MAX_ATTEMPTS);
  const u = userReserve(state, { run_id: runId, review_id: r.id, usd: reserveUsd, at, user_id: who }, config.caps);
  if (!u.ok) return errJson(402, 'cap_reached', `AI review blocked: ${CAP_TEXT[u.cap]} is reached.`, { cap: u.cap, limit: u.limit ?? null });
  // Admission mark (still no await since the group check): concurrent calls now see "running".
  const before = { ai: r.ai, ai_status: r.ai_status };
  const unadmit = () => { r.ai = before.ai; r.ai_status = before.ai_status; };
  r.ai = { status: 'running', run_id: runId, started_at: at };
  r.ai_status = 'running';
  let g;
  try { g = await deps.ai.ledger.reserve({ id: runId, usd: reserveUsd, at, user: who }); }
  catch { unadmit(); userSettle(state, runId, { release: true }); console.warn('cadence ai failed', r.id, runId, 'ledger_unavailable'); return errJson(503, 'ledger_unavailable', 'The usage ledger is unavailable; no model was called.'); }
  if (!g || !g.ok) {
    unadmit();
    userSettle(state, runId, { release: true });
    const cap = (g && g.cap) || 'invalid';
    return errJson(402, 'cap_reached', `AI review blocked: ${CAP_TEXT[cap] || CAP_TEXT.invalid} is reached.`, { cap, limit: g?.limit ?? null });
  }
  // Integration (11363 + 11365): the running mark was set above, before any reservation (atomic admission); the
  // late-result path below restores `before` from that same mark.
  r.ai_runs = (Number.isInteger(r.ai_runs) ? r.ai_runs : 0) + 1; // admitted: the provider is called next
  let result;
  try { result = await callModel(deps.ai, prompt, config, perCallUsd); }
  catch { result = { ok: false, reason: 'provider_error', usage: {}, attempts: 1, estimatedUsd: perCallUsd }; }

  // Settle both ledgers: actual cost when tokens were billed (plus the conservative timeout charge), else release.
  const actual = costUsd(config.model, result.usage);
  const charge = round6(actual + (result.estimatedUsd || 0));
  const tokens = { input_tokens: result.usage.input_tokens || 0, output_tokens: result.usage.output_tokens || 0 };
  const estimated = (result.estimatedUsd || 0) > 0;
  const settleAt = deps.now();
  if (charge > 0) {
    userSettle(state, runId, { cost_usd: charge, ...tokens, estimated });
    try { await deps.ai.ledger.commit({ id: runId, usd: charge, at: settleAt }); } catch { console.warn('cadence ai failed', r.id, runId, 'ledger_commit'); }
  } else {
    userSettle(state, runId, { release: true });
    try { await deps.ai.ledger.release({ id: runId }); } catch { console.warn('cadence ai failed', r.id, runId, 'ledger_release'); }
  }
  const usage = { ...tokens, cost_usd: charge, estimated };

  if (!state.reviews.includes(r)) return { ...errJson(410, 'review_deleted', 'The review was deleted while the AI review ran.'), persist: true };
  // KAN-140 11351: a late result for a head that was superseded (or a review that went stale) while the model ran is
  // ignored: nothing is written to the old review and the newer review's carried items stay as they are.
  if (r.stale || r.superseded_by) {
    r.ai = before.ai; r.ai_status = before.ai_status;
    if (r.ai === undefined) delete r.ai;
    h.event(state, deps, 'review.ai_ignored', r.id, 'AI result ignored: the PR head moved while it ran');
    console.warn('cadence ai ignored', r.id, runId, 'review_stale');
    return { ...errJson(409, 'review_stale', 'The pull request head moved while the AI review ran, so its result was not recorded. Run AI review on the latest review.'), persist: true };
  }

  if (!result.ok) {
    r.ai = { status: 'ai_failed', run_id: runId, model: config.model, at: settleAt, attempts: result.attempts, reason: result.reason, message: FAIL_TEXT[result.reason] || FAIL_TEXT.provider_error, retryable: true, usage, advisory: true };
    r.ai_status = 'ai_failed';
    h.event(state, deps, 'review.ai_failed', r.id, 'AI review failed: ' + result.reason);
    console.warn('cadence ai ' + (result.reason === 'provider_refused' ? 'refused' : 'failed'), r.id, runId, safeCode(result.reason));
    return { status: 502, json: { error: { code: 'ai_failed', message: r.ai.message + ' The review is still usable; you can retry.', reason: result.reason, retryable: true }, review: reviewView(r) }, persist: true };
  }

  const v = validateOutput(result.output, { version, index: prompt.index, prior });
  // KAN-143 (senior 11205): test-removal findings need deterministic evidence of lost coverage; otherwise
  // needs-human-review, with the model's status and text kept as recorded.
  const gated = gateTestFindings(v.assessments, { version, analysis: prompt.test_analysis });
  r.findings = (r.findings || []).filter(f => f.kind !== 'ai');
  const fid = () => 'fnd_' + deps.randomId();
  for (const item of r.items) {
    const a = v.assessments[item.criterion_id];
    if (!a) continue;
    const c0 = a.citations[0];
    item.ai = { ...a, line_ref: c0 ? `${c0.file}:${c0.line}` : null, advisory: true, run_id: runId, at: settleAt };
    if (a.status === 'at-risk' || a.status === 'cannot-tell' || a.status === GATED_STATUS) {
      r.findings.push({ id: fid(), kind: 'ai', criterion_id: item.criterion_id, status: a.status, confidence: a.confidence, file: c0 ? c0.file : null, line: c0 ? c0.line : null, citations: a.citations, uncited: a.uncited, text: a.finding, fixture: false, label: AI_FINDING_LABEL, run_id: runId,
        ...(a.gate ? { model_status: a.model_status, gate: a.gate } : {}) });
    }
  }
  for (const u2 of v.unrequested) {
    const c0 = u2.citations[0];
    r.findings.push({ id: fid(), kind: 'ai', subkind: 'unrequested', criterion_id: null, status: null, file: c0 ? c0.file : null, line: c0 ? c0.line : null, citations: u2.citations, uncited: u2.uncited, text: 'Unrequested change: ' + u2.description, fixture: false, label: AI_FINDING_LABEL, run_id: runId });
  }
  r.ai = {
    status: 'done', run_id: runId, model: config.model, prompt_version: PROMPT_VERSION, at: settleAt, attempts: result.attempts, advisory: true,
    note: AI_DONE_NOTE, usage, truncation: prompt.truncation, unrequested: v.unrequested,
    reassessment: v.reassessment, prior_review_id: prev ? prev.id : null,
    test_analysis: compactAnalysis(prompt.test_analysis), gated,
  };
  // KAN-140 11351: reconcile the items carried from earlier heads by their identity (head-bound: this run read this head).
  // Senior 11365 a: only files shown in full on this head can support a resolution.
  r.ai.recheck = await reconcileReassessment(r, { reassessment: v.reassessment, truncation: prompt.truncation, shown: shownFiles(prompt.index, prompt.truncation), runId, at: settleAt });
  r.ai_status = 'done';
  r.ai_note = AI_DONE_NOTE;
  h.event(state, deps, 'review.ai', r.id, 'AI review (advisory) recorded');
  console.log('cadence ai done', r.id, runId);
  // Senior 11365 d: mutation responses return the same normalized public view as GET.
  return { status: 200, json: { review: reviewView(r) } };
}

// KAN-152 M3: POST /api/requests/draft { intent, context? } -> a draft the user edits. Nothing is stored except the usage
// ledger entry and an event; the request is created only by the ordinary POST /api/requests when the user saves.
export const DRAFT_MAX_OUTPUT_TOKENS = 2000;
async function draftRoute(state, deps, h, b) {
  if (!deps.draft) return errJson(403, 'draft_disabled', 'Drafting criteria from a sentence is switched off.');
  const { config, reasons, enabled } = switchState(deps.ai, deps.user);
  if (!enabled && reasons.some(r => r.code === 'sign_in_required')) return errJson(403, 'sign_in_required', SIGN_IN_REASON.message, { reasons });
  if (!enabled) return errJson(403, 'ai_disabled', 'Drafting uses the AI model, which is switched off: ' + reasons.map(r => r.message).join(' '), { reasons });
  const raw = b && typeof b === 'object' && !Array.isArray(b) ? b.intent : undefined;
  const intent = typeof raw === 'string' ? raw.trim() : '';
  if (!intent || intent.length > MAX_INTENT) return errJson(400, 'invalid_input', `Describe the change in one sentence (1-${MAX_INTENT} characters).`);
  const context = b.context;
  const prompt = buildDraftPrompt({ intent, context });
  const at = deps.now();
  const runId = 'run_' + deps.randomId();
  const who = userKey(deps.user);
  const perCallUsd = maxCallCostUsd(config.model, Math.ceil((prompt.system.length + prompt.user.length) / 2), DRAFT_MAX_OUTPUT_TOKENS);
  const reserveUsd = round6(perCallUsd * 2); // one repair at most
  const u = userReserve(state, { run_id: runId, review_id: null, kind: 'draft', usd: reserveUsd, at, user_id: who }, config.caps);
  if (!u.ok) return errJson(402, 'cap_reached', `Drafting blocked: ${CAP_TEXT[u.cap]} is reached.`, { cap: u.cap, limit: u.limit ?? null });
  let g;
  try { g = await deps.ai.ledger.reserve({ id: runId, usd: reserveUsd, at, user: who }); }
  catch { userSettle(state, runId, { release: true }); return errJson(503, 'ledger_unavailable', 'The usage ledger is unavailable; no model was called.'); }
  if (!g || !g.ok) { userSettle(state, runId, { release: true }); const cap = (g && g.cap) || 'invalid'; return errJson(402, 'cap_reached', `Drafting blocked: ${CAP_TEXT[cap] || CAP_TEXT.invalid} is reached.`, { cap, limit: g?.limit ?? null }); }

  const r = await draftCriteria(deps.ai.provider, { intent, context, model: config.model, maxTokens: DRAFT_MAX_OUTPUT_TOKENS });
  const tokens = { input_tokens: r.usage?.input_tokens || 0, output_tokens: r.usage?.output_tokens || 0 };
  const estimated = !r.ok && r.reason === 'provider_timeout'; // a timed-out call may still have been billed
  const charge = round6(costUsd(config.model, tokens) + (estimated ? perCallUsd : 0));
  if (charge > 0) { userSettle(state, runId, { cost_usd: charge, ...tokens, estimated }); try { await deps.ai.ledger.commit({ id: runId, usd: charge, at: deps.now() }); } catch { console.warn('cadence draft ledger_commit', runId); } }
  else { userSettle(state, runId, { release: true }); try { await deps.ai.ledger.release({ id: runId }); } catch { console.warn('cadence draft ledger_release', runId); } }
  const usage = { ...tokens, cost_usd: charge, estimated };
  if (!r.ok) {
    h.event(state, deps, 'request.draft_failed', null, 'Drafting criteria failed: ' + r.reason);
    console.warn('cadence draft failed', runId, safeCode(r.reason));
    return { status: 502, json: { error: { code: 'draft_failed', message: 'Cadence could not draft criteria this time. Write them yourself, or try again.', reason: r.reason, retryable: true }, usage }, persist: true };
  }
  h.event(state, deps, 'request.drafted', null, `Criteria drafted from a sentence (${r.draft.criteria.length}; not saved)`);
  console.log('cadence draft done', runId);
  return { status: 200, json: { draft: r.draft, origin: 'drafted', intent, note: DRAFT_NOTE, model: config.model, prompt_version: r.prompt_version, attempts: r.attempts, usage, advisory: true }, persist: true };
}

export function aiRoutes(h) {
  return [
    ['GET', /^\/api\/ai$/, (s, d) => status(s, d)],
    ['POST', /^\/api\/reviews\/([^/]+)\/ai$/, (s, d, b, [id]) => runAi(s, d, h, id, b)],
    ['POST', /^\/api\/requests\/draft$/, (s, d, b) => draftRoute(s, d, h, b)],
  ];
}
