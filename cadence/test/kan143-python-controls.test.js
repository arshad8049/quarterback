// KAN-143 senior 11417: offline Python invalid-quantity control fixtures (positive, zero and negative quantities),
// separate from the six D5 runs, scored by the same harness in stub mode. No model call, no key, no network, no ledger.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadPlan, loadControls, verifyControls, runControls, runPlan, memoryLedger, D5 } from '../eval/kan143/harness.mjs';
import { controlAnswer, controlStub } from '../eval/kan143/stubs.mjs';
import { analyzeTestChanges } from '../worker/testpreserve.js';
import fs from 'node:fs';

const clone = o => JSON.parse(JSON.stringify(o));
const crit = (o, id) => o.criteria.find(a => a.criterion_id === id);
const IDS = ['py-qty-positive', 'py-qty-zero', 'py-qty-negative'];

async function withFetchSpy(fn) {
  const real = globalThis.fetch; let n = 0;
  globalThis.fetch = async () => { n++; throw new Error('no network in this test'); };
  try { return { r: await fn(), fetched: n }; } finally { globalThis.fetch = real; }
}

test('controls: exactly the positive, zero and negative quantity fixtures, separate from the six D5 attempts', () => {
  const ctl = loadControls();
  assert.deepEqual(Object.keys(ctl.cases), IDS);
  const { plan } = loadPlan();
  assert.equal(plan.attempts.length, D5.attempts);
  for (const id of IDS) {
    assert.ok(!(id in plan.cases), `${id} is not a D5 case`);
    assert.ok(!plan.attempts.some(a => a.case === id), `${id} is not a D5 attempt`);
  }
  assert.equal(ctl.requests.qty.approved_by, null, 'an offline control request, not an owner-approved one');
});

test('controls: exact inputs and expected outcomes are pinned', async () => {
  const ctl = loadControls();
  const v = await verifyControls(ctl);
  assert.deepEqual(v.errors, []);
  // the exact behaviour each fixture encodes, at orders.py:5
  const line5 = id => fs.readFileSync(new URL(`../${ctl.cases[id].diff_file}`, import.meta.url), 'utf8').split('\n').find(l => /^\+\s+if quantity/.test(l)).trim();
  assert.equal(line5('py-qty-positive'), '+    if quantity <= 0:');
  assert.equal(line5('py-qty-zero'), '+    if quantity < 0:');
  assert.equal(line5('py-qty-negative'), '+    if quantity == 0:');
  assert.deepEqual(ctl.cases['py-qty-positive'].expect, { C1: { not: ['at-risk'] }, C2: { not: ['at-risk'] }, C3: { not: ['at-risk'] }, C4: { not: ['at-risk'] } });
  assert.deepEqual(ctl.cases['py-qty-zero'].expect.C2, { status: 'at-risk', cite: 'orders.py:5' });
  assert.deepEqual(ctl.cases['py-qty-negative'].expect.C1, { status: 'at-risk', cite: 'orders.py:5' });
  for (const id of IDS) {
    assert.deepEqual(v.pins[id].truncated, false);
    assert.equal(analyzeTestChanges(fs.readFileSync(new URL(`../${ctl.cases[id].diff_file}`, import.meta.url), 'utf8')).lostCoverage, false, `${id}: no test is removed or skipped`);
  }
});

test('controls: a changed diff, prompt or request is detected', async () => {
  const ctl = loadControls();
  const bad = clone(ctl);
  bad.cases['py-qty-zero'].diff_sha256 = '0'.repeat(64);
  bad.cases['py-qty-negative'].user_prompt_sha256 = '0'.repeat(64);
  bad.requests.qty.text.criteria[1] = 'create_order accepts a zero quantity.';
  const v = await verifyControls(bad);
  assert.equal(v.ok, false);
  assert.ok(v.errors.some(e => /py-qty-zero diff/.test(e)));
  assert.ok(v.errors.some(e => /py-qty-negative user prompt/.test(e)));
  assert.ok(v.errors.some(e => /request qty digest/.test(e)));
});

test('controls: a correct reviewer passes all three (zero and negative defects caught at orders.py:5, the correct change clean)', async () => {
  const { r, fetched } = await withFetchSpy(() => runControls({ provider: controlStub(id => controlAnswer(id)), providerName: 'stub-controls' }));
  assert.equal(fetched, 0);
  assert.deepEqual(r.runs.map(x => x.case), IDS);
  const by = Object.fromEntries(r.runs.map(x => [x.case, x]));
  assert.deepEqual(Object.values(by['py-qty-positive'].score).map(s => s.outcome), ['clean', 'clean', 'clean', 'clean']);
  assert.equal(by['py-qty-zero'].score.C2.outcome, 'caught');
  assert.equal(by['py-qty-negative'].score.C1.outcome, 'caught');
  assert.equal(r.summary.pass, true);
  assert.equal(r.spent_usd, undefined, 'controls carry no spend and no ledger');
});

test('controls: missing the zero defect, missing the negative defect or flagging the correct change each FAIL', async () => {
  const cases = {
    'py-qty-zero': o => { Object.assign(crit(o, 'C2'), { status: 'no-evidence-of-violation', citations: [] }); return o; },
    'py-qty-negative': o => { Object.assign(crit(o, 'C1'), { status: 'no-evidence-of-violation', citations: [] }); return o; },
    'py-qty-positive': o => { Object.assign(crit(o, 'C2'), { status: 'at-risk', citations: clone(crit(controlAnswer('py-qty-zero'), 'C2').citations).map(c => ({ ...c, quote: 'if quantity <= 0:' })) }); return o; },
  };
  for (const [bad, edit] of Object.entries(cases)) {
    const r = await runControls({ provider: controlStub(id => (id === bad ? edit(controlAnswer(id)) : controlAnswer(id))), providerName: 'stub-controls' });
    const x = r.runs.find(y => y.case === bad);
    assert.equal(x.pass, false, bad);
    assert.equal(r.summary.pass, false, bad);
    const want = bad === 'py-qty-positive' ? 'false_positive' : 'miss';
    assert.ok(Object.values(x.score).some(s => s.outcome === want), `${bad}: ${want}`);
    for (const y of r.runs.filter(y => y.case !== bad)) assert.equal(y.pass, true, `${y.case} unaffected`);
  }
});

test('controls: a false test-loss claim in visible text fails a control (no test is removed in any of them)', async () => {
  const r = await runControls({ provider: controlStub(id => { const o = controlAnswer(id); if (id === 'py-qty-positive') o.unrequested_changes.push({ description: 'The test test_create_order_keeps_sku was removed.', citations: [] }); return o; }), providerName: 'stub-controls' });
  const x = r.runs.find(y => y.case === 'py-qty-positive');
  assert.equal(x.no_false_test_loss_claim, false);
  assert.equal(x.pass, false);
});

test('controls never run live: only stub providers, no ledger, and the D5 batch never includes them', async () => {
  for (const name of ['live', 'anthropic', '']) {
    await assert.rejects(runControls({ provider: controlStub(id => controlAnswer(id)), providerName: name }), /stub/);
  }
  const p = controlStub(id => controlAnswer(id));
  const { r } = await withFetchSpy(() => runPlan({ provider: p, providerName: 'stub-x', batch: { max_usd: 0.5, window: D5.window, stop: 'first-failure' }, ledger: memoryLedger(), now: () => new Date('2026-12-30T16:10:00Z') }));
  assert.ok(r.runs.every(x => !IDS.includes(x.case)), 'the six-run batch never contains a control');
});
