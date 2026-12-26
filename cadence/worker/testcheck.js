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
// Attribution (senior 11283): a finding attaches to a criterion only when that requirement unambiguously covers this test or
// all tests. A keyword alone ("Skip weekends…", "Assert the date…") never attracts it. Each criterion is read as one of:
// - scoped: it names which tests ("Keep the invoice tests passing", "tests for checkout") -> covers a finding whose file or
//   test name contains that word;
// - all tests: it is about the existing tests as a whole ("Keep all existing tests running", "No test may be skipped");
// - neither (including requests for NEW tests, "Add tests for weekend skipping") -> covers nothing.
// One scoped match wins; otherwise exactly one all-tests criterion; anything else (none, or two candidates) is diff-wide
// (criterion_id null). The status never changes with attribution: ambiguity about WHICH requirement is not low confidence.
const TEST_WORD = /\b(tests?|specs?|test suites?|coverage)\b/i;
const NEW_TESTS = /\b(add|adds|adding|write|writes|writing|create|creates|include|includes|new)\b[^.;]*\b(tests?|specs?)\b/i;
const GENERIC = new Set(['all', 'every', 'existing', 'the', 'our', 'current', 'any', 'unit', 'integration', 'automated', 'other', 'these',
  'those', 'its', 'their', 'no', 'keep', 'keeps', 'run', 'running', 'that', 'this', 'a', 'an', 'and', 'or', 'of', 'none', 'each', 'old',
  'previous', 'prior', 'regression', 'passing', 'failing', 'may', 'must', 'should', 'will', 'are', 'is', 'be', 'remain', 'stay', 'still']);
const ALL_TESTS = [/\b(all|every|existing|any|none|no)\b/i, /\b(test suites?|coverage)\b/i,
  /\b(tests?|specs?)\b[^.;]{0,30}\b(keep|keeps|stay|stays|remain|remains|pass|passes|passing|run|runs|running|green|skipped|removed|disabled)\b/i];
const stem = (w) => w.toLowerCase().replace(/(?:es|s)$/, '');
function readCriterion(text) {
  const t = String(text || '');
  if (!TEST_WORD.test(t) || NEW_TESTS.test(t)) return null;
  const scope = new Set();
  for (const m of t.matchAll(/\b([A-Za-z][\w-]*)\s+(?:tests?|specs?)\b/gi)) if (!GENERIC.has(m[1].toLowerCase())) scope.add(stem(m[1]));
  for (const m of t.matchAll(/\b(?:tests?|specs?)\s+(?:for|of|covering|around|on)\s+(?:the\s+)?([A-Za-z][\w-]*)/gi)) if (!GENERIC.has(m[1].toLowerCase())) scope.add(stem(m[1]));
  const words = [...scope].filter((w) => w.length >= 3);
  if (words.length) return { scope: words };
  return ALL_TESTS.some((re) => re.test(t)) ? { all: true } : null;
}
export function criterionFor(where, items) {
  const hay = String(where || '').toLowerCase();
  const read = (items || []).map((i) => ({ id: i.criterion_id, r: readCriterion(i.text) })).filter((x) => x.r);
  const scoped = read.filter((x) => x.r.scope && x.r.scope.some((w) => hay.includes(w)));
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
