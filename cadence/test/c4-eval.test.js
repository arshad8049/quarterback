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
          assert.deepEqual(it.ai.gate.evidence.map(e => `${e.file}:${e.line}`), ['test/invoice.test.js:9', 'test/invoice.test.js:9', 'test/invoice.test.js:13', 'test/invoice.test.js:25']);
          assert.equal(xc.ai.status, 'at-risk');
          assert.ok(text.includes('    Cadence test check: kept at-risk — '));
          assert.ok(text.includes('      evidence: test/invoice.test.js:9 (old side) test \'tax on $20.00 is $1.65\' removed with no matching rename'));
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
// A first numbered (citeable) line of the first test file, for the scripted at-risk citation.
function firstCite(diff) {
  const f = splitFiles(diff)[0];
  const l = f.hunks.flatMap(hk => hk.lines).find(x => x.new != null && x.text.trim());
  return [{ file: f.path, line: l.new, quote: l.text.trim() }];
}
const syntheticAnswer = diff => ({
  criteria: [{ criterion_id: 'C1', status: 'at-risk', finding: 'An existing test was removed or skipped, so it no longer runs.', confidence: 'high', citations: firstCite(diff) }],
  unrequested_changes: [], prior_findings: [],
});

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
    const { review, json } = await throughWorker(C4_REQUEST, diff, syntheticAnswer(diff));
    const it = item(review, 'C1');
    assert.equal(it.ai.status, s.after);
    assert.equal(it.ai.model_status, 'at-risk');
    assert.equal(it.ai.gate.reason, s.reason);
    assert.equal(it.ai.finding, 'An existing test was removed or skipped, so it no longer runs.');
    assert.ok(finding(review, 'C1'), 'never suppressed');
    assert.equal(json.criteria[0].ai.model_status, 'at-risk');
    if (s.reason === 'uncertain') assert.equal(it.ai.gate.message, GATE_TEXT.uncertain);
    if (s.reason === 'renames') assert.equal(it.ai.gate.message, RENAMES_TEXT);
    if (s.reason === 'lost-coverage') assert.ok(it.ai.gate.evidence.length >= 1);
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
