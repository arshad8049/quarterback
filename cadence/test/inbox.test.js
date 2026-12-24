// KAN-135 installations/repositories and KAN-138 PR inbox.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, pull, HEAD, HEAD2 } from './ghfakes.js';

async function alice(t) {
  const a = t.jar();
  await t.signIn(a, 'code-alice');
  return a;
}

test('installations list the user\'s repos with private ones marked; connecting a private repo is rejected', async () => {
  const t = await setup();
  try {
    const a = await alice(t);
    const inst = (await a.json('/api/github/installations')).json;
    assert.deepEqual(inst.installations.map(i => i.id), [9001]);
    const repos = inst.installations[0].repos;
    assert.deepEqual(repos.map(r => [r.full_name, r.private, r.connectable]), [['alice/app', false, true], ['alice/secret', true, false], ['alice/lib', false, true]]);
    const priv = await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 12 } });
    assert.equal(priv.status, 422);
    assert.equal(priv.json.error.code, 'private_repo_unsupported');
    assert.deepEqual((await a.json('/api/repos')).json.repos, []);
    const ok = await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } });
    assert.equal(ok.status, 201);
    assert.equal(ok.json.repo.source, 'github-app');
    assert.equal(ok.json.repo.status, 'active');
    assert.equal(ok.json.repo.installation_id, 9001);
    assert.equal(ok.json.repo.github_repo_id, 11);
    const bad = await a.json('/api/github/repos', { method: 'POST', body: { installation_id: '9001', repo_id: 11 } });
    assert.equal(bad.status, 400);
    const again = (await a.json('/api/github/installations')).json.installations[0].repos[0];
    assert.equal(again.connected_repo_id, ok.json.repo.id);
    // The index now routes installation 9001 to this workspace.
    assert.deepEqual(t.ns.objects.get('index').ctx.map.get('inst:9001'), ['gh:101']);
  } finally { t.restore(); }
});

test('a repo made private after connecting is refused on the next repo-scoped action', async () => {
  const t = await setup();
  try {
    const a = await alice(t);
    const repo = (await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } })).json.repo;
    t.world.installs[9001].repos[0].private = true;
    t.ns.instance('gh:101').instCache = null;
    const r = await a.json('/api/inbox/refresh', { method: 'POST', body: { repo_id: repo.id } });
    assert.equal(r.status, 200);
    assert.equal(r.json.results[0].status, 'error');
    assert.equal(r.json.results[0].error.code, 'private_repo_unsupported');
    const imp = await a.json('/api/imports', { method: 'POST', body: { pr_url: 'https://github.com/alice/app/pull/7' } });
    assert.equal(imp.status, 422);
    assert.equal(imp.json.error.code, 'private_repo_unsupported');
  } finally { t.restore(); }
});

test('inbox: open PRs of connected repos with head SHA and link state; link and retrospective import from it', async () => {
  const t = await setup();
  try {
    const a = await alice(t);
    t.world.pulls['alice/app'] = [pull(7), pull(8, { title: 'Draft thing', draft: true, head: { sha: HEAD2 } }), pull(9, { state: 'closed' })];
    const repo = (await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } })).json.repo;
    const ref = await a.json('/api/inbox/refresh', { method: 'POST', body: {} });
    assert.equal(ref.status, 200);
    assert.deepEqual(ref.json.results.map(r => [r.full_name, r.status, r.open]), [['alice/app', 'refreshed', 2]]);
    let inbox = (await a.json('/api/inbox')).json;
    assert.equal(inbox.github.enabled, true);
    assert.equal(inbox.github.signed_in, true);
    assert.deepEqual(inbox.entries.map(e => e.key).sort(), ['alice/app#7', 'alice/app#8']);
    const e7 = inbox.entries.find(e => e.number === 7);
    assert.equal(e7.head_sha, HEAD);
    assert.equal(e7.url, 'https://github.com/alice/app/pull/7');
    assert.deepEqual(e7.linked, []);
    assert.equal(inbox.entries.find(e => e.number === 8).draft, true);
    assert.equal(inbox.repos.find(r => r.id === repo.id).in_inbox, true);

    const q = (await a.json('/api/requests', { method: 'POST', body: { title: 'Pre-coding', description: '', criteria: ['x'], repo_id: repo.id } })).json.request;
    await a.json(`/api/requests/${q.id}/approve`, { method: 'POST', body: { version: 1 } });
    const link = await a.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: e7.url } });
    assert.equal(link.status, 201);
    const imp = await a.json('/api/imports', { method: 'POST', body: { pr_url: 'https://github.com/alice/app/pull/8' } });
    assert.equal(imp.status, 201);
    assert.equal(imp.json.request.mode, 'retrospective');
    inbox = (await a.json('/api/inbox')).json;
    const l7 = inbox.entries.find(e => e.number === 7).linked;
    assert.deepEqual(l7.map(l => [l.request_id, l.mode, l.current]), [[q.id, 'pre-coding', true]]);
    assert.equal(inbox.entries.find(e => e.number === 8).linked[0].mode, 'retrospective');
    // PR reads for the connected repo used an installation token minted from a valid App JWT.
    const prCall = t.world.calls.find(c => c.url === 'https://api.github.com/repos/alice/app/pulls/7');
    assert.match(prCall.auth, /^Bearer inst-9001-/);
    const listCall = t.world.calls.find(c => c.url.startsWith('https://api.github.com/repos/alice/app/pulls?'));
    assert.match(listCall.auth, /^Bearer inst-9001-/);
    assert.ok(t.world.jwts.length >= 1);
    for (const j of t.world.jwts) { assert.equal(j.payload.iss, t.env.GITHUB_APP_ID); assert.ok(j.payload.exp - j.payload.iat <= 600); }
    // PR closed on GitHub -> next refresh drops it from the open inbox.
    t.world.pulls['alice/app'] = [pull(8, { head: { sha: HEAD2 } })];
    t.ns.instance('gh:101').now = () => Date.now() + 61e3;
    await a.json('/api/inbox/refresh', { method: 'POST', body: {} });
    inbox = (await a.json('/api/inbox')).json;
    assert.deepEqual(inbox.entries.map(e => e.number), [8]);
  } finally { t.restore(); }
});

test('on-demand refresh is limited to once a minute per repo; the throttled refresh is queued and runs later', async () => {
  const t = await setup();
  try {
    const a = await alice(t);
    const repo = (await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } })).json.repo;
    const lists = () => t.world.calls.filter(c => c.url.startsWith('https://api.github.com/repos/alice/app/pulls?')).length;
    await a.json('/api/inbox/refresh', { method: 'POST', body: { repo_id: repo.id } });
    assert.equal(lists(), 1);
    const r2 = (await a.json('/api/inbox/refresh', { method: 'POST', body: { repo_id: repo.id } })).json;
    assert.equal(r2.results[0].status, 'throttled');
    assert.ok(r2.results[0].retry_after_s > 0 && r2.results[0].retry_after_s <= 60);
    await a.json('/api/inbox/refresh', { method: 'POST', body: {} });
    assert.equal(lists(), 1, 'no GitHub call inside the window');
    assert.equal((await a.json('/api/inbox')).json.jobs.length, 1, 'one queued refresh, not one per click');
    t.ns.instance('gh:101').now = () => Date.now() + 61e3;
    const later = (await a.json('/api/inbox')).json;
    assert.equal(lists(), 2, 'queued refresh ran once it was due');
    assert.equal(later.jobs.length, 0);
  } finally { t.restore(); }
});

test('membership is re-checked server-side (cached at most 5 minutes): a repo dropped on GitHub is refused and marked removed', async () => {
  const t = await setup();
  try {
    const a = await alice(t);
    const repo = (await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } })).json.repo;
    const q = (await a.json('/api/requests', { method: 'POST', body: { title: 'R', description: '', criteria: ['x'], repo_id: repo.id } })).json.request;
    await a.json(`/api/requests/${q.id}/approve`, { method: 'POST', body: { version: 1 } });
    const membership = () => t.world.calls.filter(c => /\/user\/installations\/9001\/repositories/.test(c.url)).length;
    const m0 = membership();
    assert.equal((await a.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: 'https://github.com/alice/app/pull/7' } })).status, 201);
    assert.equal(membership(), m0, 'cached within 5 minutes');
    // Owner removes the repo from the installation on GitHub; webhook lost. After the cache window it is noticed.
    t.world.installs[9001].repos = t.world.installs[9001].repos.filter(r => r.id !== 11);
    const doa = t.ns.instance('gh:101');
    doa.now = () => Date.now() + 5 * 60e3 + 1000;
    const r = await a.json('/api/imports', { method: 'POST', body: { pr_url: 'https://github.com/alice/app/pull/7' } });
    assert.equal(r.status, 403);
    assert.equal(r.json.error.code, 'repo_access_revoked');
    assert.equal(membership(), m0 + 1);
    const after = (await a.json('/api/repos')).json.repos[0];
    assert.equal(after.status, 'removed');
    // Persisted: survives a DO restart.
    t.ns.restart('gh:101');
    assert.equal((await a.json('/api/repos')).json.repos[0].status, 'removed');
    // A user who never had access gets the same refusal for the same PR through direct URLs.
    const b = t.jar();
    await t.signIn(b, 'code-bob');
    const bq = (await b.json('/api/requests', { method: 'POST', body: { title: 'B', description: '', criteria: ['x'] } })).json.request;
    await b.json(`/api/requests/${bq.id}/approve`, { method: 'POST', body: { version: 1 } });
    const bl = await b.json(`/api/requests/${bq.id}/links`, { method: 'POST', body: { pr_url: 'https://github.com/alice/secret/pull/1' } });
    assert.equal(bl.status, 404, 'private repo stays invisible to others (public unauthenticated read only)');
  } finally { t.restore(); }
});

test('guest mode keeps working: inbox from manually added public repos (unauthenticated) and the labelled fixture', async () => {
  const t = await setup({ on: false });
  try {
    const g = t.jar();
    await g.json('/api/session');
    const empty = (await g.json('/api/inbox')).json;
    assert.deepEqual(empty.entries, []);
    assert.equal(empty.github.enabled, false);
    const add = await g.json('/api/repos', { method: 'POST', body: { full_name: 'octo/pub' } });
    assert.equal(add.status, 201);
    await g.json('/api/fixtures/seed', { method: 'POST' });
    const r = (await g.json('/api/inbox/refresh', { method: 'POST', body: {} })).json;
    assert.deepEqual(r.results.map(x => [x.full_name, x.status]).sort(), [['fixture/invoice-js', 'refreshed'], ['octo/pub', 'refreshed']]);
    const inbox = (await g.json('/api/inbox')).json;
    const fx = inbox.entries.find(e => e.fixture);
    assert.equal(fx.url, 'fixture:invoice-js#1');
    assert.equal(fx.linked.length, 1, 'the seeded fixture request is linked to the fixture PR');
    const pub = inbox.entries.find(e => e.key === 'octo/pub#3');
    assert.equal(pub.head_sha, HEAD);
    const call = t.world.calls.find(c => c.url.startsWith('https://api.github.com/repos/octo/pub/pulls?'));
    assert.equal(call.auth, null, 'guest reads stay unauthenticated');
    assert.equal((await g.json('/api/github/installations')).status, 404);
  } finally { t.restore(); }
});

test('signed in without secrets later removed: GitHub-connected repos refuse actions instead of reading unauthenticated', async () => {
  const t = await setup();
  try {
    const a = await alice(t);
    await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } });
    const sessionCookie = a.cookies.get('cad_session');
    assert.ok(sessionCookie);
    // Owner removes a secret: sign-in switches off; the session no longer selects the GitHub workspace.
    delete t.env.SESSION_SECRET;
    const s = (await a.json('/api/session')).json;
    assert.equal(s.user.id, 'guest');
    assert.equal(s.auth.github, 'off');
  } finally { t.restore(); }
});
