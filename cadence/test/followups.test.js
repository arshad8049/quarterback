// KAN-153 follow-ups (redesign walk, 24 Dec). Fakes only: scripted provider, no model or GitHub calls.
//  1. The request page's Review history count and its "N outstanding findings" come from the same findings: an AI run
//     adds findings after the review was created, so the history must count them too (it read "findings: 0").
//  3. A cannot-tell AI result with no citation is not a violation claim: it is not handed off to an agent. at-risk,
//     cited findings and needs-human-review keep the hand-off exactly as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { harness } from './helpers.js';
import { aiDeps, GH_USER, reply, invoiceAnswer } from './ai-helpers.js';
import { requestHistory } from '../worker/rereview.js';
import * as HANDOFF from '../public/js/handoff.js';

async function seeded(ai) {
  const h = harness({ user: GH_USER, ai });
  await h.call('POST', '/api/fixtures/seed');
  return { h, rv: h.state.reviews[0] };
}

test('follow-up 1: after an AI run, the request history counts the same findings as the outstanding list (Worker path)', async () => {
  const ans = invoiceAnswer();
  ans.criteria[0] = { criterion_id: 'C1', status: 'cannot-tell', finding: 'The shown diff does not settle this criterion.', confidence: 'low', citations: [] };
  const ai = aiDeps({ steps: [reply(ans)] });
  const { h, rv } = await seeded(ai);
  const before = (await h.call('GET', `/api/requests/${rv.request_id}`)).json;
  assert.equal(before.history.at(-1).finding_changes.new, before.unresolved.length, 'before the AI run');
  const r = await h.call('POST', `/api/reviews/${rv.id}/ai`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const page = (await h.call('GET', `/api/requests/${rv.request_id}`)).json;
  const aiCount = page.unresolved.filter(f => f.kind === 'ai').length;
  assert.ok(aiCount >= 3, `AI findings are outstanding: ${aiCount}`);
  const last = page.history.at(-1);
  assert.equal(last.review_id, rv.id);
  // Senior 11227 #2: cannot-tell needs a decision and is counted apart from findings; together they cover the list.
  const sum = (fc) => fc.new + fc.still_present + (fc.needs_decision ?? NaN) + (fc.decided ?? NaN);
  assert.equal(sum(last.finding_changes), page.unresolved.length,
    `history ${JSON.stringify(last.finding_changes)} vs ${page.unresolved.length} outstanding`);
  // The JSON export says the same as its own unresolved list.
  const exp = (await h.call('GET', `/api/reviews/${rv.id}/export.json`)).json;
  assert.equal(sum(exp.review.finding_changes), exp.unresolved.length);
});

test('follow-up 1: requestHistory counts findings without a change mark (added by an AI run) as new; resolved from resolved_findings', () => {
  const r = {
    id: 'rev_x', items: [], finding_changes: { new: 0, still_present: 1, resolved: 2 },
    findings: [{ kind: 'rule', change: 'still-present' }, { kind: 'ai', status: 'cannot-tell' }, { kind: 'ai', status: 'at-risk' }],
    resolved_findings: [{ kind: 'rule', change: 'resolved' }, { kind: 'fixture', change: 'resolved' }],
  };
  // Senior 11227 #2: the cannot-tell needs a decision; it is not a new finding.
  assert.deepEqual(requestHistory([r])[0].finding_changes, { new: 1, still_present: 1, resolved: 2, needs_decision: 1, decided: 0, not_rechecked: 0 });
  // Older records keep working: no findings array, no resolved list.
  assert.deepEqual(requestHistory([{ id: 'rev_y', items: [] }])[0].finding_changes, { new: 0, still_present: 0, resolved: 0, needs_decision: 0, decided: 0, not_rechecked: 0 });
});

test('follow-up 3: hand-off applies to at-risk, cited, rule, fixture and needs-human-review findings, not to an uncited cannot-tell', () => {
  const { handoffApplies } = HANDOFF;
  assert.equal(typeof handoffApplies, 'function', 'handoff.js exports handoffApplies');
  assert.equal(handoffApplies({ kind: 'ai', status: 'cannot-tell', file: null, line: null, text: 'The shown diff does not settle this criterion.' }), false);
  assert.equal(handoffApplies({ kind: 'ai', status: 'cannot-tell', citations: [], text: 'x' }), false);
  // Senior 11227 #1 supersedes the cited exception: a verified location alone establishes no defect.
  assert.equal(handoffApplies({ kind: 'ai', status: 'cannot-tell', file: 'src/invoice.js', line: 3, text: 'x' }), false, 'a cited cannot-tell has no hand-off (11227)');
  assert.equal(handoffApplies({ kind: 'ai', status: 'at-risk', file: 'src/invoice.js', line: 6, text: 'x' }), true);
  assert.equal(handoffApplies({ kind: 'ai', status: 'needs-human-review', model_status: 'at-risk', file: null, line: null, text: 'x', gate: { reason: 'renames' } }), true, 'needs-human-review unchanged');
  assert.equal(handoffApplies({ kind: 'ai', subkind: 'unrequested', status: null, file: null, line: null, text: 'x' }), true, 'unrequested change unchanged');
  assert.equal(handoffApplies({ kind: 'rule', file: 'test/invoice.test.js', line: 5, text: 'x' }), true);
  assert.equal(handoffApplies({ kind: 'fixture', fixture: true, file: 'src/invoice.js', line: 6, text: 'x' }), true);
  assert.equal(handoffApplies({ kind: 'ai', status: 'no-evidence-of-violation', text: 'x' }), false, 'nothing to fix');
});
