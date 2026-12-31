import { h, icon, time, nextId } from '../dom.js';
import { api } from '../api.js';
import { button, busy, toast, fixturePill, confirmModal, inlineError, callout, pageHeader, emptyState } from '../ui.js';
import { authInfo, githubOn, COMING_SOON, isGuest, signInGate } from './inbox.js';
import { statusEl, tableHead } from './overview.js';

// KAN-135: repositories connected through the GitHub App, with removed / revoked / suspended states.
// KAN-153 phase 3: three groups — Connected via GitHub, Added manually, Removed or revoked.
const STATUS = {
  active: ['ok', 'check', 'Connected'],
  removed: ['warn', 'alert', 'Removed from installation'],
  revoked: ['danger', 'lock', 'Access revoked'],
  suspended: ['warn', 'alert', 'Installation suspended'],
  quarantined: ['danger', 'lock', 'Quarantined — no longer public'], // KAN-149 11440 Q2
  superseded: ['warn', 'lock', 'Earlier history unavailable'], // KAN-149 11475: an older record, added again as a new connection
};
export const APP_PERMISSIONS = ['Contents', 'Metadata', 'Pull requests'];
// KAN-146 11590: a quarantined repository cannot be reconnected during the beta (the Worker refuses it until a deletion
// review completes, and that review is not run). No Reconnect action is offered for it; this note and a working next
// step stand in. Removed, revoked or suspended App repos and the legacy re-add of a superseded record are unaffected.
export const QUARANTINE_NOTE = 'This repository can’t be reconnected during the beta. Its earlier reviews remain unavailable. Choose another public repository.';
function quarantineNote(next) {
  const step = next ? button('Choose another repository', { kind: 'ghost', size: 'sm', onClick: next }) : null;
  return h('div', { class: 'pg-quarantine-note', 'data-testid': 'quarantine-note' }, h('p', { class: 'field-hint', text: QUARANTINE_NOTE }), step);
}
const section = (id, title, sub, ...body) => h('section', { class: 'section pg-group', 'aria-labelledby': id },
  h('div', { class: 'pg-group-head' }, h('h2', { class: 'section-title', id, text: title }), sub ? h('p', { class: 'section-sub', text: sub }) : null),
  ...body);

// Repositories in the signed-in user's GitHub App installations that are not connected yet (loaded after render).
function installations(ctx, next) {
  const body = h('div', { class: 'gh-installs', 'data-testid': 'gh-installs' }, h('p', { class: 'pg-quiet', text: 'Loading your GitHub App installations…' }));
  api.installations().then(({ installations: list = [] }) => {
    if (!list.length) { body.replaceChildren(h('p', { class: 'pg-quiet', text: 'No installations yet. Install the GitHub App on your account or organization and choose the public repositories Cadence may read.' })); return; }
    body.replaceChildren(...list.map((inst) => h('div', { class: 'gh-install' },
      h('h3', { class: 'pg-subhead' }, inst.account_login, inst.suspended ? [' ', statusEl('warn', 'alert', 'Suspended')] : null),
      h('div', { class: 'table pg-table', role: 'list', 'aria-label': `Repositories in ${inst.account_login}` }, inst.repos.map((r) => {
        let action;
        if (r.private) action = statusEl('muted', 'lock', 'Private — not supported', { title: 'Cadence connects public repositories only.' });
        else if (r.connected_repo_id && r.connected_status === 'active') action = statusEl('ok', 'check', 'Connected');
        else if (r.connected_repo_id && r.connected_status === 'quarantined') action = statusEl('danger', 'lock', 'Quarantined');
        else if (!r.connectable) action = statusEl('muted', 'info', 'Unavailable');
        else {
          action = button(r.connected_repo_id ? 'Reconnect' : 'Connect', { kind: 'secondary', size: 'sm', icon: 'link' });
          action.addEventListener('click', () => busy(action, async () => { await api.connectRepo(inst.id, r.id); toast(`Connected ${r.full_name}.`, 'success'); ctx.rerender(); }));
        }
        const blocked = r.connected_repo_id && r.connected_status === 'quarantined';
        return h('div', { class: 't-row pg-row pg-installs', role: 'listitem', 'data-testid': 'gh-repo-row' },
          blocked ? h('div', { class: 't-main' }, h('span', { class: 't-cell mono', text: r.full_name, title: r.full_name }), quarantineNote(next))
            : h('span', { class: 't-cell mono', text: r.full_name, title: r.full_name }),
          h('span', { class: 't-end' }, action));
      })))));
  }).catch((e) => { body.replaceChildren(h('p', { class: 'field-error', text: e.message })); });
  return body;
}

// KAN-143: a signed-in manual add of a repo the GitHub App is not installed on answers with install_hint; it is
// shown next to the field after the re-render (one render only). Only same-site or github.com links are used.
let pendingHint = null;
// KAN-146 D6: no fallback App URL; a missing or unsafe link shows the message without a link.
const safeInstallUrl = (u) => (typeof u === 'string' && ((u.startsWith('/') && !u.startsWith('//')) || u.startsWith('https://github.com/')) ? u : null);
function installHint(hint) {
  return h('p', { class: 'field-hint install-hint', 'data-testid': 'install-hint', role: 'status' },
    icon('info'), ' ', hint.full_name ? h('strong', { class: 'mono', text: hint.full_name }) : null, hint.full_name ? ': ' : null,
    (hint.message || 'Install Quarterback Cadence on this repository to connect it') + '. ',
    safeInstallUrl(hint.install_url)
      ? h('a', { href: safeInstallUrl(hint.install_url), 'data-testid': 'install-hint-link' }, 'Install the GitHub App')
      : 'The GitHub App install link is not configured for this environment.');
}

export async function reposView(ctx) {
  ctx.setTitle('Repositories');
  const header = pageHeader({ title: 'Repositories', subtitle: 'Where Cadence reads pull requests from. Requests can be filed under a repository.' });
  let repos;
  try { ({ repos = [] } = await api.repos()); } catch (e) {
    return h('div', { class: 'page page-narrow pg-repos-page' }, header, h('div', { class: 'pg-error' }, emptyState({ title: 'Repositories did not load', body: e.message, actions: button('Try again', { onClick: () => ctx.rerender() }) })));
  }
  const auth = authInfo();
  const guest = isGuest();
  const id = nextId('repo');
  const input = h('input', { id, class: 'input mono-input', type: 'text', placeholder: 'owner/name', autocomplete: 'off', spellcheck: 'false', 'aria-describedby': `${id}-hint` });
  const err = h('p', { class: 'field-error', role: 'alert' });
  const hint = pendingHint; pendingHint = null;
  const addBtn = button('Add repository', { kind: 'secondary', type: 'submit', icon: 'plus' });
  const form = h('form', { class: 'link-form pg-add-form', novalidate: true },
    h('label', { class: 'field-label', for: id, text: 'Repository' }),
    h('div', { class: 'input-row' }, input, addBtn),
    err,
    hint ? installHint(hint) : null,
    h('p', { class: 'field-hint', id: `${id}-hint`, text: 'Public GitHub repositories only. A repository in one of your GitHub App installations is connected through the App. Adding by name doesn’t depend on which repositories you selected for the App; Cadence still checks that each one is public and is the same GitHub repository.' }));
  const focusAdd = guest ? null : () => { input.scrollIntoView({ block: 'center' }); input.focus(); };
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    err.textContent = '';
    const v = input.value.trim().replace(/^https:\/\/github\.com\//, '').replace(/\/+$/, '');
    if (!/^[\w.-]+\/[\w.-]+$/.test(v)) { err.textContent = 'Use the owner/name form, for example octocat/hello-world.'; input.setAttribute('aria-invalid', 'true'); input.focus(); return; }
    input.removeAttribute('aria-invalid');
    busy(addBtn, async () => {
      const res = await api.addRepo(v);
      const name = (res.repo && res.repo.full_name) || v;
      pendingHint = res.install_hint ? { ...res.install_hint, full_name: name } : null;
      if (res.notice) toast(res.notice, 'info'); // 11475: re-added as a new connection; earlier history unavailable
      else toast(res.repo && res.repo.source === 'github-app' ? `Connected ${name} via GitHub.` : `Added ${name}.`, 'success');
      ctx.rerender();
    }, (e2) => { inlineError(err, e2, input); input.focus(); });
  });

  const repoRow = (r) => {
    const rm = h('button', { class: 'btn btn-ghost btn-sm btn-danger-ghost', type: 'button', 'aria-label': `Remove ${r.full_name}` }, icon('trash'), h('span', { class: 'btn-label', text: 'Remove' }));
    rm.addEventListener('click', () => confirmModal({
      title: 'Remove repository?',
      body: h('p', {}, 'Remove ', h('strong', { class: 'mono', text: r.full_name }), ' from this workspace. Requests keep their versions and links; they stop pointing at this repository.'),
      confirmLabel: 'Remove',
      onConfirm: async () => { await api.removeRepo(r.id); toast(`Removed ${r.full_name}.`, 'success'); ctx.rerender(); },
    }));
    const [kind, ic, text] = STATUS[r.status || 'active'] || STATUS.active;
    const status = r.fixture ? fixturePill()
      : r.source === 'github-app' || r.status === 'quarantined' || r.status === 'superseded' ? statusEl(kind, ic, text, { 'data-testid': 'repo-status', title: r.status_reason || '' })
        : statusEl('muted', 'repo', 'Public, read by name');
    return h('div', { class: 't-row pg-row pg-repos', role: 'listitem', 'data-testid': 'repo-row' },
      h('div', { class: 't-main' },
        r.html_url ? h('a', { class: 't-title mono pg-ext', href: r.html_url, target: '_blank', rel: 'noopener noreferrer', title: `${r.full_name} (opens GitHub)` }, r.full_name, icon('external', 'ext-icon')) : h('span', { class: 't-title mono', text: r.full_name }),
        r.status_reason && r.status !== 'active' ? h('span', { class: 't-sub', text: r.status_reason }) : (r.default_branch ? h('span', { class: 't-sub' }, h('span', { text: `default branch ${r.default_branch}` })) : null),
        r.status === 'quarantined' ? quarantineNote(focusAdd) : null),
      h('span', { class: 't-cell' }, status),
      h('span', { class: 't-cell t-hide-md pg-muted-cell' }, time(r.added_at)),
      h('span', { class: 't-end' }, rm));
  };
  const table = (label, list) => h('div', { class: 'table pg-table', role: 'list', 'aria-label': label }, tableHead('pg-repos', ['Repository', 'Status', ['Added', 't-hide-md'], ['', 't-end']]), list.map(repoRow));
  const app = repos.filter((r) => r.source === 'github-app');
  const connected = app.filter((r) => (r.status || 'active') === 'active');
  const gone = app.filter((r) => (r.status || 'active') !== 'active');
  const manual = repos.filter((r) => r.source !== 'github-app');

  // 1. GitHub App
  let githubSec;
  if (!githubOn()) {
    githubSec = section('gh-title', 'GitHub App', null,
      callout('info', COMING_SOON, 'Connecting repositories through the Quarterback Cadence GitHub App (public repositories, read-only) arrives with sign-in.', { 'data-testid': 'repos-coming-soon' }));
  } else if (guest) {
    githubSec = section('gh-title', 'GitHub App', null, h('p', { class: 'pg-quiet', text: 'Sign in with GitHub to connect repositories through the Quarterback Cadence GitHub App. Guest demos use sample data only.' }));
  } else {
    const install = auth.install_url
      ? h('a', { class: 'btn btn-secondary btn-sm', href: auth.install_url, 'data-testid': 'repos-install' }, icon('github'), h('span', { class: 'btn-label', text: connected.length ? 'Install on more repositories' : 'Install the GitHub App' }))
      : h('span', { class: 'field-hint', 'data-testid': 'install-unavailable', text: 'The GitHub App install link is not configured for this environment.' });
    githubSec = section('gh-title', 'Connected via GitHub', null,
      h('dl', { class: 'kv pg-perms', 'data-testid': 'repo-permissions' },
        h('div', { class: 'kv-row' }, h('dt', { text: 'Permissions' }), h('dd', {}, APP_PERMISSIONS.join(', '), ': read-only. Cadence never runs pull request code.')),
        h('div', { class: 'kv-row' }, h('dt', { text: 'Updates' }), h('dd', { text: 'Pull request events arrive by webhook.' })),
        h('div', { class: 'kv-row' }, h('dt', { text: 'Install' }), h('dd', {}, install))),
      connected.length ? table('Connected repositories', connected) : h('p', { class: 'pg-quiet', text: 'No repositories connected yet.' }),
      h('h3', { class: 'pg-subhead', text: 'In your installations' }),
      installations(ctx, focusAdd));
  }

  // 2. Added manually
  const manualSec = section('manual-title', 'Added manually', guest ? 'Repositories in this demo workspace.' : 'Public repositories added by name, without the GitHub App.',
    guest ? signInGate('repos-sign-in', '/repositories') : form,
    manual.length ? table('Manually added repositories', manual)
      : emptyState({ title: 'No repositories yet', body: guest ? 'This demo workspace uses the sample repository from the sample demo. Real repositories need a GitHub sign-in.' : 'Adding one is optional. It lets you file requests under a repository and checks that linked PRs come from it.' }));

  // 3. Removed or revoked
  const goneSec = gone.length ? section('gone-title', 'Removed or revoked', 'Cadence can no longer read these. Reinstall or reconnect the GitHub App to restore access to a removed or revoked repository, or remove it here. Quarantined repositories can’t be reconnected; see the note on each.', table('Removed or revoked repositories', gone)) : null;

  return h('div', { class: 'page page-narrow pg-repos-page' }, header, githubSec, manualSec, goneSec);
}
