// KAN-140: re-review a link when the PR head moves, carry decisions over as hints, track findings
// across heads by a stable fingerprint, and the fixture "fix push" (fixture:invoice-js#1 head 2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { harness, fakeGitHub, ghPull, approvedLinked, REQ, HEAD, BASE, PR_URL } from './helpers.js';
import { INVOICE_JS_FIX_DIFF } from '../fixtures/invoice-js-fix.js';
import { findingFingerprint } from '../worker/rereview.js';

const FIX_HEAD_SHORT = '3f9a1c2';
const PUSH = '/api/fixtures/push';

async function seeded(h) {
  const s = (await h.call('POST', '/api/fixtures/seed')).json;
  const q = h.state.requests.find(x => x.id === s.request_id);
  return { reqId: q.id, linkId: q.links[0].id, reviewId: s.review_id };
}

test('fixture fix module is byte-identical to fixtures/invoice-js-fix.diff', () => {
  assert.equal(INVOICE_JS_FIX_DIFF, readFileSync(new URL('../fixtures/invoice-js-fix.diff', import.meta.url), 'utf8'));
  assert.ok(INVOICE_JS_FIX_DIFF.includes('Math.round(discounted * taxPct / 100) + shippingCents'));
  assert.ok(!/Math\.floor|test\.skip/.test(INVOICE_JS_FIX_DIFF));
});

test('fixture push advances fixture:invoice-js#1 to the labelled fix head; refused when fixtures are off; once only; reset clears', async () => {
  const h = harness();
  await seeded(h);
  const p = await h.call('POST', PUSH, { pr_url: 'fixture:invoice-js#1' });
  assert.equal(p.status, 200, JSON.stringify(p.json));
  assert.equal(p.json.fixture, true);
  assert.equal(p.json.revision, 2);
  assert.ok(p.json.head_sha.startsWith(FIX_HEAD_SHORT));
  assert.match(p.json.label, /Fixture/);
  const again = await h.call('POST', PUSH, { pr_url: 'fixture:invoice-js#1' });
  assert.equal(again.status, 409);
  assert.equal(again.json.error.code, 'no_more_revisions');
  assert.equal((await h.call('POST', PUSH, { pr_url: 'fixture:nope#1' })).status, 404);
  assert.equal((await h.call('POST', PUSH, { pr_url: PR_URL })).status, 400);
  await h.call('POST', '/api/workspace/reset');
  assert.equal((await h.call('POST', PUSH, { pr_url: 'fixture:invoice-js#1' })).status, 200, 'reset returns the fixture to head 1');

  const off = harness({ fixtures: false });
  const r = await off.call('POST', PUSH, { pr_url: 'fixture:invoice-js#1' });
  assert.equal(r.status, 403);
  assert.equal(r.json.error.code, 'fixtures_disabled');
});

test('re-review after the fixture fix push: new review on the new head, old one stale "superseded by head", decisions carried as hints only', async () => {
  const h = harness();
  const { reqId, linkId, reviewId } = await seeded(h);
  await h.call('PUT', `/api/reviews/${reviewId}/items/C1`, { state: 'supported', note: 'Shipping branch checked.' });
  await h.call('PUT', `/api/reviews/${reviewId}/items/C2`, { state: 'gap', note: 'Math.floor breaks half-up rounding.' });

  const same = await h.call('POST', `/api/requests/${reqId}/links/${linkId}/rereview`);
  assert.equal(same.status, 200, JSON.stringify(same.json));
  assert.equal(same.json.changed, false);
  assert.equal(h.state.reviews.length, 1, 'unchanged head creates no review');

  await h.call('POST', PUSH, { pr_url: 'fixture:invoice-js#1' });
  const rr = await h.call('POST', `/api/requests/${reqId}/links/${linkId}/rereview`);
  assert.equal(rr.status, 201, JSON.stringify(rr.json));
  assert.equal(rr.json.changed, true);
  const nv = rr.json.review;
  assert.ok(nv.head_sha.startsWith(FIX_HEAD_SHORT));
  assert.equal(nv.version, 1, 'same request version');
  assert.equal(nv.previous_review_id, reviewId);
  assert.equal(nv.stale, false);
  assert.equal(nv.fixture, true);
  assert.notEqual(nv.link_id, linkId, 'the new head is bound by a new link');
  assert.equal(rr.json.link.pr.head_sha, nv.head_sha);

  // decisions: reset to Open, previous kept as a hint naming the old head
  for (const it of nv.items) assert.equal(it.human.state, 'open');
  assert.equal(nv.status, 'open');
  const c1 = nv.items.find(i => i.criterion_id === 'C1');
  assert.equal(c1.previous.state, 'supported');
  assert.equal(c1.previous.note, 'Shipping branch checked.');
  assert.equal(c1.previous.head_sha, h.state.reviews.find(r => r.id === reviewId).head_sha);
  assert.equal(c1.previous.review_id, reviewId);
  assert.equal(nv.items.find(i => i.criterion_id === 'C3').previous, null, 'an Open decision is not carried');

  // findings: rule flag (C3 test.skip), deterministic test check (same skip, KAN-143 slice A) and fixture AI-format finding (C2 Math.floor) resolved
  assert.equal(nv.findings.length, 0, JSON.stringify(nv.findings));
  const resolved = nv.resolved_findings;
  assert.deepEqual(resolved.map(f => [f.kind, f.criterion_id, f.change]).sort(), [['check', 'C3', 'resolved'], ['fixture', 'C2', 'resolved'], ['rule', 'C3', 'resolved']]);
  for (const f of resolved) assert.match(f.fingerprint, /^fp_[0-9a-f]{16}$/);
  assert.deepEqual(nv.finding_changes, { new: 0, still_present: 0, resolved: 3, not_rechecked: 0 });

  // old review: stale with the superseded reason; evidence and decisions kept
  const old = (await h.call('GET', `/api/reviews/${reviewId}`)).json.review;
  assert.equal(old.stale, true);
  assert.equal(old.stale_reason, `superseded by head ${FIX_HEAD_SHORT}`);
  assert.equal(old.superseded_by, nv.id);
  assert.equal(old.items.find(i => i.criterion_id === 'C2').human.state, 'gap');
  assert.equal((await h.call('PUT', `/api/reviews/${reviewId}/items/C3`, { state: 'gap', note: 'too late' })).status, 409);

  // the diff of the new review is the fix diff
  assert.equal((await h.call('GET', `/api/reviews/${nv.id}/diff`)).text, INVOICE_JS_FIX_DIFF);

  // re-review from the old link resolves to the newest link of the same PR: nothing changed now
  const third = await h.call('POST', `/api/requests/${reqId}/links/${linkId}/rereview`);
  assert.equal(third.status, 200);
  assert.equal(third.json.changed, false);
  assert.equal(third.json.review.id, nv.id);
});

test('starting a review on the old fixture link after the push fails like GitHub (head_moved); re-review is the way forward', async () => {
  const h = harness();
  const { reqId, linkId } = await seeded(h);
  await h.call('POST', PUSH, { pr_url: 'fixture:invoice-js#1' });
  const r = await h.call('POST', '/api/reviews', { request_id: reqId, link_id: linkId });
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, 'head_moved');
  assert.match(r.json.error.message, /Re-review/);
});

test('re-review is refused when the link is bound to an older version than the approved one', async () => {
  const h = harness();
  const { reqId, linkId } = await seeded(h);
  const q = h.state.requests[0];
  await h.call('POST', `/api/requests/${reqId}/versions`, { description: 'x', criteria: [...q.versions[0].criteria, 'A new criterion.'], exclusions: [] });
  await h.call('POST', `/api/requests/${reqId}/approve`, { version: 2 });
  await h.call('POST', PUSH, { pr_url: 'fixture:invoice-js#1' });
  const r = await h.call('POST', `/api/requests/${reqId}/links/${linkId}/rereview`);
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, 'version_superseded');
  assert.match(r.json.error.message, /v2/);
  assert.equal((await h.call('POST', `/api/requests/${reqId}/links/lnk_nope00000000/rereview`)).status, 404);
});

// ---- GitHub path: head moves between calls; findings new / still present / resolved
const NEW_HEAD = 'c'.repeat(40);
const skipDiff = (extra = []) => [
  'diff --git a/test/a.test.js b/test/a.test.js',
  'index 1111111..2222222 100644',
  '--- a/test/a.test.js',
  '+++ b/test/a.test.js',
  `@@ -1,1 +1,${2 + extra.length} @@`,
  " test('a', () => {});",
  "+test.skip('b', () => {});",
  ...extra.map(e => '+' + e),
  '',
].join('\n');
const CI_BLOCK = [
  'diff --git a/.github/workflows/ci.yml b/.github/workflows/ci.yml',
  'index 3333333..4444444 100644',
  '--- a/.github/workflows/ci.yml',
  '+++ b/.github/workflows/ci.yml',
  '@@ -1,1 +1,1 @@',
  '-on: push',
  '+on: [push, pull_request]',
  '',
].join('\n');

function movingGitHub() {
  const s = { head: HEAD, diff: skipDiff() };
  const gh = fakeGitHub({
    'https://api.github.com/repos/octo/demo/pulls/7|json': () => ({ status: 200, body: ghPull({ head: { sha: s.head } }) }),
    'https://api.github.com/repos/octo/demo/pulls/7|diff': () => ({ status: 200, body: s.diff }),
  });
  return { s, gh };
}
const CRIT = { ...REQ, criteria: ['Existing tests keep running; none are skipped.', 'The CI workflow also runs on pull requests.'] };

test('GitHub re-review: still-present and new findings; Unresolved list and review history on the request page', async () => {
  const { s, gh } = movingGitHub();
  const h = harness({ fetchGitHub: gh });
  const { id, linkId } = await approvedLinked(h, CRIT);
  const r1 = (await h.call('POST', '/api/reviews', { request_id: id, link_id: linkId })).json.review;
  // KAN-143 slice A: the added test.skip is both a rule hint and a deterministic test-check finding; the rule findings are compared below.
  const noCheck = xs => xs.filter(f => f.kind !== 'check');
  assert.deepEqual(r1.findings.map(f => [f.kind, f.criterion_id]), [['rule', 'C1'], ['check', 'C1']]);
  await h.call('PUT', `/api/reviews/${r1.id}/items/C1`, { state: 'gap', note: 'A test is skipped.' });

  s.head = NEW_HEAD;
  s.diff = skipDiff(["test('c', () => {});"]) + CI_BLOCK; // skip still there (moved line set), CI file new
  const before = gh.calls.length;
  const rr = await h.call('POST', `/api/requests/${id}/links/${linkId}/rereview`);
  assert.equal(rr.status, 201, JSON.stringify(rr.json));
  assert.ok(gh.calls.length - before <= 4, `GitHub calls for one re-review: ${gh.calls.length - before}`);
  const r2 = rr.json.review;
  assert.equal(r2.head_sha, NEW_HEAD);
  const byKind = Object.fromEntries(noCheck(r2.findings).map(f => [f.criterion_id, f.change]));
  assert.deepEqual(r2.findings.filter(f => f.kind === 'check').map(f => [f.criterion_id, f.change]), [['C1', 'still-present']]);
  assert.deepEqual(byKind, { C1: 'still-present', C2: 'new' });
  assert.deepEqual(r2.finding_changes, { new: 1, still_present: 2, resolved: 0, not_rechecked: 0 });
  const stillFp = noCheck(r2.findings).find(f => f.criterion_id === 'C1').fingerprint;
  assert.equal(stillFp, r1.findings[0].fingerprint ?? h.state.reviews.find(r => r.id === r1.id).findings[0].fingerprint);
  assert.equal(h.state.reviews.find(r => r.id === r1.id).stale_reason, 'superseded by head ccccccc');

  const page = (await h.call('GET', `/api/requests/${id}`)).json;
  assert.deepEqual(noCheck(page.unresolved).map(f => [f.criterion_id, f.change, f.review_id, f.head_sha]).sort(),
    [['C1', 'still-present', r2.id, NEW_HEAD], ['C2', 'new', r2.id, NEW_HEAD]]);
  assert.equal(page.history.length, 2);
  assert.deepEqual(page.history.map(x => x.head_sha), [HEAD, NEW_HEAD], 'oldest first');
  assert.equal(page.history[0].superseded_by, r2.id);
  assert.equal(page.history[0].stale, true);
  assert.deepEqual(page.history[0].coverage, { items: 2, supported: 0, gap: 1, open: 1, not_applicable: 0 });
  assert.deepEqual(page.history[1].finding_changes, { new: 1, still_present: 2, resolved: 0, needs_decision: 0, decided: 0, not_rechecked: 0 }); // + 11227 #2 categories; + the test check
  assert.ok(page.history[1].created_at > page.history[0].created_at);
  assert.equal(page.history[1].base_sha, BASE);

  // a third head that removes the skip: C1 resolved; unresolved shows only C2 (still present)
  s.head = 'd'.repeat(40);
  s.diff = skipDiff().replace("+test.skip('b'", "+test('b'") + CI_BLOCK;
  const r3 = (await h.call('POST', `/api/requests/${id}/links/${linkId}/rereview`)).json.review;
  assert.deepEqual(r3.findings.map(f => [f.criterion_id, f.change]), [['C2', 'still-present']]);
  assert.deepEqual(r3.resolved_findings.map(f => [f.kind, f.criterion_id, f.change]).sort(), [['check', 'C1', 'resolved'], ['rule', 'C1', 'resolved']]);
  const page3 = (await h.call('GET', `/api/requests/${id}`)).json;
  assert.deepEqual(page3.unresolved.map(f => [f.criterion_id, f.change]), [['C2', 'still-present']]);
  assert.equal(page3.history.length, 3);
});

test('evidence on the superseded review is kept but refused afterwards; reviewSummary carries superseded_by', async () => {
  const { s, gh } = movingGitHub();
  const h = harness({ fetchGitHub: gh });
  const { id, linkId } = await approvedLinked(h, CRIT);
  const r1 = (await h.call('POST', '/api/reviews', { request_id: id, link_id: linkId })).json.review;
  const ev = { schema: 'qb-review-evidence/1', binding: { status: 'bound', base_sha: BASE, head_sha: HEAD, run_id: 'run-1' }, criteria: [{ id: 'C1', title: CRIT.criteria[0], automated: { status: 'passed', source: 'executed-check', evidence: 'ok' } }] };
  assert.equal((await h.call('POST', `/api/reviews/${r1.id}/evidence`, ev)).status, 200);
  s.head = NEW_HEAD;
  const r2 = (await h.call('POST', `/api/requests/${id}/links/${linkId}/rereview`)).json.review;
  const old = (await h.call('GET', `/api/reviews/${r1.id}`)).json.review;
  assert.equal(old.qb_evidence.matches_link, true, 'old evidence still shown');
  assert.equal(old.items[0].automated.reported.status, 'passed', 'old evidence still shown as reported by the file');
  assert.equal(old.items[0].automated.status, 'unknown');
  assert.equal(old.superseded_by, r2.id);
  assert.equal(r2.qb_evidence, null, 'evidence never carries to a new head');
  assert.equal(r2.items[0].automated, null);
  assert.equal((await h.call('POST', `/api/reviews/${r1.id}/evidence`, ev)).status, 409);
  const list = (await h.call('GET', '/api/reviews')).json.reviews;
  assert.equal(list.find(x => x.id === r1.id).superseded_by, r2.id);
  assert.equal(list.find(x => x.id === r2.id).previous_review_id, r1.id);
});

test('finding fingerprint: kind + criterion + normalized text + file; line numbers and whitespace do not matter', async () => {
  const base = { kind: 'rule', criterion_id: 'C3', file: 'test/invoice.test.js', line: 5, text: 'Potential disabled or focused test · test/invoice.test.js' };
  const fp = await findingFingerprint(base);
  assert.match(fp, /^fp_[0-9a-f]{16}$/);
  assert.equal(await findingFingerprint({ ...base, line: 9, id: 'fnd_other' }), fp);
  assert.equal(await findingFingerprint({ ...base, text: '  potential DISABLED or focused   test · test/invoice.test.js ' }), fp);
  assert.notEqual(await findingFingerprint({ ...base, kind: 'ai' }), fp);
  assert.notEqual(await findingFingerprint({ ...base, criterion_id: 'C2' }), fp);
  assert.notEqual(await findingFingerprint({ ...base, file: 'test/other.test.js' }), fp);
  assert.notEqual(await findingFingerprint({ ...base, text: 'Something else' }), fp);
  // a cited line number inside the text (e.g. "src/a.js:12") does not change the fingerprint
  assert.equal(await findingFingerprint({ ...base, text: 'Cited at line 12' }), await findingFingerprint({ ...base, text: 'Cited at line 14' }));
});

test('every new review stores a fingerprint on each finding', async () => {
  const h = harness();
  await seeded(h);
  for (const f of h.state.reviews[0].findings) assert.match(f.fingerprint, /^fp_[0-9a-f]{16}$/);
});
