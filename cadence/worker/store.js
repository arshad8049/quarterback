// Quarterback Cadence — workspace record store (KAN-142, senior ruling D, KAN-131 comment 11175):
// "Before production beta use bounded records in the existing SQLite-backed Durable Object, with paginated
// reads and lazy diff loading. ... Avoid loading every diff or rewriting the whole workspace on every save."
//
// Storage format 2, one key per record in the workspace DO's storage (the KV API, which a SQLite-backed DO
// keeps in its SQLite database; it is the same API on the fakes, so every path is unit-tested):
//   meta:schema_version   2
//   m:<field>             each other top-level state field (workspace, repos, usage, github, fixture_heads, ...)
//   req:<id> rev:<id> job:<id>   one request / review / job record each
//   meta:order:<coll>     the ids of a collection in display order (newest first for requests and reviews)
//   ev:<12-digit seq>     one activity event each (cap 200, oldest dropped), meta:ev_seq = last sequence number
//   diff:<review id>      the review's diff text (unchanged from format 1), loaded only when a route needs it
//   state                 a small compatibility stub for the previous Worker version (see "Rollback" in CONTRACT.md)
//   legacy_state_v1       the format-1 blob as it was before migration (kept until a later cleanup)
//   rollback_state_v1:<t> what an older Worker wrote while rolled back (parked on roll-forward, never merged)
// Keys of other modules (gh_auth, guest_expires_at, ledger, index keys) are not touched.
//
// The domain keeps working on a plain state object. Loading reads every request/review/job record and the
// events (paged list calls, small bounded records) but no diff. Saving compares each record with what was last
// stored (JSON) and writes only changed records, the order index of a collection whose membership or order
// changed, new events, deletions and new diffs — all in one storage transaction. A failed save throws
// StoreError 503 storage_failed with nothing stored; the caller discards its in-memory state and reloads.
import { newState } from './domain.js';

export const STORAGE_SCHEMA_VERSION = 2;
export const LIMITS = Object.freeze({
  requests: 2000, reviews: 5000, repos: 500, // max records per workspace
  recordBytes: 1_500_000, // one stored record (JSON), under the 2 MB per-value limit of the DO
  diffBytes: 1_500_000, // one stored diff (the domain already refuses diffs over 1 MiB)
});
const COLLECTIONS = { requests: 'req:', reviews: 'rev:', jobs: 'job:' };
const ALWAYS = new Set(['requests', 'reviews']); // present in every state (newState)
// purge_retained: a one-shot request from POST /api/workspace/reset (KAN-149) to delete retained copies; never stored.
const SKIP = new Set(['diffs', 'events', 'purge_retained', ...Object.keys(COLLECTIONS)]);
const LABEL = { requests: 'requests', reviews: 'reviews', repos: 'repositories' };
const PAGE = 512; // keys per storage.list call
const CHUNK = 128; // keys per storage.put / delete call (DO limit)
const KEEP_DIFFS = 4; // stored diffs kept in memory after a request (most recently used)

export const KEYS = Object.freeze({
  schema: 'meta:schema_version',
  evSeq: 'meta:ev_seq',
  order: c => 'meta:order:' + c,
  field: f => 'm:' + f,
  diff: id => 'diff:' + id,
  event: n => 'ev:' + String(n).padStart(12, '0'),
  compat: 'state',
  legacy: 'legacy_state_v1',
  rollbackPrefix: 'rollback_state_v1:',
});

export class StoreError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const saveFailed = () => new StoreError(503, 'storage_failed', 'Saving to workspace storage failed; nothing was changed. Try again.');
const loadFailed = () => new StoreError(503, 'storage_failed', 'Reading workspace storage failed. Try again.');
const mb = n => (n / 1e6).toLocaleString('en-US', { maximumFractionDigits: 1 });
const enc = new TextEncoder();
const tooBig = (s, limit) => s.length > limit || (s.length * 3 > limit && enc.encode(s).length > limit);
const recordTooLarge = (what, limit) => new StoreError(413, 'record_too_large', `This ${what} is too large to store (over ${mb(limit)} MB once saved). Shorten it or start a new one.`);

// Format-1 readers (the previous Worker) load "state" and find this: an empty, labelled workspace.
export const STUB_NAME = 'Workspace (newer storage format)';
const STUB_DETAIL = 'This workspace is stored in storage format 2, which this older version cannot read. Roll forward to the current version to see it; nothing was deleted.';
export function compatStub(state) {
  const w = state.workspace || {};
  return {
    schema_version: 1, storage_v2: true,
    workspace: { schema_version: 1, id: w.id ?? null, name: STUB_NAME, created_at: w.created_at ?? null },
    repos: [], requests: [], reviews: [],
    events: [{ at: w.created_at ?? null, type: 'storage.v2', ref: w.id ?? null, detail: STUB_DETAIL }],
  };
}

export class WorkspaceStore {
  constructor(storage, { limits = {}, now = () => new Date().toISOString() } = {}) {
    this.storage = storage;
    this.limits = { ...LIMITS, ...limits };
    this.now = now;
    this.reset();
  }

  // Forget everything known about stored data (after a failed save or a deleteAll()).
  reset() {
    this.saved = null; // null: nothing stored yet (new workspace) or not loaded
    this.evSeqOf = new WeakMap(); // event object -> its stored sequence number
    this.recentDiffs = [];
  }

  async listAll(prefix) {
    const out = new Map();
    let after;
    for (;;) {
      const page = await this.storage.list(after === undefined ? { prefix, limit: PAGE } : { prefix, startAfter: after, limit: PAGE });
      const bound = after;
      let added = 0;
      for (const [k, v] of page) {
        if ((bound !== undefined && k <= bound) || out.has(k)) continue; // tolerate stores that ignore limit/startAfter
        out.set(k, v);
        added++;
        if (after === undefined || k > after) after = k;
      }
      if (!added || page.size < PAGE) return out;
    }
  }

  async load(wsId, createdAt) {
    this.reset();
    try {
      const schema = await this.storage.get(KEYS.schema);
      if (schema === undefined) {
        const legacy = await this.storage.get(KEYS.compat);
        if (legacy && typeof legacy === 'object' && !legacy.storage_v2 && Array.isArray(legacy.requests)) return await this.migrate(legacy);
        const s = newState(wsId, createdAt);
        s.diffs = {};
        return s;
      }
      if (schema !== STORAGE_SCHEMA_VERSION) throw new StoreError(503, 'storage_unsupported', `This workspace is stored in storage format ${String(schema).slice(0, 10)}, which this version cannot read.`);
      return await this.readV2();
    } catch (e) {
      this.reset();
      if (e instanceof StoreError) throw e;
      throw loadFailed();
    }
  }

  async readV2() {
    const state = {};
    const saved = { fields: new Map(), coll: {}, order: {}, events: new Set(), evSeq: 0, stub: true };
    for (const [k, v] of await this.listAll('m:')) { const f = k.slice(2); state[f] = v; saved.fields.set(f, JSON.stringify(v)); }
    for (const [c, prefix] of Object.entries(COLLECTIONS)) {
      const recs = await this.listAll(prefix);
      const order = await this.storage.get(KEYS.order(c));
      saved.coll[c] = new Map();
      if (order === undefined && !recs.size && !ALWAYS.has(c)) continue;
      const byId = new Map([...recs].map(([k, v]) => [k.slice(prefix.length), v]));
      const arr = [];
      for (const id of Array.isArray(order) ? order : []) if (byId.has(id)) { arr.push(byId.get(id)); byId.delete(id); }
      arr.push(...byId.values()); // records missing from the index (should not happen) go last
      state[c] = arr;
      for (const r of arr) saved.coll[c].set(r.id, JSON.stringify(r));
      saved.order[c] = order === undefined ? undefined : JSON.stringify(arr.map(r => r.id));
    }
    const evs = [...await this.listAll('ev:')].sort(([a], [b]) => (a < b ? 1 : -1)); // newest first
    state.events = evs.map(([k, v]) => { this.evSeqOf.set(v, Number(k.slice(3))); saved.events.add(k); return v; });
    const top = evs.length ? Number(evs[0][0].slice(3)) : 0;
    saved.evSeq = Math.max(Number(await this.storage.get(KEYS.evSeq)) || 0, top);
    state.diffs = {};
    this.saved = saved;

    // Compatibility stub: missing -> rewrite with the next save; changed -> an older Worker wrote while rolled
    // back: park what it wrote (never merged) and restore the stub now, in one transaction.
    const stub = await this.storage.get(KEYS.compat);
    const want = compatStub(state);
    if (stub === undefined) saved.stub = false;
    else if (JSON.stringify(stub) !== JSON.stringify(want)) {
      const key = KEYS.rollbackPrefix + this.now();
      state.events.unshift({ at: this.now(), type: 'storage.rollback_parked', ref: state.workspace?.id ?? null,
        detail: `An older Worker version wrote to this workspace while it was rolled back; those changes are kept aside under ${key} and are not shown.` });
      saved.stub = false;
      await this.persist(state, { extra: { [key]: stub } });
      console.warn('cadence storage: parked rollback writes', key);
    }
    return state;
  }

  // Format 1 -> 2 in one transaction: every record, the legacy blob under legacy_state_v1, the stub under "state".
  // Diffs are already one key each ("diff:<id>") and stay where they are.
  async migrate(legacy) {
    const { diffs: inline, ...rest } = legacy;
    const state = structuredClone(rest);
    for (const c of ALWAYS) if (!Array.isArray(state[c])) state[c] = [];
    if (!Array.isArray(state.events)) state.events = [];
    state.diffs = inline && typeof inline === 'object' ? { ...inline } : {};
    await this.persist(state, { extra: { [KEYS.legacy]: legacy } });
    for (const id of Object.keys(state.diffs)) delete state.diffs[id]; // stored now; reload lazily
    console.log('cadence storage: migrated workspace to format', STORAGE_SCHEMA_VERSION);
    return state;
  }

  // Loads one review's stored diff into state.diffs (no-op when present, unknown or not stored).
  async loadDiff(state, id) {
    if (!state.diffs || Object.prototype.hasOwnProperty.call(state.diffs, id)) { this.touchDiff(id); return; }
    if (!this.saved || !this.saved.coll.reviews?.has(id)) return;
    let text;
    try { text = await this.storage.get(KEYS.diff(id)); } catch { throw loadFailed(); }
    if (typeof text === 'string' && this.saved?.coll.reviews?.has(id) && !Object.prototype.hasOwnProperty.call(state.diffs, id)) {
      state.diffs[id] = text;
      this.touchDiff(id);
    }
  }
  touchDiff(id) { this.recentDiffs = [...this.recentDiffs.filter(x => x !== id), id].slice(-KEEP_DIFFS); }
  // Drops stored diffs from memory except the most recently used few (unsaved ones stay until saved).
  trimDiffs(state) {
    if (!state || !state.diffs || !this.saved) return;
    for (const id of Object.keys(state.diffs)) if (this.saved.coll.reviews?.has(id) && !this.recentDiffs.includes(id)) delete state.diffs[id];
  }

  // Writes what changed since the last load/save, in one transaction. Throws StoreError (nothing stored).
  // inTxn(t): optional extra work run inside the same transaction (11460: the runner records of a workspace reset).
  async persist(state, { extra = null, inTxn = null } = {}) {
    const L = this.limits;
    const saved = this.saved;
    const puts = new Map();
    const dels = [];
    const next = { fields: new Map(), coll: {}, order: {}, events: new Set(), evSeq: saved ? saved.evSeq : 0, stub: true };

    for (const [f, v] of Object.entries(state)) {
      if (SKIP.has(f) || v === undefined) continue;
      const j = JSON.stringify(v);
      next.fields.set(f, j);
      if (saved && saved.fields.get(f) === j) continue;
      if (tooBig(j, L.recordBytes)) throw recordTooLarge(f === 'github' ? 'GitHub inbox' : 'workspace setting', L.recordBytes);
      puts.set(KEYS.field(f), v);
    }
    if (saved) for (const f of saved.fields.keys()) if (!next.fields.has(f)) dels.push(KEYS.field(f));
    if (Array.isArray(state.repos) && state.repos.length > L.repos && state.repos.length > (saved ? JSON.parse(saved.fields.get('repos') || '[]').length : 0))
      throw limitReached('repos', L.repos);

    for (const [c, prefix] of Object.entries(COLLECTIONS)) {
      const arr = state[c];
      const prev = saved ? saved.coll[c] || new Map() : new Map();
      const cur = new Map();
      if (Array.isArray(arr)) {
        if (L[c] && arr.length > L[c] && arr.length > prev.size) throw limitReached(c, L[c]); // only refuse growth
        for (const rec of arr) {
          const id = rec && rec.id;
          if (typeof id !== 'string' || !id || cur.has(id)) throw new StoreError(500, 'internal', 'Unexpected server error.');
          const j = JSON.stringify(rec);
          cur.set(id, j);
          if (prev.get(id) === j) continue;
          if (tooBig(j, L.recordBytes)) throw recordTooLarge(c === 'requests' ? 'request (with all its versions)' : c.slice(0, -1), L.recordBytes);
          puts.set(prefix + id, rec);
        }
        const ids = [...cur.keys()];
        next.order[c] = JSON.stringify(ids);
        if (!saved || saved.order[c] !== next.order[c]) puts.set(KEYS.order(c), ids);
      } else if (saved && saved.order[c] !== undefined) dels.push(KEYS.order(c));
      for (const id of prev.keys()) if (!cur.has(id)) { dels.push(prefix + id); if (c === 'reviews') dels.push(KEYS.diff(id)); }
      next.coll[c] = cur;
    }

    // New diffs: those of reviews that are new in this save (a review's diff never changes).
    for (const [id, text] of Object.entries(state.diffs || {})) {
      if (typeof text !== 'string' || !next.coll.reviews.has(id) || (saved && saved.coll.reviews?.has(id))) continue;
      if (tooBig(text, L.diffBytes)) throw new StoreError(413, 'diff_too_large', `The diff is larger than ${mb(L.diffBytes)} MB and cannot be stored.`);
      puts.set(KEYS.diff(id), text);
    }

    const evs = Array.isArray(state.events) ? state.events : [];
    const fresh = [];
    let seq = next.evSeq;
    for (let i = evs.length - 1; i >= 0; i--) { // oldest first, so new events get increasing numbers
      const e = evs[i];
      if (!e || typeof e !== 'object') continue;
      let n = this.evSeqOf.get(e);
      if (n === undefined || fresh.some(([x]) => x === e)) { n = ++seq; fresh.push([e, n]); puts.set(KEYS.event(n), e); }
      next.events.add(KEYS.event(n));
    }
    if (saved) for (const k of saved.events) if (!next.events.has(k)) dels.push(k);
    next.evSeq = seq;
    if (!saved || seq !== saved.evSeq) puts.set(KEYS.evSeq, seq);

    // KAN-149: a reset leaves no copy of the user's content behind: the pre-migration format-1 blob and any
    // copies an older Worker wrote while rolled back go too (keys of other modules stay untouched).
    if (state.purge_retained) {
      if ((await this.storage.get(KEYS.legacy)) !== undefined) dels.push(KEYS.legacy);
      for (const k of (await this.listAll(KEYS.rollbackPrefix)).keys()) dels.push(k);
    }
    if (extra) for (const [k, v] of Object.entries(extra)) puts.set(k, v);
    if (!saved) puts.set(KEYS.schema, STORAGE_SCHEMA_VERSION);
    if (!saved || !saved.stub) puts.set(KEYS.compat, compatStub(state));

    if (puts.size || dels.length || inTxn) {
      try { await this.commit(puts, dels, inTxn); } catch { throw saveFailed(); }
    }
    this.saved = next;
    delete state.purge_retained;
    for (const [e, n] of fresh) this.evSeqOf.set(e, n);
    return { puts: [...puts.keys()], deletes: dels };
  }

  async commit(puts, dels, inTxn = null) {
    const entries = [...puts];
    const tx = typeof this.storage.transaction === 'function';
    const run = async s => {
      for (let i = 0; i < entries.length; i += CHUNK) await s.put(Object.fromEntries(entries.slice(i, i + CHUNK)));
      if (tx) { for (let i = 0; i < dels.length; i += CHUNK) await s.delete(dels.slice(i, i + CHUNK)); }
      else for (const k of dels) await s.delete(k);
      if (inTxn) await inTxn(s);
    };
    if (tx) await this.storage.transaction(txn => run(txn));
    else await run(this.storage); // simple test fakes only; a Durable Object always has transaction()
  }
}

function limitReached(c, n) {
  const fix = c === 'reviews' ? ' Delete old reviews or reset the workspace.' : c === 'repos' ? ' Remove a repository first.' : ' Reset the workspace or use another one.';
  return new StoreError(409, 'limit_reached', `This workspace has reached its limit of ${n.toLocaleString('en-US')} ${LABEL[c] || c}.${fix}`);
}
