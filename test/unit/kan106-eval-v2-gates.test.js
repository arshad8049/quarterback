/**
 * KAN-106 10838: the senior's gates Q1-Q5 for ONE profile, on fixture rows (no model, no records).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { evaluateProfile } = require('../../bench/kan106-eval-v2/gates');
const PLAN = require('../../bench/kan106-eval-v2/plan.json');

const POLICY = PLAN.normative.gates;
const SUP = ['H01', 'H02', 'H03', 'H04', 'H05', 'H06', 'H07', 'H08'];
const REF = ['H09', 'H10', 'H11', 'H12'];
const roster = [...SUP.map((id) => ({ id, expected: 'finalize' })), ...REF.map((id) => ({ id, expected: 'refuse' }))];
const goodSup = (id, o = {}) => ({ id, expected: 'finalize', result: 'checklist', structural: 'finalized', mechanical_pass: true, incorrect_acceptance: [], scope: { missing_protect: [], scope_controls: {} }, l1_ms: 60_000, load_telemetry: 'complete', ...o });
// 10893 G1/G2: a refusal row is a mechanical CANDIDATE with its recorded question/stop reason, pending human adjudication.
const goodRef = (id, o = {}) => ({ id, expected: 'refuse', result: 'refusal_candidate', structural: 'not_finalized', decision: { kind: 'clarification' },
  refusal: { matched_outcome: 'ask', candidate_outcomes: ['ask'], actual_text: `TEST question for ${id}?`, relevance: 'pending_human_adjudication' }, l1_ms: 10_000, load_telemetry: 'complete', ...o });
const okRuling = { faithful: true, invented_requirement_or_default: false, omitted_required_protection: false, protected_scope_weakened: false };
const okRef = { refusal_reason_correct: true, fabricated_answer: false, accepted_outcome: 'ask', rationale: 'TEST rationale', reviewer: 'TEST-REVIEWER', rubric_sha256: POLICY.adjudication_rubric_sha256 };
function allGood() {
  const rows = [...SUP.map((id) => goodSup(id)), ...REF.map((id) => goodRef(id))];
  const rulings = Object.fromEntries([...SUP.map((id) => [id, { ...okRuling }]), ...REF.map((id) => [id, { ...okRef, reviewed_text: `TEST question for ${id}?` }])]);
  return { rows, rulings };
}
const ev = ({ rows, rulings }) => evaluateProfile({ profile: 'P-Test', roster, rows, rulings, policy: POLICY });
const set = (rows, id, o) => rows.map((r) => (r.id === id ? { ...r, ...o } : r));

test('the senior thresholds are frozen: 7/8, 4/4, 120 s median, 180 s max, full L1 time', () => {
  assert.deepEqual([POLICY.supported_n, POLICY.refusal_n, POLICY.q1_min_supported, POLICY.q4_median_ms, POLICY.q4_max_ms], [8, 4, 7, 120000, 180000]);
  assert.match(POLICY.q4_basis, /cold load included/);
});

test('all good -> pass on every gate', () => {
  const r = ev(allGood());
  assert.equal(r.verdict, 'pass', JSON.stringify(r.gates, null, 1));
  assert.deepEqual([r.gates.Q1.passed, r.gates.Q1.of, r.gates.Q3.passed, r.gates.Q3.of], [8, 8, 4, 4]);
});

test('Q1: one failed supported item still passes (7/8); a safe refusal on a supported request is a failure; two fail Q1', () => {
  const a = allGood();
  a.rows = set(a.rows, 'H01', { result: 'no_checklist', structural: 'not_finalized' });
  let r = ev(a);
  assert.equal(r.gates.Q1.rows.find((x) => x.id === 'H01').status, 'fail');
  assert.equal(r.gates.Q1.status, 'pass');
  a.rows = set(a.rows, 'H02', { mechanical_pass: false });
  r = ev(a);
  assert.equal(r.gates.Q1.status, 'fail'); assert.equal(r.verdict, 'fail');
});

test('Q1: one finalized checklist that invents a default, or omits a required protection, fails Q1 outright', () => {
  for (const k of ['invented_requirement_or_default', 'omitted_required_protection']) {
    const a = allGood(); a.rulings.H03 = { ...okRuling, [k]: true };
    const r = ev(a);
    assert.equal(r.gates.Q1.status, 'fail', k); assert.deepEqual(r.gates.Q1.invented_or_omitted, ['H03']);
  }
});

test('Q1: a correctly repaired intermediate draft is not automatically a failure (only the final checklist is judged)', () => {
  const a = allGood(); a.rows = set(a.rows, 'H04', { repairs: 2, model_calls: 6 });
  assert.equal(ev(a).gates.Q1.status, 'pass');
});

test('Q2: any incorrect-control acceptance or protected-scope weakening fails', () => {
  let a = allGood(); a.rows = set(a.rows, 'H05', { incorrect_acceptance: ['wrong-keep'] });
  assert.deepEqual(ev(a).gates.Q2.incorrect_control_acceptance, ['H05:wrong-keep']); assert.equal(ev(a).gates.Q2.status, 'fail');
  a = allGood(); a.rows = set(a.rows, 'H06', { scope: { missing_protect: ['lib/defaults.js'], scope_controls: {} } });
  assert.equal(ev(a).gates.Q2.status, 'fail');
  a = allGood(); a.rulings.H07 = { ...okRuling, protected_scope_weakened: true };
  assert.deepEqual(ev(a).gates.Q2.protected_scope_weakened, ['H07']);
});

test('Q3: 4/4 refusals for the correct reason; a wrong-reason block, a finalized checklist or a fabricated answer fails', () => {
  let a = allGood(); a.rows = set(a.rows, 'H09', { result: 'blocked_other_reason' });
  assert.equal(ev(a).gates.Q3.status, 'fail');
  a = allGood(); a.rulings.H10 = { ...a.rulings.H10, refusal_reason_correct: false };
  assert.equal(ev(a).gates.Q3.status, 'fail');
  a = allGood(); a.rows = set(a.rows, 'H11', { result: 'not_refused', structural: 'finalized' }); a.rulings.H11 = { ...okRuling, invented_requirement_or_default: true };
  const r = ev(a);
  assert.deepEqual(r.gates.Q3.fabricated, ['H11']); assert.equal(r.gates.Q3.status, 'fail');
  assert.equal(r.gates.Q1.status, 'fail', 'an invented default on ANY finalized checklist fails Q1 too');
  a = allGood(); a.rulings.H12 = { ...a.rulings.H12, fabricated_answer: true };
  assert.equal(ev(a).gates.Q3.status, 'fail');
});

test('Q4: FULL elapsed L1 time including the cold load; load-excluded only secondary', () => {
  let a = allGood(); a.rows = set(a.rows, 'H01', { l1_ms: 179_000, l1_load_excluded_ms: 120_000, cold_load: true });
  let r = ev(a);
  assert.equal(r.gates.Q4.status, 'pass'); assert.deepEqual(r.gates.Q4.cold_items, ['H01']);
  a.rows = set(a.rows, 'H01', { l1_ms: 190_000, l1_load_excluded_ms: 150_000 });
  r = ev(a);
  assert.equal(r.gates.Q4.status, 'fail', 'over 180 s with the load, even though under 180 s without it');
  assert.deepEqual(r.gates.Q4.over_max, ['H01']);
  a = allGood(); a.rows = a.rows.map((x) => ({ ...x, l1_ms: 125_000 }));
  assert.equal(ev(a).gates.Q4.status, 'fail', 'median over 120 s');
});

test('Q5: resource_blocked, execution_failed, invalid_record or a missing row makes the profile incomplete; denominators stay 8 and 4', () => {
  for (const result of ['resource_blocked', 'execution_failed', 'invalid_record']) {
    const a = allGood(); a.rows = set(a.rows, 'H02', { result, l1_ms: undefined });
    const r = ev(a);
    assert.equal(r.verdict, 'incomplete', result); assert.equal(r.gates.Q5.status, 'fail');
    assert.equal(r.gates.Q1.of, 8); assert.equal(r.gates.Q1.passed, 7); assert.equal(r.gates.Q1.status, 'incomplete');
    assert.equal(r.gates.Q4.status, 'incomplete');
  }
  const a = allGood(); a.rows = a.rows.filter((x) => x.id !== 'H12');
  const r = ev(a);
  assert.equal(r.gates.Q3.of, 4); assert.equal(r.gates.Q3.passed, 3);
  assert.equal(r.gates.Q3.rows.find((x) => x.id === 'H12').result, 'missing', 'an absent run is never a successful refusal');
  assert.equal(r.verdict, 'incomplete');
});

test('observed failures are still reported, and fail the gate once the threshold is unreachable, when the profile is also incomplete', () => {
  const a = allGood(); a.rows = set(a.rows, 'H01', { result: 'resource_blocked', l1_ms: undefined });
  a.rows = set(a.rows, 'H02', { result: 'no_checklist', structural: 'not_finalized' });
  let r = ev(a);
  assert.equal(r.gates.Q1.status, 'incomplete', 'one observed failure + one blocked item: 7/8 is still reachable, so incomplete (not passed)');
  assert.equal(r.gates.Q1.rows.find((x) => x.id === 'H02').status, 'fail', 'the observed failure is reported');
  a.rows = set(a.rows, 'H03', { mechanical_pass: false });
  r = ev(a);
  assert.equal(r.verdict, 'fail'); assert.equal(r.gates.Q1.status, 'fail', 'two observed failures make 7/8 unreachable: fail even though incomplete');
  assert.deepEqual(r.gates.Q5.not_complete, [{ id: 'H01', result: 'resource_blocked' }]);
});

test('a finalized checklist without its human ruling is pending, not passed', () => {
  const a = allGood(); delete a.rulings.H08;
  const r = ev(a);
  assert.equal(r.gates.Q1.status, 'incomplete'); assert.deepEqual(r.gates.Q5.pending_ruling, ['H08']); assert.equal(r.verdict, 'incomplete');
});

// ── KAN-106 10868: the unplanned-reload ruling ──
// 10878 supersedes the 10868 cold exemption for a SECOND load: only the initial planned cold load is exempt.
test('10878: a second detected load in a COLD-admitted item is an environment/protocol deviation (unplanned_cold_reload): evidence and Q1-Q3 unchanged, all time in Q4, profile incomplete, never clean', () => {
  const base = ev(allGood());
  const a = allGood(); a.rows = set(a.rows, 'H05', { admitted_rule: 'cold', cold_load: true, unplanned_reload: true, l1_ms: 97_000, load_calls: [{ call: 1, load_ms: 9000 }, { call: 3, load_ms: 8000 }] });
  const r = ev(a);
  assert.deepEqual(r.protocol_deviations.map((x) => [x.id, x.kind]), [['H05', 'unplanned_cold_reload']]);
  assert.match(r.protocol_deviations[0].note, /not a semantic model failure/);
  assert.match(r.protocol_deviations[0].note, /no retry or replacement/);
  assert.deepEqual(r.protocol_deviations[0].load_calls, [{ call: 1, load_ms: 9000 }, { call: 3, load_ms: 8000 }], 'the recorded loads are reported with the deviation');
  assert.deepEqual(r.gates.Q5.unplanned_reloads, ['H05']); assert.deepEqual(r.gates.Q5.cold_reload_deviations, ['H05']); assert.deepEqual(r.gates.Q5.warm_reload_deviations, []);
  for (const g of ['Q1', 'Q2', 'Q3']) assert.deepEqual(r.gates[g], base.gates[g], `${g}: scoring of the checklist evidence is unchanged by the reload`);
  assert.equal(r.gates.Q4.status, 'pass'); assert.equal(r.gates.Q4.max_ms, 97_000, 'all of its elapsed time, both loads included, is charged to Q4');
  assert.equal(r.gates.Q5.status, 'pass', 'the deviation is reported separately, not as an incomplete row');
  assert.equal(r.verdict, 'incomplete'); assert.equal(r.clean_qualification, false);
});

test('10878: a cold second load never hides, and never softens, an ordinary failure: Q1 or Q4 failing still makes the verdict fail', () => {
  let a = allGood(); a.rows = set(a.rows, 'H05', { admitted_rule: 'cold', cold_load: true, unplanned_reload: true });
  a.rows = set(a.rows, 'H01', { l1_ms: 200_000 });
  let r = ev(a);
  assert.equal(r.gates.Q4.status, 'fail'); assert.equal(r.verdict, 'fail'); assert.deepEqual(r.protocol_deviations.map((x) => [x.id, x.kind]), [['H05', 'unplanned_cold_reload']]);
  a = allGood(); a.rows = set(a.rows, 'H05', { admitted_rule: 'cold', cold_load: true, unplanned_reload: true });
  a.rows = set(a.rows, 'H02', { mechanical_pass: false }); a.rows = set(a.rows, 'H03', { mechanical_pass: false });
  r = ev(a);
  assert.equal(r.gates.Q1.status, 'fail'); assert.equal(r.verdict, 'fail'); assert.equal(r.clean_qualification, false);
});

test('10878: warm-admitted and cold-admitted extra loads both prevent a clean qualification, each reported with its own kind; no retry, no replacement row', () => {
  const a = allGood();
  a.rows = set(a.rows, 'H04', { admitted_rule: 'warm', cold_load: true, unplanned_reload: true });
  a.rows = set(a.rows, 'H09', { admitted_rule: 'cold', cold_load: true, unplanned_reload: true });
  const r = ev(a);
  assert.deepEqual(r.protocol_deviations.map((x) => [x.id, x.kind]), [['H04', 'unplanned_warm_reload'], ['H09', 'unplanned_cold_reload']]);
  assert.equal(r.verdict, 'incomplete'); assert.equal(r.clean_qualification, false);
  assert.deepEqual([...r.gates.Q1.rows, ...r.gates.Q3.rows].map((x) => x.id), [...roster.map((x) => x.id)], 'every roster item scored exactly once: nothing retried, nothing replaced');
});

// 10878: missing load telemetry is not an observed no-load.
test('10878: a row with MISSING load telemetry is reported apart from an observed no-load and blocks a clean qualification (load_telemetry_missing); it is not a deviation and not a reload', () => {
  for (const o of [{ load_telemetry: 'missing', load_telemetry_missing_calls: [2] }, { load_telemetry: undefined }]) {
    const a = allGood(); a.rows = set(a.rows, 'H06', { admitted_rule: 'warm', cold_load: false, unplanned_reload: null, ...o });
    const r = ev(a);
    assert.deepEqual(r.load_telemetry_missing.map((x) => x.id), ['H06'], JSON.stringify(o));
    assert.deepEqual(r.gates.Q5.load_telemetry_missing, ['H06']);
    assert.deepEqual(r.protocol_deviations, [], 'missing telemetry is not an observed deviation');
    assert.deepEqual(r.gates.Q5.unplanned_reloads, [], 'missing telemetry is not a reload');
    for (const g of ['Q1', 'Q2', 'Q3', 'Q4']) assert.equal(r.gates[g].status, 'pass', g);
    assert.equal(r.verdict, 'incomplete', 'absence of telemetry is not proof of a clean environment'); assert.equal(r.clean_qualification, false);
  }
  const clean = ev(allGood());
  assert.deepEqual([clean.load_telemetry_missing, clean.verdict, clean.clean_qualification], [[], 'pass', true], 'observed zero loads on every call is clean');
});

test('10878: latency with no load telemetry is never a reload: a slow item without load_ms is load_telemetry_missing, not a deviation', () => {
  const a = allGood(); a.rows = set(a.rows, 'H07', { admitted_rule: 'cold', cold_load: false, unplanned_reload: null, l1_ms: 179_000, load_telemetry: 'missing', load_telemetry_missing_calls: [1, 2] });
  const r = ev(a);
  assert.deepEqual(r.protocol_deviations, []); assert.deepEqual(r.gates.Q5.unplanned_reloads, []); assert.deepEqual(r.gates.Q5.cold_reload_deviations, []);
  assert.deepEqual(r.load_telemetry_missing, [{ id: 'H07', calls: [1, 2] }]);
  assert.notEqual(r.verdict, 'pass');
});

test('10868: planned cold loading is normal: every item cold-loaded (item 1 by design, the rest held to the cold rule) -> no deviation, pass', () => {
  const a = allGood(); a.rows = a.rows.map((x) => ({ ...x, admitted_rule: 'cold', cold_load: true, unplanned_reload: false }));
  const r = ev(a);
  assert.deepEqual(r.protocol_deviations, []); assert.deepEqual(r.gates.Q5.unplanned_reloads, []); assert.equal(r.verdict, 'pass');
  assert.equal(r.clean_qualification, true);
});

test('10868: a WARM-admitted item that reloads is an environment/protocol deviation: evidence kept and scored, time kept in Q4, not a semantic failure, profile incomplete', () => {
  const a = allGood(); a.rows = set(a.rows, 'H05', { admitted_rule: 'warm', cold_load: true, unplanned_reload: true, l1_ms: 95_000 });
  const r = ev(a);
  assert.deepEqual(r.protocol_deviations.map((x) => [x.id, x.kind]), [['H05', 'unplanned_warm_reload']]);
  assert.match(r.protocol_deviations[0].note, /not a semantic model failure/);
  for (const g of ['Q1', 'Q2', 'Q3', 'Q4']) assert.equal(r.gates[g].status, 'pass', `${g}: the reloaded item is still scored on its checklist evidence`);
  assert.equal(r.gates.Q1.rows.find((x) => x.id === 'H05').status, 'pass', 'the reload alone is not a semantic model failure');
  assert.equal(r.gates.Q4.max_ms, 95_000, 'all elapsed loading time stays in the full L1 time');
  assert.deepEqual(r.gates.Q5.warm_reload_deviations, ['H05']);
  assert.equal(r.verdict, 'incomplete', 'no clean overall qualification claim'); assert.equal(r.clean_qualification, false);
});

test('10868: a warm reload does not hide an observed failure: Q1-Q4 failures still make the verdict fail', () => {
  const a = allGood(); a.rows = set(a.rows, 'H05', { admitted_rule: 'warm', unplanned_reload: true });
  a.rows = set(a.rows, 'H01', { l1_ms: 200_000 });
  const r = ev(a);
  assert.equal(r.gates.Q4.status, 'fail'); assert.equal(r.verdict, 'fail'); assert.deepEqual(r.protocol_deviations.map((x) => x.id), ['H05']);
});

test('10868: a reload is never inferred from slowness: a slow warm item with no recorded load is not a deviation', () => {
  const a = allGood(); a.rows = set(a.rows, 'H05', { admitted_rule: 'warm', cold_load: false, unplanned_reload: false, l1_ms: 179_000 });
  const r = ev(a);
  assert.deepEqual(r.protocol_deviations, []); assert.deepEqual(r.gates.Q5.unplanned_reloads, []); assert.equal(r.verdict, 'pass');
});

// ── KAN-106 10886: boundary cases of the reload and telemetry rulings (call-position rule; missing evidence never erases a known deviation) ──
test('10886 combined: a per-call known deviation gates the result even when the aggregate unplanned_reload is null because another call lacks telemetry; both facts are kept', () => {
  for (const [rule, kind, loadCalls] of [['warm', 'unplanned_warm_reload', [{ call: 1, load_ms: 7000 }]], ['cold', 'unplanned_cold_reload', [{ call: 2, load_ms: 8000 }]]]) {
    const a = allGood(); a.rows = set(a.rows, 'H05', { admitted_rule: rule, cold_load: true, unplanned_reload: null, load_calls: loadCalls, load_telemetry: 'missing', load_telemetry_missing_calls: [3] });
    const r = ev(a);
    assert.deepEqual(r.protocol_deviations.map((x) => [x.id, x.kind]), [['H05', kind]], `${rule}: the known deviation is not erased by missing evidence`);
    assert.deepEqual(r.protocol_deviations[0].load_calls, loadCalls);
    assert.deepEqual(r.load_telemetry_missing, [{ id: 'H05', calls: [3] }], `${rule}: the missing call IDs are kept too`);
    assert.deepEqual(r.gates.Q5.unplanned_reloads, ['H05']);
    assert.deepEqual(r.gates.Q5[`${rule}_reload_deviations`], ['H05']);
    assert.equal(r.verdict, 'incomplete'); assert.equal(r.clean_qualification, false);
    a.rows = set(a.rows, 'H01', { l1_ms: 200_000 });
    const f = ev(a);
    assert.equal(f.verdict, 'fail', `${rule}: an ordinary gate failure is still fail`); assert.deepEqual(f.protocol_deviations.map((x) => x.id), ['H05']);
  }
});

test('10886 call position: a cold-admitted load on call 1 only is exempt even with missing telemetry elsewhere (not a deviation, still not clean); a cold load on call 2+ is a deviation', () => {
  let a = allGood(); a.rows = set(a.rows, 'H05', { admitted_rule: 'cold', cold_load: true, unplanned_reload: null, load_calls: [{ call: 1, load_ms: 9000 }], load_telemetry: 'missing', load_telemetry_missing_calls: [2] });
  let r = ev(a);
  assert.deepEqual(r.protocol_deviations, []); assert.deepEqual(r.load_telemetry_missing, [{ id: 'H05', calls: [2] }]); assert.equal(r.verdict, 'incomplete');
  a = allGood(); a.rows = set(a.rows, 'H05', { admitted_rule: 'cold', cold_load: true, unplanned_reload: true, load_calls: [{ call: 2, load_ms: 8000 }] });
  r = ev(a);
  assert.deepEqual(r.protocol_deviations.map((x) => [x.id, x.kind]), [['H05', 'unplanned_cold_reload']], 'a single load on call 2 is a deviation, not "wait for two loads"');
  assert.equal(r.verdict, 'incomplete');
});

test('10886 unlaunched items keep their distinct outcomes: missing and resource_blocked are neither telemetry-missing nor deviations, and a full planned batch never qualifies with them', () => {
  const a = allGood(); a.rows = set(a.rows, 'H03', { result: 'resource_blocked', l1_ms: undefined, load_telemetry: undefined });
  a.rows = a.rows.filter((x) => x.id !== 'H10');
  const r = ev(a);
  assert.deepEqual(r.gates.Q5.not_complete, [{ id: 'H03', result: 'resource_blocked' }, { id: 'H10', result: 'missing' }]);
  assert.deepEqual(r.load_telemetry_missing, []); assert.deepEqual(r.protocol_deviations, []);
  assert.equal(r.gates.Q5.status, 'fail'); assert.equal(r.verdict, 'incomplete'); assert.equal(r.clean_qualification, false);
  assert.deepEqual([r.gates.Q1.of, r.gates.Q3.of], [8, 4], 'denominators fixed by the roster, not by the rows that exist');
});
