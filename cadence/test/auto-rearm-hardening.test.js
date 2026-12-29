// KAN-146 senior 11400 item 4: "Rearm must recover via ordinary authenticated workspace access after roll-forward,
// exactly once under concurrent requests and retries, with no revived reset/expired/deleted work and no AI calls.
// Keep manual Inbox recovery as fallback." Fakes only (ghfakes): fake GitHub, throwaway keys, no network, no model.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, sendWebhook, pull, HEAD2 } from './ghfakes.js';

const WS = 'gh:101';
const sha = c => c.repeat(40);
let tick = 0;
const ts = () => new Date(Date.UTC(2026, 11, 28, 12, 0, 0) + 1000 * ++tick).toISOString().replace('.000Z', 'Z');
const prPayload = head => ({ action: 'synchronize', installation: { id: 9001 }, repository: { id: 11, full_name: 'alice/app', private: false, visibility: 'public' }, pull_request: pull(7, { head: { sha: head }, updated_at: ts() }) });

async function seed(t) {
  const a = t.jar();
  await t.signIn(a, 'code-alice');
  const app = (await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } })).json.repo;
  const q = (await a.json('/api/requests', { method: 'POST', body: { title: 'Ship it', description: '', criteria: ['works'], repo_id: app.id } })).json.request;
  await a.json(`/api/requests/${q.id}/approve`, { method: 'POST', body: { version: 1 } });
  const link = (await a.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: 'https://github.com/alice/app/pull/7' } })).json.link;
  await a.json('/api/reviews', { method: 'POST', body: { request_id: q.id, link_id: link.id } });
  return { a, q, app };
}
async function queueJob(t, head = HEAD2) {
  t.world.pulls['alice/app'][0].head.sha = head;
  assert.equal((await sendWebhook(t, 'pull_request', prPayload(head))).status, 200);
}
const ctx = t => t.ns.ctx(WS);
const jobs = t => [...ctx(t).map].filter(([k]) => k.startsWith('job:')).map(([, v]) => v);
const reviewsOn = (t, head) => [...ctx(t).map].filter(([k, v]) => k.startsWith('rev:') && v.head_sha === head).length;
const loseAlarm = t => { ctx(t).alarm = null; t.ns.restart(WS); };
async function fireAlarm(t, { restart = true } = {}) { ctx(t).alarm = null; if (restart) t.ns.restart(WS); t.ns.get({ name: WS }); await t.ns.instance(WS).alarm(); }
// slowAlarmRead: getAlarm() yields to the event loop first, so concurrent requests interleave between reading the
// alarm and setting it (the worst case; workerd's input gates usually prevent this, but nothing here relies on them).
function spy(c, { slowAlarmRead = false } = {}) {
  const s = c.storage; const n = { autoPut: 0, setAlarm: 0 };
  const put = s.put, set = s.setAlarm, getA = s.getAlarm;
  s.put = async (k, v) => { if (k === 'auto_ws' || (k && typeof k === 'object' && 'auto_ws' in k)) n.autoPut++; return put(k, v); };
  s.setAlarm = async x => { n.setAlarm++; return set(x); };
  if (slowAlarmRead) s.getAlarm = async () => { await new Promise(r => setTimeout(r, 2)); return getA(); };
  return { n, undo: () => { s.put = put; s.setAlarm = set; s.getAlarm = getA; } };
}
function providerCalls() {
  let calls = 0; const f = globalThis.fetch;
  globalThis.fetch = async (u, i) => { if (/anthropic|ollama|11434|openai/i.test(String(u && u.url || u))) calls++; return f(u, i); };
  return { calls: () => calls, undo: () => { globalThis.fetch = f; } };
}

test('concurrency: 10 concurrent signed-in GETs after a lost alarm arm it exactly once; the alarm plus a duplicate delivery give exactly one review', async () => {
  const t = await setup();
  try {
    const { a, q } = await seed(t);
    await queueJob(t);
    loseAlarm(t);
    const s = spy(ctx(t), { slowAlarmRead: true });
    try {
      const rs = await Promise.all(Array.from({ length: 10 }, () => a.json(`/api/requests/${q.id}`)));
      assert.ok(rs.every(r => r.status === 200));
    } finally { s.undo(); }
    assert.equal(s.n.setAlarm, 1, 'exactly one setAlarm under concurrent GETs');
    assert.ok(s.n.autoPut <= 1, 'at most one auto_ws put');
    assert.ok(ctx(t).alarm != null);
    assert.equal(jobs(t)[0].status, 'queued', 'no GET ran the job');
    const p = providerCalls();
    try {
      await fireAlarm(t);
      await t.ns.instance(WS).alarm(); // duplicate / retried alarm delivery
      await fireAlarm(t);
    } finally { p.undo(); }
    assert.equal(reviewsOn(t, HEAD2), 1, 'exactly one review on the head');
    assert.equal(jobs(t).filter(j => j.status === 'done').length, 1);
    assert.equal(p.calls(), 0, 'zero provider calls');
  } finally { t.restore(); }
});

test('concurrency: two alarm() runs at once on the same object still give exactly one review', async () => {
  const t = await setup();
  try {
    const { a, q } = await seed(t);
    await queueJob(t);
    loseAlarm(t);
    await a.json(`/api/requests/${q.id}`);
    assert.ok(ctx(t).alarm != null);
    ctx(t).alarm = null; t.ns.restart(WS); t.ns.get({ name: WS });
    const d = t.ns.instance(WS);
    const p = providerCalls();
    try { await Promise.all([d.alarm(), d.alarm()]); } finally { p.undo(); }
    assert.equal(reviewsOn(t, HEAD2), 1, 'exactly one review');
    assert.equal(jobs(t).filter(j => j.status === 'done').length, 1);
    assert.equal(p.calls(), 0);
  } finally { t.restore(); }
});

test('retries: a transient GitHub 502, then a lost alarm: a GET rearms at the backoff time (not earlier), and the retry makes at most one review', async () => {
  const t = await setup();
  const realNow = Date.now;
  try {
    const { a, q } = await seed(t);
    await queueJob(t);
    const real = t.world.fetch;
    let broken = true;
    globalThis.fetch = async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (broken && /\/repos\/alice\/app\/pulls\/7$/.test(url)) return new Response('{"message":"bad gateway"}', { status: 502 });
      return real(input, init);
    };
    let now = realNow();
    Date.now = () => now;
    await fireAlarm(t);
    const j = jobs(t)[0];
    assert.equal(j.status, 'queued'); assert.equal(j.attempts, 1);
    const retryAt = Date.parse(j.run_after);
    assert.ok(retryAt > now, 'backoff scheduled');
    loseAlarm(t); // the retry alarm is lost
    await a.json(`/api/requests/${q.id}`);
    assert.equal(ctx(t).alarm, retryAt, 'rearmed at the backoff time, not now');
    await fireAlarm(t); // fired early (not due): nothing runs, alarm moved back to the retry time
    assert.equal(jobs(t)[0].attempts, 1, 'backoff respected');
    assert.equal(ctx(t).alarm, retryAt);
    broken = false;
    now = retryAt + 1000;
    const p = providerCalls();
    try { await fireAlarm(t); await fireAlarm(t); } finally { p.undo(); }
    assert.equal(jobs(t)[0].status, 'done');
    assert.equal(reviewsOn(t, HEAD2), 1, 'exactly one review overall');
    assert.equal(p.calls(), 0);
  } finally { Date.now = realNow; t.restore(); }
});

test('no revival (a): a guest workspace deleted by its retention alarm is not recreated with jobs or a re-review alarm by later requests', async () => {
  const t = await setup();
  const realNow = Date.now;
  try {
    const g = t.jar();
    await g.json('/api/session');
    await g.json('/api/fixtures/seed', { method: 'POST', body: {} });
    const name = [...t.ns.objects.keys()].find(n => !n.startsWith('gh:') && t.ns.ctx(n).map.size > 0);
    const c = t.ns.ctx(name);
    const at = c.map.get('guest_expires_at');
    Date.now = () => at + 1;
    try { c.alarm = null; t.ns.restart(name); t.ns.get({ name }); await t.ns.instance(name).alarm(); } finally { Date.now = realNow; }
    assert.equal(c.map.size, 0, 'guest workspace deleted');
    await g.json('/api/requests'); await g.json('/api/inbox'); await g.json('/api/session');
    assert.equal(c.map.has('auto_ws'), false, 'no auto_ws');
    assert.equal([...c.map.keys()].filter(k => k.startsWith('job:')).length, 0, 'no jobs');
    assert.equal(c.map.has('guest_expires_at') ? c.alarm === c.map.get('guest_expires_at') : c.alarm == null, true, 'only a guest retention alarm, if any');
  } finally { Date.now = realNow; t.restore(); }
});

test('no revival (b): a reset on the release code with a queued job: later signed-in GETs do not rearm and nothing is revived', async () => {
  const t = await setup();
  try {
    const { a } = await seed(t);
    await queueJob(t, sha('d'));
    assert.equal((await a.json('/api/workspace/reset', { method: 'POST', body: {} })).status, 200);
    loseAlarm(t);
    const s = spy(ctx(t));
    try { await a.json('/api/requests'); await a.json('/api/session'); await a.json('/api/requests'); } finally { s.undo(); }
    assert.deepEqual(s.n, { autoPut: 0, setAlarm: 0 }, 'no rearm after a reset');
    assert.equal(ctx(t).alarm, null);
    const keys = [...ctx(t).map.keys()];
    assert.deepEqual(keys.filter(k => /^(req:|rev:|job:)/.test(k) || k === 'auto_ws'), [], 'nothing revived');
  } finally { t.restore(); }
});

test('no revival (c): the repository is removed while a job is queued: a GET rearms, the alarm settles the job without a review, and nothing is recreated', async () => {
  const t = await setup();
  try {
    const { a, q, app } = await seed(t);
    await queueJob(t);
    assert.equal((await a.json(`/api/repos/${app.id}`, { method: 'DELETE' })).status, 200);
    loseAlarm(t);
    await a.json(`/api/requests/${q.id}`);
    assert.ok(ctx(t).alarm != null, 'rearmed so the alarm can settle the job');
    const p = providerCalls();
    try { await fireAlarm(t); } finally { p.undo(); }
    const j = jobs(t)[0];
    assert.notEqual(j.status, 'queued', 'job settled');
    assert.notEqual(j.status, 'done', 'job not run against a removed repository');
    assert.equal(reviewsOn(t, HEAD2), 0, 'no review recreated');
    assert.equal(p.calls(), 0);
    await a.json(`/api/requests/${q.id}`);
    assert.equal(ctx(t).alarm, null, 'a settled job is not rearmed');
    assert.equal(ctx(t).map.has('auto_ws'), false);
  } finally { t.restore(); }
});
