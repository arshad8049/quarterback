// KAN-139 senior 11350 item 1: POST /api/reviews is idempotent for the same current review, and AI admission is atomic
// across duplicate review ids. Fakes only: scripted provider, in-memory ledgers, fake GitHub. No network, no model.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { harness, approvedLinked, fakeGitHub, ghPull, PR_URL, GH_DIFF, HEAD, BASE, REQ } from './helpers.js';
import { aiDeps, GH_USER, reply, failWith, fakeProvider } from './ai-helpers.js';
import { countingStorage } from './storefake.js';
import { WorkspaceStore } from '../worker/store.js';
import { route } from '../worker/domain.js';
import { safeCode } from '../worker/log.js';

const HEAD_B = 'c'.repeat(40);
const BASE_2 = 'd'.repeat(40);
const ans = () => ({
  criteria: [
    { criterion_id: 'C1', status: 'cannot-tell', finding: 'Not shown.', confidence: 'low', citations: [] },
    { criterion_id: 'C2', status: 'cannot-tell', finding: 'Not shown either.', confidence: 'low', citations: [] },
  ],
  unrequested_changes: [], prior_findings: [],
});
const DIFF_2 = GH_DIFF.replace('+module.exports = { x };', '+module.exports = { x, y: 2 };');

// A GitHub fake whose PR head/base/diff can be changed between calls (and optionally delayed so calls interleave).
function movableGh({ delay = 0 } = {}) {
  const s = { head: HEAD, base: BASE, diff: GH_DIFF, status: 200 };
  const wait = () => (delay ? new Promise(r => setTimeout(r, delay)) : null);
  const gh = fakeGitHub({
    'https://api.github.com/repos/octo/demo/pulls/7|json': () => ({ status: s.status, body: s.status === 200 ? ghPull({ head: { sha: s.head }, base: { sha: s.base } }) : { message: 'Not Found' } }),
    'https://api.github.com/repos/octo/demo/pulls/7|diff': () => ({ status: s.status, body: s.status === 200 ? s.diff : 'Not Found' }),
  });
  const slow = async (url, accept) => { await wait(); return gh(url, accept); };
  slow.calls = gh.calls;
  return { s, gh: delay ? slow : gh };
}
function setup({ steps = [], delay = 0, env } = {}) {
  const { s, gh } = movableGh({ delay });
  const ai = aiDeps({ steps, ...(env ? { env } : {}) });
  const h = harness({ user: GH_USER, ai, fetchGitHub: gh });
  return { h, ai, s };
}
const post = (h, id, linkId) => h.call('POST', '/api/reviews', { request_id: id, link_id: linkId });
const committed = h => (h.state.usage?.runs || []).filter(r => r.status === 'committed');
const reserved = h => (h.state.usage?.runs || []).filter(r => !r.kind);
async function globalCharged(ai, h) { return (await ai.ledger.status({ at: h.deps.now() })).today_usd; }
// Simulates a duplicate created before this fix: same request/version/link/head/diff, another id.
function legacyDuplicate(h, r, idSuffix = 'legacydupaaa') {
  const dup = structuredClone(r);
  dup.id = 'rev_' + idSuffix;
  dup.created_at = new Date(Date.parse(r.created_at) + 500).toISOString();
  h.state.reviews.unshift(dup);
  h.state.diffs[dup.id] = h.state.diffs[r.id];
  return dup;
}

// ---------------------------------------------------------------- POST /api/reviews idempotency
test('KAN-139 11350: repeat POST /api/reviews returns 200 with the canonical review (201 only on creation); decisions and notes are preserved', async () => {
  const { h } = setup();
  const { id, linkId } = await approvedLinked(h);
  const a = await post(h, id, linkId);
  assert.equal(a.status, 201);
  assert.equal(a.json.created, true);
  await h.call('PUT', `/api/reviews/${a.json.review.id}/items/C1`, { state: 'supported', note: 'checked the export by hand' });
  const b = await post(h, id, linkId);
  assert.equal(b.status, 200, JSON.stringify(b.json));
  assert.equal(b.json.created, false);
  assert.equal(b.json.review.id, a.json.review.id, 'the canonical review is returned');
  assert.deepEqual(b.json.review.items.find(i => i.criterion_id === 'C1').human.state, 'supported');
  assert.equal(b.json.review.items.find(i => i.criterion_id === 'C1').human.note, 'checked the export by hand');
  assert.equal(h.state.reviews.length, 1, 'no second review record');
  assert.equal(h.state.events.filter(e => e.type === 'review.created').length, 1);
});

test('KAN-139 11350: concurrent POST /api/reviews for the same link converge on one review (one 201, one 200)', async () => {
  const { h } = setup({ delay: 3 });
  const { id, linkId } = await approvedLinked(h);
  const [a, b] = await Promise.all([post(h, id, linkId), post(h, id, linkId)]);
  assert.deepEqual([a.status, b.status].sort(), [200, 201]);
  assert.equal(a.json.review.id, b.json.review.id);
  assert.equal(h.state.reviews.length, 1);
});

test('KAN-139 11350: the repeat revalidates freshness (moved head -> 409 head_moved, canonical marked stale, never returned as current)', async () => {
  const { h, s } = setup();
  const { id, linkId } = await approvedLinked(h);
  const a = await post(h, id, linkId);
  s.head = HEAD_B;
  const b = await post(h, id, linkId);
  assert.equal(b.status, 409);
  assert.equal(b.json.error.code, 'head_moved');
  assert.equal(h.state.reviews.find(r => r.id === a.json.review.id).stale, true);
});

test('KAN-139 11350: the repeat revalidates access (PR no longer readable -> error, not the cached review)', async () => {
  const { h, s } = setup();
  const { id, linkId } = await approvedLinked(h);
  await post(h, id, linkId);
  s.status = 404;
  const b = await post(h, id, linkId);
  assert.equal(b.status, 404);
  assert.equal(b.json.review, undefined);
});

test('KAN-139 11350: a changed diff or base at the same head creates a new review and marks the old one stale (kept, never silently reused)', async () => {
  const { h, s } = setup();
  const { id, linkId } = await approvedLinked(h);
  const a = (await post(h, id, linkId)).json.review;
  s.diff = DIFF_2; s.base = BASE_2;
  const b = await post(h, id, linkId);
  assert.equal(b.status, 201, JSON.stringify(b.json));
  assert.notEqual(b.json.review.id, a.id);
  assert.notEqual(b.json.review.diff_sha256, a.diff_sha256);
  const old = h.state.reviews.find(r => r.id === a.id);
  assert.ok(old, 'the historical record is preserved');
  assert.equal(old.stale, true);
  assert.match(old.stale_reason, /diff changed/i);
  const c = await post(h, id, linkId);
  assert.equal(c.status, 200);
  assert.equal(c.json.review.id, b.json.review.id);
});

test('KAN-139 11350: distinct workspaces, PRs and versions are distinct identities (201 each)', async () => {
  // workspaces
  const w1 = setup(); const w2 = setup();
  const l1 = await approvedLinked(w1.h); const l2 = await approvedLinked(w2.h);
  assert.equal((await post(w1.h, l1.id, l1.linkId)).status, 201);
  assert.equal((await post(w2.h, l2.id, l2.linkId)).status, 201);
  // PRs
  const URL8 = 'https://github.com/octo/demo/pull/8';
  const gh = fakeGitHub({
    'https://api.github.com/repos/octo/demo/pulls/8|json': () => ({ status: 200, body: ghPull({ number: 8, html_url: URL8, head: { sha: HEAD_B } }) }),
    'https://api.github.com/repos/octo/demo/pulls/8|diff': () => ({ status: 200, body: GH_DIFF }),
  });
  const h = harness({ user: GH_USER, ai: aiDeps(), fetchGitHub: gh });
  const { id, linkId } = await approvedLinked(h);
  const l8 = (await h.call('POST', `/api/requests/${id}/links`, { pr_url: URL8 })).json.link;
  assert.equal((await post(h, id, linkId)).status, 201);
  assert.equal((await post(h, id, l8.id)).status, 201);
  assert.equal(h.state.reviews.length, 2);
  // versions
  await h.call('POST', `/api/requests/${id}/versions`, { description: 'v2', criteria: REQ.criteria.concat('A third thing.'), exclusions: [] });
  await h.call('POST', `/api/requests/${id}/approve`, { version: 2 });
  const lv2 = (await h.call('POST', `/api/requests/${id}/links`, { pr_url: PR_URL })).json.link;
  assert.equal(lv2.version, 2);
  const v2 = await post(h, id, lv2.id);
  assert.equal(v2.status, 201);
  assert.equal(v2.json.review.version, 2);
});

test('KAN-139 11350: new head -> new review; return to the old head never reuses the stale review of that head', async () => {
  const { h, s } = setup();
  const { id, linkId } = await approvedLinked(h);
  const r1 = (await post(h, id, linkId)).json.review;
  s.head = HEAD_B;
  const l2 = (await h.call('POST', `/api/requests/${id}/links`, { pr_url: PR_URL })).json.link;
  const r2 = await post(h, id, l2.id);
  assert.equal(r2.status, 201);
  s.head = HEAD;
  const l1again = (await h.call('POST', `/api/requests/${id}/links`, { pr_url: PR_URL })).json.link;
  const r3 = await post(h, id, l1again.id);
  assert.equal(r3.status, 201, 'the old head review is stale: a fresh review is created');
  assert.notEqual(r3.json.review.id, r1.id);
  assert.equal(r3.json.review.stale, false);
  assert.equal(h.state.reviews.find(r => r.id === r1.id).stale, true, 'the old record is kept as it was');
  assert.equal((await post(h, id, l1again.id)).json.review.id, r3.json.review.id);
});

test('KAN-139 11350: equivalent links (same PR, head, base and version via a re-review chain) converge on one review', async () => {
  const { h, s } = setup();
  const { id, linkId } = await approvedLinked(h);
  await post(h, id, linkId);
  s.head = HEAD_B;
  assert.equal((await h.call('POST', `/api/requests/${id}/links/${linkId}/rereview`)).status, 201);
  s.head = HEAD;
  const back = await h.call('POST', `/api/requests/${id}/links/${linkId}/rereview`);
  assert.equal(back.status, 201);
  const r3 = back.json.review;
  assert.notEqual(back.json.link.id, linkId, 'a new link of the same head');
  const viaOld = await post(h, id, linkId);
  assert.equal(viaOld.status, 200, JSON.stringify(viaOld.json));
  assert.equal(viaOld.json.review.id, r3.id);
  const viaNew = await post(h, id, back.json.link.id);
  assert.equal(viaNew.status, 200);
  assert.equal(viaNew.json.review.id, r3.id);
});

test('KAN-139 11350: after a reload from storage the repeat still returns the canonical review and the AI result is reused', async () => {
  const { h, ai } = setup({ steps: [reply(ans())] });
  const { id, linkId } = await approvedLinked(h);
  const a = (await post(h, id, linkId)).json.review;
  assert.equal((await h.call('POST', `/api/reviews/${a.id}/ai`)).status, 200);
  const storage = countingStorage();
  await new WorkspaceStore(storage).persist(h.state);
  const store2 = new WorkspaceStore(storage);
  const loaded = await store2.load('ws_test', '2026-12-23T09:00:00.000Z');
  const call = (method, path, body) => route(loaded, { method, path, body }, h.deps);
  const b = await call('POST', '/api/reviews', { request_id: id, link_id: linkId });
  assert.equal(b.status, 200);
  assert.equal(b.json.review.id, a.id);
  const again = await call('POST', `/api/reviews/${a.id}/ai`);
  assert.equal(again.status, 200);
  assert.equal(again.json.review.ai.status, 'done');
  assert.equal(ai.provider.calls.length, 1, 'no second provider run after reload');
});

// ---------------------------------------------------------------- AI admission
test('KAN-139 11350: AI on a completed canonical review returns the existing result: one provider run, one ledger charge (no implicit paid rerun)', async () => {
  const { h, ai } = setup({ steps: [reply(ans()), reply(ans())] });
  const { id, linkId } = await approvedLinked(h);
  const a = (await post(h, id, linkId)).json.review;
  const first = await h.call('POST', `/api/reviews/${a.id}/ai`);
  assert.equal(first.status, 200);
  const charged = await globalCharged(ai, h);
  const again = await h.call('POST', `/api/reviews/${a.id}/ai`);
  assert.equal(again.status, 200);
  assert.equal(again.json.review.id, a.id);
  assert.equal(again.json.review.ai.run_id, first.json.review.ai.run_id, 'same run');
  assert.equal(again.json.ai_reused, true);
  assert.equal(ai.provider.calls.length, 1);
  assert.equal(committed(h).length, 1, 'one user-ledger charge');
  assert.equal(reserved(h).length, 1, 'no second reservation');
  assert.equal(await globalCharged(ai, h), charged, 'one global-ledger charge');
});

test('KAN-139 11350: concurrent AI calls on one review admit exactly one (the other: 409 ai_running with the canonical id) before any reservation', async () => {
  let release;
  const gate = new Promise(r => { release = r; });
  const { h, ai } = setup({ steps: [async () => { await gate; return reply(ans()); }, reply(ans())] });
  const { id, linkId } = await approvedLinked(h);
  const a = (await post(h, id, linkId)).json.review;
  const p1 = h.call('POST', `/api/reviews/${a.id}/ai`);
  const p2 = h.call('POST', `/api/reviews/${a.id}/ai`);
  const second = await Promise.race([p2, new Promise(r => setTimeout(() => r(null), 50))]);
  release();
  const first = await p1;
  const other = second || await p2;
  assert.equal(first.status, 200);
  assert.equal(other.status, 409, JSON.stringify(other.json));
  assert.equal(other.json.error.code, 'ai_running');
  assert.equal(other.json.error.canonical_review_id, a.id);
  assert.equal(ai.provider.calls.length, 1);
  assert.equal(reserved(h).length, 1, 'the refused call reserved nothing');
  assert.equal(committed(h).length, 1);
});

test('KAN-139 11350: legacy duplicates - concurrent AI on two duplicate ids admits one run; the other gets 409 with the canonical id; one ledger charge', async () => {
  let release;
  const gate = new Promise(r => { release = r; });
  const { h, ai } = setup({ steps: [async () => { await gate; return reply(ans()); }, reply(ans())] });
  const { id, linkId } = await approvedLinked(h);
  const a = (await post(h, id, linkId)).json.review;
  const dup = legacyDuplicate(h, h.state.reviews.find(r => r.id === a.id));
  const p1 = h.call('POST', `/api/reviews/${dup.id}/ai`);
  const p2 = h.call('POST', `/api/reviews/${a.id}/ai`);
  const early = await Promise.race([Promise.all([p1, p2]), new Promise(r => setTimeout(() => r(null), 50))]);
  release();
  const [r1, r2] = early || await Promise.all([p1, p2]);
  const ok = [r1, r2].filter(r => r.status === 200);
  const refused = [r1, r2].filter(r => r.status === 409);
  assert.equal(ok.length, 1, JSON.stringify([r1.json, r2.json]));
  assert.equal(refused.length, 1);
  assert.ok(['duplicate_review', 'ai_running'].includes(refused[0].json.error.code));
  assert.equal(refused[0].json.error.canonical_review_id, a.id, 'the oldest review is canonical');
  assert.equal(ai.provider.calls.length, 1);
  assert.equal(reserved(h).length, 1);
  assert.equal(committed(h).length, 1);
  assert.ok(h.state.reviews.some(r => r.id === dup.id) && h.state.reviews.some(r => r.id === a.id), 'both historical records kept');
});

test('KAN-139 11350: legacy duplicates - AI on the duplicate before any run is refused 409 duplicate_review naming the canonical id; nothing reserved', async () => {
  const { h, ai } = setup({ steps: [reply(ans())] });
  const { id, linkId } = await approvedLinked(h);
  const a = (await post(h, id, linkId)).json.review;
  const dup = legacyDuplicate(h, h.state.reviews.find(r => r.id === a.id));
  const r = await h.call('POST', `/api/reviews/${dup.id}/ai`);
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, 'duplicate_review');
  assert.equal(r.json.error.canonical_review_id, a.id);
  assert.equal(ai.provider.calls.length, 0);
  assert.equal(reserved(h).length, 0);
  assert.equal(safeCode('duplicate_review'), 'duplicate_review', 'the 409 code is allowlisted');
  assert.equal(safeCode('ai_running'), 'ai_running');
});

test('KAN-139 11350: legacy duplicates - once the canonical run is done, AI on the duplicate returns the canonical result (no second run) and POST /api/reviews returns the canonical review', async () => {
  const { h, ai } = setup({ steps: [reply(ans()), reply(ans())] });
  const { id, linkId } = await approvedLinked(h);
  const a = (await post(h, id, linkId)).json.review;
  const dup = legacyDuplicate(h, h.state.reviews.find(r => r.id === a.id));
  assert.equal((await h.call('POST', `/api/reviews/${a.id}/ai`)).status, 200);
  const viaDup = await h.call('POST', `/api/reviews/${dup.id}/ai`);
  assert.equal(viaDup.status, 200, JSON.stringify(viaDup.json));
  assert.equal(viaDup.json.review.id, a.id);
  assert.equal(viaDup.json.ai_reused, true);
  assert.equal(viaDup.json.canonical_review_id, a.id);
  assert.equal(ai.provider.calls.length, 1);
  assert.equal(committed(h).length, 1);
  const repeat = await post(h, id, linkId);
  assert.equal(repeat.status, 200);
  assert.equal(repeat.json.review.id, a.id);
});

test('KAN-139 11350: legacy duplicate that already holds the AI run is canonical (no second paid run on the older id)', async () => {
  const { h, ai } = setup({ steps: [reply(ans()), reply(ans())] });
  const { id, linkId } = await approvedLinked(h);
  const a = (await post(h, id, linkId)).json.review;
  const dup = legacyDuplicate(h, h.state.reviews.find(r => r.id === a.id));
  const dupRec = h.state.reviews.find(r => r.id === dup.id);
  dupRec.ai = { status: 'done', run_id: 'run_legacyaaaaaa', model: 'm', at: dupRec.created_at, attempts: 1, advisory: true, usage: { input_tokens: 1, output_tokens: 1, cost_usd: 0, estimated: false } };
  dupRec.ai_status = 'done';
  const r = await h.call('POST', `/api/reviews/${a.id}/ai`);
  assert.equal(r.status, 200);
  assert.equal(r.json.review.id, dup.id);
  assert.equal(r.json.ai_reused, true);
  assert.equal(ai.provider.calls.length, 0);
});

test('KAN-139 11350: a failed attempt can be retried explicitly under the existing gates; retries are bounded (409 ai_retry_limit)', async () => {
  const bad = () => failWith('bad_request', 400);
  const { h, ai } = setup({ steps: [bad(), bad(), bad(), reply(ans())] });
  const { id, linkId } = await approvedLinked(h);
  const a = (await post(h, id, linkId)).json.review;
  for (let i = 0; i < 3; i++) assert.equal((await h.call('POST', `/api/reviews/${a.id}/ai`)).status, 502, 'attempt ' + (i + 1));
  assert.equal(ai.provider.calls.length, 3);
  const r = await h.call('POST', `/api/reviews/${a.id}/ai`);
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, 'ai_retry_limit');
  assert.equal(ai.provider.calls.length, 3, 'no provider call past the bound');
  assert.equal(safeCode('ai_retry_limit'), 'ai_retry_limit');
});

test('KAN-139 11350: one failed attempt then an explicit retry succeeds; a further call reuses that result', async () => {
  const { h, ai } = setup({ steps: [failWith('bad_request', 400), reply(ans()), reply(ans())] });
  const { id, linkId } = await approvedLinked(h);
  const a = (await post(h, id, linkId)).json.review;
  assert.equal((await h.call('POST', `/api/reviews/${a.id}/ai`)).status, 502);
  const ok = await h.call('POST', `/api/reviews/${a.id}/ai`);
  assert.equal(ok.status, 200);
  assert.equal(ok.json.review.ai.status, 'done');
  const again = await h.call('POST', `/api/reviews/${a.id}/ai`);
  assert.equal(again.json.ai_reused, true);
  assert.equal(ai.provider.calls.length, 2);
});

test('KAN-139 11350: a new head is a new identity: its AI run is admitted (one run per head)', async () => {
  const { h, ai, s } = setup({ steps: [reply(ans()), reply(ans())] });
  const { id, linkId } = await approvedLinked(h);
  const a = (await post(h, id, linkId)).json.review;
  assert.equal((await h.call('POST', `/api/reviews/${a.id}/ai`)).status, 200);
  s.head = HEAD_B;
  const rr = await h.call('POST', `/api/requests/${id}/links/${linkId}/rereview`);
  assert.equal(rr.status, 201);
  const b = await h.call('POST', `/api/reviews/${rr.json.review.id}/ai`);
  assert.equal(b.status, 200, JSON.stringify(b.json));
  assert.equal(b.json.ai_reused, undefined);
  assert.equal(ai.provider.calls.length, 2);
});

test('KAN-139 11350: distinct workspaces each run their own AI review (identity is scoped by workspace)', async () => {
  const w1 = setup({ steps: [reply(ans())] }); const w2 = setup({ steps: [reply(ans())] });
  for (const w of [w1, w2]) {
    const { id, linkId } = await approvedLinked(w.h);
    const r = (await post(w.h, id, linkId)).json.review;
    assert.equal((await w.h.call('POST', `/api/reviews/${r.id}/ai`)).status, 200);
    assert.equal(w.ai.provider.calls.length, 1);
  }
});

// ---------------------------------------------------------------- KAN-139 senior 11363: canonical selection
// Senior reproduction: an older review whose AI run is "running" but expired (started 2020-01-01) plus an equivalent
// newer duplicate whose run is done. A valid completed result is canonical across the whole current identity group;
// an expired running record never is; a fresh running record still excludes a new run. Creation and AI admission share
// the same selection. Fakes only (scripted provider that would be charged if called, in-memory ledgers, fake GitHub).
const EXPIRED_AT = '2020-01-01T00:00:00.000Z';
const doneAi = (at) => ({ status: 'done', run_id: 'run_legacydoneaa', model: 'm', at, attempts: 1, advisory: true, usage: { input_tokens: 1, output_tokens: 1, cost_usd: 0, estimated: false } });
async function seniorGroup(order, { runningAt = EXPIRED_AT } = {}) {
  const { h, ai } = setup({ steps: [reply(ans()), reply(ans())] });
  const { id, linkId } = await approvedLinked(h);
  const a = (await post(h, id, linkId)).json.review;
  const older = h.state.reviews.find(r => r.id === a.id);
  const newer = legacyDuplicate(h, older);
  const [runRec, doneRec] = order === 'older-running' ? [older, newer] : [newer, older];
  runRec.ai = { status: 'running', run_id: 'run_legacyrunaaa', started_at: runningAt };
  runRec.ai_status = 'running';
  runRec.ai_runs = 1;
  if (doneRec) {
    doneRec.ai = doneAi(doneRec.created_at);
    doneRec.ai_status = 'done';
    doneRec.ai_runs = 1;
  }
  const snapshot = structuredClone(h.state.reviews.map(r => ({ id: r.id, ai: r.ai, ai_status: r.ai_status, ai_runs: r.ai_runs, stale: r.stale })));
  return { h, ai, id, linkId, older, newer, runRec, doneRec, snapshot };
}
const historyOf = h => h.state.reviews.map(r => ({ id: r.id, ai: r.ai, ai_status: r.ai_status, ai_runs: r.ai_runs, stale: r.stale }));
function assertReused(res, g, label) {
  assert.equal(res.status, 200, label + ' ' + JSON.stringify(res.json));
  assert.equal(res.json.ai_reused, true, label + ': reuse marker');
  assert.equal(res.json.review.id, g.doneRec.id, label + ': the completed record is returned');
  assert.equal(res.json.canonical_review_id, g.doneRec.id, label);
  assert.equal(res.json.review.ai.status, 'done', label);
  assert.equal(res.json.review.ai.run_id, 'run_legacydoneaa', label + ': the existing completed result');
}

for (const order of ['older-running', 'older-done']) {
  for (const which of ['older', 'newer']) {
    test(`KAN-139 11363: ${order} (expired running + equivalent done): POST AI on the ${which} id returns the canonical completed result; zero reservations, zero provider calls, history preserved`, async () => {
      const g = await seniorGroup(order);
      const res = await g.h.call('POST', `/api/reviews/${g[which].id}/ai`);
      assertReused(res, g, `${order}/${which}`);
      assert.equal(g.ai.provider.calls.length, 0, 'no provider call');
      assert.equal(reserved(g.h).length, 0, 'no reservation');
      assert.equal(committed(g.h).length, 0, 'no charge');
      assert.deepEqual(historyOf(g.h), g.snapshot, 'no record deleted or rewritten');
    });
  }

  test(`KAN-139 11363: ${order}: creation (POST /api/reviews) and AI admission choose the same canonical completed record`, async () => {
    const g = await seniorGroup(order);
    const c = await post(g.h, g.id, g.linkId);
    assert.equal(c.status, 200, JSON.stringify(c.json));
    assert.equal(c.json.created, false);
    assert.equal(c.json.review.id, g.doneRec.id, 'creation returns the completed record');
    const a = await g.h.call('POST', `/api/reviews/${g.runRec.id}/ai`);
    assert.equal(a.json.canonical_review_id, c.json.review.id, 'same selection');
    assert.equal(g.h.state.reviews.length, 2, 'no new review record');
    assert.equal(g.ai.provider.calls.length, 0);
    assert.deepEqual(historyOf(g.h), g.snapshot);
  });

  test(`KAN-139 11363: ${order}: after a reload from storage both ids still return the canonical completed result; zero reservations and provider calls`, async () => {
    const g = await seniorGroup(order);
    const storage = countingStorage();
    await new WorkspaceStore(storage).persist(g.h.state);
    const loaded = await new WorkspaceStore(storage).load('ws_test', '2026-12-23T09:00:00.000Z');
    const call = (method, path, body) => route(loaded, { method, path, body }, g.h.deps);
    for (const which of ['older', 'newer']) assertReused(await call('POST', `/api/reviews/${g[which].id}/ai`), g, `reload/${which}`);
    const c = await call('POST', '/api/reviews', { request_id: g.id, link_id: g.linkId });
    assert.equal(c.status, 200);
    assert.equal(c.json.review.id, g.doneRec.id);
    assert.equal(g.ai.provider.calls.length, 0);
    assert.equal((loaded.usage?.runs || []).filter(r => !r.kind).length, 0, 'no reservation after reload');
    assert.deepEqual(historyOf({ state: loaded }), g.snapshot, 'history preserved after reload');
  });
}

for (const order of ['older-running', 'newer-running']) {
  test(`KAN-139 11363: a FRESH running record (${order}) still excludes a new run on either id (409 ai_running, canonical id); creation returns it; nothing reserved`, async () => {
    const { h, ai } = setup({ steps: [reply(ans())] });
    const { id, linkId } = await approvedLinked(h);
    const a = (await post(h, id, linkId)).json.review;
    const older = h.state.reviews.find(r => r.id === a.id);
    const newer = legacyDuplicate(h, older);
    const runRec = order === 'older-running' ? older : newer;
    runRec.ai = { status: 'running', run_id: 'run_freshrunaaaa', started_at: h.deps.now() };
    runRec.ai_status = 'running';
    runRec.ai_runs = 1;
    for (const rec of [older, newer]) {
      const r = await h.call('POST', `/api/reviews/${rec.id}/ai`);
      assert.equal(r.status, 409, JSON.stringify(r.json));
      assert.equal(r.json.error.code, 'ai_running');
      assert.equal(r.json.error.canonical_review_id, runRec.id);
    }
    const c = await post(h, id, linkId);
    assert.equal(c.status, 200);
    assert.equal(c.json.review.id, runRec.id, 'creation selects the in-flight record');
    assert.equal(ai.provider.calls.length, 0);
    assert.equal(reserved(h).length, 0);
  });
}

test('KAN-139 11363: expired running alone (no completed result) is not in flight: the oldest record is canonical and an explicit run is admitted there', async () => {
  const g = await seniorGroup('older-running');
  g.doneRec.ai = null; g.doneRec.ai_status = 'disabled'; g.doneRec.ai_runs = 0;
  const dup = await g.h.call('POST', `/api/reviews/${g.newer.id}/ai`);
  assert.equal(dup.status, 409);
  assert.equal(dup.json.error.code, 'duplicate_review');
  assert.equal(dup.json.error.canonical_review_id, g.older.id);
  const run = await g.h.call('POST', `/api/reviews/${g.older.id}/ai`);
  assert.equal(run.status, 200, JSON.stringify(run.json));
  assert.equal(run.json.ai_reused, undefined);
  assert.equal(g.ai.provider.calls.length, 1);
});
