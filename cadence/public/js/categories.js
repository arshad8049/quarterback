// KAN-153 senior 11227 #2: one category per current finding, shared by the Worker (worker/rereview.js: unresolved list,
// history, export), the local mock (which loads rereview.js) and the browser (request page), so the request, review,
// history and export counts cannot drift. Pure: no DOM, no I/O.
//   finding         a defect claim to act on: rule hints, fixtures, AI at-risk, and an AI finding whose status is missing
//                   (older records: unknown, so it is never turned into an all-clear).
//   needs-decision  AI "cannot tell" (insufficient evidence, cited or not) and "needs human review" (KAN-143 gate, distinct and
//                   undecided per 11213) on a criterion a person has not decided yet. In the queue; not a defect total.
//                   The deterministic test check (kind 'check', KAN-143 slice A) uses needs-human-review the same way when
//                   its analysis confidence is low; its at-risk findings are findings.
//   decided         the same two once a person decided the criterion (supported / gap / not applicable): kept as evidence,
//                   not active workload (the decision itself is counted in coverage).
//   pending         KAN-140 11351: an earlier AI finding carried to a new head and not re-checked there (change "pending").
//                   In the queue as "Not re-checked on this head"; never a new defect, a resolution or a pass.
export const DECISION_STATUSES = Object.freeze(['cannot-tell', 'needs-human-review']);
export function findingCategory(f, humanState) {
  if (f && ((f.kind === 'ai' && f.subkind !== 'unrequested') || f.kind === 'check') && DECISION_STATUSES.includes(f.status)) {
    return !humanState || humanState === 'open' ? 'needs-decision' : 'decided';
  }
  return 'finding';
}
// Entries that already carry `category` (unresolved list, export) are counted as tagged; others are classified here.
export function countCategories(list, humanStateOf = () => undefined) {
  const c = { findings: 0, needs_decision: 0, decided: 0, not_rechecked: 0 };
  for (const f of list || []) {
    const cat = f.category || (f.change === 'pending' ? 'pending' : findingCategory(f, f.human_state ?? humanStateOf(f)));
    if (cat === 'pending') c.not_rechecked++;
    else if (cat === 'needs-decision') c.needs_decision++;
    else if (cat === 'decided') c.decided++;
    else c.findings++;
  }
  return c;
}
// "2 findings · 1 needs a decision"; '' when nothing is active (the caller decides what an empty state says).
export function categorySummary({ findings = 0, needs_decision = 0, not_rechecked = 0 } = {}) {
  return [
    findings ? `${findings} ${findings === 1 ? 'finding' : 'findings'}` : null,
    needs_decision ? `${needs_decision} ${needs_decision === 1 ? 'needs' : 'need'} a decision` : null,
    not_rechecked ? `${not_rechecked} not re-checked on this head` : null,
  ].filter(Boolean).join(' · ');
}
