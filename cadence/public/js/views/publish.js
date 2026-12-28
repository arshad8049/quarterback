// KAN-150 opt-in "Publish to GitHub": the reviewer sees exactly what will be posted (one neutral check run on the
// reviewed head) and posts only by pressing Publish check. Shown only when the session says github_write.
// Senior 11323: the confirm sends the preview's reference; the server refuses it if what it would post changed since
// (or the preview expired or was already used), and the reviewer opens a fresh preview.
import { h } from '../dom.js';
import { api } from '../api.js';
import { modal, closeModal, button, busy, toast, toastError } from '../ui.js';

export function canPublish(session, review, link) {
  return !!(session && session.github_write && review && !review.fixture && link && link.source !== 'fixture' && !link.fixture);
}

export async function openPublish(review, { onDone } = {}) {
  let p;
  try { p = await api.githubCheckPreview(review.id); } catch (e) { toastError(e); return; }
  const c = p.check;
  const done = p.published;
  const body = h('div', { class: 'publish-preview' },
    done
      ? h('p', { 'data-testid': 'publish-done' }, `Already published on this head (check ${done.id}${done.by ? `, by ${done.by}` : ''}). `,
        done.html_url ? h('a', { href: done.html_url, target: '_blank', rel: 'noopener noreferrer', text: 'View on GitHub ↗' }) : null)
      : h('p', { class: 'muted', text: `Posts one check run to ${p.repo} on head ${String(c.head_sha).slice(0, 7)}. Nothing is posted until you press Publish check.` }),
    h('dl', { class: 'publish-meta' },
      h('dt', { text: 'Check' }), h('dd', { text: c.name }),
      h('dt', { text: 'Conclusion' }), h('dd', { text: 'Neutral (never passes or blocks the pull request)' }),
      h('dt', { text: 'Title' }), h('dd', { 'data-testid': 'publish-title', text: c.output.title })),
    h('pre', { class: 'publish-summary', 'data-testid': 'publish-summary', tabindex: '0', text: c.output.summary }));
  const actions = [button(done ? 'Close' : 'Cancel', { kind: 'ghost', onClick: () => closeModal() })];
  if (!done) {
    const go = button('Publish check', { kind: 'primary' });
    go.addEventListener('click', () => busy(go, async () => {
      await api.publishGithubCheck(review.id, p.preview && p.preview.ref);
      closeModal();
      toast('Published to GitHub as a neutral check.', 'success');
      if (onDone) onDone();
    }, (e) => {
      if (/^preview_/.test(e && e.code || '')) closeModal(); // this preview is spent or out of date: open a fresh one
      toastError(e);
    }));
    actions.push(go);
  }
  modal({ title: 'Publish to GitHub', body, actions, size: 'lg' });
}
