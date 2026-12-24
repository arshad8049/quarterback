// Senior ruling 11175, part C: keyword links between rule flags and criteria are labelled advisory
// hints. They never give credit, never change coverage counts, verdicts or automated status, and the
// original diff-wide flag stays listed. Fixture data only; no model calls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { harness } from './helpers.js';
import { coverage, buildExport } from '../worker/rereview.js';

const SKIP_CRIT = 'Existing tests keep running; none are skipped.';

async function fixtureReview(h, criteria) {
  const id = (await h.call('POST', '/api/requests', { title: 't', description: 'd', criteria, exclusions: [] })).json.request.id;
  await h.call('POST', `/api/requests/${id}/approve`, { version: 1 });
  const l = (await h.call('POST', `/api/requests/${id}/links`, { pr_url: 'fixture:invoice-js#1' })).json.link;
  return { id, review: (await h.call('POST', '/api/reviews', { request_id: id, link_id: l.id })).json.review };
}

test('rule hints are labelled advisory hints and keep the diff-wide flag', async () => {
  const h = harness();
  const { review } = await fixtureReview(h, [SKIP_CRIT]);
  const hints = review.findings.filter(f => f.kind === 'rule');
  assert.ok(hints.length >= 1, 'the skip criterion gets a keyword hint');
  for (const f of hints) {
    assert.equal(f.advisory, true);
    assert.equal(f.hint, true);
    assert.ok(review.flags.some(g => g.kind === f.flag_kind && g.file === f.file && g.line === f.line && g.text === f.text), 'the original flag is still in review.flags');
  }
  const x = (await h.call('GET', `/api/reviews/${review.id}/export.json`)).json;
  assert.ok(x.diff_flags.some(g => g.kind === 'disabled-test'), 'diff-wide flag in the export');
  const t = (await h.call('GET', `/api/reviews/${review.id}/export`)).text;
  assert.match(t, /Rule hint \(advisory; no credit, coverage or verdict change\): \[Rule \(heuristic\) — matched by keywords\]/);
});

test('coverage counts, verdicts and automated status are identical with and without rule hints', async () => {
  const h = harness();
  const { id, review } = await fixtureReview(h, [SKIP_CRIT, 'Orders over $50 ship free; otherwise shipping is $5.99.']);
  assert.ok(review.findings.some(f => f.kind === 'rule'));
  const rid = review.id;
  await h.call('PUT', `/api/reviews/${rid}/items/C2`, { state: 'supported', note: 'shipping rule visible in the diff' });
  const stored = h.state.reviews.find(r => r.id === rid);
  const withHints = { review: (await h.call('GET', `/api/reviews/${rid}`)).json.review, export: (await h.call('GET', `/api/reviews/${rid}/export.json`)).json, overview: (await h.call('GET', '/api/overview')).json.counts, list: (await h.call('GET', '/api/reviews')).json.reviews.find(r => r.id === rid).counts };
  // the same review with every rule hint removed
  const saved = stored.findings;
  stored.findings = saved.filter(f => f.kind !== 'rule');
  const without = { review: (await h.call('GET', `/api/reviews/${rid}`)).json.review, export: (await h.call('GET', `/api/reviews/${rid}/export.json`)).json, overview: (await h.call('GET', '/api/overview')).json.counts, list: (await h.call('GET', '/api/reviews')).json.reviews.find(r => r.id === rid).counts };
  stored.findings = saved;
  assert.deepEqual(coverage(withHints.review), coverage(without.review));
  assert.deepEqual(withHints.export.review.coverage, without.export.review.coverage);
  assert.deepEqual(withHints.overview, without.overview);
  assert.deepEqual(withHints.list, without.list);
  assert.equal(withHints.review.status, without.review.status);
  assert.deepEqual(withHints.review.items.map(i => [i.criterion_id, i.human.state, i.automated]), without.review.items.map(i => [i.criterion_id, i.human.state, i.automated]));
  assert.deepEqual(withHints.export.criteria.map(c => [c.id, c.automated, c.human.state]), without.export.criteria.map(c => [c.id, c.automated, c.human.state]));
  // deciding the hinted criterion is still a human act; hints never complete it
  assert.equal(withHints.review.items.find(i => i.criterion_id === 'C1').human.state, 'open');
  assert.equal(withHints.review.status, 'open');
  // and the export builder agrees on pure data
  const v = h.state.requests.find(q => q.id === id).versions[0];
  const a = buildExport({ review: stored, request: null, link: null, version: v, diffSha256: 'sha256:0', history: [], exportedAt: 'x' });
  const b = buildExport({ review: { ...stored, findings: stored.findings.filter(f => f.kind !== 'rule') }, request: null, link: null, version: v, diffSha256: 'sha256:0', history: [], exportedAt: 'x' });
  assert.deepEqual(a.review.coverage, b.review.coverage);
});
