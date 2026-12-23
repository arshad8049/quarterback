import { h, icon, time, nextId } from '../dom.js';
import { api } from '../api.js';
import { pageHeader, card, cardHeader, emptyState, button, busy, toast, fixturePill, pill, confirmModal, inlineError } from '../ui.js';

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
    h('p', { class: 'field-hint', id: `${id}-hint`, text: 'Public GitHub repositories only, until GitHub sign-in lands. Cadence reads PR metadata and diffs; it never runs PR code.' }));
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

  const list = repos.length
    ? h('ul', { class: 'rows' }, repos.map((r) => {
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
        h('span', { class: 'row-tags' }, r.fixture ? fixturePill() : pill('Public GitHub', 'neutral')),
        rm);
    }))
    : emptyState({ icon: 'repo', title: 'No repositories yet', body: 'Adding one is optional. It lets you file requests under a repository and checks that linked PRs come from it.' });

  return h('div', { class: 'page page-narrow' },
    pageHeader({ title: 'Repositories', subtitle: 'Repositories this workspace files requests under.' }),
    card({}, cardHeader('Add a repository', { icon: 'plus' }), form),
    card({ class: 'card-list' }, cardHeader('In this workspace', { sub: repos.length ? `${repos.length} repositor${repos.length === 1 ? 'y' : 'ies'}` : null }), list));
}
