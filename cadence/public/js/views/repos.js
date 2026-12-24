import { h, icon, time, nextId } from '../dom.js';
import { api } from '../api.js';
import { pageHeader, card, cardHeader, emptyState, button, busy, toast, fixturePill, pill, confirmModal, inlineError, callout } from '../ui.js';
import { authInfo, githubOn, COMING_SOON } from './inbox.js';

// KAN-135: repositories connected through the GitHub App, with removed / revoked / suspended states.
const STATUS = {
  active: ['Connected via GitHub', 'ok'],
  removed: ['Removed from installation', 'warn'],
  revoked: ['Access revoked', 'danger'],
  suspended: ['Installation suspended', 'warn'],
};
function githubCard(ctx) {
  const auth = authInfo();
  if (!githubOn()) {
    return callout('info', COMING_SOON, 'Connecting repositories through the Quarterback Cadence GitHub App (public repositories, read-only) arrives with sign-in. Until then, add public repositories by hand below.', { 'data-testid': 'repos-coming-soon' });
  }
  if (!auth.signed_in) {
    return callout('info', 'Connect repositories with GitHub', h('span', {}, h('a', { href: '/auth/github/login?next=%2Frepositories' }, 'Sign in with GitHub'), ' to connect public repositories from your GitHub App installation.'));
  }
  const body = h('div', { class: 'gh-installs', 'data-testid': 'gh-installs' }, h('p', { class: 'muted', text: 'Loading your GitHub App installations…' }));
  const install = auth.install_url ? h('a', { class: 'btn btn-secondary btn-sm', href: auth.install_url }, icon('plus'), h('span', { class: 'btn-label', text: 'Install the GitHub App' })) : null;
  api.installations().then(({ installations = [] }) => {
    if (!installations.length) { body.replaceChildren(h('p', { class: 'muted', text: 'No installations yet. Install the GitHub App on your account or organization, choosing the public repositories Cadence may read.' })); return; }
    body.replaceChildren(...installations.map((inst) => h('div', { class: 'gh-install' },
      h('h3', { class: 'gh-install-title' }, icon('user'), ` ${inst.account_login}`, inst.suspended ? pill('Suspended', 'warn') : null),
      h('ul', { class: 'rows' }, inst.repos.map((r) => {
        let action;
        if (r.private) action = pill('Private — not supported', 'muted', { title: 'Cadence connects public repositories only.' });
        else if (r.connected_repo_id && r.connected_status === 'active') action = pill('Connected', 'ok');
        else if (!r.connectable) action = pill('Unavailable', 'muted');
        else {
          action = button(r.connected_repo_id ? 'Reconnect' : 'Connect', { kind: 'secondary', size: 'sm', icon: 'link' });
          action.addEventListener('click', () => busy(action, async () => { await api.connectRepo(inst.id, r.id); toast(`Connected ${r.full_name}.`, 'success'); ctx.rerender(); }));
        }
        return h('li', { class: 'row row-static', 'data-testid': 'gh-repo-row' }, h('span', { class: 'row-icon' }, icon(r.private ? 'lock' : 'repo')),
          h('span', { class: 'row-main' }, h('span', { class: 'row-title mono', text: r.full_name })), h('span', { class: 'row-tags' }, action));
      })))));
  }).catch((e) => { body.replaceChildren(h('p', { class: 'field-error', text: e.message })); });
  return card({}, cardHeader('Connect from GitHub', { icon: 'pr', sub: 'Public repositories in your GitHub App installations. Read-only.', actions: install }), body);
}

export async function reposView(ctx) {
  ctx.setTitle('Repositories');
  const { repos = [] } = await api.repos();
  const id = nextId('repo');
  const input = h('input', { id, class: 'input mono-input', type: 'text', placeholder: 'owner/name', autocomplete: 'off', spellcheck: 'false', 'aria-describedby': `${id}-hint` });
  const err = h('p', { class: 'field-error', role: 'alert' });
  const addBtn = button('Add repository', { kind: 'primary', type: 'submit', icon: 'plus' });
  const form = h('form', { class: 'link-form', novalidate: true },
    h('label', { class: 'field-label', for: id, text: 'Repository' }),
    h('div', { class: 'input-row' }, input, addBtn),
    err,
    h('p', { class: 'field-hint', id: `${id}-hint`, text: 'Public GitHub repositories only. Cadence reads PR metadata and diffs; it never runs PR code.' }));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    err.textContent = '';
    const v = input.value.trim().replace(/^https:\/\/github\.com\//, '').replace(/\/+$/, '');
    if (!/^[\w.-]+\/[\w.-]+$/.test(v)) { err.textContent = 'Use the owner/name form, for example octocat/hello-world.'; input.setAttribute('aria-invalid', 'true'); input.focus(); return; }
    input.removeAttribute('aria-invalid');
    busy(addBtn, async () => {
      const res = await api.addRepo(v);
      toast(`Added ${(res.repo && res.repo.full_name) || v}.`, 'success');
      ctx.rerender();
    }, (e2) => { inlineError(err, e2, input); input.focus(); });
  });

  const repoRow = (r) => {
      const rm = h('button', { class: 'btn btn-ghost btn-sm btn-danger-ghost', type: 'button', 'aria-label': `Remove ${r.full_name}` }, icon('trash'), h('span', { class: 'btn-label', text: 'Remove' }));
      rm.addEventListener('click', () => confirmModal({
        title: 'Remove repository?',
        body: h('p', {}, 'Remove ', h('strong', { class: 'mono', text: r.full_name }), ' from this workspace. Requests keep their versions and links; they just stop pointing at this repository.'),
        confirmLabel: 'Remove',
        onConfirm: async () => { await api.removeRepo(r.id); toast(`Removed ${r.full_name}.`, 'success'); ctx.rerender(); },
      }));
      return h('li', { class: 'row row-static', 'data-testid': 'repo-row' },
        h('span', { class: 'row-icon' }, icon('repo')),
        h('span', { class: 'row-main' },
          r.html_url ? h('a', { class: 'row-title mono', href: r.html_url, target: '_blank', rel: 'noopener noreferrer' }, r.full_name, icon('external', 'ext-icon')) : h('span', { class: 'row-title mono', text: r.full_name }),
          h('span', { class: 'row-meta' }, r.default_branch ? h('span', {}, icon('pr'), ` ${r.default_branch}`) : null, h('span', {}, 'added ', time(r.added_at)))),
        h('span', { class: 'row-tags' }, r.fixture ? fixturePill() : r.source === 'github-app' ? pill(...(STATUS[r.status || 'active'] || STATUS.active), { 'data-testid': 'repo-status', title: r.status_reason || '' }) : pill('Public GitHub', 'neutral')),
        rm);
  };
  const connected = repos.filter((r) => r.source === 'github-app');
  const manual = repos.filter((r) => r.source !== 'github-app');
  const list = manual.length
    ? h('ul', { class: 'rows' }, manual.map(repoRow))
    : emptyState({ icon: 'repo', title: 'No repositories yet', body: 'Adding one is optional. It lets you file requests under a repository and checks that linked PRs come from it.' });

  return h('div', { class: 'page page-narrow' },
    pageHeader({ title: 'Repositories', subtitle: 'Repositories this workspace files requests under.' }),
    githubCard(ctx),
    connected.length ? card({ class: 'card-list' }, cardHeader('Connected via GitHub', { sub: `${connected.length} repositor${connected.length === 1 ? 'y' : 'ies'}` }), h('ul', { class: 'rows' }, connected.map(repoRow))) : null,
    card({}, cardHeader('Add a repository', { icon: 'plus' }), form),
    card({ class: 'card-list' }, cardHeader(connected.length ? 'Added manually (public)' : 'In this workspace', { sub: manual.length ? `${manual.length} repositor${manual.length === 1 ? 'y' : 'ies'}` : null }), list));
}
