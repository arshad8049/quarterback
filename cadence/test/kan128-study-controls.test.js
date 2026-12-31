// KAN-128 controls that need no institutional decision (gaps listed in KAN-128 11547), synthetic only:
//   1. a mock consent step before any patch (DRAFT wording from the v2.1 consent draft); declining keeps no data;
//      the consent time is recorded against the session code only;
//   2. a lab-key access log: every lab call appends time, action, code and outcome, never answers;
//   3. dropout replacement as a configurable lab action (proposal for the PI): the replacement code inherits the
//      dropout's allocation row;
//   4. retention, backup expiry and the withdrawal deadline as config values with placeholder defaults, labelled
//      "to be set by PI/ORIA", and enforced (withdrawal after the deadline is refused with a clear lab message;
//      expired coded data are listed and purged on a lab call);
//   5. accessibility basics checked statically (focus, labels, contrast of the light theme tokens used).
// Every non-loopback connection, DNS lookup or fetch is recorded and must stay at zero.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import dns from 'node:dns';
import https from 'node:https';
import { createStudyServer, createClock } from '../study/server.mjs';
import { issueStudyCodes } from '../study/codes.mjs';
import { allocationRow } from '../study/allocation.mjs';
import { CONSENT, CONSENT_VERSION } from '../study/consent.mjs';
import { DEFAULT_CONFIG, PLACEHOLDER_LABEL } from '../study/config.mjs';

const outbound = [];
const LOOPBACK = h => h === '127.0.0.1' || h === 'localhost' || h === '::1' || h == null;
const realConnect = net.Socket.prototype.connect;
const realLookup = dns.lookup; const realFetch = globalThis.fetch; const realHttpsReq = https.request;
before(() => {
  net.Socket.prototype.connect = function (...a) {
    const o = typeof a[0] === 'object' && a[0] !== null ? a[0] : { port: a[0], host: typeof a[1] === 'string' ? a[1] : undefined };
    if (!o.path && !LOOPBACK(o.host)) { outbound.push(`net:${o.host}:${o.port}`); throw new Error('outbound refused in study test'); }
    return realConnect.apply(this, a);
  };
  dns.lookup = (host, ...rest) => { if (!LOOPBACK(host)) outbound.push(`dns:${host}`); return realLookup.call(dns, host, ...rest); };
  globalThis.fetch = async (u, ...rest) => { const url = new URL(String(u)); if (!LOOPBACK(url.hostname)) { outbound.push(`fetch:${url.host}`); throw new Error('outbound refused'); } return realFetch(u, ...rest); };
  https.request = () => { outbound.push('https.request'); throw new Error('outbound refused'); };
});
after(() => { net.Socket.prototype.connect = realConnect; dns.lookup = realLookup; globalThis.fetch = realFetch; https.request = realHttpsReq; });

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kan128-controls-'));
const DAY = 864e5;
const MARK = 'SYNTH-REASON-MARKER-128';
async function boot({ dataDir = tmp(), n = 2, clock = createClock(), labKey = 'lab-key-for-tests-only', config } = {}) {
  const codes = n ? issueStudyCodes(dataDir, n) : [];
  const srv = createStudyServer({ dataDir, labKey, clock, ...(config ? { config } : {}) });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const call = async (method, p, { code, body, lab, key } = {}) => {
    const headers = { 'content-type': 'application/json', ...(code ? { 'x-study-code': code } : {}), ...(lab ? { 'x-lab-key': key ?? labKey } : {}) };
    const res = await realFetch(base + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    return { status: res.status, json: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : null, text };
  };
  return { srv, dataDir, codes, call, clock, close: () => new Promise(r => srv.close(r)) };
}
const audit = s => { const f = path.join(s.dataDir, 'lab-audit.log.jsonl'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : []; };
const SURVEY = {
  tlx_round1: { mental: 60, physical: 5, temporal: 40, performance: 70, effort: 55, frustration: 20 },
  tlx_round2: { mental: 50, physical: 5, temporal: 35, performance: 75, effort: 45, frustration: 15 },
  trust_items: [5, 4, 6, 3], easier_round: 'round2',
};
async function answerCurrent(s, code) {
  const it = await s.call('GET', '/api/item', { code });
  assert.equal(it.status, 200, it.text);
  const item = it.json.item;
  const r = await s.call('POST', '/api/decision', { code, body: { item_id: item.item_id, decision: 'reject', confidence: 3, reason: `${MARK} reason.`, submission_id: `${item.item_id}:t` } });
  assert.equal(r.status, 200, r.text);
}
async function completeSession(s, code, { decisions = 10 } = {}) {
  assert.equal((await s.call('POST', '/api/session', { body: { code } })).status, 200);
  assert.equal((await s.call('POST', '/api/consent', { code, body: { choice: 'agree', version: CONSENT_VERSION } })).status, 200);
  for (let i = 0; i < decisions; i++) {
    if ((await s.call('GET', '/api/session', { code })).json.step === 'break') await s.call('POST', '/api/continue', { code });
    await answerCurrent(s, code);
  }
  if (decisions < 10) return;
  assert.equal((await s.call('POST', '/api/survey/handoff', { code })).status, 200);
  assert.equal((await s.call('POST', '/api/survey', { code, body: SURVEY })).status, 200);
}
const sessionFiles = s => fs.readdirSync(path.join(s.dataDir, 'sessions')).filter(f => f.endsWith('.json'));

// ---------------------------------------------------------------- 1. consent
test('consent: the DRAFT consent text comes from the v2.1 draft and is served before any patch', async () => {
  assert.match(CONSENT.title, /DRAFT/);
  const text = JSON.stringify(CONSENT);
  assert.match(text, /deliberately contain incomplete or misleading information/);
  assert.match(text, /financial interest/);
  assert.match(text, /\[withdrawal deadline\]/);
  assert.match(text, /not recorded or transcribed/);
  const s = await boot({ n: 1 });
  try {
    const code = s.codes[0].code;
    const v = await s.call('POST', '/api/session', { body: { code } });
    assert.equal(v.json.step, 'consent');
    const c = await s.call('GET', '/api/consent', { code });
    assert.equal(c.status, 200); assert.equal(c.json.version, CONSENT_VERSION); assert.match(c.json.title, /DRAFT/);
    assert.equal((await s.call('GET', '/api/item', { code })).status, 409, 'no patch before consent');
    assert.equal((await s.call('POST', '/api/decision', { code, body: { item_id: 'x', decision: 'reject', confidence: 3, reason: 'r' } })).status, 409);
    assert.equal(sessionFiles(s).length, 0, 'nothing is stored before consent');
  } finally { await s.close(); }
});

test('consent: agreeing records only the consent time and version against the code, then the first patch opens', async () => {
  const s = await boot({ n: 1 });
  try {
    const code = s.codes[0].code;
    await s.call('POST', '/api/session', { body: { code } });
    assert.equal((await s.call('POST', '/api/consent', { code, body: { choice: 'maybe' } })).status, 400);
    assert.equal((await s.call('POST', '/api/consent', { code, body: { choice: 'agree', version: 'old' } })).status, 400, 'must match the shown version');
    const r = await s.call('POST', '/api/consent', { code, body: { choice: 'agree', version: CONSENT_VERSION } });
    assert.equal(r.status, 200); assert.equal(r.json.step, 'item');
    const files = sessionFiles(s); assert.equal(files.length, 1);
    const stored = JSON.parse(fs.readFileSync(path.join(s.dataDir, 'sessions', files[0]), 'utf8'));
    assert.equal(stored.consent.version, CONSENT_VERSION); assert.ok(Date.parse(stored.consent.at));
    assert.deepEqual(Object.keys(stored.consent).sort(), ['at', 'version'], 'no IP, user agent, name or email');
    assert.equal((await s.call('GET', '/api/item', { code })).status, 200);
    const again = await s.call('POST', '/api/consent', { code, body: { choice: 'agree', version: CONSENT_VERSION } });
    assert.equal(again.status, 200, 'idempotent');
  } finally { await s.close(); }
});

test('consent: declining ends the session and keeps no data; the code is refused afterwards', async () => {
  const s = await boot({ n: 2 });
  try {
    const [a, b] = s.codes.map(c => c.code);
    await s.call('POST', '/api/session', { body: { code: a } });
    const r = await s.call('POST', '/api/consent', { code: a, body: { choice: 'decline', version: CONSENT_VERSION } });
    assert.equal(r.status, 200); assert.equal(r.json.step, 'declined');
    assert.equal(sessionFiles(s).length, 0, 'no session record');
    const files = fs.readdirSync(s.dataDir, { recursive: true }).map(String).filter(f => f !== 'codes.json');
    assert.ok(!files.some(f => f.includes(a)), 'no file names the code');
    assert.equal((await s.call('POST', '/api/session', { body: { code: a } })).status, 410);
    const ex = (await s.call('GET', '/lab/export?format=json', { lab: true })).json;
    assert.ok(!ex.decisions.some(d => d.code === a));
    const rec = (await s.call('GET', '/lab/reconcile', { lab: true })).json;
    assert.ok(!rec.codes.some(c => c.code === a), 'a declined code is out of the reconciliation');
    await completeSession(s, b); // other codes unaffected
  } finally { await s.close(); }
});

// ---------------------------------------------------------------- 2. lab access log
test('lab audit: every lab call appends time, action, code and outcome, and never an answer', async () => {
  const s = await boot({ n: 3 });
  try {
    const [a, b, c] = s.codes.map(x => x.code);
    await completeSession(s, a); await completeSession(s, b, { decisions: 3 });
    await s.call('GET', '/lab/export?format=csv', { lab: true });
    await s.call('GET', '/lab/export?format=json&include=survey', { lab: true });
    await s.call('GET', '/lab/analysis', { lab: true });
    await s.call('GET', '/lab/reconcile', { lab: true });
    await s.call('GET', '/lab/config', { lab: true });
    await s.call('POST', '/lab/reset', { lab: true, body: { code: c } });
    await s.call('POST', '/lab/replace', { lab: true, body: { code: b } });
    await s.call('POST', '/lab/withdraw', { lab: true, body: { code: a } });
    await s.call('GET', '/lab/export', { lab: true, key: 'wrong-key-xxxxxxxxxxxxxxxxxxxxxxx' });
    const lines = audit(s);
    const actions = lines.map(l => l.action);
    for (const want of ['export', 'analysis', 'reconcile', 'config', 'reset', 'replace', 'withdraw']) assert.ok(actions.includes(want), want);
    for (const l of lines) {
      assert.deepEqual(Object.keys(l).sort(), ['action', 'actor', 'at', 'code', 'outcome'], JSON.stringify(l)); // 11558: separate lab audit identifier
      assert.ok(Date.parse(l.at));
    }
    assert.equal(lines.find(l => l.action === 'withdraw').code, a);
    assert.equal(lines.find(l => l.action === 'reset').code, c);
    assert.equal(lines.at(-1).outcome, 'forbidden', 'a wrong key is logged as refused');
    const raw = fs.readFileSync(path.join(s.dataDir, 'lab-audit.log.jsonl'), 'utf8');
    assert.doesNotMatch(raw, new RegExp(MARK), 'no reasons in the audit log');
    assert.doesNotMatch(raw, /"(decision|confidence|reason|truth|tlx|trust)/, 'no answers or truth in the audit log');
    assert.equal((await s.call('GET', '/lab/audit', { lab: true })).status, 200, 'the lab can read its audit log');
    assert.equal((await s.call('GET', '/lab/audit')).status, 403);
  } finally { await s.close(); }
});

// ---------------------------------------------------------------- 3. dropout replacement
test('replacement (proposal for the PI): an unfinished code is marked dropped and a new code inherits its allocation row', async () => {
  const s = await boot({ n: 3 });
  try {
    const [a, b] = s.codes.map(c => c.code);
    await completeSession(s, a); await completeSession(s, b, { decisions: 4 });
    const done = await s.call('POST', '/lab/replace', { lab: true, body: { code: a } });
    assert.equal(done.status, 409, 'a completed code is never replaced'); assert.equal(done.json.error.code, 'not_a_dropout');
    const r = await s.call('POST', '/lab/replace', { lab: true, body: { code: b } });
    assert.equal(r.status, 200, r.text);
    const row = s.codes[1].row;
    assert.equal(r.json.replacement.row, row); assert.notEqual(r.json.replacement.code, b);
    assert.deepEqual(allocationRow(r.json.replacement.row), allocationRow(row));
    const codes = JSON.parse(fs.readFileSync(path.join(s.dataDir, 'codes.json'), 'utf8'));
    assert.equal(codes.find(c => c.code === b).status, 'dropped');
    assert.equal(codes.find(c => c.code === r.json.replacement.code).replaces, b);
    assert.equal((await s.call('POST', '/lab/replace', { lab: true, body: { code: b } })).status, 409, 'replaced once only');
    assert.equal((await s.call('POST', '/api/session', { body: { code: b } })).status, 410, 'the dropped code is closed');
    await completeSession(s, r.json.replacement.code);
    const rec = (await s.call('GET', '/lab/reconcile', { lab: true })).json;
    assert.equal(rec.ok, true); assert.equal(rec.completers, 2);
  } finally { await s.close(); }
});

test('replacement: the rule is configurable; "none" refuses replacements', async () => {
  const s = await boot({ n: 2, config: { replacement_rule: 'none' } });
  try {
    const b = s.codes[1].code;
    await completeSession(s, b, { decisions: 2 });
    const r = await s.call('POST', '/lab/replace', { lab: true, body: { code: b } });
    assert.equal(r.status, 409); assert.equal(r.json.error.code, 'replacement_disabled');
  } finally { await s.close(); }
});

// ---------------------------------------------------------------- 4. retention, backups, withdrawal deadline
test('config: placeholder defaults are labelled "to be set by PI/ORIA" and visible to the lab', async () => {
  assert.equal(PLACEHOLDER_LABEL, 'to be set by PI/ORIA');
  for (const k of ['withdrawal_deadline_days', 'retention_days', 'backup_expiry_days', 'replacement_rule']) {
    assert.ok(k in DEFAULT_CONFIG, k);
  }
  const s = await boot({ n: 0 });
  try {
    const c = (await s.call('GET', '/lab/config', { lab: true })).json;
    for (const k of ['withdrawal_deadline_days', 'retention_days', 'backup_expiry_days', 'replacement_rule']) {
      assert.equal(c.config[k].label, PLACEHOLDER_LABEL, k); assert.equal(c.config[k].placeholder, true, k);
    }
  } finally { await s.close(); }
});

test('withdrawal deadline: before it the lab can withdraw; after it the lab is refused with a clear message', async () => {
  const clock = createClock(Date.parse('2027-02-01T15:00:00Z'));
  const s = await boot({ n: 2, clock, config: { withdrawal_deadline_days: 30 } });
  try {
    const [a, b] = s.codes.map(c => c.code);
    await completeSession(s, a); await completeSession(s, b);
    clock.advance(29 * DAY);
    assert.equal((await s.call('POST', '/lab/withdraw', { lab: true, body: { code: a } })).status, 200);
    clock.advance(2 * DAY);
    const late = await s.call('POST', '/lab/withdraw', { lab: true, body: { code: b } });
    assert.equal(late.status, 409); assert.equal(late.json.error.code, 'withdrawal_deadline_passed');
    assert.match(late.json.error.message, /deadline/i); assert.match(late.json.error.message, /PI\/ORIA/);
    const ex = (await s.call('GET', '/lab/export?format=json', { lab: true })).json;
    assert.ok(ex.decisions.some(d => d.code === b), 'refused withdrawal deletes nothing');
    assert.equal(audit(s).filter(l => l.action === 'withdraw').at(-1).outcome, 'refused_deadline');
  } finally { await s.close(); }
});

test('retention: coded data past the retention period are listed (dry run) and purged only on a lab call; the backup note uses the configured expiry', async () => {
  const clock = createClock(Date.parse('2027-02-01T15:00:00Z'));
  const s = await boot({ n: 2, clock, config: { retention_days: 100, backup_expiry_days: 35 } });
  try {
    const [a, b] = s.codes.map(c => c.code);
    await completeSession(s, a);
    clock.advance(50 * DAY);
    await completeSession(s, b);
    clock.advance(60 * DAY); // a is 110 days old, b is 60
    const dry = (await s.call('GET', '/lab/retention', { lab: true })).json;
    assert.deepEqual(dry.expired, [a]); assert.equal(dry.dry_run, true);
    assert.equal(sessionFiles(s).length, 2, 'the dry run deletes nothing');
    const p = await s.call('POST', '/lab/purge-expired', { lab: true, body: {} });
    assert.equal(p.status, 200); assert.deepEqual(p.json.purged, [a]); assert.match(p.json.backup_note, /35 days/);
    assert.equal(sessionFiles(s).length, 1);
    const ex = (await s.call('GET', '/lab/export?format=json&include=survey', { lab: true })).json;
    assert.ok(!ex.decisions.some(d => d.code === a)); assert.ok(ex.decisions.some(d => d.code === b));
    assert.ok(audit(s).some(l => l.action === 'purge_expired' && l.code === a && l.outcome === 'ok'));
  } finally { await s.close(); }
});

// ---------------------------------------------------------------- 5. accessibility (static)
const css = fs.readFileSync(new URL('../study/public/study.css', import.meta.url), 'utf8');
const app = fs.readFileSync(new URL('../study/public/app.js', import.meta.url), 'utf8');
const cadenceCss = fs.readFileSync(new URL('../public/styles.css', import.meta.url), 'utf8');
function lightTokens() {
  const block = cadenceCss.slice(cadenceCss.indexOf('[data-theme="light"]'));
  const body = block.slice(block.indexOf('{') + 1, block.indexOf('}'));
  return Object.fromEntries([...body.matchAll(/--([\w-]+):\s*(#[0-9A-Fa-f]{6})/g)].map(m => [m[1], m[2]]));
}
const lum = hex => { const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test('a11y: visible focus on every study control, including radio choices and buttons', () => {
  assert.match(css, /\.study-choice:focus-within\s*\{[^}]*outline:\s*2px solid var\(--focus\)/, 'radio rows show focus');
  assert.match(css, /\.study \.btn:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--focus\)/, 'buttons show focus');
  assert.match(cadenceCss, /:focus-visible\s*\{\s*outline:\s*2px solid var\(--focus\)/);
});

test('a11y: labelled controls, errors tied to their form, focus moved to each new screen heading', () => {
  assert.match(app, /aria-describedby/);
  assert.match(app, /'aria-required': 'true'/);
  assert.match(app, /function focusHeading/);
  assert.match(app, /tabindex: '-1'/);
  assert.match(app, /data-testid': 'consent-form'/);
  for (const legend of ['Would you accept this change as it is?', 'How confident are you?', 'Do you agree to take part?']) assert.ok(app.includes(legend), legend);
});

test('a11y: text colours used by the study page meet WCAG AA (4.5:1) on the light theme', () => {
  const t = lightTokens();
  for (const k of ['text', 'text-2', 'text-3', 'danger', 'warn', 'accent']) assert.ok(contrast(t[k], t.bg) >= 4.5, `${k} on bg: ${contrast(t[k], t.bg).toFixed(2)}`);
  assert.ok(contrast(t.text, t['bg-side']) >= 4.5);
  assert.doesNotMatch(css, /var\(--muted,\s*#555\)/, 'no undefined token with a fallback colour');
  assert.doesNotMatch(css, /var\(--info-tint\)/, 'no undefined token (the light theme has no --info-tint)');
});

// ---------------------------------------------------------------- no outbound
test('no outbound traffic from consent through debrief, withdrawal, replacement, retention and every lab call', async () => {
  const clock = createClock(Date.parse('2027-02-01T15:00:00Z'));
  const s = await boot({ n: 3, clock, config: { retention_days: 10 } });
  try {
    const [a, b, c] = s.codes.map(x => x.code);
    await completeSession(s, a);
    await s.call('GET', '/api/debrief', { code: a });
    await s.call('POST', '/api/withdrawal', { code: a, body: { choice: 'keep' } });
    await s.call('POST', '/api/session', { body: { code: c } });
    await s.call('POST', '/api/consent', { code: c, body: { choice: 'decline', version: CONSENT_VERSION } });
    await completeSession(s, b, { decisions: 2 });
    await s.call('POST', '/lab/replace', { lab: true, body: { code: b } });
    clock.advance(11 * DAY);
    await s.call('GET', '/lab/retention', { lab: true });
    await s.call('POST', '/lab/purge-expired', { lab: true, body: {} });
    for (const q of ['/lab/export?format=csv', '/lab/analysis', '/lab/reconcile', '/lab/config', '/lab/audit']) await s.call('GET', q, { lab: true });
    assert.deepEqual(outbound, []);
  } finally { await s.close(); }
});
