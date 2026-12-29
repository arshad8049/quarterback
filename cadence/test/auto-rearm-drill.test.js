// KAN-146 senior 11400 item 4: real roll-forward drill. The SAME Durable Object storage is served by the release
// code, then by the REAL previous Worker (4211b7d, imported from a local worktree), then by this code again.
// The previous Worker is not in this repository, so the test skips with a message when it is absent (CI).
// Override the path with OLD_WORKER=/abs/path/to/cadence/worker/index.js. Fakes only: no network, no model.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setup, sendWebhook, pull, HEAD2, ORIGIN } from './ghfakes.js';

const OLD_PATH = process.env.OLD_WORKER || fileURLToPath(new URL('../../../base-4211/cadence/worker/index.js', import.meta.url));
const SKIP = existsSync(OLD_PATH) ? false : `previous Worker (4211b7d) not found at ${OLD_PATH}; set OLD_WORKER to run the roll-forward drill`;
const old = SKIP ? null : await import(pathToFileURL(OLD_PATH).href);

const WS = 'gh:101';
let tick = 0;
const ts = () => new Date(Date.UTC(2026, 11, 28, 15, 0, 0) + 1000 * ++tick).toISOString().replace('.000Z', 'Z');
const prPayload = head => ({ action: 'synchronize', installation: { id: 9001 }, repository: { id: 11, full_name: 'alice/app', private: false, visibility: 'public' }, pull_request: pull(7, { head: { sha: head }, updated_at: ts() }) });

test('roll-forward drill: queued job, the previous Worker\'s alarm consumes the alarm, roll forward, a plain signed-in GET /api/requests/:id rearms, the alarm makes exactly one review of the new head, zero provider calls', { skip: SKIP }, async () => {
  const t = await setup();
  const ns = t.ns;
  let mode = 'new';
  const newGet = ns.get.bind(ns);
  const oldInst = new Map();
  ns.get = id => {
    if (mode === 'new') return newGet(id);
    newGet(id);
    const o = ns.objects.get(id.name);
    if (!oldInst.has(id.name)) oldInst.set(id.name, new old.Workspace(o.ctx, t.env));
    const inst = oldInst.get(id.name);
    return { fetch: req => inst.fetch(req) };
  };
  const deploy = m => { mode = m; oldInst.clear(); for (const n of ns.objects.keys()) ns.restart(n); };
  const ctx = () => ns.objects.get(WS).ctx;
  const jobs = () => [...ctx().map].filter(([k]) => k.startsWith('job:')).map(([, v]) => v);
  const reviewsOn = head => [...ctx().map].filter(([k, v]) => k.startsWith('rev:') && v.head_sha === head).length;
  try {
    const a = t.jar();
    await t.signIn(a, 'code-alice');
    const app = (await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } })).json.repo;
    const q = (await a.json('/api/requests', { method: 'POST', body: { title: 'Ship it', description: '', criteria: ['works'], repo_id: app.id } })).json.request;
    await a.json(`/api/requests/${q.id}/approve`, { method: 'POST', body: { version: 1 } });
    const link = (await a.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: 'https://github.com/alice/app/pull/7' } })).json.link;
    await a.json('/api/reviews', { method: 'POST', body: { request_id: q.id, link_id: link.id } });
    t.world.pulls['alice/app'][0].head.sha = HEAD2;
    assert.equal((await sendWebhook(t, 'pull_request', prPayload(HEAD2))).status, 200);
    assert.equal(jobs().filter(j => j.status === 'queued').length, 1, 'one job queued on the release code');
    assert.ok(ctx().alarm != null);

    deploy('old'); // rollback to the previous Worker
    ctx().alarm = null; // workerd consumes the alarm before alarm() runs
    await new old.Workspace(ctx(), t.env).alarm();
    assert.equal(ctx().alarm, null, 'the previous Worker does not rearm');
    assert.equal(jobs()[0].status, 'queued', 'job untouched');
    const r0 = await old.default.fetch(new Request(ORIGIN + `/api/requests/${q.id}`, { headers: { cookie: a.header() }, redirect: 'manual' }), t.env);
    assert.equal(r0.status, 200, 'the previous Worker still reads the workspace');
    assert.equal(ctx().alarm, null);

    deploy('new'); // roll forward
    const r = await a.json(`/api/requests/${q.id}`); // ordinary signed-in access: not the Inbox, not a webhook
    assert.equal(r.status, 200);
    assert.ok(ctx().alarm != null, 'RECOVERY: the plain GET rearms the stranded job');
    assert.equal(jobs()[0].status, 'queued', 'the GET does not run the job');
    assert.equal(reviewsOn(HEAD2), 0);

    let calls = 0; const f = globalThis.fetch;
    globalThis.fetch = async (u, i) => { if (/anthropic|ollama|11434|openai/i.test(String(u && u.url || u))) calls++; return f(u, i); };
    try { ctx().alarm = null; ns.restart(WS); newGet({ name: WS }); await ns.instance(WS).alarm(); } finally { globalThis.fetch = f; }
    assert.equal(jobs().filter(j => j.status === 'done').length, 1, 'job done');
    assert.equal(reviewsOn(HEAD2), 1, 'exactly one review on the new head');
    assert.equal(calls, 0, 'zero model/provider calls');
  } finally { t.restore(); }
});
