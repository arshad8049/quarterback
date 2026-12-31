// KAN-146 RC2 staging run sheet Q2 / external tester guide: pin the CURRENT reconnect refusal for a repository that
// was quarantined (made private) and later made public again. This is a pin of existing behaviour, not a change: the
// tester guide tells testers such a repository cannot be reconnected and to use a new repository instead. If the
// refusal, its status, its code or its wording changes (for example a purge executor or a UI reconnect flow is
// approved), this test fails so the guide and the run sheet are updated in the same change.
//
// What a tester can hit today, after the repository is public again:
//   - UI "Reconnect" / "Add repository" (no reconnect flag)      -> 409 conflict, RECONNECT_EXPLICIT_MESSAGE
//   - API with reconnect: true                                   -> 409 conflict, RECONNECT_PENDING_MESSAGE
//   - the queued purge never completes on its own, so the pending refusal persists across restarts.
// Fake GitHub and fake storage only; no network, no model, dummy secrets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setup, pull } from './ghfakes.js';

const WS = 'gh:101';
const EXPLICIT = 'This repository is quarantined. Reconnecting starts a new connection and never restores the quarantined content: send reconnect: true to confirm.';
const PENDING = 'This repository is quarantined and its stored content is still held for a deletion review. It can be reconnected once that review is complete.';
const PRIVATE = { private: true, visibility: 'private' };
const PUBLIC = { private: false, visibility: 'public' };
const setInstalled = (t, id, fields) => { const d = t.world.installs[9001].repos.find(r => r.id === id); delete d.private; delete d.visibility; Object.assign(d, fields); };
const repoOf = async (a, id) => (await a.json('/api/repos')).json.repos.find(r => r.id === id);
const purgeQueue = t => (t.ns.instance(WS).state.github && t.ns.instance(WS).state.github.purge_queue) || [];

// Connect alice/app (GitHub App repo id 11) with one reviewed PR, make it private, read the review so the Worker
// rechecks GitHub and quarantines it, then make it public again.
async function quarantinedThenPublic(t) {
  const a = t.jar();
  await t.signIn(a, 'code-alice');
  const app = (await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } })).json.repo;
  assert.ok(app, 'precondition: alice/app connected');
  const q = (await a.json('/api/requests', { method: 'POST', body: { title: 'Q2 pin', description: '', criteria: ['works'], repo_id: app.id } })).json.request;
  await a.json(`/api/requests/${q.id}/approve`, { method: 'POST', body: { version: 1 } });
  const l = (await a.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: 'https://github.com/alice/app/pull/7' } })).json.link;
  const rv = (await a.json('/api/reviews', { method: 'POST', body: { request_id: q.id, link_id: l.id } })).json.review;
  assert.ok(rv, 'precondition: reviewed');
  setInstalled(t, 11, PRIVATE);
  t.ns.restart(WS);
  assert.equal((await a.json(`/api/reviews/${rv.id}/diff`)).status, 403);
  assert.equal((await repoOf(a, app.id)).status, 'quarantined', 'precondition: quarantined');
  assert.ok(purgeQueue(t).length >= 1, 'precondition: a purge is queued');
  setInstalled(t, 11, PUBLIC); // GitHub says public again
  t.ns.restart(WS);
  return { a, app };
}

// The same for a repository added by name (Repositories > Added manually, not in an App installation: octo/pub, id 31).
async function namedQuarantinedThenPublic(t) {
  const a = t.jar();
  await t.signIn(a, 'code-alice');
  t.world.pulls['octo/pub'] = [pull(3, { html_url: 'https://github.com/octo/pub/pull/3' })];
  const added = (await a.json('/api/repos', { method: 'POST', body: { full_name: 'octo/pub' } })).json.repo;
  assert.equal(added.source, 'github-public', 'precondition: added by name');
  const q = (await a.json('/api/requests', { method: 'POST', body: { title: 'Q2 pin named', description: '', criteria: ['works'], repo_id: added.id } })).json.request;
  await a.json(`/api/requests/${q.id}/approve`, { method: 'POST', body: { version: 1 } });
  const l = (await a.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: 'https://github.com/octo/pub/pull/3' } })).json.link;
  const rv = (await a.json('/api/reviews', { method: 'POST', body: { request_id: q.id, link_id: l.id } })).json.review;
  assert.ok(rv, 'precondition: reviewed');
  t.world.repoMeta['octo/pub'] = { ...PRIVATE, _owner_readable: true };
  assert.equal((await a.json(`/api/reviews/${rv.id}`)).status, 403);
  assert.equal((await repoOf(a, added.id)).status, 'quarantined', 'precondition: quarantined');
  delete t.world.repoMeta['octo/pub']; // public again
  t.ns.restart(WS);
  return { a, added };
}

const assertRefused = (r, message, label) => {
  assert.equal(r.status, 409, `${label}: ${r.text}`);
  assert.equal(r.json.error.code, 'conflict', label);
  assert.equal(r.json.error.message, message, label);
  assert.ok(!r.json.repo, `${label}: no repository returned`);
};

test('KAN-146 Q2 pin: the UI paths (no reconnect flag) are refused with the explicit-reconnect message', async () => {
  const t = await setup();
  try {
    const { a, app } = await quarantinedThenPublic(t);
    // The installations list offers a "Reconnect" button for the quarantined repo (connectable, connected_status quarantined).
    const inst = (await a.json('/api/github/installations?fresh=1')).json.installations.find(i => i.id === 9001);
    const row = inst.repos.find(r => r.id === 11);
    assert.equal(row.connectable, true);
    assert.equal(row.connected_status, 'quarantined');
    assertRefused(await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } }), EXPLICIT, 'App connect without reconnect');
    assertRefused(await a.json('/api/repos', { method: 'POST', body: { full_name: 'alice/app' } }), EXPLICIT, 'add by name without reconnect');
    assert.equal((await repoOf(a, app.id)).status, 'quarantined', 'not reactivated');
  } finally { t.restore(); }
});

test('KAN-146 Q2 pin: reconnect: true is refused with the pending deletion-review message, and stays refused', async () => {
  const t = await setup();
  try {
    const { a, app } = await quarantinedThenPublic(t);
    const before = (await a.json('/api/repos')).json.repos.length;
    for (let i = 0; i < 2; i++) {
      assertRefused(await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11, reconnect: true } }), PENDING, `App reconnect: true (pass ${i + 1})`);
      assertRefused(await a.json('/api/repos', { method: 'POST', body: { full_name: 'alice/app', reconnect: true } }), PENDING, `by-name reconnect: true (pass ${i + 1})`);
      // Nothing in the Worker completes the queued purge, so the refusal persists across restarts.
      assert.ok(purgeQueue(t).every(p => p.status !== 'completed'), 'the queued purge is never completed by the Worker');
      t.ns.restart(WS);
    }
    assert.equal((await repoOf(a, app.id)).status, 'quarantined', 'not reactivated');
    assert.equal((await a.json('/api/repos')).json.repos.length, before, 'no new record created');
  } finally { t.restore(); }
});

test('KAN-146 Q2 pin: the browser client never sends a reconnect flag (so a tester cannot reach the reconnect path from the UI)', () => {
  const src = readFileSync(new URL('../public/js/api.js', import.meta.url), 'utf8');
  assert.match(src, /connectRepo: \(installation_id, repo_id\) => call\('POST', '\/api\/github\/repos', \{ installation_id, repo_id \}\)/);
  assert.match(src, /addRepo: \(full_name\) => call\('POST', '\/api\/repos', \{ full_name \}\)/);
  assert.ok(!/reconnect/.test(src), 'api.js sends no reconnect flag');
});

test('KAN-146 Q2 pin: a repository added by name is refused the same way (no flag: explicit message; reconnect: true: pending message)', async () => {
  const t = await setup();
  try {
    const { a, added } = await namedQuarantinedThenPublic(t);
    assertRefused(await a.json('/api/repos', { method: 'POST', body: { full_name: 'octo/pub' } }), EXPLICIT, 'by-name add without reconnect');
    assertRefused(await a.json('/api/repos', { method: 'POST', body: { full_name: 'octo/pub', reconnect: true } }), PENDING, 'by-name reconnect: true');
    assert.equal((await repoOf(a, added.id)).status, 'quarantined', 'not reactivated');
  } finally { t.restore(); }
});
