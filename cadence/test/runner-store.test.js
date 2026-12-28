// KAN-152 D3 slice 2 (senior 11439: "slice 2 may proceed as isolated fake storage/reset tests only. No wiring or VM
// spend"). Durable-Object-side storage for dispatch records and consumed runs, exercised against the in-memory DO
// storage fake (test/storefake.js) with a fake controller (test/runner-fakes.js). No route, alarm or UI uses it; the
// last describe block enforces that. No network, model, GitHub or VM.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { newRunId, newDispatch, LIMITS } from '../worker/runner/attest.js';
import { RunnerStore, RUNNER_PREFIX, runnerKeys } from '../worker/runner/store.js';
import { countingStorage } from './storefake.js';
import { makeController, fakeVmRun, controllerPayload } from './runner-fakes.js';
import { sha256Hex } from '../worker/domain.js';
import { INVOICE_JS_DIFF } from '../fixtures/invoice-js.js';
import { safeCode } from '../worker/log.js';

const PLAN = JSON.parse(readFileSync(new URL('./fixtures/runner/invoice-plan.json', import.meta.url), 'utf8'));
const NOW = 1_767_000_000;
const HEAD1 = '8c27db94e1f0a3b5c6d7e8f90a1b2c3d4e5f6a7b';
const HEAD2 = '3f9a1c2b7d4e6f8091a2b3c4d5e6f708192a3b4c';
const BASE = 'b0278a8d2c4e6f8a0b1c3d5e7f9a2b4c6d8e0f13';
const REQ = 'sha256:' + 'a'.repeat(64);

async function world({ storage = countingStorage(), now = NOW } = {}) {
  const ctl = await makeController();
  const patch = 'sha256:' + await sha256Hex(INVOICE_JS_DIFF);
  const store = new RunnerStore(storage);
  const dispatch = newDispatch({
    runId: newRunId(), requestDigest: REQ, repo: PLAN.repo, pr: PLAN.pr, baseSha: BASE, headSha: HEAD1, patchSha256: patch,
    controllerId: ctl.controllerId, plan: PLAN.plan.map(({ id, criterion_id }) => ({ id, criterion_id })), now: now - 120,
  });
  const current = { repo: PLAN.repo, pr: PLAN.pr, base_sha: BASE, head_sha: HEAD1, patch_sha256: patch, request_digest: REQ };
  const ctx = (over = {}) => ({ now, registry: [ctl.registryEntry()], current, ...over });
  const sign = (over = {}, opts = {}) => ctl.sign(controllerPayload(dispatch, fakeVmRun(INVOICE_JS_DIFF, PLAN.plan), { controllerId: ctl.controllerId, issuedAt: now - 30, ...opts, over }));
  return { ctl, storage, store, dispatch, current, ctx, sign };
}
const runnerEntries = (storage) => [...storage.map.keys()].filter((k) => k.startsWith(RUNNER_PREFIX)).sort();
const rejects = (r, code) => { assert.equal(r.ok, false, `expected ${code}, got ok`); assert.equal(r.code, code, r.problem); };
const storageFailed = (e) => e && e.code === 'storage_failed' && e.status === 503;

describe('dispatch and consumed-run records', () => {
  test('a dispatch is stored under its own key with exactly the fields Cadence computed', async () => {
    const w = await world();
    await w.store.putDispatch(w.dispatch);
    assert.deepEqual(runnerEntries(w.storage), [runnerKeys.dispatch(w.dispatch.run_id)]);
    assert.deepEqual(w.storage.map.get(runnerKeys.dispatch(w.dispatch.run_id)), w.dispatch);
  });

  test('an accepted result consumes the run in ONE transaction: consumed record written, dispatch removed', async () => {
    const w = await world();
    await w.store.putDispatch(w.dispatch);
    w.storage.resetLog();
    const r = await w.store.verify(await w.sign(), w.ctx());
    assert.equal(r.ok, true, r.problem);
    assert.equal(r.committed, true);
    assert.equal(w.storage.log.txns, 1);
    assert.deepEqual(runnerEntries(w.storage), [runnerKeys.consumed(w.dispatch.run_id)]);
    assert.deepEqual(w.storage.map.get(runnerKeys.consumed(w.dispatch.run_id)), {
      run_id: w.dispatch.run_id, disposition: 'accepted', code: null, fields: [], at: NOW, retain_until: w.dispatch.expires_at + LIMITS.skewSec,
    });
  });

  test('a genuine but rejected result is consumed with minimal metadata only (no SHAs, digests, checks or details)', async () => {
    const w = await world();
    await w.store.putDispatch(w.dispatch);
    const r = await w.store.verify(await w.sign(), w.ctx({ current: { ...w.current, head_sha: HEAD2 } }));
    rejects(r, 'runner_binding_mismatch');
    assert.equal(r.committed, true);
    const rec = w.storage.map.get(runnerKeys.consumed(w.dispatch.run_id));
    assert.deepEqual(Object.keys(rec).sort(), ['at', 'code', 'disposition', 'fields', 'retain_until', 'run_id']);
    assert.deepEqual([rec.disposition, rec.code, rec.fields], ['rejected', 'runner_binding_mismatch', ['head_sha']]);
    assert.doesNotMatch(w.storage.snapshot(), new RegExp(`${HEAD1}|${HEAD2}|sha256:|chk_|returned`));
  });

  test('a forged result writes nothing and the run can still be attested', async () => {
    const w = await world();
    await w.store.putDispatch(w.dispatch);
    const impostor = await makeController({ controllerId: w.ctl.controllerId, kid: w.ctl.kid });
    const forged = await impostor.sign(controllerPayload(w.dispatch, fakeVmRun(INVOICE_JS_DIFF, PLAN.plan), { controllerId: w.ctl.controllerId, issuedAt: NOW - 30 }));
    const before = w.storage.snapshot();
    rejects(await w.store.verify(forged, w.ctx()), 'runner_bad_signature');
    assert.equal(w.storage.snapshot(), before);
    assert.equal((await w.store.verify(await w.sign(), w.ctx())).ok, true);
  });

  test('a run ID is dispatched once: a second dispatch, or one for an already consumed run, is refused', async () => {
    const w = await world();
    await w.store.putDispatch(w.dispatch);
    await assert.rejects(w.store.putDispatch({ ...w.dispatch, head_sha: HEAD2 }), (e) => e.code === 'runner_replay');
    assert.equal(w.storage.map.get(runnerKeys.dispatch(w.dispatch.run_id)).head_sha, HEAD1);
    await w.store.verify(await w.sign(), w.ctx());
    await assert.rejects(w.store.putDispatch(w.dispatch), (e) => e.code === 'runner_replay');
    assert.deepEqual(runnerEntries(w.storage), [runnerKeys.consumed(w.dispatch.run_id)]);
  });

  test('a dispatch that is not a well-formed Cadence record is refused before storage', async () => {
    const w = await world();
    for (const bad of [{ ...w.dispatch, run_id: 'nope' }, { ...w.dispatch, plan: 'x' }, { ...w.dispatch, expires_at: undefined }, null]) {
      await assert.rejects(w.store.putDispatch(bad), (e) => e.code === 'runner_malformed');
    }
    assert.deepEqual(runnerEntries(w.storage), []);
  });
});

describe('replay across reload', () => {
  test('the same accepted attestation offered to a NEW store over the same storage is a replay; nothing changes', async () => {
    const w = await world();
    await w.store.putDispatch(w.dispatch);
    const raw = await w.sign();
    assert.equal((await w.store.verify(raw, w.ctx())).ok, true);
    const before = w.storage.snapshot();
    const reloaded = new RunnerStore(w.storage);
    const r = await reloaded.verify(raw, w.ctx());
    rejects(r, 'runner_replay');
    assert.equal(r.committed, false);
    assert.equal(w.storage.snapshot(), before);
  });

  test('a better result after a rejected one, after reload, is still a replay', async () => {
    const w = await world();
    await w.store.putDispatch(w.dispatch);
    rejects(await w.store.verify(await w.sign({ head_sha: 'f'.repeat(40) }), w.ctx()), 'runner_binding_mismatch');
    const passed = fakeVmRun(INVOICE_JS_DIFF, PLAN.plan).map((c) => ({ ...c, status: 'passed', exit_code: 0 }));
    rejects(await new RunnerStore(w.storage).verify(await w.sign({ checks: passed }, { issuedAt: NOW - 10 }), w.ctx()), 'runner_replay');
  });

  test('a result verified before another one was committed cannot commit second (commit re-checks inside the transaction)', async () => {
    const w = await world();
    await w.store.putDispatch(w.dispatch);
    const a = new RunnerStore(w.storage);
    const b = new RunnerStore(w.storage);
    const ra = await a.check(await w.sign(), w.ctx());
    const rb = await b.check(await w.sign({}, { issuedAt: NOW - 20 }), w.ctx());
    assert.equal(ra.ok && rb.ok, true, 'both verified against the same snapshot');
    assert.deepEqual(await a.commit(ra, NOW), { ok: true, code: null });
    assert.deepEqual(await b.commit(rb, NOW), { ok: false, code: 'runner_replay' });
    assert.equal(w.storage.map.get(runnerKeys.consumed(w.dispatch.run_id)).at, NOW);
  });
});

describe('workspace reset deletes every dispatch and consumed record; nothing is revived', () => {
  test('reset removes dispatch and consumed records (beyond one 128-key chunk) and leaves other workspace keys alone', async () => {
    const w = await world();
    await w.storage.put('meta:schema_version', 2);
    await w.storage.put('gh_auth', { fake: true });
    await w.store.putDispatch(w.dispatch);
    await w.store.verify(await w.sign(), w.ctx());
    for (let i = 0; i < 300; i++) await w.store.putDispatch(newDispatch({ ...w.dispatch, runId: newRunId(), requestDigest: REQ, baseSha: BASE, headSha: HEAD1, patchSha256: w.current.patch_sha256, controllerId: w.ctl.controllerId, now: NOW }));
    assert.equal(runnerEntries(w.storage).length, 301);
    const out = await w.store.reset();
    assert.equal(out.deleted, 301);
    assert.deepEqual(runnerEntries(w.storage), []);
    assert.equal(w.storage.map.get('meta:schema_version'), 2);
    assert.deepEqual(w.storage.map.get('gh_auth'), { fake: true });
  });

  test('after reset an old attestation is for an unknown run, and a fresh store over the same storage sees nothing', async () => {
    const w = await world();
    await w.store.putDispatch(w.dispatch);
    const raw = await w.sign();
    await w.store.reset();
    const r = await new RunnerStore(w.storage).verify(raw, w.ctx());
    rejects(r, 'runner_run_unknown');
    assert.equal(r.committed, false);
    assert.deepEqual(runnerEntries(w.storage), []);
  });

  test('a result verified before the reset cannot commit after it (no consumed record is revived)', async () => {
    const w = await world();
    await w.store.putDispatch(w.dispatch);
    const r = await w.store.check(await w.sign(), w.ctx());
    assert.equal(r.ok, true, r.problem);
    await w.store.reset();
    assert.deepEqual(await w.store.commit(r, NOW), { ok: false, code: 'runner_run_unknown' });
    assert.deepEqual(runnerEntries(w.storage), []);
  });

  test('a consumed run that was reset is not revived by a replay of its attestation', async () => {
    const w = await world();
    await w.store.putDispatch(w.dispatch);
    const raw = await w.sign();
    await w.store.verify(raw, w.ctx());
    await w.store.reset();
    rejects(await w.store.verify(raw, w.ctx()), 'runner_run_unknown');
    assert.deepEqual(runnerEntries(w.storage), []);
  });
});

describe('retention and expiry', () => {
  test('prune drops a dispatch only after its window (plus skew) has closed', async () => {
    const w = await world();
    await w.store.putDispatch(w.dispatch);
    assert.deepEqual(await w.store.prune(w.dispatch.expires_at + LIMITS.skewSec), { dispatches: 0, consumed: 0, next_at: w.dispatch.expires_at + LIMITS.skewSec + 1 });
    assert.equal(runnerEntries(w.storage).length, 1);
    assert.deepEqual(await w.store.prune(w.dispatch.expires_at + LIMITS.skewSec + 1), { dispatches: 1, consumed: 0, next_at: null });
    assert.deepEqual(runnerEntries(w.storage), []);
  });

  test('a consumed record is kept until retain_until, so a replay inside the window is a replay', async () => {
    const w = await world();
    await w.store.putDispatch(w.dispatch);
    const raw = await w.sign();
    await w.store.verify(raw, w.ctx());
    const until = w.dispatch.expires_at + LIMITS.skewSec;
    assert.deepEqual(await w.store.prune(until), { dispatches: 0, consumed: 0, next_at: until + 1 });
    rejects(await w.store.verify(raw, w.ctx()), 'runner_replay');
    assert.deepEqual(await w.store.prune(until + 1), { dispatches: 0, consumed: 1, next_at: null });
    assert.deepEqual(runnerEntries(w.storage), []);
  });

  test('after both records expire an old attestation is still rejected (unknown run), and nothing is written', async () => {
    const w = await world();
    await w.store.putDispatch(w.dispatch);
    const raw = await w.sign();
    await w.store.verify(raw, w.ctx());
    const late = w.dispatch.expires_at + LIMITS.skewSec + 1;
    await w.store.prune(late);
    const r = await w.store.verify(raw, w.ctx({ now: late }));
    assert.equal(r.ok, false);
    assert.ok(['runner_run_unknown', 'runner_stale'].includes(r.code), r.code);
    assert.deepEqual(runnerEntries(w.storage), []);
  });

  test('an expired, never-answered dispatch cannot be consumed late', async () => {
    const w = await world();
    await w.store.putDispatch(w.dispatch);
    const late = w.dispatch.expires_at + 1;
    const r = await w.store.verify(await w.sign({}, { issuedAt: late - 30 }), w.ctx({ now: late }));
    rejects(r, 'runner_stale');
    assert.equal(r.committed, true, 'a genuine late result is terminal for the run');
    assert.equal(w.storage.map.get(runnerKeys.consumed(w.dispatch.run_id)).code, 'runner_stale');
  });

  test('prune leaves unrelated keys alone', async () => {
    const w = await world();
    await w.storage.put('meta:ev_seq', 7);
    await w.store.prune(4_000_000_000);
    assert.equal(w.storage.map.get('meta:ev_seq'), 7);
  });
});

describe('storage errors fail closed and leave nothing half-written', () => {
  test('a read failure while loading the run is storage_failed, not a pass, and writes nothing', async () => {
    const w = await world();
    await w.store.putDispatch(w.dispatch);
    const before = w.storage.snapshot();
    w.storage.setFailOn((op, key) => op === 'get' && key.startsWith(RUNNER_PREFIX));
    await assert.rejects(w.store.verify(await w.sign(), w.ctx()), storageFailed);
    w.storage.setFailOn(null);
    assert.equal(w.storage.snapshot(), before);
  });

  test('a write failure during commit leaves the dispatch in place and no consumed record', async () => {
    const w = await world();
    await w.store.putDispatch(w.dispatch);
    const raw = await w.sign();
    w.storage.setFailOn((op, key) => op === 'put' && key.startsWith(runnerKeys.consumed('')));
    await assert.rejects(w.store.verify(raw, w.ctx()), storageFailed);
    w.storage.setFailOn(null);
    assert.deepEqual(runnerEntries(w.storage), [runnerKeys.dispatch(w.dispatch.run_id)]);
  });

  test('a delete failure during commit rolls back the consumed record too', async () => {
    const w = await world();
    await w.store.putDispatch(w.dispatch);
    w.storage.setFailOn((op, key) => op === 'delete' && key.startsWith(runnerKeys.dispatch('')));
    await assert.rejects(w.store.verify(await w.sign(), w.ctx()), storageFailed);
    w.storage.setFailOn(null);
    assert.deepEqual(runnerEntries(w.storage), [runnerKeys.dispatch(w.dispatch.run_id)]);
  });

  test('a failure during reset deletes nothing (all or nothing)', async () => {
    const w = await world();
    for (let i = 0; i < 200; i++) await w.store.putDispatch(newDispatch({ ...w.dispatch, runId: newRunId(), requestDigest: REQ, baseSha: BASE, headSha: HEAD1, patchSha256: w.current.patch_sha256, controllerId: w.ctl.controllerId, now: NOW }));
    const before = w.storage.snapshot();
    let n = 0;
    w.storage.setFailOn((op) => op === 'delete' && ++n > 150);
    await assert.rejects(w.store.reset(), storageFailed);
    w.storage.setFailOn(null);
    assert.equal(w.storage.snapshot(), before);
  });

  test('a list failure during reset or prune is storage_failed', async () => {
    const w = await world();
    await w.store.putDispatch(w.dispatch);
    w.storage.setFailOn((op) => op === 'list');
    await assert.rejects(w.store.reset(), storageFailed);
    await assert.rejects(w.store.prune(NOW), storageFailed);
    w.storage.setFailOn(null);
    assert.equal(runnerEntries(w.storage).length, 1);
  });

  test('a write failure on dispatch stores nothing', async () => {
    const w = await world();
    w.storage.setFailOn((op) => op === 'put');
    await assert.rejects(w.store.putDispatch(w.dispatch), storageFailed);
    w.storage.setFailOn(null);
    assert.deepEqual(runnerEntries(w.storage), []);
  });

  test('storage_failed is in the closed log set', () => {
    assert.equal(safeCode('storage_failed'), 'storage_failed');
  });
});

describe('not wired beyond cleanup (11439; 11460 allows reset and prune only, see runner-cleanup.test.js)', () => {
  test('no worker module outside worker/runner/ imports the runner store, except worker/index.js for reset and prune', () => {
    const dir = new URL('../worker/', import.meta.url);
    for (const f of readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith('.js') && !f.startsWith('runner') && f !== 'index.js')) {
      assert.doesNotMatch(readFileSync(new URL(f, dir), 'utf8'), /runner\/store|RunnerStore/, f);
    }
  });
  test('the runner key prefix does not collide with the workspace record store keys', async () => {
    const { KEYS } = await import('../worker/store.js');
    for (const v of Object.values(KEYS)) {
      const k = typeof v === 'function' ? v('x') : v;
      assert.equal(k.startsWith(RUNNER_PREFIX), false, k);
    }
  });
});
