// KAN-132 senior 11176: "Restrict staging access before real data, authentication secrets or live integrations.
// A fixture label does not prevent people from entering real requests."
// Sign-in allowlist (ALLOWED_GITHUB_LOGINS), staging fails closed, sessions re-checked on every request,
// and webhook delivery failures (503, no partial state, a manual redelivery is processed). Fake GitHub only, no model calls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, sendWebhook, pull, HEAD2 } from './ghfakes.js';
import { countingStorage } from './storefake.js';
import { ENABLED_ENV } from './ai-helpers.js';
import { loginAllowed, accessPolicy, NOT_ALLOWED_MESSAGE, RESTRICTED_LABEL } from '../worker/auth.js';

const noSessionCookie = r => !r.headers.getSetCookie().some(c => /^cad_session=[^;]+/.test(c) && !/^cad_session=;/.test(c));
const ghWorkspaceTouched = (t, uid) => t.ns.names.includes('gh:' + uid) || t.ns.objects.has('gh:' + uid);
const bobTokenUsedBeyondUser = t => t.world.calls.some(c => c.auth && /^Bearer u-202-/.test(c.auth) && !c.url.endsWith('/user'));

test('policy: comma-separated, trimmed, case-insensitive; staging and production with an empty list fail closed (KAN-132 11534)', () => {
  assert.equal(loginAllowed({ ALLOWED_GITHUB_LOGINS: ' Alice , carol ' }, 'ALICE'), true);
  assert.equal(loginAllowed({ ALLOWED_GITHUB_LOGINS: 'Alice,carol' }, 'Carol'), true);
  assert.equal(loginAllowed({ ALLOWED_GITHUB_LOGINS: 'Alice,carol' }, 'bob'), false);
  assert.equal(loginAllowed({ ALLOWED_GITHUB_LOGINS: 'alice' }, ''), false);
  for (const v of [undefined, '', ' ', ' , ']) {
    assert.equal(loginAllowed({ CADENCE_ENV: 'staging', ALLOWED_GITHUB_LOGINS: v }, 'alice'), false, `staging ${JSON.stringify(v)}`);
    assert.equal(accessPolicy({ CADENCE_ENV: 'staging', ALLOWED_GITHUB_LOGINS: v }).closed, true);
    assert.equal(loginAllowed({ CADENCE_ENV: 'production', ALLOWED_GITHUB_LOGINS: v }, 'anyone'), false, `production ${JSON.stringify(v)}`);
    assert.equal(accessPolicy({ CADENCE_ENV: 'production', ALLOWED_GITHUB_LOGINS: v }).closed, true);
  }
  assert.equal(accessPolicy({ CADENCE_ENV: 'staging', ALLOWED_GITHUB_LOGINS: 'alice' }).restricted, true);
  assert.equal(accessPolicy({ CADENCE_ENV: 'staging', ALLOWED_GITHUB_LOGINS: 'alice' }).closed, false);
  assert.equal(accessPolicy({ CADENCE_ENV: 'production', ALLOWED_GITHUB_LOGINS: 'alice' }).restricted, true);
  assert.equal(NOT_ALLOWED_MESSAGE, 'This staging environment is restricted to invited testers.');
  assert.equal(RESTRICTED_LABEL, 'Restricted staging — invited testers only');
});

test('an allowlisted login signs in; the session reports access "restricted"', async () => {
  const t = await setup({ envOver: { CADENCE_ENV: 'staging', ALLOWED_GITHUB_LOGINS: 'alice' } });
  try {
    const a = t.jar();
    const { callback } = await t.signIn(a, 'code-alice');
    assert.equal(callback.status, 302);
    assert.equal(callback.headers.get('location'), '/');
    assert.ok(a.cookies.get('cad_session'), 'session issued');
    const s = (await a.json('/api/session')).json;
    assert.equal(s.auth.signed_in, true);
    assert.equal(s.auth.github, 'on');
    assert.equal(s.user.login, 'alice');
    assert.equal(s.access, 'restricted');
    assert.equal(s.access_label, RESTRICTED_LABEL);
  } finally { t.restore(); }
});

test('a login not on the list: no session, no token stored, no workspace created, redirect /?auth_error=not_allowed', async () => {
  const t = await setup({ envOver: { CADENCE_ENV: 'staging', ALLOWED_GITHUB_LOGINS: 'alice' } });
  try {
    const b = t.jar();
    const { callback } = await t.signIn(b, 'code-bob');
    assert.equal(callback.status, 302);
    assert.equal(callback.headers.get('location'), '/?auth_error=not_allowed');
    assert.ok(noSessionCookie(callback), 'no cad_session cookie issued');
    assert.equal(b.cookies.get('cad_session'), undefined);
    assert.ok(callback.headers.getSetCookie().some(c => /^cad_oauth=;.*Max-Age=0/.test(c)), 'one-time oauth cookie cleared');
    assert.equal(ghWorkspaceTouched(t, 202), false, 'no gh:202 Durable Object (no workspace, no gh_auth)');
    assert.equal(bobTokenUsedBeyondUser(t), false, 'the token was used for GET /user only (no installations, no index registration)');
    const s = (await b.json('/api/session')).json;
    assert.equal(s.auth.signed_in, false);
    assert.equal(s.user.id, 'guest');
    assert.equal(s.workspace.kind, 'guest');
    assert.equal(s.access, 'restricted');
    assert.equal(ghWorkspaceTouched(t, 202), false);
  } finally { t.restore(); }
});

test('case-insensitive match: "ALICE" on the list lets alice in', async () => {
  const t = await setup({ envOver: { CADENCE_ENV: 'staging', ALLOWED_GITHUB_LOGINS: ' ALICE , someone-else ' } });
  try {
    const a = t.jar();
    const { callback } = await t.signIn(a, 'code-alice');
    assert.equal(callback.headers.get('location'), '/');
    assert.equal((await a.json('/api/session')).json.auth.signed_in, true);
  } finally { t.restore(); }
});

test('staging with an empty list fails closed: auth.github "restricted", no login_url, login and callback refuse everyone', async () => {
  for (const list of [undefined, '', '  ']) {
    const t = await setup({ envOver: { CADENCE_ENV: 'staging', ...(list === undefined ? {} : { ALLOWED_GITHUB_LOGINS: list }) } });
    try {
      const g = t.jar();
      const s = (await g.json('/api/session')).json;
      assert.equal(s.auth.github, 'restricted', `list ${JSON.stringify(list)}`);
      assert.equal(s.auth.signed_in, false);
      assert.equal(s.auth.login_url, null);
      assert.equal(s.access, 'restricted');
      const login = await g.fetch('/auth/github/login');
      assert.equal(login.status, 302);
      assert.equal(login.headers.get('location'), '/?auth_error=not_allowed');
      assert.equal(t.world.calls.length, 0, 'no GitHub call');
    } finally { t.restore(); }
  }
  // A flow started while alice was listed and finished after the list was emptied is refused too.
  const t = await setup({ envOver: { CADENCE_ENV: 'staging', ALLOWED_GITHUB_LOGINS: 'alice' } });
  try {
    const a = t.jar();
    const r = await a.fetch('/auth/github/login');
    const state = new URL(r.headers.get('location')).searchParams.get('state');
    t.env.ALLOWED_GITHUB_LOGINS = '';
    const cb = await a.fetch(`/auth/github/callback?code=code-alice&state=${encodeURIComponent(state)}`);
    assert.equal(cb.headers.get('location'), '/?auth_error=not_allowed');
    assert.ok(noSessionCookie(cb));
    assert.equal(ghWorkspaceTouched(t, 101), false);
  } finally { t.restore(); }
});

test('production with an empty list fails closed (KAN-132 11534; was open): nobody signs in; access "restricted"', async () => {
  for (const over of [{}, { ALLOWED_GITHUB_LOGINS: '' }]) {
    const t = await setup({ envOver: { CADENCE_ENV: 'production', ...over } });
    try {
      const b = t.jar();
      const login = await b.fetch('/auth/github/login');
      assert.equal(login.headers.get('location'), '/?auth_error=not_allowed');
      const s = (await b.json('/api/session')).json;
      assert.equal(s.auth.signed_in, false);
      assert.equal(s.auth.github, 'restricted');
      assert.equal(s.access, 'restricted');
    } finally { t.restore(); }
  }
});
test('a dev/local environment (CADENCE_ENV unset) with an empty list stays open: any GitHub user signs in', async () => {
  const t = await setup({ envOver: { CADENCE_ENV: undefined } });
  try {
    const b = t.jar();
    const { callback } = await t.signIn(b, 'code-bob');
    assert.equal(callback.headers.get('location'), '/');
    const s = (await b.json('/api/session')).json;
    assert.equal(s.auth.signed_in, true);
    assert.equal(s.access, 'open');
  } finally { t.restore(); }
});

test('an existing session for a login removed from the list is downgraded to guest on the next request (cookie cleared)', async () => {
  const t = await setup({ envOver: { CADENCE_ENV: 'staging', ALLOWED_GITHUB_LOGINS: 'alice,bob', ...ENABLED_ENV } });
  try {
    const b = t.jar();
    await t.signIn(b, 'code-bob');
    assert.equal((await b.json('/api/session')).json.auth.signed_in, true);
    t.env.ALLOWED_GITHUB_LOGINS = 'alice';
    const before = t.ns.names.length;
    const s = await b.json('/api/session');
    assert.equal(s.json.auth.signed_in, false);
    assert.equal(s.json.user.id, 'guest');
    assert.equal(s.json.workspace.kind, 'guest');
    assert.ok(s.res.headers.getSetCookie().some(c => /^cad_session=;.*Max-Age=0/.test(c)), 'stale session cookie cleared');
    assert.ok(!t.ns.names.slice(before).includes('gh:202'), 'the gh:202 workspace is not reached');
  } finally { t.restore(); }
});

test('a non-allowlisted session cannot reach GitHub or AI endpoints: guest answers (sign_in_required / not_signed_in), zero fetches', async () => {
  const t = await setup({ envOver: { CADENCE_ENV: 'staging', ALLOWED_GITHUB_LOGINS: 'alice,bob', ...ENABLED_ENV } });
  try {
    const b = t.jar();
    await t.signIn(b, 'code-bob');
    t.env.ALLOWED_GITHUB_LOGINS = 'alice';
    // keep presenting the old (validly signed) cookie on every call
    const cookie = b.cookies.get('cad_session');
    const as = async (path, opts) => { b.cookies.set('cad_session', cookie); return b.json(path, opts); };
    const calls = t.world.calls.length;
    const inst = await as('/api/github/installations');
    assert.equal(inst.status, 401);
    assert.equal(inst.json.error.code, 'not_signed_in');
    const conn = await as('/api/github/repos', { method: 'POST', body: { installation_id: 9002, repo_id: 21 } });
    assert.equal(conn.status, 401);
    const add = await as('/api/repos', { method: 'POST', body: { full_name: 'bob/tool' } });
    assert.equal(add.json.error.code, 'sign_in_required');
    const imp = await as('/api/imports', { method: 'POST', body: { pr_url: 'https://github.com/bob/tool/pull/1' } });
    assert.equal(imp.json.error.code, 'sign_in_required');
    const ai = await as('/api/ai');
    assert.ok(((ai.json.ai || ai.json).reasons || []).some(r => r.code === 'sign_in_required'), JSON.stringify(ai.json));
    const run = await as('/api/reviews/rev_whatever/ai', { method: 'POST', body: {} });
    assert.equal(run.status, 403);
    assert.equal(run.json.error.code, 'sign_in_required');
    assert.equal(t.world.calls.length, calls, 'no GitHub call');
  } finally { t.restore(); }
});

// ---------- webhook delivery failures (senior 11176: the missing test; senior 11199: GitHub does not redeliver on its own) ----------
test('webhook delivery failure: storage fails mid-processing -> 503 delivery_failed (shown in Recent Deliveries), nothing partial stored, a manual redelivery with the same id is processed', async () => {
  const t = await setup();
  try {
    // alice's workspace on transactional storage that can fail on demand
    const storage = countingStorage();
    t.ns.objects.set('gh:101', { ctx: { storage }, instance: null });
    const a = t.jar();
    await t.signIn(a, 'code-alice');
    assert.ok((await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } })).status < 300);
    const payload = { action: 'opened', installation: { id: 9001 }, repository: { id: 11, full_name: 'alice/app', private: false, visibility: 'public' }, pull_request: pull(8, { head: { sha: HEAD2 }, title: 'Retried' }) };
    const before = storage.snapshot();
    storage.setFailOn(op => op === 'put');
    const r1 = await sendWebhook(t, 'pull_request', payload, { delivery: 'retry-1' });
    assert.equal(r1.status, 503, `503 so the failure shows in Recent Deliveries for the operator to redeliver, got ${r1.status}`);
    assert.equal(r1.json.error.code, 'delivery_failed');
    assert.equal(r1.json.failed, 1);
    storage.setFailOn(null);
    assert.equal(storage.snapshot(), before, 'no partial state stored');
    assert.ok(!(await a.json('/api/inbox')).json.entries.some(e => e.number === 8), 'nothing applied in memory either');
    // The operator redelivers the same X-GitHub-Delivery (GitHub does not do it automatically): processed, not deduped as seen.
    const r2 = await sendWebhook(t, 'pull_request', payload, { delivery: 'retry-1' });
    assert.equal(r2.status, 200);
    assert.notEqual(r2.json.duplicate, true, 'not deduped after a failure');
    assert.equal(r2.json.delivered, 1);
    assert.ok((await a.json('/api/inbox')).json.entries.some(e => e.number === 8 && e.title === 'Retried'));
    // Once processed, a further replay is a duplicate.
    const r3 = await sendWebhook(t, 'pull_request', payload, { delivery: 'retry-1' });
    assert.equal(r3.json.duplicate, true);
  } finally { t.restore(); }
});

test('webhook delivery failure on installation deleted: the index keeps the mapping, so the redelivery still revokes', async () => {
  const t = await setup();
  try {
    const storage = countingStorage();
    t.ns.objects.set('gh:101', { ctx: { storage }, instance: null });
    const a = t.jar();
    await t.signIn(a, 'code-alice');
    await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } });
    const payload = { action: 'deleted', installation: { id: 9001, account: { login: 'alice' } } };
    storage.setFailOn(op => op === 'put');
    const r1 = await sendWebhook(t, 'installation', payload, { delivery: 'del-1' });
    assert.equal(r1.status, 503, `got ${r1.status}`);
    storage.setFailOn(null);
    assert.equal((await a.json('/api/repos')).json.repos[0].status, 'active', 'not half-revoked');
    const r2 = await sendWebhook(t, 'installation', payload, { delivery: 'del-1' });
    assert.equal(r2.status, 200);
    assert.equal(r2.json.delivered, 1, 'the redelivery still reaches the workspace');
    assert.equal((await a.json('/api/repos')).json.repos[0].status, 'revoked');
  } finally { t.restore(); }
});
