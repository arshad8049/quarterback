// KAN-148 slice 2: weekly trends on Insights (ISO weeks, UTC, last 8 weeks, n of N per week, derived only from stored
// timestamps) and per-repository severity ordering (show some finding kinds first; never hides anything). Fakes only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { harness, approvedLinked, REQ } from './helpers.js';
import { setup } from './ghfakes.js';

const get = async (h, p) => { const r = await h.call('GET', p); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
async function seeded(h) {
  const s = (await h.call('POST', '/api/fixtures/seed')).json;
  const q = h.state.requests.find(x => x.id === s.request_id);
  return { reqId: q.id, linkId: q.links[0].id, reviewId: s.review_id };
}

test('KAN-148 trends: isoWeek uses ISO 8601 weeks in UTC (Monday start), including year boundaries', async () => {
  const { isoWeek } = await import('../worker/insights.js');
  assert.deepEqual(isoWeek('2026-12-23T10:00:00Z'), { week: '2026-W52', start: '2026-12-21' });
  assert.deepEqual(isoWeek('2026-12-27T23:59:59Z'), { week: '2026-W52', start: '2026-12-21' }, 'Sunday is the last day');
  assert.deepEqual(isoWeek('2026-12-28T00:00:00Z'), { week: '2026-W53', start: '2026-12-28' }, '2026 has 53 ISO weeks');
  assert.deepEqual(isoWeek('2027-01-04T00:00:00Z'), { week: '2027-W01', start: '2027-01-04' });
  assert.deepEqual(isoWeek('2026-01-01T00:00:00Z'), { week: '2026-W01', start: '2025-12-29' }, 'Jan 1 2026 (Thu) is in 2026-W01');
  assert.deepEqual(isoWeek('2026-12-28T00:30:00+01:00'), { week: '2026-W52', start: '2026-12-21' }, 'offsets are converted to UTC');
  assert.equal(isoWeek('not a date'), null);
});

test('KAN-148 trends: 8 weekly buckets ending this week; empty weeks are marked empty, never 0-of-0 rates', async () => {
  const h = harness();
  const i0 = await get(h, '/api/insights');
  assert.equal(i0.trends.weeks.length, 8);
  assert.ok(i0.trends.weeks.every(w => w.empty === true && w.reviews === 0), 'empty workspace: 8 empty weeks');
  assert.equal(i0.trends.weeks.at(-1).week, '2026-W52', 'last bucket is the week of the workspace clock (2026-12-23)');
  assert.equal(i0.trends.weeks[0].week, '2026-W45');
  assert.match(i0.trends.note, /UTC/);
  assert.ok(!JSON.stringify(i0.trends).match(/"(rate|percent|accuracy)[a-z_]*":/), 'no rates: the UI shows n of N');
});

test('KAN-148 trends: the seeded review counts in its week with n of N; decisions count in the week they were recorded', async () => {
  const h = harness();
  const { reviewId } = await seeded(h);
  await h.call('PUT', `/api/reviews/${reviewId}/items/C2`, { state: 'gap', note: 'Math.floor breaks half-up rounding.' });
  await h.call('PUT', `/api/reviews/${reviewId}/items/C1`, { state: 'supported', note: 'Shipping branch checked.' });
  const { trends } = await get(h, '/api/insights');
  const w = trends.weeks.at(-1);
  assert.equal(w.week, '2026-W52');
  assert.equal(w.empty, false);
  assert.equal(w.reviews, 1);
  assert.deepEqual(w.findings, { new: 2, gap_recorded: 1, corrected: 0 }, 'two new findings; the C2 one is upheld as a gap');
  assert.deepEqual(w.decisions, { total: 2, supported: 1, gap: 1, not_applicable: 0 });
  assert.ok(trends.weeks.slice(0, 7).every(x => x.empty), 'the other weeks are empty');
});

test('KAN-148 trends: a finding fixed by a later revision counts once, as corrected, in the week it first appeared', async () => {
  const h = harness();
  const { reqId, linkId } = await seeded(h);
  await h.call('POST', '/api/fixtures/push', { pr_url: 'fixture:invoice-js#1' });
  const rr = await h.call('POST', `/api/requests/${reqId}/links/${linkId}/rereview`);
  assert.equal(rr.status, 201, JSON.stringify(rr.json));
  const w = (await get(h, '/api/insights')).trends.weeks.at(-1);
  assert.equal(w.reviews, 2);
  assert.deepEqual(w.findings, { new: 2, gap_recorded: 0, corrected: 2 }, 'not double counted across revisions');
});

test('KAN-148 trends: reviews older than 8 weeks fall outside the window; a review in an earlier week lands in that week', async () => {
  const h = harness();
  await seeded(h);
  const r = h.state.reviews[0];
  r.created_at = '2026-10-01T09:00:00Z'; // 2026-W40: outside 2026-W45..W52
  let t = (await get(h, '/api/insights')).trends;
  assert.ok(t.weeks.every(w => w.empty), 'outside the window');
  assert.equal(t.outside_window.reviews, 1, 'counted as outside the window, not dropped silently');
  r.created_at = '2026-12-14T09:00:00Z'; // 2026-W51
  t = (await get(h, '/api/insights')).trends;
  const w51 = t.weeks.find(w => w.week === '2026-W51');
  assert.equal(w51.reviews, 1);
  assert.equal(w51.findings.new, 2);
  assert.equal(t.outside_window.reviews, 0);
});

const TESTS_REQ = { ...REQ, criteria: [...REQ.criteria, 'Keep the existing tests passing.'] };
async function noTestsReview(h) {
  const { id, linkId } = await approvedLinked(h, TESTS_REQ);
  const r = await h.call('POST', '/api/reviews', { request_id: id, link_id: linkId });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return r.json.review;
}

test('KAN-148 severity: a repository can list finding kinds to show first; stored with the policy, carried by the review', async () => {
  const h = harness();
  const rev = await noTestsReview(h);
  const list = await get(h, '/api/policies');
  assert.deepEqual(list.orderable_kinds.map(k => k.kind), ['disabled-test', 'outside-scope', 'no-tests', 'sensitive-path', 'deleted', 'ai']);
  assert.deepEqual(list.policies[0].high_kinds, []);
  const put = await h.call('PUT', '/api/policies/octo/demo/severity', { high_kinds: ['no-tests', 'ai'] });
  assert.equal(put.status, 200, JSON.stringify(put.json));
  assert.deepEqual(put.json.policy.high_kinds, ['no-tests', 'ai']);
  assert.deepEqual((await get(h, `/api/reviews/${rev.id}`)).policy, { repo: 'octo/demo', muted_rules: [], high_kinds: ['no-tests', 'ai'] });
  assert.ok(h.state.events.some(e => e.type === 'policy.updated' && /show first/.test(e.detail)));
  // Muting and severity are independent: clearing the muted list keeps the severity preference and vice versa.
  await h.call('PUT', '/api/policies/octo/demo', { muted_rules: ['deleted'] });
  await h.call('PUT', '/api/policies/octo/demo', { muted_rules: [] });
  assert.deepEqual((await get(h, '/api/policies')).policies[0].high_kinds, ['no-tests', 'ai']);
  await h.call('PUT', '/api/policies/octo/demo', { muted_rules: ['deleted'] });
  await h.call('PUT', '/api/policies/octo/demo/severity', { high_kinds: [] });
  const p = (await get(h, '/api/policies')).policies[0];
  assert.deepEqual([p.muted_rules, p.high_kinds], [['deleted'], []]);
  await h.call('PUT', '/api/policies/octo/demo', { muted_rules: [] });
  assert.equal(h.state.policies['octo/demo'], undefined, 'no empty records left behind');
});

test('KAN-148 severity validation: unknown kinds, bad bodies and unknown repositories are refused; nothing stored', async () => {
  const h = harness();
  await noTestsReview(h);
  for (const body of [{ high_kinds: ['secret-kind'] }, { high_kinds: 'ai' }, {}, { high_kinds: ['ai', 'ai', 'ai', 'ai', 'ai', 'ai', 'ai'] }]) {
    const r = await h.call('PUT', '/api/policies/octo/demo/severity', body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.equal(r.json.error.code, 'invalid_input');
  }
  const unknown = await h.call('PUT', '/api/policies/someone/else/severity', { high_kinds: ['ai'] });
  assert.equal(unknown.status, 404);
  assert.equal(unknown.json.error.code, 'repo_not_found');
  assert.equal(h.state.policies?.['octo/demo'], undefined);
});

test('KAN-148 severity: reset clears it', async () => {
  const h = harness();
  await noTestsReview(h);
  await h.call('PUT', '/api/policies/octo/demo/severity', { high_kinds: ['ai'] });
  await h.call('POST', '/api/workspace/reset');
  assert.deepEqual(h.state.policies || {}, {});
});

test('KAN-148 severity isolation: account B cannot read or set A\'s severity preference via direct URLs', async () => {
  const t = await setup();
  try {
    const a = t.jar(); const b = t.jar();
    await t.signIn(a, 'code-alice');
    await t.signIn(b, 'code-bob');
    assert.equal((await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } })).status, 201);
    const put = await a.json('/api/policies/alice/app/severity', { method: 'PUT', body: { high_kinds: ['sensitive-path'] } });
    assert.equal(put.status, 200, JSON.stringify(put.json));
    assert.deepEqual((await b.json('/api/policies')).json.policies, []);
    const steal = await b.json('/api/policies/alice/app/severity', { method: 'PUT', body: { high_kinds: [] } });
    assert.equal(steal.status, 404);
    assert.deepEqual((await a.json('/api/policies')).json.policies[0].high_kinds, ['sensitive-path'], 'A unchanged');
  } finally { t.restore(); }
});

test('KAN-148 severity helper: high kinds first, stable order otherwise, nothing dropped or duplicated', async () => {
  const { orderBySeverity } = await import('../public/js/policy.js');
  const list = [
    { kind: 'rule', flag_kind: 'deleted', text: 'a' }, { kind: 'ai', text: 'b' }, { kind: 'rule', flag_kind: 'no-tests', text: 'c' },
    { kind: 'rule', flag_kind: 'deleted', text: 'd' }, { kind: 'rule', flag_kind: 'disabled-test', text: 'e' },
  ];
  assert.deepEqual(orderBySeverity(list, ['deleted']).map(f => f.text), ['a', 'd', 'b', 'c', 'e']);
  assert.deepEqual(orderBySeverity(list, ['ai', 'no-tests']).map(f => f.text), ['b', 'c', 'a', 'd', 'e']);
  assert.deepEqual(orderBySeverity(list, []).map(f => f.text), ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(orderBySeverity(list, ['unknown-kind']).map(f => f.text), ['a', 'b', 'c', 'd', 'e']);
  const flags = [{ kind: 'no-tests' }, { kind: 'outside-scope' }];
  assert.deepEqual(orderBySeverity(flags, ['outside-scope'], f => f.kind).map(f => f.kind), ['outside-scope', 'no-tests']);
  assert.notEqual(orderBySeverity(list, ['ai']), list, 'returns a new array');
});
