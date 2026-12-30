// KAN-143 senior 11512: the unused 30 Dec D5 window expired, so 0a5c079 cannot run (D5.window and D5.date are fixed in
// harness.mjs, and the date also named the ledger file). One scheduling correction, nothing else:
//   - the new UTC interval 2026-12-31 16:00-17:00 and the pricing confirmation date 2026-12-31 are pinned in code;
//   - the ORIGINAL single-use ledger identity (kan143-d5-2026-12-30.ledger.jsonl) is kept across dates, so a batch
//     can never be "fresh" just because the date moved; ANY existing prior D5 ledger refuses the batch, never reset;
//   - evaluation inputs, provider, model, prompt, pricing rules and guards are unchanged.
// Fakes only: temporary home directories, placeholder key strings, stub providers, simulated time. No network, no
// key, no spend, and no clock manipulation of the real process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  D5, D5_LEDGER, assertLiveAllowed, d5LedgerPath, fileLedger, runPlan, memoryLedger, loadPlan, verifyInputs,
} from '../eval/kan143/harness.mjs';
import { recordedAnswer, scriptedStub } from '../eval/kan143/stubs.mjs';

const NEW = Object.freeze({ start: '2026-12-31T16:00:00.000Z', end: '2026-12-31T17:00:00.000Z' });
const OLD = Object.freeze({ start: '2026-12-30T16:00:00.000Z', end: '2026-12-30T17:00:00.000Z' });
const ORIGINAL_LEDGER = 'kan143-d5-2026-12-30.ledger.jsonl';
const KEY = 'placeholder-eval-key-not-real';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kan143-11512-'));
const at = iso => new Date(iso);
const IN = at('2026-12-31T16:10:00Z');
const ENV = Object.freeze({
  KAN143_EVAL_LIVE: 'yes', KAN143_EVAL_MAX_USD: '0.50', KAN143_EVAL_STOP: 'first-failure',
  KAN143_EVAL_WINDOW_START: NEW.start, KAN143_EVAL_WINDOW_END: NEW.end,
  KAN143_EVAL_API_KEY: KEY, KAN143_EVAL_PRICING_CONFIRMED: '2026-12-31',
});
const reasons = (env, now, home) => { try { assertLiveAllowed(env, now, { home }); return []; } catch (e) { return e.reasons || [String(e.message)]; } };
const has = (rs, re) => rs.some(r => re.test(r));

test('11512: the new D5 interval and pricing date are pinned in code and in plan.json; nothing else in D5 moved', () => {
  assert.deepEqual({ ...D5.window }, NEW);
  assert.equal(D5.date, '2026-12-31');
  assert.equal(D5.max_total_usd, 0.5);
  assert.equal(D5.stop, 'first-failure');
  assert.equal(D5.provider_calls_per_attempt, 1);
  assert.equal(D5.attempts, 6);
  assert.equal(D5.top_up, false); assert.equal(D5.rollover, false);
  const { plan } = loadPlan();
  assert.deepEqual(plan.d5, JSON.parse(JSON.stringify(D5)));
});

test('11512: the evaluation inputs still verify against their pins (provider, model, prompt, pricing, cases unchanged)', async () => {
  const { plan, requests } = loadPlan();
  const check = await verifyInputs({ plan, requests });
  assert.deepEqual(check.errors, []);
  assert.equal(plan.model, 'claude-sonnet-5-5');
});

test('11512: the ledger keeps the ORIGINAL single-use identity across the date change', () => {
  assert.equal(D5_LEDGER.file, ORIGINAL_LEDGER);
  const home = tmp();
  assert.equal(d5LedgerPath({ home }), path.join(home, '.quarterback', 'kan143-d5', ORIGINAL_LEDGER));
  assert.equal(path.basename(d5LedgerPath()), ORIGINAL_LEDGER);
  assert.equal(assertLiveAllowed(ENV, IN, { home }).ledger_path, d5LedgerPath({ home }));
});

test('11512: the expired 30 Dec window is refused (old owner window, old clock, old pricing date)', () => {
  const home = tmp();
  const old = { ...ENV, KAN143_EVAL_WINDOW_START: OLD.start, KAN143_EVAL_WINDOW_END: OLD.end, KAN143_EVAL_PRICING_CONFIRMED: '2026-12-30' };
  const rs = reasons(old, at('2026-12-30T16:10:00Z'), home);
  assert.ok(has(rs, /not inside the D5 window/), 'the old owner window is outside the new D5 window');
  assert.ok(has(rs, /outside the D5 window/), 'the 30 Dec clock is outside the D5 window');
  assert.ok(has(rs, /PRICING_CONFIRMED must be 2026-12-31/));
  assert.ok(has(reasons(ENV, at('2026-12-30T16:10:00Z'), home), /outside the D5 window/), 'new env, old clock: refused');
  assert.ok(!fs.existsSync(path.join(home, '.quarterback')), 'a refusal writes nothing');
});

test('11512: outside the new window is refused (before, after, and an owner window that overruns it)', () => {
  const home = tmp();
  assert.ok(has(reasons(ENV, at('2026-12-31T15:59:00Z'), home), /outside/));
  assert.ok(has(reasons(ENV, at('2026-12-31T17:00:01Z'), home), /outside/), 'the new window lapses too');
  assert.ok(has(reasons(ENV, at('2027-01-01T16:10:00Z'), home), /outside the D5 window/), 'no rollover to a later day');
  assert.ok(has(reasons({ ...ENV, KAN143_EVAL_WINDOW_END: '2026-12-31T17:30:00Z' }, IN, home), /not inside the D5 window/));
  assert.deepEqual(reasons(ENV, IN, home), [], 'inside the new window with every switch right: allowed');
});

test('11512: a stale pricing confirmation date is refused', () => {
  const home = tmp();
  for (const d of ['2026-12-30', '2026-12-29', '', '2026-12-31T00:00:00Z']) {
    assert.ok(has(reasons({ ...ENV, KAN143_EVAL_PRICING_CONFIRMED: d }, IN, home), /PRICING_CONFIRMED must be 2026-12-31/), d);
  }
});

test('11512: a used original ledger refuses the batch on the new date; it is never reset or replaced', () => {
  const home = tmp();
  const L = d5LedgerPath({ home });
  fs.mkdirSync(path.dirname(L), { recursive: true });
  fs.writeFileSync(L, '{"type":"open"}\n');
  assert.ok(has(reasons(ENV, IN, home), /already used/));
  assert.throws(() => fileLedger(L).open({}), /already used/);
  assert.equal(fs.readFileSync(L, 'utf8'), '{"type":"open"}\n', 'the prior ledger is untouched');
});

test('11512: ANY prior D5 ledger in the ledger directory refuses the batch (a date-named ledger cannot stand in)', () => {
  for (const name of ['kan143-d5-2026-12-31.ledger.jsonl', 'kan143-d5-2027-01-02.ledger.jsonl']) {
    const home = tmp();
    const dir = path.dirname(d5LedgerPath({ home }));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, name), '{"type":"open"}\n');
    assert.ok(has(reasons(ENV, IN, home), /prior D5 ledger/), name);
    assert.throws(() => fileLedger(d5LedgerPath({ home })).open({}), /prior D5 ledger/, name);
    assert.ok(!fs.existsSync(d5LedgerPath({ home })), 'no new ledger is created beside a prior one');
  }
});

test('11512: insufficient time left in the new window stops before any call', async () => {
  const p = scriptedStub((id, k) => recordedAnswer(id, k));
  const batch = { max_usd: 0.5, window: { ...NEW }, stop: 'first-failure' };
  const r = await runPlan({ provider: p, providerName: 'stub-test', batch, ledger: memoryLedger(), now: () => new Date(Date.parse(NEW.end) - 60e3) });
  assert.equal(p.calls, 0);
  assert.equal(r.stopped.reason, 'window_remaining');
});

test('11512: isolated offline success inside the new window with simulated time (stub provider, temp home)', async () => {
  const home = tmp();
  const allowed = assertLiveAllowed(ENV, IN, { home });
  const p = scriptedStub((id, k) => recordedAnswer(id, k));
  let t = Date.parse('2026-12-31T16:05:00Z');
  const r = await runPlan({ provider: p, providerName: 'stub-test', batch: allowed, ledger: fileLedger(allowed.ledger_path), now: () => new Date((t += 1000)) });
  assert.equal(r.stopped, null, JSON.stringify(r.stopped));
  assert.equal(p.calls, 6);
  assert.ok(r.spent_usd <= 0.5);
  assert.equal(path.basename(allowed.ledger_path), ORIGINAL_LEDGER);
  assert.ok(allowed.ledger_path.startsWith(home), 'the ledger was written only inside the temporary home');
  const ev = fs.readFileSync(allowed.ledger_path, 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.equal(ev[0].type, 'open'); assert.equal(ev.at(-1).type, 'close');
  assert.ok(has(reasons(ENV, IN, home), /already used/), 'after one batch the ledger is used: a second batch is refused');
});
