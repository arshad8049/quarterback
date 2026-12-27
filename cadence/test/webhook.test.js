// KAN-135/138 webhooks: signature, replay, revocation, removed repositories, synchronize -> stale.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, sendWebhook, pull, HEAD, HEAD2, BASE } from './ghfakes.js';
import { verifyWebhookSignature } from '../worker/auth.js';
import { applyWebhook, ghState } from '../worker/github.js';
import { harness } from './helpers.js';
import { storedText, storedState } from './storefake.js';

// Alice signed in, alice/app (11) and alice/lib (13) connected, a request linked to alice/app#7 with a review.
async function aliceWithReview(t) {
  const a = t.jar();
  await t.signIn(a, 'code-alice');
  const app = (await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } })).json.repo;
  const lib = (await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 13 } })).json.repo;
  const q = (await a.json('/api/requests', { method: 'POST', body: { title: 'Ship it', description: '', criteria: ['works'], repo_id: app.id } })).json.request;
  await a.json(`/api/requests/${q.id}/approve`, { method: 'POST', body: { version: 1 } });
  const link = (await a.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: 'https://github.com/alice/app/pull/7' } })).json.link;
  const rev = (await a.json('/api/reviews', { method: 'POST', body: { request_id: q.id, link_id: link.id } })).json.review;
  assert.ok(rev && rev.id, 'review created');
  return { a, app, lib, q, link, rev };
}
const prPayload = (action, over = {}, prOver = {}) => ({
  action, installation: { id: 9001 }, repository: { id: 11, full_name: 'alice/app', private: false },
  pull_request: pull(7, prOver), ...over,
});

test('signature: missing, wrong secret, other body or malformed -> 401 and nothing is touched', async () => {
  const t = await setup();
  try {
    const { a } = await aliceWithReview(t);
    const before = storedText(t.ns.objects.get('gh:101').ctx.map);
    const names = t.ns.names.length;
    const body = prPayload('synchronize', { before: HEAD, after: HEAD2 }, { head: { sha: HEAD2 } });
    for (const [name, opts] of Object.entries({
      missing: { signature: '' },
      wrong_secret: { secret: 'not-the-secret' },
      other_body: { signature: await (await import('./ghfakes.js')).hubSignature(t.env.GITHUB_WEBHOOK_SECRET, '{}') },
      malformed: { signature: 'sha1=abc' },
      truncated: { signature: 'sha256=00' },
    })) {
      const r = await sendWebhook(t, 'pull_request', body, opts);
      assert.equal(r.status, 401, name);
      assert.equal(r.json.error.code, 'bad_signature', name);
    }
    assert.equal(t.ns.names.length, names, 'no Durable Object touched');
    assert.equal(storedText(t.ns.objects.get('gh:101').ctx.map), before);
    assert.equal((await a.json('/api/reviews')).json.reviews[0].stale, false);
    assert.equal(await verifyWebhookSignature('s', 'x', null), false);
    const ping = await sendWebhook(t, 'ping', { zen: 'hi', hook_id: 1 });
    assert.equal(ping.status, 200);
  } finally { t.restore(); }
});

test('synchronize marks reviews for that link stale: "new commits pushed (head X → Y)"; inbox shows the new head', async () => {
  const t = await setup();
  try {
    const { a, rev } = await aliceWithReview(t);
    const r = await sendWebhook(t, 'pull_request', prPayload('synchronize', { before: HEAD, after: HEAD2 }, { head: { sha: HEAD2 } }));
    assert.equal(r.status, 200);
    assert.equal(r.json.delivered, 1);
    const got = (await a.json(`/api/reviews/${rev.id}`)).json.review;
    assert.equal(got.stale, true);
    assert.equal(got.stale_reason, 'superseded by head ccccccc — new commits pushed (head aaaaaaa → ccccccc)');
    assert.equal(got.stale_head_sha, HEAD2);
    const inbox = (await a.json('/api/inbox')).json;
    const e = inbox.entries.find(x => x.key === 'alice/app#7');
    assert.equal(e.head_sha, HEAD2);
    assert.equal(e.linked.length, 1);
    assert.equal(e.linked[0].current, false, 'link is bound to the older head');
    const dec = await a.json(`/api/reviews/${rev.id}/items/C1`, { method: 'PUT', body: { state: 'supported', note: 'looks fine' } });
    assert.equal(dec.status, 409, 'stale review refuses decisions');
  } finally { t.restore(); }
});

test('replayed delivery (same X-GitHub-Delivery) is ignored', async () => {
  const t = await setup();
  try {
    const { a } = await aliceWithReview(t);
    const opened = prPayload('opened', {}, { number: 8, head: { sha: HEAD2 }, title: 'Second' });
    const r1 = await sendWebhook(t, 'pull_request', opened, { delivery: 'dup-1' });
    assert.equal(r1.json.delivered, 1);
    const events1 = (await a.json('/api/overview')).json.recent.length;
    const stateBefore = storedText(t.ns.objects.get('gh:101').ctx.map);
    const r2 = await sendWebhook(t, 'pull_request', { ...opened, pull_request: { ...opened.pull_request, title: 'Replayed' } }, { delivery: 'dup-1' });
    assert.equal(r2.status, 200);
    assert.equal(r2.json.duplicate, true);
    assert.equal(storedText(t.ns.objects.get('gh:101').ctx.map), stateBefore);
    assert.equal((await a.json('/api/overview')).json.recent.length, events1);
    assert.equal((await a.json('/api/inbox')).json.entries.find(e => e.number === 8).title, 'Second');
    // The workspace dedupes too (defence in depth if the index is bypassed).
    const h = harness();
    ghState(h.state);
    const msg = { delivery: 'x1', event: 'installation', action: 'deleted', installation_id: 1 };
    assert.equal(applyWebhook(h.state, h.deps, msg).applied, true);
    assert.equal(applyWebhook(h.state, h.deps, msg).duplicate, true);
  } finally { t.restore(); }
});

test('revocation: installation deleted -> connected repos revoked, queued work cancelled, inbox cleared, actions refused', async () => {
  const t = await setup();
  try {
    const { a, app, q } = await aliceWithReview(t);
    // Queue work: a refresh inside the 1/min window is queued for later.
    await a.json('/api/inbox/refresh', { method: 'POST', body: {} });
    const again = (await a.json('/api/inbox/refresh', { method: 'POST', body: { repo_id: app.id } })).json;
    assert.equal(again.results[0].status, 'throttled');
    assert.equal(again.jobs.length, 1);
    assert.ok((await a.json('/api/inbox')).json.entries.length >= 1);

    const r = await sendWebhook(t, 'installation', { action: 'deleted', installation: { id: 9001, account: { login: 'alice' } } });
    assert.equal(r.json.delivered, 1);
    const repos = (await a.json('/api/repos')).json.repos;
    assert.deepEqual(repos.map(x => [x.full_name, x.status]), [['alice/app', 'revoked'], ['alice/lib', 'revoked']]);
    assert.equal(repos[0].status_reason, 'GitHub App uninstalled');
    const st = await storedState(t.ns.objects.get('gh:101').ctx.storage);
    assert.deepEqual(st.jobs.map(j => [j.kind, j.status]), [['inbox-refresh', 'cancelled']]);
    assert.match(st.jobs[0].cancelled_reason, /GitHub App uninstalled/);
    const inbox = (await a.json('/api/inbox')).json;
    assert.deepEqual(inbox.entries, []);
    assert.equal(inbox.jobs.length, 0);
    const link = await a.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: 'https://github.com/alice/app/pull/7' } });
    assert.equal(link.status, 403);
    assert.equal(link.json.error.code, 'repo_access_revoked');
    const imp = await a.json('/api/imports', { method: 'POST', body: { pr_url: 'https://github.com/alice/app/pull/7' } });
    assert.equal(imp.json.error.code, 'repo_access_revoked');
    const ref = await a.json('/api/inbox/refresh', { method: 'POST', body: { repo_id: app.id } });
    assert.equal(ref.json.error.code, 'repo_access_revoked');
    // The index forgot the installation: a later event reaches nobody.
    const later = await sendWebhook(t, 'pull_request', prPayload('opened', {}, { number: 9 }));
    assert.equal(later.json.delivered, 0);
    // Request history is kept (versions, links), never deleted.
    assert.equal((await a.json(`/api/requests/${q.id}`)).json.request.links.length, 1);
  } finally { t.restore(); }
});

test('installation_repositories removed -> that repository is marked removed; the others stay active', async () => {
  const t = await setup();
  try {
    const { a, lib } = await aliceWithReview(t);
    const r = await sendWebhook(t, 'installation_repositories', { action: 'removed', installation: { id: 9001 }, repositories_removed: [{ id: 13, full_name: 'alice/lib' }], repositories_added: [] });
    assert.equal(r.json.delivered, 1);
    const repos = (await a.json('/api/repos')).json.repos;
    assert.equal(repos.find(x => x.id === lib.id).status, 'removed');
    assert.equal(repos.find(x => x.id === lib.id).status_reason, 'Removed from the GitHub App installation');
    assert.equal(repos.find(x => x.full_name === 'alice/app').status, 'active');
    const ref = await a.json('/api/inbox/refresh', { method: 'POST', body: { repo_id: lib.id } });
    assert.equal(ref.json.error.code, 'repo_access_revoked');
    // Reconnecting after the owner adds it back restores it.
    const back = await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 13 } });
    assert.equal(back.status, 200);
    assert.equal(back.json.repo.id, lib.id);
    assert.equal(back.json.repo.status, 'active');
  } finally { t.restore(); }
});

test('pull_request events: opened/closed update the inbox; unknown repos, private repos and unmapped installations are ignored', async () => {
  const t = await setup();
  try {
    const { a } = await aliceWithReview(t);
    await sendWebhook(t, 'pull_request', prPayload('opened', {}, { number: 8, title: 'New one', head: { sha: HEAD2 } }));
    let inbox = (await a.json('/api/inbox')).json;
    assert.ok(inbox.entries.some(e => e.number === 8 && e.state === 'open' && e.source === 'webhook'));
    await sendWebhook(t, 'pull_request', prPayload('closed', {}, { number: 8, state: 'closed', merged: true, head: { sha: HEAD2 } }));
    inbox = (await a.json('/api/inbox')).json;
    assert.ok(!inbox.entries.some(e => e.number === 8), 'closed PRs leave the open inbox');
    assert.equal((await a.json('/api/inbox?state=all')).json.entries.find(e => e.number === 8).state, 'merged');
    await sendWebhook(t, 'pull_request', { ...prPayload('opened', {}, { number: 30 }), repository: { id: 12, full_name: 'alice/secret', private: true } });
    await sendWebhook(t, 'pull_request', { ...prPayload('opened', {}, { number: 31 }), repository: { id: 99, full_name: 'alice/other', private: false } });
    inbox = (await a.json('/api/inbox?state=all')).json;
    assert.ok(!inbox.entries.some(e => e.number === 30 || e.number === 31));
    const none = await sendWebhook(t, 'pull_request', { ...prPayload('opened'), installation: { id: 7777 } });
    assert.equal(none.json.delivered, 0);
    const noInst = await sendWebhook(t, 'pull_request', { ...prPayload('opened'), installation: undefined });
    assert.equal(noInst.status, 202);
  } finally { t.restore(); }
});

test('suspend / unsuspend toggles repository status', async () => {
  const h = harness();
  const repo = { id: 'repo_aaaaaaaaaaaa', full_name: 'alice/app', source: 'github-app', installation_id: 5, github_repo_id: 1, status: 'active', fixture: false };
  h.state.repos.push(repo);
  applyWebhook(h.state, h.deps, { delivery: 's1', event: 'installation', action: 'suspend', installation_id: 5 });
  assert.equal(repo.status, 'suspended');
  applyWebhook(h.state, h.deps, { delivery: 's2', event: 'installation', action: 'unsuspend', installation_id: 5 });
  assert.equal(repo.status, 'active');
  assert.equal(BASE.length, 40);
});

// KAN-138 "handle older deliveries": GitHub does not guarantee delivery order, and a retried delivery can arrive
// after a newer one. An event whose pull_request.updated_at is older than the inbox entry must not roll the inbox
// back, reopen a closed PR or mark reviews stale against an older head. Equal timestamps still apply.
test('KAN-138 older deliveries: a late synchronize to an older head does not roll back the inbox or re-stale reviews', async () => {
  const t = await setup();
  try {
    const { a, rev } = await aliceWithReview(t);
    const newer = await sendWebhook(t, 'pull_request', prPayload('synchronize', { before: HEAD, after: HEAD2 }, { head: { sha: HEAD2 }, updated_at: '2026-12-23T10:00:00Z' }));
    assert.equal(newer.json.applied, 1);
    const reason = (await a.json(`/api/reviews/${rev.id}`)).json.review.stale_reason;
    const events = (await a.json('/api/overview')).json.recent.length;
    const late = await sendWebhook(t, 'pull_request', prPayload('synchronize', { before: BASE, after: HEAD }, { head: { sha: HEAD }, updated_at: '2026-12-23T09:30:00Z' }));
    assert.equal(late.status, 200, 'an older delivery is acknowledged, never failed (no endless redelivery)');
    assert.equal(late.json.applied, 0, 'nothing applied');
    assert.equal(late.json.noop, 1, 'intentional no-op');
    const e = (await a.json('/api/inbox')).json.entries.find(x => x.key === 'alice/app#7');
    assert.equal(e.head_sha, HEAD2, 'inbox keeps the newer head');
    assert.equal(e.updated_at, '2026-12-23T10:00:00Z');
    assert.equal((await a.json(`/api/reviews/${rev.id}`)).json.review.stale_reason, reason, 'stale reason still names the newer head');
    assert.equal((await a.json('/api/overview')).json.recent.length, events, 'no event recorded for the older delivery');
  } finally { t.restore(); }
});

test('KAN-138 older deliveries: a late "opened" does not reopen a PR closed by a newer event; equal timestamps still apply', async () => {
  const t = await setup();
  try {
    const { a } = await aliceWithReview(t);
    await sendWebhook(t, 'pull_request', prPayload('closed', {}, { state: 'closed', updated_at: '2026-12-23T11:00:00Z' }));
    const late = await sendWebhook(t, 'pull_request', prPayload('reopened', {}, { state: 'open', updated_at: '2026-12-23T09:15:00Z' }));
    assert.equal(late.json.noop, 1);
    const find = async () => (await a.json('/api/inbox')).json.entries.find(x => x.key === 'alice/app#7');
    const e = await find();
    assert.ok(!e || e.state === 'closed', 'still closed (or hidden as closed), never reopened by the older event');
    // Same second as the stored entry: applied, as before this change.
    const same = await sendWebhook(t, 'pull_request', prPayload('reopened', {}, { state: 'open', updated_at: '2026-12-23T11:00:00Z' }));
    assert.equal(same.json.applied, 1);
    assert.equal((await find()).state, 'open');
  } finally { t.restore(); }
});
