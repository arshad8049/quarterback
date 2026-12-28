// AI review UI pieces (KAN-139/142). AI results are advisory, always labelled so, and never fill
// the Automated row. While the engine is switched off the review shows one plain notice and each
// criterion a single muted "AI review off" line; the reason list (with codes) lives in Settings only.
import { h, icon, time } from '../dom.js';
import { api } from '../api.js';
import { button, busy, pill, toast, callout } from '../ui.js';
import { state } from '../state.js';
import { handoffApplies } from '../handoff.js';

export const ADVISORY = 'Advisory — never a pass';
const STATUS = { 'at-risk': ['at-risk', 'danger'], 'no-evidence-of-violation': ['no evidence of violation', 'neutral'], 'cannot-tell': ['cannot-tell', 'warn'], 'needs-human-review': ['Needs human review', 'warn'] };
const PRIOR = { resolved: 'ok', 'still-present': 'danger', 'cannot-tell': 'warn', 'not-assessed': 'neutral' };
export const AI_OFF = 'AI review off';
export const AI_GUEST_NOTICE = 'Sign in with GitHub to use AI review';
export const AI_SIGN_IN_NOTICE = 'Sign in with GitHub to run AI review.';
export const AI_LIMITS_NOTICE = 'AI review is off until usage limits are approved.';
// KAN-146 C1: the production beta (CADENCE_BETA_NO_AI). Shown to everyone, guest or signed in, instead of the notices above.
export const AI_BETA_NOTICE = 'AI review is off for this beta. No code or diff is sent to an AI model.';
export const isBetaOff = (info) => !!(info && info.beta_off);
export const AI_NO_HANDOFF = 'Nothing to hand off: the AI could not tell from the diff. Decide this criterion yourself.';

// Plain-language text for each switch-off reason (Settings → Details for administrators only).
const CAP_NAMES = {
  AI_CAP_USER_DAILY_USD: 'per-user daily spend', AI_CAP_USER_DAILY_REVIEWS: 'per-user daily reviews',
  AI_CAP_GLOBAL_DAILY_USD: 'service-wide daily spend', AI_CAP_GLOBAL_MONTHLY_USD: 'service-wide monthly spend',
};
export function plainAiReason(r) {
  switch (r && r.code) {
    case 'sign_in_required': return 'This is a guest workspace. AI review needs a GitHub sign-in.';
    case 'no_api_key': return 'No AI provider key is configured on the server.';
    case 'not_approved': return 'The owner has not approved paid AI usage yet.';
    case 'cap_missing': return `A usage limit is not set yet: ${CAP_NAMES[r.env] || 'a spending limit'}.`;
    case 'ledger_unbound': return 'The usage ledger that enforces the limits is not connected.';
    case 'no_provider': return 'No AI provider is configured.';
    case 'beta_off': return 'AI review is off for this beta.';
    default: return 'AI review is unavailable right now.';
  }
}
const isGuestAi = (info) => (info && info.reasons ? info.reasons.some((r) => r.code === 'sign_in_required')
  : !(state.session && state.session.user && state.session.user.kind === 'github'));

// The one notice per review while AI is off (top of the criteria panel).
export function aiNotice(info) {
  if (info && info.enabled) return null;
  const guest = isGuestAi(info);
  const signInOn = state.session && state.session.auth && state.session.auth.github === 'on';
  const text = isBetaOff(info) ? AI_BETA_NOTICE : guest ? (signInOn ? AI_SIGN_IN_NOTICE : `${AI_GUEST_NOTICE} (coming soon)`) : AI_LIMITS_NOTICE;
  return callout('info', null, h('span', {}, h('span', { text }), ' ', h('span', { class: 'muted', text: 'Rules, QB evidence and your decisions work as usual.' })), { 'data-testid': 'ai-notice', class: 'callout callout-info ai-notice' });
}

// The finding a criterion AI row stands for (its first verified citation is the location).
function aiFinding(item) {
  const ai = item.ai || {};
  const c = (ai.citations || [])[0] || {};
  return { kind: 'ai', criterion_id: item.criterion_id, status: ai.status, file: c.file || null, line: c.line ?? null, text: ai.finding,
    ...(ai.gate ? { model_status: ai.model_status, gate: ai.gate } : {}) }; // KAN-131 11213: the brief states needs-human-review
}
const unrequestedFinding = (u) => {
  const c = (u.citations || [])[0] || {};
  return { kind: 'ai', subkind: 'unrequested', criterion_id: null, file: c.file || null, line: c.line ?? null, text: u.description };
};
const advisoryPill = () => h('span', { class: 'pill pill-neutral pill-sm ai-advisory', title: 'AI output is advisory evidence only. A person decides.', text: ADVISORY });
const chips = (cites, lineRef) => (cites && cites.length
  ? h('span', { class: 'ai-cites' }, cites.map((c) => { const b = lineRef(c.file, c.line); if (b) { b.dataset.testid = 'citation-chip'; b.classList.add('citation-chip'); b.title = `Verified in the diff: ${c.quote}`; } return b; }))
  : null);

// Content of the per-criterion "AI review" evidence row (fixture examples are added by the caller).
export function aiRowContent(item, info, lineRef, handoff) {
  const ai = item.ai;
  if (ai && ai.status) {
    const [label, kind] = STATUS[ai.status] || [ai.status, 'neutral'];
    // KAN-131 11213: needs-human-review carries an icon as well as its own label, so it never reads by colour alone.
    const nhr = ai.status === 'needs-human-review';
    return h('div', { class: 'ai-result' },
      h('div', { class: 'ev-line' }, pill(label, kind, nhr ? { class: `pill pill-${kind} pill-sm`, icon: 'user' } : { class: `pill pill-${kind} pill-sm pill-dot` }), ai.confidence ? h('span', { class: 'ev-src mono', text: `confidence ${ai.confidence}` }) : null, advisoryPill()),
      h('p', { class: 'ev-text', text: ai.finding || '' }),
      chips(ai.citations, lineRef),
      // KAN-143 (senior 11205): Cadence's test check; the label and the sentence carry the meaning, not the colour.
      ai.gate ? h('p', { class: 'ev-help ai-gate', 'data-testid': 'ai-gate', text: `${ai.gate.message || ''}${(ai.gate.evidence || []).length ? ` Evidence: ${ai.gate.evidence.slice(0, 3).map((e) => `${e.file}:${e.line ?? '?'}${e.side === 'old' ? ' (old side)' : ''} ${e.text}`).join('; ')}.` : ''}` }) : null,
      ai.gate ? h('p', { class: 'ev-help small muted', 'data-testid': 'ai-model-said', text: `Model said: ${ai.model_status}` }) : null,
      ai.downgraded_from === 'at-risk' ? h('p', { class: 'ev-help', text: 'The model said at-risk, but its citation was not found in the diff, so this shows as cannot-tell.' })
        : ai.uncited && ai.status !== 'no-evidence-of-violation' ? h('p', { class: 'ev-help', text: 'No citation could be verified in the diff.' }) : null,
      // KAN-131 11213 layout: lost coverage elsewhere comes after everything about this finding, set apart (styles.css).
      ai.gate && (ai.gate.other_evidence || []).length ? h('p', { class: 'ev-help small', 'data-testid': 'ai-gate-other', text: `Also in this diff (not tied to this finding): ${ai.gate.other_evidence.slice(0, 3).map((e) => `${e.file}:${e.line ?? '?'}${e.side === 'old' ? ' (old side)' : ''} ${e.text}`).join('; ')}.` }) : null,
      // KAN-137 ruling G: a criterion AI row with a finding can be handed off (nothing to fix on no-evidence-of-violation).
      // KAN-153 follow-up 3 + senior 11227 #1: nor on any cannot-tell (cited or not): insufficient evidence; a person decides it.
      handoff && ai.finding && handoffApplies(aiFinding(item)) ? h('div', { class: 'finding-foot' }, handoff(aiFinding(item)))
        : handoff && ai.status === 'cannot-tell' ? h('p', { class: 'ev-help small muted', 'data-testid': 'ai-no-handoff', text: AI_NO_HANDOFF }) : null);
  }
  if (info && info.enabled) {
    return h('div', { class: 'ev-empty' }, h('span', { class: 'ev-value', text: 'Not run on this head yet' }), advisoryPill());
  }
  return h('div', { class: 'ev-empty' }, h('span', { class: 'ev-value ev-disabled ev-off muted' }, AI_OFF));
}

// Settings → Usage & limits: collapsed reason list for administrators (plain language, codes in monospace).
export function aiAdminDetails(info) {
  const reasons = (info && info.reasons) || [];
  if (!reasons.length) return null;
  return h('details', { class: 'admin-details', 'data-testid': 'ai-admin-details' },
    h('summary', {}, icon('chevron', 'details-chev'), h('span', { text: 'Details for administrators' })),
    h('div', { class: 'admin-details-body' },
      h('p', { class: 'small muted', text: 'Why AI review is off. Every item must be resolved before any model is called.' }),
      h('ul', { class: 'admin-reasons' }, reasons.map((r) => h('li', {},
        h('span', { text: plainAiReason(r) }), ' ',
        h('code', { class: 'mono small admin-code', text: r.env ? `${r.code} · ${r.env}` : r.code }))))));
}

// Diff annotations for every verified AI citation (so citation chips can scroll to them).
export function aiAnnotations(review) {
  const out = [];
  for (const f of review.findings || []) {
    if (f.kind !== 'ai') continue;
    for (const c of f.citations || []) out.push({ file: c.file, line: c.line, kind: 'ai', label: 'AI (advisory)', text: f.text, criterion_id: f.criterion_id });
  }
  return out;
}

// Signed-in users with AI on: their caps and what they used today (numbers from GET /api/ai).
const usd = (n) => `$${Number(n || 0).toFixed(2)}`;
function capsSummary(info) {
  const c = info.caps || {};
  const u = (info.usage && info.usage.user) || {};
  const n = u.today_reviews || 0;
  return h('p', { class: 'small muted ai-caps', 'data-testid': 'ai-caps' },
    `Your limits: ${usd(c.user_daily_usd)} / day · ${c.user_daily_reviews ?? '—'} reviews / day · used today ${usd(u.today_usd)} (${n} review${n === 1 ? '' : 's'}). `,
    h('a', { href: '/settings#usage', 'data-link': '' }, 'Usage & limits'));
}

// Review-level AI panel: run / retry button, failure state, truncation notice, unrequested changes, re-assessment.
export function aiPanel(review, info, ctx, lineRef, locked) {
  const ai = review.ai || null;
  if (!info || !info.enabled) {
    if (!ai || ai.status !== 'done') return null;
  }
  const failed = ai && ai.status === 'ai_failed';
  let runBtn = null;
  // Senior 11375: completed means done WITH a run id (the Worker's validDone). A done record without one is incomplete:
  // it is never shown as completed, and rerunning it is an explicit user action (rerun_incomplete) under the normal caps.
  const done = !!(ai && ai.status === 'done' && ai.run_id);
  const incomplete = !!(ai && ai.status === 'done' && !ai.run_id);
  // KAN-139 11350: one AI run per PR head; a completed run is never re-run (a new head gets a new review).
  if (info && info.enabled && !locked && !done) {
    runBtn = button(incomplete ? 'Rerun AI review' : failed ? 'Retry AI review' : 'Run AI review', { kind: failed || incomplete ? 'primary' : 'secondary', icon: 'cpu', size: 'sm' });
    runBtn.addEventListener('click', () => busy(runBtn, async () => {
      const toCanonical = (id, msg) => { toast(msg, 'info'); if (ctx.navigate) ctx.navigate(`/reviews/${id}`); else ctx.rerender(); };
      try {
        const res = await api.runAi(review.id, incomplete ? { rerun_incomplete: true } : undefined);
        if (res && res.review && res.review.id !== review.id) return toCanonical(res.review.id, 'This PR head already has an AI review on another review. Opened it.');
        toast(res && res.ai_reused ? 'This PR head already has an AI review; showing it.' : 'AI review recorded (advisory).', 'success');
      } catch (e) {
        const canon = e && e.details && e.details.canonical_review_id;
        if (e && e.code === 'ai_failed') toast('AI review failed. The review is still usable.', 'error');
        else if (e && e.code === 'duplicate_review' && canon) return toCanonical(canon, 'Another review of this same PR head is the current one. Opened it; run AI review there.');
        else if (e && e.code === 'ai_running') toast('An AI review of this PR head is already running.', 'info');
        else if (e && e.code === 'ai_incomplete') toast('The stored AI result for this PR head is incomplete; nothing was run. Use Rerun AI review on the current review to run it again.', 'info');
        else throw e;
      }
      ctx.rerender();
    }));
  }
  const usage = ai && ai.usage ? `${ai.usage.input_tokens} in / ${ai.usage.output_tokens} out tokens · ≈$${Number(ai.usage.cost_usd || 0).toFixed(4)}${ai.usage.estimated ? ' (estimated)' : ''}` : null;
  const tr = ai && ai.truncation;
  const unreq = (ai && ai.unrequested) || [];
  const re = (ai && ai.reassessment) || [];
  return h('div', { class: 'ai-panel', 'data-testid': 'ai-panel' },
    h('div', { class: 'flags-head' }, h('span', { class: 'ev-dot ev-ai' }, icon('cpu')), h('strong', { text: 'AI review' }), advisoryPill(),
      ai && ai.at ? h('span', { class: 'muted small' }, ' · ', time(ai.at)) : null, runBtn ? h('span', { class: 'ai-run' }, runBtn) : null),
    failed ? h('div', { class: 'ai-failed', 'data-testid': 'ai-failed', role: 'status' },
      h('strong', { text: 'AI review failed' }), h('p', { class: 'small', text: `${ai.message || 'The model call failed.'} (${ai.reason}) The review is still usable; decide each criterion yourself or retry.` })) : null,
    incomplete ? h('div', { class: 'ai-failed', 'data-testid': 'ai-incomplete', role: 'status' },
      h('strong', { text: 'AI result incomplete' }), h('p', { class: 'small', text: 'The stored AI result has no run id, so it is not treated as a completed review and is never reused. Rerun AI review to run it again; the run counts against your limits.' })) : null,
    info && info.enabled ? capsSummary(info) : null,
    ai && ai.status === 'done' ? h('p', { class: 'small muted', text: `${ai.model} · ${usage || ''} · AI never passes a criterion or completes a review.` }) : null,
    done && info && info.enabled ? h('p', { class: 'small muted', 'data-testid': 'ai-done-once', text: 'AI review runs once per PR head. A new head gets a new review.' }) : null,
    tr && tr.truncated ? h('p', { class: 'small ai-trunc', 'data-testid': 'ai-truncation', text: tr.notice }) : null,
    ai && ai.status === 'done' ? h('div', { class: 'ai-unrequested', 'data-testid': 'ai-unrequested' },
      h('h3', { class: 'section-label', text: 'Unrequested changes (no criterion asked for these)' }),
      unreq.length ? h('ul', { class: 'flags-list' }, unreq.map((u) => h('li', {}, h('span', { class: 'flag-text', text: u.description }), chips(u.citations, lineRef), u.uncited ? h('span', { class: 'small muted', text: ' (uncited)' }) : null,
          ctx && ctx.handoff ? ctx.handoff(unrequestedFinding(u)) : null)))
        : h('p', { class: 'muted small', text: 'None reported.' })) : null,
    re.length ? h('div', { class: 'ai-reassess', 'data-testid': 'ai-reassessment' },
      h('h3', { class: 'section-label', text: 'Earlier head: prior AI findings' }),
      h('ul', { class: 'flags-list' }, re.map((x) => h('li', {}, pill(x.outcome, PRIOR[x.outcome] || 'neutral', { class: `pill pill-${PRIOR[x.outcome] || 'neutral'} pill-sm` }), h('span', { class: 'flag-text', text: `${x.criterion_id || 'unrequested'} · ${x.note || ''}` }))))) : null);
}
