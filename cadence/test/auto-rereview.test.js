// KAN-152: automatic re-review on new commits. Driven through the real producer: signed webhook -> Worker ->
// workspace Durable Object (applyWebhook queues a job) -> the DO alarm runs it -> rereview()/createReview().
// Fake GitHub and fake time only; no model, no network, no live auth paths (fake codes and throwaway keys).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, sendWebhook, pull, HEAD, HEAD2, BASE } from './ghfakes.js';
import { applyWebhook } from '../worker/github.js';

const WS = 'gh:101';
const sha = c => c.repeat(40);

async function aliceWithReview(t) {
  const a = t.jar();
  await t.signIn(a, 'code-alice');
  const app = (await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } })).json.repo;
  const q = (await a.json('/api/requests', { method: 'POST', body: { title: 'Ship it', description: '', criteria: ['works', 'has tests'], repo_id: app.id } })).json.request;
  await a.json(`/api/requests/${q.id}/approve`, { method: 'POST', body: { version: 1 } });
  const link = (await a.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: 'https://github.com/alice/app/pull/7' } })).json.link;
  const rev = (await a.json('/api/reviews', { method: 'POST', body: { request_id: q.id, link_id: link.id } })).json.review;
  await a.json(`/api/reviews/${rev.id}/items/C1`, { method: 'PUT', body: { state: 'supported', note: 'checked on the old head' } });
  return { a, app, q, link, rev };
}
const prPayload = (action, head, over = {}) => ({
  action, installation: { id: 9001 }, repository: { id: 11, full_name: 'alice/app', private: false },
  pull_request: pull(7, { head: { sha: head } }), ...over,
});
// The PR moves on GitHub, then GitHub tells us.
async function push(t, head, opts) {
  t.world.pulls['alice/app'][0].head.sha = head;
  return sendWebhook(t, 'pull_request', prPayload('synchronize', head), opts);
}
const ws = t => t.ns.instance(WS);
const autoJobs = t => (ws(t).state.jobs || []).filter(j => j.kind === 'rereview');
async function runAlarm(t) { await ws(t).alarm(); }

test('synchronize on a linked PR queues exactly one job, schedules the DO alarm, and the alarm re-reviews the new head', async () => {
  const t = await setup();
  try {
    const { a, q, rev } = await aliceWithReview(t);
    const r = await push(t, HEAD2);
    assert.equal(r.status, 200);
    const jobs = autoJobs(t);
    assert.equal(jobs.length, 1, 'one automatic re-review job');
    assert.equal(jobs[0].status, 'queued');
    assert.equal(jobs[0].head_sha, HEAD2);
    assert.ok(t.ns.ctx(WS).alarm != null, 'the workspace alarm is scheduled');
    // Nothing runs on page load: GET pages leave the job queued.
    await a.json(`/api/requests/${q.id}`); await a.json('/api/inbox');
    assert.equal(autoJobs(t)[0].status, 'queued', 'page loads do not run automatic re-reviews');
    await runAlarm(t);
    assert.equal(autoJobs(t)[0].status, 'done');
    const got = (await a.json(`/api/requests/${q.id}`)).json;
    const fresh = got.reviews.find(v => v.head_sha === HEAD2);
    assert.ok(fresh, 'a review of the new head exists');
    assert.equal(fresh.auto.head_sha, HEAD2, 'marked as an automatic re-review');
    assert.ok(fresh.auto.at);
    const old = (await a.json(`/api/reviews/${rev.id}`)).json.review;
    assert.equal(old.stale, true);
    assert.equal(old.superseded_by, fresh.id, 'old review superseded by the automatic one');
    const full = (await a.json(`/api/reviews/${fresh.id}`)).json.review;
    assert.ok(full.items.every(i => i.human.state === 'open'), 'every criterion starts Open on the new head');
    assert.equal(full.items.find(i => i.criterion_id === 'C1').previous.state, 'supported', 'earlier decision kept as a hint');
    const st = got.auto_rereview.find(x => x.pr_key === 'alice/app#7');
    assert.equal(st.status, 'done');
    assert.equal(st.head_sha, HEAD2);
    assert.equal(st.review_id, fresh.id);
    const link = got.request.links.find(l => l.pr.head_sha === HEAD2);
    assert.equal(link.linked_by, 'cadence (automatic)');
  } finally { t.restore(); }
});

test('duplicate deliveries and a repeated push of the same head still give one job and one review', async () => {
  const t = await setup();
  try {
    const { a, q } = await aliceWithReview(t);
    await push(t, HEAD2, { delivery: 'same-1' });
    const dup = await push(t, HEAD2, { delivery: 'same-1' });
    assert.equal(dup.json.duplicate, true);
    await push(t, HEAD2, { delivery: 'other-2' }); // a different delivery for the same (repo, PR, base, head, version)
    assert.equal(autoJobs(t).length, 1);
    await runAlarm(t); await runAlarm(t);
    const got = (await a.json(`/api/requests/${q.id}`)).json;
    assert.equal(got.reviews.filter(v => v.head_sha === HEAD2).length, 1, 'one review of the new head');
  } finally { t.restore(); }
});

test('a newer push cancels the queued job for the older head', async () => {
  const t = await setup();
  try {
    const { a, q } = await aliceWithReview(t);
    await push(t, HEAD2);
    await push(t, sha('d'));
    const jobs = autoJobs(t);
    assert.deepEqual(jobs.map(j => j.status), ['cancelled', 'queued']);
    await runAlarm(t);
    const got = (await a.json(`/api/requests/${q.id}`)).json;
    assert.ok(got.reviews.some(v => v.head_sha === sha('d')));
    assert.ok(!got.reviews.some(v => v.head_sha === HEAD2), 'the older head is not reviewed');
  } finally { t.restore(); }
});

test('GitHub 502: retried with backoff (1 min, 5 min), then a plain failure; the manual Re-review still works', async () => {
  const t = await setup();
  try {
    const { a, q, link } = await aliceWithReview(t);
    await push(t, HEAD2);
    const real = t.world.fetch;
    let broken = true;
    globalThis.fetch = async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (broken && /\/repos\/alice\/app\/pulls\/7$/.test(url)) return new Response('{"message":"bad gateway"}', { status: 502 });
      return real(input, init);
    };
    const d = ws(t);
    let now = Date.now();
    d.now = () => now;
    await runAlarm(t);
    let j = autoJobs(t)[0];
    assert.equal(j.status, 'queued'); assert.equal(j.attempts, 1);
    assert.ok(Math.abs(Date.parse(j.run_after) - (now + 60_000)) < 2000, 'retry after about a minute');
    assert.ok(Math.abs(t.ns.ctx(WS).alarm - Date.parse(j.run_after)) < 2000, 'alarm moved to the retry time');
    await runAlarm(t); // not due yet: nothing happens
    assert.equal(autoJobs(t)[0].attempts, 1);
    now += 61_000; await runAlarm(t);
    j = autoJobs(t)[0];
    assert.equal(j.attempts, 2);
    assert.ok(Math.abs(Date.parse(j.run_after) - (now + 300_000)) < 2000, 'then after about five minutes');
    now += 301_000; await runAlarm(t);
    j = autoJobs(t)[0];
    assert.equal(j.status, 'failed'); assert.equal(j.attempts, 3);
    const got = (await a.json(`/api/requests/${q.id}`)).json;
    const st = got.auto_rereview.find(x => x.pr_key === 'alice/app#7');
    assert.equal(st.status, 'failed');
    assert.match(st.reason, /GitHub returned 502/);
    broken = false;
    const manual = await a.json(`/api/requests/${q.id}/links/${link.id}/rereview`, { method: 'POST', body: {} });
    assert.equal(manual.status, 201, 'manual fallback works');
  } finally { t.restore(); }
});

test('per-workspace hourly cap: the 11th automatic re-review in an hour is skipped with a plain reason', async () => {
  const t = await setup();
  try {
    const { a, q } = await aliceWithReview(t);
    const heads = 'cdef0123456'.split('').map(c => sha(c));
    for (const h of heads) await push(t, h);
    const jobs = autoJobs(t);
    assert.equal(jobs.length, 11);
    assert.equal(jobs.filter(j => j.status === 'skipped').length, 1);
    const skipped = jobs.find(j => j.status === 'skipped');
    assert.equal(skipped.head_sha, heads[10]);
    const st = (await a.json(`/api/requests/${q.id}`)).json.auto_rereview.find(x => x.pr_key === 'alice/app#7');
    assert.equal(st.status, 'skipped');
    assert.match(st.reason, /limit reached \(10 an hour\)\. Press Re-review/);
  } finally { t.restore(); }
});

test('AI switched on: the automatic re-review never calls a model (AI stays a manual action)', async () => {
  const switches = { ANTHROPIC_API_KEY: 'placeholder-not-a-key', AI_APPROVED: 'yes', AI_CAP_USER_DAILY_USD: '1', AI_CAP_USER_DAILY_REVIEWS: '5', AI_CAP_GLOBAL_DAILY_USD: '10', AI_CAP_GLOBAL_MONTHLY_USD: '25',
    // A ledger namespace that records any use: the automatic path must never reserve AI spend.
    USAGE: { idFromName: n => ({ name: n }), get: () => ({ fetch: async () => { ledgerCalls++; return new Response('{}', { status: 500 }); } }) } };
  let ledgerCalls = 0;
  const t = await setup({ envOver: switches });
  try {
    const { a, q } = await aliceWithReview(t);
    const seen = [];
    const real = t.world.fetch;
    globalThis.fetch = async (input, init) => { seen.push(String(input instanceof Request ? input.url : input)); return real(input, init); };
    await push(t, HEAD2);
    await runAlarm(t);
    assert.ok(!seen.some(u => !/^https:\/\/(api\.)?github\.com\//.test(u)), 'only GitHub was called: ' + seen.filter(u => !/github\.com/.test(u)).join(', '));
    const fresh = (await a.json(`/api/requests/${q.id}`)).json.reviews.find(v => v.head_sha === HEAD2);
    assert.ok(fresh);
    const full = (await a.json(`/api/reviews/${fresh.id}`)).json.review;
    assert.ok(!full.ai || !full.ai.run_id, 'no AI run on the automatic review');
    assert.equal(ledgerCalls, 0, 'no AI spend reserved');
  } finally { t.restore(); }
});

test('an unlinked PR only updates the inbox; opened on a linked PR with a new head also queues', async () => {
  const t = await setup();
  try {
    const { a } = await aliceWithReview(t);
    t.world.pulls['alice/app'].push(pull(8, { head: { sha: HEAD2 } }));
    await sendWebhook(t, 'pull_request', { action: 'opened', installation: { id: 9001 }, repository: { id: 11, full_name: 'alice/app', private: false }, pull_request: pull(8, { head: { sha: HEAD2 } }) });
    assert.equal(autoJobs(t).length, 0, 'no job for a PR no request links');
    assert.ok((await a.json('/api/inbox')).json.entries.some(e => e.key === 'alice/app#8'));
    t.world.pulls['alice/app'][0].head.sha = sha('e');
    await sendWebhook(t, 'pull_request', prPayload('reopened', sha('e')));
    assert.equal(autoJobs(t).length, 1);
  } finally { t.restore(); }
});

// Pure state: guests (no GitHub user) never get jobs; a signed-in workspace does.
const baseState = user => ({
  repos: [{ id: 'repo_1', source: 'github-app', installation_id: 9001, github_repo_id: 11, full_name: 'alice/app', status: 'active' }],
  requests: [{ id: 'req_1', approved_version: 1, versions: [{ n: 1, digest: 'sha256:' + 'f'.repeat(64), criteria: [{ id: 'C1', text: 'works' }] }],
    links: [{ id: 'lnk_1', version: 1, pr: { owner: 'alice', repo: 'app', number: 7, head_sha: HEAD, base_sha: BASE, url: 'https://github.com/alice/app/pull/7' } }] }],
  reviews: [], events: [], diffs: {}, github: { user },
});
const deps = { now: () => new Date().toISOString(), randomId: () => Math.random().toString(16).slice(2, 10) };
const msg = (delivery) => ({ delivery, event: 'pull_request', action: 'synchronize', installation_id: 9001, repository: { id: 11, private: false }, pull_request: pull(7, { head: { sha: HEAD2 } }) });

test('guest workspaces never get automatic re-review jobs', () => {
  const s = baseState(null);
  applyWebhook(s, deps, msg('g-1'));
  assert.equal((s.jobs || []).filter(j => j.kind === 'rereview').length, 0);
  const s2 = baseState({ id: '101', login: 'alice', name: 'Alice' });
  applyWebhook(s2, deps, msg('g-2'));
  assert.equal(s2.jobs.filter(j => j.kind === 'rereview').length, 1);
});
