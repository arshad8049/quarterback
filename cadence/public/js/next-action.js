// KAN-153: one action priority per state (pure; no DOM, no requests — also imported by Node tests).
//   Request:  draft            -> "Review and approve"   (latest version not approved)
//             approved_no_pr   -> "Link pull request"    (approved, no live PR link)
//   PR row:   linked           -> "Start review"         (no review on the live link)
//             current          -> "Open review"          (a review of the live head that still counts)
//             changed          -> "Re-review"            (the PR head moved after the review)
//             superseded       -> "Open latest review"   (a newer head was reviewed)
//             rebind           -> "Link to vN"           (the link is bound to an older approved version)
// Nothing here starts work: the caller wires each label to the existing, confirmed endpoints.
import { isSupersededReview } from './text.js';

export const ACTION_LABEL = {
  draft: 'Review and approve', approved_no_pr: 'Link pull request', linked: 'Start review', current: 'Open review',
  changed: 'Re-review', superseded: 'Open latest review',
};

const newestFirst = (list) => [...(list || [])].sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
export const headMoved = (v) => !!(v && v.stale && !v.superseded_by && /PR head moved/i.test(String(v.stale_reason || '')));

// Request-level state; null when the PR rows carry the action.
export function requestActionState({ latestN, approvedN, liveLinks }) {
  if (approvedN == null || approvedN !== latestN) return 'draft';
  if (!liveLinks || !liveLinks.length) return 'approved_no_pr';
  return null;
}

// State of one live PR link. reviews: every review of this request (any order).
export function prActionState({ link, approvedN, reviews }) {
  if (approvedN != null && link.version !== approvedN) return 'rebind';
  const latest = newestFirst((reviews || []).filter((v) => v.link_id === link.id))[0];
  if (!latest) return 'linked';
  if (latest.superseded_by) return 'superseded';
  if (headMoved(latest)) return 'changed';
  if (latest.stale) return isSupersededReview(latest) ? 'changed' : 'linked';
  return 'current';
}

export function latestReviewOf(link, reviews) {
  return newestFirst((reviews || []).filter((v) => v.link_id === link.id))[0] || null;
}

// Follows superseded_by through the request history to the newest review id.
export function newestInChain(id, history) {
  let cur = id; const seen = new Set();
  for (let e = (history || []).find((x) => x.review_id === cur); e && e.superseded_by && !seen.has(e.review_id); e = (history || []).find((x) => x.review_id === cur)) {
    seen.add(e.review_id); cur = e.superseded_by;
  }
  return cur;
}
