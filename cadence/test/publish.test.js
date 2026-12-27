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
const publish = (a, id, body = { confirm: true }) => a.json(`/api/reviews/${id}/github-check`, { method: 'POST', body });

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
