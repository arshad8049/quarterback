// KAN-137 ruling G: "Hand off to your agent" button + in-page preview modal.
// The text is built locally by ../handoff.js from the selected finding and data already on the page: opening the
// preview and copying make no request, call no model, write nothing and never paste anywhere. Copy uses
// navigator.clipboard.writeText inside the click; when the browser refuses, the preview is selected for a manual copy.
// Copying never resolves a finding: the next push and a Re-review do.
import { h, icon } from '../dom.js';
import { button, modal, closeModal, pill, callout, toast } from '../ui.js';
import {
  buildHandoff, handoffApplies, isHandoffStale, handoffStaleReason, HANDOFF_LABEL, HANDOFF_ADVISORY, HANDOFF_REMINDER, HANDOFF_COPY_BLOCKED, HANDOFF_AFTER_COPY,
} from '../handoff.js';

const MISSING_LABEL = {
  pr: 'pull request', head: 'reviewed head', approved_version: 'approved version', digest: 'version digest',
  criterion: 'not mapped to an approved criterion', location: 'file location', line: 'line number', cited_line: 'cited line', evidence: 'finding text',
};

// page: {review, request, link, version, critById, diffText}. Returns a factory finding -> button (or a disabled one with the reason).
export function handoffFactory(page) {
  const stale = isHandoffStale(page.review, page.link);
  const why = stale ? handoffStaleReason(page.review, page.link, page.request) : null; // KAN-131 11192 #3
  return (finding) => {
    if (!handoffApplies(finding)) return null; // senior 11227 #1: e.g. cannot-tell, from any caller
    const btn = button(HANDOFF_LABEL, { kind: 'ghost', size: 'sm', icon: 'handoff', attrs: { class: 'btn btn-ghost btn-sm handoff-btn', 'data-testid': 'handoff-button' } });
    if (stale) {
      btn.disabled = true;
      btn.title = why;
      return h('span', { class: 'handoff-wrap is-stale', title: why }, btn, h('span', { class: 'handoff-stale small muted', text: why }));
    }
    btn.title = 'Preview a plain-text brief for your coding agent (generated in your browser)';
    btn.addEventListener('click', () => openHandoff(page, finding));
    return h('span', { class: 'handoff-wrap' }, btn);
  };
}

export function openHandoff(page, finding) {
  const criterion = finding.criterion_id ? page.critById.get(finding.criterion_id) || null : null;
  const out = buildHandoff({ review: page.review, request: page.request, link: page.link, finding, criterion, version: page.version, diffText: page.diffText });
  if (out.refused) { toast(out.reason, 'info'); return null; }
  if (out.stale || !out.text) return null;
  const taId = 'handoff-text';
  const ta = h('textarea', {
    id: taId, class: 'input textarea handoff-text', readonly: '', rows: '14', spellcheck: 'false', autocomplete: 'off',
    'data-testid': 'handoff-text', 'aria-describedby': 'handoff-reminder',
  });
  ta.value = out.text;
  const status = h('div', { class: 'handoff-status', role: 'status', 'aria-live': 'polite', 'data-testid': 'handoff-status' });
  const setStatus = (ok) => {
    status.replaceChildren(
      h('p', { class: ['handoff-status-main', ok ? 'is-ok' : 'is-blocked'] }, icon(ok ? 'check' : 'alert'), h('span', { text: ok ? 'Copied to your clipboard. Paste it into your agent yourself.' : HANDOFF_COPY_BLOCKED })),
      h('p', { class: 'handoff-status-note small muted', text: HANDOFF_AFTER_COPY }));
  };
  const selectAll = () => { ta.focus(); ta.select(); ta.setSelectionRange(0, ta.value.length); };
  const copyBtn = button('Copy', { kind: 'primary', icon: 'copy', attrs: { 'data-testid': 'handoff-copy' } });
  copyBtn.addEventListener('click', () => {
    let p = null;
    try {
      const cb = navigator.clipboard;
      if (cb && typeof cb.writeText === 'function') p = cb.writeText(ta.value);
    } catch { p = null; }
    if (!p || typeof p.then !== 'function') { setStatus(false); selectAll(); return; }
    p.then(() => setStatus(true), () => { setStatus(false); selectAll(); });
  });
  const missing = out.missing.length ? callout('warn', 'Missing context', h('span', {},
    'Marked MISSING in the text: ', out.missing.map((k) => MISSING_LABEL[k] || k).join(', '), '.'), { 'data-testid': 'handoff-missing', class: 'callout callout-warn handoff-missing' }) : null;
  const body = h('div', { class: 'handoff' },
    h('div', { class: 'handoff-advisory', 'data-testid': 'handoff-advisory' },
      pill('Advisory', 'neutral', { class: 'pill pill-neutral pill-sm ai-advisory' }),
      h('span', { class: 'small muted', text: 'The finding may be wrong; your agent should verify it first.' })),
    h('p', { class: 'handoff-reminder', id: 'handoff-reminder' }, icon('info'), h('span', {}, h('strong', { text: HANDOFF_REMINDER }), ' ',
      h('span', { class: 'muted', text: 'Made in your browser from this finding; nothing is sent until you paste it.' }))),
    missing,
    h('div', { class: 'handoff-field' },
      h('label', { class: 'field-label field-label-sm', for: taId }, 'Hand-off text', h('span', { class: 'req-hint', text: ' read-only · select to copy by hand' })),
      ta),
    status);
  const m = modal({
    title: HANDOFF_LABEL, size: 'lg', body,
    actions: [button('Close', { kind: 'ghost', onClick: () => closeModal() }), copyBtn],
  });
  m.panel.classList.add('handoff-modal');
  // Start at the top of the text, without a selection, so the reader sees the task first.
  requestAnimationFrame(() => { ta.scrollTop = 0; ta.setSelectionRange(0, 0); });
  return m;
}
