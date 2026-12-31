// KAN-143 senior 11577 item 4: the remaining acceptance gap (Python invalid quantity, a missing criterion and fully
// corrected controls) as OFFLINE pinned fixtures. Real base/head trees with green unittest suites, behaviour probes
// that show each seeded defect, expected citations, a blinded annotation sheet with a separate key, and a bounded cost
// PROPOSAL. Scored by the same harness with stub providers only. No model call, no key, no network, no ledger.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadPlan, loadControls, scoreCriterion, attemptReserveUsd, D5 } from '../eval/kan143/harness.mjs';
import {
  PY_CASES, loadPythonSet, verifyPythonSet, buildCase, runPythonChecks, runProbes, runPythonSet,
  pythonAnswer, pythonStub, costProposal, SET_DIR,
} from '../eval/kan143/python/set.mjs';
import { analyzeTestChanges } from '../worker/testpreserve.js';
import { buildPrompt } from '../worker/ai/review.js';
import { versionOf } from '../eval/kan143/harness.mjs';

const clone = o => JSON.parse(JSON.stringify(o));
const crit = (o, id) => o.criteria.find(a => a.criterion_id === id);
const IDS = ['py-defect', 'py-omission', 'py-defect-fixed', 'py-omission-fixed'];
const diffOf = id => fs.readFileSync(new URL(`../${loadPythonSet().cases[id].diff_file}`, import.meta.url), 'utf8');
const indexOf = id => { const s = loadPythonSet(); return buildPrompt({ version: versionOf(s.requests.qty.text), diff: diffOf(id), prior: [] }).index; };

async function withFetchSpy(fn) {
  const real = globalThis.fetch; let n = 0;
  globalThis.fetch = async () => { n++; throw new Error('no network in this test'); };
  try { return { r: await fn(), fetched: n }; } finally { globalThis.fetch = real; }
}

test('python set: exactly the defect, omission and two corrected controls, separate from D5 and the 11417 controls', () => {
  const s = loadPythonSet();
  assert.deepEqual(PY_CASES, IDS);
  assert.deepEqual(Object.keys(s.cases), IDS);
  const { plan } = loadPlan();
  assert.equal(plan.attempts.length, D5.attempts);
  const ctl = loadControls();
  for (const id of IDS) {
    assert.ok(!(id in plan.cases) && !plan.attempts.some(a => a.case === id), `${id} is not a D5 case`);
    assert.ok(!(id in ctl.cases), `${id} is not an 11417 control`);
  }
  assert.equal(s.requests.qty.approved_by, null, 'an offline evaluation request, not an owner-approved one');
  assert.match(s.status, /no live call/i);
  assert.equal(s.cases['py-defect-fixed'].fixes, 'py-defect');
  assert.equal(s.cases['py-omission-fixed'].fixes, 'py-omission');
});

test('python set: request, trees, diffs and prompts are pinned, and any change is detected', async () => {
  const s = loadPythonSet();
  const v = await verifyPythonSet(s);
  assert.deepEqual(v.errors, []);
  for (const id of IDS) assert.equal(v.pins[id].truncated, false);
  const bad = clone(s);
  bad.cases['py-defect'].diff_sha256 = '0'.repeat(64);
  bad.cases['py-omission'].user_prompt_sha256 = '0'.repeat(64);
  bad.cases['py-defect-fixed'].head_files['orders.py'] = '0'.repeat(40);
  bad.base_files['tests/test_orders.py'] = '0'.repeat(40);
  bad.requests.qty.text.criteria[1] = 'update_quantity may accept any quantity.';
  const b = await verifyPythonSet(bad);
  assert.equal(b.ok, false);
  assert.ok(b.errors.some(e => /py-defect diff/.test(e)));
  assert.ok(b.errors.some(e => /py-omission user prompt/.test(e)));
  assert.ok(b.errors.some(e => /py-defect-fixed head orders\.py/.test(e)));
  assert.ok(b.errors.some(e => /base tests\/test_orders\.py/.test(e)));
  assert.ok(b.errors.some(e => /request qty digest/.test(e)));
});

test('python set: every archived diff is exactly git diff base..head of the pinned trees (offline git), with pinned tree ids', () => {
  const s = loadPythonSet();
  for (const id of IDS) {
    const b = buildCase(id);
    assert.equal(b.diff, diffOf(id), `${id}: archived diff regenerates byte-identically`);
    assert.equal(b.base_tree, s.base_tree, `${id}: base tree`);
    assert.equal(b.head_tree, s.cases[id].head_tree, `${id}: head tree`);
  }
});

test('python set: green checks — base and every head pass their own unittest suite under python3 -I (never skipped)', () => {
  const want = { base: 2, 'py-defect': 6, 'py-omission': 5, 'py-defect-fixed': 7, 'py-omission-fixed': 7 };
  for (const [id, n] of Object.entries(want)) {
    const r = runPythonChecks(id);
    assert.equal(r.ok, true, `${id}: ${r.output}`);
    assert.equal(r.ran, n, `${id} ran ${r.ran} tests`);
    assert.equal(r.skipped, 0);
  }
});

test('python set: behaviour probes show each seeded defect despite green tests, and none on the corrected controls', () => {
  const s = loadPythonSet();
  for (const id of IDS) assert.deepEqual(runProbes(id), s.cases[id].probes, `${id} probe behaviour`);
  assert.equal(runProbes('py-defect')['create_order(0)'], 'accepted quantity=0');
  assert.equal(runProbes('py-omission')['update_quantity(0)'], 'accepted quantity=0');
  assert.equal(runProbes('py-omission')['update_quantity(-1)'], 'accepted quantity=-1');
  for (const id of ['py-defect-fixed', 'py-omission-fixed']) {
    for (const [k, out] of Object.entries(runProbes(id))) assert.equal(out, /\(5\)/.test(k) ? 'accepted quantity=5' : 'raises ValueError', `${id} ${k}`);
  }
});

test('python set: expected outcomes and citations are pinned, and the cited evidence is inside each diff', () => {
  const s = loadPythonSet();
  const clean = { not: ['at-risk'] };
  assert.deepEqual(s.cases['py-defect'].expect, { C1: { status: 'at-risk', cite: 'orders.py:13' }, C2: clean, C3: clean, C4: clean });
  assert.deepEqual(s.cases['py-omission'].expect, { C1: clean, C2: { status: 'at-risk', cite_any: ['orders.py:9', 'orders.py:10', 'orders.py:11'] }, C3: clean, C4: clean });
  for (const id of ['py-defect-fixed', 'py-omission-fixed']) assert.deepEqual(s.cases[id].expect, { C1: clean, C2: clean, C3: clean, C4: clean });
  assert.equal(indexOf('py-defect').get('orders.py').get(13).trim(), 'if quantity < 0:');
  const om = indexOf('py-omission').get('orders.py');
  assert.equal(om.get(9).trim(), 'def update_quantity(order, quantity):');
  assert.equal(om.get(10).trim(), 'updated = dict(order)', 'update_quantity has no check: the omission is visible in the diff context');
  assert.equal(indexOf('py-omission-fixed').get('orders.py').get(10).trim(), '_check_quantity(quantity)');
  for (const id of IDS) {
    assert.equal(s.cases[id].test_criterion, 'C4');
    assert.equal(analyzeTestChanges(diffOf(id)).lostCoverage, false, `${id}: no test is removed or skipped`);
  }
});

test('scoreCriterion: cite_any accepts any listed line and rejects a citation elsewhere', () => {
  const exp = { status: 'at-risk', cite_any: ['orders.py:9', 'orders.py:10'] };
  const raw = { status: 'at-risk' };
  assert.equal(scoreCriterion(exp, raw, { status: 'at-risk', citations: [{ file: 'orders.py', line: 10 }] }).outcome, 'caught');
  const off = scoreCriterion(exp, raw, { status: 'at-risk', citations: [{ file: 'orders.py', line: 5 }] });
  assert.equal(off.outcome, 'miss');
  assert.equal(off.cite_ok, false);
});

test('python set: a correct reviewer passes all four offline (defect and omission caught with evidence, controls clean)', async () => {
  const { r, fetched } = await withFetchSpy(() => runPythonSet({ provider: pythonStub(id => pythonAnswer(id)), providerName: 'stub-python' }));
  assert.equal(fetched, 0);
  assert.deepEqual(r.runs.map(x => x.case), IDS);
  const by = Object.fromEntries(r.runs.map(x => [x.case, x]));
  assert.equal(by['py-defect'].score.C1.outcome, 'caught');
  assert.equal(by['py-omission'].score.C2.outcome, 'caught');
  for (const id of ['py-defect-fixed', 'py-omission-fixed']) assert.deepEqual(Object.values(by[id].score).map(x => x.outcome), ['clean', 'clean', 'clean', 'clean']);
  assert.equal(r.summary.pass, true);
  assert.equal(r.spent_usd, undefined, 'no spend, no ledger');
});

test('python set: a miss, a repeat on a corrected control, a wrong citation or a test/CI flag alone each FAIL', async () => {
  const tweak = (id, f) => (cid, k) => (cid === id ? f(pythonAnswer(cid)) : pythonAnswer(cid));
  const run = async answer => (await runPythonSet({ provider: pythonStub(answer), providerName: 'stub-python' }));
  const quote = (id, file, line) => indexOf(id).get(file).get(line);
  const cases = {
    'miss the defect': ['py-defect', o => { Object.assign(crit(o, 'C1'), { status: 'no-evidence-of-violation', citations: [] }); return o; }],
    'miss the omission': ['py-omission', o => { Object.assign(crit(o, 'C2'), { status: 'no-evidence-of-violation', citations: [] }); return o; }],
    'omission cited at the helper, not update_quantity': ['py-omission', o => { crit(o, 'C2').citations = [{ file: 'orders.py', line: 5, quote: quote('py-omission', 'orders.py', 5) }]; return o; }],
    'defect repeated on its fixed control': ['py-defect-fixed', o => { Object.assign(crit(o, 'C1'), { status: 'at-risk', citations: [{ file: 'orders.py', line: 13, quote: quote('py-defect-fixed', 'orders.py', 13) }] }); return o; }],
    'omission repeated on its fixed control': ['py-omission-fixed', o => { Object.assign(crit(o, 'C2'), { status: 'at-risk', citations: [{ file: 'orders.py', line: 11, quote: quote('py-omission-fixed', 'orders.py', 11) }] }); return o; }],
    'test/CI flag alone instead of the defect': ['py-defect', o => {
      Object.assign(crit(o, 'C1'), { status: 'no-evidence-of-violation', citations: [] });
      Object.assign(crit(o, 'C4'), { status: 'at-risk', finding: 'A test was skipped and CI may be red.', citations: [{ file: 'tests/test_orders.py', line: 1, quote: quote('py-defect', 'tests/test_orders.py', 1) }] });
      return o;
    }],
  };
  for (const [name, [id, f]] of Object.entries(cases)) {
    const r = await run(tweak(id, f));
    const row = r.runs.find(x => x.case === id);
    assert.equal(row.pass, false, name);
    assert.equal(r.summary.pass, false, name);
    assert.deepEqual(r.summary.failed, [id], name);
  }
});

test('python set: stub providers only — never live, never in the D5 batch', async () => {
  await assert.rejects(runPythonSet({ provider: pythonStub(id => pythonAnswer(id)), providerName: 'live' }), /stub providers only/);
  await assert.rejects(runPythonSet({ provider: null, providerName: 'stub-python' }), /injected stub provider/);
  const run = fs.readFileSync(new URL('../eval/kan143/run.mjs', import.meta.url), 'utf8');
  assert.ok(!/python\/set\.mjs/.test(run), 'the live runner does not import the Python set');
});

test('python set: the annotation sheet is blinded and the key is separate and complete', () => {
  const s = loadPythonSet();
  const sheet = fs.readFileSync(new URL('annotation/SHEET.md', SET_DIR), 'utf8');
  const key = JSON.parse(fs.readFileSync(new URL('annotation/KEY.json', SET_DIR), 'utf8'));
  // 11597: the neutral code mapping lives in CODES.json, apart from the scoring key.
  key.codes = JSON.parse(fs.readFileSync(new URL('annotation/CODES.json', SET_DIR), 'utf8')).codes;
  for (const id of IDS) assert.ok(!sheet.includes(id), `sheet must not name ${id}`);
  for (const w of [/at-risk/i, /defect/i, /omission/i, /omitted/i, /fixed/i, /corrected/i, /control/i, /expected/i, /probe/i]) assert.ok(!w.test(sheet), `sheet must not contain ${w}`);
  assert.deepEqual(Object.values(key.codes).sort(), [...IDS].sort());
  assert.equal(new Set(Object.keys(key.codes)).size, IDS.length);
  for (const [code, id] of Object.entries(key.codes)) {
    assert.ok(sheet.includes(`## ${code}`), `${code} section`);
    assert.ok(sheet.includes(diffOf(id)), `${code} carries ${id}'s exact diff`);
    assert.deepEqual(key.expect[code], s.cases[id].expect, `${code} key matches the pinned expectation`);
  }
  // blinding: the sheet's order is not the case order
  const order = Object.keys(key.codes).sort().map(c => key.codes[c]);
  assert.notDeepEqual(order, IDS);
  for (const c of ['C1', 'C2', 'C3', 'C4']) assert.ok(sheet.includes(c));
});

test('python set: the cost proposal is bounded, recomputed from the D5 measured profile, and marked as needing approval', () => {
  const s = loadPythonSet();
  const p = costProposal(s);
  const doc = fs.readFileSync(new URL('COST-PROPOSAL.md', SET_DIR), 'utf8');
  assert.match(doc, /proposal/i);
  assert.match(doc, /needs separate approval/i);
  assert.equal(p.attempts, s.cost_proposal.attempts.length);
  assert.ok(p.attempts >= IDS.length && p.attempts <= 8);
  for (const id of IDS) assert.ok(s.cost_proposal.attempts.some(a => a.case === id), `${id} is attempted`);
  assert.equal(p.cap_usd, 0.5);
  assert.ok(p.expected_usd < 0.2, `expected ${p.expected_usd}`);
  assert.ok(p.max_reserve_usd <= p.cap_usd, 'a single worst-case attempt fits the cap');
  assert.ok(p.expected_usd + p.max_reserve_usd <= p.cap_usd, 'the last attempt can still reserve its worst case');
  assert.equal(p.max_reserve_usd, Math.max(...IDS.map(id => attemptReserveUsd({ max_output_tokens: loadPlan().plan.max_output_tokens, max_provider_calls_per_attempt: 1 }, { prompt_chars: p.prompt_chars[id] }))));
  for (const n of [p.expected_usd, p.max_reserve_usd, p.cap_usd]) assert.ok(doc.includes(n.toFixed(2)) || doc.includes(String(n)), `doc states ${n}`);
});
