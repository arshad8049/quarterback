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
  const meta = await api('GET', '/api/item');
  const { item, served_at, soft_limit_ms } = meta;
  if (!item) return route();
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
      clearTimeout(promptTimer); route();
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
  const where = meta.round === 'practice' ? `Practice ${meta.position} of ${meta.of} · not scored`
    : meta.round === 1 || meta.round === 2 ? `Round ${meta.round} · patch ${meta.position} of ${meta.of}` : '';
  root.append(
    where ? h('p', { class: 'study-progress', 'data-testid': 'progress', text: where }) : null,
    h('p', { class: 'study-placeholder', 'data-testid': 'placeholder-notice', text: item.placeholder_notice }),
    h('section', { class: 'study-card' }, h('p', { class: 'study-kicker', text: item.label }), h('h1', { text: 'Task description' }), h('p', { class: 'study-task', text: item.task })),
    h('section', { class: 'study-card' }, h('h2', { text: 'The code change' }), renderDiff(parseDiff(item.diff))),
    panelView(item.panel),
    form);
}

function showDone() {
  clear(root);
  root.append(h('section', { class: 'study-card', 'data-testid': 'done' }, h('h1', { text: 'Thank you' }), h('p', { text: 'Your answers are recorded. The session runner will tell you what comes next.' })));
}

function showBreak() {
  clear(root);
  root.append(h('section', { class: 'study-card', 'data-testid': 'break' },
    h('h1', { text: 'Round 1 is done' }),
    h('p', { text: 'Take a two-minute break. Round 2 has four different changes and the same rules.' }),
    h('button', { class: 'btn btn-primary', type: 'button', onclick: async () => { await api('POST', '/api/continue'); route(); }, text: 'Start round 2' })));
}

// Mock survey boundary (KAN-128): stands in for the survey tool. Only the session code, round order and survey
// version are handed over; answers are scales only (no free text) and are keyed by the code.
async function showSurvey() {
  const hand = await api('POST', '/api/survey/handoff');
  clear(root);
  const rounds = hand.round_order.map((a, i) => `Round ${i + 1} (${a === 'panel' ? 'with the panel' : 'without the panel'})`);
  const scale = (name, label, min, max, value) => h('label', { class: 'study-scale' }, h('span', { text: label }),
    h('input', { type: 'number', name, min: String(min), max: String(max), value: String(value), required: true }));
  const TLX = [['mental', 'Mental demand'], ['physical', 'Physical demand'], ['temporal', 'Time pressure'], ['performance', 'Performance'], ['effort', 'Effort'], ['frustration', 'Frustration']];
  const err = h('p', { class: 'study-error', role: 'alert' });
  const form = h('form', { class: 'study-card', 'data-testid': 'survey-form', onsubmit: async (e) => {
    e.preventDefault();
    const fd = new FormData(form); const num = k => Number(fd.get(k));
    const tlx = r => Object.fromEntries(TLX.map(([k]) => [k, num(`${r}-${k}`)]));
    try { await api('POST', '/api/survey', { tlx_round1: tlx('r1'), tlx_round2: tlx('r2'), trust_items: [1, 2, 3, 4].map(i => num(`trust${i}`)), easier_round: fd.get('easier') }); route(); }
    catch (x) { err.textContent = x.message; }
  } },
  h('p', { class: 'study-placeholder', text: 'Survey (mock stand-in for the survey tool). Synthetic prototype only.' }),
  h('h1', { text: 'A short survey about the session' }),
  ...['r1', 'r2'].map((r, i) => h('fieldset', {}, h('legend', { text: `Workload, ${rounds[i]} (0–100)` }), TLX.map(([k, l]) => scale(`${r}-${k}`, l, 0, 100, 50)))),
  h('fieldset', {}, h('legend', { text: 'Trust in the panel (1 = strongly disagree, 7 = strongly agree)' }),
    ['The panel was reliable.', 'I could depend on the panel.', 'I checked the code myself even when the panel passed.', 'The panel made me more confident than I should have been.'].map((t, i) => scale(`trust${i + 1}`, t, 1, 7, 4))),
  h('fieldset', {}, h('legend', { text: 'Which round was easier to review?' }),
    [['round1', 'Round 1'], ['round2', 'Round 2'], ['no_difference', 'No difference']].map(([v, t]) => h('label', { class: 'study-choice' }, h('input', { type: 'radio', name: 'easier', value: v, required: true }), t))),
  err, h('button', { class: 'btn btn-primary', type: 'submit', text: 'Submit survey' }));
  root.append(form);
}

async function showDebrief() {
  const d = await api('GET', '/api/debrief');
  clear(root);
  const choose = async (choice) => { await api('POST', '/api/withdrawal', { choice }); route(); };
  root.append(h('section', { class: 'study-card', 'data-testid': `debrief-${d.variant}` },
    h('h1', { text: 'About this study' }),
    h('p', { class: 'study-debrief', text: d.text }),
    d.withdrawal_choice ? h('p', { text: `Your choice is recorded: ${d.withdrawal_choice === 'keep' ? 'keep my data' : 'withdraw my data'}.` })
      : h('div', { class: 'study-actions' },
        h('button', { class: 'btn btn-primary', type: 'button', onclick: () => choose('keep'), text: 'Keep my data' }),
        h('button', { class: 'btn', type: 'button', onclick: () => choose('withdraw'), text: 'Withdraw my data' }))));
}

async function route() {
  if (!code) return showCodeEntry();
  try {
    const s = await api('GET', '/api/session');
    if (s.step === 'break') return showBreak();
    if (s.step === 'survey') return showSurvey();
    if (s.step === 'debrief') return showDebrief();
    return s.step === 'done' ? showDone() : showItem();
  }
  catch (x) { sessionStorage.removeItem(KEY); code = null; return showCodeEntry(x.status === 403 ? 'That code is not valid.' : x.message); }
}
route();
