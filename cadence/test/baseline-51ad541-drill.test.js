// KAN-146 senior 11409: the two current-baseline rollback cases, kept reproducible. The rollback target is
// release 09a80ac4 = code 51ad541; this branch's code is what rolls forward. The SAME Durable Object storage is
// served by this code, then by the REAL 51ad541 Worker (materialised from git history by ./baseline.js), then by
// this code again. Fakes only (ghfakes): fake GitHub, throwaway keys, no network, no model.
// Locally the drills skip with a reason when 51ad541 is not in the history (a shallow or source-only checkout).
// Senior 11445: CI checks out full history and sets CADENCE_REQUIRE_BASELINE=1, so there a missing baseline is a
// FAILURE, never a skip; the workflow then also proves from the reporter output that both drills ran and passed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, sendWebhook, pull, HEAD2, ORIGIN } from './ghfakes.js';
import { loadBaseline } from './baseline.js';

// The full baseline commit is pinned (11445); the short form only labels the test names.
const BASELINE_SHA = '51ad541741d933a8b8a0293f88dc1494776b6e99';
const BASELINE = BASELINE_SHA.slice(0, 7);
const REQUIRED = process.env.CADENCE_REQUIRE_BASELINE === '1';
const base = await loadBaseline(BASELINE_SHA);
if (!base.skip && base.commit !== BASELINE_SHA) throw new Error(`baseline resolved to ${base.commit}, expected ${BASELINE_SHA}`);
const SKIP = REQUIRED ? false : base.skip;
const requireBaseline = () => { if (base.skip) assert.fail(`CADENCE_REQUIRE_BASELINE=1 but ${base.skip}`); };

test(`baseline ${BASELINE} is pinned to the full commit and, when required, present`, () => {
  assert.match(BASELINE_SHA, /^[0-9a-f]{40}$/);
  if (REQUIRED) requireBaseline();
});

const WS = 'gh:101';
let tick = 0;
const ts = () => new Date(Date.UTC(2026, 11, 28, 20, 0, 0) + 1000 * ++tick).toISOString().replace('.000Z', 'Z');
const prPayload = head => ({ action: 'synchronize', installation: { id: 9001 }, repository: { id: 11, full_name: 'alice/app', private: false, visibility: 'public' }, pull_request: pull(7, { head: { sha: head }, updated_at: ts() }) });

async function drill() {
  const t = await setup();
  const ns = t.ns;
  let mode = 'new';
  const newGet = ns.get.bind(ns);
  const oldInst = new Map();
  ns.get = id => {
    if (mode === 'new') return newGet(id);
    newGet(id);
    const o = ns.objects.get(id.name);
    if (!oldInst.has(id.name)) oldInst.set(id.name, new base.Workspace(o.ctx, t.env));
    const inst = oldInst.get(id.name);
    return { fetch: req => inst.fetch(req) };
  };
  const deploy = m => { mode = m; oldInst.clear(); for (const n of ns.objects.keys()) ns.restart(n); };
  const ctx = () => ns.objects.get(WS).ctx;
  // workerd consumes the alarm before alarm() runs, so each alarm starts with none armed.
  const oldAlarm = async () => { ctx().alarm = null; await new base.Workspace(ctx(), t.env).alarm(); };
  const newAlarm = async () => { ctx().alarm = null; ns.restart(WS); newGet({ name: WS }); await ns.instance(WS).alarm(); };
  const oldGet = (a, path) => base.worker.fetch(new Request(ORIGIN + path, { headers: { cookie: a.header() }, redirect: 'manual' }), t.env);
  return { t, deploy, ctx, oldAlarm, newAlarm, oldGet };
}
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
const jobs = c => [...c.map].filter(([k]) => k.startsWith('job:')).map(([, v]) => v);
const reviewsOn = (c, head) => [...c.map].filter(([k, v]) => k.startsWith('rev:') && v.head_sha === head).length;
function providerCalls() {
  let calls = 0; const f = globalThis.fetch;
  globalThis.fetch = async (u, i) => { if (/anthropic|ollama|11434|openai/i.test(String(u && u.url || u))) calls++; return f(u, i); };
  return { calls: () => calls, undo: () => { globalThis.fetch = f; } };
}

test(`baseline ${BASELINE} drill 1: job queued by this code -> rollback -> the ${BASELINE} alarm completes it (one review) -> roll forward -> signed-in GETs and a stray alarm add no duplicate; job settled once; zero provider calls`, { skip: SKIP }, async () => {
  requireBaseline();
  const d = await drill(); const { t } = d;
  const p = providerCalls();
  try {
    const { a, q } = await seed(t);
    t.world.pulls['alice/app'][0].head.sha = HEAD2;
    assert.equal((await sendWebhook(t, 'pull_request', prPayload(HEAD2))).status, 200);
    assert.equal(jobs(d.ctx()).filter(j => j.status === 'queued').length, 1, 'one job queued by this code');
    assert.ok(d.ctx().alarm != null, 'this code armed the alarm');

    d.deploy('old'); // rollback to 51ad541
    await d.oldAlarm();
    assert.deepEqual(jobs(d.ctx()).map(j => j.status), ['done'], `the ${BASELINE} alarm completes the job`);
    assert.equal(reviewsOn(d.ctx(), HEAD2), 1, `the ${BASELINE} alarm writes exactly one review on the new head`);
    const settled = JSON.stringify(jobs(d.ctx()));

    d.deploy('new'); // roll forward
    assert.equal((await a.json(`/api/requests/${q.id}`)).status, 200);
    assert.equal((await a.json('/api/requests')).status, 200);
    assert.equal(d.ctx().alarm, null, 'nothing left to rearm after roll-forward');
    await d.newAlarm(); // a stray / retried alarm after roll-forward
    assert.equal(reviewsOn(d.ctx(), HEAD2), 1, 'still exactly one review on the new head: no duplicate');
    assert.equal(JSON.stringify(jobs(d.ctx())), settled, 'the job is settled once and not touched again');
    assert.equal(p.calls(), 0, 'zero provider calls');
  } finally { p.undo(); t.restore(); }
});

test(`baseline ${BASELINE} drill 2: lost alarm on ${BASELINE} with a queued job -> roll forward -> a plain signed-in GET /api/requests/:id rearms (job not run inline) -> the alarm runs once: exactly one review; zero provider calls`, { skip: SKIP }, async () => {
  requireBaseline();
  const d = await drill(); const { t } = d;
  const p = providerCalls();
  try {
    const { a, q } = await seed(t);
    d.deploy('old'); // 51ad541 is live
    t.world.pulls['alice/app'][0].head.sha = HEAD2;
    assert.equal((await sendWebhook(t, 'pull_request', prPayload(HEAD2))).status, 200);
    assert.equal(jobs(d.ctx()).filter(j => j.status === 'queued').length, 1, `one job queued by ${BASELINE}`);
    d.ctx().alarm = null; // the alarm is lost (consumed by a deploy/restart without running)
    assert.equal((await d.oldGet(a, `/api/requests/${q.id}`)).status, 200);
    assert.equal(d.ctx().alarm, null, `${BASELINE} does not rearm on a plain GET (the stranded state)`);

    d.deploy('new'); // roll forward
    assert.equal((await a.json(`/api/requests/${q.id}`)).status, 200);
    assert.ok(d.ctx().alarm != null, 'RECOVERY: the plain signed-in GET rearms the stranded job');
    assert.equal(jobs(d.ctx())[0].status, 'queued', 'the GET does not run the job inline');
    assert.equal(reviewsOn(d.ctx(), HEAD2), 0);

    await d.newAlarm();
    await d.newAlarm(); // duplicate / retried alarm
    assert.equal(jobs(d.ctx()).filter(j => j.status === 'done').length, 1, 'job done once');
    assert.equal(reviewsOn(d.ctx(), HEAD2), 1, 'exactly one review on the new head');
    assert.equal(p.calls(), 0, 'zero provider calls');
  } finally { p.undo(); t.restore(); }
});
