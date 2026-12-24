import { h, icon, fullDate } from '../dom.js';
import { api } from '../api.js';
import { state } from '../state.js';
import { pageHeader, card, cardHeader, button, kv, pill, toast, confirmModal } from '../ui.js';
import { aiAdminDetails } from './ai.js';

export async function settingsView(ctx) {
  ctx.setTitle('Settings');
  const [session, health, ai] = await Promise.all([api.session(), state.health ? Promise.resolve(state.health) : api.health().catch(() => null), api.aiStatus().then((j) => j.ai).catch(() => null)]);
  const ws = session.workspace || {};
  const theme = state.currentTheme();
  const themeBtn = (t, label, ic) => {
    const b = h('button', { type: 'button', class: ['theme-opt', theme === t && 'is-active'], 'aria-pressed': String(theme === t) }, icon(ic), label);
    b.addEventListener('click', () => { state.setTheme(t); ctx.rerender(); });
    return b;
  };
  const resetBtn = button('Reset this workspace', { kind: 'danger', icon: 'trash' });
  resetBtn.addEventListener('click', () => confirmModal({
    title: 'Reset this workspace?',
    body: h('div', {}, h('p', { text: 'This permanently deletes every request, version, link, review, decision and repository in this workspace. Other workspaces are not affected.' }), h('p', { class: 'muted', text: 'This cannot be undone.' })),
    confirmLabel: 'Reset workspace', typed: 'reset',
    onConfirm: async () => { await api.reset(); state.invalidateSearch(); toast('Workspace reset. It is empty now.', 'success'); ctx.navigate('/'); },
  }));
  const limitRow = (ic, title, value, kind, note) => h('li', { class: 'limit-row' },
    h('span', { class: 'limit-icon' }, icon(ic)),
    h('span', { class: 'limit-text' }, h('span', { class: 'limit-title', text: title }), note ? h('span', { class: 'limit-note', text: note }) : null),
    pill(value, kind, { class: `pill pill-${kind} pill-sm pill-dot` }));

  return h('div', { class: 'page page-narrow' },
    pageHeader({ title: 'Settings', subtitle: 'This workspace lives in this browser only, until GitHub sign-in.' }),
    card({}, cardHeader('Workspace', { icon: 'layers' }),
      kv([
        ['Name', ws.name || 'Guest workspace'],
        ['Signed in as', (session.user && session.user.name) || 'Guest'],
        ['Workspace ID', h('code', { class: 'mono small', title: ws.id || '', text: ws.id ? `${String(ws.id).slice(0, 8)}…` : '—' })],
        ['Created', fullDate(ws.created_at) || '—'],
        ['Environment', health ? h('span', {}, health.env !== 'production' ? h('span', { class: 'env-badge env-badge-inline', text: 'Staging' }) : 'Production', h('span', { class: 'muted mono small', text: ` ${health.env} · ${health.revision || 'unknown'} · schema v${health.schema_version ?? ws.schema_version ?? 1}` })) : '—'],
      ])),
    card({}, cardHeader('Appearance', { icon: 'sun' }),
      h('div', { class: 'theme-opts', role: 'group', 'aria-label': 'Theme' }, themeBtn('dark', 'Dark', 'moon'), themeBtn('light', 'Light', 'sun')),
      h('p', { class: 'field-hint', text: 'Saved in this browser. Press T anywhere to toggle.' })),
    card({ class: 'usage', id: 'usage' }, cardHeader('Usage & limits', { icon: 'cpu', sub: 'What this workspace can and cannot spend or run.' }),
      h('ul', { class: 'limits' },
        ai && ai.enabled
          ? limitRow('sparkle', 'AI review: enabled (advisory only)', 'Enabled', 'info', 'Each run is checked against your caps and the service-wide caps before any model call.')
          : limitRow('sparkle', 'AI review: off — awaiting approved usage limits', 'Off', 'neutral', 'No model is called. Fixture findings only illustrate the format.'),
        limitRow('bolt', 'Automated evidence', 'Upload only', 'info', 'QB evidence files you attach. Cadence never executes PR code.'),
        limitRow('pr', 'GitHub access', 'Public, unauthenticated', 'info', 'Public REST API, shared rate limit. Private repos arrive with sign-in.'),
        limitRow('flask', 'Fixture data', session.fixtures_enabled === false ? 'Off' : 'On', session.fixtures_enabled === false ? 'neutral' : 'warn', 'Labelled sample data for trying the flow.')),
      ai ? usageLimits(ai) : null,
      ai && !ai.enabled ? aiAdminDetails(ai) : null),
    card({ class: 'danger-zone' }, cardHeader('Danger zone', { icon: 'alert' }),
      h('div', { class: 'danger-row' },
        h('div', {}, h('strong', { text: 'Reset this workspace' }), h('p', { class: 'muted small', text: 'Delete everything in this workspace and start empty.' })),
        resetBtn)));
}

// KAN-142: caps (labelled proposed while they are placeholders), usage today / this month, free allowance.
const usd = (n) => `$${Number(n || 0).toFixed(2)}`;
function usageLimits(ai) {
  const c = ai.caps || {};
  const u = (ai.usage && ai.usage.user) || {};
  const g = ai.usage && ai.usage.global;
  const proposed = ai.caps_status !== 'configured';
  const row = (k, v) => h('div', { class: 'kv-row' }, h('dt', { text: k }), h('dd', {}, v));
  return h('div', { class: 'usage-limits', 'data-testid': 'usage-limits' },
    h('div', { class: 'ev-line' }, h('strong', { text: 'AI caps' }), pill(ai.caps_label || (proposed ? 'proposed — awaiting owner approval' : 'configured'), proposed ? 'warn' : 'ok', { class: `pill pill-${proposed ? 'warn' : 'ok'} pill-sm` })),
    h('dl', { class: 'kv' },
      row('Per user', `${usd(c.user_daily_usd)} / day · ${c.user_daily_reviews ?? '—'} reviews / day`),
      row('Service-wide', `${usd(c.global_daily_usd)} / day · ${usd(c.global_monthly_usd)} / month`),
      row('At a cap', 'Blocked until the next day or month (no overage).'),
      row('Used today', `${usd(u.today_usd)} · ${u.today_reviews || 0} AI review${u.today_reviews === 1 ? '' : 's'}${g ? ` (service: ${usd(g.today_usd)})` : ''}`),
      row('Used this month', `${usd(u.month_usd)}${g ? ` (service: ${usd(g.month_usd)})` : ''}`),
      row('Free allowance', `${(ai.free_allowance && ai.free_allowance.reviews_per_month) || 5} reviews / month (placeholder, ${(ai.free_allowance && ai.free_allowance.status) || 'proposed'})`),
      row('Model and price', `${(ai.pricing && ai.pricing.model) || ai.model} · $${ai.pricing ? ai.pricing.input_per_mtok : '?'} / MTok in · $${ai.pricing ? ai.pricing.output_per_mtok : '?'} / MTok out`)),
    h('p', { class: 'field-hint', text: 'Costs are estimates from the documented per-token prices. Usage is kept as numbers only (no diffs or prompts) and survives a workspace reset.' }));
}
