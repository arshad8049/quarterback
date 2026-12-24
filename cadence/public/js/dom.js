// Tiny DOM helpers. Text is always set via textContent; no innerHTML with data.

export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs) applyAttrs(el, attrs);
  append(el, children);
  return el;
}

function applyAttrs(el, attrs) {
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = Array.isArray(v) ? v.filter(Boolean).join(' ') : v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked' || k === 'disabled' || k === 'open' || k === 'selected' || k === 'hidden' || k === 'required' || k === 'multiple') el[k] = !!v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
}

export function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false || c === true) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }

export function mount(el, ...children) { clear(el); return append(el, children); }

const SVG_NS = 'http://www.w3.org/2000/svg';
// 16px line icons (stroke). Paths are static strings, never data.
const ICONS = {
  home: ['M3 7.5 8 3l5 4.5V13a1 1 0 0 1-1 1H9.5v-3.5h-3V14H4a1 1 0 0 1-1-1Z'],
  requests: ['M4 2.5h6l2.5 2.5v8.5a.5.5 0 0 1-.5.5H4a.5.5 0 0 1-.5-.5V3a.5.5 0 0 1 .5-.5Z', 'M6 7.5h4.5', 'M6 10h3'],
  reviews: ['M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2Z', 'M5.5 7l1.5 1.5L10.5 5'],
  repo: ['M4.5 2.5h8v9h-8a1.5 1.5 0 0 0 0 3h8', 'M3 13V4a1.5 1.5 0 0 1 1.5-1.5'],
  settings: ['M8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z', 'M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4'],
  plus: ['M8 3v10M3 8h10'],
  import: ['M8 2.5v7.5M5 7l3 3 3-3', 'M3 12v1.5h10V12'],
  search: ['M7 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10Z', 'M10.5 10.5 14 14'],
  sun: ['M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z', 'M8 1v1.5M8 13.5V15M1 8h1.5M13.5 8H15M3 3l1 1M12 12l1 1M3 13l1-1M12 4l1-1'],
  moon: ['M13.5 9.5A5.5 5.5 0 0 1 6.5 2.5a5.5 5.5 0 1 0 7 7Z'],
  menu: ['M2.5 4.5h11M2.5 8h11M2.5 11.5h11'],
  close: ['M4 4l8 8M12 4l-8 8'],
  check: ['M3.5 8.5 6.5 11.5 12.5 4.5'],
  chevron: ['M6 4l4 4-4 4'],
  chevronDown: ['M4 6l4 4 4-4'],
  up: ['M8 12.5v-9M4.5 7 8 3.5 11.5 7'],
  down: ['M8 3.5v9M4.5 9 8 12.5 11.5 9'],
  trash: ['M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.5 9h6l.5-9'],
  link: ['M6.5 9.5l3-3', 'M7 4.5l1.2-1.2a2.5 2.5 0 0 1 3.5 3.5L10.5 8', 'M9 11.5l-1.2 1.2a2.5 2.5 0 0 1-3.5-3.5L5.5 8'],
  pr: ['M4.5 5.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3ZM4.5 13.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3ZM11.5 13.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z', 'M4.5 5.5v5', 'M11.5 10.5V6a1.5 1.5 0 0 0-1.5-1.5H7.5', 'M9 3 7.5 4.5 9 6'],
  lock: ['M4.5 7.5h7v6h-7Z', 'M6 7.5V5.5a2 2 0 0 1 4 0v2'],
  alert: ['M8 2.5 14 13H2Z', 'M8 6.5v3', 'M8 11.2v.3'],
  info: ['M8 14a6 6 0 1 0 0-12 6 6 0 0 0 0 12Z', 'M8 7.5v3.5', 'M8 5v.3'],
  download: ['M8 2.5V10M5 7.5 8 10.5l3-3', 'M3 12.5h10'],
  upload: ['M8 10.5V3M5 5.5 8 2.5l3 3', 'M3 12.5h10'],
  bolt: ['M9 1.5 3.5 9H8l-1 5.5L12.5 7H8Z'],
  cpu: ['M4.5 4.5h7v7h-7Z', 'M6.5 6.5h3v3h-3Z', 'M6 2.5v2M10 2.5v2M6 11.5v2M10 11.5v2M2.5 6h2M2.5 10h2M11.5 6h2M11.5 10h2'],
  rule: ['M3 4h10M3 8h7M3 12h4'],
  user: ['M8 8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z', 'M3 13.5a5 5 0 0 1 10 0'],
  file: ['M4 2.5h5L12 5.5v8H4Z', 'M9 2.5v3h3'],
  sparkle: ['M8 2v3M8 11v3M2 8h3M11 8h3M4 4l1.5 1.5M10.5 10.5 12 12M4 12l1.5-1.5M10.5 5.5 12 4'],
  clock: ['M8 14a6 6 0 1 0 0-12 6 6 0 0 0 0 12Z', 'M8 4.5V8l2.5 1.5'],
  keyboard: ['M2 4.5h12v7H2Z', 'M4.5 7h.5M7 7h.5M9.5 7h.5M12 7h-.5M5 9.5h6'],
  external: ['M9.5 2.5h4v4', 'M13.5 2.5 7.5 8.5', 'M11.5 9.5v4h-9v-9h4'],
  flask: ['M6 2.5h4M6.5 2.5v4L3 13a.7.7 0 0 0 .6 1h8.8a.7.7 0 0 0 .6-1L9.5 6.5v-4'],
  layers: ['M8 2.5 14 6 8 9.5 2 6Z', 'M2 9l6 3.5L14 9'],
  refresh: ['M13 8a5 5 0 1 1-1.5-3.6', 'M13 2.5v3h-3'],
  folder: ['M2.5 4.5a1 1 0 0 1 1-1h3l1.5 1.5h4.5a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1Z'],
  logout: ['M6.5 13.5h-3v-11h3', 'M10 5l3 3-3 3', 'M13 8H6.5'],
  write: ['M10.5 3 13 5.5 6 12.5H3.5V10Z', 'M9 4.5 11.5 7'],
  code: ['M5.5 4.5 2 8l3.5 3.5', 'M10.5 4.5 14 8l-3.5 3.5'],
  copy: ['M5.5 5.5h7v8h-7Z', 'M3.5 10.5v-8h7'],
  handoff: ['M2.5 8h8', 'M8 4.5 11.5 8 8 11.5', 'M13.5 3v10'],
};
// Filled glyphs (brand marks). GitHub mark: Octicons mark-github (MIT), used for "Sign in with GitHub".
const FILLED = {
  github: 'M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8Z',
};

export function icon(name, cls = '') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('class', ('icon ' + cls).trim());
  if (FILLED[name]) {
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', FILLED[name]);
    p.setAttribute('fill', 'currentColor');
    p.setAttribute('fill-rule', 'evenodd');
    svg.append(p);
    return svg;
  }
  for (const d of ICONS[name] || []) {
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    p.setAttribute('stroke', 'currentColor');
    p.setAttribute('stroke-width', '1.4');
    p.setAttribute('stroke-linecap', 'round');
    p.setAttribute('stroke-linejoin', 'round');
    svg.append(p);
  }
  return svg;
}

export function shortSha(s, n = 7) { return s ? String(s).slice(0, n) : '—'; }
export function shortDigest(d) {
  if (!d) return '—';
  const m = /^sha256:([0-9a-f]+)$/.exec(d);
  return m ? 'sha256:' + m[1].slice(0, 12) : String(d).slice(0, 19);
}

export function timeAgo(iso) {
  if (!iso) return '';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '';
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const hr = Math.round(m / 60);
  if (hr < 24) return `${hr}h ago`;
  const d = Math.round(hr / 24);
  if (d < 30) return `${d}d ago`;
  return new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}
export function fullDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}
export function time(iso) {
  return h('time', { datetime: iso || '', title: fullDate(iso) }, timeAgo(iso));
}

let uid = 0;
export function nextId(prefix = 'f') { uid += 1; return `${prefix}-${uid}`; }
