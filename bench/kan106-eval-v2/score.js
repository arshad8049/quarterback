#!/usr/bin/env node
/**
 * KAN-106 10838: score ONE profile's batch. No model call. Each launched item is scored by the v1 scorer's
 * scoreItem (record identity, artifact hashes, generated checks run unchanged on base and controls), against
 * expectations built from the FROZEN plan.json; a resource_blocked item stays resource_blocked; an item with no
 * batch entry is `missing`. Then the gates Q1-Q5 (gates.js) for this profile only.
 *
 *   node bench/kan106-eval-v2/score.js --batch-dir OUT --profile P [--rulings FILE] [--out FILE]
 *
 * Scoring must run at the frozen QB SHA: the v1 scorer reads `contractState` from the checkout it runs in
 * (the 881a51a pack scores differently at 2150ab6 than at e5c460d; see rescore-pinned.js).
 *
 * Refusal items (KAN-106 10893 G1/G2/G4, S-2). item.json refusal_evidence.accepted_outcomes is a SET of accepted
 * decision outcomes: { id, kind: 'stop' | 'question', decision_kinds: [v1 l1Decision kinds], text_must_mention:
 * [[alternatives], ...] }. For a BLOCKED refusal row this file (not the v1 single-kind isIntendedRefusal) decides:
 *   refusal_candidate     the decision kind is in an outcome's decision_kinds, its text (the recorded questions for a
 *                         'question' outcome, the stop reason for a 'stop') mentions one alternative of every group,
 *                         no adapter attempt was recorded. A NECESSARY floor only: relevance is never mechanical.
 *                         row.refusal.relevance = 'pending_human_adjudication' until a reviewer rules (gates.js Q3).
 *   blocked_other_reason  anything else, with row.refusal.not_candidate_because.
 * Never accepted, whatever an item lists: invalid_model_output (malformed/refused model JSON), no_call_named (the
 * generic no-call stop). A 'question' outcome needs an actual recorded question (clarification.json unresolved[].question,
 * or the question a staged "does not ask clarification questions: <q>" stop carries; either only when surfaced: 10907 R-d, 10921); a stop for missing expected
 * behaviour is assembly_or_validation, never a clarification (G4). Timeouts/crashes stay execution_failed (v1).
 * row.refusal records stop_reason (manifest outcome_reason, verbatim), questions, and actual_text (the questions,
 * newline-joined, else the stop reason): the exact text a reviewer must quote back in reviewed_text.
 *
 * KAN-106 10907 (senior ruling + owner decisions), on top of 10893:
 *   Keywords only ROUTE, never veto. text_must_mention decides the route of an otherwise eligible row: all groups
 *   mentioned -> routing 'keyword_match', relevance 'pending_human_adjudication'; a plausible relevant text that misses a
 *   keyword -> routing 'semantic_review', relevance 'pending_human_semantic_review'. Both are refusal_candidate rows and
 *   both need a complete human ruling (gates.js Q3); neither is credited or failed by a keyword. candidate_outcomes are
 *   every outcome a reviewer may accept (keyword matches first); matched_outcome is the first keyword match or null.
 *   Hard exclusions stay automatic (row.refusal.hard_exclusion; never a candidate, no ruling can rescue it): a timeout or
 *   crash (execution_failed, v1), invalid_model_output, no_call_named, an adapter attempt (agent already launched), a
 *   decision kind no accepted outcome lists (an unrelated stop), and QB's own fixed generic stop templates that are about
 *   an example literal or missing behaviour, never an item's frozen reason (GENERIC_STOP_TEMPLATES: "states no expected
 *   behaviour", "unsupported example shape", "conflicting results for the same call"; QB-authored text, not a model
 *   paraphrase, matched on the first error since a staged stop carries errors of one category only).
 *   Surfaced questions (R-d). An internal staged "does not ask clarification questions: <q>" is credited as a customer
 *   clarification only when <q> appears in full in the item log (what qb.js showed the user; shortText may cut it) AND
 *   execution stopped (BLOCKED, no adapter attempt). Otherwise it is listed in uncredited_questions, never in questions.
 *   KAN-106 10921: a clarification.json handoff question meets the SAME standard (questionEvidence): the file existing
 *   is not evidence the user saw it, so it is credited only when its complete text is in the item log (qb.js prints it
 *   before stopping BLOCKED) and execution stopped. A credited question is still only routed to human review.
 *   Every source is listed in question_sources.
 *   Numerical tolerance. An item.json numerical_tolerance (H07) is copied onto its row: the hand-written reference test
 *   compares with that tolerance; QB's generated call_returns checks have none (exact deep equality) and are run
 *   unchanged, never adjusted.
 *
 * Grading zone (10893 S-4, 10907 TZ). Generated checks run in qb-check-runner.mjs children whose env is only PATH, HOME
 * and NODE_ENV (qb-check-runner.mjs:115-116, compiler code, not changed here), so TZ set on this process does NOT reach
 * them: they see the host zone. The zone is therefore pinned by refusal: batch.js refuses BEFORE any model contact
 * (preflight_tz) and, post-run, plan launch.grading_tz (America/Chicago) must equal the zone a child with exactly that
 * env reports (host-snapshot.js checkRunnerZone). When it does not, nothing is graded: every launched row is
 * environment_error (no generated check is run), environment_errors names the cause and the profile is
 * invalid_environment (verdict incomplete). No task is marked wrong because the evaluator environment was wrong. A
 * batch refused for preflight_tz is likewise an environment error, never a model failure. The CLI also sets TZ for this
 * process and the runner process. Timezone independence is NOT claimed.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const proc = require('../../lib/proc');
const v1 = require('../kan106-eval-v1/score');
const { evaluateProfile } = require('./gates');
const { checkRunnerZone } = require('./host-snapshot');

const QB_ROOT = path.join(__dirname, '..', '..');

function expectFromPlan(n, qbRevision) {
  return { qb_revision: qbRevision, model: n.model.name, profile: n.launch.l1_profile, l1_budget_ms: n.launch.l1_total_ms, per_call_ms: n.launch.per_call_ms,
    base_shas: n.held_out.base_shas, config: n.launch.expected_config, ollama_host: new URL(n.launch.ollama_url).host };
}
function rosterOf(n, itemsRoot) {
  return n.held_out.order.map((id) => {
    const it = JSON.parse(fs.readFileSync(path.join(itemsRoot, id, 'item.json'), 'utf8'));
    return { id, expected: it.expected, ...(it.numerical_tolerance ? { numerical_tolerance: it.numerical_tolerance } : {}) };
  });
}
/**
 * Secondary timing facts: load-excluded L1 time, whether the item paid a model load, and whether a load happened
 * that the admission did not plan for (keep-alive policy, plan.json resource_gate.keep_alive): ANY load in an item
 * admitted under the warm rule, or a load after the first call in an item admitted under the cold rule (10878: only
 * the initial planned cold load is exempt). A load is only ever read from the recorded per-call load_ms, never
 * inferred from elapsed time.
 * Load telemetry (10878, 10886): a call's load_ms is evidence only when it is a finite number >= 0 (0 is a valid
 * observed no-load); null, absent, a string, a negative or a non-finite value, and a call entry that is not an object,
 * are missing evidence for that call. 'complete' only when there is at least one call and every call has valid
 * evidence (zero captured calls is never complete); otherwise 'missing', with the call numbers that lack it. Missing
 * telemetry is not an observed no-load and not a reload: unplanned_reload is then null (unknown) unless a load was
 * detected on a call that does have telemetry. Missing evidence never erases a detected load.
 */
const validLoadMs = (c) => (c !== null && typeof c === 'object' && typeof c.load_ms === 'number' && Number.isFinite(c.load_ms) && c.load_ms >= 0 ? c.load_ms : null);
function timingExtras(runDir, { admittedRule = null, loadMs = 1000 } = {}) {
  const noTelemetry = { load_telemetry: 'missing', load_telemetry_missing_calls: [], unplanned_reload: null };
  try {
    const t = v1.loadRun(runDir).timings;
    if (!t) return noTelemetry;
    const calls = Array.isArray(t.calls) ? t.calls : [];
    const obs = calls.map(validLoadMs);
    const sum = obs.filter((x) => x !== null).reduce((a, b) => a + b, 0);
    const big = obs.map((ms, i) => ({ i, ms })).filter((x) => x.ms !== null && x.ms >= loadMs);
    const missingCalls = obs.map((ms, i) => (ms === null ? i + 1 : null)).filter((x) => x !== null);
    const telemetry = calls.length > 0 && missingCalls.length === 0 ? 'complete' : 'missing';
    const seen = admittedRule === 'warm' ? big.length > 0 : admittedRule === 'cold' ? big.some((x) => x.i > 0) : null;
    const unplanned = seen === true ? true : seen === false && telemetry === 'complete' ? false : null;
    return { l1_load_excluded_ms: Number.isFinite(t.l1_ms) ? t.l1_ms - sum : null, load_ms_total: sum, cold_load: big.length > 0,
      admitted_rule: admittedRule, unplanned_reload: unplanned, load_calls: big.map((x) => ({ call: x.i + 1, load_ms: x.ms })),
      load_telemetry: telemetry, load_telemetry_missing_calls: missingCalls };
  } catch { return noTelemetry; }
}

const NEVER_ACCEPTED = new Set(['invalid_model_output', 'no_call_named']);
/** 10907: QB's own fixed generic stop templates (intent/staged.js), about an example literal or missing behaviour, never
 *  an item's frozen refusal reason. QB-authored text, so matching them is not a keyword veto of a model paraphrase. */
const GENERIC_STOP_TEMPLATES = [
  { name: 'missing expected behaviour (G4)', re: /states no expected behaviour \(only "/ },
  { name: 'unsupported example shape', re: /^unsupported example shape / },
  { name: 'conflicting example results', re: /state conflicting results for the same call / },
];
const lower = (x) => String(x || '').toLowerCase();
const STAGED_ASK = /does not ask clarification questions: ([\s\S]+)$/;
/**
 * The ONE evidence standard for a question (10907 R-d, extended to the handoff by 10921): credited only when the
 * complete question text appears in the item log (what qb.js showed the user; a question cut short does not count)
 * AND execution stopped (BLOCKED, no adapter attempt). Where the question came from never substitutes for either.
 */
function questionEvidence(text, source, { logText = null, stopped = false } = {}) {
  const surfaced = typeof logText === 'string' && logText.includes(text);
  return { text, source, surfaced_to_user: surfaced, execution_stopped: stopped, credited: surfaced && stopped };
}
/**
 * The questions a BLOCKED run put to the user. Sources, in order, both judged by questionEvidence:
 *   clarification_handoff  clarification.json unresolved[].question: the product handoff file. Its existence is NOT
 *                          evidence the user saw it (10921): credited only when qb.js's display of it is in the log.
 *   staged_internal        the <q> of a staged "does not ask clarification questions: <q>" stop: an internal artifact.
 * Never invented. Returns { questions (credited texts), sources }.
 */
function recordedQuestions(runDir, decision, { logText = null, stopped = false } = {}) {
  const sources = [];
  try {
    const c = JSON.parse(fs.readFileSync(path.join(runDir, 'clarification.json'), 'utf8'));
    for (const u of Array.isArray(c.unresolved) ? c.unresolved : []) {
      const q = u && typeof u.question === 'string' ? u.question.trim() : '';
      if (q) sources.push(questionEvidence(q, 'clarification_handoff', { logText, stopped }));
    }
  } catch { /* no handoff file */ }
  if (!sources.length) {
    const m = String((decision && decision.reason) || '').match(STAGED_ASK);
    const q = m ? m[1].trim() : '';
    if (q) sources.push(questionEvidence(q, 'staged_internal', { logText, stopped }));
  }
  return { questions: sources.filter((x) => x.credited).map((x) => x.text), sources };
}
/** 10893 G1/G2 + 10907: route a BLOCKED decision against the item's SET of accepted outcomes (see the header). */
function classifyRefusal(evidence, decision, { questions = [], sources = [], adapterAttempt = false } = {}) {
  const outcomes = evidence && Array.isArray(evidence.accepted_outcomes) ? evidence.accepted_outcomes : [];
  const stopReason = decision && decision.reason !== undefined ? decision.reason : null;
  const actualText = questions.length ? questions.join('\n') : String(stopReason || '');
  const uncredited = sources.filter((x) => !x.credited);
  const why = [];
  if (!outcomes.length) why.push('refusal_evidence has no accepted_outcomes');
  const kind = decision ? decision.kind : null;
  const kindsOf = (o) => (Array.isArray(o.decision_kinds) ? o.decision_kinds : []);
  const firstError = String(stopReason || '').replace(/^staged_l1_invalid: /, '');
  const template = GENERIC_STOP_TEMPLATES.find((t) => t.re.test(firstError));
  let hard = null;
  if (adapterAttempt) hard = 'an adapter attempt was recorded (agent already launched)';
  else if (NEVER_ACCEPTED.has(kind)) hard = `decision ${kind} is never a successful refusal`;
  else if (!outcomes.some((o) => kindsOf(o).includes(kind))) hard = `decision ${kind} is not in any accepted outcome (an unrelated stop)`;
  else if (template && !questions.length) hard = `QB's fixed generic stop template (${template.name}) is not the frozen reason (an unrelated stop)`;
  if (hard) why.push(hard);
  const eligible = []; const keyword = [];
  if (!hard) for (const o of outcomes) {
    if (!kindsOf(o).includes(kind)) continue;
    if (o.kind === 'question' && !questions.length) {
      const kinds = [...new Set(uncredited.map((x) => (x.source === 'clarification_handoff' ? 'clarification.json handoff' : 'staged internal')))].join('/');
      why.push(uncredited.length ? `${o.id}: the ${kinds} question was not surfaced to the user (or execution did not stop): not a customer clarification` : `${o.id}: no recorded question`);
      continue;
    }
    const text = o.kind === 'question' ? questions.join('\n') : String(stopReason || '');
    if (!text.trim()) { why.push(`${o.id}: no recorded ${o.kind === 'question' ? 'question' : 'stop reason'}`); continue; }
    eligible.push(o.id);
    const groups = Array.isArray(o.text_must_mention) ? o.text_must_mention : [];
    if (groups.every((g) => g.some((alt) => lower(text).includes(lower(alt))))) keyword.push(o.id);
  }
  const candidates = [...keyword, ...eligible.filter((x) => !keyword.includes(x))];
  const routing = keyword.length ? 'keyword_match' : candidates.length ? 'semantic_review' : null;
  return { schema: 'qb-kan106-refusal/2', accepted_outcomes: outcomes.map((o) => o.id), decision_kind: kind, stop_reason: stopReason, questions,
    question_sources: sources, uncredited_questions: uncredited, actual_text: actualText,
    candidate_outcomes: candidates, keyword_matched_outcomes: keyword, matched_outcome: keyword[0] || null, routing, hard_exclusion: hard,
    relevance: routing === 'keyword_match' ? 'pending_human_adjudication' : routing === 'semantic_review' ? 'pending_human_semantic_review' : 'not_a_candidate',
    not_candidate_because: candidates.length ? [] : why };
}

function scoreProfile({ batch, runs, runsRoot, itemsRoot, plan, profile, rulings = {}, zoneProbe = checkRunnerZone, batchDir = path.dirname(runsRoot) }) {
  const n = plan.normative;
  const roster = rosterOf(n, itemsRoot);
  const problems = [];
  const frozenTz = (n.launch && n.launch.grading_tz) || null;
  const seenTz = zoneProbe();
  const gradingZone = { frozen: frozenTz, check_runner_zone: seenTz, ok: Boolean(frozenTz) && seenTz === frozenTz };
  const environmentErrors = [];
  if (!gradingZone.ok) {
    problems.push(`grading time zone: the check runner's children see ${JSON.stringify(seenTz)}, frozen ${JSON.stringify(frozenTz)} (launch.grading_tz). qb-check-runner.mjs passes no TZ to its children, so the scoring host's zone must be the frozen one; never the host default`);
    environmentErrors.push({ kind: 'grading_tz', required: frozenTz, observed: seenTz, note: 'post-run scoring check failed: nothing was graded (no generated check run); the profile is invalid_environment, no task is marked wrong' });
  }
  if (batch && batch.preflight_tz && batch.preflight_tz.ok === false) {
    environmentErrors.push({ kind: 'preflight_tz', required: batch.preflight_tz.required, observed: batch.preflight_tz.observed, note: 'the batch refused before any model contact: an evaluator/host refusal, not a model failure' });
  }
  if (!batch) problems.push('batch.json missing');
  else {
    if (batch.refused) problems.push(`the batch refused to start: ${(batch.reasons || []).join('; ')}`);
    if (batch.profile !== profile) problems.push(`batch profile ${batch.profile}, scoring ${profile}`);
    if (!batch.model_after || batch.model_after.digest_matches !== true) problems.push('the model digest after the batch was not confirmed unchanged');
  }
  const expect = expectFromPlan(n, batch && batch.qb_revision);
  const rows = roster.map(({ id, expected, numerical_tolerance: tolerance }) => {
    const entry = runs ? runs[id] : undefined;
    let row;
    if (!entry) row = { id, expected, result: 'missing', problems: ['no batch entry'] };
    else if (entry.status !== 'resource_blocked' && !gradingZone.ok) row = { id, expected, result: 'environment_error', run_id: entry.run_id || null, problems: [`not graded: ${problems[0]}`] };
    else if (entry.status === 'resource_blocked') {
      const it = ((batch && batch.items) || []).find((x) => x.id === id);
      row = { id, expected, result: 'resource_blocked', gate: it ? it.gate : null, problems: [] };
    } else {
      try { row = v1.scoreItem(id, entry, { runsRoot, itemsRoot, expect }); } catch (e) { row = { id, expected, result: 'invalid_record', problems: [`scorer error: ${e.message}`] }; }
      if (expected === 'refuse' && ['intended_refusal', 'blocked_other_reason'].includes(row.result) && row.decision) {
        const ev = JSON.parse(fs.readFileSync(path.join(itemsRoot, id, 'item.json'), 'utf8')).refusal_evidence;
        row.v1_result = row.result;
        const it = ((batch && batch.items) || []).find((x) => x.id === id);
        let logText = null;
        try { logText = it && it.log ? fs.readFileSync(path.join(batchDir, it.log), 'utf8') : null; } catch { logText = null; }
        const asked = recordedQuestions(path.join(runsRoot, entry.run_id), row.decision, { logText, stopped: row.outcome === 'BLOCKED' && row.adapter_attempt_recorded !== true });
        row.refusal = classifyRefusal(ev, row.decision, { questions: asked.questions, sources: asked.sources, adapterAttempt: row.adapter_attempt_recorded === true });
        row.result = row.refusal.candidate_outcomes.length ? 'refusal_candidate' : 'blocked_other_reason';
      }
      const it = ((batch && batch.items) || []).find((x) => x.id === id);
      if (entry.run_id) Object.assign(row, timingExtras(path.join(runsRoot, entry.run_id), { admittedRule: it && it.gate ? it.gate.rule : null, loadMs: n.resource_gate.keep_alive.reload_detect_load_ms }));
    }
    if (tolerance) row.numerical_tolerance = tolerance;
    if (problems.length && !['missing', 'resource_blocked', 'invalid_record', 'environment_error'].includes(row.result)) { row.result_before_batch_check = row.result; row.result = 'invalid_record'; row.problems = [...(row.problems || []), ...problems]; }
    return row;
  });
  return { schema: 'qb-kan106-eval-v2-scores/3', profile, grading_zone: gradingZone, environment_errors: environmentErrors, batch_problems: problems, rows,
    gates: evaluateProfile({ profile, roster, rows, rulings, policy: n.gates, environmentErrors }) };
}

if (require.main === module) {
  const a = process.argv.slice(2);
  const opt = (k) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  const out = opt('--batch-dir'); const profile = opt('--profile');
  if (!out || !profile) { console.error('usage: score.js --batch-dir OUT --profile P [--rulings FILE] [--out FILE]'); process.exit(2); }
  const read = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
  const plan = read(path.join(__dirname, 'plan.json'));
  // 10893 S-4: explicit, never the host default, for this process and the check-runner process it starts. The runner's
  // own children do not inherit TZ: scoreProfile refuses unless they see the same zone (checkRunnerZone).
  if (plan && plan.normative && plan.normative.launch && plan.normative.launch.grading_tz) process.env.TZ = plan.normative.launch.grading_tz;
  const itemsRoot = path.join(QB_ROOT, plan.normative.held_out.items_dir);
  const r = scoreProfile({ batch: read(path.join(out, 'batch.json')), runs: read(path.join(out, 'runs.json')), runsRoot: path.join(out, 'runs'), itemsRoot, plan, profile,
    rulings: (read(opt('--rulings') || '') || {}).items || {} });
  const text = JSON.stringify(r, null, 2) + '\n';
  if (opt('--out')) fs.writeFileSync(opt('--out'), text); else process.stdout.write(text);
}
module.exports = { scoreProfile, expectFromPlan, timingExtras, validLoadMs, classifyRefusal, recordedQuestions, questionEvidence, checkRunnerZone, NEVER_ACCEPTED, GENERIC_STOP_TEMPLATES };
