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
// A criterion "about tests" receives the check findings (first match); otherwise they are diff-wide (criterion_id null).
const TEST_CRITERION = /\b(tests?|specs?|test suites?|coverage|skip\w*|assert\w*)\b/i;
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
  const target = (items || []).find((i) => TEST_CRITERION.test(i.text || ''));
  const criterion_id = target ? target.criterion_id : null;
  const low = analysis.confidence === 'low';
  const status = low ? 'needs-human-review' : 'at-risk';
  const findings = [];
  for (const e of analysis.evidence) {
    findings.push({
      id: newId(), kind: CHECK_KIND, label: CHECK_LABEL, criterion_id, status, check_kind: e.kind, confidence: analysis.confidence,
      file: e.file, line: e.line ?? null, side: e.side === 'old' ? 'old' : 'new', test: e.test ?? null, text: textOf(e), fixture: false,
    });
  }
  for (const m of analysis.moved) {
    findings.push({
      id: newId(), kind: CHECK_KIND, label: CHECK_LABEL, criterion_id, status: 'needs-human-review', check_kind: 'moved', confidence: 'low',
      file: m.to_file, line: m.to_line ?? null, side: 'new', test: m.to ?? null, fixture: false,
      text: `Test '${clip(m.from, 100)}' left ${m.from_file} and a matching test appeared in ${m.to_file}. Cadence cannot tell from the diff whether it still runs; check it.`,
    });
  }
  return { findings: findings.slice(0, MAX_FINDINGS), summary };
}
