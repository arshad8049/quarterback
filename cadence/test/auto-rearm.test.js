// KAN-146 senior 11364 item 5: post-release recovery of stranded automatic re-review jobs. If the workspace
// alarm is lost (e.g. the previous Worker's alarm() consumed it during a rollback), a queued job must be rearmed
// by the first signed-in workspace request, including a plain page GET, without running the job on page load
// and without any model call. Guests never get jobs or rereview alarms. Fakes only (ghfakes): fake GitHub,
// throwaway keys, no network, no provider.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, sendWebhook, pull, HEAD2 } from './ghfakes.js';

const WS = 'gh:101';
const sha = c => c.repeat(40);
let tick = 0;
const ts = () => new Date(Date.UTC(2026, 11, 28, 9, 0, 0) + 1000 * ++tick).toISOString().replace('.000Z', 'Z');
const prPayload = head => ({ action: 'synchronize', installation: { id: 9001 }, repository: { id: 11, full_name: 'alice/app', private: false, visibility: 'public' }, pull_request: pull(7, { head: { sha: head }, updated_at: ts() }) });

async function seed(t) {
  const a = t.jar();
  await t.signIn(a, 'code-alice');
  const app = (await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } })).json.repo;
  const q = (await a.json('/api/requests', { method: 'POST', body: { title: 'Ship it', description: '', criteria: ['works'], repo_id: app.id } })).json.request;
  await a.json(`/api/requests/${q.id}/approve`, { method: 'POST', body: { version: 1 } });
  const link = (await a.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: 'https://github.com/alice/app/pull/7' } })).json.link;
  await a.json('/api/reviews', { method: 'POST', body: { request_id: q.id, link_id: link.id } });
  return { a, q };
}
async function queueJob(t, head = HEAD2) {
  t.world.pulls['alice/app'][0].head.sha = head;
  assert.equal((await sendWebhook(t, 'pull_request', prPayload(head))).status, 200);
}
const ctx = t => t.ns.ctx(WS);
const jobs = t => [...ctx(t).map].filter(([k]) => k.startsWith('job:')).map(([, v]) => v);
const reviewsOn = (t, head) => [...ctx(t).map].filter(([k, v]) => k.startsWith('rev:') && v.head_sha === head).length;
// The alarm as workerd delivers it: consumed first, then alarm() runs on a fresh instance.
async function fireAlarm(t) { ctx(t).alarm = null; t.ns.restart(WS); t.ns.get({ name: WS }); await t.ns.instance(WS).alarm(); }
// Counts storage writes made for automatic re-review scheduling (auto_ws puts/deletes, setAlarm).
function spy(c) {
  const s = c.storage; const n = { autoPut: 0, autoDelete: 0, setAlarm: 0 };
  const put = s.put, del = s.delete, set = s.setAlarm;
  s.put = async (k, v) => { if (k === 'auto_ws' || (k && typeof k === 'object' && 'auto_ws' in k)) n.autoPut++; return put(k, v); };
  s.delete = async k => { if (k === 'auto_ws') n.autoDelete++; return del(k); };
  s.setAlarm = async x => { n.setAlarm++; return set(x); };
  return { n, undo: () => { s.put = put; s.delete = del; s.setAlarm = set; } };
}
function countProviderCalls() {
  let calls = 0; const f = globalThis.fetch;
  globalThis.fetch = async (u, i) => { if (/anthropic|ollama|11434|openai/i.test(String(u && u.url || u))) calls++; return f(u, i); };
  return { calls: () => calls, undo: () => { globalThis.fetch = f; } };
}

test('a lost alarm: the first signed-in plain GET rearms the stranded job without running it; the alarm then makes exactly one review of the new head, zero provider calls', async () => {
  const t = await setup();
  try {
    const { a, q } = await seed(t);
    await queueJob(t);
    assert.equal(jobs(t).filter(j => j.status === 'queued').length, 1);
    ctx(t).alarm = null; // the alarm is lost (e.g. consumed by the previous Worker during a rollback)
    t.ns.restart(WS); // a deploy drops in-memory instances
    const r = await a.json(`/api/requests/${q.id}`);
    assert.equal(r.status, 200);
    assert.ok(ctx(t).alarm != null, 'RECOVERY: a signed-in page GET rearms the stranded job');
    assert.ok(ctx(t).alarm <= Date.now(), 'armed for now (the job is already due)');
    assert.equal(typeof ctx(t).map.get('auto_ws'), 'string', 'the alarm can find the workspace');
    assert.equal(jobs(t)[0].status, 'queued', 'page loads do not run automatic re-reviews');
    assert.equal(reviewsOn(t, HEAD2), 0, 'no review on page load');
    const p = countProviderCalls();
    try { await fireAlarm(t); } finally { p.undo(); }
    assert.equal(jobs(t).filter(j => j.status === 'done').length, 1, 'job done');
    assert.equal(reviewsOn(t, HEAD2), 1, 'exactly one review on the new head');
    assert.equal(p.calls(), 0, 'zero model/provider calls');
    assert.equal(ctx(t).alarm, null, 'no further alarm once nothing is queued');
  } finally { t.restore(); }
});

test('guests: a plain GET never sets a rereview alarm or auto_ws (only the guest retention alarm)', async () => {
  const t = await setup();
  try {
    const g = t.jar();
    await g.json('/api/session');
    await g.json('/api/fixtures/seed', { method: 'POST', body: {} });
    const name = [...t.ns.objects.keys()].find(n => !n.startsWith('gh:') && t.ns.ctx(n).map.size > 0);
    assert.ok(name, 'guest workspace stored');
    const c = t.ns.ctx(name);
    const inst = t.ns.instance(name);
    assert.ok(!(inst.state.jobs || []).length, 'guests never get jobs');
    // Even a queued job injected into a guest state (it cannot happen through the API) is never armed.
    inst.state.jobs = [{ id: 'j1', kind: 'rereview', status: 'queued', run_after: new Date(Date.now() - 1000).toISOString(), request_id: 'x', pr_key: 'a/b#1' }];
    assert.equal(typeof c.map.get('guest_expires_at'), 'number', 'guest retention time stored');
    c.alarm = null;
    await g.json('/api/requests'); // touchGuest re-arms the retention alarm (existing semantics)
    assert.equal(c.map.has('auto_ws'), false, 'no auto_ws for a guest');
    const ttl = c.map.get('guest_expires_at');
    assert.equal(c.alarm, ttl, 'only the guest retention alarm is armed (touchGuest, unchanged)');
    await g.json('/api/inbox'); // a GitHub-routed request (runs scheduleAuto)
    assert.equal(c.map.has('auto_ws'), false, 'no auto_ws for a guest on a GitHub-routed request either');
    assert.equal(c.alarm, ttl, 'the guest retention alarm is not moved by automatic re-review scheduling');
  } finally { t.restore(); }
});

test('no queued jobs: a signed-in GET makes no automatic re-review storage writes and leaves the alarm alone', async () => {
  const t = await setup();
  try {
    const { a, q } = await seed(t);
    assert.equal(ctx(t).alarm, null);
    t.ns.restart(WS);
    const s = spy(ctx(t));
    try {
      await a.json(`/api/requests/${q.id}`); await a.json('/api/requests'); await a.json('/api/session');
    } finally { s.undo(); }
    assert.deepEqual(s.n, { autoPut: 0, autoDelete: 0, setAlarm: 0 }, 'no auto writes');
    assert.equal(ctx(t).alarm, null, 'alarm unchanged');
  } finally { t.restore(); }
});

test('alarm already armed: a signed-in GET leaves it exactly as it was and writes nothing', async () => {
  const t = await setup();
  try {
    const { a, q } = await seed(t);
    await queueJob(t);
    const later = Date.now() + 3_600_000; // e.g. an armed retry alarm
    ctx(t).alarm = later;
    t.ns.restart(WS);
    const s = spy(ctx(t));
    try { await a.json(`/api/requests/${q.id}`); await a.json(`/api/requests/${q.id}`); } finally { s.undo(); }
    assert.deepEqual(s.n, { autoPut: 0, autoDelete: 0, setAlarm: 0 }, 'no auto writes when an alarm is armed');
    assert.equal(ctx(t).alarm, later, 'alarm unchanged');
    assert.equal(jobs(t)[0].status, 'queued');
  } finally { t.restore(); }
});

test('reset leftovers (requests and reviews gone, job records and auto_ws left): a signed-in GET + alarm cancels the job and revives nothing', async () => {
  const t = await setup();
  try {
    const { a } = await seed(t);
    await queueJob(t, sha('d'));
    // Simulate a reset made by the previous Worker: requests, reviews and diffs gone, job:* and auto_ws left.
    const m = ctx(t).map;
    for (const k of [...m.keys()]) if (/^(req:|rev:|diff:)/.test(k)) m.delete(k);
    m.set('meta:order:requests', []); m.set('meta:order:reviews', []);
    assert.ok(m.has('auto_ws') && jobs(t).some(j => j.status === 'queued'), 'leftovers in place');
    ctx(t).alarm = null;
    t.ns.restart(WS);
    assert.equal((await a.json('/api/requests')).status, 200);
    assert.ok(ctx(t).alarm != null, 'the stranded job is rearmed so the alarm can settle it');
    const p = countProviderCalls();
    try { await fireAlarm(t); } finally { p.undo(); }
    const keys = [...ctx(t).map.keys()];
    assert.deepEqual(keys.filter(k => k.startsWith('req:') || k.startsWith('rev:')), [], 'nothing revived');
    assert.ok(jobs(t).every(j => j.status === 'cancelled'), 'job cancelled');
    assert.equal(ctx(t).map.has('auto_ws'), false, 'auto_ws removed once nothing is queued');
    assert.equal(ctx(t).alarm, null);
    assert.equal(p.calls(), 0);
    const list = (await a.json('/api/requests')).json;
    assert.equal((list.requests || list.items || []).length, 0, 'no requests revived');
    assert.equal(ctx(t).alarm, null, 'a later GET does not rearm a cancelled job');
  } finally { t.restore(); }
});

test('repeated signed-in GETs are idempotent: one rearm, then no further writes; the job still runs only from the alarm', async () => {
  const t = await setup();
  try {
    const { a, q } = await seed(t);
    await queueJob(t);
    ctx(t).alarm = null;
    t.ns.restart(WS);
    const s = spy(ctx(t));
    try {
      for (let i = 0; i < 5; i++) await a.json(`/api/requests/${q.id}`);
    } finally { s.undo(); }
    assert.equal(s.n.setAlarm, 1, 'armed once');
    assert.equal(s.n.autoPut, 1, 'auto_ws written once');
    assert.equal(jobs(t)[0].status, 'queued');
    assert.equal(reviewsOn(t, HEAD2), 0);
    await fireAlarm(t);
    assert.equal(reviewsOn(t, HEAD2), 1, 'exactly one review');
  } finally { t.restore(); }
});
