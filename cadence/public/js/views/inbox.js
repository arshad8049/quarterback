// KAN-138 PR inbox: open pull requests of the workspace's repositories (GitHub-connected via webhooks,
// manually added public repos and the labelled fixture via on-demand refresh, at most once a minute per repo).
import { h, icon, time, shortSha, nextId } from '../dom.js';
import { api } from '../api.js';
import { state } from '../state.js';
import { pageHeader, emptyState, button, linkButton, busy, toast, toastError, fixturePill, callout, modal, closeModal, field, inlineError, menuButton } from '../ui.js';
import { tableHead, listError, filteredEmpty } from './overview.js';

export const COMING_SOON = 'Sign in with GitHub — coming soon';
export const authInfo = () => (state.session && state.session.auth) || { github: 'off', signed_in: false };
export const githubOn = () => authInfo().github === 'on';
// Senior ruling E: guest workspaces are demos on sample data; real repositories need a GitHub sign-in.
export const SIGN_IN_REQUIRED = 'Sign in with GitHub to review real repositories. Guest demos use sample data only.';
export const isGuest = () => !authInfo().signed_in;
export function signInGate(testid, next) {
  const auth = authInfo();
  const action = githubOn() && auth.login_url
    ? h('a', { class: 'btn btn-primary btn-sm', href: `${auth.login_url}?next=${encodeURIComponent(next)}` }, icon('user'), h('span', { class: 'btn-label', text: 'Sign in with GitHub' }))
    : h('button', { class: 'btn btn-secondary btn-sm', type: 'button', disabled: true, 'aria-disabled': 'true', 'aria-describedby': `${testid}-soon`, title: 'GitHub sign-in is not switched on in this environment yet.' }, icon('lock'), h('span', { class: 'btn-label', text: 'Sign in with GitHub' }));
  return h('div', { class: 'signin-gate', 'data-testid': testid },
    h('p', { class: 'signin-gate-text', text: SIGN_IN_REQUIRED }),
    h('div', { class: 'signin-gate-actions' }, action,
      githubOn() ? null : h('span', { class: 'muted', id: `${testid}-soon`, text: 'Coming soon: sign-in is not switched on in this environment yet.' })));
}

function linkModal(ctx, entry) {
  const selId = nextId('req');
  const err = h('p', { class: 'field-error', role: 'alert', 'data-testid': 'inbox-link-error' });
  const body = h('div', { class: 'modal-text' }, h('p', { class: 'muted', text: 'Loading approved requests…' }));
  const confirm = button('Link', { kind: 'primary', icon: 'link' });
  confirm.disabled = true;
  modal({ title: 'Link to request', body, actions: [button('Cancel', { kind: 'ghost', onClick: () => closeModal() }), confirm] });
  api.requests().then(({ requests = [] }) => {
    const approved = requests.filter((r) => r.approved_version != null && !r.archived);
    if (!approved.length) {
      body.replaceChildren(h('p', {}, 'No approved requests yet. ', h('a', { href: '/requests/new', 'data-link': '', onclick: () => closeModal() }, 'Write a new request'), ' and approve it first, or import this PR as retrospective.'));
      return;
    }
    const select = h('select', { id: selId, class: 'input select' }, approved.map((r) => h('option', { value: r.id, text: `${r.title} (v${r.approved_version})` })));
    body.replaceChildren(
      h('p', {}, 'Bind ', h('strong', { class: 'mono', text: `${entry.full_name}#${entry.number}` }), ` at head ${shortSha(entry.head_sha)} to the approved version of a request.`),
      field({ label: 'Approved request', id: selId, input: select, error: err }));
    confirm.disabled = false;
    confirm.addEventListener('click', () => busy(confirm, async () => {
      const res = await api.link(select.value, entry.url);
      state.invalidateSearch();
      closeModal();
      toast(`Linked ${entry.full_name}#${entry.number} to “${(res.request && res.request.title) || 'request'}”.`, 'success');
      ctx.rerender();
    }, (e) => inlineError(err, e, select)));
  }).catch((e) => { body.replaceChildren(h('p', { class: 'field-error', text: e.message })); });
}

// KAN-153 phase 3: one row per open PR (pull request, repository, link status, updated, next step).
const INBOX_FILTERS = [['all', 'All'], ['unlinked', 'Not linked'], ['linked', 'Linked']];
const INBOX_TEST = { all: () => true, unlinked: (e) => !(e.linked || []).length, linked: (e) => (e.linked || []).length > 0 };
const INBOX_COLS = ['Pull request', 'Linked request', ['Updated', 't-hide-md'], ['', 't-end']];
// KAN-138 "Filter by repo and status": both filters live in the URL (?repo=<id>&filter=<k>); each link keeps the other.
const inboxHref = (repo, filter) => {
  const q = new URLSearchParams();
  if (repo) q.set('repo', repo);
  if (filter && filter !== 'all') q.set('filter', filter);
  const s = q.toString();
  return s ? `/inbox?${s}` : '/inbox';
};
const inboxNav = (label, items, active) => h('nav', { class: 'pg-filters', 'aria-label': label },
  items.map(({ key, text, href, n }) => h('a', { class: ['pg-filter', key === active && 'is-active'], href, 'data-link': '', 'aria-current': key === active ? 'page' : null },
    h('span', { text }), h('span', { class: 'pg-filter-n', text: String(n) }))));

async function importPr(ctx, e) {
  const res = await api.importPr(e.url);
  const d = res.pr_description;
  const text = d && typeof d === 'object' ? d.text : d;
  try { if (text) sessionStorage.setItem(`cadence.prdesc.${res.request.id}`, text); } catch { /* ignore */ }
  state.invalidateSearch();
  toast('Imported. Labelled Retrospective everywhere it appears.', 'success');
  ctx.navigate(`/requests/${res.request.id}`);
}
function entryRow(ctx, e) {
  const name = `${e.full_name}#${e.number}`;
  const current = (e.linked || []).find((l) => l.current);
  const linkItem = { label: 'Link to request…', icon: 'link', onClick: () => linkModal(ctx, e) };
  const importItem = { label: 'Import (retrospective)', icon: 'import', title: 'Creates a request labelled Retrospective — written after the change', onClick: (_ev, trigger) => busy(trigger, () => importPr(ctx, e)) };
  const main = current
    ? linkButton('Open request', `/requests/${current.request_id}`, { kind: 'secondary', size: 'sm', attrs: { 'aria-label': `Open request: ${current.request_title}` } })
    : button('Link to request…', { kind: 'secondary', size: 'sm', onClick: () => linkModal(ctx, e) });
  const more = menuButton('More', current ? [linkItem, importItem] : [importItem], { kind: 'ghost', size: 'sm', ariaLabel: `More actions for ${name}`, menuLabel: `Actions for ${name}`, testid: 'inbox-more' });
  // One line per request: current if any of its links is at this head.
  const perRequest = new Map();
  for (const l of e.linked || []) { const p = perRequest.get(l.request_id); if (!p || (l.current && !p.current)) perRequest.set(l.request_id, l); }
  const linked = [...perRequest.values()].map((l) => h('a', { class: 'pg-linked', href: `/requests/${l.request_id}`, 'data-link': '', 'data-testid': 'inbox-linked', title: l.current ? `Linked at this head: ${l.request_title}` : `Linked at an older head (${shortSha(l.head_sha)}); link again to bind the new head` },
    h('span', { class: `status status-${l.current ? 'ok' : 'warn'}` }, icon(l.current ? 'link' : 'refresh')),
    h('span', { class: 'pg-linked-text', text: `${l.current ? 'Linked' : 'Linked at older head'}: ${l.request_title}` })));
  const github = /^https:\/\/github\.com\//.test(e.url);
  return h('div', { class: 't-row pg-row pg-inbox', role: 'listitem', 'data-testid': 'inbox-row' },
    h('div', { class: 't-main' },
      github
        ? h('a', { class: 't-title pg-ext', href: e.url, target: '_blank', rel: 'noopener noreferrer', title: `${e.title} (opens GitHub)` }, e.title, icon('external', 'ext-icon'))
        : h('span', { class: 't-title', text: e.title, title: e.title }),
      h('span', { class: 't-sub' },
        h('span', { class: 'mono', text: name }),
        h('span', { class: 'mono', 'data-testid': 'inbox-head', title: e.head_sha, text: `head ${shortSha(e.head_sha)}` }),
        e.author_login ? h('span', { text: e.author_login }) : null,
        e.draft ? h('span', { class: 'status status-muted' }, icon('write'), h('span', { text: 'Draft' })) : null,
        e.fixture ? fixturePill() : null)),
    h('span', { class: 'pg-linked-list' }, linked.length ? linked : h('span', { class: 'status status-muted', 'data-testid': 'inbox-unlinked' }, icon('link'), h('span', { text: 'Not linked' }))),
    h('span', { class: 't-cell t-hide-md' }, time(e.updated_at)),
    h('span', { class: 't-end' }, main, more));
}

export async function inboxView(ctx) {
  ctx.setTitle('Inbox');
  const refresh = button('Refresh', { kind: 'secondary', icon: 'refresh' });
  const page = (...body) => h('div', { class: 'page pg-list' },
    pageHeader({ title: 'Inbox', subtitle: 'Open pull requests in your repositories. Link one to an approved request, or import it as retrospective.', actions: refresh }), ...body);
  refresh.addEventListener('click', () => busy(refresh, async () => {
    const res = await api.refreshInbox();
    const results = res.results || [];
    const errs = results.filter((r) => r.status === 'error');
    const throttled = results.filter((r) => r.status === 'throttled');
    if (errs.length) toastError(new Error(errs.map((r) => `${r.full_name}: ${r.error && r.error.message}`).join(' ')));
    if (throttled.length) toast(`Checked less than a minute ago: ${throttled.map((r) => r.full_name).join(', ')}. Queued to refresh in ${Math.max(...throttled.map((r) => r.retry_after_s || 60))} s.`, 'info');
    if (!errs.length && !throttled.length) toast(results.length ? 'Inbox refreshed.' : 'No repositories to refresh.', 'success');
    ctx.rerender();
  }));
  let data;
  try { data = await api.inbox(); } catch (e) { return page(listError(ctx, e)); }
  const entries = data.entries || [];
  const sources = (data.repos || []).filter((r) => r.in_inbox);
  const auth = authInfo();
  const intro = githubOn()
    ? (auth.signed_in ? null : callout('info', 'Sign in to connect repositories', h('span', {}, 'Signed-in workspaces get pull requests from repositories connected through the GitHub App, kept in sync by webhooks. ', h('a', { href: '/auth/github/login', 'data-testid': 'inbox-signin' }, 'Sign in with GitHub'), '.')))
    : callout('info', COMING_SOON, 'Until then this is a demo workspace on sample data: the inbox lists the labelled sample pull request once you load the sample demo.', { 'data-testid': 'inbox-coming-soon' });

  let list;
  if (!sources.length) {
    // KAN-146 11249: with fixtures off (production) there is no sample demo to load; point guests to sign-in.
    const noSamples = !!state.session && state.session.fixtures_enabled === false;
    list = isGuest() && noSamples
      ? emptyState({ title: 'No repositories to watch', body: 'Sign in with GitHub and connect a repository; its open pull requests show up here.' })
      : isGuest()
      ? emptyState({ title: 'No repositories to watch', body: 'Load the sample demo from Overview and its sample pull request shows up here. Real repositories need a GitHub sign-in.', actions: linkButton('Go to Overview', '/', { kind: 'secondary', size: 'sm' }) })
      : emptyState({ title: 'No repositories to watch', body: 'Connect or add a repository and its open pull requests show up here.', actions: linkButton('Go to Repositories', '/repositories', { kind: 'secondary', size: 'sm' }) });
  } else if (!entries.length) {
    list = emptyState({ title: 'No open pull requests', body: 'Press Refresh to check GitHub for open pull requests in the repositories below.' });
  } else {
    const names = new Map(entries.map((e) => [e.repo_id, e.full_name]));
    const repoIds = [...names.keys()].sort((x, y) => String(names.get(x)).localeCompare(String(names.get(y))));
    const repo = repoIds.length > 1 && names.has(ctx.query.repo) ? ctx.query.repo : '';
    const inRepo = repo ? entries.filter((e) => e.repo_id === repo) : entries;
    const filter = INBOX_TEST[ctx.query.filter] ? ctx.query.filter : 'all';
    const shown = inRepo.filter(INBOX_TEST[filter]);
    list = [
      repoIds.length > 1 ? inboxNav('Filter by repository', [{ key: '', text: 'All repositories', href: inboxHref('', filter), n: entries.length },
        ...repoIds.map((id) => ({ key: id, text: names.get(id), href: inboxHref(id, filter), n: entries.filter((e) => e.repo_id === id).length }))], repo) : null,
      inboxNav('Filter pull requests', INBOX_FILTERS.map(([k, text]) => ({ key: k, text, href: inboxHref(repo, k), n: inRepo.filter(INBOX_TEST[k]).length })), filter),
      shown.length
        ? h('div', { class: 'table pg-table', role: 'list', 'aria-label': 'Open pull requests' }, tableHead('pg-inbox', INBOX_COLS), shown.map((e) => entryRow(ctx, e)))
        : filteredEmpty('pull requests', '/inbox')];
  }
  const queued = new Set((data.jobs || []).map((j) => j.repo_id));
  const watching = sources.length ? h('section', { class: 'section', 'aria-labelledby': 'watch-title' },
    h('div', { class: 'section-head' }, h('h2', { class: 'section-title', id: 'watch-title', text: 'Watched repositories' })),
    h('div', { class: 'table pg-table', role: 'list', 'aria-label': 'Watched repositories' },
      tableHead('pg-sources', ['Repository', 'Source', ['Last checked', 't-end']]),
      sources.map((r) => h('div', { class: 't-row pg-row pg-sources', role: 'listitem', 'data-testid': 'inbox-source' },
        h('span', { class: 't-cell mono', text: r.full_name, title: r.full_name }),
        h('span', { class: 't-cell' }, r.fixture ? fixturePill() : r.source === 'github-app' ? h('span', { class: 'status status-ok' }, icon('github'), h('span', { text: 'Connected via GitHub' })) : h('span', { class: 'status status-muted' }, icon('repo'), h('span', { text: 'Public, added manually' }))),
        h('span', { class: 't-end pg-muted-cell' }, queued.has(r.id) ? 'Refresh queued' : r.last_refreshed_at ? time(r.last_refreshed_at) : 'Not checked yet'))))) : null;

  return page(intro,
    h('section', { class: 'section', 'aria-labelledby': 'open-title' },
      h('div', { class: 'section-head' }, h('h2', { class: 'section-title', id: 'open-title', text: 'Open pull requests' })),
      list),
    watching);
}
