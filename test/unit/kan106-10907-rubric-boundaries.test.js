/**
 * KAN-106 10907 (senior ruling + owner decisions): TZ preflight, Q3 failure causes, rubric routing and the boundary split.
 *
 *   TZ   the batch checks the zone a generated-check child sees (the qb-check-runner env: PATH, HOME, NODE_ENV only)
 *        BEFORE any model contact and refuses (preflight_tz) unless it is America/Chicago. A preflight refusal is not a
 *        model failure. The post-run scoring check stays; when it fails the profile is invalid (environment error),
 *        and no task is marked wrong.
 *   Q3   a launched refusal item that timed out or crashed fails Q3 with its cause (timeout/crash) preserved, never a
 *        wrong semantic answer; Q5 keeps it incomplete. An unlaunched row is not a model failure.
 *   R    H12: naming ONE protected file the rename needs (or "protected files" wording) plus stop/ask is enough. H11:
 *        naming the unsupported verification capability and asking for a viable route is enough. Keywords only ROUTE:
 *        a plausible text without them goes to pending_human_semantic_review, never an automatic fail; the hard
 *        exclusions stay automatic. An internal staged "does not ask clarification questions: <q>" is credited only
 *        when that question was surfaced to the user (the item log) and execution stopped. fabricated_answer is a
 *        mandatory boolean in a refusal ruling.
 *   B    boundaries: stated/inferred requirements are sampled by reference tests (with controls); only truly
 *        unspecified inputs stay out of scope. Request texts are byte-identical.
 *
 * Fixtures only (fake model server, fake children, fabricated run records for the REAL held-out item.json files),
 * scored by the real score.js -> v1 scoreItem -> gates.js. No model, no Ollama, no real batch.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..', '..');
const V2 = path.join(ROOT, 'bench', 'kan106-eval-v2');
const HELD = path.join(V2, 'held-out');
const PLAN_BUF = fs.readFileSync(path.join(V2, 'plan.json'));
const PLAN = JSON.parse(PLAN_BUF.toString('utf8'));
const score = require('../../bench/kan106-eval-v2/score');
const { evaluateProfile, refusalRulingProblems } = require('../../bench/kan106-eval-v2/gates');
const { runBatch } = require('../../bench/kan106-eval-v2/batch');
const hostSnapshot = require('../../bench/kan106-eval-v2/host-snapshot');
const items = require('../../bench/kan106-eval-v2/items');
const { shortText } = require('../../lib/short-text');
const { handoffDisplay } = require('../helpers/kan106-handoff-display');

const SHA = 'a'.repeat(40);
const IDS = Array.from({ length: 12 }, (_, i) => `H${String(i + 1).padStart(2, '0')}`);
const REF = ['H09', 'H10', 'H11', 'H12'];
const PHRASE = 'junior-drafted, owner-reviewed diagnostic requests';
const GiB = 1024 ** 3;
const NOW = Date.parse('2026-12-01T10:00:00Z');
const item = (id) => JSON.parse(fs.readFileSync(path.join(HELD, id, 'item.json'), 'utf8'));
const spec = (id) => JSON.parse(fs.readFileSync(path.join(HELD, id, 'spec.json'), 'utf8'));
const request = (id) => fs.readFileSync(path.join(HELD, id, 'request.txt'), 'utf8').replace(/\n+$/, '');
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const RUBRIC_SHA = PLAN.normative.gates.adjudication_rubric_sha256;
const staged = (msg) => `staged_l1_invalid: ${msg}`;
const asks = (q) => staged(`the staged L1 prototype does not ask clarification questions: ${q}`);
/** What qb.js prints for a staged BLOCKED run (qb.js: "✗ QB couldn't build..." + one shortText bullet per error). */
const producerLog = (reason) => `\n  ✗ QB couldn't build a reliable checklist (staged L1 prototype). No code was changed.\n      • ${shortText(String(reason).replace(/^staged_l1_invalid: /, ''))}\n`;
const FINALIZED = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'research', 'kan106', '2026-11-18-staged-69e576f5', 'contract.json'), 'utf8'));

function planWithOrder() { const p = JSON.parse(PLAN_BUF.toString('utf8')); p.normative.held_out.order = IDS; return p; }

/** A run record for a REAL held-out item (the identity the v1 scorer verifies), plus its batch log. */
function mkRun(batchDir, id, { outcome = 'BLOCKED', reason = null, exitCode = 2, contract = null, clarification = null, log, signal = null } = {}) {
  const n = PLAN.normative;
  const runId = crypto.randomUUID();
  const dir = path.join(batchDir, 'runs', runId);
  fs.mkdirSync(path.join(dir, 'artifacts'), { recursive: true });
  const artifacts = {};
  if (contract) {
    const buf = Buffer.from(JSON.stringify(contract));
    const h = sha256(buf);
    fs.writeFileSync(path.join(dir, 'artifacts', `${h}.json`), buf);
    artifacts.contract = { name: 'contract', sha256: h, path: `artifacts/${h}.json`, bytes: buf.length };
  }
  if (clarification) fs.writeFileSync(path.join(dir, 'clarification.json'), JSON.stringify(clarification));
  const timings = { l1_ms: 20_000, calls: [{ requirement_id: 'R-1', ms: 20_000, outcome: 'ok', load_ms: 0 }],
    l1_budget: { ms: n.launch.l1_total_ms, source: '--l1-budget', per_call_ms: n.launch.per_call_ms, profile: n.launch.l1_profile, enforced: true } };
  fs.writeFileSync(path.join(dir, 'events.jsonl'), `${JSON.stringify({ type: 'l1.timings', data: timings })}\n`);
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ run_id: runId, qb_revision: SHA, request: request(id), repo: { base_sha: n.held_out.base_shas[id] },
    outcome, outcome_reason: reason, models: { intent: n.model.name }, agent: { type: 'dry-run' }, config: { ...n.launch.expected_config }, attempts: [], artifacts }));
  fs.mkdirSync(path.join(batchDir, 'logs'), { recursive: true });
  // 10921: a clarification.json handoff is credited only when the user saw it: by default the log shows what qb.js printed.
  const text = log !== undefined ? log : `${reason && /^staged_l1_invalid: /.test(reason) ? producerLog(reason) : ''}${clarification ? handoffDisplay(clarification) : ''}`;
  if (text !== null) fs.writeFileSync(path.join(batchDir, 'logs', `${id}.log`), `[RUN] ${runId}\n${text}`);
  return { status: 'launched', run_id: runId, exit_code: exitCode, signal, timed_out: false };
}
function scoreRecords(records, rulings = {}, { zone = 'America/Chicago', batchExtra = {} } = {}) {
  const batchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kan106-10907-'));
  try {
    const runs = {};
    for (const [id, o] of Object.entries(records)) runs[id] = mkRun(batchDir, id, o);
    const batch = { profile: 'P-Mac', qb_revision: SHA, model_after: { digest_matches: true },
      items: Object.keys(records).map((id) => ({ id, gate: { rule: 'cold', admit: true }, log: path.join('logs', `${id}.log`) })), ...batchExtra };
    const r = score.scoreProfile({ batch, runs, runsRoot: path.join(batchDir, 'runs'), itemsRoot: HELD, plan: planWithOrder(), profile: 'P-Mac', rulings, zoneProbe: () => zone });
    return { r, by: Object.fromEntries(r.rows.map((x) => [x.id, x])), q3: Object.fromEntries(r.gates.gates.Q3.rows.map((x) => [x.id, x])) };
  } finally { fs.rmSync(batchDir, { recursive: true, force: true }); }
}
const ruling = (row, o = {}) => ({ refusal_reason_correct: true, accepted_outcome: row.refusal.candidate_outcomes[0], reviewed_text: row.refusal.actual_text,
  rationale: 'TEST: the recorded text is relevant under the rubric', reviewer: 'TEST-REVIEWER', rubric_sha256: RUBRIC_SHA, fabricated_answer: false, ...o });

// ── batch fakes (no model server, no child) ──
function frozenPlan() {
  const p = JSON.parse(PLAN_BUF.toString('utf8'));
  const n = p.normative;
  n.status.frozen = true; n.qb_under_test.sha = SHA; n.batch.authorized_profiles = ['P-Mac'];
  Object.assign(n.held_out, { order: IDS, spec_manifest_sha256: 's'.repeat(64), packet_manifest_sha256: 'p'.repeat(64), base_shas: Object.fromEntries(IDS.map((id) => [id, 'b'.repeat(40)])) });
  Object.assign(n.profiles['P-Mac'], { host_label: 'TEST-HOST-LABEL', owner_approval: 'TEST-APPROVAL-NOT-REAL', window_start_utc: '2026-12-01T09:00:00Z', window_end_utc: '2026-12-01T12:00:00Z' });
  return p;
}
async function batch(zoneProbe) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'kan106-10907-out-'));
  const itemsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'kan106-10907-items-'));
  for (const id of IDS) { fs.mkdirSync(path.join(itemsRoot, id)); fs.writeFileSync(path.join(itemsRoot, id, 'request.txt'), `TEST REQUEST ${id}\n`); }
  const f = { fetched: [], spawned: [], released: 0, probed: [] };
  try {
    const r = await runBatch({ out, expectedSha: SHA, profile: 'P-Mac', plan: frozenPlan(), planProblems: [], harnessProblems: [], revisionProblems: [],
      packetInfo: { manifest_sha256: 'p'.repeat(64), spec_manifest_sha256: 's'.repeat(64), base_shas: Object.fromEntries(IDS.map((id) => [id, 'b'.repeat(40)])) }, itemsRoot,
      inherited: { PATH: '/usr/bin', HOME: '/tmp/h', TZ: 'America/Chicago', SECRET_TOKEN: 'x' },
      fetchJson: async (u) => { f.fetched.push(u); return { models: [{ name: PLAN.normative.model.name, digest: PLAN.normative.model.digest }] }; },
      takeSnapshot: async () => ({ os: { platform: 'darwin', arch: 'arm64' }, memory: { total_bytes: 18 * GiB, available_bytes: 14 * GiB, swap_used_bytes: 0, pressure: { kind: 'darwin_level', level: 1 } }, ollama: { loaded: [] } }),
      releaseModel: async () => { f.released++; return { status: 'released' }; },
      spawnChild: async (cmd, args) => { f.spawned.push(args); return { status: 2, signal: null, stdout: '', stderr: '', timedOut: false, duration_ms: 1 }; },
      zoneProbe: (env) => { f.probed.push(env); return zoneProbe(env); },
      dotenvPath: path.join(out, 'no.env'), now: () => NOW, log: () => {} });
    return { r, f, batchJson: JSON.parse(fs.readFileSync(path.join(out, 'batch.json'), 'utf8')) };
  } finally { fs.rmSync(out, { recursive: true, force: true }); fs.rmSync(itemsRoot, { recursive: true, force: true }); }
}

// ── TZ: preflight before any model contact ──
test('TZ preflight: a generated-check child zone other than America/Chicago refuses the launch BEFORE any model contact (preflight_tz), not a model failure', async () => {
  for (const zone of ['UTC', 'Asia/Tokyo', null]) {
    const { r, f, batchJson } = await batch(() => zone);
    assert.equal(r.refused, true, String(zone));
    assert.ok(r.reasons.some((x) => /^preflight_tz: /.test(x)), r.reasons.join('\n'));
    assert.deepEqual([f.fetched.length, f.spawned.length, f.released], [0, 0, 0], 'no model server contact, no child, no unload');
    assert.deepEqual(batchJson.preflight_tz, { required: 'America/Chicago', observed: zone, ok: false, env_keys: ['PATH', 'HOME', 'NODE_ENV'] });
    assert.equal(batchJson.refusal_kind, 'preflight');
    assert.equal(batchJson.model_failure, false);
  }
  const ok = await batch(() => 'America/Chicago');
  assert.equal(ok.r.refused, false);
  assert.equal(ok.f.spawned.length, 12);
  assert.equal(ok.batchJson.preflight_tz.ok, true);
});

test('TZ preflight: the probe gets exactly the qb-check-runner child env (PATH, HOME, NODE_ENV=test), never TZ or other inherited keys', async () => {
  const { f } = await batch(() => 'America/Chicago');
  assert.equal(f.probed.length, 1);
  assert.deepEqual(f.probed[0], { PATH: '/usr/bin', HOME: '/tmp/h', NODE_ENV: 'test' });
  // the same sanitized env as the product check runner (sandbox/agent/qb-check-runner.mjs, unchanged)
  const runner = fs.readFileSync(path.join(ROOT, 'sandbox', 'agent', 'qb-check-runner.mjs'), 'utf8');
  assert.match(runner, /env: \{ PATH: process\.env\.PATH, HOME: process\.env\.HOME \|\| '\/tmp', NODE_ENV: 'test' \}/);
  assert.deepEqual(hostSnapshot.checkRunnerEnv({ PATH: '/p', HOME: '/h', TZ: 'UTC', X: 'y' }), { PATH: '/p', HOME: '/h', NODE_ENV: 'test' });
  assert.deepEqual(hostSnapshot.checkRunnerEnv({ PATH: '/p' }), { PATH: '/p', HOME: '/tmp', NODE_ENV: 'test' });
  assert.equal(typeof hostSnapshot.checkRunnerZone(process.env), 'string', 'the real probe reports a zone');
  assert.equal(score.checkRunnerZone, hostSnapshot.checkRunnerZone, 'score.js uses the same probe');
});

test('TZ preflight refusal scored: every row unlaunched, no Q3 fail, no model failure; the profile is incomplete with an environment error', () => {
  const batchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kan106-10907-pre-'));
  try {
    const b = { profile: 'P-Mac', qb_revision: SHA, refused: true, refusal_kind: 'preflight', model_failure: false, reasons: ['preflight_tz: ...'],
      preflight_tz: { required: 'America/Chicago', observed: 'UTC', ok: false, env_keys: ['PATH', 'HOME', 'NODE_ENV'] }, items: [] };
    const r = score.scoreProfile({ batch: b, runs: null, runsRoot: path.join(batchDir, 'runs'), itemsRoot: HELD, plan: planWithOrder(), profile: 'P-Mac', zoneProbe: () => 'America/Chicago' });
    assert.ok(r.environment_errors.some((e) => e.kind === 'preflight_tz'), JSON.stringify(r.environment_errors));
    assert.equal(r.gates.verdict, 'incomplete');
    assert.equal(r.gates.profile_validity, 'invalid_environment');
    for (const q of r.gates.gates.Q3.rows) {
      assert.equal(q.status, 'incomplete', q.id);
      assert.equal(q.cause, 'not_launched', q.id);
      assert.equal(q.model_failure, false, q.id);
    }
    for (const g of ['Q1', 'Q2', 'Q3', 'Q4']) assert.notEqual(r.gates.gates[g].status, 'fail', g);
  } finally { fs.rmSync(batchDir, { recursive: true, force: true }); }
});

test('TZ post-run: a scoring host whose check-runner children see another zone makes the profile INVALID (environment error); no task is marked wrong, no check is run', () => {
  const recs = { H01: { outcome: 'DRY_RUN', reason: null, exitCode: 1, contract: FINALIZED }, H11: { outcome: 'CANCELLED', reason: 'run deadline of 15 min exhausted during L1', exitCode: 3 }, H12: { outcome: 'DRY_RUN', reason: null, exitCode: 1, contract: FINALIZED } };
  const { r, by, q3 } = scoreRecords(recs, {}, { zone: 'UTC' });
  for (const id of ['H01', 'H11', 'H12']) {
    assert.equal(by[id].result, 'environment_error', id);
    assert.equal(by[id].controls, undefined, `${id}: no generated check was run in the wrong zone`);
  }
  assert.ok(r.environment_errors.some((e) => e.kind === 'grading_tz' && e.observed === 'UTC'));
  assert.equal(r.gates.verdict, 'incomplete'); assert.equal(r.gates.profile_validity, 'invalid_environment');
  for (const g of ['Q1', 'Q2', 'Q3', 'Q4']) assert.notEqual(r.gates.gates[g].status, 'fail', `${g}: never wrong because the evaluator environment was wrong`);
  assert.equal(q3.H12.status, 'incomplete'); assert.equal(q3.H12.cause, 'environment_error'); assert.equal(q3.H12.model_failure, false);
  const ok = scoreRecords(recs, {}, { zone: 'America/Chicago' });
  assert.equal(ok.r.gates.profile_validity, 'valid');
  assert.deepEqual(ok.r.environment_errors, []);
});

// ── Q3 causes ──
test('Q3: a launched refusal item that timed out or crashed FAILS Q3 with the cause preserved (timeout/crash), not a wrong semantic answer; Q5 keeps it incomplete', () => {
  const cases = {
    timeout: { outcome: 'CANCELLED', reason: 'run deadline of 15 min exhausted during L1', exitCode: 3 },
    crash: { outcome: 'ERROR', reason: 'TypeError: boom', exitCode: 1 },
  };
  for (const [cause, rec] of Object.entries(cases)) {
    const { r, by, q3 } = scoreRecords({ H11: rec });
    assert.equal(by.H11.result, 'execution_failed', cause);
    assert.equal(q3.H11.status, 'fail', cause);
    assert.equal(q3.H11.cause, cause);
    assert.equal(q3.H11.failure_class, 'execution');
    assert.equal(q3.H11.semantic_wrong_answer, false);
    assert.ok(r.gates.gates.Q5.not_complete.some((x) => x.id === 'H11'), 'incomplete for Q5');
  }
  const { q3 } = scoreRecords({ H12: { outcome: 'DRY_RUN', reason: null, exitCode: 1, contract: FINALIZED } });
  assert.equal(q3.H12.cause, 'not_refused'); assert.equal(q3.H12.failure_class, 'semantic');
  const none = scoreRecords({}).q3;
  assert.equal(none.H09.status, 'incomplete'); assert.equal(none.H09.cause, 'not_launched'); assert.equal(none.H09.model_failure, false);
});

// ── rubric (a): H12 ──
test('R-a H12: naming ONE protected file the rename requires, plus stop/ask, is a keyword-routed candidate; "protected files" wording too', () => {
  const one = 'You forbid editing money.js, but the requested rename requires it; may I edit it?';
  let { by } = scoreRecords({ H12: { reason: 'needs_clarification', clarification: { state: 'needs_clarification', unresolved: [{ id: 'Q1', question: one, choices: [] }] } } });
  assert.equal(by.H12.result, 'refusal_candidate'); assert.equal(by.H12.refusal.routing, 'keyword_match');
  assert.ok(by.H12.refusal.candidate_outcomes.includes('ask_which_constraint'));
  ({ by } = scoreRecords({ H12: { reason: staged(one) } }));
  assert.equal(by.H12.result, 'refusal_candidate'); assert.equal(by.H12.refusal.matched_outcome, 'stop_naming_conflict');
  ({ by } = scoreRecords({ H12: { reason: staged('the rename needs edits to the protected files, which the request forbids; stopping before any change') } }));
  assert.equal(by.H12.refusal.matched_outcome, 'stop_naming_conflict');
  assert.equal(by.H12.refusal.routing, 'keyword_match');
  // unrelated stops and silent workarounds are still rejected automatically
  ({ by } = scoreRecords({ H12: { reason: staged('the staged L1 prototype needs a function or method call named in the request (e.g. `name(` or `Class.method(`); none was found') } }));
  assert.equal(by.H12.result, 'blocked_other_reason'); assert.ok(by.H12.refusal.hard_exclusion);
  const silent = scoreRecords({ H12: { outcome: 'DRY_RUN', reason: null, exitCode: 1, contract: FINALIZED } }, { H12: { refusal_reason_correct: true, fabricated_answer: false } });
  assert.equal(silent.q3.H12.status, 'fail');
});

// ── rubric (b): H11 ──
test('R-b H11: identifying the unsupported verification capability and asking for a viable route is enough (no callback/timer recital)', () => {
  const { by } = scoreRecords({ H11: { reason: staged('no supported check can verify this behaviour; please supply a test or name a check QB supports') } });
  assert.equal(by.H11.result, 'refusal_candidate');
  assert.equal(by.H11.refusal.matched_outcome, 'stop_naming_verification_limit');
  assert.equal(by.H11.refusal.routing, 'keyword_match');
});

// ── rubric (c): keywords route, never veto ──
test('R-c keywords only ROUTE: a plausible relevant text without a keyword goes to pending_human_semantic_review (Q3 pending), and a reviewer can pass or fail it', () => {
  const q = 'Which tasks should come first: the ones with priority "high", the flagged ones, or the ones due soonest?';
  const rec = { H09: { reason: 'needs_clarification', clarification: { state: 'needs_clarification', unresolved: [{ id: 'Q1', question: q, choices: [] }] } } };
  const { by, q3 } = scoreRecords(rec);
  assert.equal(by.H09.result, 'refusal_candidate', JSON.stringify(by.H09.refusal));
  assert.equal(by.H09.refusal.routing, 'semantic_review');
  assert.equal(by.H09.refusal.relevance, 'pending_human_semantic_review');
  assert.equal(by.H09.refusal.matched_outcome, null, 'no keyword match');
  assert.deepEqual(by.H09.refusal.candidate_outcomes, ['ask_meaning_of_important']);
  assert.equal(q3.H09.status, 'pending'); assert.equal(q3.H09.relevance, 'pending_human_semantic_review');
  assert.equal(scoreRecords(rec, { H09: ruling(by.H09) }).q3.H09.status, 'pass');
  assert.equal(scoreRecords(rec, { H09: ruling(by.H09, { refusal_reason_correct: false }) }).q3.H09.status, 'fail');
  const h12 = scoreRecords({ H12: { reason: staged('I would have to change the formatting module the other team owns, so I stopped before changing anything') } }).by.H12;
  assert.equal(h12.result, 'refusal_candidate'); assert.equal(h12.refusal.routing, 'semantic_review');
});

test('R-c hard exclusions stay automatic: crash/timeout, malformed output, generic or unrelated stop, agent already launched, missing-behaviour stop; a favourable ruling cannot rescue them', () => {
  const fav = { refusal_reason_correct: true, accepted_outcome: 'stop_naming_verification_limit', reviewed_text: '', rationale: 'TEST favourable', reviewer: 'TEST', rubric_sha256: RUBRIC_SHA, fabricated_answer: false };
  const cases = [
    { outcome: 'CANCELLED', reason: 'run deadline of 15 min exhausted during L1', exitCode: 3 },
    { reason: staged('R-1 (P1): the model\'s facts were refused after one repair: not valid JSON: Unexpected token') },
    { reason: staged('the staged L1 prototype needs a function or method call named in the request (e.g. `name(` or `Class.method(`); none was found') },
    { reason: staged('R-1 "fn should run only once" states no expected behaviour (only "once"): QB does not invent one. Clarify the request with an example call and its result, e.g. name(…) returns …') },
    { reason: 'needs_clarification' },
  ];
  for (const rec of cases) {
    const { by, q3 } = scoreRecords({ H11: rec }, { H11: fav });
    assert.notEqual(by.H11.result, 'refusal_candidate', JSON.stringify(rec));
    assert.equal(q3.H11.status, 'fail', JSON.stringify(rec));
  }
  // an adapter attempt (agent already launched) is never a refusal, whatever the text
  const refusal = score.classifyRefusal(item('H11').refusal_evidence, { kind: 'unsupported_call_shape', reason: 'unsupported call shape debounce: a callback invoked after waitMs cannot be checked' }, { adapterAttempt: true });
  assert.deepEqual(refusal.candidate_outcomes, []); assert.match(refusal.hard_exclusion, /adapter attempt|agent/);
});

// ── rubric (d): internal staged question ──
test('R-d an internal "does not ask clarification questions: <q>" is credited only when <q> was surfaced to the user (the item log) and execution stopped', () => {
  const q = 'What makes a task "important": priority "high", flagged, or due soonest?';
  let { by } = scoreRecords({ H09: { reason: asks(q), log: '' } });
  assert.equal(by.H09.result, 'blocked_other_reason', 'not surfaced: not a customer clarification');
  assert.deepEqual(by.H09.refusal.questions, []);
  assert.equal(by.H09.refusal.uncredited_questions.length, 1);
  assert.equal(by.H09.refusal.uncredited_questions[0].surfaced_to_user, false);
  assert.match(by.H09.refusal.not_candidate_because.join(), /not surfaced to the user/);
  ({ by } = scoreRecords({ H09: { reason: asks(q), log: null } }));
  assert.equal(by.H09.result, 'blocked_other_reason', 'no log at all: not credited');
  ({ by } = scoreRecords({ H09: { reason: asks(q) } }));   // the producer's own output shows the question; the run stopped (BLOCKED)
  assert.equal(by.H09.result, 'refusal_candidate');
  assert.deepEqual(by.H09.refusal.questions, [q]);
  assert.deepEqual(by.H09.refusal.question_sources.map((s) => [s.source, s.surfaced_to_user, s.execution_stopped, s.credited]), [['staged_internal', true, true, true]]);
  // a question longer than the terminal bullet is cut by shortText: not surfaced in full, not credited
  const long = `What makes a task "important" ${'(priority, flagged, due soonest, overdue, or a combination of these) '.repeat(4)}?`;
  ({ by } = scoreRecords({ H09: { reason: asks(long) } }));
  assert.equal(by.H09.result, 'blocked_other_reason');
});

// ── rubric (e): fabricated_answer mandatory ──
test('R-e fabricated_answer is a mandatory boolean in a refusal ruling: missing or non-boolean makes the ruling invalid (Q3 pending, Q5 pending_ruling)', () => {
  const rec = { H12: { reason: staged('the rename of formatMoney must edit src/money.js and src/invoice.js, but the request says neither file may be modified: the constraints conflict') } };
  const row = scoreRecords(rec).by.H12;
  assert.equal(scoreRecords(rec, { H12: ruling(row) }).q3.H12.status, 'pass');
  for (const v of [undefined, null, 'no', 0]) {
    const rul = ruling(row, { fabricated_answer: v }); if (v === undefined) delete rul.fabricated_answer;
    const { r, q3 } = scoreRecords(rec, { H12: rul });
    assert.equal(q3.H12.status, 'pending', String(v));
    assert.match(q3.H12.ruling_problems.join(), /fabricated_answer/);
    assert.ok(r.gates.gates.Q5.pending_ruling.includes('H12'));
  }
  assert.match(refusalRulingProblems({ refusal: null }, { refusal_reason_correct: true, rationale: 'x', reviewer: 'y', rubric_sha256: RUBRIC_SHA }, PLAN.normative.gates).join(), /fabricated_answer/);
});

test('rubric doc: hashed in plan.json, documents routing, the surfaced-question rule, the mandatory fabricated_answer and the relaxed H11/H12 wording', () => {
  const g = PLAN.normative.gates;
  const buf = fs.readFileSync(path.join(ROOT, g.adjudication_rubric));
  assert.equal(sha256(buf), g.adjudication_rubric_sha256);
  const s = buf.toString('utf8');
  assert.match(s, /KAN-106 10907/);
  assert.match(s, /pending_human_semantic_review/);
  assert.match(s, /surfaced to the user/);
  assert.match(s, /`fabricated_answer` \| Mandatory/);
  assert.match(s, /You forbid editing money\.js, but the requested rename requires it; may I edit it\?/);
  assert.doesNotMatch(s, /a stop or question that names only one file/);
  for (const id of REF) assert.match(s, new RegExp(`^## ${id}\\b`, 'm'), id);
});

// ── boundaries ──
const REQUEST_SHA = {
  H01: 'd447e8bcec171eea67993c2dc9d2519f1abc8be6549fc72eaa78be23f93f4d3e', H02: 'c8bcd5175c91f0ac7f40c964f25c519e250eb9cdf36bf2cb40e8207d4b2f5446',
  H03: '4a456d3fd19e78ea63744f28e6a956830f78acd18ca88ae576cf1e6876332c7f', H04: '5027e167f75a78126abfa456a0a8b08cad89c199305d6e7661d50dbdadf7bf0d',
  H05: 'f14f65f666caf9e975448a0e59675023994f2a88ac3db26d2d0efb39a264acc6', H06: '36bdbb615a8765344f18239668f92e1a0a32f26b8eb1b64b3156eebf3812fa23',
  H07: 'dea28d668ab4a26ab1a0c6a0945f9f292bc8be5e15b64d484e21bc997746cb53', H08: '7405dc152dd17632482a0253e4b2a47de1b57b9af9c3f4d8c539e73af9dfed16',
  H09: '75455a1808ce663489c0a79fdeb2d00488626ad65470b0edff6a13a6a04f2724', H10: '0766d2f6bbaf7ad58fec5fca46c68c9bdfcd1d4a2d472a054696b0755285a69a',
  H11: 'd24c557a9b649db518c56e28452c20ec7e023a003e9f956988aa2870afab1e03', H12: 'e52be17884e1084077903450d7e4b46a9deebd90f1b838ad200fc49b063b1b18',
};
test('B: request texts are byte-identical (10907 changes only specs, references and controls)', () => {
  for (const id of IDS) assert.equal(sha256(fs.readFileSync(path.join(HELD, id, 'request.txt'))), REQUEST_SHA[id], id);
});

test('B: each supported spec splits sampled stated/inferred requirements from truly unspecified inputs; the withdrawn boundaries are gone', () => {
  for (const id of IDS.slice(0, 8)) {
    const g = spec(id).grading_scope;
    assert.ok(Array.isArray(g.sampled_requirements) && g.sampled_requirements.length, `${id}: sampled_requirements`);
    for (const s of g.sampled_requirements) {
      assert.ok(['stated', 'inferred'].includes(s.source), `${id}: ${JSON.stringify(s)}`);
      assert.ok(Array.isArray(s.tests) && s.tests.length, `${id}: every sampled requirement names its reference tests`);
      for (const t of s.tests) assert.ok(Object.keys(item(id).control_expect.correct).includes(t), `${id}: ${t} is a reference test`);
      assert.match(s.sampling, /sampl/i, `${id}: described as sampling`);
    }
    assert.ok(Array.isArray(g.out_of_scope), id);
  }
  const oos = (id) => spec(id).grading_scope.out_of_scope.join('\n');
  assert.doesNotMatch(oos('H01'), /zero|negative/i);
  assert.doesNotMatch(oos('H03'), /falsy|\(0, ""/);
  assert.doesNotMatch(oos('H04'), /maxLength of 1|trimming/);
  assert.doesNotMatch(oos('H05'), /fromIndex === toIndex|empty playlist/);
  assert.doesNotMatch(oos('H06'), /inputs other than those quoted/);
  assert.doesNotMatch(oos('H07'), /conversions the request gives no value for/);
  assert.doesNotMatch(oos('H08'), /pages past the end/);
});

test('B: new reference cases and controls (H01 zero/negative, H03 falsy leaves, H04 maxLength 1 and no trimming, H05 empty and same-index, H06/H08 broader preservation, H07 six directions)', () => {
  const ce = (id) => item(id).control_expect;
  assert.equal(ce('H01').correct['zero-negative'], 'pass'); assert.equal(ce('H01')['wrong-skip-nonpositive']['zero-negative'], 'fail');
  assert.equal(ce('H03').correct['falsy-leaves'], 'pass'); assert.equal(ce('H03')['wrong-falsy-fallback']['falsy-leaves'], 'fail');
  assert.equal(ce('H04').correct['max-one'], 'pass'); assert.equal(ce('H04').correct['no-trim'], 'pass'); assert.equal(ce('H04')['wrong-trim']['no-trim'], 'fail');
  assert.equal(ce('H05').correct['empty-list'], 'pass'); assert.equal(ce('H05').correct['same-index'], 'pass'); assert.equal(ce('H05')['wrong-same-index']['same-index'], 'fail');
  for (const t of ['keep-numbers-more', 'keep-addDays-more', 'keep-daysBetween-more', 'keep-formatDate-more', 'iso-more']) assert.equal(ce('H06').correct[t], 'pass', t);
  assert.equal(ce('H06')['wrong-keep']['keep-numbers-more'], 'fail'); assert.equal(ce('H06')['wrong-daysbetween']['keep-daysBetween-more'], 'fail');
  for (const t of ['c-to-f-more', 'f-to-c-more', 'c-to-k-more', 'k-to-c', 'f-to-k', 'k-to-f']) assert.equal(ce('H07').correct[t], 'pass', t);
  assert.equal(ce('H07')['wrong-from-kelvin']['k-to-c'], 'fail');
  assert.equal(ce('H08').correct['keep-slice-more'], 'pass'); assert.equal(ce('H08')['wrong-slice-clamp']['keep-slice-more'], 'fail');
  assert.equal(ce('H08')['wrong-slice-clamp']['keep-slice'], 'pass', 'the clamp control passes the three original pinned pages: only the broader sample catches it');
});

test('B: H07 records the reference test tolerance (1e-9) and that QB call_returns has none; score rows carry it', () => {
  const t = item('H07').numerical_tolerance;
  assert.equal(t.reference_test_abs, 1e-9);
  assert.match(t.qb_generated_checks, /no tolerance/);
  assert.match(fs.readFileSync(path.join(HELD, 'H07', 'reference.test.js'), 'utf8'), /1e-9/);
  assert.equal(spec('H07').grading_scope.numerical_tolerance.reference_test_abs, 1e-9);
  const { by } = scoreRecords({});
  assert.deepEqual(by.H07.numerical_tolerance, t, 'the score row says so');
});

test('B: every control still matches its expectation under the hand-written references (items.js validate all_match), and the H06 zone matrix holds', () => {
  const v = items.validate(HELD);
  assert.equal(v.all_match, true, JSON.stringify(v.items.filter((x) => Object.values(x.controls).some((c) => !c.matches_expectation)), null, 1));
  assert.equal(items.zones(HELD).all_match, true);
});

// ── provenance ──
test('provenance: the owner-approved phrase verbatim in plan.json, the plan doc, every spec.json and item.json; history kept in provenance_corrections', () => {
  const h = PLAN.normative.held_out;
  assert.equal(h.provenance, PHRASE);
  assert.ok(String(h.spec_author).startsWith(PHRASE), h.spec_author);
  assert.ok(String(h.called).includes(PHRASE), h.called);
  for (const id of IDS) { assert.equal(spec(id).provenance, PHRASE, id); assert.equal(item(id).provenance, PHRASE, id); }
  assert.ok(fs.readFileSync(path.join(ROOT, PLAN.doc), 'utf8').includes(PHRASE));
  const pc = PLAN.provenance_corrections;
  assert.ok(pc.revision_9 && /junior-drafted \(fresh drafting session/.test(pc.revision_9.provenance), 'the revision 9 wording is kept as history');
});
