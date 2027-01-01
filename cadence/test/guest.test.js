// KAN-135 senior ruling E (KAN-131 comment 11175): GitHub sign-in before customer data is saved on the server;
// guest (anonymous) workspaces are demo-only, synthetic, isolated and disposable; no automatic adoption of
// guest records; every protected operation on a GitHub-connected repo re-verifies account + repo access.
// Fake GitHub only (test/ghfakes.js): every network call is recorded in world.calls, unknown URLs throw.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './ghfakes.js';
import { route } from '../worker/domain.js';
import { makeDeps, fakeGitHub } from './helpers.js';

const SIGN_IN_MSG = 'Sign in with GitHub to review real repositories. Guest demos use sample data only.';
const DEMO_LABEL = 'Demo workspace — sample data, deleted after 24 hours of inactivity';
const DAY = 24 * 3600 * 1000;
const ghCalls = t => t.world.calls.filter(c => c.url.startsWith('https://api.github.com/') || c.url.startsWith('https://github.com/'));

function signInRequired(r, what) {
  assert.equal(r.status, 401, `${what}: ${JSON.stringify(r.json)}`);
  assert.equal(r.json.error.code, 'sign_in_required', what);
  assert.equal(r.json.error.message, SIGN_IN_MSG, what);
}

// Real-GitHub data written into a guest workspace before ruling E (existing staging data): a public repo,
// an approved request linked to a real PR, and a due queued inbox refresh. Built with the domain code and
// the offline helpers fake, never the world fake, so world.calls stays empty.
async function legacyRealData(inst) {
  const deps = makeDeps({ fetchGitHub: fakeGitHub() });
  const call = (method, path, body) => route(inst.state, { method, path, body }, deps);
  const repo = (await call('POST', '/api/repos', { full_name: 'octo/demo' })).json.repo;
  const q = (await call('POST', '/api/requests', { title: 'Legacy real', description: '', criteria: ['x'] })).json.request;
  await call('POST', `/api/requests/${q.id}/approve`, { version: 1 });
  const link = (await call('POST', `/api/requests/${q.id}/links`, { pr_url: 'https://github.com/octo/demo/pull/7' })).json.link;
  const rev = (await call('POST', '/api/reviews', { request_id: q.id, link_id: link.id })).json.review;
  inst.state.jobs = [{ id: 'job_aaaaaaaaaaaa', kind: 'inbox-refresh', repo_id: repo.id, status: 'queued', created_at: '2026-12-23T09:00:00Z', run_after: '2000-01-01T00:00:00Z', cancelled_reason: null }];
  await inst.persist();
  return { repo, q, link, rev };
}

for (const on of [false, true]) {
  test(`guest (${on ? 'sign-in on, not signed in' : 'sign-in off'}): every real-GitHub path answers 401 sign_in_required and makes no GitHub call`, async () => {
    const t = await setup({ on });
    try {
      const g = t.jar();
      const s = (await g.json('/api/session')).json;
      assert.equal(s.workspace.kind, 'guest');
      assert.equal(s.workspace.demo, true);
      assert.equal(s.workspace.label, DEMO_LABEL);
      const name = g.cookies.get('cad_ws');
      const before = ghCalls(t).length;

      signInRequired(await g.json('/api/repos', { method: 'POST', body: { full_name: 'octo/pub' } }), 'add public repo');
      signInRequired(await g.json('/api/imports', { method: 'POST', body: { pr_url: 'https://github.com/octo/pub/pull/3' } }), 'import real PR');
      const q = (await g.json('/api/requests', { method: 'POST', body: { title: 'Guest typed this', description: 'free text', criteria: ['c1'] } })).json.request;
      await g.json(`/api/requests/${q.id}/approve`, { method: 'POST', body: { version: 1 } });
      signInRequired(await g.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: 'https://github.com/octo/pub/pull/3' } }), 'link real PR');
      signInRequired(await g.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: 'https://github.com/alice/app/pull/7/files' } }), 'link real PR (files tab)');

      // Existing (pre-ruling) real data in a guest workspace: nothing re-fetches GitHub.
      const legacy = await legacyRealData(t.ns.instance(name));
      signInRequired(await g.json('/api/reviews', { method: 'POST', body: { request_id: legacy.q.id, link_id: legacy.link.id } }), 'review real link');
      signInRequired(await g.json(`/api/requests/${legacy.q.id}/links/${legacy.link.id}/rereview`, { method: 'POST' }), 're-review real link');
      signInRequired(await g.json('/api/inbox/refresh', { method: 'POST', body: { repo_id: legacy.repo.id } }), 'refresh real repo');
      const inbox = (await g.json('/api/inbox')).json; // runs due queued jobs
      assert.equal(inbox.jobs.length, 0, 'the queued real refresh is cancelled, not run');
      await g.json('/api/fixtures/seed', { method: 'POST' });
      const all = (await g.json('/api/inbox/refresh', { method: 'POST', body: {} })).json;
      const byName = Object.fromEntries(all.results.map(r => [r.full_name, r]));
      assert.equal(byName['fixture/invoice-js'].status, 'refreshed');
      assert.equal(byName['octo/demo'].status, 'error');
      assert.equal(byName['octo/demo'].error.code, 'sign_in_required');
      assert.equal(byName['octo/demo'].error.message, SIGN_IN_MSG);
      assert.equal(ghCalls(t).length, before, 'no GitHub fetch for a guest: ' + JSON.stringify(ghCalls(t).slice(before).map(c => c.url)));

      // Free text the guest typed is kept in the disposable demo workspace.
      assert.deepEqual((await g.json('/api/requests')).json.requests.map(r => r.title).sort(), ['Add shipping without changing tax rounding', 'Guest typed this', 'Legacy real']);
    } finally { t.restore(); }
  });
}

test('guest demo flows on fixture PRs keep working: import, link, review, fix push, re-review', async () => {
  const t = await setup({ on: false });
  try {
    const g = t.jar();
    await g.json('/api/session');
    const imp = await g.json('/api/imports', { method: 'POST', body: { pr_url: 'fixture:invoice-js#1' } });
    assert.equal(imp.status, 201, JSON.stringify(imp.json));
    assert.equal(imp.json.request.mode, 'retrospective');
    const q = (await g.json('/api/requests', { method: 'POST', body: { title: 'Demo', description: '', criteria: ['Existing tests keep running; none are skipped.'] } })).json.request;
    await g.json(`/api/requests/${q.id}/approve`, { method: 'POST', body: { version: 1 } });
    const link = await g.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: 'fixture:invoice-js#1' } });
    assert.equal(link.status, 201);
    const rev = await g.json('/api/reviews', { method: 'POST', body: { request_id: q.id, link_id: link.json.link.id } });
    assert.equal(rev.status, 201);
    assert.equal((await g.json(`/api/reviews/${rev.json.review.id}/diff`)).status, 200);
    assert.equal((await g.json(`/api/reviews/${rev.json.review.id}/export`)).status, 200);
    assert.equal((await g.json('/api/fixtures/push', { method: 'POST', body: { pr_url: 'fixture:invoice-js#1' } })).status, 200);
    const rr = await g.json(`/api/requests/${q.id}/links/${link.json.link.id}/rereview`, { method: 'POST' });
    assert.equal(rr.status, 201, JSON.stringify(rr.json));
    assert.equal(ghCalls(t).length, 0);
  } finally { t.restore(); }
});

test('guest workspaces are disposable: each write sets/refreshes a 24 h alarm; the alarm deletes everything after 24 h idle', async () => {
  const t = await setup({ on: false });
  try {
    const g = t.jar();
    await g.json('/api/session');
    const name = g.cookies.get('cad_ws');
    const inst = t.ns.instance(name);
    const ctx = t.ns.ctx(name);
    let clock = Date.parse('2026-12-23T10:00:00Z');
    inst.now = () => clock;
    await g.json('/api/requests', { method: 'POST', body: { title: 'Typed by a guest', description: '', criteria: ['x'] } });
    assert.equal(ctx.alarm, clock + DAY, 'first write schedules deletion 24 h later');
    clock += 3600e3;
    await g.json('/api/fixtures/seed', { method: 'POST' });
    assert.equal(ctx.alarm, clock + DAY, 'a later write refreshes it');
    const writeAt = clock;
    clock += 3600e3;
    await g.json('/api/requests');
    assert.equal(ctx.alarm, writeAt + DAY, 'reads do not move it');
    // An early alarm (e.g. scheduled before a refresh) only reschedules.
    clock = writeAt + DAY - 1000;
    await inst.alarm();
    assert.ok(ctx.map.size > 0, 'not deleted before 24 h of inactivity');
    assert.equal(ctx.alarm, writeAt + DAY);
    clock = writeAt + DAY + 1;
    await inst.alarm();
    assert.equal(ctx.map.size, 0, 'deleteAll() after 24 h idle');
    assert.equal(ctx.alarm, null);
    assert.deepEqual((await g.json('/api/requests')).json.requests, [], 'nothing left, also not in memory');
    t.ns.restart(name);
    assert.deepEqual((await g.json('/api/requests')).json.requests, []);
  } finally { t.restore(); }
});

test('a guest workspace from before ruling E (no alarm yet) gets one on its next visit', async () => {
  const t = await setup({ on: false });
  try {
    const g = t.jar();
    await g.json('/api/requests', { method: 'POST', body: { title: 'Old', description: '', criteria: ['x'] } });
    const name = g.cookies.get('cad_ws');
    const ctx = t.ns.ctx(name);
    ctx.alarm = null;
    t.ns.restart(name);
    await g.json('/api/requests');
    assert.ok(ctx.alarm > Date.now() + DAY - 60e3 && ctx.alarm <= Date.now() + DAY + 60e3, String(ctx.alarm));
  } finally { t.restore(); }
});

test('signed-in workspaces never auto-delete: no alarm on writes, and a stray alarm deletes nothing', async () => {
  const t = await setup();
  try {
    const a = t.jar();
    await t.signIn(a, 'code-alice');
    await a.json('/api/requests', { method: 'POST', body: { title: 'Customer data', description: '', criteria: ['x'] } });
    const ctx = t.ns.ctx('gh:101');
    assert.equal(ctx.alarm, null);
    const s = (await a.json('/api/session')).json;
    assert.equal(s.workspace.kind, 'github');
    assert.ok(!s.workspace.demo);
    assert.equal(s.workspace.label, undefined);
    const inst = t.ns.instance('gh:101');
    inst.now = () => Date.now() + 30 * DAY;
    await inst.alarm();
    assert.deepEqual((await a.json('/api/requests')).json.requests.map(r => r.title), ['Customer data']);
  } finally { t.restore(); }
});

test('no automatic adoption: signing in copies nothing from the guest workspace, which stays untouched', async () => {
  const t = await setup();
  try {
    const b = t.jar();
    await b.json('/api/requests', { method: 'POST', body: { title: 'Guest draft', description: 'typed as guest', criteria: ['x'] } });
    await b.json('/api/fixtures/seed', { method: 'POST' });
    const guestName = b.cookies.get('cad_ws');
    const snapshot = structuredClone([...t.ns.ctx(guestName).map]);
    const guestAlarm = t.ns.ctx(guestName).alarm;
    await t.signIn(b, 'code-alice');
    const from = t.ns.names.length;
    for (const p of ['/api/session', '/api/requests', '/api/reviews', '/api/repos', '/api/overview', '/api/inbox']) {
      const r = (await b.json(p)).json;
      assert.ok(!JSON.stringify(r).includes('Guest draft'), p + ' shows guest data');
      assert.ok(!JSON.stringify(r).includes('Add shipping without changing tax rounding'), p + ' shows the guest demo');
    }
    assert.deepEqual((await b.json('/api/requests')).json.requests, []);
    assert.deepEqual((await b.json('/api/repos')).json.repos, []);
    assert.ok(!t.ns.names.slice(from).includes(guestName), 'signed-in requests never open the guest Durable Object');
    const gh = JSON.stringify([...t.ns.ctx('gh:101').map]);
    assert.ok(!gh.includes('Guest draft') && !gh.includes('typed as guest'), 'nothing copied into the GitHub workspace storage');
    assert.deepEqual(structuredClone([...t.ns.ctx(guestName).map]), snapshot, 'guest storage unchanged by sign-in');
    assert.equal(t.ns.ctx(guestName).alarm, guestAlarm);
    await b.json('/auth/logout', { method: 'POST', headers: { origin: 'https://cadence-staging.example' } });
    assert.deepEqual((await b.json('/api/requests')).json.requests.map(r => r.title).sort(), ['Add shipping without changing tax rounding', 'Guest draft']);
  } finally { t.restore(); }
});

test('signed in: re-review, diff, export, export.json, decisions, evidence and AI re-verify repo access for GitHub-connected repos', async () => {
  const t = await setup();
  try {
    const a = t.jar();
    await t.signIn(a, 'code-alice');
    const repo = (await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } })).json.repo;
    const q = (await a.json('/api/requests', { method: 'POST', body: { title: 'R', description: '', criteria: ['x'], repo_id: repo.id } })).json.request;
    await a.json(`/api/requests/${q.id}/approve`, { method: 'POST', body: { version: 1 } });
    const link = (await a.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: 'https://github.com/alice/app/pull/7' } })).json.link;
    const rev = (await a.json('/api/reviews', { method: 'POST', body: { request_id: q.id, link_id: link.id } })).json.review;
    for (const p of [`/api/reviews/${rev.id}/diff`, `/api/reviews/${rev.id}/export`, `/api/reviews/${rev.id}/export.json`]) assert.equal((await a.json(p)).status, 200, p);
    const membership = () => t.world.calls.filter(c => /\/user\/installations\/9001\/repositories/.test(c.url)).length;
    const m0 = membership();
    t.world.installs[9001].repos = t.world.installs[9001].repos.filter(r => r.id !== 11);
    t.ns.instance('gh:101').now = () => Date.now() + 5 * 60e3 + 1000;
    const ops = [
      ['POST', `/api/requests/${q.id}/links/${link.id}/rereview`, undefined],
      ['GET', `/api/reviews/${rev.id}/diff`, undefined],
      ['GET', `/api/reviews/${rev.id}/export`, undefined],
      ['GET', `/api/reviews/${rev.id}/export.json`, undefined],
      ['PUT', `/api/reviews/${rev.id}/items/C1`, { state: 'supported', note: 'looked at it' }],
      ['POST', `/api/reviews/${rev.id}/evidence`, { schema: 'qb-review-evidence/1', binding: { status: 'bound' }, criteria: [] }],
      ['POST', `/api/reviews/${rev.id}/ai`, undefined],
    ];
    for (const [method, p, body] of ops) {
      const r = await a.json(p, { method, ...(body ? { body } : {}) });
      assert.equal(r.status, 403, `${method} ${p}: ${r.status} ${r.text.slice(0, 200)}`);
      assert.equal(r.json.error.code, 'repo_access_revoked', p);
    }
    assert.equal(membership(), m0 + 1, 'membership re-read once the 5-minute cache expired');
    assert.equal((await a.json('/api/repos')).json.repos[0].status, 'removed');
    // KAN-146 11620 S9(b) supersedes "reading the stored review summary stays possible": a removed record's history is
    // withheld like a quarantined one. Deleting the review stays possible (it removes data).
    assert.equal((await a.json(`/api/reviews/${rev.id}`)).status, 403);
    assert.equal((await a.json(`/api/reviews/${rev.id}`, { method: 'DELETE' })).status, 200);
  } finally { t.restore(); }
});
