// Quarterback Cadence — buildless SPA entry. History-API routing; same-origin /api/*.
import { h, icon, mount } from './js/dom.js';
import { api, ApiError } from './js/api.js';
import { initToasts, toastError, clearOldToasts, skeleton, errorState, modal, closeModal, isModalOpen, emptyState, linkButton } from './js/ui.js';
import { state } from './js/state.js';
import { overviewView } from './js/views/overview.js';
import { requestsListView, requestEditorView, requestDetailView } from './js/views/requests.js';
import { reviewsListView, reviewView } from './js/views/reviews.js';
import { reposView } from './js/views/repos.js';
import { settingsView } from './js/views/settings.js';
import { importView } from './js/views/import.js';
import { inboxView, COMING_SOON } from './js/views/inbox.js';

const APP = 'Quarterback Cadence';

const ROUTES = [
  { re: /^\/$/, view: overviewView, nav: 'overview' },
  { re: /^\/requests$/, view: requestsListView, nav: 'requests' },
  { re: /^\/requests\/new$/, view: requestEditorView, nav: 'requests' },
  { re: /^\/requests\/(req_[a-z0-9]+)\/edit$/, view: requestEditorView, nav: 'requests', keys: ['id'], noun: 'Request' },
  { re: /^\/requests\/([^/]+)$/, view: requestDetailView, nav: 'requests', keys: ['id'], noun: 'Request' },
  { re: /^\/reviews$/, view: reviewsListView, nav: 'reviews' },
  { re: /^\/reviews\/([^/]+)$/, view: reviewView, nav: 'reviews', keys: ['id'], wide: true, noun: 'Review' },
  { re: /^\/inbox$/, view: inboxView, nav: 'inbox' },
  { re: /^\/repositories$/, view: reposView, nav: 'repositories' },
  { re: /^\/settings$/, view: settingsView, nav: 'settings' },
  { re: /^\/import$/, view: importView, nav: 'requests' },
];

const NAV = [
  ['overview', 'Overview', '/', 'home', 'G O'],
  ['requests', 'Requests', '/requests', 'requests', 'G R'],
  ['reviews', 'Reviews', '/reviews', 'reviews', 'G V'],
  ['inbox', 'Inbox', '/inbox', 'pr', 'G I'],
  ['repositories', 'Repositories', '/repositories', 'repo', 'G P'],
  ['settings', 'Settings', '/settings', 'settings', 'G S'],
];

let els = {};
let renderToken = 0;

// ---------------------------------------------------------------- theme
function currentTheme() { return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'; }
export function setTheme(t) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('cadence.theme', t); } catch { /* ignore */ }
  syncThemeButtons();
}
function toggleTheme() { setTheme(currentTheme() === 'dark' ? 'light' : 'dark'); }
function syncThemeButtons() {
  document.querySelectorAll('[data-theme-toggle]').forEach((b) => {
    const next = currentTheme() === 'dark' ? 'light' : 'dark';
    b.setAttribute('aria-label', `Switch to ${next} theme`);
    b.title = `Switch to ${next} theme (T)`;
    mount(b, icon(currentTheme() === 'dark' ? 'sun' : 'moon'));
  });
}
state.setTheme = setTheme;
state.currentTheme = currentTheme;

// ---------------------------------------------------------------- navigation
export function navigate(path, { replace = false } = {}) {
  if (path === location.pathname + location.search) { render(); return; }
  if (replace) history.replaceState(null, '', path); else history.pushState(null, '', path);
  render();
}
state.navigate = navigate;

function onDocClick(e) {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = e.target.closest('a[href]');
  if (!a || a.target || a.hasAttribute('download')) return;
  const url = new URL(a.href, location.href);
  if (url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/assets/') || url.pathname.startsWith('/auth/')) return;
  e.preventDefault();
  closeDrawer();
  navigate(url.pathname + url.search);
}

function match(pathname) {
  const p = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  for (const r of ROUTES) {
    const m = r.re.exec(p);
    if (m) {
      const params = {};
      (r.keys || []).forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
      return { route: r, params };
    }
  }
  return null;
}

function notFoundView(ctx) {
  ctx.setTitle('Page not found');
  return h('div', { class: 'page page-narrow' },
    h('h1', { class: 'sr-only', text: 'Page not found' }),
    emptyState({ icon: 'search', title: 'Page not found', body: `Nothing lives at ${location.pathname}.`, actions: linkButton('Go to Overview', '/', { kind: 'primary' }) }));
}

async function render() {
  const token = ++renderToken;
  if (!state.firstRender) clearOldToasts(1000);
  const main = els.main;
  const m = match(location.pathname);
  const view = m ? m.route.view : notFoundView;
  const navKey = m ? m.route.nav : null;
  NAV.forEach(([key]) => {
    const a = els.navLinks[key];
    if (key === navKey) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  els.shell.classList.toggle('is-wide', !!(m && m.route.wide));
  main.dataset.ready = 'false';
  main.setAttribute('aria-busy', 'true');
  const skelTimer = setTimeout(() => { if (token === renderToken) mount(main, skeleton(view === requestsListView || view === reviewsListView ? 'rows' : 'page')); }, 80);
  const query = Object.fromEntries(new URLSearchParams(location.search));
  const ctx = {
    params: m ? m.params : {}, query, navigate,
    setTitle: (t) => { if (token === renderToken) document.title = t ? `${t} · ${APP}` : APP; },
    isCurrent: () => token === renderToken,
    rerender: () => { if (token === renderToken) render(); },
  };
  let out;
  try {
    out = await view(ctx);
  } catch (e) {
    if (!(e instanceof ApiError)) console.warn(e);
    const nfTitle = `${(m && m.route.noun) || 'Page'} not found`;
    const is404 = e && e.status === 404;
    out = h('div', { class: 'page page-narrow' }, h('h1', { class: 'sr-only', text: is404 ? nfTitle : 'Error' }), errorState(e, is404 ? null : () => render(), nfTitle),
      is404 && m && m.route.noun ? h('div', { class: 'empty-actions' }, linkButton(`All ${m.route.noun.toLowerCase()}s`, m.route.noun === 'Review' ? '/reviews' : '/requests', { kind: 'secondary' })) : null);
    ctx.setTitle(is404 ? nfTitle : 'Error');
  }
  clearTimeout(skelTimer);
  if (token !== renderToken) return;
  mount(main, out);
  main.dataset.ready = 'true';
  main.removeAttribute('aria-busy');
  if (!state.firstRender) {
    window.scrollTo(0, 0);
    if (document.activeElement === document.body || !document.activeElement || !main.contains(document.activeElement)) main.focus({ preventScroll: true });
  }
  state.firstRender = false;
}
state.render = render;

// ---------------------------------------------------------------- drawer (mobile)
function openDrawer() {
  els.shell.classList.add('drawer-open');
  els.menuBtn.setAttribute('aria-expanded', 'true');
  const first = els.sidebar.querySelector('a, button');
  if (first) first.focus();
}
function closeDrawer() {
  if (!els.shell || !els.shell.classList.contains('drawer-open')) return;
  els.shell.classList.remove('drawer-open');
  els.menuBtn.setAttribute('aria-expanded', 'false');
}

// ---------------------------------------------------------------- search
let searchCache = null;
async function loadSearch() {
  if (searchCache && Date.now() - searchCache.at < 10000) return searchCache.items;
  const [rq, rv] = await Promise.all([api.requests(), api.reviews()]);
  const items = [
    ...(rq.requests || []).map((r) => ({ kind: 'Request', title: r.title, href: `/requests/${r.id}`, meta: r.mode === 'retrospective' ? 'Retrospective' : 'Pre-coding' })),
    ...(rv.reviews || []).map((v) => ({ kind: 'Review', title: v.request_title || v.id, href: `/reviews/${v.id}`, meta: `v${v.version}${v.stale ? ' · stale' : ''}` })),
  ];
  searchCache = { at: Date.now(), items };
  return items;
}
state.invalidateSearch = () => { searchCache = null; };

function buildSearch() {
  const input = h('input', { type: 'search', class: 'search-input', id: 'global-search', placeholder: 'Search requests and reviews', 'aria-label': 'Search requests and reviews', autocomplete: 'off', role: 'combobox', 'aria-expanded': 'false', 'aria-controls': 'search-results', 'aria-autocomplete': 'list' });
  const list = h('ul', { class: 'search-results', id: 'search-results', role: 'listbox', hidden: true });
  let results = []; let active = -1;
  const draw = () => {
    mount(list, results.length ? results.map((r, i) => h('li', { role: 'option', id: `sr-${i}`, 'aria-selected': String(i === active), class: ['search-item', i === active && 'is-active'], onmousedown: (e) => { e.preventDefault(); go(r); } },
      h('span', { class: 'search-kind', text: r.kind }), h('span', { class: 'search-title', text: r.title }), h('span', { class: 'search-meta', text: r.meta })))
      : h('li', { class: 'search-empty', text: input.value.trim() ? 'No matches' : 'Type to search' }));
    if (active >= 0) input.setAttribute('aria-activedescendant', `sr-${active}`); else input.removeAttribute('aria-activedescendant');
  };
  const show = (on) => { list.hidden = !on; input.setAttribute('aria-expanded', String(on)); };
  const go = (r) => { show(false); input.value = ''; input.blur(); navigate(r.href); };
  const update = async () => {
    const q = input.value.trim().toLowerCase();
    let items = [];
    try { items = await loadSearch(); } catch (e) { toastError(e); return; }
    results = (q ? items.filter((i) => i.title.toLowerCase().includes(q)) : items).slice(0, 8);
    active = results.length ? 0 : -1;
    draw(); show(true);
  };
  input.addEventListener('focus', update);
  input.addEventListener('input', update);
  input.addEventListener('blur', () => setTimeout(() => show(false), 100));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(results.length - 1, active + 1); draw(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(0, active - 1); draw(); }
    else if (e.key === 'Enter' && results[active]) { e.preventDefault(); go(results[active]); }
    else if (e.key === 'Escape') { show(false); input.blur(); }
  });
  return h('div', { class: 'search' }, icon('search', 'search-icon'), input, h('kbd', { class: 'search-kbd', text: '/' }), list);
}

// ---------------------------------------------------------------- shortcuts
const SHORTCUTS = [
  ['C', 'New request'], ['I', 'Import a PR'], ['/', 'Search'], ['G then O', 'Go to Overview'], ['G then R', 'Go to Requests'],
  ['G then V', 'Go to Reviews'], ['G then I', 'Go to Inbox'], ['G then P', 'Go to Repositories'], ['G then S', 'Go to Settings'], ['T', 'Toggle theme'], ['?', 'Show this help'], ['Esc', 'Close dialogs and menus'],
];
function showHelp() {
  modal({
    title: 'Keyboard shortcuts', size: 'sm',
    body: h('dl', { class: 'shortcut-list' }, SHORTCUTS.map(([k, d]) => h('div', { class: 'shortcut-row' }, h('dt', {}, k.split(' then ').map((p, i) => [i ? h('span', { class: 'then', text: 'then' }) : null, h('kbd', { text: p })])), h('dd', { text: d })))),
  });
}
let gPending = 0;
function onKey(e) {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'Escape') { closeDrawer(); return; }
  const t = e.target;
  if (isModalOpen() || (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)))) return;
  const k = e.key;
  if (Date.now() - gPending < 1200) {
    const dest = { o: '/', r: '/requests', v: '/reviews', i: '/inbox', p: '/repositories', s: '/settings' }[k.toLowerCase()];
    gPending = 0;
    if (dest) { e.preventDefault(); navigate(dest); return; }
  }
  if (k === 'g' || k === 'G') { gPending = Date.now(); return; }
  if (k === 'c' || k === 'C') { e.preventDefault(); navigate('/requests/new'); }
  else if (k === 'i' || k === 'I') { e.preventDefault(); navigate('/import'); }
  else if (k === '/') { e.preventDefault(); const s = document.getElementById('global-search'); if (s && s.offsetParent) s.focus(); else navigate('/requests'); }
  else if (k === '?') { e.preventDefault(); showHelp(); }
  else if (k === 't' || k === 'T') { toggleTheme(); }
}

// ---------------------------------------------------------------- GitHub sign-in (KAN-135)
const AUTH_ERRORS = {
  bad_state: 'The sign-in link expired or was not started in this browser. Try signing in again.',
  access_denied: 'GitHub sign-in was cancelled.',
  sign_in_failed: 'GitHub sign-in failed. Try again.',
  github_unreachable: 'Could not reach GitHub. Try again shortly.',
  github_error: 'GitHub reported an error during sign-in. Try again.',
};
function applySession(s) {
  const auth = (s && s.auth) || { github: 'off', signed_in: false };
  // Senior ruling E: a guest workspace is a disposable demo on sample data.
  const ws = (s && s.workspace) || {};
  els.demoPill.hidden = !(ws.demo || (!auth.signed_in && ws.kind !== 'github'));
  els.demoPill.title = ws.label || 'Demo workspace — sample data, deleted after 24 hours of inactivity';
  const slot = els.authSlot;
  if (auth.signed_in && s.user) {
    const login = s.user.login || s.user.name || 'GitHub user';
    els.sidebar.querySelector('.ws-name').textContent = login;
    els.sidebar.querySelector('.ws-sub').textContent = 'GitHub account';
    els.sidebar.querySelector('.ws-avatar').textContent = login.slice(0, 1).toUpperCase();
    document.querySelectorAll('[data-user-name]').forEach((n) => { n.textContent = login; });
    const out = h('button', { class: 'btn btn-ghost btn-block btn-sm', type: 'button', 'data-testid': 'signout' }, icon('user'), h('span', { class: 'btn-label', text: 'Sign out' }));
    out.addEventListener('click', async () => { out.disabled = true; try { await api.logout(); location.assign('/'); } catch (e) { out.disabled = false; toastError(e); } });
    mount(slot, out);
  } else if (auth.github === 'on' && auth.login_url) {
    mount(slot, h('a', { class: 'btn btn-secondary btn-block', href: auth.login_url, 'data-testid': 'signin' }, icon('user'), h('span', { class: 'btn-label', text: 'Sign in with GitHub' })));
  } else {
    mount(slot, h('button', { class: 'btn btn-ghost btn-block btn-sm', type: 'button', disabled: true, 'aria-disabled': 'true', 'data-testid': 'signin', title: 'GitHub sign-in is not switched on in this environment yet. This workspace stays private to this browser.' },
      icon('lock'), h('span', { class: 'btn-label', text: COMING_SOON })));
  }
  const q = new URLSearchParams(location.search);
  const err = q.get('auth_error');
  if (err) {
    toastError(new Error(AUTH_ERRORS[err] || AUTH_ERRORS.sign_in_failed));
    q.delete('auth_error');
    history.replaceState(null, '', location.pathname + (q.toString() ? `?${q}` : ''));
  }
}

// ---------------------------------------------------------------- shell
function buildShell() {
  const navLinks = {};
  const nav = h('nav', { class: 'nav', 'aria-label': 'Main' },
    h('ul', { class: 'nav-list' }, NAV.map(([key, label, href, ic, keys]) => {
      const a = h('a', { class: 'nav-link', href, 'data-link': '' }, icon(ic), h('span', { class: 'nav-label', text: label }), h('span', { class: 'nav-keys', 'aria-hidden': 'true', text: keys }));
      navLinks[key] = a;
      return h('li', {}, a);
    })));
  const themeBtn = () => h('button', { class: 'icon-btn', type: 'button', 'data-theme-toggle': '', onclick: toggleTheme });
  const sidebar = h('aside', { class: 'sidebar', id: 'sidebar' },
    h('div', { class: 'ws-switcher-wrap' },
      h('button', { class: 'ws-switcher', type: 'button', 'aria-haspopup': 'false', title: 'Workspaces arrive with GitHub sign-in (KAN-135)', 'aria-describedby': 'ws-hint' },
        h('span', { class: 'ws-avatar', 'aria-hidden': 'true', text: 'G' }),
        h('span', { class: 'ws-text' }, h('span', { class: 'ws-name', text: 'Guest workspace' }), h('span', { class: 'ws-sub', id: 'ws-hint', text: 'Private to this browser' })),
        icon('chevronDown', 'ws-chev')),
      h('button', { class: 'icon-btn drawer-close', type: 'button', 'aria-label': 'Close menu', onclick: () => { closeDrawer(); els.menuBtn.focus(); } }, icon('close'))),
    h('div', { class: 'sidebar-section' }, nav),
    h('div', { class: 'sidebar-section sidebar-cta' },
      linkButton('New request', '/requests/new', { kind: 'primary', icon: 'plus', attrs: { class: 'btn btn-primary btn-block', title: 'Write down what the change must do — before any code exists' } }),
      linkButton('Import a PR', '/import', { kind: 'ghost', icon: 'import', attrs: { class: 'btn btn-ghost btn-block' } })),
    h('div', { class: 'sidebar-auth', 'data-auth-slot': '' }),
    h('div', { class: 'sidebar-foot' },
      h('div', { class: 'user-chip' }, h('span', { class: 'user-avatar', 'aria-hidden': 'true' }, icon('user')), h('span', { class: 'user-name', 'data-user-name': '', text: 'Guest (staging)' })),
      h('div', { class: 'sidebar-foot-actions' },
        h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Keyboard shortcuts', title: 'Keyboard shortcuts (?)', onclick: showHelp }, icon('keyboard')),
        themeBtn())));
  const menuBtn = h('button', { class: 'icon-btn menu-btn', type: 'button', 'aria-label': 'Open menu', 'aria-controls': 'sidebar', 'aria-expanded': 'false', onclick: openDrawer }, icon('menu'));
  const envBadge = h('span', { class: 'env-badge', 'data-testid': 'env-badge', hidden: true });
  const demoPill = h('span', { class: 'demo-pill', 'data-testid': 'demo-pill', hidden: true }, icon('flask'), h('span', { text: 'Demo workspace' }));
  const topbar = h('header', { class: 'topbar' },
    menuBtn,
    h('a', { class: 'wordmark', href: '/', 'data-link': '', 'data-testid': 'wordmark', 'aria-label': 'Quarterback Cadence home' },
      h('img', { class: 'wordmark-logo', src: '/assets/logo-mark.svg', alt: '', width: '28', height: '14' }),
      h('span', { class: 'wordmark-text' }, h('span', { class: 'wm-qb', text: 'Quarterback' }), ' ', h('span', { class: 'wm-cad', text: 'Cadence' }))),
    envBadge,
    demoPill,
    h('div', { class: 'topbar-search' }, buildSearch()),
    h('div', { class: 'topbar-actions' },
      themeBtn(),
      linkButton('Import a PR', '/import', { kind: 'secondary', icon: 'import', attrs: { class: 'btn btn-secondary topbar-import' } }),
      linkButton('New request', '/requests/new', { kind: 'primary', icon: 'plus', kbd: 'C', attrs: { class: 'btn btn-primary btn-command topbar-start', title: 'Write down what the change must do — before any code exists (C)' } })));
  const main = h('main', { id: 'main', class: 'main', tabindex: '-1', 'data-ready': 'false' });
  const scrim = h('div', { class: 'drawer-scrim', onclick: closeDrawer, 'aria-hidden': 'true' });
  const shell = h('div', { class: 'shell' }, sidebar, scrim, h('div', { class: 'main-col' }, topbar, main));
  const app = document.getElementById('app');
  mount(app, shell);
  app.classList.remove('boot');
  app.removeAttribute('aria-busy');
  els = { shell, sidebar, main, navLinks, menuBtn, envBadge, demoPill, authSlot: sidebar.querySelector('[data-auth-slot]') };
  syncThemeButtons();
}

async function boot() {
  initToasts();
  buildShell();
  document.addEventListener('click', onDocClick);
  document.addEventListener('keydown', onKey);
  window.addEventListener('popstate', () => { closeModal(); render(); });
  // Session first: it sets the workspace cookie that every later call relies on.
  try {
    state.session = await api.session();
    document.querySelectorAll('[data-user-name]').forEach((n) => { n.textContent = (state.session.user && state.session.user.name) || 'Guest'; });
  } catch (e) { toastError(e); }
  applySession(state.session);
  api.health().then((hl) => {
    state.health = hl;
    if (hl && hl.env !== 'production') {
      els.envBadge.hidden = false;
      els.envBadge.textContent = 'Staging';
      els.envBadge.title = `Environment: ${hl.env} · revision ${hl.revision || 'unknown'}. Data here may be reset.`;
    }
  }).catch(() => {
    els.envBadge.hidden = false; els.envBadge.textContent = 'Staging'; els.envBadge.title = 'Health check failed';
  });
  state.firstRender = true;
  await render();
}

boot();
