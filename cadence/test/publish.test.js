// KAN-150 opt-in "Publish to GitHub": one neutral check run on the reviewed head, previewed and explicitly confirmed.
// Fakes only (ghfakes.js): no network. The flag CADENCE_GITHUB_WRITE is off unless a test turns it on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setup, HEAD, HEAD2 } from './ghfakes.js';
import { checkRunPayload } from '../worker/publish.js';

const ON = { envOver: { CADENCE_GITHUB_WRITE: 'on' } };

async function aliceWithReview(t) {
  const a = t.jar();
  await t.signIn(a, 'code-alice');
  const app = (await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } })).json.repo;
  const q = (await a.json('/api/requests', { method: 'POST', body: { title: 'Ship it', description: '', criteria: ['works', 'keeps the tests running'], repo_id: app.id } })).json.request;
  await a.json(`/api/requests/${q.id}/approve`, { method: 'POST', body: { version: 1 } });
  const link = (await a.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: 'https://github.com/alice/app/pull/7' } })).json.link;
  const rev = (await a.json('/api/reviews', { method: 'POST', body: { request_id: q.id, link_id: link.id } })).json.review;
  assert.ok(rev && rev.id, 'review created');
  return { a, q, link, rev };
}
const checkPosts = t => t.world.calls.filter(c => c.method === 'POST' && /\/check-runs$/.test(c.url));
// KAN-150 senior 11323: a confirm must carry the reference of a fresh preview. publish() previews first (as the UI does)
// and confirms with that reference; confirmRaw() sends exactly the body given.
const confirmRaw = (a, id, body) => a.json(`/api/reviews/${id}/github-check`, { method: 'POST', body });
async function publish(a, id, body) {
  if (body) return confirmRaw(a, id, body);
  const p = await a.json(`/api/reviews/${id}/github-check/preview`);
  return confirmRaw(a, id, { confirm: true, preview_ref: p.json && p.json.preview ? p.json.preview.ref : undefined });
}
const previewOf = async (a, id) => (await a.json(`/api/reviews/${id}/github-check/preview`)).json;
// Every non-GET call to the fake GitHub from index `since` on (token mints and posts alike): "zero GitHub writes".
const ghWrites = (t, since = 0) => t.world.calls.slice(since).filter(c => c.method !== 'GET');

test('KAN-150 flag off (the default everywhere): preview and publish are refused and GitHub is never written', async () => {
  const t = await setup();
  try {
    const { a, rev } = await aliceWithReview(t);
    const p = await a.json(`/api/reviews/${rev.id}/github-check/preview`);
    assert.equal(p.status, 403); assert.equal(p.json.error.code, 'github_write_disabled');
    const r = await publish(a, rev.id);
    assert.equal(r.status, 403); assert.equal(r.json.error.code, 'github_write_disabled');
    assert.equal(checkPosts(t).length, 0);
    assert.equal((await a.json('/api/session')).json.github_write, false, 'the session tells the UI to hide the action');
  } finally { t.restore(); }
});

test('KAN-150 no wrangler environment turns the write flag on (production stays read-only)', () => {
  const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  assert.doesNotMatch(toml, /^\s*CADENCE_GITHUB_WRITE\s*=\s*"on"/m);
});

test('KAN-150 guests and fixture reviews are refused, even with the flag on', async () => {
  const t = await setup(ON);
  try {
    const g = t.jar();
    const seeded = (await g.json('/api/fixtures/seed', { method: 'POST' })).json;
    const fx = (await g.json('/api/reviews')).json.reviews[0];
    assert.ok(seeded.ok && fx, 'fixture review exists');
    const r = await publish(g, fx.id);
    assert.equal(r.status, 401); assert.equal(r.json.error.code, 'not_signed_in');
    const { a } = await aliceWithReview(t);
    await a.json('/api/fixtures/seed', { method: 'POST' });
    const mine = (await a.json('/api/reviews')).json.reviews.find(x => x.fixture);
    const r2 = await publish(a, mine.id);
    assert.equal(r2.status, 409); assert.equal(r2.json.error.code, 'fixture_not_publishable');
    assert.equal(checkPosts(t).length, 0);
  } finally { t.restore(); }
});

test('KAN-150 preview shows exactly what would be posted; publish needs an explicit confirm', async () => {
  const t = await setup(ON);
  try {
    const { a, rev } = await aliceWithReview(t);
    assert.equal((await a.json('/api/session')).json.github_write, true);
    const p = await a.json(`/api/reviews/${rev.id}/github-check/preview`);
    assert.equal(p.status, 200);
    assert.equal(p.json.check.head_sha, HEAD);
    assert.equal(p.json.check.conclusion, 'neutral');
    assert.match(p.json.check.output.title, /0 of 2 criteria supported/);
    assert.match(p.json.check.output.summary, /\/reviews\/rev_/, 'links back to the review in Cadence');
    assert.equal(p.json.published, null);
    assert.equal(checkPosts(t).length, 0, 'preview never writes');
    const no = await publish(a, rev.id, {});
    assert.equal(no.status, 400); assert.equal(no.json.error.code, 'confirmation_required');
    assert.equal(checkPosts(t).length, 0);
  } finally { t.restore(); }
});

test('KAN-150 publish posts one neutral check run on the reviewed head with the installation token; stored and evented', async () => {
  const t = await setup(ON);
  try {
    const { a, rev } = await aliceWithReview(t);
    const r = await publish(a, rev.id);
    assert.equal(r.status, 201, JSON.stringify(r.json));
    const posts = checkPosts(t);
    assert.equal(posts.length, 1);
    assert.match(posts[0].url, /\/repos\/alice\/app\/check-runs$/);
    assert.match(posts[0].auth, /^Bearer inst-9001-/, 'installation token, never the user token');
    const sent = JSON.parse(posts[0].body);
    assert.equal(sent.head_sha, HEAD); assert.equal(sent.status, 'completed'); assert.equal(sent.conclusion, 'neutral');
    assert.notEqual(sent.conclusion, 'success');
    assert.equal(sent.external_id, rev.id);
    assert.equal(r.json.published.id, 5001);
    const got = (await a.json(`/api/reviews/${rev.id}`)).json.review;
    assert.equal(got.github_check.id, 5001); assert.equal(got.github_check.head_sha, HEAD); assert.equal(got.github_check.by, 'alice');
    assert.ok((await a.json('/api/overview')).json.recent.some(e => e.type === 'review.published' && e.ref === rev.id));
  } finally { t.restore(); }
});

test('KAN-150 duplicate publish of the same review and head returns the existing check run (one POST)', async () => {
  const t = await setup(ON);
  try {
    const { a, rev } = await aliceWithReview(t);
    const one = await publish(a, rev.id);
    const two = await publish(a, rev.id);
    assert.equal(two.status, 200); assert.equal(two.json.duplicate, true);
    assert.equal(two.json.published.id, one.json.published.id);
    assert.equal(checkPosts(t).length, 1);
  } finally { t.restore(); }
});

test('KAN-150 permission denied (App lacks checks:write, 403 or 404): plain write_permission_missing, nothing stored', async () => {
  for (const status of [403, 404]) {
    const t = await setup(ON);
    try {
      const { a, rev } = await aliceWithReview(t);
      t.world.checkRunStatus = status;
      const r = await publish(a, rev.id);
      assert.equal(r.status, 403, `${status}`); assert.equal(r.json.error.code, 'write_permission_missing');
      assert.match(r.json.error.message, /Checks/); assert.match(r.json.error.message, /keep working/);
      assert.equal((await a.json(`/api/reviews/${rev.id}`)).json.review.github_check ?? null, null);
      // Reading still works with the read-only install.
      assert.equal((await a.json(`/api/reviews/${rev.id}/diff`)).status, 200);
    } finally { t.restore(); }
  }
});

test('KAN-150 stale head: the PR moved since the review -> 409 head_moved and no POST; a stale review -> review_stale', async () => {
  const t = await setup(ON);
  try {
    const { a, q, rev } = await aliceWithReview(t);
    t.world.pulls['alice/app'][0].head = { sha: HEAD2 };
    const r = await publish(a, rev.id);
    assert.equal(r.status, 409); assert.equal(r.json.error.code, 'head_moved');
    assert.equal(checkPosts(t).length, 0);
    // A newer request version makes the review stale.
    await a.json(`/api/requests/${q.id}/versions`, { method: 'POST', body: { n: 2, criteria: ['works', 'keeps the tests running', 'more'] } });
    const s = await publish(a, rev.id);
    assert.equal(s.status, 409); assert.equal(s.json.error.code, 'review_stale');
    assert.equal(checkPosts(t).length, 0);
  } finally { t.restore(); }
});

test('KAN-150 payload: neutral, never success; counts with denominators; findings with file:line; everything redacted', () => {
  const secret = 'ghp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8';
  const r = {
    id: 'rev_x1', head_sha: HEAD, version: 2,
    items: [
      { criterion_id: 'C1', text: 'Keep totals', human: { state: 'supported' } },
      { criterion_id: 'C2', text: `Rotate token ${secret}`, human: { state: 'gap' } },
      { criterion_id: 'C3', text: 'Docs', human: { state: 'open' } },
    ],
    findings: [{ kind: 'rule', file: 'src/a.js', line: 12, text: `api_key = "${secret}"`, criterion_id: 'C2' }],
  };
  const c = checkRunPayload({ review: r, request: { title: 'Ship it' }, origin: 'https://cadence.example' });
  assert.equal(c.conclusion, 'neutral'); assert.equal(c.status, 'completed'); assert.equal(c.head_sha, HEAD);
  assert.equal(c.output.title, 'Cadence review: 1 of 3 criteria supported, 1 gap, 1 open');
  assert.match(c.output.summary, /src\/a\.js:12/);
  assert.match(c.output.summary, /https:\/\/cadence\.example\/reviews\/rev_x1/);
  assert.doesNotMatch(JSON.stringify(c), new RegExp(secret));
  assert.match(c.output.summary, /<redacted>/);
  assert.match(c.output.summary, /never passes or blocks/i);
  assert.ok(c.output.summary.length <= 60000);
});

// ---------------------------------------------------------------- senior 11323: confirm is bound to a preview
test('KAN-150 11323 confirm without a preview reference (or an unknown one) -> preview_required, zero GitHub writes', async () => {
  const t = await setup(ON);
  try {
    const { a, rev } = await aliceWithReview(t);
    const since = t.world.calls.length;
    for (const body of [{ confirm: true }, { confirm: true, preview_ref: 'pv_' + '0'.repeat(32) }, { confirm: true, preview_ref: 42 }]) {
      const r = await confirmRaw(a, rev.id, body);
      assert.equal(r.status, 409, JSON.stringify(r.json)); assert.equal(r.json.error.code, 'preview_required');
      assert.match(r.json.error.message, /fresh preview/i);
    }
    assert.deepEqual(ghWrites(t, since), [], 'no token mint, no check run');
    assert.equal((await a.json(`/api/reviews/${rev.id}`)).json.review.github_check ?? null, null);
  } finally { t.restore(); }
});

test('KAN-150 11323 preview returns a short-lived single-use reference; it never writes', async () => {
  const t = await setup(ON);
  try {
    const { a, rev } = await aliceWithReview(t);
    const since = t.world.calls.length;
    const p = await previewOf(a, rev.id);
    assert.match(p.preview.ref, /^pv_[0-9a-f]{32}$/);
    const ttl = Date.parse(p.preview.expires_at) - Date.now();
    assert.ok(ttl > 60e3 && ttl <= 10 * 60e3 + 5e3, `expires in at most 10 minutes (${ttl} ms)`);
    const p2 = await previewOf(a, rev.id);
    assert.notEqual(p2.preview.ref, p.preview.ref, 'each preview gets its own reference');
    assert.deepEqual(ghWrites(t, since), []);
  } finally { t.restore(); }
});

test('KAN-150 11323 a changed human decision after the preview (same SHA) -> preview_changed, zero writes; a fresh preview posts the new counts', async () => {
  const t = await setup(ON);
  try {
    const { a, rev } = await aliceWithReview(t);
    const p = await previewOf(a, rev.id);
    assert.match(p.check.output.title, /0 of 2 criteria supported/);
    const cid = p.check.output.summary.match(/\*\*(C\d+)\*\*/)[1];
    const put = await a.json(`/api/reviews/${rev.id}/items/${cid}`, { method: 'PUT', body: { state: 'supported', note: 'Checked by hand' } });
    assert.equal(put.status, 200, JSON.stringify(put.json));
    const since = t.world.calls.length;
    const r = await confirmRaw(a, rev.id, { confirm: true, preview_ref: p.preview.ref });
    assert.equal(r.status, 409, JSON.stringify(r.json)); assert.equal(r.json.error.code, 'preview_changed');
    assert.match(r.json.error.message, /fresh preview/i);
    assert.deepEqual(ghWrites(t, since), [], 'nothing posted for a payload the reviewer did not see');
    // The old reference is spent; a fresh preview shows and posts the new decision.
    const again = await confirmRaw(a, rev.id, { confirm: true, preview_ref: p.preview.ref });
    assert.equal(again.json.error.code, 'preview_required');
    const ok = await publish(a, rev.id);
    assert.equal(ok.status, 201, JSON.stringify(ok.json));
    const posts = checkPosts(t);
    assert.equal(posts.length, 1);
    assert.match(JSON.parse(posts[0].body).output.title, /1 of 2 criteria supported/);
  } finally { t.restore(); }
});

test('KAN-150 11323 double confirm with one reference (sequential and concurrent) posts at most once', async () => {
  const t = await setup(ON);
  try {
    const { a, rev } = await aliceWithReview(t);
    const p = await previewOf(a, rev.id);
    const one = await confirmRaw(a, rev.id, { confirm: true, preview_ref: p.preview.ref });
    assert.equal(one.status, 201, JSON.stringify(one.json));
    const two = await confirmRaw(a, rev.id, { confirm: true, preview_ref: p.preview.ref });
    assert.equal(two.status, 409); assert.equal(two.json.error.code, 'preview_required');
    assert.equal(checkPosts(t).length, 1);
  } finally { t.restore(); }
  const t2 = await setup(ON);
  try {
    const { a, rev } = await aliceWithReview(t2);
    const p = await previewOf(a, rev.id);
    const both = await Promise.all([1, 2].map(() => confirmRaw(a, rev.id, { confirm: true, preview_ref: p.preview.ref })));
    assert.deepEqual(both.map(x => x.status).sort(), [201, 409], JSON.stringify(both.map(x => x.json)));
    assert.equal(both.find(x => x.status === 409).json.error.code, 'preview_required');
    assert.equal(checkPosts(t2).length, 1);
  } finally { t2.restore(); }
});

test('KAN-150 11323 expired reference -> preview_expired, zero writes; a DO restart forgets references -> preview_required', async () => {
  const t = await setup(ON);
  try {
    const { a, rev } = await aliceWithReview(t);
    const p = await previewOf(a, rev.id);
    for (const o of t.ns.objects.values()) if (o.instance) { const base = o.instance.now; o.instance.now = () => base() + 11 * 60e3; }
    const since = t.world.calls.length;
    const r = await confirmRaw(a, rev.id, { confirm: true, preview_ref: p.preview.ref });
    assert.equal(r.status, 409, JSON.stringify(r.json)); assert.equal(r.json.error.code, 'preview_expired');
    assert.deepEqual(ghWrites(t, since), []);
    for (const o of t.ns.objects.values()) if (o.instance) o.instance.now = () => Date.now();
    const p2 = await previewOf(a, rev.id);
    for (const name of [...t.ns.objects.keys()]) t.ns.restart(name);
    const r2 = await confirmRaw(a, rev.id, { confirm: true, preview_ref: p2.preview.ref });
    assert.equal(r2.status, 409); assert.equal(r2.json.error.code, 'preview_required');
    assert.equal(checkPosts(t).length, 0);
  } finally { t.restore(); }
});

test('KAN-150 11323 a reference is bound to its review: another review\'s reference is refused with zero writes', async () => {
  const t = await setup(ON);
  try {
    const { a, q, link, rev } = await aliceWithReview(t);
    // KAN-139 11350: a repeat POST /api/reviews returns the same review, so the other review belongs to a second request.
    const q2 = (await a.json('/api/requests', { method: 'POST', body: { title: 'Ship it too', description: '', criteria: ['works', 'keeps the tests running'], repo_id: q.repo_id } })).json.request;
    await a.json(`/api/requests/${q2.id}/approve`, { method: 'POST', body: { version: 1 } });
    const link2 = (await a.json(`/api/requests/${q2.id}/links`, { method: 'POST', body: { pr_url: link.pr.url } })).json.link;
    const other = (await a.json('/api/reviews', { method: 'POST', body: { request_id: q2.id, link_id: link2.id } })).json.review;
    assert.ok(other && other.id !== rev.id);
    const p = await previewOf(a, other.id);
    const since = t.world.calls.length;
    const r = await confirmRaw(a, rev.id, { confirm: true, preview_ref: p.preview.ref });
    assert.equal(r.status, 409); assert.equal(r.json.error.code, 'preview_required');
    assert.deepEqual(ghWrites(t, since), []);
  } finally { t.restore(); }
});

test('KAN-150 11323 the preview binding covers payload, workspace, actor, repo, review and head SHA', async () => {
  const { previewBinding, bindingHash } = await import('../worker/preview-ref.js');
  const base = { kind: 'check', workspace: 'ws_1', actor: '101', repo: { id: 'repo_1', full_name: 'alice/app', installation_id: 9001 }, review_id: 'rev_1', head_sha: HEAD, payload: { a: 1, b: [1, 2] } };
  const h0 = await bindingHash(previewBinding(base));
  assert.equal(await bindingHash(previewBinding({ ...base, payload: { b: [1, 2], a: 1 } })), h0, 'canonical: key order does not matter');
  for (const change of [{ kind: 'comments' }, { workspace: 'ws_2' }, { actor: '102' }, { repo: { ...base.repo, full_name: 'alice/lib' } }, { review_id: 'rev_2' }, { head_sha: HEAD2 }, { payload: { a: 2, b: [1, 2] } }]) {
    assert.notEqual(await bindingHash(previewBinding({ ...base, ...change })), h0, JSON.stringify(change));
  }
});

test('KAN-150 11323 summary marks old-side citations and tells uncertainty apart from possible violations', () => {
  const r = {
    id: 'rev_s', head_sha: HEAD, version: 1,
    items: [{ criterion_id: 'C1', text: 'Keep tests', human: { state: 'open' } }],
    findings: [
      { kind: 'ai', status: 'at-risk', file: 'src/a.js', line: 3, criterion_id: 'C1', text: 'Rounding changed' },
      { kind: 'ai', status: 'cannot-tell', file: 'src/b.js', line: 4, criterion_id: 'C1', text: 'Not enough diff shown' },
      { kind: 'ai', status: 'needs-human-review', file: 'math.test.js', line: 2, criterion_id: 'C1', text: 'Test may be removed' },
      { kind: 'removed', side: 'old', file: 'math.test.js', line: 1, text: "test 'adds' removed" },
      { kind: 'rule', file: 'x.test.js', line: 9, text: 'Potential disabled test' },
    ],
  };
  const s = checkRunPayload({ review: r, request: { title: 'T' }, origin: null }).output.summary;
  const line = re => s.split('\n').find(l => re.test(l)) || '';
  assert.match(line(/src\/a\.js:3/), /possible violation/i);
  assert.doesNotMatch(line(/src\/a\.js:3/), /uncertain/i);
  assert.match(line(/src\/b\.js:4/), /uncertain/i); assert.doesNotMatch(line(/src\/b\.js:4/), /violation/i);
  assert.match(line(/math\.test\.js:2/), /uncertain/i); assert.match(line(/math\.test\.js:2/), /needs human review/i);
  assert.match(line(/math\.test\.js:1/), /old side/i, 'an old-side citation is marked as such');
  assert.doesNotMatch(line(/src\/a\.js:3/), /old side/i, 'new-side citations are not');
  assert.match(line(/x\.test\.js:9/), /rule hint/i);
  assert.match(s, /1 possible violation, 2 uncertain/i, 'counts in the findings heading');
});
