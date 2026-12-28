import { h, icon, time, mount, shortSha, shortDigest, fullDate, nextId } from '../dom.js';
import { api, latestVersion, requestState } from '../api.js';
import { state } from '../state.js';
import {
  pageHeader, card, cardHeader, emptyState, button, linkButton, busy, toast, fixturePill, retroLabel, pill,
  field, callout, kv, inlineError, RETRO_TEXT, menuButton,
} from '../ui.js';
import { requestRow, stateBadge, STEPS } from './overview.js';
import { plainPrText, plural, reviewStaleKind } from '../text.js';
import { requestActionState, prActionState, latestReviewOf, newestInChain, ACTION_LABEL } from '../next-action.js';
import { findingCategory, countCategories, categorySummary } from '../categories.js';

// Senior 11227 #2: the Worker tags each unresolved entry; an older response without `category` is classified the same way.
const catOf = (f) => f.category || findingCategory(f, f.human_state ?? undefined);
const DECIDED_TEXT = { supported: 'Supported', gap: 'Gap', 'not-applicable': 'Not applicable' };
const needText = (n) => `${n} ${n === 1 ? 'needs' : 'need'} a decision`;

export const NEW_REQUEST_SUB = 'Write down what the change must do — before any code exists.';

// ================================================================ list
// KAN-153 phase 3: an aligned table (request, repository, status, outstanding, last activity, next step).
import { REQUEST_COLS, tableHead, filterNav, listError, filteredEmpty, groupReviews } from './overview.js';
const FILTERS = [['all', 'All'], ['awaiting', 'Awaiting approval'], ['approved', 'Approved, no PR'], ['linked', 'PR linked'], ['retrospective', 'Retrospective']];
const REQUEST_FILTER = {
  all: () => true,
  awaiting: (r) => ['awaiting_approval', 'needs_criteria'].includes(requestState(r)),
  approved: (r) => requestState(r) === 'approved',
  linked: (r) => requestState(r) === 'linked',
  retrospective: (r) => r.mode === 'retrospective',
};

export async function requestsListView(ctx) {
  ctx.setTitle('Requests');
  const importBtn = linkButton('Import a PR', '/import', { kind: 'secondary', icon: 'import' });
  const newBtn = linkButton('New request', '/requests/new', { kind: 'primary', icon: 'plus' });
  const page = (actions, ...body) => h('div', { class: 'page pg-list' }, pageHeader({ title: 'Requests', subtitle: 'What each change must do, written before the code (or after it, for imports).', actions }), ...body);
  let data;
  try {
    const [rq, rv, rp] = await Promise.all([api.requests(), api.reviews(), api.repos().catch(() => null)]);
    data = { requests: (rq.requests || []).filter((r) => !r.archived), reviews: rv.reviews || [], repos: (rp && rp.repos) || [] };
  } catch (e) {
    return page([importBtn, newBtn], listError(ctx, e));
  }
  const { requests, reviews, repos } = data;
  if (!requests.length) {
    return page([importBtn], emptyState({
      title: 'No requests yet',
      body: 'A request says what the change must do and how you will check it. Write it before the code exists, approve it, then link the pull request.',
      actions: linkButton('New request', '/requests/new', { kind: 'primary', icon: 'plus' }),
      attrs: { 'data-testid': 'requests-empty' },
    }));
  }
  const filter = REQUEST_FILTER[ctx.query.filter] ? ctx.query.filter : 'all';
  const shown = requests.filter(REQUEST_FILTER[filter]);
  const byReq = groupReviews(reviews);
  const nav = filterNav('Filter requests', '/requests', FILTERS, filter, (k) => requests.filter(REQUEST_FILTER[k]).length);
  const body = shown.length
    ? h('div', { class: 'table pg-table', role: 'list', 'aria-label': 'Requests' }, tableHead('pg-requests', REQUEST_COLS),
      shown.map((r) => { const row = requestRow(r, { reviews: byReq.get(r.id) || [], repos }); row.setAttribute('role', 'listitem'); return row; }))
    : filteredEmpty('requests', '/requests');
  return page([importBtn, newBtn], nav, body);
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
    // KAN-152 M3: replace every row (a draft filling the editor); ids are new, so the server assigns C1, C2…
    set: (items) => { rows = items.length ? items.map((t) => (kind === 'criteria' ? { id: null, text: t } : { text: t })) : Array.from({ length: Math.max(1, minRows) }, blank); draw(); },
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

  // KAN-152 M3: "Draft criteria from a sentence" — only when the server reports the flag on (off everywhere today), only
  // for a new request. The draft fills the editor below; nothing is saved until Save, and approval stays a separate step.
  let drafted = false;
  let draftBlock = null;
  if (!editing && state.session && state.session.draft_enabled) {
    const intentId = nextId('intent');
    const intentInput = h('textarea', { id: intentId, class: 'input textarea', rows: '2', maxlength: '500', placeholder: 'e.g. Add a shipping charge to invoices without changing tax rounding.' });
    const intentErr = h('p', { class: 'field-error', role: 'alert' });
    const draftNote = h('div', { 'aria-live': 'polite' });
    const draftBtn = button('Draft criteria', { kind: 'secondary', icon: 'sparkle' });
    draftBtn.addEventListener('click', () => {
      intentErr.textContent = '';
      const intent = intentInput.value.trim();
      if (!intent) { intentErr.textContent = 'Describe the change in one sentence first.'; intentInput.focus(); return; }
      busy(draftBtn, async () => {
        try {
          const res = await api.draftCriteria({ intent });
          crit.set(res.draft.criteria.map((c) => c.text));
          excl.set(res.draft.exclusions || []);
          pathsInput.value = (res.draft.allowed_paths || []).join('\n');
          desc.value = res.intent; // the user's sentence, verbatim
          drafted = true;
          mount(draftNote, callout('info', 'Draft — edit before approving', h('span', {},
            'These rows were drafted from your sentence. Edit, add or delete them, then Save. Nothing is saved yet, and you still approve the version yourself.',
            res.draft.notes ? h('span', { class: 'draft-notes' }, ' Assumptions: ', res.draft.notes) : null), { 'data-testid': 'draft-callout' }));
        } catch (e) { intentErr.textContent = e.message || 'Drafting failed. Write the criteria yourself, or try again.'; }
      });
    });
    draftBlock = h('div', { class: 'draft-block', 'data-testid': 'draft-block' },
      field({ label: 'Describe the change in one sentence', id: intentId, input: intentInput, error: intentErr, hint: 'Optional. Cadence drafts criteria you can edit; it sees file names, never your code.' }),
      h('div', { class: 'form-actions form-actions-start' }, draftBtn), draftNote);
  }
  const form = h('form', { class: 'editor', novalidate: true },
    draftBlock,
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
      const body = { description: desc.value.trim(), criteria, exclusions: excl.values(), allowed_paths: pathsInput.value.split('\n').map((x) => x.trim()).filter(Boolean), ...(drafted && !editing ? { source: 'drafted' } : {}) };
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

// ================================================================ detail (KAN-153)
// Reading order: repository + linked PRs, title, approval status / version / current head, the one next
// action, outstanding findings, the request as a document (description, criteria, exclusions, allowed
// files), then a quiet rail: versions, reviews, technical details.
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

// Re-review a link (KAN-140): a moved head opens the new review; an unchanged head says so.
export async function doRereview(ctx, requestId, linkId) {
  const res = await api.rereview(requestId, linkId);
  state.invalidateSearch();
  if (!res.changed) { toast(`PR head unchanged (${shortSha(res.head_sha)}); nothing new to review.`, 'info'); return; }
  const fc = (res.review && res.review.finding_changes) || { resolved: 0, still_present: 0, new: 0 };
  toast(`Re-reviewed at head ${shortSha(res.head_sha)}: ${fc.resolved} resolved, ${fc.still_present} still present, ${fc.new} new${fc.not_rechecked ? `, ${fc.not_rechecked} not re-checked on this head` : ''}. Earlier decisions are hints only.`, 'success');
  ctx.navigate(`/reviews/${res.review.id}`);
}

// KAN-152: one plain line about the newest automatic re-review of this PR.
function autoNote(a, last) {
  if (!a) return null;
  const at = a.at ? time(a.at) : null;
  if (a.status === 'done' && a.review_id && last && last.id === a.review_id) {
    return h('p', { class: 'next-note auto-note', 'data-testid': 'auto-rereview' }, icon('refresh'), h('span', { text: `Re-reviewed automatically on ${shortSha(a.head_sha)}` }), at ? ' · ' : null, at);
  }
  if (a.status === 'queued') return h('p', { class: 'next-note auto-note', 'data-testid': 'auto-rereview' }, icon('clock'), h('span', { text: `Automatic re-review queued for head ${shortSha(a.head_sha)}.` }));
  if (a.status === 'failed' || a.status === 'skipped') {
    const lead = a.status === 'failed' ? 'Automatic re-review failed: ' : 'Automatic re-review skipped: ';
    const tail = /Press Re-review/.test(a.reason || '') ? '' : ' Press Re-review to try again.';
    return h('p', { class: 'next-note auto-note auto-note-warn', 'data-testid': 'auto-rereview' }, icon('alert'), h('span', { text: `${lead}${a.reason || 'it did not run.'}${tail}` }), at ? ' · ' : null, at);
  }
  return null;
}

const status = (kind, ic, text, attrs = {}) => h('span', { class: `status status-${kind}`, ...attrs }, icon(ic), h('span', { text }));
const FINDING_KIND = (f) => (f.fixture || f.kind === 'fixture' ? 'Fixture example' : f.kind === 'ai' ? 'AI finding (advisory)' : f.kind === 'check' ? 'Test check (deterministic)' : f.label || 'Rule (heuristic)');
export const findingHref = (f) => `/reviews/${f.review_id}?c=${encodeURIComponent(f.criterion_id || '')}${f.file ? `&line=${encodeURIComponent(`${f.file}:${f.line ?? ''}`)}` : ''}`;
const copyButton = (value, label) => {
  const b = h('button', { class: 'icon-btn icon-btn-sm', type: 'button', 'aria-label': label, title: label }, icon('copy'));
  b.addEventListener('click', () => {
    let p = null;
    try { p = navigator.clipboard && navigator.clipboard.writeText(value); } catch { p = null; }
    if (p && p.then) p.then(() => toast('Copied.', 'success'), () => toast('Copy blocked by your browser. Select the text and copy it manually.', 'info'));
    else toast('Copy blocked by your browser. Select the text and copy it manually.', 'info');
  });
  return b;
};

function versionDocument(v, { annotate } = {}) {
  const paths = v.allowed_paths || [];
  return h('div', { class: 'version-body doc' },
    h('section', { class: 'section', 'aria-labelledby': 'doc-request' },
      h('h2', { class: 'section-title', id: 'doc-request', text: 'Original request' }),
      v.description ? h('p', { class: 'doc-prose', text: v.description }) : h('p', { class: 'doc-empty', text: 'No description.' })),
    h('section', { class: 'section', 'aria-labelledby': 'doc-criteria' },
      h('h2', { class: 'section-title', id: 'doc-criteria', text: 'Acceptance criteria' }),
      (v.criteria || []).length
        ? h('ol', { class: 'crit-list criteria-list' }, v.criteria.map((c) => h('li', { id: `req-${c.id}` },
          h('span', { class: 'crit-id', text: c.id }), h('span', { class: 'crit-text', text: c.text }), annotate ? annotate(c) : null)))
        : h('p', { class: 'doc-empty', text: 'No criteria yet.' })),
    h('div', { class: 'doc-sub' },
      h('section', { 'aria-labelledby': 'doc-excl' },
        h('h3', { class: 'subhead', id: 'doc-excl', text: 'Exclusions' }),
        (v.exclusions || []).length ? h('ul', { class: 'excl-list' }, v.exclusions.map((x) => h('li', {}, h('span', { text: x }))))
          : h('p', { class: 'doc-empty', text: 'None.' })),
      h('section', { 'aria-labelledby': 'doc-paths' },
        h('h3', { class: 'subhead', id: 'doc-paths', text: 'Allowed files' }),
        h('div', { 'data-testid': 'allowed-paths' }, paths.length
          ? h('ul', { class: 'excl-list paths-list' }, paths.map((x) => h('li', {}, icon('folder', 'icon-folder'), h('span', { class: 'mono', text: x }))))
          : h('p', { class: 'scope-unknown', text: 'No file limits specified · Scope unknown' })))));
}

export async function requestDetailView(ctx) {
  const data = await api.request(ctx.params.id);
  const { request: r, reviews = [], history } = data;
  // KAN-152: latest automatic re-review per PR ({pr_key, status, head_sha, at, reason}).
  const autoOf = (l) => {
    const k = l && l.pr ? `${l.pr.owner}/${l.pr.repo}#${l.pr.number}`.toLowerCase() : null;
    return (data.auto_rereview || []).find((x) => x.pr_key === k) || null;
  };
  const unresolved = Array.isArray(data.unresolved) ? data.unresolved : null; // missing ≠ zero findings
  ctx.setTitle(r.title);
  const versions = r.versions || [];
  const latest = versions[versions.length - 1];
  const viewN = Number(ctx.query.v) || latest.n;
  const shownV = versions.find((v) => v.n === viewN) || latest;
  const approved = r.approved_version;
  const approvedV = versions.find((v) => v.n === approved) || null;
  const isRetro = r.mode === 'retrospective';
  const signedIn = !!(state.session && state.session.auth && state.session.auth.signed_in);
  const sampleMode = !signedIn && (!state.session || state.session.fixtures_enabled !== false);
  const fixturesOn = !state.session || state.session.fixtures_enabled !== false;
  const repo = r.repo_id ? await api.repos().then((x) => (x.repos || []).find((p) => p.id === r.repo_id)).catch(() => null) : null;
  const links = r.links || [];
  const prKey = (l) => (l.pr && l.pr.url) || l.id;
  const liveFor = new Map();
  links.forEach((l) => { if (!l.superseded_by) liveFor.set(prKey(l), l); });
  const liveLinks = [...liveFor.values()].sort((a, b) => ((a.pr && a.pr.number) ?? 0) - ((b.pr && b.pr.number) ?? 0));
  const orphans = links.filter((l) => !liveFor.has(prKey(l)));
  const earlierOf = (live) => links.filter((l) => l !== live && prKey(l) === prKey(live)).reverse();
  const critCount = (n) => ((versions.find((v) => v.n === n) || {}).criteria || []).length;
  const reqState = requestActionState({ latestN: latest.n, approvedN: approved, liveLinks });
  // One primary action on the page: the request's own (draft / no PR) or the most urgent PR row.
  const URGENCY = { changed: 0, rebind: 1, current_out: 2, linked: 3, current: 4, superseded: 5 };
  const rank = (l) => { const st = prActionState({ link: l, approvedN: approved, reviews }); return URGENCY[st === 'current' && (Array.isArray(data.unresolved) ? data.unresolved : []).some((f) => catOf(f) !== 'decided' && reviews.some((v) => v.id === f.review_id && v.link_id === l.id)) ? 'current_out' : st] ?? 9; };
  const primaryLink = reqState ? null : [...liveLinks].sort((a, b) => rank(a) - rank(b))[0];
  const hist = Array.isArray(history) ? history : null;

  // ---- approve (draft)
  const canApprove = approved !== latest.n && (latest.criteria || []).length > 0;
  const approveBtn = button(`Review and approve v${latest.n}`, { kind: 'primary', icon: 'check', attrs: { 'data-testid': 'approve' } });
  if (!canApprove) { approveBtn.disabled = true; approveBtn.title = `v${latest.n} has no acceptance criteria yet`; }
  approveBtn.addEventListener('click', () => busy(approveBtn, async () => {
    const res = await api.approve(r.id, latest.n);
    const rl = res && res.retro_link;
    if (rl && rl.status === 'linked') toast(`v${latest.n} approved. The imported PR is unchanged (head ${shortSha(rl.head_sha)}) and was linked to v${latest.n} automatically.`, 'success');
    else if (rl && rl.status === 'head-changed') toast(`v${latest.n} approved. The imported PR has new commits; check the new revision and confirm to link it.`, 'info');
    else if (rl && rl.status === 'error') toast(`v${latest.n} approved. The imported PR could not be re-checked: ${rl.message || 'try again'}`, 'info');
    else toast(`v${latest.n} approved. Linked PRs are now reviewed against it.`, 'success');
    ctx.rerender();
  }));

  // ---- link form (primary when approved with no PR; "Link another PR" once linked)
  const prId = nextId('pr');
  const linkInput = h('input', { id: prId, class: 'input mono-input', type: 'text', placeholder: 'https://github.com/owner/repo/pull/123', autocomplete: 'off', spellcheck: 'false', disabled: approved == null, 'aria-describedby': `${prId}-hint` });
  const linkBtn = button('Link pull request', { kind: reqState === 'approved_no_pr' ? 'primary' : 'secondary', type: 'submit', icon: 'link', attrs: { disabled: approved == null } });
  const linkErr = h('p', { class: 'field-error', role: 'alert', 'data-testid': 'link-error' });
  const linkForm = h('form', { class: 'link-form', novalidate: true },
    h('label', { class: 'field-label', for: prId, text: 'Pull request URL' }),
    h('div', { class: 'input-row' }, linkInput, linkBtn),
    linkErr,
    h('p', { class: 'field-hint', id: `${prId}-hint` },
      approved == null
        ? h('span', { class: 'hint-locked' }, icon('lock'), h('span', { text: 'Approve a version before linking a PR' }), h('span', { text: '. The PR is reviewed against the approved version.' }))
        : h('span', {}, `New links bind to v${approved}, the approved version. ${signedIn ? 'Public GitHub PRs only.' : 'Demo workspace: sample PRs only; real PRs need a GitHub sign-in.'}`,
          sampleMode ? [' Try ', h('button', { type: 'button', class: 'link-btn mono', onclick: () => { linkInput.value = 'fixture:invoice-js#1'; linkInput.focus(); } }, 'fixture:invoice-js#1'), '.'] : null)));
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
  const linkBox = reqState === 'approved_no_pr'
    ? h('div', { class: 'link-inline', 'data-testid': 'link-pr' }, linkForm)
    : h('details', { class: 'link-another', 'data-testid': 'link-pr' },
      h('summary', {}, icon('plus'), h('span', { text: liveLinks.length ? 'Link another PR' : 'Link a pull request' })), linkForm);

  // ---- retrospective re-link (ruling 11175 B): a moved head waits for an explicit confirmation.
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
    retroCard = h('div', { class: 'retro-relink-card', 'data-testid': 'retro-relink' },
      rl.status === 'head-changed'
        ? callout('warn', 'The imported PR has a new revision', h('div', {},
          h('p', {}, 'Imported at head ', h('code', { class: 'sha', title: rl.previous_head_sha || '', text: shortSha(rl.previous_head_sha) }), '; the PR is now at head ', h('code', { class: 'sha', title: rl.head_sha || '', text: shortSha(rl.head_sha) }),
            prs.additions != null ? ` (+${prs.additions} −${prs.deletions}, ${plural(prs.changed_files || 0, 'file', 'files')})` : '', '.'),
          h('p', { text: `The criteria were written for the imported code. Link the new head to v${approved} only if you want to review the new revision.` }),
          h('div', { class: 'next-actions' }, confirmBtn)))
        : callout('warn', 'The imported PR could not be re-checked', h('div', {}, h('p', { text: rl.message || 'GitHub could not be reached.' }), h('div', { class: 'next-actions' }, confirmBtn))));
  }

  // ---- one row per live PR, each with its own head and action
  const startReview = (l, btn) => busy(btn, async () => {
    const res = await api.startReview(r.id, l.id);
    // KAN-139 11350: a repeat for the same head, base and diff returns the existing review (200, created: false).
    if (res.created === false) toast('This PR head already has a review. Opened it; your decisions are kept.', 'info');
    state.invalidateSearch();
    ctx.navigate(`/reviews/${res.review.id}`);
  });
  const outstandingFor = (l) => (unresolved || []).filter((f) => reviews.some((v) => v.id === f.review_id && v.link_id === l.id));
  const earlierItem = (l) => {
    const pr = l.pr || {};
    const by = l.superseded_by ? links.find((x) => x.id === l.superseded_by) : null;
    const rv = reviews.filter((v) => v.link_id === l.id);
    const last = rv[0];
    return h('li', { class: 'earlier-item', 'data-testid': 'linked-pr-superseded' },
      h('div', { class: 'earlier-main' },
        h('span', { class: 'earlier-top' },
          h('code', { class: 'sha', title: pr.head_sha || '', text: shortSha(pr.head_sha) }),
          h('span', { class: 'mono', text: `v${l.version}` }),
          by ? status('muted', 'refresh', 'Superseded', { title: `Superseded by head ${shortSha(by.pr && by.pr.head_sha)}` }) : status('warn', 'alert', `Bound to v${l.version}`, { title: 'An older link of this PR' })),
        h('span', {}, by ? `by head ${shortSha(by.pr && by.pr.head_sha)} · ` : '', 'linked ', time(l.linked_at), rv.length ? ` · ${plural(rv.length, 'review', 'reviews')}` : '')),
      last ? linkButton('Open old review', `/reviews/${last.id}`, { kind: 'ghost', size: 'sm' }) : null);
  };
  const prRow = (l) => {
    const pr = l.pr || {};
    const st = prActionState({ link: l, approvedN: approved, reviews });
    const last = latestReviewOf(l, reviews);
    const noCrit = critCount(l.version) === 0;
    const outstanding = outstandingFor(l);
    const asPrimary = l === primaryLink;
    const kind = asPrimary ? 'primary' : 'secondary';
    let primary = null; let note = null;
    const secondary = [];
    if (st === 'linked') {
      primary = button(ACTION_LABEL.linked, { kind, size: 'sm', icon: 'reviews', attrs: { title: 'Fetches the diff at this head and runs the rule checks. No AI model is called.' } });
      if (noCrit) { primary.disabled = true; primary.title = `v${l.version} has no criteria to review against`; }
      primary.addEventListener('click', () => startReview(l, primary));
      note = noCrit ? (approved != null && approved > l.version ? `v${l.version} has no criteria. Link the PR again to bind it to v${approved}.` : `v${l.version} has no criteria. Add criteria, approve, then review.`) : null;
    } else if (st === 'current') {
      primary = linkButton(ACTION_LABEL.current, `/reviews/${last.id}`, { kind, size: 'sm', icon: 'reviews' });
    } else if (st === 'changed') {
      primary = button(ACTION_LABEL.changed, { kind, size: 'sm', icon: 'refresh', attrs: { title: 'Fetch the new PR head and open a new review. No AI model is called.' } });
      primary.addEventListener('click', () => busy(primary, () => doRereview(ctx, r.id, l.id)));
      note = `${last.stale_reason || 'The PR head moved after this review.'} Re-review opens a new review of the new head; no AI model is called.`;
      secondary.push(linkButton('Open last review', `/reviews/${last.id}`, { kind: 'ghost', size: 'sm' }));
    } else if (st === 'superseded') {
      primary = linkButton(ACTION_LABEL.superseded, `/reviews/${hist ? newestInChain(last.id, hist) : last.superseded_by}`, { kind, size: 'sm', icon: 'reviews' });
    } else if (st === 'rebind') {
      primary = button(`Link to v${approved}`, { kind, size: 'sm', icon: 'link', attrs: { title: `Bind this PR to v${approved}, the approved version` } });
      primary.addEventListener('click', () => busy(primary, async () => { await api.link(r.id, pr.url); toast(`Linked #${pr.number ?? ''} to v${approved}.`, 'success'); ctx.rerender(); }));
      note = `Reviewed against v${l.version}; v${approved} is approved now.`;
      if (last) secondary.push(linkButton('Open last review', `/reviews/${last.id}`, { kind: 'ghost', size: 'sm' }));
    }
    const canRereview = st === 'current' && approved != null && l.version === approved;
    if (canRereview) {
      const rb = button('Re-review', { kind: 'secondary', size: 'sm', icon: 'refresh', attrs: { title: 'Fetch the PR head again; a moved head gets a new review. No AI model is called.' } });
      rb.addEventListener('click', () => busy(rb, () => doRereview(ctx, r.id, l.id)));
      secondary.push(rb);
    }
    const menuItems = [
      last && !noCrit && st !== 'linked' ? { label: 'Start another review', icon: 'reviews', onClick: (_, trig) => startReview(l, trig) } : null,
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
    const more = menuItems.length ? menuButton('More', menuItems, { kind: 'ghost', size: 'sm', ariaLabel: `More actions for #${pr.number ?? ''}`.trim(), menuLabel: 'More actions', caret: false, content: [icon('menu')] }) : null;
    const earlier = earlierOf(l);
    const allHeads = earlier.every((x) => x.superseded_by);
    const stateText = {
      // Senior 11227 #2: "2 findings · 1 needs a decision"; decided cannot-tell / needs-human-review items are not active work.
      linked: status('muted', 'clock', 'Not reviewed'), current: last && categorySummary(countCategories(outstanding)) ? status('warn', 'alert', categorySummary(countCategories(outstanding))) : status('ok', 'check', 'Review current'),
      changed: status('warn', 'refresh', 'Head moved since review'), superseded: status('muted', 'refresh', 'Superseded'), rebind: status('warn', 'alert', `Bound to v${l.version}`),
    }[st];
    return h('li', { class: 'pr-item', 'data-testid': 'linked-pr', 'data-state': st },
      h('div', { class: 'pr-head' },
        h('div', { class: 'pr-title-wrap' },
          h('div', { class: 'pr-title' }, h('span', { class: 'pr-title-text', text: pr.title || pr.url }), pr.number != null ? h('span', { class: 'pr-num', text: `#${pr.number}` }) : null),
          h('div', { class: 'pr-meta' },
            stateText,
            h('span', {}, 'head ', h('code', { class: 'sha', title: pr.head_sha || '', text: shortSha(pr.head_sha) })),
            st !== 'rebind' ? h('span', { title: `Reviewed against v${l.version}` }, `Bound to v${l.version}`) : null,
            h('span', { class: 'diffstat' }, h('span', { class: 'add', text: `+${pr.additions ?? 0}` }), ' ', h('span', { class: 'del', text: `−${pr.deletions ?? 0}` })),
            pr.changed_files != null ? h('span', {}, plural(pr.changed_files, 'file', 'files')) : null,
            last && st === 'current' ? h('span', {}, 'reviewed ', time(last.created_at)) : h('span', {}, 'linked ', time(l.linked_at)),
            l.fixture ? fixturePill() : null,
            pr.url && /^https:/.test(pr.url) ? h('a', { class: 'link-ext', href: pr.url, target: '_blank', rel: 'noopener noreferrer' }, 'GitHub', icon('external')) : null)),
        h('div', { class: 'pr-actions' }, primary, secondary, more || h('span', { class: 'pr-more-slot', 'aria-hidden': 'true' }))),
      note ? h('p', { class: noCrit ? 'pr-note' : 'next-note', text: note }) : null,
      autoNote(autoOf(l), last),
      earlier.length ? h('details', { class: 'pr-earlier', 'data-testid': 'earlier-heads' },
        h('summary', {}, icon('chevron', 'details-chev'), h('span', { text: `${allHeads ? 'Earlier heads' : 'Earlier links'} (${earlier.length})` })),
        h('ul', { class: 'earlier-list' }, earlier.map(earlierItem))) : null);
  };

  // ---- next action block
  let lead = null;
  if (reqState === 'draft') {
    lead = h('div', { class: 'next-lead' },
      h('div', { class: 'next-text' },
        h('span', { class: 'next-title', text: approved == null ? `v${latest.n} is a draft` : `v${latest.n} is a draft; v${approved} is approved` }),
        h('span', { class: 'next-note', text: canApprove ? `Read the request below, then approve. Linked PRs are reviewed against the approved version; v${latest.n} stays exactly as saved.` : 'Add acceptance criteria before approving. Editing creates a new version.' })),
      h('div', { class: 'next-actions' }, approveBtn));
  } else if (reqState === 'approved_no_pr') {
    lead = h('div', { class: 'next-text' },
      h('span', { class: 'next-title', text: 'Link a pull request to this version' }),
      h('span', { class: 'next-note', text: `v${approved} is approved. Code the change with any agent, then link its PR here.` }));
  }
  const next = h('section', { class: 'next', 'aria-label': 'Next step', 'data-testid': 'next-action', 'data-state': reqState || 'pr' },
    isRetro && latest.n === shownV.n && !(latest.criteria || []).length
      ? callout('warn', 'Add acceptance criteria to review this PR', h('span', {}, 'Imported requests start empty. Write the criteria the change should meet, then approve them. ', h('a', { href: `/requests/${r.id}/edit`, 'data-link': '' }, 'Add criteria (creates a new version)')))
      : null,
    lead,
    retroCard,
    links.length ? h('ul', { class: 'pr-list' }, liveLinks.map(prRow), orphans.length ? h('li', { class: 'pr-item' }, h('ul', { class: 'earlier-list' }, orphans.map(earlierItem))) : null) : null,
    linkBox);

  // ---- outstanding findings (latest review of each PR): before any history
  const reviewOf = (id) => reviews.find((v) => v.id === id) || {};
  const findingRow = (f) => {
    const rv = reviewOf(f.review_id);
    const l = links.find((x) => x.id === rv.link_id);
    // KAN-153 follow-up 3: a cannot-tell AI result is not a violation claim, so it is not shown as a new problem.
    // KAN-140 11351: an earlier AI finding carried to this head and not re-checked here: its own state, its prior head and
    // its citation labelled as from that head (never a link into the current diff), never "new" or "resolved".
    const pend = f.change === 'pending';
    const ct = !pend && f.kind === 'ai' && f.status === 'cannot-tell';
    const cat = catOf(f);
    const change = f.review_stale ? status('muted', 'clock', 'From an out-of-date review')
      : pend ? status('muted', 'clock', 'Not re-checked on this head', { 'data-testid': 'finding-not-rechecked', title: 'An earlier AI finding. No AI review of this head has re-checked it yet; it is not new and not resolved.' })
      : ct ? status('muted', 'info', 'AI: cannot tell', { 'data-testid': 'finding-cannot-tell', title: 'The AI could not tell from the shown diff. This is not a finding of a problem; decide the criterion yourself.' })
        : f.change === 'still-present' ? status('warn', 'refresh', 'Still present') : status('warn', 'alert', 'New on this head');
    // Senior 11227 #2: an undecided cannot-tell needs a person's decision; once decided it stays here as evidence.
    const decision = cat === 'decided' ? status('muted', 'user', `Decided: ${DECIDED_TEXT[f.human_state] || f.human_state}`, { 'data-testid': 'finding-decided' })
      : ct && cat === 'needs-decision' ? status('muted', 'user', 'Needs a decision', { 'data-testid': 'finding-needs-decision', title: 'Insufficient evidence: not counted as a finding. Decide the criterion in the review.' }) : null;
    // KAN-131 senior 11213: a KAN-143 gated finding is its own state here — "Needs human review" (icon + text), what the
    // model said, and a link to the finding — never shown as an at-risk finding and never as resolved or passed.
    const nhr = !pend && f.kind === 'ai' && f.status === 'needs-human-review';
    return h('li', { class: ['finding-row', nhr && 'is-needs-review', pend && 'is-not-rechecked'], 'data-testid': 'unresolved-item', ...(nhr ? { 'data-status': 'needs-human-review' } : pend ? { 'data-status': 'not-rechecked' } : {}) },
      f.criterion_id && f.review_id ? h('a', { class: 'crit-id crit-link', href: findingHref(f), 'data-link': '', 'aria-label': `${f.criterion_id}: open the review at this criterion${f.file ? ` and ${f.file}:${f.line ?? ''}` : ''}`, text: f.criterion_id }) : h('span', { class: 'crit-id', text: f.criterion_id || '—' }),
      h('div', { class: 'finding-line' }, change, h('span', { text: FINDING_KIND(f) }), f.fixture || f.kind === 'fixture' ? fixturePill() : null,
        nhr ? status('warn', 'user', 'Needs human review', { 'data-testid': 'finding-needs-review' }) : null, decision,
        // Senior 11227 #3: no stored status (an older record) is unknown; it still counts as a finding.
        !pend && f.kind === 'ai' && f.subkind !== 'unrequested' && f.status == null ? status('muted', 'info', 'AI status: unknown', { 'data-testid': 'finding-status-unknown', title: 'This finding was stored without an AI status. Open it to check.' }) : null),
      nhr ? h('p', { class: 'finding-gate small muted', 'data-testid': 'finding-model-said', text: `Model said: ${f.model_status === 'at-risk' || f.model_status === 'cannot-tell' ? f.model_status : 'at-risk'}${f.gate && f.gate.message ? ` · ${f.gate.message}` : ''}` }) : null,
      h('p', { class: 'finding-text', text: f.text }),
      h('div', { class: 'finding-where' },
        f.file ? h('a', { class: 'line-ref', href: findingHref(f), 'data-link': '', title: 'Open the review at this line', text: `${f.file}${f.line != null ? ':' + f.line : ''}` }) : null,
        pend ? h('span', { 'data-testid': 'prior-head' }, 'found on head ', h('code', { class: 'sha', text: shortSha(f.prior_head_sha) })) : h('span', {}, 'head ', h('code', { class: 'sha', text: shortSha(f.head_sha) })),
        pend && f.prior_citation && f.prior_citation.file ? h('span', { class: 'prior-cite muted', 'data-testid': 'prior-citation', text: `cited ${f.prior_citation.file}${f.prior_citation.line != null ? ':' + f.prior_citation.line : ''} on that head (not current evidence)` }) : null,
        l && l.pr && l.pr.number != null ? h('span', { text: `PR #${l.pr.number}` }) : null,
        rv.version ? h('span', { text: `against v${rv.version}` }) : null,
        // Senior 11212: an explicit action, not only the ID and path links.
        f.criterion_id && f.review_id ? h('a', { class: 'view-finding', href: findingHref(f), 'data-link': '', 'data-testid': 'view-finding', 'aria-label': `View finding ${f.criterion_id}${f.file ? ` at ${f.file}${f.line != null ? ':' + f.line : ''}` : ''} in the review`, text: 'View finding' }) : null));
  };
  const outstanding = reviews.length ? h('section', { class: 'section', 'aria-labelledby': 'out-title', 'data-testid': 'unresolved' },
    h('div', { class: 'section-head' },
      h('h2', { class: 'section-title', id: 'out-title', text: 'Outstanding findings' }),
      h('span', { class: 'section-sub', text: 'Latest review of each PR' })),
    unresolved && unresolved.length ? (() => {
      const k = countCategories(unresolved);
      const text = categorySummary(k) || 'Nothing needs action';
      return h('p', { class: 'unresolved-summary small' }, h('span', { 'data-testid': 'unresolved-summary', text }),
        k.decided ? h('span', { class: 'muted', 'data-testid': 'unresolved-decided', text: ` (${k.decided} decided, kept below as evidence)` }) : null);
    })() : null,
    h('details', { class: 'help', 'data-testid': 'findings-help' },
      h('summary', {}, icon('info'), h('span', { text: 'About these findings' })),
      h('p', { class: 'help-body', text: 'Findings are new or still present on the latest review of each pull request. AI findings and keyword rule hints are advisory: never a pass, never a verdict. Human decisions are yours and are recorded on each criterion in the review. A resolved finding is not a verified pass.' })),
    unresolved == null ? h('p', { class: 'doc-empty', 'data-testid': 'unresolved-unavailable', text: 'Findings could not be loaded. Open the review to see them.' })
      : unresolved.length ? h('ul', { class: 'findings' }, unresolved.map(findingRow))
        : h('p', { class: 'doc-empty', text: 'No unresolved findings on the latest review.' })) : null;

  // ---- criteria annotations: follow C3 to its line in the review (only with loaded findings for this version)
  const annotate = (c) => {
    if (!unresolved) return null;
    const fs = unresolved.filter((f) => f.criterion_id === c.id && reviewOf(f.review_id).version === shownV.n && catOf(f) !== 'decided');
    if (!fs.length) return null;
    const k = countCategories(fs);
    return h('span', { class: 'crit-note' }, k.findings ? status('warn', 'alert', categorySummary(k)) : status('muted', 'user', categorySummary(k)),
      fs.filter((f) => f.file).slice(0, 3).map((f) => h('a', { class: 'line-ref', href: findingHref(f), 'data-link': '', text: `${f.file}${f.line != null ? ':' + f.line : ''}` })));
  };

  // ---- header
  const singlePr = liveLinks.length === 1 ? liveLinks[0].pr || {} : null;
  const context = h('div', { class: 'req-context' },
    h('a', { href: '/requests', 'data-link': '' }, 'Requests'), h('span', { class: 'sep', 'aria-hidden': 'true', text: '/' }),
    repo ? (repo.html_url ? h('a', { class: 'mono', href: repo.html_url, target: '_blank', rel: 'noopener noreferrer', text: repo.full_name }) : h('span', { class: 'mono', text: repo.full_name }))
      : singlePr && singlePr.owner ? h('span', { class: 'mono', text: `${singlePr.owner}/${singlePr.repo}` }) : h('span', { text: 'No repository' }));
  const statusLine = approved == null ? status('warn', 'clock', `Draft v${latest.n} · not approved`)
    : approved === latest.n ? status('ok', 'check', `Approved v${approved}`) : status('warn', 'clock', `Approved v${approved} · draft v${latest.n}`);
  const head = h('header', { class: 'req-head' },
    context,
    h('div', { class: 'req-title-row' },
      h('h1', { class: 'page-title', text: r.title }),
      linkButton('Edit request', `/requests/${r.id}/edit`, { kind: 'secondary', size: 'sm', icon: 'write', attrs: { title: `Editing creates a new version (v${latest.n + 1}). v${latest.n} stays as saved.` } })),
    h('div', { class: 'req-state' },
      statusLine,
      singlePr ? h('span', {}, 'Current head ', h('code', { class: 'sha', title: singlePr.head_sha || '', text: shortSha(singlePr.head_sha) })) : liveLinks.length > 1 ? h('span', { text: `${liveLinks.length} pull requests` }) : h('span', { text: 'No pull request yet' }),
      isRetro ? retroLabel(true) : h('span', { text: 'Pre-coding' }),
      r.fixture ? fixturePill() : null));

  // ---- document (the shown version)
  const verStatus = shownV.approved_at ? (shownV.n === approved ? 'Approved' : 'Approved earlier') : shownV.n === latest.n ? 'Draft' : `Replaced by v${shownV.n + 1}`;
  const docSection = h('div', { class: 'version-card doc' },
    shownV.n !== latest.n ? callout('info', null, h('span', {}, 'You are reading ', h('strong', { text: `v${shownV.n}` }), ' (', h('span', { text: `Replaced by v${shownV.n + 1}` }), '). ', h('a', { href: `/requests/${r.id}`, 'data-link': '' }, `Read the latest (v${latest.n})`))) : null,
    shownV.n === latest.n && shownV.n !== approved && approved != null ? callout('info', null, h('span', {}, `This is draft v${shownV.n}. PRs are still reviewed against v${approved}. `, h('a', { href: `/requests/${r.id}?v=${approved}`, 'data-link': '' }, `Read v${approved}`))) : null,
    h('p', { class: 'sr-only', text: `Version ${shownV.n}: ${verStatus}` }),
    versionDocument(shownV, { annotate }));

  // ---- rail: versions (current first; older collapsed), reviews, technical details
  const vItem = (v) => h('a', { class: 'vitem', href: v.n === latest.n ? `/requests/${r.id}` : `/requests/${r.id}?v=${v.n}`, 'data-link': '', 'aria-current': v.n === shownV.n ? 'true' : null },
    h('span', { class: 'vitem-top' }, h('strong', { text: `v${v.n}` }),
      v.approved_at ? (v.n === approved ? status('ok', 'check', 'Approved') : status('muted', 'check', 'Approved')) : v.n === latest.n ? status('warn', 'clock', 'Draft') : h('span', { class: 'status status-muted', text: `Replaced by v${v.n + 1}` })),
    h('span', {}, `${plural((v.criteria || []).length, 'criterion', 'criteria')} · `, time(v.created_at), v.approved_at ? h('span', { title: fullDate(v.approved_at) }, ' · approved') : null));
  const vs = [...versions].reverse();
  const pinned = vs.filter((v, i) => i === 0 || v.n === approved);
  const older = vs.filter((v) => !pinned.includes(v));
  const versionsRail = h('section', { class: 'rail-section', 'data-testid': 'version-timeline', 'aria-labelledby': 'rail-versions' },
    h('h2', { class: 'rail-title', id: 'rail-versions', text: 'Versions' }),
    h('div', { class: 'vlist' }, pinned.map(vItem)),
    older.length ? h('details', { class: 'older', open: older.some((v) => v.n === shownV.n) },
      h('summary', {}, icon('chevron', 'details-chev'), h('span', { text: `Older versions (${older.length})` })),
      h('div', { class: 'vlist' }, older.map(vItem))) : null,
    h('p', { class: 'tl-edit', text: 'Editing creates a new version. Linked PRs stay bound to theirs.' }));

  const hItem = (e) => {
    const cv = e.coverage || {};
    const fc = e.finding_changes || { new: 0, still_present: 0, resolved: 0 };
    const kind = reviewStaleKind(e);
    const st = !e.stale ? status('ok', 'check', 'Current') : kind === 'superseded' ? status('muted', 'refresh', 'Superseded') : status('danger', 'alert', 'Stale');
    return h('a', { class: 'vitem', href: `/reviews/${e.review_id}`, 'data-link': '', 'data-testid': 'history-item' },
      h('span', { class: 'vitem-top' }, h('code', { class: 'sha', title: e.head_sha || '', text: shortSha(e.head_sha) }), h('span', { class: 'mono', text: `v${e.version}` }), st),
      h('span', {}, time(e.created_at), ` · decisions: ${cv.supported || 0} supported, ${cv.gap || 0} gap, ${cv.open || 0} open`),
      h('span', { class: 'hist-changes', text: `${e.previous_review_id ? `findings: ${fc.resolved} resolved · ${fc.still_present} still present · ${fc.new} new` : `findings: ${fc.new}`}${fc.needs_decision ? ` · ${needText(fc.needs_decision)}` : ''}${fc.not_rechecked ? ` · ${fc.not_rechecked} not re-checked` : ''}` }),
      e.stale ? h('span', { class: 'hist-status', text: e.stale_reason || (kind === 'superseded' ? 'Superseded by a newer head' : 'Requirements changed') }) : null);
  };
  const histDesc = hist ? [...hist].reverse() : [];
  const histCurrent = histDesc.filter((e) => !e.stale);
  const histOlder = histDesc.filter((e) => e.stale);
  const reviewsRail = h('section', { class: 'rail-section', 'data-testid': 'review-history', 'aria-labelledby': 'rail-reviews' },
    h('h2', { class: 'rail-title', id: 'rail-reviews', text: 'Review history' }),
    hist == null ? h('p', { class: 'rail-sub', text: 'Review history could not be loaded.' })
      : !histDesc.length ? h('p', { class: 'rail-sub', text: 'No reviews yet.' })
        : [h('div', { class: 'vlist' }, histCurrent.map(hItem)),
          histOlder.length ? h('details', { class: 'older' }, h('summary', {}, icon('chevron', 'details-chev'), h('span', { text: `Earlier reviews (${histOlder.length})` })), h('div', { class: 'vlist' }, histOlder.map(hItem))) : null,
          h('p', { class: 'rail-sub', text: 'Decisions are yours. Findings come from AI and rules. A resolved finding is not a verified pass.' })]);

  const digestV = approvedV || shownV;
  const details = h('section', { class: 'rail-section', 'aria-labelledby': 'rail-details', 'data-testid': 'request-details' },
    h('h2', { class: 'rail-title', id: 'rail-details', text: 'Details' }),
    kv([
      ['Origin', h('span', { 'data-testid': 'request-origin' }, isRetro ? h('span', { class: 'retro-text', text: RETRO_TEXT }) : 'Pre-coding — written before the change',
        !isRetro && r.versions && r.versions[0] && r.versions[0].source === 'drafted' ? h('span', { 'data-testid': 'drafted-tag' }, ' · v1 Drafted from a sentence, then saved by you') : null,
        isRetro && r.imported ? h('span', {}, ' · imported ', h('span', { class: 'mono', text: r.imported.pr_url }), ' at head ', h('code', { class: 'sha', text: shortSha(r.imported.head_sha) })) : null)],
      ['Repository', repo ? h('span', { class: 'mono', text: repo.full_name }) : (r.repo_id ? h('span', { class: 'mono', text: r.repo_id }) : 'None')],
      [`Digest v${digestV.n}`, digestV.digest ? h('span', { class: 'copy-line' }, h('code', { title: digestV.digest, text: digestV.digest }), copyButton(digestV.digest, `Copy the v${digestV.n} digest`)) : '—'],
      ['Created', h('span', { title: fullDate(r.created_at), text: fullDate(r.created_at) })],
      ['Request ID', h('span', { class: 'copy-line' }, h('code', { text: r.id }), copyButton(r.id, 'Copy the request ID'))],
    ]));

  const prDesc = isRetro ? prDescriptionFor(r, links[0]) : null;
  return h('div', { class: 'page page-detail' },
    h('div', { class: 'req-layout' },
      h('div', { class: 'req-main' },
        head,
        isRetro ? retroCallout() : null,
        isRetro ? prDescriptionBox(prDesc) : null,
        next,
        outstanding,
        docSection),
      h('aside', { class: 'req-rail', 'aria-label': 'Versions, reviews and details' }, versionsRail, reviewsRail, details)));
}
