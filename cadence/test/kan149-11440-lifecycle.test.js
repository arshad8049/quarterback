// KAN-149 senior 11440 Q2 (lifecycle, separate from the classification fix): a repository that was public when
// connected and that GitHub now CONFIRMS is not public (private === true with visibility "private" or "internal")
// is quarantined at once: reads, exports, model routes, scheduled work and new ingestion stop, and an auditable
// purge of its stored content and derived copies (diffs, reviews, jobs, inbox entries, legacy and retained rollback
// copies) is QUEUED. No live deletion is approved, so nothing is deleted by the worker: the fixture proof runs the
// queued plan on a copy of the storage. A temporary lookup failure or an incomplete/contradictory payload blocks
// processing but quarantines and deletes nothing.
// Fake GitHub and fake storage only; no network, no model, dummy secrets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, sendWebhook, pull, HEAD2, BASE, DIFF } from './ghfakes.js';
import { privateDeletionPlan, deletionProof, DELETION_TRIGGERS } from '../worker/private-policy.js';

const WS = 'gh:101';
const MARK = 'QUARANTINE_CODE_MARKER_11440';
const ws = t => t.ns.instance(WS);
const map = t => t.ns.ctx(WS).map;
const dumpAll = t => JSON.stringify([...map(t)]);
const PRIVATE = { private: true, visibility: 'private' };

async function aliceWithReview(t) {
  t.world.diffText = DIFF.replace('+y\n', `+y // ${MARK}\n`);
  const a = t.jar();
  await t.signIn(a, 'code-alice');
  const app = (await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } })).json.repo;
  const q = (await a.json('/api/requests', { method: 'POST', body: { title: 'Ship it', description: '', criteria: ['works'], repo_id: app.id } })).json.request;
  await a.json(`/api/requests/${q.id}/approve`, { method: 'POST', body: { version: 1 } });
  const link = (await a.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: 'https://github.com/alice/app/pull/7' } })).json.link;
  const rev = (await a.json('/api/reviews', { method: 'POST', body: { request_id: q.id, link_id: link.id } })).json.review;
  assert.ok(rev && rev.id, 'review created');
  return { a, app, q, link, rev };
}
const setInstalled = (t, id, fields) => { const d = t.world.installs[9001].repos.find(r => r.id === id); delete d.private; delete d.visibility; Object.assign(d, fields); };
const repoOf = async (a, id) => (await a.json('/api/repos')).json.repos.find(r => r.id === id);
const purgeQueue = t => ws(t).state.github.purge_queue || [];

async function assertBlocked(t, a, { q, link, rev }) {
  const calls = [
    ['GET', `/api/reviews/${rev.id}`], ['GET', `/api/reviews/${rev.id}/diff`], ['GET', `/api/reviews/${rev.id}/export`],
    ['GET', `/api/reviews/${rev.id}/export.json`], ['POST', `/api/reviews/${rev.id}/ai`, {}],
    ['PUT', `/api/reviews/${rev.id}/items/C1`, { state: 'supported', note: 'x' }], ['POST', `/api/reviews/${rev.id}/evidence`, { kind: 'note', text: 'x' }],
    ['POST', `/api/requests/${q.id}/links/${link.id}/rereview`, {}], ['POST', '/api/reviews', { request_id: q.id, link_id: link.id }],
    ['POST', `/api/requests/${q.id}/links`, { pr_url: 'https://github.com/alice/app/pull/7' }], ['POST', '/api/imports', { pr_url: 'https://github.com/alice/app/pull/7' }],
  ];
  for (const [method, path, body] of calls) {
    const r = await a.json(path, { method, ...(body ? { body } : {}) });
    assert.equal(r.status, 403, `${method} ${path}`);
    assert.equal(r.json.error.code, 'repo_access_revoked', `${method} ${path}`);
    assert.ok(!r.text.includes(MARK), `${method} ${path} leaks no stored code`);
  }
}

test('confirmed loss via the installation recheck: quarantine reads, exports, model routes, scheduled work and ingestion; purge queued, nothing deleted; fixture proof', async () => {
  const t = await setup();
  try {
    const ctx = await aliceWithReview(t);
    const { a, app, rev } = ctx;
    // A queued automatic re-review (scheduled work) before GitHub reports the change.
    t.world.pulls['alice/app'][0].head.sha = HEAD2;
    await sendWebhook(t, 'pull_request', { action: 'synchronize', installation: { id: 9001 }, repository: { id: 11, full_name: 'alice/app', private: false, visibility: 'public' }, pull_request: pull(7, { head: { sha: HEAD2 }, updated_at: '2026-12-29T00:00:00Z' }) });
    const job = (ws(t).state.jobs || []).find(j => j.kind === 'rereview' && j.status === 'queued');
    assert.ok(job, 'an automatic re-review is queued');
    // Retained copies the purge must cover.
    map(t).set('legacy_state_v1', { diffs: { [rev.id]: `legacy ${MARK}` } });
    map(t).set('rollback_state_v1:1767000000000', { diffs: { [rev.id]: `rollback ${MARK}` } });
    setInstalled(t, 11, PRIVATE);
    t.ns.restart(WS);
    const first = await a.json(`/api/reviews/${rev.id}/diff`);
    assert.equal(first.status, 403);
    assert.equal(first.json.error.code, 'repo_access_revoked');
    const repo = await repoOf(a, app.id);
    assert.equal(repo.status, 'quarantined');
    assert.match(repo.status_reason, /no longer public/);
    const types = (await a.json('/api/events')).json.events.map(e => e.type);
    assert.ok(types.includes('repo.quarantined') && types.includes('purge.queued'), types.join(','));
    // Purge queued, auditable, not executed.
    const pq = purgeQueue(t);
    assert.equal(pq.length, 1);
    assert.equal(pq[0].trigger, 'visibility_lost');
    assert.equal(pq[0].status, 'queued');
    assert.equal(pq[0].live_deletion, false);
    assert.equal(pq[0].repo_id, app.id);
    assert.ok(pq[0].review_ids.includes(rev.id));
    assert.ok(pq[0].job_ids.includes(job.id));
    assert.ok(pq[0].inbox_keys.includes('alice/app#7'));
    assert.ok(DELETION_TRIGGERS.includes('visibility_lost'));
    // Scheduled work stops.
    assert.equal(ws(t).state.jobs.find(j => j.id === job.id).status, 'cancelled');
    const reviewsBefore = ws(t).state.reviews.length;
    await ws(t).alarm();
    assert.equal(ws(t).state.reviews.length, reviewsBefore, 'no automatic re-review ran');
    // Reads, exports, model route, decisions, evidence, re-review, new review, link and import: all blocked.
    await assertBlocked(t, a, ctx);
    // New ingestion: inbox refresh and webhooks (even with a public payload) write nothing.
    const rf = await a.json('/api/inbox/refresh', { method: 'POST', body: { repo_id: app.id } });
    assert.equal(rf.status, 403);
    assert.ok(!(await a.json('/api/inbox?state=all')).json.entries.some(e => e.repo_id === app.id), 'quarantined inbox hidden');
    const before = dumpAll(t);
    const wh = await sendWebhook(t, 'pull_request', { action: 'opened', installation: { id: 9001 }, repository: { id: 11, full_name: 'alice/app', private: false, visibility: 'public' }, pull_request: pull(40, { title: 'NEW_INGEST' }) });
    assert.equal(wh.json.applied, 0);
    assert.equal(dumpAll(t), before, 'webhook wrote nothing');
    // No live deletion: every stored copy is still there.
    for (const k of [`diff:${rev.id}`, `rev:${rev.id}`, 'legacy_state_v1', 'rollback_state_v1:1767000000000']) assert.ok(map(t).has(k), `kept: ${k}`);
    // Fixture proof: the queued purge, run on a COPY of the storage, removes every copy of the code.
    const copy = new Map([...map(t)].map(([k, v]) => [k, structuredClone(v)]));
    const plan = privateDeletionPlan([...copy.keys()], { trigger: 'visibility_lost', review_ids: pq[0].review_ids, job_ids: pq[0].job_ids });
    assert.equal(plan.can_promise, true, 'unclassified: ' + plan.unclassified.join(','));
    for (const k of [`diff:${rev.id}`, `rev:${rev.id}`, `job:${job.id}`, 'legacy_state_v1', 'rollback_state_v1:1767000000000']) assert.ok(plan.delete.includes(k), `planned: ${k}`);
    for (const k of plan.delete) copy.delete(k);
    const gh = copy.get('m:github');
    for (const k of pq[0].inbox_keys) delete gh.inbox[k];
    assert.equal(deletionProof(copy, plan).proven, true);
    assert.ok(!JSON.stringify([...copy]).includes(MARK), 'no copy of the code left after the fixture purge');
  } finally { t.restore(); }
});

test('temporary lookup failure: processing is blocked, nothing is quarantined, queued or deleted; access returns when GitHub answers', async () => {
  const t = await setup();
  try {
    const { a, app, rev } = await aliceWithReview(t);
    const real = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      return url.includes('/user/installations') ? new Response('{"message":"Server Error"}', { status: 502 }) : real(input, init);
    };
    t.ns.restart(WS);
    const r = await a.json(`/api/reviews/${rev.id}/diff`);
    assert.equal(r.status, 502);
    assert.equal(r.json.error.code, 'github_error');
    globalThis.fetch = real;
    assert.equal((await repoOf(a, app.id)).status, 'active');
    assert.deepEqual(purgeQueue(t), []);
    assert.ok(map(t).has(`diff:${rev.id}`));
    const ok = await a.json(`/api/reviews/${rev.id}/diff`);
    assert.equal(ok.status, 200);
    assert.ok(ok.text.includes(MARK));
  } finally { t.restore(); }
});

test('incomplete or contradictory visibility is not a confirmed loss: blocked (422) but not quarantined, queued or deleted', async () => {
  for (const shape of [{ private: true }, { visibility: 'private' }, { private: false, visibility: 'private' }, {}]) {
    const t = await setup();
    try {
      const { a, app, rev } = await aliceWithReview(t);
      setInstalled(t, 11, shape);
      t.ns.restart(WS);
      const r = await a.json(`/api/reviews/${rev.id}/diff`);
      assert.equal(r.status, 422, JSON.stringify(shape));
      assert.equal(r.json.error.code, 'private_repo_unsupported');
      assert.equal((await repoOf(a, app.id)).status, 'active', JSON.stringify(shape));
      assert.deepEqual(purgeQueue(t), []);
      assert.ok(map(t).has(`diff:${rev.id}`));
    } finally { t.restore(); }
  }
});

test('confirmed loss via webhook (private) quarantines and queues the purge; the payload is not ingested and nothing is deleted', async () => {
  const t = await setup();
  try {
    const { a, app, rev } = await aliceWithReview(t);
    const r = await sendWebhook(t, 'pull_request', { action: 'edited', installation: { id: 9001 }, repository: { id: 11, full_name: 'alice/app', ...PRIVATE }, pull_request: pull(7, { title: 'PAYLOAD_TITLE_11440', updated_at: '2026-12-29T01:00:00Z' }) });
    assert.equal(r.status, 200);
    assert.equal(r.json.applied, 1, 'the quarantine is a state change');
    assert.equal((await repoOf(a, app.id)).status, 'quarantined');
    assert.equal(purgeQueue(t).length, 1);
    assert.ok(!dumpAll(t).includes('PAYLOAD_TITLE_11440'), 'the PR payload is not ingested');
    assert.ok(map(t).has(`diff:${rev.id}`), 'nothing deleted');
    // A redelivery does not queue a second purge.
    await sendWebhook(t, 'pull_request', { action: 'edited', installation: { id: 9001 }, repository: { id: 11, full_name: 'alice/app', ...PRIVATE }, pull_request: pull(7, { updated_at: '2026-12-29T02:00:00Z' }) });
    assert.equal(purgeQueue(t).length, 1);
  } finally { t.restore(); }
});

test('confirmed loss via the inbox PR list (internal) quarantines a repo added by name; its PRs can no longer be imported', async () => {
  const t = await setup();
  try {
    const a = t.jar();
    await t.signIn(a, 'code-alice');
    const added = (await a.json('/api/repos', { method: 'POST', body: { full_name: 'octo/pub' } })).json.repo;
    assert.equal(added.source, 'github-public');
    t.world.pulls['octo/pub'] = [pull(3, { html_url: 'https://github.com/octo/pub/pull/3', base: { sha: BASE, repo: { private: true, visibility: 'internal' } } })];
    const r = await a.json('/api/inbox/refresh', { method: 'POST', body: { repo_id: added.id } });
    assert.equal(r.json.results[0].status, 'error');
    const repo = await repoOf(a, added.id);
    assert.equal(repo.status, 'quarantined');
    assert.equal(purgeQueue(t)[0].repo_id, added.id);
    t.world.pulls['octo/pub'] = [pull(3, { html_url: 'https://github.com/octo/pub/pull/3' })];
    const imp = await a.json('/api/imports', { method: 'POST', body: { pr_url: 'https://github.com/octo/pub/pull/3' } });
    assert.equal(imp.status, 403);
    assert.equal(imp.json.error.code, 'repo_access_revoked');
  } finally { t.restore(); }
});
