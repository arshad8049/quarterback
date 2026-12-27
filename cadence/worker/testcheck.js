// KAN-143 slice A: the deterministic C4 test check in EVERY review, AI off included. It reads the diff only (no model,
// no network) with analyzeTestChanges (testpreserve.js) and turns its lost-coverage evidence into findings of kind
// 'check', labelled distinctly from AI findings and rule hints. Rules (CONTRACT.md "Deterministic test check"):
// - Evidence of lost coverage (a removed test with no matching rename or move, an added skip/only marker, a removed
//   assertion) -> one finding per item, status at-risk, cited at the file and line (old side for removals).
// - When the analysis confidence is low (for example a test that left one file and a matching test appeared in another),
//   every finding is needs-human-review instead: Cadence could not tell, so a person decides. A moved test is itself a
//   needs-human-review finding ("check that it still runs").
// - Renames and updated expectations are not removals: nothing is reported. Test files in languages Cadence does not
//   parse produce no claim (the analysis notes say so; the review shows them as "not analysed", never as a pass).
// - No findings is not an all-clear: the stored summary says what was and was not analysed.
// Shared by the Worker (domain.js createReview) and the local mock (test-ui/mock-server.cjs loads it with import()).
import { analyzeTestChanges, compactAnalysis } from './testpreserve.js';
import { CHECK_LABEL, testCheckLine } from '../public/js/testcheck-text.js';

export { CHECK_LABEL, testCheckLine };

export const CHECK_KIND = 'check';
export const CHECK_VERSION = 'cadence-test-check/1';
const MAX_FINDINGS = 20;
// Attribution (senior 11283, 11325): a finding attaches to a criterion only when that requirement unambiguously covers this
// test or all tests. A keyword alone ("Skip weekends…", "Assert the date…") never attracts it. Each criterion is read as one of:
// - scoped: it names which tests ("Keep the invoice tests passing", "Keep invoice unit tests passing", "unit tests for
//   invoices") -> covers a finding whose file or test name contains that word as a WHOLE token after normalization (case,
//   camelCase/snake_case/path splitting, plural "s"): "pay" matches pay.test.js, never repayment.test.js. Qualifiers such as
//   "unit" and "integration" are skipped over, so the domain word in front of them is kept;
// - all tests: only on positive evidence of universal scope, a quantifier on the tests with no domain or qualifier
//   ("Keep all existing tests running", "Existing tests keep running", "No test may be skipped", "the test suite");
// - neither -> covers nothing: requests for NEW tests ("Add tests for weekend skipping"), qualified-only scope ("Keep unit
//   tests passing" names a subset Cadence cannot map to files) and unknown scope ("Keep the tests passing").
// One scoped match wins; otherwise exactly one all-tests criterion; anything else (none, or two candidates) is diff-wide
// (criterion_id null). The status never changes with attribution: ambiguity about WHICH requirement is not low confidence.
const TEST_WORD = /\b(tests?|specs?|test suites?|coverage)\b/i;
const NEW_TESTS = /\b(add|adds|adding|write|writes|writing|create|creates|include|includes|new)\b[^.;]*\b(tests?|specs?)\b/i;
const TEST_NOUN = new Set(['test', 'tests', 'spec', 'specs', 'suite', 'suites', 'coverage']);
const QUALIFIER = new Set(['unit', 'integration', 'e2e', 'end-to-end', 'functional', 'automated', 'acceptance', 'smoke', 'regression',
  'component', 'snapshot', 'api', 'ui', 'browser', 'performance', 'contract']);
const UNIVERSAL = new Set(['all', 'every', 'existing', 'any', 'no', 'none', 'entire', 'whole', 'full']);
const STOP = new Set([...UNIVERSAL, 'the', 'our', 'current', 'other', 'these', 'those', 'its', 'their', 'this', 'that', 'a', 'an', 'and',
  'or', 'of', 'each', 'old', 'previous', 'prior', 'keep', 'keeps', 'kept', 'run', 'runs', 'running', 'ensure', 'ensures', 'make', 'makes',
  'sure', 'do', "don't", 'dont', 'not', 'never', 'skip', 'skipped', 'break', 'breaks', 'remove', 'removed', 'delete', 'disable', 'fix',
  'update', 'change', 'pass', 'passing', 'failing', 'may', 'must', 'should', 'will', 'are', 'is', 'be', 'remain', 'stay', 'still', 'with',
  'without', 'to', 'in', 'on', 'for', 'by', 'from', 'relevant', 'related', 'affected', 'some', 'certain', 'few', 'many']);
const norm = (w) => {
  const x = w.toLowerCase();
  if (x.length > 4 && x.endsWith('sses')) return x.slice(0, -2);
  if (x.length > 4 && x.endsWith('ies')) return x.slice(0, -3) + 'y';
  if (x.length > 3 && x.endsWith('s') && !x.endsWith('ss')) return x.slice(0, -1);
  return x;
};
const wordsOf = (clause) => clause.toLowerCase().replace(/\u2019/g, "'").split(/[^a-z0-9'-]+/).map((w) => w.replace(/^['-]+|['-]+$/g, '').replace(/'s$/, '')).filter(Boolean);
// A domain word ("invoice", "checkout-flow") becomes the normalized parts that must all appear as tokens of the finding.
const domainOf = (w) => (w && !STOP.has(w) && !QUALIFIER.has(w) && !TEST_NOUN.has(w) && /[a-z]/.test(w) && w.length >= 3)
  ? w.split('-').filter(Boolean).map(norm) : null;
function readCriterion(text) {
  const t = String(text || '');
  if (!TEST_WORD.test(t) || NEW_TESTS.test(t)) return null;
  const scope = [];
  let universal = false;
  for (const clause of t.split(/[.;:!?]+/)) {
    const ws = wordsOf(clause);
    ws.forEach((w, i) => {
      if (!TEST_NOUN.has(w)) return;
      let j = i - 1;
      while (j >= 0 && TEST_NOUN.has(ws[j])) j--; // "test suite", "test coverage": read from the first noun
      let qualified = false;
      while (j >= 0 && QUALIFIER.has(ws[j])) { qualified = true; j--; }
      const before = domainOf(ws[j]);
      if (before) scope.push(before);
      let after = null;
      if (['for', 'of', 'covering', 'around', 'on'].includes(ws[i + 1])) after = domainOf(ws[i + 2] === 'the' ? ws[i + 3] : ws[i + 2]);
      if (after) scope.push(after);
      if (before || after || qualified) return;
      // Positive universal evidence: a quantifier just before the tests ("all existing tests", "no test"), or "the suite".
      const lead = ws.slice(Math.max(0, j - 1), j + 1);
      if (lead.some((x) => UNIVERSAL.has(x)) || /^suites?$/.test(w)) universal = true;
    });
  }
  if (scope.length) return { scope };
  return universal ? { all: true } : null;
}
const tokensOf = (where) => new Set(String(where || '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map(norm));
export function criterionFor(where, items) {
  const hay = tokensOf(where);
  const read = (items || []).map((i) => ({ id: i.criterion_id, r: readCriterion(i.text) })).filter((x) => x.r);
  const scoped = read.filter((x) => x.r.scope && x.r.scope.some((parts) => parts.every((p) => hay.has(p))));
  if (scoped.length === 1) return scoped[0].id;
  if (scoped.length > 1) return null;
  const all = read.filter((x) => x.r.all);
  return all.length === 1 ? all[0].id : null;
}
const clip = (s, n = 120) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

export function runTestCheck(diff) {
  try { return analyzeTestChanges(String(diff || '')); } catch { return null; }
}

function textOf(e) {
  const t = clip(e.test, 100);
  if (e.kind === 'removed') return `Test '${t}' was removed, and no matching rename or move was found in this diff. Check that its coverage is not lost.`;
  if (e.kind === 'disabled') return `A skip marker was added to test '${t}', so it no longer runs. ${clip(e.text, 140)}.`;
  if (e.kind === 'focused') return `A focus marker was added to test '${t}', so the other tests in the file stop running. ${clip(e.text, 140)}.`;
  if (e.kind === 'assertion-removed') return `An assertion was removed${e.test ? ` from test '${t}'` : ''} and not replaced. ${clip(e.text, 160)}`;
  return clip(e.text, 200);
}

// items: review items [{criterion_id, text}]; newId: () => 'fnd_…'. Returns { findings, summary }.
export function testCheckFindings(analysis, items, newId) {
  const summary = analysis ? { version: CHECK_VERSION, analysis: compactAnalysis(analysis) } : { version: CHECK_VERSION, analysis: null, error: 'The diff could not be analysed for test changes.' };
  if (!analysis) return { findings: [], summary };
  const low = analysis.confidence === 'low';
  const status = low ? 'needs-human-review' : 'at-risk';
  const findings = [];
  for (const e of analysis.evidence) {
    findings.push({
      id: newId(), kind: CHECK_KIND, label: CHECK_LABEL, criterion_id: criterionFor(`${e.file} ${e.test ?? ''}`, items), status, check_kind: e.kind, confidence: analysis.confidence,
      file: e.file, line: e.line ?? null, side: e.side === 'old' ? 'old' : 'new', test: e.test ?? null, text: textOf(e), fixture: false,
    });
  }
  for (const m of analysis.moved) {
    findings.push({
      id: newId(), kind: CHECK_KIND, label: CHECK_LABEL, criterion_id: criterionFor(`${m.to_file} ${m.from_file} ${m.to ?? ''} ${m.from ?? ''}`, items), status: 'needs-human-review', check_kind: 'moved', confidence: 'low',
      file: m.to_file, line: m.to_line ?? null, side: 'new', test: m.to ?? null, fixture: false,
      text: `Test '${clip(m.from, 100)}' left ${m.from_file} and a matching test appeared in ${m.to_file}. Cadence cannot tell from the diff whether it still runs; check it.`,
    });
  }
  return { findings: findings.slice(0, MAX_FINDINGS), summary };
}
