// KAN-150 slice 2: opt-in inline review comments and reviewer-authored suggestions. Every post is previewed and
// explicitly confirmed; a batch is ONE pull request review with event COMMENT (never APPROVE or REQUEST_CHANGES).
// Suggested changes come only from text the human reviewer typed in Cadence, never from model output.
// Fakes only (ghfakes.js): no network. The flag CADENCE_GITHUB_WRITE is off unless a test turns it on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, HEAD, HEAD2 } from './ghfakes.js';
import { reviewCommentsPayload, rightSideLines } from '../worker/comments.js';

const ON = { envOver: { CADENCE_GITHUB_WRITE: 'on' } };
// test/math.test.js: line 1 context, line 2 an added test.skip (a rule finding on C2), line 3 added.
const SKIP_DIFF = [
  'diff --git a/test/math.test.js b/test/math.test.js', '--- a/test/math.test.js', '+++ b/test/math.test.js',
  '@@ -1,2 +1,3 @@', " import { test } from 'node:test';", "-test('math', () => {});", "+test.skip('math', () => {});", '+// later', '',
].join('\n');

async function aliceWithFinding(t) {
  t.world.diffText = SKIP_DIFF;
  const a = t.jar();
  await t.signIn(a, 'code-alice');
  const app = (await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } })).json.repo;
  const q = (await a.json('/api/requests', { method: 'POST', body: { title: 'Ship it', description: '', criteria: ['works', 'keeps the tests running'], repo_id: app.id } })).json.request;
  await a.json(`/api/requests/${q.id}/approve`, { method: 'POST', body: { version: 1 } });
  const link = (await a.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: 'https://github.com/alice/app/pull/7' } })).json.link;
  const rev = (await a.json('/api/reviews', { method: 'POST', body: { request_id: q.id, link_id: link.id } })).json.review;
  const f = rev.findings.find(x => x.file === 'test/math.test.js' && x.line === 2);
  assert.ok(f, 'fixture: a rule finding on test/math.test.js:2 ' + JSON.stringify(rev.findings));
  return { a, q, link, rev, f };
}
const reviewPosts = t => t.world.calls.filter(c => c.method === 'POST' && /\/pulls\/\d+\/reviews$/.test(c.url));
const preview = (a, id, body) => a.json(`/api/reviews/${id}/github-comments/preview`, { method: 'POST', body });
// KAN-150 senior 11323: a confirm carries the reference of a preview of the same selection. post() previews the
// selection first (as the UI does) when the body confirms without a reference; postRaw() sends exactly the body given.
const postRaw = (a, id, body) => a.json(`/api/reviews/${id}/github-comments`, { method: 'POST', body });
async function post(a, id, body) {
  if (!body || body.confirm !== true || 'preview_ref' in body) return postRaw(a, id, body);
  const p = await preview(a, id, { comments: body.comments });
  return postRaw(a, id, { ...body, preview_ref: p.json && p.json.preview ? p.json.preview.ref : undefined });
}
const ghWrites = (t, since = 0) => t.world.calls.slice(since).filter(c => c.method !== 'GET');
// Puts a finding straight into the stored review (as a producer that cites the old side would), via the live DO.
function injectFinding(t, revId, f) {
  for (const o of t.ns.objects.values()) {
    const r = o.instance && o.instance.state && (o.instance.state.reviews || []).find(x => x.id === revId);
    if (r) { r.findings.push(f); return; }
  }
  throw new Error('review not loaded');
}

test('KAN-150 comments: flag off (default) refuses preview and post; guests refused even with the flag on', async () => {
  const t = await setup();
  try {
    const { a, rev, f } = await aliceWithFinding(t);
    for (const r of [await preview(a, rev.id, { comments: [{ finding_id: f.id }] }), await post(a, rev.id, { confirm: true, comments: [{ finding_id: f.id }] })]) {
      assert.equal(r.status, 403); assert.equal(r.json.error.code, 'github_write_disabled');
    }
    assert.equal(reviewPosts(t).length, 0);
  } finally { t.restore(); }
  const t2 = await setup(ON);
  try {
    const g = t2.jar();
    await g.json('/api/fixtures/seed', { method: 'POST' });
    const fx = (await g.json('/api/reviews')).json.reviews[0];
    const r = await post(g, fx.id, { confirm: true, comments: [{ finding_id: 'x' }] });
    assert.equal(r.status, 401); assert.equal(r.json.error.code, 'not_signed_in');
    assert.equal(reviewPosts(t2).length, 0);
  } finally { t2.restore(); }
});

test('KAN-150 comments: preview shows the exact COMMENT review (inline on file:line of the reviewed head); post needs confirm', async () => {
  const t = await setup(ON);
  try {
    const { a, rev, f } = await aliceWithFinding(t);
    const p = await preview(a, rev.id, { comments: [{ finding_id: f.id }] });
    assert.equal(p.status, 200, JSON.stringify(p.json));
    const rv = p.json.review;
    assert.equal(rv.event, 'COMMENT'); assert.equal(rv.commit_id, HEAD);
    assert.equal(rv.comments.length, 1);
    assert.deepEqual([rv.comments[0].path, rv.comments[0].line, rv.comments[0].side], ['test/math.test.js', 2, 'RIGHT']);
    assert.match(rv.comments[0].body, /Potential disabled or focused test/);
    assert.match(rv.comments[0].body, /\/reviews\/rev_/, 'links back to the review');
    assert.doesNotMatch(rv.comments[0].body, /```suggestion/, 'no suggestion unless the reviewer wrote one');
    assert.equal(reviewPosts(t).length, 0, 'preview never writes');
    const no = await post(a, rev.id, { comments: [{ finding_id: f.id }] });
    assert.equal(no.status, 400); assert.equal(no.json.error.code, 'confirmation_required');
    assert.equal(reviewPosts(t).length, 0);
  } finally { t.restore(); }
});

test('KAN-150 comments: post creates ONE pull request review with event COMMENT via the installation token; ids stored and evented', async () => {
  const t = await setup(ON);
  try {
    const { a, rev, f } = await aliceWithFinding(t);
    const r = await post(a, rev.id, { confirm: true, comments: [{ finding_id: f.id, suggestion: "test('math', () => {});" }] });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    const posts = reviewPosts(t);
    assert.equal(posts.length, 1);
    assert.match(posts[0].url, /\/repos\/alice\/app\/pulls\/7\/reviews$/);
    assert.match(posts[0].auth, /^Bearer inst-9001-/, 'installation token, never the user token');
    const sent = JSON.parse(posts[0].body);
    assert.equal(sent.event, 'COMMENT');
    assert.ok(!['APPROVE', 'REQUEST_CHANGES'].includes(sent.event));
    assert.equal(sent.commit_id, HEAD);
    assert.match(sent.comments[0].body, /```suggestion\ntest\('math', \(\) => \{\}\);\n```/);
    assert.equal(r.json.posted.length, 1);
    assert.equal(r.json.posted[0].comment_id, 70011);
    const got = (await a.json(`/api/reviews/${rev.id}`)).json.review;
    assert.equal(got.github_comments.length, 1);
    assert.deepEqual([got.github_comments[0].comment_id, got.github_comments[0].head_sha, got.github_comments[0].suggestion, got.github_comments[0].by], [70011, HEAD, true, 'alice']);
    assert.ok((await a.json('/api/overview')).json.recent.some(e => e.type === 'review.commented' && e.ref === rev.id));
  } finally { t.restore(); }
});

test('KAN-150 comments: duplicates return the existing comment id with no second POST (per review, finding fingerprint and head)', async () => {
  const t = await setup(ON);
  try {
    const { a, rev, f } = await aliceWithFinding(t);
    const one = await post(a, rev.id, { confirm: true, comments: [{ finding_id: f.id }] });
    const two = await post(a, rev.id, { confirm: true, comments: [{ finding_id: f.id }] });
    assert.equal(two.status, 200); assert.equal(two.json.duplicate, true);
    assert.equal(two.json.skipped[0].comment_id, one.json.posted[0].comment_id);
    assert.equal(reviewPosts(t).length, 1);
    const p = await preview(a, rev.id, { comments: [{ finding_id: f.id }] });
    assert.equal(p.json.review, null, 'nothing left to post');
    assert.equal(p.json.skipped[0].comment_id, one.json.posted[0].comment_id);
  } finally { t.restore(); }
});

test('KAN-150 comments: permission denied (403 or 404) -> write_permission_missing naming Pull requests; nothing stored', async () => {
  for (const status of [403, 404]) {
    const t = await setup(ON);
    try {
      const { a, rev, f } = await aliceWithFinding(t);
      t.world.reviewStatus = status;
      const r = await post(a, rev.id, { confirm: true, comments: [{ finding_id: f.id }] });
      assert.equal(r.status, 403, `${status}`); assert.equal(r.json.error.code, 'write_permission_missing');
      assert.match(r.json.error.message, /Pull requests/); assert.match(r.json.error.message, /keep working/);
      assert.deepEqual((await a.json(`/api/reviews/${rev.id}`)).json.review.github_comments ?? [], []);
    } finally { t.restore(); }
  }
});

test('KAN-150 comments: head moved -> 409 head_moved with no POST; stale review -> review_stale; unknown finding -> 404', async () => {
  const t = await setup(ON);
  try {
    const { a, q, rev, f } = await aliceWithFinding(t);
    const missing = await post(a, rev.id, { confirm: true, comments: [{ finding_id: 'fnd_nope' }] });
    assert.equal(missing.status, 404); assert.equal(missing.json.error.code, 'finding_not_found');
    t.world.pulls['alice/app'][0].head = { sha: HEAD2 };
    const r = await post(a, rev.id, { confirm: true, comments: [{ finding_id: f.id }] });
    assert.equal(r.status, 409); assert.equal(r.json.error.code, 'head_moved');
    assert.equal(reviewPosts(t).length, 0);
    await a.json(`/api/requests/${q.id}/versions`, { method: 'POST', body: { n: 2, criteria: ['works', 'keeps the tests running', 'more'] } });
    const s = await post(a, rev.id, { confirm: true, comments: [{ finding_id: f.id }] });
    assert.equal(s.status, 409); assert.equal(s.json.error.code, 'review_stale');
    assert.equal(reviewPosts(t).length, 0);
  } finally { t.restore(); }
});

test('KAN-150 comments: rightSideLines covers added and context lines only', () => {
  const m = rightSideLines(SKIP_DIFF);
  assert.deepEqual([...m.get('test/math.test.js')].sort(), [1, 2, 3]);
});

test('KAN-150 comments payload: line not in the diff -> line_not_in_diff; diff-wide findings have no line; suggestions are reviewer text only and redaction-safe', () => {
  const review = { id: 'rev_1', head_sha: HEAD, version: 1, findings: [
    { id: 'f1', fingerprint: 'fp1', kind: 'rule', file: 'test/math.test.js', line: 2, text: 'Potential disabled test', criterion_id: 'C2' },
    { id: 'f2', fingerprint: 'fp2', kind: 'rule', file: 'test/math.test.js', line: 40, text: 'Somewhere else', criterion_id: 'C2' },
    { id: 'f3', fingerprint: 'fp3', kind: 'rule', file: null, line: null, text: 'No additions in recognized test paths.', criterion_id: 'C2' },
    { id: 'f4', fingerprint: 'fp4', kind: 'ai', file: 'test/math.test.js', line: 3, text: 'Model says: replace with x()', criterion_id: 'C1', proposed_fix: 'x()' },
  ] };
  const build = comments => reviewCommentsPayload({ review, request: { title: 'Ship it' }, diff: SKIP_DIFF, comments, origin: 'https://cadence.example' });
  assert.throws(() => build([{ finding_id: 'f2' }]), e => e.code === 'line_not_in_diff' && e.status === 409);
  assert.throws(() => build([{ finding_id: 'f3' }]), e => e.code === 'line_not_in_diff');
  assert.throws(() => build([{ finding_id: 'f1', suggestion: "const API_KEY = 'DEMO_VALUE_ONLY';" }]), e => e.code === 'invalid_input' && /secret/i.test(e.message));
  assert.throws(() => build([{ finding_id: 'f1', suggestion: 'a\n```\nb' }]), e => e.code === 'invalid_input');
  assert.throws(() => build([]), e => e.code === 'invalid_input');
  const ai = build([{ finding_id: 'f4' }]);
  assert.doesNotMatch(ai.comments[0].body, /```suggestion/, 'model output is never turned into a suggestion');
  assert.match(ai.comments[0].body, /AI \(advisory\)/);
  const secret = 'ghp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8';
  const red = reviewCommentsPayload({ review: { ...review, findings: [{ ...review.findings[0], text: `token ${secret}` }] }, request: {}, diff: SKIP_DIFF, comments: [{ finding_id: 'f1' }], origin: '' });
  assert.doesNotMatch(JSON.stringify(red), new RegExp(secret));
  assert.equal(red.event, 'COMMENT');
});

// ---------------------------------------------------------------- senior 11323
// test/math.test.js: old line 1 deleted and replaced at new line 1 by unrelated code; line 2 context; line 3 a genuine addition.
const REPLACE_DIFF = [
  'diff --git a/test/math.test.js b/test/math.test.js', '--- a/test/math.test.js', '+++ b/test/math.test.js',
  '@@ -1,2 +1,3 @@', "-test('adds', () => assert.equal(add(1, 1), 2));", '+const unrelated = 1;', " import { test } from 'node:test';", "+test.skip('math', () => {});", '',
].join('\n');

test('KAN-150 11323 old-side citations: deletion with a same-number replacement is refused (old_side_citation); context and genuine additions post on RIGHT', () => {
  const review = { id: 'rev_o', head_sha: HEAD, version: 1, findings: [
    { id: 'o1', fingerprint: 'fo1', kind: 'removed', side: 'old', file: 'test/math.test.js', line: 1, text: "test 'adds' removed" },
    { id: 'o2', fingerprint: 'fo2', kind: 'ai', side: 'LEFT', status: 'at-risk', file: 'test/math.test.js', line: 1, text: 'Assertion removed' },
    { id: 'n1', fingerprint: 'fn1', kind: 'rule', file: 'test/math.test.js', line: 1, text: 'New code at line 1' },
    { id: 'c2', fingerprint: 'fc2', kind: 'rule', side: 'new', file: 'test/math.test.js', line: 2, text: 'Context line' },
    { id: 'a3', fingerprint: 'fa3', kind: 'rule', file: 'test/math.test.js', line: 3, text: 'Potential disabled test' },
  ] };
  const build = comments => reviewCommentsPayload({ review, request: { title: 'T' }, diff: REPLACE_DIFF, comments, origin: '' });
  for (const id of ['o1', 'o2']) {
    assert.throws(() => build([{ finding_id: id }]), e => e.code === 'old_side_citation' && e.status === 409 && /old side/i.test(e.message), id);
    assert.throws(() => build([{ finding_id: 'a3' }, { finding_id: id }]), e => e.code === 'old_side_citation', 'one old-side finding refuses the whole batch');
    assert.throws(() => build([{ finding_id: id, suggestion: 'x' }]), e => e.code === 'old_side_citation');
  }
  const ok = build([{ finding_id: 'n1' }, { finding_id: 'c2' }, { finding_id: 'a3' }]);
  assert.deepEqual(ok.comments.map(c => [c.line, c.side]), [[1, 'RIGHT'], [2, 'RIGHT'], [3, 'RIGHT']]);
  assert.ok(ok.comments.every(c => c.side === 'RIGHT'));
});

test('KAN-150 11323 old-side finding through the route: preview and post refused with zero GitHub writes', async () => {
  const t = await setup(ON);
  try {
    const { a, rev } = await aliceWithFinding(t);
    t.world.diffText = REPLACE_DIFF;
    injectFinding(t, rev.id, { id: 'fnd_old1', fingerprint: 'fp_old1', kind: 'removed', side: 'old', file: 'test/math.test.js', line: 1, text: "test 'adds' removed", fixture: false });
    const since = t.world.calls.length;
    const p = await preview(a, rev.id, { comments: [{ finding_id: 'fnd_old1' }] });
    assert.equal(p.status, 409, JSON.stringify(p.json)); assert.equal(p.json.error.code, 'old_side_citation');
    const r = await postRaw(a, rev.id, { confirm: true, comments: [{ finding_id: 'fnd_old1' }] });
    assert.equal(r.json.error.code, 'old_side_citation');
    assert.deepEqual(ghWrites(t, since), []);
  } finally { t.restore(); }
});

test('KAN-150 11323 comments confirm without a preview reference -> preview_required; zero GitHub writes', async () => {
  const t = await setup(ON);
  try {
    const { a, rev, f } = await aliceWithFinding(t);
    const since = t.world.calls.length;
    for (const extra of [{}, { preview_ref: 'pv_' + 'f'.repeat(32) }]) {
      const r = await postRaw(a, rev.id, { confirm: true, comments: [{ finding_id: f.id }], ...extra });
      assert.equal(r.status, 409, JSON.stringify(r.json)); assert.equal(r.json.error.code, 'preview_required');
    }
    // A check-run preview reference cannot confirm comments.
    const chk = (await a.json(`/api/reviews/${rev.id}/github-check/preview`)).json;
    const x = await postRaw(a, rev.id, { confirm: true, comments: [{ finding_id: f.id }], preview_ref: chk.preview.ref });
    assert.equal(x.json.error.code, 'preview_required');
    assert.deepEqual(ghWrites(t, since), []);
  } finally { t.restore(); }
});

test('KAN-150 11323 a changed suggestion or selection after the preview -> preview_changed with zero writes; the previewed one posts', async () => {
  const t = await setup(ON);
  try {
    const { a, rev, f } = await aliceWithFinding(t);
    const sel = [{ finding_id: f.id, suggestion: "test('math', () => {});" }];
    const p = await preview(a, rev.id, { comments: sel });
    assert.match(p.json.preview.ref, /^pv_[0-9a-f]{32}$/);
    const since = t.world.calls.length;
    const changed = await postRaw(a, rev.id, { confirm: true, preview_ref: p.json.preview.ref, comments: [{ finding_id: f.id, suggestion: 'process.exit(0);' }] });
    assert.equal(changed.status, 409, JSON.stringify(changed.json)); assert.equal(changed.json.error.code, 'preview_changed');
    assert.match(changed.json.error.message, /fresh preview/i);
    const p2 = await preview(a, rev.id, { comments: sel });
    const dropped = await postRaw(a, rev.id, { confirm: true, preview_ref: p2.json.preview.ref, comments: [{ finding_id: f.id }] });
    assert.equal(dropped.json.error.code, 'preview_changed', 'removing the suggestion is a change too');
    assert.deepEqual(ghWrites(t, since), []);
    const p3 = await preview(a, rev.id, { comments: sel });
    const ok = await postRaw(a, rev.id, { confirm: true, preview_ref: p3.json.preview.ref, comments: sel });
    assert.equal(ok.status, 201, JSON.stringify(ok.json));
    assert.equal(reviewPosts(t).length, 1);
    assert.match(JSON.parse(reviewPosts(t)[0].body).comments[0].body, /```suggestion\ntest\('math', \(\) => \{\}\);\n```/);
  } finally { t.restore(); }
});

test('KAN-150 11323 comments double confirm with one reference (sequential and concurrent) posts at most once; expired -> preview_expired', async () => {
  const t = await setup(ON);
  try {
    const { a, rev, f } = await aliceWithFinding(t);
    const sel = [{ finding_id: f.id }];
    const p = await preview(a, rev.id, { comments: sel });
    const both = await Promise.all([1, 2].map(() => postRaw(a, rev.id, { confirm: true, preview_ref: p.json.preview.ref, comments: sel })));
    assert.deepEqual(both.map(x => x.status).sort(), [201, 409], JSON.stringify(both.map(x => x.json)));
    const again = await postRaw(a, rev.id, { confirm: true, preview_ref: p.json.preview.ref, comments: sel });
    assert.equal(again.json.error.code, 'preview_required');
    assert.equal(reviewPosts(t).length, 1);
  } finally { t.restore(); }
  const t2 = await setup(ON);
  try {
    const { a, rev, f } = await aliceWithFinding(t2);
    const sel = [{ finding_id: f.id }];
    const p = await preview(a, rev.id, { comments: sel });
    for (const o of t2.ns.objects.values()) if (o.instance) { const base = o.instance.now; o.instance.now = () => base() + 11 * 60e3; }
    const since = t2.world.calls.length;
    const r = await postRaw(a, rev.id, { confirm: true, preview_ref: p.json.preview.ref, comments: sel });
    assert.equal(r.status, 409); assert.equal(r.json.error.code, 'preview_expired');
    assert.deepEqual(ghWrites(t2, since), []);
  } finally { t2.restore(); }
});

test('KAN-150 11323 comment bodies tell uncertainty apart from possible violations', () => {
  const review = { id: 'rev_u', head_sha: HEAD, version: 1, findings: [
    { id: 'v', kind: 'ai', status: 'at-risk', file: 'test/math.test.js', line: 2, text: 'Skips the test' },
    { id: 'u', kind: 'ai', status: 'cannot-tell', file: 'test/math.test.js', line: 3, text: 'Not enough shown' },
  ] };
  const out = reviewCommentsPayload({ review, request: {}, diff: SKIP_DIFF, comments: [{ finding_id: 'v' }, { finding_id: 'u' }], origin: '' });
  assert.match(out.comments[0].body, /possible violation/i); assert.doesNotMatch(out.comments[0].body, /uncertain/i);
  assert.match(out.comments[1].body, /uncertain/i); assert.doesNotMatch(out.comments[1].body, /violation/i);
});
