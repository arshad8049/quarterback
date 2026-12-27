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
const post = (a, id, body) => a.json(`/api/reviews/${id}/github-comments`, { method: 'POST', body });
const preview = (a, id, body) => a.json(`/api/reviews/${id}/github-comments/preview`, { method: 'POST', body });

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
