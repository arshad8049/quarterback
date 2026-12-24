// Senior ruling 11175 (KAN-131/134), part A: uploaded qb-review-evidence/1 is imported and unverified.
// Case 1: every asserted identifier must agree with the PR (a matching head cannot hide a conflicting
// patch digest). Case 2: a file criterion maps only when its id AND its normalized text equal the
// approved version's criterion; duplicates, conflicting text and text-only (ambiguous) mappings are
// rejected, unrelated checks stay unmapped. The verified status stays "unknown" whatever the file says.
// Fakes only: no network, no model calls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { harness, approvedLinked, BASE, HEAD, GH_DIFF, REQ } from './helpers.js';
import { verifyExportJson, verifyExportText } from '../worker/rereview.js';
import { normCriterionText, TRUST, TRUST_LABEL } from '../worker/evidence.js';

const hex = s => createHash('sha256').update(s).digest('hex');
const [C1_TEXT, C2_TEXT] = REQ.criteria;

function evidence({ binding = {}, criteria } = {}) {
  return {
    schema: 'qb-review-evidence/1',
    binding: { status: 'bound', run_id: 'run-11175', base_sha: BASE, head_sha: HEAD, patch_sha256: hex(GH_DIFF), problems: [], ...binding },
    outcome: 'VERIFIED',
    criteria: criteria || [
      { id: 'C1', title: C1_TEXT, automated: { status: 'passed', source: 'executed-check', evidence: 'CHK-1 passed' } },
      { id: 'C2', title: C2_TEXT, automated: { status: 'passed', source: 'executed-check', evidence: 'CHK-2 passed' } },
    ],
  };
}
async function review(h) {
  const { id, linkId } = await approvedLinked(h);
  return (await h.call('POST', '/api/reviews', { request_id: id, link_id: linkId })).json.review.id;
}
const post = (h, rid, ev) => h.call('POST', `/api/reviews/${rid}/evidence`, ev);
const item = (r, cid) => r.json.review.items.find(i => i.criterion_id === cid);

// ---------------------------------------------------------------- case 1: identifiers
test('case 1 positive control: head, base and patch digest all agree -> identifiers match, file result shown as reported, verified status unknown', async () => {
  const h = harness();
  const rid = await review(h);
  const r = await post(h, rid, evidence());
  assert.equal(r.status, 200);
  const qb = r.json.review.qb_evidence;
  assert.equal(qb.matches_link, true);
  assert.deepEqual(qb.mismatch, []);
  assert.deepEqual(qb.identifiers.map(x => [x.name, x.status]), [['base_sha', 'match'], ['head_sha', 'match'], ['patch_sha256', 'match']]);
  const c1 = item(r, 'C1');
  assert.equal(c1.automated.mapping, 'mapped');
  assert.equal(c1.automated.reported.status, 'passed', 'the file says passed');
  assert.equal(c1.automated.status, 'unknown', 'but Cadence has not verified it');
});

test('case 1: matching head with a conflicting patch digest -> not matched, every item unknown, the digest problem listed', async () => {
  const h = harness();
  const rid = await review(h);
  const r = await post(h, rid, evidence({ binding: { patch_sha256: 'e'.repeat(64) } }));
  assert.equal(r.status, 200);
  const qb = r.json.review.qb_evidence;
  assert.equal(qb.matches_link, false, 'a user-supplied head cannot override a conflicting digest');
  assert.ok(qb.mismatch.some(m => /patch digest/i.test(m)), qb.mismatch.join(' | '));
  assert.equal(qb.identifiers.find(x => x.name === 'head_sha').status, 'match');
  assert.equal(qb.identifiers.find(x => x.name === 'patch_sha256').status, 'mismatch');
  for (const it of r.json.review.items) {
    assert.equal(it.automated.status, 'unknown');
    assert.ok(it.automated.problems.some(p => /patch digest/i.test(p)));
  }
  const x = (await h.call('GET', `/api/reviews/${rid}/export.json`)).json;
  assert.equal(x.qb_evidence.identifiers_match, false);
  assert.ok(x.qb_evidence.problems.some(p => /patch digest/i.test(p)));
});

test('case 1: matching digest with a conflicting head, and evidence naming neither -> not matched', async () => {
  const h = harness();
  const rid = await review(h);
  let r = await post(h, rid, evidence({ binding: { head_sha: 'c'.repeat(40) } }));
  assert.equal(r.json.review.qb_evidence.matches_link, false);
  assert.ok(r.json.review.qb_evidence.mismatch.some(m => /head commit/i.test(m)));
  r = await post(h, rid, evidence({ binding: { head_sha: null, patch_sha256: null } }));
  assert.equal(r.json.review.qb_evidence.matches_link, false);
  assert.ok(r.json.review.qb_evidence.mismatch.some(m => /neither a head commit nor a patch digest/i.test(m)));
  // positive control with only the digest asserted
  r = await post(h, rid, evidence({ binding: { head_sha: null } }));
  assert.equal(r.json.review.qb_evidence.matches_link, true);
  assert.equal(r.json.review.qb_evidence.identifiers.find(x => x.name === 'head_sha').status, 'not-asserted');
});

// ---------------------------------------------------------------- case 2: mapping
test('case 2 positive control: id and approved text match after normalization (case, spacing, NFKC) -> mapped', async () => {
  const h = harness();
  const rid = await review(h);
  const r = await post(h, rid, evidence({ criteria: [
    { id: 'C1', title: '  ORDERS over $50   ship free;\totherwise shipping is $5.99.  ', automated: { status: 'passed', source: 'executed-check', evidence: 'CHK-1' } },
  ] }));
  const c1 = item(r, 'C1');
  assert.equal(c1.automated.mapping, 'mapped');
  assert.equal(c1.automated.reported.status, 'passed');
  assert.equal(c1.automated.status, 'unknown');
  assert.equal(item(r, 'C2').automated.mapping, 'not-in-file');
  assert.equal(normCriterionText('Ａｂｃ  D.'), 'abc d.', 'NFKC + lower case + collapsed whitespace; punctuation kept');
});

test('case 2: same id with unrelated text -> rejected (conflicting text), never mapped; unrelated checks stay unmapped', async () => {
  const h = harness();
  const rid = await review(h);
  const r = await post(h, rid, evidence({ criteria: [
    { id: 'C1', title: 'The logo is blue.', automated: { status: 'passed', source: 'executed-check', evidence: 'CHK-1 passed' } },
    { id: 'X9', title: 'Lint is clean.', automated: { status: 'passed', source: 'executed-check', evidence: 'lint ok' } },
  ] }));
  assert.equal(r.json.review.qb_evidence.matches_link, true, 'binding is fine; mapping is the problem');
  const c1 = item(r, 'C1');
  assert.equal(c1.automated.status, 'unknown');
  assert.equal(c1.automated.mapping, 'rejected');
  assert.equal(c1.automated.reported, null, 'a rejected entry does not lend its result to C1');
  assert.ok(c1.automated.problems.some(p => /differs from the approved C1 text/.test(p)), c1.automated.problems.join(' | '));
  const m = r.json.review.qb_evidence.mapping;
  assert.equal(m.find(e => e.evidence_id === 'C1').status, 'rejected');
  assert.equal(m.find(e => e.evidence_id === 'C1').reason, 'conflicting_text');
  assert.equal(m.find(e => e.evidence_id === 'X9').status, 'unmapped');
  assert.equal(m.find(e => e.evidence_id === 'X9').criterion_id, null);
});

test('case 2: text alone (wrong or missing id) is ambiguous and rejected; duplicate ids and duplicate texts are rejected', async () => {
  const h = harness();
  const rid = await review(h);
  let r = await post(h, rid, evidence({ criteria: [
    { id: 'C7', title: C1_TEXT, automated: { status: 'passed', source: 'executed-check', evidence: 'x' } },
    { title: C2_TEXT, automated: { status: 'passed', source: 'executed-check', evidence: 'y' } },
  ] }));
  for (const cid of ['C1', 'C2']) assert.equal(item(r, cid).automated.reported, null, `${cid} not mapped by text alone`);
  assert.deepEqual(r.json.review.qb_evidence.mapping.map(e => [e.status, e.reason]), [['rejected', 'ambiguous'], ['rejected', 'ambiguous']]);
  assert.ok(item(r, 'C1').automated.problems.some(p => /by text alone/.test(p)));

  r = await post(h, rid, evidence({ criteria: [
    { id: 'C1', title: C1_TEXT, automated: { status: 'passed', source: 'executed-check', evidence: 'a' } },
    { id: 'C1', title: C1_TEXT, automated: { status: 'failed', source: 'executed-check', evidence: 'b' } },
  ] }));
  assert.equal(item(r, 'C1').automated.mapping, 'rejected');
  assert.equal(item(r, 'C1').automated.reported, null);
  assert.ok(r.json.review.qb_evidence.mapping.every(e => e.reason === 'duplicate_id'));

  r = await post(h, rid, evidence({ criteria: [
    { id: 'C2', title: C1_TEXT, automated: { status: 'passed', source: 'executed-check', evidence: 'a' } },
    { id: 'C1', title: C1_TEXT, automated: { status: 'passed', source: 'executed-check', evidence: 'b' } },
  ] }));
  assert.ok(r.json.review.qb_evidence.mapping.every(e => e.status === 'rejected' && e.reason === 'duplicate_text'));
  assert.equal(item(r, 'C1').automated.mapping, 'rejected');

  r = await post(h, rid, evidence({ criteria: [{ id: 'C1', automated: { status: 'passed', source: 'executed-check', evidence: 'no title' } }] }));
  assert.equal(item(r, 'C1').automated.mapping, 'rejected', 'an id without text cannot be checked against the approved meaning');
  assert.equal(r.json.review.qb_evidence.mapping[0].reason, 'missing_text');
});

test('mapping uses the approved version the review is bound to, not a later edit', async () => {
  const h = harness();
  const { id, linkId } = await approvedLinked(h);
  const rid = (await h.call('POST', '/api/reviews', { request_id: id, link_id: linkId })).json.review.id;
  // control before the edit
  assert.equal(item(await post(h, rid, evidence()), 'C1').automated.mapping, 'mapped');
  await h.call('POST', `/api/requests/${id}/versions`, { description: 'd', criteria: [{ id: 'C1', text: 'Something else entirely.' }, { id: 'C2', text: C2_TEXT }], exclusions: [] });
  await h.call('POST', `/api/requests/${id}/approve`, { version: 2 });
  const l2 = (await h.call('POST', `/api/requests/${id}/links`, { pr_url: 'https://github.com/octo/demo/pull/7' })).json.link;
  const rid2 = (await h.call('POST', '/api/reviews', { request_id: id, link_id: l2.id })).json.review.id;
  const r = await post(h, rid2, evidence());
  assert.equal(item(r, 'C1').automated.mapping, 'rejected', 'v1 text no longer matches the v2 criterion C1');
  assert.equal(item(r, 'C2').automated.mapping, 'mapped');
});

// ---------------------------------------------------------------- trust label + export
test('uploaded evidence is always labelled Imported — unverified; verified status unknown even when the file says bound/passed/executed-check', async () => {
  const h = harness();
  const rid = await review(h);
  const r = await post(h, rid, evidence());
  const qb = r.json.review.qb_evidence;
  assert.equal(TRUST, 'imported-unverified');
  assert.equal(TRUST_LABEL, 'Imported — unverified');
  assert.equal(qb.trust, TRUST);
  assert.equal(qb.trust_label, TRUST_LABEL);
  assert.equal(qb.verified, 'unknown');
  for (const it of r.json.review.items) {
    assert.equal(it.automated.trust, TRUST);
    assert.equal(it.automated.status, 'unknown');
    assert.notEqual(it.automated.source, 'executed-check', 'the self-reported source is not presented as ours');
    assert.equal(it.automated.reported.source, 'executed-check');
  }
});

test('export (JSON + text) preserves trust label, identifier results, mapping, rejections and problems', async () => {
  const h = harness();
  const rid = await review(h);
  await post(h, rid, evidence({ binding: { patch_sha256: 'e'.repeat(64) }, criteria: [
    { id: 'C1', title: 'The logo is blue.', automated: { status: 'passed', source: 'executed-check', evidence: 'CHK-1 passed' } },
    { id: 'C2', title: C2_TEXT, automated: { status: 'failed', source: 'executed-check', evidence: 'CHK-2 failed' } },
    { id: 'X9', title: 'Lint is clean.', automated: { status: 'passed', source: 'executed-check', evidence: 'lint ok' } },
  ] }));
  const x = (await h.call('GET', `/api/reviews/${rid}/export.json`)).json;
  assert.equal((await verifyExportJson(x)).ok, true);
  assert.equal(x.qb_evidence.trust, TRUST);
  assert.equal(x.qb_evidence.trust_label, TRUST_LABEL);
  assert.equal(x.qb_evidence.verified, 'unknown');
  assert.equal(x.qb_evidence.identifiers_match, false);
  assert.equal(x.qb_evidence.bound, undefined, 'no "bound" flag that reads as verified');
  assert.deepEqual(x.qb_evidence.identifiers.map(i => i.status), ['match', 'match', 'mismatch']);
  assert.deepEqual(x.qb_evidence.mapping.map(e => [e.evidence_id, e.status, e.reason]), [['C1', 'rejected', 'conflicting_text'], ['C2', 'mapped', null], ['X9', 'unmapped', null]]);
  const c1 = x.criteria.find(c => c.id === 'C1').automated;
  const c2 = x.criteria.find(c => c.id === 'C2').automated;
  assert.equal(c1.status, 'unknown'); assert.equal(c1.trust, TRUST); assert.equal(c1.mapping, 'rejected');
  assert.equal(c2.status, 'unknown'); assert.equal(c2.reported.status, 'failed', 'reported failures are preserved');
  assert.ok(c2.problems.some(p => /patch digest/i.test(p)));
  const t = (await h.call('GET', `/api/reviews/${rid}/export`)).text;
  assert.equal((await verifyExportText(t)).ok, true);
  for (const s of [
    'QB evidence: Imported — unverified (verified status: unknown)',
    'identifiers do NOT match this PR',
    'patch_sha256: mismatch',
    'C1 "The logo is blue." -> rejected (conflicting_text)',
    'X9 "Lint is clean." -> unmapped (unrelated check)',
    'Automated: unknown — Imported — unverified; reported by the file: failed (executed-check) — CHK-2 failed',
  ]) assert.ok(t.includes(s), `text export has: ${s}\n${t}`);
});
