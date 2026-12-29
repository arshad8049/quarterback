// KAN-152: automatic re-review on new commits. Driven through the real producer: signed webhook -> Worker ->
// workspace Durable Object (applyWebhook queues a job) -> the DO alarm runs it -> rereview()/createReview().
// Fake GitHub and fake time only; no model, no network, no live auth paths (fake codes and throwaway keys).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, sendWebhook, pull, HEAD, HEAD2, BASE } from './ghfakes.js';
import { applyWebhook } from '../worker/github.js';
import { enqueueAutoRereview, AUTO_HOURLY_CAP } from '../worker/autoreview.js';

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
// GitHub bumps pull_request.updated_at on every change; each payload carries a later time, as GitHub sends it
// (KAN-138 #100 orders deliveries by it). `ts` pins one, e.g. for a late redelivery of an older event.
let tick = 0;
const nextTs = () => new Date(Date.UTC(2026, 11, 23, 9, 0, 0) + 1000 * ++tick).toISOString().replace('.000Z', 'Z');
const prPayload = (action, head, over = {}, ts = nextTs()) => ({
  action, installation: { id: 9001 }, repository: { id: 11, full_name: 'alice/app', private: false, visibility: 'public' },
  pull_request: pull(7, { head: { sha: head }, updated_at: ts }), ...over,
});
// The PR moves on GitHub, then GitHub tells us.
async function push(t, head, opts, ts) {
  t.world.pulls['alice/app'][0].head.sha = head;
  return sendWebhook(t, 'pull_request', prPayload('synchronize', head, {}, ts), opts);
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
    await sendWebhook(t, 'pull_request', { action: 'opened', installation: { id: 9001 }, repository: { id: 11, full_name: 'alice/app', private: false, visibility: 'public' }, pull_request: pull(8, { head: { sha: HEAD2 } }) });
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
const msg = (delivery) => ({ delivery, event: 'pull_request', action: 'synchronize', installation_id: 9001, repository: { id: 11, private: false, visibility: 'public' }, pull_request: pull(7, { head: { sha: HEAD2 } }) });

test('guest workspaces never get automatic re-review jobs', () => {
  const s = baseState(null);
  applyWebhook(s, deps, msg('g-1'));
  assert.equal((s.jobs || []).filter(j => j.kind === 'rereview').length, 0);
  const s2 = baseState({ id: '101', login: 'alice', name: 'Alice' });
  applyWebhook(s2, deps, msg('g-2'));
  assert.equal(s2.jobs.filter(j => j.kind === 'rereview').length, 1);
});

// ---------- KAN-152 senior 11283: queue and evidence ----------
// Every case below records outbound requests and asserts only GitHub was called: zero model calls throughout.
function onlyGitHub(t) {
  const seen = [], real = t.world.fetch;
  globalThis.fetch = async (input, init) => { seen.push(String(input instanceof Request ? input.url : input)); return real(input, init); };
  return () => assert.deepEqual(seen.filter(u => !/^https:\/\/(api\.)?github\.com\//.test(u)), [], 'only GitHub was called');
}

test('11283.1: after A → B → C, a push back to the exact B head queues and re-reviews B again', async () => {
  const t = await setup();
  try {
    const { a, q } = await aliceWithReview(t); // A = HEAD
    const check = onlyGitHub(t);
    const B = HEAD2, C = sha('d');
    await push(t, B); await runAlarm(t);
    await push(t, C); await runAlarm(t);
    await push(t, B); // force-push back to B
    const queued = autoJobs(t).filter(j => j.status === 'queued');
    assert.equal(queued.length, 1, 'returning to B queues a job');
    assert.equal(queued[0].head_sha, B);
    await runAlarm(t);
    const got = (await a.json(`/api/requests/${q.id}`)).json;
    const newest = got.request.links[got.request.links.length - 1];
    assert.equal(newest.pr.head_sha, B, 'the newest link is on B again');
    assert.equal(got.reviews.filter(v => v.head_sha === B).length, 2, 'B reviewed again after C');
    check();
  } finally { t.restore(); }
});

test('11283.1: a duplicate delivery of the current transition stays idempotent; a stale B delivery after C never reviews B', async () => {
  const t = await setup();
  try {
    const { a, q } = await aliceWithReview(t);
    const check = onlyGitHub(t);
    const B = HEAD2, C = sha('d');
    const tB = nextTs();
    await push(t, B, { delivery: 'b-1' }, tB);
    await push(t, B, { delivery: 'b-2' }, tB); // a second delivery for the same transition, before it runs
    assert.equal(autoJobs(t).filter(j => j.status === 'queued').length, 1, 'one job for the transition');
    await runAlarm(t);
    await push(t, C, { delivery: 'c-1' }); await runAlarm(t);
    // GitHub redelivers the old B event late; the PR is still at C.
    await sendWebhook(t, 'pull_request', prPayload('synchronize', B, {}, tB), { delivery: 'b-late' });
    await runAlarm(t);
    const got = (await a.json(`/api/requests/${q.id}`)).json;
    assert.equal(got.reviews.filter(v => v.head_sha === B).length, 1, 'B is not reviewed again from a stale delivery');
    assert.equal(got.request.links[got.request.links.length - 1].pr.head_sha, C, 'the newest link stays on C');
    assert.ok(!autoJobs(t).some(j => j.status === 'queued'), 'nothing left queued');
    check();
  } finally { t.restore(); }
});

// The rolling cap counts admissions only. Pure state with a controlled clock.
function capState() {
  const s = baseState({ id: '101', login: 'alice', name: 'Alice' });
  s.jobs = [];
  return s;
}
const at = min => ({ now: () => new Date(Date.UTC(2026, 11, 26, 12, 0) + min * 60_000).toISOString(), randomId: () => Math.random().toString(16).slice(2, 10) });
const entry = h => ({ key: 'alice/app#7', repo_id: 11, head_sha: h, base_sha: BASE });

test('11283.2: skipped jobs never extend the rolling cap; only admitted jobs count', () => {
  const s = capState();
  for (let i = 0; i < AUTO_HOURLY_CAP; i++) {
    const [j] = enqueueAutoRereview(s, at(0), entry(sha(String(i))), 'synchronize');
    assert.equal(j.status, 'queued');
    j.status = 'done'; j.finished_at = at(0).now(); // completed
  }
  for (let i = 0; i < 10; i++) {
    const [j] = enqueueAutoRereview(s, at(30), entry(sha('e') + String(i)), 'synchronize');
    assert.equal(j.status, 'skipped', 'over the cap at minute 30');
  }
  const [late] = enqueueAutoRereview(s, at(61), entry(sha('f')), 'synchronize');
  assert.equal(late.status, 'queued', 'at minute 61 the ten admissions from minute 0 have left the window');
});

test('11283.2: a skipped job keeps the plain manual-fallback reason', () => {
  const s = capState();
  for (let i = 0; i < AUTO_HOURLY_CAP; i++) enqueueAutoRereview(s, at(0), entry(sha(String(i))), 'synchronize');
  const [j] = enqueueAutoRereview(s, at(1), entry(sha('f')), 'synchronize');
  assert.equal(j.status, 'skipped');
  assert.match(j.error.message, /Press Re-review/);
});

test('11283.3: queued B with GitHub already at C — the review, link, job and event are bound to C; B is kept as the trigger', async () => {
  const t = await setup();
  try {
    const { a, q } = await aliceWithReview(t);
    const check = onlyGitHub(t);
    const B = HEAD2, C = sha('d');
    await push(t, B);
    t.world.pulls['alice/app'][0].head.sha = C; // C lands on GitHub; its webhook has not arrived yet
    await runAlarm(t);
    const job = autoJobs(t)[0];
    assert.equal(job.status, 'done');
    assert.equal(job.head_sha, B, 'the queued trigger head is kept');
    assert.equal(job.reviewed_head_sha, C, 'the job records the head it actually reviewed');
    const got = (await a.json(`/api/requests/${q.id}`)).json;
    const fresh = got.reviews.find(v => v.id === job.review_id);
    assert.equal(fresh.head_sha, C, 'the review is of C');
    const full = (await a.json(`/api/reviews/${fresh.id}`)).json.review;
    assert.equal(full.auto.head_sha, C, 'auto evidence names the reviewed head');
    assert.equal(full.auto.trigger_head_sha, B, 'the original trigger is kept separately');
    const ev = ws(t).state.events.find(e => e.type === 'review.auto_rereview');
    assert.match(ev.detail, new RegExp(C.slice(0, 7)));
    assert.doesNotMatch(ev.detail, new RegExp(`at ${B.slice(0, 7)}`));
    const st = got.auto_rereview.find(x => x.pr_key === 'alice/app#7');
    assert.equal(st.head_sha, C, 'the request page shows the reviewed head');
    check();
  } finally { t.restore(); }
});

test('11283.3: the approved version is rechecked before running — a newly approved version cancels the queued job', async () => {
  const t = await setup();
  try {
    const { a, q } = await aliceWithReview(t);
    const check = onlyGitHub(t);
    await push(t, HEAD2);
    await a.json(`/api/requests/${q.id}/versions`, { method: 'POST', body: { description: 'changed', criteria: ['works', 'has tests', 'docs'], exclusions: [] } });
    await a.json(`/api/requests/${q.id}/approve`, { method: 'POST', body: { version: 2 } });
    await runAlarm(t);
    const job = autoJobs(t)[0];
    assert.equal(job.status, 'cancelled');
    assert.match(job.cancelled_reason, /v2/);
    const got = (await a.json(`/api/requests/${q.id}`)).json;
    assert.ok(!got.reviews.some(v => v.head_sha === HEAD2), 'no review against the old version');
    check();
  } finally { t.restore(); }
});

// ---------- KAN-152 senior 11324: rolling cap kept apart from display history; transitions; reset ----------
// Pure state with a controlled clock in milliseconds; nothing here calls a model or the network.
const atMs = ms => ({ now: () => new Date(Date.UTC(2026, 11, 26, 12, 0) + ms).toISOString(), randomId: () => Math.random().toString(16).slice(2, 10) });
const hexHead = i => i.toString(16).padStart(40, '0');

test('11324 burst: 102 distinct synchronizes 1 ms apart, each admitted job done -> 1-10 queued, 11-102 skipped (pruning never frees the cap)', () => {
  const s = capState();
  const statuses = [];
  for (let i = 1; i <= 102; i++) {
    const [j] = enqueueAutoRereview(s, atMs(i), entry(hexHead(i)), 'synchronize');
    statuses.push(j.status);
    if (j.status === 'queued') { j.status = 'done'; j.finished_at = atMs(i).now(); }
  }
  assert.deepEqual(statuses.slice(0, 10), Array(10).fill('queued'), 'jobs 1-10 admitted');
  assert.deepEqual(statuses.slice(10), Array(92).fill('skipped'), 'jobs 11-102 skipped');
  assert.ok(s.jobs.filter(j => j.kind === 'rereview').length <= 100, 'display history is still bounded');
  assert.equal(s.usage, undefined, 'skips are never charged');
  assert.ok(!s.jobs.some(j => j.status === 'skipped' && j.review_id), 'a skip never produces a review');
  // Hourly expiry: still capped just inside the hour after the 10th admission; admitted again after it.
  assert.equal(enqueueAutoRereview(s, atMs(3_600_000), entry(hexHead(200)), 'synchronize')[0].status, 'skipped', 'inside the hour of admission 10');
  assert.equal(enqueueAutoRereview(s, atMs(3_600_011), entry(hexHead(201)), 'synchronize')[0].status, 'queued', 'all ten admissions have left the window');
});

test('11324 superseded admissions count: 102 pushes never run (each cancels the last) -> only 10 admitted', () => {
  const s = capState();
  const statuses = [];
  for (let i = 1; i <= 102; i++) statuses.push(enqueueAutoRereview(s, atMs(i), entry(hexHead(i)), 'synchronize')[0].status);
  assert.equal(statuses.filter(x => x === 'queued').length, 10);
  assert.deepEqual(statuses.slice(10), Array(92).fill('skipped'));
  assert.ok(!s.jobs.some(j => j.status === 'queued'), 'every admitted job was superseded by a later push (and may have been pruned from display)');
  assert.equal(s.auto_admissions.length, 10, 'the ten superseded admissions still hold the cap');
});

test('11324 simultaneous links: one push to a PR linked by two approved requests is two admissions; cancelled ones still count', () => {
  const s = capState();
  s.requests.push({ ...structuredClone(s.requests[0]), id: 'req_2', links: [{ ...structuredClone(s.requests[0].links[0]), id: 'lnk_2' }] });
  for (let i = 1; i <= 5; i++) {
    const made = enqueueAutoRereview(s, atMs(i), entry(hexHead(i)), 'synchronize');
    assert.deepEqual(made.map(j => j.status), ['queued', 'queued'], `push ${i}`);
  }
  for (const j of s.jobs) if (j.status === 'queued') { j.status = 'cancelled'; j.cancelled_reason = 'test'; }
  const sixth = enqueueAutoRereview(s, atMs(6), entry(hexHead(6)), 'synchronize');
  assert.deepEqual(sixth.map(j => j.status), ['skipped', 'skipped'], 'ten admissions in the hour, cancellation does not refund them');
});

test('11324 storage reload: the rolling cap survives a Durable Object restart (admissions are stored apart from jobs)', async () => {
  const t = await setup();
  try {
    const { a } = await aliceWithReview(t);
    for (let i = 1; i <= AUTO_HOURLY_CAP; i++) await push(t, hexHead(i));
    assert.equal(autoJobs(t).filter(j => j.status !== 'skipped').length, AUTO_HOURLY_CAP);
    // Drop every finished job from storage as a long display history would, then restart the object.
    const ctx = t.ns.ctx(WS);
    for (const [k, v] of [...ctx.map]) if (k.startsWith('job:') && v.status !== 'queued') ctx.map.delete(k);
    t.ns.restart(WS);
    await a.json('/api/inbox');
    await push(t, sha('e'));
    const last = autoJobs(t).find(j => j.head_sha === sha('e'));
    assert.equal(last.status, 'skipped', 'the 11th admission in the hour is refused after a restart');
    const stored = ctx.map.get('m:auto_admissions');
    assert.ok(Array.isArray(stored) && stored.length === AUTO_HOURLY_CAP && stored.every(n => Number.isFinite(n)), 'admissions are stored as numbers only');
  } finally { t.restore(); }
});

test('11324 an automatic B trigger resolved against C, then a real return to B: the completed B trigger does not suppress the new transition', async () => {
  const t = await setup();
  try {
    const { a, q } = await aliceWithReview(t); // A = HEAD
    const check = onlyGitHub(t);
    const B = HEAD2, C = sha('d');
    await push(t, B);
    t.world.pulls['alice/app'][0].head.sha = C; // C lands before the job runs
    await runAlarm(t);
    assert.equal(autoJobs(t)[0].reviewed_head_sha, C, 'the B trigger was resolved against C');
    await push(t, C); // C's own webhook: already reviewed, nothing to queue
    assert.ok(!autoJobs(t).some(j => j.status === 'queued'));
    await push(t, B); // a real force-push back to B
    const queued = autoJobs(t).filter(j => j.status === 'queued');
    assert.equal(queued.length, 1, 'the return to B is a new transition and queues');
    assert.equal(queued[0].head_sha, B);
    await runAlarm(t);
    const got = (await a.json(`/api/requests/${q.id}`)).json;
    assert.equal(got.request.links[got.request.links.length - 1].pr.head_sha, B, 'the newest link is on B');
    assert.equal(got.reviews.filter(v => v.head_sha === B).length, 1, 'B reviewed');
    check();
  } finally { t.restore(); }
});

test('11324 reset: content-bearing job history, pending work and the inbox are cleared; no old alarm recreates them after reload; only numeric caps stay', async () => {
  const t = await setup();
  try {
    const { a } = await aliceWithReview(t);
    const check = onlyGitHub(t);
    await push(t, HEAD2); await runAlarm(t); // one finished job (PR key, SHAs)
    await push(t, sha('d'));                  // one pending job, alarm armed
    t.world.pulls['alice/app'][0].head.sha = sha('d');
    const ctx = t.ns.ctx(WS);
    assert.ok([...ctx.map.keys()].some(k => k.startsWith('job:')), 'fixture: job records stored');
    assert.ok(ctx.map.has('auto_ws'), 'fixture: auto_ws marker set');
    assert.ok(ctx.alarm != null, 'fixture: alarm armed');
    const usage = JSON.stringify(ctx.map.get('m:usage') ?? null);
    const admissions = ctx.map.get('m:auto_admissions');
    assert.equal((await a.json('/api/workspace/reset', { method: 'POST', body: {} })).status, 200);
    const keys = [...ctx.map.keys()];
    assert.deepEqual(keys.filter(k => k.startsWith('job:')), [], 'no job record survives a reset');
    assert.ok(!ctx.map.has('auto_ws'), 'auto_ws marker removed with the pending work');
    const text = JSON.stringify([...ctx.map.values()]);
    for (const needle of ['alice/app#7', HEAD2, sha('d'), 'PR 7']) assert.ok(!text.includes(needle), `no ${needle} left in storage`);
    assert.deepEqual(ctx.map.get('m:auto_admissions'), admissions, 'the rolling cap (numbers only) is kept so it cannot be reset away');
    assert.equal(JSON.stringify(ctx.map.get('m:usage') ?? null), usage, 'usage counters kept');
    assert.deepEqual((await a.json('/api/inbox?state=all')).json.entries, [], 'inbox emptied');
    // The old alarm fires after a restart: nothing is recreated.
    t.ns.restart(WS);
    await a.json('/api/requests');
    await runAlarm(t);
    const after = [...ctx.map.keys()];
    assert.deepEqual(after.filter(k => k.startsWith('job:') || k.startsWith('req:') || k.startsWith('rev:')), [], 'no job, request or review recreated');
    assert.ok(!ctx.map.has('auto_ws'));
    assert.deepEqual((ws(t).state.jobs || []), []);
    check();
  } finally { t.restore(); }
});
