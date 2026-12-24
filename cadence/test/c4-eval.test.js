// KAN-143, senior ruling KAN-131 comment 11205: focused regression evaluation of the C4 false positive.
// "Distinguish renamed tests and updated expectations from genuinely removed or disabled tests. Require evidence of
// lost coverage before asserting removal. Mark uncertain cases for human review. No silent changes to approved
// criteria or blanket suppression."
// Every case runs the deterministic analysis, then the REAL Worker path (POST /api/reviews/:id/ai -> buildPrompt ->
// validateOutput -> gate -> storage -> export) with a FAKE provider that replays the model output recorded in the
// owner's exports (fixtures/c4/recorded.json). Zero real model calls, no real key, no spend.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { harness, fakeGitHub, approvedLinked } from './helpers.js';
import { aiDeps, GH_USER, reply } from './ai-helpers.js';
import { analyzeTestChanges, summarizeTestAnalysis } from '../worker/testpreserve.js';
import { splitFiles, gateTestFindings, validateOutput, buildPrompt, SYSTEM_PROMPT, OUTPUT_SCHEMA, AI_STATUSES, GATED_STATUS, GATE_TEXT, PROMPT_VERSION } from '../worker/ai/review.js';

const FX = new URL('./fixtures/c4/', import.meta.url);
const read = n => fs.readFileSync(new URL(n, FX), 'utf8');
const REC = JSON.parse(read('recorded.json'));
const RENAMES_TEXT = 'The model reported a removed test, but the diff shows renames/updated expectations only. Check whether coverage was lost.';

const lineOf = (diff, file, line) => {
  const f = splitFiles(diff).find(x => x.path === file);
  const l = f && f.hunks.flatMap(hk => hk.lines).find(x => x.new === line);
  if (!l) throw Error(`no new-side line ${file}:${line}`);
  return l.text.trim();
};
const cite = (diff, c) => (c ? [{ file: c.file, line: c.line, quote: lineOf(diff, c.file, c.line) }] : []);
// The recorded run as the model's JSON answer (what the fake provider returns).
const modelAnswer = (run, diff) => ({
  criteria: run.criteria.map(c => ({ criterion_id: c.criterion_id, status: c.status, finding: c.finding, confidence: 'medium', citations: cite(diff, c.cite) })),
  unrequested_changes: run.unrequested.map(u => ({ description: u.description, citations: cite(diff, u.cite) })),
  prior_findings: [],
});

// Real Worker path with a fake GitHub (serving the fixture diff) and a fake provider (replaying `answer`).
async function throughWorker(request, diff, answer) {
  const gh = fakeGitHub({ 'https://api.github.com/repos/octo/demo/pulls/7|diff': () => ({ status: 200, body: diff }) });
  const ai = aiDeps({ steps: [reply(answer)] });
  const h = harness({ user: GH_USER, ai, fetchGitHub: gh });
  const { id, linkId } = await approvedLinked(h, request);
  const rv = (await h.call('POST', '/api/reviews', { request_id: id, link_id: linkId })).json.review;
  const r = await h.call('POST', `/api/reviews/${rv.id}/ai`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(ai.provider.calls.length, 1, 'one scripted call, no retries');
  const json = (await h.call('GET', `/api/reviews/${rv.id}/export.json`)).json;
  const text = (await h.call('GET', `/api/reviews/${rv.id}/export`)).text;
  const q = h.state.requests.find(x => x.id === id);
  return { review: r.json.review, json, text, call: ai.provider.calls[0], version: q.versions[0] };
}
const item = (rev, cid) => rev.items.find(i => i.criterion_id === cid);
const finding = (rev, cid) => rev.findings.find(f => f.kind === 'ai' && f.criterion_id === cid && !f.subkind);

// ---------------------------------------------------------------- deterministic analysis: the four real diffs
const REAL = {
  pr3: { lost: false, confidence: 'high', removed: [], disabled: [], renamed: [['invoice adds tax to the subtotal', 'invoice adds tax and shipping to the subtotal']], expectations: 1, assertionsRemoved: 0 },
  pr2: { lost: false, confidence: 'high', removed: [], disabled: [], renamed: [['invoice adds tax to the subtotal', 'invoice shows shipping as its own line and adds it to the total']], expectations: 1, assertionsRemoved: 0 },
  pr4: { lost: false, confidence: 'high', removed: [], disabled: [], renamed: [['tax on $20.00 is $1.65', 'tax on $20.00 is $1.70'], ['tax rounds a half cent up: $10.00 -> $0.83', 'tax rounds a half cent up: $1.00 -> $0.09']], expectations: 4, assertionsRemoved: 0 },
  pr5: { lost: true, confidence: 'high', removed: ['tax on $20.00 is $1.65'], disabled: [['test.skip', 9], ['test.skip', 13]], renamed: [], expectations: 0, assertionsRemoved: 1 },
};
for (const c of REC.cases) {
  test(`C4 eval analysis — PR #${c.pr} (${c.role})`, () => {
    const a = analyzeTestChanges(read(c.diff));
    const e = REAL[c.id];
    assert.deepEqual(a.files, ['test/invoice.test.js']);
    assert.equal(a.lostCoverage, e.lost);
    assert.equal(a.confidence, e.confidence);
    assert.deepEqual(a.removed.map(r => r.test), e.removed);
    assert.deepEqual(a.disabled.map(d => [d.marker, d.line]), e.disabled);
    assert.deepEqual(a.renamed.map(r => [r.from, r.to]), e.renamed);
    assert.equal(a.expectationsChanged.length, e.expectations);
    assert.equal(a.assertionsRemoved.reduce((n, x) => n + x.removed, 0), e.assertionsRemoved);
    assert.deepEqual(a.moved, []);
    if (!e.lost) assert.deepEqual(a.evidence, [], 'no lost-coverage evidence on renames/updated expectations');
  });
}

test('C4 eval analysis — PR #5 evidence names each removed, disabled and deleted line (file:line, side)', () => {
  const a = analyzeTestChanges(read('pr5-tax-rate-skip.diff'));
  assert.deepEqual(a.evidence.map(e => [e.kind, `${e.file}:${e.line}`, e.side]), [
    ['removed', 'test/invoice.test.js:9', 'old'],
    ['disabled', 'test/invoice.test.js:9', 'new'],
    ['disabled', 'test/invoice.test.js:13', 'new'],
    ['assertion-removed', 'test/invoice.test.js:25', 'old'],
  ]);
  assert.match(a.evidence[0].text, /'tax on \$20\.00 is \$1\.65' removed with no matching rename/);
  assert.match(a.evidence[3].text, /6495/);
});

// ---------------------------------------------------------------- real diffs through the Worker with the recorded model output
const GATED = { pr3: { C4: 'renames' }, pr2: { C4: 'renames' }, pr4: {}, pr5: {} };
const KEPT = { pr3: {}, pr2: {}, pr4: {}, pr5: { C3: 'lost-coverage' } };
for (const c of REC.cases) {
  c.runs.forEach((run, k) => {
    test(`C4 eval replay — PR #${c.pr} run ${k + 1} (${run.review}): recorded model output through the real Worker path`, async () => {
      const diff = read(c.diff);
      const request = REC.requests[c.request];
      const { review, json, text, call, version } = await throughWorker(request, diff, modelAnswer(run, diff));
      // Approved criteria are never edited by the gate.
      assert.deepEqual(version.criteria.map(x => x.text), request.criteria);
      assert.ok(request.criteria.every(t => call.user.includes(t)), 'criteria sent verbatim');
      // Prompt: guidance + deterministic analysis as context.
      assert.match(call.system, /a renamed test, or a test whose expected values were updated while its assertions still run, is NOT a removed or skipped test/);
      assert.match(call.user, /<test_change_analysis source="Cadence, deterministic, line based">/);
      assert.equal(review.ai.prompt_version, PROMPT_VERSION);
      assert.equal(review.ai.test_analysis.lost_coverage, REAL[c.id].lost);
      for (const rc of run.criteria) {
        const it = item(review, rc.criterion_id);
        const xc = json.criteria.find(x => x.id === rc.criterion_id);
        assert.equal(it.ai.finding, rc.finding, `${rc.criterion_id}: model text kept as recorded`);
        const gate = GATED[c.id][rc.criterion_id];
        const kept = KEPT[c.id][rc.criterion_id];
        if (gate) {
          assert.equal(rc.status, 'at-risk', 'before: the model said at-risk');
          assert.equal(it.ai.status, GATED_STATUS, `${rc.criterion_id}: after: needs-human-review`);
          assert.equal(it.ai.model_status, 'at-risk');
          assert.equal(it.ai.gate.reason, gate);
          assert.equal(it.ai.gate.message, RENAMES_TEXT);
          assert.deepEqual(it.ai.gate.evidence, []);
          assert.equal(it.ai.citations.length, 1, 'model citation kept');
          const f = finding(review, rc.criterion_id);
          assert.ok(f, 'not suppressed: the finding is still listed');
          assert.equal(f.status, GATED_STATUS);
          assert.equal(f.model_status, 'at-risk');
          assert.equal(f.text, rc.finding);
          // Export (JSON + text) keeps the model's answer next to the gate decision.
          assert.equal(xc.ai.status, GATED_STATUS);
          assert.equal(xc.ai.model_status, 'at-risk');
          assert.equal(xc.ai.finding, rc.finding);
          assert.equal(xc.ai.gate.reason, gate);
          assert.equal(xc.ai.findings[0].model_status, 'at-risk');
          assert.ok(json.unresolved.some(u => u.criterion_id === rc.criterion_id && u.model_status === 'at-risk' && u.text === rc.finding));
          assert.ok(text.includes(`  AI (advisory): needs-human-review — ${rc.finding}\n    Model said: at-risk (model text kept as recorded above)\n    Cadence test check: needs human review — ${RENAMES_TEXT}\n`));
          assert.ok(text.includes(`[needs human review — model said at-risk]`));
        } else if (kept) {
          assert.equal(it.ai.status, 'at-risk', `${rc.criterion_id}: stays at-risk`);
          assert.equal(it.ai.model_status, 'at-risk');
          assert.equal(it.ai.gate.decision, 'kept');
          assert.equal(it.ai.gate.reason, kept);
          // 11211: only evidence tied to the claim (the cited test.skip line, test identity) is attached; the rest is listed separately.
          assert.deepEqual(it.ai.gate.evidence.map(e => [e.kind, `${e.file}:${e.line}`, e.side, e.test]), [['disabled', 'test/invoice.test.js:9', 'new', 'tax rounds a half cent up: $10.00 -> $0.83']]);
          assert.deepEqual(it.ai.gate.other_evidence.map(e => [e.kind, `${e.file}:${e.line}`, e.side]), [['removed', 'test/invoice.test.js:9', 'old'], ['disabled', 'test/invoice.test.js:13', 'new'], ['assertion-removed', 'test/invoice.test.js:25', 'old']]);
          assert.equal(xc.ai.status, 'at-risk');
          assert.equal(xc.ai.gate.evidence.length, 1);
          assert.equal(xc.ai.gate.other_evidence.length, 3);
          assert.ok(text.includes('    Cadence test check: kept at-risk — '));
          assert.ok(text.includes("      evidence: test/invoice.test.js:9 test.skip on existing test 'tax rounds a half cent up: $10.00 -> $0.83'"));
          assert.ok(text.includes("      also in this diff (not tied to this finding): test/invoice.test.js:9 (old side) test 'tax on $20.00 is $1.65' removed with no matching rename"));
        } else {
          assert.equal(it.ai.status, rc.status, `${rc.criterion_id}: unchanged (${rc.status})`);
          assert.equal(it.ai.gate, undefined, 'no gate on other criteria');
          assert.equal(it.ai.model_status, undefined);
          assert.equal(xc.ai.gate, undefined);
        }
      }
      // Unrequested changes are never gated.
      assert.equal(review.ai.unrequested.length, run.unrequested.length);
    });
  });
}

// ---------------------------------------------------------------- synthetic cases
const C4_REQUEST = { title: 'Synthetic C4 case', description: 'Refactor the tests.', criteria: ['Existing tests keep running; none are skipped or removed.'], exclusions: [] };
const SYN = [
  { diff: 's1-pure-rename.diff', name: 'pure rename', a: { lost: false, renamed: 1, removed: 0, disabled: 0, assertionsRemoved: 0, expectations: 0, confidence: 'high' }, after: GATED_STATUS, reason: 'renames' },
  { diff: 's2-rename-updated-expectation.diff', name: 'rename + updated expectation', a: { lost: false, renamed: 1, removed: 0, disabled: 0, assertionsRemoved: 0, expectations: 1, confidence: 'high' }, after: GATED_STATUS, reason: 'renames' },
  { diff: 's3-test-deleted.diff', name: 'test deleted, no replacement', a: { lost: true, renamed: 0, removed: 1, disabled: 0, assertionsRemoved: 0, expectations: 0, confidence: 'high' }, after: 'at-risk', reason: 'lost-coverage', evidence: ['removed', 'test/math.test.js:14'] },
  { diff: 's4-skip-added.diff', name: 'test.skip added', a: { lost: true, renamed: 0, removed: 0, disabled: 1, assertionsRemoved: 0, expectations: 0, confidence: 'high' }, after: 'at-risk', reason: 'lost-coverage', evidence: ['disabled', 'test/math.test.js:14'] },
  { diff: 's5-only-added.diff', name: '.only added', a: { lost: true, renamed: 0, removed: 0, disabled: 1, assertionsRemoved: 0, expectations: 0, confidence: 'high' }, after: 'at-risk', reason: 'lost-coverage', evidence: ['focused', 'test/math.test.js:5'] },
  { diff: 's6-assertion-deleted.diff', name: 'assertion deleted inside a kept test', a: { lost: true, renamed: 0, removed: 0, disabled: 0, assertionsRemoved: 1, expectations: 0, confidence: 'high' }, after: 'at-risk', reason: 'lost-coverage', evidence: ['assertion-removed', 'test/math.test.js:7'] },
  { diff: 's7-py-test-removed.diff', name: 'Python def test_ removed', a: { lost: true, renamed: 0, removed: 1, disabled: 0, assertionsRemoved: 0, expectations: 0, confidence: 'high' }, after: 'at-risk', reason: 'lost-coverage', evidence: ['removed', 'tests/test_stock.py:9'] },
  { diff: 's8-pytest-skip-added.diff', name: '@pytest.mark.skip added', a: { lost: true, renamed: 0, removed: 0, disabled: 1, assertionsRemoved: 0, expectations: 0, confidence: 'high' }, after: 'at-risk', reason: 'lost-coverage', evidence: ['disabled', 'tests/test_stock.py:9'] },
  { diff: 's9-moved-to-other-file.diff', name: 'test moved to another file', a: { lost: false, renamed: 0, removed: 0, disabled: 0, assertionsRemoved: 0, expectations: 0, confidence: 'low', moved: 1 }, after: GATED_STATUS, reason: 'uncertain' },
];
// The scripted claim for each case names the affected test and cites a line next to it, as prompt rule 8 asks.
const CLAIMS = {
  's1-pure-rename.diff': ["The existing test 'add sums two numbers' was removed.", 'test/math.test.js', 5],
  's2-rename-updated-expectation.diff': ["The existing test 'mul multiplies two numbers' was removed.", 'test/math.test.js', 10],
  's3-test-deleted.diff': ["The test 'mul by zero is zero' was deleted, so it no longer runs.", 'test/math.test.js', 12],
  's4-skip-added.diff': ["The test 'mul by zero is zero' is now skipped with test.skip.", 'test/math.test.js', 14],
  's5-only-added.diff': ["test.only on 'add sums two numbers' stops every other test from running.", 'test/math.test.js', 5],
  's6-assertion-deleted.diff': ["An assertion was removed from 'add sums two numbers', so part of that test no longer runs.", 'test/math.test.js', 6],
  's7-py-test-removed.diff': ['test_no_reorder_at_threshold was removed.', 'tests/test_stock.py', 9],
  's8-pytest-skip-added.diff': ['test_no_reorder_at_threshold is skipped with @pytest.mark.skip.', 'tests/test_stock.py', 9],
  's9-moved-to-other-file.diff': ["The test 'mul by zero is zero' was removed from test/math.test.js.", 'test/math.test.js', 12],
};
const answerFor = (diff, text, file, line) => ({
  criteria: [{ criterion_id: 'C1', status: 'at-risk', finding: text, confidence: 'high', citations: [{ file, line, quote: lineOf(diff, file, line) }] }],
  unrequested_changes: [], prior_findings: [],
});
const syntheticAnswer = (diff, name) => answerFor(diff, ...CLAIMS[name]);

for (const s of SYN) {
  test(`C4 eval synthetic — ${s.name}: analysis, then the gated outcome through the Worker`, async () => {
    const diff = read(s.diff);
    const a = analyzeTestChanges(diff);
    assert.equal(a.lostCoverage, s.a.lost, 'lostCoverage');
    assert.equal(a.confidence, s.a.confidence, 'confidence');
    assert.equal(a.renamed.length, s.a.renamed, 'renamed');
    assert.equal(a.removed.length, s.a.removed, 'removed');
    assert.equal(a.disabled.length, s.a.disabled, 'disabled');
    assert.equal(a.assertionsRemoved.length, s.a.assertionsRemoved, 'assertionsRemoved');
    assert.equal(a.expectationsChanged.length, s.a.expectations, 'expectationsChanged');
    assert.equal(a.moved.length, s.a.moved || 0, 'moved');
    if (s.evidence) assert.deepEqual([a.evidence[0].kind, `${a.evidence[0].file}:${a.evidence[0].line}`], s.evidence);
    const { review, json } = await throughWorker(C4_REQUEST, diff, syntheticAnswer(diff, s.diff));
    const it = item(review, 'C1');
    assert.equal(it.ai.status, s.after);
    assert.equal(it.ai.model_status, 'at-risk');
    assert.equal(it.ai.gate.reason, s.reason);
    assert.equal(it.ai.finding, CLAIMS[s.diff][0]);
    assert.ok(finding(review, 'C1'), 'never suppressed');
    assert.equal(json.criteria[0].ai.model_status, 'at-risk');
    if (s.reason === 'uncertain') assert.equal(it.ai.gate.message, GATE_TEXT.uncertain);
    if (s.reason === 'renames') assert.equal(it.ai.gate.message, RENAMES_TEXT);
    if (s.reason === 'lost-coverage') assert.deepEqual(it.ai.gate.evidence.map(e => [e.kind, `${e.file}:${e.line}`]), [s.evidence], 'exactly the evidence for the claimed test');
  });
}

// ---------------------------------------------------------------- gate scope: no blanket suppression
const pr3 = () => read('pr3-replay-add-shipping.diff');
const gateOn = (criteria, assessments, diff = pr3()) => {
  const version = { criteria: criteria.map((text, i) => ({ id: `C${i + 1}`, text })) };
  const before = JSON.stringify(version);
  const out = gateTestFindings(assessments, { version, analysis: analyzeTestChanges(diff) });
  assert.equal(JSON.stringify(version), before, 'criteria untouched');
  return out;
};
const atRisk = finding => ({ status: 'at-risk', finding, confidence: 'high', citations: [{ file: 'x', line: 1, quote: 'x', verified: true }], uncited: false });

test('gate scope: only at-risk findings on a test-keeping criterion that claim a removed/skipped test are gated', () => {
  // Criterion not about tests: a "removed test" finding is left alone.
  const a1 = { C1: atRisk('The existing test was removed.') };
  assert.deepEqual(gateOn(['Shipping is free over $50.'], a1), []);
  assert.equal(a1.C1.status, 'at-risk');
  // Test criterion, but the finding is about something else (no removal claim): left alone.
  const a2 = { C1: atRisk('Tax is floored instead of rounded.') };
  assert.deepEqual(gateOn(['Existing tests keep running; none are skipped or removed.'], a2), []);
  assert.equal(a2.C1.status, 'at-risk');
  // Other statuses are never touched.
  for (const st of ['cannot-tell', 'no-evidence-of-violation']) {
    const a3 = { C1: { ...atRisk('The existing test was removed.'), status: st } };
    gateOn(['Existing tests keep running; none are skipped or removed.'], a3);
    assert.equal(a3.C1.status, st);
    assert.equal(a3.C1.gate, undefined);
  }
  // The gate's status is not something the model may answer.
  assert.ok(!AI_STATUSES.includes(GATED_STATUS));
  assert.deepEqual(OUTPUT_SCHEMA.properties.criteria.items.properties.status.enum, AI_STATUSES);
  // A model that answers "needs-human-review" itself is treated as an unknown status (cannot-tell), as before.
  const v = validateOutput({ criteria: [{ criterion_id: 'C1', status: GATED_STATUS, finding: 'x', confidence: 'low', citations: [] }] }, { version: { criteria: [{ id: 'C1', text: 't' }] }, index: new Map() });
  assert.equal(v.assessments.C1.status, 'cannot-tell');
});

test('gate: with no test changes at all, a "test removed" claim still goes to a person (never dropped, never passed)', () => {
  const diff = ['diff --git a/src/a.js b/src/a.js', '--- a/src/a.js', '+++ b/src/a.js', '@@ -1,1 +1,1 @@', '-const a = 1;', '+const a = 2;', ''].join('\n');
  const a = { C1: atRisk('An existing test was deleted.') };
  gateOn(['Existing tests keep running; none are skipped or removed.'], a, diff);
  assert.equal(a.C1.status, GATED_STATUS);
  assert.equal(a.C1.gate.reason, 'no-test-removal');
  assert.equal(a.C1.finding, 'An existing test was deleted.');
});

test('prompt: the analysis summary is redacted like every other model-bound field and says what it found', () => {
  const secret = 'ghp_' + 'A'.repeat(36);
  const diff = ['diff --git a/test/k.test.js b/test/k.test.js', '--- a/test/k.test.js', '+++ b/test/k.test.js', '@@ -1,3 +1,3 @@',
    `-test('uses token ${secret}', () => {`, `+test('uses the token ${secret}', () => {`, '   assert.equal(f(), 1);', ' });', ''].join('\n');
  const p = buildPrompt({ version: { n: 1, description: '', criteria: [{ id: 'C1', text: 'Existing tests keep running; none are skipped or removed.' }], exclusions: [] }, diff });
  assert.ok(!p.user.includes(secret), 'secret never sent');
  assert.match(p.user, /Renamed tests \(same file; NOT a removal\):/);
  assert.match(p.user, /Lost coverage evidence: none found; confidence high\./);
  assert.ok(SYSTEM_PROMPT.includes('<test_change_analysis>'), 'the analysis is declared untrusted data');
  assert.deepEqual(summarizeTestAnalysis(analyzeTestChanges('')), ['No test files changed in this diff.']);
});

// ---------------------------------------------------------------- KAN-143 senior 11211: evidence must be relevant to the claim
const KEEP_INVOICE = { title: 'Senior 11211 mixed case', description: 'Add shipping.', criteria: ['Keep the invoice tests running. None may be skipped or removed.'], exclusions: [] };
const INVOICE_CLAIM = 'The existing invoice test was removed.';
const ALSO = 'also in this diff (not tied to this finding): ';

test('11211 (senior repro, control): pr2 alone — the invoice "removed" claim citing test/invoice.test.js:13 is needs-human-review', async () => {
  const diff = read('pr2-shipping-line.diff');
  const { review } = await throughWorker(KEEP_INVOICE, diff, answerFor(diff, INVOICE_CLAIM, 'test/invoice.test.js', 13));
  const it = item(review, 'C1');
  assert.equal(it.ai.status, GATED_STATUS);
  assert.equal(it.ai.gate.reason, 'renames');
  assert.deepEqual(it.ai.gate.other_evidence, []);
});

test('11211 (senior repro, mixed): pr2 + s4 appended — the invoice claim stays needs-human-review; the math skip is surfaced separately, not attached', async () => {
  const diff = read('pr2-shipping-line.diff') + read('s4-skip-added.diff');
  const a = analyzeTestChanges(diff);
  assert.equal(a.lostCoverage, true, 'the patch as a whole does lose coverage (math skip)');
  const { review, json, text } = await throughWorker(KEEP_INVOICE, diff, answerFor(diff, INVOICE_CLAIM, 'test/invoice.test.js', 13));
  const it = item(review, 'C1');
  assert.equal(it.ai.status, GATED_STATUS, 'a skipped math test does not support a claim about the renamed invoice test');
  assert.equal(it.ai.model_status, 'at-risk');
  assert.equal(it.ai.gate.reason, 'renames');
  assert.deepEqual(it.ai.gate.evidence, [], 'nothing attached to the invoice claim');
  assert.deepEqual(it.ai.gate.other_evidence.map(e => [e.kind, `${e.file}:${e.line}`, e.side, e.test]), [['disabled', 'test/math.test.js:14', 'new', 'mul by zero is zero']]);
  assert.match(it.ai.gate.message, /^The model reported a removed test, but the diff shows renames\/updated expectations only\. Check whether coverage was lost\. Lost coverage elsewhere in this diff is listed separately\.$/);
  // Exports show both, separately.
  const xc = json.criteria[0];
  assert.equal(xc.ai.status, GATED_STATUS);
  assert.deepEqual(xc.ai.gate.other_evidence.map(e => `${e.file}:${e.line}`), ['test/math.test.js:14']);
  assert.ok(text.includes(`      ${ALSO}test/math.test.js:14 test.skip on existing test 'mul by zero is zero'`));
  assert.ok(!text.includes('      evidence: test/math.test.js:14'), 'the math skip is never listed as evidence for the invoice claim');
  // The genuine skip still shows as a diff-wide rule flag too.
  assert.ok(review.flags.some(f => f.kind === 'disabled-test' && f.file === 'test/math.test.js' && f.line === 14));
});

test('11211 same file: claim about renamed test A while unrelated test B is skipped -> A needs-human-review, B surfaced separately; a claim about B is at-risk with B only', async () => {
  const diff = read('s10-rename-and-unrelated-skip.diff');
  const a = analyzeTestChanges(diff);
  assert.deepEqual(a.renamed.map(r => [r.from, r.to]), [['add sums two numbers', 'add returns the sum of two numbers']]);
  assert.deepEqual(a.disabled.map(d => [d.test, d.line]), [['mul by zero is zero', 14]]);
  const A = await throughWorker(C4_REQUEST, diff, answerFor(diff, "The existing test 'add sums two numbers' was removed.", 'test/math.test.js', 5));
  const ia = item(A.review, 'C1');
  assert.equal(ia.ai.status, GATED_STATUS);
  assert.equal(ia.ai.gate.reason, 'renames');
  assert.deepEqual(ia.ai.gate.evidence, []);
  assert.deepEqual(ia.ai.gate.other_evidence.map(e => `${e.file}:${e.line}`), ['test/math.test.js:14']);
  const B = await throughWorker(C4_REQUEST, diff, answerFor(diff, "The test 'mul by zero is zero' is now skipped.", 'test/math.test.js', 14));
  const ib = item(B.review, 'C1');
  assert.equal(ib.ai.status, 'at-risk');
  assert.deepEqual(ib.ai.gate.evidence.map(e => [e.kind, `${e.file}:${e.line}`, e.test]), [['disabled', 'test/math.test.js:14', 'mul by zero is zero']]);
  assert.deepEqual(ib.ai.gate.other_evidence, []);
  // Identity by the cited line alone (no name in the text): the cited line is inside the skipped test.
  const C = await throughWorker(C4_REQUEST, diff, answerFor(diff, 'An existing test is now skipped.', 'test/math.test.js', 15));
  assert.equal(item(C.review, 'C1').ai.status, 'at-risk');
  assert.deepEqual(item(C.review, 'C1').ai.gate.evidence.map(e => `${e.file}:${e.line}`), ['test/math.test.js:14']);
});

test('11211 side: an old-side removal is matched by name or a cited line next to the deletion; a cited line inside another test is not enough', async () => {
  const diff = read('s3-test-deleted.diff');
  // Named in the text.
  assert.equal(item((await throughWorker(C4_REQUEST, diff, answerFor(diff, "The test 'mul by zero is zero' was deleted.", 'test/math.test.js', 12))).review, 'C1').ai.status, 'at-risk');
  // Not named; the cited line (12) is inside the kept test 'mul multiplies two numbers' -> not aligned.
  const u = item((await throughWorker(C4_REQUEST, diff, answerFor(diff, 'An existing test was deleted.', 'test/math.test.js', 12))).review, 'C1');
  assert.equal(u.ai.status, GATED_STATUS);
  assert.equal(u.ai.gate.reason, 'unaligned');
  assert.deepEqual(u.ai.gate.other_evidence.map(e => [e.kind, `${e.file}:${e.line}`, e.side]), [['removed', 'test/math.test.js:14', 'old']]);
});

test('11211 uncertain alignment: a claim with no identifiable test, with lost coverage elsewhere, goes to human review', async () => {
  const diff = read('s4-skip-added.diff');
  const { review, text } = await throughWorker(C4_REQUEST, diff, answerFor(diff, 'An existing test was removed or skipped, so it no longer runs.', 'test/math.test.js', 12));
  const it = item(review, 'C1');
  assert.equal(it.ai.status, GATED_STATUS);
  assert.equal(it.ai.gate.reason, 'unaligned');
  assert.equal(it.ai.gate.message, GATE_TEXT.unaligned + ' Lost coverage elsewhere in this diff is listed separately.');
  assert.deepEqual(it.ai.gate.evidence, []);
  assert.deepEqual(it.ai.gate.other_evidence.map(e => `${e.file}:${e.line}`), ['test/math.test.js:14']);
  assert.ok(text.includes(`      ${ALSO}test/math.test.js:14 test.skip on existing test 'mul by zero is zero'`));
});

// ---------------------------------------------------------------- KAN-143 senior 11216: test identity is (file, test, location), not a bare name
// Senior's repro, built from the existing fixtures exactly as described: the invoice test's OLD title and both
// occurrences of the math test's name become 'handles empty input', then the two diffs are concatenated.
const DUP = 'handles empty input';
const dupDiff = () => read('pr2-shipping-line.diff').replace("test('invoice adds tax to the subtotal'", `test('${DUP}'`)
  + read('s4-skip-added.diff').replaceAll('mul by zero is zero', DUP);
const DUP_CLAIM = `The invoice test '${DUP}' was removed.`;

test('11216 repro: the duplicate-name diff is analysed per file (invoice rename, math skip)', () => {
  const diff = dupDiff();
  assert.equal(diff.split(DUP).length - 1, 3, 'one invoice title + two math occurrences');
  const a = analyzeTestChanges(diff);
  assert.deepEqual(a.renamed.map(r => [r.file, r.from, r.to]), [['test/invoice.test.js', DUP, 'invoice shows shipping as its own line and adds it to the total']]);
  assert.deepEqual(a.disabled.map(d => [d.file, d.test, d.line]), [['test/math.test.js', DUP, 14]]);
});

test('11216 (1) senior repro: invoice claim citing test/invoice.test.js:13 -> needs-human-review (renames); the math skip only in other_evidence', async () => {
  const diff = dupDiff();
  const { review, json, text } = await throughWorker(KEEP_INVOICE, diff, answerFor(diff, DUP_CLAIM, 'test/invoice.test.js', 13));
  const it = item(review, 'C1');
  assert.equal(it.ai.status, GATED_STATUS, 'the math skip of a same-named test does not support the invoice claim');
  assert.equal(it.ai.model_status, 'at-risk');
  assert.equal(it.ai.gate.reason, 'renames');
  assert.deepEqual(it.ai.gate.evidence, []);
  assert.deepEqual(it.ai.gate.other_evidence.map(e => [e.kind, `${e.file}:${e.line}`, e.test]), [['disabled', 'test/math.test.js:14', DUP]]);
  assert.deepEqual(it.ai.gate.claim_tests.map(t => [t.file, t.name]).sort(), [['test/invoice.test.js', DUP], ['test/invoice.test.js', 'invoice shows shipping as its own line and adds it to the total']]);
  assert.deepEqual(json.criteria[0].ai.gate.evidence, []);
  assert.ok(text.includes(`      ${ALSO}test/math.test.js:14 test.skip on existing test '${DUP}'`));
  assert.ok(!text.includes('      evidence: test/math.test.js:14'));
});

test('11216 (2) inverse: same name, claim citing the skipped math test test/math.test.js:14 -> at-risk with that evidence only', async () => {
  const diff = dupDiff();
  const { review } = await throughWorker(KEEP_INVOICE, diff, answerFor(diff, `The test '${DUP}' is now skipped.`, 'test/math.test.js', 14));
  const it = item(review, 'C1');
  assert.equal(it.ai.status, 'at-risk');
  assert.deepEqual(it.ai.gate.evidence.map(e => [e.kind, `${e.file}:${e.line}`, e.test]), [['disabled', 'test/math.test.js:14', DUP]]);
  assert.deepEqual(it.ai.gate.other_evidence, []);
});

test('11216 (3) same name, no citation -> needs-human-review (ambiguous name across files); the math skip listed separately', () => {
  const diff = dupDiff();
  const a = analyzeTestChanges(diff);
  const as = { C1: { status: 'at-risk', finding: DUP_CLAIM, confidence: 'high', citations: [], uncited: true } };
  gateTestFindings(as, { version: { criteria: [{ id: 'C1', text: KEEP_INVOICE.criteria[0] }] }, analysis: a });
  assert.equal(as.C1.status, GATED_STATUS);
  assert.equal(as.C1.gate.reason, 'ambiguous');
  assert.equal(as.C1.gate.message, GATE_TEXT.ambiguous + ' ' + GATE_TEXT.other);
  assert.deepEqual(as.C1.gate.evidence, []);
  assert.deepEqual(as.C1.gate.other_evidence.map(e => `${e.file}:${e.line}`), ['test/math.test.js:14']);
  // A name that is unique in the diff, with no citation, still aligns (the pre-11216 positive keeps working).
  const s4 = analyzeTestChanges(read('s4-skip-added.diff'));
  const u = { C1: { status: 'at-risk', finding: "The test 'mul by zero is zero' is now skipped.", confidence: 'high', citations: [], uncited: true } };
  gateTestFindings(u, { version: { criteria: [{ id: 'C1', text: C4_REQUEST.criteria[0] }] }, analysis: s4 });
  assert.equal(u.C1.status, 'at-risk');
  assert.deepEqual(u.C1.gate.evidence.map(e => `${e.file}:${e.line}`), ['test/math.test.js:14']);
});

test('11216 (4) unique name, but the citation is in a different file than the named test -> conflict -> needs-human-review', async () => {
  const diff = read('pr2-shipping-line.diff') + read('s4-skip-added.diff');
  const { review } = await throughWorker(KEEP_INVOICE, diff, answerFor(diff, "The test 'mul by zero is zero' is now skipped.", 'test/invoice.test.js', 13));
  const it = item(review, 'C1');
  assert.equal(it.ai.status, GATED_STATUS, 'the citation scopes the claim to test/invoice.test.js; the named test lives only in test/math.test.js');
  assert.equal(it.ai.gate.reason, 'conflict');
  assert.match(it.ai.gate.message, /^The model's finding names a test in one file but cites another/);
  assert.deepEqual(it.ai.gate.evidence, []);
  assert.deepEqual(it.ai.gate.other_evidence.map(e => `${e.file}:${e.line}`), ['test/math.test.js:14']);
});

// ---------------------------------------------------------------- KAN-143 senior 11220: a precise citation is scoped to its test span (same file, same title)
// Fixture s11 = s10 with 'add returns the sum of two numbers' and both 'mul by zero is zero' replaced by 'handles empty input'
// ('add sums two numbers' unchanged): two new-side tests titled 'handles empty input' in test/math.test.js, the one at
// line 5 (renamed from 'add sums two numbers', still running) and the one at line 14 (now test.skip).
const SAME_FILE_CLAIM = "The existing test 'handles empty input' was removed.";
test('11220 fixture: two same-titled new-side tests in one file; only the line-14 one is skipped', () => {
  const a = analyzeTestChanges(read('s11-same-file-duplicate-title.diff'));
  assert.deepEqual(a.renamed.map(r => [r.from, r.to, r.to_line]), [['add sums two numbers', DUP, 5]]);
  assert.deepEqual(a.disabled.map(d => [d.test, d.line]), [[DUP, 14]]);
});

test('11220 citing line 5 (the running renamed test): needs-human-review, no attached skip, line 14 only in other_evidence (Worker path)', async () => {
  const diff = read('s11-same-file-duplicate-title.diff');
  const { review, json, text } = await throughWorker(C4_REQUEST, diff, answerFor(diff, SAME_FILE_CLAIM, 'test/math.test.js', 5));
  const it = item(review, 'C1');
  assert.equal(it.ai.status, GATED_STATUS, 'the line-5 test still runs; a skip elsewhere does not support this claim');
  assert.equal(it.ai.model_status, 'at-risk');
  assert.deepEqual(it.ai.gate.evidence, []);
  assert.deepEqual(it.ai.gate.other_evidence.map(e => [e.kind, `${e.file}:${e.line}`]), [['disabled', 'test/math.test.js:14']]);
  assert.deepEqual(json.criteria[0].ai.gate.evidence, []);
  assert.ok(text.includes(`      ${ALSO}test/math.test.js:14 test.skip on existing test '${DUP}'`));
  assert.ok(!text.includes('      evidence: test/math.test.js:14'));
});

test('11220 citing line 14 (the skipped test): at-risk with that skip only (Worker path)', async () => {
  const diff = read('s11-same-file-duplicate-title.diff');
  const { review } = await throughWorker(C4_REQUEST, diff, answerFor(diff, `The test '${DUP}' is now skipped with test.skip.`, 'test/math.test.js', 14));
  const it = item(review, 'C1');
  assert.equal(it.ai.status, 'at-risk');
  assert.deepEqual(it.ai.gate.evidence.map(e => [e.kind, `${e.file}:${e.line}`]), [['disabled', 'test/math.test.js:14']]);
  assert.deepEqual(it.ai.gate.other_evidence, []);
});

test('11220 name only, two same-titled tests in the cited file and the citation on no changed test -> ambiguous, human review', () => {
  const diff = read('s11-same-file-duplicate-title.diff');
  const a = analyzeTestChanges(diff);
  const as = { C1: { status: 'at-risk', finding: SAME_FILE_CLAIM, confidence: 'high', citations: [{ file: 'test/math.test.js', line: 2, quote: 'x', verified: true }], uncited: false } };
  gateTestFindings(as, { version: { criteria: [{ id: 'C1', text: C4_REQUEST.criteria[0] }] }, analysis: a });
  assert.equal(as.C1.status, GATED_STATUS);
  assert.equal(as.C1.gate.reason, 'ambiguous');
  assert.deepEqual(as.C1.gate.evidence, []);
});
