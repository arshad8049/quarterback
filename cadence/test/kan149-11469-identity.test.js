// KAN-149 senior 11469: repository identity for repositories added by name (PR #129).
// GitHub's answer to GET /repos/{owner}/{repo} is used only when it carries a valid id (a positive safe integer)
// equal to the id stored when the repository was added. The id is checked BEFORE any visibility decision,
// persistence, quarantine or queueing. An absent, malformed or different id blocks access and changes nothing: not
// the original record, not its jobs, not the purge queue. An initial add and a reconnect need a valid id. Records
// stored before the id was recorded (no trustworthy binding) are blocked until the user adds the repository again,
// which binds the id GitHub returns then. Similar paths: connecting a GitHub App repository over a record added by
// name, and the PR list read during an inbox refresh.
// Fake GitHub and fake storage only; no network, no model, dummy secrets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, pull, DIFF, BASE } from './ghfakes.js';

const WS = 'gh:101';
const CODE = 'IDENTITY_CODE_11469';
const PR_TITLE = 'SECRET_PR_TITLE_11469';
const ws = t => t.ns.instance(WS);
const map = t => t.ns.ctx(WS).map;
const purgeQueue = t => (ws(t).state.github && ws(t).state.github.purge_queue) || [];
const PRIVATE = { private: true, visibility: 'private' };
const PUBLIC = { private: false, visibility: 'public' };
const repoOf = async (a, id) => (await a.json('/api/repos')).json.repos.find(r => r.id === id);
// Everything a blocked lookup must leave alone.
const snap = t => {
  const s = ws(t).state;
  return JSON.stringify({ repos: s.repos, jobs: s.jobs || [], queue: purgeQueue(t), requests: s.requests, reviews: s.reviews, inbox: (s.github && s.github.inbox) || {} });
};

async function signedIn(t) {
  t.world.diffText = DIFF.replace('+y\n', `+y // ${CODE}\n`);
  const a = t.jar();
  await t.signIn(a, 'code-alice');
  return a;
}
async function approvedRequest(a, body) {
  const q = (await a.json('/api/requests', { method: 'POST', body: { description: '', criteria: ['works'], ...body } })).json.request;
  await a.json(`/api/requests/${q.id}/approve`, { method: 'POST', body: { version: 1 } });
  return q;
}
// Same world as kan149-11459-rulings.test.js namedWorld: octo/pub (GitHub id 31) added by name, a request on it, a
// linked PR and a stored review; plus a queued job for it so "no change to jobs" is observable.
async function namedWorld(t) {
  const a = await signedIn(t);
  t.world.pulls['octo/pub'] = [pull(3, { html_url: 'https://github.com/octo/pub/pull/3', title: PR_TITLE }), pull(4, { html_url: 'https://github.com/octo/pub/pull/4' })];
  const added = (await a.json('/api/repos', { method: 'POST', body: { full_name: 'octo/pub' } })).json.repo;
  assert.equal(added.source, 'github-public');
  const q = await approvedRequest(a, { title: 'Named request', repo_id: added.id });
  const l = await a.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: 'https://github.com/octo/pub/pull/3' } });
  assert.ok(l.json.link, l.text);
  const rv = await a.json('/api/reviews', { method: 'POST', body: { request_id: q.id, link_id: l.json.link.id } });
  assert.ok(rv.json.review, rv.text);
  ws(t).state.jobs.push({ id: 'job_named_11469', kind: 'inbox-refresh', repo_id: added.id, status: 'queued', created_at: new Date().toISOString(), run_after: new Date(Date.now() + 3600e3).toISOString(), cancelled_reason: null });
  return { a, added, q, link: l.json.link, rev: rv.json.review };
}
const blockedNoChange = async (t, n, label, r, before, status) => {
  if (status) assert.equal(r.status, status, `${label}: ${r.text}`);
  else assert.ok(r.status >= 400, `${label}: blocked (${r.status} ${r.text})`);
  assert.ok(!r.text.includes(CODE) && !r.text.includes(PR_TITLE), `${label}: no content served`);
  assert.equal(snap(t), before, `${label}: record, jobs, queue, requests, reviews and inbox unchanged`);
  assert.deepEqual(purgeQueue(t), [], `${label}: no purge queued`);
  assert.ok(map(t).has(`diff:${n.rev.id}`), `${label}: nothing deleted`);
  const rec = ws(t).state.repos.find(x => x.id === n.added.id);
  assert.equal(rec.status || 'active', 'active', `${label}: not quarantined`);
  assert.equal(rec.github_repo_id, 31, `${label}: stored id unchanged`);
};

// ---------------------------------------------------------------- the two senior cases, exactly
test('11469 senior case 1: GitHub answers public with id:null -> access is blocked, nothing changes (was 200)', async () => {
  const t = await setup();
  try {
    const n = await namedWorld(t);
    const before = snap(t);
    t.world.repoMeta['octo/pub'] = { id: null };
    const r = await n.a.json(`/api/reviews/${n.rev.id}`);
    await blockedNoChange(t, n, 'id:null', r, before, 502);
    assert.equal(r.json.error.code, 'github_error');
  } finally { t.restore(); }
});

test('11469 senior case 2: a private answer for a different id (99) -> 403, and NO purge is queued for id 31', async () => {
  const t = await setup();
  try {
    const n = await namedWorld(t);
    const before = snap(t);
    t.world.repoMeta['octo/pub'] = { id: 99, private: true, visibility: 'private', _owner_readable: true };
    const r = await n.a.json(`/api/reviews/${n.rev.id}`);
    await blockedNoChange(t, n, 'id:99 private', r, before, 403);
    assert.equal(r.json.error.code, 'repo_access_revoked');
    assert.equal((await repoOf(n.a, n.added.id)).status || 'active', 'active');
  } finally { t.restore(); }
});

// ---------------------------------------------------------------- matched private, public match, transient
test('11469: a private answer for the stored id (31) quarantines the right record and queues the purge for id 31', async () => {
  const t = await setup();
  try {
    const n = await namedWorld(t);
    t.world.repoMeta['octo/pub'] = { id: 31, ...PRIVATE, _owner_readable: true };
    const r = await n.a.json(`/api/reviews/${n.rev.id}`);
    assert.equal(r.status, 403, r.text);
    assert.equal(r.json.error.code, 'repo_access_revoked');
    assert.equal((await repoOf(n.a, n.added.id)).status, 'quarantined');
    const q = purgeQueue(t);
    assert.equal(q.length, 1);
    assert.equal(q[0].repo_id, n.added.id);
    assert.equal(q[0].github_repo_id, 31);
    assert.ok(q[0].review_ids.includes(n.rev.id));
    assert.ok(map(t).has(`diff:${n.rev.id}`), 'nothing deleted');
  } finally { t.restore(); }
});

test('11469: a public answer for the stored id (31) serves the review (200), with nothing changed', async () => {
  const t = await setup();
  try {
    const n = await namedWorld(t);
    const before = snap(t);
    t.world.repoMeta['octo/pub'] = { id: 31, ...PUBLIC };
    const r = await n.a.json(`/api/reviews/${n.rev.id}`);
    assert.equal(r.status, 200, r.text);
    assert.equal(snap(t), before);
    assert.deepEqual(purgeQueue(t), []);
  } finally { t.restore(); }
});

test('11469: transient lookup failures block access with no change to the record, jobs or queue', async () => {
  for (const [meta, status] of [[{ status: 500 }, 502], [{ status: 502 }, 502], [{ status: 429 }, 503], [{ status: 404 }, 404]]) {
    const t = await setup();
    try {
      const n = await namedWorld(t);
      const before = snap(t);
      t.world.repoMeta['octo/pub'] = meta;
      await blockedNoChange(t, n, JSON.stringify(meta), await n.a.json(`/api/reviews/${n.rev.id}`), before, status);
      delete t.world.repoMeta['octo/pub'];
      assert.equal((await n.a.json(`/api/reviews/${n.rev.id}`)).status, 200, 'access returns when GitHub answers with the same id');
    } finally { t.restore(); }
  }
});

// ---------------------------------------------------------------- malformed ids, checked before visibility
test('11469: absent or malformed ids block before any visibility decision, whether GitHub says public or private', async () => {
  const bad = [['absent', undefined], ['null', null], ['zero', 0], ['negative', -31], ['float', 31.5], ['string', '31'], ['above MAX_SAFE_INTEGER', Number.MAX_SAFE_INTEGER + 2], ['NaN-ish object', { n: 31 }]];
  for (const [label, id] of bad) {
    for (const vis of [PUBLIC, PRIVATE]) {
      const t = await setup();
      try {
        const n = await namedWorld(t);
        const before = snap(t);
        const meta = { ...vis, _owner_readable: true, id };
        if (id === undefined) delete meta.id;
        t.world.repoMeta['octo/pub'] = meta;
        if (id === undefined) t.world.repoMeta['octo/pub'].id = undefined; // overrides the fake's id 31; JSON drops it
        const r = await n.a.json(`/api/reviews/${n.rev.id}`);
        await blockedNoChange(t, n, `${label} ${vis.visibility}`, r, before, 502);
        assert.equal(r.json.error.code, 'github_error');
      } finally { t.restore(); }
    }
  }
});

test('11469: the identity check covers ingestion, the model route and queued jobs too', async () => {
  for (const step of ['detail', 'link', 'review', 'ai', 'job']) {
    const t = await setup();
    try {
      const n = await namedWorld(t);
      ws(t).state.jobs.find(j => j.id === 'job_named_11469').run_after = new Date(0).toISOString();
      const before = snap(t);
      t.world.repoMeta['octo/pub'] = { id: 99, ...PRIVATE, _owner_readable: true };
      let r;
      if (step === 'detail') r = await n.a.json(`/api/requests/${n.q.id}`);
      if (step === 'link') r = await n.a.json(`/api/requests/${n.q.id}/links`, { method: 'POST', body: { pr_url: 'https://github.com/octo/pub/pull/4' } });
      if (step === 'review') r = await n.a.json('/api/reviews', { method: 'POST', body: { request_id: n.q.id, link_id: n.link.id } });
      if (step === 'ai') r = await n.a.json(`/api/reviews/${n.rev.id}/ai`, { method: 'POST', body: {} });
      if (step === 'job') {
        r = await n.a.json('/api/inbox');
        assert.equal(r.status, 200);
        const job = ws(t).state.jobs.find(j => j.id === 'job_named_11469');
        assert.equal(job.status, 'queued', 'the job is not run, cancelled or settled');
        assert.deepEqual(purgeQueue(t), []);
        assert.equal(ws(t).state.repos.find(x => x.id === n.added.id).status || 'active', 'active');
        continue;
      }
      await blockedNoChange(t, n, step, r, before, 403);
    } finally { t.restore(); }
  }
});

// ---------------------------------------------------------------- initial add and reconnect need a valid id
test('11469: an initial add by name needs a valid GitHub id; nothing is stored without one', async () => {
  for (const id of [undefined, null, 0, -1, 2.5, '7', Number.MAX_SAFE_INTEGER + 2]) {
    const t = await setup();
    try {
      const a = await signedIn(t);
      t.world.pulls['octo/new'] = [pull(1, { html_url: 'https://github.com/octo/new/pull/1' })];
      if (id !== undefined) t.world.repoIds['octo/new'] = id; // no repoIds entry = GitHub answered without an id
      const before = JSON.stringify(ws(t).state.repos);
      const r = await a.json('/api/repos', { method: 'POST', body: { full_name: 'octo/new' } });
      assert.equal(r.status, 502, `${String(id)}: ${r.text}`);
      assert.equal(r.json.error.code, 'github_error');
      assert.equal(JSON.stringify(ws(t).state.repos), before, `${String(id)}: no record stored`);
      t.world.repoIds['octo/new'] = 41;
      const ok = await a.json('/api/repos', { method: 'POST', body: { full_name: 'octo/new' } });
      assert.equal(ok.status, 201, ok.text);
      assert.equal(ok.json.repo.github_repo_id, 41);
    } finally { t.restore(); }
  }
});

test('11469: an initial add with a valid id still needs GitHub to say explicitly that the repository is public (guard)', async () => {
  const t = await setup();
  try {
    const a = await signedIn(t);
    t.world.pulls['octo/new'] = [pull(1, { html_url: 'https://github.com/octo/new/pull/1' })];
    t.world.repoIds['octo/new'] = 41;
    t.world.repoMeta['octo/new'] = { visibility: 'public', private: undefined };
    const before = JSON.stringify(ws(t).state.repos);
    const r = await a.json('/api/repos', { method: 'POST', body: { full_name: 'octo/new' } });
    assert.equal(r.status, 404, r.text);
    assert.equal(r.json.error.code, 'repo_not_found');
    assert.equal(JSON.stringify(ws(t).state.repos), before);
  } finally { t.restore(); }
});

test('11469: a reconnect needs a valid id equal to the quarantined record\'s id', async () => {
  const t = await setup();
  try {
    const n = await namedWorld(t);
    t.world.repoMeta['octo/pub'] = { id: 31, ...PRIVATE, _owner_readable: true };
    assert.equal((await n.a.json(`/api/reviews/${n.rev.id}`)).status, 403);
    purgeQueue(t).forEach(p => { p.status = 'completed'; });
    for (const [meta, status] of [[{ id: '31', ...PUBLIC }, 502], [{ id: null, ...PUBLIC }, 502], [{ id: 0, ...PUBLIC }, 502], [{ id: 99, ...PUBLIC }, 409]]) {
      t.world.repoMeta['octo/pub'] = meta;
      const before = JSON.stringify(ws(t).state.repos);
      const r = await n.a.json('/api/repos', { method: 'POST', body: { full_name: 'octo/pub', reconnect: true } });
      assert.equal(r.status, status, `${JSON.stringify(meta)}: ${r.text}`);
      assert.equal(JSON.stringify(ws(t).state.repos), before, `${JSON.stringify(meta)}: no record created or changed`);
    }
    t.world.repoMeta['octo/pub'] = { id: 31, ...PUBLIC };
    const rc = await n.a.json('/api/repos', { method: 'POST', body: { full_name: 'octo/pub', reconnect: true } });
    assert.equal(rc.status, 201, rc.text);
    assert.equal(rc.json.repo.github_repo_id, 31);
    assert.equal(rc.json.repo.generation, 2);
  } finally { t.restore(); }
});

// ---------------------------------------------------------------- older records with no trustworthy binding
test('11469: a record added by name before the id was recorded is blocked (never bound on first use, never quarantined) until it is added again', async () => {
  for (const meta of [{ id: 31, ...PUBLIC }, { id: 31, ...PRIVATE, _owner_readable: true }]) {
    const t = await setup();
    try {
      const n = await namedWorld(t);
      const rec = ws(t).state.repos.find(x => x.id === n.added.id);
      delete rec.github_repo_id; // as stored by the code before this PR
      const before = snap(t);
      t.world.repoMeta['octo/pub'] = meta;
      const r = await n.a.json(`/api/reviews/${n.rev.id}`);
      assert.equal(r.status, 403, `${meta.visibility}: ${r.text}`);
      assert.equal(r.json.error.code, 'repo_access_revoked');
      assert.ok(!r.text.includes(CODE));
      assert.equal(snap(t), before, `${meta.visibility}: nothing bound, quarantined, queued or changed`);
      assert.equal(ws(t).state.repos.find(x => x.id === n.added.id).github_repo_id, undefined);
      // Re-binding: adding it again records the id GitHub returns now, only with explicit public evidence.
      const again = await n.a.json('/api/repos', { method: 'POST', body: { full_name: 'octo/pub' } });
      if (meta.private) {
        assert.ok(again.status >= 400, again.text);
        assert.equal(snap(t), before, 'a private answer binds nothing');
        continue;
      }
      assert.equal(again.status, 200, again.text);
      assert.equal(again.json.repo.id, n.added.id, 'the same record');
      assert.equal(again.json.repo.github_repo_id, 31, 'bound to the id GitHub returned');
      assert.equal((await n.a.json(`/api/reviews/${n.rev.id}`)).status, 200);
    } finally { t.restore(); }
  }
});

test('11469: re-adding a bound record whose name now answers with another id is refused and changes nothing', async () => {
  const t = await setup();
  try {
    const n = await namedWorld(t);
    const before = snap(t);
    t.world.repoMeta['octo/pub'] = { id: 99, ...PUBLIC };
    const r = await n.a.json('/api/repos', { method: 'POST', body: { full_name: 'octo/pub' } });
    assert.ok(r.status === 200 && r.json.repo.github_repo_id === 31 || r.status === 409, r.text);
    assert.equal(snap(t), before);
  } finally { t.restore(); }
});

// ---------------------------------------------------------------- similar paths
test('11469 similar path: connecting a GitHub App repository never rebinds a record added by name to another id', async () => {
  const t = await setup();
  try {
    const n = await namedWorld(t);
    const before = snap(t);
    t.world.installs[9001].repos.push({ id: 77, full_name: 'octo/pub', private: false, visibility: 'public', default_branch: 'main' });
    const r = await n.a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 77 } });
    assert.equal(r.status, 409, r.text);
    assert.equal(r.json.error.code, 'conflict');
    assert.equal(snap(t), before, 'the named record keeps id 31, its source and its content');
  } finally { t.restore(); }
});

test('11469 similar path: an inbox refresh never quarantines on PR-list evidence about another repository id', async () => {
  const t = await setup();
  try {
    const n = await namedWorld(t);
    t.world.pulls['octo/pub'] = [pull(3, { html_url: 'https://github.com/octo/pub/pull/3', base: { sha: BASE, repo: { id: 99, ...PRIVATE } } })];
    const r = await n.a.json('/api/inbox/refresh', { method: 'POST', body: { repo_id: n.added.id } });
    assert.equal(r.status, 200, r.text);
    const res = r.json.results.find(x => x.repo_id === n.added.id);
    assert.equal(res.status, 'error');
    assert.equal(res.error.code, 'repo_access_revoked');
    assert.equal(ws(t).state.repos.find(x => x.id === n.added.id).status || 'active', 'active');
    assert.deepEqual(purgeQueue(t), []);
    // The same evidence about the stored id still quarantines.
    ws(t).state.github.refreshed_at = {}; // past the refresh throttle
    t.world.pulls['octo/pub'] = [pull(3, { html_url: 'https://github.com/octo/pub/pull/3', base: { sha: BASE, repo: { id: 31, ...PRIVATE } } })];
    const r2 = await n.a.json('/api/inbox/refresh', { method: 'POST', body: { repo_id: n.added.id } });
    assert.equal(r2.status, 200, r2.text);
    assert.equal(ws(t).state.repos.find(x => x.id === n.added.id).status, 'quarantined');
    assert.equal(purgeQueue(t)[0].github_repo_id, 31);
  } finally { t.restore(); }
});
