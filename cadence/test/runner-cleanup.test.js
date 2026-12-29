// KAN-152 senior 11460: the cleanup integration of the runner store, and nothing else. RunnerStore.reset() runs inside
// the authenticated POST /api/workspace/reset (same storage transaction as the workspace reset) and RunnerStore.prune()
// runs from the existing workspace Durable Object alarm. No dispatch or ingest route, no runner execution, no UI.
// Fakes only: the in-memory DO storage fake (test/storefake.js), the GitHub fakes (test/ghfakes.js) and the fake
// runner controller (test/runner-fakes.js). No network, model, GitHub, VM or secrets.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { Workspace } from '../worker/index.js';
import { newRunId, newDispatch, LIMITS } from '../worker/runner/attest.js';
import { RunnerStore, RUNNER_PREFIX, runnerKeys } from '../worker/runner/store.js';
import { GUEST_TTL_KEY } from '../worker/guest.js';
import { countingStorage } from './storefake.js';
import { makeController, fakeVmRun, controllerPayload } from './runner-fakes.js';
import { setup, sendWebhook, pull, HEAD2 } from './ghfakes.js';
import { sha256Hex } from '../worker/domain.js';
import { INVOICE_JS_DIFF } from '../fixtures/invoice-js.js';

const PLAN = JSON.parse(readFileSync(new URL('./fixtures/runner/invoice-plan.json', import.meta.url), 'utf8'));
const WS = 'ws_0011223344556677';
const T0 = Date.UTC(2026, 11, 29, 9, 0, 0); // ms
const S0 = T0 / 1000; // the runner store works in seconds
const SKEW = LIMITS.skewSec;
const BASE = 'b0278a8d2c4e6f8a0b1c3d5e7f9a2b4c6d8e0f13';
const HEAD1 = '8c27db94e1f0a3b5c6d7e8f90a1b2c3d4e5f6a7b';

const req = (method, path, { gh = '101', body } = {}) => new Request('https://do' + path, {
  method,
  headers: { 'x-cadence-workspace': WS, ...(gh ? { 'x-cadence-gh-user': gh } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
  body: body ? JSON.stringify(body) : undefined,
});
// A workspace Durable Object on the storage fake, with a controllable clock (ms).
function dobj(storage, { now = T0, env = { FIXTURES: 'on' } } = {}) {
  const w = new Workspace({ storage }, env);
  w.now = () => now;
  w.setNow = (t) => { now = t; };
  return w;
}
const call = async (w, method, path, opts) => { const r = await w.fetch(req(method, path, opts)); return { status: r.status, json: await r.json() }; };
const runnerKeysIn = (storage) => [...storage.map.keys()].filter((k) => k.startsWith(RUNNER_PREFIX)).sort();
const dispatchOf = (now, ttlSec = LIMITS.dispatchTtlSec) => newDispatch({
  runId: newRunId(), requestDigest: 'sha256:' + 'a'.repeat(64), repo: PLAN.repo, pr: PLAN.pr, baseSha: BASE, headSha: HEAD1,
  patchSha256: 'sha256:' + 'b'.repeat(64), controllerId: 'ctl_fake', plan: PLAN.plan.map(({ id, criterion_id }) => ({ id, criterion_id })), now, ttlSec,
});
// n dispatch records and n consumed records, written directly in the shapes RunnerStore writes.
function plantRunner(storage, n, now = S0) {
  for (let i = 0; i < n; i++) {
    const d = dispatchOf(now);
    storage.map.set(runnerKeys.dispatch(d.run_id), d);
    const c = dispatchOf(now);
    storage.map.set(runnerKeys.consumed(c.run_id), { run_id: c.run_id, disposition: 'accepted', code: null, fields: [], at: now, retain_until: c.expires_at + SKEW });
  }
}
async function seeded({ runner = 0, delay = 0 } = {}) {
  const storage = countingStorage({ delay });
  const w = dobj(storage);
  assert.equal((await call(w, 'POST', '/api/fixtures/seed', { body: {} })).status, 200);
  storage.map.set('other:keep', { x: 1 }); // a key no module of this change owns
  plantRunner(storage, runner);
  return { storage, w };
}
const reviewsOf = async (w) => (await call(w, 'GET', '/api/reviews')).json.reviews.length;
const storageFailed = (r) => r.status === 503 && r.json.error && r.json.error.code === 'storage_failed';

describe('reset: POST /api/workspace/reset clears every runner record with the workspace, in one transaction', () => {
  test('all runner:* keys (beyond one 128-key chunk) go together with the workspace reset; other keys and usage stay', async () => {
    const { storage, w } = await seeded({ runner: 150 });
    assert.equal(runnerKeysIn(storage).length, 300);
    const usageBefore = JSON.stringify(storage.map.get('m:usage'));
    storage.resetLog();
    const r = await call(w, 'POST', '/api/workspace/reset', { body: {} });
    assert.equal(r.status, 200);
    assert.deepEqual(runnerKeysIn(storage), [], 'every dispatch and consumed record deleted');
    assert.equal(storage.log.txns, 1, 'the workspace reset and the runner reset are ONE storage transaction');
    assert.deepEqual(storage.map.get('other:keep'), { x: 1 }, 'unrelated keys untouched');
    assert.equal(JSON.stringify(storage.map.get('m:usage')), usageBefore, 'usage counters kept (caps cannot be reset away)');
    assert.equal(await reviewsOf(w), 0);
  });

  test('nothing reappears after a reload or an alarm', async () => {
    const { storage, w } = await seeded({ runner: 3 });
    assert.equal((await call(w, 'POST', '/api/workspace/reset', { body: {} })).status, 200);
    const w2 = dobj(storage, { now: T0 + 3_600_000 });
    assert.equal(await reviewsOf(w2), 0);
    await w2.alarm();
    const w3 = dobj(storage, { now: T0 + 7_200_000 });
    assert.equal(await reviewsOf(w3), 0);
    assert.deepEqual(runnerKeysIn(storage), []);
    assert.equal(storage.alarm, null, 'no runner alarm when no runner record exists');
  });

  test('a storage failure while listing runner keys fails the whole reset (503 storage_failed): nothing half-reset; a retry succeeds', async () => {
    const { storage, w } = await seeded({ runner: 5 });
    const before = storage.snapshot();
    storage.setFailOn((op, key) => op === 'list' && key === RUNNER_PREFIX);
    const r = await call(w, 'POST', '/api/workspace/reset', { body: {} });
    assert.ok(storageFailed(r), JSON.stringify(r));
    assert.equal(storage.snapshot(), before, 'storage unchanged: no false reset success');
    const w2 = dobj(storage);
    assert.ok((await reviewsOf(w2)) > 0, 'the workspace was not reset');
    assert.equal(runnerKeysIn(storage).length, 10, 'runner records kept');
    storage.setFailOn(null);
    assert.equal((await call(w2, 'POST', '/api/workspace/reset', { body: {} })).status, 200, 'retry');
    assert.deepEqual(runnerKeysIn(storage), []);
    assert.equal(await reviewsOf(w2), 0);
  });

  test('a delete failure on a runner key in a later chunk rolls the whole reset back', async () => {
    const { storage, w } = await seeded({ runner: 100 });
    const victim = runnerKeysIn(storage)[150];
    const before = storage.snapshot();
    storage.setFailOn((op, key) => op === 'delete' && key === victim);
    assert.ok(storageFailed(await call(w, 'POST', '/api/workspace/reset', { body: {} })));
    assert.equal(storage.snapshot(), before);
    storage.setFailOn(null);
    assert.ok((await reviewsOf(dobj(storage))) > 0);
  });

  test('reset racing a commit: whichever goes first, no runner record survives and nothing is revived', async () => {
    for (const order of ['commit-first', 'reset-first', 'concurrent']) {
      const storage = countingStorage({ delay: 1 });
      const w = dobj(storage);
      assert.equal((await call(w, 'POST', '/api/fixtures/seed', { body: {} })).status, 200);
      const ctl = await makeController();
      const patch = 'sha256:' + await sha256Hex(INVOICE_JS_DIFF);
      const d = newDispatch({ runId: newRunId(), requestDigest: 'sha256:' + 'a'.repeat(64), repo: PLAN.repo, pr: PLAN.pr, baseSha: BASE, headSha: HEAD1,
        patchSha256: patch, controllerId: ctl.controllerId, plan: PLAN.plan.map(({ id, criterion_id }) => ({ id, criterion_id })), now: S0 - 120 });
      await new RunnerStore(storage).putDispatch(d);
      const current = { repo: PLAN.repo, pr: PLAN.pr, base_sha: BASE, head_sha: HEAD1, patch_sha256: patch, request_digest: 'sha256:' + 'a'.repeat(64) };
      const att = await ctl.sign(controllerPayload(d, fakeVmRun(INVOICE_JS_DIFF, PLAN.plan), { controllerId: ctl.controllerId, issuedAt: S0 - 30 }));
      const ctx = { now: S0, registry: [ctl.registryEntry()], current };
      const checked = await w.runner.check(att, ctx); // verified before the reset
      assert.equal(checked.ok, true, checked.problem);
      const reset = () => call(w, 'POST', '/api/workspace/reset', { body: {} });
      const commit = () => w.runner.commit(checked, S0);
      let c, r;
      if (order === 'commit-first') { c = await commit(); r = await reset(); assert.equal(c.ok, true); }
      else if (order === 'reset-first') { r = await reset(); c = await commit(); assert.equal(c.code, 'runner_run_unknown', 'a run reset away cannot be consumed afterwards'); }
      else [c, r] = await Promise.all([commit(), reset()]);
      assert.equal(r.status, 200, order);
      assert.deepEqual(runnerKeysIn(storage), [], `${order}: no runner record survives the reset`);
      assert.equal(await reviewsOf(dobj(storage)), 0, order);
    }
  });

  test('guests: a guest reset still works and the guest retention alarm is unchanged', async () => {
    const storage = countingStorage();
    const w = dobj(storage);
    assert.equal((await call(w, 'POST', '/api/fixtures/seed', { gh: null, body: {} })).status, 200);
    const ttl = storage.map.get(GUEST_TTL_KEY);
    assert.equal(typeof ttl, 'number');
    assert.equal((await call(w, 'POST', '/api/workspace/reset', { gh: null, body: {} })).status, 200);
    assert.equal(await reviewsOf(w), 0);
    assert.equal(storage.alarm, storage.map.get(GUEST_TTL_KEY), 'only the guest retention alarm');
  });
});

describe('alarm: the workspace alarm prunes expired runner records', () => {
  // A signed-in workspace (no guest retention key) holding one dispatch and one consumed record.
  async function signedIn() {
    const storage = countingStorage();
    const w = dobj(storage);
    assert.equal((await call(w, 'POST', '/api/fixtures/seed', { body: {} })).status, 200);
    assert.equal(storage.map.has(GUEST_TTL_KEY), false, 'signed-in: no guest retention');
    storage.map.set('other:keep', { x: 1 });
    const d = dispatchOf(S0); // window closes at S0 + 1800; pruned once S0 + 1800 + 60 has passed
    const c = dispatchOf(S0 + 600);
    storage.map.set(runnerKeys.dispatch(d.run_id), d);
    storage.map.set(runnerKeys.consumed(c.run_id), { run_id: c.run_id, disposition: 'rejected', code: 'runner_stale', fields: [], at: S0 + 600, retain_until: c.expires_at + SKEW });
    return { storage, w, d, c };
  }
  const fire = async (storage, nowMs) => { storage.alarm = null; const w = dobj(storage, { now: nowMs }); await w.alarm(); return w; };

  test('seconds vs milliseconds: the next prune alarm is the first expiry in ms, one second after the boundary', async () => {
    const { storage, d } = await signedIn();
    await fire(storage, T0);
    assert.equal(runnerKeysIn(storage).length, 2, 'nothing pruned before expiry');
    assert.equal(storage.alarm, (d.expires_at + SKEW + 1) * 1000, 'armed in ms at the first record that can be pruned');
    assert.ok(storage.alarm > 1e12 && storage.alarm < T0 + 86_400_000, 'a ms timestamp within a day, not seconds');
  });

  test('expiry boundaries: replay protection is kept through retain_until; removed one second later; other keys untouched', async () => {
    const { storage, d, c } = await signedIn();
    const before = new Map([...storage.map].filter(([k]) => !k.startsWith(RUNNER_PREFIX)));
    await fire(storage, (d.expires_at + SKEW) * 1000); // exactly at the boundary
    assert.ok(storage.map.has(runnerKeys.dispatch(d.run_id)), 'kept at the boundary');
    await fire(storage, (d.expires_at + SKEW + 1) * 1000);
    assert.equal(storage.map.has(runnerKeys.dispatch(d.run_id)), false, 'dispatch pruned after its window plus skew');
    assert.ok(storage.map.has(runnerKeys.consumed(c.run_id)), 'consumed record still protects against replay');
    assert.equal(storage.alarm, (c.expires_at + SKEW + 1) * 1000, 'rearmed for the consumed record');
    await fire(storage, (c.expires_at + SKEW) * 1000);
    assert.ok(storage.map.has(runnerKeys.consumed(c.run_id)), 'kept at retain_until');
    await fire(storage, (c.expires_at + SKEW + 1) * 1000);
    assert.deepEqual(runnerKeysIn(storage), []);
    assert.equal(storage.alarm, null, 'no empty periodic wakeup once nothing is left');
    for (const [k, v] of before) assert.deepEqual(storage.map.get(k), v, k);
  });

  test('duplicate alarms are harmless: same records, same single alarm', async () => {
    const { storage, d } = await signedIn();
    const at = (d.expires_at + SKEW + 1) * 1000;
    await fire(storage, at);
    const snap = storage.snapshot(); const alarm = storage.alarm;
    const w = dobj(storage, { now: at });
    await w.alarm(); await w.alarm();
    assert.equal(storage.snapshot(), snap);
    assert.equal(storage.alarm, alarm);
  });

  test('a workspace without runner records gets no alarm from the runner (no empty wakeups)', async () => {
    const storage = countingStorage();
    const w = dobj(storage);
    assert.equal((await call(w, 'POST', '/api/fixtures/seed', { body: {} })).status, 200);
    let sets = 0; const set = storage.setAlarm; storage.setAlarm = async (t) => { sets++; return set(t); };
    await fire(storage, T0);
    assert.equal(sets, 0);
    assert.equal(storage.alarm, null);
  });

  test('a prune failure keeps every record, does not throw, and retries later without starving other work', async () => {
    const { storage, d } = await signedIn();
    const at = (d.expires_at + SKEW + 1) * 1000;
    storage.setFailOn((op, key) => op === 'list' && key.startsWith(RUNNER_PREFIX));
    await fire(storage, at);
    assert.equal(runnerKeysIn(storage).length, 2, 'nothing deleted on failure');
    assert.ok(storage.alarm != null && storage.alarm > at, 'a retry alarm is armed');
    assert.ok(storage.alarm <= at + 15 * 60_000, 'retry within the retry interval');
    storage.setFailOn(null);
    await fire(storage, storage.alarm);
    assert.equal(storage.map.has(runnerKeys.dispatch(d.run_id)), false, 'pruned on the retry');
  });

  test('guests: the alarm never prunes or lists runner keys; guest expiry deletes the workspace as before', async () => {
    const storage = countingStorage();
    const w = dobj(storage);
    assert.equal((await call(w, 'POST', '/api/fixtures/seed', { gh: null, body: {} })).status, 200);
    const ttl = storage.map.get(GUEST_TTL_KEY);
    storage.resetLog();
    await fire(storage, ttl - 1000);
    assert.equal(storage.log.lists.some((p) => p.startsWith(RUNNER_PREFIX)), false, 'no runner work for guests');
    assert.equal(storage.alarm, ttl, 'guest retention alarm re-armed unchanged');
    await fire(storage, ttl + 1);
    assert.equal(storage.map.size, 0, 'guest workspace deleted at expiry');
  });
});

describe('alarm: automatic re-review rearm is not regressed', () => {
  const GH = 'gh:101';
  const prPayload = (head) => ({ action: 'synchronize', installation: { id: 9001 }, repository: { id: 11, full_name: 'alice/app', private: false, visibility: 'public' }, pull_request: pull(7, { head: { sha: head }, updated_at: new Date().toISOString().replace(/\.\d+Z$/, 'Z') }) });
  async function seedGh(t) {
    const a = t.jar();
    await t.signIn(a, 'code-alice');
    const app = (await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } })).json.repo;
    const q = (await a.json('/api/requests', { method: 'POST', body: { title: 'Ship it', description: '', criteria: ['works'], repo_id: app.id } })).json.request;
    await a.json(`/api/requests/${q.id}/approve`, { method: 'POST', body: { version: 1 } });
    const link = (await a.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: 'https://github.com/alice/app/pull/7' } })).json.link;
    await a.json('/api/reviews', { method: 'POST', body: { request_id: q.id, link_id: link.id } });
    t.world.pulls['alice/app'][0].head.sha = HEAD2;
    const wh = await sendWebhook(t, 'pull_request', prPayload(HEAD2));
    assert.equal(wh.status, 200);
    // the seed must really queue the automatic re-review: a no-op delivery (e.g. KAN-149 11440 visibility_unconfirmed)
    // would leave no job and make the alarm assertions below fail for the wrong reason
    assert.deepEqual([wh.json.applied, wh.json.noop], [1, 0], 'the synchronize delivery is applied, not a no-op');
    return a;
  }
  const jobs = (m) => [...m].filter(([k]) => k.startsWith('job:')).map(([, v]) => v);
  async function fireGh(t) { t.ns.ctx(GH).alarm = null; t.ns.restart(GH); t.ns.get({ name: GH }); await t.ns.instance(GH).alarm(); }

  test('a runner prune alarm earlier than a queued job does not run the job early and rearms for the job', async () => {
    const t = await setup();
    try {
      await seedGh(t);
      const m = t.ns.ctx(GH).map;
      const [k] = [...m].find(([kk, v]) => kk.startsWith('job:') && v.status === 'queued');
      const jobAt = Date.now() + 3_600_000;
      m.set(k, { ...m.get(k), run_after: new Date(jobAt).toISOString() });
      const nowS = Math.floor(Date.now() / 1000);
      const d = dispatchOf(nowS - LIMITS.dispatchTtlSec - SKEW - 5); // already prunable
      const later = dispatchOf(nowS); // prunable in ~31 min, before the job
      m.set(runnerKeys.dispatch(d.run_id), d); m.set(runnerKeys.dispatch(later.run_id), later);
      await fireGh(t);
      assert.equal(m.has(runnerKeys.dispatch(d.run_id)), false, 'expired dispatch pruned');
      assert.equal(jobs(m).filter((j) => j.status === 'queued').length, 1, 'the job is not run early');
      assert.equal(t.ns.ctx(GH).alarm, (later.expires_at + SKEW + 1) * 1000, 'armed for the earlier of runner expiry and job');
      assert.equal(typeof m.get('auto_ws'), 'string', 'the job can still be found by the alarm');
      // The runner alarm fires: the record goes, and the alarm moves on to the job (not lost).
      const realNow = Date.now; const at = (later.expires_at + SKEW + 1) * 1000;
      Date.now = () => at;
      try { await fireGh(t); } finally { Date.now = realNow; }
      assert.deepEqual([...m.keys()].filter((kk) => kk.startsWith(RUNNER_PREFIX)), []);
      assert.equal(t.ns.ctx(GH).alarm, jobAt, 'rearmed for the queued job');
    } finally { t.restore(); }
  });

  test('a due job runs from the alarm as before, then the alarm stays armed for the later runner expiry', async () => {
    const t = await setup();
    try {
      await seedGh(t);
      const m = t.ns.ctx(GH).map;
      const d = dispatchOf(Math.floor(Date.now() / 1000));
      m.set(runnerKeys.dispatch(d.run_id), d);
      await fireGh(t);
      assert.equal(jobs(m).filter((j) => j.status === 'done').length, 1, 'job ran');
      assert.equal(t.ns.ctx(GH).alarm, (d.expires_at + SKEW + 1) * 1000, 'runner expiry still armed after the job');
      assert.equal(m.has('auto_ws'), false, 'no queued job left, so auto_ws removed as before');
    } finally { t.restore(); }
  });
});

describe('scope (11460): cleanup only', () => {
  test('outside worker/runner/, only worker/index.js uses the runner store, and only for reset and prune', () => {
    const dir = new URL('../worker/', import.meta.url);
    for (const f of readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith('.js') && !f.startsWith('runner'))) {
      const src = readFileSync(new URL(f, dir), 'utf8');
      if (f === 'index.js') {
        assert.match(src, /runner\/store\.js/);
        assert.doesNotMatch(src, /runner\.(putDispatch|check|commit|verify)\b|runner\/attest/, 'no dispatch, ingest or verification wiring');
      } else assert.doesNotMatch(src, /runner\/store|RunnerStore/, f);
    }
  });
  test('no runner route, no new route, no runner UI', () => {
    for (const f of ['../worker/index.js', '../worker/domain.js', '../worker/github.js', '../worker/teams.js']) {
      assert.doesNotMatch(readFileSync(new URL(f, import.meta.url), 'utf8'), /\/api\/runner|\/api\/attest/i, f);
    }
    const pub = new URL('../public/', import.meta.url);
    for (const f of readdirSync(pub, { recursive: true }).map(String).filter((f) => /\.(js|html)$/.test(f))) {
      assert.doesNotMatch(readFileSync(new URL(f, pub), 'utf8'), /runner:|RunnerStore|\/api\/runner/, f);
    }
  });
});
