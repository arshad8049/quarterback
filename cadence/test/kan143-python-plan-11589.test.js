// KAN-143 senior 11589: a separate GUARDED plan for the Python set, prepared offline and NOT activated.
// Eight attempts at most (two per case), a hard USD 0.50 batch ceiling, and before EVERY call: charged amounts plus
// outstanding reservations plus the next full reserve must stay within the cap, otherwise the batch stops INCOMPLETE.
// No retries or top-ups, first-failure, unknown usage charged conservatively, a separate single-use ledger identity
// (the D5 guards and ledger are untouched), a dedicated evaluation workspace, a pricing re-check, and a window that is
// only a placeholder until the owner confirms one 60-minute window. Reviewer blinding is kept, cannot-tell is counted
// apart from clean, and the key is only read after an independent annotation sheet is complete.
// Stub providers, temporary homes and memory/temporary ledgers only: no key, no network, no spend.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { d5LedgerPath, memoryLedger, fileLedger, D5 } from '../eval/kan143/harness.mjs';
import { loadPythonSet, pythonAnswer, pythonStub, PY_CASES } from '../eval/kan143/python/set.mjs';
import {
  PY_PLAN, pyLedgerPath, assertPyLiveAllowed, runPyPlan, pyWorstCaseUsd, blindedRows, scoreAgainstKey,
  renderPyReport, statusTally, KEY_TERMS, freezeSheet,
} from '../eval/kan143/python/plan.mjs';
import { findingClaimsTestRemoval, buildPrompt } from '../worker/ai/review.js';
import { versionOf } from '../eval/kan143/harness.mjs';

const tmpHome = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kan143-py-plan-'));
// A plan activated ONLY inside tests: a fake 60-minute window and pricing date. The shipped PY_PLAN stays a placeholder.
const W = { start: '2027-01-05T16:00:00.000Z', end: '2027-01-05T17:00:00.000Z' };
const ACTIVE = Object.freeze({ ...PY_PLAN, window: W, pricing_date: '2027-01-05' });
const inWindow = () => new Date('2027-01-05T16:05:00.000Z');
const KEY = 'sk-test-dummy-not-a-real-key';
const env = (over = {}) => ({
  KAN143_PY_EVAL_LIVE: 'yes', KAN143_PY_EVAL_MAX_USD: '0.50', KAN143_PY_EVAL_WINDOW_START: W.start, KAN143_PY_EVAL_WINDOW_END: W.end,
  KAN143_PY_EVAL_STOP: 'first-failure', KAN143_PY_EVAL_PRICING_CONFIRMED: '2027-01-05', KAN143_PY_EVAL_WORKSPACE: 'kan143-eval',
  KAN143_PY_EVAL_API_KEY: KEY, ...over,
});
const refused = (fn, re) => { try { fn(); } catch (e) { assert.equal(e.code, 'live_refused'); assert.ok(e.reasons.some(r => re.test(r)), e.reasons.join(' | ')); return e; } assert.fail('expected a refusal'); };
const batchOf = (over = {}) => ({ max_usd: 0.5, window: W, stop: 'first-failure', ...over });
const worstUsage = (req, text) => ({ input_tokens: req.system.length + JSON.stringify(req.schema).length + req.user.length, output_tokens: 8000 });

test('plan shape: 8 attempts max, two per case, one call each, $0.50 cap, first-failure, not activated', () => {
  assert.equal(PY_PLAN.attempts.length, 8);
  for (const id of PY_CASES) assert.equal(PY_PLAN.attempts.filter(a => a.case === id).length, 2, id);
  assert.equal(new Set(PY_PLAN.attempts.map(a => a.id)).size, 8);
  assert.equal(PY_PLAN.max_total_usd, 0.5);
  assert.equal(PY_PLAN.stop, 'first-failure');
  assert.equal(PY_PLAN.provider_calls_per_attempt, 1);
  assert.equal(PY_PLAN.top_up, false);
  assert.equal(PY_PLAN.window, null, 'no window is chosen in code until the owner confirms one');
  assert.equal(PY_PLAN.pricing_date, null);
  assert.equal(PY_PLAN.window_minutes, 60);
  assert.equal(PY_PLAN.workspace, 'kan143-eval');
  assert.ok(Object.isFrozen(PY_PLAN));
});

test('worst case: eight full reservations total $0.756864, above the cap, so the per-call guard must bind', () => {
  assert.equal(pyWorstCaseUsd(), 0.756864);
  assert.ok(pyWorstCaseUsd() > PY_PLAN.max_total_usd);
});

test('ledger identity is separate from D5: different directory and name, D5 ledger never touched', () => {
  const home = tmpHome();
  const p = pyLedgerPath({ home }); const d = d5LedgerPath({ home });
  assert.notEqual(path.dirname(p), path.dirname(d));
  assert.match(path.basename(p), /^kan143-py-.*\.ledger\.jsonl$/);
  assert.doesNotMatch(p, /kan143-d5/);
  assert.equal(D5.max_total_usd, 0.5, 'D5 constants unchanged');
});

test('guard: the shipped placeholder plan refuses even with every switch set', () => {
  const home = tmpHome();
  refused(() => assertPyLiveAllowed(env(), inWindow(), { home }), /no owner-confirmed 60-minute window/);
});

test('guard: an activated plan with every switch set inside the window is allowed (test seam only)', () => {
  const home = tmpHome();
  const b = assertPyLiveAllowed(env(), inWindow(), { home, plan: ACTIVE });
  assert.equal(b.max_usd, 0.5);
  assert.equal(b.ledger_path, pyLedgerPath({ home }));
  assert.ok(!JSON.stringify(b).includes(KEY), 'the key is never returned');
});

test('negative: missing switches each refuse', () => {
  const home = tmpHome();
  for (const k of ['KAN143_PY_EVAL_LIVE', 'KAN143_PY_EVAL_MAX_USD', 'KAN143_PY_EVAL_STOP', 'KAN143_PY_EVAL_PRICING_CONFIRMED', 'KAN143_PY_EVAL_WORKSPACE', 'KAN143_PY_EVAL_API_KEY', 'KAN143_PY_EVAL_WINDOW_START']) {
    const e = env(); delete e[k];
    assert.throws(() => assertPyLiveAllowed(e, inWindow(), { home, plan: ACTIVE }), err => err.code === 'live_refused', k);
  }
  refused(() => assertPyLiveAllowed(env({ KAN143_PY_EVAL_MAX_USD: '0.51' }), inWindow(), { home, plan: ACTIVE }), /above the Python plan maximum/);
  refused(() => assertPyLiveAllowed(env({ KAN143_PY_EVAL_WORKSPACE: 'default' }), inWindow(), { home, plan: ACTIVE }), /dedicated evaluation workspace/);
  refused(() => assertPyLiveAllowed(env({ OTHER: KEY }), inWindow(), { home, plan: ACTIVE }), /shared with another variable/);
  refused(() => assertPyLiveAllowed(env({ KAN143_EVAL_LIVE: 'yes' }), inWindow(), { home, plan: ACTIVE }), /D5 switches/);
  refused(() => assertPyLiveAllowed(env({ KAN143_PY_EVAL_LEDGER: '/tmp/elsewhere.jsonl' }), inWindow(), { home, plan: ACTIVE }), /may not choose the ledger/);
});

test('negative: window outside, wrong length or not matching the pinned window refuses', () => {
  const home = tmpHome();
  refused(() => assertPyLiveAllowed(env(), new Date('2027-01-05T15:59:00Z'), { home, plan: ACTIVE }), /outside the owner window/);
  refused(() => assertPyLiveAllowed(env(), new Date('2027-01-05T17:00:01Z'), { home, plan: ACTIVE }), /outside the owner window/);
  refused(() => assertPyLiveAllowed(env({ KAN143_PY_EVAL_WINDOW_END: '2027-01-05T18:00:00.000Z' }), inWindow(), { home, plan: ACTIVE }), /pinned window/);
  const long = { ...ACTIVE, window: { start: W.start, end: '2027-01-05T18:00:00.000Z' } };
  refused(() => assertPyLiveAllowed(env({ KAN143_PY_EVAL_WINDOW_END: long.window.end }), inWindow(), { home, plan: long }), /exactly 60 minutes/);
});

test('negative: stale pricing confirmation refuses', () => {
  const home = tmpHome();
  refused(() => assertPyLiveAllowed(env({ KAN143_PY_EVAL_PRICING_CONFIRMED: '2026-12-31' }), inWindow(), { home, plan: ACTIVE }), /PRICING_CONFIRMED must be 2027-01-05/);
});

test('negative: a prior Python ledger (any identity) refuses; an unreadable ledger directory refuses', () => {
  const home = tmpHome();
  const dir = path.dirname(pyLedgerPath({ home }));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'kan143-py-0.ledger.jsonl'), '{"type":"open"}\n');
  refused(() => assertPyLiveAllowed(env(), inWindow(), { home, plan: ACTIVE }), /prior Python ledger/);
  const home2 = tmpHome();
  fs.mkdirSync(path.join(home2, '.quarterback'), { recursive: true });
  fs.writeFileSync(path.join(home2, '.quarterback', 'kan143-py'), 'not a directory');
  refused(() => assertPyLiveAllowed(env(), inWindow(), { home: home2, plan: ACTIVE }), /could not be read/);
});

test('negative: an existing D5 ledger is left untouched and does not unlock or block the Python plan', () => {
  const home = tmpHome();
  const d = d5LedgerPath({ home });
  fs.mkdirSync(path.dirname(d), { recursive: true });
  fs.writeFileSync(d, '{"type":"open"}\n');
  const before = fs.readFileSync(d);
  assertPyLiveAllowed(env(), inWindow(), { home, plan: ACTIVE });
  assert.deepEqual(fs.readFileSync(d), before);
});

test('stub run: 8 attempts complete within the cap with correct answers; cannot-tell tallied apart from clean', async () => {
  const r = await runPyPlan({ provider: pythonStub(id => pythonAnswer(id)), providerName: 'stub-python', batch: batchOf(), ledger: memoryLedger(), plan: ACTIVE, now: inWindow });
  assert.equal(r.status, 'COMPLETE');
  assert.equal(r.runs.length, 8);
  assert.ok(r.spent_usd <= 0.5);
  assert.equal(r.summary.tally.cannot_tell, 0);
  assert.ok(r.summary.tally.clean > 0 && r.summary.tally.at_risk === 4);
  const ct = statusTally([{ gated: { C1: { status: 'cannot-tell' }, C2: { status: 'no-evidence-of-violation' }, C3: { status: 'at-risk' } } }]);
  assert.deepEqual(ct, { clean: 1, at_risk: 1, cannot_tell: 1, needs_human_review: 0 });
});

test('negative: cap breach by reservation sum stops INCOMPLETE before the call that would cross $0.50', async () => {
  const stub = pythonStub(id => pythonAnswer(id));
  stub.usage = worstUsage; // every call charged its full reservation (the $0.756864 worst case over 8)
  const ledger = memoryLedger();
  const r = await runPyPlan({ provider: stub, providerName: 'stub-python', batch: batchOf(), ledger, plan: ACTIVE, now: inWindow });
  assert.equal(r.status, 'INCOMPLETE');
  assert.equal(r.stopped.reason, 'reserve_exhausted');
  assert.ok(r.runs.length < 8 && r.runs.length >= 4, `ran ${r.runs.length}`);
  assert.equal(stub.calls, r.runs.length, 'no call was sent past the cap');
  assert.ok(r.spent_usd <= 0.5, `spent ${r.spent_usd}`);
  const reserves = ledger.events.filter(e => e.type === 'reserve');
  let charged = 0;
  for (const e of ledger.events) { if (e.type === 'settle') charged += e.cost_usd; }
  assert.ok(charged <= 0.5 && reserves.length === r.runs.length);
});

test('negative: outstanding reservations count against the cap even before they settle', async () => {
  const ledger = memoryLedger();
  ledger.open({ plan: 'pre' }); ledger.reserve('X', 0.45); // an unsettled reservation from a crashed call
  const stub = pythonStub(id => pythonAnswer(id));
  const r = await runPyPlan({ provider: stub, providerName: 'stub-python', batch: batchOf(), ledger: { ...ledger, open: () => {}, get spent() { return ledger.spent; } }, plan: ACTIVE, now: inWindow });
  assert.equal(r.status, 'INCOMPLETE');
  assert.equal(stub.calls, 0);
});

test('negative: first operational failure stops; unknown usage charged at the full reservation; no retry', async () => {
  const stub = pythonStub(id => pythonAnswer(id));
  stub.usage = () => undefined;
  const r = await runPyPlan({ provider: stub, providerName: 'stub-python', batch: batchOf(), ledger: memoryLedger(), plan: ACTIVE, now: inWindow });
  assert.equal(r.status, 'INCOMPLETE');
  assert.match(r.stopped.reason, /unknown_usage/);
  assert.equal(stub.calls, 1);
  assert.equal(r.runs[0].billing, 'estimated');
  assert.ok(r.runs[0].cost_usd >= r.runs[0].reserve_usd);
});

test('negative: a retry (repeated attempt id, or a second batch on the same ledger) is refused', async () => {
  const dup = { ...ACTIVE, attempts: [...ACTIVE.attempts.slice(0, 7), { ...ACTIVE.attempts[0] }] };
  await assert.rejects(runPyPlan({ provider: pythonStub(id => pythonAnswer(id)), providerName: 'stub-python', batch: batchOf(), ledger: memoryLedger(), plan: dup, now: inWindow }), /retry|duplicate/i);
  const nine = { ...ACTIVE, attempts: [...ACTIVE.attempts, { id: 'P9', case: 'py-defect' }] };
  await assert.rejects(runPyPlan({ provider: pythonStub(id => pythonAnswer(id)), providerName: 'stub-python', batch: batchOf(), ledger: memoryLedger(), plan: nine, now: inWindow }), /at most 8|two per case/i);
  const home = tmpHome();
  const file = pyLedgerPath({ home });
  const b = { ...batchOf(), ledger_path: file };
  await runPyPlan({ provider: pythonStub(id => pythonAnswer(id)), providerName: 'stub-python', batch: b, ledger: fileLedger(file), plan: ACTIVE, now: inWindow });
  await assert.rejects(runPyPlan({ provider: pythonStub(id => pythonAnswer(id)), providerName: 'stub-python', batch: b, ledger: fileLedger(file), plan: ACTIVE, now: inWindow }), /single-use|already used/);
});

test('negative: batch cap above $0.50 or outside the pinned window is refused by the runner too', async () => {
  await assert.rejects(runPyPlan({ provider: pythonStub(id => pythonAnswer(id)), providerName: 'stub-python', batch: batchOf({ max_usd: 0.6 }), ledger: memoryLedger(), plan: ACTIVE, now: inWindow }), /above/);
  const r = await runPyPlan({ provider: pythonStub(id => pythonAnswer(id)), providerName: 'stub-python', batch: batchOf(), ledger: memoryLedger(), plan: ACTIVE, now: () => new Date('2027-01-05T17:30:00Z') });
  assert.equal(r.status, 'INCOMPLETE');
  assert.equal(r.stopped.reason, 'window_closed');
  await assert.rejects(runPyPlan({ provider: pythonStub(id => pythonAnswer(id)), providerName: 'stub-python', batch: batchOf(), ledger: memoryLedger(), now: inWindow }), /placeholder|not activated/i);
});

test('blinding: reviewer prompts and the blinded rows carry no case ids, sheet codes, key, probes or expectations', async () => {
  const s = loadPythonSet();
  for (const id of PY_CASES) {
    const c = s.cases[id];
    const p = buildPrompt({ version: versionOf(s.requests[c.request].text), diff: fs.readFileSync(new URL(`../${c.diff_file}`, import.meta.url), 'utf8'), prior: [] });
    const u = `${p.system}\n${p.user}`.toLowerCase();
    for (const t of KEY_TERMS) assert.ok(!u.includes(t), `${id} prompt leaks ${t}`);
  }
  const r = await runPyPlan({ provider: pythonStub(id => pythonAnswer(id)), providerName: 'stub-python', batch: batchOf(), ledger: memoryLedger(), plan: ACTIVE, now: inWindow });
  const rows = blindedRows(r);
  assert.equal(rows.length, 8);
  const txt = JSON.stringify(rows).toLowerCase();
  for (const t of ['py-defect', 'py-omission', 'fixed', 'expect', 'pass', 'score', 'caught', 'miss', 'probe']) assert.ok(!txt.includes(t), `blinded rows leak ${t}`);
  for (const row of rows) assert.match(row.code, /^P-\d+$/);
  const md = renderPyReport(r);
  for (const t of ['py-defect', 'py-omission', 'orders.py:13']) assert.ok(!md.toLowerCase().includes(t), `report leaks ${t}`);
  assert.match(md, /COMPLETE/);
  assert.match(md, /withheld/i, 'model answers are withheld before the sheet is frozen (11597)');
  // 11597: after the independent sheet is frozen the report shows statuses, cannot-tell still kept apart from clean.
  const codes = ['P-17', 'P-42', 'P-58', 'P-83'];
  const frozen = freezeSheet({ completed_at: '2027-01-05T18:00:00Z', annotator: 'A', assessments: Object.fromEntries(codes.map(c => [c, { C1: 'no evidence', C2: 'no evidence', C3: 'no evidence', C4: 'no evidence' }])) });
  const md2 = renderPyReport(r, { frozen });
  for (const t of ['py-defect', 'py-omission', 'orders.py:13']) assert.ok(!md2.toLowerCase().includes(t), `frozen report leaks ${t}`);
  assert.match(md2, /cannot-tell/i);
});

test('sheet before key: scoring refuses without a complete independent sheet, then records the sheet digest first', async () => {
  const r = await runPyPlan({ provider: pythonStub(id => pythonAnswer(id)), providerName: 'stub-python', batch: batchOf(), ledger: memoryLedger(), plan: ACTIVE, now: inWindow });
  assert.throws(() => scoreAgainstKey({ result: r, sheet: null }), /sheet/i);
  const codes = ['P-17', 'P-42', 'P-58', 'P-83'];
  const partial = { completed_at: '2027-01-05T18:00:00Z', annotator: 'A', assessments: { 'P-17': { C1: 'no evidence', C2: 'no evidence', C3: 'no evidence', C4: 'no evidence' } } };
  assert.throws(() => freezeSheet(partial), /incomplete/i);
  const full = { completed_at: '2027-01-05T18:00:00Z', annotator: 'A', assessments: Object.fromEntries(codes.map(c => [c, { C1: 'no evidence', C2: 'no evidence', C3: 'no evidence', C4: 'cannot tell' }])) };
  full.assessments['P-42'].C1 = 'violates'; full.assessments['P-58'].C2 = 'violates';
  assert.throws(() => scoreAgainstKey({ result: r, sheet: full }), /frozen/i, '11597: an unfrozen sheet never opens the key');
  const s = scoreAgainstKey({ result: r, sheet: freezeSheet(full) });
  assert.match(s.sheet_sha256, /^[0-9a-f]{64}$/);
  assert.ok(s.order.indexOf('sheet_verified') < s.order.indexOf('key_read'));
  assert.equal(s.evaluation, 'COMPLETE');
  assert.equal(s.annotator.cannot_tell, 4, 'annotator cannot-tell kept separate from clean');
  assert.equal(s.model.cannot_tell, 0);
  assert.equal(s.model.agree_with_key, true);
});

test('11589 (#156 follow-up): the lexical matcher cannot infer negation; a hit is not a scored claim', () => {
  assert.equal(findingClaimsTestRemoval('No test was removed or skipped.'), true, 'negated wording still matches lexically');
  assert.equal(findingClaimsTestRemoval('A test was deleted.'), true);
  const readme = fs.readFileSync(new URL('../eval/kan143/README.md', import.meta.url), 'utf8');
  assert.match(readme, /cannot infer negation/i);
  assert.match(readme, /human annotation/i);
});
