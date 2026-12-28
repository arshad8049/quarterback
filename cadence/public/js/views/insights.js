// KAN-148: Insights — what reviewers recorded in this workspace, always as "n of N" (never a bare percentage), and the
// per-repository rule policy (mute noisy rule hints; they stay counted). Numbers come from GET /api/insights, which
// derives them from stored reviews and decisions only (worker/insights.js). No accuracy claims.
import { h } from '../dom.js';
import { api } from '../api.js';
import { pageHeader, button, toast, toastError, emptyState } from '../ui.js';

const of = (n, d) => `${n} of ${d}`;
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const SOURCE = { rule: 'Rule hints', ai: 'AI (advisory)', sample: 'Sample data', deterministic: 'Test check', testcheck: 'Test check' };

const row = (testid, title, value, note) => h('li', { class: 'limit-row', 'data-testid': testid },
  h('span', { class: 'limit-text' }, h('span', { class: 'limit-title', text: title }), note ? h('span', { class: 'limit-note', text: note }) : null),
  h('span', { class: 'ins-value mono', text: value }));
const group = (id, title, sub, ...body) => h('section', { class: 'settings-group', 'aria-labelledby': id, 'data-testid': `insights-${id}` },
  h('div', { class: 'settings-group-head' }, h('h2', { class: 'section-title', id, text: title }), sub ? h('p', { class: 'section-sub', text: sub }) : null),
  h('div', { class: 'settings-group-body' }, ...body));

function findingRows(t, defs) {
  const f = t.findings; const N = f.raised;
  return [
    row('ins-raised', 'Findings raised', String(N), `${defs.raised} Across ${plural(t.pull_requests, 'pull request')} and ${plural(t.reviews, 'review')}.`),
    ...Object.entries(f.by_source).sort().map(([src, n]) => row(`ins-source-${src}`, `From ${SOURCE[src] || src}`, of(n, N), null)),
    row('ins-gap', 'Requirement marked a gap', of(f.gap_recorded, N), defs.gap_recorded),
    row('ins-met', 'Requirement marked supported', of(f.criterion_met, N), defs.criterion_met),
    row('ins-na', 'Requirement marked not applicable', of(f.not_applicable, N), defs.not_applicable),
    row('ins-undecided', 'Requirement still open', of(f.undecided, N), defs.undecided),
    row('ins-diffwide', 'Not tied to a requirement', of(f.diff_wide, N), defs.diff_wide),
    row('ins-corrected', 'Corrected on a later revision', of(f.corrected, N), defs.corrected),
    row('ins-muted', 'Muted by repository policy', of(f.muted_by_policy, N), defs.muted_by_policy),
    row('ins-awaiting', 'Awaiting a decision (not counted above)', String(t.awaiting_decision), defs.awaiting_decision),
    // KAN-140 11351: earlier AI findings carried to the latest head and not re-checked there (neither raised nor corrected).
    t.not_rechecked ? row('ins-not-rechecked', 'Not re-checked on the latest head (not counted above)', String(t.not_rechecked), defs.not_rechecked) : null,
  ].filter(Boolean);
}
function criteriaRows(c) {
  return [
    row('ins-criteria-supported', 'Supported', of(c.supported, c.total), null),
    row('ins-criteria-gap', 'Gap', of(c.gap, c.total), null),
    row('ins-criteria-na', 'Not applicable', of(c.not_applicable, c.total), null),
    row('ins-criteria-open', 'Still open', of(c.open, c.total), 'Requirements of the latest review of each pull request.'),
  ];
}

function repoRow(r) {
  const f = r.findings;
  const note = `${plural(f.raised, 'finding')} · gap ${of(f.gap_recorded, f.raised)} · corrected ${of(f.corrected, f.raised)} · muted ${of(f.muted_by_policy, f.raised)}`;
  return h('li', { class: 'limit-row', 'data-testid': 'insights-repo' },
    h('span', { class: 'limit-text' },
      h('span', { class: 'limit-title mono', text: r.repo || 'Not linked to a repository' }),
      h('span', { class: 'limit-note', text: note })),
    h('span', { class: 'ins-value mono', text: `open ${of(r.criteria.open, r.criteria.total)}` }));
}

// KAN-148 slice 2: weekly trends. The table is the source of truth; the small bar is decorative (aria-hidden).
const fmtWeek = (w) => new Date(w.start + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
// Width via the CSSOM (the CSP forbids inline style attributes).
function bar(frac) {
  const el = h('span', { class: 'ins-bar', 'aria-hidden': 'true' });
  el.style.setProperty('--w', `${Math.round(frac * 100)}%`);
  return el;
}
function trendsTable(tr) {
  const max = Math.max(1, ...tr.weeks.map((w) => w.findings.new));
  const head = h('thead', {}, h('tr', {}, ['Week of', 'Reviews', 'New findings', 'Upheld as a gap', 'Corrected later', 'Decisions recorded'].map((c) => h('th', { scope: 'col', text: c }))));
  const body = h('tbody', {}, [...tr.weeks].map((w) => {
    const label = h('th', { scope: 'row' }, h('span', { text: fmtWeek(w) }), h('span', { class: 'ins-week mono', text: w.week }));
    if (w.empty) return h('tr', { class: 'is-empty', 'data-week': w.week }, label, h('td', { colspan: '5', class: 'pg-quiet', text: 'No reviews' }));
    const f = w.findings; const d = w.decisions;
    return h('tr', { 'data-week': w.week }, label,
      h('td', { class: 'mono', text: String(w.reviews) }),
      h('td', { class: 'mono' }, h('span', { text: String(f.new) }), bar(f.new / max)),
      h('td', { class: 'mono', text: of(f.gap_recorded, f.new) }),
      h('td', { class: 'mono', text: of(f.corrected, f.new) }),
      h('td', { class: 'mono', text: d.total ? `${d.total} (gap ${of(d.gap, d.total)})` : '0' }));
  }));
  const out = tr.outside_window || {};
  return h('div', {},
    h('div', { class: 'ins-trends-wrap', tabindex: '0', role: 'region', 'aria-label': 'Weekly trends table (scrolls sideways on small screens)' },
      h('table', { class: 'ins-trends' }, h('caption', { class: 'sr-only', text: 'Last 8 weeks: what reviewers recorded each week' }), head, body)),
    h('p', { class: 'pg-quiet ins-trends-note', text: tr.note + (out.reviews ? ` ${plural(out.reviews, 'older review')} not shown.` : '') }));
}

// "Show first": ordering only. Findings of these kinds come first in this repository's reviews; nothing is hidden.
function severityGroup(p, kinds) {
  const boxes = kinds.map((k) => {
    const input = h('input', { type: 'checkbox', 'data-kind': k.kind });
    input.checked = (p.high_kinds || []).includes(k.kind);
    return h('label', { class: 'ins-rule' }, input, h('span', { text: k.label }));
  });
  const grp = h('span', { class: 'ins-rules', role: 'group', 'aria-label': `Show first for ${p.repo}` }, h('span', { class: 'ins-group-label', text: 'Show first' }), boxes);
  grp.addEventListener('change', async (ev) => {
    const box = ev.target.closest('input[data-kind]');
    if (!box) return;
    ev.stopPropagation();
    const all = [...grp.querySelectorAll('input[data-kind]')];
    all.forEach((b) => { b.disabled = true; });
    try {
      const res = await api.setSeverity(p.repo, all.filter((b) => b.checked).map((b) => b.dataset.kind));
      p.high_kinds = res.policy.high_kinds;
      toast(`Severity saved for ${p.repo}.`, 'success');
    } catch (e) {
      box.checked = !box.checked;
      toastError(e);
    } finally { all.forEach((b) => { b.disabled = false; }); }
  });
  return grp;
}

function policyRow(p, rules, kinds = []) {
  const boxes = rules.map((r) => {
    const input = h('input', { type: 'checkbox', checked: p.muted_rules.includes(r.kind) ? '' : null, 'data-rule': r.kind });
    input.checked = p.muted_rules.includes(r.kind);
    return h('label', { class: 'ins-rule' }, input, h('span', { text: r.label }));
  });
  const el = h('li', { class: 'limit-row ins-policy', 'data-testid': 'policy-row' },
    h('span', { class: 'limit-text' }, h('span', { class: 'limit-title mono', text: p.repo }),
      h('span', { class: 'limit-note', text: p.muted_rules.length ? `Hidden by default in this repository's reviews: ${p.muted_rules.length}` : 'No rule hints muted' })),
    h('span', { class: 'ins-groups' },
      h('span', { class: 'ins-rules', role: 'group', 'aria-label': `Muted rule hints for ${p.repo}` }, h('span', { class: 'ins-group-label', text: 'Mute' }), boxes),
      severityGroup(p, kinds)));
  el.addEventListener('change', async (ev) => {
    const box = ev.target.closest('input[data-rule]');
    if (!box) return;
    const all = [...el.querySelectorAll('input[data-rule]')];
    all.forEach((b) => { b.disabled = true; });
    try {
      const res = await api.setPolicy(p.repo, all.filter((b) => b.checked).map((b) => b.dataset.rule));
      p.muted_rules = res.policy.muted_rules;
      el.querySelector('.limit-note').textContent = p.muted_rules.length ? `Hidden by default in this repository's reviews: ${p.muted_rules.length}` : 'No rule hints muted';
      toast(`Policy saved for ${p.repo}.`, 'success');
    } catch (e) {
      box.checked = !box.checked;
      toastError(e);
    } finally { all.forEach((b) => { b.disabled = false; }); }
  });
  return el;
}

export async function insightsView(ctx) {
  ctx.setTitle('Insights');
  const header = pageHeader({ title: 'Insights', subtitle: 'What reviewers recorded in this workspace. Counts, not an accuracy measure.' });
  let data; let pol;
  try { [data, pol] = await Promise.all([api.insights(), api.policies()]); } catch (e) {
    return h('div', { class: 'page page-narrow pg-insights' }, header, h('div', { class: 'pg-error' }, emptyState({ title: 'Insights did not load', body: e.message, actions: button('Try again', { onClick: () => ctx.rerender() }) })));
  }
  const t = data.total;
  const defs = data.definitions || {};
  const intro = h('p', { class: 'pg-quiet ins-intro' }, h('strong', { text: data.label }), ` · ${data.note}`,
    t.sample_reviews ? ` Includes ${plural(t.sample_reviews, 'sample review')}.` : null,
    t.stale_latest ? ` ${plural(t.stale_latest, 'latest review')} ${t.stale_latest === 1 ? 'is' : 'are'} stale.` : null);
  const body = t.pull_requests
    ? [
      group('total', 'All repositories', 'Findings and requirement decisions on the latest review of each pull request.',
        h('ul', { class: 'limits' }, findingRows(t, defs)),
        h('h3', { class: 'pg-subhead', text: 'Requirements' }),
        h('ul', { class: 'limits' }, criteriaRows(t.criteria))),
      group('by-repo', 'By repository', null, h('ul', { class: 'limits' }, data.repos.map(repoRow))),
      data.trends ? group('trends', 'Last 8 weeks', 'Each week counts reviews started, findings first seen and decisions recorded. Counts, not an accuracy measure.', trendsTable(data.trends)) : null,
    ]
    : [emptyState({ title: 'No reviews yet', body: 'Insights count what reviewers record. Start a review and decide its requirements to see numbers here.' })];
  const rules = pol.mutable_rules || [];
  const policySection = group('policy', 'Rule policy', 'Mute noisy rule hints per repository. Muted hints are hidden by default in that repository\'s reviews and still counted above. Disabled or skipped tests and your declared scope are never muted. Show first only changes the order; it never hides a finding.',
    pol.policies.length
      ? h('ul', { class: 'limits' }, pol.policies.map((p) => policyRow(p, rules, pol.orderable_kinds || [])))
      : h('p', { class: 'pg-quiet', text: 'Repositories appear here once you add one or link a pull request.' }));
  return h('div', { class: 'page page-narrow pg-insights' }, header, intro, ...body, policySection);
}
