// KAN-138 PR inbox: open pull requests of the workspace's repositories (GitHub-connected via webhooks,
// manually added public repos and the labelled fixture via on-demand refresh, at most once a minute per repo).
import { h, icon, time, shortSha, nextId } from '../dom.js';
import { api } from '../api.js';
import { state } from '../state.js';
import { pageHeader, card, cardHeader, emptyState, button, linkButton, busy, toast, toastError, fixturePill, retroLabel, pill, callout, modal, closeModal, field, inlineError } from '../ui.js';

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
  return card({ class: 'signin-gate', 'data-testid': testid },
    cardHeader('Real repositories need a GitHub sign-in', { icon: 'lock' }),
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

function entryRow(ctx, e) {
  const linkBtn = button('Link to request…', { kind: 'secondary', size: 'sm', icon: 'link', onClick: () => linkModal(ctx, e) });
  const importBtn = button('Import (retrospective)', { kind: 'ghost', size: 'sm', icon: 'import' });
  importBtn.addEventListener('click', () => busy(importBtn, async () => {
    const res = await api.importPr(e.url);
    const d = res.pr_description;
    const text = d && typeof d === 'object' ? d.text : d;
    try { if (text) sessionStorage.setItem(`cadence.prdesc.${res.request.id}`, text); } catch { /* ignore */ }
    state.invalidateSearch();
    toast('Imported. Labelled Retrospective everywhere it appears.', 'success');
    ctx.navigate(`/requests/${res.request.id}`);
  }));
  const linked = (e.linked || []).map((l) => h('a', { class: `pill pill-${l.current ? 'ok' : 'warn'} pill-dot`, href: `/requests/${l.request_id}`, 'data-link': '', 'data-testid': 'inbox-linked', title: l.current ? 'Linked at this head' : `Linked at an older head (${shortSha(l.head_sha)}); link again to bind the new head` },
    `${l.current ? 'Linked' : 'Linked (older head)'}: ${l.request_title}`));
  return h('li', { class: 'row row-static inbox-row', 'data-testid': 'inbox-row' },
    h('span', { class: 'row-icon' }, icon('pr')),
    h('span', { class: 'row-main' },
      /^https:\/\/github\.com\//.test(e.url)
        ? h('a', { class: 'row-title', href: e.url, target: '_blank', rel: 'noopener noreferrer' }, e.title, icon('external', 'ext-icon'))
        : h('span', { class: 'row-title', text: e.title }),
      h('span', { class: 'row-meta' },
        h('span', { class: 'mono', text: `${e.full_name}#${e.number}` }),
        h('span', { class: 'mono', 'data-testid': 'inbox-head', title: e.head_sha, text: `head ${shortSha(e.head_sha)}` }),
        e.author_login ? h('span', { text: e.author_login }) : null,
        h('span', {}, 'updated ', time(e.updated_at)))),
    h('span', { class: 'row-tags' },
      e.fixture ? fixturePill() : null,
      e.draft ? pill('Draft', 'muted') : null,
      linked.length ? linked : pill('Not linked', 'neutral', { 'data-testid': 'inbox-unlinked' })),
    h('span', { class: 'inbox-actions' }, linkBtn, importBtn));
}

export async function inboxView(ctx) {
  ctx.setTitle('Inbox');
  const data = await api.inbox();
  const entries = data.entries || [];
  const sources = (data.repos || []).filter((r) => r.in_inbox);
  const refresh = button('Refresh', { kind: 'secondary', icon: 'down' });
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
  const auth = authInfo();
  const intro = githubOn()
    ? (auth.signed_in ? null : callout('info', 'Sign in to connect repositories', h('span', {}, 'Signed-in workspaces get pull requests from repositories connected through the GitHub App, kept in sync by webhooks. ', h('a', { href: '/auth/github/login', 'data-testid': 'inbox-signin' }, 'Sign in with GitHub'), '.')))
    : callout('info', COMING_SOON, 'Until then this is a demo workspace on sample data: the inbox lists the labelled sample pull request once you load the sample demo.', { 'data-testid': 'inbox-coming-soon' });

  let list;
  if (!sources.length) {
    list = isGuest()
      ? emptyState({ icon: 'pr', title: 'No repositories to watch', body: 'Load the sample demo and its sample pull request shows up here. Real repositories need a GitHub sign-in.', actions: linkButton('Go to Overview', '/', { kind: 'secondary', icon: 'flask' }) })
      : emptyState({ icon: 'pr', title: 'No repositories to watch', body: 'Add a public repository and its open pull requests show up here.', actions: linkButton('Go to Repositories', '/repositories', { kind: 'secondary', icon: 'repo' }) });
  } else if (!entries.length) {
    list = emptyState({ icon: 'pr', title: 'No open pull requests', body: 'Press Refresh to check GitHub for open pull requests in the repositories below.' });
  } else {
    list = h('ul', { class: 'rows' }, entries.map((e) => entryRow(ctx, e)));
  }
  const queued = new Set((data.jobs || []).map((j) => j.repo_id));
  const watching = sources.length ? card({ class: 'card-list' }, cardHeader('Watching', { sub: `${sources.length} repositor${sources.length === 1 ? 'y' : 'ies'}` }),
    h('ul', { class: 'rows' }, sources.map((r) => h('li', { class: 'row row-static', 'data-testid': 'inbox-source' },
      h('span', { class: 'row-icon' }, icon('repo')),
      h('span', { class: 'row-main' }, h('span', { class: 'row-title mono', text: r.full_name }),
        h('span', { class: 'row-meta' }, r.last_refreshed_at ? h('span', {}, 'refreshed ', time(r.last_refreshed_at)) : h('span', { text: 'not refreshed yet' }), queued.has(r.id) ? h('span', { text: 'refresh queued' }) : null)),
      h('span', { class: 'row-tags' }, r.fixture ? fixturePill() : pill(r.source === 'github-app' ? 'Connected via GitHub' : 'Public GitHub', r.source === 'github-app' ? 'ok' : 'neutral')))))) : null;

  return h('div', { class: 'page page-narrow' },
    pageHeader({ title: 'Inbox', subtitle: 'Open pull requests in your repositories. Link one to an approved request, or import it as retrospective.', actions: refresh, badges: null }),
    intro,
    card({ class: 'card-list' }, cardHeader('Open pull requests', { icon: 'pr', sub: entries.length ? `${entries.length} open` : null }), list),
    watching,
    h('p', { class: 'field-hint' }, 'Importing creates a request labelled ', retroLabel(true), '.'));
}
