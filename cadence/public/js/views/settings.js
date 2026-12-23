import { h, icon, fullDate } from '../dom.js';
import { api } from '../api.js';
import { state } from '../state.js';
import { pageHeader, card, cardHeader, button, kv, pill, toast, confirmModal } from '../ui.js';

export async function settingsView(ctx) {
  ctx.setTitle('Settings');
  const [session, health] = await Promise.all([api.session(), state.health ? Promise.resolve(state.health) : api.health().catch(() => null)]);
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
    card({ class: 'usage' }, cardHeader('Usage & limits', { icon: 'cpu', sub: 'What this workspace can and cannot spend or run.' }),
      h('ul', { class: 'limits' },
        limitRow('sparkle', 'AI review: disabled — awaiting spending caps (KAN-132)', 'Disabled', 'neutral', 'No model is called. Fixture findings only illustrate the format.'),
        limitRow('bolt', 'Automated evidence', 'Upload only', 'info', 'QB evidence files you attach. Cadence never executes PR code.'),
        limitRow('pr', 'GitHub access', 'Public, unauthenticated', 'info', 'Public REST API, shared rate limit. Private repos arrive with sign-in.'),
        limitRow('flask', 'Fixture data', session.fixtures_enabled === false ? 'Off' : 'On', session.fixtures_enabled === false ? 'neutral' : 'warn', 'Labelled sample data for trying the flow.'))),
    card({ class: 'danger-zone' }, cardHeader('Danger zone', { icon: 'alert' }),
      h('div', { class: 'danger-row' },
        h('div', {}, h('strong', { text: 'Reset this workspace' }), h('p', { class: 'muted small', text: 'Delete everything in this workspace and start empty.' })),
        resetBtn)));
}
