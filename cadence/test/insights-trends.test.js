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
  assert.deepEqual(w.findings, { new: 3, gap_recorded: 1, corrected: 0 }, 'three new findings (rule, test check, sample; #98); the C2 one is upheld as a gap');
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
  assert.deepEqual(w.findings, { new: 3, gap_recorded: 0, corrected: 3 }, 'not double counted across revisions (three distinct records with #98)');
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
  assert.equal(w51.findings.new, 3); // rule + test check + sample (#98)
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

// ---------- Senior KAN-148 11328: empty week, ISO week-year boundary, totals vs window, Show first is ordering only ----------
const sum = (xs, f) => xs.reduce((a, x) => a + f(x), 0);
async function secondReview(h) {
  const { id, linkId } = await approvedLinked(h);
  const r = await h.call('POST', '/api/reviews', { request_id: id, link_id: linkId });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return r.json.review;
}

test('KAN-148 11328 trends: a week with no reviews between two active weeks stays empty with zero counts', async () => {
  const h = harness();
  const { reviewId } = await seeded(h);
  const other = await secondReview(h);
  h.state.reviews.find(r => r.id === reviewId).created_at = '2026-12-08T09:00:00Z'; // 2026-W50
  const { trends } = await get(h, '/api/insights');
  assert.deepEqual(trends.weeks.map(w => w.week), ['2026-W45', '2026-W46', '2026-W47', '2026-W48', '2026-W49', '2026-W50', '2026-W51', '2026-W52']);
  const by = Object.fromEntries(trends.weeks.map(w => [w.week, w]));
  assert.equal(by['2026-W50'].empty, false);
  assert.equal(by['2026-W50'].reviews, 1);
  assert.equal(by['2026-W52'].empty, false);
  assert.equal(by['2026-W52'].reviews, 1, `the second review (${other.id}) is in the clock's week`);
  const w51 = by['2026-W51'];
  assert.equal(w51.empty, true, 'the week between is empty');
  assert.equal(w51.start, '2026-12-14');
  assert.equal(w51.reviews, 0);
  assert.deepEqual(w51.findings, { new: 0, gap_recorded: 0, corrected: 0 });
  assert.deepEqual(w51.decisions, { total: 0, supported: 0, gap: 0, not_applicable: 0 });
  assert.equal(trends.outside_window.reviews, 0);
});

test('KAN-148 11328 trends: the 8-week window crosses the ISO week-year boundary (2026-W53 then 2027-W01)', async () => {
  const h = harness({ now: () => '2027-01-05T10:00:00.000Z' }); // Tuesday of 2027-W01
  const { reviewId } = await seeded(h);
  const other = await secondReview(h);
  const third = await secondReview(h);
  const fourth = await secondReview(h);
  const at = { [reviewId]: '2026-12-31T23:30:00Z', [other.id]: '2027-01-03T23:59:59Z', [third.id]: '2027-01-04T00:00:00Z', [fourth.id]: '2026-11-15T12:00:00Z' };
  for (const r of h.state.reviews) r.created_at = at[r.id];
  const i = await get(h, '/api/insights');
  const { trends } = i;
  assert.deepEqual(trends.weeks.map(w => w.week), ['2026-W47', '2026-W48', '2026-W49', '2026-W50', '2026-W51', '2026-W52', '2026-W53', '2027-W01']);
  assert.deepEqual(trends.weeks.map(w => w.start), ['2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28', '2027-01-04']);
  const by = Object.fromEntries(trends.weeks.map(w => [w.week, w]));
  assert.equal(by['2026-W53'].reviews, 2, 'Thu 2026-12-31 and Sun 2027-01-03 are both in 2026-W53');
  assert.equal(by['2027-W01'].reviews, 1, 'Mon 2027-01-04 starts 2027-W01');
  assert.equal(trends.outside_window.reviews, 1, 'Sun 2026-11-15 is 2026-W46, one week before the window');
  assert.match(trends.note, /ending 2027-W01/);
  assert.ok(trends.weeks.slice(0, 6).every(w => w.empty), 'W47..W52 empty');
});

test('KAN-148 11328 totals: every review, finding and decision is either in a week or in outside_window; totals include both', async () => {
  const h = harness();
  const { reviewId } = await seeded(h);
  const other = await secondReview(h);
  await h.call('PUT', `/api/reviews/${reviewId}/items/C2`, { state: 'gap', note: 'Math.floor breaks half-up rounding.' });
  await h.call('PUT', `/api/reviews/${reviewId}/items/C1`, { state: 'supported', note: 'Shipping branch checked.' });
  await h.call('PUT', `/api/reviews/${other.id}/items/C1`, { state: 'supported', note: 'Checked.' });
  const seededRev = h.state.reviews.find(r => r.id === reviewId);
  seededRev.created_at = '2026-09-01T09:00:00Z'; // 2026-W36: outside the window
  for (const it of seededRev.items) if (it.human?.at) it.human.at = '2026-09-02T09:00:00Z'; // its decisions too
  const i = await get(h, '/api/insights');
  const { weeks, outside_window: out } = i.trends;
  assert.equal(out.reviews, 1);
  assert.ok(out.findings >= 1, 'the outside review\'s findings are counted outside the window');
  assert.equal(out.decisions, 2);
  assert.equal(i.total.reviews, 2, 'totals include the review outside the window');
  assert.equal(sum(weeks, w => w.reviews) + out.reviews, i.total.reviews);
  assert.equal(sum(weeks, w => w.findings.new) + out.findings, i.total.findings.raised, 'the same denominator as the totals');
  const c = i.total.criteria;
  assert.equal(sum(weeks, w => w.decisions.total) + out.decisions, c.supported + c.gap + c.not_applicable);
  assert.equal(i.total.criteria.gap, 1, 'the outside-window gap still counts in the totals');
  assert.equal(i.total.findings.gap_recorded >= 1, true);
  assert.equal(sum(weeks, w => w.findings.gap_recorded), 0, 'but not in any week');
});

test('KAN-148 11328 severity: Show first changes order only — same reviews, same findings and flags, same Insights counts', async () => {
  const { orderBySeverity } = await import('../public/js/policy.js');
  const severityKind = (f) => (f && f.kind === 'rule' ? f.flag_kind : f && f.kind); // the helper's default kindOf
  const h = harness();
  const { reviewId } = await seeded(h); // sample review: a disabled-test rule hint, the sample finding, a diff-wide flag
  const rev = { id: reviewId };
  const before = await get(h, `/api/reviews/${rev.id}`);
  const insBefore = await get(h, '/api/insights');
  const kinds = [...new Set([...before.review.findings.map(severityKind), ...before.review.flags.map(f => f.kind)])].filter(Boolean);
  assert.ok(before.review.findings.length >= 2 && kinds.length >= 2, JSON.stringify(kinds));
  const put = await h.call('PUT', '/api/policies/fixture/invoice-js/severity', { high_kinds: ['disabled-test', 'ai'] });
  assert.equal(put.status, 200, JSON.stringify(put.json));
  assert.deepEqual(put.json.policy.high_kinds, ['disabled-test', 'ai']);
  const after = await get(h, `/api/reviews/${rev.id}`);
  assert.deepEqual(after.review.findings, before.review.findings, 'the stored review and its API copy are unchanged');
  assert.deepEqual(after.review.flags, before.review.flags);
  const insAfter = await get(h, '/api/insights');
  assert.deepEqual(insAfter.total, insBefore.total, 'Insights totals unchanged');
  assert.deepEqual(insAfter.trends, insBefore.trends, 'trends unchanged');
  const ids = xs => xs.map(f => JSON.stringify(f)).sort();
  assert.deepEqual(after.policy.high_kinds, ['disabled-test', 'ai']);
  for (const high of [['disabled-test'], ['ai', 'disabled-test'], ['disabled-test', 'outside-scope', 'no-tests', 'sensitive-path', 'deleted', 'ai'], []]) {
    const f = orderBySeverity(after.review.findings, high);
    const g = orderBySeverity(after.review.flags, high, x => x.kind);
    assert.equal(f.length, before.review.findings.length);
    assert.deepEqual(ids(f), ids(before.review.findings), `same findings for ${high}`);
    assert.deepEqual(ids(g), ids(before.review.flags), `same flags for ${high}`);
    const firstLow = f.findIndex(x => !high.includes(severityKind(x)));
    assert.ok(firstLow === -1 || f.slice(firstLow).every(x => !high.includes(severityKind(x))), 'high kinds first, then the rest');
  }
});
