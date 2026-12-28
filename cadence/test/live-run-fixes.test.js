// KAN-143 live-run fixes (owner's staging runs, signed in with GitHub).
// Bug 1: a signed-in workspace never makes an unauthenticated GitHub call. Order: installation token when the
//        repo is in an active connected installation, else the user's own OAuth user-to-server token (refreshed
//        when expired), never the shared unauthenticated limit. Guests stay blocked (ruling E) with zero fetches.
// Bug 2: AI re-assessment uses prior AI findings of earlier heads of the SAME PR only.
// Fake GitHub (test/ghfakes.js) and scripted providers only: no network, no model calls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, pull, HEAD, HEAD2, BASE } from './ghfakes.js';
import { harness, fakeGitHub, ghPull, GH_DIFF, REQ } from './helpers.js';
import { aiDeps, GH_USER, reply, fakeProvider } from './ai-helpers.js';

const INSTALL_MSG = 'Install Quarterback Cadence on this repository to connect it';
const apiCalls = t => t.world.calls.filter(c => c.url.startsWith('https://api.github.com/'));
const repoCalls = t => apiCalls(t).filter(c => c.url.startsWith('https://api.github.com/repos/'));
const userToken = t => t.ns.objects.get('gh:101').ctx.map.get('gh_auth').access_token;

async function alice(t) {
  const a = t.jar();
  await t.signIn(a, 'code-alice');
  return a;
}

// ---------------------------------------------------------------- Bug 1
test('signed-in manual add of a public repo outside any installation uses the user token, never an unauthenticated call, and offers the install link', async () => {
  const t = await setup();
  try {
    const a = await alice(t);
    const before = t.world.calls.length;
    const add = await a.json('/api/repos', { method: 'POST', body: { full_name: 'octo/pub' } });
    assert.equal(add.status, 201, JSON.stringify(add.json));
    assert.equal(add.json.repo.source, 'github-public');
    assert.equal(add.json.repo.full_name, 'octo/pub');
    const call = t.world.calls.slice(before).find(c => c.url === 'https://api.github.com/repos/octo/pub');
    assert.ok(call, 'the repository was read on GitHub');
    assert.equal(call.auth, 'Bearer ' + userToken(t), 'user-to-server token (the user\'s own 5,000/h quota)');
    // KAN-146 D6: no GITHUB_APP_SLUG in this environment -> no link at all (never another environment's App).
    assert.deepEqual(add.json.install_hint, { message: INSTALL_MSG, install_url: null, code: 'install_unavailable' });
    assert.ok(!add.text.includes(userToken(t)), 'the user token never reaches the browser');
    for (const c of apiCalls(t)) assert.ok(c.auth, `authenticated: ${c.url}`);
  } finally { t.restore(); }
});

test('install link is the App install route when GITHUB_APP_SLUG is set', async () => {
  const t = await setup({ envOver: { GITHUB_APP_SLUG: 'quarterback-cadence' } });
  try {
    const a = await alice(t);
    const add = await a.json('/api/repos', { method: 'POST', body: { full_name: 'octo/pub' } });
    assert.equal(add.status, 201);
    assert.deepEqual(add.json.install_hint, { message: INSTALL_MSG, install_url: '/auth/github/install' });
  } finally { t.restore(); }
});

// KAN-146 D6: the install link comes only from the current environment's GITHUB_APP_SLUG. No source file carries a
// hardcoded App install URL (that was the staging App and would send production users to it).
test('KAN-146 D6: without GITHUB_APP_SLUG the install route answers install_unavailable and no source hardcodes an App install URL', async () => {
  const t = await setup();
  try {
    const a = await alice(t);
    const r = await a.fetch('/auth/github/install', { redirect: 'manual' });
    assert.equal(r.status, 404);
    const body = await r.json();
    assert.equal(body.error && body.error.code, 'install_unavailable');
    assert.equal(r.headers.get('location'), null);
    const ses = await a.json('/api/session');
    assert.equal(ses.json.auth.install_url, null);
  } finally { t.restore(); }
  const { readdirSync, readFileSync, statSync } = await import('node:fs');
  const { join } = await import('node:path');
  const root = new URL('..', import.meta.url).pathname;
  const files = [];
  const walk = d => { for (const n of readdirSync(d)) { const f = join(d, n); if (statSync(f).isDirectory()) walk(f); else if (/\.(m?js|html)$/.test(n)) files.push(f); } };
  walk(join(root, 'worker')); walk(join(root, 'public'));
  for (const f of files) assert.doesNotMatch(readFileSync(f, 'utf8'), /github\.com\/apps\/[a-z0-9-]+\/installations/i, `${f} hardcodes a GitHub App install URL`);
});

test('signed-in: PR import, link, review diff, re-review and inbox refresh of a public repo all use the user token', async () => {
  const t = await setup();
  try {
    const a = await alice(t);
    const repo = (await a.json('/api/repos', { method: 'POST', body: { full_name: 'octo/pub' } })).json.repo;
    const imp = await a.json('/api/imports', { method: 'POST', body: { pr_url: 'https://github.com/octo/pub/pull/3' } });
    assert.equal(imp.status, 201, JSON.stringify(imp.json));
    const q = (await a.json('/api/requests', { method: 'POST', body: { title: 'Pre', description: '', criteria: ['x'], repo_id: repo.id } })).json.request;
    await a.json(`/api/requests/${q.id}/approve`, { method: 'POST', body: { version: 1 } });
    const link = (await a.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: 'https://github.com/octo/pub/pull/3' } })).json.link;
    const rv = await a.json('/api/reviews', { method: 'POST', body: { request_id: q.id, link_id: link.id } });
    assert.equal(rv.status, 201, JSON.stringify(rv.json));
    t.world.pulls['octo/pub'] = [pull(3, { head: { sha: HEAD2 } })];
    const rr = await a.json(`/api/requests/${q.id}/links/${link.id}/rereview`, { method: 'POST' });
    assert.equal(rr.status, 201, JSON.stringify(rr.json));
    const ref = await a.json('/api/inbox/refresh', { method: 'POST', body: { repo_id: repo.id } });
    assert.equal(ref.json.results[0].status, 'refreshed', JSON.stringify(ref.json));
    const calls = repoCalls(t);
    assert.ok(calls.some(c => /\/pulls\/3$/.test(c.url) && /diff/.test(c.accept)), 'diff fetched');
    assert.ok(calls.some(c => /\/pulls\?/.test(c.url)), 'inbox list fetched');
    const tok = 'Bearer ' + userToken(t);
    for (const c of calls) assert.equal(c.auth, tok, `user token on ${c.url}`);
  } finally { t.restore(); }
});

test('signed-in manual add of a repo in the user\'s installation connects it through the installation (installation token preferred)', async () => {
  const t = await setup();
  try {
    const a = await alice(t);
    const add = await a.json('/api/repos', { method: 'POST', body: { full_name: 'Alice/Lib' } });
    assert.equal(add.status, 201, JSON.stringify(add.json));
    assert.equal(add.json.repo.source, 'github-app');
    assert.equal(add.json.repo.full_name, 'alice/lib');
    assert.equal(add.json.repo.installation_id, 9001);
    assert.equal(add.json.repo.github_repo_id, 13);
    assert.equal(add.json.install_hint ?? null, null);
    t.world.pulls['alice/lib'] = [pull(5)];
    const before = t.world.calls.length;
    const imp = await a.json('/api/imports', { method: 'POST', body: { pr_url: 'https://github.com/alice/lib/pull/5' } });
    assert.equal(imp.status, 201, JSON.stringify(imp.json));
    const prCall = t.world.calls.slice(before).find(c => c.url === 'https://api.github.com/repos/alice/lib/pulls/5');
    assert.match(prCall.auth, /^Bearer inst-9001-/);
    // Private repos in an installation are still refused.
    const priv = await a.json('/api/repos', { method: 'POST', body: { full_name: 'alice/secret' } });
    assert.equal(priv.status, 422);
    assert.equal(priv.json.error.code, 'private_repo_unsupported');
    for (const c of apiCalls(t)) assert.ok(c.auth, `authenticated: ${c.url}`);
  } finally { t.restore(); }
});

test('signed-in: a PR in a repo the user can see privately through the user token is refused (public repositories only)', async () => {
  const t = await setup();
  try {
    const a = await alice(t);
    t.world.pulls['octo/pub'] = [pull(3, { base: { sha: BASE, repo: { private: true, visibility: 'private' } } })];
    const imp = await a.json('/api/imports', { method: 'POST', body: { pr_url: 'https://github.com/octo/pub/pull/3' } });
    assert.equal(imp.status, 422);
    assert.equal(imp.json.error.code, 'private_repo_unsupported');
  } finally { t.restore(); }
});

test('signed-in: an expired user token is refreshed before the manual add; a missing sign-in asks to sign in again with no GitHub call', async () => {
  const t = await setup();
  try {
    t.world.expiresIn = 3600;
    const a = await alice(t);
    const first = userToken(t);
    const doa = t.ns.instance('gh:101');
    doa.now = () => Date.now() + 3600e3;
    doa.instCache = null;
    const add = await a.json('/api/repos', { method: 'POST', body: { full_name: 'octo/pub' } });
    assert.equal(add.status, 201, JSON.stringify(add.json));
    const refresh = t.world.calls.filter(c => c.url.includes('/login/oauth/access_token') && JSON.parse(c.body).grant_type === 'refresh_token');
    assert.equal(refresh.length, 1);
    const second = userToken(t);
    assert.notEqual(second, first);
    assert.equal(t.world.calls.find(c => c.url === 'https://api.github.com/repos/octo/pub').auth, 'Bearer ' + second);
    // Stored tokens gone (e.g. refresh rejected earlier): 401 github_reauth_required, nothing unauthenticated.
    await t.ns.ctx('gh:101').storage.delete('gh_auth');
    doa.ghAuth = undefined; doa.instCache = null;
    const before = t.world.calls.length;
    const again = await a.json('/api/repos', { method: 'POST', body: { full_name: 'octo/other' } });
    assert.equal(again.status, 401, JSON.stringify(again.json));
    assert.equal(again.json.error.code, 'github_reauth_required');
    assert.equal(t.world.calls.length, before, 'no GitHub call without a token');
  } finally { t.restore(); }
});

test('signed-in rate limit names the account quota, not the unauthenticated server limit', async () => {
  const t = await setup();
  try {
    const a = await alice(t);
    await a.json('/api/github/installations'); // warm the membership cache
    const inner = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.url;
      if (url.startsWith('https://api.github.com/repos/')) return new Response('{"message":"API rate limit exceeded"}', { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1798000000' } });
      return inner(input, init);
    };
    const add = await a.json('/api/repos', { method: 'POST', body: { full_name: 'octo/pub' } });
    assert.equal(add.status, 503);
    assert.equal(add.json.error.code, 'github_rate_limited');
    assert.doesNotMatch(add.json.error.message, /unauthenticated/);
    assert.match(add.json.error.message, /your GitHub account/);
  } finally { t.restore(); }
});

test('guest: manual add is still sign_in_required with zero GitHub fetches', async () => {
  for (const on of [true, false]) {
    const t = await setup({ on });
    try {
      const g = t.jar();
      await g.json('/api/session');
      const r = await g.json('/api/repos', { method: 'POST', body: { full_name: 'octo/pub' } });
      assert.equal(r.status, 401);
      assert.equal(r.json.error.code, 'sign_in_required');
      assert.equal(t.world.calls.length, 0);
    } finally { t.restore(); }
  }
});

// ---------------------------------------------------------------- Bug 2
const URL1 = 'https://github.com/octo/demo/pull/1';
const URL2 = 'https://github.com/octo/demo/pull/2';
const NEW1 = 'd'.repeat(40);
const HEAD_2 = 'e'.repeat(40);
const finding = text => ({
  criteria: [
    { criterion_id: 'C1', status: 'no-evidence-of-violation', finding: 'Nothing.', confidence: 'low', citations: [] },
    { criterion_id: 'C2', status: 'at-risk', finding: text, confidence: 'medium', citations: [{ file: 'lib/a.js', line: 2, quote: 'module.exports = { x };' }] },
  ],
  unrequested_changes: [], prior_findings: [],
});
const clean = (prior = []) => ({
  criteria: [
    { criterion_id: 'C1', status: 'no-evidence-of-violation', finding: 'Nothing.', confidence: 'low', citations: [] },
    { criterion_id: 'C2', status: 'no-evidence-of-violation', finding: 'Fine.', confidence: 'medium', citations: [] },
  ],
  unrequested_changes: [], prior_findings: prior,
});

async function twoPrs() {
  let head1 = HEAD;
  const gh = fakeGitHub({
    'https://api.github.com/repos/octo/demo/pulls/1|json': () => ({ status: 200, body: ghPull({ number: 1, html_url: URL1, head: { sha: head1 } }) }),
    'https://api.github.com/repos/octo/demo/pulls/1|diff': () => ({ status: 200, body: GH_DIFF }),
    'https://api.github.com/repos/octo/demo/pulls/2|json': () => ({ status: 200, body: ghPull({ number: 2, html_url: URL2, head: { sha: HEAD_2 } }) }),
    'https://api.github.com/repos/octo/demo/pulls/2|diff': () => ({ status: 200, body: GH_DIFF }),
  });
  const ai = aiDeps({ steps: [reply(finding('PR one regression: export shape changed.'))] });
  const h = harness({ user: GH_USER, ai, fetchGitHub: gh });
  const id = (await h.call('POST', '/api/requests', REQ)).json.request.id;
  await h.call('POST', `/api/requests/${id}/approve`, { version: 1 });
  const l1 = (await h.call('POST', `/api/requests/${id}/links`, { pr_url: URL1 })).json.link;
  const l2 = (await h.call('POST', `/api/requests/${id}/links`, { pr_url: URL2 })).json.link;
  const r1 = (await h.call('POST', '/api/reviews', { request_id: id, link_id: l1.id })).json.review;
  const done1 = (await h.call('POST', `/api/reviews/${r1.id}/ai`)).json.review;
  const f1 = done1.findings.find(f => f.kind === 'ai' && f.criterion_id === 'C2');
  assert.ok(f1);
  return { h, id, l1, l2, r1, f1, moveHead1: s => { head1 = s; } };
}

test('AI on PR #2 of a request gets no prior findings from PR #1 (different PRs are independent)', async () => {
  const { h, id, l2, f1 } = await twoPrs();
  const r2 = (await h.call('POST', '/api/reviews', { request_id: id, link_id: l2.id })).json.review;
  h.deps.ai.provider = fakeProvider([req => {
    assert.ok(!req.user.includes(f1.id), 'PR #1 finding id is not in the PR #2 prompt');
    assert.doesNotMatch(req.user, /PR one regression/);
    assert.doesNotMatch(req.user, /<prior_findings>/);
    return reply(clean());
  }]);
  const done2 = await h.call('POST', `/api/reviews/${r2.id}/ai`);
  assert.equal(done2.status, 200, JSON.stringify(done2.json));
  assert.equal(done2.json.review.ai.prior_review_id, null);
  assert.deepEqual(done2.json.review.ai.reassessment, []);
});

test('AI on PR #1 after a re-review still gets PR #1\'s prior findings (and never PR #2\'s)', async () => {
  const { h, id, l1, l2, r1, f1, moveHead1 } = await twoPrs();
  // PR #2 also has an AI run with its own finding, newer than PR #1's.
  const r2 = (await h.call('POST', '/api/reviews', { request_id: id, link_id: l2.id })).json.review;
  h.deps.ai.provider = fakeProvider([reply(finding('PR two note: different implementation.'))]);
  const done2 = (await h.call('POST', `/api/reviews/${r2.id}/ai`)).json.review;
  const f2 = done2.findings.find(f => f.kind === 'ai' && f.criterion_id === 'C2');
  moveHead1(NEW1);
  const rr = await h.call('POST', `/api/requests/${id}/links/${l1.id}/rereview`);
  assert.equal(rr.status, 201, JSON.stringify(rr.json));
  assert.equal(rr.json.review.previous_review_id, r1.id);
  h.deps.ai.provider = fakeProvider([req => {
    assert.ok(req.user.includes(f1.id), 'PR #1 prior finding is in the prompt');
    assert.ok(!req.user.includes(f2.id), 'PR #2 finding is not');
    return reply(clean([{ prior_id: f1.id, outcome: 'resolved', note: 'Restored.' }]));
  }]);
  const done = await h.call('POST', `/api/reviews/${rr.json.review.id}/ai`);
  assert.equal(done.status, 200, JSON.stringify(done.json));
  assert.equal(done.json.review.ai.prior_review_id, r1.id);
  assert.deepEqual(done.json.review.ai.reassessment.map(x => [x.prior_finding_id, x.outcome]), [[f1.id, 'resolved']]);
});

test('fallback without a re-review chain is restricted to the same PR: a hand-started review of PR #1 at a new head skips PR #2\'s newer findings', async () => {
  const { h, id, l2, r1, f1, moveHead1 } = await twoPrs();
  const r2 = (await h.call('POST', '/api/reviews', { request_id: id, link_id: l2.id })).json.review;
  h.deps.ai.provider = fakeProvider([reply(finding('PR two note: different implementation.'))]);
  const f2 = (await h.call('POST', `/api/reviews/${r2.id}/ai`)).json.review.findings.find(f => f.kind === 'ai' && f.criterion_id === 'C2');
  moveHead1(NEW1);
  const l1b = (await h.call('POST', `/api/requests/${id}/links`, { pr_url: URL1 })).json.link;
  assert.equal(l1b.pr.head_sha, NEW1);
  const r1b = (await h.call('POST', '/api/reviews', { request_id: id, link_id: l1b.id })).json.review;
  assert.equal(r1b.previous_review_id, null);
  h.deps.ai.provider = fakeProvider([req => {
    assert.ok(req.user.includes(f1.id));
    assert.ok(!req.user.includes(f2.id));
    return reply(clean());
  }]);
  const done = await h.call('POST', `/api/reviews/${r1b.id}/ai`);
  assert.equal(done.status, 200, JSON.stringify(done.json));
  assert.equal(done.json.review.ai.prior_review_id, r1.id);
});
