// KAN-153 senior ruling 11227 (counts and hand-off). Fakes only: scripted provider, no model or GitHub calls.
//  1. "Cannot tell" means insufficient evidence: no fix hand-off from any entry point, even with a verified citation.
//     The producer (buildHandoff) itself refuses it; View line and the human decision stay available.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as HANDOFF from '../public/js/handoff.js';

const HEAD = '8c27db94e1f0a3b5c6d7e8f90a1b2c3d4e5f6a7b';
const DIFF = [
  'diff --git a/src/invoice.js b/src/invoice.js', '--- a/src/invoice.js', '+++ b/src/invoice.js', '@@ -1,2 +1,2 @@',
  " 'use strict';", '+  return Math.floor(discounted + discounted * taxPct / 100) + shippingCents;', '',
].join('\n');
function page(finding) {
  const version = { n: 1, digest: 'sha256:' + 'd'.repeat(64), approved_at: '2026-12-01T00:00:00Z', criteria: [{ id: 'C3', text: 'Totals stay in cents.' }], exclusions: [], allowed_paths: [] };
  return {
    review: { id: 'rev_1', version: 1, head_sha: HEAD, stale: false, superseded_by: null },
    request: { id: 'req_1', approved_version: 1, versions: [version] },
    link: { id: 'lnk_1', version: 1, superseded_by: null, pr: { owner: 'o', repo: 'r', number: 1, head_sha: HEAD } },
    finding, criterion: version.criteria[0], version, diffText: DIFF,
  };
}
const CITED_CT = { kind: 'ai', status: 'cannot-tell', criterion_id: 'C3', file: 'src/invoice.js', line: 2, citations: [{ file: 'src/invoice.js', line: 2, verified: true }], text: 'The shown diff does not settle this criterion.' };
const UNCITED_CT = { kind: 'ai', status: 'cannot-tell', criterion_id: 'C3', file: null, line: null, citations: [], text: 'The shown diff does not settle this criterion.' };

test('11227 #1: handoffApplies is false for every cannot-tell AI result, cited or not; other findings unchanged', () => {
  const { handoffApplies } = HANDOFF;
  assert.equal(handoffApplies(UNCITED_CT), false);
  assert.equal(handoffApplies(CITED_CT), false, 'a verified location alone establishes no defect');
  assert.equal(handoffApplies({ ...CITED_CT, citations: undefined }), false, 'file only');
  assert.equal(handoffApplies({ kind: 'ai', status: 'at-risk', file: 'src/invoice.js', line: 2, text: 'x' }), true);
  assert.equal(handoffApplies({ kind: 'ai', status: 'needs-human-review', model_status: 'at-risk', text: 'x', gate: { reason: 'renames' } }), true);
  assert.equal(handoffApplies({ kind: 'ai', subkind: 'unrequested', status: null, text: 'x' }), true);
  assert.equal(handoffApplies({ kind: 'rule', file: 'a', line: 1, text: 'x' }), true);
  assert.equal(handoffApplies({ kind: 'fixture', fixture: true, text: 'x' }), true);
});

test('11227 #1: the buildHandoff producer refuses a cannot-tell finding (cited or uncited) on a current review: no text, a reason', () => {
  for (const f of [CITED_CT, UNCITED_CT]) {
    const out = HANDOFF.buildHandoff(page(f));
    assert.equal(out.text, '', 'no brief');
    assert.equal(out.refused, true);
    assert.equal(out.stale, undefined, 'refused because of the status, not staleness');
    assert.equal(out.reason, HANDOFF.HANDOFF_CANNOT_TELL);
  }
  assert.match(HANDOFF.HANDOFF_CANNOT_TELL, /cannot tell/i);
  assert.match(HANDOFF.HANDOFF_CANNOT_TELL, /decide/i);
  // at-risk on the same page still produces a brief with the cited line.
  const ok = HANDOFF.buildHandoff(page({ ...CITED_CT, status: 'at-risk' }));
  assert.ok(ok.text.includes('Math.floor'));
  assert.notEqual(ok.refused, true);
});

//  2. Undecided cannot-tell (and needs-human-review, distinct and undecided per 11213) stay in the queue but are not defect
//     findings: "2 findings · 1 needs a decision". One category per finding, shared by request, review, history and export.
import { unresolvedFor, requestHistory, buildExport } from '../worker/rereview.js';
import * as CAT from '../public/js/categories.js';
import { harness } from './helpers.js';
import { aiDeps, GH_USER, reply, invoiceAnswer } from './ai-helpers.js';

const mixedReview = () => ({
  id: 'rev_m', link_id: 'lnk_1', head_sha: HEAD, version: 1,
  items: [
    { criterion_id: 'C1', human: { state: 'open' } }, { criterion_id: 'C2', human: { state: 'open' } },
    { criterion_id: 'C3', human: { state: 'gap', note: 'checked', by: 'octo', at: '2026-12-24T00:00:00Z' } }, { criterion_id: 'C4' },
  ],
  findings: [
    { kind: 'ai', criterion_id: 'C1', status: 'at-risk', file: 'src/a.js', line: 1, text: 'risk' },
    { kind: 'ai', criterion_id: 'C2', status: 'cannot-tell', file: 'src/a.js', line: 2, citations: [{ file: 'src/a.js', line: 2 }], text: 'ct cited' },
    { kind: 'ai', criterion_id: 'C3', status: 'cannot-tell', file: null, line: null, text: 'ct decided' },
    { kind: 'ai', criterion_id: 'C4', status: 'needs-human-review', model_status: 'at-risk', gate: { decision: 'needs-human-review', reason: 'renames' }, text: 'nhr' },
    { kind: 'rule', criterion_id: 'C1', file: 'test/a.test.js', line: 3, text: 'rule', change: 'still-present' },
    { kind: 'ai', criterion_id: 'C1', status: null, text: 'legacy, status unknown' },
  ],
  resolved_findings: [{ kind: 'rule', change: 'resolved', text: 'gone' }],
});

test('11227 #2: findingCategory — at-risk, rule, fixture and unknown-status AI are findings; undecided cannot-tell and needs-human-review need a decision; a decided cannot-tell is decided', () => {
  const { findingCategory } = CAT;
  assert.equal(findingCategory({ kind: 'ai', status: 'at-risk' }, 'open'), 'finding');
  assert.equal(findingCategory({ kind: 'rule' }, 'open'), 'finding');
  assert.equal(findingCategory({ kind: 'fixture', fixture: true }, 'open'), 'finding');
  assert.equal(findingCategory({ kind: 'ai', status: null }, 'open'), 'finding', 'unknown is never an all-clear');
  assert.equal(findingCategory({ kind: 'ai' }, undefined), 'finding');
  assert.equal(findingCategory({ kind: 'ai', status: 'cannot-tell' }, 'open'), 'needs-decision');
  assert.equal(findingCategory({ kind: 'ai', status: 'cannot-tell' }, undefined), 'needs-decision');
  assert.equal(findingCategory({ kind: 'ai', status: 'cannot-tell', file: 'a', line: 1 }, 'open'), 'needs-decision', 'cited too');
  assert.equal(findingCategory({ kind: 'ai', status: 'needs-human-review' }, 'open'), 'needs-decision', 'never passed, never a defect total');
  for (const st of ['supported', 'gap', 'not-applicable']) {
    assert.equal(findingCategory({ kind: 'ai', status: 'cannot-tell' }, st), 'decided');
    assert.equal(findingCategory({ kind: 'ai', status: 'needs-human-review' }, st), 'decided');
    assert.equal(findingCategory({ kind: 'ai', status: 'at-risk' }, st), 'finding', 'a decision does not hide an at-risk finding');
  }
});

test('11227 #2: categorySummary reads "2 findings · 1 needs a decision"; nothing outstanding is an empty string', () => {
  const { categorySummary } = CAT;
  assert.equal(categorySummary({ findings: 2, needs_decision: 1 }), '2 findings · 1 needs a decision');
  assert.equal(categorySummary({ findings: 1, needs_decision: 2 }), '1 finding · 2 need a decision');
  assert.equal(categorySummary({ findings: 0, needs_decision: 1 }), '1 needs a decision');
  assert.equal(categorySummary({ findings: 3, needs_decision: 0 }), '3 findings');
  assert.equal(categorySummary({ findings: 0, needs_decision: 0, decided: 4 }), '');
});

test('11227 #2: unresolvedFor tags each entry with its category and the criterion decision; counts partition with no double counting', () => {
  const list = unresolvedFor([mixedReview()], () => 'pr1');
  assert.equal(list.length, 6, 'every finding of the latest review is still listed (historical evidence kept)');
  const by = Object.fromEntries(list.map(f => [f.text, f]));
  assert.equal(by.risk.category, 'finding');
  assert.equal(by['ct cited'].category, 'needs-decision');
  assert.equal(by['ct decided'].category, 'decided');
  assert.equal(by['ct decided'].human_state, 'gap');
  assert.equal(by.nhr.category, 'needs-decision');
  assert.equal(by.nhr.status, 'needs-human-review', 'kept distinct');
  assert.equal(by.rule.category, 'finding');
  assert.equal(by['legacy, status unknown'].category, 'finding');
  assert.deepEqual(CAT.countCategories(list), { findings: 3, needs_decision: 2, decided: 1 });
});

test('11227 #2: requestHistory finding_changes counts findings, needs_decision and decided separately (they sum to the current findings)', () => {
  const fc = requestHistory([mixedReview()])[0].finding_changes;
  assert.deepEqual(fc, { new: 2, still_present: 1, resolved: 1, needs_decision: 2, decided: 1 });
  assert.equal(fc.new + fc.still_present + fc.needs_decision + fc.decided, mixedReview().findings.length);
});

test('11227 #2: the export uses the same categories as the request page (finding_changes and unresolved)', () => {
  const r = mixedReview();
  const x = buildExport({ review: { ...r, created_at: 'x', status: 'in-progress' }, request: { id: 'q', title: 't', mode: 'pre-coding' }, link: null, version: { n: 1, criteria: [] }, diffSha256: 'sha256:0', history: [], exportedAt: 'now' });
  assert.deepEqual(x.review.finding_changes, requestHistory([r])[0].finding_changes);
  assert.deepEqual(x.unresolved.map(f => f.category), unresolvedFor([r], () => 'k').map(f => f.category));
  assert.deepEqual(x.unresolved_counts, { findings: 3, needs_decision: 2, decided: 1 });
});

test('11227 #2 (Worker path): after an AI run the request page, history and export agree: findings exclude cannot-tell, which needs a decision', async () => {
  const ans = invoiceAnswer();
  ans.criteria[0] = { criterion_id: 'C1', status: 'cannot-tell', finding: 'The shown diff does not settle this criterion.', confidence: 'low', citations: [] };
  const h = harness({ user: GH_USER, ai: aiDeps({ steps: [reply(ans)] }) });
  await h.call('POST', '/api/fixtures/seed');
  const rv = h.state.reviews[0];
  assert.equal((await h.call('POST', `/api/reviews/${rv.id}/ai`)).status, 200);
  const page = (await h.call('GET', `/api/requests/${rv.request_id}`)).json;
  const ct = page.unresolved.filter(f => f.kind === 'ai' && f.status === 'cannot-tell');
  assert.ok(ct.length >= 1);
  assert.ok(ct.every(f => f.category === 'needs-decision'));
  const counts = CAT.countCategories(page.unresolved);
  const fc = page.history.at(-1).finding_changes;
  assert.equal(fc.new + fc.still_present, counts.findings);
  assert.equal(fc.needs_decision, counts.needs_decision);
  const exp = (await h.call('GET', `/api/reviews/${rv.id}/export.json`)).json;
  assert.deepEqual(exp.unresolved_counts, counts);
  // A human decision on the cannot-tell criterion moves it out of the active workload (kept as decided evidence).
  await h.call('PUT', `/api/reviews/${rv.id}/items/C1`, { state: 'gap', note: 'checked by hand' });
  const after = (await h.call('GET', `/api/requests/${rv.request_id}`)).json;
  const c1 = after.unresolved.filter(f => f.criterion_id === 'C1' && f.status === 'cannot-tell');
  assert.ok(c1.length >= 1 && c1.every(f => f.category === 'decided' && f.human_state === 'gap'));
  assert.equal(CAT.countCategories(after.unresolved).needs_decision, counts.needs_decision - c1.length);
});
