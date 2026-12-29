import { h, icon, clear, nextId } from './dom.js';

// ---------------- toasts (aria-live) ----------------
let toastRegion;
let alertRegion;
export function initToasts() {
  toastRegion = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite', 'aria-relevant': 'additions' });
  alertRegion = h('div', { class: 'toasts toasts-alert', role: 'alert', 'aria-live': 'assertive' });
  document.body.append(toastRegion, alertRegion);
}
export function toast(message, kind = 'info', { timeout } = {}) {
  const region = kind === 'error' ? alertRegion : toastRegion;
  const ic = kind === 'error' ? 'alert' : kind === 'success' ? 'check' : 'info';
  const close = h('button', { class: 'toast-close', type: 'button', 'aria-label': 'Dismiss notification' }, icon('close'));
  const el = h('div', { class: `toast toast-${kind}`, 'data-at': String(Date.now()) }, h('span', { class: 'toast-icon' }, icon(ic)), h('span', { class: 'toast-msg', text: message }), close);
  const remove = () => { el.classList.add('is-leaving'); setTimeout(() => el.remove(), 160); };
  close.addEventListener('click', remove);
  // KAN-153 follow-up 4: "fresh" until the current task ends. A toast raised right before a navigation (e.g. "Review
  // deleted…" then /reviews) reports that navigation and stays; any older one belongs to the page being left.
  el.dataset.fresh = '1';
  setTimeout(() => { delete el.dataset.fresh; }, 0);
  region.append(el);
  while (region.children.length > 3) region.firstElementChild.remove();
  placeToasts();
  setTimeout(remove, timeout || (kind === 'error' ? 7000 : 3800));
  return el;
}
// Toasts sit at the bottom with safe margins. If they would cover a visible action row
// (card or page actions, decision footer, form buttons), the region moves to the top instead.
const ACTION_ROWS = '.pr-actions, .page-actions, .card-actions, .dec-foot, .form-actions, .stale-actions, .empty-actions';
let placeTimer = 0;
function placeToasts() {
  if (!toastRegion) return;
  const run = () => {
    if (!toastRegion.children.length) { toastRegion.classList.remove('toasts-top'); return; }
    toastRegion.classList.remove('toasts-top');
    const t = toastRegion.getBoundingClientRect();
    const covers = [...document.querySelectorAll(ACTION_ROWS)].some((row) => {
      if (row.closest('.toasts')) return false;
      const r = row.getBoundingClientRect();
      if (!r.width || !r.height) return false;
      return r.bottom > t.top && r.top < t.bottom && r.right > t.left && r.left < t.right;
    });
    toastRegion.classList.toggle('toasts-top', covers);
  };
  // Wide review page: keep toasts in the diff column, clear of the sticky criteria panel (QA round 4).
  const panel = document.querySelector('.review-criteria');
  const diffCol = document.querySelector('.review-diff');
  let side = false;
  if (panel && diffCol) {
    const pr = panel.getBoundingClientRect(); const dr = diffCol.getBoundingClientRect();
    side = pr.width > 0 && pr.left >= dr.right - 1;
  }
  toastRegion.classList.toggle('toasts-clear-panel', side);
  alertRegion.classList.toggle('toasts-clear-panel', side);
  run();
  requestAnimationFrame(run);
  clearTimeout(placeTimer);
  placeTimer = setTimeout(run, 250); // again after a re-render settles
}
if (typeof window !== 'undefined') {
  let raf = 0;
  window.addEventListener('scroll', () => { if (!toastRegion || !toastRegion.children.length || raf) return; raf = requestAnimationFrame(() => { raf = 0; placeToasts(); }); }, { passive: true });
}
// Navigation to another page: drop every toast of the page being left (all but those raised in this same task).
export function clearPageToasts() {
  document.querySelectorAll('.toast:not([data-fresh])').forEach((t) => t.remove());
}
// Re-render of the same page: drop toasts shown more than `maxAge` ms ago.
export function clearOldToasts(maxAge = 1000) {
  const now = Date.now();
  document.querySelectorAll('.toast').forEach((t) => { if (now - Number(t.dataset.at || 0) > maxAge) t.remove(); });
}
// Text for an inline (persistent) API error next to the field that caused it.
export const RATE_LIMIT_HELP = "GitHub's public API limit for this server was reached; try again in a few minutes.";
export const ACCOUNT_RATE_LIMIT_HELP = "Your GitHub account's API limit was reached; try again after the reset time.";
export function inlineError(errEl, e, input) {
  const msg = (e && e.message) || String(e);
  errEl.textContent = '';
  errEl.append(document.createTextNode(msg));
  if (e && e.code === 'github_rate_limited') errEl.append(' ', h('span', { class: 'field-error-help', text: /your GitHub account/.test(msg) ? ACCOUNT_RATE_LIMIT_HELP : RATE_LIMIT_HELP }));
  if (input) input.setAttribute('aria-invalid', 'true');
}
export function toastError(e) { toast(e && e.message ? e.message : String(e), 'error'); }

// ---------------- pills / badges ----------------
export function pill(text, kind = 'neutral', attrs = {}) {
  return h('span', { class: `pill pill-${kind}`, ...attrs }, attrs.icon ? icon(attrs.icon) : null, text);
}
export const FIXTURE_TIP = 'Illustrates the finding format; no model was called';
export function fixturePill(title = 'Fixture data — illustrative, not from a real repository') {
  return h('span', { class: 'pill pill-fixture', title }, icon('flask'), 'Fixture');
}
export const RETRO_TEXT = 'Retrospective — written after the change';
export function retroLabel(compact = false) {
  return h('span', { class: ['pill pill-retro', compact && 'pill-sm'], 'data-testid': 'retro-label', title: 'Requirements written after the code existed; not pre-change intent' }, icon('clock'), RETRO_TEXT);
}

// ---------------- buttons ----------------
export function button(label, { kind = 'secondary', icon: ic, onClick, type = 'button', attrs = {}, kbd, size } = {}) {
  return h('button', { class: ['btn', `btn-${kind}`, size && `btn-${size}`], type, onclick: onClick, ...attrs },
    ic ? icon(ic) : null, h('span', { class: 'btn-label', text: label }), kbd ? h('kbd', { class: 'kbd-hint', text: kbd }) : null);
}
export function linkButton(label, href, { kind = 'secondary', icon: ic, kbd, attrs = {}, size } = {}) {
  return h('a', { class: ['btn', `btn-${kind}`, size && `btn-${size}`], href, 'data-link': '', ...attrs },
    ic ? icon(ic) : null, h('span', { class: 'btn-label', text: label }), kbd ? h('kbd', { class: 'kbd-hint', text: kbd }) : null);
}
// Runs an async action with the button in a busy state; errors become toasts.
export async function busy(btn, fn, onError) {
  if (btn.disabled) return undefined;
  btn.disabled = true;
  btn.classList.add('is-busy');
  btn.setAttribute('aria-busy', 'true');
  try { return await fn(); } catch (e) { if (onError) onError(e); else toastError(e); return undefined; } finally {
    if (btn.isConnected) { btn.disabled = false; btn.classList.remove('is-busy'); btn.removeAttribute('aria-busy'); }
  }
}

// ---------------- layout pieces ----------------
export function pageHeader({ title, eyebrow, subtitle, actions, badges, truncate }) {
  return h('header', { class: ['page-header', truncate && 'page-header-truncate'] },
    h('div', { class: 'page-header-main' },
      eyebrow ? h('div', { class: 'eyebrow' }, eyebrow) : null,
      h('div', { class: 'page-title-row' }, h('h1', { class: ['page-title', truncate && 'page-title-truncate'], text: title, title: truncate ? title : null }), badges ? h('div', { class: 'page-badges' }, badges) : null),
      subtitle ? h('p', { class: 'page-subtitle' }, subtitle) : null),
    actions ? h('div', { class: 'page-actions' }, actions) : null);
}
export function card(attrs, ...children) {
  return h('section', { ...attrs, class: ['card', attrs && attrs.class] }, ...children);
}
export function cardHeader(title, { sub, actions, icon: ic, level = 'h2' } = {}) {
  return h('div', { class: 'card-header' },
    h('div', { class: 'card-header-text' },
      h(level, { class: 'card-title' }, ic ? icon(ic) : null, title),
      sub ? h('p', { class: 'card-sub' }, sub) : null),
    actions ? h('div', { class: 'card-actions' }, actions) : null);
}
// Brand assets (KAN-131/147, provisional Crescendo C). The mark is a static image: never animated.
export const BRAND_MARK = '/assets/brand/cadence-mark.svg';
export function brandMark(size = 24, cls = '') {
  return h('img', { class: ['brand-mark', cls], src: BRAND_MARK, alt: '', width: String(size), height: String(size), decoding: 'async' });
}
// Empty states are plain text: a title, one line of context and the next action (KAN-153: no art).
export function emptyState({ title, body, actions, note, attrs = {} }) {
  return h('div', { class: 'empty', ...attrs },
    h('h3', { class: 'empty-title', text: title }),
    body ? h('p', { class: 'empty-body' }, body) : null,
    actions ? h('div', { class: 'empty-actions' }, actions) : null,
    note ? h('p', { class: 'empty-note' }, note) : null);
}
// The skeleton itself is aria-hidden; one visually hidden polite status announces the wait (KAN-153 11315).
// Both are replaced when the view renders, so the status goes away with them.
export function skeleton(kind = 'page') {
  const line = (w) => h('div', { class: `sk sk-line sk-w${w}` });
  const status = h('span', { class: 'sr-only', role: 'status', 'aria-live': 'polite', text: 'Loading…' });
  const frag = document.createDocumentFragment();
  if (kind === 'rows') frag.append(status, h('div', { class: 'sk-rows', 'aria-hidden': 'true' }, h('div', { class: 'sk sk-title' }), [1, 2, 3, 4, 5].map(() => h('div', { class: 'sk-row' }, line(60), line(20)))));
  else frag.append(status, h('div', { class: 'sk-page', 'aria-hidden': 'true' },
    line(20), h('div', { class: 'sk sk-title' }), line(40), line(80), line(60), h('div', { class: 'sk sk-block' })));
  return frag;
}
export function errorState(e, retry, notFoundTitle = 'Not found') {
  const nf = e && e.status === 404;
  return emptyState({
    title: nf ? notFoundTitle : e && e.code === 'repo_access_revoked' ? 'Content unavailable' : 'Something went wrong', // KAN-149 11459 b
    body: nf ? `${e.message ? e.message + ' ' : ''}It may have been removed, or it belongs to another browser's workspace.` : (e && e.message) || String(e),
    actions: retry ? button('Try again', { onClick: retry }) : null,
  });
}
export function kv(rows) {
  return h('dl', { class: 'kv' }, rows.filter(Boolean).map(([k, v]) => h('div', { class: 'kv-row' }, h('dt', { text: k }), h('dd', {}, v))));
}
export function field({ label, id, input, hint, error }) {
  return h('div', { class: 'field' },
    h('label', { class: 'field-label', for: id, text: label }),
    input,
    hint ? h('p', { class: 'field-hint', id: id + '-hint' }, hint) : null,
    error || null);
}
export function callout(kind, title, body, attrs = {}) {
  const ic = { warn: 'alert', info: 'info', danger: 'alert', retro: 'clock', ok: 'check' }[kind] || 'info';
  return h('div', { class: `callout callout-${kind}`, ...attrs }, h('span', { class: 'callout-icon' }, icon(ic)),
    h('div', { class: 'callout-text' }, title ? h('strong', { class: 'callout-title', text: title }) : null, body ? h('div', { class: 'callout-body' }, body) : null));
}

// ---------------- in-page menu (menu button pattern) ----------------
// items: { label, onClick(event, trigger), href, download, icon, danger, title, disabled, extra } or { separator: true }.
let openMenuClose = null;
export function menuButton(label, items, { kind = 'secondary', icon: ic, size, ariaLabel, caret = true, menuLabel, content, triggerClass, testid, up = false, wrapClass, title } = {}) {
  const id = nextId('menu');
  const trigger = h('button', { class: ['btn', `btn-${kind}`, size && `btn-${size}`, 'menu-trigger', triggerClass], type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-controls': id, 'aria-label': ariaLabel || null, 'data-testid': testid || null, title: title || null },
    content || [ic ? icon(ic) : null, h('span', { class: 'btn-label', text: label })], caret ? icon('chevronDown', 'menu-caret') : null);
  const menu = h('div', { class: ['menu', up && 'menu-up'], role: 'menu', id, hidden: true, 'aria-label': menuLabel || ariaLabel || label });
  const wrap = h('span', { class: ['menu-wrap', wrapClass] }, trigger, menu);
  const entries = () => [...menu.querySelectorAll('.menu-item')].filter((x) => !x.disabled);
  const onDoc = (e) => { if (!wrap.contains(e.target)) close(false); };
  function close(refocus = true) {
    if (menu.hidden) return;
    menu.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    document.removeEventListener('mousedown', onDoc, true);
    if (openMenuClose === close) openMenuClose = null;
    if (refocus && trigger.isConnected) trigger.focus();
  }
  function open(focusIdx = 0) {
    if (openMenuClose && openMenuClose !== close) openMenuClose(false);
    menu.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    const r = trigger.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    menu.classList.toggle('menu-end', r.left > vw / 2 || r.left + Math.max(menu.offsetWidth, 220) > vw - 8);
    document.addEventListener('mousedown', onDoc, true);
    openMenuClose = close;
    const list = entries();
    if (list.length) list[(focusIdx + list.length) % list.length].focus();
  }
  for (const it of items.filter(Boolean)) {
    if (it.separator) { menu.append(h('div', { class: 'menu-sep', role: 'separator' })); continue; }
    if (it.header) { menu.append(h('div', { class: 'menu-head', role: 'presentation' }, it.header)); continue; }
    const attrs = { class: ['menu-item', it.danger && 'menu-item-danger'], role: 'menuitem', tabindex: '-1', title: it.title || null, ...(it.attrs || {}) };
    const inner = [it.icon ? icon(it.icon) : null, h('span', { class: 'menu-label', text: it.label }), it.extra || null, it.kbd ? h('kbd', { text: it.kbd }) : null];
    const el = it.href ? h('a', { ...attrs, href: it.href, download: it.download || null }, inner) : h('button', { ...attrs, type: 'button', disabled: it.disabled }, inner);
    el.addEventListener('click', (e) => { close(!it.href); if (it.onClick) it.onClick(e, trigger); });
    menu.append(el);
  }
  trigger.addEventListener('click', () => (menu.hidden ? open(0) : close(false)));
  trigger.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); open(0); } else if (e.key === 'ArrowUp') { e.preventDefault(); open(-1); }
  });
  menu.addEventListener('keydown', (e) => {
    const list = entries(); const i = list.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); list[(i + 1) % list.length].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); list[(i - 1 + list.length) % list.length].focus(); }
    else if (e.key === 'Home') { e.preventDefault(); list[0].focus(); }
    else if (e.key === 'End') { e.preventDefault(); list[list.length - 1].focus(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
    else if (e.key === 'Tab') close(false);
  });
  return wrap;
}

// ---------------- modal ----------------
let openModal = null;
export function modal({ title, body, actions, label, onClose, size }) {
  closeModal();
  const prevFocus = document.activeElement;
  const titleId = 'modal-title';
  const panel = h('div', { class: ['modal', size && `modal-${size}`], role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId, tabindex: '-1' },
    h('div', { class: 'modal-head' }, h('h2', { id: titleId, class: 'modal-title', text: title }),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', onclick: () => closeModal() }, icon('close'))),
    h('div', { class: 'modal-body' }, body),
    actions ? h('div', { class: 'modal-foot' }, actions) : null);
  if (label) panel.setAttribute('aria-label', label);
  const backdrop = h('div', { class: 'modal-backdrop', onmousedown: (e) => { if (e.target === backdrop) closeModal(); } }, panel);
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); closeModal(); return; }
    if (e.key === 'Tab') {
      const f = [...panel.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((x) => !x.disabled && x.offsetParent !== null);
      if (!f.length) return;
      const first = f[0]; const last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  };
  document.addEventListener('keydown', onKey, true);
  document.body.append(backdrop);
  document.body.classList.add('has-modal');
  openModal = { backdrop, onKey, prevFocus, onClose };
  const auto = panel.querySelector('[autofocus], input, textarea, select') || panel.querySelector('.modal-foot .btn-primary, .modal-foot .btn-danger') || panel;
  requestAnimationFrame(() => auto.focus());
  return { panel, close: closeModal };
}
export function closeModal() {
  if (!openModal) return;
  const { backdrop, onKey, prevFocus, onClose } = openModal;
  openModal = null;
  document.removeEventListener('keydown', onKey, true);
  backdrop.remove();
  document.body.classList.remove('has-modal');
  if (prevFocus && prevFocus.isConnected) prevFocus.focus();
  if (onClose) onClose();
}
export function isModalOpen() { return !!openModal; }

export function confirmModal({ title, body, confirmLabel, danger = true, typed, onConfirm }) {
  const confirmBtn = button(confirmLabel, { kind: danger ? 'danger' : 'primary' });
  const parts = [h('div', { class: 'modal-text' }, body)];
  if (typed) {
    const id = 'confirm-typed';
    const input = h('input', { id, class: 'input', type: 'text', autocomplete: 'off', spellcheck: 'false', autofocus: '' });
    confirmBtn.disabled = true;
    input.addEventListener('input', () => { confirmBtn.disabled = input.value.trim() !== typed; });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !confirmBtn.disabled) confirmBtn.click(); });
    parts.push(field({ label: `Type ${typed} to confirm`, id, input }));
  }
  const m = modal({ title, body: parts, actions: [button('Cancel', { kind: 'ghost', onClick: () => closeModal() }), confirmBtn] });
  confirmBtn.addEventListener('click', () => busy(confirmBtn, async () => { await onConfirm(); closeModal(); }));
  return m;
}

export { clear };
