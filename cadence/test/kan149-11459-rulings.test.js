// KAN-149 senior 11459: the four quarantine rulings on PR #129.
//   (a) a quarantined record is never reactivated while its purge is outstanding. Reconnecting is explicit, needs
//       confirmed public status and a completed disposition, keeps the GitHub repository id, and makes a fresh
//       connection generation; an old purge never reaches the new generation's data.
//   (b) quarantined content is left out of request detail, lists, links, activity, search (built from the lists),
//       Insights, policies, exports and write responses; unrelated public links on a mixed request stay, with no
//       restricted title, summary, path or count. Direct links answer a generic "unavailable" error.
//   (c) repositories added by name are rechecked against GitHub's own repository record at content access,
//       ingestion, job execution and the model route, once per request; a temporary lookup failure blocks without
//       quarantining or deleting anything. No inbox visit is needed.
//   (d) deletion is never executed: the purge is queued only, nothing in the worker runs it, and no environment
//       variable turns it on. The fixture executor below runs on a COPY of fake storage.
// Fake GitHub and fake storage only; no network, no model, dummy secrets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { setup, pull, DIFF, BASE } from './ghfakes.js';
import * as PP from '../worker/private-policy.js';

const WS = 'gh:101';
const CODE = 'QUARANTINE_CODE_11459';
const PR_TITLE = 'SECRET_PR_TITLE_11459';
const REQ_TITLE = 'RESTRICTED_REQUEST_11459';
const ws = t => t.ns.instance(WS);
const map = t => t.ns.ctx(WS).map;
const purgeQueue = t => (ws(t).state.github && ws(t).state.github.purge_queue) || [];
const PRIVATE = { private: true, visibility: 'private' };
const PUBLIC = { private: false, visibility: 'public' };
const setInstalled = (t, id, fields) => { const d = t.world.installs[9001].repos.find(r => r.id === id); delete d.private; delete d.visibility; Object.assign(d, fields); };
const repoOf = async (a, id) => (await a.json('/api/repos')).json.repos.find(r => r.id === id);
const loadQ = async () => { try { return await import('../worker/quarantine.js'); } catch { return null; } };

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
async function linkAndReview(a, q, prUrl) {
  const l = await a.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: prUrl } });
  assert.ok(l.json.link, `linked ${prUrl}: ${l.text}`);
  const rv = await a.json('/api/reviews', { method: 'POST', body: { request_id: q.id, link_id: l.json.link.id } });
  assert.ok(rv.json.review, `reviewed ${prUrl}: ${rv.text}`);
  return { link: l.json.link, rev: rv.json.review };
}
// alice/app (GitHub App, id 11) with a restricted request, a mixed request (alice/app + alice/lib) and an import.
async function appWorld(t) {
  const a = await signedIn(t);
  t.world.pulls['alice/app'][0].title = PR_TITLE;
  t.world.pulls['alice/lib'] = [pull(9, { html_url: 'https://github.com/alice/lib/pull/9', title: 'Public lib change' })];
  const app = (await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } })).json.repo;
  const lib = (await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 13 } })).json.repo;
  const own = await approvedRequest(a, { title: REQ_TITLE, repo_id: app.id, allowed_paths: ['src/secret-path-11459/'] });
  const ownR = await linkAndReview(a, own, 'https://github.com/alice/app/pull/7');
  const mixed = await approvedRequest(a, { title: 'Mixed request' });
  const mixApp = await linkAndReview(a, mixed, 'https://github.com/alice/app/pull/7');
  const mixLib = await linkAndReview(a, mixed, 'https://github.com/alice/lib/pull/9');
  const imp = (await a.json('/api/imports', { method: 'POST', body: { pr_url: 'https://github.com/alice/app/pull/7' } })).json.request;
  await a.json('/api/inbox/refresh', { method: 'POST', body: { repo_id: app.id } });
  return { a, app, lib, own, ownR, mixed, mixApp, mixLib, imp };
}
async function quarantineApp(t, w) {
  setInstalled(t, 11, PRIVATE);
  t.ns.restart(WS);
  const r = await w.a.json(`/api/reviews/${w.mixApp.rev.id}/diff`);
  assert.equal(r.status, 403);
  assert.equal((await repoOf(w.a, w.app.id)).status, 'quarantined');
}
const noLeak = (label, text, extra = []) => {
  for (const s of [PR_TITLE, REQ_TITLE, CODE, 'secret-path-11459', 'github.com/alice/app/', ...extra]) assert.ok(!String(text).includes(s), `${label} leaks ${s}`);
};

// ---------------------------------------------------------------- (b) projections
test('11459 b: quarantined content is left out of lists, request detail, activity, Insights, policies, exports and the inbox; mixed requests keep their public link', async () => {
  const t = await setup();
  try {
    const w = await appWorld(t);
    const { a } = w;
    const before = await a.json(`/api/requests/${w.mixed.id}`);
    assert.ok(before.text.includes(PR_TITLE), 'precondition: the mixed request shows the PR before');
    await quarantineApp(t, w);
    const restrictedIds = [w.own.id, w.ownR.rev.id, w.mixApp.rev.id, w.mixApp.link.id, w.imp.id, w.ownR.link.id];
    // Lists (and the search the UI builds from them).
    const reqs = await a.json('/api/requests');
    noLeak('GET /api/requests', reqs.text, restrictedIds);
    const mixedSummary = reqs.json.requests.find(q => q.id === w.mixed.id);
    assert.equal(mixedSummary.links_count, 1, 'mixed request counts only its public link');
    assert.equal(mixedSummary.reviews_count, 1, 'mixed request counts only its public review');
    const revs = await a.json('/api/reviews');
    noLeak('GET /api/reviews', revs.text, restrictedIds);
    assert.deepEqual(revs.json.reviews.map(r => r.id), [w.mixLib.rev.id]);
    // Request detail: the public link stays, the restricted one is gone without a trace.
    const det = await a.json(`/api/requests/${w.mixed.id}`);
    assert.equal(det.status, 200);
    noLeak('GET mixed request', det.text, restrictedIds);
    assert.deepEqual(det.json.request.links.map(l => l.id), [w.mixLib.link.id]);
    assert.deepEqual(det.json.reviews.map(r => r.id), [w.mixLib.rev.id]);
    // The public review's own page, export and export.json carry the request without the restricted link.
    for (const path of [`/api/reviews/${w.mixLib.rev.id}`, `/api/reviews/${w.mixLib.rev.id}/export`, `/api/reviews/${w.mixLib.rev.id}/export.json`]) {
      const r = await a.json(path);
      assert.equal(r.status, 200, path);
      noLeak(path, r.text, restrictedIds);
    }
    // Activity, overview, Insights, policies, AI usage, inbox.
    for (const path of ['/api/events', '/api/overview', '/api/insights', '/api/policies', '/api/ai', '/api/inbox?state=all']) {
      const r = await a.json(path);
      assert.equal(r.status, 200, path);
      noLeak(path, r.text, restrictedIds);
    }
    for (const path of ['/api/insights', '/api/policies']) assert.ok(!(await a.json(path)).text.includes('alice/app'), `${path} names no quarantined repository`);
    // A write response carries the request without the restricted link.
    const relink = await a.json(`/api/requests/${w.mixed.id}/links`, { method: 'POST', body: { pr_url: 'https://github.com/alice/lib/pull/9' } });
    assert.equal(relink.status, 200, relink.text);
    noLeak('POST link response', relink.text, restrictedIds);
  } finally { t.restore(); }
});

test('11459 b: direct links to restricted requests, links and reviews answer a generic unavailable error; previously loaded pages no longer load', async () => {
  const t = await setup();
  try {
    const w = await appWorld(t);
    const { a } = w;
    const pages = [`/api/requests/${w.own.id}`, `/api/requests/${w.imp.id}`, `/api/reviews/${w.ownR.rev.id}`, `/api/reviews/${w.mixApp.rev.id}`, `/api/reviews/${w.mixApp.rev.id}/export.json`];
    for (const p of pages) assert.equal((await a.json(p)).status, 200, `precondition: ${p} loads before`);
    await quarantineApp(t, w);
    const calls = [
      ...pages.map(p => ['GET', p]),
      ['POST', `/api/requests/${w.own.id}/versions`, { description: 'x', criteria: ['works'] }],
      ['POST', `/api/requests/${w.own.id}/approve`, { version: 1 }],
      ['POST', `/api/requests/${w.mixed.id}/links/${w.mixApp.link.id}/rereview`, {}],
      ['POST', '/api/reviews', { request_id: w.mixed.id, link_id: w.mixApp.link.id }],
    ];
    for (const [method, path, body] of calls) {
      const r = await a.json(path, { method, ...(body ? { body } : {}) });
      assert.equal(r.status, 403, `${method} ${path}: ${r.text}`);
      assert.equal(r.json.error.code, 'repo_access_revoked', `${method} ${path}`);
      assert.match(r.json.error.message, /unavailable/i, `${method} ${path}`);
      noLeak(`${method} ${path}`, r.text);
    }
  } finally { t.restore(); }
});

// ---------------------------------------------------------------- (a) reconnect
test('11459 a: a quarantined repo is not reactivated while its purge is outstanding; reconnect is explicit, needs public status and a completed disposition, and starts a fresh generation', async () => {
  const t = await setup();
  try {
    const w = await appWorld(t);
    const { a } = w;
    await quarantineApp(t, w);
    setInstalled(t, 11, PUBLIC); // GitHub says public again
    t.ns.restart(WS);
    const plain = await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } });
    assert.equal(plain.status, 409, plain.text);
    assert.equal(plain.json.error.code, 'conflict');
    assert.equal((await repoOf(a, w.app.id)).status, 'quarantined', 'not reactivated by a plain connect');
    const byName = await a.json('/api/repos', { method: 'POST', body: { full_name: 'alice/app' } });
    assert.equal(byName.status, 409, byName.text);
    const pending = await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11, reconnect: true } });
    assert.equal(pending.status, 409, pending.text);
    assert.match(pending.json.error.message, /deletion review/);
    assert.equal((await repoOf(a, w.app.id)).status, 'quarantined', 'not reactivated while the purge is queued');
    assert.equal((await a.json(`/api/reviews/${w.mixApp.rev.id}`)).status, 403, 'old content stays inaccessible');
    // A completed disposition (what a separately approved executor would record) is still not enough while GitHub
    // does not confirm the repository is public.
    purgeQueue(t).forEach(p => { p.status = 'completed'; });
    setInstalled(t, 11, PRIVATE); // connect reads a fresh installation list
    const stillPrivate = await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11, reconnect: true } });
    assert.equal(stillPrivate.status, 422, stillPrivate.text);
    setInstalled(t, 11, PUBLIC);
    const rc = await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11, reconnect: true } });
    assert.equal(rc.status, 201, rc.text);
    const fresh = rc.json.repo;
    assert.notEqual(fresh.id, w.app.id, 'a fresh record, not the old one');
    assert.equal(fresh.github_repo_id, 11, 'same immutable GitHub repository id');
    assert.equal(fresh.generation, 2);
    assert.equal(fresh.previous_repo_id, w.app.id);
    assert.equal(fresh.status, 'active');
    assert.equal((await repoOf(a, w.app.id)).status, 'quarantined', 'the old record stays quarantined');
    for (const p of [`/api/reviews/${w.mixApp.rev.id}`, `/api/requests/${w.own.id}`, `/api/requests/${w.imp.id}`]) assert.equal((await a.json(p)).status, 403, `old content stays unavailable after reconnect: ${p}`);
    noLeak('mixed request after reconnect', (await a.json(`/api/requests/${w.mixed.id}`)).text, [w.mixApp.link.id]);
    // New data under the new generation works.
    const q2 = await approvedRequest(a, { title: 'Generation two', repo_id: fresh.id });
    const g2 = await linkAndReview(a, q2, 'https://github.com/alice/app/pull/7');
    assert.equal((await a.json(`/api/reviews/${g2.rev.id}`)).status, 200);
    const rf = await a.json('/api/inbox/refresh', { method: 'POST', body: { repo_id: fresh.id } });
    assert.equal(rf.json.results[0].status, 'refreshed', rf.text);
    // Never let an old purge affect new data: replay the OLD purge on a copy of the storage.
    const Q = await loadQ();
    assert.ok(Q, 'worker/quarantine.js exists');
    const later = Date.now() + 86400000;
    map(t).set('rollback_state_v1:1700000000000', { diffs: { [w.mixApp.rev.id]: CODE } });
    map(t).set(`rollback_state_v1:${later}`, { diffs: { [g2.rev.id]: 'new generation' } });
    const copy = new Map([...map(t)].map(([k, v]) => [k, structuredClone(v)]));
    const old = purgeQueue(t)[0];
    const scope = Q.purgeScope(ws(t).state, old);
    const plan = PP.privateDeletionPlan([...copy.keys()], { trigger: 'visibility_lost', review_ids: scope.review_ids, job_ids: scope.job_ids, rollback_until: scope.rollback_until });
    for (const k of plan.delete) copy.delete(k);
    const gh = copy.get('m:github');
    for (const k of scope.inbox_keys) delete gh.inbox[k];
    assert.ok(copy.has(`diff:${g2.rev.id}`) && copy.has(`rev:${g2.rev.id}`), 'the new review and its diff survive the old purge');
    assert.ok(copy.has(`rollback_state_v1:${later}`), 'a rollback copy written after the purge was queued survives');
    assert.ok(!copy.has('rollback_state_v1:1700000000000'), 'the older rollback copy is in the old purge');
    assert.ok(gh.inbox['alice/app#7'] && gh.inbox['alice/app#7'].repo_id === fresh.id, 'the new generation inbox entry survives');
    assert.ok(!copy.has(`diff:${w.mixApp.rev.id}`), 'the old review diff is in the old purge');
  } finally { t.restore(); }
});

// ---------------------------------------------------------------- (c) named repositories
async function namedWorld(t) {
  const a = await signedIn(t);
  t.world.pulls['octo/pub'] = [pull(3, { html_url: 'https://github.com/octo/pub/pull/3', title: PR_TITLE }), pull(4, { html_url: 'https://github.com/octo/pub/pull/4' })];
  const added = (await a.json('/api/repos', { method: 'POST', body: { full_name: 'octo/pub' } })).json.repo;
  assert.equal(added.source, 'github-public');
  const q = await approvedRequest(a, { title: REQ_TITLE, repo_id: added.id });
  const { link, rev } = await linkAndReview(a, q, 'https://github.com/octo/pub/pull/3');
  return { a, added, q, link, rev };
}
const lookups = (t, from, full = 'octo/pub') => t.world.calls.slice(from).filter(c => new URL(c.url).pathname === `/repos/${full}`).length;
const listReads = (t, from, full = 'octo/pub') => t.world.calls.slice(from).filter(c => new URL(c.url).pathname === `/repos/${full}/pulls`).length;

test('11459 c: a named repository that turns private is quarantined at content access, without an inbox visit; one lookup per request', async () => {
  const t = await setup();
  try {
    const n = await namedWorld(t);
    const { a } = n;
    assert.equal(n.added.github_repo_id, 31, 'the immutable GitHub id is recorded when added by name');
    let from = t.world.calls.length;
    const det = await a.json(`/api/requests/${n.q.id}`);
    assert.equal(det.status, 200);
    assert.equal(lookups(t, from), 1, 'request detail rechecks the named repository once');
    from = t.world.calls.length;
    await a.json(`/api/requests/${n.q.id}/links`, { method: 'POST', body: { pr_url: 'https://github.com/octo/pub/pull/4' } });
    assert.equal(lookups(t, from), 1, 'ingestion rechecks once (coalesced within the request)');
    t.world.repoMeta['octo/pub'] = { ...PRIVATE, _owner_readable: true };
    from = t.world.calls.length;
    const r = await a.json(`/api/reviews/${n.rev.id}`);
    assert.equal(r.status, 403, r.text);
    assert.equal(r.json.error.code, 'repo_access_revoked');
    noLeak('quarantined review', r.text);
    assert.equal(listReads(t, from), 0, 'no PR-list (inbox) read was needed');
    assert.equal((await repoOf(a, n.added.id)).status, 'quarantined');
    assert.ok(purgeQueue(t)[0].review_ids.includes(n.rev.id));
    assert.ok(map(t).has(`diff:${n.rev.id}`), 'nothing deleted');
  } finally { t.restore(); }
});

test('11459 c: ingestion, the model route and a queued job recheck a named repository before using it', async () => {
  for (const step of ['link', 'review', 'ai', 'job']) {
    const t = await setup();
    try {
      const n = await namedWorld(t);
      const { a } = n;
      if (step === 'job') {
        ws(t).state.jobs.push({ id: 'job_named', kind: 'inbox-refresh', repo_id: n.added.id, status: 'queued', created_at: new Date().toISOString(), run_after: new Date(0).toISOString(), cancelled_reason: null });
      }
      t.world.repoMeta['octo/pub'] = { ...PRIVATE, _owner_readable: true };
      const from = t.world.calls.length;
      let r;
      if (step === 'link') r = await a.json(`/api/requests/${n.q.id}/links`, { method: 'POST', body: { pr_url: 'https://github.com/octo/pub/pull/4' } });
      if (step === 'review') r = await a.json('/api/reviews', { method: 'POST', body: { request_id: n.q.id, link_id: n.link.id } });
      if (step === 'ai') r = await a.json(`/api/reviews/${n.rev.id}/ai`, { method: 'POST', body: {} });
      if (step === 'job') { r = await a.json('/api/inbox'); assert.equal(r.status, 200); }
      if (step !== 'job') { assert.equal(r.status, 403, `${step}: ${r.text}`); assert.equal(r.json.error.code, 'repo_access_revoked'); }
      assert.ok(lookups(t, from) >= 1, `${step}: GitHub's repository record was read`);
      assert.equal((await repoOf(a, n.added.id)).status, 'quarantined', step);
      assert.equal(purgeQueue(t).length, 1, step);
    } finally { t.restore(); }
  }
});

test('11459 c: a temporary or ambiguous lookup blocks processing without quarantining, queueing or deleting anything', async () => {
  for (const [meta, status] of [[{ status: 502 }, 502], [{ status: 500 }, 502], [{ status: 404 }, 404], [{ private: true, _owner_readable: true }, 422], [{ visibility: 'public', private: undefined }, 422]]) {
    const t = await setup();
    try {
      const n = await namedWorld(t);
      t.world.repoMeta['octo/pub'] = meta;
      const r = await n.a.json(`/api/reviews/${n.rev.id}/diff`);
      assert.equal(r.status, status, `${JSON.stringify(meta)}: ${r.text}`);
      assert.ok(!r.text.includes(CODE), 'blocked: no content');
      assert.equal((await repoOf(n.a, n.added.id)).status || 'active', 'active', JSON.stringify(meta));
      assert.deepEqual(purgeQueue(t), []);
      assert.ok(map(t).has(`diff:${n.rev.id}`));
      t.world.repoMeta['octo/pub'] = undefined;
      delete t.world.repoMeta['octo/pub'];
      const ok = await n.a.json(`/api/reviews/${n.rev.id}/diff`);
      assert.equal(ok.status, 200, 'access returns when GitHub answers');
    } finally { t.restore(); }
  }
});

// KAN-146 senior 11607 ruling 1 supersedes the "blocked, not quarantined" outcome here: a confirmed, valid, different
// numeric id under the same name quarantines the OLD binding only (original id and generation kept, nothing rebound,
// purged or deleted).
test('11459 c / 11607: a different GitHub repository under the same name is not treated as the one added; the old binding is quarantined, keeping its id', async () => {
  const t = await setup();
  try {
    const n = await namedWorld(t);
    t.world.repoMeta['octo/pub'] = { id: 99 };
    const r = await n.a.json(`/api/reviews/${n.rev.id}`);
    assert.equal(r.status, 403, r.text);
    assert.equal(r.json.error.code, 'repo_access_revoked');
    const rec = await repoOf(n.a, n.added.id);
    assert.equal(rec.status, 'quarantined', 'the old binding is quarantined');
    assert.equal(rec.github_repo_id, 31, 'its original id is kept, never rebound to 99');
    assert.equal(purgeQueue(t).length, 1, 'a deletion review is queued, not executed');
    assert.equal(purgeQueue(t)[0].execution, 'disabled');
  } finally { t.restore(); }
});

test('11459 a+c: a named repository quarantined by the recheck reconnects only explicitly, after disposition, as generation 2 with the same GitHub id', async () => {
  const t = await setup();
  try {
    const n = await namedWorld(t);
    t.world.repoMeta['octo/pub'] = { ...PRIVATE, _owner_readable: true };
    assert.equal((await n.a.json(`/api/reviews/${n.rev.id}`)).status, 403);
    delete t.world.repoMeta['octo/pub'];
    assert.equal((await n.a.json('/api/repos', { method: 'POST', body: { full_name: 'octo/pub' } })).status, 409);
    assert.equal((await n.a.json('/api/repos', { method: 'POST', body: { full_name: 'octo/pub', reconnect: true } })).status, 409);
    purgeQueue(t).forEach(p => { p.status = 'completed'; });
    const rc = await n.a.json('/api/repos', { method: 'POST', body: { full_name: 'octo/pub', reconnect: true } });
    assert.equal(rc.status, 201, rc.text);
    assert.notEqual(rc.json.repo.id, n.added.id);
    assert.equal(rc.json.repo.github_repo_id, 31);
    assert.equal(rc.json.repo.generation, 2);
    assert.equal((await repoOf(n.a, n.added.id)).status, 'quarantined');
    assert.equal((await n.a.json(`/api/reviews/${n.rev.id}`)).status, 403, 'old content stays unavailable');
  } finally { t.restore(); }
});

// ---------------------------------------------------------------- (d) deletion stays disabled
test('11459 d: purge execution is disabled: queued only, separate approval recorded, no env switch, no worker executor, nothing deleted', async () => {
  assert.equal(PP.PURGE_EXECUTION_ENABLED, false);
  assert.equal(typeof PP.purgeExecutionAllowed, 'function');
  assert.equal(PP.purgeExecutionAllowed({ CADENCE_PURGE: 'on', PURGE_EXECUTION: '1', CADENCE_PURGE_APPROVED: 'yes', CADENCE_ENV: 'production' }), false);
  // No worker module other than the policy modules names the plan, scope or proof functions (nothing wires an executor).
  const dir = new URL('../worker/', import.meta.url);
  const files = readdirSync(dir, { recursive: true }).filter(f => String(f).endsWith('.js'));
  for (const f of files) {
    if (['private-policy.js', 'quarantine.js'].includes(String(f))) continue;
    const src = readFileSync(new URL(String(f), dir), 'utf8');
    for (const name of ['privateDeletionPlan', 'deletionProof', 'purgeScope']) assert.ok(!src.includes(name), `${f} references ${name}`);
  }
  const t = await setup();
  try {
    const w = await appWorld(t);
    const keysBefore = [...map(t).keys()];
    await quarantineApp(t, w);
    const pq = purgeQueue(t);
    assert.equal(pq.length, 1);
    assert.equal(pq[0].status, 'queued');
    assert.equal(pq[0].live_deletion, false);
    assert.equal(pq[0].execution, 'disabled');
    assert.equal(pq[0].approval, 'separate_approval_required');
    assert.equal(pq[0].github_repo_id, 11);
    assert.equal(pq[0].generation, 1);
    await ws(t).alarm();
    for (const p of ['/api/requests', '/api/reviews', '/api/events', '/api/insights', '/api/inbox?state=all']) await w.a.json(p);
    await w.a.json('/api/inbox/refresh', { method: 'POST', body: {} });
    for (const k of keysBefore) assert.ok(map(t).has(k), `kept: ${k}`);
    assert.equal(purgeQueue(t)[0].status, 'queued', 'never executed');
  } finally { t.restore(); }
});

test('11459 d: the fixture deletion plan keeps rollback copies written after the purge was queued', () => {
  const at = 1767000000000;
  const plan = PP.privateDeletionPlan(['diff:r1', 'rev:r1', 'legacy_state_v1', `rollback_state_v1:${at - 1}`, `rollback_state_v1:${at + 1}`], { trigger: 'visibility_lost', review_ids: ['r1'], rollback_until: at });
  assert.ok(plan.delete.includes(`rollback_state_v1:${at - 1}`));
  assert.ok(!plan.delete.includes(`rollback_state_v1:${at + 1}`));
  assert.equal(plan.can_promise, true);
});
