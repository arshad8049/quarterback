// KAN-143 six-run evaluation harness (senior 11399): guards, pins, isolation and spend control. Stubs only: no model
// call, no key, no network. A spy on globalThis.fetch proves nothing is fetched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { assertLiveAllowed, verifyInputs, loadPlan, runPlan, sanitize, scoreCriterion, attemptReserveUsd, HARD_CEILING_USD } from '../eval/kan143/harness.mjs';
import { recordedStub, errorStub, fixedStub } from '../eval/kan143/stubs.mjs';

const DIR = new URL('../eval/kan143/', import.meta.url);
const NOW = new Date('2027-01-05T10:00:00Z');
const OK_ENV = Object.freeze({
  KAN143_EVAL_LIVE: 'yes', KAN143_EVAL_MAX_USD: '0.50', KAN143_EVAL_STOP: 'first-failure',
  KAN143_EVAL_WINDOW_START: '2027-01-05T09:00:00Z', KAN143_EVAL_WINDOW_END: '2027-01-05T11:00:00Z',
  ANTHROPIC_API_KEY: 'placeholder-not-a-key',
});
const refused = (env, now = NOW) => { try { assertLiveAllowed(env, now); return null; } catch (e) { assert.equal(e.code, 'live_refused'); return e.reasons; } };

function withFetchSpy(fn) {
  const real = globalThis.fetch; let n = 0;
  globalThis.fetch = async () => { n++; throw new Error('no network in this test'); };
  return Promise.resolve().then(fn).finally(() => { globalThis.fetch = real; }).then(r => ({ r, fetched: n }));
}

test('live mode is refused without the explicit flag', () => {
  for (const v of [undefined, '', 'no', 'true', '1', 'YES']) {
    const reasons = refused({ ...OK_ENV, KAN143_EVAL_LIVE: v });
    assert.ok(reasons && reasons.some(r => /KAN143_EVAL_LIVE/.test(r)), String(v));
  }
});

test('live mode is refused without a positive max-spend value, and above the harness ceiling', () => {
  for (const v of [undefined, '', '0', '-1', 'abc', '1e3', ' ']) {
    const reasons = refused({ ...OK_ENV, KAN143_EVAL_MAX_USD: v });
    assert.ok(reasons && reasons.some(r => /KAN143_EVAL_MAX_USD/.test(r)), String(v));
  }
  assert.ok(refused({ ...OK_ENV, KAN143_EVAL_MAX_USD: String(HARD_CEILING_USD + 1) }).some(r => /ceiling/.test(r)));
});

test('live mode needs BOTH the flag and max spend (either alone is refused)', () => {
  const { KAN143_EVAL_LIVE, KAN143_EVAL_MAX_USD, ...rest } = OK_ENV;
  assert.ok(refused({ ...rest, KAN143_EVAL_LIVE }));
  assert.ok(refused({ ...rest, KAN143_EVAL_MAX_USD }));
  assert.ok(refused(rest).length >= 2);
});

test('live mode is refused outside the owner window, without a stop rule, or without a key', () => {
  assert.ok(refused(OK_ENV, new Date('2027-01-05T12:00:00Z')).some(r => /window/.test(r)));
  assert.ok(refused({ ...OK_ENV, KAN143_EVAL_WINDOW_END: '' }).some(r => /window/.test(r)));
  assert.ok(refused({ ...OK_ENV, KAN143_EVAL_STOP: 'never' }).some(r => /STOP/.test(r)));
  assert.ok(refused({ ...OK_ENV, ANTHROPIC_API_KEY: '' }).some(r => /ANTHROPIC_API_KEY/.test(r)));
});

test('with every owner switch set, the guard passes and returns no key material', () => {
  const ok = assertLiveAllowed(OK_ENV, NOW);
  assert.deepEqual(Object.keys(ok).sort(), ['max_usd', 'stop', 'window']);
  assert.equal(ok.max_usd, 0.5);
  assert.doesNotMatch(JSON.stringify(ok), /placeholder-not-a-key/);
});

test('the guard refuses any Cadence staging/production host in the eval env', () => {
  for (const host of ['https://cadence.quarterbackdev.com', 'https://cadence-staging.example.workers.dev']) {
    assert.ok(refused({ ...OK_ENV, KAN143_EVAL_TARGET: host }).some(r => /staging\/production/.test(r)), host);
  }
});

test('the CLI --live exits non-zero and sends nothing, with and without the owner env', () => {
  const run = env => { try { execFileSync(process.execPath, [new URL('run.mjs', DIR).pathname, '--live'], { env: { PATH: process.env.PATH, ...env }, stdio: 'pipe' }); return { code: 0, err: '' }; } catch (e) { return { code: e.status, err: String(e.stderr) }; } };
  const bare = run({});
  assert.equal(bare.code, 3); assert.match(bare.err, /live evaluation refused/);
  const flagOnly = run({ KAN143_EVAL_LIVE: 'yes' });
  assert.equal(flagOnly.code, 3); assert.match(flagOnly.err, /KAN143_EVAL_MAX_USD/);
  // Even with every switch set (window = now), this PR's harness is not wired to a paid provider.
  const start = new Date(Date.now() - 60e3).toISOString(); const end = new Date(Date.now() + 60e3).toISOString();
  const all = run({ ...OK_ENV, KAN143_EVAL_WINDOW_START: start, KAN143_EVAL_WINDOW_END: end });
  assert.equal(all.code, 3); assert.match(all.err, /not wired/); assert.doesNotMatch(all.err, /placeholder-not-a-key/);
});

test('harness sources name no network host and never call fetch or import the paid provider', () => {
  for (const f of fs.readdirSync(DIR).filter(f => /\.(mjs|js)$/.test(f))) {
    const src = fs.readFileSync(new URL(f, DIR), 'utf8');
    assert.doesNotMatch(src, /https?:\/\//, `${f} contains a URL`);
    assert.doesNotMatch(src, /\bfetch\s*\(/, `${f} calls fetch`);
    assert.doesNotMatch(src, /['"][^'"]*\/provider(?:\.js)?['"]/, `${f} imports the paid provider`);
  }
});

test('pinned inputs: prompt version, code blobs, approved request digests and archived diff digests all match', async () => {
  const { plan, requests } = loadPlan();
  const v = await verifyInputs({ plan, requests });
  assert.deepEqual(v.errors, []);
  assert.equal(v.pins.prompt_version, 'cadence-ai-review/2');
  assert.equal(v.pins.requests.shipping.digest_now, 'sha256:173f89bba751d8d798febd9d1f9cf2ac2502f989c5e9f451899bccce9777e134');
  assert.equal(v.pins.requests.taxrate.digest_now, 'sha256:4c1988ed59266265c1efe0e697e396e40354ebadffb28003e99f3411992bc07a');
  assert.equal(plan.attempts.length, 6);
  assert.deepEqual(plan.attempts.map(a => a.case), ['pr3', 'pr3', 'pr2', 'pr2', 'pr4', 'pr5']);
  for (const c of Object.values(v.pins.cases)) { assert.equal(c.truncated, false); assert.equal(c.redactions, 0); }
});

test('pinned inputs: a changed diff or prompt is detected (live would refuse to start)', async () => {
  const { plan, requests } = loadPlan();
  const bad = JSON.parse(JSON.stringify(plan));
  bad.cases.pr2.diff_sha256 = '0'.repeat(64);
  bad.pinned_blobs['worker/ai/review.js'] = '0'.repeat(40);
  bad.prompt_version = 'cadence-ai-review/1';
  const v = await verifyInputs({ plan: bad, requests });
  assert.equal(v.ok, false);
  assert.equal(v.errors.length, 3);
});

test('stub dry run: six independent attempts, fresh context, no fetch, raw vs gated recorded, within max spend', async () => {
  const { r, fetched } = await withFetchSpy(() => runPlan({ provider: recordedStub(), providerName: 'stub-recorded', maxUsd: 1.5 }));
  assert.equal(fetched, 0);
  assert.equal(r.runs.length, 6);
  assert.equal(new Set(r.runs.map(x => x.run_id)).size, 6);
  for (const x of r.runs) {
    assert.deepEqual(x.isolation, { prior_findings: 0, workspace: 'none (in-memory)', ai_reused: false });
    assert.equal(x.calls.length, 1);
    for (const k of ['run_id', 'started_at', 'model', 'prompt_version', 'inputs', 'latency_ms', 'usage', 'cost_usd', 'raw_claims', 'gated', 'score', 'misses', 'false_alarms']) assert.ok(k in x, k);
  }
  // The recorded (prompt /1) outputs: the raw model claimed test loss on #3 and #2; the gate sent those to a person.
  assert.deepEqual(r.summary.raw_test_loss_claims_on_negative_cases, ['A1', 'A2', 'A3', 'A4']);
  assert.deepEqual(r.summary.false_alarms_raw, ['A1:C4', 'A2:C4', 'A3:C4', 'A4:C4']);
  assert.deepEqual(r.summary.false_alarms_gated, []);
  assert.deepEqual(r.summary.pr3_real_catches_retained, [true, true]);
  assert.deepEqual(r.summary.pr5_real_catch_retained, [true]);
  assert.deepEqual(r.summary.misses, []);
  assert.equal(r.summary.pass, true);
  assert.ok(r.spent_usd <= 1.5);
});

test('spend control: the harness stops BEFORE an attempt whose worst case would exceed max spend', async () => {
  const { plan, requests } = loadPlan();
  const pins = (await verifyInputs({ plan, requests })).pins;
  const first = attemptReserveUsd(plan, pins.cases.pr3);
  const p = fixedStub();
  const r = await runPlan({ provider: p, providerName: 'stub-fixed', maxUsd: first * 0.99 });
  assert.equal(p.calls, 0); assert.equal(r.runs.length, 0); assert.equal(r.stopped.reason, 'cap'); assert.equal(r.stopped.before, 'A1');
  const p2 = fixedStub();
  const r2 = await runPlan({ provider: p2, providerName: 'stub-fixed', maxUsd: first * 1.0001 });
  assert.equal(r2.runs.length, 1); assert.equal(r2.stopped.before, 'A2');
  assert.ok(r2.spent_usd <= first * 1.0001);
});

test('stop rule first-failure: one provider error stops the plan after the Worker-equivalent single retry', async () => {
  const p = errorStub();
  const r = await runPlan({ provider: p, providerName: 'stub-error', maxUsd: 1.5, stop: 'first-failure' });
  assert.equal(r.runs.length, 1); assert.equal(p.calls, 2); assert.equal(r.runs[0].ok, false); assert.match(r.stopped.reason, /provider failure/);
  assert.equal(r.summary.pass, false);
});

test('scoring: a miss, a gated false alarm and a dropped real catch all fail', () => {
  assert.equal(scoreCriterion({ status: 'at-risk', cite: 'src/invoice.js:12' }, { status: 'at-risk' }, { status: 'at-risk', citations: [{ file: 'src/invoice.js', line: 12 }] }).pass, true);
  assert.equal(scoreCriterion({ status: 'at-risk', cite: 'src/invoice.js:12' }, { status: 'at-risk' }, { status: 'at-risk', citations: [{ file: 'src/invoice.js', line: 13 }] }).pass, false);
  const miss = scoreCriterion({ status: 'at-risk' }, { status: 'no-evidence-of-violation' }, { status: 'no-evidence-of-violation', citations: [] });
  assert.equal(miss.miss, true); assert.equal(miss.pass, false);
  const fa = scoreCriterion({ not: ['at-risk'] }, { status: 'at-risk' }, { status: 'at-risk', citations: [] });
  assert.equal(fa.false_alarm_gated, true); assert.equal(fa.pass, false);
  const kept = scoreCriterion({ status: 'at-risk', cite_file: 'test/invoice.test.js', gate: 'kept' }, { status: 'at-risk' }, { status: 'at-risk', citations: [{ file: 'test/invoice.test.js', line: 9 }], gate: { decision: 'needs-human-review' } });
  assert.equal(kept.pass, false);
});

test('sanitized export drops model free text and refuses credential markers', async () => {
  const r = await runPlan({ provider: recordedStub(), providerName: 'stub-recorded', maxUsd: 1.5 });
  const s = sanitize(r);
  for (const x of s.runs) for (const a of x.raw_claims) { assert.equal('finding' in a, false); assert.match(a.finding_sha256, /^[0-9a-f]{64}$/); }
  const poisoned = JSON.parse(JSON.stringify(r)); poisoned.runs[0].failure = 'sk-ant-abcdefgh12345';
  assert.throws(() => sanitize(poisoned), /credential/);
});
