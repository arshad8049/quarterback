// KAN-150 slice 2 opt-in inline review comments: the reviewer picks findings that cite a file:line, may type a
// suggested replacement (their own text; model output is never pre-filled), previews the exact COMMENT review and
// posts only by pressing Post review comments. Shown only when the session says github_write.
import { h, nextId } from '../dom.js';
import { api } from '../api.js';
import { modal, closeModal, button, busy, toast } from '../ui.js';
import { canPublish } from './publish.js';

export const canComment = (session, review, link) => canPublish(session, review, link)
  && (review.findings || []).some((f) => f.file && f.line != null);

export function openComments(review, { onDone } = {}) {
  const done = new Map((review.github_comments || []).filter((c) => c.head_sha === review.head_sha).map((c) => [c.finding_id, c]));
  const picks = (review.findings || []).filter((f) => f.file && f.line != null).map((f) => {
    const where = `${f.file}:${f.line}`;
    const posted = done.get(f.id);
    const box = h('input', { type: 'checkbox', disabled: !!posted, 'aria-label': `Post ${where}` });
    const sid = nextId('sug');
    const sug = h('textarea', { id: sid, rows: '2', class: 'input mono', disabled: !!posted, placeholder: 'Your replacement for this line (optional)' });
    const row = h('li', { class: 'comment-pick', 'data-testid': 'comment-pick', 'data-where': where },
      h('label', { class: 'comment-pick-head' }, box, h('span', { class: 'mono', text: where }), h('span', { class: 'muted', text: f.kind === 'ai' ? 'AI (advisory)' : f.kind === 'rule' ? 'rule hint' : f.kind })),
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
      const r = await api.postGithubComments(review.id, sel);
      closeModal();
      const n = (r.posted || []).length;
      toast(n ? `Posted ${n} comment${n === 1 ? '' : 's'} to GitHub as a COMMENT review.` : 'Already posted on this head.', 'success');
      if (onDone) onDone();
    }));
    out.replaceChildren(
      h('p', { class: 'muted', text: `One review with event COMMENT (never approve or request changes) on ${p.repo} at ${String(p.review.commit_id).slice(0, 7)}:` }),
      h('pre', { class: 'publish-summary', 'data-testid': 'comments-preview', tabindex: '0', text: previewText(p.review) }),
      go);
  }));
  const body = h('div', { class: 'publish-preview' },
    h('p', { class: 'muted', text: 'Choose findings to post as inline comments on the reviewed head. A suggested replacement is your own text for that line. Nothing is posted until you press Post review comments.' }),
    picks.length ? h('ul', { class: 'comment-picks' }, picks.map((p) => p.row)) : h('p', { class: 'muted', text: 'No finding on this review cites a line.' }),
    prevBtn, out);
  modal({ title: 'Post comments to GitHub', body, actions: [button('Cancel', { kind: 'ghost', onClick: () => closeModal() })], size: 'lg' });
}

// The exact payload, laid out for reading: event and commit, the review body, then each inline comment at path:line.
function previewText(rv) {
  return [`Event: ${rv.event} · commit ${rv.commit_id}`, '', rv.body,
    ...rv.comments.flatMap((c) => ['', `${c.path}:${c.line} (${c.side})`, c.body])].join('\n');
}
