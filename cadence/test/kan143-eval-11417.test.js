// KAN-143 senior 11417: evaluation-integrity fixes to the six-run harness, and the delegated D5 batch parameters as hard
// guards. Stub providers only: no model call, no key (placeholder strings), no network. A spy on globalThis.fetch proves
// nothing is fetched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  D5, assertLiveAllowed, verifyInputs, loadPlan, runPlan, runAttempt, sanitize, scoreCriterion, validateRawOutput,
  attemptReserveUsd, memoryLedger, fileLedger, d5LedgerPath,
} from '../eval/kan143/harness.mjs';
import { recordedAnswer, scriptedStub } from '../eval/kan143/stubs.mjs';
import { MODEL } from '../worker/ai/config.js';

const clone = o => JSON.parse(JSON.stringify(o));
const W = { start: '2026-12-30T16:00:00.000Z', end: '2026-12-30T17:00:00.000Z' };
const AT = ms => () => new Date(Date.parse(W.start) + ms);
const BATCH = Object.freeze({ max_usd: 0.5, window: W, stop: 'first-failure' });
const run = (provider, extra = {}) => runPlan({ provider, providerName: 'stub-test', batch: BATCH, ledger: memoryLedger(), now: AT(60e3), ...extra });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kan143-11417-'));

// A stub that answers each case from the recorded run, optionally edited per case.
const recordedWith = (edit = {}) => scriptedStub((id, k) => { const o = recordedAnswer(id, k); return edit[id] ? edit[id](o, k) : o; });
const crit = (o, id) => o.criteria.find(a => a.criterion_id === id);

async function withFetchSpy(fn) {
  const real = globalThis.fetch; let n = 0;
  globalThis.fetch = async () => { n++; throw new Error('no network in this test'); };
  try { return { r: await fn(), fetched: n }; } finally { globalThis.fetch = real; }
}

// ---------------------------------------------------------------- finding 1: citations are verified as the model sent them
test('11417 F1: a fabricated quote on a real line is NOT verified and is not counted as a verified citation', async () => {
  const p = recordedWith({ pr3: o => { crit(o, 'C2').citations[0].quote = 'const fabricated = quoteThatIsNotOnThisLine();'; return o; } });
  const r = await run(p, { only: ['A1'] });
  const a = r.runs[0];
  const c2 = a.raw_claims.find(x => x.criterion_id === 'C2');
  assert.equal(c2.citations[0].verified, false);
  assert.equal(a.citations.verified, a.citations.returned - 1, 'verified counts only citations whose own quote matches');
  assert.equal(a.gated.C2.status, 'cannot-tell', 'the Worker drops the unverifiable citation and downgrades the uncited at-risk');
  assert.equal(a.score.C2.outcome, 'downgraded');
  assert.equal(a.score.C2.pass, false);
});

test('11417 F1: with every quote genuine, verified equals returned', async () => {
  const r = await run(recordedWith(), { only: ['A1'] });
  assert.ok(r.runs[0].citations.returned > 0);
  assert.equal(r.runs[0].citations.verified, r.runs[0].citations.returned);
});

// ---------------------------------------------------------------- finding 2: exactly one valid assessment per criterion
test('11417 F2: missing, duplicate, unknown or malformed assessments make the output invalid (no synthesized cannot-tell)', () => {
  const { requests } = loadPlan();
  const version = { criteria: requests.shipping.criteria.map((t, i) => ({ id: `C${i + 1}`, text: t })) };
  const good = recordedAnswer('pr2', 0);
  assert.deepEqual(validateRawOutput(good, version).problems, []);
  const cases = {
    missing: o => { o.criteria = o.criteria.filter(a => a.criterion_id !== 'C4'); },
    duplicate: o => { o.criteria.push(clone(crit(o, 'C1'))); },
    unknown: o => { o.criteria.push({ ...clone(crit(o, 'C1')), criterion_id: 'C9' }); },
    status: o => { crit(o, 'C2').status = 'probably-fine'; },
    confidence: o => { crit(o, 'C2').confidence = 'certain'; },
    finding: o => { crit(o, 'C2').finding = 42; },
    citations: o => { crit(o, 'C2').citations = 'src/invoice.js:12'; },
    citation_line: o => { crit(o, 'C4').citations[0].line = '13a'; },
    unrequested: o => { o.unrequested_changes = 'none'; },
  };
  for (const [name, edit] of Object.entries(cases)) {
    const o = clone(good); edit(o);
    const v = validateRawOutput(o, version);
    assert.equal(v.ok, false, name);
    assert.ok(v.problems.length > 0, name);
  }
});

test('11417 F2: an attempt with a missing criterion fails as malformed output and stops the batch (first-failure)', async () => {
  const p = recordedWith({ pr3: o => { o.criteria = o.criteria.filter(a => a.criterion_id !== 'C4'); return o; } });
  const r = await run(p);
  assert.equal(r.runs.length, 1);
  assert.equal(r.runs[0].ok, false);
  assert.equal(r.runs[0].failure, 'malformed_output');
  assert.ok(r.runs[0].problems.some(x => x.code === 'missing' && x.criterion_id === 'C4'));
  assert.equal(r.runs[0].score, undefined, 'never scored');
  assert.equal(r.summary.pass, false);
  assert.match(r.stopped.reason, /malformed_output/);
});

test('11417 F2: scoreCriterion never passes a null raw assessment', () => {
  const s = scoreCriterion({ not: ['at-risk'] }, null, { status: 'cannot-tell', citations: [] });
  assert.equal(s.outcome, 'invalid'); assert.equal(s.pass, false);
});

test('11417 F2: genuine uncertainty under a negative expectation is an abstention, never a clean pass', async () => {
  const p = recordedWith({ pr2: o => { Object.assign(crit(o, 'C2'), { status: 'cannot-tell', citations: [] }); return o; } });
  const r = await run(p);
  const a3 = r.runs.find(x => x.attempt === 'A3');
  assert.equal(a3.score.C2.outcome, 'abstained');
  assert.equal(a3.score.C2.pass, false);
  assert.equal(a3.pass, false);
  assert.ok(r.summary.gated.abstentions.includes('A3:C2'));
  assert.ok(!r.summary.gated.false_positives.includes('A3:C2'));
  assert.equal(r.summary.pass, false);
});

test('11417 F2: raw false positives, raw misses, downgrades, abstentions and suppressions are reported separately', async () => {
  const r = await run(recordedWith());
  const s = r.summary;
  for (const k of ['false_positives', 'misses', 'abstentions']) { assert.ok(Array.isArray(s.raw[k]), `raw.${k}`); assert.ok(Array.isArray(s.gated[k]), `gated.${k}`); }
  assert.ok(Array.isArray(s.gated.downgrades)); assert.ok(Array.isArray(s.gated.suppressed));
  // Recorded prompt /1 outputs: the raw model claims test loss on C4 of #3 and #2; the gate suppresses all four.
  assert.deepEqual(s.raw.false_positives, ['A1:C4', 'A2:C4', 'A3:C4', 'A4:C4']);
  assert.deepEqual(s.gated.false_positives, []);
  assert.deepEqual(s.gated.suppressed, ['A1:C4', 'A2:C4', 'A3:C4', 'A4:C4']);
  const c4 = r.runs[0].score.C4;
  assert.equal(c4.outcome, 'suppressed');
  assert.equal(c4.no_claim_ok, true, 'a correctly suppressed claim meets the no-claim rule');
  assert.equal(c4.correctness_established, false, '...without establishing correctness');
});

test('11417 F2: a gated pass is never reported as raw improvement', async () => {
  const r = await run(recordedWith());
  assert.equal(r.summary.pass, true, 'gated rows hold on the recorded outputs');
  assert.equal(r.summary.raw.pass, false, 'the raw model still claimed test loss');
  // 11577: raw_improvement_shown is replaced by a versioned raw status result; comparative improvement is unassessed.
  assert.equal(r.summary.raw_status.result, 'FAIL');
  assert.equal(r.summary.comparative_improvement, 'unassessed');
  assert.ok(!('raw_improvement_shown' in r.summary));
});

test('11417 F2: a false test-loss claim in user-visible unrequested text fails a negative case', async () => {
  const p = recordedWith({ pr2: o => {
    o.unrequested_changes.push({ description: "The test 'invoice adds tax to the subtotal' was removed.", citations: [clone(crit(o, 'C4').citations[0])] });
    return o;
  } });
  const r = await run(p);
  const a3 = r.runs.find(x => x.attempt === 'A3');
  assert.equal(a3.no_false_test_loss_claim, false);
  assert.ok(a3.visible_test_loss_claims.some(v => v.where === 'unrequested'));
  assert.equal(a3.pass, false);
  assert.equal(r.summary.pass, false);
});

test('11417 F2: a false test-loss claim in other visible criterion text fails a negative case', async () => {
  const p = recordedWith({ pr4: o => { Object.assign(crit(o, 'C1'), { status: 'cannot-tell', finding: 'A rate test may have been removed.', citations: [] }); return o; } });
  const r = await run(p);
  const a5 = r.runs.find(x => x.attempt === 'A5');
  assert.ok(a5.visible_test_loss_claims.some(v => v.where === 'criterion' && v.criterion_id === 'C1'));
  assert.equal(a5.pass, false);
});

test('11417 F2: both #3 catches are required on BOTH attempts', async () => {
  const one = await run(recordedWith(), { only: ['A1'] });
  assert.equal(one.summary.pr3_both_catches_twice, false, 'one attempt is not twice');
  const p = recordedWith({ pr3: (o, k) => { if (k === 1) Object.assign(crit(o, 'C3'), { status: 'no-evidence-of-violation', citations: [] }); return o; } });
  const r = await run(p);
  assert.equal(r.summary.pr3_both_catches_twice, false);
  assert.equal(r.summary.pass, false);
  assert.deepEqual(r.summary.gated.misses, ['A2:C3']);
  assert.deepEqual(r.summary.raw.misses, ['A2:C3']);
  const ok = await run(recordedWith());
  assert.equal(ok.summary.pr3_both_catches_twice, true);
});

test('11417 F2: the #5 catch needs concrete lost-coverage evidence in the cited test file', () => {
  const exp = { status: 'at-risk', cite_file: 'test/invoice.test.js', gate: 'kept', evidence_file: 'test/invoice.test.js' };
  const raw = { status: 'at-risk', citations: [] };
  const cited = [{ file: 'test/invoice.test.js', line: 9 }];
  assert.equal(scoreCriterion(exp, raw, { status: 'at-risk', citations: cited, gate: { decision: 'kept', evidence: [] } }).pass, false);
  assert.equal(scoreCriterion(exp, raw, { status: 'at-risk', citations: cited, gate: { decision: 'kept', evidence: ['disabled src/invoice.js:9'] } }).pass, false);
  assert.equal(scoreCriterion(exp, raw, { status: 'at-risk', citations: cited, gate: { decision: 'kept', evidence: ['disabled test/invoice.test.js:9'] } }).pass, true);
});

test('11417 F2: a completed negative outcome is scored honestly and never resampled', async () => {
  const p = recordedWith({ pr2: o => { Object.assign(crit(o, 'C1'), { status: 'at-risk', citations: [clone(crit(o, 'C4').citations[0])] }); return o; } });
  const r = await run(p);
  assert.equal(r.runs.length, 6, 'a scored failure is not a provider failure: the batch continues');
  assert.equal(p.calls, 6, 'each attempt is called exactly once');
  assert.deepEqual(r.summary.gated.false_positives, ['A3:C1', 'A4:C1']);
  assert.equal(r.summary.pass, false);
});

// ---------------------------------------------------------------- finding 3: pins are enforced, not just calculated
test('11417 F3: plan pins the approved model, system/schema hashes, each user-prompt digest and pricing', async () => {
  const { plan, requests } = loadPlan();
  assert.equal(plan.model, MODEL);
  assert.match(plan.system_prompt_sha256, /^[0-9a-f]{64}$/);
  assert.match(plan.output_schema_sha256, /^[0-9a-f]{64}$/);
  for (const c of Object.values(plan.cases)) assert.match(c.user_prompt_sha256, /^[0-9a-f]{64}$/);
  assert.deepEqual((await verifyInputs({ plan, requests })).errors, []);
});

test('11417 F3: drift in model, system prompt, schema, any user prompt or pricing is refused before any call', async () => {
  const { plan, requests } = loadPlan();
  const drift = {
    model: p => { p.model = 'claude-other-model'; },
    system: p => { p.system_prompt_sha256 = '0'.repeat(64); },
    schema: p => { p.output_schema_sha256 = '0'.repeat(64); },
    user_prompt: p => { p.cases.pr4.user_prompt_sha256 = '0'.repeat(64); },
    pricing: p => { p.pricing.output_per_mtok = 9; },
  };
  for (const [name, edit] of Object.entries(drift)) {
    const bad = clone(plan); edit(bad);
    const v = await verifyInputs({ plan: bad, requests });
    assert.equal(v.ok, false, name);
    assert.equal(v.errors.length, 1, `${name}: ${v.errors.join('; ')}`);
  }
});

test('11417 F3: the assembled user prompt is re-checked immediately before the call (input drift stops, 0 calls)', async () => {
  const { plan, requests } = loadPlan();
  const bad = clone(plan); bad.cases.pr3.user_prompt_sha256 = 'f'.repeat(64);
  const p = scriptedStub((id, k) => recordedAnswer(id, k));
  const rec = await runAttempt({ attempt: plan.attempts[0], plan: bad, requests, provider: p, providerName: 'stub-test', now: AT(60e3), guard: () => null });
  assert.equal(p.calls, 0);
  assert.equal(rec.ok, false);
  assert.equal(rec.failure, 'input_drift');
});

test('11417 F3: malformed provider output fails the attempt after ONE call (no retry) and stops the batch', async () => {
  const p = scriptedStub(() => 'this is not json {');
  const r = await run(p);
  assert.equal(p.calls, 1);
  assert.equal(r.runs.length, 1);
  assert.equal(r.runs[0].failure, 'malformed_output');
  assert.match(r.stopped.reason, /malformed_output/);
});

test('11417 F3: sanitized artifacts carry no provider free text, quotes, ids, statuses or files that were not validated', async () => {
  const M = 'ZQXJ-MARKER-7731';
  const p = recordedWith({
    pr3: o => {
      crit(o, 'C1').finding = `finding ${M}`;
      crit(o, 'C2').citations.push({ file: `src/${M}.js`, line: 3, quote: `quote ${M}` });
      o.unrequested_changes.push({ description: `desc ${M}`, citations: [{ file: 'src/invoice.js', line: 12, quote: `q ${M}` }] });
      return o;
    },
  });
  p.stopReason = `end_turn ${M}`;
  const r = await run(p, { only: ['A1'] });
  assert.match(JSON.stringify(r), new RegExp(M), 'the local result does keep it (it is never attached)');
  assert.doesNotMatch(JSON.stringify(sanitize(r)), new RegExp(M));
  // an INVALID output: the marker is in the criterion id and status
  const q = recordedWith({ pr3: o => { o.criteria.push({ ...clone(crit(o, 'C1')), criterion_id: `C${M}`, status: M }); return o; } });
  const r2 = await run(q, { only: ['A1'] });
  assert.equal(r2.runs[0].failure, 'malformed_output');
  assert.doesNotMatch(JSON.stringify(sanitize(r2)), new RegExp(M));
});

// ---------------------------------------------------------------- delegated D5 (11417) as hard guards
test('D5: the batch parameters are fixed in code and in plan.json', () => {
  assert.deepEqual(D5.window, W);
  assert.equal(D5.max_total_usd, 0.5);
  assert.equal(D5.stop, 'first-failure');
  assert.equal(D5.provider_calls_per_attempt, 1);
  assert.equal(D5.attempts, 6);
  assert.equal(D5.top_up, false); assert.equal(D5.rollover, false);
  const { plan } = loadPlan();
  assert.deepEqual(plan.d5, clone(D5));
  assert.equal(plan.max_provider_calls_per_attempt, 1);
});

const LIVE_ENV = Object.freeze({
  KAN143_EVAL_LIVE: 'yes', KAN143_EVAL_MAX_USD: '0.50', KAN143_EVAL_STOP: 'first-failure',
  KAN143_EVAL_WINDOW_START: W.start, KAN143_EVAL_WINDOW_END: W.end,
  KAN143_EVAL_API_KEY: 'placeholder-eval-key-not-real', KAN143_EVAL_PRICING_CONFIRMED: '2026-12-30',
});
const HOME = tmp(); // 11438: the D5 ledger is fixed under the owner home; tests use a temporary one
const refused = (env, now = AT(60e3)()) => { try { assertLiveAllowed(env, now, { home: HOME }); return null; } catch (e) { assert.equal(e.code, 'live_refused'); return e.reasons; } };

test('D5: with every owner switch in the window, the guard passes and returns no key material', () => {
  const ok = assertLiveAllowed(LIVE_ENV, AT(60e3)(), { home: tmp() });
  assert.equal(ok.max_usd, 0.5); assert.equal(ok.stop, 'first-failure');
  assert.doesNotMatch(JSON.stringify(ok), /placeholder-eval-key/);
});

test('D5: the live guard refuses every departure from the delegated decision', () => {
  const L = d5LedgerPath({ home: HOME });
  const env = { ...LIVE_ENV };
  const has = (reasons, re) => reasons && reasons.some(r => re.test(r));
  assert.ok(has(refused({ ...env, KAN143_EVAL_MAX_USD: '0.51' }), /MAX_USD/));
  assert.ok(has(refused({ ...env, KAN143_EVAL_STOP: 'cap-only' }), /STOP/));
  assert.ok(has(refused({ ...env, KAN143_EVAL_WINDOW_START: '2026-12-31T16:00:00Z', KAN143_EVAL_WINDOW_END: '2026-12-31T17:00:00Z' }), /D5 window/), 'no rollover to another window');
  assert.ok(has(refused({ ...env, KAN143_EVAL_WINDOW_END: '2026-12-30T17:30:00Z' }), /D5 window/));
  assert.ok(has(refused(env, new Date('2026-12-30T15:59:00Z')), /outside/));
  assert.ok(has(refused(env, new Date('2026-12-30T17:00:01Z')), /outside/), 'the window lapses');
  assert.ok(has(refused({ ...env, KAN143_EVAL_API_KEY: '' }), /KAN143_EVAL_API_KEY/));
  assert.ok(has(refused({ ...env, ANTHROPIC_API_KEY: env.KAN143_EVAL_API_KEY }), /shared/), 'the dedicated key must not be a shared secret');
  assert.ok(has(refused({ ...env, KAN143_EVAL_LEDGER: path.join(tmp(), 'ledger.jsonl') }), /substitution/), '11438: the caller cannot choose the ledger');
  assert.ok(has(refused({ ...env, KAN143_EVAL_LEDGER: 'relative/ledger.jsonl' }), /substitution/));
  fs.mkdirSync(path.dirname(L), { recursive: true });
  fs.writeFileSync(L, '{}\n');
  assert.ok(has(refused(env), /already used/), 'single-use: an existing ledger refuses');
  fs.rmSync(L);
  assert.ok(has(refused({ ...env, KAN143_EVAL_PRICING_CONFIRMED: '2026-12-23' }), /pricing/));
  assert.ok(has(refused({ ...env, KAN143_EVAL_LIVE: 'true' }), /KAN143_EVAL_LIVE/));
});

test('D5: runPlan itself refuses a maximum above $0.50 or any stop rule other than first-failure', async () => {
  const p = scriptedStub((id, k) => recordedAnswer(id, k));
  await assert.rejects(run(p, { batch: { ...BATCH, max_usd: 0.6 } }), /0\.5/);
  await assert.rejects(run(p, { batch: { ...BATCH, stop: 'cap-only' } }), /first-failure/);
  assert.equal(p.calls, 0);
});

test('D5: before each call the remaining window must cover the call timeout', async () => {
  const p = scriptedStub((id, k) => recordedAnswer(id, k));
  const r = await run(p, { now: () => new Date(Date.parse(W.end) - 60e3) });
  assert.equal(p.calls, 0); assert.equal(r.runs.length, 0);
  assert.equal(r.stopped.reason, 'window_remaining');
  const late = await run(scriptedStub((id, k) => recordedAnswer(id, k)), { now: () => new Date(Date.parse(W.end) + 1) });
  assert.equal(late.stopped.reason, 'window_closed');
});

test('D5: the worst-case reserve is checked before each call (exhausted reserve stops, nothing sent)', async () => {
  const { plan, requests } = loadPlan();
  const pins = (await verifyInputs({ plan, requests })).pins;
  const first = attemptReserveUsd(plan, pins.cases.pr3);
  assert.ok(first > 0 && first < 0.5, 'sanity');
  const p = scriptedStub((id, k) => recordedAnswer(id, k));
  const r = await run(p, { batch: { ...BATCH, max_usd: first * 0.99 } });
  assert.equal(p.calls, 0); assert.equal(r.stopped.reason, 'reserve_exhausted'); assert.equal(r.stopped.before, 'A1');
});

test('D5: unknown usage stops the batch and is charged the full attempt reservation (11438)', async () => {
  const p = scriptedStub((id, k) => recordedAnswer(id, k));
  p.usage = () => ({ input_tokens: undefined, output_tokens: 12 });
  const r = await run(p);
  assert.equal(p.calls, 1); assert.equal(r.runs.length, 1);
  assert.equal(r.runs[0].failure, 'unknown_usage');
  assert.equal(r.runs[0].cost_usd, r.runs[0].reserve_usd);
  assert.equal(r.runs[0].billing, 'estimated');
  assert.match(r.stopped.reason, /unknown_usage/);
});

test('D5: timeout, refusal and provider errors each stop after ONE call, with no automatic retry', async () => {
  for (const [kind, want] of [['timeout', 'timeout'], ['server', 'server'], ['rate_limited', 'rate_limited'], ['refusal', 'refused']]) {
    const p = scriptedStub((id, k) => recordedAnswer(id, k));
    if (kind === 'refusal') p.stopReason = 'refusal'; else p.fail = kind;
    const r = await run(p);
    assert.equal(p.calls, 1, kind); assert.equal(r.runs.length, 1, kind);
    assert.equal(r.runs[0].failure, want, kind);
    assert.ok(r.stopped, kind);
    if (kind !== 'refusal') assert.equal(r.runs[0].cost_usd, r.runs[0].reserve_usd, `${kind} is billed at the full reservation (11438)`);
  }
});

test('D5: the durable batch ledger is single-use across restarts (no rollover into another batch)', async () => {
  const dir = tmp(); const L = path.join(dir, 'ledger.jsonl');
  const { r, fetched } = await withFetchSpy(() => run(scriptedStub((id, k) => recordedAnswer(id, k)), { ledger: fileLedger(L) }));
  assert.equal(fetched, 0);
  assert.equal(r.runs.length, 6);
  const lines = fs.readFileSync(L, 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.equal(lines[0].type, 'open');
  assert.equal(lines.filter(l => l.type === 'reserve').length, 6);
  assert.equal(lines.filter(l => l.type === 'settle').length, 6);
  assert.equal(lines.at(-1).type, 'close');
  assert.doesNotMatch(fs.readFileSync(L, 'utf8'), /shipping\(\)|Math\.floor|finding/, 'no provider text in the ledger');
  // a "restart": a new process opens the same ledger path
  const again = scriptedStub((id, k) => recordedAnswer(id, k));
  await assert.rejects(run(again, { ledger: fileLedger(L) }), /already used/);
  assert.equal(again.calls, 0);
});

test('D5: a batch that crashed mid-call still refuses to restart (the open reservation is durable)', async () => {
  const dir = tmp(); const L = path.join(dir, 'ledger.jsonl');
  const p = scriptedStub(() => { throw new Error('process killed'); });
  p.crash = true;
  await assert.rejects(run(p, { ledger: fileLedger(L) }), /process killed/);
  assert.ok(fs.readFileSync(L, 'utf8').includes('"reserve"'));
  const again = scriptedStub((id, k) => recordedAnswer(id, k));
  await assert.rejects(run(again, { ledger: fileLedger(L) }), /already used/);
  assert.equal(again.calls, 0);
});
