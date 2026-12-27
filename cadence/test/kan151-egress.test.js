// KAN-151 acceptance fixtures (customer-hosted design, cadence/docs/design/KAN-151-enterprise.md), run against
// today's Worker with no new features:
//   1. Blocked external egress does not prevent review: with AI off and every host other than the (stubbed)
//      GitHub host refused, request -> approve -> link -> review -> decision -> export completes.
//   2. Unavailable inference fails closed: with every AI switch on and the model endpoint unreachable, the AI run
//      ends in ai_failed (never a clean or all-clear result), no other external host is contacted, and the
//      deterministic review stays usable.
// No real network: globalThis.fetch is the fake GitHub from ghfakes.js wrapped in an egress recorder. The model
// "key" is a placeholder that is never sent anywhere (the provider host throws before any request leaves).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, ghWorld } from './ghfakes.js';
import { fakeCtx } from './ghfakes.js';
import { UsageLedger } from '../worker/index.js';
import { ENABLED_ENV } from './ai-helpers.js';

const GITHUB_HOSTS = new Set(['github.com', 'api.github.com']);

// Wraps the fake GitHub: any host outside GITHUB_HOSTS fails like a firewall drop (TypeError, as fetch does on a
// refused connection) and is recorded, so the test can prove what was attempted.
function egressWorld() {
  const world = ghWorld();
  const inner = world.fetch;
  const attempts = [];
  world.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    attempts.push(url.host);
    if (!GITHUB_HOSTS.has(url.host)) throw new TypeError(`fetch failed: egress to ${url.host} blocked`);
    return inner(input, init);
  };
  return { world, attempts };
}

// A real UsageLedger Durable Object behind a namespace stub (the global spending ledger, KAN-142).
function usageNamespace(env) {
  let inst;
  return { idFromName: n => ({ name: n }), get: () => ({ fetch: (u, i) => (inst ||= new UsageLedger(fakeCtx(), env)).fetch(new Request(u, i)) }) };
}

// Alice signs in, connects alice/app and walks one request to a review on alice/app#7.
async function aliceReview(t) {
  const a = t.jar();
  await t.signIn(a, 'code-alice');
  const app = (await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } })).json.repo;
  assert.ok(app && app.id, 'repo connected');
  const q = (await a.json('/api/requests', { method: 'POST', body: { title: 'Keep tax rounding', description: 'Add shipping; keep tax rounding.', criteria: ['Tax rounds half-up to the cent', 'Shipping is added after tax'], repo_id: app.id } })).json.request;
  assert.equal((await a.json(`/api/requests/${q.id}/approve`, { method: 'POST', body: { version: 1 } })).status, 200, 'approved');
  const link = (await a.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: 'https://github.com/alice/app/pull/7' } })).json.link;
  assert.ok(link && link.id, 'linked');
  const rev = (await a.json('/api/reviews', { method: 'POST', body: { request_id: q.id, link_id: link.id } })).json.review;
  assert.ok(rev && rev.id, 'review created');
  return { a, q, link, rev };
}

test('KAN-151 (1) blocked external egress: with AI off, request -> approve -> link -> review -> decision -> export completes using only the GitHub host', async () => {
  const { world, attempts } = egressWorld();
  const t = await setup({ world });
  try {
    const { a, rev } = await aliceReview(t);
    const C1 = rev.items[0].criterion_id;
    const dec = await a.json(`/api/reviews/${rev.id}/items/${C1}`, { method: 'PUT', body: { state: 'gap', note: 'Rounding changed to floor; recorded by the reviewer.' } });
    assert.equal(dec.status, 200, JSON.stringify(dec.json));
    const text = await a.json(`/api/reviews/${rev.id}/export`);
    assert.equal(text.status, 200);
    assert.match(text.text, /Keep tax rounding/);
    const obj = await a.json(`/api/reviews/${rev.id}/export.json`);
    assert.equal(obj.status, 200);
    assert.ok(JSON.stringify(obj.json).includes(rev.head_sha), 'export is bound to the reviewed head');
    const ai = (await a.json('/api/ai')).json.ai;
    assert.equal(ai.enabled, false, 'AI is off in this configuration');
    assert.ok(attempts.length > 0, 'the flow did talk to the GitHub host');
    assert.deepEqual([...new Set(attempts)].filter(h => !GITHUB_HOSTS.has(h)), [], 'no host outside GitHub was attempted');
  } finally { t.restore(); }
});

test('KAN-151 (2) unreachable inference fails closed: every AI switch on, model host unreachable -> ai_failed, no all-clear, no other host, review still usable', async () => {
  const { world, attempts } = egressWorld();
  const envOver = { ...ENABLED_ENV };
  const t = await setup({ world, envOver });
  t.env.USAGE = usageNamespace(t.env);
  try {
    const { a, rev } = await aliceReview(t);
    assert.equal((await a.json('/api/ai')).json.ai.enabled, true, 'gate open: signed in and every switch on');
    const before = attempts.length;
    const r = await a.json(`/api/reviews/${rev.id}/ai`, { method: 'POST' });
    assert.equal(r.status, 502, JSON.stringify(r.json));
    assert.equal(r.json.error.code, 'ai_failed');
    assert.equal(r.json.error.retryable, true);
    const got = (await a.json(`/api/reviews/${rev.id}`)).json.review;
    assert.equal(got.ai_status, 'ai_failed');
    assert.equal(got.ai.status, 'ai_failed');
    assert.ok(!Array.isArray(got.ai.findings) || got.ai.findings.length === 0, 'a failed run carries no findings');
    for (const it of got.items) assert.notEqual(it.state, 'supported', `${it.criterion_id} was not passed by a failed AI run`);
    assert.notEqual(got.done, true, 'the review is not complete');
    const during = [...new Set(attempts.slice(before))];
    assert.deepEqual(during.filter(h => !GITHUB_HOSTS.has(h)), ['api.anthropic.com'], 'only the configured model host was attempted');
    // The deterministic review remains usable: a human decision still records.
    const dec = await a.json(`/api/reviews/${rev.id}/items/${got.items[0].criterion_id}`, { method: 'PUT', body: { state: 'gap', note: 'Checked by hand while AI is unavailable.' } });
    assert.equal(dec.status, 200, JSON.stringify(dec.json));
  } finally { t.restore(); }
});
