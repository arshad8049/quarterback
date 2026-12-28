// KAN-140 senior ruling 11365 (correction of PR #114, on top of 11351):
// a. "Missing from the diff" is never coverage by itself: a resolution needs positive current evidence (the prior cited file
//    shown to the model in full on this head, and a definite, cited current assessment of the criterion) plus an explicit
//    "resolved" reassessment. Omitted, renamed, reverted, deleted and truncated paths stay pending.
// b. still-present links only by stable evidence (same fingerprint, or same criterion/subkind AND the prior cited file), one
//    to one; never by array order or criterion/subkind alone. Ambiguous -> pending. (The senior's exact repro is below.)
// c. At most 30 carried items are reassessed per run; assessed and remaining counts are shown; overflow stays pending,
//    never corrected, and no second batch/provider call is made.
// d. Mutation responses (decision, evidence, AI run success and failure, re-review) return the normalized public view;
//    stored history is not rewritten.
// e. Resolution is refused for cannot-tell, needs-human-review or a missing assessment.
// Driven through the real producer where the shape allows it (route -> createReview / rereview / runAi); the false-match
// repro is also run on reconcileReassessment directly, where the senior reproduced it. Fakes only: scripted provider,
// fake GitHub, fake time; no network, no model, dummy values.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { harness, fakeGitHub, ghPull, approvedLinked, HEAD } from './helpers.js';
import { aiDeps, fakeProvider, failWith, reply, GH_USER } from './ai-helpers.js';
import * as RR from '../worker/rereview.js';
import { insights } from '../worker/insights.js';

const H2 = 'c'.repeat(40);
const H3 = 'd'.repeat(40);
const CRIT = { title: 'Tax and shipping', description: 'Invoice totals.', criteria: ['Tax is rounded half-up to the cent.', 'Orders over $50 ship free; otherwise shipping is $5.99.'], exclusions: [] };
const FLOOR = 'export const tax = (c, p) => Math.floor(c * p / 100);';
const ROUND = 'export const tax = (c, p) => Math.round(c * p / 100);';
const SHIP_BAD = 'export const ship = (c) => (c >= 5000 ? 0 : 500);';
const SHIP_OK = 'export const ship = (c) => (c > 5000 ? 0 : 599);';
const C1_TEXT = 'Tax is floored with Math.floor instead of rounded half-up.';
const C2_TEXT = 'Shipping threshold and amount differ from the request.';
// Files with added lines; line 1 of each is context, added lines start at new-side line 2.
const fileDiff = (file, lines) => [
  `diff --git a/${file} b/${file}`, 'index 1111111..2222222 100644', `--- a/${file}`, `+++ b/${file}`,
  `@@ -1,1 +1,${1 + lines.length} @@`, ' // invoice', ...lines.map(l => '+' + l), '',
].join('\n');
const diffOf = (lines, file = 'src/tax.js') => fileDiff(file, lines);
const renamedDiff = (from, to, lines) => [
  `diff --git a/${from} b/${to}`, 'similarity index 80%', `rename from ${from}`, `rename to ${to}`, `--- a/${from}`, `+++ b/${to}`,
  `@@ -1,1 +1,${1 + lines.length} @@`, ' // invoice', ...lines.map(l => '+' + l), '',
].join('\n');
const deletedDiff = (file, lines) => [
  `diff --git a/${file} b/${file}`, 'deleted file mode 100644', 'index 2222222..0000000', `--- a/${file}`, '+++ /dev/null',
  `@@ -1,${lines.length} +0,0 @@`, ...lines.map(l => '-' + l), '',
].join('\n');
// new-side line of `text` in `file` of a multi-file diff
function lineIn(diff, file, text) {
  let cur = null; let n = 0;
  for (const raw of diff.split('\n')) {
    if (raw.startsWith('diff --git ')) { cur = / b\/(.+)$/.exec(raw)[1]; continue; }
    const hm = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(raw);
    if (hm) { n = Number(hm[1]); continue; }
    if (cur === file && (raw.startsWith('+') || raw.startsWith(' ')) && !raw.startsWith('+++')) { if (raw.slice(1) === text) return n; n++; continue; }
    if (cur !== file && (raw.startsWith('+') || raw.startsWith(' ')) && !raw.startsWith('+++')) n++;
  }
  return -1;
}
const cite = (diff, text, file = 'src/tax.js') => [{ file, line: lineIn(diff, file, text), quote: text }];
const atRisk = (cid, finding, diff, text, file) => ({ criterion_id: cid, status: 'at-risk', finding, confidence: 'high', citations: cite(diff, text, file) });
const noViolation = (cid, diff, text, file) => ({ criterion_id: cid, status: 'no-evidence-of-violation', finding: 'Looks fine here.', confidence: 'high', citations: cite(diff, text, file) });
const cannotTell = cid => ({ criterion_id: cid, status: 'cannot-tell', finding: 'The diff does not settle this.', confidence: 'low', citations: [] });
const priorsIn = req => [...String(req.user).matchAll(/"prior_id":"(fnd_[a-z0-9]+)","criterion_id":(null|"C\d+")/g)].map(m => ({ id: m[1], criterion_id: m[2] === 'null' ? null : m[2].slice(1, -1) }));
const answer = (criteria, outcome = () => null, unrequested = []) => req => reply({
  criteria, unrequested_changes: unrequested,
  prior_findings: priorsIn(req).map(p => ({ prior_id: p.id, outcome: outcome(p), note: 'scripted' })).filter(x => x.outcome),
});

function world(diff) {
  const s = { head: HEAD, diff };
  const gh = fakeGitHub({
    'https://api.github.com/repos/octo/demo/pulls/7|json': () => ({ status: 200, body: ghPull({ head: { sha: s.head } }) }),
    'https://api.github.com/repos/octo/demo/pulls/7|diff': () => ({ status: 200, body: s.diff }),
  });
  return { s, gh };
}
async function start(diff = diffOf([FLOOR, SHIP_BAD])) {
  const { s, gh } = world(diff);
  const h = harness({ user: GH_USER, ai: aiDeps({ steps: [] }), fetchGitHub: gh });
  const { id, linkId } = await approvedLinked(h, CRIT);
  const r1 = (await h.call('POST', '/api/reviews', { request_id: id, link_id: linkId })).json.review;
  return { h, s, id, linkId, r1 };
}
async function runAi(h, reviewId, ...steps) {
  h.deps.ai.provider = fakeProvider(steps);
  const res = await h.call('POST', `/api/reviews/${reviewId}/ai`);
  res.calls = h.deps.ai.provider.calls;
  return res;
}
async function push(h, s, id, linkId, head, diff) {
  s.head = head; s.diff = diff;
  const rr = await h.call('POST', `/api/requests/${id}/links/${linkId}/rereview`);
  assert.equal(rr.status, 201, JSON.stringify(rr.json));
  return rr.json.review;
}
const stored = (h, id) => h.state.reviews.find(r => r.id === id);
const aiOf = r => (r.findings || []).filter(f => f.kind === 'ai');
// Head 1: C1 at risk in src/tax.js, C2 at risk in src/tax.js; then a push to head 2 with `head2Diff`.
async function twoAtRiskThenPush(head2Diff) {
  const w = await start();
  const d1 = w.s.diff;
  const a = await runAi(w.h, w.r1.id, answer([atRisk('C1', C1_TEXT, d1, FLOOR), atRisk('C2', C2_TEXT, d1, SHIP_BAD)]));
  assert.equal(a.status, 200, JSON.stringify(a.json));
  const first = stored(w.h, w.r1.id);
  const r2 = await push(w.h, w.s, w.id, w.linkId, H2, head2Diff);
  return { ...w, first, r2 };
}

// ---------------------------------------------------------------- a. no resolution without positive current evidence

test('KAN-140 11365 a: omitted, renamed, reverted and deleted paths stay pending even when the model says "resolved" with a cited no-violation elsewhere', async () => {
  const shipOnly = diffOf([SHIP_OK], 'src/ship.js');
  const cases = [
    // the prior file is no longer part of the PR diff at all (unchanged from base): not listed as dropped, still not covered
    ['omitted', shipOnly, d => [noViolation('C1', d, SHIP_OK, 'src/ship.js'), noViolation('C2', d, SHIP_OK, 'src/ship.js')]],
    // the file moved: the prior citation's path is not what the model saw
    ['renamed', renamedDiff('src/tax.js', 'src/taxes.js', [ROUND]) + shipOnly, d => [noViolation('C1', d, ROUND, 'src/taxes.js'), noViolation('C2', d, SHIP_OK, 'src/ship.js')]],
    // head 2 reverts the change to src/tax.js (back to base, so it leaves the diff) and touches only a README
    ['reverted', fileDiff('README.md', ['Rounding notes.']), d => [noViolation('C1', d, 'Rounding notes.', 'README.md'), noViolation('C2', d, 'Rounding notes.', 'README.md')]],
    // the file is deleted: the model saw no new-side line of it
    ['deleted', deletedDiff('src/tax.js', [FLOOR, SHIP_BAD]) + shipOnly, d => [noViolation('C1', d, SHIP_OK, 'src/ship.js'), noViolation('C2', d, SHIP_OK, 'src/ship.js')]],
  ];
  for (const [name, d2, crit] of cases) {
    const { h, r2 } = await twoAtRiskThenPush(d2);
    const res = await runAi(h, r2.id, answer(crit(d2), () => 'resolved'));
    assert.equal(res.status, 200, `${name}: ${JSON.stringify(res.json)}`);
    const r = stored(h, r2.id);
    assert.deepEqual(r.resolved_findings.filter(f => f.kind === 'ai').map(f => f.criterion_id), [], `${name}: nothing resolved without positive current evidence`);
    assert.deepEqual(r.pending_findings.map(p => [p.criterion_id, p.recheck_reason]).sort(), [['C1', 'insufficient-coverage'], ['C2', 'insufficient-coverage']], name);
    assert.equal(insights(h.state, { now: '2026-12-27T12:00:00Z' }).total.findings.corrected, 0, `${name}: nothing corrected`);
  }
});

test('KAN-140 11365 a: truncated paths (partial or dropped for budget) and a prior finding without a cited file stay pending', async () => {
  const base = (carried, current, items) => ({ head_sha: H2, items, findings: current, carried_findings: carried, resolved_findings: [], pending_findings: [] });
  const prior = (id, file, cid = 'C1') => ({ id, identity: id, kind: 'ai', criterion_id: cid, status: 'at-risk', text: 'Prior ' + id, change: 'pending', file: null, line: null, fingerprint: 'fp_' + id, prior_head_sha: HEAD, prior_citation: file ? { file, line: 2, head_sha: HEAD } : null });
  const item = { criterion_id: 'C1', ai: { status: 'no-evidence-of-violation', citations: [{ file: 'src/tax.js', line: 2, quote: ROUND, verified: true }] } };
  for (const reason of ['partial', 'budget']) {
    const r = base([prior('fnd_trunc0000001', 'src/tax.js')], [], [item]);
    await RR.reconcileReassessment(r, { reassessment: [{ prior_finding_id: 'fnd_trunc0000001', outcome: 'resolved' }], truncation: { truncated: true, dropped: [{ file: 'src/tax.js', reason }] }, shown: [], runId: 'run_x', at: 't' });
    assert.deepEqual(r.pending_findings.map(p => p.recheck_reason), ['insufficient-coverage'], reason);
    assert.equal(r.resolved_findings.length, 0, reason);
  }
  // No cited file on the prior finding and nothing truncated: there is no positive evidence that its code was looked at.
  const r = base([prior('fnd_nofile000001', null)], [], [item]);
  await RR.reconcileReassessment(r, { reassessment: [{ prior_finding_id: 'fnd_nofile000001', outcome: 'resolved' }], truncation: { truncated: false, dropped: [] }, shown: ['src/tax.js'], runId: 'run_x', at: 't' });
  assert.equal(r.resolved_findings.length, 0, 'no citation -> no positive current evidence');
  assert.deepEqual(r.pending_findings.map(p => p.recheck_reason), ['insufficient-coverage']);
});

test('KAN-140 11365 a: "resolved" with the file shown but no cited current assessment of the criterion stays pending (no positive current evidence)', async () => {
  const d2 = diffOf([ROUND, SHIP_OK]);
  const { h, r2 } = await twoAtRiskThenPush(d2);
  // C2: the model says no violation, but its only citation does not match the diff, so it is dropped (uncited).
  const c2 = { criterion_id: 'C2', status: 'no-evidence-of-violation', finding: 'Fixed.', confidence: 'high', citations: [{ file: 'src/tax.js', line: 99, quote: 'nothing here' }] };
  await runAi(h, r2.id, answer([noViolation('C1', d2, ROUND), c2], () => 'resolved'));
  const r = stored(h, r2.id);
  assert.deepEqual(r.resolved_findings.filter(f => f.kind === 'ai').map(f => f.criterion_id), ['C1'], 'C1 has positive current evidence');
  assert.deepEqual(r.pending_findings.map(p => [p.criterion_id, p.recheck_reason]), [['C2', 'no-current-evidence']]);
  const c1 = r.resolved_findings.find(f => f.criterion_id === 'C1');
  assert.deepEqual(c1.resolution.evidence, { file_shown: 'src/tax.js', criterion_status: 'no-evidence-of-violation', citations: [{ file: 'src/tax.js', line: 2 }] }, 'the resolution records the current evidence it rests on');
});

// ---------------------------------------------------------------- b. stable pairing, never array order

test('KAN-140 11365 b: senior repro — two still-present C2 findings (old1 a.js, old2 b.js), new fingerprints returned b.js then a.js, pair by file', async () => {
  const old = (id, file) => ({ id, identity: id, kind: 'ai', criterion_id: 'C2', status: 'at-risk', text: `Old wording ${id}`, change: 'pending', file: null, line: null, fingerprint: 'fp_old_' + id, prior_head_sha: HEAD, prior_review_id: 'rev_1', prior_citation: { file, line: 3, head_sha: HEAD } });
  const cur = (id, file) => ({ id, kind: 'ai', criterion_id: 'C2', status: 'at-risk', text: `New wording in ${file}`, file, line: 4, citations: [{ file, line: 4, quote: 'x', verified: true }] });
  const r = {
    head_sha: H2, items: [{ criterion_id: 'C2', ai: { status: 'at-risk', citations: [{ file: 'b.js', line: 4, quote: 'x', verified: true }] } }],
    findings: [cur('fnd_newb', 'b.js'), cur('fnd_newa', 'a.js')],
    carried_findings: [old('old1', 'a.js'), old('old2', 'b.js')], resolved_findings: [], pending_findings: [],
  };
  await RR.reconcileReassessment(r, { reassessment: [{ prior_finding_id: 'old1', outcome: 'still-present' }, { prior_finding_id: 'old2', outcome: 'still-present' }], truncation: { truncated: false, dropped: [] }, shown: ['a.js', 'b.js'], runId: 'run_x', at: 't' });
  const byFile = Object.fromEntries(r.findings.map(f => [f.file, [f.change, f.identity]]));
  assert.deepEqual(byFile['a.js'], ['still-present', 'old1'], 'a.js is old1');
  assert.deepEqual(byFile['b.js'], ['still-present', 'old2'], 'b.js is old2');
  assert.equal(r.pending_findings.length, 0);
});

test('KAN-140 11365 b: no trustworthy current match keeps pending — different file, no prior file, or an ambiguous one-to-many match', async () => {
  const old = (id, file) => ({ id, identity: id, kind: 'ai', criterion_id: 'C2', status: 'at-risk', text: `Old ${id}`, change: 'pending', file: null, line: null, fingerprint: 'fp_old_' + id, prior_head_sha: HEAD, prior_citation: file ? { file, line: 3, head_sha: HEAD } : null });
  const cur = (id, file, line = 4) => ({ id, kind: 'ai', criterion_id: 'C2', status: 'at-risk', text: `New ${id}`, file, line, citations: [{ file, line, quote: 'x', verified: true }] });
  const item = [{ criterion_id: 'C2', ai: { status: 'at-risk', citations: [{ file: 'a.js', line: 4, quote: 'x', verified: true }] } }];
  const run = async (carried, current) => {
    const r = { head_sha: H2, items: item, findings: current, carried_findings: carried, resolved_findings: [], pending_findings: [] };
    await RR.reconcileReassessment(r, { reassessment: carried.map(p => ({ prior_finding_id: p.identity, outcome: 'still-present' })), truncation: { truncated: false, dropped: [] }, shown: ['a.js', 'b.js', 'c.js'], runId: 'run_x', at: 't' });
    return r;
  };
  // the only current C2 finding is in a different file: criterion alone is not a match
  let r = await run([old('old1', 'a.js')], [cur('fnd_c', 'c.js')]);
  assert.deepEqual(r.findings.map(f => f.change), ['new']);
  assert.deepEqual(r.pending_findings.map(p => [p.identity, p.recheck_reason]), [['old1', 'no-trustworthy-match']]);
  // the prior had no cited file: nothing stable to match on
  r = await run([old('old1', null)], [cur('fnd_a', 'a.js')]);
  assert.deepEqual(r.findings.map(f => f.change), ['new']);
  assert.deepEqual(r.pending_findings.map(p => [p.identity, p.recheck_reason]), [['old1', 'no-trustworthy-match']]);
  // two priors in a.js and two current findings in a.js: no one-to-one evidence -> all pending, current findings new
  r = await run([old('old1', 'a.js'), old('old2', 'a.js')], [cur('fnd_a1', 'a.js', 4), cur('fnd_a2', 'a.js', 9)]);
  assert.deepEqual(r.findings.map(f => f.change), ['new', 'new']);
  assert.deepEqual(r.pending_findings.map(p => [p.identity, p.recheck_reason]), [['old1', 'ambiguous-match'], ['old2', 'ambiguous-match']]);
  // one prior in a.js, two current in a.js: ambiguous
  r = await run([old('old1', 'a.js')], [cur('fnd_a1', 'a.js', 4), cur('fnd_a2', 'a.js', 9)]);
  assert.deepEqual(r.findings.map(f => f.change), ['new', 'new']);
  assert.deepEqual(r.pending_findings.map(p => p.recheck_reason), ['ambiguous-match']);
});

test('KAN-140 11365 b: through the producer — two unrequested changes (a.js, b.js) re-reported reworded in order b.js, a.js pair by file, not by order', async () => {
  const LA = 'export const a = 1; // extra flag';
  const LB = 'export const b = 2; // extra flag';
  const d1 = diffOf([FLOOR, SHIP_BAD]) + fileDiff('src/a.js', [LA]) + fileDiff('src/b.js', [LB]);
  const w = await start(d1);
  const u = (desc, d, text, file) => ({ description: desc, citations: cite(d, text, file) });
  await runAi(w.h, w.r1.id, answer([cannotTell('C1'), cannotTell('C2')], () => null, [u('Adds an unrequested flag in a.js.', d1, LA, 'src/a.js'), u('Adds an unrequested flag in b.js.', d1, LB, 'src/b.js')]));
  const first = aiOf(stored(w.h, w.r1.id)).filter(f => f.subkind === 'unrequested');
  const idA = first.find(f => f.file === 'src/a.js').id;
  const idB = first.find(f => f.file === 'src/b.js').id;
  const d2 = diffOf([ROUND, SHIP_OK]) + fileDiff('src/a.js', ['// moved', LA]) + fileDiff('src/b.js', ['// moved', LB]);
  const r2 = await push(w.h, w.s, w.id, w.linkId, H2, d2);
  const res = await runAi(w.h, r2.id, answer([noViolation('C1', d2, ROUND), noViolation('C2', d2, SHIP_OK)],
    p => (p.criterion_id === null ? 'still-present' : 'cannot-tell'),
    [u('Still adds a flag nobody asked for (b.js).', d2, LB, 'src/b.js'), u('Still adds a flag nobody asked for (a.js).', d2, LA, 'src/a.js')]));
  assert.equal(res.status, 200, JSON.stringify(res.json));
  const cur = aiOf(stored(w.h, r2.id)).filter(f => f.subkind === 'unrequested');
  assert.deepEqual(cur.map(f => [f.file, f.change, f.identity]), [['src/b.js', 'still-present', idB], ['src/a.js', 'still-present', idA]]);
});

// ---------------------------------------------------------------- c. 30 per run, counts shown, overflow pending

test('KAN-140 11365 c: at most 30 carried items are reassessed per run; assessed/remaining counts are recorded; overflow stays pending, never corrected; one provider call', async () => {
  const many = Array.from({ length: 24 }, (_, i) => `export const v${i} = ${i}; // knob ${i}`);
  const d = fileDiff('src/many.js', many) + diffOf([FLOOR, SHIP_BAD]);
  const w = await start(d);
  const unreq = (tag, idx) => idx.map(i => ({ description: `Unrequested knob ${tag}-${String.fromCharCode(97 + i)}`, citations: cite(d, many[i], 'src/many.js') }));
  // head 1: C1, C2 at risk + 20 unrequested = 22 AI findings
  await runAi(w.h, w.r1.id, answer([atRisk('C1', C1_TEXT, d, FLOOR), atRisk('C2', C2_TEXT, d, SHIP_BAD)], () => null, unreq('one', [...Array(20).keys()])));
  // head 2 (same code): reassessment says cannot-tell for all; 20 differently worded unrequested items are new
  const r2 = await push(w.h, w.s, w.id, w.linkId, H2, d);
  await runAi(w.h, r2.id, answer([cannotTell('C1'), cannotTell('C2')], () => 'cannot-tell', unreq('two', [...Array(20).keys()])));
  // head 3: everything carried (> 30)
  const r3 = await push(w.h, w.s, w.id, w.linkId, H3, d);
  const carried = stored(w.h, r3.id).carried_findings.filter(p => p.kind === 'ai');
  assert.ok(carried.length > 30, `carried ${carried.length}`);
  const res = await runAi(w.h, r3.id, answer([noViolation('C1', d, FLOOR), noViolation('C2', d, SHIP_BAD)], () => 'resolved'));
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.calls.length, 1, 'one provider call: no silent second batch');
  assert.equal(priorsIn(res.calls[0]).length, 30, 'the prompt carries 30 prior findings');
  const r = stored(w.h, r3.id);
  assert.equal(r.ai.recheck.assessed, 30);
  assert.equal(r.ai.recheck.remaining, carried.length - 30);
  assert.equal(r.ai.recheck.limit, 30);
  const sent = new Set(priorsIn(res.calls[0]).map(p => p.id));
  const overflow = carried.filter(p => !sent.has(p.identity));
  assert.equal(overflow.length, carried.length - 30);
  for (const p of overflow) {
    const pend = r.pending_findings.find(x => x.identity === p.identity);
    assert.ok(pend, `overflow ${p.identity} stays pending`);
    assert.equal(pend.recheck_reason, 'over-limit');
  }
  assert.equal(r.resolved_findings.filter(f => !sent.has(f.identity)).length, 0, 'overflow is never resolved');
  // the counts reach the public view and a second run does not reach past the first 30
  const got = (await w.h.call('GET', `/api/reviews/${r3.id}`)).json.review;
  assert.deepEqual([got.ai.recheck.assessed, got.ai.recheck.remaining], [30, carried.length - 30]);
});

// ---------------------------------------------------------------- d. normalized view for mutation responses

// The pre-11351 stored shape on the latest review: no pending/carried fields, AI findings "resolved" by absence.
async function legacyLatest() {
  const w = await twoAtRiskThenPush(diffOf([ROUND, SHIP_OK]));
  const r = stored(w.h, w.r2.id);
  r.resolved_findings = aiOf(w.first).map(f => ({ ...f, change: 'resolved' }));
  r.finding_changes = { new: 0, still_present: 0, resolved: 2 };
  delete r.pending_findings; delete r.carried_findings;
  return { ...w, legacy: r };
}
const isNormalized = (rv, n = 2) => {
  assert.equal((rv.resolved_findings || []).filter(f => f.kind === 'ai' && !f.resolution).length, 0, 'no AI "resolved by absence" in a response');
  assert.equal((rv.pending_findings || []).length, n, 'legacy AI items read as not re-checked');
  assert.equal(rv.finding_changes.resolved, 0);
};

test('KAN-140 11365 d: mutation responses on a legacy record return the normalized public view; the stored record is not rewritten', async () => {
  const { h, r2, legacy } = await legacyLatest();
  const snapshot = () => structuredClone({ resolved: legacy.resolved_findings, has_pending: 'pending_findings' in legacy, has_carried: 'carried_findings' in legacy, fc: legacy.finding_changes });
  const before = snapshot();
  // PUT decision
  const put = await h.call('PUT', `/api/reviews/${r2.id}/items/C1`, { state: 'not-applicable', note: '' });
  assert.equal(put.status, 200, JSON.stringify(put.json));
  isNormalized(put.json.review);
  assert.deepEqual(snapshot(), before, 'a decision does not rewrite stored history');
  // AI run that fails: the 502 body carries the review too
  const fail = await runAi(h, r2.id, failWith('timeout'));
  assert.equal(fail.status, 502);
  isNormalized(fail.json.review);
  assert.deepEqual(snapshot(), before, 'a failed AI run does not rewrite stored history');
});

test('KAN-140 11365 d: AI run success and the subsequent comparison (re-review) on a legacy record respond with the public view; other records untouched', async () => {
  {
    const { h, r2, first } = await legacyLatest();
    const firstBefore = structuredClone(stored(h, first.id));
    const d2 = h.state.diffs[r2.id];
    const ok = await runAi(h, r2.id, answer([noViolation('C1', d2, ROUND), noViolation('C2', d2, SHIP_OK)], () => 'cannot-tell'));
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    isNormalized(ok.json.review);
    assert.deepEqual(stored(h, first.id), firstBefore, 'no bulk rewrite: the earlier review is untouched');
  }
  {
    const { h, s, id, linkId, legacy } = await legacyLatest();
    const legacyBefore = structuredClone(legacy);
    const rr = await h.call('POST', `/api/requests/${id}/links/${linkId}/rereview`, {});
    s.head = H3; s.diff = diffOf([ROUND, SHIP_OK, '// three']);
    const rr2 = await h.call('POST', `/api/requests/${id}/links/${linkId}/rereview`, {});
    for (const x of [rr, rr2]) if (x.status === 201) isNormalized(x.json.review);
    assert.equal(rr2.status, 201, JSON.stringify(rr2.json));
    const { stale, stale_reason, superseded_by, ...restNow } = stored(h, legacy.id);
    const { stale: s0, stale_reason: s1, superseded_by: s2, ...restBefore } = legacyBefore;
    assert.deepEqual(restNow, restBefore, 'the legacy record keeps its stored history (only the supersede marks change)');
  }
});

// ---------------------------------------------------------------- e. refused resolutions

test('KAN-140 11365 e: resolution refused for cannot-tell, needs-human-review or a missing assessment', async () => {
  const prior = { id: 'fnd_e000000001', identity: 'fnd_e000000001', kind: 'ai', criterion_id: 'C1', status: 'at-risk', text: 'Prior', change: 'pending', file: null, line: null, fingerprint: 'fp_e', prior_head_sha: HEAD, prior_citation: { file: 'src/tax.js', line: 2, head_sha: HEAD } };
  const cited = [{ file: 'src/tax.js', line: 2, quote: ROUND, verified: true }];
  const cases = [
    ['cannot-tell', { criterion_id: 'C1', ai: { status: 'cannot-tell', citations: cited } }],
    ['needs-human-review', { criterion_id: 'C1', ai: { status: 'needs-human-review', citations: cited } }],
    ['missing assessment', { criterion_id: 'C1', ai: null }],
  ];
  for (const [name, item] of cases) {
    const r = { head_sha: H2, items: [item], findings: [], carried_findings: [{ ...prior }], resolved_findings: [], pending_findings: [] };
    await RR.reconcileReassessment(r, { reassessment: [{ prior_finding_id: prior.identity, outcome: 'resolved' }], truncation: { truncated: false, dropped: [] }, shown: ['src/tax.js'], runId: 'run_x', at: 't' });
    assert.equal(r.resolved_findings.length, 0, name);
    assert.deepEqual(r.pending_findings.map(p => p.recheck_reason), ['uncertain'], name);
  }
  // a missing reassessment outcome (the model said nothing about the prior item) is not a resolution either
  const r = { head_sha: H2, items: [{ criterion_id: 'C1', ai: { status: 'no-evidence-of-violation', citations: cited } }], findings: [], carried_findings: [{ ...prior }], resolved_findings: [], pending_findings: [] };
  await RR.reconcileReassessment(r, { reassessment: [], truncation: { truncated: false, dropped: [] }, shown: ['src/tax.js'], runId: 'run_x', at: 't' });
  assert.deepEqual(r.pending_findings.map(p => p.recheck_reason), ['not-assessed']);
  // and the positive case for contrast: definite, cited, file shown, explicit "resolved"
  const ok = { head_sha: H2, items: [{ criterion_id: 'C1', ai: { status: 'no-evidence-of-violation', citations: cited } }], findings: [], carried_findings: [{ ...prior }], resolved_findings: [], pending_findings: [] };
  await RR.reconcileReassessment(ok, { reassessment: [{ prior_finding_id: prior.identity, outcome: 'resolved' }], truncation: { truncated: false, dropped: [] }, shown: ['src/tax.js'], runId: 'run_x', at: 't' });
  assert.equal(ok.resolved_findings.length, 1);
});

test('KAN-140 11365 shownFiles: only files sent in full with at least one new-side line count as shown', () => {
  const index = new Map([['a.js', new Map([[2, 'x']])], ['gone.js', new Map()], ['part.js', new Map([[2, 'y']])]]);
  assert.deepEqual(RR.shownFiles(index, { dropped: [{ file: 'part.js', reason: 'partial' }] }), ['a.js']);
});
