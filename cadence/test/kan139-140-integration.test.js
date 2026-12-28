// Integration of PR #113 (KAN-139, senior 11363: one canonical selector for creation dedupe and AI admission; atomic
// admission; ai_reused) with PR #114 (KAN-140, senior 11365: carried AI findings stay pending until reassessed on the new
// head; normalized public view from every mutation response). Senior 11365 asks for a combined duplicate + reassessment
// case, legacy response parity, and Insights/export on the integrated tree.
// Fakes only: scripted provider, in-memory ledgers, fake GitHub, fake time. No network, no model, dummy values.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { harness, fakeGitHub, ghPull, approvedLinked, HEAD, BASE } from './helpers.js';
import { aiDeps, fakeProvider, reply, GH_USER } from './ai-helpers.js';
import * as RR from '../worker/rereview.js';

const H2 = 'c'.repeat(40);
const CRIT = { title: 'Tax and shipping', description: 'Invoice totals.', criteria: ['Tax is rounded half-up to the cent.', 'Orders over $50 ship free; otherwise shipping is $5.99.'], exclusions: [] };
const FLOOR = 'export const tax = (c, p) => Math.floor(c * p / 100);';
const ROUND = 'export const tax = (c, p) => Math.round(c * p / 100);';
const SHIP_BAD = 'export const ship = (c) => (c >= 5000 ? 0 : 500);';
const C1_TEXT = 'Tax is floored with Math.floor instead of rounded half-up.';
const C2_TEXT = 'Shipping threshold and amount differ from the request.';
const EXPIRED_AT = '2020-01-01T00:00:00.000Z';
const diffOf = (lines, file = 'src/tax.js') => [
  `diff --git a/${file} b/${file}`, 'index 1111111..2222222 100644', `--- a/${file}`, `+++ b/${file}`,
  `@@ -1,1 +1,${1 + lines.length} @@`, ' // invoice', ...lines.map(l => '+' + l), '',
].join('\n');
// new-side line of `text` in the single-file diffs above (context line 1, added lines from 2)
const lineOf = (lines, text) => 2 + lines.indexOf(text);
const cite = (lines, text) => [{ file: 'src/tax.js', line: lineOf(lines, text), quote: text }];
const atRisk = (cid, finding, lines, text) => ({ criterion_id: cid, status: 'at-risk', finding, confidence: 'high', citations: cite(lines, text) });
const noViolation = (cid, lines, text) => ({ criterion_id: cid, status: 'no-evidence-of-violation', finding: 'Looks fine here.', confidence: 'high', citations: cite(lines, text) });
const priorsIn = req => [...String(req.user).matchAll(/"prior_id":"(fnd_[a-z0-9]+)","criterion_id":(null|"C\d+")/g)].map(m => ({ id: m[1], criterion_id: m[2] === 'null' ? null : m[2].slice(1, -1) }));
const answer = (criteria, outcome) => req => reply({
  criteria, unrequested_changes: [],
  prior_findings: priorsIn(req).map(p => ({ prior_id: p.id, outcome: outcome(p), note: 'scripted' })).filter(x => x.outcome),
});

const L1 = [FLOOR, SHIP_BAD];
const L2 = [ROUND, SHIP_BAD];
const reassessAnswer = () => answer([noViolation('C1', L2, ROUND), atRisk('C2', C2_TEXT, L2, SHIP_BAD)], p => (p.criterion_id === 'C1' ? 'resolved' : 'still-present'));
const stored = (h, id) => h.state.reviews.find(r => r.id === id);
const reserved = h => (h.state.usage?.runs || []).filter(r => !r.kind);
const committed = h => (h.state.usage?.runs || []).filter(r => r.status === 'committed');
// A duplicate created before KAN-139 (same request/version/link/base/head/diff, another id), as kan139-idempotent.test.js.
function legacyDuplicate(h, r, idSuffix = 'legacydupaaa') {
  const dup = structuredClone(r);
  dup.id = 'rev_' + idSuffix;
  dup.created_at = new Date(Date.parse(r.created_at) + 500).toISOString();
  h.state.reviews.unshift(dup);
  h.state.diffs[dup.id] = h.state.diffs[r.id];
  return dup;
}
// Head 1: C1 and C2 at risk (AI). Push to head 2 (C1 fixed): the re-review carries both AI findings as pending.
async function carriedWorld() {
  const s = { head: HEAD, diff: diffOf(L1) };
  const gh = fakeGitHub({
    'https://api.github.com/repos/octo/demo/pulls/7|json': () => ({ status: 200, body: ghPull({ head: { sha: s.head } }) }),
    'https://api.github.com/repos/octo/demo/pulls/7|diff': () => ({ status: 200, body: s.diff }),
  });
  const h = harness({ user: GH_USER, ai: aiDeps({ steps: [] }), fetchGitHub: gh });
  const { id, linkId } = await approvedLinked(h, CRIT);
  const r1 = (await h.call('POST', '/api/reviews', { request_id: id, link_id: linkId })).json.review;
  h.deps.ai.provider = fakeProvider([answer([atRisk('C1', C1_TEXT, L1, FLOOR), atRisk('C2', C2_TEXT, L1, SHIP_BAD)], () => null)]);
  assert.equal((await h.call('POST', `/api/reviews/${r1.id}/ai`)).status, 200);
  s.head = H2; s.diff = diffOf(L2);
  const rr = await h.call('POST', `/api/requests/${id}/links/${linkId}/rereview`);
  assert.equal(rr.status, 201, JSON.stringify(rr.json));
  const r2 = stored(h, rr.json.review.id);
  assert.deepEqual(r2.pending_findings.map(p => p.criterion_id).sort(), ['C1', 'C2'], 'both AI findings carried as pending');
  // A fresh counter: any provider call from here on is recorded (and fails the zero-call assertions where they apply).
  h.deps.ai.provider = fakeProvider([reassessAnswer()]);
  return { h, s, id, linkId, r1: stored(h, r1.id), r2 };
}
// Combined case: the head-2 review is reassessed (C1 resolved with evidence, C2 still present), then an equivalent
// duplicate exists whose AI mark is "running" but expired. `order` says which record holds the expired mark.
async function reassessedGroup(order) {
  const w = await carriedWorld();
  const ran = await w.h.call('POST', `/api/reviews/${w.r2.id}/ai`);
  assert.equal(ran.status, 200, JSON.stringify(ran.json));
  assert.equal(w.h.deps.ai.provider.calls.length, 1);
  const older = w.r2;
  assert.equal(older.ai.status, 'done');
  const newer = legacyDuplicate(w.h, older);
  const [runRec, doneRec] = order === 'older-running' ? [older, newer] : [newer, older];
  runRec.ai = { status: 'running', run_id: 'run_expiredaaaaa', started_at: EXPIRED_AT };
  runRec.ai_status = 'running';
  w.h.deps.ai.provider = fakeProvider([]);
  const reservedBefore = reserved(w.h).length;
  const committedBefore = committed(w.h).length;
  const snapshot = structuredClone(w.h.state.reviews);
  return { ...w, older, newer, runRec, doneRec, reservedBefore, committedBefore, snapshot };
}
const reconciled = rv => ({
  pending: (rv.pending_findings || []).map(p => [p.criterion_id, p.change, p.recheck_reason ?? null]).sort(),
  resolved: (rv.resolved_findings || []).filter(f => f.kind === 'ai').map(f => [f.criterion_id, !!f.resolution]).sort(),
  still: (rv.findings || []).filter(f => f.kind === 'ai' && f.change === 'still-present').map(f => f.criterion_id).sort(),
  fc: rv.finding_changes,
  recheck: rv.ai && rv.ai.recheck,
});

// ---------------------------------------------------------------- (i) combined duplicate + reassessment

for (const order of ['older-running', 'older-done']) {
  test(`KAN-139+140 integration (i) ${order}: POST AI on either id of a reassessed duplicate group returns the canonical completed result (ai_reused) in the public view, carried states exactly as stored; zero provider calls and reservations`, async () => {
    const g = await reassessedGroup(order);
    const expected = reconciled(RR.reviewView(g.doneRec));
    // the done record really holds a reassessment: C1 resolved with its resolution record, C2 linked as still present
    assert.deepEqual(expected.resolved, [['C1', true]]);
    assert.deepEqual(expected.still, ['C2']);
    for (const which of ['older', 'newer']) {
      const res = await g.h.call('POST', `/api/reviews/${g[which].id}/ai`);
      assert.equal(res.status, 200, `${order}/${which} ${JSON.stringify(res.json)}`);
      assert.equal(res.json.ai_reused, true);
      assert.equal(res.json.canonical_review_id, g.doneRec.id);
      assert.equal(res.json.review.id, g.doneRec.id);
      assert.deepEqual(res.json.review, RR.reviewView(g.doneRec), `${which}: the normalized public view of the canonical record`);
      assert.deepEqual(reconciled(res.json.review), expected, `${which}: pending/resolved exactly as the done record has them`);
      assert.ok(Array.isArray(res.json.review.pending_findings), 'public view carries pending_findings');
    }
    // POST /api/reviews selects the same canonical record and returns the same view
    const c = await g.h.call('POST', '/api/reviews', { request_id: g.doneRec.request_id, link_id: g.doneRec.link_id });
    assert.equal(c.status, 200, JSON.stringify(c.json));
    assert.equal(c.json.created, false);
    assert.deepEqual(c.json.review, RR.reviewView(g.doneRec));
    assert.equal(g.h.deps.ai.provider.calls.length, 0, 'zero provider calls');
    assert.equal(reserved(g.h).length, g.reservedBefore, 'zero new reservations');
    assert.equal(committed(g.h).length, g.committedBefore, 'zero new charges');
    assert.deepEqual(g.h.state.reviews, g.snapshot, 'no record rewritten (history preserved)');
  });
}

// ---------------------------------------------------------------- (ii) fresh running duplicate blocks the reassessment

for (const order of ['older-running', 'newer-running']) {
  test(`KAN-139+140 integration (ii) ${order}: a fresh running duplicate blocks a reassessment run on both ids (409 ai_running); carried items stay pending; nothing reserved`, async () => {
    const w = await carriedWorld();
    const dup = legacyDuplicate(w.h, w.r2);
    const runRec = order === 'older-running' ? w.r2 : dup;
    runRec.ai = { status: 'running', run_id: 'run_freshrunaaaa', started_at: w.h.deps.now() };
    runRec.ai_status = 'running';
    const reservedBefore = reserved(w.h).length;
    const pendingBefore = structuredClone([w.r2.pending_findings, dup.pending_findings]);
    for (const x of [w.r2, dup]) {
      const res = await w.h.call('POST', `/api/reviews/${x.id}/ai`);
      assert.equal(res.status, 409, JSON.stringify(res.json));
      assert.equal(res.json.error.code, 'ai_running');
      assert.equal(res.json.error.canonical_review_id, runRec.id);
    }
    assert.equal(w.h.deps.ai.provider.calls.length, 0, 'no reassessment provider call');
    assert.equal(reserved(w.h).length, reservedBefore, 'no reservation');
    assert.deepEqual([w.r2.pending_findings, dup.pending_findings], pendingBefore, 'carried items stay pending, untouched');
    assert.equal(w.r2.resolved_findings.filter(f => f.kind === 'ai').length, 0);
  });
}

// ---------------------------------------------------------------- (iii) legacy response parity

// The pre-11351 stored shape on a done record: no pending/carried fields, AI findings "resolved" by absence, an AI run
// that completed before the ruling. Its equivalent duplicate has no run, so the stored done record is canonical.
async function legacyDoneGroup() {
  const w = await carriedWorld();
  const r = w.r2;
  r.resolved_findings = (w.r1.findings || []).filter(f => f.kind === 'ai').map(f => ({ ...f, change: 'resolved' }));
  r.finding_changes = { new: 0, still_present: 0, resolved: 2 };
  delete r.pending_findings; delete r.carried_findings;
  r.ai = { status: 'done', run_id: 'run_legacydoneaa', model: 'm', at: r.created_at, attempts: 1, advisory: true, usage: { input_tokens: 1, output_tokens: 1, cost_usd: 0, estimated: false } };
  r.ai_status = 'done';
  const dup = legacyDuplicate(w.h, r);
  delete dup.ai; delete dup.ai_status;
  return { ...w, legacy: r, dup };
}
const normalizedPart = rv => ({ resolved: rv.resolved_findings, pending: rv.pending_findings, fc: rv.finding_changes });
const isNormalized = rv => {
  assert.equal((rv.resolved_findings || []).filter(f => f.kind === 'ai' && !f.resolution).length, 0, 'no AI "resolved by absence" in a response');
  assert.equal((rv.pending_findings || []).length, 2, 'legacy AI items read as not re-checked');
  assert.equal(rv.finding_changes.resolved, 0);
  assert.equal(rv.finding_changes.not_rechecked, 2);
};
const evidenceBody = () => ({
  schema: 'qb-review-evidence/1',
  binding: { status: 'bound', run_id: '11111111-2222-3333-4444-555555555555', base_sha: BASE, patch_sha256: '0'.repeat(64), problems: [] },
  qb_revision: 'abc1234', agent: 'dummy-agent', started_at: '2026-12-01T00:00:00Z', finished_at: '2026-12-01T00:10:00Z',
  outcome: 'VERIFIED', request: 'Dummy', allowed_paths: ['src/tax.js'], patch: 'dummy', patch_withheld: null,
  criteria: [{ id: 'C1', title: 'Tax is rounded half-up to the cent.', automated: { status: 'passed', source: 'executed-check', evidence: 'CHK-1 passed' } }],
  negatives: [],
});

test('KAN-139+140 integration (iii): a legacy stored review returns the same normalized view from GET and from decision, evidence, creation repeat and ai_reused; its stored record is not rewritten', async () => {
  const { h, legacy, dup } = await legacyDoneGroup();
  const legacyHistory = () => structuredClone({ resolved: legacy.resolved_findings, has_pending: 'pending_findings' in legacy, has_carried: 'carried_findings' in legacy, fc: legacy.finding_changes, ai: legacy.ai });
  const before = legacyHistory();
  const dupBefore = structuredClone(dup);
  const get = (await h.call('GET', `/api/reviews/${legacy.id}`)).json.review;
  isNormalized(get);
  const parity = normalizedPart(get);
  // ai_reused: AI on the duplicate id returns the legacy canonical record, through the public view
  const reused = await h.call('POST', `/api/reviews/${dup.id}/ai`);
  assert.equal(reused.status, 200, JSON.stringify(reused.json));
  assert.equal(reused.json.ai_reused, true);
  assert.equal(reused.json.review.id, legacy.id);
  isNormalized(reused.json.review);
  assert.deepEqual(normalizedPart(reused.json.review), parity, 'ai_reused = GET');
  // and on its own id
  const own = await h.call('POST', `/api/reviews/${legacy.id}/ai`);
  assert.equal(own.status, 200);
  assert.equal(own.json.ai_reused, true);
  assert.deepEqual(normalizedPart(own.json.review), parity, 'ai_reused (own id) = GET');
  // creation repeat
  const c = await h.call('POST', '/api/reviews', { request_id: legacy.request_id, link_id: legacy.link_id });
  assert.equal(c.status, 200, JSON.stringify(c.json));
  assert.equal(c.json.review.id, legacy.id);
  assert.deepEqual(normalizedPart(c.json.review), parity, 'POST /api/reviews repeat = GET');
  // decision
  const put = await h.call('PUT', `/api/reviews/${legacy.id}/items/C1`, { state: 'not-applicable', note: '' });
  assert.equal(put.status, 200, JSON.stringify(put.json));
  assert.deepEqual(normalizedPart(put.json.review), parity, 'decision = GET');
  // evidence
  const ev = await h.call('POST', `/api/reviews/${legacy.id}/evidence`, evidenceBody());
  assert.equal(ev.status, 200, JSON.stringify(ev.json));
  assert.deepEqual(normalizedPart(ev.json.review), parity, 'evidence = GET');
  assert.equal(h.deps.ai.provider.calls.length, 0, 'no provider call');
  assert.deepEqual(legacyHistory(), before, 'the legacy stored history is not rewritten');
  assert.deepEqual(stored(h, dup.id), dupBefore, 'the duplicate is not rewritten');
});

// ---------------------------------------------------------------- (iv) Insights and export on the integrated tree

test('KAN-139+140 integration (iv): Insights and export work with a duplicate group; pending carried items are not counted as resolved', async () => {
  const w = await carriedWorld();
  const dup = legacyDuplicate(w.h, w.r2);
  // pending state: nothing resolved, both carried items not re-checked
  const ins = await w.h.call('GET', '/api/insights');
  assert.equal(ins.status, 200, JSON.stringify(ins.json));
  assert.equal(ins.json.total.findings.corrected, 0, 'pending carried items are not corrected');
  assert.ok(ins.json.total.not_rechecked >= 2, 'pending items counted as not re-checked');
  for (const id of [w.r2.id, dup.id]) {
    const x = await w.h.call('GET', `/api/reviews/${id}/export.json`);
    assert.equal(x.status, 200, JSON.stringify(x.json));
    assert.equal(x.json.schema, 'cadence-review-export/1');
    assert.equal(x.json.resolved.length, 0, 'pending carried items are not exported as resolved');
    assert.equal(x.json.unresolved_counts.not_rechecked, 2);
    const t = await w.h.call('GET', `/api/reviews/${id}/export`);
    assert.equal(t.status, 200);
  }
  // the oldest record is canonical (no run yet); its reassessment is then reused by the duplicate
  const ranCanon = await w.h.call('POST', `/api/reviews/${w.r2.id}/ai`);
  assert.equal(ranCanon.status, 200, JSON.stringify(ranCanon.json));
  const reuse = await w.h.call('POST', `/api/reviews/${dup.id}/ai`);
  assert.equal(reuse.status, 200, JSON.stringify(reuse.json));
  assert.equal(reuse.json.ai_reused, true);
  assert.equal(w.h.deps.ai.provider.calls.length, 1, 'one provider call for the whole group');
  const x = await w.h.call('GET', `/api/reviews/${w.r2.id}/export.json`);
  assert.equal(x.status, 200);
  assert.equal(x.json.schema, 'cadence-review-export/1');
  assert.deepEqual(x.json.resolved.map(f => f.criterion_id), ['C1']);
  assert.equal(x.json.unresolved_counts.not_rechecked, 0);
  const ins2 = await w.h.call('GET', '/api/insights');
  assert.equal(ins2.status, 200);
  assert.ok(ins2.json.total.findings.corrected >= 1, 'a resolution with evidence is counted');
  // the duplicate keeps its carried items pending (history preserved), never counted as resolved
  const xd = await w.h.call('GET', `/api/reviews/${dup.id}/export.json`);
  assert.equal(xd.status, 200);
  assert.equal(xd.json.resolved.length, 0);
  assert.equal(xd.json.unresolved_counts.not_rechecked, 2);
});
