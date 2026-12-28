// KAN-142 senior ruling D (KAN-131 comment 11175): bounded records in the SQLite-backed workspace Durable Object,
// paginated reads, lazy diff loading. Growth, concurrent edits, failed writes, migration and rollback.
// Storage is the counting fake in storefake.js; no network, no real Durable Object.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Workspace } from '../worker/index.js';
import { WorkspaceStore, STORAGE_SCHEMA_VERSION, KEYS, LIMITS } from '../worker/store.js';
import { harness } from './helpers.js';
import { countingStorage } from './storefake.js';

const WS = 'ws_0011223344556677';
const doReq = (method, path, body) => new Request('https://do' + path, {
  method, headers: { 'x-cadence-workspace': WS, ...(body ? { 'content-type': 'application/json' } : {}) },
  body: body ? JSON.stringify(body) : undefined,
});
function workspace(storage, { limits } = {}) {
  const d = new Workspace({ storage }, { FIXTURES: 'on', CADENCE_ENV: 'dev' });
  if (limits) d.store = new WorkspaceStore(storage, { limits });
  const call = async (method, path, body) => {
    const r = await d.fetch(doReq(method, path, body));
    const ct = r.headers.get('content-type') || '';
    return { status: r.status, json: ct.includes('json') ? await r.json() : null, text: ct.includes('json') ? null : await r.text() };
  };
  return { d, call };
}
// A guest workspace that already has its retention alarm (else the first visit schedules one: ruling E).
function activeGuest(storage) { storage.alarm = Date.now() + 864e5; storage.map.set('guest_expires_at', storage.alarm); return storage; }
const diffReads = log => [...log.gets.filter(k => k.startsWith('diff:')), ...log.lists.filter(p => p.startsWith('diff'))];
const nonDiffKeys = st => [...st.map.keys()].filter(k => !k.startsWith('diff:'));

// Builds n requests (approved, fixture PR linked) with r reviews each through the real domain code.
async function grown(nReq, revPer) {
  const h = harness();
  for (let i = 0; i < nReq; i++) {
    const id = (await h.call('POST', '/api/requests', { title: 'Request ' + i, description: 'd', criteria: ['Tax rounded half-up', 'Tests keep running'], exclusions: [] })).json.request.id;
    await h.call('POST', `/api/requests/${id}/approve`, { version: 1 });
    const link = (await h.call('POST', `/api/requests/${id}/links`, { pr_url: 'fixture:invoice-js#1' })).json.link;
    const first = await h.call('POST', '/api/reviews', { request_id: id, link_id: link.id });
    assert.equal(first.status, 201);
    // KAN-139 11350: a repeat POST returns the same review; further records are stored copies (as older duplicates were).
    for (let j = 1; j < revPer; j++) {
      const copy = { ...structuredClone(first.json.review), id: 'rev_' + h.deps.randomId() };
      h.state.reviews.unshift(copy);
      h.state.diffs[copy.id] = h.state.diffs[first.json.review.id];
    }
  }
  const storage = activeGuest(countingStorage());
  await new WorkspaceStore(storage).persist(h.state); // first save of a new workspace: every record once
  return { h, storage };
}

async function walk(call, path, key, limit) {
  const ids = [];
  let cursor = null;
  let pages = 0;
  do {
    const q = new URLSearchParams();
    if (limit) q.set('limit', String(limit));
    if (cursor) q.set('cursor', cursor);
    const r = await call('GET', path + (q.size ? '?' + q : ''));
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.ok(r.json[key].length <= (limit || 50), 'page is bounded');
    ids.push(...r.json[key].map(x => x.id || `${x.at}|${x.type}`));
    cursor = r.json.next_cursor;
    pages++;
  } while (cursor && pages < 1000);
  return { ids, pages };
}

// ---------------------------------------------------------------- growth
test('growth: 1,000 requests / 2,000 reviews — load reads no diff, lists page, a save writes only dirty keys', async () => {
  const { h, storage } = await grown(1000, 2);
  assert.equal(storage.map.get(KEYS.schema), STORAGE_SCHEMA_VERSION);
  assert.equal(nonDiffKeys(storage).filter(k => k.startsWith('req:')).length, 1000);
  assert.equal(nonDiffKeys(storage).filter(k => k.startsWith('rev:')).length, 2000);
  for (const [k, v] of storage.map) assert.ok(JSON.stringify(v).length < LIMITS.recordBytes, `${k} is a bounded record`);

  storage.resetLog();
  const { call } = workspace(storage);
  const first = await call('GET', '/api/requests');
  assert.equal(first.status, 200);
  assert.equal(first.json.requests.length, 50, 'default page is 50');
  assert.equal(typeof first.json.next_cursor, 'string');
  assert.deepEqual(diffReads(storage.log), [], 'loading the workspace reads no diff');
  assert.equal(storage.log.puts.length, 0, 'a read writes nothing');

  const reqs = await walk(call, '/api/requests', 'requests');
  assert.equal(reqs.pages, 20);
  assert.deepEqual(reqs.ids, h.state.requests.map(q => q.id), 'cursor walk returns every request once, newest first');
  const revs = await walk(call, '/api/reviews', 'reviews', 200);
  assert.equal(revs.pages, 10);
  assert.deepEqual(revs.ids, h.state.reviews.map(r => r.id));
  const evs = await walk(call, '/api/events', 'events', 30);
  assert.equal(evs.ids.length, 200, 'events are capped at 200 and page too');
  assert.deepEqual(diffReads(storage.log), [], 'listing reads no diff');

  // One decision: exactly the review record, the new event (+ the event that fell off the cap) and the event counter.
  const rid = h.state.reviews[1234].id;
  storage.resetLog();
  const put = await call('PUT', `/api/reviews/${rid}/items/C1`, { state: 'supported', note: 'checked by hand' });
  assert.equal(put.status, 200);
  const puts = storage.log.puts.filter(k => k !== 'guest_expires_at').sort(); // the ruling E retention refresh is not a record
  assert.equal(puts.length, 3, puts.join(','));
  assert.deepEqual(puts.filter(k => !k.startsWith('ev:')), [KEYS.evSeq, 'rev:' + rid].sort());
  assert.equal(storage.log.deletes.length, 1, 'only the event pushed past the cap is deleted');
  assert.match(storage.log.deletes[0], /^ev:/);
  assert.equal(storage.log.txns, 1, 'one transaction per save');

  // A new request: its record, the order index of requests, its event.
  storage.resetLog();
  assert.equal((await call('POST', '/api/requests', { title: 'One more', description: '', criteria: ['x'], exclusions: [] })).status, 201);
  assert.deepEqual(storage.log.puts.filter(k => !k.startsWith('ev:') && k !== KEYS.evSeq && k !== 'guest_expires_at').map(k => k.replace(/req_\w+/, 'req_*')).sort(), [KEYS.order('requests'), 'req:req_*'].sort());

  // Diffs load lazily, one at a time, only for routes that need them.
  storage.resetLog();
  const diff = await call('GET', `/api/reviews/${rid}/diff`);
  assert.match(diff.text, /Math\.floor/);
  assert.deepEqual(storage.log.gets.filter(k => k.startsWith('diff:')), ['diff:' + rid]);
  assert.equal((await call('GET', `/api/reviews/${rid}/export.json`)).status, 200);
  assert.equal(storage.log.gets.filter(k => k.startsWith('diff:')).length, 1, 'a loaded diff is cached');
  assert.equal((await call('GET', `/api/reviews/${rid}`)).status, 200);
  assert.equal(storage.log.gets.filter(k => k.startsWith('diff:')).length, 1, 'review detail does not need the diff');
});

test('pagination: limit bounds, bad cursor, cursor of a deleted item, shape stays backward compatible', async () => {
  const { storage } = await grown(3, 1);
  const { call } = workspace(storage);
  const all = await call('GET', '/api/requests?limit=200');
  assert.equal(all.json.requests.length, 3);
  assert.equal(all.json.next_cursor, null, 'last page has next_cursor null');
  for (const bad of ['0', '201', '-1', 'abc', '1.5']) {
    const r = await call('GET', '/api/requests?limit=' + bad);
    assert.equal(r.status, 400, bad);
    assert.equal(r.json.error.code, 'invalid_input');
  }
  const bad = await call('GET', '/api/reviews?cursor=not-a-cursor');
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error.code, 'invalid_cursor');
  const p1 = await call('GET', '/api/reviews?limit=1');
  const gone = p1.json.reviews[0].id;
  assert.equal((await call('DELETE', `/api/reviews/${gone}`)).status, 200);
  const stale = await call('GET', '/api/reviews?limit=1&cursor=' + encodeURIComponent(p1.json.next_cursor));
  assert.equal(stale.status, 400, 'a cursor pointing at a deleted review is refused, not silently restarted');
  assert.equal(stale.json.error.code, 'invalid_cursor');
  assert.ok(!storage.map.has('diff:' + gone) && !storage.map.has('rev:' + gone), 'deleted review: record and diff removed');
});

// ---------------------------------------------------------------- concurrent edits
test('concurrent edits: interleaved requests on one DO keep every change; saves never overlap', async () => {
  const storage = countingStorage({ delay: 2 });
  const { d, call } = workspace(storage);
  assert.equal((await call('POST', '/api/fixtures/seed')).status, 200);
  const q = (await call('POST', '/api/requests', { title: 'Second', description: 'd', criteria: ['x'], exclusions: [] })).json.request;
  await call('POST', `/api/requests/${q.id}/approve`, { version: 1 });
  const link = (await call('POST', `/api/requests/${q.id}/links`, { pr_url: 'fixture:invoice-js#1' })).json.link;
  await call('POST', '/api/reviews', { request_id: q.id, link_id: link.id });
  const [r1, r2] = (await call('GET', '/api/reviews')).json.reviews.map(r => r.id);
  storage.log.maxTxnsActive = 0;
  const res = await Promise.all([
    call('PUT', `/api/reviews/${r1}/items/C1`, { state: 'gap', note: 'first edit' }),
    call('PUT', `/api/reviews/${r2}/items/C1`, { state: 'supported', note: 'second edit' }),
    call('POST', `/api/requests/${q.id}/versions`, { description: 'v2', criteria: ['x', 'y'], exclusions: [] }),
    call('POST', `/api/requests/${q.id}/versions`, { description: 'v2b', criteria: ['x', 'z'], exclusions: [] }),
    call('GET', `/api/reviews/${r1}/diff`),
  ]);
  assert.deepEqual(res.slice(0, 2).map(r => r.status), [200, 200]);
  assert.ok(res.slice(2, 4).every(r => r.status === 200 || (r.status === 409 && r.json.error.code === 'conflict')), JSON.stringify(res.slice(2, 4).map(r => r.status)));
  assert.equal(res[4].status, 200);
  assert.equal(storage.log.maxTxnsActive, 1, 'saves are serialised');
  // What the live instance shows is exactly what is stored.
  const fresh = workspace(storage).call;
  for (const p of [`/api/reviews/${r1}`, `/api/reviews/${r2}`, `/api/requests/${q.id}`, '/api/events?limit=200'])
    assert.deepEqual((await fresh('GET', p)).json, (await call('GET', p)).json, p);
  const rq = (await fresh('GET', `/api/requests/${q.id}`)).json.request;
  assert.deepEqual(rq.versions.map(v => v.n), rq.versions.map((_, i) => i + 1), 'version numbers stay consecutive');
  assert.equal((await fresh('GET', `/api/reviews/${r1}`)).json.review.items[0].human.note, 'first edit');
  assert.equal((await fresh('GET', `/api/reviews/${r2}`)).json.review.items[0].human.note, 'second edit');
  assert.ok(d.state, 'instance still loaded');
});

// ---------------------------------------------------------------- failed writes
test('failed writes: storage.put throws mid-transaction -> 503 storage_failed, nothing partial stored, memory rolled back', async () => {
  const storage = countingStorage();
  const { call } = workspace(storage);
  await call('POST', '/api/fixtures/seed');
  const rid = (await call('GET', '/api/reviews')).json.reviews[0].id;
  const before = storage.snapshot();
  const eventsBefore = (await call('GET', '/api/events?limit=200')).json.events;
  for (const failKey of [k => k.startsWith('rev:'), k => k.startsWith('ev:'), k => k === KEYS.evSeq]) {
    storage.setFailOn((op, k) => op === 'put' && failKey(k));
    const r = await call('PUT', `/api/reviews/${rid}/items/C1`, { state: 'supported', note: 'will not stick' });
    assert.equal(r.status, 503);
    assert.equal(r.json.error.code, 'storage_failed');
    storage.setFailOn(null);
    assert.equal(storage.snapshot(), before, 'no partial write');
    const now = (await call('GET', `/api/reviews/${rid}`)).json.review;
    assert.equal(now.items[0].human.state, 'open', 'in-memory state was rolled back to what is stored');
    assert.deepEqual((await call('GET', '/api/events?limit=200')).json.events, eventsBefore);
  }
  // Failing delete (a review deletion) is atomic too.
  storage.setFailOn((op, k) => op === 'delete' && k.startsWith('diff:'));
  assert.equal((await call('DELETE', `/api/reviews/${rid}`)).json.error.code, 'storage_failed');
  storage.setFailOn(null);
  assert.equal(storage.snapshot(), before);
  assert.equal((await call('GET', `/api/reviews/${rid}`)).status, 200, 'the review is back');
  // Retry succeeds.
  assert.equal((await call('PUT', `/api/reviews/${rid}/items/C1`, { state: 'supported', note: 'now it sticks' })).status, 200);
  assert.equal((await workspace(storage).call('GET', `/api/reviews/${rid}`)).json.review.items[0].human.note, 'now it sticks');
});

test('failed reads: a load that throws answers 503 storage_failed and the next request loads again', async () => {
  const storage = countingStorage();
  await workspace(storage).call('POST', '/api/fixtures/seed');
  storage.setFailOn((op, k) => op === 'list' && k === 'rev:');
  const { call } = workspace(storage);
  const r = await call('GET', '/api/reviews');
  assert.equal(r.status, 503);
  assert.equal(r.json.error.code, 'storage_failed');
  storage.setFailOn(null);
  assert.equal((await call('GET', '/api/reviews')).json.reviews.length, 1);
});

test('limits: max counts, per-record size and the diff cap answer clear errors and store nothing', async () => {
  const storage = countingStorage();
  const { call } = workspace(storage, { limits: { requests: 2 } });
  for (const t of ['a', 'b']) assert.equal((await call('POST', '/api/requests', { title: t, description: '', criteria: ['x'] })).status, 201);
  const third = await call('POST', '/api/requests', { title: 'c', description: '', criteria: ['x'] });
  assert.equal(third.status, 409);
  assert.equal(third.json.error.code, 'limit_reached');
  assert.match(third.json.error.message, /2 requests/);
  assert.equal((await call('GET', '/api/requests')).json.requests.length, 2, 'memory rolled back');
  assert.equal([...storage.map.keys()].filter(k => k.startsWith('req:')).length, 2);

  const s2 = countingStorage();
  const big = workspace(s2, { limits: { recordBytes: 4000 } });
  const r = await big.call('POST', '/api/requests', { title: 'big', description: 'x'.repeat(5000), criteria: ['x'] });
  assert.equal(r.status, 413);
  assert.equal(r.json.error.code, 'record_too_large');
  assert.equal([...s2.map.keys()].filter(k => k.startsWith('req:')).length, 0);

  const s3 = countingStorage();
  const tiny = workspace(s3, { limits: { diffBytes: 100 } });
  const seed = await tiny.call('POST', '/api/fixtures/seed');
  assert.equal(seed.status, 413);
  assert.equal(seed.json.error.code, 'diff_too_large');
  assert.equal([...s3.map.keys()].filter(k => k.startsWith('diff:') || k.startsWith('rev:')).length, 0);
  assert.ok(LIMITS.diffBytes >= 1.5e6 && LIMITS.diffBytes < 2e6, 'default diff cap 1.5 MB, under the 2 MB DO value limit');
});

// ---------------------------------------------------------------- migration
// A v1 workspace as the previous Worker stored it: the whole state (without diffs) under "state",
// each diff under "diff:<review id>". Built with the real domain, including the ruling 11175 fields.
async function legacyWorkspace() {
  const h = harness();
  await h.call('POST', '/api/fixtures/seed');
  const imp = (await h.call('POST', '/api/imports', { pr_url: 'fixture:invoice-js#1' })).json;
  await h.call('POST', `/api/requests/${imp.request.id}/versions`, { description: 'after the fact', criteria: ['Tax unchanged'], exclusions: [], allowed_paths: ['src/**'] });
  await h.call('POST', `/api/requests/${imp.request.id}/approve`, { version: 2 });
  const rid = h.state.reviews[0].id;
  await h.call('PUT', `/api/reviews/${rid}/items/C1`, { state: 'gap', note: 'legacy decision' });
  const storage = activeGuest(countingStorage());
  const { diffs, ...rest } = structuredClone(h.state);
  storage.map.set('state', rest);
  for (const [id, text] of Object.entries(diffs)) storage.map.set('diff:' + id, text);
  storage.map.set('gh_auth', { access_token: 'untouched' });
  return { h, storage, legacy: rest, diffs };
}
const PATHS = h => ['/api/requests', '/api/reviews', '/api/overview', '/api/repos', '/api/session',
  ...h.state.requests.map(q => `/api/requests/${q.id}`), ...h.state.reviews.flatMap(r => [`/api/reviews/${r.id}`, `/api/reviews/${r.id}/export.json`])];

test('migration: a legacy v1 state blob (with diffs) moves into records in one transaction; every view is unchanged', async () => {
  const { h, storage, legacy, diffs } = await legacyWorkspace();
  assert.ok(h.state.requests.some(q => q.origin === 'retrospective' && q.versions.at(-1).allowed_paths.length), 'fixture covers the 11175 fields');
  storage.resetLog();
  const { call } = workspace(storage);
  for (const p of PATHS(h)) {
    const want = await h.call('GET', p);
    const got = await call('GET', p);
    assert.equal(got.status, want.status, p);
    if (p === '/api/session') { assert.deepEqual(got.json.workspace.id, want.json.workspace.id); continue; }
    if (p.endsWith('export.json')) { assert.equal(got.json.diff_sha256, want.json.diff_sha256, p); continue; }
    assert.deepEqual(got.json, want.json, p);
  }
  for (const [id, text] of Object.entries(diffs)) assert.equal((await call('GET', `/api/reviews/${id}/diff`)).text, text);
  assert.equal(storage.log.txns, 1, 'migration is one transaction');
  assert.equal(storage.map.get(KEYS.schema), 2);
  assert.deepEqual(storage.map.get(KEYS.legacy), legacy, 'legacy blob kept verbatim under legacy_state_v1');
  const stub = storage.map.get('state');
  assert.equal(stub.storage_v2, true, '"state" now holds a small compatibility stub');
  assert.deepEqual([stub.requests, stub.reviews, stub.repos], [[], [], []]);
  assert.ok(JSON.stringify(stub).length < 2000);
  for (const q of legacy.requests) assert.deepEqual(storage.map.get('req:' + q.id), q);
  for (const r of legacy.reviews) assert.deepEqual(storage.map.get('rev:' + r.id), r);
  assert.equal([...storage.map.keys()].filter(k => k.startsWith('ev:')).length, legacy.events.length);
  assert.deepEqual(storage.map.get('gh_auth'), { access_token: 'untouched' });
  // Loading again does not migrate again.
  storage.resetLog();
  await workspace(storage).call('GET', '/api/requests');
  assert.equal(storage.log.txns, 0);
  assert.equal(storage.log.puts.length, 0);
  // Writes after migration persist through records (and fields added by ruling 11175 survive).
  const rid = legacy.reviews[0].id;
  assert.equal((await call('PUT', `/api/reviews/${rid}/items/C1`, { state: 'supported', note: 'after migration' })).status, 200);
  const again = (await workspace(storage).call('GET', `/api/reviews/${rid}`)).json.review;
  assert.equal(again.items[0].human.note, 'after migration');
  assert.deepEqual(again.scope, legacy.reviews[0].scope);
});

test('migration failure: a write error leaves the legacy blob in place and the next request migrates', async () => {
  const { h, storage, legacy } = await legacyWorkspace();
  const before = storage.snapshot();
  storage.setFailOn((op, k) => op === 'put' && k.startsWith('rev:'));
  const { call } = workspace(storage);
  const r = await call('GET', '/api/requests');
  assert.equal(r.status, 503);
  assert.equal(r.json.error.code, 'storage_failed');
  assert.equal(storage.snapshot(), before, 'nothing changed');
  assert.deepEqual(storage.map.get('state'), legacy);
  storage.setFailOn(null);
  assert.equal((await call('GET', '/api/requests')).json.requests.length, h.state.requests.length);
  assert.equal(storage.map.get(KEYS.schema), 2);
});

// ---------------------------------------------------------------- rollback
// The previous Worker's Workspace load/persist, verbatim from 15adb69 (cadence/worker/index.js), so the test runs
// the old storage code against migrated data.
class V1Workspace extends Workspace {
  async load(ws) {
    if (this.state) return;
    this.loading ||= (async () => {
      const s = await this.ctx.storage.get('state');
      if (s) {
        s.diffs = {};
        const diffs = await this.ctx.storage.list({ prefix: 'diff:' });
        for (const [k, v] of diffs) { s.diffs[k.slice(5)] = v; this.savedDiffs.add(k.slice(5)); }
        this.state = s;
      } else this.state = (await import('../worker/domain.js')).newState(ws, new Date().toISOString());
    })();
    await this.loading;
  }
  async persist() {
    this.wrote = true;
    const { diffs, ...rest } = this.state;
    const puts = { state: rest };
    for (const [id, text] of Object.entries(diffs)) if (!this.savedDiffs.has(id)) puts['diff:' + id] = text;
    const gone = [...this.savedDiffs].filter(id => !(id in diffs));
    await this.ctx.storage.put(puts);
    for (const id of gone) { await this.ctx.storage.delete('diff:' + id); this.savedDiffs.delete(id); }
    for (const k of Object.keys(puts)) if (k.startsWith('diff:')) this.savedDiffs.add(k.slice(5));
  }
  async prepare() {}
  finish() {}
}
function v1(storage) {
  const d = new V1Workspace({ storage }, { FIXTURES: 'on' });
  d.savedDiffs = new Set();
  return async (method, path, body) => { const r = await d.fetch(doReq(method, path, body)); return { status: r.status, json: await r.json() }; };
}

test('rollback: the previous Worker sees a labelled empty workspace and deletes nothing; rolling forward keeps v2 data and parks what it wrote', async () => {
  const { h, storage } = await legacyWorkspace();
  const { call } = workspace(storage);
  await call('GET', '/api/requests'); // migrate
  assert.equal((await call('POST', '/api/requests', { title: 'Written by v2', description: '', criteria: ['x'] })).status, 201);
  const v2keys = () => JSON.stringify([...storage.map].filter(([k]) => k !== 'state' && k !== 'guest_expires_at').sort(([a], [b]) => (a < b ? -1 : 1)));
  const v2before = v2keys();

  const old = v1(storage);
  const s = await old('GET', '/api/session');
  assert.equal(s.status, 200, 'old code loads the stub without crashing');
  assert.match(s.json.workspace.name, /newer storage format/i);
  assert.deepEqual((await old('GET', '/api/requests')).json.requests, []);
  assert.match((await old('GET', '/api/overview')).json.recent[0].detail, /roll forward/i);
  assert.equal((await old('POST', '/api/requests', { title: 'Written during rollback', description: '', criteria: ['x'] })).status, 201);
  assert.equal(v2keys(), v2before, 'the old code touched no v2 record, diff or the legacy blob');

  storage.resetLog();
  const fwd = workspace(storage).call;
  const titles = (await fwd('GET', '/api/requests')).json.requests.map(q => q.title);
  assert.equal(titles[0], 'Written by v2');
  assert.equal(titles.length, h.state.requests.length + 1, 'v2 data intact, rollback write not merged');
  const parked = [...storage.map.keys()].filter(k => k.startsWith(KEYS.rollbackPrefix));
  assert.equal(parked.length, 1, 'what the old code wrote is kept aside');
  assert.equal(storage.map.get(parked[0]).requests[0].title, 'Written during rollback');
  assert.equal(storage.map.get('state').storage_v2, true, 'stub restored');
  assert.equal(storage.log.txns, 1);
  const ev = (await fwd('GET', '/api/events')).json.events[0];
  assert.equal(ev.type, 'storage.rollback_parked');
  assert.ok(ev.detail.includes(parked[0]));
  // A rollback without writes parks nothing.
  storage.resetLog();
  await v1(storage)('GET', '/api/requests');
  await workspace(storage).call('GET', '/api/requests');
  assert.equal([...storage.map.keys()].filter(k => k.startsWith(KEYS.rollbackPrefix)).length, 1);
  assert.equal(storage.log.txns, 0);
});

test('new workspaces write the compatibility stub with their first save; guest retention still sees stored data', async () => {
  const storage = countingStorage();
  const { d, call } = workspace(storage);
  assert.equal((await call('GET', '/api/requests')).status, 200);
  assert.equal(storage.map.size, 0, 'a read stores nothing');
  await call('POST', '/api/requests', { title: 'first', description: '', criteria: ['x'] });
  assert.equal(storage.map.get(KEYS.schema), 2);
  assert.equal(storage.map.get('state').storage_v2, true);
  assert.equal(typeof storage.alarm, 'number', 'guest alarm set on the first write');
  await d.alarm(); // not yet due
  assert.ok(storage.map.size > 0);
});

test('health reports the storage schema version', async () => {
  const worker = (await import('../worker/index.js')).default;
  const r = await worker.fetch(new Request('https://x/api/health'), {});
  const j = await r.json();
  assert.equal(j.storage_schema_version, STORAGE_SCHEMA_VERSION);
  assert.equal(j.schema_version, 1, 'record shapes (schema_version 1) are unchanged');
});

// KAN-149 design finding (PR #101): "Reset workspace" must leave no copy of the user's content behind. Before this
// fix the reset cleared every record but kept legacy_state_v1 (the pre-migration format-1 blob, with requests,
// reviews and diffs) and any rollback_state_v1:* parked by an older Worker. Keys of other modules stay untouched.
test('KAN-149 reset deletes the format-1 legacy blob and parked rollback copies; only an allowlist of keys remains', async () => {
  const { storage } = await legacyWorkspace();
  const { call } = workspace(storage);
  await call('GET', '/api/requests'); // migrate: legacy_state_v1 now holds the old blob
  assert.ok(storage.map.has(KEYS.legacy), 'fixture: legacy blob present after migration');
  storage.map.set(KEYS.rollbackPrefix + '2026-12-20T00:00:00.000Z', { requests: [{ title: 'Written during rollback' }] });
  assert.equal((await call('POST', '/api/workspace/reset')).status, 200);
  const keys = [...storage.map.keys()];
  assert.ok(!keys.includes(KEYS.legacy), 'legacy_state_v1 deleted');
  assert.deepEqual(keys.filter(k => k.startsWith(KEYS.rollbackPrefix)), [], 'parked rollback copies deleted');
  const allowed = k => k.startsWith('meta:') || k.startsWith('m:') || k.startsWith('ev:') || k === 'state' || k === 'gh_auth' || k === 'guest_expires_at';
  assert.deepEqual(keys.filter(k => !allowed(k)), [], 'no other key survives a reset');
  assert.ok(!keys.some(k => /^(req|rev|job|diff):/.test(k)), 'no record or diff survives');
  assert.deepEqual(storage.map.get('gh_auth'), { access_token: 'untouched' }, 'other modules keep their keys');
  assert.ok(!JSON.stringify([...storage.map.values()]).includes('Written during rollback'), 'no user text left anywhere');
  // The workspace still works afterwards, and a reload does not resurrect anything.
  const again = workspace(storage).call;
  assert.deepEqual((await again('GET', '/api/requests')).json.requests, []);
});
