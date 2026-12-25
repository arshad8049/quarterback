// KAN-143 slice A: the deterministic C4 test check runs in EVERY review (AI off included), through the real producer
// path: POST /api/reviews -> createReview -> analyzeTestChanges, with a fake GitHub serving the C4 fixture diffs.
// No model, no network, no key. Also: `no-tests` stops firing on PRs that change no source code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { harness, fakeGitHub, approvedLinked, REQ } from './helpers.js';
import { parsePatch, ruleFlags } from '../worker/diffrules.js';
import { findingCategory, countCategories } from '../public/js/categories.js';
import { verifyExportJson, verifyExportText } from '../worker/rereview.js';

const FX = new URL('./fixtures/c4/', import.meta.url);
const read = (n) => fs.readFileSync(new URL(n, FX), 'utf8');
const LABEL = 'Test check (deterministic)';
const TEST_REQ = { ...REQ, criteria: ['Orders over $50 ship free; otherwise shipping is $5.99.', 'Existing tests keep running; none are skipped or removed.'] };

async function reviewOf(diff, body = TEST_REQ) {
  const gh = fakeGitHub({ 'https://api.github.com/repos/octo/demo/pulls/7|diff': () => ({ status: 200, body: diff }) });
  const h = harness({ fetchGitHub: gh });
  const { id, linkId } = await approvedLinked(h, body);
  const r = await h.call('POST', '/api/reviews', { request_id: id, link_id: linkId });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return { h, review: r.json.review };
}
const checks = (r) => r.findings.filter((f) => f.kind === 'check');

test('s3 deleted test: one deterministic at-risk check finding, cited on the old side, tied to the test criterion; AI stays off', async () => {
  const { review } = await reviewOf(read('s3-test-deleted.diff'));
  assert.equal(review.ai_status, 'disabled');
  const c = checks(review);
  assert.equal(c.length, 1);
  assert.equal(c[0].label, LABEL);
  assert.equal(c[0].status, 'at-risk');
  assert.equal(c[0].check_kind, 'removed');
  assert.equal(c[0].file, 'test/math.test.js');
  assert.equal(c[0].line, 14);
  assert.equal(c[0].side, 'old');
  assert.equal(c[0].criterion_id, 'C2', 'tied to the criterion about tests');
  assert.match(c[0].text, /mul by zero is zero/);
  assert.equal(findingCategory(c[0], 'open'), 'finding');
});

test('s6 deleted assertion and s7 removed Python test: at-risk with citations', async () => {
  const a = checks((await reviewOf(read('s6-assertion-deleted.diff'))).review);
  assert.deepEqual(a.map((f) => [f.check_kind, f.status, f.file, f.line, f.side]), [['assertion-removed', 'at-risk', 'test/math.test.js', 7, 'old']]);
  const p = checks((await reviewOf(read('s7-py-test-removed.diff'))).review);
  assert.deepEqual(p.map((f) => [f.check_kind, f.status, f.file, f.line, f.side]), [['removed', 'at-risk', 'tests/test_stock.py', 9, 'old']]);
  assert.match(p[0].text, /test_no_reorder_at_threshold/);
});

test('skip and only markers (s4, s5, s8) are at-risk on the new side', async () => {
  for (const [n, kind, file, line] of [['s4-skip-added', 'disabled', 'test/math.test.js', 14], ['s5-only-added', 'focused', 'test/math.test.js', 5], ['s8-pytest-skip-added', 'disabled', 'tests/test_stock.py', 9]]) {
    const c = checks((await reviewOf(read(n + '.diff'))).review);
    assert.deepEqual(c.map((f) => [f.check_kind, f.status, f.file, f.line, f.side]), [[kind, 'at-risk', file, line, 'new']], n);
  }
});

test('renames and updated expectations are not removals: s1, s2, pr3 produce no check finding', async () => {
  for (const n of ['s1-pure-rename', 's2-rename-updated-expectation', 'pr3-replay-add-shipping', 'pr4-tax-rate-update']) {
    assert.equal(checks((await reviewOf(read(n + '.diff'))).review).length, 0, n);
  }
});

test('s9 test moved to another file: low confidence routes to a person (needs-human-review, a decision, not a defect total)', async () => {
  const c = checks((await reviewOf(read('s9-moved-to-other-file.diff'))).review);
  assert.equal(c.length, 1);
  assert.equal(c[0].status, 'needs-human-review');
  assert.equal(c[0].check_kind, 'moved');
  assert.equal(c[0].file, 'test/zero.test.js');
  assert.equal(c[0].side, 'new');
  assert.equal(findingCategory(c[0], 'open'), 'needs-decision');
  assert.equal(findingCategory(c[0], 'supported'), 'decided');
  assert.deepEqual(countCategories(c, () => 'open'), { findings: 0, needs_decision: 1, decided: 0 });
});

test('no criterion about tests: check findings are diff-wide (criterion_id null), still reported', async () => {
  const c = checks((await reviewOf(read('s3-test-deleted.diff'), REQ)).review);
  assert.equal(c.length, 1);
  assert.equal(c[0].criterion_id, null);
});

test('a test file in a language Cadence does not parse: no claim is made, and the stored summary says it was not analysed', async () => {
  const go = ['diff --git a/pkg/math_test.go b/pkg/math_test.go', '--- a/pkg/math_test.go', '+++ b/pkg/math_test.go', '@@ -1,4 +1,1 @@', ' package math', '-func TestMul(t *testing.T) {', '-  if Mul(2, 3) != 6 { t.Fail() }', '-}', ''].join('\n');
  const { review } = await reviewOf(go);
  assert.equal(checks(review).length, 0, 'no fabricated claim');
  assert.ok(review.test_check && review.test_check.analysis, 'summary stored');
  assert.equal(review.test_check.analysis.confidence, 'low');
  assert.match(review.test_check.analysis.notes.join(' '), /does not parse/);
});

test('no test files changed: no check finding and the summary says nothing was compared (never an all-clear)', async () => {
  const { review } = await reviewOf(['diff --git a/src/a.js b/src/a.js', '--- a/src/a.js', '+++ b/src/a.js', '@@ -1 +1 @@', '-a', '+b', ''].join('\n'));
  assert.equal(checks(review).length, 0);
  assert.deepEqual(review.test_check.analysis.files, []);
});

test('exports: JSON keeps check findings with status, side and kind, a test_check summary, per-criterion checks; text says what was analysed; both digests verify', async () => {
  const { h, review } = await reviewOf(read('s3-test-deleted.diff'));
  const json = (await h.call('GET', `/api/reviews/${review.id}/export.json`)).json;
  assert.equal((await verifyExportJson(json)).ok, true);
  const c2 = json.criteria.find((k) => k.id === 'C2');
  assert.equal(c2.check.length, 1);
  assert.deepEqual([c2.check[0].kind, c2.check[0].status, c2.check[0].check_kind, c2.check[0].side, c2.check[0].line], ['check', 'at-risk', 'removed', 'old', 14]);
  assert.ok(json.test_check && json.test_check.analysis.lost_coverage === true);
  assert.equal(json.unresolved_counts.findings >= 1, true);
  const text = (await h.call('GET', `/api/reviews/${review.id}/export`)).text;
  assert.equal((await verifyExportText(text)).ok, true);
  assert.match(text, /Test check \(1 test file; confidence high\): lost coverage found/);
  assert.match(text, /\[Test check \(deterministic\)\] test\/math\.test\.js:14 \(old side\)/);
});

test('re-review: a check finding that is fixed on the new head is resolved; one still there is still present', async () => {
  const diffs = [read('s3-test-deleted.diff'), read('s1-pure-rename.diff')];
  let n = 0;
  const heads = ['a'.repeat(40), 'c'.repeat(40)];
  const gh = fakeGitHub({
    'https://api.github.com/repos/octo/demo/pulls/7|diff': () => ({ status: 200, body: diffs[Math.min(n, 1)] }),
  });
  const h = harness({ fetchGitHub: gh });
  const { id, linkId } = await approvedLinked(h, TEST_REQ);
  const r1 = (await h.call('POST', '/api/reviews', { request_id: id, link_id: linkId })).json.review;
  assert.equal(checks(r1).length, 1);
  assert.ok(heads.length === 2);
  n = 1;
  // The fix head: fake GitHub now serves a new head sha for the PR JSON.
  const gh2 = fakeGitHub({
    'https://api.github.com/repos/octo/demo/pulls/7|json': () => ({ status: 200, body: { number: 7, title: 't', body: '', state: 'open', html_url: 'https://github.com/octo/demo/pull/7', additions: 1, deletions: 1, changed_files: 1, user: { login: 'octocat' }, head: { sha: heads[1] }, base: { sha: 'b'.repeat(40) } } }),
    'https://api.github.com/repos/octo/demo/pulls/7|diff': () => ({ status: 200, body: diffs[1] }),
  });
  h.deps.fetchGitHub = gh2;
  const rr = await h.call('POST', `/api/requests/${id}/links/${linkId}/rereview`);
  assert.ok(rr.status === 200 || rr.status === 201, JSON.stringify(rr.json));
  const r2 = rr.json.review;
  assert.equal(checks(r2).length, 0);
  assert.equal((r2.resolved_findings || []).filter((f) => f.kind === 'check').length, 1, 'the removed-test finding is resolved on the fix head');
});

test('no-tests: silent on docs/config-only PRs; still flagged when source code changes with no test additions', () => {
  const docs = ['diff --git a/README.md b/README.md', '--- a/README.md', '+++ b/README.md', '@@ -1 +1 @@', '-a', '+b',
    'diff --git a/.prettierrc b/.prettierrc', '--- a/.prettierrc', '+++ b/.prettierrc', '@@ -1 +1 @@', '-{}', '+{ }', ''].join('\n');
  assert.ok(!ruleFlags(parsePatch(docs), { tests: true }).some((f) => f.kind === 'no-tests'), 'docs/config only: no no-tests flag');
  const src = ['diff --git a/src/a.py b/src/a.py', '--- a/src/a.py', '+++ b/src/a.py', '@@ -1 +1 @@', '-a = 1', '+a = 2', ''].join('\n');
  const f = ruleFlags(parsePatch(src), { tests: true }).find((x) => x.kind === 'no-tests');
  assert.ok(f, 'source changed, no test additions: flagged');
  assert.match(f.text, /source/i);
});
