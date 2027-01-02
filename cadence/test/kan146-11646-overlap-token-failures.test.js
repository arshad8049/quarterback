// KAN-146 11646 (senior review of #165 at ab257e2): a failed token renewal is remembered per operation (request or
// job), not in a per-object field that the next overlapping operation on the same workspace resets.
//   - Shared in-flight renewals stay: operations that overlap a renewal join it, so there is one attempt.
//   - Each caller that observed the rejection withholds the affected content for the rest of its own operation.
//   - When operation B starts while A is still running, A makes no second attempt after that point.
//   - A genuinely new operation afterwards recovers on its own.
// Deterministic fake barriers: held GitHub calls are released by the test. There are six sources on each token
// path. No network, dummy secrets, no timing-based assertions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, ghWorld, pull } from './ghfakes.js';

const MINT = /^\/app\/installations\/9001\/access_tokens$/;
const REFRESH = '/login/oauth/access_token';

function world() {
  const w = ghWorld();
  for (const id of [14, 15, 16, 17]) w.installs[9001].repos.push({ id, full_name: `alice/app${id}`, private: false, visibility: 'public', default_branch: 'main' });
  w.pulls['alice/lib'] = [pull(9, { html_url: 'https://github.com/alice/lib/pull/9' })];
  for (const id of [14, 15, 16, 17]) w.pulls[`alice/app${id}`] = [pull(id, { html_url: `https://github.com/alice/app${id}/pull/${id}` })];
  for (let i = 1; i <= 6; i++) { const full = `octo/p${i}`; w.repoIds[full] = 300 + i; w.pulls[full] = [pull(40 + i, { html_url: `https://github.com/${full}/pull/${40 + i}` })]; }
  const gates = new Map();
  const ctl = { mint429: false, refreshDown: false, mints: 0, refreshes: 0, gates };
  ctl.hold = key => { const g = {}; g.p = new Promise(r => { g.release = r; }); g.hit = new Promise(r => { g.onHit = r; }); gates.set(key, g); return g; };
  const inner = w.fetch;
  w.fetch = async (input, init = {}) => {
    const req = input instanceof Request ? input : new Request(input, init);
    const u = new URL(req.url);
    let key = null;
    if (u.hostname === 'api.github.com' && MINT.test(u.pathname) && req.method === 'POST') { ctl.mints++; key = 'mint'; }
    else if (u.hostname === 'github.com' && u.pathname === REFRESH && req.method === 'POST') { ctl.refreshes++; key = 'refresh'; }
    else if (u.hostname === 'api.github.com' && /^\/repos\/[^/]+\/[^/]+$/.test(u.pathname)) key = 'lookup:' + u.pathname.slice(7).toLowerCase();
    const g = key && gates.get(key);
    if (g) { gates.delete(key); g.onHit(); await g.p; }
    if (key === 'mint' && ctl.mint429) return new Response(JSON.stringify({ message: 'API rate limit exceeded' }), { status: 429, headers: { 'content-type': 'application/json', 'x-ratelimit-remaining': '0' } });
    if (key === 'refresh' && ctl.refreshDown) throw new TypeError('network down (fake)');
    return inner(req);
  };
  return { w, ctl };
}

async function build() {
  const { w, ctl } = world();
  const t = await setup({ world: w });
  const a = t.jar();
  await t.signIn(a, 'code-alice');
  for (const id of [11, 13, 14, 15, 16, 17]) { const r = await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: id } }); await mkReq(a, w, r.json.repo); }
  for (let i = 1; i <= 6; i++) { const r = await a.json('/api/repos', { method: 'POST', body: { full_name: `octo/p${i}` } }); await mkReq(a, w, r.json.repo); }
  const ws = () => t.ns.instance('gh:101');
  const rec = n => ws().state.repos.find(r => r.full_name.toLowerCase() === n);
  const reqOf = n => ws().state.requests.find(q => q.title === `REQ ${rec(n).full_name}`);
  const APP = ['alice/app', 'alice/lib', 'alice/app14', 'alice/app15', 'alice/app16', 'alice/app17'].filter(n => rec(n));
  const NAMED = [1, 2, 3, 4, 5, 6].map(i => `octo/p${i}`);
  // fix the rotation order of the next operation (least recently checked first)
  const order = names => { const v = ws().visLast || (ws().visLast = new Map()); names.forEach((n, i) => v.set(rec(n).id, i + 1)); };
  ctl.mints = 0; ctl.refreshes = 0; // count only what the operations under test do (not sign-in or setup)
  return { t, a, w, ctl, ws, rec, reqOf, APP, NAMED, order };
}
async function mkReq(a, w, r) {
  const q = (await a.json('/api/requests', { method: 'POST', body: { title: `REQ ${r.full_name}`, repo_id: r.id, description: '', criteria: ['works'] } })).json.request;
  await a.json(`/api/requests/${q.id}/approve`, { method: 'POST', body: { version: 1 } });
  assert.ok((await a.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: w.pulls[r.full_name][0].html_url } })).json.link);
}
const statuses = env => JSON.stringify(env.ws().state.repos.map(r => [r.full_name, r.status || 'active']));
const listed = (r, n, env) => r.text.includes(`REQ ${env.rec(n).full_name}`);
const settle = () => new Promise(r => setTimeout(r, 20));

test('11646: installation mint 429 in A, then B starts on the same workspace: A makes no second mint after B starts', async () => {
  const env = await build();
  try {
    assert.ok(env.APP.length === 6, 'six sources depend on installation 9001');
    const before = statuses(env);
    for (const v of env.ws().instTokens.values()) v.expires_at = new Date(0).toISOString();
    env.ctl.mint429 = true;
    const [a1, ...aRest] = env.APP;
    env.order([a1, 'octo/p1', 'octo/p2', 'octo/p3', 'octo/p4', ...aRest, 'octo/p5', 'octo/p6']);
    const mint = env.ctl.hold('mint');
    const held = ['octo/p1', 'octo/p2', 'octo/p3', 'octo/p4'].map(n => env.ctl.hold('lookup:' + n));
    const pA = env.a.json('/api/requests');
    await mint.hit; mint.release();          // A's first app source: the mint is rate limited
    await held[3].hit;                       // all four A workers are now parked on named lookups
    const mintsAtB = env.ctl.mints;
    const rB = await env.a.json(`/api/requests/${env.reqOf('octo/p6').id}`); // B: another operation, same workspace
    assert.equal(rB.status, 200, rB.text.slice(0, 160));
    for (const g of held) g.release();
    const rA = await pA;
    assert.equal(rA.status, 200, rA.text.slice(0, 160));
    assert.equal(env.ctl.mints - mintsAtB, 0, `A minted ${env.ctl.mints - mintsAtB} more time(s) after B started`);
    assert.equal(env.ctl.mints, 1);
    for (const n of env.APP) assert.ok(!listed(rA, n, env), `${n} withheld in A (depends on the failed mint)`);
    for (const n of ['octo/p1', 'octo/p2', 'octo/p3', 'octo/p4']) assert.ok(listed(rA, n, env), `${n} verified and visible in A`);
    assert.equal(rA.json.partial, true);
    assert.equal(statuses(env), before, 'nothing quarantined');
    // a genuinely new operation with valid credentials recovers
    env.ctl.mint429 = false; env.ctl.mints = 0;
    env.order([...env.APP, ...env.NAMED]);
    const rC = await env.a.json('/api/requests');
    assert.equal(env.ctl.mints, 1, 'the new operation mints once');
    for (const n of env.APP.slice(0, 4)) assert.ok(listed(rC, n, env), `${n} served again`);
  } finally { env.t.restore(); }
});

test('11646: user refresh unreachable in A, then B starts on the same workspace: A sends no second refresh after B starts', async () => {
  const env = await build();
  try {
    const before = statuses(env);
    const x = env.ws(); x.ghAuth = { ...x.ghAuth, expires_at: new Date(Date.now() + 1000).toISOString() };
    env.ctl.refreshDown = true;
    const [n1, ...nRest] = env.NAMED;
    const A4 = env.APP.slice(0, 4);
    env.order([n1, ...A4, ...nRest, ...env.APP.slice(4)]);
    const refresh = env.ctl.hold('refresh');
    const held = A4.map(n => env.ctl.hold('lookup:' + n));
    const pA = env.a.json('/api/requests');
    await refresh.hit; refresh.release();    // A's first named source: the refresh fails (unreachable)
    await held[3].hit;                       // all four A workers parked on installation lookups
    const refreshesAtB = env.ctl.refreshes;
    const rB = await env.a.json(`/api/requests/${env.reqOf(env.APP[5]).id}`); // B: installation source only
    assert.equal(rB.status, 200, rB.text.slice(0, 160));
    for (const g of held) g.release();
    const rA = await pA;
    assert.equal(rA.status, 200, rA.text.slice(0, 160));
    assert.equal(env.ctl.refreshes - refreshesAtB, 0, `A sent the single-use refresh token ${env.ctl.refreshes - refreshesAtB} more time(s) after B started`);
    for (const n of env.NAMED) assert.ok(!listed(rA, n, env), `${n} withheld in A (depends on the failed refresh)`);
    for (const n of A4) assert.ok(listed(rA, n, env), `${n} verified and visible in A`);
    assert.equal(rA.json.partial, true);
    assert.equal(statuses(env), before, 'nothing quarantined');
    assert.ok(env.ws().ghAuth && env.ws().ghAuth.refresh_token, 'sign-in kept on unreachable');
    env.ctl.refreshDown = false; env.ctl.refreshes = 0;
    env.order([...env.NAMED, ...env.APP]);
    const rC = await env.a.json('/api/requests');
    assert.equal(env.ctl.refreshes, 1, 'the new operation refreshes once');
    for (const n of env.NAMED.slice(0, 4)) assert.ok(listed(rC, n, env), `${n} served again`);
  } finally { env.t.restore(); }
});

for (const path of ['install', 'user']) {
  test(`11646: overlapping operations join one failed ${path} renewal; each joiner withholds the affected content`, async () => {
    const env = await build();
    try {
      const before = statuses(env);
      const dep = path === 'install' ? env.APP : env.NAMED;
      const other = path === 'install' ? env.NAMED : env.APP;
      if (path === 'install') { for (const v of env.ws().instTokens.values()) v.expires_at = new Date(0).toISOString(); env.ctl.mint429 = true; }
      else { const x = env.ws(); x.ghAuth = { ...x.ghAuth, expires_at: new Date(Date.now() + 1000).toISOString() }; env.ctl.refreshDown = true; }
      env.order([...dep, ...other]);
      const g = env.ctl.hold(path === 'install' ? 'mint' : 'refresh');
      const pA = env.a.json('/api/requests');
      await g.hit;
      const pB = env.a.json('/api/requests'); // B overlaps A's in-flight renewal and joins it
      await settle();
      g.release();
      const [rA, rB] = await Promise.all([pA, pB]);
      const attempts = path === 'install' ? env.ctl.mints : env.ctl.refreshes;
      assert.equal(attempts, 1, `one shared ${path} renewal across A and B (got ${attempts})`);
      for (const [name, r] of [['A', rA], ['B', rB]]) {
        assert.equal(r.status, 200, `${name}: ${r.text.slice(0, 120)}`);
        for (const n of dep) assert.ok(!listed(r, n, env), `${name}: ${n} withheld (joined the failed renewal)`);
        assert.equal(r.json.partial, true, `${name} is marked partial`);
      }
      assert.equal(statuses(env), before, 'nothing quarantined');
    } finally { env.t.restore(); }
  });
}
