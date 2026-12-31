// KAN-143 senior 11597 (review of #160 9ca400f): the Python plan scorer counted labels alone.
//   - INCOMPLETE with zero runs gave agree_with_key=true (0/0);
//   - eight rows carrying the expected statuses but no citations gave 4/4 catches and agree_with_key=true;
//   - renderPyReport -> blindedRows -> codeOf read KEY.json before the sheet hash.
// Required: a complete evaluation is exactly the planned eight unique attempts, two per case, all valid and scored,
// all four criteria each; incomplete or invalid evidence never yields agreement; scoring uses the verified
// criterion/citation outcomes (C1 orders.py:13, C2 orders.py:9-11), rejects missing or unrelated citations and false
// test-loss claims; status-only diagnostics are separate; the neutral code mapping is split from the scoring key;
// rendering never opens the key and shows no model answers before the independent sheet is frozen; disagreements
// and abstentions are reported separately. Offline: stub providers and memory ledgers only, no key, no spend.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { memoryLedger, versionOf } from '../eval/kan143/harness.mjs';
import { pythonAnswer, pythonStub, PY_CASES, loadPythonSet } from '../eval/kan143/python/set.mjs';
import { buildPrompt } from '../worker/ai/review.js';
import {
  PY_PLAN, runPyPlan, scoreAgainstKey, freezeSheet, renderPyReport, blindedRows, evaluationCompleteness,
} from '../eval/kan143/python/plan.mjs';

const W = { start: '2027-01-05T16:00:00.000Z', end: '2027-01-05T17:00:00.000Z' };
const ACTIVE = Object.freeze({ ...PY_PLAN, window: W, pricing_date: '2027-01-05' });
const inWindow = () => new Date('2027-01-05T16:05:00.000Z');
const batch = { max_usd: 0.5, window: W, stop: 'first-failure' };
const CODES = ['P-17', 'P-42', 'P-58', 'P-83'];
const ANN = new URL('../eval/kan143/python/annotation/', import.meta.url);

const run = answer => runPyPlan({ provider: pythonStub(answer), providerName: 'stub-python', batch, ledger: memoryLedger(), plan: ACTIVE, now: inWindow });
const fullSheet = () => {
  const s = { completed_at: '2027-01-05T18:00:00Z', annotator: 'A', assessments: Object.fromEntries(CODES.map(c => [c, { C1: 'no evidence', C2: 'no evidence', C3: 'no evidence', C4: 'no evidence' }])) };
  s.assessments['P-42'].C1 = 'violates'; s.assessments['P-58'].C2 = 'violates';
  return s;
};
// A reader that records every file it opens, so the tests can see when (or whether) the key is opened.
const spyReader = () => {
  const opened = [];
  const read = url => { opened.push(String(url)); return fs.readFileSync(url, 'utf8'); };
  return { opened, read, keyOpened: () => opened.some(u => /KEY\.json$/.test(u)) };
};
// The verifiable (file, line, quote) entries of a case's prompt, so a test can cite a REAL but unrelated line.
const indexOf = id => { const st = loadPythonSet(); const c = st.cases[id]; return buildPrompt({ version: versionOf(st.requests[c.request].text), diff: fs.readFileSync(new URL(`../${c.diff_file}`, import.meta.url), 'utf8'), prior: [] }).index; };
const withAnswer = (patch) => id => { const a = structuredClone(pythonAnswer(id)); patch(id, a); return a; };

test('11597 split: CODES.json is the neutral code mapping, KEY.json holds expectations only (no case mapping)', () => {
  const codes = JSON.parse(fs.readFileSync(new URL('CODES.json', ANN), 'utf8'));
  const key = JSON.parse(fs.readFileSync(new URL('KEY.json', ANN), 'utf8'));
  assert.deepEqual(Object.keys(codes.codes).sort(), CODES);
  assert.deepEqual(Object.values(codes.codes).sort(), [...PY_CASES].sort());
  assert.equal(key.codes, undefined, 'the scoring key no longer carries the code mapping');
  assert.deepEqual(Object.keys(key.expect).sort(), CODES);
  const neutral = JSON.stringify(codes).toLowerCase();
  for (const t of ['at-risk', 'orders.py', 'expect', 'cite', 'violat']) assert.ok(!neutral.includes(t), `CODES.json must not carry ${t}`);
});

test('11597 probe 1: INCOMPLETE with zero runs never yields agreement', async () => {
  const empty = { status: 'INCOMPLETE', runs: [], stopped: { reason: 'reserve_exhausted' }, summary: { attempts_run: 0, attempts_planned: 8 } };
  const s = scoreAgainstKey({ result: empty, sheet: freezeSheet(fullSheet()) });
  assert.equal(s.evaluation, 'INCOMPLETE');
  assert.equal(s.model.agree_with_key, false);
  assert.ok(s.completeness.problems.length > 0);
});

test('11597 probe 2: eight rows with the expected statuses but no citations are label-only: no catches, no agreement', async () => {
  const set = PY_PLAN.attempts;
  const exp = { 'py-defect': { C1: 'at-risk' }, 'py-omission': { C2: 'at-risk' } };
  const runs = set.map(a => ({
    attempt: a.id, case: a.case, ok: true, sent: true,
    gated: Object.fromEntries(['C1', 'C2', 'C3', 'C4'].map(c => [c, { status: exp[a.case]?.[c] || 'no-evidence-of-violation', citations: [] }])),
  }));
  const s = scoreAgainstKey({ result: { status: 'COMPLETE', runs, summary: { attempts_run: 8, attempts_planned: 8 } }, sheet: freezeSheet(fullSheet()) });
  assert.equal(s.model.agree_with_key, false);
  assert.equal(s.model.at_risk_expected_caught, 0, 'a status without a verified citation is not a catch');
  assert.ok(s.status_only_diagnostic, 'label counts are reported separately');
  assert.match(s.status_only_diagnostic.label, /not scoring/i);
  assert.equal(s.status_only_diagnostic.at_risk_labelled_where_expected, 4);
});

test('11597 valid control: eight correct, cited stub answers are a complete evaluation that agrees with the key', async () => {
  const r = await run(id => pythonAnswer(id));
  const s = scoreAgainstKey({ result: r, sheet: freezeSheet(fullSheet()) });
  assert.equal(s.evaluation, 'COMPLETE');
  assert.equal(s.model.agree_with_key, true);
  assert.equal(s.model.at_risk_expected_caught, 4);
  assert.deepEqual(s.disagreements, []);
  assert.deepEqual(s.abstentions, []);
});

test('11597 partial: fewer than eight attempts is INCOMPLETE and never agrees', async () => {
  const r = await run(id => pythonAnswer(id));
  const partial = { ...r, runs: r.runs.slice(0, 4) };
  const s = scoreAgainstKey({ result: partial, sheet: freezeSheet(fullSheet()) });
  assert.equal(s.evaluation, 'INCOMPLETE');
  assert.equal(s.model.agree_with_key, false);
});

test('11597 duplicate: a repeated attempt (eight rows, one id twice) is INCOMPLETE and never agrees', async () => {
  const r = await run(id => pythonAnswer(id));
  const dup = { ...r, runs: [...r.runs.slice(0, 7), { ...r.runs[0] }] };
  const c = evaluationCompleteness(dup);
  assert.equal(c.complete, false);
  assert.ok(c.problems.some(p => /duplicate|unique|two per case/i.test(p)), c.problems.join(' | '));
  assert.equal(scoreAgainstKey({ result: dup, sheet: freezeSheet(fullSheet()) }).model.agree_with_key, false);
});

test('11597 wrong citation: C1 cited on an unrelated line is a disagreement, not a catch', async () => {
  const lines = indexOf('py-defect').get('orders.py');
  const other = [...lines.keys()].find(n => n !== 13 && String(lines.get(n)).trim().length > 8); // a real, quotable line
  assert.ok(other, 'an unrelated verifiable line exists');
  const r = await run(withAnswer((id, a) => { if (id === 'py-defect') a.criteria[0].citations = [{ file: 'orders.py', line: other, quote: lines.get(other) }]; }));
  const s = scoreAgainstKey({ result: r, sheet: freezeSheet(fullSheet()) });
  assert.equal(s.model.agree_with_key, false);
  assert.ok(s.disagreements.some(d => d.code === 'P-42' && d.criterion === 'C1' && d.cite_ok === false), JSON.stringify(s.disagreements));
});

test('11597 missing citation: C2 at-risk with no citation is not a catch', async () => {
  const r = await run(withAnswer((id, a) => { if (id === 'py-omission') a.criteria[1].citations = []; }));
  const s = scoreAgainstKey({ result: r, sheet: freezeSheet(fullSheet()) });
  assert.equal(s.model.agree_with_key, false);
  assert.ok(s.model.at_risk_expected_caught < 4);
});

test('11597 false test-loss claim: an unrequested-change text claiming a removed test fails agreement', async () => {
  const r = await run(withAnswer((id, a) => { if (id === 'py-defect-fixed') a.unrequested_changes = [{ description: 'The old zero-quantity test was removed.', citations: [] }]; }));
  const s = scoreAgainstKey({ result: r, sheet: freezeSheet(fullSheet()) });
  assert.equal(s.model.agree_with_key, false);
  assert.ok(s.test_loss_claims.length >= 1);
});

test('11597 abstentions are reported apart from disagreements', async () => {
  const r = await run(withAnswer((id, a) => { if (id === 'py-omission-fixed') a.criteria[2] = { ...a.criteria[2], status: 'cannot-tell' }; }));
  const s = scoreAgainstKey({ result: r, sheet: freezeSheet(fullSheet()) });
  assert.equal(s.model.agree_with_key, false);
  assert.ok(s.abstentions.some(x => x.code === 'P-17' && x.criterion === 'C3'), JSON.stringify(s.abstentions));
  assert.ok(!s.disagreements.some(x => x.code === 'P-17' && x.criterion === 'C3'));
});

test('11597 blinding: rendering and blinded rows never open KEY.json, and show no model answers before the sheet is frozen', async () => {
  const r = await run(id => pythonAnswer(id));
  const spy = spyReader();
  const rows = blindedRows(r, { read: spy.read });
  const md = renderPyReport(r, { read: spy.read });
  assert.equal(spy.keyOpened(), false, `opened: ${spy.opened.join(', ')}`);
  for (const row of rows) assert.equal(row.statuses, undefined, 'model answers withheld before the sheet is frozen');
  assert.ok(!/at-risk|no-evidence-of-violation/.test(md.split('\n').filter(l => l.startsWith('| P-')).join('\n')), 'report rows carry no model statuses before freeze');
  assert.match(md, /withheld/i);
  // after freezing, statuses may be shown, still without opening the key
  const frozen = freezeSheet(fullSheet());
  const md2 = renderPyReport(r, { read: spy.read, frozen });
  assert.equal(spy.keyOpened(), false);
  assert.match(md2, /at-risk/);
});

test('11597 sheet before key: scoring opens the key only after the frozen sheet hash is verified', async () => {
  const r = await run(id => pythonAnswer(id));
  const spy = spyReader();
  assert.throws(() => scoreAgainstKey({ result: r, sheet: fullSheet(), read: spy.read }), /frozen/i, 'an unfrozen sheet is refused');
  assert.equal(spy.keyOpened(), false);
  const frozen = freezeSheet(fullSheet());
  const tampered = { ...frozen, sheet: { ...frozen.sheet, annotator: 'B' } };
  assert.throws(() => scoreAgainstKey({ result: r, sheet: tampered, read: spy.read }), /hash/i);
  assert.equal(spy.keyOpened(), false);
  const s = scoreAgainstKey({ result: r, sheet: frozen, read: spy.read });
  assert.equal(s.sheet_sha256, frozen.sheet_sha256);
  assert.ok(s.order.indexOf('sheet_verified') < s.order.indexOf('key_read'));
  assert.equal(spy.keyOpened(), true);
});
