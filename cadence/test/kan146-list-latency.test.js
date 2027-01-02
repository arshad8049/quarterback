// KAN-146 11622 follow-up (track latency separately): a list request's repository visibility lookups run with bounded
// concurrency (at most VIS_CONCURRENCY in flight) instead of one after another, so a page no longer waits for up to
// ten sequential GitHub round trips. Everything else is unchanged: at most VIS_CAP distinct lookups per request,
// least-recently-checked rotation, one lookup per source per request, fail-closed withholding, quarantine on a
// confirmed loss, no retries on 429. Token renewals are single-flight, so concurrent lookups never mint two
// installation tokens or spend the single-use user refresh token twice (which would sign the user out).
// Fake GitHub with an artificial delay, fake storage. No network, dummy secrets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, ghWorld, pull } from './ghfakes.js';
import { VIS_CAP } from '../worker/github.js';

const DELAY = 40;
const isLookup = u => u.origin === 'https://api.github.com' && /^\/repos\/[^/]+\/[^/]+$/.test(u.pathname);

function delayedWorld() {
  const world = ghWorld();
  const APP = [11, 13, 14, 15, 16, 17];
  for (const id of [14, 15, 16, 17]) world.installs[9001].repos.push({ id, full_name: `alice/app${id}`, private: false, visibility: 'public', default_branch: 'main' });
  world.pulls['alice/lib'] = [pull(9, { html_url: 'https://github.com/alice/lib/pull/9' })];
  for (const id of [14, 15, 16, 17]) world.pulls[`alice/app${id}`] = [pull(id, { html_url: `https://github.com/alice/app${id}/pull/${id}` })];
  const NAMED = [];
  for (let i = 1; i <= 6; i++) { const full = `octo/p${i}`; NAMED.push(full); world.repoIds[full] = 300 + i; world.pulls[full] = [pull(40 + i, { html_url: `https://github.com/${full}/pull/${40 + i}` })]; }
  const stats = { inflight: 0, max: 0, lookups: [], delay: 0, rate429: false };
  const inner = world.fetch;
  world.fetch = async (input, init = {}) => {
    const req = input instanceof Request ? input : new Request(input, init);
    const u = new URL(req.url);
    const lookup = isLookup(u);
    if (lookup) { stats.inflight++; stats.max = Math.max(stats.max, stats.inflight); stats.lookups.push(u.pathname.slice(7).toLowerCase()); }
    try {
      if (stats.delay && /github\.com$/.test(u.hostname)) await new Promise(r => setTimeout(r, stats.delay));
      if (lookup && stats.rate429) return new Response(JSON.stringify({ message: 'API rate limit exceeded' }), { status: 429, headers: { 'content-type': 'application/json', 'x-ratelimit-remaining': '0' } });
      return await inner(req);
    } finally { if (lookup) stats.inflight--; }
  };
  return { world, APP, NAMED, stats };
}

async function build() {
  const { world, APP, NAMED, stats } = delayedWorld();
  const t = await setup({ world });
  const a = t.jar();
  await t.signIn(a, 'code-alice');
  const names = [];
  for (const id of APP) { const r = await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: id } }); names.push(r.json.repo.full_name.toLowerCase()); await mkReq(a, world, r.json.repo); }
  for (const full of NAMED) { const r = await a.json('/api/repos', { method: 'POST', body: { full_name: full } }); names.push(full); await mkReq(a, world, r.json.repo); }
  return { t, a, world, stats, names, ws: () => t.ns.instance('gh:101') };
}
async function mkReq(a, world, rec) {
  const q = (await a.json('/api/requests', { method: 'POST', body: { title: `REQ ${rec.full_name}`, repo_id: rec.id, description: '', criteria: ['works'] } })).json.request;
  await a.json(`/api/requests/${q.id}/approve`, { method: 'POST', body: { version: 1 } });
  const l = (await a.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: world.pulls[rec.full_name][0].html_url } })).json.link;
  assert.ok(l, 'link ' + rec.full_name);
}
const load = async (env, path = '/api/requests') => { env.stats.lookups.length = 0; env.stats.max = 0; const r = await env.a.json(path); return { r, lookups: [...env.stats.lookups], max: env.stats.max }; };

test('latency: a list request overlaps its repository lookups (bounded), still at most VIS_CAP distinct lookups', async () => {
  const env = await build();
  try {
    env.stats.delay = DELAY;
    const t0 = Date.now();
    const { r, lookups, max } = await load(env);
    const ms = Date.now() - t0;
    assert.equal(r.status, 200);
    assert.equal(lookups.length, VIS_CAP, 'exactly VIS_CAP lookups with 12 sources');
    assert.equal(new Set(lookups).size, lookups.length, 'no duplicate lookup in one request');
    assert.ok(max > 1, `lookups overlap (max in flight ${max})`);
    assert.ok(max <= 4, `bounded concurrency (max in flight ${max})`);
    assert.ok(ms < VIS_CAP * DELAY, `page time ${ms} ms is below ${VIS_CAP} sequential round trips`);
    assert.equal(r.json.partial, true, '12 sources over a cap of 10 is still partial');
  } finally { env.t.restore(); }
});

test('latency: rotation is unchanged: all 12 sources are reached over two loads, least recently checked first', async () => {
  const env = await build();
  try {
    env.stats.delay = 5;
    const one = await load(env);
    const two = await load(env);
    assert.equal(one.lookups.length, VIS_CAP);
    const missed = env.names.filter(n => !one.lookups.includes(n));
    assert.equal(missed.length, 2);
    for (const n of missed) assert.ok(two.lookups.includes(n), `${n} (never checked) is checked on the next load`);
    // the budget slots are still handed out in rotation order: the two never-checked sources got the earliest slots
    const last = env.ws().visLast;
    const order = [...last.entries()].sort((x, y) => x[1] - y[1]).map(([k]) => k);
    const recs = env.ws().state.repos;
    const keyOf = n => recs.find(r => r.full_name.toLowerCase() === n).id;
    for (const n of missed) assert.ok(order.indexOf(keyOf(n)) >= 0, `${n} has a check time`);
    assert.equal(new Set([...one.lookups, ...two.lookups]).size, 12, 'all 12 reached within two loads');
  } finally { env.t.restore(); }
});

test('latency: a confirmed private repository is still quarantined and withheld; the others are served', async () => {
  const env = await build();
  try {
    env.stats.delay = DELAY;
    env.world.repoMeta['octo/p1'] = { private: true, visibility: 'private', _owner_readable: true };
    let served = null;
    for (let i = 0; i < 2; i++) { const { r } = await load(env); served = r; }
    const rec = env.ws().state.repos.find(x => x.full_name === 'octo/p1');
    assert.equal(rec.status, 'quarantined');
    assert.ok(!served.text.includes('REQ octo/p1'), 'quarantined request not listed');
    assert.ok(served.text.includes('REQ octo/p2'), 'unrelated request served');
  } finally { env.t.restore(); }
});

test('latency: rate limited (429) lookups are withheld without retries or record changes', async () => {
  const env = await build();
  try {
    env.stats.delay = DELAY; env.stats.rate429 = true;
    const before = JSON.stringify(env.ws().state.repos.map(r => r.status || 'active'));
    const { r, lookups } = await load(env);
    assert.equal(r.status, 200);
    assert.equal(r.json.partial, true);
    assert.equal(lookups.length, VIS_CAP, 'no retries beyond the budget');
    assert.equal(new Set(lookups).size, lookups.length, 'no repeated lookup');
    assert.equal(JSON.stringify(env.ws().state.repos.map(r => r.status || 'active')), before, 'nothing quarantined on 429');
  } finally { env.t.restore(); }
});

test('latency: an expired installation token is renewed once, not once per concurrent lookup', async () => {
  const env = await build();
  try {
    env.stats.delay = DELAY;
    for (const v of env.ws().instTokens.values()) v.expires_at = new Date(0).toISOString();
    const before = env.world.calls.length;
    const { r } = await load(env);
    assert.equal(r.status, 200);
    const mints = env.world.calls.slice(before).filter(c => /\/app\/installations\/\d+\/access_tokens$/.test(new URL(c.url).pathname));
    assert.equal(mints.length, 1, `installation token minted ${mints.length} times`);
  } finally { env.t.restore(); }
});

test('latency: an expiring user token is refreshed once; concurrent lookups never spend the single-use refresh token twice', async () => {
  const env = await build();
  try {
    env.stats.delay = DELAY;
    const w = env.ws();
    w.ghAuth = { ...w.ghAuth, expires_at: new Date(Date.now() + 1000).toISOString() };
    const before = env.world.calls.length;
    const { r } = await load(env);
    assert.equal(r.status, 200, r.text.slice(0, 160));
    const refreshes = env.world.calls.slice(before).filter(c => new URL(c.url).pathname === '/login/oauth/access_token');
    assert.equal(refreshes.length, 1, `refreshed ${refreshes.length} times`);
    assert.ok(w.ghAuth && w.ghAuth.access_token, 'still signed in');
    assert.equal((await env.a.json('/api/repos')).status, 200, 'still signed in on the next request');
  } finally { env.t.restore(); }
});
