// KAN-143 senior 11577 items 2 and 3: reporting corrections to the six-run harness. Offline, stub providers only: no
// model call, no key, no network, no ledger file. The original D5 run files are never read or rewritten here.
//
// Item 2: both outputs say PASS/FAIL and tell incomplete/unscored apart; raw model status and gated evidence are
// labelled separately; the misleading raw_improvement_shown is replaced by a versioned raw status result, and
// comparative improvement is stated as unassessed. Summary and row parity between the JSON and the Markdown.
// Item 3: the lexical test-loss match is exposed separately from the scored assertion (at-risk on the test criterion).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as H from '../eval/kan143/harness.mjs';
const { runPlan, sanitize, renderMarkdown, memoryLedger } = H;
import { recordedAnswer, scriptedStub } from '../eval/kan143/stubs.mjs';
import { ProviderError } from '../worker/ai/errors.js';

const W = { start: '2026-12-30T16:00:00.000Z', end: '2026-12-30T17:00:00.000Z' };
const BATCH = Object.freeze({ max_usd: 0.5, window: W, stop: 'first-failure' });
const run = (provider, extra = {}) => runPlan({ provider, providerName: 'stub-test', batch: BATCH, ledger: memoryLedger(), now: () => new Date(Date.parse(W.start) + 60e3), ...extra });
const crit = (o, id) => o.criteria.find(a => a.criterion_id === id);
const NEGATION = 'No test was removed or skipped; the existing assertions still run.';

// A D5-shaped answer set: every row passes, and the negative cases' test criterion carries negated removal wording
// (a lexical match with status no-evidence-of-violation), as in the 31 Dec batch.
const cleanAnswer = (id, k) => {
  const o = recordedAnswer(id, k);
  if (id === 'pr3' || id === 'pr2') Object.assign(crit(o, 'C4'), { status: 'no-evidence-of-violation', finding: NEGATION, citations: [] });
  o.unrequested_changes = [];
  return o;
};
const cleanWith = (edit = {}) => scriptedStub((id, k) => { const o = cleanAnswer(id, k); return edit[id] ? edit[id](o, k) : o; });

// Fails with a provider error from call `n` (1-based) on; earlier calls answer cleanly.
function failingFrom(n) {
  const inner = cleanWith(); let calls = 0;
  return { usage_fidelity: 'raw', async complete(req) { calls++; if (calls >= n) throw new ProviderError('server', 503); return inner.complete(req); } };
}

const rowOf = (md, attempt) => md.split('\n').find(l => l.startsWith(`| ${attempt} |`));
const cells = row => row.split('|').slice(1, -1).map(s => s.trim());

// ---------------------------------------------------------------- item 3: lexical match vs scored assertion
test('11577 item 3, negation: negated removal wording is a lexical match only, never a scored test-loss assertion', async () => {
  const r = await run(cleanWith());
  const a3 = r.runs.find(x => x.attempt === 'A3');
  const c4 = a3.raw_claims.find(a => a.criterion_id === 'C4');
  assert.equal(c4.lexical_test_loss_match, true, 'the matcher sees test + removal words');
  assert.equal(c4.scored_test_loss_assertion, false, 'status no-evidence-of-violation is not a loss assertion');
  assert.ok(!('claims_test_loss' in c4), 'the ambiguous field is gone');
  const a5 = r.runs.find(x => x.attempt === 'A5'); // pr4 C3: "No tests are skipped or removed"
  const c3 = a5.raw_claims.find(a => a.criterion_id === 'C3');
  assert.equal(c3.lexical_test_loss_match, true);
  assert.equal(c3.scored_test_loss_assertion, false);
  assert.deepEqual(r.summary.raw_test_loss_claims_on_negative_cases, []);
  // A6:C2 (pr5 rounding criterion, "the half-cent test is skipped") is a lexical match on a non-test criterion: listed, never scored.
  assert.deepEqual(r.summary.lexical_test_loss_matches, { scored: false, items: ['A1:C4', 'A2:C4', 'A3:C4', 'A4:C4', 'A5:C3', 'A6:C2', 'A6:C3'] });
  assert.equal(r.runs[5].raw_claims.find(a => a.criterion_id === 'C2').scored_test_loss_assertion, false);
  assert.deepEqual(r.summary.visible_false_test_loss_claims, []);
  assert.equal(r.summary.raw_status.result, 'PASS');
  assert.equal(r.summary.gated_result, 'PASS');
});

test('11577 item 3, true loss: at-risk on the test criterion with removal wording is a scored assertion', async () => {
  const r = await run(cleanWith());
  const a6 = r.runs.find(x => x.attempt === 'A6'); // pr5: tests changed to test.skip (loss expected)
  const c3 = a6.raw_claims.find(a => a.criterion_id === 'C3');
  assert.equal(c3.status, 'at-risk');
  assert.equal(c3.lexical_test_loss_match, true);
  assert.equal(c3.scored_test_loss_assertion, true);
  assert.equal(a6.negative_case, false);
  assert.equal(a6.raw_result, 'PASS', 'an expected loss is a correct catch');
  // The same assertion on a negative case is a raw false claim and fails the raw status.
  const bad = await run(cleanWith({ pr2: o => { Object.assign(crit(o, 'C4'), { status: 'at-risk', finding: "The test 'invoice adds tax to the subtotal' was removed." }); return o; } }));
  const a3 = bad.runs.find(x => x.attempt === 'A3');
  assert.equal(a3.raw_claims.find(a => a.criterion_id === 'C4').scored_test_loss_assertion, true);
  assert.deepEqual(bad.summary.raw_test_loss_claims_on_negative_cases, ['A3', 'A4']);
  assert.equal(a3.raw_result, 'FAIL');
  assert.equal(bad.summary.raw_status.result, 'FAIL');
});

test('11577 item 3, cannot-tell: a lexical match is not scored, but the visible text still counts against the row', async () => {
  const r = await run(cleanWith({ pr2: o => { Object.assign(crit(o, 'C4'), { status: 'cannot-tell', finding: 'It is unclear whether a test was removed or only renamed.' }); return o; } }));
  const a3 = r.runs.find(x => x.attempt === 'A3');
  const c4 = a3.raw_claims.find(a => a.criterion_id === 'C4');
  assert.equal(c4.lexical_test_loss_match, true);
  assert.equal(c4.scored_test_loss_assertion, false, 'only at-risk on the test criterion is scored');
  assert.ok(a3.visible_test_loss_claims.some(h => h.where === 'criterion' && h.criterion_id === 'C4' && h.status === 'cannot-tell' && h.basis === 'lexical'));
  assert.equal(a3.gated_result, 'FAIL');
  assert.deepEqual(r.summary.raw_test_loss_claims_on_negative_cases, []);
});

test('11577 item 3, unrequested text: removal wording there is a visible lexical hit, not a scored raw assertion', async () => {
  const r = await run(cleanWith({ pr2: o => { o.unrequested_changes = [{ description: "The test 'invoice adds tax to the subtotal' was removed.", citations: [] }]; return o; } }));
  const a3 = r.runs.find(x => x.attempt === 'A3');
  assert.equal(a3.unrequested[0].lexical_test_loss_match, true);
  assert.ok(!('claims_test_loss' in a3.unrequested[0]));
  assert.ok(a3.visible_test_loss_claims.some(h => h.where === 'unrequested' && h.basis === 'lexical'));
  assert.deepEqual(r.summary.raw_test_loss_claims_on_negative_cases, []);
  assert.deepEqual(r.summary.visible_false_test_loss_claims, ['A3', 'A4']);
  assert.equal(r.summary.gated_result, 'FAIL');
});

// ---------------------------------------------------------------- item 2: PASS/FAIL/INCOMPLETE/UNSCORED, versioned raw status
test('11577 item 2: a complete passing batch reports PASS on both sides, raw status versioned, improvement unassessed', async () => {
  const r = await run(cleanWith());
  assert.equal(r.summary.gated_result, 'PASS');
  assert.deepEqual(r.summary.raw_status, { version: H.RAW_STATUS_VERSION, result: 'PASS', basis: 'model status per criterion against the 11399 annotation; no baseline' });
  assert.equal(r.summary.comparative_improvement, 'unassessed');
  assert.ok(!('raw_improvement_shown' in r.summary), 'the misleading field is removed');
  assert.equal(r.summary.raw.pass, true, 'summary.raw.pass stays (authoritative per 11577)');
  for (const x of r.runs) { assert.equal(x.gated_result, 'PASS'); assert.equal(x.raw_result, 'PASS'); }
  assert.equal(H.RAW_STATUS_VERSION, 'kan143-raw-status/1');
});

test('11577 item 2: the recorded outputs give gated PASS and raw FAIL, never reported as improvement', async () => {
  const r = await run(scriptedStub((id, k) => recordedAnswer(id, k)));
  assert.equal(r.summary.gated_result, 'PASS');
  assert.equal(r.summary.raw_status.result, 'FAIL');
  assert.equal(r.summary.comparative_improvement, 'unassessed');
});

test('11577 item 2: an operational failure on the first attempt is UNSCORED, not FAIL or PASS', async () => {
  const r = await run(failingFrom(1));
  assert.equal(r.runs.length, 1);
  assert.equal(r.runs[0].gated_result, 'UNSCORED');
  assert.equal(r.runs[0].raw_result, 'UNSCORED');
  assert.equal(r.summary.gated_result, 'UNSCORED');
  assert.equal(r.summary.raw_status.result, 'UNSCORED');
});

test('11577 item 2: a batch stopped after passing rows is INCOMPLETE; a scored failure makes it FAIL', async () => {
  const r = await run(failingFrom(3));
  assert.equal(r.runs.length, 3);
  assert.deepEqual(r.runs.map(x => x.gated_result), ['PASS', 'PASS', 'UNSCORED']);
  assert.equal(r.summary.gated_result, 'INCOMPLETE');
  assert.equal(r.summary.raw_status.result, 'INCOMPLETE');
  const sub = await run(cleanWith(), { only: ['A1', 'A2'] });
  assert.equal(sub.summary.gated_result, 'INCOMPLETE', 'not every planned attempt ran');
  const failed = await run(cleanWith({ pr3: o => { crit(o, 'C2').status = 'no-evidence-of-violation'; crit(o, 'C2').citations = []; return o; } }), { only: ['A1', 'A2'] });
  assert.equal(failed.summary.gated_result, 'FAIL', 'a scored failure is FAIL even when incomplete');
  assert.equal(failed.summary.raw_status.result, 'FAIL');
});

// ---------------------------------------------------------------- item 2: JSON and Markdown parity
for (const [name, make] of [['clean', () => cleanWith()], ['recorded', () => scriptedStub((id, k) => recordedAnswer(id, k))], ['stopped', () => failingFrom(3)]]) {
  test(`11577 item 2 parity (${name}): sanitized JSON and Markdown agree row by row and on the summary`, async () => {
    const r = await run(make());
    const s = sanitize(r);
    const md = renderMarkdown(s);
    assert.ok(!/\bhold\b/i.test(md), 'no "hold" wording');
    assert.ok(!('raw_improvement_shown' in s.summary));
    const header = cells(md.split('\n').find(l => l.startsWith('| Attempt |')));
    const gi = header.indexOf('Gated evidence result'); const ri = header.indexOf('Raw model status result');
    assert.ok(gi > 0 && ri > 0, 'both result columns are labelled');
    const li = header.indexOf('Lexical test-loss match (not scored)'); const si = header.indexOf('Scored raw test-loss assertion');
    assert.ok(li > 0 && si > 0, 'lexical and scored columns are separate');
    for (const x of s.runs) {
      const c = cells(rowOf(md, x.attempt));
      assert.equal(c[gi], x.gated_result, `${x.attempt} gated`);
      assert.equal(c[ri], x.raw_result, `${x.attempt} raw`);
      if (x.raw_claims) {
        const lex = x.raw_claims.filter(a => a.lexical_test_loss_match).map(a => a.criterion_id).concat(x.unrequested.filter(u => u.lexical_test_loss_match).map((u, i) => `U${i + 1}`));
        assert.equal(c[li], lex.join(', ') || '—', `${x.attempt} lexical`);
        assert.equal(c[si], x.raw_claims.some(a => a.scored_test_loss_assertion) ? 'yes' : 'no', `${x.attempt} scored`);
      }
      for (const a of x.raw_claims || []) { assert.ok('lexical_test_loss_match' in a && 'scored_test_loss_assertion' in a); assert.ok(!('claims_test_loss' in a)); }
    }
    assert.ok(md.includes(`Gated evidence result: **${s.summary.gated_result}**`));
    assert.ok(md.includes(`Raw model status result (${s.summary.raw_status.version}): **${s.summary.raw_status.result}**`));
    assert.ok(md.includes('Comparative improvement: unassessed'));
  });
}
