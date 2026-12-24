import { h, icon, time, mount, shortSha, shortDigest, fullDate, nextId } from '../dom.js';
import { api, latestVersion, requestState } from '../api.js';
import { state } from '../state.js';
import {
  pageHeader, card, cardHeader, emptyState, button, linkButton, busy, toast, fixturePill, retroLabel, pill,
  field, callout, kv, inlineError, RETRO_TEXT, menuButton,
} from '../ui.js';
import { requestRow, stateBadge, STEPS } from './overview.js';
import { plainPrText, plural, reviewStaleKind } from '../text.js';

export const NEW_REQUEST_SUB = 'Write down what the change must do — before any code exists.';

// ================================================================ list
const FILTERS = [['all', 'All'], ['pre-coding', 'Pre-coding'], ['retrospective', 'Retrospective'], ['awaiting', 'Awaiting approval']];

export async function requestsListView(ctx) {
  ctx.setTitle('Requests');
  const { requests = [] } = await api.requests();
  const filter = ctx.query.filter || 'all';
  const shown = requests.filter((r) => {
    if (filter === 'pre-coding') return r.mode !== 'retrospective';
    if (filter === 'retrospective') return r.mode === 'retrospective';
    if (filter === 'awaiting') return requestState(r) === 'awaiting_approval' || requestState(r) === 'needs_criteria';
    return true;
  });
  const countFor = (k) => requests.filter((r) => (k === 'all' ? true : k === 'pre-coding' ? r.mode !== 'retrospective' : k === 'retrospective' ? r.mode === 'retrospective' : ['awaiting_approval', 'needs_criteria'].includes(requestState(r)))).length;
  const tabs = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Filter requests' }, FILTERS.map(([k, label]) =>
    h('a', { class: ['tab', k === filter && 'is-active'], role: 'tab', 'aria-selected': String(k === filter), href: k === 'all' ? '/requests' : `/requests?filter=${k}`, 'data-link': '' }, label, h('span', { class: 'tab-count', text: String(countFor(k)) }))));

  let body;
  if (!requests.length) {
    body = card({ class: 'card-empty' }, emptyState({
      icon: 'requests', illus: 'playbook', title: 'No requests yet',
      body: 'A request is what the change must do, written before the code. Approve a version, code with any agent, then link the PR.',
      actions: [linkButton('New request', '/requests/new', { kind: 'primary', icon: 'plus' }), linkButton('Import a PR', '/import', { kind: 'secondary', icon: 'import' })],
    }));
  } else if (!shown.length) {
    body = card({ class: 'card-empty' }, emptyState({ icon: 'search', title: 'Nothing matches this filter', actions: linkButton('Show all requests', '/requests', { kind: 'secondary' }) }));
  } else {
    body = card({ class: 'card-list' }, h('div', { class: 'rows' }, shown.map(requestRow)));
  }
  return h('div', { class: 'page' },
    pageHeader({
      title: 'Requests', subtitle: 'Requirements saved before coding, and retrospective imports. Every version is immutable.',
      actions: [linkButton('Import a PR', '/import', { kind: 'secondary', icon: 'import' }), linkButton('New request', '/requests/new', { kind: 'primary', icon: 'plus' })],
    }),
    tabs, body);
}

// ================================================================ editor
// kind 'criteria': rows are {id|null, text}. Existing ids stay with their text when rows move
// (the Worker keeps ids stable across versions); new rows preview the id the server will assign.
function listEditor({ kind, items, placeholder, addLabel, minRows = 0, idPrefix, knownMax = 0 }) {
  const wrap = h('ol', { class: `list-editor list-${kind}` });
  const addBtn = button(addLabel, { kind: 'ghost', icon: 'plus', size: 'sm' });
  const blank = () => (kind === 'criteria' ? { id: null, text: '' } : { text: '' });
  let rows = items.length ? items.map((x) => (typeof x === 'string' ? { id: null, text: x } : { id: x.id || null, text: x.text })) : Array.from({ length: Math.max(1, minRows) }, blank);
  const tags = () => { let n = knownMax; return rows.map((r, i) => (kind === 'criteria' ? (r.id || `C${(n += 1)}`) : String(i + 1))); };
  const swap = (a, b) => { [rows[a], rows[b]] = [rows[b], rows[a]]; };
  const draw = (focusIdx) => {
    const t = tags();
    mount(wrap, rows.map((row, i) => {
      const v = row.text;
      const label = kind === 'criteria' ? `Criterion ${t[i]}` : `Exclusion ${t[i]}`;
      const input = h(kind === 'criteria' ? 'textarea' : 'input', {
        class: ['input', kind === 'criteria' && 'input-autogrow'], 'aria-label': label, value: v, placeholder, rows: kind === 'criteria' ? '1' : null, type: kind === 'criteria' ? null : 'text',
        oninput: (e) => { row.text = e.target.value; },
        onkeydown: (e) => {
          if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); rows.splice(i + 1, 0, blank()); draw(i + 1); }
          else if (e.key === 'Backspace' && !e.target.value && rows.length > Math.max(1, minRows)) { e.preventDefault(); rows.splice(i, 1); draw(Math.max(0, i - 1)); }
          else if (e.altKey && e.key === 'ArrowUp' && i > 0) { e.preventDefault(); swap(i - 1, i); draw(i - 1); }
          else if (e.altKey && e.key === 'ArrowDown' && i < rows.length - 1) { e.preventDefault(); swap(i, i + 1); draw(i + 1); }
        },
      });
      return h('li', { class: ['list-row', kind === 'criteria' && !row.id && knownMax > 0 && 'is-new'] },
        h('span', { class: ['list-tag', kind === 'criteria' && 'mono'], 'aria-hidden': 'true', title: kind === 'criteria' && !row.id && knownMax > 0 ? 'New criterion' : null, text: t[i] }),
        input,
        h('span', { class: 'list-tools' },
          h('button', { class: 'icon-btn icon-btn-sm', type: 'button', 'aria-label': `Move ${label} up`, disabled: i === 0, onclick: () => { swap(i - 1, i); draw(i - 1); } }, icon('up')),
          h('button', { class: 'icon-btn icon-btn-sm', type: 'button', 'aria-label': `Move ${label} down`, disabled: i === rows.length - 1, onclick: () => { swap(i, i + 1); draw(i + 1); } }, icon('down')),
          h('button', { class: 'icon-btn icon-btn-sm icon-btn-danger', type: 'button', 'aria-label': `Remove ${label}`, disabled: rows.length <= minRows, onclick: () => { rows.splice(i, 1); if (!rows.length && minRows) rows.push(blank()); draw(Math.min(i, rows.length - 1)); } }, icon('trash'))));
    }));
    if (focusIdx != null && wrap.children[focusIdx]) wrap.children[focusIdx].querySelector('input, textarea').focus();
  };
  addBtn.addEventListener('click', () => { rows.push(blank()); draw(rows.length - 1); });
  draw();
  return {
    el: h('div', { class: 'list-editor-wrap', id: idPrefix }, wrap, h('div', { class: 'list-add' }, addBtn)),
    values: () => rows.filter((r) => r.text.trim()).map((r) => (kind === 'criteria' && r.id ? { id: r.id, text: r.text.trim() } : r.text.trim())),
  };
}

export async function requestEditorView(ctx) {
  const editing = !!ctx.params.id;
  let request = null; let base = null;
  const [reposRes, reqRes] = await Promise.all([api.repos(), editing ? api.request(ctx.params.id) : Promise.resolve(null)]);
  if (editing) { request = reqRes.request; base = latestVersion(request); }
  const nextN = editing ? base.n + 1 : 1;
  ctx.setTitle(editing ? `Edit · ${request.title}` : 'New request');
  const repos = reposRes.repos || [];

  const titleId = nextId('title');
  const titleInput = h('input', { id: titleId, class: 'input input-lg', type: 'text', placeholder: 'e.g. Add shipping without changing tax rounding', autocomplete: 'off', maxlength: '200' });
  const titleErr = h('p', { class: 'field-error', role: 'alert' });
  const repoId = nextId('repo');
  const repoSelect = h('select', { id: repoId, class: 'input select' },
    h('option', { value: '' }, 'No repository (decide later)'),
    repos.map((r) => h('option', { value: r.id }, r.full_name + (r.fixture ? ' (fixture)' : ''))));
  const descId = nextId('desc');
  const desc = h('textarea', { id: descId, class: 'input textarea', rows: '5', placeholder: 'What should change, for whom, and why. Plain language is fine.' });
  if (base) desc.value = base.description || '';
  const knownMax = editing ? Math.max(0, ...(request.versions || []).flatMap((v) => (v.criteria || []).map((c) => Number(String(c.id).slice(1)) || 0))) : 0;
  const crit = listEditor({ kind: 'criteria', items: base ? (base.criteria || []) : [], knownMax, placeholder: 'A checkable statement, e.g. Orders over $50 ship free', addLabel: 'Add criterion', minRows: 1, idPrefix: 'criteria' });
  const critErr = h('p', { class: 'field-error', role: 'alert' });
  const excl = listEditor({ kind: 'exclusions', items: base ? base.exclusions || [] : [], placeholder: 'Out of scope, e.g. No change to currency formatting', addLabel: 'Add exclusion', minRows: 0, idPrefix: 'exclusions' });

  // Ruling 11175: optional declared scope, one path or glob per line.
  const pathsId = nextId('paths');
  const pathsInput = h('textarea', { id: pathsId, class: 'input textarea mono-input', rows: '3', spellcheck: 'false', placeholder: 'src/invoice.js\nsrc/**/*.test.js' });
  if (base) pathsInput.value = (base.allowed_paths || []).join('\n');
  const pathsErr = h('p', { class: 'field-error', role: 'alert' });
  const saveBtn = button(`Save version ${nextN}`, { kind: 'primary', type: 'submit', icon: 'check' });
  const form = h('form', { class: 'editor', novalidate: true },
    editing ? null : field({ label: 'Title', id: titleId, input: titleInput, error: titleErr }),
    editing ? null : field({ label: 'Repository', id: repoId, input: repoSelect, hint: repos.length ? 'Optional. You can link a PR from any repository later.' : h('span', {}, 'Optional. ', h('a', { href: '/repositories', 'data-link': '' }, 'Add a repository'), ' or leave it for later.') }),
    field({ label: 'Description', id: descId, input: desc, hint: 'The intent in your own words. Kept verbatim in this version.' }),
    h('fieldset', { class: 'fieldset' },
      h('legend', { class: 'field-label' }, 'Acceptance criteria', h('span', { class: 'legend-hint', text: editing ? 'Existing IDs stay with their text; new rows get the next ID. Enter adds a row; Alt+↑/↓ reorders.' : 'IDs C1, C2… follow the order. Enter adds a row; Alt+↑/↓ reorders.' })),
      crit.el, critErr),
    h('fieldset', { class: 'fieldset' },
      h('legend', { class: 'field-label' }, 'Exclusions', h('span', { class: 'legend-hint', text: 'What this change must not touch.' })),
      excl.el),
    field({ label: 'Files this change may touch (optional)', id: pathsId, input: pathsInput, error: pathsErr, hint: 'One path or glob per line (* within a folder, ** across folders, a trailing / for a whole folder). Leave empty if undecided: the review then shows scope as unknown.' }),
    h('div', { class: 'form-actions' },
      linkButton('Cancel', editing ? `/requests/${request.id}` : '/requests', { kind: 'ghost' }),
      saveBtn));

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    titleErr.textContent = ''; critErr.textContent = '';
    const criteria = crit.values();
    let bad = false;
    if (!editing && !titleInput.value.trim()) { titleErr.textContent = 'Give the request a title.'; titleInput.setAttribute('aria-invalid', 'true'); bad = true; }
    if (!criteria.length) { critErr.textContent = 'Add at least one acceptance criterion.'; bad = true; }
    if (bad) { (form.querySelector('[aria-invalid="true"]') || form.querySelector('.list-criteria textarea')).focus(); return; }
    busy(saveBtn, async () => {
      const body = { description: desc.value.trim(), criteria, exclusions: excl.values(), allowed_paths: pathsInput.value.split('\n').map((x) => x.trim()).filter(Boolean) };
      let r;
      if (editing) r = (await api.newVersion(request.id, body)).request;
      else r = (await api.createRequest({ title: titleInput.value.trim(), repo_id: repoSelect.value || undefined, ...body })).request;
      state.invalidateSearch();
      toast(editing ? `Saved v${nextN}. Approve it to make it the review baseline.` : 'Saved version 1. Approve it when the criteria are right.', 'success');
      ctx.navigate(`/requests/${r.id}`);
    });
  });

  const aside = h('div', { class: 'col col-side' },
    editing
      ? callout('warn', `Saving creates v${nextN}`, h('span', {}, `Versions are immutable: v${base.n} stays exactly as it is. v${nextN} starts unapproved, and coverage recorded against earlier versions becomes stale until you approve v${nextN} and review again.`))
      : card({ class: 'tips' },
        cardHeader('Before you code', { icon: 'info' }),
        h('ol', { class: 'tips-list' },
          h('li', {}, h('strong', { text: 'Write it now. ' }), 'Requirements saved before the code are the yardstick; a PR description written afterwards is not.'),
          h('li', {}, h('strong', { text: 'One check per criterion. ' }), 'A reviewer should be able to say Supported or Gap for each.'),
          h('li', {}, h('strong', { text: 'Say what is out. ' }), 'Exclusions catch drive-by changes.'))),
    card({ class: 'tips' },
      cardHeader('What happens next', { icon: 'layers' }),
      h('ol', { class: 'mini-steps' }, STEPS.map(([t, d], i) => h('li', { class: i === 0 ? 'is-next' : null, title: d }, h('span', { class: 'mini-num', text: String(i + 1) }), t)))));

  return h('div', { class: 'page' },
    pageHeader({
      eyebrow: editing ? h('a', { href: `/requests/${request.id}`, 'data-link': '', class: 'crumb' }, icon('chevron', 'crumb-back'), request.title) : 'Step 1 of 5 · Save requirements',
      title: editing ? 'Edit requirements' : 'New request',
      subtitle: editing ? `Editing creates v${nextN}. v${base.n} and its digest are kept unchanged.` : `${NEW_REQUEST_SUB} Cadence reviews the PR against the version you approve.`,
      badges: editing && request.mode === 'retrospective' ? retroLabel() : null,
    }),
    h('div', { class: 'grid-2 grid-editor' }, card({ class: 'card-form' }, form), aside));
}

// ================================================================ detail
function prDescriptionBox(text) {
  if (!text) return null;
  return h('details', { class: 'pr-desc' },
    h('summary', {}, icon('chevron', 'details-chev'), h('span', { text: "PR description (author's, not pre-change intent)" })),
    h('div', { class: 'pr-desc-body' },
      h('p', { class: 'pr-desc-note', text: 'Written by the PR author alongside the change. Shown for context only; it is never used as the request.' }),
      h('div', { class: 'pr-desc-text', text: plainPrText(text) })));
}
const descText = (d) => (d && typeof d === 'object' ? d.text : d) || null;
export function prDescriptionFor(request, link) {
  const fromLink = descText(link && (link.pr_description || (link.pr && link.pr.body)));
  if (fromLink) return fromLink;
  try { return sessionStorage.getItem(`cadence.prdesc.${request.id}`) || null; } catch { return null; }
}
export function retroCallout() {
  return callout('retro', RETRO_TEXT, 'These requirements were captured after the code existed, so they cannot show what was intended before the change. Treat coverage here as a retrospective check.', { 'data-testid': 'retro-callout' });
}

function versionBody(v) {
  return h('div', { class: 'version-body' },
    v.description ? h('p', { class: 'version-desc', text: v.description }) : h('p', { class: 'muted-block', text: 'No description.' }),
    h('h3', { class: 'section-label', text: 'Acceptance criteria' }),
    (v.criteria || []).length
      ? h('ol', { class: 'criteria-list' }, v.criteria.map((c) => h('li', {}, h('span', { class: 'crit-id mono', text: c.id }), h('span', { class: 'crit-text', text: c.text }))))
      : h('p', { class: 'muted-block', text: 'No criteria yet.' }),
    h('h3', { class: 'section-label', text: 'Exclusions' }),
    (v.exclusions || []).length
      ? h('ul', { class: 'excl-list' }, v.exclusions.map((x) => h('li', {}, icon('close'), h('span', { text: x }))))
      : h('p', { class: 'muted-block', text: 'None.' }),
    h('h3', { class: 'section-label', text: 'Files this change may touch' }),
    h('div', { 'data-testid': 'allowed-paths' }, (v.allowed_paths || []).length
      ? h('ul', { class: 'excl-list paths-list' }, v.allowed_paths.map((x) => h('li', {}, icon('folder', 'icon-folder'), h('span', { class: 'mono', text: x }))))
      : h('p', { class: 'muted-block', text: 'Scope not declared — unknown.' })));
}

// Re-review a link (KAN-140): a moved head opens the new review; an unchanged head says so.
export async function doRereview(ctx, requestId, linkId) {
  const res = await api.rereview(requestId, linkId);
  state.invalidateSearch();
  if (!res.changed) { toast(`PR head unchanged (${shortSha(res.head_sha)}); nothing new to review.`, 'info'); return; }
  const fc = (res.review && res.review.finding_changes) || { resolved: 0, still_present: 0, new: 0 };
  toast(`Re-reviewed at head ${shortSha(res.head_sha)}: ${fc.resolved} resolved, ${fc.still_present} still present, ${fc.new} new. Earlier decisions are hints only.`, 'success');
  ctx.navigate(`/reviews/${res.review.id}`);
}

export async function requestDetailView(ctx) {
  const { request: r, reviews = [], unresolved = [], history = [] } = await api.request(ctx.params.id);
  ctx.setTitle(r.title);
  const versions = r.versions || [];
  const latest = versions[versions.length - 1];
  const viewN = Number(ctx.query.v) || latest.n;
  const shownV = versions.find((v) => v.n === viewN) || latest;
  const approved = r.approved_version;
  const isRetro = r.mode === 'retrospective';
  const repo = r.repo_id ? await api.repos().then((x) => (x.repos || []).find((p) => p.id === r.repo_id)).catch(() => null) : null;

  // ---- version card
  const canApprove = shownV.n === latest.n && approved !== latest.n && (latest.criteria || []).length > 0;
  const approveBtn = canApprove ? button(`Approve v${latest.n}`, { kind: 'primary', icon: 'check' }) : null;
  if (approveBtn) approveBtn.addEventListener('click', () => busy(approveBtn, async () => {
    const res = await api.approve(r.id, latest.n);
    const rl = res && res.retro_link;
    if (rl && rl.status === 'linked') toast(`v${latest.n} approved. The imported PR is unchanged (head ${shortSha(rl.head_sha)}) and was linked to v${latest.n} automatically.`, 'success');
    else if (rl && rl.status === 'head-changed') toast(`v${latest.n} approved. The imported PR has new commits; check the new revision below and confirm to link it.`, 'info');
    else if (rl && rl.status === 'error') toast(`v${latest.n} approved. The imported PR could not be re-checked: ${rl.message || 'try again'}`, 'info');
    else toast(`v${latest.n} approved. It is now the baseline for linked PRs.`, 'success');
    ctx.rerender();
  }));
  const versionStatus = shownV.approved_at
    ? pill(`Approved ${shownV.n === approved ? '· baseline' : ''}`.trim(), 'ok', { icon: 'check' })
    : shownV.n === latest.n ? pill('Awaiting approval', 'warn') : pill(`Replaced by v${shownV.n + 1}`, 'neutral', { title: 'A newer version of the requirements was saved' });
  const versionCard = card({ class: 'version-card' },
    h('div', { class: 'card-header' },
      h('div', { class: 'card-header-text' },
        h('h2', { class: 'card-title' }, h('span', { class: 'v-tag mono', text: `v${shownV.n}` }), shownV.n === latest.n ? 'Latest version' : `Version ${shownV.n}`, versionStatus),
        h('p', { class: 'card-sub' }, icon('lock'), ' Immutable · ', h('span', { class: 'mono', title: shownV.digest || '', text: shortDigest(shownV.digest) }), ` · ${shownV.author || 'guest'} · `, time(shownV.created_at))),
      h('div', { class: 'card-actions' }, approveBtn,
        shownV.n !== latest.n ? linkButton(`View latest (v${latest.n})`, `/requests/${r.id}`, { kind: 'ghost', size: 'sm' }) : null)),
    shownV.n === latest.n && isRetro && !(latest.criteria || []).length
      ? callout('warn', 'Add acceptance criteria to review this PR', h('span', {}, 'Imported requests start empty. Write the criteria the change should meet, then approve them. ', h('a', { href: `/requests/${r.id}/edit`, 'data-link': '' }, `Add criteria (creates v${latest.n + 1})`)))
      : null,
    versionBody(shownV));

  // ---- link PR box
  const prId = nextId('pr');
  const linkInput = h('input', { id: prId, class: 'input mono-input', type: 'text', placeholder: 'https://github.com/owner/repo/pull/123', autocomplete: 'off', spellcheck: 'false', disabled: approved == null, 'aria-describedby': `${prId}-hint` });
  // Retrospective (ruling 11175 B): approving re-checks the imported PR and links it itself; no URL re-entry.
  const linkBtn = button('Link PR', { kind: 'primary', type: 'submit', icon: 'link', attrs: { disabled: approved == null } });
  const linkErr = h('p', { class: 'field-error', role: 'alert', 'data-testid': 'link-error' });
  const fixturesOn = !state.session || state.session.fixtures_enabled !== false;
  const linkForm = h('form', { class: 'link-form', novalidate: true },
    h('label', { class: 'field-label', for: prId, text: 'Pull request URL' }),
    h('div', { class: 'input-row' }, linkInput, linkBtn),
    linkErr,
    h('p', { class: 'field-hint', id: `${prId}-hint` },
      approved == null
        ? h('span', { class: 'hint-locked' }, icon('lock'), h('span', { text: 'Approve a version before linking a PR' }), h('span', { class: 'hint-more', text: '. The PR is reviewed against the approved version, so that version has to exist first.' }))
        : h('span', {}, `New links bind to v${approved}, the approved version. ${!(state.session && state.session.auth && state.session.auth.signed_in) ? 'Demo workspace: sample PRs only; real PRs need a GitHub sign-in.' : 'Public GitHub PRs only.'}`,
          fixturesOn ? [' Try ', h('button', { type: 'button', class: 'link-btn mono', onclick: () => { linkInput.value = 'fixture:invoice-js#1'; linkInput.focus(); } }, 'fixture:invoice-js#1'), '.'] : null)));
  linkForm.addEventListener('submit', (e) => {
    e.preventDefault();
    linkErr.textContent = '';
    if (approved == null) return;
    const url = linkInput.value.trim();
    if (!url) { linkErr.textContent = 'Paste a pull request URL.'; linkInput.focus(); return; }
    if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+\/?$/.test(url) && !/^fixture:[\w.-]+#\d+$/.test(url)) { linkErr.textContent = 'Use https://github.com/<owner>/<repo>/pull/<number>.'; linkInput.focus(); return; }
    busy(linkBtn, async () => {
      const res = await api.link(r.id, url);
      toast(`Linked ${res.link && res.link.pr ? '#' + res.link.pr.number : 'PR'} to v${res.link ? res.link.version : approved}.`, 'success');
      ctx.rerender();
    }, (e2) => { inlineError(linkErr, e2, linkInput); linkInput.focus(); });
  });
  const linkCard = card({ class: ['link-card', approved == null && 'is-locked'], 'data-testid': 'link-pr' },
    cardHeader('Link a pull request', { icon: 'pr', sub: isRetro ? 'Link another PR to this retrospective request.' : 'After your agent opens a PR, bind it to the approved version.' }),
    linkForm);

  // ---- retrospective re-link (ruling 11175 B): a moved head waits for an explicit confirmation.
  const links = r.links || [];
  const rl = r.retro_relink;
  const rlOpen = isRetro && rl && approved != null && rl.version === approved && (rl.status === 'head-changed' || rl.status === 'error')
    && !links.some((l) => l.version === approved && l.pr && l.pr.url === rl.pr_url);
  let retroCard = null;
  if (rlOpen) {
    const confirmBtn = button(rl.status === 'head-changed' ? 'Link new head' : 'Try again', { kind: 'primary', size: 'sm', icon: rl.status === 'head-changed' ? 'link' : 'refresh' });
    confirmBtn.addEventListener('click', () => busy(confirmBtn, async () => {
      const res = await api.retroLink(r.id, rl.status === 'head-changed' ? rl.head_sha : undefined);
      const st = res.retro_link && res.retro_link.status;
      toast(st === 'linked' || st === 'already-linked' ? `Linked head ${shortSha(res.link && res.link.pr && res.link.pr.head_sha)} to v${approved}.` : 'The imported PR moved again; check the new revision.', st === 'linked' || st === 'already-linked' ? 'success' : 'info');
      ctx.rerender();
    }, (e) => { toast(e.message, 'error'); ctx.rerender(); }));
    const prs = rl.pr || {};
    retroCard = card({ class: 'retro-relink-card', 'data-testid': 'retro-relink' },
      rl.status === 'head-changed'
        ? callout('warn', 'The imported PR has a new revision', h('div', {},
          h('p', {}, 'Imported at head ', h('code', { class: 'sha', title: rl.previous_head_sha || '', text: shortSha(rl.previous_head_sha) }), '; the PR is now at head ', h('code', { class: 'sha', title: rl.head_sha || '', text: shortSha(rl.head_sha) }),
            prs.additions != null ? ` (+${prs.additions} −${prs.deletions}, ${plural(prs.changed_files || 0, 'file', 'files')})` : '', '.'),
          h('p', { text: `The criteria were written for the imported code. Link the new head to v${approved} only if you want to review the new revision.` })))
        : callout('warn', 'The imported PR could not be re-checked', h('p', { text: rl.message || 'GitHub could not be reached.' })),
      h('div', { class: 'card-actions' }, confirmBtn));
  }

  // ---- linked PRs: one card per PR (live link); older heads / older-version links fold under it.
  const reviewsByLink = (id) => reviews.filter((v) => v.link_id === id);
  const critCount = (n) => ((versions.find((v) => v.n === n) || {}).criteria || []).length;
  const prKey = (l) => (l.pr && l.pr.url) || l.id;
  const liveFor = new Map(); // pr url -> newest link not superseded by a newer head
  links.forEach((l) => { if (!l.superseded_by) liveFor.set(prKey(l), l); });
  const liveLinks = [...liveFor.values()].reverse();
  const orphans = links.filter((l) => !liveFor.has(prKey(l))); // defensive: chain with no live link
  const earlierOf = (live) => links.filter((l) => l !== live && prKey(l) === prKey(live)).reverse();
  const prMeta = (pr, l) => h('div', { class: 'pr-meta' },
    h('span', { class: 'mono', text: `${pr.owner || ''}/${pr.repo || ''}` }),
    h('span', {}, 'head ', h('code', { class: 'sha', title: pr.head_sha || '', text: shortSha(pr.head_sha) })),
    h('span', { class: 'diffstat' }, h('span', { class: 'add', text: `+${pr.additions ?? 0}` }), ' ', h('span', { class: 'del', text: `−${pr.deletions ?? 0}` })),
    pr.changed_files != null ? h('span', {}, plural(pr.changed_files, 'file', 'files')) : null,
    pr.author_login ? h('span', {}, `by ${pr.author_login}`) : null,
    h('span', {}, 'linked ', time(l.linked_at)));
  const startReview = (l, btn) => busy(btn, async () => {
    const res = await api.startReview(r.id, l.id);
    state.invalidateSearch();
    ctx.navigate(`/reviews/${res.review.id}`);
  });

  const earlierItem = (l) => {
    const pr = l.pr || {};
    const by = l.superseded_by ? links.find((x) => x.id === l.superseded_by) : null;
    const rv = reviewsByLink(l.id);
    const last = rv[rv.length - 1];
    return h('li', { class: 'earlier-item', 'data-testid': 'linked-pr-superseded' },
      h('div', { class: 'earlier-main' },
        h('span', { class: 'earlier-top' },
          h('code', { class: 'sha', title: pr.head_sha || '', text: shortSha(pr.head_sha) }),
          h('span', { class: 'v-tag mono', text: `v${l.version}` }),
          by ? pill('Superseded', 'neutral', { class: 'pill pill-neutral pill-sm', title: `Superseded by head ${shortSha(by.pr && by.pr.head_sha)}` })
            : pill(`Bound to v${l.version}`, 'warn', { class: 'pill pill-warn pill-sm', title: 'An older link of this PR' })),
        h('span', { class: 'small muted' }, by ? `by head ${shortSha(by.pr && by.pr.head_sha)} · ` : '', 'linked ', time(l.linked_at), rv.length ? ` · ${plural(rv.length, 'review', 'reviews')}` : '')),
      last ? linkButton('Open old review', `/reviews/${last.id}`, { kind: 'ghost', size: 'sm' }) : null);
  };

  const liveItem = (l) => {
    const pr = l.pr || {};
    const rv = reviewsByLink(l.id);
    const live = rv.find((v) => !v.stale);
    const prReviews = reviews.filter((v) => { const lk = links.find((x) => x.id === v.link_id); return lk && prKey(lk) === prKey(l); });
    const canRereview = approved != null && l.version === approved && prReviews.length > 0;
    const superseded = approved != null && l.version < approved;
    const noCrit = critCount(l.version) === 0;
    // Primary: open the current review, or start the first one.
    let primary;
    if (live) primary = linkButton('Open review', `/reviews/${live.id}`, { kind: 'primary', size: 'sm', icon: 'reviews' });
    else {
      primary = button('Start review', { kind: 'primary', size: 'sm', icon: 'reviews' });
      if (noCrit) { primary.disabled = true; primary.title = `v${l.version} has no criteria to review against`; }
      primary.addEventListener('click', () => startReview(l, primary));
    }
    const rereviewBtn = canRereview ? button('Re-review (fetch latest commits)', { kind: 'secondary', size: 'sm', icon: 'refresh', attrs: { title: 'Fetch the PR head again; a moved head gets a new review' } }) : null;
    if (rereviewBtn) rereviewBtn.addEventListener('click', () => busy(rereviewBtn, () => doRereview(ctx, r.id, l.id)));
    const menuItems = [
      live && !noCrit ? { label: 'Start another review', icon: 'reviews', onClick: (_, trig) => startReview(l, trig) } : null,
      l.fixture && fixturesOn ? {
        label: 'Simulate fix push (fixture)', icon: 'flask', extra: fixturePill('Fixture only: moves the fixture PR to its labelled fix revision. No real repository changes.'),
        title: 'Moves the fixture PR to its labelled fix revision. No real repository changes.',
        onClick: (_, trig) => busy(trig, async () => {
          const res = await api.fixturePush(pr.url);
          toast(`Fixture PR head moved to ${shortSha(res.head_sha)} (simulated fix push). Press Re-review to review the new head.`, 'success');
          ctx.rerender();
        }),
      } : null,
    ].filter(Boolean);
    const more = menuItems.length ? menuButton('More', menuItems, { kind: 'ghost', size: 'sm', ariaLabel: `More actions for #${pr.number ?? ''}`.trim(), menuLabel: 'More actions' }) : null;
    const earlier = earlierOf(l);
    const allHeads = earlier.every((x) => x.superseded_by);
    return h('li', { class: 'pr-item', 'data-testid': 'linked-pr' },
      h('div', { class: 'pr-head' },
        h('span', { class: ['pr-state', `pr-state-${pr.state || 'open'}`] }, icon('pr')),
        h('div', { class: 'pr-title-wrap' },
          h('div', { class: 'pr-title' }, h('span', { text: pr.title || pr.url }), h('span', { class: 'pr-num', text: pr.number != null ? ` #${pr.number}` : '' })),
          prMeta(pr, l))),
      h('div', { class: 'pr-foot' },
        h('div', { class: 'pr-tags' },
          pill(`Bound to v${l.version}`, superseded ? 'warn' : 'info', { icon: 'lock', title: superseded ? `v${approved} is now approved; this link still points at v${l.version}` : `Reviewed against v${l.version}` }),
          superseded ? pill(`v${approved} approved since`, 'warn') : null,
          l.fixture ? fixturePill() : null,
          noCrit ? h('span', { class: 'pr-note', text: approved != null && approved > l.version ? `v${l.version} has no criteria. Link the PR again to bind it to v${approved}.` : `v${l.version} has no criteria. Add criteria, approve, then link the PR again.` }) : null,
          pr.url && /^https:/.test(pr.url) ? h('a', { class: 'link-ext', href: pr.url, target: '_blank', rel: 'noopener noreferrer' }, 'GitHub', icon('external')) : null),
        h('div', { class: 'pr-actions' }, primary, rereviewBtn, more)),
      earlier.length ? h('details', { class: 'pr-earlier', 'data-testid': 'earlier-heads' },
        h('summary', {}, icon('chevron', 'details-chev'), h('span', { text: `${allHeads ? 'Earlier heads' : 'Earlier links'} (${earlier.length})` })),
        h('ul', { class: 'earlier-list' }, earlier.map(earlierItem))) : null);
  };

  const linkedCard = card({ class: 'card-list card-menus' },
    cardHeader('Linked pull requests', { sub: links.length ? null : 'None yet.' }),
    links.length ? h('ul', { class: 'pr-list' }, liveLinks.map(liveItem), orphans.length ? h('li', { class: 'pr-item' }, h('ul', { class: 'earlier-list' }, orphans.map(earlierItem))) : null)
      : h('div', { class: 'pr-empty' }, icon('pr'), h('span', { text: approved == null ? 'Approve a version, code with your agent, then link the PR here.' : 'Waiting for a PR. Code with your agent, then paste the PR URL above.' })));

  // ---- reviews
  const reviewsCard = reviews.length ? card({ class: 'card-list request-reviews' },
    cardHeader('Reviews'),
    h('div', { class: 'rows' }, reviews.map((v) => h('a', { class: 'row', href: `/reviews/${v.id}`, 'data-link': '' },
      h('span', { class: 'row-icon' }, icon('reviews')),
      h('span', { class: 'row-main' }, h('span', { class: 'row-title' }, `Review against v${v.version}`), h('span', { class: 'row-meta' }, h('code', { class: 'sha', text: shortSha(v.head_sha) }), time(v.created_at))),
      h('span', { class: 'row-tags' }, reviewStaleKind(v) === 'superseded' ? pill('Superseded', 'neutral', { title: v.stale_reason || '' }) : v.stale ? pill('Stale', 'danger', { title: v.stale_reason || '' }) : pill(v.status === 'done' ? 'Done' : 'Open', v.status === 'done' ? 'ok' : 'info')),
      icon('chevron', 'row-chev'))))) : null;

  // ---- unresolved findings (KAN-140): new + still present on the latest review of each PR
  const CHANGE = { new: ['New', 'warn'], 'still-present': ['Still present', 'danger'] };
  const unresolvedCard = reviews.length ? card({ class: 'card-list unresolved-card', 'data-testid': 'unresolved' },
    cardHeader('Unresolved', { icon: 'alert', sub: 'Findings still open on the latest review: new on that head, or still present since the head before.' }),
    unresolved.length ? h('ul', { class: 'unresolved-list' }, unresolved.map((f) => {
      const [lbl, kind] = CHANGE[f.change] || ['New', 'warn'];
      return h('li', { class: 'unresolved-item', 'data-testid': 'unresolved-item' },
        h('div', { class: 'ev-line' },
          pill(lbl, kind, { class: `pill pill-${kind} pill-sm` }),
          f.criterion_id ? h('span', { class: 'crit-id mono', text: f.criterion_id }) : null,
          f.fixture || f.kind === 'fixture' ? h('span', { class: 'pill pill-fixture pill-sm' }, icon('flask'), 'Fixture') : null,
          h('span', { class: 'small muted', text: f.label || f.kind }),
          f.file ? h('a', { class: 'line-ref mono', href: `/reviews/${f.review_id}`, 'data-link': '', text: `${f.file}${f.line != null ? ':' + f.line : ''}` }) : null),
        h('p', { class: 'ev-text', text: f.text }),
        h('p', { class: 'small muted' }, 'on head ', h('code', { class: 'sha', text: shortSha(f.head_sha) }), f.review_stale ? ' · review stale' : ''));
    })) : h('p', { class: 'pr-empty', text: 'No unresolved findings on the latest review.' })) : null;

  // ---- review history (KAN-140): heads, dates, coverage, oldest first
  const historyCard = history.length ? card({ class: 'timeline-card', 'data-testid': 'review-history' },
    cardHeader('Review history', { sub: 'Each head of each PR gets its own review. Older heads stay, marked superseded.' }),
    h('ol', { class: 'timeline' }, history.map((e) => {
      const cv = e.coverage || {};
      const fc = e.finding_changes || { new: 0, still_present: 0, resolved: 0 };
      const kind = reviewStaleKind(e);
      const status = e.stale_reason || (kind === 'superseded' ? 'Superseded by a newer head' : 'Requirements changed');
      return h('li', { class: ['tl-item', !e.stale && 'is-current'], 'data-testid': 'history-item' },
        h('span', { class: 'tl-dot', 'aria-hidden': 'true' }, !e.stale ? icon('check') : null),
        h('a', { class: 'tl-body', href: `/reviews/${e.review_id}`, 'data-link': '' },
          h('span', { class: 'tl-top' },
            h('code', { class: 'sha', title: e.head_sha || '', text: shortSha(e.head_sha) }),
            h('span', { class: 'v-tag mono', text: `v${e.version}` }),
            e.stale ? pill(kind === 'superseded' ? 'Superseded' : 'Stale', kind === 'superseded' ? 'neutral' : 'danger', { class: `pill pill-${kind === 'superseded' ? 'neutral' : 'danger'} pill-sm` }) : pill('Current', 'ok', { class: 'pill pill-ok pill-sm' })),
          h('span', { class: 'tl-meta' }, time(e.created_at), ` · ${cv.supported || 0} supported · ${cv.gap || 0} gap · ${cv.open || 0} open`),
          h('span', { class: 'tl-meta hist-changes', text: e.previous_review_id ? `${fc.resolved} resolved · ${fc.still_present} still present · ${fc.new} new` : plural(fc.new, 'finding', 'findings') }),
          e.stale ? h('span', { class: 'tl-meta hist-status', text: status }) : null));
    }))) : null;

  // ---- timeline
  const timeline = card({ class: 'timeline-card', 'data-testid': 'version-timeline' },
    cardHeader('Versions', { sub: 'Immutable. Editing adds a version.' }),
    h('ol', { class: 'timeline' }, [...versions].reverse().map((v) => h('li', { class: ['tl-item', v.n === shownV.n && 'is-current', v.approved_at && 'is-approved'] },
      h('span', { class: 'tl-dot', 'aria-hidden': 'true' }, v.approved_at ? icon('check') : null),
      h('a', { class: 'tl-body', href: v.n === latest.n ? `/requests/${r.id}` : `/requests/${r.id}?v=${v.n}`, 'data-link': '', 'aria-current': v.n === shownV.n ? 'true' : null },
        h('span', { class: 'tl-top' },
          h('span', { class: 'v-tag mono', text: `v${v.n}` }),
          v.n === latest.n ? h('span', { class: 'tl-latest', text: 'Latest' }) : null,
          v.approved_at ? pill('Approved', 'ok', { class: 'pill pill-ok pill-sm' }) : v.n === latest.n ? pill('Awaiting approval', 'warn', { class: 'pill pill-warn pill-sm' }) : pill(`Replaced by v${v.n + 1}`, 'neutral', { class: 'pill pill-neutral pill-sm' })),
        h('span', { class: 'tl-digest mono', title: v.digest || '', text: shortDigest(v.digest) }),
        h('span', { class: 'tl-meta' }, `${plural((v.criteria || []).length, 'criterion', 'criteria')} · `, time(v.created_at), v.approved_at ? h('span', { title: fullDate(v.approved_at) }, ' · approved') : null))))),
    h('div', { class: 'tl-edit' },
      h('p', { class: 'field-hint', text: (r.links || []).length || reviews.length ? 'Linked PRs stay bound to their version; reviews of older versions become stale.' : 'Earlier versions stay exactly as saved.' })));

  const details = card({ class: 'details-card' },
    cardHeader('Details'),
    kv([
      ['Mode', isRetro ? h('span', { class: 'retro-text', text: 'Retrospective' }) : 'Pre-coding'],
      ['Origin', h('span', { 'data-testid': 'request-origin' }, isRetro ? h('span', { class: 'retro-text', text: RETRO_TEXT }) : 'Pre-coding — written before the change',
        isRetro && r.imported ? h('span', { class: 'small muted' }, ' · imported ', h('span', { class: 'mono', text: r.imported.pr_url }), ' at head ', h('code', { class: 'sha', text: shortSha(r.imported.head_sha) })) : null)],
      ['Repository', repo ? h('span', { class: 'mono', text: repo.full_name }) : (r.repo_id ? h('span', { class: 'mono', text: r.repo_id }) : h('span', { class: 'muted', text: 'None' }))],
      ['Created', h('span', { title: fullDate(r.created_at), text: fullDate(r.created_at) })],
      ['ID', h('code', { class: 'mono small', text: r.id })],
    ]));

  const prDesc = isRetro ? prDescriptionFor(r, links[0]) : null;
  return h('div', { class: 'page' },
    pageHeader({
      eyebrow: h('a', { href: '/requests', 'data-link': '', class: 'crumb' }, icon('chevron', 'crumb-back'), 'Requests'),
      title: r.title,
      badges: [isRetro ? retroLabel() : null, r.fixture ? fixturePill() : null, stateBadge(r)],
      actions: linkButton(`Edit (creates v${latest.n + 1})`, `/requests/${r.id}/edit`, { kind: 'secondary', icon: 'layers' }),
    }),
    h('div', { class: 'grid-2' },
      h('div', { class: 'col' },
        isRetro ? retroCallout() : null,
        isRetro ? prDescriptionBox(prDesc) : null,
        versionCard, retroCard, linkCard, linkedCard, unresolvedCard, reviewsCard),
      h('div', { class: 'col col-side' }, timeline, historyCard, details)));
}
