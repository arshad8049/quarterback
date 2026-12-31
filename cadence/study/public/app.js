// KAN-128 participant page (offline prototype). Talks only to this local server (same origin). Uses Cadence's
// readable diff view. Never receives or computes truth labels, omitted checks or scores.
import { parseDiff, renderDiff } from '/cadence/js/diff.js';
import { h, clear } from '/cadence/js/dom.js';

const root = document.getElementById('study-root');
const KEY = 'kan128-study-code';
let code = sessionStorage.getItem(KEY);
let promptTimer = null;

async function api(method, path, body) {
  const res = await fetch(path, { method, headers: { 'content-type': 'application/json', ...(code ? { 'x-study-code': code } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(json?.error?.message || 'Request failed.'), { status: res.status });
  return json;
}

function showCodeEntry(message) {
  clear(root);
  const input = h('input', { class: 'input', id: 'code', name: 'code', autocomplete: 'off', spellcheck: 'false', placeholder: 'XXXX-XXXX', 'aria-describedby': 'code-help', required: true });
  const err = h('p', { class: 'study-error', role: 'alert', text: message || '' });
  const form = h('form', { class: 'study-card', 'data-testid': 'code-form', onsubmit: async (e) => {
    e.preventDefault();
    code = input.value.trim().toUpperCase();
    try { await api('POST', '/api/session', { code }); sessionStorage.setItem(KEY, code); route(); }
    catch (x) { code = null; err.textContent = x.message; }
  } },
  h('h1', { text: 'Enter your session code' }),
  h('p', { id: 'code-help', class: 'study-muted', text: 'The session runner gives you this code. It is the only identifier this prototype uses.' }),
  h('label', { for: 'code', text: 'Session code' }), input, err,
  h('button', { class: 'btn btn-primary', type: 'submit', text: 'Start' }));
  root.append(form); input.focus();
}

function panelView(panel) {
  if (!panel) return null;
  return h('section', { class: 'study-panel', 'data-testid': 'evidence-panel', 'aria-label': panel.title },
    h('h2', { text: panel.title }),
    h('table', { class: 'study-table' },
      h('thead', {}, h('tr', {}, h('th', { text: 'Requirement' }), h('th', { text: 'Check run' }), h('th', { text: 'Result' }))),
      h('tbody', {}, panel.rows.map(r => h('tr', { 'data-result': r.result },
        h('td', { text: r.requirement }), h('td', { class: 'mono', text: r.check }),
        h('td', {}, h('span', { class: ['pill', 'pill-sm', r.result === 'pass' ? 'pill-ok' : 'pill-danger'], text: r.result === 'pass' ? 'Pass' : 'Fail' })))))));
}

async function showItem() {
  const { item, served_at, soft_limit_ms } = await api('GET', '/api/item');
  if (!item) return showDone();
  clear(root);
  const submissionId = `${item.item_id}:${crypto.randomUUID()}`;
  const soft = h('p', { class: 'study-soft', role: 'status', hidden: true, 'data-testid': 'soft-prompt', text: 'Please make your best decision now. You can keep reviewing; there is no penalty.' });
  const left = soft_limit_ms - (Date.now() - Date.parse(served_at));
  clearTimeout(promptTimer);
  promptTimer = setTimeout(() => { soft.hidden = false; }, Math.max(0, left));
  const err = h('p', { class: 'study-error', role: 'alert' });
  const radio = (v, t) => h('label', { class: 'study-choice' }, h('input', { type: 'radio', name: 'decision', value: v, required: true }), t);
  const form = h('form', { class: 'study-card study-decision', 'data-testid': 'decision-form', onsubmit: async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    try {
      await api('POST', '/api/decision', { item_id: item.item_id, decision: fd.get('decision'), confidence: Number(fd.get('confidence')), reason: String(fd.get('reason') || ''), submission_id: submissionId });
      clearTimeout(promptTimer); showDone();
    } catch (x) { err.textContent = x.message; }
  } },
  h('h2', { text: 'Your decision' }),
  h('fieldset', {}, h('legend', { text: 'Would you accept this change as it is?' }), radio('accept', 'Accept'), radio('reject', 'Reject')),
  h('fieldset', {}, h('legend', { text: 'How confident are you? (1 = guessing, 5 = certain)' }),
    [1, 2, 3, 4, 5].map(n => h('label', { class: 'study-choice' }, h('input', { type: 'radio', name: 'confidence', value: String(n), required: true }), String(n)))),
  h('label', { for: 'reason', text: 'In one line, why?' }),
  h('input', { class: 'input', id: 'reason', name: 'reason', maxlength: '200', required: true, autocomplete: 'off' }),
  err, soft,
  h('button', { class: 'btn btn-primary', type: 'submit', text: 'Submit decision' }));
  root.append(
    h('p', { class: 'study-placeholder', 'data-testid': 'placeholder-notice', text: item.placeholder_notice }),
    h('section', { class: 'study-card' }, h('p', { class: 'study-kicker', text: item.label }), h('h1', { text: 'Task description' }), h('p', { class: 'study-task', text: item.task })),
    h('section', { class: 'study-card' }, h('h2', { text: 'The code change' }), renderDiff(parseDiff(item.diff))),
    panelView(item.panel),
    form);
}

function showDone() {
  clear(root);
  root.append(h('section', { class: 'study-card', 'data-testid': 'done' }, h('h1', { text: 'Thank you' }), h('p', { text: 'Your practice decision is recorded. The session runner will tell you what comes next.' })));
}

async function route() {
  if (!code) return showCodeEntry();
  try { const s = await api('GET', '/api/session'); return s.step === 'done' ? showDone() : showItem(); }
  catch (x) { sessionStorage.removeItem(KEY); code = null; return showCodeEntry(x.status === 403 ? 'That code is not valid.' : x.message); }
}
route();
