// KAN-146 senior 11617 (scoped correction to #162 0e8bfbc): Date.parse normalizes impossible calendar dates
// (2026-02-29, 2026-02-30, 24:00) to real instants, so the legacy fallback in linkIdentity must reject any timestamp
// whose parsed instant does not round-trip to the same canonical ISO string. Impossible dates on either side withhold
// even when the ordering would otherwise be valid; a real leap day and 0–3 fractional digits are accepted; equality is
// judged on the instant, across formats; directly bound numeric links are unchanged.
// Fake GitHub, fake storage and an injected clock only. No network, no model, dummy secrets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './ghfakes.js';
import { linkIdentity } from '../worker/quarantine.js';

const rec = added_at => ({ id: 'r', source: 'github-app', full_name: 'octo/pub', github_repo_id: 31, added_at });
const Q = { repo_id: 'r' };
const link = extra => ({ pr: { owner: 'octo', repo: 'pub', number: 3 }, ...extra });
const id = (added_at, linked_at, extra = {}) => linkIdentity({ repos: [rec(added_at)] }, Q, link({ linked_at, ...extra }));

// ---------------------------------------------------------------------------------- impossible dates withhold
for (const [label, added_at, linked_at] of [
  // the senior's probe: added_at valid, linked_at impossible but "later"
  ['impossible linked_at 2026-02-29 (not a leap year)', '2026-02-01T12:00:00Z', '2026-02-29T12:00:00Z'],
  ['impossible linked_at 2026-02-30', '2026-02-01T12:00:00Z', '2026-02-30T12:00:00Z'],
  ['impossible linked_at 2026-04-31', '2026-02-01T12:00:00Z', '2026-04-31T12:00:00Z'],
  ['impossible linked_at hour 24', '2026-02-01T12:00:00Z', '2026-02-02T24:00:00Z'],
  ['impossible linked_at with fraction 2026-02-30T12:00:00.5Z', '2026-02-01T12:00:00Z', '2026-02-30T12:00:00.5Z'],
  // the other side independently: added_at impossible but "earlier"
  ['impossible added_at 2026-02-29', '2026-02-29T12:00:00Z', '2026-03-05T12:00:00Z'],
  ['impossible added_at 2026-02-30', '2026-02-30T12:00:00Z', '2026-03-05T12:00:00Z'],
  ['impossible added_at 2026-11-31', '2026-11-31T12:00:00.000Z', '2026-12-05T12:00:00.000Z'],
  ['impossible added_at hour 24', '2026-02-01T24:00:00Z', '2026-03-05T12:00:00Z'],
  ['impossible month 13 on linked_at', '2026-02-01T12:00:00Z', '2026-13-01T12:00:00Z'],
  ['impossible second 60 on linked_at', '2026-02-01T12:00:00Z', '2026-02-02T12:00:60Z'],
]) {
  test(`11617 helper: legacy fallback withholds on ${label}`, () => {
    assert.equal(id(added_at, linked_at), null);
  });
}

// ---------------------------------------------------------------------------------- valid forms still work
test('11617 helper: a real leap day is accepted on either side', () => {
  assert.equal(id('2024-02-01T12:00:00Z', '2024-02-29T12:00:00Z'), 31);
  assert.equal(id('2024-02-29T12:00:00Z', '2024-03-01T12:00:00Z'), 31);
  assert.equal(id('2024-02-29T23:59:59.999Z', '2024-03-01T00:00:00Z'), 31);
});

test('11617 helper: 0, 1, 2 and 3 fractional digits are accepted on either side', () => {
  const ADDED = '2026-12-01T12:00:00Z';
  for (const linked_at of ['2026-12-02T12:00:00Z', '2026-12-02T12:00:00.5Z', '2026-12-02T12:00:00.50Z', '2026-12-02T12:00:00.500Z', '2026-12-01T12:00:00.001Z']) {
    assert.equal(id(ADDED, linked_at), 31, linked_at);
  }
  for (const added_at of ['2026-12-01T12:00:00Z', '2026-12-01T12:00:00.5Z', '2026-12-01T12:00:00.05Z', '2026-12-01T12:00:00.123Z']) {
    assert.equal(id(added_at, '2026-12-02T12:00:00Z'), 31, added_at);
  }
});

test('11617 helper: equality is judged on the instant across formats and withholds', () => {
  assert.equal(id('2026-12-01T12:00:00Z', '2026-12-01T12:00:00.000Z'), null);
  assert.equal(id('2026-12-01T12:00:00.000Z', '2026-12-01T12:00:00Z'), null);
  assert.equal(id('2026-12-01T12:00:00.5Z', '2026-12-01T12:00:00.500Z'), null);
  assert.equal(id('2026-12-01T12:00:00.50Z', '2026-12-01T12:00:00.5Z'), null);
});

test('11617 helper: a directly bound numeric link is unchanged under impossible dates', () => {
  for (const [a, l] of [['2026-02-01T12:00:00Z', '2026-02-30T12:00:00Z'], ['2026-02-30T12:00:00Z', '2026-03-05T12:00:00Z'], ['2026-02-29T12:00:00Z', '2026-02-29T12:00:00Z']]) {
    assert.equal(id(a, l, { github_repo_id: 55 }), 55);
  }
});

// ---------------------------------------------------------------------------------- route level
const WS = 'gh:101';
const NAMED_PR = 'NAMED_PR_TITLE_11617';
const ws = t => t.ns.instance(WS);

for (const [label, added_at, linked_at] of [
  ['impossible linked_at', '2026-02-01T12:00:00Z', '2026-02-30T12:00:00Z'],
  ['impossible added_at', '2026-02-30T12:00:00Z', '2026-03-05T12:00:00Z'],
]) {
  test(`11617 routes: ${label} withholds the legacy review and both exports`, async () => {
    const t = await setup();
    try {
      const a = t.jar();
      await t.signIn(a, 'code-alice');
      t.world.pulls['octo/pub'][0].title = NAMED_PR;
      const pub = (await a.json('/api/repos', { method: 'POST', body: { full_name: 'octo/pub' } })).json.repo;
      const q = (await a.json('/api/requests', { method: 'POST', body: { title: 'R_11617', repo_id: pub.id, description: '', criteria: ['works'] } })).json.request;
      await a.json(`/api/requests/${q.id}/approve`, { method: 'POST', body: { version: 1 } });
      const l = (await a.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: 'https://github.com/octo/pub/pull/3' } })).json.link;
      const rev = (await a.json('/api/reviews', { method: 'POST', body: { request_id: q.id, link_id: l.id } })).json.review;
      const sl = ws(t).state.requests.find(x => x.id === q.id).links.find(x => x.id === l.id);
      delete sl.github_repo_id;
      sl.linked_at = linked_at;
      ws(t).state.repos.find(r => r.id === pub.id).added_at = added_at;
      const rv = await a.json(`/api/reviews/${rev.id}`);
      assert.equal(rv.status, 403, rv.text.slice(0, 200));
      assert.equal(rv.json.error.code, 'link_identity_unbound');
      assert.ok(!rv.text.includes(NAMED_PR), 'no PR title leaked');
      assert.equal((await a.json(`/api/reviews/${rev.id}/export`)).status, 403);
      assert.equal((await a.json(`/api/reviews/${rev.id}/export.json`)).status, 403);
    } finally { t.restore(); }
  });
}
