// KAN-152 D3 slice 2 (senior 11439: isolated fake storage/reset tests only, no wiring, no VM spend).
// Durable-Object-side storage for the trusted runner: the dispatch records Cadence issues and the consumed-run records
// that make a run single-use (Q2), with retention and workspace-reset cleanup. Design: cadence/docs/TRUSTED-RUNNER.md.
// Wiring (senior 11460, cleanup only): worker/index.js calls resetIn() inside the workspace reset's storage transaction
// and prune() from the workspace Durable Object alarm. Nothing dispatches, ingests or verifies through a route, and no UI
// uses it (test/runner-cleanup.test.js and test/runner-store.test.js enforce it).
//
// Keys (one workspace = one Durable Object, so no workspace ID is needed in the key):
//   runner:dispatch:<run_id>  the record from newDispatch, until consumed or pruned after its window
//   runner:consumed:<run_id>  {run_id, disposition, code, fields, at, retain_until}: minimal metadata only (Q3)
// Every write that changes a run's state happens in one storage transaction, so a run is never consumed without its
// disposition, and a failed write leaves nothing half-done. Storage failures fail closed as storage_failed.
import { verifyAttestation, dispositionRecord, LIMITS } from './attest.js';
import { StoreError } from '../store.js';

export const RUNNER_PREFIX = 'runner:';
export const runnerKeys = Object.freeze({
  dispatch: (id) => RUNNER_PREFIX + 'dispatch:' + id,
  consumed: (id) => RUNNER_PREFIX + 'consumed:' + id,
});
const PAGE = 512; // keys per storage.list call
const CHUNK = 128; // keys per storage.delete call (DO limit)
const RUN_ID = /^run_[a-z2-7]{26}$/;
const DISPATCH_KEYS = ['run_id', 'request_digest', 'repo', 'pr', 'base_sha', 'head_sha', 'patch_sha256', 'controller_id', 'plan', 'dispatched_at', 'expires_at'];

const storageFailed = () => new StoreError(503, 'storage_failed', 'Runner storage failed; nothing was changed. Try again.');
const runnerError = (status, code, message) => new StoreError(status, code, message);
const isInt = (v) => Number.isSafeInteger(v) && v >= 0;

function dispatchOk(d) {
  if (d === null || typeof d !== 'object' || Array.isArray(d)) return false;
  const keys = Object.keys(d);
  if (keys.length !== DISPATCH_KEYS.length || !DISPATCH_KEYS.every((k) => keys.includes(k))) return false;
  if (typeof d.run_id !== 'string' || !RUN_ID.test(d.run_id)) return false;
  if (!isInt(d.dispatched_at) || !isInt(d.expires_at) || d.expires_at <= d.dispatched_at) return false;
  if (!Array.isArray(d.plan) || !d.plan.every((c) => c && typeof c.id === 'string' && (c.criterion_id === null || typeof c.criterion_id === 'string'))) return false;
  if (new Set(d.plan.map((c) => c.id)).size !== d.plan.length) return false;
  return true;
}

// The run ID is read from the (still unverified) payload only to choose which records to load; verifyAttestation then
// checks everything, and a run ID that names nothing simply finds no dispatch.
function peekRunId(raw) {
  try {
    if (typeof raw !== 'string' || raw.length > LIMITS.maxBytes) return null;
    const env = JSON.parse(raw);
    if (!env || typeof env.payload !== 'string') return null;
    const b64 = env.payload.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(b64 + '==='.slice((b64.length + 3) % 4));
    const p = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
    return p && typeof p.run_id === 'string' && RUN_ID.test(p.run_id) ? p.run_id : null;
  } catch { return null; }
}

export class RunnerStore {
  constructor(storage) { this.storage = storage; this.lock = Promise.resolve(); }

  // One state change at a time per Durable Object instance: a commit, dispatch, prune or reset never interleaves with
  // another, so a reset racing a commit either deletes the consumed record or makes the commit find no dispatch.
  exclusive(fn) {
    const p = this.lock.then(() => fn());
    this.lock = p.catch(() => {});
    return p;
  }

  async txn(fn) {
    const s = this.storage;
    return typeof s.transaction === 'function' ? s.transaction((t) => fn(t)) : fn(s); // a Durable Object always has transaction()
  }

  // Store what Cadence dispatched. A run ID is dispatched once: an existing dispatch or consumed record refuses it.
  async putDispatch(d) {
    if (!dispatchOk(d)) throw runnerError(400, 'runner_malformed', 'The dispatch record is not a well-formed Cadence dispatch.');
    let out;
    try {
      out = await this.exclusive(() => this.txn(async (t) => {
        if ((await t.get(runnerKeys.consumed(d.run_id))) !== undefined || (await t.get(runnerKeys.dispatch(d.run_id))) !== undefined) return 'exists';
        await t.put(runnerKeys.dispatch(d.run_id), d);
        return 'ok';
      }));
    } catch { throw storageFailed(); }
    if (out === 'exists') throw runnerError(409, 'runner_replay', 'This run ID was already dispatched; a run is dispatched once.');
  }

  // Verify against the stored records without writing anything.
  async check(raw, ctx) {
    const runId = peekRunId(raw);
    let dispatch = null;
    let consumed = false;
    if (runId) {
      try {
        dispatch = (await this.storage.get(runnerKeys.dispatch(runId))) ?? null;
        consumed = (await this.storage.get(runnerKeys.consumed(runId))) !== undefined;
      } catch { throw storageFailed(); }
    }
    return verifyAttestation(raw, {
      ...ctx,
      dispatchFor: (id) => (id === runId ? dispatch : null),
      replay: { has: (id) => id === runId && consumed },
    });
  }

  // Consume a run with its disposition, atomically. Re-checks inside the transaction: a run consumed meanwhile is a
  // replay, and a run whose dispatch is gone (reset or pruned) is unknown, so nothing is revived.
  async commit(result, now) {
    if (!result || typeof result.consume !== 'string') return { ok: false, code: null };
    const id = result.consume;
    try {
      return await this.exclusive(() => this.txn(async (t) => {
        if ((await t.get(runnerKeys.consumed(id))) !== undefined) return { ok: false, code: 'runner_replay' };
        const d = await t.get(runnerKeys.dispatch(id));
        if (d === undefined) return { ok: false, code: 'runner_run_unknown' };
        await t.put(runnerKeys.consumed(id), { ...dispositionRecord(result, now), retain_until: d.expires_at + LIMITS.skewSec });
        await t.delete(runnerKeys.dispatch(id));
        return { ok: true, code: null };
      }));
    } catch { throw storageFailed(); }
  }

  // check + commit. The returned result says whether the run was consumed (committed).
  async verify(raw, ctx) {
    const r = await this.check(raw, ctx);
    if (typeof r.consume !== 'string') return { ...r, committed: false };
    const c = await this.commit(r, ctx.now);
    if (!c.ok) {
      const problem = c.code === 'runner_replay' ? 'This run ID already had a result; a run is attested once.' : 'Cadence no longer holds a dispatch for this run ID.';
      return { ok: false, code: c.code, problem, consume: null, committed: false };
    }
    return { ...r, committed: true };
  }

  async keysIn(t, prefix) {
    const out = new Map();
    let after;
    for (;;) {
      const page = await t.list(after === undefined ? { prefix, limit: PAGE } : { prefix, startAfter: after, limit: PAGE });
      for (const [k, v] of page) out.set(k, v);
      if (page.size < PAGE) return out;
      after = [...page.keys()].pop();
    }
  }

  async deleteAll(t, keys) {
    for (let i = 0; i < keys.length; i += CHUNK) await t.delete(keys.slice(i, i + CHUNK));
  }

  // Retention: a dispatch goes once its window (plus skew) has closed; a consumed record once retain_until has passed
  // (it outlives its dispatch window, so a replay inside the window stays a replay and later finds no dispatch).
  // `now` and every stored time are SECONDS. next_at is the first second at which a surviving record can be pruned
  // (null when none survives), so the caller arms an alarm only when there is something to prune.
  async prune(now) {
    try {
      return await this.exclusive(() => this.txn(async (t) => {
        let next = null;
        const due = (at) => { if (at < now) return true; if (next === null || at + 1 < next) next = at + 1; return false; };
        const ds = [...await this.keysIn(t, RUNNER_PREFIX + 'dispatch:')].filter(([, d]) => !(d && isInt(d.expires_at)) || due(d.expires_at + LIMITS.skewSec)).map(([k]) => k);
        const cs = [...await this.keysIn(t, RUNNER_PREFIX + 'consumed:')].filter(([, c]) => !(c && isInt(c.retain_until)) || due(c.retain_until)).map(([k]) => k);
        await this.deleteAll(t, [...ds, ...cs]);
        return { dispatches: ds.length, consumed: cs.length, next_at: next };
      }));
    } catch { throw storageFailed(); }
  }

  // Workspace reset: every dispatch and consumed record goes, all or nothing. Other workspace keys are not touched.
  async reset() {
    try {
      return await this.exclusive(() => this.txn((t) => this.resetIn(t)));
    } catch { throw storageFailed(); }
  }

  // The same deletion inside a transaction the caller owns (the workspace reset, 11460), so the runner records and the
  // workspace records are cleared together or not at all. Errors propagate and roll the caller's transaction back.
  async resetIn(t) {
    const keys = [...(await this.keysIn(t, RUNNER_PREFIX)).keys()];
    await this.deleteAll(t, keys);
    return { deleted: keys.length };
  }
}
