// KAN-143 slice A: words for the deterministic test check, shared by the Worker (worker/rereview.js text export) and the
// browser (review page), so both say the same thing. Pure: no DOM, no I/O. Never an all-clear: it says what was analysed.
export const CHECK_LABEL = 'Test check (deterministic)';
export const CHECK_STATUS_TEXT = { 'at-risk': 'At risk', 'needs-human-review': 'Needs human review' };
export function testCheckLine(summary) {
  const a = summary && summary.analysis;
  if (!a) return 'Test check: not run — ' + ((summary && summary.error) || 'no analysis stored.');
  if (!a.files.length) return 'Test check: no test files changed in this diff, so there was nothing to compare. This is not evidence that tests pass.';
  const c = a.counts || {};
  const found = a.lost_coverage ? 'lost coverage found' : 'no removed, skipped or focused test and no removed assertion found';
  const n = a.files.length;
  return `Test check (${n} test file${n === 1 ? '' : 's'}; confidence ${a.confidence}): ${found}. ${c.renamed || 0} renamed, ${c.moved || 0} moved, ${c.expectations_changed || 0} expectation${c.expectations_changed === 1 ? '' : 's'} updated. JS/TS and Python test files only; it does not run tests.`;
}
