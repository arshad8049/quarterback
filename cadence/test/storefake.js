// KAN-142 ruling D: an in-memory Durable Object storage fake with the KV API subset the record store uses
// (get, put, delete, list {prefix, start, startAfter, limit, reverse}, transaction, deleteAll, alarms).
// It counts every key it touches and can fail a chosen operation, so tests can assert that a load reads
// no diffs, that a save writes only dirty keys, and that a failed transaction leaves nothing behind.
// transaction(fn) stages writes and applies them only when fn resolves (like the SQLite-backed DO).
export function countingStorage({ delay = 0, failOn = null } = {}) {
  const map = new Map();
  const log = { gets: [], puts: [], deletes: [], lists: [], txns: 0, txnsActive: 0, maxTxnsActive: 0 };
  const wait = () => (delay ? new Promise(r => setTimeout(r, delay)) : Promise.resolve());
  const clone = v => structuredClone(v);
  const state = { failOn };
  const check = (op, key) => { if (state.failOn && state.failOn(op, key)) throw new Error(`injected ${op} failure on ${key}`); };

  function view(base, staged) {
    // staged: Map key -> {v} (put) or {del:true}
    const has = k => (staged && staged.has(k) ? !staged.get(k).del : base.has(k));
    const val = k => (staged && staged.has(k) ? staged.get(k).v : base.get(k));
    return {
      async get(k) {
        await wait();
        if (Array.isArray(k)) { const m = new Map(); for (const x of k) { log.gets.push(x); if (has(x)) m.set(x, clone(val(x))); } return m; }
        log.gets.push(k);
        check('get', k);
        return has(k) ? clone(val(k)) : undefined;
      },
      async put(k, v) {
        await wait();
        const entries = typeof k === 'object' ? Object.entries(k) : [[k, v]];
        if (entries.length > 128) throw new Error('put: at most 128 keys');
        for (const [kk] of entries) check('put', kk);
        for (const [kk, vv] of entries) {
          log.puts.push(kk);
          if (staged) staged.set(kk, { v: clone(vv) }); else base.set(kk, clone(vv));
        }
      },
      async delete(k) {
        await wait();
        const keys = Array.isArray(k) ? k : [k];
        if (keys.length > 128) throw new Error('delete: at most 128 keys');
        for (const kk of keys) check('delete', kk);
        let n = 0;
        for (const kk of keys) { log.deletes.push(kk); if (has(kk)) n++; if (staged) staged.set(kk, { del: true }); else base.delete(kk); }
        return Array.isArray(k) ? n : n === 1;
      },
      async list({ prefix = '', start, startAfter, limit, reverse = false } = {}) {
        await wait();
        log.lists.push(prefix);
        check('list', prefix);
        const keys = new Set([...base.keys()]);
        if (staged) for (const [kk, e] of staged) { if (e.del) keys.delete(kk); else keys.add(kk); }
        let all = [...keys].filter(kk => kk.startsWith(prefix)).sort();
        if (reverse) all.reverse();
        if (start !== undefined) all = all.filter(kk => (reverse ? kk <= start : kk >= start));
        if (startAfter !== undefined) all = all.filter(kk => (reverse ? kk < startAfter : kk > startAfter));
        if (limit !== undefined) all = all.slice(0, limit);
        return new Map(all.map(kk => [kk, clone(val(kk))]));
      },
    };
  }

  const root = view(map, null);
  const storage = {
    ...root,
    map, log,
    alarm: null,
    async transaction(fn) {
      log.txns++;
      log.txnsActive++;
      log.maxTxnsActive = Math.max(log.maxTxnsActive, log.txnsActive);
      const staged = new Map();
      try {
        const out = await fn(view(map, staged));
        for (const [k, e] of staged) { if (e.del) map.delete(k); else map.set(k, e.v); }
        return out;
      } finally { log.txnsActive--; }
    },
    async deleteAll() { map.clear(); storage.alarm = null; },
    async getAlarm() { return storage.alarm; },
    async setAlarm(t) { storage.alarm = typeof t === 'number' ? t : t.getTime(); },
    async deleteAlarm() { storage.alarm = null; },
    setFailOn(fn) { state.failOn = fn; },
    resetLog() { for (const k of ['gets', 'puts', 'deletes', 'lists']) log[k] = []; log.txns = 0; },
    snapshot() { return JSON.stringify([...map].sort(([a], [b]) => (a < b ? -1 : 1))); },
  };
  return storage;
}

export const fakeDoCtx = opts => ({ storage: countingStorage(opts) });

// Everything a workspace DO stores, as one string (for "nothing was touched" and "nothing leaked" checks).
export const storedText = map => JSON.stringify([...map].sort(([a], [b]) => (a < b ? -1 : 1)));
// The workspace state as the record store would load it from this storage (no diffs).
export async function storedState(storage) {
  const { WorkspaceStore } = await import('../worker/store.js');
  return new WorkspaceStore(storage).load('ws_test', '2026-12-23T00:00:00.000Z');
}
