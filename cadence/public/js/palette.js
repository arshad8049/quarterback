// Command palette (Cmd+K / Ctrl+K): an in-page dialog that searches requests and reviews and runs actions.
// Combobox + listbox pattern: focus stays in the input, the active option is announced with aria-activedescendant.
import { h, icon, mount } from './dom.js';

let open = null; // { backdrop, prevFocus, close }

export const isMac = () => /Mac|iPhone|iPad/.test((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '');
export const paletteKeys = () => (isMac() ? '⌘K' : 'Ctrl K');
export function isPaletteOpen() { return !!open; }
export function closePalette() { if (open) open.close(); }

const GROUP_ORDER = ['Actions', 'Go to', 'Requests', 'Reviews', 'Account'];
const norm = (s) => String(s || '').toLowerCase();

// getItems(): sync list of actions. loadRecords(): Promise of request/review items (may reject).
// Item: { group, label, meta, icon, keywords, disabled, title, run }
export function openPalette({ getItems, loadRecords, onError }) {
  if (open) { open.close(); return; }
  const prevFocus = document.activeElement;
  const listId = 'palette-list';
  const input = h('input', {
    class: 'palette-input', type: 'text', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': listId, 'aria-autocomplete': 'list',
    'aria-label': 'Search requests and reviews, or type a command', placeholder: 'Search requests and reviews, or type a command…', autocomplete: 'off', spellcheck: 'false',
  });
  const list = h('ul', { class: 'palette-list', id: listId, role: 'listbox', 'aria-label': 'Results' });
  const status = h('p', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
  const panel = h('div', { class: 'palette', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Command palette' },
    h('div', { class: 'palette-search' }, icon('search', 'palette-search-icon'), input, h('kbd', { class: 'palette-esc', text: 'Esc' })),
    list, status,
    h('div', { class: 'palette-foot', 'aria-hidden': 'true' },
      h('span', {}, h('kbd', { text: '↑' }), h('kbd', { text: '↓' }), ' to move'),
      h('span', {}, h('kbd', { text: '↵' }), ' to open'),
      h('span', {}, h('kbd', { text: 'Esc' }), ' to close')));
  const backdrop = h('div', { class: 'palette-backdrop' }, panel);

  let records = [];
  let loading = true;
  let shown = [];
  let active = -1;

  const matches = (it, words) => {
    const hay = norm(`${it.label} ${it.meta || ''} ${it.group} ${it.keywords || ''}`);
    return words.every((w) => hay.includes(w));
  };
  const compute = () => {
    const q = norm(input.value).trim();
    const words = q.split(/\s+/).filter(Boolean);
    const all = [...getItems(), ...records];
    let items = words.length ? all.filter((it) => matches(it, words)) : all.slice();
    if (!words.length) {
      // Empty query: actions, navigation, then the five newest requests and reviews.
      const req = items.filter((i) => i.group === 'Requests').slice(0, 5);
      const rev = items.filter((i) => i.group === 'Reviews').slice(0, 5);
      items = [...items.filter((i) => i.group !== 'Requests' && i.group !== 'Reviews'), ...req, ...rev];
    }
    items.sort((a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group));
    return items.slice(0, 40);
  };
  const setActive = (i, scroll = true) => {
    active = i;
    list.querySelectorAll('[role="option"]').forEach((el) => {
      const on = Number(el.dataset.i) === i;
      el.setAttribute('aria-selected', String(on));
      el.classList.toggle('is-active', on);
      if (on && scroll) el.scrollIntoView({ block: 'nearest' });
    });
    if (i >= 0) input.setAttribute('aria-activedescendant', `pal-opt-${i}`); else input.removeAttribute('aria-activedescendant');
  };
  const draw = () => {
    shown = compute();
    const out = [];
    let group = null;
    shown.forEach((it, i) => {
      if (it.group !== group) { group = it.group; out.push(h('li', { class: 'palette-group', role: 'presentation', text: group })); }
      out.push(h('li', {
        id: `pal-opt-${i}`, role: 'option', class: ['palette-item', it.disabled && 'is-disabled'], 'data-i': String(i), 'aria-selected': 'false',
        'aria-disabled': it.disabled ? 'true' : null, title: it.title || null,
        onmousedown: (e) => e.preventDefault(),
        onmousemove: () => { if (active !== i) setActive(i, false); },
        onclick: () => run(it),
      },
      h('span', { class: 'palette-item-icon' }, icon(it.icon || 'chevron')),
      h('span', { class: 'palette-item-label', text: it.label }),
      it.meta ? h('span', { class: 'palette-item-meta', text: it.meta }) : null,
      it.kbd ? h('kbd', { class: 'palette-item-kbd', text: it.kbd }) : null));
    });
    if (!shown.length) out.push(h('li', { class: 'palette-empty', role: 'presentation', text: loading ? 'Searching…' : `No results for “${input.value.trim()}”` }));
    mount(list, out);
    setActive(shown.length ? 0 : -1, false);
    status.textContent = shown.length ? `${shown.length} result${shown.length === 1 ? '' : 's'}` : (loading ? '' : 'No results');
  };
  function run(it) {
    if (!it || it.disabled) return;
    close(false);
    it.run();
  }
  function close(refocus = true) {
    if (!open) return;
    document.removeEventListener('keydown', onKey, true);
    backdrop.remove();
    document.body.classList.remove('has-palette');
    open = null;
    if (refocus && prevFocus && prevFocus.isConnected && prevFocus !== document.body) prevFocus.focus();
  }
  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key === 'Tab') { e.preventDefault(); input.focus(); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); if (shown.length) setActive((active + 1) % shown.length); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (shown.length) setActive((active - 1 + shown.length) % shown.length); }
    else if (e.key === 'Home' && shown.length && !input.value) { e.preventDefault(); setActive(0); }
    else if (e.key === 'End' && shown.length && !input.value) { e.preventDefault(); setActive(shown.length - 1); }
    else if (e.key === 'Enter') { e.preventDefault(); run(shown[active]); }
  }

  input.addEventListener('input', draw);
  backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) close(); });
  document.addEventListener('keydown', onKey, true);
  document.body.append(backdrop);
  document.body.classList.add('has-palette');
  open = { backdrop, prevFocus, close };
  draw();
  input.focus();
  Promise.resolve().then(loadRecords).then((r) => { records = r || []; }).catch((e) => { if (onError) onError(e); }).finally(() => {
    loading = false;
    if (open && open.backdrop === backdrop) draw();
  });
}
