// KAN-140 senior ruling 11375 (correction of PR #114, on top of 11363/11365):
// 1. Reuse uses the same valid-completion predicate as selection (domain.js validDone: ai.status "done" WITH a run id).
//    A terminal "done" record without provenance (no run_id) is never reused: a valid completed sibling is preferred (either
//    id order, also after a reload); with no valid sibling POST AI reports the incomplete state (409 ai_incomplete) with an
//    explicit recovery (POST again with {"rerun_incomplete": true}, which goes through normal admission and caps), and makes
//    zero implicit provider calls and zero ledger reservations.
// 2. reconcileReassessment: a criterion prior is resolved only with evidence linked to that specific prior: a validated
//    (verified) current citation in the prior's own file. A citation of the same criterion in another file is not linked
//    (senior repro: prior C2 in a.js, C2 now cites only b.js:4 -> pending). The model output has no cross-file mapping
//    field, so a cross-file claim is not supported and stays pending. Uncertain and over-limit protections unchanged.
// 3. The mock's 502 ai_failed has the Worker's shape ({error:{code,message,reason,retryable}, review}) and the mock mirrors
//    ai_incomplete and its recovery.
// Fakes only: scripted provider, in-memory ledgers, fake GitHub, fake time, local mock server on 127.0.0.1. No network,
// no model, dummy values.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { harness, approvedLinked, fakeGitHub, ghPull, HEAD } from './helpers.js';
import { aiDeps, GH_USER, reply, fakeProvider, failWith } from './ai-helpers.js';
import { countingStorage } from './storefake.js';
import { WorkspaceStore } from '../worker/store.js';
import * as D from '../worker/domain.js';
const { route, canonicalOf } = D;
const validDone = x => { assert.equal(typeof D.validDone, 'function', 'domain.js exports the shared validDone predicate'); return D.validDone(x); };
import { safeCode } from '../worker/log.js';
import * as RR from '../worker/rereview.js';

const H2 = 'c'.repeat(40);
const CRIT = { title: 'Tax and shipping', description: 'Invoice totals.', criteria: ['Tax is rounded half-up to the cent.', 'Orders over $50 ship free; otherwise shipping is $5.99.'], exclusions: [] };
const FLOOR = 'export const tax = (c, p) => Math.floor(c * p / 100);';
const ROUND = 'export const tax = (c, p) => Math.round(c * p / 100);';
const SHIP_BAD = 'export const ship = (c) => (c >= 5000 ? 0 : 500);';
const SHIP_OK = 'export const ship = (c) => (c > 5000 ? 0 : 599);';
const fileDiff = (file, lines) => [
  `diff --git a/${file} b/${file}`, 'index 1111111..2222222 100644', `--- a/${file}`, `+++ b/${file}`,
  `@@ -1,1 +1,${1 + lines.length} @@`, ' // invoice', ...lines.map(l => '+' + l), '',
].join('\n');
const ans = () => ({
  criteria: [
    { criterion_id: 'C1', status: 'cannot-tell', finding: 'Not shown.', confidence: 'low', citations: [] },
    { criterion_id: 'C2', status: 'cannot-tell', finding: 'Not shown either.', confidence: 'low', citations: [] },
  ],
  unrequested_changes: [], prior_findings: [],
});
const stored = (h, id) => h.state.reviews.find(r => r.id === id);
const reserved = state => (state.usage?.runs || []).filter(r => !r.kind);
const NO_PROVENANCE = () => ({ status: 'done' }); // the senior's record: terminal, no run_id
const VALID_DONE = at => ({ status: 'done', run_id: 'run_validdoneaaa', model: 'm', at, attempts: 1, advisory: true, usage: { input_tokens: 1, output_tokens: 1, cost_usd: 0, estimated: false } });

function world({ steps = [] } = {}) {
  const s = { head: HEAD, diff: fileDiff('src/tax.js', [FLOOR, SHIP_BAD]) };
  const gh = fakeGitHub({
    'https://api.github.com/repos/octo/demo/pulls/7|json': () => ({ status: 200, body: ghPull({ head: { sha: s.head } }) }),
    'https://api.github.com/repos/octo/demo/pulls/7|diff': () => ({ status: 200, body: s.diff }),
  });
  const ai = aiDeps({ steps });
  // count every global-ledger reservation (the provider fake already records every call)
  const ledgerReserve = ai.ledger.reserve.bind(ai.ledger);
  ai.reserveCalls = 0;
  ai.ledger.reserve = (...a) => { ai.reserveCalls++; return ledgerReserve(...a); };
  const h = harness({ user: GH_USER, ai, fetchGitHub: gh });
  return { h, ai, s };
}
function duplicateOf(h, r, idSuffix) {
  const dup = structuredClone(r);
  dup.id = 'rev_' + idSuffix;
  dup.created_at = new Date(Date.parse(r.created_at) + 500).toISOString();
  h.state.reviews.unshift(dup);
  h.state.diffs[dup.id] = h.state.diffs[r.id];
  return dup;
}
async function onlyIncomplete(steps = []) {
  const w = world({ steps });
  const { id, linkId } = await approvedLinked(w.h, CRIT);
  const a = (await w.h.call('POST', '/api/reviews', { request_id: id, link_id: linkId })).json.review;
  const rec = stored(w.h, a.id);
  rec.ai = NO_PROVENANCE();
  rec.ai_status = 'done';
  return { ...w, id, linkId, rec };
}
function assertIncomplete(res, canonicalId, label) {
  assert.equal(res.status, 409, `${label}: ${JSON.stringify(res.json)}`);
  assert.equal(res.json.error.code, 'ai_incomplete', label);
  assert.equal(res.json.ai_reused, undefined, `${label}: never reported as reused`);
  assert.equal(res.json.error.canonical_review_id, canonicalId, label);
  assert.match(res.json.error.message, /rerun_incomplete/, `${label}: the message names the explicit recovery`);
  assert.match(res.json.error.message, /no model was called/i, label);
}

// ---------------------------------------------------------------- 1. reuse = selection predicate

test('KAN-140 11375 1: senior repro — the only review holds ai {status:"done"} without run_id: POST AI is 409 ai_incomplete (not ai_reused), zero provider calls, zero reservations, record untouched', async () => {
  const g = await onlyIncomplete();
  const before = structuredClone(g.rec);
  const res = await g.h.call('POST', `/api/reviews/${g.rec.id}/ai`);
  assertIncomplete(res, g.rec.id, 'only record');
  assert.equal(g.ai.provider.calls.length, 0, 'zero provider calls');
  assert.equal(g.ai.reserveCalls, 0, 'zero global ledger reservations');
  assert.equal(reserved(g.h.state).length, 0, 'zero user ledger reservations');
  assert.deepEqual(stored(g.h, g.rec.id), before, 'the stored record is not rewritten');
  assert.equal(safeCode('ai_incomplete'), 'ai_incomplete', 'ai_incomplete is in the log allowlist');
  assert.equal(validDone(g.rec), false, 'the shared predicate rejects a done record without provenance');
});

test('KAN-140 11375 1: explicit recovery — POST AI with {"rerun_incomplete": true} runs once through normal admission (one reservation, one provider call) and records a valid result', async () => {
  const g = await onlyIncomplete([reply(ans())]);
  const res = await g.h.call('POST', `/api/reviews/${g.rec.id}/ai`, { rerun_incomplete: true });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.ai_reused, undefined, 'a fresh run, not a reuse');
  assert.equal(g.ai.provider.calls.length, 1);
  assert.equal(g.ai.reserveCalls, 1);
  assert.equal(reserved(g.h.state).length, 1);
  const rec = stored(g.h, g.rec.id);
  assert.equal(validDone(rec), true, 'the new result carries a run id');
  assert.equal(res.json.review.ai.run_id, rec.ai.run_id);
  // and now it is reused like any valid completed result (no second run)
  const again = await g.h.call('POST', `/api/reviews/${g.rec.id}/ai`, { rerun_incomplete: true });
  assert.equal(again.status, 200);
  assert.equal(again.json.ai_reused, true);
  assert.equal(g.ai.provider.calls.length, 1, 'the flag never reruns a valid completed result');
});

test('KAN-140 11375 1: recovery still goes through the normal gates — a failed explicit rerun is ai_failed, a non-canonical id is duplicate_review', async () => {
  const g = await onlyIncomplete([failWith('auth', 401)]);
  const dup = duplicateOf(g.h, g.rec, 'incompletdup');
  delete dup.ai; delete dup.ai_status;
  const viaDup = await g.h.call('POST', `/api/reviews/${dup.id}/ai`, { rerun_incomplete: true });
  assert.equal(viaDup.status, 409);
  assert.equal(viaDup.json.error.code, 'duplicate_review');
  assert.equal(viaDup.json.error.canonical_review_id, g.rec.id);
  const failed = await g.h.call('POST', `/api/reviews/${g.rec.id}/ai`, { rerun_incomplete: true });
  assert.equal(failed.status, 502, JSON.stringify(failed.json));
  assert.equal(failed.json.error.code, 'ai_failed');
  assert.equal(g.ai.provider.calls.length, 1);
});

for (const order of ['older-incomplete', 'older-valid']) {
  test(`KAN-140 11375 1: ${order} — a valid completed sibling is preferred over a done record without provenance on both ids, by creation and by AI admission; zero provider calls and reservations`, async () => {
    const g = await onlyIncomplete();
    const older = g.rec;
    const newer = duplicateOf(g.h, older, 'siblingdupaa');
    const [incomplete, valid] = order === 'older-incomplete' ? [older, newer] : [newer, older];
    incomplete.ai = NO_PROVENANCE(); incomplete.ai_status = 'done';
    valid.ai = VALID_DONE(valid.created_at); valid.ai_status = 'done';
    const group = [older, newer];
    assert.equal(canonicalOf(g.h.state, group, g.h.deps), valid, 'selection picks the valid sibling');
    for (const which of [older, newer]) {
      const res = await g.h.call('POST', `/api/reviews/${which.id}/ai`);
      assert.equal(res.status, 200, `${which.id}: ${JSON.stringify(res.json)}`);
      assert.equal(res.json.ai_reused, true);
      assert.equal(res.json.review.id, valid.id);
      assert.equal(res.json.canonical_review_id, valid.id);
      assert.equal(res.json.review.ai.run_id, 'run_validdoneaaa');
      assert.deepEqual(res.json.review, RR.reviewView(valid), 'normalized public view of the reused record');
    }
    const c = await g.h.call('POST', '/api/reviews', { request_id: g.id, link_id: g.linkId });
    assert.equal(c.status, 200);
    assert.equal(c.json.review.id, valid.id, 'creation dedupe returns the same valid sibling');
    assert.equal(g.ai.provider.calls.length, 0);
    assert.equal(g.ai.reserveCalls, 0);
    assert.equal(reserved(g.h.state).length, 0);
  });

  test(`KAN-140 11375 1: ${order} — after a reload from storage the valid sibling is still reused and the incomplete-only group still reports ai_incomplete`, async () => {
    const g = await onlyIncomplete();
    const older = g.rec;
    const newer = duplicateOf(g.h, older, 'siblingdupaa');
    const [incomplete, valid] = order === 'older-incomplete' ? [older, newer] : [newer, older];
    incomplete.ai = NO_PROVENANCE(); incomplete.ai_status = 'done';
    valid.ai = VALID_DONE(valid.created_at); valid.ai_status = 'done';
    const storage = countingStorage();
    await new WorkspaceStore(storage).persist(g.h.state);
    const loaded = await new WorkspaceStore(storage).load('ws_test', '2026-12-23T09:00:00.000Z');
    const call = (method, path, body) => route(loaded, { method, path, body }, g.h.deps);
    for (const id of [older.id, newer.id]) {
      const res = await call('POST', `/api/reviews/${id}/ai`);
      assert.equal(res.status, 200, JSON.stringify(res.json));
      assert.equal(res.json.ai_reused, true);
      assert.equal(res.json.review.id, valid.id);
    }
    // no valid sibling after reload: the valid record loses its run id in storage
    const loaded2 = structuredClone(loaded);
    loaded2.reviews.find(r => r.id === valid.id).ai = NO_PROVENANCE();
    await new WorkspaceStore(storage).persist(loaded2);
    const loaded3 = await new WorkspaceStore(storage).load('ws_test', '2026-12-23T09:00:00.000Z');
    const call3 = (method, path, body) => route(loaded3, { method, path, body }, g.h.deps);
    for (const id of [older.id, newer.id]) assertIncomplete(await call3('POST', `/api/reviews/${id}/ai`), older.id, `reload/${id}`);
    assert.equal(g.ai.provider.calls.length, 0);
    assert.equal(g.ai.reserveCalls, 0);
    assert.equal(reserved(loaded3).length, 0);
  });
}

test('KAN-140 11375 1: no valid sibling (both records done without run_id, or one without any run) — creation returns the oldest and AI admission reports ai_incomplete on either id', async () => {
  for (const newerAi of ['no-provenance', 'none']) {
    const g = await onlyIncomplete();
    const newer = duplicateOf(g.h, g.rec, 'nosiblingaaa');
    if (newerAi === 'none') { delete newer.ai; newer.ai_status = 'disabled'; } else { newer.ai = NO_PROVENANCE(); newer.ai_status = 'done'; }
    const c = await g.h.call('POST', '/api/reviews', { request_id: g.id, link_id: g.linkId });
    assert.equal(c.json.review.id, g.rec.id, `${newerAi}: oldest`);
    for (const id of [g.rec.id, newer.id]) assertIncomplete(await g.h.call('POST', `/api/reviews/${id}/ai`), g.rec.id, `${newerAi}/${id}`);
    assert.equal(g.ai.provider.calls.length, 0);
    assert.equal(g.ai.reserveCalls, 0);
  }
});

// ---------------------------------------------------------------- 2. evidence linked to the specific prior

const prior = (id, file, cid = 'C2') => ({ id, identity: id, kind: 'ai', criterion_id: cid, status: 'at-risk', text: 'Prior ' + id, change: 'pending', file: null, line: null, fingerprint: 'fp_' + id, prior_head_sha: HEAD, prior_review_id: 'rev_1', prior_citation: { file, line: 3, head_sha: HEAD } });
const reviewWith = (carried, item, findings = []) => ({ head_sha: H2, items: [item], findings, carried_findings: carried, resolved_findings: [], pending_findings: [] });
const reconcile = (r, outcome = 'resolved', shown = ['a.js', 'b.js']) => RR.reconcileReassessment(r, { reassessment: r.carried_findings.map(p => ({ prior_finding_id: p.identity, outcome, note: 'scripted' })), truncation: { truncated: false, dropped: [] }, shown, runId: 'run_x', at: 't' });

test('KAN-140 11375 2: senior repro — C2 prior cites a.js, a.js and b.js shown, C2 at-risk cites only b.js:4, explicit "resolved": stays pending (no evidence tied to a.js)', async () => {
  const item = { criterion_id: 'C2', ai: { status: 'at-risk', citations: [{ file: 'b.js', line: 4, quote: 'x', verified: true }] } };
  const cur = { id: 'fnd_b', kind: 'ai', criterion_id: 'C2', status: 'at-risk', text: 'New in b.js', file: 'b.js', line: 4, citations: item.ai.citations };
  const r = reviewWith([prior('old1', 'a.js')], item, [cur]);
  const out = await reconcile(r);
  assert.equal(out.resolved, 0, 'resolved=0');
  assert.equal(r.resolved_findings.length, 0);
  assert.deepEqual(r.pending_findings.map(p => [p.identity, p.recheck_reason]), [['old1', 'no-linked-evidence']]);
});

test('KAN-140 11375 2: same criterion, controls — a validated current citation in the prior file resolves; another file only, or an unverified citation in the prior file, stays pending', async () => {
  // positive control: C2 now cites a.js (the prior's file), verified
  const pos = reviewWith([prior('old1', 'a.js')], { criterion_id: 'C2', ai: { status: 'no-evidence-of-violation', citations: [{ file: 'b.js', line: 4, quote: 'x', verified: true }, { file: 'a.js', line: 5, quote: 'y', verified: true }] } });
  const o1 = await reconcile(pos);
  assert.equal(o1.resolved, 1);
  assert.deepEqual(pos.resolved_findings[0].resolution.evidence, { file_shown: 'a.js', criterion_status: 'no-evidence-of-violation', citations: [{ file: 'a.js', line: 5 }] }, 'the resolution records only the evidence linked to the prior');
  // negative control: same criterion, definite no-violation, but citing a different file only
  const neg = reviewWith([prior('old1', 'a.js')], { criterion_id: 'C2', ai: { status: 'no-evidence-of-violation', citations: [{ file: 'b.js', line: 4, quote: 'x', verified: true }] } });
  assert.equal((await reconcile(neg)).resolved, 0);
  assert.deepEqual(neg.pending_findings.map(p => p.recheck_reason), ['no-linked-evidence']);
  // a citation in a.js that was not validated against the diff is not evidence
  const unv = reviewWith([prior('old1', 'a.js')], { criterion_id: 'C2', ai: { status: 'no-evidence-of-violation', citations: [{ file: 'a.js', line: 5, quote: 'y' }] } });
  assert.equal((await reconcile(unv)).resolved, 0);
  assert.deepEqual(unv.pending_findings.map(p => p.recheck_reason), ['no-linked-evidence']);
  // uncertain and over-limit protections unchanged
  const unc = reviewWith([prior('old1', 'a.js')], { criterion_id: 'C2', ai: { status: 'cannot-tell', citations: [{ file: 'a.js', line: 5, quote: 'y', verified: true }] } });
  await reconcile(unc);
  assert.deepEqual(unc.pending_findings.map(p => p.recheck_reason), ['uncertain']);
  const many = Array.from({ length: RR.REASSESS_LIMIT + 1 }, (_, i) => prior('old' + String(i).padStart(3, '0'), 'a.js'));
  const lim = reviewWith(many, { criterion_id: 'C2', ai: { status: 'no-evidence-of-violation', citations: [{ file: 'a.js', line: 5, quote: 'y', verified: true }] } });
  await reconcile(lim);
  assert.deepEqual(lim.pending_findings.map(p => p.recheck_reason), ['over-limit'], 'the item past the limit stays pending, never corrected');
});

test('KAN-140 11375 2: through the producer — C1 and C2 priors in src/tax.js; head 2 fixes both; C2 now cites only src/ship.js and the model claims a cross-file mapping: C1 resolves, C2 stays pending (cross-file mapping not supported)', async () => {
  const w = world();
  const { id, linkId } = await approvedLinked(w.h, CRIT);
  const r1 = (await w.h.call('POST', '/api/reviews', { request_id: id, link_id: linkId })).json.review;
  const d1 = w.s.diff;
  const c = (file, line, quote) => [{ file, line, quote }];
  w.h.deps.ai.provider = fakeProvider([reply({ criteria: [
    { criterion_id: 'C1', status: 'at-risk', finding: 'Tax floored.', confidence: 'high', citations: c('src/tax.js', 2, FLOOR) },
    { criterion_id: 'C2', status: 'at-risk', finding: 'Shipping wrong.', confidence: 'high', citations: c('src/tax.js', 3, SHIP_BAD) },
  ], unrequested_changes: [], prior_findings: [] })]);
  assert.equal((await w.h.call('POST', `/api/reviews/${r1.id}/ai`)).status, 200);
  assert.ok(d1);
  w.s.head = H2;
  w.s.diff = fileDiff('src/tax.js', [ROUND]) + fileDiff('src/ship.js', [SHIP_OK]);
  const rr = await w.h.call('POST', `/api/requests/${id}/links/${linkId}/rereview`);
  assert.equal(rr.status, 201, JSON.stringify(rr.json));
  const r2 = rr.json.review;
  const priorsIn = req => [...String(req.user).matchAll(/"prior_id":"(fnd_[a-z0-9]+)","criterion_id":(null|"C\d+")/g)].map(m => ({ id: m[1], criterion_id: m[2].slice(1, -1) }));
  w.h.deps.ai.provider = fakeProvider([req => reply({
    criteria: [
      { criterion_id: 'C1', status: 'no-evidence-of-violation', finding: 'Rounded now.', confidence: 'high', citations: c('src/tax.js', 2, ROUND) },
      { criterion_id: 'C2', status: 'no-evidence-of-violation', finding: 'Moved to ship.js and fixed.', confidence: 'high', citations: c('src/ship.js', 2, SHIP_OK) },
    ],
    unrequested_changes: [],
    // extra mapping fields are not part of the output schema: validateOutput drops them
    prior_findings: priorsIn(req).map(p => ({ prior_id: p.id, outcome: 'resolved', note: 'scripted', current_file: p.criterion_id === 'C2' ? 'src/ship.js' : 'src/tax.js', mapped_to: { file: 'src/ship.js', line: 2 } })),
  })]);
  const res = await w.h.call('POST', `/api/reviews/${r2.id}/ai`);
  assert.equal(res.status, 200, JSON.stringify(res.json));
  const r = stored(w.h, r2.id);
  assert.deepEqual(r.resolved_findings.filter(f => f.kind === 'ai').map(f => f.criterion_id), ['C1']);
  assert.deepEqual(r.pending_findings.map(p => [p.criterion_id, p.recheck_reason]), [['C2', 'no-linked-evidence']]);
  assert.equal(r.ai.recheck.resolved, 1);
});

// ---------------------------------------------------------------- 3. mock parity (502 ai_failed shape, ai_incomplete)

const require = createRequire(import.meta.url);
async function withMock(fn) {
  const { createServer } = require('../test-ui/mock-server.cjs');
  const server = createServer({ env: 'staging', auth: 'signed_in' });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = 'mock_auth=signed_in';
  const call = async (method, path, body) => {
    const res = await fetch(base + path, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie');
    if (sc && /cad_ws=/.test(sc)) cookie = `mock_auth=signed_in; ${sc.split(';')[0]}`;
    return { status: res.status, json: await res.json() };
  };
  try { return await fn(call); } finally { await new Promise(r => server.close(r)); }
}
const shape = o => Object.keys(o).sort();

test('KAN-140 11375 3: the mock 502 ai_failed body has the Worker shape: {error:{code,message,reason,retryable}, review} with the stored failure in review.ai', async () => {
  const g = await onlyIncomplete([failWith('server', 500), failWith('server', 500)]);
  delete g.rec.ai; g.rec.ai_status = 'disabled';
  const worker = await g.h.call('POST', `/api/reviews/${g.rec.id}/ai`);
  assert.equal(worker.status, 502);
  await withMock(async call => {
    await call('GET', '/api/session');
    assert.equal((await call('POST', '/api/fixtures/seed')).status, 200);
    const rid = (await call('GET', '/api/reviews')).json.reviews[0].id;
    await call('POST', '/api/__mock/ai', { enabled: true, fail: 'malformed_output' });
    const mock = await call('POST', `/api/reviews/${rid}/ai`);
    assert.equal(mock.status, 502, JSON.stringify(mock.json));
    assert.deepEqual(shape(mock.json), shape(worker.json), 'top-level keys');
    assert.deepEqual(shape(mock.json.error), shape(worker.json.error), 'error keys');
    assert.equal(mock.json.error.code, 'ai_failed');
    assert.equal(mock.json.error.retryable, true);
    assert.equal(mock.json.review.id, rid);
    assert.equal(mock.json.review.ai.status, 'ai_failed');
    assert.equal(mock.json.review.ai_status, 'ai_failed');
    assert.ok(Array.isArray(mock.json.review.pending_findings), 'the normalized public view, as the Worker');
  });
});

test('KAN-140 11375 3: the mock mirrors ai_incomplete (done without run_id) and its explicit rerun_incomplete recovery', async () => {
  await withMock(async call => {
    await call('GET', '/api/session');
    await call('POST', '/api/fixtures/seed');
    const rid = (await call('GET', '/api/reviews')).json.reviews[0].id;
    await call('POST', '/api/__mock/ai', { enabled: true });
    assert.equal((await call('POST', `/api/reviews/${rid}/ai`)).status, 200);
    assert.equal((await call('POST', '/api/__mock/strip-ai-run-id', { review_id: rid })).status, 200);
    const inc = await call('POST', `/api/reviews/${rid}/ai`);
    assertIncomplete(inc, rid, 'mock');
    const rerun = await call('POST', `/api/reviews/${rid}/ai`, { rerun_incomplete: true });
    assert.equal(rerun.status, 200, JSON.stringify(rerun.json));
    assert.equal(rerun.json.ai_reused, undefined);
    assert.ok(rerun.json.review.ai.run_id);
    const again = await call('POST', `/api/reviews/${rid}/ai`);
    assert.equal(again.json.ai_reused, true);
  });
});
