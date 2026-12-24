import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker, { Workspace } from '../worker/index.js';

const ORIGIN = 'https://cadence.example';

function fakeNamespace() {
  const names = [];
  const forwarded = [];
  return {
    names, forwarded,
    idFromName(name) { names.push(name); return { name }; },
    get(id) {
      return {
        async fetch(req) {
          forwarded.push({ name: id.name, ws: req.headers.get('x-cadence-workspace'), method: req.method, url: req.url, body: await req.text() });
          return new Response(JSON.stringify({ from: id.name }), { status: 200, headers: { 'content-type': 'application/json' } });
        },
      };
    },
  };
}

function env(over = {}) {
  return {
    WORKSPACE: fakeNamespace(),
    ASSETS: { fetch: async req => new Response('asset ' + new URL(req.url).pathname) },
    CADENCE_ENV: 'dev', FIXTURES: 'on', ...over,
  };
}

const cookieA = 'cad_ws=' + '0123456789abcdef'.repeat(2);
const cookieB = 'cad_ws=' + 'fedcba9876543210'.repeat(2);

function req(path, init = {}) { return new Request(ORIGIN + path, init); }

test('health shape, revision from env.REVISION (default dev), security headers, no DO touched', async () => {
  const e = env();
  const r = await worker.fetch(req('/api/health'), e);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true, service: 'quarterback-cadence', env: 'dev', revision: 'dev', schema_version: 1, storage_schema_version: 2 });
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal(e.WORKSPACE.names.length, 0);
  const r2 = await worker.fetch(req('/api/health'), env({ REVISION: 'abc1234', CADENCE_ENV: 'staging' }));
  const j = await r2.json();
  assert.equal(j.revision, 'abc1234');
  assert.equal(j.env, 'staging');
});

test('missing cookie mints a 32-hex workspace id with the required cookie attributes', async () => {
  const e = env();
  const r = await worker.fetch(req('/api/session'), e);
  const sc = r.headers.get('set-cookie');
  const m = sc.match(/^cad_ws=([0-9a-f]{32}); HttpOnly; Secure; SameSite=Lax; Path=\/; Max-Age=31536000$/);
  assert.ok(m, sc);
  assert.equal(e.WORKSPACE.names[0], m[1]);
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('cache-control'), 'no-store');
});

test('malformed cookie is replaced, never used as a DO name', async () => {
  for (const bad of ['cad_ws=ABC', 'cad_ws=' + 'g'.repeat(32), 'cad_ws=' + '0'.repeat(31), 'cad_ws=../../x']) {
    const e = env();
    const r = await worker.fetch(req('/api/requests', { headers: { cookie: bad } }), e);
    assert.match(r.headers.get('set-cookie'), /^cad_ws=[0-9a-f]{32};/);
    assert.match(e.WORKSPACE.names[0], /^[0-9a-f]{32}$/);
    assert.notEqual('cad_ws=' + e.WORKSPACE.names[0], bad);
  }
});

test('workspace isolation: two cookies -> two Durable Objects; same cookie -> same DO; raw id never forwarded', async () => {
  const e = env();
  await worker.fetch(req('/api/requests', { headers: { cookie: cookieA } }), e);
  await worker.fetch(req('/api/requests', { headers: { cookie: 'other=1; ' + cookieB } }), e);
  await worker.fetch(req('/api/overview', { headers: { cookie: cookieA } }), e);
  const [a, b, a2] = e.WORKSPACE.names;
  assert.equal(a, cookieA.slice(7));
  assert.equal(b, cookieB.slice(7));
  assert.notEqual(a, b);
  assert.equal(a2, a);
  const ws = e.WORKSPACE.forwarded.map(f => f.ws);
  assert.match(ws[0], /^ws_[0-9a-f]{16}$/);
  assert.notEqual(ws[0], ws[1]);
  assert.equal(ws[0], ws[2]);
  assert.ok(!ws[0].includes(a.slice(0, 16)), 'public workspace id is a hash, not the cookie');
});

test('non-API paths go to static assets', async () => {
  const e = env();
  const r = await worker.fetch(req('/reviews/abc'), e);
  assert.equal(await r.text(), 'asset /reviews/abc');
  assert.equal(e.WORKSPACE.names.length, 0);
});

test('body limits and validation at the edge: 413 over 512 KB, 415 non-JSON, 400 bad JSON, 403 cross-origin', async () => {
  const e = env();
  const big = JSON.stringify({ x: 'a'.repeat(512 * 1024) });
  const r1 = await worker.fetch(req('/api/requests', { method: 'POST', headers: { cookie: cookieA, 'content-type': 'application/json' }, body: big }), e);
  assert.equal(r1.status, 413);
  assert.equal((await r1.json()).error.code, 'body_too_large');
  const r2 = await worker.fetch(req('/api/requests', { method: 'POST', headers: { cookie: cookieA, 'content-type': 'text/plain' }, body: '{}' }), e);
  assert.equal(r2.status, 415);
  const r3 = await worker.fetch(req('/api/requests', { method: 'POST', headers: { cookie: cookieA, 'content-type': 'application/json' }, body: '{nope' }), e);
  assert.equal(r3.status, 400);
  assert.equal((await r3.json()).error.code, 'bad_json');
  const r4 = await worker.fetch(req('/api/requests', { method: 'POST', headers: { cookie: cookieA, origin: 'https://evil.example', 'content-type': 'application/json' }, body: '{}' }), e);
  assert.equal(r4.status, 403);
  assert.equal(e.WORKSPACE.forwarded.length, 0);
  const ok = await worker.fetch(req('/api/requests', { method: 'POST', headers: { cookie: cookieA, origin: ORIGIN, 'content-type': 'application/json; charset=utf-8' }, body: '{"a":1}' }), e);
  assert.equal(ok.status, 200);
  assert.equal(e.WORKSPACE.forwarded[0].body, '{"a":1}');
});

// Durable Object with an in-memory storage fake: persistence across instances (= a page refresh / DO restart).
function fakeCtx() {
  const map = new Map();
  return {
    map,
    storage: {
      async get(k) { return map.has(k) ? structuredClone(map.get(k)) : undefined; },
      async put(k, v) { if (typeof k === 'object') { for (const [kk, vv] of Object.entries(k)) map.set(kk, structuredClone(vv)); } else map.set(k, structuredClone(v)); },
      async delete(k) { return map.delete(k); },
      async deleteAll() { map.clear(); },
      async list({ prefix } = {}) { return new Map([...map].filter(([k]) => !prefix || k.startsWith(prefix)).map(([k, v]) => [k, structuredClone(v)])); },
    },
    blockConcurrencyWhile: async fn => fn(),
  };
}

const doReq = (method, path, body) => new Request('https://do' + path, {
  method, headers: { 'x-cadence-workspace': 'ws_0011223344556677', ...(body ? { 'content-type': 'application/json' } : {}) },
  body: body ? JSON.stringify(body) : undefined,
});

test('Workspace DO persists state and diffs across instances; FIXTURES off refuses seed', async () => {
  const ctx = fakeCtx();
  const d1 = new Workspace(ctx, { FIXTURES: 'on', CADENCE_ENV: 'dev' });
  const s = await d1.fetch(doReq('POST', '/api/fixtures/seed'));
  assert.equal(s.status, 200);
  assert.equal(s.headers.get('x-content-type-options'), 'nosniff');
  const d2 = new Workspace(ctx, { FIXTURES: 'on' });
  const list = await (await d2.fetch(doReq('GET', '/api/reviews'))).json();
  assert.equal(list.reviews.length, 1);
  const diff = await d2.fetch(doReq('GET', `/api/reviews/${list.reviews[0].id}/diff`));
  assert.match(diff.headers.get('content-type'), /^text\/plain/);
  assert.match(await diff.text(), /test\.skip/);
  const sess = await (await d2.fetch(doReq('GET', '/api/session'))).json();
  assert.equal(sess.workspace.id, 'ws_0011223344556677');
  const reset = await d2.fetch(doReq('POST', '/api/workspace/reset'));
  assert.equal(reset.status, 200);
  const d3 = new Workspace(ctx, { FIXTURES: 'off' });
  assert.equal((await (await d3.fetch(doReq('GET', '/api/reviews'))).json()).reviews.length, 0);
  const off = await d3.fetch(doReq('POST', '/api/fixtures/seed'));
  assert.equal(off.status, 403);
  assert.equal((await off.json()).error.code, 'fixtures_disabled');
});
