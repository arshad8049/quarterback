// KAN-132 (KAN-131 11534 item 1, "incorrect access" above cosmetics): production is a private beta and public signup is
// not authorized, so production must fail closed like staging when ALLOWED_GITHUB_LOGINS is unset, empty or blank.
// A forgotten or wiped secret must lock everyone out, never open sign-in to every GitHub account.
// Local, dev and test environments (CADENCE_ENV unset or anything other than staging/production) keep the open default.
// Fake GitHub only (ghfakes), no model calls, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './ghfakes.js';
import { ENABLED_ENV } from './ai-helpers.js';
import { loginAllowed, accessPolicy, BETA_NOT_ALLOWED_MESSAGE, BETA_RESTRICTED_LABEL } from '../worker/auth.js';

const EMPTY = [undefined, '', ' ', ' , '];
const noSessionCookie = r => !r.headers.getSetCookie().some(c => /^cad_session=[^;]+/.test(c) && !/^cad_session=;/.test(c));

test('policy: production with an unset, empty or blank list fails closed (restricted, closed, nobody allowed)', () => {
  for (const v of EMPTY) {
    const env = { CADENCE_ENV: 'production', ALLOWED_GITHUB_LOGINS: v };
    for (const login of ['alice', 'ALICE', 'anyone', '']) assert.equal(loginAllowed(env, login), false, `production ${JSON.stringify(v)} ${login}`);
    const p = accessPolicy(env);
    assert.equal(p.closed, true, `closed ${JSON.stringify(v)}`);
    assert.equal(p.restricted, true, `restricted ${JSON.stringify(v)}`);
  }
});

test('policy: production with a list is unchanged (listed logins case-insensitive, unlisted refused, not closed)', () => {
  const env = { CADENCE_ENV: 'production', ALLOWED_GITHUB_LOGINS: ' Alice , carol ' };
  assert.equal(loginAllowed(env, 'alice'), true);
  assert.equal(loginAllowed(env, 'CAROL'), true);
  assert.equal(loginAllowed(env, 'bob'), false);
  assert.equal(loginAllowed(env, ''), false);
  assert.deepEqual({ ...accessPolicy(env), list: undefined }, { list: undefined, restricted: true, closed: false });
});

test('policy: staging unchanged; local, dev and test environments keep the open default', () => {
  for (const v of EMPTY) {
    assert.equal(accessPolicy({ CADENCE_ENV: 'staging', ALLOWED_GITHUB_LOGINS: v }).closed, true);
    for (const e of [undefined, '', 'development', 'dev', 'test', 'local']) {
      const env = { ...(e === undefined ? {} : { CADENCE_ENV: e }), ALLOWED_GITHUB_LOGINS: v };
      assert.equal(loginAllowed(env, 'anyone'), true, `${String(e)} ${JSON.stringify(v)}`);
      assert.equal(accessPolicy(env).closed, false);
      assert.equal(accessPolicy(env).restricted, false);
    }
  }
  assert.equal(loginAllowed({ CADENCE_ENV: 'staging', ALLOWED_GITHUB_LOGINS: 'alice' }, 'alice'), true);
});

test('production with an empty list: session restricted with private-beta copy, no login_url, login and callback refuse everyone', async () => {
  for (const list of [undefined, '', '  ']) {
    const t = await setup({ envOver: { CADENCE_ENV: 'production', ...(list === undefined ? {} : { ALLOWED_GITHUB_LOGINS: list }) } });
    try {
      const g = t.jar();
      const s = (await g.json('/api/session')).json;
      assert.equal(s.auth.github, 'restricted', `list ${JSON.stringify(list)}`);
      assert.equal(s.auth.signed_in, false);
      assert.equal(s.auth.login_url, null);
      assert.equal(s.access, 'restricted');
      assert.equal(s.access_label, BETA_RESTRICTED_LABEL);
      assert.equal(s.access_message, BETA_NOT_ALLOWED_MESSAGE);
      const login = await g.fetch('/auth/github/login');
      assert.equal(login.status, 302);
      assert.equal(login.headers.get('location'), '/?auth_error=not_allowed');
      assert.equal(t.world.calls.length, 0, 'no GitHub call');
    } finally { t.restore(); }
  }
});

test('production: an OAuth flow started while listed and finished after the list was emptied is refused (no session, no workspace)', async () => {
  const t = await setup({ envOver: { CADENCE_ENV: 'production', ALLOWED_GITHUB_LOGINS: 'alice' } });
  try {
    const a = t.jar();
    const r = await a.fetch('/auth/github/login');
    const state = new URL(r.headers.get('location')).searchParams.get('state');
    t.env.ALLOWED_GITHUB_LOGINS = '';
    const cb = await a.fetch(`/auth/github/callback?code=code-alice&state=${encodeURIComponent(state)}`);
    assert.equal(cb.headers.get('location'), '/?auth_error=not_allowed');
    assert.ok(noSessionCookie(cb));
    assert.ok(!(t.ns.names.includes('gh:101') || t.ns.objects.has('gh:101')), 'the gh:101 workspace is not reached');
  } finally { t.restore(); }
});

test('production: an existing session is downgraded to guest on the next request once the list is emptied (cookie cleared)', async () => {
  const t = await setup({ envOver: { CADENCE_ENV: 'production', ALLOWED_GITHUB_LOGINS: 'alice,bob', ...ENABLED_ENV } });
  try {
    const b = t.jar();
    await t.signIn(b, 'code-bob');
    assert.equal((await b.json('/api/session')).json.auth.signed_in, true);
    t.env.ALLOWED_GITHUB_LOGINS = '';
    const before = t.ns.names.length;
    const s = await b.json('/api/session');
    assert.equal(s.json.auth.signed_in, false);
    assert.equal(s.json.user.id, 'guest');
    assert.ok(s.res.headers.getSetCookie().some(c => /^cad_session=;.*Max-Age=0/.test(c)), 'stale session cookie cleared');
    assert.ok(!t.ns.names.slice(before).includes('gh:202'), 'the gh:202 workspace is not reached');
  } finally { t.restore(); }
});
