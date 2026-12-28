import { h, icon, time, shortSha, shortDigest, nextId, mount } from '../dom.js';
import { api } from '../api.js';
import { state } from '../state.js';
import {
  pageHeader, card, cardHeader, emptyState, button, linkButton, busy, toast, toastError, fixturePill, retroLabel, pill, FIXTURE_TIP, menuButton,
} from '../ui.js';
import { parseDiff, renderDiff, anchorId } from '../diff.js';
import { prDescriptionFor, retroCallout, doRereview } from './requests.js';
import { plainPrText, plural, qbBindingSummary, reviewStaleKind, QB_TRUST_LABEL } from '../text.js';
import { aiRowContent, aiPanel, aiAnnotations, aiNotice } from './ai.js';
import { confirmModal } from '../ui.js';
import { handoffFactory } from './handoff.js';
import { headMoved, newestInChain } from '../next-action.js';
import { canPublish, openPublish } from './publish.js';
import { canComment, openComments } from './comments.js';
import { splitMuted, RULE_LABELS, orderBySeverity } from '../policy.js';
import { CHECK_LABEL, CHECK_STATUS_TEXT, testCheckLine } from '../testcheck-text.js';

export const FIXTURE_EXAMPLE = 'Example of the finding format (fixture — no model was called)';
const RULE_LABEL = 'Rule (heuristic) — matched by keywords';
const STATE_TEXT = { open: 'Open', supported: 'Supported', gap: 'Gap', 'not-applicable': 'N.A.' };

function counts(v) {
  if (v.counts) return { ...v.counts, 'not-applicable': v.counts['not-applicable'] ?? v.counts.not_applicable ?? 0 };
  const c = { open: 0, supported: 0, gap: 0, 'not-applicable': 0 };
  (v.items || []).forEach((i) => { const s = (i.human && i.human.state) || 'open'; c[s] = (c[s] || 0) + 1; });
  return c;
}
// Badge for a review's state: Superseded (newer head) / Stale (requirements changed) / Done / Open.
export function reviewStatePill(v, { small = false } = {}) {
  const k = reviewStaleKind(v);
  const sm = small ? ' pill-sm' : '';
  if (k === 'superseded') return pill('Superseded', 'neutral', { icon: 'refresh', class: `pill pill-neutral${sm}`, title: v.stale_reason || 'A newer PR head was reviewed' });
  if (k === 'stale') return pill('Stale', 'danger', { icon: 'alert', class: `pill pill-danger${sm}`, title: v.stale_reason || 'The requirements changed' });
  const done = v.status === 'done';
  return pill(done ? 'Done' : 'Open', done ? 'ok' : 'info', { class: `pill pill-${done ? 'ok' : 'info'} pill-dot${sm}` });
}
function coverageBar(c, stale = false) {
  if (stale) return h('span', { class: 'cov cov-stale' }, h('span', { class: 'cov-text', text: `coverage not counted (${stale === 'superseded' ? 'superseded' : 'stale'})` }));
  const total = (c.open || 0) + (c.supported || 0) + (c.gap || 0) + (c['not-applicable'] || 0);
  const seg = (k, cls) => (c[k] ? h('span', { class: `cov-seg ${cls}`, 'data-n': String(c[k]), title: `${STATE_TEXT[k]}: ${c[k]}` }) : null);
  const bar = h('span', { class: 'cov-bar', 'aria-hidden': 'true' }, seg('supported', 'cov-ok'), seg('gap', 'cov-gap'), seg('not-applicable', 'cov-na'), seg('open', 'cov-open'));
  // flex-grow via a class per count keeps CSP style-src 'self' (no inline styles).
  [...bar.children].forEach((s) => s.classList.add(`grow-${Math.min(12, Number(s.dataset.n))}`));
  return h('span', { class: 'cov' }, bar, h('span', { class: 'cov-text' }, `${c.supported || 0} supported · ${c.gap || 0} gap · ${c.open || 0} open`, h('span', { class: 'sr-only', text: ` of ${total}` })));
}

// ================================================================ list
// KAN-153 phase 3: an aligned table (review, repository, status, outstanding, started, next step).
import { tableHead, filterNav, listError, filteredEmpty, outstandingCell, reviewStateEl, repoName, repoFromPrUrl } from './overview.js';
const FILTERS = [['all', 'All'], ['open', 'Open'], ['done', 'Done'], ['stale', 'Stale'], ['superseded', 'Superseded']];
const REVIEW_COLS = ['Review', ['Repository', 't-hide-md'], 'Status', 'Outstanding', ['Started', 't-hide-md'], ['', 't-end']];
function reviewNext(v, byId) {
  if (v.superseded_by) {
    let cur = v; const seen = new Set();
    while (cur && cur.superseded_by && byId.has(cur.superseded_by) && !seen.has(cur.id)) { seen.add(cur.id); cur = byId.get(cur.superseded_by); }
    return { label: 'Open latest review', href: `/reviews/${cur ? cur.id : v.superseded_by}` };
  }
  if (headMoved(v)) return { label: 'Re-review', href: `/requests/${v.request_id}` };
  if (v.stale) return { label: 'Open request', href: `/requests/${v.request_id}` };
  return { label: 'Open review', href: `/reviews/${v.id}` };
}
function reviewRow(v, { byId, requests, repos }) {
  const pr = repoFromPrUrl(v.pr_url);
  const req = requests.find((r) => r.id === v.request_id);
  const repo = (pr && pr.repo) || repoName(repos, req && req.repo_id);
  const kind = reviewStaleKind(v);
  const c = counts(v);
  const next = reviewNext(v, byId);
  const title = v.request_title || v.id;
  return h('div', { class: ['t-row pg-row pg-reviews', v.stale && 'is-stale'], 'data-testid': 'review-row' },
    h('div', { class: 't-main' },
      h('a', { class: 't-title pg-stretch', href: `/reviews/${v.id}`, 'data-link': '', text: title, title }),
      h('span', { class: 't-sub' },
        pr ? h('span', { class: 'mono', text: `#${pr.number}` }) : null,
        h('span', {}, 'head ', h('code', { class: 'sha', text: shortSha(v.head_sha), title: v.head_sha || '' })),
        h('span', { text: `against v${v.version}` }),
        v.mode === 'retrospective' ? retroLabel(true) : null,
        v.fixture ? fixturePill() : null)),
    h('span', { class: 't-cell mono pg-repo t-hide-md', title: repo || 'Repository unknown' }, repo || h('span', { class: 'muted' }, '—', h('span', { class: 'sr-only', text: 'Repository unknown' }))),
    h('span', { class: 't-cell' }, reviewStateEl(v)),
    h('span', { class: 't-cell' }, outstandingCell(kind ? null : { items: c.items || 0, open: c.open || 0, gap: c.gap || 0 }, kind)),
    h('span', { class: 't-cell t-hide-md' }, time(v.created_at)),
    h('span', { class: 't-end' }, linkButton(next.label, next.href, { kind: 'secondary', size: 'sm', attrs: { 'aria-label': `${next.label}: ${title}`, 'data-testid': 'row-action' } })));
}
export async function reviewsListView(ctx) {
  ctx.setTitle('Reviews');
  const page = (...body) => h('div', { class: 'page pg-list' }, pageHeader({ title: 'Reviews', subtitle: 'Each review checks one PR head against one approved version. New requirements make a review stale; new commits supersede it.' }), ...body);
  let reviews; let requests; let repos;
  try {
    const [rv, rq, rp] = await Promise.all([api.reviews(), api.requests().catch(() => null), api.repos().catch(() => null)]);
    reviews = rv.reviews || []; requests = (rq && rq.requests) || []; repos = (rp && rp.repos) || [];
  } catch (e) {
    return page(listError(ctx, e));
  }
  if (!reviews.length) {
    return page(emptyState({
      title: 'No reviews yet',
      body: 'A review starts when you link a pull request to an approved request and press Start review.',
      actions: linkButton('Go to Requests', '/requests', { kind: 'secondary' }),
      attrs: { 'data-testid': 'reviews-empty' },
    }));
  }
  const test = (v, k) => (k === 'all' ? true : k === 'stale' || k === 'superseded' ? reviewStaleKind(v) === k : k === 'open' ? !v.stale && v.status !== 'done' : !v.stale && v.status === 'done');
  const filter = FILTERS.some(([k]) => k === ctx.query.filter) ? ctx.query.filter : 'all';
  const shown = reviews.filter((v) => test(v, filter));
  const byId = new Map(reviews.map((v) => [v.id, v]));
  const nav = filterNav('Filter reviews', '/reviews', FILTERS, filter, (k) => reviews.filter((v) => test(v, k)).length);
  const body = shown.length
    ? h('div', { class: 'table pg-table', role: 'list', 'aria-label': 'Reviews' }, tableHead('pg-reviews', REVIEW_COLS),
      shown.map((v) => { const row = reviewRow(v, { byId, requests, repos }); row.setAttribute('role', 'listitem'); return row; }))
    : filteredEmpty('reviews', '/reviews');
  return page(nav, body);
}

// ================================================================ review workspace (KAN-153)
// The diff gets the width and scrolls in its own pane. The criteria pane is a list of compact rows
// (ID, requirement text, decision state) that expand to the four evidence rows, kept separate:
// Automated QB evidence, AI findings (advisory), Heuristic rules, Human decision.
const STATE_ICON = { open: ['muted', 'clock', 'Open'], supported: ['ok', 'check', 'Supported'], gap: ['danger', 'alert', 'Gap'], 'not-applicable': ['muted', 'close', 'N.A.'] };
const statusEl = (kind, ic, text, attrs = {}) => h('span', { class: `status status-${kind}`, ...attrs }, icon(ic), h('span', { text }));

function evRow(kind, label, sub, iconName, content) {
  return h('div', { class: `ev-row ev-row-${kind}`, 'data-evidence': kind, role: 'group', 'aria-label': `${label} evidence` },
    h('div', { class: 'ev-label' }, h('span', { class: `ev-dot ev-${kind}` }, icon(iconName)), h('span', { class: 'ev-label-text' }, h('span', { class: 'ev-name', text: label }), h('span', { class: 'ev-sub', text: sub }))),
    h('div', { class: 'ev-content' }, content));
}
const AUTO_PILL = { passed: ['Passed', 'ok'], failed: ['Failed', 'danger'], 'not-verified': ['Not verified', 'warn'], unknown: ['Unknown', 'neutral'] };
const REPORTED_TEXT = { passed: 'Passed', failed: 'Failed', 'not-verified': 'Not verified', unknown: 'Unknown', none: 'None' };
const HINT_NOTE = 'Advisory hint — no credit, coverage or verdict change.';
const SCOPE_STATUS = { 'in-scope': ['ok', 'check', 'In scope'], 'out-of-scope': ['danger', 'alert', 'Out of scope'], unknown: ['muted', 'info', 'Unknown'] };
// Ruling 11175: changed files vs the version's declared allowed paths, separate from the rule hints.
function scopeCard(review) {
  const sc = review.scope || { declared: false, files: [], allowed_paths: [], label: 'Scope not declared — unknown' };
  return h('div', { class: ['scope-summary', sc.declared ? 'is-declared' : 'is-undeclared'], 'data-testid': 'scope-summary' },
    h('div', { class: 'flags-head' }, h('span', { class: 'ev-dot ev-rule' }, icon('file')), h('strong', { text: 'Files vs allowed paths' }), h('span', { class: 'muted small', text: ` · ${sc.label}` })),
    sc.declared ? h('p', { class: 'small muted' }, 'Allowed: ', h('span', { class: 'mono', text: sc.allowed_paths.join(', ') })) : h('p', { class: 'small muted', text: 'No file limits specified in the approved version, so every changed file is Unknown.' }),
    sc.files.length ? h('ul', { class: 'flags-list' }, sc.files.map((f) => {
      const [k, ic, t] = SCOPE_STATUS[f.status] || ['muted', 'info', f.status];
      return h('li', { 'data-testid': 'scope-file' }, statusEl(k, ic, t), h('span', { class: 'flag-text mono', text: f.path }), f.matched ? h('span', { class: 'small muted mono', text: f.matched }) : null);
    })) : null);
}
// Scrolls the diff pane to a line (opening its file) and marks it as the target.
function jumpTo(file, line, { mark = true, scroll = true, side = 'new' } = {}) {
  const el = document.getElementById(anchorId(file, line, side));
  if (!el) return false;
  const det = el.closest('details');
  if (det) det.open = true;
  document.querySelectorAll('.diff-line.is-target').forEach((x) => x.classList.remove('is-target'));
  if (scroll) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  if (mark) el.classList.add('is-target');
  el.classList.add('is-pulse');
  setTimeout(() => el.classList.remove('is-pulse'), 1400);
  return true;
}
function lineRef(file, line, side = 'new') {
  if (!file) return null;
  const old = side === 'old';
  return h('button', { type: 'button', class: 'line-ref mono', title: old ? 'Show the removed line in the diff' : 'Show in diff', onclick: () => jumpTo(file, line, { side }) }, `${file}${line != null ? ':' + line : ''}${old ? ' (old side)' : ''}`);
}
// KAN-143 slice A: one deterministic test-check finding (kind 'check'): its own label and status, never "AI".
const CHECK_PILL = { 'at-risk': ['danger', 'alert'], 'needs-human-review': ['warn', 'user'] };
function checkFindingEl(review, f, ctx) {
  const [k, ic] = CHECK_PILL[f.status] || ['warn', 'alert'];
  return h('div', { class: 'finding finding-check', 'data-testid': 'check-finding', 'data-status': f.status || '' },
    h('div', { class: 'ev-line' }, pill(CHECK_LABEL, 'neutral', { class: 'pill pill-neutral pill-sm' }), statusEl(k, ic, CHECK_STATUS_TEXT[f.status] || f.status || ''), changePill(review, f), lineRef(f.file, f.line, f.side)),
    h('p', { class: 'ev-text', text: f.text }),
    ctx && ctx.handoff ? h('div', { class: 'finding-foot' }, ctx.handoff(f)) : null);
}
function testCheckCard(review, ctx) {
  const list = (review.findings || []).filter((f) => f.kind === 'check');
  return h('div', { class: 'flags test-check', 'data-testid': 'test-check' },
    h('div', { class: 'flags-head' }, h('span', { class: 'ev-dot ev-rule' }, icon('rule')), h('strong', { text: CHECK_LABEL }), h('span', { class: 'muted small', text: ' · reads the diff; no model' })),
    h('p', { class: 'small muted', 'data-testid': 'test-check-summary', text: review.test_check ? testCheckLine(review.test_check) : 'Test check: not run on this review (it was created before the check existed). Re-review to run it.' }),
    list.length ? h('div', {}, list.map((f) => checkFindingEl(review, f, ctx))) : null);
}

function decisionForm(review, item, ctx, locked) {
  const cid = item.criterion_id;
  const human = item.human || { state: 'open', note: '' };
  const name = nextId(`dec-${cid}`);
  const noteId = nextId(`note-${cid}`);
  const radios = ['open', 'supported', 'gap', 'not-applicable'].map((s) => {
    const id = `${name}-${s}`;
    return h('span', { class: `seg seg-${s}` },
      h('input', { type: 'radio', id, name, value: s, checked: human.state === s, disabled: locked }),
      h('label', { for: id, text: STATE_TEXT[s] }));
  });
  const note = h('textarea', { id: noteId, class: 'input textarea textarea-sm', rows: '1', placeholder: 'Why? Cite a file, line or test.', disabled: locked });
  note.value = human.note || '';
  autosize(note);
  const err = h('p', { class: 'field-error', role: 'alert' });
  const oldHead = review.superseded_by ? ` · Applies to old head ${shortSha(review.head_sha)}` : '';
  const status = h('span', { class: 'dec-status', 'aria-live': 'polite' }, human.at ? ['Saved ', time(human.at), human.by ? ` by ${human.by}` : '', oldHead] : ['Not decided yet', oldHead]);
  const prev = item.previous;
  const prevHint = prev ? h('div', { class: 'prev-decision', 'data-testid': 'previous-decision' },
    h('strong', { class: 'prev-title', text: `Previous decision (on ${shortSha(prev.head_sha)}): ${STATE_TEXT[prev.state] || prev.state}` }),
    prev.note ? h('p', { class: 'prev-note', text: prev.note }) : null,
    h('p', { class: 'small muted', text: 'A hint only. The code changed, so confirm the decision again on this head.' })) : null;
  const save = button('Save decision', { kind: 'secondary', size: 'sm', type: 'submit', attrs: { disabled: locked } });
  const form = h('form', { class: 'decision', novalidate: true },
    prevHint,
    h('span', { class: 'decision-label', id: `${name}-label`, text: 'Your decision' }),
    h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': `Decision for ${cid}` }, radios),
    h('label', { class: 'field-label field-label-sm', for: noteId }, 'Note', h('span', { class: 'req-hint', text: ' required for Supported or Gap' })),
    note, err,
    h('div', { class: 'dec-foot' }, status, save));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    err.textContent = '';
    const st = (form.querySelector('input[type=radio]:checked') || {}).value || 'open';
    const text = note.value.trim();
    if ((st === 'supported' || st === 'gap') && text.length < 3) {
      err.textContent = 'A note is required for Supported or Gap (at least 3 characters).';
      note.setAttribute('aria-invalid', 'true');
      note.focus();
      return;
    }
    note.removeAttribute('aria-invalid');
    busy(save, async () => {
      const res = await api.decide(review.id, cid, st, text);
      const fresh = (res.review.items || []).find((i) => i.criterion_id === cid);
      const hu = (fresh && fresh.human) || { at: new Date().toISOString() };
      mount(status, 'Saved ', time(hu.at), hu.by ? ` by ${hu.by}` : '');
      status.classList.add('is-saved');
      const cardEl = form.closest('.crit-card');
      if (cardEl) { cardEl.dataset.state = st; const tag = cardEl.querySelector('.crit-state'); if (tag) mount(tag, stateTag(st)); }
      const chip = document.querySelector(`.crit-nav-btn[data-cid="${cid}"]`);
      if (chip) mount(chip, stateIcon(st), cid);
      ctx.onDecision && ctx.onDecision(res.review);
    });
  });
  return form;
}
// Notes grow with their content: CSS field-sizing where supported, else measure on load and input.
function autosize(t) {
  t.classList.add('input-autogrow-note');
  if (window.CSS && CSS.supports && CSS.supports('field-sizing', 'content')) return;
  const fit = () => { t.style.height = 'auto'; t.style.height = `${t.scrollHeight + 2}px`; };
  t.addEventListener('input', fit);
  requestAnimationFrame(fit);
}
function stateTag(st) {
  const [k, ic, t] = STATE_ICON[st] || ['muted', 'clock', st];
  return statusEl(k, ic, t);
}
const stateIcon = (st) => { const [k, ic] = STATE_ICON[st] || ['muted', 'clock']; return h('span', { class: `status status-${k}`, 'aria-label': STATE_TEXT[st] || st }, icon(ic)); };

const CHANGE_STATUS = { new: ['warn', 'alert', 'New'], 'still-present': ['warn', 'refresh', 'Still present'], resolved: ['ok', 'check', 'Resolved'] };
// Only a re-review compares heads; on a first review every finding is simply a finding.
function changePill(review, f) {
  if (!review.previous_review_id || !f.change) return null;
  const [k, ic, t] = CHANGE_STATUS[f.change] || ['muted', 'info', f.change];
  return statusEl(k, ic, t);
}
// KAN-140 11351: one carried item — its prior head and its citation as of that head (plain text, never a link into this diff).
function pendingItem(f) {
  const c = f.prior_citation;
  return h('li', { 'data-testid': 'finding-pending' }, statusEl('muted', 'clock', 'Not re-checked on this head'),
    f.criterion_id ? h('span', { class: 'crit-id', text: f.criterion_id }) : null,
    h('span', { class: 'flag-text', text: `${f.label || f.kind}: ${f.text}` }),
    h('span', { class: 'small muted', 'data-testid': 'pending-prior' }, 'found on head ', h('code', { class: 'sha', text: shortSha(f.prior_head_sha) }),
      c && c.file ? ` · cited ${c.file}${c.line != null ? ':' + c.line : ''} on that head (not current evidence)` : ''));
}
// KAN-140 11365 c: how many carried items the last AI run of this head reassessed, and how many it did not (per-run limit).
function recheckCounts(review) {
  const rc = review.ai && review.ai.status === 'done' ? review.ai.recheck : null;
  if (!rc || typeof rc.assessed !== 'number' || (rc.assessed + (rc.remaining || 0)) === 0) return null;
  const total = rc.assessed + (rc.remaining || 0);
  return h('p', { class: 'small muted', 'data-testid': 'recheck-counts', text: `AI reassessed ${rc.assessed} of ${total} earlier finding${total === 1 ? '' : 's'} on this head`
    + (rc.remaining ? ` (at most ${rc.limit} per run). ${rc.remaining} not sent stay not re-checked; nothing more was spent on them.` : '.') });
}
function findingChangesCard(review) {
  if (!review.previous_review_id) return null;
  const open = [...(review.findings || []).filter((f) => f.change === 'still-present'), ...(review.findings || []).filter((f) => f.change === 'new')];
  const resolved = review.resolved_findings || [];
  const pending = review.pending_findings || []; // KAN-140 11351
  const fc = review.finding_changes || { resolved: 0, still_present: 0, new: 0 };
  const item = (f) => {
    const [k, ic, t] = CHANGE_STATUS[f.change] || ['warn', 'alert', 'New'];
    return h('li', { 'data-testid': 'finding-change' }, statusEl(k, ic, t),
      f.criterion_id ? h('span', { class: 'crit-id', text: f.criterion_id }) : null,
      h('span', { class: 'flag-text', text: `${f.label || f.kind}: ${f.text}` }),
      f.change === 'resolved' ? h('span', { class: 'small muted mono', text: `${f.file || ''}${f.line != null ? ':' + f.line : ''}` }) : lineRef(f.file, f.line));
  };
  return h('div', { class: 'finding-changes', 'data-testid': 'finding-changes' },
    h('div', { class: 'flags-head' }, h('span', { class: 'ev-dot' }, icon('refresh')),
      h('strong', { text: `Since head ${shortSha(review.previous_head_sha)}` }),
      h('span', { class: 'muted small', text: ` · ${fc.still_present} still present · ${fc.new} new · ${fc.resolved} resolved${pending.length ? ` · ${pending.length} not re-checked` : ''}` })),
    open.length ? h('ul', { class: 'flags-list' }, open.map(item)) : h('p', { class: 'muted small', text: 'Nothing outstanding from the comparison.' }),
    recheckCounts(review),
    pending.length ? h('div', { class: 'not-rechecked', 'data-testid': 'not-rechecked' },
      h('h3', { class: 'section-label', text: `Not re-checked on this head (${pending.length})` }),
      h('p', { class: 'small muted', text: 'Earlier AI findings. No AI review of this head has re-checked them, so they are neither new nor resolved. Their citations are from the head they were found on, not this one.' }),
      h('ul', { class: 'flags-list' }, pending.map(pendingItem))) : null,
    resolved.length ? h('details', { class: 'older' }, h('summary', {}, icon('chevron', 'details-chev'), h('span', { text: `Resolved (${resolved.length})` })),
      h('ul', { class: 'flags-list' }, resolved.map(item))) : null,
    h('p', { class: 'small muted' }, 'A resolved finding is not a verified pass. Earlier decisions show on each criterion as hints; every criterion starts Open on this head. ',
      h('a', { href: `/reviews/${review.previous_review_id}`, 'data-link': '' }, 'Open the previous review')));
}

// KAN-148: muted rule hints, collapsed, with the policy that hid them and where to change it.
function mutedBlock(m, lineRef) {
  const n = m.flags.length + m.findings.length;
  if (!n) return null;
  const kinds = [...new Set([...m.flags.map((f) => f.kind), ...m.findings.map((f) => f.flag_kind)])].map((k) => RULE_LABELS[k] || k).join(', ');
  return h('details', { class: 'muted-hints', 'data-testid': 'policy-muted' },
    h('summary', { class: 'small muted', text: `${n} muted by the ${m.repo || 'repository'} rule policy (${kinds})` }),
    h('ul', { class: 'flags-list' },
      m.flags.map((f) => h('li', {}, pill(f.kind, 'muted', { class: 'pill pill-sm' }), h('span', { class: 'flag-text', text: f.text }), lineRef(f.file, f.line))),
      m.findings.map((f) => h('li', {}, pill(`${f.criterion_id} hint`, 'muted', { class: 'pill pill-sm' }), h('span', { class: 'flag-text', text: f.text })))),
    h('p', { class: 'small muted' }, 'Still counted in ', h('a', { href: '/insights', 'data-link': '' }, 'Insights'), '. Change the policy there.'));
}

function criterionCard(review, item, crit, ctx, locked) {
  const cid = item.criterion_id;
  const findings = (review.findings || []).filter((f) => f.criterion_id === cid);
  const aiFindings = findings.filter((f) => f.kind === 'ai' || f.kind === 'fixture');
  const ruleFindings = findings.filter((f) => f.kind === 'rule');
  const checkFindings = findings.filter((f) => f.kind === 'check');
  const flags = review.flags || [];

  // Automated
  const a = item.automated;
  let autoContent;
  if (!a || !a.status || a.status === 'none') {
    autoContent = h('div', { class: 'ev-empty' }, h('span', { class: 'ev-value', text: 'None attached' }), h('span', { class: 'ev-help', text: a && a.evidence ? a.evidence : 'Attach a qb-review-evidence/1 file bound to this PR head.' }));
  } else {
    // Ruling 11175: uploaded evidence is imported and unverified; its own result is shown separately.
    const imported = !!review.qb_evidence;
    const st = imported ? 'unknown' : a.status;
    const [lbl, kind] = AUTO_PILL[st] || [st, 'neutral'];
    const rep = a.reported !== undefined ? a.reported : (imported && !a.trust ? { status: a.status, source: a.source, evidence: null } : null);
    autoContent = h('div', {}, h('div', { class: 'ev-line' }, pill(lbl, kind, { class: `pill pill-${kind} pill-sm pill-dot` }),
      imported ? pill(QB_TRUST_LABEL, 'warn', { class: 'pill pill-warn pill-sm', title: 'Uploaded file; Cadence has not run or verified these checks' }) : null,
      !imported && a.source && a.source !== 'none' ? h('span', { class: 'ev-src mono', text: a.source }) : null),
    rep ? h('p', { class: 'ev-text', 'data-testid': 'reported-by-file', text: `Reported by the file: ${REPORTED_TEXT[rep.status] || rep.status} (${rep.source})${rep.evidence ? ' — ' + rep.evidence : ''}` }) : null,
    a.evidence && !(rep && a.mapping === 'mapped') ? h('p', { class: 'ev-text', text: a.evidence }) : null);
  }
  // AI
  const isFx = (f) => f.fixture || f.kind === 'fixture';
  const findingEl = (f) => h('div', { class: ['finding', isFx(f) ? 'finding-fixture' : null], 'data-testid': 'finding' },
    h('div', { class: 'ev-line' },
      isFx(f) ? h('span', { class: 'pill pill-fixture pill-sm', title: FIXTURE_TIP }, icon('flask'), 'Fixture') : pill('AI', 'info', { class: 'pill pill-info pill-sm' }),
      changePill(review, f),
      lineRef(f.file, f.line)),
    h('p', { class: 'ev-text', text: f.text }),
    ctx.handoff ? h('div', { class: 'finding-foot' }, ctx.handoff(f)) : null);
  const fxFindings = aiFindings.filter(isFx);
  const pendingHere = (review.pending_findings || []).filter((p) => p.criterion_id === cid);
  const aiContent = h('div', {},
    pendingHere.length ? h('ul', { class: 'flags-list crit-pending', 'data-testid': 'crit-not-rechecked' }, pendingHere.map(pendingItem)) : null,
    aiRowContent(item, ctx.aiInfo, lineRef, ctx.handoff), // KAN-139: result + citation chips, or the reasons it is off
    fxFindings.length ? h('div', { class: 'fixture-example' }, h('h4', { class: 'fixture-example-title', text: FIXTURE_EXAMPLE }), fxFindings.map(findingEl)) : null);
  // Rules
  const ruleContent = ruleFindings.length
    ? h('div', {}, ruleFindings.map((f) => h('div', { class: 'finding', 'data-testid': 'finding' }, h('div', { class: 'ev-line' }, pill(f.label || RULE_LABEL, 'warn', { class: 'pill pill-warn pill-sm' }), changePill(review, f), lineRef(f.file, f.line)), h('p', { class: 'ev-text', text: f.text }),
      ctx.handoff ? h('div', { class: 'finding-foot' }, ctx.handoff(f)) : null)),
      h('p', { class: 'small muted', text: HINT_NOTE }))
    : h('div', { class: 'ev-empty' }, h('span', { class: 'ev-value', text: 'No rule tied to this criterion' }), flags.length ? h('span', { class: 'ev-help', text: `${flags.length} diff-wide flag${flags.length === 1 ? ' is' : 's are'} listed under Whole PR.` }) : h('span', { class: 'ev-help', text: 'No diff-wide flags either.' }));

  const st = (item.human && item.human.state) || 'open';
  const outstanding = findings.filter((f) => f.change !== 'resolved' && !(f.kind === 'ai' && f.status === 'no-evidence-of-violation'));
  const aiStatus = item.ai && item.ai.status;
  const summary = [
    aiStatus === 'at-risk' ? statusEl('danger', 'alert', 'AI: at risk')
      // KAN-131 11213: the KAN-143 gate's status has its own label; it must never fall through to "no evidence of violation".
      : aiStatus === 'needs-human-review' ? statusEl('warn', 'user', 'AI: needs human review')
      : aiStatus === 'cannot-tell' ? statusEl('warn', 'info', 'AI: cannot tell') : aiStatus ? statusEl('muted', 'check', 'AI: no evidence of violation') : null,
    checkFindings.length ? statusEl(checkFindings.some((f) => f.status === 'at-risk') ? 'danger' : 'warn', 'alert', plural(checkFindings.length, 'test check', 'test checks')) : null,
    ruleFindings.length ? statusEl('warn', 'rule', plural(ruleFindings.length, 'rule hint', 'rule hints')) : null,
    fxFindings.length ? h('span', { class: 'status status-muted', text: 'fixture example' }) : null,
    item.previous ? h('span', { text: `was ${STATE_TEXT[item.previous.state] || item.previous.state} on ${shortSha(item.previous.head_sha)}` }) : null,
  ].filter(Boolean);
  // Decided criteria with nothing outstanding start collapsed; everything else starts open.
  const collapsed = (st === 'supported' || st === 'not-applicable') && !outstanding.length;
  const bodyId = `crit-body-${cid}`;
  const headBtn = h('button', { type: 'button', class: 'crit-head', 'aria-expanded': String(!collapsed), 'aria-controls': bodyId },
    h('span', { class: 'crit-id', text: cid }),
    h('h3', { class: 'crit-title', text: crit ? crit.text : item.text || '(criterion text unavailable)' }),
    h('span', { class: 'crit-state' }, stateTag(st)),
    summary.length ? h('span', { class: 'crit-summary' }, summary) : null);
  const cardEl = h('article', { class: ['crit-card', collapsed && 'is-collapsed'], 'data-testid': 'criterion-card', 'data-state': st, 'data-cid': cid, id: `crit-${cid}` },
    headBtn,
    h('div', { class: 'crit-body', id: bodyId },
      h('div', { class: 'ev-rows' },
        evRow('automated', 'Automated QB evidence', 'Imported files; never a pass', 'bolt', autoContent),
        evRow('ai', 'AI findings', 'Advisory', 'cpu', aiContent),
        checkFindings.length ? evRow('check', 'Test check', 'Deterministic · reads the diff', 'rule', h('div', {}, checkFindings.map((f) => checkFindingEl(review, f, ctx)))) : null,
        evRow('rule', 'Heuristic rules', 'Keyword matches over the diff', 'rule', ruleContent),
        evRow('human', 'Human decision', 'Recorded with a note', 'user', decisionForm(review, item, ctx, locked)))));
  headBtn.addEventListener('click', () => setExpanded(cardEl, cardEl.classList.contains('is-collapsed')));
  return cardEl;
}
function setExpanded(cardEl, on) {
  cardEl.classList.toggle('is-collapsed', !on);
  cardEl.querySelector('.crit-head').setAttribute('aria-expanded', String(on));
}

export async function reviewView(ctx) {
  const [{ review, request, link, policy }, diffResult, aiInfo] = await Promise.all([
    api.review(ctx.params.id),
    api.diff(ctx.params.id).then((t) => ({ text: t }), (e) => ({ text: '', error: e })),
    api.aiStatus().then((j) => j.ai).catch(() => null),
  ]);
  const diffText = diffResult.text;
  // KAN-148: the repository's rule policy hides muted rule hints by default (listed under Review Desk flags on request).
  // Only this page's copy is filtered; the stored review, its export and Insights keep every finding and flag.
  const mutedKinds = (policy && policy.muted_rules) || [];
  const mutedFindings = splitMuted(review.findings, mutedKinds);
  const mutedFlags = splitMuted(review.flags, mutedKinds, (f) => f.kind);
  // KAN-148 slice 2: the repository's severity preference orders findings and flags (high kinds first); never hides any.
  const highKinds = (policy && policy.high_kinds) || [];
  review.findings = orderBySeverity(mutedFindings.shown, highKinds); review.flags = orderBySeverity(mutedFlags.shown, highKinds, (f) => f.kind);
  const policyMuted = { findings: mutedFindings.muted, flags: mutedFlags.muted, kinds: mutedKinds, repo: policy && policy.repo };
  ctx.aiInfo = aiInfo;
  ctx.setTitle(`Review · ${request.title}`);
  const version = (request.versions || []).find((v) => v.n === review.version) || {};
  const critById = new Map((version.criteria || []).map((c) => [c.id, c]));
  const pr = (link && link.pr) || {};
  const isRetro = request.mode === 'retrospective';
  // KAN-153 brief: the breadcrumb names the repository and PR this review covers (one PR per review).
  const prRepo = pr.owner && pr.repo ? `${pr.owner}/${pr.repo}` : null;
  const prLabel = prRepo ? `${prRepo}${pr.number != null ? ` #${pr.number}` : ''}` : null;
  const prCrumb = !prLabel ? null : /^https:\/\/github\.com\//.test(pr.url || '')
    ? h('a', { class: 'crumb crumb-pr mono', 'data-testid': 'crumb-pr', href: pr.url, target: '_blank', rel: 'noopener noreferrer', 'aria-label': `Open pull request ${pr.number != null ? `#${pr.number} ` : ''}in ${prRepo} on GitHub`, title: pr.url, text: prLabel })
    : h('span', { class: 'crumb crumb-pr mono', 'data-testid': 'crumb-pr', text: prLabel });
  const reqCrumb = review.version != null ? `Request v${review.version}` : 'Request';
  const latestN = (request.versions || []).length ? request.versions[request.versions.length - 1].n : review.version;
  // A superseded review links to the newest review of the chain (history comes with the request).
  let latestReviewId = null;
  if (review.superseded_by) {
    const hist = await api.request(request.id).then((x) => x.history || []).catch(() => []);
    latestReviewId = newestInChain(review.superseded_by, hist);
  }
  const locked = !!review.stale;

  const annotations = [
    ...(review.flags || []).map((f) => {
      const tied = (review.findings || []).filter((x) => x.kind === 'rule' && x.file === f.file && x.line === f.line && x.text === f.text).map((x) => x.criterion_id);
      return { file: f.file, line: f.line, kind: 'rule', label: `Rule · ${f.kind}`, text: f.text, criterion_id: tied.join(', ') || null };
    }),
    ...aiAnnotations(review),
    ...(review.findings || []).filter((f) => f.kind === 'check').map((f) => ({ file: f.file, line: f.line, side: f.side || 'new', kind: 'check', label: CHECK_LABEL, text: f.text, criterion_id: f.criterion_id })),
    ...(review.findings || []).filter((f) => f.kind !== 'rule' && f.kind !== 'ai' && f.kind !== 'check').map((f) => ({ file: f.file, line: f.line, kind: f.kind === 'fixture' || f.fixture ? 'fixture' : f.kind, label: f.kind === 'rule' ? 'Rule' : f.kind === 'fixture' || f.fixture ? 'AI finding format' : 'AI', text: f.text, criterion_id: f.criterion_id })),
  ];
  const files = parseDiff(diffText);
  // KAN-137 ruling G: hand-off briefs are built in the browser from data already on this page (no request).
  ctx.handoff = handoffFactory({ review, request, link, version, critById, diffText });

  // Actions: attach evidence + export
  const fileInput = h('input', { type: 'file', accept: 'application/json,.json', class: 'sr-only', id: 'qb-evidence-file', tabindex: '-1', 'aria-hidden': 'true' });
  let attachBtn = null; // the More trigger, shown busy while a file uploads
  fileInput.addEventListener('change', () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    busy(attachBtn, async () => {
      if (file.size > 5 * 1024 * 1024) throw new Error('That file is larger than 5 MB.');
      let json;
      try { json = JSON.parse(await file.text()); } catch { throw new Error('That file is not valid JSON.'); }
      const res = await api.attachEvidence(review.id, json);
      const sum = qbBindingSummary(res.review && res.review.qb_evidence);
      toast(sum && !sum.bound ? `Evidence imported but not bound to this PR head, so items stay Unknown. ${sum.reasons[0] || ''}`.trim() : `QB evidence imported (${QB_TRUST_LABEL.toLowerCase()}): identifiers match this PR head; items stay Unknown.`, 'info');
      ctx.rerender();
    });
  });
  const exportMenu = menuButton('Export', [
    { label: 'Export text report', icon: 'file', href: api.exportUrl(review.id), download: `cadence-${review.id}.txt`, title: 'Text report; its last line is the SHA-256 of everything above it' },
    { label: 'Export JSON', icon: 'download', href: api.exportJsonUrl(review.id), download: `cadence-${review.id}.json`, title: 'cadence-review-export/1 JSON with export_sha256' },
  ], { icon: 'download', size: 'sm' });
  const versionOk = request.approved_version != null && link && link.version === request.approved_version;
  const moved = headMoved(review);
  const canRereview = !!(link && !review.superseded_by && !link.superseded_by && versionOk);
  // KAN-153 follow-up 6 (next-action.js: Re-review is the action for a changed head only). A review that still counts
  // for the link's head gets no header Re-review, just a secondary "Check the PR for new commits" in More; a stale review
  // (head moved: primary; requirements changed: secondary) keeps the header button, as the hand-off reason expects.
  const linkHead = link && link.pr && link.pr.head_sha;
  const headCurrent = !review.stale && !(linkHead && review.head_sha && linkHead !== review.head_sha);
  const rereviewBtn = canRereview && !headCurrent
    ? button('Re-review', { kind: moved ? 'primary' : 'secondary', size: 'sm', icon: 'refresh', attrs: { title: 'Fetch the PR head again; a moved head gets a new review. No AI model is called.' } }) : null;
  if (rereviewBtn) rereviewBtn.addEventListener('click', () => busy(rereviewBtn, () => doRereview(ctx, request.id, link.id)));

  // KAN-142: deleting a review removes its stored diff and AI output.
  const openDelete = () => confirmModal({
    title: 'Delete this review?',
    body: h('div', {}, h('p', { text: 'This deletes the review, its decisions, its stored copy of the diff and any AI output. The request and its PR link stay.' }), h('p', { class: 'muted', text: 'This cannot be undone.' })),
    confirmLabel: 'Delete review',
    onConfirm: async () => { await api.deleteReview(review.id); state.invalidateSearch(); toast('Review deleted with its diff and AI output.', 'success'); ctx.navigate('/reviews'); },
  });
  const moreMenu = menuButton('More', [
    canRereview && headCurrent ? { label: 'Check the PR for new commits', icon: 'refresh', title: 'Fetches the PR head again: new commits get a new review; an unchanged head changes nothing. No AI model is called.', onClick: (_, trig) => busy(trig, () => doRereview(ctx, request.id, link.id)) } : null,
    canPublish(state.session, review, link) ? { label: 'Publish to GitHub…', icon: 'github', disabled: !!review.stale, title: review.stale ? 'Stale reviews cannot be published' : 'Preview one neutral check run for this head, then confirm to post it', onClick: () => openPublish(review, { onDone: () => ctx.rerender() }) } : null,
    canComment(state.session, review, link) ? { label: 'Post comments to GitHub…', icon: 'github', disabled: !!review.stale, title: review.stale ? 'Stale reviews cannot post comments' : 'Pick findings with a line, preview one COMMENT review, then confirm to post it', onClick: () => openComments(review, { onDone: () => ctx.rerender() }) } : null,
    { label: 'Attach QB evidence…', icon: 'upload', disabled: locked, title: locked ? 'Stale reviews cannot take new evidence' : 'Upload a qb-review-evidence/1 JSON file', onClick: () => fileInput.click() },
    { separator: true },
    { label: 'Delete this review', icon: 'trash', danger: true, onClick: openDelete },
  ], { kind: 'ghost', size: 'sm', ariaLabel: 'More actions', menuLabel: 'More actions', caret: false, content: [icon('menu')] });
  attachBtn = moreMenu.querySelector('.menu-trigger');

  const c = counts(review);
  const summary = h('div', { class: 'review-meta' },
    h('span', { class: 'meta-chip' }, icon('pr'), h('span', { class: 'meta-strong', text: pr.title || pr.url || 'Pull request' }), pr.number != null ? h('span', { class: 'muted', text: ` #${pr.number}` }) : null),
    // KAN-153 11415 ruling 2: a superseded review says which head it applies to here, by the head, not as a pill.
    h('span', { class: 'meta-chip', 'data-testid': 'review-head' }, review.superseded_by ? 'Applies to old head ' : 'head ', h('code', { class: 'sha', title: review.head_sha || '', text: shortSha(review.head_sha) })),
    h('a', { class: 'meta-chip req-version-link', href: `/requests/${request.id}?v=${review.version}`, 'data-link': '', 'data-testid': 'approved-version-link', title: `Read v${review.version} of the request` }, icon('requests'), 'Against ', h('strong', { class: 'mono', text: `v${review.version}` }), h('span', { class: 'mono muted', title: version.digest || '', text: ` ${shortDigest(version.digest)}` })),
    pr.additions != null ? h('span', { class: 'meta-chip diffstat' }, h('span', { class: 'add', text: `+${pr.additions}` }), ' ', h('span', { class: 'del', text: `−${pr.deletions}` })) : null,
    coverageBar(c, reviewStaleKind(review)));

  const staleKind = reviewStaleKind(review);
  const staleBanner = review.stale ? h('div', { class: ['stale-banner', staleKind === 'superseded' && 'is-superseded'], 'data-testid': 'stale-banner', role: 'alert' },
    h('span', { class: 'stale-icon' }, icon(staleKind === 'superseded' ? 'refresh' : 'alert')),
    h('div', { class: 'stale-text' },
      h('strong', { text: staleKind === 'superseded' ? (latestReviewId ? 'Superseded: a newer PR head was reviewed. This review no longer counts.' : 'The PR head moved after this review. Its coverage no longer counts.') : 'Stale: the requirements changed. This review no longer counts.' }),
      h('p', { text: review.stale_reason || 'The requirements or the PR head changed after this review was opened.' })),
    h('div', { class: 'stale-actions' },
      latestReviewId ? linkButton('Open latest review', `/reviews/${latestReviewId}`, { kind: 'primary', size: 'sm' }) : null,
      linkButton(latestN > review.version ? `Open request (v${latestN})` : 'Open request', `/requests/${request.id}`, { kind: 'secondary', size: 'sm' }))) : null;

  const qb = review.qb_evidence;
  const qbSum = qbBindingSummary(qb, { superseded: !!review.superseded_by, headSha: review.head_sha });
  const qbRun = qb ? (qb.run_id || (qb.binding && qb.binding.run_id)) : null;
  const qbCard = qb ? h('div', { class: ['qb-summary', qbSum.binding === 'match' ? 'is-bound' : 'is-unbound'], 'data-testid': 'qb-summary' },
    h('div', { class: 'ev-line' }, h('span', { class: 'ev-dot ev-automated' }, icon('bolt')), h('strong', { text: 'QB evidence' }),
      pill(QB_TRUST_LABEL, 'warn', { class: 'pill pill-warn pill-sm', title: 'Uploaded file; until trusted ingestion exists its results stay Unknown' }),
      // KAN-153 11415 ruling 2: a second warning only on mismatch; a proven match is plain text; unknown claims nothing.
      qbSum.binding === 'mismatch' ? pill('Not bound to this PR', 'warn', { class: 'pill pill-warn pill-sm' }) : null,
      qbSum.binding === 'match' ? h('span', { class: 'small muted', 'data-testid': 'qb-identifiers', text: 'Identifiers match' }) : null),
    // QA round 4: the file's own outcome is secondary, shown muted under the Imported — unverified badge.
    qb.outcome ? h('p', { class: 'small muted qb-outcome', 'data-testid': 'qb-outcome', text: `Reported by the file: ${String(qb.outcome).toLowerCase()}` }) : null,
    h('p', { class: 'qb-title small', text: qbSum.binding_title }),
    qbSum.reasons.length ? h('ul', { class: 'qb-problems' }, qbSum.reasons.map((p) => h('li', { text: p }))) : null,
    (qb.mapping || []).length ? h('ul', { class: 'qb-problems', 'data-testid': 'qb-mapping' }, qb.mapping.map((m) => h('li', {
      text: `${m.evidence_id || '(no id)'} "${m.title || ''}": ${m.status === 'mapped' ? `mapped to ${m.criterion_id}` : m.status === 'rejected' ? `rejected — ${m.problem}` : 'unmapped (unrelated check)'}${m.reported ? ` · reported by the file: ${REPORTED_TEXT[m.reported.status] || m.reported.status}` : ''}`,
    }))) : null,
    qbRun ? h('p', { class: 'small muted mono', text: `run ${qbRun}` }) : null,
    h('p', { class: 'small muted', text: 'Uploaded evidence never upgrades a criterion: every Automated row stays Unknown.' })) : null;

  const flags = review.flags || [];
  const flagsCard = h('div', { class: 'flags' },
    h('div', { class: 'flags-head' }, h('span', { class: 'ev-dot ev-rule' }, icon('rule')), h('strong', { text: 'Review Desk flags' }), h('span', { class: 'muted small', text: ' · whole diff' })),
    flags.length ? h('ul', { class: 'flags-list' }, flags.map((f) => {
      const tied = (review.findings || []).filter((x) => x.kind === 'rule' && x.file === f.file && x.line === f.line && x.text === f.text).map((x) => x.criterion_id);
      return h('li', {}, pill(f.kind, 'warn', { class: 'pill pill-warn pill-sm' }), h('span', { class: 'flag-text', text: f.text }), lineRef(f.file, f.line),
        tied.length ? h('span', { class: 'flag-tied small muted', title: `${RULE_LABEL}. ${HINT_NOTE}`, text: `→ ${tied.join(', ')} (hint)` }) : null);
    }))
      : h('p', { class: 'muted small', text: 'No deterministic flags on this diff.' }),
    mutedBlock(policyMuted, lineRef));

  // The approved requirement stays one click away inside the workspace.
  const reqRef = h('details', { class: 'req-ref', 'data-testid': 'request-reference' },
    h('summary', {}, icon('chevron', 'details-chev'), h('span', { text: `Request v${review.version}: description and exclusions` })),
    h('div', { class: 'req-ref-body' },
      version.description ? h('p', { text: version.description }) : h('p', { class: 'muted', text: 'No description.' }),
      (version.exclusions || []).length ? h('div', { class: 'excl-box' }, h('h3', { class: 'section-label', text: 'Exclusions' }), h('ul', { class: 'excl-list' }, version.exclusions.map((x) => h('li', {}, h('span', { text: x }))))) : null,
      h('a', { href: `/requests/${request.id}?v=${review.version}`, 'data-link': '' }, `Open the request at v${review.version}`)));

  const items = review.items || [];
  const cards = items.map((it) => criterionCard(review, it, critById.get(it.criterion_id), ctx, locked));
  const navBtns = items.map((it) => h('button', { type: 'button', class: 'crit-nav-btn', 'data-cid': it.criterion_id, title: (critById.get(it.criterion_id) || it).text || '', onclick: () => selectCrit(it.criterion_id, { scroll: true, expand: true }) },
    stateIcon((it.human && it.human.state) || 'open'), it.criterion_id));
  let current = null;
  function selectCrit(cid, { scroll = false, expand = false } = {}) {
    current = cid;
    cards.forEach((el) => el.classList.toggle('is-current', el.dataset.cid === cid));
    navBtns.forEach((b) => b.setAttribute('aria-current', String(b.dataset.cid === cid)));
    const el = cards.find((x) => x.dataset.cid === cid);
    if (!el) return;
    if (expand) setExpanded(el, true);
    if (scroll) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  // Senior 11212: on a review opened without a deep link, a visible jump to the first unresolved criterion
  // (a Gap, or an outstanding finding not yet decided Supported / Not applicable) and its cited line.
  const deepLinked = !!(ctx.query.c || ctx.query.line);
  const stateOf = new Map(items.map((it) => [it.criterion_id, (it.human && it.human.state) || 'open']));
  const citeOf = (cid) => (review.findings || []).find((f) => f.criterion_id === cid && f.file && f.change !== 'resolved' && !(f.kind === 'ai' && f.status === 'no-evidence-of-violation'));
  const isUnresolved = (cid) => { const st = stateOf.get(cid); return st === 'gap' || ((st === 'open') && (!!(review.findings || []).some((f) => f.criterion_id === cid && f.change !== 'resolved' && !(f.kind === 'ai' && f.status === 'no-evidence-of-violation')) || (review.pending_findings || []).some((p) => p.criterion_id === cid))); };
  // KAN-153 follow-up 2: a stale or superseded review (head moved, newer head reviewed, requirements changed) no longer
  // counts, so it offers no jump; its stale banner leads to the review or request that does.
  const unresolvedIds = () => (review.stale ? [] : items.map((i) => i.criterion_id).filter(isUnresolved));
  const jumpBox = h('div', { class: 'next-unresolved', 'data-testid': 'next-unresolved', hidden: true });
  let jumpFrom = null;
  function jumpToUnresolved() {
    const ids = unresolvedIds();
    if (!ids.length) return false;
    const cid = ids.find((x) => ids.indexOf(current) < ids.indexOf(x)) || ids[0];
    // Side by side: the criterion and the line both come into view. Stacked (phone): the line is marked and
    // the criterion, which takes focus, is what scrolls into view.
    const stacked = critPanel.getBoundingClientRect().top >= diffPanel.getBoundingClientRect().bottom - 1;
    const f = citeOf(cid);
    if (f) jumpTo(f.file, f.line, { scroll: !stacked });
    selectCrit(cid, { scroll: true, expand: true });
    const card = cards.find((x) => x.dataset.cid === cid);
    const head = card && card.querySelector('.crit-head');
    if (head) { jumpFrom = { card }; head.focus({ preventScroll: true }); }
    renderJump();
    return true;
  }
  function renderJump() {
    const ids = deepLinked ? [] : unresolvedIds();
    if (!ids.length) { jumpBox.hidden = true; jumpBox.textContent = ''; if (deepLinked || review.stale || !items.length) jumpBox.remove(); return; }
    const cid = ids.find((x) => ids.indexOf(current) < ids.indexOf(x)) || ids[0];
    const f = citeOf(cid);
    const where = f ? `${f.file}${f.line != null ? ':' + f.line : ''}` : '';
    jumpBox.hidden = false;
    mount(jumpBox, h('span', { class: 'nu-label' }, 'Next unresolved: ', h('span', { class: 'mono', text: cid }), where ? [' · ', h('span', { class: 'mono', text: where })] : null),
      h('button', { type: 'button', class: 'link-btn small nu-btn', 'aria-label': `Jump to ${cid}${where ? ` and ${where}` : ''} (U)`, onclick: jumpToUnresolved }, 'Jump', h('span', { 'aria-hidden': 'true', text: ' →' })),
      h('kbd', { class: 'nu-kbd', title: 'Keyboard: U', text: 'U' }));
  }
  const critPanel = h('section', { class: 'review-criteria', 'aria-label': 'Criteria and evidence' },
    h('div', { class: 'panel-head' }, h('h2', { class: 'panel-title', text: 'Criteria' }), h('span', { class: 'muted small', text: `${items.length} from v${review.version}` }),
      h('span', { class: 'crit-nav-hint', title: 'Keyboard: J next, K previous, E expand' }, h('kbd', { text: 'J' }), ' ', h('kbd', { text: 'K' }))),
    jumpBox,
    items.length ? h('nav', { class: 'crit-nav', 'aria-label': 'Jump to criterion' }, navBtns) : null,
    aiNotice(aiInfo), findingChangesCard(review),
    items.length ? h('div', { class: 'crit-rows' }, cards) : emptyState({ title: 'No criteria in this version' }),
    h('h2', { class: 'panel-title', text: 'Whole PR' }),
    aiPanel(review, aiInfo, ctx, lineRef, locked), testCheckCard(review, ctx), flagsCard, scopeCard(review), qbCard, reqRef);

  renderJump();
  // Esc inside the criterion you jumped to returns focus to the jump control.
  critPanel.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !jumpFrom || !jumpFrom.card.contains(e.target) || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    const b = jumpBox.querySelector('button');
    if (b && !jumpBox.hidden) { b.focus(); jumpFrom = null; }
  });
  const flaggedIn = (f) => annotations.filter((a) => a.file === f.path).length;
  const fileNav = files.length > 1 ? h('nav', { class: 'file-nav', 'aria-label': 'Changed files' }, files.map((f, i) => h('button', { type: 'button', class: 'file-nav-item', 'data-file-index': String(i), onclick: () => gotoFile(i) },
    h('span', { class: 'mono', text: f.path }),
    flaggedIn(f) ? statusEl('warn', 'alert', plural(flaggedIn(f), 'note', 'notes')) : null,
    h('span', { class: 'diffstat' }, h('span', { class: 'add', text: `+${f.additions}` }), ' ', h('span', { class: 'del', text: `−${f.deletions}` }))))) : null;
  const diffPanel = h('section', { class: 'review-diff', 'aria-label': 'Diff' },
    h('div', { class: 'panel-head' }, h('h2', { class: 'panel-title', text: 'Changes' }),
      h('span', { class: 'muted small', text: `${plural(files.length, 'file', 'files')}${annotations.some((a) => a.file) ? ` · ${plural(new Set(annotations.filter((a) => a.file).map((a) => `${a.file}:${a.side === 'old' ? 'o' : ''}${a.line}`)).size, 'referenced line', 'referenced lines')}` : ''}` }),
      files.length > 1 ? h('span', { class: 'panel-tools' },
        h('button', { type: 'button', class: 'link-btn small', onclick: (e) => e.target.closest('.review-diff').querySelectorAll('details.diff-file').forEach((d) => { d.open = true; }) }, 'Expand all'),
        h('button', { type: 'button', class: 'link-btn small', onclick: (e) => e.target.closest('.review-diff').querySelectorAll('details.diff-file').forEach((d) => { d.open = false; }) }, 'Collapse all')) : null),
    fileNav,
    diffResult.error ? h('div', { class: 'diff-empty', 'data-testid': 'diff-unavailable', role: 'status' }, h('strong', { text: 'The diff could not be loaded.' }), h('span', { text: `${diffResult.error.message || 'Try again.'} Findings and decisions below still apply to head ${shortSha(review.head_sha)}.` }))
      : renderDiff(files, annotations));
  const diffEl = diffPanel.querySelector('.diff');
  if (diffEl && files.length) {
    const wrapBox = h('input', { type: 'checkbox', id: 'diff-wrap', checked: true, onchange: (e) => diffEl.classList.toggle('is-nowrap', !e.target.checked) });
    diffPanel.querySelector('.panel-head').append(h('label', { class: 'wrap-toggle small', for: 'diff-wrap' }, wrapBox, ' Wrap lines'));
  }
  let fileIdx = -1;
  function gotoFile(i) {
    const list = [...diffPanel.querySelectorAll('details.diff-file')];
    if (!list.length) return;
    fileIdx = (i + list.length) % list.length;
    list[fileIdx].open = true;
    list[fileIdx].scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // Page shortcuts (listed in the ? overlay): J / K criteria, E expand, [ / ] files.
  state.pageKeys = (e) => {
    const k = e.key;
    // KAN-153 11315: A opens the approved request version this review is bound to.
    if (k === 'a' || k === 'A') { e.preventDefault(); ctx.navigate(`/requests/${request.id}?v=${review.version}`); return true; }
    const ids = items.map((i) => i.criterion_id);
    if (!ids.length && k !== '[' && k !== ']') return false;
    const at = ids.indexOf(current);
    if (k === 'j' || k === 'J') { e.preventDefault(); selectCrit(ids[Math.min(ids.length - 1, at + 1)], { scroll: true }); return true; }
    if (k === 'k' || k === 'K') { e.preventDefault(); selectCrit(ids[Math.max(0, at < 0 ? 0 : at - 1)], { scroll: true }); return true; }
    if (k === 'u' || k === 'U') { if (jumpToUnresolved()) e.preventDefault(); return true; }
    if ((k === 'e' || k === 'E') && current) { e.preventDefault(); const el = cards.find((x) => x.dataset.cid === current); setExpanded(el, el.classList.contains('is-collapsed')); return true; }
    if (k === ']') { e.preventDefault(); gotoFile(fileIdx + 1); return true; }
    if (k === '[') { e.preventDefault(); gotoFile(fileIdx <= 0 ? -1 : fileIdx - 1); return true; }
    return false;
  };
  // Deep link from the request page: ?c=C3&line=stock.py:17 selects the criterion and shows the line.
  const want = ctx.query.c;
  const wantLine = ctx.query.line ? /^(.*):(\d+)$/.exec(ctx.query.line) : null;
  setTimeout(() => {
    if (!ctx.isCurrent()) return;
    if (want && items.some((i) => i.criterion_id === want)) selectCrit(want, { scroll: true, expand: true });
    if (wantLine) jumpTo(wantLine[1], Number(wantLine[2]));
  }, 0);

  ctx.onDecision = (rv) => {
    state.invalidateSearch();
    ((rv && rv.items) || []).forEach((it) => stateOf.set(it.criterion_id, (it.human && it.human.state) || 'open'));
    renderJump();
  };
  return h('div', { class: 'page page-review' },
    pageHeader({
      // KAN-153 11415 ruling 1: the full title once, as the H1; the last crumb is "Request vN" (the reviewed version)
      // with the full title in its accessible name; absent parts are omitted.
      eyebrow: h('span', { class: 'crumbs' }, h('a', { href: '/reviews', 'data-link': '', class: 'crumb' }, 'Reviews'), h('span', { class: 'crumb-sep', text: '/' }), prCrumb ? [prCrumb, h('span', { class: 'crumb-sep', text: '/' })] : null,
        h('a', { href: `/requests/${request.id}`, 'data-link': '', class: 'crumb crumb-title', 'aria-label': `${reqCrumb}: ${request.title}`, title: request.title, text: reqCrumb })),
      title: request.title, // KAN-153 11446: wraps in full at every width (no ellipsis, no clamp)
      badges: [isRetro ? retroLabel() : null, review.fixture || (link && link.fixture) ? fixturePill() : null, reviewStatePill(review)],
      actions: [fileInput, rereviewBtn, exportMenu, moreMenu],
    }),
    summary,
    staleBanner,
    isRetro ? retroCallout() : null,
    isRetro ? (() => { const t = prDescriptionFor(request, link); return t ? h('details', { class: 'pr-desc' }, h('summary', {}, icon('chevron', 'details-chev'), h('span', { text: "PR description (author's, not pre-change intent)" })), h('div', { class: 'pr-desc-body' }, h('div', { class: 'pr-desc-text', text: plainPrText(t) }))) : null; })() : null,
    h('div', { class: 'review-split' }, diffPanel, critPanel));
}
