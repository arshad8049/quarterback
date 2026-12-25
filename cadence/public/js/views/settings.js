// KAN-153 phase 3: Settings in five groups — Account, Workspace, AI usage and limits, Appearance, Data and privacy.
// The theme control stays the single item in the account menu (DESIGN.md); Settings only reports the current theme.
import { h, icon, fullDate } from '../dom.js';
import { api } from '../api.js';
import { state } from '../state.js';
import { pageHeader, button, kv, toast, toastError, confirmModal, emptyState } from '../ui.js';
import { aiAdminDetails, plainAiReason, isBetaOff } from './ai.js';
import { statusEl } from './overview.js';

const group = (id, title, sub, ...body) => h('section', { class: 'settings-group', 'aria-labelledby': id, 'data-testid': `settings-${id}` },
  h('div', { class: 'settings-group-head' }, h('h2', { class: 'section-title', id, text: title }), sub ? h('p', { class: 'section-sub', text: sub }) : null),
  h('div', { class: 'settings-group-body' }, ...body));

// One line per setting: name and note on the left, state (icon + text) on the right.
const limitRow = (title, stateEl, note) => h('li', { class: 'limit-row' },
  h('span', { class: 'limit-text' }, h('span', { class: 'limit-title', text: title }), note ? h('span', { class: 'limit-note', text: note }) : null),
  stateEl);

// Plain reasons AI review is off, one line each (the codes stay in the collapsed administrator details).
function offReasons(ai) {
  const seen = new Set();
  const out = [];
  for (const r of (ai && ai.reasons) || []) {
    const key = r.code === 'cap_missing' ? 'cap_missing' : r.code;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r.code === 'cap_missing' ? 'Usage limits are not set yet.' : plainAiReason(r));
  }
  return out;
}

export async function settingsView(ctx) {
  ctx.setTitle('Settings');
  const header = pageHeader({ title: 'Settings' });
  let session; let health; let ai;
  try {
    [session, health, ai] = await Promise.all([api.session(), state.health ? Promise.resolve(state.health) : api.health().catch(() => null), api.aiStatus().then((j) => j.ai).catch(() => null)]);
  } catch (e) {
    return h('div', { class: 'page page-narrow pg-settings' }, header, h('div', { class: 'pg-error' }, emptyState({ title: 'Settings did not load', body: e.message, actions: button('Try again', { onClick: () => ctx.rerender() }) })));
  }
  const ws = session.workspace || {};
  const auth = session.auth || { github: 'off', signed_in: false };
  const signedIn = !!(auth.signed_in && session.user);
  const demo = !!ws.demo || (!signedIn && ws.kind !== 'github');
  const noSamples = session.fixtures_enabled === false; // KAN-146 11249: production has no sample data

  // Account
  let account;
  if (signedIn) {
    const out = button('Sign out', { kind: 'secondary', icon: 'logout' });
    out.addEventListener('click', async () => { try { await api.logout(); } catch (e) { toastError(e); return; } location.assign('/'); });
    account = group('account', 'Account', null,
      kv([['GitHub', h('span', { class: 'mono', text: session.user.login || session.user.name || 'GitHub user' })], session.user.name && session.user.name !== session.user.login ? ['Name', session.user.name] : null]),
      h('div', { class: 'pg-actions' }, out));
  } else {
    const signIn = auth.github === 'on' && auth.login_url
      ? h('a', { class: 'btn btn-secondary', href: `${auth.login_url}?next=${encodeURIComponent('/settings')}` }, icon('github'), h('span', { class: 'btn-label', text: 'Sign in with GitHub' }))
      : h('span', { class: 'field-hint', text: 'GitHub sign-in is not switched on in this environment yet.' });
    account = group('account', 'Account', null,
      h('p', { class: 'pg-quiet', text: 'No account: this is a guest workspace in this browser. Signing in with GitHub gives you a workspace that keeps your requests and can read your repositories.' }),
      h('div', { class: 'pg-actions' }, signIn));
  }

  // Workspace
  const resetBtn = button('Reset this workspace', { kind: 'danger', icon: 'trash' });
  resetBtn.addEventListener('click', () => confirmModal({
    title: 'Reset this workspace?',
    body: h('div', {}, h('p', { text: 'This permanently deletes every request, version, link, review, decision and repository in this workspace. Other workspaces are not affected.' }), h('p', { class: 'muted', text: 'This cannot be undone.' })),
    confirmLabel: 'Reset workspace', typed: 'reset',
    onConfirm: async () => { await api.reset(); state.invalidateSearch(); toast('Workspace reset. It is empty now.', 'success'); ctx.navigate('/'); },
  }));
  const workspace = group('workspace', 'Workspace', null,
    kv([
      ['Name', ws.name || 'Guest workspace'],
      ['Type', demo ? (ws.label || 'Demo workspace — sample data') : 'GitHub workspace'],
      ['ID', h('code', { class: 'mono small', title: ws.id || '', text: ws.id ? `${String(ws.id).slice(0, 8)}…` : '—' })],
      ['Created', fullDate(ws.created_at) || '—'],
      ['Environment', health ? h('span', {}, health.env === 'production' ? 'Production' : health.env === 'staging' ? 'Staging' : String(health.env), h('span', { class: 'muted mono small', text: ` · ${health.revision || 'unknown'} · schema v${health.schema_version ?? ws.schema_version ?? 1}` })) : '—'],
    ]),
    h('div', { class: 'pg-danger' },
      h('div', {}, h('p', { class: 'pg-danger-title', text: 'Reset this workspace' }), h('p', { class: 'limit-note', text: 'Deletes everything in this workspace and starts it empty. You type reset to confirm.' })),
      resetBtn));

  // AI usage and limits
  const aiOn = !!(ai && ai.enabled);
  // KAN-146 C1: in the beta (AI off for everyone) the approval reasons, caps and Model row do not apply and are hidden.
  const beta = !aiOn && isBetaOff(ai);
  const reasons = aiOn || beta ? [] : offReasons(ai);
  const usage = group('usage', 'AI usage and limits', 'What this workspace can spend or run.',
    h('ul', { class: 'limits' },
      aiOn
        ? limitRow('AI review: enabled (advisory only)', statusEl('ok', 'check', 'On'), 'Each run is checked against your caps and the service-wide caps before any model call.')
        : beta ? limitRow('AI review: off for the beta', statusEl('muted', 'lock', 'Off'), 'No AI model is called. No code or diff leaves Cadence for an AI provider.')
          : limitRow('AI review: off — awaiting approved usage limits', statusEl('muted', 'lock', 'Off'), 'No model is called. Fixture findings only illustrate the format.'),
      beta ? null : limitRow('Model', h('span', { class: 'mono small', text: (ai && ((ai.pricing && ai.pricing.model) || ai.model)) || 'Unknown' })),
      limitRow('Automated evidence', h('span', { class: 'pg-state', text: 'Upload only' }), 'QB evidence files you attach. Cadence never executes PR code.'),
      // KAN-153 11212: per mode. Guests make no GitHub calls; signed-in reads use the installation, never private repos.
      limitRow('GitHub access', h('span', { class: 'pg-state', 'data-testid': 'github-access', text: signedIn ? `Signed in as ${session.user.login || session.user.name || 'GitHub user'}` : noSamples ? 'Guest — not signed in' : 'Guest demo — no GitHub access' }),
        signedIn ? 'Reads connected public repos with your GitHub App installation; private repos not supported.' : noSamples ? 'Sign in with GitHub to connect your public repositories. Guest workspaces make no GitHub calls.' : 'Sample data only. Guest workspaces make no GitHub calls.'),
      // KAN-146 11249: no fixture row where fixtures are off (production); staging/dev keep it.
      noSamples ? null : limitRow('Fixture data', statusEl('muted', 'flask', 'On'), 'Labelled sample data for trying the flow.')),
    reasons.length ? h('div', { class: 'pg-reasons', 'data-testid': 'ai-off-reasons' }, h('p', { class: 'pg-subhead', text: 'Why AI review is off' }), h('ul', {}, reasons.map((t) => h('li', { text: t })))) : null,
    beta ? null : ai ? usageLimits(ai) : h('p', { class: 'pg-quiet', text: 'AI usage could not be loaded.' }),
    ai && !ai.enabled && !beta ? aiAdminDetails(ai) : null);

  // Appearance (the control itself is in the account menu)
  const appearance = group('appearance', 'Appearance', null,
    kv([['Theme', h('span', { 'data-testid': 'theme-state' }, state.currentTheme() === 'dark' ? 'Dark' : 'Light', h('span', { class: 'muted', text: '. Change it from the account menu, or press T.' }))]]));

  // Data and privacy
  const privacy = group('privacy', 'Data and privacy', 'Retention periods below are proposed, not commitments.',
    kv([
      demo ? ['This workspace', ws.retention_hours ? `Deleted after ${ws.retention_hours} hours without a change.` : 'Deleted after a period without a change.'] : null,
      ['Diffs and findings', 'Kept until you delete the review or reset your workspace. Guest workspaces are deleted after 24 hours without a change.'], // KAN-146 C3: what the code does (no 30-day pruning); pending owner approval
      ['Requests and decisions', h('span', {}, h('em', { text: 'Proposed: ' }), 'kept while the workspace is active.')],
      ['AI usage records', 'Numbers only (cost, tokens, counts); no diffs or prompts. Kept after a workspace reset.'],
    ]),
    h('p', { class: 'pg-links' }, h('a', { href: '/legal/privacy.html' }, 'Privacy notice (draft)'), h('a', { href: '/legal/terms.html' }, 'Terms (draft)')));

  return h('div', { class: 'page page-narrow pg-settings' }, header, account, workspace, usage, appearance, privacy);
}

// KAN-142: caps (labelled proposed while they are placeholders, in force once the server enables AI with them),
// usage today / this month, free allowance (proposed, not in force).
const usd = (n) => `$${Number(n || 0).toFixed(2)}`;
function usageLimits(ai) {
  const c = ai.caps || {};
  const u = (ai.usage && ai.usage.user) || {};
  const g = ai.usage && ai.usage.global;
  const proposed = ai.caps_status !== 'configured';
  // KAN-153 follow-up 5: the server enables AI only with every cap configured; then these caps are enforced.
  const capsText = proposed ? (ai.caps_label || 'proposed — awaiting owner approval') : ai.enabled ? 'in force' : 'configured by the owner; AI review is off';
  const fa = ai.free_allowance || {};
  const row = (k, v) => h('div', { class: 'kv-row' }, h('dt', { text: k }), h('dd', {}, v));
  return h('div', { class: 'usage-limits', 'data-testid': 'usage-limits' },
    h('p', { class: 'pg-subhead' }, 'Caps ', h('span', { class: proposed ? 'pg-proposed' : 'muted', 'data-testid': 'caps-status', text: `(${capsText})` })),
    h('dl', { class: 'kv pg-kv-wide' },
      row('Per user', `${usd(c.user_daily_usd)} / day · ${c.user_daily_reviews ?? '—'} reviews / day`),
      row('Service-wide', `${usd(c.global_daily_usd)} / day · ${usd(c.global_monthly_usd)} / month`),
      row('At a cap', 'Blocked until the next day or month (no overage).'),
      row('Used today', `${usd(u.today_usd)} · ${u.today_reviews || 0} AI review${u.today_reviews === 1 ? '' : 's'}${g ? ` (service: ${usd(g.today_usd)})` : ''}`),
      row('Used this month', `${usd(u.month_usd)}${g ? ` (service: ${usd(g.month_usd)})` : ''}`),
      // The server only has a proposed allowance (free_allowance.status "proposed"); nothing enforces it. No price is implied.
      row('Free allowance', h('span', {}, `${fa.reviews_per_month || 5} reviews / month`, h('span', { class: 'pg-proposed', text: ' — proposed, not in force' }))),
      row('Price', `${(ai.pricing && ai.pricing.model) || ai.model} · $${ai.pricing ? ai.pricing.input_per_mtok : '?'} / MTok in · $${ai.pricing ? ai.pricing.output_per_mtok : '?'} / MTok out`)),
    h('p', { class: 'field-hint', text: 'Costs are estimates from the documented per-token prices. Usage is kept as numbers only (no diffs or prompts) and survives a workspace reset.' }));
}
