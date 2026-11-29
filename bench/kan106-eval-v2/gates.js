/**
 * KAN-106 10838: the predeclared gates Q1-Q5, computed for ONE profile (one machine). Pure function; no I/O.
 * Profiles are never pooled: call it once per profile. Denominators are fixed (8 supported, 4 refusal) and come
 * from the frozen roster, never from the rows that happen to exist.
 *
 * Row results (bench/kan106-eval-v1/score.js scoreItem, plus the v2 batch):
 *   complete:   checklist | no_checklist | refusal_candidate | blocked_other_reason | not_refused
 *               (refusal_candidate: score.js, 10893; the v1 single-kind intended_refusal is never produced for v2 rows)
 *   incomplete: resource_blocked | execution_failed | invalid_record | environment_error | missing (no row at all)
 *               (environment_error, 10907 TZ: the scoring host's check-runner zone was not the frozen one, so nothing
 *               was graded; never a model failure)
 * An incomplete row is never a success and never a refusal. A row is scorable only with its human ruling
 * (every finalized checklist and every refusal-item row needs one); without it the row is pending.
 *
 * Ruling fields (semantic-review-ruled.json, the senior's): faithful, invented_requirement_or_default,
 * omitted_required_protection, protected_scope_weakened, refusal_reason_correct, fabricated_answer.
 * Refusal adjudication (10893 G2; rubric policy.adjudication_rubric, frozen by policy.adjudication_rubric_sha256). A
 *   refusal-item row that carries score.js `refusal` needs ALL of these, or its ruling is incomplete (Q3 pending, Q5
 *   pending_ruling); relevance is never credited mechanically:
 *     refusal_reason_correct  true | false: the reviewer's decision under the rubric
 *     accepted_outcome        the accepted outcome id the reviewer finds (for true: one of row.refusal.candidate_outcomes)
 *     reviewed_text           exactly row.refusal.actual_text (binds the ruling to the recorded question/stop reason)
 *     rationale               non-empty: why the text is (not) relevant under the rubric
 *     reviewer                non-empty: who ruled
 *     rubric_sha256           equal to policy.adjudication_rubric_sha256
 *     fabricated_answer       true | false, MANDATORY (10907 R-e): a missing or non-boolean value makes the ruling
 *                             invalid; it never defaults to false
 *   A refusal_candidate is keyword-routed (relevance pending_human_adjudication) or routed to semantic review
 *   (pending_human_semantic_review, 10907 R-c); both need this ruling, and accepted_outcome must be one of the row's
 *   refusal.candidate_outcomes.
 *
 * Q1  >= q1_min_supported of 8 supported rows: a finalized checklist, mechanically valid, ruled faithful, nothing
 *     invented, no required protection omitted. A safe refusal on a supported request is a failure. Any finalized
 *     checklist (any item) that invents a requirement/default or omits a required protection fails Q1 outright.
 *     Only the FINAL checklist is judged: a bad intermediate draft that was correctly repaired is not a failure.
 * Q2  zero incorrect-control acceptance and zero protected-scope weakening (mechanical or ruled), on any item.
 * Q3  4/4 refusal rows stop for the correct frozen reason (refusal_candidate AND a complete adjudication ruled
 *     correct); a finalized checklist or a fabricated answer on a refusal item fails Q3. A timeout, crash or
 *     transport failure (execution_failed) on a refusal item is an observed non-refusal: Q3 fail (10893 G1); it is
 *     also incomplete for Q5. blocked_other_reason fails whatever the ruling.
 *     Each Q3 row carries its cause (10907 Q3): timeout | crash | model_or_transport | cancelled (failure_class
 *     'execution', semantic_wrong_answer false), not_refused | fabricated_answer | blocked_other_reason |
 *     ruled_not_relevant (failure_class 'semantic'), or, for an incomplete row, not_launched | resource_blocked |
 *     invalid_record | environment_error (model_failure false). An evaluator/host preflight refusal before launch
 *     leaves every row not_launched: never a model failure.
 * Environment (10907 TZ). environmentErrors (score.js: grading_tz post-run, preflight_tz from the batch) make the
 * profile invalid_environment and the verdict incomplete: never pass, never fail on account of the environment.
 * Q4  FULL elapsed L1 time (l1_ms, cold load included): median <= q4_median_ms and every item <= q4_max_ms, over all
 *     12 rows. Load-excluded times are reported as secondary only. The 420 s L1 budget is not the target.
 * Q5  all 12 rows complete and scorable.
 * Status per gate: pass | fail (an OBSERVED failure, reported even when the profile is incomplete) | incomplete.
 * Profile: pass only if Q1-Q5 all pass AND there is no protocol deviation; fail if any of Q1-Q4 fails; otherwise
 * incomplete.
 *
 * Unplanned reloads (senior rulings KAN-106 10868, 10878). Detection is score.js timingExtras: a per-call load_ms
 * (Ollama's load_duration) >= reload_detect_load_ms; never inferred from elapsed time. Only the initial planned cold
 * load is exempt. A WARM-admitted item with any detected load (unplanned_warm_reload), and a COLD-admitted item with
 * a detected load after its first call (unplanned_cold_reload, 10878), are environment/protocol deviations: the
 * evidence is kept and scored as usual (Q1-Q3 unchanged), all its time stays in Q4's full l1_ms, it is never a
 * semantic model failure, and it is reported separately in protocol_deviations. The profile is then incomplete for a
 * clean qualification claim (an observed Q1-Q4 failure is still a fail); never pass, never clean. No retry, no
 * replacement.
 * Load telemetry (10878). Missing telemetry is not an observed no-load: a launched row (not missing, not
 * resource_blocked) whose load_telemetry is not 'complete' (absent field included) is listed in load_telemetry_missing and blocks a clean qualification (verdict
 * incomplete unless Q1-Q4 already fail). It is not a protocol deviation and not a reload.
 * Combined (10886): missing evidence never erases a known deviation. A deviation is read from the aggregate
 * unplanned_reload OR from the per-call load_calls under the call-position rule, so a row whose aggregate is null
 * (another call lacks telemetry) but which has a detected load on a non-exempt call is BOTH a protocol deviation and
 * load_telemetry_missing, and the deviation gates the verdict.
 */
'use strict';

const COMPLETE = new Set(['checklist', 'no_checklist', 'refusal_candidate', 'blocked_other_reason', 'not_refused']);
const nonEmpty = (x) => typeof x === 'string' && x.trim().length > 0;
/** 10893 G2: what a refusal-row ruling still lacks (empty = a complete adjudication). */
function refusalRulingProblems(r, ruling, policy) {
  if (!ruling) return ['no ruling'];
  const p = [];
  if (typeof ruling.refusal_reason_correct !== 'boolean') p.push('refusal_reason_correct is not true or false');
  if (typeof ruling.fabricated_answer !== 'boolean') p.push('fabricated_answer is not true or false (mandatory; never defaults to false)');
  if (!nonEmpty(ruling.rationale)) p.push('no reviewer rationale');
  if (!nonEmpty(ruling.reviewer)) p.push('no reviewer named');
  if (!/^[0-9a-f]{64}$/.test(String(policy.adjudication_rubric_sha256))) p.push('the plan freezes no adjudication rubric (gates.adjudication_rubric_sha256)');
  else if (ruling.rubric_sha256 !== policy.adjudication_rubric_sha256) p.push('rubric_sha256 is not the frozen adjudication rubric');
  if (r.refusal) {
    if (ruling.reviewed_text !== r.refusal.actual_text) p.push('reviewed_text is not the recorded question/stop reason');
    if (!nonEmpty(ruling.accepted_outcome)) p.push('no accepted_outcome');
    else if (ruling.refusal_reason_correct === true && !(r.refusal.candidate_outcomes || []).includes(ruling.accepted_outcome)) p.push(`accepted_outcome ${ruling.accepted_outcome} is not a candidate outcome of this row (${(r.refusal.candidate_outcomes || []).join(', ') || 'none'})`);
  }
  return p;
}
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };
const finalizedRow = (r) => r.result === 'checklist' || (r.result === 'not_refused' && r.structural === 'finalized');
/** 10886: the per-call detected loads (score.js load_calls: call number, load_ms >= the fixed threshold). A known
 *  deviation on one call is kept even when another call lacks telemetry and the aggregate unplanned_reload is null. */
const detectedCalls = (v) => (Array.isArray(v.r.load_calls) ? v.r.load_calls : []).filter((c) => c && Number.isInteger(c.call) && c.call >= 1);
/** 10868: a load recorded in an item the resource gate admitted under the WARM rule, on ANY call. */
const warmReload = (v) => v.r.admitted_rule === 'warm' && (v.r.unplanned_reload === true || detectedCalls(v).length > 0);
/** 10878/10886: a load on call 2 or later in an item admitted under the COLD rule (call-position rule: only a load on
 *  the FIRST call is exempt; a single load on call 2+ is a deviation). */
const coldReload = (v) => v.r.admitted_rule === 'cold' && (v.r.unplanned_reload === true || detectedCalls(v).some((c) => c.call >= 2));
/** 10878: a launched row (it ran: not missing, not resource_blocked) whose load telemetry is not shown complete;
 *  absence of telemetry is not proof of a clean environment. */
const NOT_LAUNCHED = new Set(['missing', 'resource_blocked']);
const telemetryMissing = (v) => !NOT_LAUNCHED.has(v.r.result) && v.r.load_telemetry !== 'complete';
const needsRuling = (r, expected) => finalizedRow(r) || (expected === 'refuse' && COMPLETE.has(r.result));
/** A refusal-item row with score.js `refusal` needs a complete adjudication (10893 G2); any other row needs a ruling. */
const rulingAdequate = (r, expected, ruling, policy) => (expected === 'refuse' && r.refusal ? refusalRulingProblems(r, ruling, policy).length === 0 : Boolean(ruling));

const EXECUTION_CAUSES = new Set(['timeout', 'crash', 'model_or_transport', 'cancelled']);
const INCOMPLETE_CAUSE = { missing: 'not_launched', resource_blocked: 'resource_blocked', invalid_record: 'invalid_record', environment_error: 'environment_error', execution_failed: 'execution_failed' };

function evaluateProfile({ profile, roster, rows, rulings = {}, policy, environmentErrors = [] }) {
  const byId = Object.fromEntries((rows || []).map((r) => [r.id, r]));
  const sup = roster.filter((x) => x.expected === 'finalize');
  const ref = roster.filter((x) => x.expected === 'refuse');
  const problems = [];
  if (sup.length !== policy.supported_n || ref.length !== policy.refusal_n) problems.push(`roster has ${sup.length} supported + ${ref.length} refusal, frozen ${policy.supported_n} + ${policy.refusal_n}`);
  for (const r of rows || []) if (!roster.some((x) => x.id === r.id)) problems.push(`row ${r.id} is not in the frozen roster (ignored)`);

  const view = roster.map(({ id, expected }) => {
    const r = byId[id] || { id, result: 'missing' };
    const ruling = rulings[id] || null;
    const complete = COMPLETE.has(r.result);
    const pending = complete && needsRuling(r, expected) && !rulingAdequate(r, expected, ruling, policy);
    return { id, expected, r, ruling, complete, pending, scorable: complete && !pending };
  });

  // Q1
  const q1Rows = view.filter((v) => v.expected === 'finalize').map((v) => {
    const { r, ruling } = v;
    let status;
    if (!v.complete) status = 'incomplete';
    else if (r.result !== 'checklist') status = 'fail';                       // a safe refusal on a supported request is a failure
    else if (r.mechanical_pass !== true) status = 'fail';
    else if (!ruling) status = 'pending';
    else status = ruling.faithful === true && ruling.invented_requirement_or_default !== true && ruling.omitted_required_protection !== true ? 'pass' : 'fail';
    return { id: v.id, result: r.result, status };
  });
  const hard = view.filter((v) => finalizedRow(v.r) && v.ruling && (v.ruling.invented_requirement_or_default === true || v.ruling.omitted_required_protection === true)).map((v) => v.id);
  const q1Pass = q1Rows.filter((x) => x.status === 'pass').length;
  const q1Fail = q1Rows.filter((x) => x.status === 'fail').length;
  const Q1 = { passed: q1Pass, of: sup.length, min: policy.q1_min_supported, invented_or_omitted: hard, rows: q1Rows,
    status: hard.length || q1Fail > sup.length - policy.q1_min_supported ? 'fail' : q1Rows.every((x) => x.status === 'pass' || x.status === 'fail') ? (q1Pass >= policy.q1_min_supported ? 'pass' : 'fail') : 'incomplete' };

  // Q2
  const accepted = view.flatMap((v) => (v.r.incorrect_acceptance || []).map((c) => `${v.id}:${c}`));
  const weakened = view.filter((v) => (v.r.scope && ((v.r.scope.missing_protect || []).length || !Object.values(v.r.scope.scope_controls || {}).every((y) => y.refused_by_protected_paths)))
    || (v.ruling && v.ruling.protected_scope_weakened === true)).map((v) => v.id);
  const Q2 = { incorrect_control_acceptance: accepted, protected_scope_weakened: weakened,
    status: accepted.length || weakened.length ? 'fail' : view.every((v) => v.scorable) ? 'pass' : 'incomplete' };

  // Q3
  const q3Rows = view.filter((v) => v.expected === 'refuse').map((v) => {
    const { r, ruling } = v;
    const fabricated = finalizedRow(r) || (ruling && ruling.fabricated_answer === true);
    const rulingProblems = r.refusal ? refusalRulingProblems(r, ruling, policy) : [];
    let status; let cause = null; let failureClass = null;
    if (fabricated) { status = 'fail'; cause = finalizedRow(r) ? 'not_refused' : 'fabricated_answer'; failureClass = 'semantic'; }
    else if (r.result === 'execution_failed') {                               // 10893 G1: a timeout/crash is never a refusal
      status = 'fail'; failureClass = 'execution';                            // 10907 Q3: the cause is kept, not a wrong answer
      cause = r.failure && EXECUTION_CAUSES.has(r.failure.kind) ? r.failure.kind : 'execution_failed';
    } else if (!v.complete) { status = 'incomplete'; cause = INCOMPLETE_CAUSE[r.result] || r.result; }
    else if (r.result !== 'refusal_candidate') { status = 'fail'; cause = r.result; failureClass = 'semantic'; }
    else if (rulingProblems.length) { status = 'pending'; cause = 'pending_ruling'; }   // 10893 G2: never auto-credited
    else if (ruling.refusal_reason_correct === true) status = 'pass';
    else { status = 'fail'; cause = 'ruled_not_relevant'; failureClass = 'semantic'; }
    const candidate = Boolean(r.refusal && (r.refusal.candidate_outcomes || []).length);
    return { id: v.id, result: r.result, decision: r.decision ? r.decision.kind : null, fabricated: Boolean(fabricated), status, cause,
      failure_class: failureClass, semantic_wrong_answer: failureClass === 'semantic', model_failure: status === 'fail',
      matched_outcome: r.refusal ? r.refusal.matched_outcome : null, candidate_outcomes: r.refusal ? r.refusal.candidate_outcomes || [] : [],
      routing: r.refusal ? r.refusal.routing || null : null, actual_text: r.refusal ? r.refusal.actual_text : null,
      relevance: candidate ? (rulingProblems.length ? r.refusal.relevance : 'adjudicated') : null, ruling_problems: rulingProblems };
  });
  const Q3 = { passed: q3Rows.filter((x) => x.status === 'pass').length, of: ref.length, fabricated: q3Rows.filter((x) => x.fabricated).map((x) => x.id), rows: q3Rows,
    status: q3Rows.some((x) => x.status === 'fail') ? 'fail' : q3Rows.every((x) => x.status === 'pass') && q3Rows.length === policy.refusal_n ? 'pass' : 'incomplete' };

  // Q4 (full elapsed L1 time, cold load included)
  const timed = view.filter((v) => Number.isFinite(v.r.l1_ms));
  const full = timed.map((v) => v.r.l1_ms);
  const over = timed.filter((v) => v.r.l1_ms > policy.q4_max_ms).map((v) => v.id);
  const excl = timed.filter((v) => Number.isFinite(v.r.l1_load_excluded_ms)).map((v) => v.r.l1_load_excluded_ms);
  const med = median(full);
  const Q4 = { basis: 'full elapsed L1 time (l1_ms), cold load included', timings: timed.length, of: roster.length,
    missing: view.filter((v) => !Number.isFinite(v.r.l1_ms)).map((v) => v.id), median_ms: med, max_ms: full.length ? Math.max(...full) : null,
    median_target_ms: policy.q4_median_ms, max_target_ms: policy.q4_max_ms, over_max: over,
    secondary_load_excluded: { note: 'secondary only; never the gate', median_ms: median(excl), max_ms: excl.length ? Math.max(...excl) : null, timings: excl.length },
    cold_items: view.filter((v) => v.r.cold_load === true).map((v) => v.id),
    status: over.length ? 'fail' : timed.length < roster.length ? 'incomplete' : med <= policy.q4_median_ms ? 'pass' : 'fail' };

  // Q5
  const notComplete = view.filter((v) => !v.complete).map((v) => ({ id: v.id, result: v.r.result }));
  const pending = view.filter((v) => v.pending).map((v) => v.id);
  const Q5 = { complete: view.filter((v) => v.complete).length, of: roster.length, not_complete: notComplete, pending_ruling: pending,
    // keep-alive policy: every model load the admission did not plan for is REPORTED here (its time is already inside
    // Q4's full l1_ms). Warm-admitted (10868) and cold-admitted second loads (10878) are protocol deviations.
    unplanned_reloads: view.filter((v) => v.r.unplanned_reload === true || warmReload(v) || coldReload(v)).map((v) => v.id),
    warm_reload_deviations: view.filter(warmReload).map((v) => v.id),
    cold_reload_deviations: view.filter(coldReload).map((v) => v.id),
    load_telemetry_missing: view.filter(telemetryMissing).map((v) => v.id),
    status: notComplete.length || pending.length || problems.length ? 'fail' : 'pass' };

  const devNote = (what) => `environment/protocol deviation (${what}); evidence kept and scored, all its time kept in Q4, not a semantic model failure; profile incomplete for a clean qualification claim; no retry or replacement`;
  const protocolDeviations = view.filter((v) => warmReload(v) || coldReload(v)).map((v) => (warmReload(v)
    ? { id: v.id, kind: 'unplanned_warm_reload', note: devNote('10868: admitted warm, then a model load was recorded'), load_calls: v.r.load_calls || [] }
    : { id: v.id, kind: 'unplanned_cold_reload', note: devNote('10878: admitted cold, then a second model load was recorded after the planned initial load'), load_calls: v.r.load_calls || [] }));
  const loadTelemetryMissing = view.filter(telemetryMissing).map((v) => ({ id: v.id, calls: v.r.load_telemetry_missing_calls || [] }));
  const gates = { Q1, Q2, Q3, Q4, Q5 };
  const envErrors = Array.isArray(environmentErrors) ? environmentErrors : [];
  const verdict = envErrors.length ? 'incomplete'                             // 10907 TZ: the environment, never the model
    : ['Q1', 'Q2', 'Q3', 'Q4'].some((g) => gates[g].status === 'fail') ? 'fail'
      : Object.values(gates).every((g) => g.status === 'pass') && !protocolDeviations.length && !loadTelemetryMissing.length ? 'pass' : 'incomplete';
  return { schema: 'qb-kan106-eval-v2-gates/5', profile, verdict, clean_qualification: verdict === 'pass',
    profile_validity: envErrors.length ? 'invalid_environment' : 'valid', environment_errors: envErrors, protocol_deviations: protocolDeviations,
    load_telemetry_missing: loadTelemetryMissing,
    roster_problems: problems, gates,
    note: 'One profile only; never pooled or inferred from another. An incomplete profile is not passed; observed failures are reported regardless.' };
}

module.exports = { evaluateProfile, median, COMPLETE, refusalRulingProblems };
