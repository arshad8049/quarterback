import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { harness, REQ, PR_URL, HEAD, BASE, approvedLinked, fakeGitHub, ghPull } from './helpers.js';
import { parsePrUrl, canonicalJson } from '../worker/domain.js';

const hex = s => createHash('sha256').update(s).digest('hex');

test('create request: pre-coding, version 1 unapproved, criteria get stable ids, digest is sha256 of canonical JSON', async () => {
  const h = harness();
  const r = await h.call('POST', '/api/requests', REQ);
  assert.equal(r.status, 201);
  const q = r.json.request;
  assert.match(q.id, /^req_[a-z2-7]{12}$/);
  assert.equal(q.mode, 'pre-coding');
  assert.equal(q.fixture, false);
  assert.equal(q.approved_version, null);
  assert.equal(q.versions.length, 1);
  const v = q.versions[0];
  assert.equal(v.n, 1);
  assert.deepEqual(v.criteria.map(c => c.id), ['C1', 'C2']);
  assert.equal(v.approved_at, null);
  const canon = canonicalJson({ description: v.description, criteria: v.criteria, exclusions: v.exclusions });
  assert.equal(canon, JSON.stringify({ criteria: v.criteria.map(c => ({ id: c.id, text: c.text })), description: v.description, exclusions: v.exclusions }));
  assert.equal(v.digest, 'sha256:' + hex(canon));
});

test('create request validates input', async () => {
  const h = harness();
  for (const bad of [
    {}, { ...REQ, title: '' }, { ...REQ, title: 'x'.repeat(201) }, { ...REQ, criteria: [] },
    { ...REQ, criteria: ['ok', ''] }, { ...REQ, criteria: 'C1' }, { ...REQ, exclusions: [3] },
    { ...REQ, description: 5 }, { ...REQ, repo_id: 'repo_nope00000000' }, null, [],
  ]) {
    const r = await h.call('POST', '/api/requests', bad);
    assert.ok(r.status === 400 || r.status === 404, JSON.stringify(bad) + ' -> ' + r.status);
    assert.ok(r.json.error.code && r.json.error.message);
  }
  assert.equal(h.state.requests.length, 0);
});

test('versions are immutable: edit creates n+1 unapproved, v1 unchanged (digest and text)', async () => {
  const h = harness();
  const id = (await h.call('POST', '/api/requests', REQ)).json.request.id;
  const before = structuredClone(h.state.requests[0].versions[0]);
  const e = await h.call('POST', `/api/requests/${id}/versions`, {
    description: 'Changed', criteria: [{ id: 'C1', text: 'Orders over $50 ship free.' }, 'New one'], exclusions: [],
  });
  assert.equal(e.status, 200);
  const q = e.json.request;
  assert.equal(q.versions.length, 2);
  assert.deepEqual(q.versions[0], before);
  assert.equal(q.versions[1].n, 2);
  assert.equal(q.versions[1].approved_at, null);
  assert.deepEqual(q.versions[1].criteria.map(c => c.id), ['C1', 'C3'], 'new criterion never reuses a retired id');
  assert.notEqual(q.versions[1].digest, before.digest);
  const same = await h.call('POST', `/api/requests/${id}/versions`, { description: 'Changed', criteria: q.versions[1].criteria, exclusions: [] });
  assert.equal(same.status, 409);
  assert.equal(same.json.error.code, 'no_change');
});

test('approve only the latest version; approval pins it', async () => {
  const h = harness();
  const id = (await h.call('POST', '/api/requests', REQ)).json.request.id;
  await h.call('POST', `/api/requests/${id}/versions`, { ...REQ, description: 'v2' });
  const old = await h.call('POST', `/api/requests/${id}/approve`, { version: 1 });
  assert.equal(old.status, 409);
  assert.equal(old.json.error.code, 'not_latest');
  const bad = await h.call('POST', `/api/requests/${id}/approve`, { version: 'two' });
  assert.equal(bad.status, 400);
  const ok = await h.call('POST', `/api/requests/${id}/approve`, { version: 2 });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.request.approved_version, 2);
  assert.ok(ok.json.request.versions[1].approved_at);
  assert.equal(ok.json.request.versions[1].approved_by, 'guest');
  assert.equal(ok.json.request.versions[0].approved_at, null);
});

test('link refused before approval with 409 not_approved', async () => {
  const h = harness();
  const id = (await h.call('POST', '/api/requests', REQ)).json.request.id;
  const r = await h.call('POST', `/api/requests/${id}/links`, { pr_url: PR_URL });
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, 'not_approved');
  assert.equal(h.deps.fetchGitHub.calls.length, 0, 'no GitHub call before the approval check');
});

test('link binds the approved version and the PR head sha', async () => {
  const h = harness();
  const { id, link } = await approvedLinked(h);
  assert.match(link.id, /^lnk_[a-z2-7]{12}$/);
  assert.equal(link.version, 1);
  assert.equal(link.pr.head_sha, HEAD);
  assert.equal(link.pr.base_sha, BASE);
  assert.equal(link.pr.owner, 'octo');
  assert.equal(link.pr.repo, 'demo');
  assert.equal(link.pr.number, 7);
  assert.equal(link.pr.author_login, 'octocat');
  assert.equal(link.source, 'github-public');
  assert.equal(link.fixture, false);
  // Edit after approval: a new link still binds the approved version (1), not the unapproved v2.
  await h.call('POST', `/api/requests/${id}/versions`, { ...REQ, description: 'v2' });
  const again = await h.call('POST', `/api/requests/${id}/links`, { pr_url: PR_URL });
  assert.equal(again.json.link.version, 1);
  const ua = h.deps.fetchGitHub.calls.length;
  assert.ok(ua >= 1);
});

test('edit -> new version -> reviews on older versions become stale (never deleted)', async () => {
  const h = harness();
  const { id, linkId } = await approvedLinked(h);
  const rv = await h.call('POST', '/api/reviews', { request_id: id, link_id: linkId });
  assert.equal(rv.status, 201);
  assert.equal(rv.json.review.stale, false);
  await h.call('POST', `/api/requests/${id}/versions`, { ...REQ, description: 'v2' });
  const got = await h.call('GET', `/api/reviews/${rv.json.review.id}`);
  assert.equal(got.status, 200);
  assert.equal(got.json.review.stale, true);
  assert.match(got.json.review.stale_reason, /version 2/);
  const ov = await h.call('GET', '/api/overview');
  assert.equal(ov.json.counts.stale, 1);
});

test('PR head moved -> re-link marks older-head reviews stale', async () => {
  const h = harness();
  const { id, linkId } = await approvedLinked(h);
  const rv = (await h.call('POST', '/api/reviews', { request_id: id, link_id: linkId })).json.review;
  h.deps.fetchGitHub = fakeGitHub({ 'https://api.github.com/repos/octo/demo/pulls/7|json': () => ({ status: 200, body: ghPull({ head: { sha: 'c'.repeat(40) } }) }) });
  const l2 = await h.call('POST', `/api/requests/${id}/links`, { pr_url: PR_URL });
  assert.equal(l2.json.link.pr.head_sha, 'c'.repeat(40));
  const got = (await h.call('GET', `/api/reviews/${rv.id}`)).json.review;
  assert.equal(got.stale, true);
  assert.match(got.stale_reason, /head/i);
});

test('review has one item per criterion of the bound version; AI disabled; rule flags run', async () => {
  const h = harness();
  const { id, linkId } = await approvedLinked(h);
  const r = await h.call('POST', '/api/reviews', { request_id: id, link_id: linkId });
  const rv = r.json.review;
  assert.match(rv.id, /^rev_[a-z2-7]{12}$/);
  assert.deepEqual(rv.items.map(i => i.criterion_id), ['C1', 'C2']);
  for (const it of rv.items) {
    assert.equal(it.automated, null);
    assert.equal(it.ai, null);
    assert.equal(it.human.state, 'open');
  }
  assert.equal(rv.ai_status, 'disabled');
  assert.equal(rv.version, 1);
  assert.equal(rv.head_sha, HEAD);
  assert.ok(Array.isArray(rv.flags));
  const d = await h.call('GET', `/api/reviews/${rv.id}/diff`);
  assert.equal(d.status, 200);
  assert.match(d.contentType, /^text\/plain/);
  assert.match(d.text, /^diff --git a\/lib\/a\.js/);
  const bad = await h.call('POST', '/api/reviews', { request_id: id, link_id: 'lnk_zzzzzzzzzzzz' });
  assert.equal(bad.status, 404);
});

test('review creation refuses when the PR head moved since linking', async () => {
  const h = harness();
  const { id, linkId } = await approvedLinked(h);
  h.deps.fetchGitHub = fakeGitHub({ 'https://api.github.com/repos/octo/demo/pulls/7|json': () => ({ status: 200, body: ghPull({ head: { sha: 'd'.repeat(40) } }) }) });
  const r = await h.call('POST', '/api/reviews', { request_id: id, link_id: linkId });
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, 'head_moved');
});

test('decision note rules: supported/gap need a note of 3+ chars; states validated; done when all decided', async () => {
  const h = harness();
  const { id, linkId } = await approvedLinked(h);
  const rid = (await h.call('POST', '/api/reviews', { request_id: id, link_id: linkId })).json.review.id;
  const put = (c, b) => h.call('PUT', `/api/reviews/${rid}/items/${c}`, b);
  for (const b of [{ state: 'supported', note: '' }, { state: 'supported', note: '  ok ' }, { state: 'gap' }, { state: 'gap', note: 'no' }]) {
    const r = await put('C1', b);
    assert.equal(r.status, 400, JSON.stringify(b));
    assert.equal(r.json.error.code, 'note_required');
  }
  assert.equal((await put('C1', { state: 'maybe', note: 'whatever' })).status, 400);
  assert.equal((await put('C9', { state: 'gap', note: 'missing' })).status, 404);
  assert.equal((await put('C1', { state: 'gap', note: 'x'.repeat(5001) })).status, 400);
  const ok = await put('C1', { state: 'supported', note: 'Checked the free-shipping branch.' });
  assert.equal(ok.status, 200);
  const it = ok.json.review.items[0];
  assert.equal(it.human.state, 'supported');
  assert.equal(it.human.by, 'guest');
  assert.ok(it.human.at);
  assert.equal(ok.json.review.status, 'open');
  const na = await put('C2', { state: 'not-applicable', note: '' });
  assert.equal(na.status, 200);
  assert.equal(na.json.review.status, 'done');
  const back = await put('C2', { state: 'open', note: '' });
  assert.equal(back.json.review.status, 'open');
});

test('decisions on a stale review are refused', async () => {
  const h = harness();
  const { id, linkId } = await approvedLinked(h);
  const rid = (await h.call('POST', '/api/reviews', { request_id: id, link_id: linkId })).json.review.id;
  await h.call('POST', `/api/requests/${id}/versions`, { ...REQ, description: 'v2' });
  const r = await h.call('PUT', `/api/reviews/${rid}/items/C1`, { state: 'gap', note: 'Not covered.' });
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, 'review_stale');
});

test('retrospective import: labelled, version 1 empty, PR body never stored as the request description', async () => {
  const h = harness();
  const r = await h.call('POST', '/api/imports', { pr_url: PR_URL });
  assert.equal(r.status, 201);
  const q = r.json.request;
  assert.equal(q.mode, 'retrospective');
  assert.equal(q.label, 'Retrospective — written after the change');
  assert.equal(q.title, 'Make demo export an object');
  assert.equal(q.versions.length, 1);
  assert.equal(q.versions[0].description, '');
  assert.deepEqual(q.versions[0].criteria, []);
  assert.equal(r.json.pr_description.text, ghPull().body);
  assert.equal(r.json.pr_description.label, "PR description (author's, not pre-change intent)");
  assert.equal(r.json.link.version, 1);
  assert.ok(!JSON.stringify(h.state).includes('Author says'), 'PR body must not be persisted anywhere');
  const t = await h.call('POST', '/api/imports', { pr_url: PR_URL, title: 'My title' });
  assert.equal(t.json.request.title, 'My title');
});

test('PR URL parsing incl. bad input', () => {
  assert.deepEqual(parsePrUrl('https://github.com/psf/requests/pull/7640'), { kind: 'github', owner: 'psf', repo: 'requests', number: 7640, url: 'https://github.com/psf/requests/pull/7640' });
  assert.deepEqual(parsePrUrl(' https://github.com/a-b/c.d_e/pull/1/ '), { kind: 'github', owner: 'a-b', repo: 'c.d_e', number: 1, url: 'https://github.com/a-b/c.d_e/pull/1' });
  assert.equal(parsePrUrl('https://github.com/o/r/pull/3/files').number, 3);
  assert.deepEqual(parsePrUrl('fixture:invoice-js#1'), { kind: 'fixture', name: 'invoice-js', number: 1, url: 'fixture:invoice-js#1' });
  for (const bad of [
    '', null, 42, 'http://github.com/o/r/pull/1', 'https://gitlab.com/o/r/pull/1', 'https://github.com/o/r/issues/1',
    'https://github.com/o/r/pull/0', 'https://github.com/o/r/pull/-1', 'https://github.com/o/../pull/1', 'https://github.com/o/./pull/1',
    'https://github.com/o/r/pull/1x', 'https://github.com.evil.com/o/r/pull/1', 'https://user@github.com/o/r/pull/1',
    'https://github.com/o/r/pull/12345678901', 'fixture:invoice-js#2x', 'fixture:../x#1', 'x'.repeat(3000),
  ]) assert.equal(parsePrUrl(bad), null, String(bad).slice(0, 60));
});

test('bad PR URL and GitHub errors give clear codes', async () => {
  const h = harness();
  const { id } = await approvedLinked(h);
  const bad = await h.call('POST', `/api/requests/${id}/links`, { pr_url: 'https://github.com/o/r/issues/1' });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error.code, 'bad_pr_url');
  const nf = await h.call('POST', `/api/requests/${id}/links`, { pr_url: 'https://github.com/octo/demo/pull/999' });
  assert.equal(nf.status, 404);
  assert.equal(nf.json.error.code, 'pr_not_found');
  h.deps.fetchGitHub = fakeGitHub({ 'https://api.github.com/repos/octo/demo/pulls/7|json': () => ({ status: 403, body: { message: 'API rate limit exceeded' }, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1800000000' } }) });
  const rl = await h.call('POST', `/api/requests/${id}/links`, { pr_url: PR_URL });
  assert.equal(rl.status, 503);
  assert.equal(rl.json.error.code, 'github_rate_limited');
  assert.match(rl.json.error.message, /rate limit/i);
  const nofix = harness({ fixtures: false });
  const q = (await nofix.call('POST', '/api/requests', REQ)).json.request.id;
  await nofix.call('POST', `/api/requests/${q}/approve`, { version: 1 });
  const fx = await nofix.call('POST', `/api/requests/${q}/links`, { pr_url: 'fixture:invoice-js#1' });
  assert.equal(fx.status, 403);
  assert.equal(fx.json.error.code, 'fixtures_disabled');
});

test('repos: add validates via public API, 404 -> repo_not_found, delete', async () => {
  const h = harness();
  const a = await h.call('POST', '/api/repos', { full_name: 'octo/demo' });
  assert.equal(a.status, 201);
  assert.match(a.json.repo.id, /^repo_[a-z2-7]{12}$/);
  assert.equal(a.json.repo.source, 'github-public');
  assert.equal(a.json.repo.default_branch, 'main');
  assert.equal(h.deps.fetchGitHub.calls[0].url, 'https://api.github.com/repos/octo/demo');
  const nf = await h.call('POST', '/api/repos', { full_name: 'octo/missing' });
  assert.equal(nf.status, 404);
  assert.equal(nf.json.error.code, 'repo_not_found');
  for (const bad of ['', 'nope', 'a/b/c', '../x', 'o/..', 'o/r?x=1']) assert.equal((await h.call('POST', '/api/repos', { full_name: bad })).status, 400, bad);
  assert.equal((await h.call('GET', '/api/repos')).json.repos.length, 1);
  assert.equal((await h.call('DELETE', `/api/repos/${a.json.repo.id}`)).json.ok, true);
  assert.equal((await h.call('GET', '/api/repos')).json.repos.length, 0);
});

test('link must match the request repo when one is set', async () => {
  const h = harness();
  const repo = (await h.call('POST', '/api/repos', { full_name: 'octo/demo' })).json.repo;
  const id = (await h.call('POST', '/api/requests', { ...REQ, repo_id: repo.id })).json.request.id;
  await h.call('POST', `/api/requests/${id}/approve`, { version: 1 });
  const r = await h.call('POST', `/api/requests/${id}/links`, { pr_url: 'https://github.com/other/thing/pull/7' });
  assert.equal(r.status, 409);
  assert.equal(r.json.error.code, 'repo_mismatch');
});

test('fixture seed refused when FIXTURES off; seeds labelled scenario when on (idempotent)', async () => {
  const off = harness({ fixtures: false });
  const r = await off.call('POST', '/api/fixtures/seed');
  assert.equal(r.status, 403);
  assert.equal(r.json.error.code, 'fixtures_disabled');
  assert.equal(off.state.requests.length, 0);

  const h = harness();
  const s = await h.call('POST', '/api/fixtures/seed');
  assert.equal(s.status, 200);
  assert.equal(s.json.ok, true);
  assert.equal(h.deps.fetchGitHub.calls.length, 0, 'seeding never calls GitHub');
  const repo = h.state.repos[0];
  assert.equal(repo.full_name, 'fixture/invoice-js');
  assert.equal(repo.fixture, true);
  assert.equal(repo.source, 'fixture');
  const q = h.state.requests[0];
  assert.equal(q.title, 'Add shipping without changing tax rounding');
  assert.equal(q.fixture, true);
  assert.equal(q.approved_version, 1);
  assert.deepEqual(q.versions[0].criteria.map(c => c.id), ['C1', 'C2', 'C3']);
  assert.match(q.versions[0].criteria[2].text, /none are skipped/);
  assert.deepEqual(q.versions[0].exclusions, ['No change to currency formatting.']);
  assert.equal(q.links[0].fixture, true);
  assert.equal(q.links[0].source, 'fixture');
  assert.equal(q.links[0].pr.url, 'fixture:invoice-js#1');
  const rv = h.state.reviews[0];
  assert.equal(rv.fixture, true);
  const f = rv.findings.find(x => x.kind === 'fixture');
  assert.equal(f.criterion_id, 'C2');
  assert.equal(f.fixture, true);
  assert.equal(f.file, 'src/invoice.js');
  assert.equal(f.line, 6);
  assert.match(f.text, /Math\.floor/);
  assert.equal(f.label, 'Fixture — shows the AI finding format; no model was called');
  assert.ok(rv.flags.some(x => x.kind === 'disabled-test' && x.file === 'test/invoice.test.js'));
  const again = await h.call('POST', '/api/fixtures/seed');
  assert.equal(again.status, 200);
  assert.equal(h.state.requests.length, 1);
});

test('full fixture flow without seeding: create -> approve -> link fixture -> review flags the test.skip', async () => {
  const h = harness();
  const id = (await h.call('POST', '/api/requests', REQ)).json.request.id;
  await h.call('POST', `/api/requests/${id}/approve`, { version: 1 });
  const l = await h.call('POST', `/api/requests/${id}/links`, { pr_url: 'fixture:invoice-js#1' });
  assert.equal(l.status, 201);
  assert.equal(l.json.link.fixture, true);
  assert.equal(l.json.link.pr.additions, 5);
  assert.equal(l.json.link.pr.deletions, 4);
  assert.equal(l.json.link.pr.changed_files, 2);
  const rv = (await h.call('POST', '/api/reviews', { request_id: id, link_id: l.json.link.id })).json.review;
  const skip = rv.flags.find(f => f.kind === 'disabled-test');
  assert.ok(skip, JSON.stringify(rv.flags));
  assert.equal(skip.line, 5);
  assert.equal(h.deps.fetchGitHub.calls.length, 0);
});

test('export: text with request version digest and diff sha256; survives a fresh read', async () => {
  const h = harness();
  await h.call('POST', '/api/fixtures/seed');
  const rid = h.state.reviews[0].id;
  await h.call('PUT', `/api/reviews/${rid}/items/C2`, { state: 'gap', note: 'Rounding changed to floor.' });
  const e = await h.call('GET', `/api/reviews/${rid}/export`);
  assert.equal(e.status, 200);
  assert.match(e.contentType, /^text\/plain/);
  const diff = (await h.call('GET', `/api/reviews/${rid}/diff`)).text;
  assert.ok(e.text.includes(h.state.requests[0].versions[0].digest));
  assert.ok(e.text.includes('sha256:' + hex(diff)));
  assert.match(e.text, /Fixture/);
  assert.match(e.text, /C2.*gap/s);
  assert.match(e.text, /Rounding changed to floor\./);
  const again = await h.call('GET', `/api/reviews/${rid}`);
  assert.equal(again.json.review.items.find(i => i.criterion_id === 'C2').human.state, 'gap');
  assert.equal(again.json.request.id, h.state.requests[0].id);
  assert.ok(again.json.link.id);
});

test('lists, overview counts and events', async () => {
  const h = harness();
  await h.call('POST', '/api/fixtures/seed');
  await h.call('POST', '/api/requests', REQ);
  const l = await h.call('GET', '/api/requests');
  assert.equal(l.json.requests.length, 2);
  for (const q of l.json.requests) { assert.ok(q.latest_version); assert.ok(q.status); assert.equal(q.versions, undefined); }
  const ov = (await h.call('GET', '/api/overview')).json;
  assert.equal(ov.counts.requests, 2);
  assert.equal(ov.counts.awaiting_approval, 1);
  assert.equal(ov.counts.reviews_open, 1);
  assert.ok(ov.recent.length >= 2);
  assert.ok(ov.recent[0].at >= ov.recent[ov.recent.length - 1].at, 'newest first');
  const one = await h.call("GET", `/api/requests/${h.state.requests.find(q => q.fixture).id}`);
  assert.equal(one.json.reviews.length, 1);
  assert.equal((await h.call('GET', '/api/reviews')).json.reviews.length, 1);
  assert.equal((await h.call('GET', '/api/requests/req_nope00000000')).status, 404);
  assert.equal((await h.call('GET', '/api/nope')).status, 404);
  assert.equal((await h.call('PATCH', '/api/requests')).status, 405);
});

test('events capped at 200', async () => {
  const h = harness();
  for (let i = 0; i < 210; i++) await h.call('POST', '/api/requests', { ...REQ, title: 'r' + i });
  assert.equal(h.state.events.length, 200);
});

test('reset clears this workspace only', async () => {
  const h = harness();
  await h.call('POST', '/api/fixtures/seed');
  const r = await h.call('POST', '/api/workspace/reset');
  assert.equal(r.json.ok, true);
  assert.equal(h.state.requests.length, 0);
  assert.equal(h.state.reviews.length, 0);
  assert.equal(h.state.workspace.id, 'ws_test');
});

test('session shape', async () => {
  const h = harness();
  const s = (await h.call('GET', '/api/session')).json;
  assert.equal(s.workspace.schema_version, 1);
  assert.equal(s.workspace.id, 'ws_test');
  assert.deepEqual(s.user, { id: 'guest', name: 'Guest (staging)' });
  assert.equal(s.fixtures_enabled, true);
});
