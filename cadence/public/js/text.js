// Plain-text helpers with no DOM access (also imported by the Node tests).

// A PR description is author-written markdown/HTML. Show it as plain text: drop HTML comments,
// tags (and script/style bodies), unwrap links and images to their text, drop heading, emphasis,
// quote and code-fence markers, and collapse runs of blank lines. The result is only ever
// assigned with textContent, so nothing here is trusted to be safe HTML.
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", nbsp: ' ' };

export function plainPrText(input) {
  if (input == null) return '';
  let s = String(input).replace(/\r\n?/g, '\n');
  s = s.replace(/<!--[\s\S]*?(?:-->|$)/g, '');
  s = s.replace(/<(script|style)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '');
  s = s.replace(/<(https?:\/\/[^>\s]+)>/g, '$1');
  s = s.replace(/<\/?[a-zA-Z][^>]*>/g, '');
  s = s.replace(/<\/?[a-zA-Z][^\n]*$/gm, ''); // an unclosed tag at the end of a line
  s = s.replace(/&(amp|lt|gt|quot|apos|#39|nbsp);/g, (_, k) => ENTITIES[k]);
  s = s.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  s = s.replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1');
  s = s.replace(/^\s{0,3}\[[^\]]+\]:\s+\S+.*$/gm, '');
  const lines = s.split('\n').map((line) => {
    let l = line.replace(/\s+$/, '');
    if (/^\s{0,3}(`{3,}|~{3,})/.test(l)) return '';
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(l)) return '';
    if (/^\s{0,3}(=+|-+)\s*$/.test(l) && l.trim().length > 1) return '';
    l = l.replace(/^\s{0,3}#{1,6}\s+/, '').replace(/\s+#+\s*$/, '');
    l = l.replace(/^\s{0,3}(>\s?)+/, '');
    l = l.replace(/^(\s*)[*+]\s+/, '$1- ');
    return l;
  });
  s = lines.join('\n');
  s = s.replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '$2');
  s = s.replace(/~~(?=\S)([\s\S]*?\S)~~/g, '$1');
  s = s.replace(/(^|[^\w*])\*(?=\S)([^*\n]*?\S)\*(?![\w*])/g, '$1$2');
  s = s.replace(/(^|[^\w])_(?=\S)([^_\n]*?\S)_(?!\w)/g, '$1$2');
  s = s.replace(/`+([^`\n]+?)`+/g, '$1');
  s = s.replace(/\n{3,}/g, '\n\n');
  return s.trim();
}

export function plural(n, one, many) { return `${n} ${n === 1 ? one : many}`; }

// QB evidence binding in plain language (KAN-141). qb = review.qb_evidence; returns null when none.
// {bound (identifiers match), title, reasons[], old_head, trust_label} — reasons translate the Worker's mismatch lines and add what
// QB itself reported. On a superseded review the evidence applies to the old head only.
const sh = (s) => String(s || '').slice(0, 7);
function plainReason(m) {
  let x;
  if ((x = /^QB run evidence is (.+), not bound\.$/.exec(m))) return `QB could not tie the run to a commit (binding status "${x[1]}").`;
  if ((x = /^QB base commit (\S+) does not match the PR base (\S+)\.$/.exec(m))) return `The run started from a different base commit (${x[1]}) than this PR (${x[2]}).`;
  if ((x = /^QB head commit (\S+) does not match the PR head (\S+)\.$/.exec(m))) return `The run tested a different commit (${x[1]}) than this PR head (${x[2]}).`;
  if (/^QB patch digest does not match/.test(m)) return "The patch QB tested is not byte-for-byte this PR's diff.";
  if (/^QB evidence names neither a head commit nor a patch digest/.test(m)) return 'The file names neither the commit nor the patch it tested.';
  return m;
}
// Ruling 11175: an uploaded file is self-reported, so it is always labelled imported and unverified.
export const QB_TRUST_LABEL = 'Imported — unverified';
// KAN-153 11415 ruling 2: binding is three-state. "match" only when the Worker proved it, "mismatch" when it said no
// (or gave reasons), otherwise "unknown" — never shown as a match. binding_title is the card's sentence; it never
// repeats the old head, which the review page shows as metadata by the head.
const TRUST_NOTE = `${QB_TRUST_LABEL}: Cadence has not run these checks, so they cannot pass or fail any criterion.`;
export function qbBindingSummary(qb, { superseded = false, headSha = null } = {}) {
  if (!qb) return null;
  const flag = qb.bound ?? qb.matches_link;
  const bound = flag === true;
  const mismatches = qb.mismatch || qb.problems || [];
  const binding = bound ? 'match' : flag === false || mismatches.length ? 'mismatch' : 'unknown';
  const reasons = bound ? [] : mismatches.map(plainReason);
  if (!bound) for (const p of (qb.binding && qb.binding.problems) || []) reasons.push(`QB reported: ${p}`);
  const binding_title = binding === 'match' ? (superseded ? `Identifiers match the head this review covered. ${TRUST_NOTE}` : `Identifiers match this PR head. ${TRUST_NOTE}`)
    : binding === 'mismatch' ? "Not bound: this QB run was not checked against this PR's code, so it cannot pass or fail any criterion."
      : 'Binding unknown: the file does not show which code this QB run tested, so it cannot pass or fail any criterion.';
  const title = superseded ? `Applies to old head ${sh(headSha || (qb.binding && qb.binding.head_sha))}` : binding_title;
  return { bound, binding, title, binding_title, reasons, old_head: !!superseded, trust_label: QB_TRUST_LABEL };
}

// KAN-134: a review replaced by a newer PR head is "superseded"; "stale" is kept for requirement-version changes.
export function isSupersededReview(v) {
  if (!v) return false;
  return !!v.superseded_by || /^superseded by head|PR head moved/i.test(String(v.stale_reason || ''));
}
export function reviewStaleKind(v) {
  if (!v || !v.stale) return null;
  return isSupersededReview(v) ? 'superseded' : 'stale';
}
