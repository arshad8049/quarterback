// KAN-146 RC4.1 (senior 11652): repository visibility checks are isolated per operation (request or automatic job).
// The lookup map, the VIS_CAP budget and the withheld result belong to the operation that made them and are used
// through response construction (index.js included). An overlapping operation on the same workspace never resets,
// shares or reuses them (11607 ruling 3: a positive verdict from another operation does not count as this one's
// check). Shared rotation history (least recently checked first) and the ten-source cap are unchanged; lookups stay
// serial.
// Deterministic barriers: a held GitHub call parks its operation until the test releases it. 12 eligible sources
// (6 App, 6 by name), VIS_CAP 10. Fake GitHub, fake storage. No network, dummy secrets, no timing assertions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VIS_CAP, MEMBERSHIP_CACHE_MS } from '../worker/github.js';
import { setup, ghWorld, pull, sendWebhook, HEAD2 } from './ghfakes.js';

const LOOKUP = /^\/repos\/[^/]+\/[^/]+$/;

function world() {
  const w = ghWorld();
  for (const id of [14, 15, 16, 17]) w.installs[9001].repos.push({ id, full_name: `alice/app${id}`, private: false, visibility: 'public', default_branch: 'main' });
  w.pulls['alice/lib'] = [pull(9, { html_url: 'https://github.com/alice/lib/pull/9' })];
  for (const id of [14, 15, 16, 17]) w.pulls[`alice/app${id}`] = [pull(id, { html_url: `https://github.com/alice/app${id}/pull/${id}` })];
  for (let i = 1; i <= 6; i++) { const full = `octo/p${i}`; w.repoIds[full] = 300 + i; w.pulls[full] = [pull(40 + i, { html_url: `https://github.com/${full}/pull/${40 + i}` })]; }
  const ctl = { log: [], fail429: new Set(), gates: new Map() };
  // hold(key): the next GitHub call with this key parks until g.release(); g.hit resolves when it arrives.
  ctl.hold = key => { const g = {}; g.p = new Promise(r => { g.release = r; }); g.hit = new Promise(r => { g.onHit = r; }); ctl.gates.set(key, g); return g; };
  const inner = w.fetch;
  w.fetch = async (input, init = {}) => {
    const req = input instanceof Request ? input : new Request(input, init);
    const u = new URL(req.url);
    let key = null;
    if (u.hostname === 'api.github.com' && LOOKUP.test(u.pathname)) { key = 'lookup:' + u.pathname.slice(7).toLowerCase(); ctl.log.push(key.slice(7)); }
    else if (u.hostname === 'api.github.com' && u.pathname === '/user/installations') key = 'installations';
    const g = key && ctl.gates.get(key);
    if (g) { ctl.gates.delete(key); g.onHit(); await g.p; }
    if (key && key.startsWith('lookup:') && ctl.fail429.has(key.slice(7))) { ctl.fail429.delete(key.slice(7)); return new Response('{}', { status: 429, headers: { 'x-ratelimit-remaining': '0' } }); }
    return inner(req);
  };
  return { w, ctl };
}

async function build() {
  const { w, ctl } = world();
  const t = await setup({ world: w });
  const a = t.jar();
  await t.signIn(a, 'code-alice');
  const reqs = {};
  for (const id of [11, 13, 14, 15, 16, 17]) { const r = await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: id } }); reqs[r.json.repo.full_name.toLowerCase()] = await mkReq(a, w, r.json.repo); }
  for (let i = 1; i <= 6; i++) { const r = await a.json('/api/repos', { method: 'POST', body: { full_name: `octo/p${i}` } }); reqs[`octo/p${i}`] = await mkReq(a, w, r.json.repo); }
  const ws = () => t.ns.instance('gh:101');
  const rec = n => ws().state.repos.find(r => r.full_name.toLowerCase() === n);
  const NAMED = [1, 2, 3, 4, 5, 6].map(i => `octo/p${i}`);
  const APP = ['alice/app', 'alice/lib', 'alice/app14', 'alice/app15', 'alice/app16', 'alice/app17'];
  const ALL = [...NAMED, ...APP];
  // fix the rotation order of the next operation (shared history: least recently checked first)
  const order = names => { const v = ws().visLast || (ws().visLast = new Map()); names.forEach((n, i) => v.set(rec(n).id, i + 1)); };
  return { t, a, w, ctl, ws, rec, reqs, NAMED, APP, ALL, order };
}
async function mkReq(a, w, r) {
  const q = (await a.json('/api/requests', { method: 'POST', body: { title: `REQ ${r.full_name}`, repo_id: r.id, description: '', criteria: ['works'] } })).json.request;
  await a.json(`/api/requests/${q.id}/approve`, { method: 'POST', body: { version: 1 } });
  const link = (await a.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: w.pulls[r.full_name][0].html_url } })).json.link;
  assert.ok(link, 'link ' + r.full_name);
  return { q, link };
}
const listed = (r, n, env) => r.text.includes(`REQ ${env.rec(n).full_name}`);
const served = (r, env) => env.ALL.filter(n => listed(r, n, env));
// the lookups made while an operation ran on its own stretch of the log
const span = (env, from, to = env.ctl.log.length) => env.ctl.log.slice(from, to);
function ownOnly(label, r, own, env) {
  assert.equal(r.status, 200, `${label} answered`);
  assert.ok(own.length <= VIS_CAP, `${label} made ${own.length} lookups (cap ${VIS_CAP})`);
  assert.equal(new Set(own).size, own.length, `${label} looked up no source twice`);
  for (const n of served(r, env)) assert.ok(own.includes(n), `${label} served ${n} only after its own check (own: ${own.join(',')})`);
  assert.equal(r.json.partial, true, `${label}: 12 sources over a cap of 10 is partial`);
}
// let queued work run (event-loop turns, not wall-clock time) until cond() holds or the loop is idle
const drain = async cond => { for (let i = 0; i < 500 && !cond(); i++) await new Promise(r => setImmediate(r)); };
const statuses = env => JSON.stringify(env.ws().state.repos.map(r => [r.full_name, r.status || 'active']));

test('11652 (a): B runs a full list while A is parked mid-check; each list checks at most 10 itself and serves only what it checked', async () => {
  const env = await build();
  try {
    env.order(env.ALL); // A: p1..p6, then the App repositories
    const g = env.ctl.hold('lookup:octo/p5');
    env.ctl.log.length = 0;
    const pA = env.a.json('/api/requests');
    await g.hit; // A has checked p1..p4 and is parked on p5
    const aFrom = 0, bFrom = env.ctl.log.length;
    const rB = await env.a.json('/api/requests');
    const bTo = env.ctl.log.length;
    g.release();
    const rA = await pA;
    const aOwn = [...span(env, aFrom, bFrom), ...span(env, bTo)];
    const bOwn = span(env, bFrom, bTo);
    ownOnly('B', rB, bOwn, env);
    ownOnly('A', rA, aOwn, env);
    const before = statuses(env);
    const fresh = await env.a.json('/api/requests'); // recovery on a fresh request: still bounded and partial, nothing changed
    assert.equal(fresh.status, 200);
    assert.equal(fresh.json.partial, true);
    assert.equal(statuses(env), before, 'no record changed by overlap');
  } finally { env.t.restore(); }
});

test('11652 (b): A is rate limited on a source B verified; A withholds it, B serves it, nothing is quarantined', async () => {
  const env = await build();
  try {
    env.order(env.ALL);
    const g = env.ctl.hold('lookup:octo/p5');
    env.ctl.log.length = 0;
    const pA = env.a.json('/api/requests');
    await g.hit;
    const bFrom = env.ctl.log.length;
    const rB = await env.a.json('/api/requests');
    const bTo = env.ctl.log.length;
    assert.ok(span(env, bFrom, bTo).includes('octo/p6') && listed(rB, 'octo/p6', env), 'precondition: B checked and served p6');
    env.ctl.fail429.add('octo/p6'); // A's own check of p6 is rate limited
    g.release();
    const rA = await pA;
    assert.ok(!listed(rA, 'octo/p6', env), 'A withholds p6: B\'s success is not A\'s check');
    assert.equal(rA.json.partial, true, 'A says some results are hidden');
    ownOnly('A', rA, [...span(env, 0, bFrom), ...span(env, bTo)], env);
    assert.equal(env.rec('octo/p6').status || 'active', 'active', 'a rate limit quarantines nothing');
    const again = await env.a.json(`/api/requests/${env.reqs['octo/p6'].q.id}`);
    assert.equal(again.status, 200, 'a fresh request recovers p6 on its own check');
  } finally { env.t.restore(); }
});

test('11652 (c): reverse completion: A finishes while B is still parked; neither reuses the other, both stay within the cap', async () => {
  const env = await build();
  try {
    env.order(env.ALL);
    const gA = env.ctl.hold('lookup:octo/p5');
    env.ctl.log.length = 0;
    const pA = env.a.json('/api/requests');
    await gA.hit; // A: p1..p4 done, parked on p5
    // B starts with the least recently checked: p6 and the App repositories; park B on its third lookup
    const gB = env.ctl.hold('lookup:alice/lib');
    const bFrom = env.ctl.log.length;
    const pB = env.a.json('/api/requests');
    await gB.hit;
    const bPark = env.ctl.log.length;
    gA.release();
    let rA = null; pA.then(r => { rA = r; });
    await drain(() => rA); // A must complete on its own checks while B is still parked
    const aDone = !!rA;
    const aTo = env.ctl.log.length;
    gB.release();
    const rB = await pB;
    if (!aDone) rA = await pA;
    assert.ok(aDone, 'A completed while B was parked (it did not wait on B\'s pending check)');
    const aOwn = [...span(env, 0, bFrom), ...span(env, bPark, aTo)];
    const bOwn = [...span(env, bFrom, bPark), ...span(env, aTo)];
    ownOnly('A', rA, aOwn, env);
    ownOnly('B', rB, bOwn, env);
  } finally { env.t.restore(); }
});

test('11652 (d): an automatic job overlapping a list does not reset the list\'s checks or budget, and the list does not reuse the job\'s check', async () => {
  const env = await build();
  try {
    // queue an automatic re-review on alice/app (webhook with a new head)
    env.w.pulls['alice/app'][0].head.sha = HEAD2;
    const hook = await sendWebhook(env.t, 'pull_request', {
      action: 'synchronize', installation: { id: 9001 }, repository: { id: 11, full_name: 'alice/app', private: false, visibility: 'public' },
      pull_request: pull(7, { head: { sha: HEAD2 }, updated_at: '2026-12-31T17:27:40Z' }),
    });
    assert.equal(hook.status, 200);
    assert.ok((env.ws().state.jobs || []).some(j => j.kind === 'rereview' && j.status === 'queued'), 'precondition: job queued');
    const base = Date.now; env.ws().now = () => base() + 60_000;
    env.order(env.ALL); // A: p1..p6, then alice/app first among the App repositories
    const g = env.ctl.hold('lookup:octo/p5');
    env.ctl.log.length = 0;
    const pA = env.a.json('/api/requests');
    await g.hit;
    const jFrom = env.ctl.log.length;
    await env.ws().alarm(); // the job runs fully while A is parked
    const jTo = env.ctl.log.length;
    assert.ok(span(env, jFrom, jTo).includes('alice/app'), 'precondition: the job checked alice/app');
    g.release();
    const rA = await pA;
    ownOnly('A', rA, [...span(env, 0, jFrom), ...span(env, jTo)], env);
  } finally { env.t.restore(); }
});

test('11652 (e): a detail read overlapping a list checks only its own repository and neither reuses the other\'s check', async () => {
  const env = await build();
  try {
    env.order(env.ALL);
    const g = env.ctl.hold('lookup:octo/p5');
    env.ctl.log.length = 0;
    const pA = env.a.json('/api/requests');
    await g.hit;
    const dFrom = env.ctl.log.length;
    const d = await env.a.json(`/api/requests/${env.reqs['octo/p6'].q.id}`); // detail of p6 while A is parked
    const dTo = env.ctl.log.length;
    assert.equal(d.status, 200, 'detail answered');
    assert.deepEqual(span(env, dFrom, dTo), ['octo/p6'], 'the detail checked its own repository only');
    assert.ok(!('partial' in d.json), 'the detail is complete: no partial flag of the parked list');
    g.release();
    const rA = await pA;
    ownOnly('A', rA, [...span(env, 0, dFrom), ...span(env, dTo)], env);
  } finally { env.t.restore(); }
});

test('11652 (e2): a direct read parked after its check keeps its own withheld result and partial flag through response construction', async () => {
  const env = await build();
  try {
    // a review on alice/app14 so its export is a protected route (membership re-check after the read gate)
    const { q, link } = env.reqs['alice/app14'];
    const rev = (await env.a.json('/api/reviews', { method: 'POST', body: { request_id: q.id, link_id: link.id } })).json.review;
    assert.ok(rev, 'precondition: review');
    const base = Date.now; env.ws().now = () => base() + MEMBERSHIP_CACHE_MS + 60_000; // membership cache is stale
    const g = env.ctl.hold('installations'); // D parks in its membership re-check, after its read gate
    const pD = env.a.json(`/api/reviews/${rev.id}/export.json`);
    await g.hit;
    const rB = await env.a.json('/api/requests'); // a list (partial: 12 sources) runs fully meanwhile
    assert.equal(rB.json.partial, true, 'precondition: the list is partial');
    g.release();
    const d = await pD;
    assert.equal(d.status, 200, 'export answered');
    assert.ok(!('partial' in d.json), 'the export carries its own (complete) result, not the list\'s partial flag');
  } finally { env.t.restore(); }
});

test('11652 preserved: a confirmed private repository is quarantined; unrelated visible controls stay readable; isolation holds on a fresh request', async () => {
  const env = await build();
  try {
    env.w.repoMeta['octo/p1'] = { private: true, visibility: 'private', _owner_readable: true };
    const d = await env.a.json(`/api/requests/${env.reqs['octo/p1'].q.id}`);
    assert.equal(d.status, 403, 'private: unavailable');
    assert.equal(env.rec('octo/p1').status, 'quarantined', 'confirmed private quarantines');
    const ctl = await env.a.json(`/api/requests/${env.reqs['alice/lib'].q.id}`);
    assert.equal(ctl.status, 200, 'unrelated control readable');
    const l = await env.a.json('/api/requests');
    assert.ok(!listed(l, 'octo/p1', env), 'quarantined content is not listed');
    assert.equal(l.status, 200, 'the list answers');
  } finally { env.t.restore(); }
});
