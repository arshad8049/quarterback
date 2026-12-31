// Quarterback Cadence — buildless SPA entry. History-API routing; same-origin /api/*.
import { h, icon, mount } from './js/dom.js';
import { api, ApiError, setUnavailableHook, takePartial, resetPartial } from './js/api.js';
import { initToasts, toast, toastError, clearOldToasts, clearPageToasts, skeleton, errorState, modal, closeModal, isModalOpen, emptyState, linkButton, menuButton, brandMark } from './js/ui.js';
import { openPalette, closePalette, paletteKeys } from './js/palette.js';
import { state } from './js/state.js';
import { overviewView } from './js/views/overview.js';
import { requestsListView, requestEditorView, requestDetailView } from './js/views/requests.js';
import { reviewsListView, reviewView } from './js/views/reviews.js';
import { reposView } from './js/views/repos.js';
import { settingsView } from './js/views/settings.js';
import { importView } from './js/views/import.js';
import { inboxView, COMING_SOON } from './js/views/inbox.js';
import { insightsView } from './js/views/insights.js';
import { loginScreen } from './js/views/login.js';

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
  { re: /^\/insights$/, view: insightsView, nav: 'insights' },
  { re: /^\/repositories$/, view: reposView, nav: 'repositories' },
  { re: /^\/settings$/, view: settingsView, nav: 'settings' },
  { re: /^\/import$/, view: importView, nav: 'requests' },
  { re: /^\/login$/, view: overviewView, nav: 'overview' }, // KAN-153 Login V2: the login sits over Overview
];

const NAV = [
  ['overview', 'Overview', '/', 'home', 'G O'],
  ['requests', 'Requests', '/requests', 'requests', 'G R'],
  ['reviews', 'Reviews', '/reviews', 'reviews', 'G V'],
  ['inbox', 'Inbox', '/inbox', 'pr', 'G I'],
  ['insights', 'Insights', '/insights', 'layers', 'G N'],
  ['repositories', 'Repositories', '/repositories', 'repo', 'G P'],
  ['settings', 'Settings', '/settings', 'settings', 'G S'],
];

let els = {};
let renderToken = 0;
let lastRenderedPath = null;

// ---------------------------------------------------------------- theme
function currentTheme() { return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'; }
export function setTheme(t) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('cadence.theme', t); } catch { /* ignore */ }
  syncThemeButtons();
}
function toggleTheme() { setTheme(currentTheme() === 'dark' ? 'light' : 'dark'); }
// KAN-153: one theme control, the item in the account menu ([data-theme-toggle]); T toggles too.
function syncThemeButtons() {
  const next = currentTheme() === 'dark' ? 'light' : 'dark';
  document.querySelectorAll('[data-theme-toggle]').forEach((b) => {
    const l = b.querySelector('.menu-label');
    if (l) l.textContent = `Switch to ${next} theme`;
    const ic = b.querySelector('svg.icon');
    if (ic) ic.replaceWith(icon(next === 'dark' ? 'moon' : 'sun'));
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
  const raw = a.getAttribute('href') || '';
  if (raw.startsWith('#')) { // in-page anchor (skip link): move focus, keep the route
    const t = document.getElementById(raw.slice(1));
    if (t) { e.preventDefault(); t.focus(); }
    return;
  }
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
    h('h1', { class: 'page-title', text: 'Page not found' }),
    emptyState({ title: `Nothing at ${location.pathname}`, body: 'The link may be out of date. Search for the request or review instead.', actions: [linkButton('Go to Overview', '/', { kind: 'secondary' }), button2('Search', () => openCommandPalette())] }));
}
function button2(label, onClick) {
  return h('button', { class: 'btn btn-secondary', type: 'button', onclick: onClick }, icon('search'), h('span', { class: 'btn-label', text: label }), h('kbd', { class: 'kbd-hint', text: paletteKeys() }));
}

// KAN-146 11607 ruling 4: one generic notice when the page was answered without content Cadence couldn't verify with
// GitHub just now. It names nothing and counts nothing, and an empty list under it never reads as "nothing here".
const PARTIAL_TEXT = "Some results can't be shown right now because Cadence couldn't confirm with GitHub that their repositories are still public. This list may be incomplete.";
function withPartialNotice(out) {
  state.invalidateSearch && state.invalidateSearch();
  const notice = h('div', { class: 'callout callout-warn partial-notice', role: 'status', 'data-partial-notice': '' },
    h('span', { class: 'callout-icon' }, icon('alert')),
    h('div', { class: 'callout-text' },
      h('strong', { class: 'callout-title', text: 'Some results are hidden for now' }),
      h('div', { class: 'callout-body' }, PARTIAL_TEXT)),
    h('button', { class: 'btn btn-secondary btn-sm partial-retry', type: 'button', onclick: () => render() }, h('span', { class: 'btn-label', text: 'Try again' })));
  if (out && out.querySelectorAll) {
    for (const e of out.querySelectorAll('.empty')) {
      const title = e.querySelector('.empty-title');
      if (title) title.textContent = 'Nothing to show right now';
      const body = e.querySelector('.empty-body');
      if (body) body.textContent = 'Some results may be hidden until Cadence can check them with GitHub. Try again shortly.';
    }
  }
  if (out && typeof out.prepend === 'function') { out.prepend(notice); return out; }
  return h('div', {}, notice, out);
}

async function render() {
  const token = ++renderToken;
  const focusAtStart = document.activeElement;
  state.pageKeys = null; // a view may register page shortcuts (review: J/K, [ ])
  // KAN-153 follow-up 4: toasts never carry onto another page ("Linked #1 to v1." then Start review), only re-renders keep recent ones.
  if (!state.firstRender) { if (location.pathname !== lastRenderedPath) clearPageToasts(); else clearOldToasts(1000); }
  lastRenderedPath = location.pathname;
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
  const skelTimer = setTimeout(() => { if (token === renderToken) mount(main, skeleton(view === requestsListView || view === reviewsListView || view === inboxView ? 'rows' : 'page')); }, 80);
  const query = Object.fromEntries(new URLSearchParams(location.search));
  const ctx = {
    params: m ? m.params : {}, query, navigate,
    setTitle: (t) => { if (token === renderToken) document.title = t ? `${t} · ${APP}` : APP; },
    isCurrent: () => token === renderToken,
    rerender: () => { if (token === renderToken) render(); },
  };
  let out;
  resetPartial();
  try {
    out = await view(ctx);
  } catch (e) {
    if (!(e instanceof ApiError)) console.warn(e);
    const nfTitle = `${(m && m.route.noun) || 'Page'} not found`;
    const is404 = e && e.status === 404;
    const held = e && e.code === 'repo_access_revoked'; // KAN-149 11459 b: generic placeholder, nothing to retry
    out = h('div', { class: 'page page-narrow' }, h('h1', { class: 'page-title', text: is404 ? nfTitle : held ? 'Unavailable' : 'Error' }), errorState(e, is404 || held ? null : () => render(), nfTitle),
      is404 && m && m.route.noun ? h('div', { class: 'empty-actions' }, linkButton(`All ${m.route.noun.toLowerCase()}s`, m.route.noun === 'Review' ? '/reviews' : '/requests', { kind: 'secondary' })) : null);
    ctx.setTitle(is404 ? nfTitle : e && e.code === 'repo_access_revoked' ? 'Unavailable' : 'Error');
  }
  clearTimeout(skelTimer);
  if (token !== renderToken) return;
  if (takePartial()) out = withPartialNotice(out);
  mount(main, out);
  main.dataset.ready = 'true';
  main.removeAttribute('aria-busy');
  if (!state.firstRender) {
    window.scrollTo(0, 0);
    // Move focus to the new page, unless the user already moved it during the load (e.g. pressed / to search).
    const userMoved = document.activeElement && document.activeElement !== focusAtStart && document.activeElement !== document.body && !main.contains(document.activeElement);
    if (!userMoved && (document.activeElement === document.body || !document.activeElement || !main.contains(document.activeElement))) main.focus({ preventScroll: true });
  }
  state.firstRender = false;
}
state.render = render;

// ---------------------------------------------------------------- drawer (mobile)
function openDrawer() {
  els.shell.classList.add('drawer-open');
  els.menuBtn.setAttribute('aria-expanded', 'true');
  const first = els.panel.querySelector('.nav a, button');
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
setUnavailableHook(() => state.invalidateSearch()); // KAN-149 11459 b

function buildSearch() {
  const input = h('input', { type: 'search', class: 'search-input', id: 'global-search', placeholder: 'Search', 'aria-label': 'Search requests and reviews', autocomplete: 'off', role: 'combobox', 'aria-expanded': 'false', 'aria-controls': 'search-results', 'aria-autocomplete': 'list' });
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
  const cmdk = h('button', { class: 'search-cmdk', type: 'button', 'aria-label': 'Open command palette', title: `Command palette (${paletteKeys()})`, onclick: () => openCommandPalette() }, h('kbd', { text: paletteKeys() }));
  return h('div', { class: 'search' }, icon('search', 'search-icon'), input, cmdk, list);
}

// ---------------------------------------------------------------- shortcuts
const SHORTCUTS = [
  ['Anywhere', [[paletteKeys(), 'Command palette: search and run actions'], ['/', 'Search'], ['C', 'New request'], ['I', 'Import a PR'], ['T', 'Toggle theme'], ['?', 'Show this help'], ['Esc', 'Close dialogs and menus']]],
  ['Go to', [['G then O', 'Overview'], ['G then R', 'Requests'], ['G then V', 'Reviews'], ['G then I', 'Inbox'], ['G then N', 'Insights'], ['G then P', 'Repositories'], ['G then S', 'Settings']]],
  ['In a review', [['J', 'Next criterion'], ['K', 'Previous criterion'], [']', 'Next changed file'], ['[', 'Previous changed file'], ['E', 'Expand or collapse the current criterion'], ['U', 'Next unresolved criterion and its cited line'], ['A', 'Open the approved request version']]],
];
function showHelp() {
  modal({
    title: 'Keyboard shortcuts', size: 'sm',
    body: h('dl', { class: 'shortcut-list' }, SHORTCUTS.map(([group, rows]) => [
      h('div', { class: 'shortcut-group', role: 'presentation', text: group }),
      rows.map(([k, d]) => h('div', { class: 'shortcut-row' }, h('dt', {}, k.split(' then ').map((p, i) => [i ? h('span', { class: 'then', text: 'then' }) : null, h('kbd', { text: p })])), h('dd', { text: d })))])),
  });
}
state.showHelp = showHelp;
let gPending = 0;
function onKey(e) {
  if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && (e.key === 'k' || e.key === 'K')) {
    if (isModalOpen()) return;
    e.preventDefault();
    openCommandPalette();
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'Escape') { closeDrawer(); return; }
  const t = e.target;
  if (isModalOpen() || (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)))) return;
  const k = e.key;
  if (state.pageKeys && state.pageKeys(e)) return;
  if (Date.now() - gPending < 1200) {
    const dest = { o: '/', r: '/requests', v: '/reviews', i: '/inbox', n: '/insights', p: '/repositories', s: '/settings' }[k.toLowerCase()];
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
  not_allowed: 'This staging environment is restricted to invited testers.', // KAN-132 senior 11176; production: session.access_message (KAN-146 C2)
};
const RESTRICTED_LABEL = 'Restricted staging — invited testers only';
// KAN-146 C1: production beta with AI review off (the Worker's CADENCE_BETA_NO_AI, reported as session.ai_beta_off).
const AI_BETA_LABEL = 'Beta — AI review off';
const SIGN_IN_NOTE = 'Connect real repositories and run AI review.';
const SIGN_IN_NOTE_BETA = 'Connect public repositories and review pull requests against approved criteria.';
const authOf = () => (state.session && state.session.auth) || { github: 'off', signed_in: false };
// KAN-146 D6: the install link is this environment's auth.install_url only; without it there is no install item.
const installUrl = (auth) => (auth && auth.install_url) || null;
// GitHub avatar (avatars.githubusercontent.com is allowed in img-src) over initials; initials stay if it fails.
function avatar(user, cls = 'avatar') {
  const login = user.login || user.name || '?';
  const el = h('span', { class: cls, 'aria-hidden': 'true' }, h('span', { class: 'avatar-initials', text: login.slice(0, 1).toUpperCase() }));
  const m = /^gh:(\d{1,16})$/.exec(String(user.id || ''));
  if (m) {
    const img = h('img', { class: 'avatar-img', src: `https://avatars.githubusercontent.com/u/${m[1]}?s=96&v=4`, alt: '', width: '26', height: '26', decoding: 'async', referrerpolicy: 'no-referrer' });
    img.addEventListener('error', () => img.remove());
    el.append(img);
  }
  return el;
}
async function signOut() {
  try { await api.logout(); } catch (e) { toastError(e); return; }
  location.assign('/');
}
const githubBtn = (cls, label, href, attrs = {}) => h('a', { class: cls, href, ...attrs }, icon('github'), h('span', { class: 'btn-label', text: label }));

function accountMenu(s, auth) {
  const signedIn = !!(auth.signed_in && s && s.user);
  const ws = (s && s.workspace) || {};
  const login = signedIn ? (s.user.login || s.user.name || 'GitHub user') : 'Guest workspace';
  const sub = signedIn ? (s.user.name && s.user.name !== s.user.login ? s.user.name : 'Signed in with GitHub') : 'Private to this browser';
  const who = signedIn ? avatar(s.user) : h('span', { class: 'avatar', 'aria-hidden': 'true' }, h('span', { class: 'avatar-initials', text: 'G' }));
  const nextTheme = currentTheme() === 'dark' ? 'light' : 'dark';
  const items = [
    { header: [signedIn ? avatar(s.user, 'avatar avatar-lg') : who.cloneNode(true), h('span', { class: 'menu-head-text' }, h('span', { class: 'menu-head-login', text: login }), h('span', { class: 'menu-head-sub', text: signedIn ? sub : (ws.label || sub) }))] },
    signedIn && installUrl(auth) ? { label: 'Install on repositories', icon: 'github', href: installUrl(auth), title: 'Choose the public repositories Cadence may read (GitHub App, read-only)' } : null,
    { label: 'Settings', icon: 'settings', href: '/settings' },
    { label: 'Keyboard shortcuts', icon: 'keyboard', kbd: '?', onClick: () => showHelp() },
    { label: `Switch to ${nextTheme} theme`, icon: nextTheme === 'dark' ? 'moon' : 'sun', kbd: 'T', attrs: { 'data-theme-toggle': '' }, onClick: () => toggleTheme() },
    signedIn ? { separator: true } : null,
    signedIn ? { label: 'Sign out', icon: 'logout', onClick: () => signOut() } : null,
  ];
  return menuButton(signedIn ? 'Account' : 'Workspace', items, {
    kind: 'ghost', up: true, caret: false, ariaLabel: signedIn ? `Account menu for ${login}` : 'Guest workspace menu', menuLabel: signedIn ? 'Account' : 'Workspace',
    content: [who, h('span', { class: 'account-text' }, h('span', { class: 'account-name', 'data-user-name': '', text: login }), h('span', { class: 'account-sub', text: signedIn ? sub : 'Private to this browser' }))],
    triggerClass: 'account-trigger', testid: signedIn ? 'account-menu' : 'workspace-menu',
  });
}

function applySession(s) {
  const auth = (s && s.auth) || { github: 'off', signed_in: false };
  // Senior ruling E: a guest workspace is a disposable demo on sample data.
  const ws = (s && s.workspace) || {};
  els.demoPill.hidden = ws.demo === false || !(ws.demo || (!auth.signed_in && ws.kind !== 'github')); // KAN-146: production guests are not a demo
  els.demoPill.title = ws.label || 'Demo workspace — sample data, deleted after 24 hours of inactivity';
  // KAN-132 senior 11176: only invited testers (ALLOWED_GITHUB_LOGINS) can sign in here.
  const restricted = !!(s && s.access === 'restricted');
  const restrictedText = (s && s.access_label) || RESTRICTED_LABEL;
  els.accessPill.hidden = !(restricted && !auth.signed_in);
  els.accessPill.title = restrictedText;
  els.accessPill.setAttribute('aria-label', restrictedText);
  els.accessPill.querySelector('.access-long').textContent = restrictedText;
  els.accessPill.querySelector('.access-short').textContent = restrictedText === RESTRICTED_LABEL ? 'Restricted staging' : 'Private beta';
  const betaOff = !!(s && s.ai_beta_off);
  els.aiBetaPill.hidden = !betaOff;
  const signinTip = restricted ? `Sign in with GitHub — ${restrictedText}` : 'Sign in with GitHub';
  mount(els.account, accountMenu(s, auth));
  const slot = els.authSlot;
  if (auth.signed_in && s.user) {
    mount(slot);
    mount(els.topAuth);
  } else if (auth.github === 'on' && auth.login_url) {
    mount(slot,
      githubBtn('btn btn-primary btn-block btn-github', 'Sign in with GitHub', auth.login_url, { 'data-testid': 'signin', title: signinTip }),
      h('p', { class: 'auth-note', text: betaOff ? SIGN_IN_NOTE_BETA : SIGN_IN_NOTE }),
      restricted ? h('p', { class: 'auth-note access-note', 'data-testid': 'access-note', text: restrictedText }) : null);
    mount(els.topAuth, githubBtn('btn btn-secondary btn-sm btn-github topbar-signin', 'Sign in', auth.login_url, { 'data-testid': 'topbar-signin', 'aria-label': 'Sign in with GitHub', title: signinTip }));
  } else if (auth.github === 'restricted') {
    mount(els.topAuth);
    mount(slot, h('button', { class: 'btn btn-ghost btn-block btn-sm', type: 'button', disabled: true, 'aria-disabled': 'true', 'data-testid': 'signin', title: `${restrictedText}. No testers are invited yet.` },
      icon('lock'), h('span', { class: 'btn-label', text: 'Invited testers only' })));
  } else {
    mount(els.topAuth);
    mount(slot, h('button', { class: 'btn btn-ghost btn-block btn-sm', type: 'button', disabled: true, 'aria-disabled': 'true', 'data-testid': 'signin', title: 'GitHub sign-in is not switched on in this environment yet. This workspace stays private to this browser.' },
      icon('lock'), h('span', { class: 'btn-label', text: COMING_SOON })));
  }
  const q = new URLSearchParams(location.search);
  const err = q.get('auth_error');
  if (err && s !== null) { // KAN-146 C2: wait for the session (buildShell's first call passes null) so not_allowed uses its env text
    toastError(new Error((err === 'not_allowed' && s && s.access_message) || AUTH_ERRORS[err] || AUTH_ERRORS.sign_in_failed));
    q.delete('auth_error');
    history.replaceState(null, '', location.pathname + (q.toString() ? `?${q}` : ''));
  }
}

// ---------------------------------------------------------------- KAN-153 Login Experience V2
// Signed-out visitors see the full-screen login at /login, and at / until they choose "Continue as guest"
// (remembered in this browser). Auth is unchanged: the button is the session's login_url.
const GUEST_KEY = 'cadence.guest';
const guestChosen = () => { try { return localStorage.getItem(GUEST_KEY) === '1'; } catch { return false; } };
function wantsLogin(s) {
  const auth = (s && s.auth) || {};
  if (!s || auth.signed_in) return false;
  if (location.pathname === '/login') return true;
  return location.pathname === '/' && !guestChosen() && (auth.github === 'on' || auth.github === 'restricted');
}
function showLogin(s) {
  const screen = loginScreen(s, {
    onGuest: () => {
      try { localStorage.setItem(GUEST_KEY, '1'); } catch {}
      screen.destroy();
      screen.remove();
      els.shell.removeAttribute('inert');
      els.shell.removeAttribute('aria-hidden');
      els.shell.hidden = false;
      const skip = document.querySelector('.skip-link'); if (skip) skip.hidden = false;
      if (location.pathname === '/login') navigate('/', { replace: true });
      els.main.focus({ preventScroll: true });
    },
  });
  els.shell.setAttribute('inert', '');
  els.shell.setAttribute('aria-hidden', 'true');
  const skip = document.querySelector('.skip-link'); if (skip) skip.hidden = true; // it targets the inert app
  document.getElementById('app').append(screen);
  document.title = `Sign in · ${APP}`;
  screen.querySelector('#login-title').focus({ preventScroll: true });
}

// ---------------------------------------------------------------- command palette
function paletteItems() {
  const auth = authOf();
  const fixtures = !state.session || state.session.fixtures_enabled !== false;
  const nextTheme = currentTheme() === 'dark' ? 'light' : 'dark';
  const go = (label, path, ic, keywords = '') => ({ group: 'Go to', label: `Go to ${label}`, icon: ic, keywords, run: () => navigate(path) });
  const items = [
    { group: 'Actions', label: 'New request', icon: 'plus', keywords: 'create write requirements criteria', kbd: 'C', run: () => navigate('/requests/new') },
    { group: 'Actions', label: 'Import a PR', icon: 'import', keywords: 'pull request retrospective', kbd: 'I', run: () => navigate('/import') },
    fixtures && !auth.signed_in ? { group: 'Actions', label: 'Load sample demo', icon: 'flask', keywords: 'fixture example try', run: async () => {
      try { await api.seed(); state.invalidateSearch(); toast('Sample demo loaded. Everything it created is labelled Fixture.', 'success'); navigate('/'); } catch (e) { toastError(e); }
    } } : null,
    { group: 'Actions', label: `Switch to ${nextTheme} theme`, icon: nextTheme === 'dark' ? 'moon' : 'sun', keywords: 'theme appearance dark light', kbd: 'T', run: () => toggleTheme() },
    { group: 'Actions', label: 'Keyboard shortcuts', icon: 'keyboard', keywords: 'help keys', kbd: '?', run: () => showHelp() },
    go('Overview', '/', 'home', 'home dashboard'),
    go('Requests', '/requests', 'requests'),
    go('Reviews', '/reviews', 'reviews'),
    go('Inbox', '/inbox', 'pr', 'pull requests'),
    go('Insights', '/insights', 'layers', 'analytics counts policy mute rules'),
    go('Repositories', '/repositories', 'repo', 'repos'),
    go('Settings', '/settings', 'settings', 'preferences usage limits reset'),
  ];
  if (auth.signed_in) {
    if (installUrl(auth)) items.push({ group: 'Account', label: 'Install on repositories', icon: 'github', keywords: 'github app connect', run: () => location.assign(installUrl(auth)) });
    items.push({ group: 'Account', label: 'Sign out', icon: 'logout', keywords: 'log out logout', run: () => signOut() });
  } else if (auth.github === 'on' && auth.login_url) {
    items.push({ group: 'Account', label: 'Sign in with GitHub', icon: 'github', keywords: 'login log in signin', run: () => location.assign(auth.login_url) });
  } else {
    items.push({ group: 'Account', label: COMING_SOON, icon: 'lock', keywords: 'login log in signin', disabled: true, title: 'GitHub sign-in is not switched on in this environment yet.', run: () => {} });
  }
  return items.filter(Boolean);
}
function openCommandPalette() {
  closeDrawer();
  openPalette({
    getItems: paletteItems,
    loadRecords: async () => (await loadSearch()).map((r) => ({ group: `${r.kind}s`, label: r.title, meta: `${r.kind} · ${r.meta}`, icon: r.kind === 'Review' ? 'reviews' : 'requests', run: () => navigate(r.href) })),
    onError: (e) => toastError(e),
  });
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
  const menuBtn = h('button', { class: 'icon-btn menu-btn', type: 'button', 'aria-label': 'Open menu', 'aria-controls': 'sidebar-panel', 'aria-expanded': 'false', onclick: openDrawer }, icon('menu'));
  const envBadge = h('span', { class: 'env-badge', 'data-testid': 'env-badge', hidden: true });
  const demoPill = h('span', { class: 'demo-pill', 'data-testid': 'demo-pill', hidden: true }, h('span', { class: 'demo-long', text: 'Demo workspace' }), h('span', { class: 'demo-short', text: 'Demo' }));
  const accessPill = h('span', { class: 'access-pill', 'data-testid': 'access-pill', role: 'note', 'aria-label': RESTRICTED_LABEL, hidden: true }, icon('lock'), h('span', { class: 'access-long', text: RESTRICTED_LABEL }), h('span', { class: 'access-short', text: 'Restricted staging' }));
  const aiBetaPill = h('span', { class: 'beta-pill', 'data-testid': 'ai-beta-pill', role: 'note', 'aria-label': AI_BETA_LABEL, title: AI_BETA_LABEL, hidden: true }, h('span', { class: 'beta-long', text: AI_BETA_LABEL }), h('span', { class: 'beta-short', text: 'Beta' }));
  const topAuth = h('span', { class: 'topbar-auth', 'data-auth-top': '' });
  const paletteBtn = h('button', { class: 'icon-btn topbar-palette', type: 'button', 'aria-label': 'Open command palette', title: `Search and commands (${paletteKeys()})`, onclick: () => openCommandPalette() }, icon('search'));
  // KAN-153: creation lives in one compact Create menu (shortcuts C and I still work).
  const create = menuButton('Create', [
    { label: 'New request', icon: 'plus', href: '/requests/new', kbd: 'C', title: 'Write down what the change must do, before any code exists' },
    { label: 'Import a PR', icon: 'import', href: '/import', kbd: 'I', title: 'Review existing work against requirements written now (retrospective)' },
  ], { kind: 'ghost', icon: 'plus', caret: false, ariaLabel: 'Create', menuLabel: 'Create', wrapClass: 'create-menu', title: 'Create (C: new request, I: import a PR)', content: [icon('plus')] });
  const topbar = h('header', { class: 'topbar' },
    menuBtn,
    h('a', { class: 'wordmark', href: '/', 'data-link': '', 'data-testid': 'wordmark', 'aria-label': 'Quarterback Cadence home' },
      brandMark(24, 'wordmark-logo'),
      h('span', { class: 'wordmark-text' }, h('span', { class: 'wm-qb', text: 'Quarterback' }), ' ', h('span', { class: 'wm-cad', text: 'Cadence' }))),
    create,
    h('span', { class: 'markers' }, envBadge, demoPill, accessPill, aiBetaPill),
    h('span', { class: 'spacer', 'aria-hidden': 'true' }),
    paletteBtn,
    topAuth);
  const account = h('div', { class: 'account' });
  const panel = h('div', { class: 'sidebar-panel', id: 'sidebar-panel' },
    h('button', { class: 'icon-btn drawer-close', type: 'button', 'aria-label': 'Close menu', onclick: () => { closeDrawer(); els.menuBtn.focus(); } }, icon('close')),
    h('div', { class: 'side-tools' }, buildSearch()),
    nav,
    h('div', { class: 'side-foot' }, h('div', { class: 'sidebar-auth', 'data-auth-slot': '' }), account));
  const sidebar = h('aside', { class: 'sidebar', id: 'sidebar' }, topbar, panel);
  const main = h('main', { id: 'main', class: 'main', tabindex: '-1', 'data-ready': 'false' });
  const scrim = h('div', { class: 'drawer-scrim', onclick: closeDrawer, 'aria-hidden': 'true' });
  // KAN-153 login flash: the app stays hidden until boot() knows the session (login or app), so a signed-out
  // reload never paints the sidebar or Overview before the login.
  const shell = h('div', { class: 'shell', hidden: true }, sidebar, scrim, main);
  const app = document.getElementById('app');
  mount(app, shell);
  app.classList.remove('boot');
  app.removeAttribute('aria-busy');
  els = { shell, sidebar, panel, main, navLinks, menuBtn, envBadge, demoPill, accessPill, aiBetaPill, topAuth, account, authSlot: panel.querySelector('[data-auth-slot]') };
  applySession(null);
}

async function boot() {
  initToasts();
  buildShell();
  // Registered once here; a session Retry (startSession again) adds no listeners.
  document.addEventListener('click', onDocClick);
  document.addEventListener('keydown', onKey);
  window.addEventListener('popstate', () => { closeModal(); closePalette(); render(); });
  api.health().then((hl) => {
    state.health = hl;
    // KAN-146 D15: the badge names only what health reports; production and anything unknown show none.
    const label = hl && ({ staging: 'Staging', dev: 'Dev' })[hl.env];
    if (label) {
      els.envBadge.hidden = false;
      els.envBadge.textContent = label;
      els.envBadge.title = `Environment: ${hl.env} · revision ${hl.revision || 'unknown'}. Data here may be reset.`;
    }
  }).catch(() => {
    // A failed health call says nothing about the environment: no badge (never a guessed "Staging").
    els.envBadge.hidden = true;
  });
  await startSession();
}

// Session first: it sets the workspace cookie that every later call relies on, and it decides login vs app.
// KAN-153 senior 11337: a failed session never falls through to the app. The shell stays hidden, the URL is kept,
// and an accessible error with Retry shows outside the shell; Retry runs this again.
async function startSession() {
  let s;
  try {
    s = await api.session();
  } catch (e) {
    showSessionError(e);
    return;
  }
  state.session = s;
  applySession(s);
  const login = wantsLogin(s);
  if (!login && location.pathname === '/login') history.replaceState(null, '', '/'); // signed in: no login
  state.firstRender = true;
  // KAN-153 login flash: decide before anything of the app is shown. Signed out → the login goes up first and the
  // app renders hidden and inert behind it (ready for Continue as guest); otherwise reveal the app, then render.
  const skip = document.querySelector('.skip-link'); if (skip) skip.hidden = false;
  if (login) showLogin(s);
  else els.shell.hidden = false;
  await render();
}

function showSessionError(e) {
  const skip = document.querySelector('.skip-link'); if (skip) skip.hidden = true; // it targets the hidden app
  document.title = `Cannot start · ${APP}`;
  const msg = (e && e.code === 'network') ? e.message : 'Cadence could not check your session. Nothing was changed. Try again in a moment.';
  const retry = h('button', { class: 'btn btn-primary', type: 'button', text: 'Retry' });
  const box = h('section', { class: 'session-error', role: 'alert', 'aria-labelledby': 'session-error-title', 'data-testid': 'session-error' },
    brandMark(28, 'session-error-mark'),
    h('h1', { id: 'session-error-title', class: 'session-error-title', text: 'Cadence could not start' }),
    h('p', { class: 'session-error-text', text: msg }),
    retry);
  retry.addEventListener('click', async () => {
    retry.disabled = true;
    retry.textContent = 'Retrying…';
    box.remove();
    await startSession();
  }, { once: true });
  document.getElementById('app').append(box);
  retry.focus({ preventScroll: true });
}

boot();
