// KAN-135 GitHub sign-in: off by default, signed state + session, isolation between accounts,
// tokens kept server-side, refresh. Fake GitHub only (test/ghfakes.js); no real OAuth or App calls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, forgeSession, secrets, ORIGIN } from './ghfakes.js';
import { signToken, verifyToken, authStatus, REQUIRED_SECRETS, appJwt, timingSafeEqual, SESSION_TTL } from '../worker/auth.js';
import { verifyJwt, keys } from './ghfakes.js';
import { storedText } from './storefake.js';

const b64uJson = s => JSON.parse(Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString());

test('switched off unless all six secrets are set; off keeps guest-cookie mode exactly and says coming soon', async () => {
  const full = await secrets();
  assert.equal(authStatus(full).enabled, true);
  for (const k of REQUIRED_SECRETS) assert.equal(authStatus({ ...full, [k]: '' }).enabled, false, k);
  assert.equal(authStatus({ ...full, GITHUB_PRIVATE_KEY: '-----BEGIN RSA PRIVATE KEY-----\nx\n-----END RSA PRIVATE KEY-----' }).state, 'misconfigured');
  assert.equal(authStatus({ ...full, SESSION_SECRET: 'short' }).state, 'misconfigured');

  const t = await setup({ on: false });
  try {
    const b = t.jar();
    const s = await b.json('/api/session');
    assert.equal(s.status, 200);
    assert.match(s.res.headers.get('set-cookie'), /^cad_ws=[0-9a-f]{32}; HttpOnly; Secure; SameSite=Lax; Path=\/; Max-Age=31536000$/);
    assert.equal(s.json.user.id, 'guest');
    assert.equal(s.json.auth.github, 'off');
    assert.equal(s.json.auth.signed_in, false);
    assert.equal(s.json.auth.login_url, null);
    assert.equal(t.ns.names.at(-1), b.cookies.get('cad_ws'));
    const login = await b.json('/auth/github/login');
    assert.equal(login.status, 404);
    assert.equal(login.json.error.code, 'auth_disabled');
    // A session cookie means nothing while sign-in is off (even one signed with a plausible secret).
    b.cookies.set('cad_session', await signToken('x'.repeat(40), 'session', { uid: '101', exp: 9e9 }));
    await b.json('/api/requests');
    assert.equal(t.ns.names.at(-1), b.cookies.get('cad_ws'));
    const wh = await b.json('/api/github/webhook', { method: 'POST', body: {} });
    assert.equal(wh.status, 404);
    const inst = await b.json('/api/github/installations');
    assert.equal(inst.status, 404);
    assert.equal(inst.json.error.code, 'auth_disabled');
    assert.equal(t.world.calls.length, 0, 'no GitHub calls when off');
  } finally { t.restore(); }
});

test('login redirects to GitHub with a signed 10-minute state, PKCE S256 and the callback URL', async () => {
  const t = await setup();
  try {
    const b = t.jar();
    const r = await b.fetch('/auth/github/login?next=/inbox');
    assert.equal(r.status, 302);
    const loc = new URL(r.headers.get('location'));
    assert.equal(loc.origin + loc.pathname, 'https://github.com/login/oauth/authorize');
    assert.equal(loc.searchParams.get('client_id'), t.env.GITHUB_CLIENT_ID);
    assert.equal(loc.searchParams.get('redirect_uri'), ORIGIN + '/auth/github/callback');
    assert.equal(loc.searchParams.get('code_challenge_method'), 'S256');
    assert.match(loc.searchParams.get('code_challenge'), /^[A-Za-z0-9_-]{43}$/);
    const st = await verifyToken(t.env.SESSION_SECRET, 'state', loc.searchParams.get('state'));
    assert.ok(st, 'state verifies');
    const now = Math.floor(Date.now() / 1000);
    assert.ok(st.exp - now <= 600 && st.exp - now >= 590, 'state expires in 10 minutes');
    assert.equal(st.next, '/inbox');
    const oc = r.headers.getSetCookie().find(c => c.startsWith('cad_oauth='));
    assert.match(oc, /HttpOnly; Secure; SameSite=Lax; Path=\/auth\/github; Max-Age=600$/);
    assert.ok(!r.headers.get('location').includes(t.env.GITHUB_CLIENT_SECRET));
    const evil = await t.jar().fetch('/auth/github/login?next=//evil.example/x');
    assert.equal((await verifyToken(t.env.SESSION_SECRET, 'state', new URL(evil.headers.get('location')).searchParams.get('state'))).next, '/');
  } finally { t.restore(); }
});

test('callback: code exchanged with the PKCE verifier, 12h signed session cookie, tokens never reach the browser', async () => {
  const t = await setup();
  try {
    const b = t.jar();
    const { callback, loc } = await t.signIn(b, 'code-alice');
    assert.equal(callback.status, 302);
    assert.equal(callback.headers.get('location'), '/');
    const ex = t.world.calls.find(c => c.url === 'https://github.com/login/oauth/access_token');
    const exb = JSON.parse(ex.body);
    assert.equal(exb.code, 'code-alice');
    assert.equal(exb.client_secret, t.env.GITHUB_CLIENT_SECRET);
    assert.equal(exb.redirect_uri, ORIGIN + '/auth/github/callback');
    const challenge = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(exb.code_verifier))).toString('base64url');
    assert.equal(challenge, loc.searchParams.get('code_challenge'));
    const sc = callback.headers.getSetCookie().find(c => c.startsWith('cad_session='));
    assert.match(sc, /^cad_session=[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+; HttpOnly; Secure; SameSite=Lax; Path=\/; Max-Age=43200$/);
    const payload = b64uJson(b.cookies.get('cad_session').split('.')[0]);
    assert.equal(payload.exp - payload.iat, SESSION_TTL);
    assert.equal(SESSION_TTL, 12 * 3600);
    assert.equal(payload.uid, '101');
    assert.ok(!JSON.stringify(payload).includes('u-101'), 'no GitHub token inside the cookie');
    assert.ok(callback.headers.getSetCookie().some(c => /^cad_oauth=;.*Max-Age=0/.test(c)), 'one-time oauth cookie cleared');

    const s = await b.json('/api/session');
    assert.equal(s.json.user.login, 'alice');
    assert.equal(s.json.user.id, 'gh:101');
    assert.equal(s.json.auth.signed_in, true);
    assert.equal(s.json.auth.logout_url, '/auth/logout');
    assert.match(s.json.workspace.id, /^ws_[0-9a-f]{16}$/);
    assert.equal(t.ns.names.at(-1), 'gh:101');
    // The token is stored server-side in the user's DO only...
    const stored = t.ns.objects.get('gh:101').ctx.map.get('gh_auth');
    assert.match(stored.access_token, /^u-101-/);
    assert.ok(!storedText(new Map([...t.ns.objects.get('gh:101').ctx.map].filter(([k]) => k !== 'gh_auth'))).includes(stored.access_token), 'token not in workspace state');
    // ...and never in any response.
    const bodies = [callback, s.res].map(() => '');
    for (const p of ['/api/session', '/api/overview', '/api/repos', '/api/requests', '/api/github/installations', '/api/inbox']) {
      const r = await b.json(p);
      assert.equal(r.status, 200, p);
      bodies.push(r.text, JSON.stringify([...r.res.headers]));
      for (const x of bodies) { assert.ok(!x.includes(stored.access_token), p + ' leaks the access token'); assert.ok(!x.includes(stored.refresh_token), p + ' leaks the refresh token'); }
    }
  } finally { t.restore(); }
});

test('bad state: missing, tampered, expired, wrong purpose or not bound to this browser -> no token exchange, no session', async () => {
  const t = await setup();
  try {
    const exchanges = () => t.world.calls.filter(c => c.url.includes('/login/oauth/access_token')).length;
    const b = t.jar();
    const r = await b.fetch('/auth/github/login');
    const state = new URL(r.headers.get('location')).searchParams.get('state');
    const now = Math.floor(Date.now() / 1000);
    const flip = state.slice(0, -2) + (state.at(-2) === 'A' ? 'B' : 'A') + state.at(-1);
    const [body] = state.split('.');
    const forgedBody = Buffer.from(JSON.stringify({ ...b64uJson(body), next: '/x' })).toString('base64url');
    const cases = {
      missing: '',
      tampered_sig: flip,
      tampered_body: forgedBody + '.' + state.split('.')[1],
      expired: await signToken(t.env.SESSION_SECRET, 'state', { n: b64uJson(body).n, exp: now - 1 }),
      wrong_purpose: await forgeSession(t.env, {}),
      other_secret: await signToken('z'.repeat(48), 'state', { n: b64uJson(body).n, exp: now + 600 }),
    };
    for (const [name, s] of Object.entries(cases)) {
      const cb = await b.fetch(`/auth/github/callback?code=code-alice${s ? '&state=' + encodeURIComponent(s) : ''}`);
      assert.equal(cb.status, 302, name);
      assert.equal(cb.headers.get('location'), '/?auth_error=bad_state', name);
      assert.ok(!cb.headers.getSetCookie().some(c => c.startsWith('cad_session=') && !c.includes('Max-Age=0')), name + ' set a session');
    }
    // A valid state from someone else's browser (no matching cad_oauth cookie) is refused too (login CSRF).
    const other = t.jar();
    const cb = await other.fetch(`/auth/github/callback?code=code-alice&state=${encodeURIComponent(state)}`);
    assert.equal(cb.headers.get('location'), '/?auth_error=bad_state');
    // ...even when that browser holds its own valid cad_oauth cookie (nonce mismatch).
    const own = t.jar();
    await own.fetch('/auth/github/login');
    assert.ok(own.cookies.has('cad_oauth'));
    const cb3 = await own.fetch(`/auth/github/callback?code=code-alice&state=${encodeURIComponent(state)}`);
    assert.equal(cb3.headers.get('location'), '/?auth_error=bad_state');
    assert.equal(exchanges(), 0, 'no code exchange for any bad state');
    // An install that started on github.com (no state of ours) restarts a proper sign-in.
    const inst = await t.jar().fetch('/auth/github/callback?code=code-alice&installation_id=9001&setup_action=install');
    assert.equal(inst.headers.get('location'), '/auth/github/login?next=%2Frepositories');
    assert.equal(exchanges(), 0);
    // GitHub refusing the code ends the flow without a session.
    const bad = t.jar();
    const r2 = await bad.fetch('/auth/github/login');
    const cb2 = await bad.fetch(`/auth/github/callback?code=nope&state=${encodeURIComponent(new URL(r2.headers.get('location')).searchParams.get('state'))}`);
    assert.equal(cb2.headers.get('location'), '/?auth_error=sign_in_failed');
    assert.ok(!bad.cookies.has('cad_session'));
    const denied = await t.jar().fetch('/auth/github/callback?error=access_denied');
    assert.equal(denied.headers.get('location'), '/?auth_error=access_denied');
  } finally { t.restore(); }
});

test('session cookie: tampered, expired, wrong secret or wrong purpose -> guest workspace and the cookie is cleared', async () => {
  const t = await setup();
  try {
    const now = Math.floor(Date.now() / 1000);
    const good = await forgeSession(t.env, {});
    const [body, sig] = good.split('.');
    const bad = {
      tampered_uid: Buffer.from(JSON.stringify({ ...b64uJson(body), uid: '202' })).toString('base64url') + '.' + sig,
      tampered_sig: body + '.' + sig.slice(0, -2) + (sig.at(-2) === 'A' ? 'B' : 'A') + sig.at(-1),
      expired: await forgeSession(t.env, { iat: now - SESSION_TTL - 10, exp: now - 10 }),
      other_secret: await signToken('q'.repeat(48), 'session', { uid: '101', exp: now + 3600 }),
      state_token: await signToken(t.env.SESSION_SECRET, 'state', { uid: '101', n: 'x', exp: now + 600 }),
      garbage: 'not-a-token',
    };
    for (const [name, v] of Object.entries(bad)) {
      const b = t.jar();
      b.cookies.set('cad_session', v);
      const s = await b.json('/api/session');
      assert.equal(s.json.user.id, 'guest', name);
      assert.notEqual(t.ns.names.at(-1), 'gh:101', name);
      assert.notEqual(t.ns.names.at(-1), 'gh:202', name);
      assert.ok(s.res.headers.getSetCookie().some(c => /^cad_session=;.*Max-Age=0/.test(c)), name + ': bad cookie cleared');
      assert.ok(!b.cookies.has('cad_session'));
    }
    const b = t.jar();
    b.cookies.set('cad_session', good);
    assert.equal((await b.json('/api/session')).status, 200);
    assert.equal(t.ns.names.at(-1), 'gh:101', 'a valid signed session selects the GitHub workspace');
  } finally { t.restore(); }
});

test('two accounts are isolated: B cannot read A\'s workspace, requests, reviews or repositories via direct URLs', async () => {
  const t = await setup();
  try {
    const a = t.jar(); const bb = t.jar();
    await t.signIn(a, 'code-alice');
    await t.signIn(bb, 'code-bob');
    const repo = await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } });
    assert.equal(repo.status, 201);
    const req = await a.json('/api/requests', { method: 'POST', body: { title: 'Alice only', description: 'x', criteria: ['c1'], repo_id: repo.json.repo.id } });
    const id = req.json.request.id;
    await a.json(`/api/requests/${id}/approve`, { method: 'POST', body: { version: 1 } });
    const link = await a.json(`/api/requests/${id}/links`, { method: 'POST', body: { pr_url: 'https://github.com/alice/app/pull/7' } });
    assert.equal(link.status, 201, JSON.stringify(link.json));
    const rev = await a.json('/api/reviews', { method: 'POST', body: { request_id: id, link_id: link.json.link.id } });
    assert.equal(rev.status, 201, JSON.stringify(rev.json));

    for (const p of [`/api/requests/${id}`, `/api/reviews/${rev.json.review.id}`, `/api/reviews/${rev.json.review.id}/diff`, `/api/reviews/${rev.json.review.id}/export`]) {
      const r = await bb.json(p);
      assert.equal(r.status, 404, p);
    }
    assert.deepEqual((await bb.json('/api/requests')).json.requests, []);
    assert.deepEqual((await bb.json('/api/repos')).json.repos, []);
    assert.deepEqual((await bb.json('/api/inbox')).json.entries, []);
    const del = await bb.json(`/api/repos/${repo.json.repo.id}`, { method: 'DELETE' });
    assert.equal(del.status, 404);
    // B cannot connect A's installation or repo, even with the right ids.
    const steal = await bb.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } });
    assert.equal(steal.status, 404);
    assert.equal(steal.json.error.code, 'installation_not_found');
    const steal2 = await bb.json('/api/github/repos', { method: 'POST', body: { installation_id: 9002, repo_id: 11 } });
    assert.equal(steal2.json.error.code, 'repo_not_in_installation');
    const bi = await bb.json('/api/github/installations');
    assert.deepEqual(bi.json.installations.map(i => i.id), [9002]);
    // A still sees everything.
    assert.equal((await a.json(`/api/requests/${id}`)).status, 200);
    // Guests see neither.
    const g = t.jar();
    assert.equal((await g.json(`/api/requests/${id}`)).status, 404);
    assert.equal((await g.json('/api/github/installations')).json.error.code, 'not_signed_in');
  } finally { t.restore(); }
});

test('guest workspace stays separate: signing in does not merge it; signing out returns to it', async () => {
  const t = await setup();
  try {
    const b = t.jar();
    await b.json('/api/session');
    const guestReq = await b.json('/api/requests', { method: 'POST', body: { title: 'Guest draft', description: '', criteria: ['x'] } });
    assert.equal(guestReq.status, 201);
    await t.signIn(b, 'code-alice');
    assert.deepEqual((await b.json('/api/requests')).json.requests, [], 'not auto-merged');
    const cross = await b.json('/auth/logout', { method: 'POST', headers: { origin: 'https://evil.example' } });
    assert.equal(cross.status, 403);
    assert.equal((await b.json('/auth/logout')).status, 405);
    const out = await b.json('/auth/logout', { method: 'POST', headers: { origin: ORIGIN } });
    assert.equal(out.status, 200);
    assert.ok(out.res.headers.getSetCookie().some(c => /^cad_session=;.*Max-Age=0/.test(c)));
    const after = await b.json('/api/requests');
    assert.deepEqual(after.json.requests.map(r => r.title), ['Guest draft']);
  } finally { t.restore(); }
});

test('expiring user tokens are refreshed with the refresh token; a failed refresh asks to sign in again', async () => {
  const t = await setup();
  try {
    t.world.expiresIn = 3600;
    const b = t.jar();
    await t.signIn(b, 'code-alice');
    const doa = t.ns.instance('gh:101');
    const first = t.ns.objects.get('gh:101').ctx.map.get('gh_auth');
    doa.now = () => Date.now() + 3600e3; // the access token has expired
    doa.instCache = null;
    const r = await b.json('/api/github/installations');
    assert.equal(r.status, 200);
    const refresh = t.world.calls.filter(c => c.url.includes('/login/oauth/access_token') && JSON.parse(c.body).grant_type === 'refresh_token');
    assert.equal(refresh.length, 1);
    assert.equal(JSON.parse(refresh[0].body).refresh_token, first.refresh_token);
    const second = t.ns.objects.get('gh:101').ctx.map.get('gh_auth');
    assert.notEqual(second.access_token, first.access_token);
    assert.equal(t.world.calls.at(-1).auth, 'Bearer ' + second.access_token);
    // Refresh token rejected -> 401 github_reauth_required and the stored tokens are dropped.
    t.world.refresh = {};
    doa.now = () => Date.now() + 3 * 3600e3;
    doa.instCache = null;
    const r2 = await b.json('/api/github/installations');
    assert.equal(r2.status, 401);
    assert.equal(r2.json.error.code, 'github_reauth_required');
    assert.equal(t.ns.objects.get('gh:101').ctx.map.get('gh_auth'), undefined);
  } finally { t.restore(); }
});

test('App JWT is RS256 with iat 60 s back and at most 10 minutes of life; constant-time compare', async () => {
  const k = await keys();
  const now = 1_800_000_000;
  const jwt = await appJwt({ GITHUB_PRIVATE_KEY: k.pem, GITHUB_APP_ID: '424242' }, now);
  const v = await verifyJwt(k.publicKey, jwt);
  assert.ok(v, 'signature verifies with the public key');
  assert.deepEqual(v.header, { alg: 'RS256', typ: 'JWT' });
  assert.equal(v.payload.iss, '424242');
  assert.equal(v.payload.iat, now - 60);
  assert.ok(v.payload.exp - v.payload.iat <= 600 && v.payload.exp > now);
  assert.equal(timingSafeEqual('abc', 'abc'), true);
  assert.equal(timingSafeEqual('abc', 'abd'), false);
  assert.equal(timingSafeEqual('abc', 'abcd'), false);
  assert.equal(timingSafeEqual(null, 'a'), false);
});

test('attribution: signed-in actions record the GitHub login (created_by, author, approved_by, linked_by, decision by); guests stay "guest"', async () => {
  const t = await setup();
  try {
    const a = t.jar();
    await t.signIn(a, 'code-alice');
    await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } });
    const q = (await a.json('/api/requests', { method: 'POST', body: { title: 'Attributed', description: '', criteria: ['works'] } })).json.request;
    assert.equal(q.created_by, 'alice');
    assert.equal(q.versions[0].author, 'alice');
    const ap = (await a.json(`/api/requests/${q.id}/approve`, { method: 'POST', body: { version: 1 } })).json.request;
    assert.equal(ap.versions[0].approved_by, 'alice');
    const link = (await a.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: 'https://github.com/alice/app/pull/7' } })).json.link;
    assert.equal(link.linked_by, 'alice');
    const rev = (await a.json('/api/reviews', { method: 'POST', body: { request_id: q.id, link_id: link.id } })).json.review;
    const dec = (await a.json(`/api/reviews/${rev.id}/items/C1`, { method: 'PUT', body: { state: 'supported', note: 'checked by hand' } })).json.review;
    assert.equal(dec.items[0].human.by, 'alice');
    const g = t.jar();
    const gq = (await g.json('/api/requests', { method: 'POST', body: { title: 'Guest', description: '', criteria: ['x'] } })).json.request;
    assert.equal(gq.created_by, 'guest');
    const ga = (await g.json(`/api/requests/${gq.id}/approve`, { method: 'POST', body: { version: 1 } })).json.request;
    assert.equal(ga.versions[0].approved_by, 'guest');
  } finally { t.restore(); }
});
