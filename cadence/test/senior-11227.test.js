// KAN-153 senior ruling 11227 (counts and hand-off). Fakes only: scripted provider, no model or GitHub calls.
//  1. "Cannot tell" means insufficient evidence: no fix hand-off from any entry point, even with a verified citation.
//     The producer (buildHandoff) itself refuses it; View line and the human decision stay available.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as HANDOFF from '../public/js/handoff.js';

const HEAD = '8c27db94e1f0a3b5c6d7e8f90a1b2c3d4e5f6a7b';
const DIFF = [
  'diff --git a/src/invoice.js b/src/invoice.js', '--- a/src/invoice.js', '+++ b/src/invoice.js', '@@ -1,2 +1,2 @@',
  " 'use strict';", '+  return Math.floor(discounted + discounted * taxPct / 100) + shippingCents;', '',
].join('\n');
function page(finding) {
  const version = { n: 1, digest: 'sha256:' + 'd'.repeat(64), approved_at: '2026-12-01T00:00:00Z', criteria: [{ id: 'C3', text: 'Totals stay in cents.' }], exclusions: [], allowed_paths: [] };
  return {
    review: { id: 'rev_1', version: 1, head_sha: HEAD, stale: false, superseded_by: null },
    request: { id: 'req_1', approved_version: 1, versions: [version] },
    link: { id: 'lnk_1', version: 1, superseded_by: null, pr: { owner: 'o', repo: 'r', number: 1, head_sha: HEAD } },
    finding, criterion: version.criteria[0], version, diffText: DIFF,
  };
}
const CITED_CT = { kind: 'ai', status: 'cannot-tell', criterion_id: 'C3', file: 'src/invoice.js', line: 2, citations: [{ file: 'src/invoice.js', line: 2, verified: true }], text: 'The shown diff does not settle this criterion.' };
const UNCITED_CT = { kind: 'ai', status: 'cannot-tell', criterion_id: 'C3', file: null, line: null, citations: [], text: 'The shown diff does not settle this criterion.' };

test('11227 #1: handoffApplies is false for every cannot-tell AI result, cited or not; other findings unchanged', () => {
  const { handoffApplies } = HANDOFF;
  assert.equal(handoffApplies(UNCITED_CT), false);
  assert.equal(handoffApplies(CITED_CT), false, 'a verified location alone establishes no defect');
  assert.equal(handoffApplies({ ...CITED_CT, citations: undefined }), false, 'file only');
  assert.equal(handoffApplies({ kind: 'ai', status: 'at-risk', file: 'src/invoice.js', line: 2, text: 'x' }), true);
  assert.equal(handoffApplies({ kind: 'ai', status: 'needs-human-review', model_status: 'at-risk', text: 'x', gate: { reason: 'renames' } }), true);
  assert.equal(handoffApplies({ kind: 'ai', subkind: 'unrequested', status: null, text: 'x' }), true);
  assert.equal(handoffApplies({ kind: 'rule', file: 'a', line: 1, text: 'x' }), true);
  assert.equal(handoffApplies({ kind: 'fixture', fixture: true, text: 'x' }), true);
});

test('11227 #1: the buildHandoff producer refuses a cannot-tell finding (cited or uncited) on a current review: no text, a reason', () => {
  for (const f of [CITED_CT, UNCITED_CT]) {
    const out = HANDOFF.buildHandoff(page(f));
    assert.equal(out.text, '', 'no brief');
    assert.equal(out.refused, true);
    assert.equal(out.stale, undefined, 'refused because of the status, not staleness');
    assert.equal(out.reason, HANDOFF.HANDOFF_CANNOT_TELL);
  }
  assert.match(HANDOFF.HANDOFF_CANNOT_TELL, /cannot tell/i);
  assert.match(HANDOFF.HANDOFF_CANNOT_TELL, /decide/i);
  // at-risk on the same page still produces a brief with the cited line.
  const ok = HANDOFF.buildHandoff(page({ ...CITED_CT, status: 'at-risk' }));
  assert.ok(ok.text.includes('Math.floor'));
  assert.notEqual(ok.refused, true);
});
