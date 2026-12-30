// KAN-143 senior 11438: billing integrity at the provider boundary, and the D5 ledger bound to one owner-local location.
// Fakes only: a fake fetch stands in for the network (HTTP 200 Messages responses built here), placeholder key strings,
// temporary home directories. No model call, no key, no spend.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSandboxed, D5_IN_WINDOW } from './kan143-sandbox.mjs';
import {
  runPlan, memoryLedger, fileLedger, sanitize, assertLiveAllowed, strictEvalProvider, d5LedgerPath, prepareOutput,
  executeBatch, loadPlan, verifyInputs, attemptReserveUsd,
} from '../eval/kan143/harness.mjs';
import { recordedAnswer, scriptedStub } from '../eval/kan143/stubs.mjs';
import { anthropicProvider } from '../worker/ai/provider.js';
import { costUsd } from '../worker/ai/pricing.js';
import { MODEL } from '../worker/ai/config.js';

const W = { start: '2026-12-31T16:00:00.000Z', end: '2026-12-31T17:00:00.000Z' };
const AT = ms => () => new Date(Date.parse(W.start) + ms);
const BATCH = Object.freeze({ max_usd: 0.5, window: W, stop: 'first-failure' });
const KEY = 'placeholder-eval-key-not-real';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kan143-11438-'));
const HARNESS = new URL('../eval/kan143/harness.mjs', import.meta.url).href;
const STUBS_URL = new URL('../eval/kan143/stubs.mjs', import.meta.url).href;

// Which archived case a request is for (pr3/pr2 share a request, as do pr4/pr5).
const pick = user => (user.includes('Math.floor') ? 'pr3' : user.includes('shipping: ship') ? 'pr2' : user.includes('test.skip') ? 'pr5' : 'pr4');
const OMIT = Symbol('omit usage');
const TEXT_MARKER = 'RAW-MODEL-TEXT-MARKER-11438';

// A fake fetch that answers like the Messages API: HTTP 200, valid text from the recorded run, end_turn, and the usage
// chosen by the test (or OMIT). `body` may override the whole response text (for JSON that cannot be built with
// JSON.stringify, such as NaN). It never touches the network.
function fakeMessages({ usage = OMIT, body = null, status = 200, stall = null } = {}) {
  const used = {};
  const f = async (url, init) => {
    f.calls++;
    f.urls.push(url);
    const req = JSON.parse(init.body);
    if (stall === 'headers') return new Promise(() => {}); // never answers
    const id = pick(req.messages[0].content);
    const k = used[id] = (used[id] ?? -1) + 1;
    const answer = recordedAnswer(id, k);
    answer.criteria[0].finding += ' ' + TEXT_MARKER;
    const text = JSON.stringify(answer);
    const u = typeof usage === 'function' ? usage(req, text) : usage;
    const payload = body ?? JSON.stringify({ id: 'msg_fake', type: 'message', role: 'assistant', model: req.model, content: [{ type: 'text', text }], stop_reason: 'end_turn', ...(u === OMIT ? {} : { usage: u }) });
    if (stall === 'body') {
      const stream = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(payload.slice(0, 20))); } }); // never closes
      return new Response(stream, { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(payload, { status, headers: { 'content-type': 'application/json' } });
  };
  f.calls = 0; f.urls = [];
  return f;
}
const workerProvider = send => anthropicProvider({ apiKey: KEY, fetch: send, timeoutMs: 90000 });
const strict = (send, timeoutMs = 90000) => strictEvalProvider(anthropicProvider, { apiKey: KEY, send, timeoutMs });
const run = (provider, extra = {}) => runPlan({ provider, providerName: 'fake-fetch', batch: BATCH, ledger: memoryLedger(), now: AT(60e3), ...extra });

async function reserves() {
  const { plan, requests } = loadPlan();
  const pins = (await verifyInputs({ plan, requests })).pins;
  return Object.fromEntries(Object.entries(pins.cases).map(([k, pc]) => [k, attemptReserveUsd(plan, pc)]));
}

// Asserts the required 11438 result: one call, unknown usage, the full reservation retained, no second call.
async function assertStoppedEstimated(r, send, ledger, label) {
  const R = await reserves();
  assert.equal(send.calls, 1, `${label}: exactly one provider call`);
  assert.equal(r.runs.length, 1, label);
  const a = r.runs[0];
  assert.equal(a.sent, true, label);
  assert.equal(a.billing, 'estimated', `${label}: billing is estimated`);
  assert.equal(a.usage_known, false, label);
  assert.equal(a.usage, null, `${label}: no invented token counts`);
  assert.equal(a.cost_usd, R.pr3, `${label}: the full A1 reservation is retained`);
  assert.ok(a.cost_usd > 0, label);
  assert.equal(r.spent_usd, R.pr3, `${label}: spent is never $0`);
  assert.ok(r.stopped, `${label}: the batch stops (first-failure)`);
  assert.equal(r.stopped.after, 'A1', label);
  const reserveEv = ledger.events.filter(e => e.type === 'reserve');
  const settleEv = ledger.events.filter(e => e.type === 'settle');
  assert.equal(reserveEv.length, 1, `${label}: no second reservation`);
  assert.equal(settleEv.length, 1, label);
  assert.equal(settleEv[0].cost_usd, R.pr3, `${label}: the ledger keeps the full reservation`);
  assert.equal(settleEv[0].billing, 'estimated', label);
  assert.equal(ledger.spent, R.pr3, `${label}: ledger total`);
  assert.equal(ledger.events.at(-1).type, 'close');
  assert.equal(ledger.events.at(-1).spent_usd, R.pr3, label);
  return a;
}

// ---------------------------------------------------------------- the senior's exact reproduction
test('11438 repro: six HTTP 200 responses with valid text and end_turn but NO usage, through anthropicProvider -> one call, unknown_usage, full reservation, no second call (was: 6 calls, stopped=null, spent $0)', async () => {
  const send = fakeMessages({ usage: OMIT });
  const ledger = memoryLedger();
  const r = await run(workerProvider(send), { ledger });
  const a = await assertStoppedEstimated(r, send, ledger, 'Worker provider, usage omitted');
  assert.equal(a.failure, 'unknown_usage');
  assert.match(r.stopped.reason, /unknown_usage/);
});

test('11438: the Worker provider coerces usage, so even plausible counts through it are not trusted as billing (unverified provider)', async () => {
  const send = fakeMessages({ usage: { input_tokens: 3000, output_tokens: 600 } });
  const ledger = memoryLedger();
  const r = await run(workerProvider(send), { ledger });
  const a = await assertStoppedEstimated(r, send, ledger, 'Worker provider, coerced');
  assert.equal(a.failure, 'unknown_usage');
  assert.equal(a.calls[0].usage_problem, 'unverified_provider');
});

// ---------------------------------------------------------------- the eval-only strict path at the real boundary
const USAGE_CASES = [
  ['missing usage object', OMIT, 'missing'],
  ['usage null', null, 'missing'],
  ['usage empty object', {}, 'missing'],
  ['usage is an array', [1, 2], 'not_object'],
  ['usage is a string', '3000/600', 'not_object'],
  ['missing input_tokens', { output_tokens: 600 }, 'missing'],
  ['missing output_tokens', { input_tokens: 3000 }, 'missing'],
  ['input_tokens null', { input_tokens: null, output_tokens: 600 }, 'missing'],
  ['input_tokens a numeric string', { input_tokens: '3000', output_tokens: 600 }, 'not_integer'],
  ['output_tokens a non-numeric string', { input_tokens: 3000, output_tokens: 'many' }, 'not_integer'],
  ['output_tokens boolean', { input_tokens: 3000, output_tokens: true }, 'not_integer'],
  ['fractional input_tokens', { input_tokens: 3000.5, output_tokens: 600 }, 'not_integer'],
  ['fractional output_tokens', { input_tokens: 3000, output_tokens: 0.9 }, 'not_integer'],
  ['negative input_tokens', { input_tokens: -5, output_tokens: 600 }, 'negative'],
  ['negative output_tokens', { input_tokens: 3000, output_tokens: -1 }, 'negative'],
  ['both counts zero', { input_tokens: 0, output_tokens: 0 }, 'zero'],
  ['input zero', { input_tokens: 0, output_tokens: 600 }, 'zero'],
  ['output zero with text returned', { input_tokens: 3000, output_tokens: 0 }, 'zero'],
  ['input above the prompt size', { input_tokens: 10_000_000, output_tokens: 600 }, 'overflow'],
  ['output above max_tokens', { input_tokens: 3000, output_tokens: 8001 }, 'overflow'],
  ['2^32 + 1 (bitwise coercion would read 1)', { input_tokens: 2 ** 32 + 1, output_tokens: 600 }, 'overflow'],
  ['above MAX_SAFE_INTEGER', { input_tokens: 3000, output_tokens: 2 ** 53 + 2 }, 'overflow'],
  ['negative cache write', { input_tokens: 3000, output_tokens: 600, cache_creation_input_tokens: -1 }, 'negative'],
  ['string cache read', { input_tokens: 3000, output_tokens: 600, cache_read_input_tokens: '10' }, 'not_integer'],
  ['cache reads push input above the prompt size', { input_tokens: 3000, output_tokens: 600, cache_read_input_tokens: 9_000_000 }, 'overflow'],
];
for (const [label, usage, problem] of USAGE_CASES) {
  test(`11438 strict path (anthropicProvider + fake fetch): ${label} -> unknown_usage (${problem}), one call, full reservation, stop`, async () => {
    const send = fakeMessages({ usage });
    const ledger = memoryLedger();
    const r = await run(strict(send), { ledger });
    const a = await assertStoppedEstimated(r, send, ledger, label);
    assert.equal(a.failure, 'unknown_usage', label);
    assert.equal(a.calls[0].usage_problem, problem, label);
  });
}

for (const [label, body] of [
  ['NaN count (JSON with NaN does not parse)', '{"content":[{"type":"text","text":"{}"}],"stop_reason":"end_turn","usage":{"input_tokens":NaN,"output_tokens":600}}'],
  ['Infinity count (1e400 parses to Infinity)', null],
  ['unreadable 200 body', 'this is not json'],
  ['truncated 200 body', '{"content":[{"type":"text","text":"'],
]) {
  test(`11438 strict path: ${label} -> billing unknown, charged the full reservation, stop`, async () => {
    const send = body === null
      ? fakeMessages({ body: null, usage: { input_tokens: 3000, output_tokens: 600 } })
      : fakeMessages({ body });
    if (body === null) { // build a body whose usage parses to Infinity
      const inner = send;
      const wrapped = async (url, init) => { const res = await inner(url, init); const t = await res.text(); return new Response(t.replace('"input_tokens":3000', '"input_tokens":1e400'), { status: 200 }); };
      Object.defineProperty(wrapped, 'calls', { get: () => inner.calls });
      const ledger = memoryLedger();
      const r = await run(strict(wrapped), { ledger });
      const a = await assertStoppedEstimated(r, wrapped, ledger, label);
      assert.equal(a.failure, 'unknown_usage');
      assert.equal(a.calls[0].usage_problem, 'overflow');
      return;
    }
    const ledger = memoryLedger();
    const r = await run(strict(send), { ledger });
    const a = await assertStoppedEstimated(r, send, ledger, label);
    assert.ok(['bad_response', 'unknown_usage'].includes(a.failure), a.failure);
  });
}

test('11438: provider errors after sending (429, 5xx, auth, network drop) are billed conservatively at the full reservation and stop', async () => {
  for (const status of [429, 500, 529, 401]) {
    const send = fakeMessages({ status, body: '{"type":"error"}' });
    const ledger = memoryLedger();
    const r = await run(strict(send), { ledger });
    await assertStoppedEstimated(r, send, ledger, `HTTP ${status}`);
  }
  const drop = async () => { drop.calls++; throw new TypeError('socket hang up'); }; drop.calls = 0;
  const ledger = memoryLedger();
  const r = await run(strict(drop), { ledger });
  const a = await assertStoppedEstimated(r, drop, ledger, 'network drop');
  assert.equal(a.failure, 'server');
});

test('11438: the deadline covers response BODY consumption: a stalled body times out, is charged the full reservation and stops', async () => {
  const send = fakeMessages({ usage: { input_tokens: 3000, output_tokens: 600 }, stall: 'body' });
  const ledger = memoryLedger();
  const t0 = Date.now();
  const r = await run(strict(send, 150), { ledger, timeoutMs: 150 });
  assert.ok(Date.now() - t0 < 5000, 'the stalled body did not hang the batch');
  const a = await assertStoppedEstimated(r, send, ledger, 'stalled body');
  assert.equal(a.failure, 'timeout');
});

test('11438: stalled headers also time out within the deadline', async () => {
  const send = fakeMessages({ stall: 'headers' });
  const ledger = memoryLedger();
  const r = await run(strict(send, 150), { ledger, timeoutMs: 150 });
  const a = await assertStoppedEstimated(r, send, ledger, 'stalled headers');
  assert.equal(a.failure, 'timeout');
});

test('11438: an otherwise valid response with valid raw usage runs all six attempts; the ledger records measured cost exactly', async () => {
  const usage = (req, text) => ({ input_tokens: Math.ceil(req.messages[0].content.length / 3) + 900, output_tokens: Math.ceil(text.length / 3), cache_creation_input_tokens: null, cache_read_input_tokens: 0 });
  const send = fakeMessages({ usage });
  const ledger = memoryLedger();
  const r = await run(strict(send), { ledger });
  assert.equal(send.calls, 6);
  assert.equal(r.stopped, null);
  assert.equal(r.runs.length, 6);
  for (const a of r.runs) {
    assert.equal(a.billing, 'measured', a.attempt);
    assert.equal(a.usage_known, true);
    assert.equal(a.cost_usd, costUsd(MODEL, a.usage), a.attempt);
    assert.ok(a.cost_usd < a.reserve_usd);
  }
  const sum = Math.round(r.runs.reduce((n, a) => n + a.cost_usd, 0) * 1e6) / 1e6;
  assert.equal(r.spent_usd, sum);
  assert.equal(ledger.spent, sum);
  assert.deepEqual(ledger.events.filter(e => e.type === 'settle').map(e => e.billing), Array(6).fill('measured'));
  assert.equal(r.summary.billing.estimated_attempts.length, 0);
  assert.ok(send.urls.every(u => u === 'https://api.anthropic.com/v1/messages'), 'the request went to the fake, shaped by the Worker provider');
});

test('11438: a stub provider that does not declare raw usage is not trusted for billing', async () => {
  const p = scriptedStub((id, k) => recordedAnswer(id, k));
  delete p.usage_fidelity;
  const ledger = memoryLedger();
  const r = await run(p, { ledger });
  assert.equal(p.calls, 1);
  assert.equal(r.runs[0].failure, 'unknown_usage');
  assert.equal(r.runs[0].billing, 'estimated');
});

test('11438: the sanitized export reports estimated billing and never carries model text', async () => {
  const send = fakeMessages({ usage: { input_tokens: 0, output_tokens: 0 } });
  const r = await run(strict(send));
  const s = sanitize(r);
  assert.equal(s.runs[0].billing, 'estimated');
  assert.equal(s.runs[0].usage_known, false);
  assert.equal(s.runs[0].usage, null);
  assert.equal(s.runs[0].calls[0].usage_problem, 'zero');
  assert.deepEqual(s.billing.estimated_attempts, ['A1']);
  assert.equal(s.billing.estimated_usd, r.spent_usd);
  assert.equal(s.billing.measured_usd, 0);
  assert.equal(s.billing.ledger_never_under_records, true);
  const valid = await run(strict(fakeMessages({ usage: (req, text) => ({ input_tokens: 3000, output_tokens: Math.ceil(text.length / 3) }) })));
  const sv = sanitize(valid);
  assert.deepEqual(sv.billing.estimated_attempts, []);
  assert.equal(sv.runs[0].billing, 'measured');
  for (const x of [s, sv]) assert.doesNotMatch(JSON.stringify(x), new RegExp(TEXT_MARKER), 'no raw model text in the export');
});

// ---------------------------------------------------------------- the D5 ledger: one owner-local location
const LIVE_ENV = Object.freeze({
  KAN143_EVAL_LIVE: 'yes', KAN143_EVAL_MAX_USD: '0.50', KAN143_EVAL_STOP: 'first-failure',
  KAN143_EVAL_WINDOW_START: W.start, KAN143_EVAL_WINDOW_END: W.end,
  KAN143_EVAL_API_KEY: KEY, KAN143_EVAL_PRICING_CONFIRMED: '2026-12-31',
});
const NOW = AT(60e3)();

test('11438 ledger: the D5 ledger path is fixed in code under the owner account home, independent of cwd, HOME, output and checkout', () => {
  const want = path.join(os.userInfo().homedir, '.quarterback', 'kan143-d5', 'kan143-d5-2026-12-30.ledger.jsonl');
  assert.equal(d5LedgerPath(), want);
  const savedHome = process.env.HOME; const savedCwd = process.cwd();
  try {
    process.env.HOME = tmp(); process.chdir(tmp());
    assert.equal(d5LedgerPath(), want, 'HOME and cwd do not move it');
  } finally { process.env.HOME = savedHome; process.chdir(savedCwd); }
  const home = tmp();
  assert.equal(d5LedgerPath({ home }), path.join(home, '.quarterback', 'kan143-d5', 'kan143-d5-2026-12-30.ledger.jsonl'));
  const ok = assertLiveAllowed(LIVE_ENV, NOW, { home });
  assert.equal(ok.ledger_path, d5LedgerPath({ home }));
});

test('11438 ledger: path substitution is rejected (env override, symlinked directory, symlinked file)', () => {
  const home = tmp();
  const reasons = env => { try { assertLiveAllowed(env, NOW, { home }); return []; } catch (e) { return e.reasons; } };
  assert.ok(reasons({ ...LIVE_ENV, KAN143_EVAL_LEDGER: path.join(tmp(), 'other.jsonl') }).some(r => /fixed|substitut/i.test(r)), 'a caller-selected ledger path is refused');
  assert.deepEqual(reasons({ ...LIVE_ENV, KAN143_EVAL_LEDGER: d5LedgerPath({ home }) }), [], 'naming the fixed path itself is harmless');
  // a symlinked ledger directory
  const elsewhere = tmp();
  fs.mkdirSync(path.join(home, '.quarterback'), { recursive: true });
  fs.symlinkSync(elsewhere, path.join(home, '.quarterback', 'kan143-d5'));
  assert.ok(reasons(LIVE_ENV).some(r => /symlink/i.test(r)), 'symlinked ledger directory refused');
  assert.throws(() => fileLedger(d5LedgerPath({ home })).open({}), /symlink/i);
  fs.unlinkSync(path.join(home, '.quarterback', 'kan143-d5'));
  // a symlink planted at the ledger file itself (even dangling) is refused at open
  fs.mkdirSync(path.join(home, '.quarterback', 'kan143-d5'));
  fs.symlinkSync(path.join(elsewhere, 'x.jsonl'), d5LedgerPath({ home }));
  assert.ok(reasons(LIVE_ENV).some(r => /already used|symlink/i.test(r)));
  assert.throws(() => fileLedger(d5LedgerPath({ home })).open({}), /already used|symlink/i);
  assert.equal(fs.existsSync(path.join(elsewhere, 'x.jsonl')), false, 'nothing written through the symlink');
});

test('11438 ledger: runPlan refuses a ledger other than the one the live guard bound', async () => {
  const home = tmp();
  const allowed = assertLiveAllowed(LIVE_ENV, NOW, { home });
  const p = scriptedStub((id, k) => recordedAnswer(id, k));
  await assert.rejects(runPlan({ provider: p, providerName: 'stub-test', batch: allowed, ledger: memoryLedger(), now: () => NOW }), /ledger/);
  await assert.rejects(runPlan({ provider: p, providerName: 'stub-test', batch: allowed, ledger: fileLedger(path.join(tmp(), 'l.jsonl')), now: () => NOW }), /ledger/);
  assert.equal(p.calls, 0);
});

const outFiles = dir => ['result.json', 'sanitized.json', 'result.md'].filter(f => fs.existsSync(path.join(dir, f)));

test('11438 ledger: a restart with a DIFFERENT output path is refused (single use, no second spend)', async () => {
  const home = tmp(); const out1 = path.join(tmp(), 'out-a'); const out2 = path.join(tmp(), 'out-b');
  const allowed = assertLiveAllowed(LIVE_ENV, NOW, { home });
  const p1 = scriptedStub((id, k) => recordedAnswer(id, k));
  const r1 = await executeBatch({ provider: p1, providerName: 'stub-test', allowed, out: out1, now: () => NOW });
  assert.equal(p1.calls, 6); assert.equal(r1.runs.length, 6);
  assert.deepEqual(outFiles(out1).sort(), ['result.json', 'result.md', 'sanitized.json']);
  assert.ok(fs.existsSync(d5LedgerPath({ home })));
  // a restart: the guard already refuses
  assert.throws(() => assertLiveAllowed(LIVE_ENV, NOW, { home }), /already used/);
  // even a caller that skips the guard is refused at the ledger, before any call
  const p2 = scriptedStub((id, k) => recordedAnswer(id, k));
  await assert.rejects(executeBatch({ provider: p2, providerName: 'stub-test', allowed, out: out2, now: () => NOW }), /already used/);
  assert.equal(p2.calls, 0);
  assert.deepEqual(outFiles(out2), []);
});

test('11438 ledger: two concurrent invocations with different output paths -> exactly one batch runs', async () => {
  const home = tmp();
  const allowed = assertLiveAllowed(LIVE_ENV, NOW, { home });
  const pa = scriptedStub((id, k) => recordedAnswer(id, k)); const pb = scriptedStub((id, k) => recordedAnswer(id, k));
  const res = await Promise.allSettled([
    executeBatch({ provider: pa, providerName: 'stub-test', allowed, out: path.join(tmp(), 'a'), now: () => NOW }),
    executeBatch({ provider: pb, providerName: 'stub-test', allowed, out: path.join(tmp(), 'b'), now: () => NOW }),
  ]);
  assert.equal(res.filter(x => x.status === 'fulfilled').length, 1);
  assert.match(String(res.find(x => x.status === 'rejected').reason.message), /already used/);
  assert.equal(pa.calls + pb.calls, 6, 'one batch of six calls in total');
});

test('11438 ledger: two concurrent PROCESSES with different output paths -> exactly one batch runs', async () => {
  const home = tmp();
  const script = `
    import { assertLiveAllowed, executeBatch } from ${JSON.stringify(HARNESS)};
    import { scriptedStub, recordedAnswer } from ${JSON.stringify(STUBS_URL)};
    const NOW = new Date(${JSON.stringify(NOW.toISOString())});
    const env = JSON.parse(process.env.KAN143_TEST_ENV);
    const p = scriptedStub((id, k) => recordedAnswer(id, k));
    try {
      const allowed = assertLiveAllowed(env, NOW, { home: process.env.KAN143_TEST_HOME });
      await executeBatch({ provider: p, providerName: 'stub-test', allowed, out: process.argv[1], now: () => NOW });
      console.log(JSON.stringify({ ran: true, calls: p.calls }));
    } catch (e) { console.log(JSON.stringify({ ran: false, calls: p.calls, err: e.message })); }
  `;
  // 11457: both children run in the sandbox (offline, simulated clock, the shared temporary home).
  const child = async out => {
    const r = await spawnSandboxed(['--input-type=module', '-e', script, out], { env: { KAN143_TEST_ENV: JSON.stringify(LIVE_ENV), KAN143_TEST_HOME: home }, now: D5_IN_WINDOW, home });
    assert.deepEqual(r.network, []); assert.deepEqual(r.unsandboxed, []); assert.equal(r.realLedgerChanged, false);
    try { return JSON.parse(r.stdout.trim().split('\n').at(-1)); } catch { throw new Error('child: ' + r.stdout + r.stderr); }
  };
  const [a, b] = await Promise.all([child(path.join(tmp(), 'a')), child(path.join(tmp(), 'b'))]);
  assert.equal([a, b].filter(x => x.ran).length, 1, JSON.stringify([a, b]));
  assert.equal(a.calls + b.calls, 6);
  assert.match([a, b].find(x => !x.ran).err, /already used/);
});

test('11438: output is verified writable BEFORE any spend (no ledger, no call when it is not)', async () => {
  const home = tmp();
  const allowed = assertLiveAllowed(LIVE_ENV, NOW, { home });
  // the output path is an existing regular file
  const asFile = path.join(tmp(), 'out-is-a-file'); fs.writeFileSync(asFile, 'x');
  const p = scriptedStub((id, k) => recordedAnswer(id, k));
  await assert.rejects(executeBatch({ provider: p, providerName: 'stub-test', allowed, out: asFile, now: () => NOW }), /output/i);
  // a previous result would be overwritten
  const used = tmp(); fs.writeFileSync(path.join(used, 'sanitized.json'), '{}');
  await assert.rejects(executeBatch({ provider: p, providerName: 'stub-test', allowed, out: used, now: () => NOW }), /output/i);
  // inside the ledger directory
  await assert.rejects(executeBatch({ provider: p, providerName: 'stub-test', allowed, out: path.join(path.dirname(d5LedgerPath({ home })), 'out'), now: () => NOW }), /output/i);
  assert.equal(p.calls, 0);
  assert.equal(fs.existsSync(d5LedgerPath({ home })), false, 'no ledger was opened, so the batch is still unused');
  // prepareOutput alone leaves no files behind
  const fresh = path.join(tmp(), 'fresh');
  assert.equal(prepareOutput(fresh, { ledgerPath: d5LedgerPath({ home }) }), fresh);
  assert.deepEqual(fs.readdirSync(fresh), []);
});
