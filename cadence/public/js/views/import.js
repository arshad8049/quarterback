import { h, icon, nextId } from '../dom.js';
import { api } from '../api.js';
import { state } from '../state.js';
import { pageHeader, button, linkButton, busy, toast, field, inlineError, fixturePill, RETRO_TEXT } from '../ui.js';
import { isGuest, signInGate } from './inbox.js';

const SAMPLE_PR = 'fixture:invoice-js#1';

async function doImport(ctx, prUrl, title) {
  const res = await api.importPr(prUrl, title);
  const d = res.pr_description;
  const text = d && typeof d === 'object' ? d.text : d;
  // The PR body is returned once and never stored as the request; keep it for this tab only.
  try { if (text) sessionStorage.setItem(`cadence.prdesc.${res.request.id}`, text); } catch { /* ignore */ }
  state.invalidateSearch();
  toast('Imported. Labelled Retrospective everywhere it appears.', 'success');
  ctx.navigate(`/requests/${res.request.id}`);
}

// Senior ruling E: a guest (demo) workspace imports the labelled sample PR only.
function sampleCard(ctx) {
  const btn = button('Import sample as retrospective', { kind: 'secondary', size: 'sm', icon: 'import' });
  btn.addEventListener('click', () => busy(btn, () => doImport(ctx, SAMPLE_PR)));
  return h('section', { class: 'section', 'data-testid': 'import-sample', 'aria-labelledby': 'sample-title' },
    h('div', { class: 'pg-group-head' }, h('h2', { class: 'section-title', id: 'sample-title', text: 'Try it with the sample PR' }), h('p', { class: 'section-sub', text: 'Sample data for the demo: no repository is contacted.' })),
    h('div', { class: 'table pg-table' }, h('div', { class: 't-row pg-row pg-sample' },
      h('div', { class: 't-main' }, h('span', { class: 't-title', text: 'Add shipping to invoice totals' }), h('span', { class: 't-sub' }, h('span', { class: 'mono', text: SAMPLE_PR }), fixturePill())),
      h('span', { class: 't-end' }, btn))));
}

export async function importView(ctx) {
  ctx.setTitle('Import a PR');
  const header = pageHeader({ title: 'Import a PR', subtitle: 'For work that already exists. The requirements you add are written after the change.' });
  const fixturesOn = !state.session || state.session.fixtures_enabled !== false;
  const retroNote = h('div', { class: 'callout callout-retro' }, h('span', { class: 'callout-icon' }, icon('clock')),
    h('div', { class: 'callout-text' }, h('strong', { class: 'callout-title', text: RETRO_TEXT }),
      h('div', { class: 'callout-body' }, 'Imported requests start with no criteria and are labelled Retrospective everywhere. The PR description is shown separately as the author’s summary; it is never treated as pre-change intent. For new work, ',
        h('a', { href: '/requests/new', 'data-link': '' }, 'write a new request before coding'), '.')));
  if (isGuest()) return h('div', { class: 'page page-narrow pg-import' }, header, retroNote, h('section', { class: 'section', 'aria-labelledby': 'real-title' }, h('h2', { class: 'section-title', id: 'real-title', text: 'A real pull request' }), signInGate('import-sign-in', '/import')), fixturesOn ? sampleCard(ctx) : null);
  const urlId = nextId('pr');
  const titleId = nextId('t');
  const url = h('input', { id: urlId, class: 'input mono-input', type: 'text', placeholder: 'https://github.com/owner/repo/pull/123', autocomplete: 'off', spellcheck: 'false' });
  const title = h('input', { id: titleId, class: 'input', type: 'text', placeholder: 'Defaults to the PR title', autocomplete: 'off', maxlength: '200' });
  const err = h('p', { class: 'field-error', role: 'alert', 'data-testid': 'import-error' });
  const submit = button('Import as retrospective', { kind: 'primary', type: 'submit', icon: 'import' });
  const form = h('form', { class: 'editor', novalidate: true },
    field({ label: 'Pull request URL', id: urlId, input: url, error: err,
      // KAN-153 brief: no fixture suggestion outside sample mode. Only signed-in users reach this form (guests get the
      // sample card above), so the hint names real PRs only; a fixture URL typed by hand is still accepted.
      hint: h('span', { text: 'Public GitHub PRs only.' }) }),
    field({ label: 'Title (optional)', id: titleId, input: title }),
    h('div', { class: 'form-actions' }, linkButton('Cancel', '/requests', { kind: 'ghost' }), submit));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    err.textContent = '';
    const v = url.value.trim();
    if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+\/?$/.test(v) && !/^fixture:[\w.-]+#\d+$/.test(v)) {
      err.textContent = v ? 'Use https://github.com/<owner>/<repo>/pull/<number>.' : 'Paste a pull request URL.';
      url.setAttribute('aria-invalid', 'true'); url.focus(); return;
    }
    url.removeAttribute('aria-invalid');
    busy(submit, () => doImport(ctx, v, title.value.trim() || undefined), (e2) => { inlineError(err, e2, url); url.focus(); });
  });
  return h('div', { class: 'page page-narrow pg-import' }, header, retroNote, h('section', { class: 'section', 'aria-labelledby': 'pr-title' }, h('h2', { class: 'section-title', id: 'pr-title', text: 'Pull request' }), form));
}
