// KAN-146 senior 11613 (scoped correction to #162 16d678c): the legacy fallback in linkIdentity may use the request's
// own repository record only when BOTH timestamps are valid persisted ISO timestamps and the record's added_at is
// strictly before the link's linked_at. Missing (either side, independently), malformed, equal or reversed dates
// withhold. Directly bound numeric links and strictly older valid records are preserved.
// Fake GitHub, fake storage and an injected clock only. No network, no model, dummy secrets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, pull } from './ghfakes.js';
import { linkIdentity } from '../worker/quarantine.js';

// ---------------------------------------------------------------------------------- helper level (the senior's probe)
const REC = { id: 'r', source: 'github-app', full_name: 'octo/pub', github_repo_id: 31, added_at: '2026-12-01T12:00:00.000Z' };
const state = rec => ({ repos: [rec] });
const Q = { repo_id: 'r' };
const link = extra => ({ pr: { owner: 'octo', repo: 'pub', number: 3 }, ...extra });

for (const [label, rec, l] of [
  ['missing linked_at', REC, link({})],
  ['malformed linked_at ("bad")', REC, link({ linked_at: 'bad' })],
  ['non-ISO linked_at that Date.parse accepts ("2026")', REC, link({ linked_at: '2026' })],
  ['linked_at equal to added_at', REC, link({ linked_at: REC.added_at })],
  ['linked_at before added_at (reversed)', REC, link({ linked_at: '2026-11-30T12:00:00.000Z' })],
  ['missing added_at', { ...REC, added_at: undefined }, link({ linked_at: '2026-12-02T12:00:00.000Z' })],
  ['malformed added_at', { ...REC, added_at: 'bad' }, link({ linked_at: '2026-12-02T12:00:00.000Z' })],
  ['non-string linked_at (number)', REC, link({ linked_at: Date.parse('2026-12-02T12:00:00.000Z') })],
  ['non-ISO linked_at later than added_at ("2026-12-02", date only)', REC, link({ linked_at: '2026-12-02' })],
  ['non-ISO linked_at later than added_at ("Dec 2, 2026")', REC, link({ linked_at: 'Dec 2, 2026 12:00 UTC' })],
  ['non-ISO added_at earlier than linked_at', { ...REC, added_at: 'Nov 30, 2026' }, link({ linked_at: '2026-12-02T12:00:00.000Z' })],
]) {
  test(`11613 helper: legacy fallback withholds on ${label}`, () => {
    assert.equal(linkIdentity(state(rec), Q, l), null);
  });
}

test('11613 helper: a strictly older valid record still supplies the identity', () => {
  assert.equal(linkIdentity(state(REC), Q, link({ linked_at: '2026-12-01T12:00:00.001Z' })), 31);
  assert.equal(linkIdentity(state(REC), Q, link({ linked_at: '2026-12-02T12:00:00Z' })), 31);
});

test('11613 helper: a directly bound numeric link is preserved whatever its dates', () => {
  for (const linked_at of [undefined, 'bad', REC.added_at, '2026-11-30T12:00:00.000Z']) {
    assert.equal(linkIdentity(state(REC), Q, link({ github_repo_id: 55, linked_at })), 55);
    assert.equal(linkIdentity(state({ ...REC, added_at: undefined }), Q, link({ github_repo_id: 55, linked_at })), 55);
  }
});

// ---------------------------------------------------------------------------------- route level
const WS = 'gh:101';
const NAMED_REQ = 'NAMED_REQUEST_11613';
const NAMED_PR = 'NAMED_PR_TITLE_11613';
const ws = t => t.ns.instance(WS);
const noLeak = (label, text, secrets) => { for (const s of secrets) assert.ok(!String(text).includes(s), `${label} leaks ${s}`); };
const storedLink = (t, qid, linkId) => ws(t).state.requests.find(x => x.id === qid).links.find(l => l.id === linkId);
const storedRepo = (t, id) => ws(t).state.repos.find(r => r.id === id);

async function world(t) {
  const a = t.jar();
  await t.signIn(a, 'code-alice');
  t.world.pulls['octo/pub'][0].title = NAMED_PR;
  const pub = (await a.json('/api/repos', { method: 'POST', body: { full_name: 'octo/pub' } })).json.repo;
  const q = (await a.json('/api/requests', { method: 'POST', body: { title: NAMED_REQ, repo_id: pub.id, description: '', criteria: ['works'] } })).json.request;
  await a.json(`/api/requests/${q.id}/approve`, { method: 'POST', body: { version: 1 } });
  const l = (await a.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: 'https://github.com/octo/pub/pull/3' } })).json.link;
  const rev = (await a.json('/api/reviews', { method: 'POST', body: { request_id: q.id, link_id: l.id } })).json.review;
  assert.ok(l && rev, 'world built');
  return { a, pub, q, l, rev };
}
// Make the stored link a legacy (pre-binding) link, then set the two timestamps under test.
function legacy(t, w, { added_at, linked_at }) {
  const sl = storedLink(t, w.q.id, w.l.id);
  delete sl.github_repo_id;
  if (linked_at === undefined) delete sl.linked_at; else sl.linked_at = linked_at;
  const rec = storedRepo(t, w.pub.id);
  if (added_at === undefined) delete rec.added_at; else rec.added_at = added_at;
}
const OLD = '2026-12-01T12:00:00.000Z';
const NEW = '2026-12-02T12:00:00.000Z';

for (const [label, dates] of [
  ['missing linked_at', { added_at: OLD, linked_at: undefined }],
  ['missing added_at', { added_at: undefined, linked_at: NEW }],
  ['malformed linked_at', { added_at: OLD, linked_at: 'bad' }],
  ['equal timestamps', { added_at: OLD, linked_at: OLD }],
  ['reversed timestamps', { added_at: NEW, linked_at: OLD }],
]) {
  test(`11613 routes: ${label} withholds the legacy link on detail, list and export, and a fresh link does not inherit history`, async () => {
    const t = await setup();
    try {
      const w = await world(t);
      legacy(t, w, dates);
      const rv = await w.a.json(`/api/reviews/${w.rev.id}`);
      assert.equal(rv.status, 403, rv.text.slice(0, 200));
      assert.equal(rv.json.error.code, 'link_identity_unbound');
      noLeak('review detail', rv.text, [NAMED_PR]);
      const ex = await w.a.json(`/api/reviews/${w.rev.id}/export`);
      assert.equal(ex.status, 403, 'text export: ' + ex.text.slice(0, 200));
      const exj = await w.a.json(`/api/reviews/${w.rev.id}/export.json`);
      assert.equal(exj.status, 403, 'json export: ' + exj.text.slice(0, 200));
      const det = await w.a.json(`/api/requests/${w.q.id}`);
      assert.equal(det.status, 200, det.text.slice(0, 200));
      assert.equal(det.json.request.links.length, 0, 'request detail served without the unbound link');
      noLeak('request detail', det.text, [NAMED_PR]);
      const list = await w.a.json('/api/reviews');
      assert.equal(list.status, 200, list.text.slice(0, 200));
      assert.ok(!(list.json.reviews || []).some(r => r.id === w.rev.id), 'withheld review is not listed');
      noLeak('review list', list.text, [NAMED_PR]);
      // fresh link: new bound link and review; the old review stays unavailable
      const l2 = (await w.a.json(`/api/requests/${w.q.id}/links`, { method: 'POST', body: { pr_url: 'https://github.com/octo/pub/pull/3' } })).json.link;
      assert.ok(l2 && l2.id !== w.l.id, 'fresh link created');
      assert.equal(storedLink(t, w.q.id, l2.id).github_repo_id, 31, 'fresh link is bound to the numeric id');
      const rv2 = (await w.a.json('/api/reviews', { method: 'POST', body: { request_id: w.q.id, link_id: l2.id } })).json.review;
      assert.ok(rv2 && rv2.id !== w.rev.id, 'fresh review, not the old one');
      assert.equal((await w.a.json(`/api/reviews/${rv2.id}`)).status, 200);
      assert.equal((await w.a.json(`/api/reviews/${w.rev.id}`)).status, 403, 'old content not inherited');
    } finally { t.restore(); }
  });
}

test('11613 routes: a strictly older valid record still serves the legacy link (detail and export)', async () => {
  const t = await setup();
  try {
    const w = await world(t);
    legacy(t, w, { added_at: OLD, linked_at: NEW });
    const rv = await w.a.json(`/api/reviews/${w.rev.id}`);
    assert.equal(rv.status, 200, rv.text.slice(0, 200));
    assert.equal((await w.a.json(`/api/reviews/${w.rev.id}/export.json`)).status, 200);
  } finally { t.restore(); }
});
