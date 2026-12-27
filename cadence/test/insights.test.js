// KAN-148 first slice: review Insights (counts with denominators, from what reviewers recorded) and per-repository
// rule policy (mute noisy rule kinds; still counted). Fakes only: no network, no model.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { harness, approvedLinked, REQ } from './helpers.js';
import { setup } from './ghfakes.js';

async function seeded(h) {
  const s = (await h.call('POST', '/api/fixtures/seed')).json;
  const q = h.state.requests.find(x => x.id === s.request_id);
  return { reqId: q.id, linkId: q.links[0].id, reviewId: s.review_id };
}
const get = async (h, p) => { const r = await h.call('GET', p); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };

test('KAN-148 insights: empty workspace reports zeros with a label, never a rate', async () => {
  const h = harness();
  const i = await get(h, '/api/insights');
  assert.equal(i.label, 'What reviewers recorded');
  assert.match(i.note, /not an accuracy measure/);
  assert.equal(i.total.findings.raised, 0);
  assert.equal(i.total.criteria.total, 0);
  assert.equal(i.total.pull_requests, 0);
  assert.deepEqual(i.repos, []);
  assert.ok(!JSON.stringify(i).match(/"(rate|percent|accuracy)[a-z_]*":/), 'no rates in the API: the UI shows n/N');
});

test('KAN-148 insights: findings by source and by the reviewer\'s decision on their criterion, with denominators', async () => {
  const h = harness();
  const { reviewId } = await seeded(h);
  let i = await get(h, '/api/insights');
  // Seeded sample review (with #98's deterministic test check): a rule hint on C3 (test.skip), the deterministic
  // test-check finding on C3 and the sample AI-format finding on C2 — three distinct records (KAN-148 11316/11328).
  const stored = h.state.reviews.find(r => r.id === reviewId).findings;
  assert.equal(stored.length, 3);
  assert.equal(new Set(stored.map(f => f.id)).size, 3, 'three distinct finding records');
  assert.deepEqual(stored.map(f => [f.kind, f.criterion_id]), [['rule', 'C3'], ['check', 'C3'], ['fixture', 'C2']]);
  assert.equal(i.total.findings.raised, 3);
  assert.deepEqual(i.total.findings.by_source, { rule: 1, check: 1, sample: 1 });
  assert.equal(i.total.findings.undecided, 3, '3 of 3 undecided');
  assert.equal(Object.values(i.total.findings.by_source).reduce((a, b) => a + b, 0), i.total.findings.raised, 'sources partition the denominator');
  assert.deepEqual(i.total.criteria, { total: 3, supported: 0, gap: 0, not_applicable: 0, open: 3 });
  assert.equal(i.total.sample_reviews, 1);
  assert.equal(i.repos.length, 1);
  assert.equal(i.repos[0].repo, 'fixture/invoice-js');

  await h.call('PUT', `/api/reviews/${reviewId}/items/C2`, { state: 'gap', note: 'Math.floor breaks half-up rounding.' });
  await h.call('PUT', `/api/reviews/${reviewId}/items/C3`, { state: 'not-applicable', note: '' });
  await h.call('PUT', `/api/reviews/${reviewId}/items/C1`, { state: 'supported', note: 'Shipping branch checked.' });
  i = await get(h, '/api/insights');
  const f = i.total.findings;
  assert.equal(f.gap_recorded, 1, 'C2 finding upheld as a gap');
  assert.equal(f.not_applicable, 2, 'both C3 findings (rule and test check) on a not-applicable criterion');
  assert.equal(f.undecided, 0);
  assert.equal(f.gap_recorded + f.criterion_met + f.not_applicable + f.undecided + f.diff_wide + f.corrected, f.raised, 'categories partition the denominator');
  assert.deepEqual(i.total.criteria, { total: 3, supported: 1, gap: 1, not_applicable: 1, open: 0 });
});

test('KAN-148 insights: a finding gone on the next revision counts as corrected, once, across the re-review chain', async () => {
  const h = harness();
  const { reqId, linkId } = await seeded(h);
  await h.call('POST', '/api/fixtures/push', { pr_url: 'fixture:invoice-js#1' });
  const rr = await h.call('POST', `/api/requests/${reqId}/links/${linkId}/rereview`);
  assert.equal(rr.status, 201, JSON.stringify(rr.json));
  const i = await get(h, '/api/insights');
  assert.equal(i.total.reviews, 2);
  assert.equal(i.total.pull_requests, 1, 'one request + PR chain');
  assert.equal(i.total.findings.raised, 3, 'not double counted across revisions');
  assert.deepEqual(i.total.findings.by_source, { rule: 1, check: 1, sample: 1 });
  assert.equal(i.total.findings.corrected, 3);
  assert.equal(i.total.findings.undecided, 0);
  assert.deepEqual(i.total.criteria, { total: 3, supported: 0, gap: 0, not_applicable: 0, open: 3 }, 'criteria of the latest review only');
});

const TESTS_REQ = { ...REQ, criteria: [...REQ.criteria, 'Keep the existing tests passing.'] };
async function noTestsReview(h) {
  const { id, linkId } = await approvedLinked(h, TESTS_REQ);
  const r = await h.call('POST', '/api/reviews', { request_id: id, link_id: linkId });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.ok(r.json.review.findings.some(f => f.kind === 'rule' && f.flag_kind === 'no-tests'), JSON.stringify(r.json.review.findings));
  return r.json.review;
}

test('KAN-148 policy: mute "no-tests" for one repository; the review carries the policy and Insights still counts it as muted', async () => {
  const h = harness();
  const rev = await noTestsReview(h);
  const list = await get(h, '/api/policies');
  assert.deepEqual(list.policies.map(p => [p.repo, p.muted_rules]), [['octo/demo', []]]);
  assert.deepEqual(list.mutable_rules.map(r => r.kind), ['no-tests', 'sensitive-path', 'deleted']);

  const put = await h.call('PUT', '/api/policies/octo/demo', { muted_rules: ['no-tests'] });
  assert.equal(put.status, 200, JSON.stringify(put.json));
  assert.deepEqual(put.json.policy.muted_rules, ['no-tests']);
  assert.ok(put.json.policy.updated_at);
  const got = await get(h, `/api/reviews/${rev.id}`);
  assert.deepEqual(got.policy, { repo: 'octo/demo', muted_rules: ['no-tests'], high_kinds: [] }); // slice 2 adds high_kinds
  assert.ok(got.review.findings.some(f => f.flag_kind === 'no-tests'), 'muting hides in the UI only; the stored review is unchanged');

  const i = await get(h, '/api/insights');
  assert.equal(i.total.findings.muted_by_policy, 1);
  assert.equal(i.total.findings.raised, 1, 'a muted hint is still raised');
  assert.deepEqual(i.repos[0].muted_rules, ['no-tests']);
  assert.ok(h.state.events.some(e => e.type === 'policy.updated'), 'policy changes are in the activity log');

  // An empty list removes the policy.
  const clear = await h.call('PUT', '/api/policies/OCTO/demo', { muted_rules: [] });
  assert.equal(clear.status, 200);
  assert.deepEqual(clear.json.policy.muted_rules, []);
  assert.deepEqual((await get(h, `/api/reviews/${rev.id}`)).policy, { repo: 'octo/demo', muted_rules: [], high_kinds: [] });
  assert.equal((await get(h, '/api/insights')).total.findings.muted_by_policy, 0);
});

test('KAN-148 policy validation: a disabled-test or scope rule can never be muted; unknown repos and bad bodies are refused', async () => {
  const h = harness();
  await noTestsReview(h);
  for (const [body, status, code] of [
    [{ muted_rules: ['disabled-test'] }, 400, 'rule_not_mutable'],
    [{ muted_rules: ['outside-scope'] }, 400, 'rule_not_mutable'],
    [{ muted_rules: 'no-tests' }, 400, 'invalid_input'],
    [{}, 400, 'invalid_input'],
  ]) {
    const r = await h.call('PUT', '/api/policies/octo/demo', body);
    assert.equal(r.status, status, JSON.stringify(body));
    assert.equal(r.json.error.code, code);
  }
  const unknown = await h.call('PUT', '/api/policies/someone/else', { muted_rules: ['no-tests'] });
  assert.equal(unknown.status, 404);
  assert.equal(unknown.json.error.code, 'repo_not_found');
  assert.equal(h.state.policies?.['octo/demo'], undefined, 'nothing stored by refused requests');
});

test('KAN-148 reset clears policies', async () => {
  const h = harness();
  await noTestsReview(h);
  await h.call('PUT', '/api/policies/octo/demo', { muted_rules: ['no-tests', 'deleted'] });
  assert.deepEqual(h.state.policies['octo/demo'].muted_rules, ['no-tests', 'deleted']);
  await h.call('POST', '/api/workspace/reset');
  assert.deepEqual(h.state.policies || {}, {});
  assert.deepEqual((await get(h, '/api/policies')).policies, []);
});

test('KAN-148 isolation: account B cannot read A\'s insights or policies, nor set a policy on A\'s repository, via direct URLs', async () => {
  const t = await setup();
  try {
    const a = t.jar(); const b = t.jar();
    await t.signIn(a, 'code-alice');
    await t.signIn(b, 'code-bob');
    const repo = await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } });
    assert.equal(repo.status, 201);
    const put = await a.json('/api/policies/alice/app', { method: 'PUT', body: { muted_rules: ['sensitive-path'] } });
    assert.equal(put.status, 200, JSON.stringify(put.json));
    assert.deepEqual((await a.json('/api/policies')).json.policies.map(p => p.repo), ['alice/app']);

    assert.deepEqual((await b.json('/api/policies')).json.policies, []);
    const bi = (await b.json('/api/insights')).json;
    assert.equal(bi.total.pull_requests, 0);
    assert.deepEqual(bi.repos, []);
    const steal = await b.json('/api/policies/alice/app', { method: 'PUT', body: { muted_rules: [] } });
    assert.equal(steal.status, 404);
    assert.deepEqual((await a.json('/api/policies')).json.policies[0].muted_rules, ['sensitive-path'], 'A\'s policy unchanged');
    // A guest workspace is separate too.
    const g = t.jar();
    assert.deepEqual((await g.json('/api/policies')).json.policies, []);
  } finally { t.restore(); }
});

test('KAN-148 review page helper: muted rule hints and flags are split out (shown on request), never other kinds', async () => {
  const { splitMuted } = await import('../public/js/policy.js');
  const findings = [
    { kind: 'rule', flag_kind: 'no-tests', text: 'a' }, { kind: 'rule', flag_kind: 'disabled-test', text: 'b' },
    { kind: 'ai', status: 'at-risk', text: 'c' }, { kind: 'rule', flag_kind: 'deleted', text: 'd' },
  ];
  const s = splitMuted(findings, ['no-tests', 'deleted', 'disabled-test']);
  assert.deepEqual(s.shown.map(f => f.text), ['b', 'c'], 'disabled-test can never be hidden, even if a policy lists it');
  assert.deepEqual(s.muted.map(f => f.text), ['a', 'd']);
  const flags = splitMuted([{ kind: 'no-tests' }, { kind: 'sensitive-path' }, { kind: 'outside-scope' }], ['sensitive-path', 'outside-scope'], f => f.kind);
  assert.deepEqual(flags.shown.map(f => f.kind), ['no-tests', 'outside-scope']);
  assert.deepEqual(splitMuted(findings, []).muted, []);
});
