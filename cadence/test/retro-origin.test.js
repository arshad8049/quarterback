// Senior ruling 11175, part B: a retrospective request keeps its origin permanently. When its criteria
// are approved, Cadence re-fetches the imported PR: an unchanged head is linked to the approved version
// automatically (no second URL entry); a moved head is shown and linked only after an explicit
// confirmation. Fakes only: GitHub is a fake, no network, no model calls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { harness, fakeGitHub, ghPull, PR_URL, HEAD } from './helpers.js';

const NEW_HEAD = 'd'.repeat(40);
function movableHarness() {
  let head = HEAD;
  const h = harness({ fetchGitHub: fakeGitHub({
    'https://api.github.com/repos/octo/demo/pulls/7|json': () => ({ status: 200, body: ghPull({ head: { sha: head } }) }),
  }) });
  h.move = (sha) => { head = sha; };
  return h;
}
async function importAndAddCriteria(h) {
  const imp = (await h.call('POST', '/api/imports', { pr_url: PR_URL })).json;
  const id = imp.request.id;
  const v2 = await h.call('POST', `/api/requests/${id}/versions`, { description: 'written after', criteria: ['Export keeps the x value.'], exclusions: [] });
  assert.equal(v2.status, 200);
  return { id, importLink: imp.link };
}

test('origin is stored as retrospective and survives edits, approvals and attempts to overwrite it', async () => {
  const h = movableHarness();
  const { id } = await importAndAddCriteria(h);
  const q0 = (await h.call('GET', `/api/requests/${id}`)).json.request;
  assert.equal(q0.origin, 'retrospective');
  assert.equal(q0.origin_label, 'Retrospective — written after the change');
  assert.equal(q0.imported.pr_url, PR_URL);
  assert.equal(q0.imported.head_sha, HEAD);
  await h.call('POST', `/api/requests/${id}/approve`, { version: 2 });
  await h.call('POST', `/api/requests/${id}/versions`, { description: 'x', criteria: ['Export keeps the x value.', 'Another.'], exclusions: [], mode: 'pre-coding', origin: 'pre-coding' });
  await h.call('POST', `/api/requests/${id}/approve`, { version: 3 });
  const q = (await h.call('GET', `/api/requests/${id}`)).json.request;
  assert.equal(q.origin, 'retrospective');
  assert.equal(q.mode, 'retrospective');
  const sum = (await h.call('GET', '/api/requests')).json.requests.find(x => x.id === id);
  assert.equal(sum.origin, 'retrospective');
  const pre = (await h.call('POST', '/api/requests', { title: 'p', description: '', criteria: ['a'], exclusions: [] })).json.request;
  assert.equal(pre.origin, 'pre-coding');
});

test('approval with an unchanged head links the imported PR to the approved version automatically (positive control)', async () => {
  const h = movableHarness();
  const { id, importLink } = await importAndAddCriteria(h);
  const before = h.deps.fetchGitHub.calls.length;
  const r = await h.call('POST', `/api/requests/${id}/approve`, { version: 2 });
  assert.equal(r.status, 200);
  assert.ok(h.deps.fetchGitHub.calls.length > before, 'the imported PR was re-fetched');
  assert.equal(r.json.retro_link.status, 'linked');
  const links = r.json.request.links;
  const v2 = links.find(l => l.version === 2);
  assert.ok(v2, 'a link bound to v2 exists without a second URL entry');
  assert.equal(v2.pr.head_sha, HEAD);
  assert.equal(v2.pr.url, importLink.pr.url);
  assert.equal(v2.auto_linked, 'retrospective-revalidated');
  // a review can start on it straight away
  const rv = await h.call('POST', '/api/reviews', { request_id: id, link_id: v2.id });
  assert.equal(rv.status, 201);
  assert.equal(rv.json.review.version, 2);
  // export keeps the origin
  const x = (await h.call('GET', `/api/reviews/${rv.json.review.id}/export.json`)).json;
  assert.equal(x.request.origin, 'retrospective');
  assert.equal(x.request.mode_label, 'Retrospective — written after the change');
});

test('approval with a moved head shows the new revision and links only after explicit confirmation', async () => {
  const h = movableHarness();
  const { id } = await importAndAddCriteria(h);
  h.move(NEW_HEAD);
  const r = await h.call('POST', `/api/requests/${id}/approve`, { version: 2 });
  assert.equal(r.status, 200);
  assert.equal(r.json.request.approved_version, 2, 'approval itself succeeds');
  assert.equal(r.json.retro_link.status, 'head-changed');
  assert.equal(r.json.retro_link.previous_head_sha, HEAD);
  assert.equal(r.json.retro_link.head_sha, NEW_HEAD);
  assert.equal(r.json.request.links.filter(l => l.version === 2).length, 0, 'nothing linked without confirmation');
  assert.equal((await h.call('GET', `/api/requests/${id}`)).json.request.retro_relink.status, 'head-changed', 'kept for the page');
  // confirming a head that is not the one shown is refused
  const wrong = await h.call('POST', `/api/requests/${id}/retro-link`, { head_sha: 'e'.repeat(40) });
  assert.equal(wrong.status, 409);
  assert.equal(wrong.json.error.code, 'head_changed');
  const ok = await h.call('POST', `/api/requests/${id}/retro-link`, { head_sha: NEW_HEAD });
  assert.equal(ok.status, 201);
  assert.equal(ok.json.link.version, 2);
  assert.equal(ok.json.link.pr.head_sha, NEW_HEAD);
  assert.equal(ok.json.request.retro_relink.status, 'linked');
  // confirming again is idempotent
  const again = await h.call('POST', `/api/requests/${id}/retro-link`, { head_sha: NEW_HEAD });
  assert.equal(again.status, 200);
  assert.equal(again.json.request.links.filter(l => l.version === 2).length, 1);
});

test('a GitHub failure at approval keeps the approval and offers a retry; pre-coding approvals never fetch', async () => {
  let down = true;
  const h = harness({ fetchGitHub: fakeGitHub({
    'https://api.github.com/repos/octo/demo/pulls/7|json': () => (down ? { status: 502, body: {} } : { status: 200, body: ghPull() }),
  }) });
  down = false;
  const imp = (await h.call('POST', '/api/imports', { pr_url: PR_URL })).json;
  await h.call('POST', `/api/requests/${imp.request.id}/versions`, { description: '', criteria: ['a'], exclusions: [] });
  down = true;
  const r = await h.call('POST', `/api/requests/${imp.request.id}/approve`, { version: 2 });
  assert.equal(r.status, 200);
  assert.equal(r.json.retro_link.status, 'error');
  down = false;
  const retry = await h.call('POST', `/api/requests/${imp.request.id}/retro-link`, {});
  assert.equal(retry.status, 201);
  assert.equal(retry.json.request.retro_relink.status, 'linked');
  const pre = (await h.call('POST', '/api/requests', { title: 'p', description: '', criteria: ['a'], exclusions: [] })).json.request;
  const n = h.deps.fetchGitHub.calls.length;
  const a = await h.call('POST', `/api/requests/${pre.id}/approve`, { version: 1 });
  assert.equal(a.json.retro_link, null);
  assert.equal(h.deps.fetchGitHub.calls.length, n);
  assert.equal((await h.call('POST', `/api/requests/${pre.id}/retro-link`, {})).status, 409);
});
