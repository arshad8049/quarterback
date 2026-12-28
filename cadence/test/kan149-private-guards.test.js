// KAN-149 11420: private repositories stay refused today on every ingestion path (connect, manual add, import, link,
// inbox refresh, webhook), whatever GitHub's payload shape (private:true, or visibility "private"/"internal" with
// private missing or false), and whatever environment variables are set. Nothing about a refused private repository
// is written to workspace storage. Fake GitHub only (test/ghfakes.js); no network, no model, dummy secrets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { setup, sendWebhook, pull, BASE, HEAD2 } from './ghfakes.js';

const CODE = 'private_repo_unsupported';
const MARK = 'PRIVATE_MARKER_149';
const dump = (t, name) => JSON.stringify([...(t.ns.ctx(name)?.map || new Map())]);

async function alice(t) { const a = t.jar(); await t.signIn(a, 'code-alice'); return a; }
// alice/internal: an "internal" repository whose payload says visibility but not private:true (fail closed).
function withInternal(t) {
  t.world.installs[9001].repos.push({ id: 14, full_name: 'alice/internal', private: false, visibility: 'internal', default_branch: 'main' });
  t.world.pulls['alice/internal'] = [pull(4, { title: MARK })];
}

test('connect: private:true and visibility internal/private are both not connectable and refused with 422', async () => {
  const t = await setup();
  try {
    withInternal(t);
    const a = await alice(t);
    const repos = (await a.json('/api/github/installations')).json.installations[0].repos;
    const by = Object.fromEntries(repos.map(r => [r.full_name, r]));
    assert.equal(by['alice/secret'].connectable, false);
    assert.equal(by['alice/internal'].connectable, false, 'visibility internal is private for Cadence');
    assert.equal(by['alice/internal'].private, true, 'listed as private');
    for (const repo_id of [12, 14]) {
      const r = await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id } });
      assert.equal(r.status, 422, String(repo_id));
      assert.equal(r.json.error.code, CODE);
    }
    for (const full_name of ['alice/secret', 'alice/internal']) {
      const r = await a.json('/api/repos', { method: 'POST', body: { full_name } });
      assert.equal(r.status, 422, full_name);
      assert.equal(r.json.error.code, CODE);
    }
    assert.deepEqual((await a.json('/api/repos')).json.repos, []);
    assert.ok(!dump(t, 'gh:101').includes('alice/internal') && !dump(t, 'gh:101').includes('alice/secret'), 'nothing about refused repos stored');
  } finally { t.restore(); }
});

test('import and link: a PR whose base repo is private by flag or by visibility is refused and nothing is stored', async () => {
  const t = await setup();
  try {
    const a = await alice(t);
    t.world.pulls['octo/pub'] = [
      pull(3, { title: MARK, base: { sha: BASE, repo: { private: true } } }),
      pull(5, { title: MARK, base: { sha: BASE, repo: { private: false, visibility: 'private' } } }),
      pull(6, { title: MARK, base: { sha: BASE, repo: { visibility: 'internal' } } }),
    ];
    const q = (await a.json('/api/requests', { method: 'POST', body: { title: 'R', description: '', criteria: ['x'] } })).json.request;
    assert.equal((await a.json(`/api/requests/${q.id}/approve`, { method: 'POST', body: { version: 1 } })).status, 200);
    for (const n of [3, 5, 6]) {
      const url = `https://github.com/octo/pub/pull/${n}`;
      const imp = await a.json('/api/imports', { method: 'POST', body: { pr_url: url } });
      assert.equal(imp.status, 422, `import #${n}`);
      assert.equal(imp.json.error.code, CODE);
      const ln = await a.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: url } });
      assert.equal(ln.status, 422, `link #${n}`);
      assert.equal(ln.json.error.code, CODE);
    }
    assert.ok(!dump(t, 'gh:101').includes(MARK), 'no private PR title stored');
  } finally { t.restore(); }
});

test('inbox refresh: a connected repo whose PR list reports a private base (by visibility) is refused', async () => {
  const t = await setup();
  try {
    const a = await alice(t);
    const repo = (await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } })).json.repo;
    t.world.pulls['alice/app'] = [pull(7, { title: MARK, base: { sha: BASE, repo: { visibility: 'private' } } })];
    const r = await a.json('/api/inbox/refresh', { method: 'POST', body: { repo_id: repo.id } });
    assert.equal(r.json.results[0].status, 'error');
    assert.equal(r.json.results[0].error.code, CODE);
    assert.ok(!dump(t, 'gh:101').includes(MARK));
  } finally { t.restore(); }
});

test('webhook: a pull_request event for a connected repo that is now private (flag or visibility) is a no-op that writes nothing', async () => {
  const t = await setup();
  try {
    const a = await alice(t);
    await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } });
    const before = dump(t, 'gh:101');
    const payload = repository => ({ action: 'opened', installation: { id: 9001 }, repository, pull_request: pull(31, { title: MARK, head: { sha: HEAD2 } }) });
    for (const [delivery, repository] of [
      ['p-flag', { id: 11, full_name: 'alice/app', private: true }],
      ['p-vis', { id: 11, full_name: 'alice/app', private: false, visibility: 'private' }],
      ['p-internal', { id: 11, full_name: 'alice/app', visibility: 'internal' }],
    ]) {
      const r = await sendWebhook(t, 'pull_request', payload(repository), { delivery });
      assert.equal(r.status, 200, delivery);
      assert.equal(r.json.noop, 1, delivery);
      assert.equal(r.json.applied, 0, delivery);
    }
    assert.equal(dump(t, 'gh:101'), before, 'nothing written');
    assert.ok(!dump(t, 'gh:101').includes(MARK));
  } finally { t.restore(); }
});

test('webhook: a private repository added to the installation is not connected and its name is not stored', async () => {
  const t = await setup();
  try {
    await alice(t);
    const r = await sendWebhook(t, 'installation_repositories', { action: 'added', installation: { id: 9001 },
      repositories_added: [{ id: 15, full_name: 'alice/' + MARK.toLowerCase(), private: true }], repositories_removed: [] });
    assert.equal(r.status, 200);
    const s = dump(t, 'gh:101');
    assert.ok(!s.toLowerCase().includes(MARK.toLowerCase()), 'added private repo name not stored');
    assert.ok(!/"github_repo_id":15/.test(s));
  } finally { t.restore(); }
});

test('no environment variable turns private access on (connect and import stay refused)', async () => {
  const t = await setup({ envOver: { PRIVATE_REPOS: 'on', PRIVATE_PILOT: '1', PRIVATE_PILOT_LOGINS: 'alice', CADENCE_PRIVATE_REPOS: 'true', PRIVATE_REPOS_ENABLED: 'yes' } });
  try {
    const a = await alice(t);
    const c = await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 12 } });
    assert.equal(c.json.error.code, CODE);
    t.world.pulls['octo/pub'] = [pull(3, { base: { sha: BASE, repo: { private: true } } })];
    const imp = await a.json('/api/imports', { method: 'POST', body: { pr_url: 'https://github.com/octo/pub/pull/3' } });
    assert.equal(imp.json.error.code, CODE);
  } finally { t.restore(); }
});

test('single gate: worker code reads repository privacy only through worker/private-policy.js', () => {
  const dir = new URL('../worker/', import.meta.url);
  const offenders = [];
  for (const f of readdirSync(dir, { recursive: true }).map(String).filter(f => f.endsWith('.js') && f !== 'private-policy.js')) {
    readFileSync(new URL(f, dir), 'utf8').split('\n').forEach((line, i) => {
      if (/\.private\b|\bvisibility\b/.test(line.replace(/\/\/.*$/, ''))) offenders.push(`${f}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(offenders, [], 'use isPrivate()/privateRefused() from worker/private-policy.js');
  const policy = readFileSync(new URL('private-policy.js', dir), 'utf8');
  assert.match(policy, /export const DISABLED_PILOT = Object\.freeze\(\{ enabled: false/);
  assert.doesNotMatch(policy, /\benv\.[A-Z_]+/, 'the policy never reads an environment variable');
});
