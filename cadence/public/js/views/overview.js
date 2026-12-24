import { h, icon, time } from '../dom.js';
import { plural } from '../text.js';
import { api, latestVersion, requestState, STATE_LABEL } from '../api.js';
import { state } from '../state.js';
import { pageHeader, card, cardHeader, emptyState, button, linkButton, busy, toast, fixturePill, retroLabel, pill, brandMark, illustration } from '../ui.js';

export const STEPS = [
  ['Save requirements', 'Write the request and acceptance criteria before any code exists.'],
  ['Approve', 'Pin a version. It becomes the yardstick, immutable.'],
  ['Code with your agent', 'Use any agent or editor. Cadence stays out of the way.'],
  ['Link PR', 'Bind the pull request to the approved version.'],
  ['Review', 'Record at least one decision per review, criterion by criterion, evidence kept separate.'],
];

export function stateBadge(r) {
  const s = requestState(r);
  const kind = { awaiting_approval: 'warn', needs_criteria: 'warn', approved: 'info', linked: 'ok' }[s] || 'neutral';
  return pill(STATE_LABEL[s] || s, kind, { class: `pill pill-${kind} pill-dot` });
}

export function requestRow(r) {
  const l = latestVersion(r);
  return h('a', { class: 'row', href: `/requests/${r.id}`, 'data-link': '', 'data-testid': 'request-row' },
    h('span', { class: 'row-icon' }, icon(r.mode === 'retrospective' ? 'clock' : 'requests')),
    h('span', { class: 'row-main' },
      h('span', { class: 'row-title' }, r.title),
      h('span', { class: 'row-meta' },
        l ? h('span', { class: 'mono' }, `v${l.n}`) : null,
        l && l.criteria ? h('span', {}, plural(l.criteria.length, 'criterion', 'criteria')) : null,
        h('span', {}, time(r.created_at)))),
    h('span', { class: 'row-tags' },
      r.mode === 'retrospective' ? retroLabel(true) : null,
      r.fixture ? fixturePill() : null,
      stateBadge(r)),
    icon('chevron', 'row-chev'));
}

const EVENT_ICON = {
  'request.created': 'requests', 'version.created': 'layers', 'version.approved': 'check', 'link.created': 'link',
  'review.created': 'reviews', 'review.decision': 'user', 'review.evidence': 'bolt', 'import.created': 'clock',
  'repo.added': 'repo', 'repo.removed': 'repo', 'fixtures.seeded': 'flask',
};
function eventHref(ev) {
  const ref = ev.ref || '';
  if (ref.startsWith('req_')) return `/requests/${ref}`;
  if (ref.startsWith('rev_')) return `/reviews/${ref}`;
  if (ref.startsWith('repo_')) return '/repositories';
  return null;
}

// Guest landing (KAN-134): the cadence in four beats, shown until the workspace has requests.
export const CADENCE = [
  ['write', 'Write', 'Requirements and acceptance criteria, saved before any code exists.'],
  ['check', 'Approve', 'Pin a version. It becomes the immutable yardstick for every PR.'],
  ['code', 'Code with any agent', 'Any agent, any editor. Cadence stays out of the way.'],
  ['reviews', 'Review', 'Criterion by criterion: rules, advisory AI and your decision, side by side.'],
];
function hero(seedBtn, fixturesEnabled) {
  const auth = (state.session && state.session.auth) || { github: 'off' };
  const signIn = auth.github === 'on' && auth.login_url
    ? h('a', { class: 'btn btn-secondary btn-lg btn-github', href: auth.login_url }, icon('github'), h('span', { class: 'btn-label', text: 'Sign in with GitHub' }))
    : h('span', { class: 'hero-soon' }, icon('lock'), 'GitHub sign-in is coming soon');
  if (seedBtn) seedBtn.className = 'btn btn-primary btn-lg';
  return h('section', { class: 'hero', 'data-testid': 'hero', 'aria-labelledby': 'hero-title' },
    h('div', { class: 'hero-copy' },
      h('span', { class: 'hero-eyebrow' }, brandMark(18), 'Quarterback Cadence'),
      h('h2', { class: 'hero-title', id: 'hero-title' }, 'Review every pull request against ', h('em', { text: 'what you meant to build' }), '.'),
      h('p', { class: 'hero-sub', text: 'Write the requirements before the code. Approve a version. Let any agent write the change. Then review the PR against that approved version, criterion by criterion, with every kind of evidence kept separate.' }),
      h('div', { class: 'hero-actions' }, fixturesEnabled ? seedBtn : null, signIn),
      fixturesEnabled ? h('p', { class: 'hero-note' }, icon('flask'), 'The demo loads labelled fixture data: a sample invoice-js PR. No repository is contacted and no model is called.') : null),
    h('ol', { class: 'cadence-steps', 'aria-label': 'The cadence' }, CADENCE.map(([ic, t, d], i) => h('li', { class: 'cadence-step' },
      h('span', { class: 'cadence-num', 'aria-hidden': 'true' }, icon(ic)),
      h('span', { class: 'cadence-step-text' },
        h('span', { class: 'cadence-step-n', text: `0${i + 1}` }),
        h('span', { class: 'cadence-step-title', text: t }),
        h('span', { class: 'cadence-step-desc', text: d }))))));
}
// Signed in with no repository yet: one card with the three steps to a first review.
function connectCard() {
  const auth = (state.session && state.session.auth) || {};
  const install = auth.install_url || null; // KAN-146 D6: this environment's link only
  const step = (n, title, desc, action, next) => h('li', { class: ['connect-step', next && 'is-next'] },
    h('span', { class: 'connect-num', 'aria-hidden': 'true', text: String(n) }),
    h('span', { class: 'connect-text' }, h('span', { class: 'connect-step-title', text: title }), h('span', { class: 'connect-step-desc', text: desc })),
    action);
  return card({ class: 'connect-card', 'data-testid': 'connect-repo', 'aria-labelledby': 'connect-title' },
    h('div', {},
      h('div', { class: 'connect-head' },
        h('h2', { class: 'connect-title', id: 'connect-title', text: 'Connect a repository' }),
        h('p', { class: 'connect-sub', text: 'Cadence reads pull requests from the public repositories you choose. Read-only; it never runs PR code.' })),
      h('ol', { class: 'connect-steps' },
        step(1, 'Install the GitHub App', 'Pick the public repositories Cadence may read.', (install ? h('a', { class: 'btn btn-primary btn-sm btn-github', href: install }, icon('github'), h('span', { class: 'btn-label', text: 'Install the GitHub App' }))
          : h('span', { class: 'field-hint', 'data-testid': 'install-unavailable', text: 'The GitHub App install link is not configured for this environment.' })), true),
        step(2, 'Connect it', 'Choose the repository under Repositories.', linkButton('Open Repositories', '/repositories', { kind: 'secondary', size: 'sm', icon: 'repo' })),
        step(3, 'Write your first request', 'Say what the change must do before anyone codes it.', linkButton('New request', '/requests/new', { kind: 'ghost', size: 'sm', icon: 'plus' })))),
    illustration('mascot', 140, 'connect-illus'));
}

export async function overviewView(ctx) {
  ctx.setTitle('Overview');
  const signedIn = !!(state.session && state.session.auth && state.session.auth.signed_in);
  const [ov, rq, rv, rp] = await Promise.all([api.overview(), api.requests(), api.reviews(), signedIn ? api.repos().catch(() => null) : Promise.resolve(null)]);
  const counts = ov.counts || {};
  const requests = rq.requests || [];
  const reviews = rv.reviews || [];
  const recent = ov.recent || [];
  const fixturesEnabled = !state.session || state.session.fixtures_enabled !== false;

  const done = [
    requests.some((r) => r.mode !== 'retrospective'),
    requests.some((r) => r.approved_version != null),
    requests.some((r) => (r.links_count || (r.links && r.links.length) || 0) > 0),
    requests.some((r) => (r.links_count || (r.links && r.links.length) || 0) > 0),
    reviews.some((v) => { const c = v.counts || {}; return (c.items || 0) - (c.open || 0) > 0; }),
  ];
  const nextIdx = done.findIndex((d) => !d);
  const doneCount = done.filter(Boolean).length;

  const seedBtn = button('Load sample demo', { kind: 'secondary', icon: 'flask' });
  seedBtn.addEventListener('click', () => busy(seedBtn, async () => {
    await api.seed();
    state.invalidateSearch();
    toast('Sample demo loaded. Everything it created is labelled Fixture.', 'success');
    ctx.rerender();
  }));

  const checklist = doneCount === 5 ? card({ class: 'onboarding onboarding-done', 'aria-labelledby': 'onb-title' },
    h('div', { class: 'onb-done-row' },
      h('span', { class: 'onb-done-icon' }, icon('check')),
      h('div', { class: 'onb-done-text' }, h('h2', { class: 'card-title', id: 'onb-title' }, 'Getting started complete'), h('p', { class: 'card-sub' }, 'You have run the whole loop once. Start the next one before you code.')),
      h('ol', { class: 'onb-chips' }, STEPS.map(([t], i) => h('li', { class: 'onb-chip' }, h('span', { class: 'mono', text: String(i + 1) }), t))))) : card({ class: 'onboarding', 'aria-labelledby': 'onb-title' },
    h('div', { class: 'onboarding-head' },
      h('div', {},
        h('h2', { class: 'card-title', id: 'onb-title' }, 'Getting started'),
        h('p', { class: 'card-sub' }, 'Cadence reviews a PR against what you meant before you wrote it.')),
      h('div', { class: 'progress', role: 'progressbar', 'aria-label': 'Getting started progress', 'aria-valuemin': '0', 'aria-valuemax': '5', 'aria-valuenow': String(doneCount) },
        h('span', { class: 'progress-text', text: `${doneCount} of 5` }),
        h('span', { class: 'progress-track' }, STEPS.map((_, i) => h('span', { class: ['progress-seg', done[i] && 'is-done'] }))))),
    h('ol', { class: 'steps' }, STEPS.map(([t, d], i) => h('li', { class: ['step', done[i] && 'is-done', i === nextIdx && 'is-next'] },
      h('span', { class: 'step-num', 'aria-hidden': 'true' }, done[i] ? icon('check') : String(i + 1)),
      h('span', { class: 'step-text' }, h('span', { class: 'step-title' }, t, done[i] ? h('span', { class: 'sr-only', text: ' (done)' }) : null), h('span', { class: 'step-desc', text: d })),
      i === 0 && !done[0] ? linkButton('New request', '/requests/new', { kind: 'primary', size: 'sm' }) : null))));

  const stat = (key, label, value, hint, href, tone) => h('a', { class: ['stat', tone && `stat-${tone}`], href, 'data-link': '', 'data-testid': `count-${key}` },
    h('span', { class: 'stat-label', text: label }),
    h('span', { class: 'stat-value', text: String(value ?? 0) }),
    h('span', { class: 'stat-hint', text: hint }));
  const stats = h('div', { class: 'stats' },
    stat('requests', 'Requests', counts.requests, 'Saved before or after code', '/requests'),
    stat('awaiting', 'Awaiting approval', counts.awaiting_approval, 'Latest version not pinned', '/requests', counts.awaiting_approval ? 'warn' : null),
    stat('approved', 'Approved · no PR', counts.approved_unlinked, 'Ready for your agent', '/requests'),
    stat('reviews', 'Open reviews', counts.reviews_open, 'Decisions still open', '/reviews'),
    stat('stale', 'Out-of-date reviews', counts.stale, 'Stale or superseded', '/reviews', counts.stale ? 'danger' : null));

  let mainCol;
  const showHero = !signedIn && !requests.length;
  if (!requests.length) {
    mainCol = card({ class: 'card-empty' }, emptyState({
      icon: 'requests', title: 'No requests yet',
      body: showHero ? 'Start by writing down what the change must do, before you open your editor.' : 'Start by writing down what the change must do, before you open your editor. Or explore a complete example first.',
      actions: [linkButton('New request', '/requests/new', { kind: 'primary', icon: 'plus' }), fixturesEnabled && !showHero ? seedBtn : null],
      note: showHero ? null : fixturesEnabled ? h('span', {}, icon('flask'), ' The sample demo loads labelled fixture data: a sample invoice-js PR. No repository is contacted and no model is called.') : 'Fixture data is disabled in this environment.',
    }));
  } else {
    mainCol = card({ class: 'card-list' },
      cardHeader('Recent requests', { actions: linkButton('View all', '/requests', { kind: 'ghost', size: 'sm' }) }),
      h('div', { class: 'rows' }, requests.slice(0, 5).map(requestRow)));
  }

  const activity = card({ class: 'activity', 'data-testid': 'activity' },
    cardHeader('Activity'),
    recent.length
      ? h('ol', { class: 'feed' }, recent.slice(0, 12).map((ev) => {
        const href = eventHref(ev);
        const body = h('span', { class: 'feed-text' }, h('span', { class: 'feed-detail', text: ev.detail || ev.type }), h('span', { class: 'feed-time' }, time(ev.at)));
        return h('li', { class: 'feed-item' }, h('span', { class: 'feed-icon' }, icon(EVENT_ICON[ev.type] || 'info')), href ? h('a', { href, 'data-link': '', class: 'feed-link' }, body) : body);
      }))
      : h('p', { class: 'muted-block', text: 'Nothing yet. Saves, approvals, links and decisions show up here.' }));

  const legend = card({ class: 'legend' },
    cardHeader('Four kinds of evidence', { sub: 'Shown side by side for every criterion. Never merged into one verdict.' }),
    h('ul', { class: 'legend-list' },
      h('li', {}, h('span', { class: 'ev-dot ev-automated' }, icon('bolt')), h('span', {}, h('strong', { text: 'Automated' }), ' QB evidence files, shown as imported and unverified; they never pass a criterion.')),
      h('li', {}, h('span', { class: 'ev-dot ev-ai' }, icon('sparkle')), h('span', {}, h('strong', { text: 'AI review' }), ' Advisory. Disabled on staging until paid inference is approved.')),
      h('li', {}, h('span', { class: 'ev-dot ev-rule' }, icon('rule')), h('span', {}, h('strong', { text: 'Rules' }), ' Deterministic Review Desk heuristics over the diff.')),
      h('li', {}, h('span', { class: 'ev-dot ev-human' }, icon('user')), h('span', {}, h('strong', { text: 'Your decision' }), ' Supported, Gap or N.A., with a note.'))));

  const repos = rp && rp.repos ? rp.repos.filter((r) => !r.fixture) : null;
  return h('div', { class: 'page' },
    pageHeader({ title: 'Overview', subtitle: showHero ? null : 'Save what the change must do before coding. Review the PR against that approved version.', actions: requests.length && fixturesEnabled && !requests.some((r) => r.fixture) ? seedBtn : null }),
    showHero ? hero(seedBtn, fixturesEnabled) : null,
    signedIn && repos && !repos.length ? connectCard() : null,
    checklist,
    requests.length ? stats : null,
    h('div', { class: 'grid-2' }, h('div', { class: 'col' }, mainCol, activity), h('div', { class: 'col col-side' }, legend)));
}
