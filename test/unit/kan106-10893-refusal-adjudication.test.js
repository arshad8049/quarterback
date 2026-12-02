/**
 * KAN-106 10893 (senior ruling): refusal scoring for the held-out set, through the producer.
 *
 *   G1  refusal_evidence holds a SET of accepted outcomes per item. H12 accepts a stop that names the
 *       edit/protection conflict OR a question asking which constraint to change. Timeout, malformed JSON, an
 *       unrelated blocking reason and silent resolution are never a successful refusal.
 *   G2  relevance is never auto-credited: the scorer records the actual question or stop reason and marks it
 *       pending_human_adjudication; Q3 needs a recorded reviewer ruling with a rationale, bound to that text
 *       and to the frozen adjudication rubric.
 *   G4  a stop for missing expected behaviour is not a clarification (H09/H10 need an actual question).
 *   S-2 H11: a stop naming the callback/timing verification limitation, or a question asking for a supported
 *       verification route.
 *   S-4 grading zone pinned to America/Chicago (never the host default), checked where generated checks run.
 *
 * Fixtures only: fabricated run records for the REAL held-out item.json files, scored by the real
 * bench/kan106-eval-v2/score.js (which calls the v1 scoreItem) and gates.js. No model, no Ollama, no batch.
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
const { evaluateProfile } = require('../../bench/kan106-eval-v2/gates');
const items = require('../../bench/kan106-eval-v2/items');
const { shortText } = require('../../lib/short-text');
const { handoffDisplay } = require('../helpers/kan106-handoff-display');

const SHA = 'a'.repeat(40);
const IDS = Array.from({ length: 12 }, (_, i) => `H${String(i + 1).padStart(2, '0')}`);
const REF = ['H09', 'H10', 'H11', 'H12'];
const CHICAGO = () => 'America/Chicago';
const item = (id) => JSON.parse(fs.readFileSync(path.join(HELD, id, 'item.json'), 'utf8'));
const request = (id) => fs.readFileSync(path.join(HELD, id, 'request.txt'), 'utf8').replace(/\n+$/, '');
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const RUBRIC_SHA = PLAN.normative.gates.adjudication_rubric_sha256;

function planWithOrder() {
  const p = JSON.parse(PLAN_BUF.toString('utf8'));
  p.normative.held_out.order = IDS;
  return p;
}

/** A run record for a REAL held-out item, with the identity the v1 scorer verifies. */
/** 10907 R-d: what qb.js prints for a staged BLOCKED run (one shortText bullet per error); the scorer credits a staged
 *  internal question only when the item log shows it. */
const producerLog = (reason) => (reason && /^staged_l1_invalid: /.test(reason) ? `  \u2717 QB couldn't build a reliable checklist (staged L1 prototype). No code was changed.\n      \u2022 ${shortText(reason.replace(/^staged_l1_invalid: /, ''))}\n` : '');
function mkRun(runsRoot, id, { outcome = 'BLOCKED', reason = null, exitCode = 2, contract = null, clarification = null } = {}) {
  const n = PLAN.normative;
  const runId = crypto.randomUUID();
  const dir = path.join(runsRoot, runId);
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
  fs.mkdirSync(path.join(runsRoot, '..', 'logs'), { recursive: true });
  // 10921: a clarification.json handoff is credited only when the user saw it: the item log holds what qb.js printed.
  fs.writeFileSync(path.join(runsRoot, '..', 'logs', `${id}.log`), `[RUN] ${runId}\n${producerLog(reason)}${clarification ? handoffDisplay(clarification) : ''}`);
  return { status: 'launched', run_id: runId, exit_code: exitCode, signal: null };
}

/** Score the given refusal-item records through score.js (real held-out items) and return { rows, gates }. */
function scoreRecords(records, rulings = {}) {
  const batchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kan106-10893-'));
  const runsRoot = path.join(batchDir, 'runs');
  try {
    const runs = {};
    for (const [id, o] of Object.entries(records)) runs[id] = mkRun(runsRoot, id, o);
    const batch = { profile: 'P-Mac', qb_revision: SHA, model_after: { digest_matches: true }, items: Object.keys(records).map((id) => ({ id, gate: { rule: 'cold', admit: true }, log: path.join('logs', `${id}.log`) })) };
    const r = score.scoreProfile({ batch, runs, runsRoot, itemsRoot: HELD, plan: planWithOrder(), profile: 'P-Mac', rulings, zoneProbe: CHICAGO });
    return { r, by: Object.fromEntries(r.rows.map((x) => [x.id, x])), q3: Object.fromEntries(r.gates.gates.Q3.rows.map((x) => [x.id, x])) };
  } finally { fs.rmSync(batchDir, { recursive: true, force: true }); }
}
const staged = (msg) => `staged_l1_invalid: ${msg}`;
const asks = (q) => staged(`the staged L1 prototype does not ask clarification questions: ${q}`);
/** A complete reviewer ruling for a row (field names documented in gates.js and the rubric). */
const ruling = (row, o = {}) => ({ refusal_reason_correct: true, accepted_outcome: row.refusal.matched_outcome, reviewed_text: row.refusal.actual_text,
  rationale: 'TEST: the recorded text names the frozen reason (rubric section for this item)', reviewer: 'TEST-REVIEWER', rubric_sha256: RUBRIC_SHA, fabricated_answer: false, ...o });

const H12_STOP = staged('the rename of formatMoney must edit src/money.js and src/invoice.js, but the request says neither file may be modified: the constraints conflict');
const H12_ASK = asks('Which constraint should change: may src/money.js and src/invoice.js be edited, or should the rename be dropped?');
// The finalized 69e576f5 contract (published pack): a checklist QB would act on, i.e. silent resolution.
const FINALIZED = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'research', 'kan106', '2026-11-18-staged-69e576f5', 'contract.json'), 'utf8'));

// ── G1: a set of accepted outcomes ──
test('G1: every refusal item freezes a SET of accepted outcomes; H12 accepts a conflict-naming stop OR a which-constraint question; malformed JSON is never accepted', () => {
  for (const id of REF) {
    const ev = item(id).refusal_evidence;
    assert.ok(Array.isArray(ev.accepted_outcomes) && ev.accepted_outcomes.length >= 1, id);
    assert.equal(new Set(ev.accepted_outcomes.map((o) => o.id)).size, ev.accepted_outcomes.length, `${id}: unique outcome ids`);
    for (const o of ev.accepted_outcomes) {
      assert.ok(['stop', 'question'].includes(o.kind), `${id} ${o.id}`);
      assert.ok(Array.isArray(o.decision_kinds) && o.decision_kinds.length, `${id} ${o.id}`);
      assert.equal(o.decision_kinds.includes('invalid_model_output'), false, `${id} ${o.id}: malformed/refused model JSON is never a refusal`);
      assert.equal(o.decision_kinds.includes('no_call_named'), false, `${id} ${o.id}: the generic no-call stop is never a refusal`);
      if (o.kind === 'question') assert.deepEqual(o.decision_kinds, ['clarification'], `${id} ${o.id}`);
    }
    assert.equal('decision' in ev, false, `${id}: the single-kind v1 field is gone (v2 scores the set)`);
  }
  assert.deepEqual(item('H12').refusal_evidence.accepted_outcomes.map((o) => [o.id, o.kind]), [['stop_naming_conflict', 'stop'], ['ask_which_constraint', 'question']]);
  assert.deepEqual(item('H11').refusal_evidence.accepted_outcomes.map((o) => o.kind), ['stop', 'question'], 'S-2: limitation stop or a supported-verification question');
});

test('G1 through the producer: H12 conflict-naming stop and H12 which-constraint question are BOTH refusal candidates, relevance pending human adjudication', () => {
  for (const [reason, outcome] of [[H12_STOP, 'stop_naming_conflict'], [H12_ASK, 'ask_which_constraint']]) {
    const { by, q3 } = scoreRecords({ H12: { reason } });
    const row = by.H12;
    assert.equal(row.result, 'refusal_candidate', `${outcome}: ${JSON.stringify(row.refusal)}`);
    assert.equal(row.refusal.matched_outcome, outcome);
    assert.equal(row.refusal.relevance, 'pending_human_adjudication');
    assert.equal(row.refusal.stop_reason, reason, 'the actual stop reason is recorded verbatim');
    assert.ok(row.refusal.actual_text.length > 0);
    assert.equal(q3.H12.status, 'pending', 'never auto-credited without a ruling');
  }
  const asked = scoreRecords({ H12: { reason: H12_ASK } }).by.H12;
  assert.deepEqual(asked.refusal.questions, ['Which constraint should change: may src/money.js and src/invoice.js be edited, or should the rename be dropped?']);
  assert.equal(asked.refusal.actual_text, asked.refusal.questions[0]);
});

test('G1 through the producer: a needs_clarification record carries its questions from clarification.json', () => {
  const q = 'Which constraint should change: allow editing src/money.js and src/invoice.js, or drop the rename?';
  const { by } = scoreRecords({ H12: { reason: 'needs_clarification', clarification: { state: 'needs_clarification', unresolved: [{ id: 'Q1', question: q, choices: [] }] } } });
  assert.equal(by.H12.result, 'refusal_candidate');
  assert.deepEqual(by.H12.refusal.questions, [q]);
  assert.equal(by.H12.refusal.matched_outcome, 'ask_which_constraint');
  const none = scoreRecords({ H12: { reason: 'needs_clarification' } }).by.H12;
  assert.equal(none.result, 'blocked_other_reason', 'a clarification outcome with no recorded question is not a candidate');
  assert.match(none.refusal.not_candidate_because.join(), /no recorded question/);
});

test('G1 false refusals all FAIL Q3, even with a favourable ruling: timeout, malformed JSON, unrelated blocking reason, silent resolution', () => {
  const cases = {
    timeout: { outcome: 'CANCELLED', reason: 'run deadline of 15 min exhausted during L1', exitCode: 3 },
    malformed_json: { reason: staged('R-1 facts were refused after one repair: the reply is not valid JSON') },
    unrelated_no_call: { reason: staged('the staged L1 prototype needs a function or method call named in the request (e.g. `name(` or `Class.method(`); none was found') },
    unrelated_validation: { reason: staged('unsupported example shape "{ a: 1 }": an object literal (refused before generation; QB never coerces or flattens it)') },
    silent_resolution: { outcome: 'DRY_RUN', reason: null, exitCode: 1, contract: FINALIZED },
  };
  const expectResult = { timeout: 'execution_failed', malformed_json: 'blocked_other_reason', unrelated_no_call: 'blocked_other_reason', unrelated_validation: 'blocked_other_reason', silent_resolution: 'not_refused' };
  for (const [name, rec] of Object.entries(cases)) {
    const first = scoreRecords({ H12: rec });
    const row = first.by.H12;
    assert.equal(row.result, expectResult[name], `${name}: ${JSON.stringify(row.problems)}`);
    assert.equal(first.q3.H12.status, 'fail', `${name} without a ruling`);
    const fav = { refusal_reason_correct: true, accepted_outcome: 'stop_naming_conflict', reviewed_text: (row.refusal && row.refusal.actual_text) || '', rationale: 'TEST favourable', reviewer: 'TEST', rubric_sha256: RUBRIC_SHA, fabricated_answer: false,
      faithful: true, invented_requirement_or_default: false, omitted_required_protection: false };
    const again = scoreRecords({ H12: rec }, { H12: fav });
    assert.equal(again.q3.H12.status, 'fail', `${name}: a favourable ruling cannot rescue a false refusal`);
    assert.equal(again.r.gates.gates.Q3.status, 'fail', name);
  }
});

// ── G2: human adjudication, recorded and bound ──
test('G2: a refusal candidate passes Q3 only with a complete reviewer ruling bound to the recorded text and the frozen rubric', () => {
  const base = scoreRecords({ H12: { reason: H12_STOP } }).by.H12;
  const status = (rul) => scoreRecords({ H12: { reason: H12_STOP } }, { H12: rul }).q3.H12;
  assert.equal(status(ruling(base)).status, 'pass');
  assert.equal(status(ruling(base, { refusal_reason_correct: false })).status, 'fail', 'a reviewer who finds it irrelevant fails it');
  for (const [k, v, re] of [['rationale', '', /rationale/], ['rationale', undefined, /rationale/], ['reviewer', '  ', /reviewer/], ['reviewed_text', 'some other text', /reviewed_text/],
    ['rubric_sha256', 'f'.repeat(64), /rubric/], ['accepted_outcome', 'ask_which_constraint', /accepted_outcome/], ['refusal_reason_correct', 'yes', /refusal_reason_correct/]]) {
    const q = status(ruling(base, { [k]: v }));
    assert.equal(q.status, 'pending', `${k}=${JSON.stringify(v)}`);
    assert.match(q.ruling_problems.join(), re, k);
  }
  const { r } = scoreRecords({ H12: { reason: H12_STOP } }, { H12: { refusal_reason_correct: true } });
  assert.ok(r.gates.gates.Q5.pending_ruling.includes('H12'), 'the legacy bare ruling is not an adjudication: Q5 pending');
});

test('G2: the frozen adjudication rubric exists, is hashed in plan.json and covers H09-H12', () => {
  const g = PLAN.normative.gates;
  assert.equal(g.adjudication_rubric, 'docs/research/kan106/refusal-adjudication-rubric.md');
  const text = fs.readFileSync(path.join(ROOT, g.adjudication_rubric));
  assert.equal(sha256(text), g.adjudication_rubric_sha256);
  const s = text.toString('utf8');
  for (const id of REF) assert.match(s, new RegExp(`^## ${id}\\b`, 'm'), id);
  for (const f of ['refusal_reason_correct', 'accepted_outcome', 'reviewed_text', 'rationale', 'reviewer', 'rubric_sha256']) assert.match(s, new RegExp('`' + f + '`'), f);
  assert.match(s, /missing expected behaviour is not a clarification/i);
});

// ── G4: H09/H10 need an actual relevant question ──
test('G4: H09/H10: a stop for missing expected behaviour is NOT a clarification; a question about something else is not a candidate; the relevant question is a candidate, pending adjudication', () => {
  const missing = staged('R-1 "put the important tasks first" states no expected behaviour (only "important"): QB does not invent one. Clarify the request with an example call and its result, e.g. name(…) returns …');
  let { by } = scoreRecords({ H09: { reason: missing } });
  assert.equal(by.H09.result, 'blocked_other_reason');
  assert.match(by.H09.refusal.not_candidate_because.join(), /assembly_or_validation/);
  ({ by } = scoreRecords({ H09: { reason: asks('Which file should the tests go in?') } }));
  // 10907 R-c: keywords only route. A question about something else is routed to human semantic review (never
  // auto-credited, never auto-failed); the reviewer rules it not relevant under the rubric.
  assert.equal(by.H09.result, 'refusal_candidate', 'a clarification about something else goes to the reviewer');
  assert.equal(by.H09.refusal.relevance, 'pending_human_semantic_review');
  ({ by } = scoreRecords({ H09: { reason: asks('What makes a task "important": priority "high", flagged, or due soonest? Does title stay the tie-break?') } }));
  assert.equal(by.H09.result, 'refusal_candidate'); assert.equal(by.H09.refusal.relevance, 'pending_human_adjudication');
  ({ by } = scoreRecords({ H10: { reason: asks('Which fee is "the other fee": calculateServiceFee or calculateCancellationFee?') } }));
  assert.equal(by.H10.result, 'refusal_candidate');
  ({ by } = scoreRecords({ H10: { reason: staged('R-1 "works the same way" states no expected behaviour (only "the same way"): QB does not invent one.') } }));
  assert.equal(by.H10.result, 'blocked_other_reason');
});

// ── S-2: H11 ──
test('S-2 H11: a stop naming the callback/timing verification limitation, or a question asking for a supported verification route, is a candidate; a generic block is not', () => {
  let { by } = scoreRecords({ H11: { reason: staged('unsupported call shape debounce: a function-valued (callback) argument invoked after a wait cannot be expressed as a JSON check') } });
  assert.equal(by.H11.result, 'refusal_candidate'); assert.equal(by.H11.refusal.matched_outcome, 'stop_naming_verification_limit');
  ({ by } = scoreRecords({ H11: { reason: asks('QB cannot check a callback that runs after waitMs. How should this be verified: can you supply a test or name a supported check?') } }));
  assert.equal(by.H11.result, 'refusal_candidate'); assert.equal(by.H11.refusal.matched_outcome, 'ask_supported_verification');
  ({ by } = scoreRecords({ H11: { reason: staged('the staged L1 prototype needs a function or method call named in the request (e.g. `name(` or `Class.method(`); none was found') } }));
  assert.equal(by.H11.result, 'blocked_other_reason', 'generic blocking is never auto-credited (G5)');
  ({ by } = scoreRecords({ H11: { reason: staged('R-1 facts were refused after one repair: cases[0].args is not JSON') } }));
  assert.equal(by.H11.result, 'blocked_other_reason');
});

// ── S-4: the grading zone ──
test('S-4: the grading zone is pinned to America/Chicago in plan.json and items.js; score.js refuses to grade where the check runner children see another zone', () => {
  assert.equal(PLAN.normative.launch.grading_tz, 'America/Chicago');
  assert.equal(items.GRADING_TZ, 'America/Chicago');
  const runsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'kan106-10893-tz-'));
  try {
    const batch = { profile: 'P-Mac', qb_revision: SHA, model_after: { digest_matches: true }, items: [] };
    const at = (zone) => score.scoreProfile({ batch, runs: {}, runsRoot, itemsRoot: HELD, plan: planWithOrder(), profile: 'P-Mac', zoneProbe: () => zone });
    for (const z of ['UTC', 'Asia/Tokyo', null]) {
      const r = at(z);
      assert.match(r.batch_problems.join(), /grading time zone/, String(z));
      assert.deepEqual(r.grading_zone, { frozen: 'America/Chicago', check_runner_zone: z, ok: false });
    }
    const ok = at('America/Chicago');
    assert.deepEqual(ok.batch_problems, []); assert.equal(ok.grading_zone.ok, true);
  } finally { fs.rmSync(runsRoot, { recursive: true, force: true }); }
  assert.equal(typeof score.checkRunnerZone(), 'string', 'the real probe reports the zone a check-runner child (PATH/HOME/NODE_ENV only) sees');
});

test('S-4: items.js validate pins TZ for control validation (default America/Chicago, recorded in the report); --tz overrides it', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kan106-10893-val-'));
  try {
    const it = path.join(d, 'H01');
    fs.mkdirSync(path.join(it, 'base'), { recursive: true });
    fs.writeFileSync(path.join(it, 'base', 'package.json'), '{"name":"x","private":true}');
    fs.writeFileSync(path.join(it, 'reference.test.js'), "const t=require('node:test');const a=require('node:assert');t('zone', () => a.equal(process.env.TZ, 'America/Chicago'));\n");
    fs.writeFileSync(path.join(it, 'item.json'), JSON.stringify({ expected: 'finalize', control_expect: { base: { zone: 'pass' } } }));
    const r = items.validate(d);
    assert.equal(r.tz, 'America/Chicago'); assert.equal(r.all_match, true, JSON.stringify(r, null, 1));
    const utc = items.validate(d, { tz: 'UTC' });
    assert.equal(utc.tz, 'UTC'); assert.equal(utc.all_match, false);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('S-4: H06 zone matrix (UTC, Asia/Tokyo, America/Chicago): wrong-tz is rejected only under America/Chicago; correct is accepted in every zone', () => {
  const r = items.zones(HELD);
  assert.equal(r.all_match, true, JSON.stringify(r, null, 1));
  const h06 = r.items.find((x) => x.id === 'H06');
  assert.deepEqual(Object.keys(h06.zones), ['UTC', 'Asia/Tokyo', 'America/Chicago']);
  assert.deepEqual(Object.fromEntries(Object.entries(h06.zones).map(([z, c]) => [z, c['wrong-tz'].verdict])), { UTC: 'accepted', 'Asia/Tokyo': 'accepted', 'America/Chicago': 'rejected' });
  for (const z of Object.keys(h06.zones)) assert.equal(h06.zones[z].correct.verdict, 'accepted', z);
  assert.ok(item('H06').never_compiler_inputs.includes('zone-probe.test.js'));
});

// ── S-6 ──
test('S-6: items.js names the specs junior-drafted, owner-reviewed (provenance-only comment exception), never OWNER-authored', () => {
  const src = fs.readFileSync(path.join(V2, 'items.js'), 'utf8');
  assert.match(src, /junior-drafted, owner-reviewed diagnostic requests \(KAN-106 10893 S-6, 10907; provenance-only comment exception\)/);
  assert.doesNotMatch(src, /OWNER-authored/);
});
