// KAN-146 11620 S9 option (b), prepared pending the senior's ruling: a GitHub App repository record that is revoked
// (App uninstalled), removed (taken out of the installation) or suspended (installation suspended) withholds its
// request and review history exactly like a quarantined record: detail, review, exports and re-review answer
// 403 repo_access_revoked, and its requests, reviews and links are left out of every list read. The record itself and
// its reason stay visible on /api/repos. Reconnecting (or unsuspending) returns the record to active and its
// history becomes readable again (existing restore behaviour, kept). Unrelated active records are unaffected.
// Fake GitHub, fake storage and an injected clock only. No network, no model, dummy secrets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, sendWebhook } from './ghfakes.js';

const TITLE = 'NAMED_REQUEST_S9';
const LIB_TITLE = 'UNRELATED_LIB_S9';

async function world(t) {
  const a = t.jar();
  await t.signIn(a, 'code-alice');
  const app = (await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } })).json.repo;
  const lib = (await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 13 } })).json.repo;
  const q = (await a.json('/api/requests', { method: 'POST', body: { title: TITLE, description: '', criteria: ['works'], repo_id: app.id } })).json.request;
  await a.json(`/api/requests/${q.id}/approve`, { method: 'POST', body: { version: 1 } });
  const link = (await a.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: 'https://github.com/alice/app/pull/7' } })).json.link;
  const rev = (await a.json('/api/reviews', { method: 'POST', body: { request_id: q.id, link_id: link.id } })).json.review;
  const lq = (await a.json('/api/requests', { method: 'POST', body: { title: LIB_TITLE, description: '', criteria: ['works'], repo_id: lib.id } })).json.request;
  assert.ok(app && lib && q && link && rev && lq, 'world built');
  assert.equal((await a.json(`/api/reviews/${rev.id}`)).status, 200, 'warm');
  return { a, app, lib, q, link, rev, lq };
}

async function assertWithheld(w, status, reason) {
  const { a, q, link, rev, app } = w;
  for (const [label, path, opts] of [
    ['request detail', `/api/requests/${q.id}`],
    ['review detail', `/api/reviews/${rev.id}`],
    ['text export', `/api/reviews/${rev.id}/export`],
    ['JSON export', `/api/reviews/${rev.id}/export.json`],
    ['re-review', `/api/requests/${q.id}/links/${link.id}/rereview`, { method: 'POST', body: {} }],
  ]) {
    const r = await a.json(path, opts);
    assert.equal(r.status, 403, `${status}: ${label} ${r.status} ${r.text.slice(0, 160)}`);
    assert.equal(r.json.error.code, 'repo_access_revoked', `${status}: ${label}`);
    assert.ok(!r.text.includes(TITLE), `${status}: ${label} leaks the title`);
  }
  for (const path of ['/api/requests', '/api/reviews', '/api/overview', '/api/events', '/api/insights']) {
    const r = await a.json(path);
    assert.equal(r.status, 200, `${status}: ${path}`);
    for (const s of [TITLE, q.id, rev.id, link.id]) assert.ok(!r.text.includes(s), `${status}: ${path} shows ${s}`);
  }
  const repos = (await a.json('/api/repos')).json.repos;
  const rec = repos.find(x => x.id === app.id);
  assert.ok(rec, `${status}: record still listed on /api/repos`);
  assert.equal(rec.status, status);
  assert.equal(rec.status_reason, reason);
}

async function assertUnrelatedReadable(w) {
  const r = await w.a.json(`/api/requests/${w.lq.id}`);
  assert.equal(r.status, 200, 'unrelated active record still readable');
  assert.ok((await w.a.json('/api/requests')).text.includes(LIB_TITLE), 'unrelated request still listed');
}

test('S9(b): App uninstalled (revoked) withholds request and review history; the record and reason stay on /api/repos', async () => {
  const t = await setup();
  try {
    const w = await world(t);
    const r = await sendWebhook(t, 'installation', { action: 'deleted', installation: { id: 9001, account: { login: 'alice' } } });
    assert.equal(r.json.delivered, 1);
    await assertWithheld(w, 'revoked', 'GitHub App uninstalled');
  } finally { t.restore(); }
});

test('S9(b): removed from the installation withholds that record\'s history only; other records stay readable', async () => {
  const t = await setup();
  try {
    const w = await world(t);
    const r = await sendWebhook(t, 'installation_repositories', { action: 'removed', installation: { id: 9001, account: { login: 'alice' } }, repositories_removed: [{ id: 11, full_name: 'alice/app' }] });
    assert.equal(r.json.delivered, 1);
    await assertWithheld(w, 'removed', 'Removed from the GitHub App installation');
    await assertUnrelatedReadable(w);
  } finally { t.restore(); }
});

test('S9(b): a suspended installation withholds history; unsuspending makes it readable again', async () => {
  const t = await setup();
  try {
    const w = await world(t);
    await sendWebhook(t, 'installation', { action: 'suspend', installation: { id: 9001, account: { login: 'alice' } } });
    await assertWithheld(w, 'suspended', 'GitHub App installation suspended');
    await sendWebhook(t, 'installation', { action: 'unsuspend', installation: { id: 9001, account: { login: 'alice' } } });
    assert.equal((await w.a.json(`/api/requests/${w.q.id}`)).status, 200, 'restored after unsuspend');
    assert.equal((await w.a.json(`/api/reviews/${w.rev.id}`)).status, 200, 'review restored after unsuspend');
  } finally { t.restore(); }
});

test('S9(b): reconnecting a revoked or removed record restores it to active and its history is readable again (kept behaviour)', async () => {
  for (const [event, payload] of [
    ['installation', { action: 'deleted', installation: { id: 9001, account: { login: 'alice' } } }],
    ['installation_repositories', { action: 'removed', installation: { id: 9001, account: { login: 'alice' } }, repositories_removed: [{ id: 11, full_name: 'alice/app' }] }],
  ]) {
    const t = await setup();
    try {
      const w = await world(t);
      await sendWebhook(t, event, payload);
      assert.equal((await w.a.json(`/api/reviews/${w.rev.id}`)).status, 403, `${event}: withheld`);
      const re = await w.a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } });
      assert.equal(re.status, 200, `${event}: reconnect ${re.text.slice(0, 160)}`);
      assert.equal(re.json.repo.id, w.app.id, 'same record, not a new connection');
      assert.equal(re.json.repo.status, 'active');
      assert.equal((await w.a.json(`/api/requests/${w.q.id}`)).status, 200, `${event}: request readable after reconnect`);
      assert.equal((await w.a.json(`/api/reviews/${w.rev.id}`)).status, 200, `${event}: review readable after reconnect`);
      assert.ok((await w.a.json('/api/requests')).text.includes(TITLE), `${event}: listed again`);
    } finally { t.restore(); }
  }
});

test('S9(b): content tied to the removed repository only by its PR name (an imported PR) is withheld too', async () => {
  const t = await setup();
  try {
    const w = await world(t);
    const imp = await w.a.json('/api/imports', { method: 'POST', body: { pr_url: 'https://github.com/alice/app/pull/7' } });
    assert.ok(imp.status === 200 || imp.status === 201, 'import: ' + imp.text.slice(0, 160));
    const iq = imp.json.request;
    assert.ok(iq && iq.id, 'imported request');
    assert.equal((await w.a.json(`/api/requests/${iq.id}`)).status, 200, 'warm');
    await sendWebhook(t, 'installation_repositories', { action: 'removed', installation: { id: 9001, account: { login: 'alice' } }, repositories_removed: [{ id: 11, full_name: 'alice/app' }] });
    const r = await w.a.json(`/api/requests/${iq.id}`);
    assert.equal(r.status, 403, r.text.slice(0, 160));
    assert.ok(!(await w.a.json('/api/requests')).text.includes(iq.id), 'imported request not listed');
    await assertUnrelatedReadable(w);
  } finally { t.restore(); }
});
