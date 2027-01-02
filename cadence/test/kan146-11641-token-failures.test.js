// KAN-146 11641 (senior review of #165): a failed token renewal is not repeated by the other concurrent lookups of
// the same request. The shared renewal promise is cleared once it settles, so before this fix the single-flight only
// merged renewals that overlapped in time. With more than four dependent sources, a later worker could mint again
// after the first mint got 429, or resend the single-use refresh token after a github_unreachable refresh.
// Each test asserts four things:
//   - one mint per affected installation, or one user refresh, in that request;
//   - no dependent content is served and nothing is quarantined because of the transient failure;
//   - unrelated verified sources stay visible;
//   - the failure is kept for that request only, and the next request with valid credentials recovers.
// The existing invalid-auth handling is pinned unchanged.
// Fake GitHub with an artificial delay, fake storage. No network, dummy secrets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, ghWorld, pull } from './ghfakes.js';

const DELAY = 30;
const MINT = /^\/app\/installations\/9001\/access_tokens$/;
const REFRESH = '/login/oauth/access_token';

function world() {
  const w = ghWorld();
  const APP = [11, 13, 14, 15, 16, 17]; // six sources that depend on installation 9001
  for (const id of [14, 15, 16, 17]) w.installs[9001].repos.push({ id, full_name: `alice/app${id}`, private: false, visibility: 'public', default_branch: 'main' });
  w.pulls['alice/lib'] = [pull(9, { html_url: 'https://github.com/alice/lib/pull/9' })];
  for (const id of [14, 15, 16, 17]) w.pulls[`alice/app${id}`] = [pull(id, { html_url: `https://github.com/alice/app${id}/pull/${id}` })];
  const NAMED = []; // six sources added by name, read with the user's own token
  for (let i = 1; i <= 6; i++) { const full = `octo/p${i}`; NAMED.push(full); w.repoIds[full] = 300 + i; w.pulls[full] = [pull(40 + i, { html_url: `https://github.com/${full}/pull/${40 + i}` })]; }
  const ctl = { delay: 0, fastRefresh: false, mint429: false, refreshDown: false, refreshBad: false, mints: 0, refreshes: 0, lookups: [] };
  const inner = w.fetch;
  w.fetch = async (input, init = {}) => {
    const req = input instanceof Request ? input : new Request(input, init);
    const u = new URL(req.url);
    const isRefresh = u.hostname === 'github.com' && u.pathname === REFRESH;
    if (ctl.delay && /github\.com$/.test(u.hostname) && !(isRefresh && ctl.fastRefresh)) await new Promise(r => setTimeout(r, ctl.delay));
    if (u.hostname === 'api.github.com' && MINT.test(u.pathname) && req.method === 'POST') {
      ctl.mints++;
      if (ctl.mint429) return new Response(JSON.stringify({ message: 'API rate limit exceeded' }), { status: 429, headers: { 'content-type': 'application/json', 'x-ratelimit-remaining': '0' } });
    }
    if (u.hostname === 'github.com' && u.pathname === REFRESH && req.method === 'POST') {
      ctl.refreshes++;
      if (ctl.refreshDown) throw new TypeError('network down (fake)');
      if (ctl.refreshBad) return new Response(JSON.stringify({ error: 'bad_refresh_token' }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u.hostname === 'api.github.com' && /^\/repos\/[^/]+\/[^/]+$/.test(u.pathname)) ctl.lookups.push(u.pathname.slice(7).toLowerCase());
    return inner(req);
  };
  return { w, APP, NAMED, ctl };
}

async function build() {
  const { w, APP, NAMED, ctl } = world();
  const t = await setup({ world: w });
  const a = t.jar();
  await t.signIn(a, 'code-alice');
  const app = [], named = [];
  for (const id of APP) { const r = await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: id } }); app.push(r.json.repo.full_name); await mkReq(a, w, r.json.repo); }
  for (const full of NAMED) { const r = await a.json('/api/repos', { method: 'POST', body: { full_name: full } }); named.push(full); await mkReq(a, w, r.json.repo); }
  const ws = () => t.ns.instance('gh:101');
  return { t, a, w, ctl, app, named, ws };
}
async function mkReq(a, w, rec) {
  const q = (await a.json('/api/requests', { method: 'POST', body: { title: `REQ ${rec.full_name}`, repo_id: rec.id, description: '', criteria: ['works'] } })).json.request;
  await a.json(`/api/requests/${q.id}/approve`, { method: 'POST', body: { version: 1 } });
  const l = (await a.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: w.pulls[rec.full_name][0].html_url } })).json.link;
  assert.ok(l, 'link ' + rec.full_name);
}
const load = async env => { env.ctl.mints = 0; env.ctl.refreshes = 0; env.ctl.lookups.length = 0; return env.a.json('/api/requests'); };
const statuses = env => JSON.stringify(env.ws().state.repos.map(r => [r.full_name, r.status || 'active']));
const expireInst = env => { for (const v of env.ws().instTokens.values()) v.expires_at = new Date(0).toISOString(); };
const expireUser = env => { const x = env.ws(); x.ghAuth = { ...x.ghAuth, expires_at: new Date(Date.now() + 1000).toISOString() }; };

test('11641: installation token mint rate limited (429): minted once for that request, dependents withheld, others served', async () => {
  const env = await build();
  try {
    env.ctl.delay = DELAY;
    const before = statuses(env);
    expireInst(env); env.ctl.mint429 = true;
    const r = await load(env);
    assert.equal(r.status, 200, r.text.slice(0, 160));
    assert.equal(env.ctl.mints, 1, `installation 9001 minted ${env.ctl.mints} times in one request`);
    for (const full of env.app) assert.ok(!r.text.includes(`REQ ${full}`), `${full} (depends on the failed mint) is not served`);
    assert.equal(r.json.partial, true, 'the list says it is incomplete');
    assert.equal(statuses(env), before, 'nothing quarantined or changed by a transient mint failure');
    const verified = env.named.filter(n => env.ctl.lookups.includes(n));
    assert.ok(verified.length >= 1, 'at least one unrelated source verified');
    for (const n of verified) assert.ok(r.text.includes(`REQ ${n}`), `${n} (verified with the user token) stays visible`);
    // next request, valid credentials: recovers on its own (no failure carried over)
    env.ctl.mint429 = false;
    const r2 = await load(env);
    assert.equal(r2.status, 200);
    assert.equal(env.ctl.mints, 1, 'the next request mints again, once');
    const back = env.app.filter(n => env.ctl.lookups.includes(n.toLowerCase()));
    assert.ok(back.length >= 1, 'installation sources looked up again on the next request');
    for (const n of back) assert.ok(r2.text.includes(`REQ ${n}`), `${n} served again after recovery`);
    assert.equal(statuses(env), before);
  } finally { env.t.restore(); }
});

test('11641: user token refresh unreachable: refresh token sent once for that request, dependents withheld, sign-in kept', async () => {
  const env = await build();
  try {
    env.ctl.delay = DELAY;
    const before = statuses(env);
    const authBefore = env.ws().ghAuth.refresh_token;
    // the failed refresh answers at once while lookups are slow, so later workers reach userToken after it settled
    expireUser(env); env.ctl.refreshDown = true; env.ctl.fastRefresh = true;
    const r = await load(env);
    assert.equal(r.status, 200, r.text.slice(0, 160));
    assert.equal(env.ctl.refreshes, 1, `single-use refresh token sent ${env.ctl.refreshes} times in one request`);
    for (const full of env.named) assert.ok(!r.text.includes(`REQ ${full}`), `${full} (depends on the failed refresh) is not served`);
    assert.equal(r.json.partial, true);
    assert.equal(statuses(env), before, 'nothing quarantined by a transient refresh failure');
    const verified = env.app.filter(n => env.ctl.lookups.includes(n.toLowerCase()));
    assert.ok(verified.length >= 1, 'at least one unrelated source verified');
    for (const n of verified) assert.ok(r.text.includes(`REQ ${n}`), `${n} (installation token) stays visible`);
    assert.ok(env.ws().ghAuth && env.ws().ghAuth.refresh_token === authBefore, 'old sign-in left in place (not cleared on unreachable)');
    // next request: GitHub reachable again, recovers with one refresh
    env.ctl.refreshDown = false;
    const r2 = await load(env);
    assert.equal(r2.status, 200);
    assert.equal(env.ctl.refreshes, 1, 'the next request refreshes once');
    const back = env.named.filter(n => env.ctl.lookups.includes(n));
    assert.ok(back.length >= 1);
    for (const n of back) assert.ok(r2.text.includes(`REQ ${n}`), `${n} served again after recovery`);
  } finally { env.t.restore(); }
});

test('11641: invalid refresh token handling unchanged: sign-in cleared once, no second refresh attempt', async () => {
  const env = await build();
  try {
    env.ctl.delay = DELAY;
    const before = statuses(env);
    expireUser(env); env.ctl.refreshBad = true;
    const r = await load(env);
    assert.ok([200, 401].includes(r.status), `status ${r.status}`);
    assert.equal(env.ctl.refreshes, 1, `refresh attempted ${env.ctl.refreshes} times`);
    assert.equal(env.ws().ghAuth, null, 'invalid refresh clears the stored sign-in (unchanged)');
    for (const full of env.named) assert.ok(!r.text.includes(`REQ ${full}`), `${full} not served without a valid sign-in`);
    assert.equal(statuses(env), before, 'nothing quarantined');
  } finally { env.t.restore(); }
});
