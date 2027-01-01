// KAN-146 senior 11622 (S9 option b): after a GitHub App uninstall (revoked) or an individual repository removal
// (removed), the record's stored history is kept but withheld server-side from the first read after the status is
// recorded: direct request/review, exports, re-review, lists, counts, overview, inbox, activity, insights and review
// file metadata. It stays withheld after a reload (new session), if the repository later goes private, if another
// repository takes the same name, and for legacy (unbound) links. No fallback to by-name access and no rebinding by
// name; only an explicit App reconnect with a fresh public listing and the same GitHub id restores it. Unrelated
// active records stay readable. Fake GitHub, fake storage and an injected clock only. No network, dummy secrets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, sendWebhook, pull } from './ghfakes.js';

const TITLE = 'NAMED_REQUEST_11622';
const LIB_TITLE = 'UNRELATED_LIB_11622';
const WS = 'gh:101';
let tsN = 0;
const ts = () => new Date(Date.UTC(2026, 11, 20, 12, 0, tsN++)).toISOString();

const MODES = {
  uninstall: {
    status: 'revoked', reason: 'GitHub App uninstalled',
    async apply(t) {
      t.world.userInstalls[101] = [];
      const r = await sendWebhook(t, 'installation', { action: 'deleted', installation: { id: 9001, account: { login: 'alice' } } });
      assert.equal(r.json.delivered, 1);
    },
  },
  removal: {
    status: 'removed', reason: 'Removed from the GitHub App installation',
    async apply(t) {
      t.world.installs[9001].repos = t.world.installs[9001].repos.filter(r => r.id !== 11);
      const r = await sendWebhook(t, 'installation_repositories', { action: 'removed', installation: { id: 9001, account: { login: 'alice' } }, repositories_removed: [{ id: 11, full_name: 'alice/app' }] });
      assert.equal(r.json.delivered, 1);
    },
  },
};

async function world(t, { legacyLink = false } = {}) {
  const a = t.jar();
  await t.signIn(a, 'code-alice');
  const app = (await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } })).json.repo;
  // unrelated visible control outside the installation: a public repository added by name
  const lib = (await a.json('/api/repos', { method: 'POST', body: { full_name: 'octo/pub' } })).json.repo;
  const q = (await a.json('/api/requests', { method: 'POST', body: { title: TITLE, description: '', criteria: ['works'], repo_id: app.id } })).json.request;
  await a.json(`/api/requests/${q.id}/approve`, { method: 'POST', body: { version: 1 } });
  const link = (await a.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: 'https://github.com/alice/app/pull/7' } })).json.link;
  const rev = (await a.json('/api/reviews', { method: 'POST', body: { request_id: q.id, link_id: link.id } })).json.review;
  const lq = (await a.json('/api/requests', { method: 'POST', body: { title: LIB_TITLE, description: '', criteria: ['works'], repo_id: lib.id } })).json.request;
  // an inbox entry for the PR (webhook ingestion while active)
  const hook = await sendWebhook(t, 'pull_request', { action: 'synchronize', installation: { id: 9001 }, repository: { id: 11, full_name: 'alice/app', private: false, visibility: 'public' }, pull_request: pull(7, { updated_at: ts() }) });
  assert.equal(hook.status, 200);
  assert.ok(app && lib && q && link && rev && lq, 'world built');
  if (legacyLink) {
    const st = t.ns.instance(WS).state;
    const sl = st.requests.find(x => x.id === q.id).links.find(l => l.id === link.id);
    delete sl.github_repo_id;
    sl.linked_at = '2026-12-02T12:00:00.000Z';
    st.repos.find(r => r.id === app.id).added_at = '2026-12-01T12:00:00.000Z';
  }
  assert.equal((await a.json(`/api/reviews/${rev.id}`)).status, 200, 'warm review');
  assert.ok((await a.json('/api/requests')).text.includes(TITLE), 'warm list');
  return { a, app, lib, q, link, rev, lq };
}

const SECRETS = w => [TITLE, w.q.id, w.rev.id, w.link.id, 'a.js']; // a.js: the PR's file name (review file metadata)

async function assertWithheld(w, jar, label) {
  const { q, link, rev } = w;
  for (const [what, path, opts] of [
    ['request detail', `/api/requests/${q.id}`],
    ['review detail', `/api/reviews/${rev.id}`],
    ['text export', `/api/reviews/${rev.id}/export`],
    ['JSON export', `/api/reviews/${rev.id}/export.json`],
    ['re-review', `/api/requests/${q.id}/links/${link.id}/rereview`, { method: 'POST', body: {} }],
  ]) {
    const r = await jar.json(path, opts);
    assert.equal(r.status, 403, `${label}: ${what} ${r.status} ${r.text.slice(0, 160)}`);
    assert.equal(r.json.error.code, 'repo_access_revoked', `${label}: ${what}`);
    for (const s of [TITLE, 'a.js']) assert.ok(!r.text.includes(s), `${label}: ${what} leaks ${s}`);
  }
  for (const path of ['/api/requests', '/api/reviews', '/api/overview', '/api/events', '/api/insights', '/api/inbox']) {
    const r = await jar.json(path);
    assert.equal(r.status, 200, `${label}: ${path} ${r.status}`);
    for (const s of SECRETS(w)) assert.ok(!r.text.includes(s), `${label}: ${path} shows ${s}`);
  }
  const inbox = (await jar.json('/api/inbox')).json;
  const entries = JSON.stringify(inbox.entries || inbox.items || inbox.prs || []);
  assert.ok(!entries.includes(w.app.id), `${label}: inbox entry of the held record still listed`);
}

async function assertUnrelated(w, jar, label) {
  assert.equal((await jar.json(`/api/requests/${w.lq.id}`)).status, 200, `${label}: unrelated active record readable`);
  assert.ok((await jar.json('/api/requests')).text.includes(LIB_TITLE), `${label}: unrelated request listed`);
}

async function assertHeldRecord(t, w, mode, label) {
  const recs = t.ns.instance(WS).state.repos.filter(r => r.full_name.toLowerCase() === 'alice/app');
  const rec = recs.find(r => r.id === w.app.id);
  assert.ok(rec, `${label}: record kept`);
  assert.notEqual(rec.status || 'active', 'active', `${label}: record not reactivated`);
  assert.equal(rec.github_repo_id, 11, `${label}: never rebound`);
  assert.ok(!recs.some(r => r.id !== w.app.id && (r.status || 'active') === 'active' && r.github_repo_id === 11), `${label}: no active twin for id 11`);
  const st = t.ns.instance(WS).state;
  assert.ok(st.requests.some(x => x.id === w.q.id) && st.reviews.some(x => x.id === w.rev.id), `${label}: history kept (no purge)`);
  if (mode) assert.equal(rec.status, mode.status);
}

for (const [name, mode] of Object.entries(MODES)) {
  test(`11622 ${name}: withheld from the first read after the status is recorded, and again after a reload; minimal status kept`, async () => {
    const t = await setup();
    try {
      const w = await world(t);
      await mode.apply(t);
      await assertWithheld(w, w.a, `${name} first read`);
      await assertUnrelated(w, w.a, name);
      const b = t.jar(); await t.signIn(b, 'code-alice'); // reload: a new browser session
      await assertWithheld(w, b, `${name} after reload`);
      await assertUnrelated(w, b, `${name} after reload`);
      const rec = (await b.json('/api/repos')).json.repos.find(r => r.id === w.app.id);
      assert.equal(rec.status, mode.status, 'status shown on Repositories');
      assert.equal(rec.status_reason, mode.reason, 'reason shown on Repositories');
      await assertHeldRecord(t, w, mode, name);
    } finally { t.restore(); }
  });

  test(`11622 ${name}: stays withheld when the repository later goes private`, async () => {
    const t = await setup();
    try {
      const w = await world(t);
      await mode.apply(t);
      for (const r of Object.values(t.world.installs).flatMap(i => i.repos)) if (r.id === 11) Object.assign(r, { private: true, visibility: 'private' });
      t.world.repoMeta['alice/app'] = { private: true, visibility: 'private', _owner_readable: true };
      await assertWithheld(w, w.a, `${name} later private`);
      await assertUnrelated(w, w.a, `${name} later private`);
      await assertHeldRecord(t, w, null, `${name} later private`);
    } finally { t.restore(); }
  });

  test(`11622 ${name}: another repository taking the same name never rebinds or reopens the history`, async () => {
    const t = await setup();
    try {
      const w = await world(t);
      await mode.apply(t);
      t.world.repoIds['alice/app'] = 99;
      t.world.repoMeta['alice/app'] = { id: 99, private: false, visibility: 'public' };
      if (name === 'removal') t.world.installs[9001].repos.push({ id: 99, full_name: 'alice/app', private: false, visibility: 'public', default_branch: 'main' });
      const byName = await w.a.json('/api/repos', { method: 'POST', body: { full_name: 'alice/app' } });
      assert.ok(!(byName.status < 300 && byName.json.repo && (byName.json.repo.status || 'active') === 'active' && byName.json.repo.id === w.app.id), `${name}: by-name add must not reactivate the held record: ${byName.text.slice(0, 200)}`);
      if (name === 'removal') {
        const c = await w.a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 99 } });
        assert.equal(c.status, 409, `${name}: App connect of the replacement is refused (no rebind): ${c.text.slice(0, 200)}`);
      }
      await assertWithheld(w, w.a, `${name} same name`);
      await assertUnrelated(w, w.a, `${name} same name`);
      await assertHeldRecord(t, w, null, `${name} same name`);
    } finally { t.restore(); }
  });

  test(`11622 ${name}: a legacy (unbound) link under the held record is withheld too`, async () => {
    const t = await setup();
    try {
      const w = await world(t, { legacyLink: true });
      await mode.apply(t);
      await assertWithheld(w, w.a, `${name} legacy link`);
      await assertUnrelated(w, w.a, `${name} legacy link`);
    } finally { t.restore(); }
  });

  test(`11622 ${name}: no fallback to by-name access; the held record is returned unchanged and history stays withheld`, async () => {
    const t = await setup();
    try {
      const w = await world(t);
      await mode.apply(t);
      if (name === 'removal') t.world.installs[9001].repos = t.world.installs[9001].repos.filter(r => r.id !== 11);
      t.world.repoIds['alice/app'] = 11;
      t.world.repoMeta['alice/app'] = { id: 11, private: false, visibility: 'public' };
      const before = t.ns.instance(WS).state.repos.length;
      await w.a.json('/api/repos', { method: 'POST', body: { full_name: 'alice/app' } });
      await w.a.json('/api/repos', { method: 'POST', body: { full_name: 'alice/app', reconnect: true } });
      assert.equal(t.ns.instance(WS).state.repos.length, before, 'no new by-name record');
      await assertWithheld(w, w.a, `${name} by-name`);
      await assertHeldRecord(t, w, mode, `${name} by-name`);
    } finally { t.restore(); }
  });
}

test('11622 explicit reconnect: a private or different-id listing is refused and keeps the history withheld; public and same id restores the same record', async () => {
  const t = await setup();
  try {
    const w = await world(t);
    await MODES.removal.apply(t);
    t.world.installs[9001].repos.push({ id: 11, full_name: 'alice/app', private: true, visibility: 'private', default_branch: 'main' });
    const priv = await w.a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } });
    assert.equal(priv.status, 422, 'private listing refused: ' + priv.text.slice(0, 160));
    await assertWithheld(w, w.a, 'private reconnect refused');
    const gr = t.world.installs[9001].repos.find(r => r.id === 11);
    Object.assign(gr, { private: false, visibility: 'public' });
    const ok = await w.a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } });
    assert.equal(ok.status, 200, ok.text.slice(0, 160));
    assert.equal(ok.json.repo.id, w.app.id, 'same record');
    assert.equal((await w.a.json(`/api/reviews/${w.rev.id}`)).status, 200, 'restored');
  } finally { t.restore(); }
});
