import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { harness, approvedLinked, BASE, GH_DIFF } from './helpers.js';

const hex = s => createHash('sha256').update(s).digest('hex');

function evidence(over = {}, binding = {}) {
  return {
    schema: 'qb-review-evidence/1',
    binding: { status: 'bound', run_id: '11111111-2222-3333-4444-555555555555', base_sha: BASE, patch_sha256: hex(GH_DIFF), problems: [], ...binding },
    qb_revision: 'abc1234', agent: 'claude-code 2.x', started_at: '2026-12-01T00:00:00Z', finished_at: '2026-12-01T00:10:00Z',
    outcome: 'VERIFIED', request: 'Ship it', allowed_paths: ['lib/a.js'], patch: GH_DIFF, patch_withheld: null,
    criteria: [
      { id: 'C1', title: 'Orders over $50 ship free; otherwise shipping is $5.99.', automated: { status: 'passed', source: 'executed-check', evidence: 'CHK-1 passed' } },
      { id: 'C2', title: 'Tax rounding unchanged.', automated: { status: 'passed', source: 'model-judgment', evidence: 'Looks right to the model' } },
    ],
    negatives: [],
    ...over,
  };
}

async function review(h) {
  const { id, linkId } = await approvedLinked(h);
  return (await h.call('POST', '/api/reviews', { request_id: id, link_id: linkId })).json.review.id;
}

test('evidence matching the link maps criteria as reported by the file; verified status stays unknown (ruling 11175)', async () => {
  const h = harness();
  const rid = await review(h);
  const r = await h.call('POST', `/api/reviews/${rid}/evidence`, evidence());
  assert.equal(r.status, 200);
  const [c1, c2] = r.json.review.items;
  assert.equal(c1.automated.status, 'unknown');
  assert.equal(c1.automated.reported.status, 'passed');
  assert.equal(c1.automated.reported.source, 'executed-check');
  assert.equal(c2.automated.status, 'unknown');
  assert.equal(c2.automated.reported.source, 'model-judgment');
  assert.equal(r.json.review.qb_evidence.binding.status, 'bound');
  assert.equal(r.json.review.qb_evidence.matches_link, true);
  assert.equal(r.json.review.qb_evidence.patch, undefined, 'patch text is not stored in the summary');
});

test('binding status unbound -> every automated status unknown', async () => {
  const h = harness();
  const rid = await review(h);
  const r = await h.call('POST', `/api/reviews/${rid}/evidence`, evidence({}, { status: 'unbound', problems: ['Artifact report is missing.'] }));
  assert.equal(r.status, 200);
  for (const it of r.json.review.items) assert.equal(it.automated.status, 'unknown');
  assert.equal(r.json.review.qb_evidence.matches_link, false);
});

test('binding base mismatch -> unknown', async () => {
  const h = harness();
  const rid = await review(h);
  const r = await h.call('POST', `/api/reviews/${rid}/evidence`, evidence({}, { base_sha: 'f'.repeat(40) }));
  for (const it of r.json.review.items) assert.equal(it.automated.status, 'unknown');
  assert.match(r.json.review.qb_evidence.mismatch.join(' '), /base/i);
});

test('binding head mismatch -> unknown; a matching head_sha no longer hides a conflicting patch digest (ruling 11175)', async () => {
  const h = harness();
  const rid = await review(h);
  const r = await h.call('POST', `/api/reviews/${rid}/evidence`, evidence({}, { patch_sha256: 'e'.repeat(64) }));
  for (const it of r.json.review.items) assert.equal(it.automated.status, 'unknown');
  const r2 = await h.call('POST', `/api/reviews/${rid}/evidence`, evidence({}, { patch_sha256: 'e'.repeat(64), head_sha: 'a'.repeat(40) }));
  assert.equal(r2.json.review.qb_evidence.matches_link, false, 'conflicting digest wins over a matching head');
  assert.equal(r2.json.review.items[0].automated.status, 'unknown');
});

test('unmatched criteria -> not-in-file; bad reported statuses -> unknown; secrets scrubbed', async () => {
  const h = harness();
  const rid = await review(h);
  const r = await h.call('POST', `/api/reviews/${rid}/evidence`, evidence({
    criteria: [{ id: 'C1', title: 'Orders over $50 ship free; otherwise shipping is $5.99.', automated: { status: 'great', source: 'executed-check', evidence: 'token sk-ant-abcdefghijklmnop leaked' } }],
  }));
  const [c1, c2] = r.json.review.items;
  assert.equal(c1.automated.status, 'unknown');
  assert.equal(c1.automated.reported.status, 'unknown');
  assert.ok(!JSON.stringify(r.json).includes('sk-ant-abcdefghijklmnop'));
  assert.equal(c2.automated.status, 'unknown');
  assert.equal(c2.automated.mapping, 'not-in-file');
});

test('evidence input validation', async () => {
  const h = harness();
  const rid = await review(h);
  for (const bad of [null, {}, evidence({ schema: 'qb-review-evidence/2' }), evidence({ binding: null }), evidence({ criteria: 'x' })]) {
    const r = await h.call('POST', `/api/reviews/${rid}/evidence`, bad);
    assert.equal(r.status, 400);
  }
  assert.equal((await h.call('POST', '/api/reviews/rev_nope00000000/evidence', evidence())).status, 404);
});
