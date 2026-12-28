// KAN-149 senior 11440 (classification fix): a repository is public for Cadence ONLY when GitHub says so explicitly,
// with private === false AND visibility === "public" (GitHub's REST repository objects, the PR base.repo and webhook
// `repository` objects carry both fields). Absent, null, wrongly typed, unknown, differently cased or contradictory
// fields, and "internal", are refused (fail closed) on every ingestion path: connect, the installation list's
// connectable flag, manual add (installation and public routes), import, link, inbox refresh (PR list and installation
// recheck), webhook slim/apply, and installation-token routing. Normalized records keep the evidence.
// Fake GitHub only (test/ghfakes.js); no network, no model, dummy secrets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../worker/private-policy.js';
import * as G from '../worker/github.js';
import { setup, sendWebhook, pull, BASE, HEAD2 } from './ghfakes.js';

const CODE = 'private_repo_unsupported';
const MARK = 'NOT_PUBLIC_MARKER_11440';
const PUBLIC = { private: false, visibility: 'public' };
// Shapes without explicit, consistent public evidence. None of them is a confirmed private/internal repository either
// (that needs private === true with visibility "private"/"internal"); see the lifecycle tests for those.
export const NOT_PUBLIC = [
  ['absent fields', {}],
  ['private:false, visibility missing', { private: false }],
  ['visibility public, private missing', { visibility: 'public' }],
  ['visibility public with private:true', { private: true, visibility: 'public' }],
  ['private:false with visibility private', { private: false, visibility: 'private' }],
  ['private:false with visibility internal', { private: false, visibility: 'internal' }],
  ['unknown visibility', { private: false, visibility: 'unknown' }],
  ['visibility in another case', { private: false, visibility: 'Public' }],
  ['private null', { private: null, visibility: 'public' }],
  ['visibility null', { private: false, visibility: null }],
  ['private as a string', { private: 'false', visibility: 'public' }],
  ['private as a number', { private: 0, visibility: 'public' }],
  ['visibility as an array', { private: false, visibility: ['public'] }],
  ['visibility as an object', { private: false, visibility: { name: 'public' } }],
];
const dump = (t, name) => JSON.stringify([...(t.ns.ctx(name)?.map || new Map())]);
async function alice(t) { const a = t.jar(); await t.signIn(a, 'code-alice'); return a; }

test('pure: public only with private === false AND visibility "public"; the senior\'s cases {}, {private:null}, {visibility:"unknown"} are refused and model-ineligible', () => {
  assert.equal(P.visibilityOf(PUBLIC), 'public');
  assert.equal(P.isPublic(PUBLIC), true);
  assert.equal(P.privateRefused(PUBLIC), false);
  assert.equal(P.modelEgressAllowed(PUBLIC), true);
  const cases = [...NOT_PUBLIC.map(([, r]) => r), { private: null }, { visibility: 'unknown' }, undefined, null, 'public', 42, [], [PUBLIC]];
  for (const r of cases) {
    const k = JSON.stringify(r) ?? String(r);
    assert.equal(P.visibilityOf(r), 'unconfirmed', k);
    assert.equal(P.isPublic(r), false, k);
    assert.equal(P.isPrivate(r), true, k);
    assert.equal(P.privateRefused(r), true, `refused: ${k}`);
    assert.equal(P.modelEgressAllowed(r), false, `model-ineligible: ${k}`);
    assert.equal(P.privateAccess({ repo: r }).rule, 'visibility_unconfirmed', k);
    assert.deepEqual(P.cliUploadPlan({ repo: r, binding: { diff_sha256: 'sha256:x' }, findings: [{ file: 'a.js' }] }), { upload: false, payload: null, rule: 'private_local_only' }, k);
  }
  // Confirmed (consistent) private/internal records are classified as such, never public.
  assert.equal(P.visibilityOf({ private: true, visibility: 'private' }), 'private');
  assert.equal(P.visibilityOf({ private: true, visibility: 'internal' }), 'internal');
});

test('Q3: internal is restricted and never eligible for the personal pilot, even when selected in an enabled pilot fixture', () => {
  const ME = { id: 9001, account_type: 'User', account_login: 'alice', suspended: false };
  const PILOT = { enabled: true, invited: ['alice'], selected: { alice: [14] } };
  const internal = { id: 14, full_name: 'alice/internal', private: true, visibility: 'internal' };
  const d = P.privateAccess({ repo: internal, installation: ME, login: 'alice' }, PILOT);
  assert.deepEqual([d.allowed, d.rule, d.code], [false, 'internal_restricted', CODE]);
  assert.equal(P.privateRefused(internal), true);
  assert.equal(P.modelEgressAllowed(internal), false);
  // An unconfirmed record is never pilot-eligible either.
  assert.equal(P.privateAccess({ repo: { id: 14, private: true }, installation: ME, login: 'alice' }, PILOT).rule, 'visibility_unconfirmed');
});

test('Q1: a private (or unconfirmed) repository uploads nothing from the CLI: no diff, no digests, no binding metadata, no findings', () => {
  const binding = { request_version_digest: 'sha256:' + '1'.repeat(64), repo: 'alice/secret', pr: 7, head_sha: 'a'.repeat(40), base_sha: 'b'.repeat(40), diff_sha256: 'sha256:' + '2'.repeat(64) };
  for (const repo of [{ private: true, visibility: 'private' }, { private: true, visibility: 'internal' }, {}]) {
    const plan = P.cliUploadPlan({ repo, binding, findings: [{ file: 'a.js', line: 1, kind: 'k', criterion_id: 'c1' }] });
    assert.deepEqual(plan, { upload: false, payload: null, rule: 'private_local_only' });
    assert.ok(!/sha256|alice|a\.js/.test(JSON.stringify(plan)));
  }
});

test('normalized records keep the evidence: classification survives normalization (installation list, webhook slim)', () => {
  for (const r of [PUBLIC, { private: true, visibility: 'private' }, { private: true, visibility: 'internal' }, ...NOT_PUBLIC.map(([, x]) => x)]) {
    const n = P.normalizeVisibility(r);
    assert.equal(P.visibilityOf(n), P.visibilityOf(r), JSON.stringify(r));
    assert.equal(typeof n.private, 'boolean');
    const slim = G.slimWebhook('pull_request', { action: 'opened', installation: { id: 9001 }, repository: { id: 11, full_name: 'alice/app', ...r }, pull_request: pull(31) }, 'd1');
    assert.equal(P.visibilityOf(slim.repository), P.visibilityOf(r), 'slim: ' + JSON.stringify(r));
  }
});

test('webhook apply: a slimmed message without explicit public evidence (e.g. the old {id, private:false} shape) is skipped, nothing written', () => {
  const state = { repos: [{ id: 'repo_1', full_name: 'alice/app', source: 'github-app', installation_id: 9001, github_repo_id: 11, status: 'active' }], requests: [], reviews: [], events: [], jobs: [] };
  const deps = { now: () => '2026-12-29T00:00:00.000Z', randomId: () => 'x' };
  G.ghState(state); // the default GitHub sub-state, as a real workspace has it
  for (const repository of [{ id: 11, private: false }, { id: 11 }, { id: 11, private: false, visibility: 'unconfirmed' }]) {
    const before = JSON.stringify(state);
    const r = G.applyWebhook(state, deps, { delivery: 'd-' + JSON.stringify(repository), event: 'pull_request', action: 'opened', installation_id: 9001, repository, pull_request: pull(31, { title: MARK }) });
    assert.equal(r.ack, 'noop', JSON.stringify(repository));
    assert.equal(r.reason, 'visibility_unconfirmed');
    assert.equal(JSON.stringify(state), before, 'nothing written');
  }
});

test('connect, installation list and manual add (installation route): every not-explicitly-public shape is not connectable and refused with 422', async () => {
  const t = await setup();
  try {
    NOT_PUBLIC.forEach(([, shape], i) => t.world.installs[9001].repos.push({ id: 100 + i, full_name: `alice/np${i}`, default_branch: 'main', ...shape }));
    const a = await alice(t);
    const listed = Object.fromEntries((await a.json('/api/github/installations')).json.installations[0].repos.map(r => [r.full_name, r]));
    assert.equal(listed['alice/app'].connectable, true, 'explicit public still connectable');
    assert.equal(listed['alice/app'].visibility, 'public');
    for (const [name, , i] of NOT_PUBLIC.map(([n, s], j) => [n, s, j])) {
      const r = listed[`alice/np${i}`];
      assert.equal(r.connectable, false, `connectable: ${name}`);
      assert.equal(r.private, true, `listed as not public: ${name}`);
      const c = await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 100 + i } });
      assert.equal(c.status, 422, `connect: ${name}`);
      assert.equal(c.json.error.code, CODE);
      const m = await a.json('/api/repos', { method: 'POST', body: { full_name: `alice/np${i}` } });
      assert.equal(m.status, 422, `manual add: ${name}`);
      assert.equal(m.json.error.code, CODE);
    }
    assert.deepEqual((await a.json('/api/repos')).json.repos, []);
    assert.ok(!/alice\/np\d/.test(dump(t, 'gh:101')), 'nothing about refused repos stored');
    // The legitimate flow keeps working.
    assert.equal((await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } })).status, 201);
  } finally { t.restore(); }
});

test('manual add (public route, read by name): a repository GitHub does not explicitly call public is not added', async () => {
  const t = await setup();
  try {
    NOT_PUBLIC.forEach(([, shape], i) => t.world.installs[9002].repos.push({ id: 200 + i, full_name: `bob/np${i}`, default_branch: 'main', ...shape }));
    const a = await alice(t);
    for (const [name, , i] of NOT_PUBLIC.map(([n, s], j) => [n, s, j])) {
      const r = await a.json('/api/repos', { method: 'POST', body: { full_name: `bob/np${i}` } });
      assert.equal(r.status, 404, `manual add: ${name}`);
      assert.equal(r.json.error.code, 'repo_not_found');
    }
    assert.deepEqual((await a.json('/api/repos')).json.repos, []);
    assert.equal((await a.json('/api/repos', { method: 'POST', body: { full_name: 'bob/tool' } })).status, 201, 'explicit public is still added');
  } finally { t.restore(); }
});

test('import and link: a PR whose base repo lacks explicit public evidence (including an absent or null base.repo) is refused; nothing stored', async () => {
  const t = await setup();
  try {
    const a = await alice(t);
    const shapes = [...NOT_PUBLIC, ['base.repo absent', undefined], ['base.repo null', null]];
    t.world.pulls['octo/pub'] = shapes.map(([, shape], i) => pull(10 + i, { title: MARK, base: { sha: BASE, repo: shape } }));
    const q = (await a.json('/api/requests', { method: 'POST', body: { title: 'R', description: '', criteria: ['x'] } })).json.request;
    assert.equal((await a.json(`/api/requests/${q.id}/approve`, { method: 'POST', body: { version: 1 } })).status, 200);
    for (const [name, , i] of shapes.map(([n, s], j) => [n, s, j])) {
      const url = `https://github.com/octo/pub/pull/${10 + i}`;
      const imp = await a.json('/api/imports', { method: 'POST', body: { pr_url: url } });
      assert.equal(imp.status, 422, `import: ${name}`);
      assert.equal(imp.json.error.code, CODE);
      const ln = await a.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: url } });
      assert.equal(ln.status, 422, `link: ${name}`);
      assert.equal(ln.json.error.code, CODE);
    }
    assert.ok(!dump(t, 'gh:101').includes(MARK), 'no PR title stored');
    t.world.pulls['octo/pub'] = [pull(3, { html_url: 'https://github.com/octo/pub/pull/3' })];
    assert.equal((await a.json('/api/imports', { method: 'POST', body: { pr_url: 'https://github.com/octo/pub/pull/3' } })).status, 201, 'explicit public PR still imports');
  } finally { t.restore(); }
});

test('inbox refresh (PR list): a base repo without explicit public evidence refuses the refresh and stores nothing', async () => {
  for (const [name, shape] of NOT_PUBLIC) {
    const t = await setup();
    try {
      const a = await alice(t);
      const repo = (await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } })).json.repo;
      t.world.pulls['alice/app'] = [pull(7, { title: MARK, base: { sha: BASE, repo: shape } })];
      const r = await a.json('/api/inbox/refresh', { method: 'POST', body: { repo_id: repo.id } });
      assert.equal(r.json.results[0].status, 'error', name);
      assert.equal(r.json.results[0].error.code, CODE, name);
      assert.ok(!dump(t, 'gh:101').includes(MARK), name);
    } finally { t.restore(); }
  }
});

test('inbox refresh (installation recheck): a connected repo whose installation entry loses explicit public evidence is not refreshed', async () => {
  for (const [name, shape] of NOT_PUBLIC) {
    const t = await setup();
    try {
      const a = await alice(t);
      const repo = (await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } })).json.repo;
      const def = t.world.installs[9001].repos.find(r => r.id === 11);
      delete def.private; delete def.visibility; Object.assign(def, shape);
      t.world.pulls['alice/app'] = [pull(7, { title: MARK })];
      t.ns.restart('gh:101'); // drop the in-memory installation cache
      const r = await a.json('/api/inbox/refresh', { method: 'POST', body: { repo_id: repo.id } });
      assert.equal(r.json.results[0].status, 'error', name);
      assert.equal(r.json.results[0].error.code, CODE, name);
      assert.ok(!dump(t, 'gh:101').includes(MARK), name);
    } finally { t.restore(); }
  }
});

test('webhook (slim + apply): a pull_request whose repository lacks explicit public evidence is skipped and writes nothing', async () => {
  const t = await setup();
  try {
    const a = await alice(t);
    await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } });
    const before = dump(t, 'gh:101');
    for (const [name, shape] of NOT_PUBLIC) {
      const r = await sendWebhook(t, 'pull_request', { action: 'opened', installation: { id: 9001 }, repository: { id: 11, full_name: 'alice/app', ...shape }, pull_request: pull(31, { title: MARK, head: { sha: HEAD2 } }) });
      assert.equal(r.status, 200, name);
      assert.equal(r.json.noop, 1, name);
      assert.equal(r.json.applied, 0, name);
    }
    assert.equal(dump(t, 'gh:101'), before, 'nothing written');
    const ok = await sendWebhook(t, 'pull_request', { action: 'opened', installation: { id: 9001 }, repository: { id: 11, full_name: 'alice/app', ...PUBLIC }, pull_request: pull(32, { head: { sha: HEAD2 } }) });
    assert.equal(ok.json.applied, 1, 'explicit public still applies');
  } finally { t.restore(); }
});

test('installation-token routing: a repo listed without explicit public evidence never gets an installation token', async () => {
  const t = await setup();
  try {
    NOT_PUBLIC.forEach(([, shape], i) => {
      t.world.installs[9001].repos.push({ id: 300 + i, full_name: `alice/tr${i}`, default_branch: 'main', ...shape });
      t.world.pulls[`alice/tr${i}`] = [pull(4, { base: { sha: BASE, repo: shape } })];
    });
    const a = await alice(t);
    await a.json('/api/github/installations'); // fills the membership cache
    for (const [name, , i] of NOT_PUBLIC.map(([n, s], j) => [n, s, j])) {
      const from = t.world.calls.length;
      await a.json('/api/imports', { method: 'POST', body: { pr_url: `https://github.com/alice/tr${i}/pull/4` } });
      const hits = t.world.calls.slice(from).filter(c => c.url.includes(`/repos/alice/tr${i}/`));
      assert.ok(hits.length > 0, name);
      for (const c of hits) assert.ok(!String(c.auth).startsWith('Bearer inst-'), `${name}: ${c.auth}`);
    }
  } finally { t.restore(); }
});
