// KAN-146 senior 11628: quarantine and supersede are terminal. A later uninstall (installation deleted) or individual
// removal (installation_repositories removed) must never overwrite a quarantined record's status with revoked or
// removed, because the App connect path would then treat it as an ordinary existing record, skip the quarantine
// reconnect rules and reactivate it. When one GitHub id has a held historical record and a current record, removal
// must reach the current eligible binding. Unsuspend restores only records still suspended. Fake GitHub, fake
// storage, dummy secrets; no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, sendWebhook, pull } from './ghfakes.js';

const WS = 'gh:101';
const REQ_TITLE = 'HELD_REQUEST_11628';
const ws = t => t.ns.instance(WS);
const purgeQueue = t => (ws(t).state.github && ws(t).state.github.purge_queue) || [];
const PRIVATE = { private: true, visibility: 'private' };
const PUBLIC = { private: false, visibility: 'public' };
const listed = (t, id) => t.world.installs[9001].repos.find(r => r.id === id);
const setInstalled = (t, id, fields) => { const d = listed(t, id); delete d.private; delete d.visibility; Object.assign(d, fields); };
const rec = (t, id) => ws(t).state.repos.find(r => r.id === id);

async function appWorld(t) {
  const a = t.jar();
  await t.signIn(a, 'code-alice');
  t.world.pulls['alice/lib'] = [pull(9, { html_url: 'https://github.com/alice/lib/pull/9', title: 'Public lib change' })];
  const app = (await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } })).json.repo;
  const lib = (await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 13 } })).json.repo;
  const q = (await a.json('/api/requests', { method: 'POST', body: { title: REQ_TITLE, description: '', criteria: ['works'], repo_id: app.id } })).json.request;
  await a.json(`/api/requests/${q.id}/approve`, { method: 'POST', body: { version: 1 } });
  const link = (await a.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: 'https://github.com/alice/app/pull/7' } })).json.link;
  const rev = (await a.json('/api/reviews', { method: 'POST', body: { request_id: q.id, link_id: link.id } })).json.review;
  const lq = (await a.json('/api/requests', { method: 'POST', body: { title: 'LIB_REQUEST_11628', description: '', criteria: ['works'], repo_id: lib.id } })).json.request;
  assert.ok(app && lib && q && link && rev && lq, 'world built');
  assert.equal((await a.json(`/api/reviews/${rev.id}`)).status, 200, 'warm');
  return { a, app, lib, q, link, rev, lq };
}

async function quarantineApp(t, w) {
  setInstalled(t, 11, PRIVATE);
  t.ns.restart(WS);
  assert.equal((await w.a.json(`/api/reviews/${w.rev.id}`)).status, 403);
  assert.equal(rec(t, w.app.id).status, 'quarantined', 'precondition: quarantined');
  assert.equal(purgeQueue(t).filter(p => p.repo_id === w.app.id).length, 1, 'precondition: one queued disposition');
}

const MODES = {
  uninstall: async t => {
    t.world.userInstalls[101] = [];
    const r = await sendWebhook(t, 'installation', { action: 'deleted', installation: { id: 9001, account: { login: 'alice' } } });
    assert.equal(r.json.delivered, 1);
  },
  removal: async t => {
    const saved = t.world.installs[9001].repos.find(r => r.id === 11);
    t.world.installs[9001].repos = t.world.installs[9001].repos.filter(r => r.id !== 11);
    const r = await sendWebhook(t, 'installation_repositories', { action: 'removed', installation: { id: 9001, account: { login: 'alice' } }, repositories_removed: [{ id: 11, full_name: 'alice/app' }] });
    assert.equal(r.json.delivered, 1);
    return saved;
  },
};
// Puts id 11 back in the installation (reinstall / re-add), listed as public.
function restore(t, name, saved) {
  if (name === 'uninstall') t.world.userInstalls[101] = [9001];
  else if (!listed(t, 11)) t.world.installs[9001].repos.push(saved);
  setInstalled(t, 11, PUBLIC);
}

async function assertBlocked(t, w, jar, label) {
  for (const p of [`/api/requests/${w.q.id}`, `/api/reviews/${w.rev.id}`]) {
    const r = await jar.json(p);
    assert.equal(r.status, 403, `${label}: ${p} ${r.status} ${r.text.slice(0, 160)}`);
    assert.ok(!r.text.includes(REQ_TITLE), `${label}: ${p} leaks`);
  }
  for (const p of ['/api/requests', '/api/reviews']) {
    const r = await jar.json(p);
    for (const s of [REQ_TITLE, w.q.id, w.rev.id]) assert.ok(!r.text.includes(s), `${label}: ${p} lists ${s}`);
  }
}

for (const name of Object.keys(MODES)) {
  test(`11628 ${name} after quarantine: stays quarantined (same record, same disposition); same-id public reconnect follows the quarantine rules and never reactivates it`, async () => {
    const t = await setup();
    try {
      const w = await appWorld(t);
      await quarantineApp(t, w);
      const purgeBefore = structuredClone(purgeQueue(t));
      const saved = await MODES[name](t);
      const r0 = rec(t, w.app.id);
      assert.equal(r0.status, 'quarantined', `${name} must not overwrite quarantined (got ${r0.status})`);
      assert.equal(r0.github_repo_id, 11, 'identity unchanged');
      assert.deepEqual(purgeQueue(t), purgeBefore, 'queued disposition unchanged');
      // reload: restart the object and a new browser session
      t.ns.restart(WS);
      const b = t.jar(); await t.signIn(b, 'code-alice');
      await assertBlocked(t, w, b, `${name} after reload`);
      assert.equal((await b.json(`/api/requests/${w.lq.id}`)).status, name === 'uninstall' ? 403 : 200, 'lib follows its own status');
      // explicit same-id public listing again
      restore(t, name, saved || listed(t, 11) || { id: 11, full_name: 'alice/app', default_branch: 'main' });
      const plain = await b.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } });
      assert.equal(plain.status, 409, `${name}: plain connect must hit the quarantine rules: ${plain.status} ${plain.text.slice(0, 200)}`);
      const pending = await b.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11, reconnect: true } });
      assert.equal(pending.status, 409, `${name}: explicit reconnect while the disposition is queued: ${pending.text.slice(0, 200)}`);
      assert.equal(rec(t, w.app.id).status, 'quarantined', 'not reactivated');
      await assertBlocked(t, w, b, `${name} after refused reconnect`);
      purgeQueue(t).forEach(p => { p.status = 'completed'; });
      const rc = await b.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11, reconnect: true } });
      assert.equal(rc.status, 201, rc.text.slice(0, 200));
      assert.notEqual(rc.json.repo.id, w.app.id, 'a fresh record, never the held one');
      assert.equal(rc.json.repo.github_repo_id, 11);
      assert.equal(rc.json.repo.generation, 2);
      assert.equal(rc.json.repo.previous_repo_id, w.app.id);
      assert.equal(rec(t, w.app.id).status, 'quarantined', 'held record stays quarantined');
      await assertBlocked(t, w, b, `${name} after reconnect`);
    } finally { t.restore(); }
  });

  test(`11628 ${name}: with a held historical record and a current record for the same GitHub id, the current binding is reached and the held one keeps quarantined`, async () => {
    const t = await setup();
    try {
      const w = await appWorld(t);
      await quarantineApp(t, w);
      setInstalled(t, 11, PUBLIC);
      purgeQueue(t).forEach(p => { p.status = 'completed'; });
      const cur = (await w.a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11, reconnect: true } })).json.repo;
      assert.equal(cur.generation, 2, 'precondition: current generation 2');
      await MODES[name](t);
      assert.equal(rec(t, w.app.id).status, 'quarantined', 'historical record keeps quarantined');
      assert.equal(rec(t, cur.id).status, name === 'uninstall' ? 'revoked' : 'removed', 'current binding reached');
      await assertBlocked(t, w, w.a, name);
    } finally { t.restore(); }
  });
}

test('11628 superseded is terminal: an uninstall or removal does not overwrite it', async () => {
  const t = await setup();
  try {
    const w = await appWorld(t);
    const st = ws(t).state;
    const sup = { id: 'repo_sup11628', full_name: 'alice/app', source: 'github-app', installation_id: 9001, github_repo_id: 11, status: 'superseded', status_reason: 'kept', added_at: '2026-01-01T00:00:00.000Z' };
    st.repos.unshift(sup);
    await MODES.removal(t);
    assert.equal(rec(t, sup.id).status, 'superseded', 'removal leaves superseded');
    assert.equal(rec(t, w.app.id).status, 'removed', 'removal reaches the current binding');
    t.world.userInstalls[101] = [];
    await MODES.uninstall(t);
    assert.equal(rec(t, sup.id).status, 'superseded', 'uninstall leaves superseded');
  } finally { t.restore(); }
});

test('11628 control: suspended -> removed -> unsuspend restores only records still suspended; removed and quarantined stay held', async () => {
  const t = await setup();
  try {
    const w = await appWorld(t);
    // a third repository in the installation that is quarantined before the suspension
    t.world.installs[9001].repos.push({ id: 14, full_name: 'alice/q', default_branch: 'main', ...PUBLIC });
    const qr = (await w.a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 14 } })).json.repo;
    ws(t).state.repos.find(r => r.id === qr.id).status = 'quarantined';
    const susp = await sendWebhook(t, 'installation', { action: 'suspend', installation: { id: 9001, account: { login: 'alice' } } });
    assert.equal(susp.json.delivered, 1);
    assert.equal(rec(t, w.app.id).status, 'suspended');
    assert.equal(rec(t, w.lib.id).status, 'suspended');
    assert.equal(rec(t, qr.id).status, 'quarantined', 'suspend leaves quarantined');
    await MODES.removal(t);
    assert.equal(rec(t, w.app.id).status, 'removed');
    const un = await sendWebhook(t, 'installation', { action: 'unsuspend', installation: { id: 9001, account: { login: 'alice' } } });
    assert.equal(un.json.delivered, 1);
    assert.equal(rec(t, w.lib.id).status, 'active', 'still-suspended record restored');
    assert.equal(rec(t, w.app.id).status, 'removed', 'removed stays removed');
    assert.equal(rec(t, qr.id).status, 'quarantined', 'quarantined stays quarantined');
    t.ns.restart(WS);
    const b = t.jar(); await t.signIn(b, 'code-alice');
    await assertBlocked(t, w, b, 'removed after unsuspend');
    assert.equal((await b.json(`/api/requests/${w.lq.id}`)).status, 200, 'restored record readable');
  } finally { t.restore(); }
});

test('11628 stored data already overwritten (revoked, with a queued disposition): App connect applies the quarantine rules and never reactivates it', async () => {
  const t = await setup();
  try {
    const w = await appWorld(t);
    await quarantineApp(t, w);
    // what an older build left behind: the status overwritten after quarantine
    Object.assign(rec(t, w.app.id), { status: 'revoked', status_reason: 'GitHub App uninstalled' });
    setInstalled(t, 11, PUBLIC);
    const plain = await w.a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } });
    assert.equal(plain.status, 409, plain.text.slice(0, 200));
    assert.notEqual(rec(t, w.app.id).status, 'active', 'not reactivated');
    await assertBlocked(t, w, w.a, 'overwritten record');
    purgeQueue(t).forEach(p => { p.status = 'completed'; });
    const rc = await w.a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11, reconnect: true } });
    assert.equal(rc.status, 201, rc.text.slice(0, 200));
    assert.notEqual(rc.json.repo.id, w.app.id);
    assert.notEqual(rec(t, w.app.id).status, 'active');
    await assertBlocked(t, w, w.a, 'overwritten record after reconnect');
  } finally { t.restore(); }
});
