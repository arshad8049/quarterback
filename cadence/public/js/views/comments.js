// KAN-150 slice 2 opt-in inline review comments: the reviewer picks findings that cite a file:line, may type a
// suggested replacement (their own text; model output is never pre-filled), previews the exact COMMENT review and
// posts only by pressing Post review comments. Shown only when the session says github_write.
// Senior 11323: findings citing the old (base) side are not offered (this slice comments on new-side lines only), and
// Post sends the form's current selection with the preview's reference: if anything changed since the preview the
// server refuses it, nothing is posted, and the reviewer previews again.
import { h, nextId } from '../dom.js';
import { api } from '../api.js';
import { modal, closeModal, button, busy, toast, toastError } from '../ui.js';
import { canPublish } from './publish.js';

const isOldSide = (f) => f.side === 'old' || f.side === 'LEFT' || f.side === 'left';
const inline = (f) => f.file && f.line != null && !isOldSide(f);
// Uncertainty is not a violation (same wording as the posted bodies).
const kindLabel = (f) => (f.kind === 'ai'
  ? (f.subkind === 'unrequested' ? 'AI (advisory) · unrequested change' : f.status === 'at-risk' ? 'AI (advisory) · possible violation'
    : f.status === 'needs-human-review' ? 'AI (advisory) · uncertain, needs human review' : 'AI (advisory) · uncertain, cannot tell from the diff')
  : f.kind === 'rule' ? 'rule hint (heuristic)' : f.kind);

export const canComment = (session, review, link) => canPublish(session, review, link)
  && (review.findings || []).some(inline);

export function openComments(review, { onDone } = {}) {
  const done = new Map((review.github_comments || []).filter((c) => c.head_sha === review.head_sha).map((c) => [c.finding_id, c]));
  const oldSide = (review.findings || []).filter((f) => f.file && f.line != null && isOldSide(f));
  const picks = (review.findings || []).filter(inline).map((f) => {
    const where = `${f.file}:${f.line}`;
    const posted = done.get(f.id);
    const box = h('input', { type: 'checkbox', disabled: !!posted, 'aria-label': `Post ${where}` });
    const sid = nextId('sug');
    const sug = h('textarea', { id: sid, rows: '2', class: 'input mono', disabled: !!posted, placeholder: 'Your replacement for this line (optional)' });
    const row = h('li', { class: 'comment-pick', 'data-testid': 'comment-pick', 'data-where': where },
      h('label', { class: 'comment-pick-head' }, box, h('span', { class: 'mono', text: where }), h('span', { class: 'muted', text: kindLabel(f) })),
      h('p', { class: 'comment-pick-text', text: f.text }),
      posted
        ? h('p', { class: 'muted' }, 'Posted on this head', posted.html_url ? [' · ', h('a', { href: posted.html_url, target: '_blank', rel: 'noopener noreferrer', text: 'View on GitHub ↗' })] : null)
        : h('div', { class: 'field' }, h('label', { class: 'field-label', for: sid, text: 'Suggested replacement (optional)' }), sug));
    return { f, box, sug, row };
  });
  const chosen = () => picks.filter((p) => p.box.checked && !p.box.disabled).map((p) => ({ finding_id: p.f.id, ...(p.sug.value.trim() ? { suggestion: p.sug.value } : {}) }));
  const out = h('div', { class: 'comments-out' });
  const prevBtn = button('Preview', { kind: 'secondary' });
  prevBtn.addEventListener('click', () => busy(prevBtn, async () => {
    const sel = chosen();
    if (!sel.length) { out.replaceChildren(h('p', { class: 'field-error', text: 'Choose at least one finding to post.' })); return; }
    const p = await api.githubCommentsPreview(review.id, sel);
    if (!p.review) { out.replaceChildren(h('p', { class: 'muted', text: 'Everything you chose is already posted on this head.' })); return; }
    const go = button('Post review comments', { kind: 'primary' });
    go.addEventListener('click', () => busy(go, async () => {
      const r = await api.postGithubComments(review.id, chosen(), p.preview && p.preview.ref);
      closeModal();
      const n = (r.posted || []).length;
      toast(n ? `Posted ${n} comment${n === 1 ? '' : 's'} to GitHub as a COMMENT review.` : 'Already posted on this head.', 'success');
      if (onDone) onDone();
    }, (e) => {
      // The preview is spent or no longer matches the form: withdraw it so the next step is a fresh preview.
      if (/^preview_/.test((e && e.code) || '')) out.replaceChildren(h('p', { class: 'field-error', text: e.message }));
      toastError(e);
    }));
    out.replaceChildren(
      h('p', { class: 'muted', text: `One review with event COMMENT (never approve or request changes) on ${p.repo} at ${String(p.review.commit_id).slice(0, 7)}:` }),
      h('pre', { class: 'publish-summary', 'data-testid': 'comments-preview', tabindex: '0', text: previewText(p.review) }),
      go);
  }));
  const body = h('div', { class: 'publish-preview' },
    h('p', { class: 'muted', text: 'Choose findings to post as inline comments on the reviewed head. A suggested replacement is your own text for that line. Nothing is posted until you press Post review comments.' }),
    picks.length ? h('ul', { class: 'comment-picks' }, picks.map((p) => p.row)) : h('p', { class: 'muted', text: 'No finding on this review cites a new-side line.' }),
    oldSide.length ? h('p', { class: 'muted small', 'data-testid': 'comments-old-side', text: `${oldSide.length} finding${oldSide.length === 1 ? ' cites' : 's cite'} the old side of the diff (the base version), so ${oldSide.length === 1 ? 'it is' : 'they are'} not offered: inline comments go on new-side lines only.` }) : null,
    prevBtn, out);
  modal({ title: 'Post comments to GitHub', body, actions: [button('Cancel', { kind: 'ghost', onClick: () => closeModal() })], size: 'lg' });
}

// The exact payload, laid out for reading: event and commit, the review body, then each inline comment at path:line.
function previewText(rv) {
  return [`Event: ${rv.event} · commit ${rv.commit_id}`, '', rv.body,
    ...rv.comments.flatMap((c) => ['', `${c.path}:${c.line} (${c.side})`, c.body])].join('\n');
}
