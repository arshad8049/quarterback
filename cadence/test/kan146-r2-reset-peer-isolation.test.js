// KAN-146 senior 11590, R2: the live staging reset may be deferred if exact-candidate automated evidence shows
// (a) no residual runner records after POST /api/workspace/reset, (b) no 503, and (c) an unaffected peer workspace.
// (a) and (b) for one workspace are already in test/runner-cleanup.test.js; this file adds the two-workspace view:
// two signed-in workspaces (alice gh:101, bob gh:202) on one Durable Object namespace, each with a connected App repo,
// an approved request, a linked PR, a review and planted runner records. Alice resets. Every other Durable Object
// (bob's workspace and any shared object such as the installation index) must be byte-identical afterwards, and bob
// must still read his data. Fakes only (ghfakes, in-memory storage): no network, GitHub, model, VM or secrets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './ghfakes.js';
import { newRunId, newDispatch, LIMITS } from '../worker/runner/attest.js';
import { RUNNER_PREFIX, runnerKeys } from '../worker/runner/store.js';

const ALICE = 'gh:101';
const BOB = 'gh:202';
const S0 = Math.floor(Date.now() / 1000);
const dispatchOf = () => newDispatch({
  runId: newRunId(), requestDigest: 'sha256:' + 'a'.repeat(64), repo: 'x/y', pr: 1, baseSha: 'b'.repeat(40), headSha: 'c'.repeat(40),
  patchSha256: 'sha256:' + 'd'.repeat(64), controllerId: 'ctl_fake', plan: [{ id: 'p1', criterion_id: 'C1' }], now: S0, ttlSec: LIMITS.dispatchTtlSec,
});
function plantRunner(map, n) {
  for (let i = 0; i < n; i++) {
    const d = dispatchOf(); map.set(runnerKeys.dispatch(d.run_id), d);
    const c = dispatchOf(); map.set(runnerKeys.consumed(c.run_id), { run_id: c.run_id, disposition: 'accepted', code: null, fields: [], at: S0, retain_until: c.expires_at + LIMITS.skewSec });
  }
}
const runnerKeysIn = map => [...map.keys()].filter(k => k.startsWith(RUNNER_PREFIX));
// A deep, order-stable snapshot of one Durable Object's storage and alarm.
const snap = ctx => JSON.stringify({ alarm: ctx.alarm, entries: [...ctx.map].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)) });

async function seedUser(t, code, installation_id, repo_id, owner, repo) {
  const j = t.jar();
  await t.signIn(j, code);
  const r = await j.json('/api/github/repos', { method: 'POST', body: { installation_id, repo_id } });
  assert.equal(r.status, 201, `${owner}: App repo connected`);
  const q = (await j.json('/api/requests', { method: 'POST', body: { title: `${owner} request`, description: '', criteria: ['works'], repo_id: r.json.repo.id } })).json.request;
  assert.equal((await j.json(`/api/requests/${q.id}/approve`, { method: 'POST', body: { version: 1 } })).status, 200);
  const link = await j.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: `https://github.com/${owner}/${repo}/pull/7` } });
  assert.equal(link.status, 201, `${owner}: PR linked`);
  const rv = await j.json('/api/reviews', { method: 'POST', body: { request_id: q.id, link_id: link.json.link.id } });
  assert.ok(rv.status === 201 || rv.status === 200, `${owner}: review created`);
  return { j, q, review: rv.json.review };
}

async function twoWorkspaces() {
  const t = await setup();
  const { pull } = await import('./ghfakes.js');
  t.world.pulls['bob/tool'] = [pull(7, { html_url: 'https://github.com/bob/tool/pull/7', user: { login: 'bob' } })];
  const alice = await seedUser(t, 'code-alice', 9001, 11, 'alice', 'app');
  const bob = await seedUser(t, 'code-bob', 9002, 21, 'bob', 'tool');
  plantRunner(t.ns.ctx(ALICE).map, 70); // 140 runner keys: more than one 128-key delete chunk
  plantRunner(t.ns.ctx(BOB).map, 70);
  return { t, alice, bob };
}

test('R2 (a)(b)(c): a reset clears the resetting workspace, with no 503, and leaves every other Durable Object byte-identical', async () => {
  const { t, alice, bob } = await twoWorkspaces();
  try {
    assert.ok(t.ns.ctx(ALICE).map.size > 0 && t.ns.ctx(BOB).map.size > 0);
    assert.equal(runnerKeysIn(t.ns.ctx(ALICE).map).length, 140);
    assert.equal(runnerKeysIn(t.ns.ctx(BOB).map).length, 140);
    const others = [...t.ns.objects.keys()].filter(n => n !== ALICE);
    assert.ok(others.includes(BOB), 'the peer workspace exists as its own Durable Object');
    const before = Object.fromEntries(others.map(n => [n, snap(t.ns.ctx(n))]));
    const bobReviewsBefore = (await bob.j.json('/api/reviews')).json.reviews.map(r => r.id);
    const bobBefore = snap(t.ns.ctx(BOB)); // the GET above may persist caches; compare against the state after it

    const r = await alice.j.json('/api/workspace/reset', { method: 'POST', body: {} });
    assert.equal(r.status, 200, '(b) reset answers 200, not 503');
    assert.deepEqual(r.json, { ok: true });

    // (a) the resetting workspace: no runner records, no requests or reviews, nothing revived after a restart
    assert.deepEqual(runnerKeysIn(t.ns.ctx(ALICE).map), [], '(a) no residual runner records');
    t.ns.restart(ALICE);
    assert.equal((await alice.j.json('/api/reviews')).json.reviews.length, 0);
    assert.equal((await alice.j.json('/api/requests')).json.requests.length, 0);
    assert.deepEqual(runnerKeysIn(t.ns.ctx(ALICE).map), [], '(a) still none after reload');

    // (c) every other Durable Object, including the peer workspace, is byte-identical
    assert.equal(snap(t.ns.ctx(BOB)), bobBefore, '(c) peer workspace storage and alarm unchanged by the reset');
    for (const n of others.filter(x => x !== BOB)) assert.equal(snap(t.ns.ctx(n)), before[n], `(c) shared object ${n} unchanged`);
    assert.equal(runnerKeysIn(t.ns.ctx(BOB).map).length, 140, '(c) peer runner records untouched');
    t.ns.restart(BOB);
    const after = await bob.j.json('/api/reviews');
    assert.equal(after.status, 200);
    assert.deepEqual(after.json.reviews.map(x => x.id), bobReviewsBefore, '(c) peer still reads its reviews');
    assert.equal((await bob.j.json(`/api/requests/${bob.q.id}`)).status, 200, '(c) peer still reads its request');
  } finally { t.restore(); }
});

test('R2 (b)(c): a reset concurrent with peer activity: no 503 on either side, and the peer keeps its writes', async () => {
  const { t, alice, bob } = await twoWorkspaces();
  try {
    const [reset, peerWrite, peerRead] = await Promise.all([
      alice.j.json('/api/workspace/reset', { method: 'POST', body: {} }),
      bob.j.json('/api/requests', { method: 'POST', body: { title: 'bob second', description: '', criteria: ['still works'] } }),
      bob.j.json('/api/reviews'),
    ]);
    assert.equal(reset.status, 200, '(b) reset 200');
    assert.ok(peerWrite.status === 201 || peerWrite.status === 200, `(b) peer write ok (${peerWrite.status})`);
    assert.equal(peerRead.status, 200, '(b) peer read ok');
    for (const s of [reset.status, peerWrite.status, peerRead.status]) assert.notEqual(s, 503);
    assert.deepEqual(runnerKeysIn(t.ns.ctx(ALICE).map), [], '(a) no residual runner records');
    assert.equal(runnerKeysIn(t.ns.ctx(BOB).map).length, 140, '(c) peer runner records untouched');
    t.ns.restart(BOB);
    const titles = (await bob.j.json('/api/requests')).json.requests.map(q => q.title).sort();
    assert.deepEqual(titles, ['bob request', 'bob second'], '(c) peer keeps both its requests');
  } finally { t.restore(); }
});
