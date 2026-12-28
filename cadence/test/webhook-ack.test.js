// KAN-132 senior 11199 (merge blocker on PR #80): webhook delivery loss. The senior's reproduction: at the
// WorkspaceStore.persist boundary throw StoreError(413, 'record_too_large', 'fixture') for the first delivery,
// restore persistence, replay the same delivery id. Before the fix: HTTP 200 delivered:0, then HTTP 200
// duplicate:true, and the workspace never received the update (only 5xx counted as failed).
// Now a workspace counts as successful only on HTTP 2xx with an explicit ack ("applied" | "noop" | "duplicate");
// anything else fails the delivery: 503 delivery_failed, not marked seen, so a manual redelivery (GitHub does
// not redeliver failed webhooks automatically) is processed exactly once per workspace.
// Fake GitHub, fake storage, injected failures only. No real GitHub, no model calls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, sendWebhook, pull, HEAD2 } from './ghfakes.js';
import { storedText } from './storefake.js';
import { StoreError } from '../worker/store.js';

const REDELIVER_MESSAGE = "Delivery failed; redeliver from the GitHub App's Advanced → Recent Deliveries after fixing the cause.";
const fixture413 = () => new StoreError(413, 'record_too_large', 'fixture');

// Fails WorkspaceStore.persist on one workspace while ctl.on is true (the senior's injection point).
function failPersist(t, name, make = fixture413) {
  const inst = t.ns.instance(name);
  assert.ok(inst, `${name} is loaded`);
  const orig = inst.store.persist.bind(inst.store);
  const ctl = { on: true, thrown: 0 };
  inst.store.persist = async (...a) => { if (ctl.on) { ctl.thrown++; throw make(); } return orig(...a); };
  return ctl;
}
// Replaces one workspace's answer to the Worker (garbled / missing ack, thrown fetch) while ctl.on is true.
function fakeAnswer(t, name, answer) {
  const o = t.ns.objects.get(name);
  const real = o.instance.fetch.bind(o.instance);
  const ctl = { on: true };
  o.instance.fetch = async req => (ctl.on && new URL(req.url).pathname === '/internal/github/webhook' ? answer() : real(req));
  return ctl;
}
function captureErrors() {
  const lines = [];
  const prev = console.error;
  console.error = (...a) => { lines.push(a.map(String).join(' ')); };
  return { lines, restore: () => { console.error = prev; } };
}
const opened = (n, title) => ({ action: 'opened', installation: { id: 9001 }, repository: { id: 11, full_name: 'alice/app', private: false, visibility: 'public' }, pull_request: pull(n, { head: { sha: HEAD2 }, title }) });
const inboxHas = async (jar, n, title) => (await jar.json('/api/inbox')).json.entries.some(e => e.number === n && (!title || e.title === title));

async function alice(t) {
  const a = t.jar();
  await t.signIn(a, 'code-alice');
  assert.ok((await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } })).status < 300);
  return a;
}
// alice (gh:101) and bob (gh:202) both on installation 9001, both connected to alice/app (11).
async function aliceAndBob(t) {
  t.world.userInstalls[202] = [9001];
  const a = await alice(t);
  const b = t.jar();
  await t.signIn(b, 'code-bob');
  assert.ok((await b.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } })).status < 300);
  return { a, b };
}
const map = (t, name) => storedText(t.ns.objects.get(name).ctx.map);
const indexInst = (t, id) => t.ns.objects.get('index').ctx.map.get('inst:' + id);

test('senior 11199 repro: persist throws StoreError 413 -> 503 failed:1, not seen; redelivery applies; replay is a duplicate', async () => {
  const t = await setup();
  const err = captureErrors();
  try {
    const a = await alice(t);
    const ctl = failPersist(t, 'gh:101');
    const r1 = await sendWebhook(t, 'pull_request', opened(8, 'Too large once'), { delivery: 'rec-413-1' });
    assert.equal(r1.status, 503, `non-2xx so the failure shows in Recent Deliveries, got ${r1.status} ${JSON.stringify(r1.json)}`);
    assert.equal(r1.json.error.code, 'delivery_failed');
    assert.equal(r1.json.error.message, REDELIVER_MESSAGE);
    assert.doesNotMatch(r1.json.error.message, /GitHub will|automatic|retr/i, 'never implies GitHub retries on its own');
    assert.equal(r1.json.failed, 1);
    assert.equal(r1.json.delivered, 0);
    assert.ok(ctl.thrown >= 1, 'the injected 413 was hit');
    assert.ok(err.lines.includes('cadence webhook delivery_failed rec-413-1 failed=1'), err.lines.join('\n'));
    assert.ok(!err.lines.some(l => /Too large once|alice\/app/.test(l)), 'the log line carries ids only, no payload');
    ctl.on = false; // restore normal persistence
    assert.equal(await inboxHas(a, 8), false, 'nothing applied yet');
    // Operator redelivers the same X-GitHub-Delivery: processed, not deduped as seen.
    const r2 = await sendWebhook(t, 'pull_request', opened(8, 'Too large once'), { delivery: 'rec-413-1' });
    assert.equal(r2.status, 200, JSON.stringify(r2.json));
    assert.notEqual(r2.json.duplicate, true);
    assert.equal(r2.json.applied, 1);
    assert.equal(r2.json.delivered, 1);
    assert.equal(await inboxHas(a, 8, 'Too large once'), true, 'the workspace has the update');
    const after = map(t, 'gh:101');
    const r3 = await sendWebhook(t, 'pull_request', opened(8, 'Replayed title'), { delivery: 'rec-413-1' });
    assert.equal(r3.status, 200);
    assert.equal(r3.json.duplicate, true);
    assert.equal(map(t, 'gh:101'), after, 'no second application');
    assert.equal(await inboxHas(a, 8, 'Too large once'), true);
  } finally { err.restore(); t.restore(); }
});

test('partial multi-workspace failure: A applies, B 413 -> 503; redelivery: A duplicate (not re-applied), B applies; then duplicate for both', async () => {
  const t = await setup();
  const err = captureErrors();
  try {
    const { a, b } = await aliceAndBob(t);
    const ctl = failPersist(t, 'gh:202');
    const r1 = await sendWebhook(t, 'pull_request', opened(8, 'Shared'), { delivery: 'multi-1' });
    assert.equal(r1.status, 503, JSON.stringify(r1.json));
    assert.equal(r1.json.error.code, 'delivery_failed');
    assert.equal(r1.json.failed, 1);
    assert.equal(r1.json.delivered, 1);
    assert.ok(err.lines.includes('cadence webhook delivery_failed multi-1 failed=1'), err.lines.join('\n'));
    assert.equal(await inboxHas(a, 8, 'Shared'), true, 'A stored it');
    assert.equal(await inboxHas(b, 8), false, 'B did not');
    const aAfterFirst = map(t, 'gh:101');
    ctl.on = false;
    const r2 = await sendWebhook(t, 'pull_request', opened(8, 'Shared'), { delivery: 'multi-1' });
    assert.equal(r2.status, 200, JSON.stringify(r2.json));
    assert.notEqual(r2.json.duplicate, true);
    assert.equal(r2.json.applied, 1, 'only B applies');
    assert.equal(r2.json.duplicates, 1, 'A reports duplicate');
    assert.equal(r2.json.delivered, 2);
    assert.equal(map(t, 'gh:101'), aAfterFirst, 'A not re-applied');
    assert.equal(await inboxHas(b, 8, 'Shared'), true, 'B has the update');
    const bAfter = map(t, 'gh:202');
    const r3 = await sendWebhook(t, 'pull_request', opened(8, 'Shared'), { delivery: 'multi-1' });
    assert.equal(r3.status, 200);
    assert.equal(r3.json.duplicate, true);
    assert.equal(map(t, 'gh:101'), aAfterFirst);
    assert.equal(map(t, 'gh:202'), bAfter);
  } finally { err.restore(); t.restore(); }
});

test('intentional no-op (event for an unconnected or private repo): 200 with noop, nothing written, delivery marked seen', async () => {
  const t = await setup();
  try {
    await alice(t);
    const before = map(t, 'gh:101');
    for (const [delivery, repository] of [['noop-unconnected', { id: 99, full_name: 'alice/other', private: false, visibility: 'public' }], ['noop-private', { id: 12, full_name: 'alice/secret', private: true, visibility: 'private' }]]) {
      const r = await sendWebhook(t, 'pull_request', { ...opened(30, 'x'), repository }, { delivery });
      assert.equal(r.status, 200, delivery);
      assert.equal(r.json.noop, 1, delivery);
      assert.equal(r.json.applied, 0, delivery);
      assert.equal(r.json.delivered, 1, delivery);
      const again = await sendWebhook(t, 'pull_request', { ...opened(30, 'x'), repository }, { delivery });
      assert.equal(again.json.duplicate, true, `${delivery} marked seen`);
    }
    assert.equal(map(t, 'gh:101'), before, 'a no-op writes nothing');
  } finally { t.restore(); }
});

test('a missing, garbled or unknown ack, a 4xx, or a thrown fetch counts as a failure (503, not seen); the redelivery then applies', async () => {
  const answers = {
    'no-ack': () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
    'garbled': () => new Response('<html>not json', { status: 200 }),
    'unknown-ack': () => new Response(JSON.stringify({ ok: true, ack: 'maybe' }), { status: 200 }),
    'applied-with-4xx': () => new Response(JSON.stringify({ ack: 'applied' }), { status: 400 }),
    'thrown': () => { throw new Error('network'); },
  };
  for (const [name, answer] of Object.entries(answers)) {
    const t = await setup();
    const err = captureErrors();
    try {
      const a = await alice(t);
      const ctl = fakeAnswer(t, 'gh:101', answer);
      const r1 = await sendWebhook(t, 'pull_request', opened(8, name), { delivery: 'ack-' + name });
      assert.equal(r1.status, 503, `${name}: ${JSON.stringify(r1.json)}`);
      assert.equal(r1.json.failed, 1, name);
      assert.equal(r1.json.delivered, 0, name);
      ctl.on = false;
      const r2 = await sendWebhook(t, 'pull_request', opened(8, name), { delivery: 'ack-' + name });
      assert.equal(r2.status, 200, name);
      assert.equal(r2.json.applied, 1, name);
      assert.equal(await inboxHas(a, 8, name), true, name);
    } finally { err.restore(); t.restore(); }
  }
});

test('installation.deleted with a partial failure keeps the index mapping until every workspace succeeded', async () => {
  const t = await setup();
  const err = captureErrors();
  try {
    const { a, b } = await aliceAndBob(t);
    assert.deepEqual(indexInst(t, 9001), ['gh:101', 'gh:202']);
    const ctl = failPersist(t, 'gh:202');
    const del = { action: 'deleted', installation: { id: 9001, account: { login: 'alice' } } };
    const r1 = await sendWebhook(t, 'installation', del, { delivery: 'del-multi' });
    assert.equal(r1.status, 503);
    assert.equal(r1.json.failed, 1);
    assert.equal(r1.json.delivered, 1);
    assert.deepEqual(indexInst(t, 9001), ['gh:101', 'gh:202'], 'mapping kept');
    assert.equal((await a.json('/api/repos')).json.repos[0].status, 'revoked');
    ctl.on = false;
    assert.equal((await b.json('/api/repos')).json.repos[0].status, 'active', 'B not half-revoked');
    const r2 = await sendWebhook(t, 'installation', del, { delivery: 'del-multi' });
    assert.equal(r2.status, 200, JSON.stringify(r2.json));
    assert.equal(r2.json.applied, 1);
    assert.equal(r2.json.duplicates, 1);
    assert.equal((await b.json('/api/repos')).json.repos[0].status, 'revoked');
    assert.equal(indexInst(t, 9001), undefined, 'mapping removed once all succeeded');
    const r3 = await sendWebhook(t, 'installation', del, { delivery: 'del-multi' });
    assert.equal(r3.json.duplicate, true);
  } finally { err.restore(); t.restore(); }
});
