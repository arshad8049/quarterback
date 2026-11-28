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
 * or the question a staged "does not ask clarification questions: <q>" stop carries); a stop for missing expected
 * behaviour is assembly_or_validation, never a clarification (G4). Timeouts/crashes stay execution_failed (v1).
 * row.refusal records stop_reason (manifest outcome_reason, verbatim), questions, and actual_text (the questions,
 * newline-joined, else the stop reason): the exact text a reviewer must quote back in reviewed_text.
 *
 * Grading zone (10893 S-4). Generated checks run in qb-check-runner.mjs children whose env is only PATH, HOME and
 * NODE_ENV (qb-check-runner.mjs:115-116, compiler code, not changed here), so TZ set on this process does NOT reach
 * them: they see the host zone. The zone is therefore pinned by refusal: plan launch.grading_tz (America/Chicago) must
 * equal the zone a child with exactly that env reports (checkRunnerZone); otherwise every row is invalid_record. The
 * CLI also sets TZ for this process and the runner process. Timezone independence is NOT claimed.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const proc = require('../../lib/proc');
const v1 = require('../kan106-eval-v1/score');
const { evaluateProfile } = require('./gates');

const QB_ROOT = path.join(__dirname, '..', '..');

function expectFromPlan(n, qbRevision) {
  return { qb_revision: qbRevision, model: n.model.name, profile: n.launch.l1_profile, l1_budget_ms: n.launch.l1_total_ms, per_call_ms: n.launch.per_call_ms,
    base_shas: n.held_out.base_shas, config: n.launch.expected_config, ollama_host: new URL(n.launch.ollama_url).host };
}
function rosterOf(n, itemsRoot) {
  return n.held_out.order.map((id) => ({ id, expected: JSON.parse(fs.readFileSync(path.join(itemsRoot, id, 'item.json'), 'utf8')).expected }));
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
const lower = (x) => String(x || '').toLowerCase();
/** The questions a BLOCKED run recorded: clarification.json (needs_clarification / rounds exhausted), else the question
 *  a staged "does not ask clarification questions: <q>" stop carries. Never invented. */
function recordedQuestions(runDir, decision) {
  try {
    const c = JSON.parse(fs.readFileSync(path.join(runDir, 'clarification.json'), 'utf8'));
    const qs = (Array.isArray(c.unresolved) ? c.unresolved : []).map((u) => (u && typeof u.question === 'string' ? u.question.trim() : '')).filter(Boolean);
    if (qs.length) return qs;
  } catch { /* no handoff file */ }
  const m = String((decision && decision.reason) || '').match(/does not ask clarification questions: ([\s\S]+)$/);
  return m && m[1].trim() ? [m[1].trim()] : [];
}
/** 10893 G1/G2: match a BLOCKED decision against the item's SET of accepted outcomes (mechanical floor only). */
function classifyRefusal(evidence, decision, { questions = [], adapterAttempt = false } = {}) {
  const outcomes = evidence && Array.isArray(evidence.accepted_outcomes) ? evidence.accepted_outcomes : [];
  const stopReason = decision && decision.reason !== undefined ? decision.reason : null;
  const actualText = questions.length ? questions.join('\n') : String(stopReason || '');
  const why = [];
  if (!outcomes.length) why.push('refusal_evidence has no accepted_outcomes');
  if (adapterAttempt) why.push('an adapter attempt was recorded');
  const kind = decision ? decision.kind : null;
  const candidates = adapterAttempt ? [] : outcomes.filter((o) => {
    const kinds = Array.isArray(o.decision_kinds) ? o.decision_kinds : [];
    if (NEVER_ACCEPTED.has(kind)) return false;
    if (!kinds.includes(kind)) return false;
    const text = o.kind === 'question' ? questions.join('\n') : String(stopReason || '');
    if (o.kind === 'question' && !questions.length) { why.push(`${o.id}: no recorded question`); return false; }
    const groups = Array.isArray(o.text_must_mention) ? o.text_must_mention : [];
    const miss = groups.filter((g) => !g.some((alt) => lower(text).includes(lower(alt))));
    if (miss.length) { why.push(`${o.id}: the ${o.kind === 'question' ? 'question' : 'stop reason'} mentions none of ${miss.map((g) => JSON.stringify(g)).join(', ')}`); return false; }
    return true;
  }).map((o) => o.id);
  if (!candidates.length && kind && NEVER_ACCEPTED.has(kind)) why.push(`decision ${kind} is never a successful refusal`);
  else if (!candidates.length && !outcomes.some((o) => (o.decision_kinds || []).includes(kind))) why.push(`decision ${kind} is not in any accepted outcome`);
  return { schema: 'qb-kan106-refusal/1', accepted_outcomes: outcomes.map((o) => o.id), decision_kind: kind, stop_reason: stopReason, questions, actual_text: actualText,
    candidate_outcomes: candidates, matched_outcome: candidates[0] || null,
    relevance: candidates.length ? 'pending_human_adjudication' : 'not_a_candidate', not_candidate_because: candidates.length ? [] : why };
}
/** 10893 S-4: the zone a qb-check-runner child sees (exactly its env: PATH, HOME, NODE_ENV; qb-check-runner.mjs:115-116). */
function checkRunnerZone() {
  const r = proc.run(process.execPath, ['-e', 'process.stdout.write(Intl.DateTimeFormat().resolvedOptions().timeZone || "")'],
    { env: { PATH: process.env.PATH, HOME: process.env.HOME || '/tmp', NODE_ENV: 'test' }, timeout: 20_000 });
  return r.status === 0 && String(r.stdout || '').trim() ? String(r.stdout).trim() : null;
}

function scoreProfile({ batch, runs, runsRoot, itemsRoot, plan, profile, rulings = {}, zoneProbe = checkRunnerZone }) {
  const n = plan.normative;
  const roster = rosterOf(n, itemsRoot);
  const problems = [];
  const frozenTz = (n.launch && n.launch.grading_tz) || null;
  const seenTz = zoneProbe();
  const gradingZone = { frozen: frozenTz, check_runner_zone: seenTz, ok: Boolean(frozenTz) && seenTz === frozenTz };
  if (!gradingZone.ok) problems.push(`grading time zone: the check runner's children see ${JSON.stringify(seenTz)}, frozen ${JSON.stringify(frozenTz)} (launch.grading_tz). qb-check-runner.mjs passes no TZ to its children, so the scoring host's zone must be the frozen one; never the host default`);
  if (!batch) problems.push('batch.json missing');
  else {
    if (batch.refused) problems.push(`the batch refused to start: ${(batch.reasons || []).join('; ')}`);
    if (batch.profile !== profile) problems.push(`batch profile ${batch.profile}, scoring ${profile}`);
    if (!batch.model_after || batch.model_after.digest_matches !== true) problems.push('the model digest after the batch was not confirmed unchanged');
  }
  const expect = expectFromPlan(n, batch && batch.qb_revision);
  const rows = roster.map(({ id, expected }) => {
    const entry = runs ? runs[id] : undefined;
    let row;
    if (!entry) row = { id, expected, result: 'missing', problems: ['no batch entry'] };
    else if (entry.status === 'resource_blocked') {
      const it = ((batch && batch.items) || []).find((x) => x.id === id);
      row = { id, expected, result: 'resource_blocked', gate: it ? it.gate : null, problems: [] };
    } else {
      try { row = v1.scoreItem(id, entry, { runsRoot, itemsRoot, expect }); } catch (e) { row = { id, expected, result: 'invalid_record', problems: [`scorer error: ${e.message}`] }; }
      if (expected === 'refuse' && ['intended_refusal', 'blocked_other_reason'].includes(row.result) && row.decision) {
        const ev = JSON.parse(fs.readFileSync(path.join(itemsRoot, id, 'item.json'), 'utf8')).refusal_evidence;
        row.v1_result = row.result;
        row.refusal = classifyRefusal(ev, row.decision, { questions: recordedQuestions(path.join(runsRoot, entry.run_id), row.decision), adapterAttempt: row.adapter_attempt_recorded === true });
        row.result = row.refusal.matched_outcome ? 'refusal_candidate' : 'blocked_other_reason';
      }
      const it = ((batch && batch.items) || []).find((x) => x.id === id);
      if (entry.run_id) Object.assign(row, timingExtras(path.join(runsRoot, entry.run_id), { admittedRule: it && it.gate ? it.gate.rule : null, loadMs: n.resource_gate.keep_alive.reload_detect_load_ms }));
    }
    if (problems.length && !['missing', 'resource_blocked', 'invalid_record'].includes(row.result)) { row.result_before_batch_check = row.result; row.result = 'invalid_record'; row.problems = [...(row.problems || []), ...problems]; }
    return row;
  });
  return { schema: 'qb-kan106-eval-v2-scores/2', profile, grading_zone: gradingZone, batch_problems: problems, rows, gates: evaluateProfile({ profile, roster, rows, rulings, policy: n.gates }) };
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
module.exports = { scoreProfile, expectFromPlan, timingExtras, validLoadMs, classifyRefusal, recordedQuestions, checkRunnerZone, NEVER_ACCEPTED };
