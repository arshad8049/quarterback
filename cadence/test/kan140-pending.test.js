// KAN-140 senior ruling 11351: a missing assessment cannot establish a fix.
// On a re-review, earlier AI findings are carried as "Not re-checked on this head" (prior head, citation and identity kept;
// the old citation is never current evidence) until a successful head-bound AI reassessment reconciles them by stable
// prior-finding identity. Pending items are excluded from new defects, resolutions, corrected counts and automated passes.
// Driven through the real producer (route -> createReview / rereview / runAi). Fakes only: scripted provider, fake GitHub,
// fake time; no network, no model, dummy values.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { harness, fakeGitHub, ghPull, approvedLinked, HEAD, PR_URL } from './helpers.js';
import { aiDeps, fakeProvider, failWith, reply, invoiceAnswer, GH_USER } from './ai-helpers.js';
import * as RR from '../worker/rereview.js';
import * as CAT from '../public/js/categories.js';
import * as HANDOFF from '../public/js/handoff.js';
import { insights } from '../worker/insights.js';
import { setup, sendWebhook, pull, HEAD2 } from './ghfakes.js';

const H2 = 'c'.repeat(40);
const H3 = 'd'.repeat(40);
const short = s => s.slice(0, 7);
const CRIT = { title: 'Tax and shipping', description: 'Invoice totals.', criteria: ['Tax is rounded half-up to the cent.', 'Orders over $50 ship free; otherwise shipping is $5.99.'], exclusions: [] };
const FLOOR = 'export const tax = (c, p) => Math.floor(c * p / 100);';
const ROUND = 'export const tax = (c, p) => Math.round(c * p / 100);';
const SHIP_BAD = 'export const ship = (c) => (c >= 5000 ? 0 : 500);';
const SHIP_OK = 'export const ship = (c) => (c > 5000 ? 0 : 599);';
const SHIP_OTHER = 'export const shipFee = 500; // flat';
// One added file; line 1 is context, added lines start at new-side line 2.
const diffOf = (lines, file = 'src/tax.js') => [
  `diff --git a/${file} b/${file}`, 'index 1111111..2222222 100644', `--- a/${file}`, `+++ b/${file}`,
  `@@ -1,1 +1,${1 + lines.length} @@`, ' // invoice', ...lines.map(l => '+' + l), '',
].join('\n');
const binaryDiff = file => [`diff --git a/${file} b/${file}`, 'index 1111111..2222222 100644', `Binary files a/${file} and b/${file} differ`, ''].join('\n');
const lineOf = (diff, text) => { const ls = diff.split('\n').filter(l => /^[ +]/.test(l) && !l.startsWith('+++')); return ls.findIndex(l => l.slice(1) === text) + 1; };
const cite = (diff, text, file = 'src/tax.js') => [{ file, line: lineOf(diff, text), quote: text }];
const atRisk = (cid, finding, diff, text) => ({ criterion_id: cid, status: 'at-risk', finding, confidence: 'high', citations: cite(diff, text) });
const noViolation = (cid, diff, text) => ({ criterion_id: cid, status: 'no-evidence-of-violation', finding: 'Looks fine here.', confidence: 'high', citations: cite(diff, text) });
const cannotTell = cid => ({ criterion_id: cid, status: 'cannot-tell', finding: 'The diff does not settle this.', confidence: 'low', citations: [] });
const C1_TEXT = 'Tax is floored with Math.floor instead of rounded half-up.';
const C2_TEXT = 'Shipping threshold and amount differ from the request.';
const C1_OTHER = 'Tax helper ignores negative amounts.';
// The prior findings the prompt sent (ids + criterion), read back from the prompt text.
const priorsIn = req => [...String(req.user).matchAll(/"prior_id":"(fnd_[a-z0-9]+)","criterion_id":(null|"C\d+")/g)].map(m => ({ id: m[1], criterion_id: m[2] === 'null' ? null : m[2].slice(1, -1) }));
// A scripted answer: criteria + an outcome per prior finding (by criterion or id); null omits it.
const answer = (criteria, outcome = () => null) => req => reply({
  criteria, unrequested_changes: [],
  prior_findings: priorsIn(req).map(p => ({ prior_id: p.id, outcome: outcome(p), note: 'scripted' })).filter(x => x.outcome),
});

function world() {
  const s = { head: HEAD, diff: diffOf([FLOOR, SHIP_BAD]) };
  const gh = fakeGitHub({
    'https://api.github.com/repos/octo/demo/pulls/7|json': () => ({ status: 200, body: ghPull({ head: { sha: s.head } }) }),
    'https://api.github.com/repos/octo/demo/pulls/7|diff': () => ({ status: 200, body: s.diff }),
  });
  return { s, gh };
}
async function start(user = GH_USER) {
  const { s, gh } = world();
  const ai = aiDeps({ steps: [] });
  const h = harness({ user, ai, fetchGitHub: gh });
  const { id, linkId } = await approvedLinked(h, CRIT);
  const r1 = (await h.call('POST', '/api/reviews', { request_id: id, link_id: linkId })).json.review;
  return { h, s, id, linkId, r1 };
}
async function runAi(h, reviewId, ...steps) {
  h.deps.ai.provider = fakeProvider(steps);
  return h.call('POST', `/api/reviews/${reviewId}/ai`);
}
async function push(h, s, id, linkId, head, diff) {
  s.head = head; s.diff = diff;
  const rr = await h.call('POST', `/api/requests/${id}/links/${linkId}/rereview`);
  assert.equal(rr.status, 201, JSON.stringify(rr.json));
  return rr.json.review;
}
const stored = (h, id) => h.state.reviews.find(r => r.id === id);
const aiOf = r => (r.findings || []).filter(f => f.kind === 'ai');
// Head 1 with C1 and C2 at risk (two AI findings), then a push to head 2.
async function twoAtRiskThenPush(head2Diff = diffOf([FLOOR, SHIP_BAD])) {
  const w = await start();
  const d1 = w.s.diff;
  const a = await runAi(w.h, w.r1.id, answer([atRisk('C1', C1_TEXT, d1, FLOOR), atRisk('C2', C2_TEXT, d1, SHIP_BAD)]));
  assert.equal(a.status, 200, JSON.stringify(a.json));
  const first = stored(w.h, w.r1.id);
  const r2 = await push(w.h, w.s, w.id, w.linkId, H2, head2Diff);
  return { ...w, first, r2 };
}

// ---------------------------------------------------------------- pure comparison

test('KAN-140 11351 compareFindings: an earlier AI finding absent from the new head is pending, never resolved', async () => {
  const prior = { id: 'fnd_prior0000001', kind: 'ai', criterion_id: 'C2', status: 'at-risk', text: C2_TEXT, file: 'src/tax.js', line: 3 };
  const cmp = await RR.compareFindings([prior], []);
  assert.equal(cmp.resolved.length, 0, 'absence of an assessment is not a resolution');
  assert.equal(cmp.counts.resolved, 0);
  assert.equal(cmp.pending.length, 1);
  assert.equal(cmp.counts.not_rechecked, 1);
  // A deterministic rule finding that was rerun with full coverage is still compared by absence.
  const rule = { id: 'fnd_rule00000001', kind: 'rule', criterion_id: 'C1', text: 'test.skip added', file: 't.js', line: 1 };
  const cmp2 = await RR.compareFindings([rule, prior], []);
  assert.deepEqual(cmp2.resolved.map(f => f.kind), ['rule']);
  assert.deepEqual(cmp2.pending.map(f => f.kind), ['ai']);
});

// ---------------------------------------------------------------- creation-time carry

test('KAN-140 11351 re-review: earlier AI findings are carried as "Not re-checked on this head" with prior head, citation and identity; nothing AI is resolved', async () => {
  const { h, id, first, r2 } = await twoAtRiskThenPush();
  const r = stored(h, r2.id);
  assert.equal(r.resolved_findings.filter(f => f.kind === 'ai').length, 0, 'no AI finding resolved at creation');
  assert.equal(r.pending_findings.length, 2);
  for (const p of r.pending_findings) {
    const orig = aiOf(first).find(f => f.criterion_id === p.criterion_id);
    assert.equal(p.identity, orig.id, 'stable identity = the original finding id');
    assert.equal(p.change, 'pending');
    assert.equal(p.prior_head_sha, HEAD);
    assert.equal(p.prior_review_id, first.id);
    assert.deepEqual(p.prior_citation, { file: orig.file, line: orig.line, head_sha: HEAD }, 'citation kept, labelled with its head');
    assert.equal(p.file, null, 'the old citation is never presented as a current location');
    assert.equal(p.line, null);
    assert.equal(p.text, orig.text);
  }
  assert.deepEqual(r.finding_changes, { new: 0, still_present: 0, resolved: 0, not_rechecked: 2 });
  const page = (await h.call('GET', `/api/requests/${id}`)).json;
  const pend = page.unresolved.filter(f => f.change === 'pending');
  assert.equal(pend.length, 2, 'pending items sit in the decision queue');
  for (const p of pend) {
    assert.equal(p.category, 'pending');
    assert.equal(p.head_sha, H2, 'listed on the current review');
    assert.equal(p.prior_head_sha, HEAD);
    assert.equal(p.file, null);
    assert.equal(p.prior_citation.head_sha, HEAD);
  }
  assert.deepEqual(CAT.countCategories(page.unresolved), { findings: 0, needs_decision: 0, decided: 0, not_rechecked: 2 });
  assert.equal(page.history.at(-1).finding_changes.resolved, 0);
  assert.equal(page.history.at(-1).finding_changes.new, 0, 'pending items are not new defects');
  assert.equal(page.history.at(-1).finding_changes.not_rechecked, 2);
});

test('KAN-140 11351 summary text: categorySummary names items not re-checked on this head', () => {
  assert.equal(CAT.categorySummary({ findings: 1, needs_decision: 0, not_rechecked: 2 }), '1 finding · 2 not re-checked on this head');
  assert.equal(CAT.categorySummary({ not_rechecked: 1 }), '1 not re-checked on this head');
});

test('KAN-140 11351 fixture repro: after the fix push every prior AI finding is pending (C1 cannot-tell, C2/C3 at risk, unrequested), rule/check/fixture compared by absence', async () => {
  const ai = aiDeps({ steps: [reply(invoiceAnswer())] });
  const h = harness({ user: GH_USER, ai });
  await h.call('POST', '/api/fixtures/seed');
  const rv = h.state.reviews[0];
  assert.equal((await h.call('POST', `/api/reviews/${rv.id}/ai`)).status, 200);
  const q = h.state.requests[0];
  await h.call('POST', '/api/fixtures/push', { pr_url: 'fixture:invoice-js#1' });
  const second = (await h.call('POST', `/api/requests/${q.id}/links/${q.links[0].id}/rereview`)).json.review;
  assert.deepEqual(second.resolved_findings.map(f => f.kind).sort(), ['check', 'fixture', 'rule'], 'deterministic sources rerun: compared by absence');
  assert.deepEqual(second.pending_findings.map(f => [f.criterion_id, f.status]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    [['C1', 'cannot-tell'], ['C2', 'at-risk'], ['C3', 'at-risk'], [null, null]]);
});

// ---------------------------------------------------------------- reassessment

test('KAN-140 11351 C2/C3: a successful reassessment that re-reports both at risk shows each once as still present — never resolved and new', async () => {
  const d2 = diffOf(['// moved', FLOOR, SHIP_BAD]);
  const { h, id, first, r2 } = await twoAtRiskThenPush(d2);
  const a = await runAi(h, r2.id, answer([atRisk('C1', C1_TEXT, d2, FLOOR), atRisk('C2', C2_TEXT, d2, SHIP_BAD)], () => 'still-present'));
  assert.equal(a.status, 200, JSON.stringify(a.json));
  const r = stored(h, r2.id);
  const ids = Object.fromEntries(aiOf(first).map(f => [f.criterion_id, f.id]));
  assert.deepEqual(aiOf(r).map(f => [f.criterion_id, f.change, f.prior_finding_id, f.identity]),
    [['C1', 'still-present', ids.C1, ids.C1], ['C2', 'still-present', ids.C2, ids.C2]]);
  assert.equal(r.pending_findings.length, 0);
  assert.equal(r.resolved_findings.filter(f => f.kind === 'ai').length, 0);
  const page = (await h.call('GET', `/api/requests/${id}`)).json;
  const aiRows = page.unresolved.filter(f => f.kind === 'ai');
  assert.deepEqual(aiRows.map(f => f.change), ['still-present', 'still-present']);
  assert.equal(new Set(aiRows.map(f => f.identity)).size, 2, 'each issue once');
  assert.equal(page.history.at(-1).finding_changes.new, 0);
  assert.equal(page.history.at(-1).finding_changes.still_present, 2);
  assert.equal(page.history.at(-1).finding_changes.resolved, 0);
  const i = insights(h.state, { now: '2026-12-23T12:00:00Z' });
  assert.equal(i.total.findings.corrected, 0, 'nothing corrected');
});

test('KAN-140 11351 recurrence by fingerprint: the same issue re-reported is still present even when the model omits the prior outcome', async () => {
  const d2 = diffOf(['// moved', FLOOR, SHIP_OK]);
  const { h, r2 } = await twoAtRiskThenPush(d2);
  await runAi(h, r2.id, answer([atRisk('C1', C1_TEXT, d2, FLOOR), noViolation('C2', d2, SHIP_OK)]));
  const r = stored(h, r2.id);
  assert.deepEqual(aiOf(r).map(f => [f.criterion_id, f.change]), [['C1', 'still-present']]);
  assert.deepEqual(r.pending_findings.map(p => [p.criterion_id, p.recheck_reason]), [['C2', 'not-assessed']], 'C2 omitted by the model: still pending');
  assert.equal(r.resolved_findings.filter(f => f.kind === 'ai').length, 0);
});

test('KAN-140 11351 corrected needs an explicit supported resolution: "resolved" with the file sent moves C2 to resolved (counted once in Insights)', async () => {
  const d2 = diffOf([FLOOR, SHIP_OK]);
  const { h, first, r2 } = await twoAtRiskThenPush(d2);
  await runAi(h, r2.id, answer([atRisk('C1', C1_TEXT, d2, FLOOR), noViolation('C2', d2, SHIP_OK)], p => (p.criterion_id === 'C2' ? 'resolved' : 'still-present')));
  const r = stored(h, r2.id);
  const res = r.resolved_findings.filter(f => f.kind === 'ai');
  assert.deepEqual(res.map(f => [f.criterion_id, f.change, f.identity]), [['C2', 'resolved', aiOf(first).find(f => f.criterion_id === 'C2').id]]);
  assert.equal(res[0].resolution.source, 'ai-reassessment');
  assert.equal(res[0].resolution.head_sha, H2);
  assert.equal(res[0].resolution.run_id, r.ai.run_id);
  assert.equal(r.pending_findings.length, 0);
  const i = insights(h.state, { now: '2026-12-23T12:00:00Z' });
  assert.equal(i.total.findings.corrected, 1);
  assert.equal(i.total.not_rechecked, 0);
});

test('KAN-140 11351 unsupported resolutions stay pending: file not sent (binary), or the criterion now cannot-tell', async () => {
  // a) the prior finding's file was not shown to the model at the new head
  {
    const d2 = diffOf([SHIP_OK], 'src/ship.js') + binaryDiff('src/tax.js');
    const { h, r2 } = await twoAtRiskThenPush(d2);
    await runAi(h, r2.id, answer([cannotTell('C1'), cannotTell('C2')], () => 'resolved'));
    const r = stored(h, r2.id);
    assert.equal(r.resolved_findings.filter(f => f.kind === 'ai').length, 0, 'no resolution without coverage');
    assert.deepEqual(r.pending_findings.map(p => p.recheck_reason).sort(), ['insufficient-coverage', 'insufficient-coverage']);
  }
  // b) the file was sent but the model is uncertain about the criterion now
  {
    const d2 = diffOf([ROUND, SHIP_OK]);
    const { h, r2 } = await twoAtRiskThenPush(d2);
    await runAi(h, r2.id, answer([cannotTell('C1'), noViolation('C2', d2, SHIP_OK)], () => 'resolved'));
    const r = stored(h, r2.id);
    assert.deepEqual(r.resolved_findings.filter(f => f.kind === 'ai').map(f => f.criterion_id), ['C2']);
    assert.deepEqual(r.pending_findings.map(p => [p.criterion_id, p.recheck_reason]), [['C1', 'uncertain']]);
  }
});

test('KAN-140 11351 two findings on one criterion: reconciled by prior identity, not criterion alone', async () => {
  const w = await start();
  const d1 = w.s.diff;
  await runAi(w.h, w.r1.id, answer([atRisk('C1', C1_TEXT, d1, FLOOR), noViolation('C2', d1, SHIP_BAD)]));
  const A = aiOf(stored(w.h, w.r1.id)).find(f => f.criterion_id === 'C1');
  // head 2: a different C1 issue (B); A was not settled -> A stays pending, B is new (same criterion, different identity)
  const d2 = diffOf([FLOOR, SHIP_OTHER]);
  const r2 = await push(w.h, w.s, w.id, w.linkId, H2, d2);
  await runAi(w.h, r2.id, answer([atRisk('C1', C1_OTHER, d2, SHIP_OTHER), noViolation('C2', d2, SHIP_OTHER)], () => 'cannot-tell'));
  const s2 = stored(w.h, r2.id);
  assert.deepEqual(aiOf(s2).map(f => [f.criterion_id, f.change, f.text]), [['C1', 'new', C1_OTHER]], 'B is new, not A "still present"');
  assert.deepEqual(s2.pending_findings.map(p => p.identity), [A.id], 'A pending (cannot-tell)');
  const B = aiOf(s2)[0];
  // head 3: A resolved, B still present -> A corrected, B linked; the one current C1 finding belongs to B
  const d3 = diffOf([ROUND, SHIP_OTHER]);
  const r3 = await push(w.h, w.s, w.id, w.linkId, H3, d3);
  assert.deepEqual(stored(w.h, r3.id).pending_findings.map(p => [p.identity, p.prior_head_sha]).sort(), [[A.id, HEAD], [B.id, H2]].sort());
  await runAi(w.h, r3.id, answer([atRisk('C1', 'Tax helper still ignores negative amounts.', d3, SHIP_OTHER), noViolation('C2', d3, SHIP_OTHER)],
    p => (p.id === A.id ? 'resolved' : 'still-present')));
  const s3 = stored(w.h, r3.id);
  assert.deepEqual(aiOf(s3).map(f => [f.criterion_id, f.change, f.identity]), [['C1', 'still-present', B.id]]);
  assert.deepEqual(s3.resolved_findings.filter(f => f.kind === 'ai').map(f => f.identity), [A.id]);
  assert.equal(s3.pending_findings.length, 0);
});

test('KAN-140 11351 consecutive pushes: pending identity, prior head and citation survive several pushes without duplicates', async () => {
  const { h, s, id, linkId, first, r2 } = await twoAtRiskThenPush();
  const r3 = await push(h, s, id, linkId, H3, diffOf([FLOOR, SHIP_BAD, '// three']));
  const r4 = await push(h, s, id, linkId, 'e'.repeat(40), diffOf([FLOOR, SHIP_BAD, '// four']));
  for (const rid of [r2.id, r3.id, r4.id]) {
    const r = stored(h, rid);
    assert.deepEqual(r.pending_findings.map(p => [p.identity, p.prior_head_sha, p.prior_citation.head_sha]).sort(),
      aiOf(first).map(f => [f.id, HEAD, HEAD]).sort(), `review ${rid}`);
    assert.equal(r.resolved_findings.filter(f => f.kind === 'ai').length, 0);
  }
  const page = (await h.call('GET', `/api/requests/${id}`)).json;
  assert.equal(page.unresolved.filter(f => f.change === 'pending').length, 2, 'only the latest review lists them');
  assert.equal(stored(h, first.id).findings.filter(f => f.kind === 'ai').length, 2, 'history intact: the head-1 review keeps its findings');
});

test('KAN-140 11351 failed and partial runs keep pending: timeout, provider error, malformed output, refusal, omitted outcomes, cannot-tell outcomes', async () => {
  const cases = [
    ['timeout', [failWith('timeout')]],
    ['error', [failWith('bad_response', 500)]],
    ['malformed', [reply('not json'), reply('still not json')]],
    ['refused', [{ text: '', usage: { input_tokens: 10, output_tokens: 1 }, stop_reason: 'refusal' }]],
  ];
  for (const [name, steps] of cases) {
    const { h, r2 } = await twoAtRiskThenPush();
    const before = structuredClone(stored(h, r2.id).pending_findings);
    const res = await runAi(h, r2.id, ...steps);
    assert.equal(res.status, 502, name);
    assert.deepEqual(stored(h, r2.id).pending_findings, before, `${name}: pending unchanged`);
    assert.equal(stored(h, r2.id).resolved_findings.filter(f => f.kind === 'ai').length, 0, name);
  }
  for (const [name, outcome] of [['omitted', () => null], ['cannot-tell', () => 'cannot-tell'], ['unknown outcome', () => 'fixed-probably']]) {
    const d2 = diffOf([ROUND, SHIP_OK]);
    const { h, r2 } = await twoAtRiskThenPush(d2);
    const res = await runAi(h, r2.id, answer([noViolation('C1', d2, ROUND), noViolation('C2', d2, SHIP_OK)], outcome));
    assert.equal(res.status, 200, name);
    assert.equal(stored(h, r2.id).pending_findings.length, 2, `${name}: still pending`);
    assert.equal(stored(h, r2.id).resolved_findings.filter(f => f.kind === 'ai').length, 0, name);
  }
});

test('KAN-140 11351 AI off: a re-review with AI switched off keeps every prior AI finding pending; the run is refused and changes nothing', async () => {
  const { h, r2 } = await twoAtRiskThenPush();
  const before = structuredClone(stored(h, r2.id));
  h.deps.ai.reasons = [{ code: 'not_approved', message: 'off' }];
  const res = await h.call('POST', `/api/reviews/${r2.id}/ai`);
  assert.equal(res.status, 403);
  assert.deepEqual(stored(h, r2.id), before);
  assert.equal(before.pending_findings.length, 2);
});

test('KAN-140 11351 a late result for a superseded head is ignored; the newer review keeps its pending items; history intact', async () => {
  const { h, s, id, linkId, r2 } = await twoAtRiskThenPush();
  const d2 = s.diff;
  let r3id = null;
  const res = await runAi(h, r2.id, async req => {
    r3id = (await push(h, s, id, linkId, H3, diffOf([ROUND, SHIP_OK]))).id; // the head moves while the model runs
    return answer([noViolation('C1', d2, FLOOR), noViolation('C2', d2, SHIP_BAD)], () => 'resolved')(req);
  });
  assert.equal(res.status, 409, JSON.stringify(res.json));
  assert.equal(res.json.error.code, 'review_stale');
  const old = stored(h, r2.id);
  assert.equal(aiOf(old).length, 0, 'no AI findings written to the superseded review');
  assert.notEqual(old.ai && old.ai.status, 'done');
  assert.notEqual(old.ai && old.ai.status, 'running', 'not left running');
  assert.equal(old.pending_findings.length, 2, 'old review keeps its pending items');
  assert.equal(old.resolved_findings.filter(f => f.kind === 'ai').length, 0);
  const r3 = stored(h, r3id);
  assert.equal(r3.pending_findings.length, 2, 'newer review still carries them');
  assert.equal(r3.resolved_findings.filter(f => f.kind === 'ai').length, 0);
});

test('KAN-140 11351 manual/automatic parity: the automatic re-review actor carries the same pending items as the button', async () => {
  const shape = async (user) => {
    const w = await start();
    const d1 = w.s.diff;
    await runAi(w.h, w.r1.id, answer([atRisk('C1', C1_TEXT, d1, FLOOR), atRisk('C2', C2_TEXT, d1, SHIP_BAD)]));
    const ids = aiOf(stored(w.h, w.r1.id)).map(f => f.id);
    w.s.head = H2; w.s.diff = diffOf([FLOOR, SHIP_BAD, '// more']);
    const deps = { ...w.h.deps, user };
    const { route } = await import('../worker/domain.js');
    const rr = await route(w.h.state, { method: 'POST', path: `/api/requests/${w.id}/links/${w.linkId}/rereview`, body: {}, query: new URLSearchParams() }, deps);
    assert.equal(rr.status, 201);
    const r = stored(w.h, rr.json.review.id);
    return { pending: r.pending_findings.map(p => [p.criterion_id, p.status, p.prior_head_sha, ids.indexOf(p.identity) >= 0]), changes: r.finding_changes };
  };
  const manual = await shape(GH_USER);
  const auto = await shape({ id: 'cadence (automatic)', name: 'Cadence (automatic)' });
  assert.deepEqual(auto, manual);
  assert.equal(manual.pending.length, 2);
});

test('KAN-140 11351 automatic re-review through the DO alarm carries an earlier AI finding as pending', async () => {
  const t = await setup();
  try {
    const a = t.jar();
    await t.signIn(a, 'code-alice');
    const app = (await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } })).json.repo;
    const q = (await a.json('/api/requests', { method: 'POST', body: { title: 'Ship it', description: '', criteria: ['works', 'has tests'], repo_id: app.id } })).json.request;
    await a.json(`/api/requests/${q.id}/approve`, { method: 'POST', body: { version: 1 } });
    const link = (await a.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: 'https://github.com/alice/app/pull/7' } })).json.link;
    const rev = (await a.json('/api/reviews', { method: 'POST', body: { request_id: q.id, link_id: link.id } })).json.review;
    // An AI result recorded on the old head (state as runAi stores it; the DO test world has no model).
    const ws = t.ns.instance('gh:101');
    const old = ws.state.reviews.find(r => r.id === rev.id);
    old.findings.push({ id: 'fnd_dummyai00001', kind: 'ai', criterion_id: 'C1', status: 'at-risk', text: 'Dummy at-risk finding.', file: 'src/a.js', line: 2, citations: [{ file: 'src/a.js', line: 2, quote: 'x', verified: true }], fixture: false, label: 'AI (advisory) — never a pass', run_id: 'run_dummy000001' });
    old.ai = { status: 'done', run_id: 'run_dummy000001' };
    t.world.pulls['alice/app'][0].head.sha = HEAD2;
    await sendWebhook(t, 'pull_request', { action: 'synchronize', installation: { id: 9001 }, repository: { id: 11, full_name: 'alice/app', private: false, visibility: 'public' }, pull_request: pull(7, { head: { sha: HEAD2 }, updated_at: '2026-12-23T09:30:00Z' }) });
    await ws.alarm();
    const fresh = ws.state.reviews.find(r => r.head_sha === HEAD2);
    assert.ok(fresh, 'automatic review created');
    assert.deepEqual(fresh.pending_findings.map(p => [p.identity, p.prior_head_sha, p.prior_citation.file]), [['fnd_dummyai00001', old.head_sha, 'src/a.js']]);
    assert.equal(fresh.resolved_findings.filter(f => f.kind === 'ai').length, 0);
  } finally { t.restore(); }
});

// ---------------------------------------------------------------- Insights, exports, hand-off

test('KAN-140 11351 Insights: pending items are not corrected and not raised; they are counted as not re-checked', async () => {
  const { h } = await twoAtRiskThenPush();
  const i = insights(h.state, { now: '2026-12-23T12:00:00Z' });
  assert.equal(i.total.findings.corrected, 0, 'the inflated corrected count is gone');
  assert.equal(i.total.findings.raised, 0, 'pending is not a current defect');
  assert.equal(i.total.not_rechecked, 2);
  assert.equal(i.trends.weeks.reduce((n, w) => n + w.findings.corrected, 0), 0);
});

test('KAN-140 11351 export (JSON + text): pending items are listed as not re-checked with their prior head; never resolved; counts agree with the request page', async () => {
  const { h, id, r2 } = await twoAtRiskThenPush();
  const x = (await h.call('GET', `/api/reviews/${r2.id}/export.json`)).json;
  assert.equal(x.resolved.filter(f => f.kind === 'ai').length, 0);
  const pend = x.unresolved.filter(f => f.change === 'pending');
  assert.equal(pend.length, 2);
  for (const p of pend) { assert.equal(p.category, 'pending'); assert.equal(p.prior_head_sha, HEAD); assert.equal(p.file, null); assert.equal(p.prior_citation.head_sha, HEAD); }
  assert.equal(x.unresolved_counts.not_rechecked, 2);
  assert.equal(x.review.finding_changes.not_rechecked, 2);
  assert.equal(x.review.finding_changes.resolved, 0);
  const c1 = x.criteria.find(c => c.id === 'C1');
  assert.equal(c1.ai.findings.length, 0, 'not shown as a current AI finding');
  assert.equal(c1.ai.not_rechecked.length, 1);
  const page = (await h.call('GET', `/api/requests/${id}`)).json;
  assert.deepEqual(x.unresolved_counts, CAT.countCategories(page.unresolved));
  const verify = await RR.verifyExportJson(x);
  assert.equal(verify.ok, true);
  const text = (await h.call('GET', `/api/reviews/${r2.id}/export`)).text;
  assert.match(text, /Not re-checked on this head \(2\)/);
  assert.match(text, new RegExp(`found on head ${short(HEAD)}; cited src/tax\\.js:\\d+ on that head \\(not current evidence\\)`));
  assert.match(text, /Resolved since the previous review \(0\)/);
  assert.doesNotMatch(text.split('Resolved since the previous review')[1].split('Review history')[0], /Math\.floor/);
});

test('KAN-140 11351 hand-off: a pending item is never handed off as a fix instruction', () => {
  const p = { kind: 'ai', criterion_id: 'C1', status: 'at-risk', change: 'pending', text: C1_TEXT, file: null, line: null, prior_head_sha: HEAD, prior_citation: { file: 'src/tax.js', line: 2, head_sha: HEAD } };
  assert.equal(HANDOFF.handoffApplies(p), false);
  const out = HANDOFF.buildHandoff({ review: { id: 'rev_x', head_sha: H2 }, request: {}, link: { pr: { head_sha: H2 } }, finding: p });
  assert.equal(out.refused, true);
  assert.equal(out.reason, HANDOFF.HANDOFF_NOT_RECHECKED);
});

// ---------------------------------------------------------------- stored history (read-time correction)

test('KAN-140 11351 legacy records: an AI finding stored as resolved at review creation (before this fix) is read as not re-checked, never corrected', async () => {
  const { h, id, first, r2 } = await twoAtRiskThenPush();
  // Recreate the pre-fix stored shape: no pending/carried fields, AI findings in resolved_findings without a resolution.
  const r = stored(h, r2.id);
  r.resolved_findings = aiOf(first).map(f => ({ ...f, change: 'resolved' }));
  r.finding_changes = { new: 0, still_present: 0, resolved: 2 };
  delete r.pending_findings; delete r.carried_findings;
  const i = insights(h.state, { now: '2026-12-23T12:00:00Z' });
  assert.equal(i.total.findings.corrected, 0, 'legacy AI "resolved" by absence is not corrected');
  assert.equal(i.total.not_rechecked, 2);
  const page = (await h.call('GET', `/api/requests/${id}`)).json;
  assert.equal(page.unresolved.filter(f => f.change === 'pending').length, 2);
  assert.equal(page.history.at(-1).finding_changes.resolved, 0);
  const x = (await h.call('GET', `/api/reviews/${r2.id}/export.json`)).json;
  assert.equal(x.resolved.length, 0);
  assert.equal(x.unresolved_counts.not_rechecked, 2);
  const got = (await h.call('GET', `/api/reviews/${r2.id}`)).json.review;
  assert.equal(got.resolved_findings.filter(f => f.kind === 'ai').length, 0, 'the review page reads the corrected view');
  assert.equal(got.pending_findings.length, 2);
  // A legacy deterministic resolution is unaffected.
  r.resolved_findings.push({ id: 'fnd_rule0000legacy', kind: 'rule', criterion_id: 'C1', text: 'legacy rule', file: 'x.js', line: 1, change: 'resolved', fingerprint: 'fp_0000000000000001' });
  assert.equal(insights(h.state, { now: '2026-12-23T12:00:00Z' }).total.findings.corrected, 1);
  assert.equal(PR_URL.length > 0, true);
});
