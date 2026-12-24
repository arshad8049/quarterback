// KAN-153 phase 3: Overview answers three questions, in this order:
//   1. What needs my attention?   (moved PR heads, reviews with gaps or undecided criteria, approvals, PRs to link)
//   2. Where was I working?       (the last requests and reviews opened in this browser, ids only)
//   3. What changed since I last visited?  (workspace events after the previous session's last page view)
// No charts, no counts for their own sake, no welcome banner. Shared list helpers for Requests, Reviews and
// Inbox live here too (status = icon + text, outstanding criteria, last activity, one next action per row).
import { h, icon, time, shortSha, fullDate } from '../dom.js';
import { plural, reviewStaleKind } from '../text.js';
import { api, latestVersion, requestState } from '../api.js';
import { state } from '../state.js';
import { headMoved } from '../next-action.js';
import { pageHeader, emptyState, button, linkButton, busy, toast, fixturePill, retroLabel, errorState } from '../ui.js';

export const STEPS = [
  ['Save requirements', 'Write the request and acceptance criteria before any code exists.'],
  ['Approve', 'Approve a version. Reviews check the pull request against it.'],
  ['Code with your agent', 'Use any agent or editor.'],
  ['Link PR', 'Link the pull request to the approved version.'],
  ['Review', 'Record a decision for each criterion. Rule, AI, automated and human evidence stay separate.'],
];

// ---------------------------------------------------------------- shared list helpers
export const statusEl = (kind, ic, text, attrs = {}) => h('span', { class: `status status-${kind}`, ...attrs }, icon(ic), h('span', { text }));
const REQUEST_STATUS = {
  awaiting_approval: ['warn', 'write', 'Awaiting approval'],
  needs_criteria: ['warn', 'write', 'Needs criteria'],
  approved: ['info', 'check', 'Approved, no PR'],
  linked: ['ok', 'link', 'PR linked'],
};
export function stateBadge(r) {
  const [kind, ic, text] = REQUEST_STATUS[requestState(r)] || ['muted', 'info', String(r.status || 'Unknown')];
  return statusEl(kind, ic, text, { 'data-testid': 'request-status' });
}
const newestFirst = (list) => [...(list || [])].sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
// Newest review per PR link.
export function latestPerLink(reviews) {
  const out = new Map();
  for (const v of newestFirst(reviews)) if (!out.has(v.link_id)) out.set(v.link_id, v);
  return [...out.values()];
}
export function groupReviews(reviews) {
  const m = new Map();
  for (const v of reviews || []) { if (!m.has(v.request_id)) m.set(v.request_id, []); m.get(v.request_id).push(v); }
  return m;
}
const countsOf = (v) => {
  const c = v.counts || {};
  return { items: c.items || 0, open: c.open || 0, gap: c.gap || 0 };
};
// Outstanding work across the reviews that still count (newest per PR, not stale or superseded). null = no such review.
export function outstandingOf(reviews) {
  const current = latestPerLink(reviews).filter((v) => !v.stale);
  if (!current.length) return null;
  return current.reduce((a, v) => { const c = countsOf(v); return { items: a.items + c.items, open: a.open + c.open, gap: a.gap + c.gap }; }, { items: 0, open: 0, gap: 0 });
}
// Human decisions only: a gap is a criterion a reviewer marked Gap; undecided is still Open. Never a pass count.
export function outstandingCell(o, staleKind) {
  if (staleKind) return h('span', { class: 'muted', title: `Coverage is not counted: ${staleKind === 'superseded' ? 'a newer PR head was reviewed' : 'the requirements changed after this review'}`, text: `Not counted (${staleKind})` });
  if (!o) return h('span', { class: 'muted', title: 'No current review' }, '—', h('span', { class: 'sr-only', text: 'No current review' }));
  if (o.gap) return h('span', { class: 'pg-outstanding' }, statusEl('danger', 'alert', plural(o.gap, 'gap', 'gaps')), o.open ? h('span', { class: 'pg-undecided', text: `${o.open} undecided` }) : null);
  if (o.open) return h('span', { class: 'pg-undecided', text: `${o.open} of ${o.items} undecided` });
  return statusEl('muted', 'check', 'All criteria decided');
}
const maxIso = (...xs) => xs.flat().filter(Boolean).sort().pop() || null;
export function requestActivity(r, reviews) {
  const l = latestVersion(r) || {};
  return maxIso(r.created_at, l.created_at, l.approved_at, (reviews || []).map((v) => v.created_at));
}
// One next step per request, in the request page's urgency order: Re-review > Open review (outstanding) >
// Start review > Open review > Open request. It only navigates; the request page asks before any action.
export function requestNext(r, reviews) {
  const st = requestState(r);
  const req = `/requests/${r.id}`;
  if (st === 'awaiting_approval' || st === 'needs_criteria') return { key: 'draft', label: 'Review and approve', href: req };
  if (st === 'approved') return { key: 'approved_no_pr', label: 'Link pull request', href: req };
  const latest = latestPerLink(reviews);
  const moved = latest.find((v) => headMoved(v));
  if (moved) return { key: 'changed', label: 'Re-review', href: req, review: moved };
  const current = latest.filter((v) => !v.stale);
  const out = current.find((v) => { const c = countsOf(v); return c.gap || c.open; });
  if (out) return { key: 'current_out', label: 'Open review', href: `/reviews/${out.id}`, review: out };
  const reviewed = new Set((reviews || []).map((v) => v.link_id));
  const links = r.links_count ?? (Array.isArray(r.links) ? r.links.length : 0);
  if (links > reviewed.size) return { key: 'linked', label: 'Start review', href: req, unreviewed: links - reviewed.size };
  if (current[0]) return { key: 'current', label: 'Open review', href: `/reviews/${current[0].id}`, review: current[0] };
  return { key: 'open', label: 'Open request', href: req };
}
export function repoName(repos, id) {
  const r = id && (repos || []).find((x) => x.id === id);
  return r ? r.full_name : null;
}
export function repoFromPrUrl(url) {
  const m = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/.exec(String(url || ''));
  if (m) return { repo: m[1], number: Number(m[2]) };
  const f = /^fixture:([\w.-]+)#(\d+)$/.exec(String(url || ''));
  return f ? { repo: `fixture/${f[1]}`, number: Number(f[2]) } : null;
}
// Filter links (a nav, not tabs: each is a URL). counts are per filter.
export function filterNav(label, base, filters, active, countFor) {
  return h('nav', { class: 'pg-filters', 'aria-label': label },
    filters.map(([k, text]) => h('a', { class: ['pg-filter', k === active && 'is-active'], href: k === 'all' ? base : `${base}?filter=${k}`, 'data-link': '', 'aria-current': k === active ? 'page' : null },
      h('span', { text }), h('span', { class: 'pg-filter-n', text: String(countFor(k)) }))));
}
export function tableHead(cls, cols) {
  return h('div', { class: ['t-row t-head', cls], 'aria-hidden': 'true' }, cols.map((c) => (Array.isArray(c) ? h('span', { class: c[1], text: c[0] }) : h('span', { text: c }))));
}
// In-page error for a list: the page header stays, the table area explains and offers a retry.
export function listError(ctx, e) {
  return h('div', { class: 'pg-error', 'data-testid': 'list-error' }, errorState(e, () => ctx.rerender()));
}
export const filteredEmpty = (what, href) => emptyState({ title: `No ${what} match this filter`, body: 'Other filters may have results.', actions: linkButton(`Show all ${what}`, href, { kind: 'secondary', size: 'sm' }), attrs: { 'data-testid': 'filtered-empty' } });

// One request as a table row: the title is a stretched link to the request; the action button sits above it.
export const REQUEST_COLS = ['Request', ['Repository', 't-hide-md'], 'Status', 'Outstanding', ['Last activity', 't-hide-md'], ['', 't-end']];
export function requestRow(r, { reviews = [], repos = [] } = {}) {
  const l = latestVersion(r);
  const repo = repoName(repos, r.repo_id);
  const next = requestNext(r, reviews);
  const at = requestActivity(r, reviews);
  return h('div', { class: 't-row pg-row pg-requests', 'data-testid': 'request-row' },
    h('div', { class: 't-main' },
      h('a', { class: 't-title pg-stretch', href: `/requests/${r.id}`, 'data-link': '', text: r.title, title: r.title }),
      h('span', { class: 't-sub' },
        l ? h('span', { class: 'mono', text: `v${l.n}` }) : null,
        l && l.criteria ? h('span', {}, plural(l.criteria.length, 'criterion', 'criteria')) : null,
        r.mode === 'retrospective' ? retroLabel(true) : null,
        r.fixture ? fixturePill() : null)),
    h('span', { class: 't-cell mono pg-repo t-hide-md', title: repo || 'No repository' }, repo || h('span', { class: 'muted' }, '—', h('span', { class: 'sr-only', text: 'No repository' }))),
    h('span', { class: 't-cell' }, stateBadge(r)),
    h('span', { class: 't-cell' }, outstandingCell(outstandingOf(reviews), null)),
    h('span', { class: 't-cell t-hide-md' }, at ? time(at) : '—'),
    h('span', { class: 't-end' }, linkButton(next.label, next.href, { kind: 'secondary', size: 'sm', attrs: { 'aria-label': `${next.label}: ${r.title}`, 'data-testid': 'row-action' } })));
}

// ---------------------------------------------------------------- where you were (ids only, this browser)
const wsId = () => (state.session && state.session.workspace && state.session.workspace.id) || 'local';
const store = (kind) => { try { return kind === 'session' ? window.sessionStorage : window.localStorage; } catch { return null; } };
const getItem = (kind, k) => { try { const s = store(kind); return s ? s.getItem(k) : null; } catch { return null; } };
const setItem = (kind, k, v) => { try { const s = store(kind); if (s) s.setItem(k, v); } catch { /* storage off */ } };
const RECENT = () => `cadence.recent.${wsId()}`;
const LAST_SEEN = () => `cadence.lastSeen.${wsId()}`;
const VISIT_BASE = () => `cadence.visitBase.${wsId()}`;
const DETAIL_PATH = /^\/(requests\/req_[a-z0-9]+|reviews\/rev_[a-z0-9]+)$/;
export function readRecent() {
  try { const v = JSON.parse(getItem('local', RECENT()) || '[]'); return Array.isArray(v) ? v.filter((x) => x && DETAIL_PATH.test(x.path)) : []; } catch { return []; }
}
// The previous session's last page view; fixed for the whole browser session so a reload keeps the same list.
export function visitBase() {
  let base = getItem('session', VISIT_BASE());
  if (base == null) { base = getItem('local', LAST_SEEN()) || ''; setItem('session', VISIT_BASE(), base); }
  return base || null;
}
function noteView(path) {
  visitBase(); // capture the baseline before overwriting the last-seen time
  setItem('local', LAST_SEEN(), new Date().toISOString());
  if (!DETAIL_PATH.test(path)) return;
  const list = [{ path, at: new Date().toISOString() }, ...readRecent().filter((x) => x.path !== path)].slice(0, 6);
  setItem('local', RECENT(), JSON.stringify(list));
}
let tracking = false;
// Records page views when a route finishes rendering (main[data-ready="true"]). Stores paths and times only.
export function trackVisits() {
  if (tracking || typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
  tracking = true;
  new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.target.id === 'main' && m.target.dataset.ready === 'true' && state.session) { noteView(location.pathname); return; }
    }
  }).observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['data-ready'] });
}
trackVisits();

// ---------------------------------------------------------------- overview
function eventHref(ev) {
  const ref = ev.ref || '';
  if (ref.startsWith('req_')) return `/requests/${ref}`;
  if (ref.startsWith('rev_')) return `/reviews/${ref}`;
  if (ref.startsWith('repo_')) return '/repositories';
  return null;
}
function feedItem(ev) {
  const href = eventHref(ev);
  const body = h('span', { class: 'feed-text' }, h('span', { class: 'feed-detail', text: ev.detail || ev.type }), h('span', { class: 'feed-time' }, time(ev.at)));
  return h('li', { class: 'feed-item' }, href ? h('a', { href, 'data-link': '', class: 'feed-link' }, body) : body);
}

function attentionItems(requests, reviews, repos, inbox) {
  const byReq = groupReviews(reviews);
  const items = [];
  for (const r of requests) {
    if (r.archived) continue;
    const revs = byReq.get(r.id) || [];
    const l = latestVersion(r) || {};
    const next = requestNext(r, revs);
    const repo = repoName(repos, r.repo_id);
    const base = { title: r.title, href: `/requests/${r.id}`, repo, fixture: r.fixture, retro: r.mode === 'retrospective' };
    if (next.key === 'draft') items.push({ ...base, rank: 3, at: l.created_at, why: statusEl('warn', 'write', `v${l.n || 1} is waiting for approval`), next });
    else if (next.key === 'approved_no_pr') items.push({ ...base, rank: 5, at: l.approved_at || l.created_at, why: statusEl('info', 'link', `v${r.approved_version} approved, no pull request linked`), next });
    else if (next.key === 'changed') items.push({ ...base, rank: 1, at: next.review.created_at, why: statusEl('warn', 'refresh', `New commits: the PR head moved after the review of ${shortSha(next.review.head_sha)}`), next });
    else if (next.key === 'current_out') {
      const c = countsOf(next.review);
      const parts = [c.gap ? plural(c.gap, 'gap', 'gaps') : null, c.open ? `${c.open} of ${c.items} undecided` : null].filter(Boolean).join(', ');
      items.push({ ...base, href: next.href, rank: 2, at: next.review.created_at, why: statusEl(c.gap ? 'danger' : 'warn', c.gap ? 'alert' : 'reviews', `Review of ${shortSha(next.review.head_sha)}: ${parts}`), next });
    }
    // A request whose current review is fine can still have a linked PR nobody reviewed.
    if (next.key !== 'linked' && next.key !== 'draft' && next.key !== 'approved_no_pr') {
      const reviewed = new Set(revs.map((v) => v.link_id));
      const extra = (r.links_count || 0) - reviewed.size;
      if (extra > 0 && next.key !== 'changed') items.push({ ...base, rank: 4, at: requestActivity(r, revs), why: statusEl('info', 'pr', `${plural(extra, 'linked PR has', 'linked PRs have')} no review yet`), next: { key: 'linked', label: 'Start review', href: base.href } });
    } else if (next.key === 'linked') {
      items.push({ ...base, rank: 4, at: requestActivity(r, revs), why: statusEl('info', 'pr', `${plural(next.unreviewed, 'linked PR has', 'linked PRs have')} no review yet`), next });
    }
  }
  for (const e of (inbox && inbox.entries) || []) {
    if ((e.linked || []).length || e.draft) continue;
    items.push({ title: e.title, href: '/inbox', repo: `${e.full_name}#${e.number}`, fixture: e.fixture, rank: 6, at: e.updated_at, why: statusEl('muted', 'pr', 'Open pull request, not linked to a request'), next: { label: 'Open inbox', href: '/inbox' } });
  }
  return items.sort((a, b) => a.rank - b.rank || String(b.at || '').localeCompare(String(a.at || '')));
}
function attentionRow(it) {
  return h('li', { class: 'att-row', 'data-testid': 'attention-row' },
    h('div', { class: 'att-main' },
      h('a', { class: 'att-title', href: it.href, 'data-link': '', text: it.title }),
      h('div', { class: 'att-why' }, it.why,
        it.repo ? h('span', { class: 'mono', text: it.repo }) : null,
        it.at ? time(it.at) : null,
        it.retro ? retroLabel(true) : null,
        it.fixture ? fixturePill() : null)),
    linkButton(it.next.label, it.next.href, { kind: 'secondary', size: 'sm' }));
}

function resumeRows(requests, reviews, repos) {
  const out = [];
  for (const x of readRecent()) {
    const [, kind, id] = /^\/(requests|reviews)\/(.+)$/.exec(x.path) || [];
    if (kind === 'requests') {
      const r = requests.find((q) => q.id === id);
      if (r) out.push({ title: r.title, href: x.path, meta: [h('span', { text: 'Request' }), stateBadge(r), repoName(repos, r.repo_id) ? h('span', { class: 'mono', text: repoName(repos, r.repo_id) }) : null], at: x.at, fixture: r.fixture });
    } else if (kind === 'reviews') {
      const v = reviews.find((q) => q.id === id);
      if (v) out.push({ title: v.request_title || 'Review', href: x.path, meta: [h('span', { text: `Review of ${shortSha(v.head_sha)} against v${v.version}` }), reviewStateEl(v)], at: x.at, fixture: v.fixture });
    }
    if (out.length === 3) break;
  }
  return out;
}
// Review state as icon + text (shared with the Reviews list).
export function reviewStateEl(v) {
  const k = reviewStaleKind(v);
  if (k === 'superseded') return statusEl(headMoved(v) && !v.superseded_by ? 'warn' : 'muted', 'refresh', headMoved(v) && !v.superseded_by ? 'PR head moved' : 'Superseded', { title: v.stale_reason || 'A newer PR head was reviewed', 'data-testid': 'review-status' });
  if (k === 'stale') return statusEl('warn', 'alert', 'Stale', { title: v.stale_reason || 'The requirements changed', 'data-testid': 'review-status' });
  return v.status === 'done' ? statusEl('ok', 'check', 'Done', { 'data-testid': 'review-status' }) : statusEl('info', 'reviews', 'Open', { 'data-testid': 'review-status' });
}

function connectSteps() {
  const auth = (state.session && state.session.auth) || {};
  const install = auth.install_url || null; // KAN-146 D6: this environment's link only
  const step = (n, title, desc, action) => h('li', { class: 'step' },
    h('span', { class: 'step-num', 'aria-hidden': 'true', text: String(n) }),
    h('span', { class: 'step-text' }, h('span', { class: 'step-title', text: title }), h('span', { class: 'step-desc', text: desc })),
    action);
  return h('section', { class: 'section', 'data-testid': 'connect-repo', 'aria-labelledby': 'connect-title' },
    h('div', { class: 'section-head' }, h('h2', { class: 'section-title', id: 'connect-title', text: 'Connect a repository' }),
      h('p', { class: 'section-sub', text: 'Cadence reads pull requests from the public repositories you choose. Read-only; it never runs PR code.' })),
    h('ol', { class: 'steps' },
      step(1, 'Install the GitHub App', 'Pick the public repositories Cadence may read.', install
        ? h('a', { class: 'btn btn-secondary btn-sm', href: install }, icon('github'), h('span', { class: 'btn-label', text: 'Install the GitHub App' }))
        : h('span', { class: 'field-hint', 'data-testid': 'install-unavailable', text: 'The GitHub App install link is not configured for this environment.' })),
      step(2, 'Connect it', 'Choose the repository under Repositories.', linkButton('Open Repositories', '/repositories', { kind: 'ghost', size: 'sm' })),
      step(3, 'Write your first request', 'Say what the change must do before anyone codes it.', linkButton('New request', '/requests/new', { kind: 'ghost', size: 'sm' }))));
}

function gettingStarted(done) {
  const nextIdx = done.findIndex((d) => !d);
  const doneCount = done.filter(Boolean).length;
  return h('section', { class: 'section', 'data-testid': 'getting-started', 'aria-labelledby': 'onb-title' },
    h('div', { class: 'section-head' },
      h('h2', { class: 'section-title', id: 'onb-title', text: 'Getting started' }),
      h('span', { class: 'progress-text', text: `${doneCount} of 5 done` })),
    h('ol', { class: 'steps' }, STEPS.map(([t, d], i) => h('li', { class: ['step', done[i] && 'is-done', i === nextIdx && 'is-next'] },
      h('span', { class: 'step-num', 'aria-hidden': 'true' }, done[i] ? icon('check') : String(i + 1)),
      h('span', { class: 'step-text' }, h('span', { class: 'step-title' }, t, done[i] ? h('span', { class: 'sr-only', text: ' (done)' }) : null), h('span', { class: 'step-desc', text: d })),
      i === 0 && !done[0] ? linkButton('New request', '/requests/new', { kind: 'primary', size: 'sm' }) : null))));
}

export async function overviewView(ctx) {
  ctx.setTitle('Overview');
  const auth = (state.session && state.session.auth) || {};
  const signedIn = !!auth.signed_in;
  const header = pageHeader({ title: 'Overview' });
  let ov; let rq; let rv;
  try {
    [ov, rq, rv] = await Promise.all([api.overview(), api.requests(), api.reviews()]);
  } catch (e) {
    return h('div', { class: 'page pg-overview' }, header, listError(ctx, e));
  }
  const [rp, ib] = await Promise.all([api.repos().catch(() => null), api.inbox().catch(() => null)]);
  const requests = (rq.requests || []).filter((r) => !r.archived);
  const reviews = rv.reviews || [];
  const repos = (rp && rp.repos) || [];
  const recent = ov.recent || [];
  const fixturesEnabled = !state.session || state.session.fixtures_enabled !== false;
  const demo = !signedIn;

  // Demo workspaces only: one compact row to load the labelled sample.
  let demoRow = null;
  if (demo && fixturesEnabled && !requests.some((r) => r.fixture)) {
    const seedBtn = button('Load sample demo', { kind: 'secondary', size: 'sm' });
    seedBtn.addEventListener('click', () => busy(seedBtn, async () => {
      await api.seed();
      state.invalidateSearch();
      toast('Sample demo loaded. Everything it created is labelled Fixture.', 'success');
      ctx.rerender();
    }));
    demoRow = h('div', { class: 'pg-demo-row', 'data-testid': 'demo-row' },
      h('p', {}, h('strong', { text: 'Sample demo. ' }), 'Loads labelled fixture data: a request, pull request and review for invoice-js. No repository is contacted and no model is called.'),
      seedBtn);
  }

  const done = [
    requests.some((r) => r.mode !== 'retrospective'),
    requests.some((r) => r.approved_version != null),
    requests.some((r) => (r.links_count || 0) > 0),
    requests.some((r) => (r.links_count || 0) > 0),
    reviews.some((v) => { const c = v.counts || {}; return (c.items || 0) - (c.open || 0) > 0; }),
  ];
  const onboarding = done.every(Boolean) ? null : gettingStarted(done);
  const connect = signedIn && rp && !repos.filter((r) => !r.fixture).length ? connectSteps() : null;

  // 1. Needs your attention
  const att = attentionItems(requests, reviews, repos, ib);
  const MAX = 8;
  const attention = requests.length || att.length ? h('section', { class: 'section', 'data-testid': 'attention', 'aria-labelledby': 'att-title' },
    h('div', { class: 'section-head' }, h('h2', { class: 'section-title', id: 'att-title', text: 'Needs your attention' })),
    att.length
      ? [h('ul', { class: 'attention' }, att.slice(0, MAX).map(attentionRow)),
        att.length > MAX ? h('p', { class: 'muted-block' }, `${att.length - MAX} more: see `, h('a', { href: '/requests', 'data-link': '' }, 'Requests'), ' and ', h('a', { href: '/reviews', 'data-link': '' }, 'Reviews'), '.') : null]
      : h('p', { class: 'pg-quiet', 'data-testid': 'attention-empty', text: 'Nothing waiting on you: no gaps or undecided criteria, approvals, moved PR heads or unreviewed PRs.' })) : null;

  // 2. Where you were working
  const resume = resumeRows(requests, reviews, repos);
  const resumeSec = resume.length ? h('section', { class: 'section', 'data-testid': 'resume', 'aria-labelledby': 'resume-title' },
    h('div', { class: 'section-head' }, h('h2', { class: 'section-title', id: 'resume-title', text: 'Where you left off' }), h('p', { class: 'section-sub', text: 'Last opened in this browser' })),
    h('ul', { class: 'attention' }, resume.map((x) => h('li', { class: 'att-row', 'data-testid': 'resume-row' },
      h('div', { class: 'att-main' }, h('a', { class: 'att-title', href: x.href, 'data-link': '', text: x.title }),
        h('div', { class: 'att-why' }, x.meta, h('span', {}, 'opened ', time(x.at)), x.fixture ? fixturePill() : null)),
      linkButton('Open', x.href, { kind: 'ghost', size: 'sm', attrs: { 'aria-label': `Open ${x.title}` } }))))) : null;

  // 3. What changed since the last visit
  const base = visitBase();
  let feedBody; let feedTitle = 'Recent activity'; let feedSub = null;
  if (base) {
    const fresh = recent.filter((ev) => String(ev.at || '') > base);
    feedTitle = 'Since your last visit';
    feedSub = `After ${fullDate(base)}`;
    feedBody = fresh.length
      ? [h('ol', { class: 'feed' }, fresh.map(feedItem)), fresh.length === recent.length && recent.length >= 20 ? h('p', { class: 'muted-block', text: 'Showing the latest 20 events.' }) : null]
      : [h('p', { class: 'pg-quiet', text: 'Nothing changed since then.' }),
        recent.length ? h('h3', { class: 'pg-subhead', text: 'Earlier' }) : null,
        recent.length ? h('ol', { class: 'feed' }, recent.slice(0, 5).map(feedItem)) : null];
  } else {
    feedBody = recent.length ? h('ol', { class: 'feed' }, recent.slice(0, 10).map(feedItem)) : h('p', { class: 'pg-quiet', text: 'Nothing yet. Saves, approvals, links and decisions show up here.' });
  }
  const activity = h('section', { class: 'section', 'data-testid': 'activity', 'aria-labelledby': 'act-title' },
    h('div', { class: 'section-head pg-head-stack' }, h('h2', { class: 'section-title', id: 'act-title', text: feedTitle }), feedSub ? h('p', { class: 'section-sub', text: feedSub }) : null),
    feedBody);

  return h('div', { class: 'page pg-overview' }, header, demoRow,
    h('div', { class: 'ov-grid' },
      h('div', { class: 'pg-col' }, connect, attention, resumeSec, onboarding),
      h('aside', { class: 'pg-col pg-rail', 'aria-label': 'Activity' }, activity)));
}
