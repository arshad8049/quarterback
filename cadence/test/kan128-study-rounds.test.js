// KAN-128 item 3 (senior KAN-131 11534; KAN-121 11527): the full synthetic session in the offline study prototype.
// 16 PLACEHOLDER fixtures (8 correct, 8 incorrect), two unscored practice slots, then eight decisions in two rounds
// of four (two correct and two incorrect each), the panel present in one round and absent in the other, round order
// counterbalanced across codes, incomplete panels preassigned only on incorrect items in the panel round, neutral
// labels Patch A-H. Allocation for 8, 10 and 12 completers and one dropout; both debrief variants; interruption;
// withdrawal (lab-side delete + backup note); reset; duplicate submissions; overruns; export reconciliation, with
// truth joined only in the lab analysis export; and a mocked survey boundary keyed only by the session code.
// Synthetic only. Every non-loopback connection, DNS lookup or fetch is recorded and must stay at zero.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import dns from 'node:dns';
import https from 'node:https';
import { createStudyServer, createClock, SOFT_LIMIT_MS } from '../study/server.mjs';
import { issueStudyCodes } from '../study/codes.mjs';
import { allocationRow, allocate, exposures, CORRECT, INCORRECT } from '../study/allocation.mjs';
import { loadFixture } from '../study/fixtures.mjs';
import { FORBIDDEN_PARTICIPANT_KEYS } from '../study/payload.mjs';
import { CONSENT_VERSION } from '../study/consent.mjs';

// ---------------------------------------------------------------- outbound guard (records, then refuses)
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

// ---------------------------------------------------------------- helpers
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kan128-rounds-'));
const range = n => [...Array(n).keys()];
async function boot({ dataDir = tmp(), n = 2, clock = createClock(), labKey = 'lab-key-for-tests-only' } = {}) {
  const codes = n ? issueStudyCodes(dataDir, n) : [];
  const srv = createStudyServer({ dataDir, labKey, clock });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const participant = []; // every participant-facing response body
  const call = async (method, p, { code, body, lab } = {}) => {
    const headers = { 'content-type': 'application/json', ...(code ? { 'x-study-code': code } : {}), ...(lab ? { 'x-lab-key': labKey } : {}) };
    const res = await realFetch(base + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    if (!p.startsWith('/lab/')) participant.push({ p, text });
    const out = { status: res.status, json: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : null, text };
    // KAN-128 controls: study sessions start with the mock consent step (tested in kan128-study-controls); these
    // session tests agree to it as soon as a study code opens, then continue from the first patch.
    if (method === 'POST' && p === '/api/session' && out.json?.step === 'consent') {
      const sc = body.code;
      const r = await realFetch(base + '/api/consent', { method: 'POST', headers: { 'content-type': 'application/json', 'x-study-code': sc }, body: JSON.stringify({ choice: 'agree', version: CONSENT_VERSION }) });
      const t2 = await r.text(); participant.push({ p: '/api/consent', text: t2 });
      return call('POST', '/api/session', { body });
    }
    return out;
  };
  return { srv, dataDir, codes, call, participant, clock, close: () => new Promise(r => srv.close(r)) };
}
const ans = (item, d = 'reject') => ({ item_id: item.item_id, decision: d, confidence: 3, reason: 'Synthetic test reason.', submission_id: `${item.item_id}:t` });
async function answerCurrent(s, code, extra = {}) {
  const it = await s.call('GET', '/api/item', { code });
  assert.equal(it.status, 200, it.text);
  const r = await s.call('POST', '/api/decision', { code, body: { ...ans(it.json.item), ...extra } });
  assert.equal(r.status, 200, r.text);
  return { item: it.json, res: r.json };
}
const SURVEY = {
  tlx_round1: { mental: 60, physical: 5, temporal: 40, performance: 70, effort: 55, frustration: 20 },
  tlx_round2: { mental: 50, physical: 5, temporal: 35, performance: 75, effort: 45, frustration: 15 },
  trust_items: [5, 4, 6, 3], easier_round: 'round2',
};
async function completeSession(s, code) {
  assert.equal((await s.call('POST', '/api/session', { body: { code } })).status, 200);
  const items = [];
  for (let i = 0; i < 10; i++) {
    const v = (await s.call('GET', '/api/session', { code })).json;
    if (v.step === 'break') { assert.equal((await s.call('POST', '/api/continue', { code })).status, 200); }
    items.push((await answerCurrent(s, code)).item);
  }
  assert.equal((await s.call('GET', '/api/session', { code })).json.step, 'survey');
  assert.equal((await s.call('POST', '/api/survey/handoff', { code })).status, 200);
  assert.equal((await s.call('POST', '/api/survey', { code, body: SURVEY })).status, 200);
  return items;
}

// ---------------------------------------------------------------- fixtures
test('fixtures: 16 PLACEHOLDER patches (8 correct, 8 incorrect) plus two practice patches; omissions only on incorrect items', () => {
  assert.deepEqual(CORRECT, ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8']);
  assert.deepEqual(INCORRECT, ['w1', 'w2', 'w3', 'w4', 'w5', 'w6', 'w7', 'w8']);
  for (const id of [...CORRECT, ...INCORRECT, 'practice-1', 'practice-2']) {
    const fx = loadFixture(id);
    assert.equal(fx.placeholder, true); assert.match(fx.notice, /PLACEHOLDER – not study material/);
    if (CORRECT.includes(id)) { assert.equal(fx.truth, 'correct'); assert.deepEqual(fx.omit_for_incomplete, []); assert.ok(fx.checks.every(c => c.result === 'pass')); }
    if (INCORRECT.includes(id)) {
      assert.equal(fx.truth, 'incorrect'); assert.equal(fx.omit_for_incomplete.length, 1);
      const omitted = fx.checks.find(c => c.id === fx.omit_for_incomplete[0]);
      assert.equal(omitted.result, 'fail', 'the omitted check is the failing one, so the incomplete panel is all green');
    }
  }
});

// ---------------------------------------------------------------- allocation
test('allocation: two rounds of four, two correct and two incorrect each; panel in one round only; no patch or task twice', () => {
  for (const k of range(16)) {
    const r = allocationRow(k);
    assert.equal(r.rounds.length, 2);
    const all = [...r.rounds[0].items, ...r.rounds[1].items].map(x => x.fixture);
    assert.equal(new Set(all).size, 8, `row ${k}: eight distinct patches`);
    assert.equal(new Set(all.map(f => f.slice(1))).size, 8, `row ${k}: no task seen as both its correct and incorrect version`);
    for (const rd of r.rounds) {
      assert.equal(rd.items.length, 4);
      assert.equal(rd.items.filter(x => CORRECT.includes(x.fixture)).length, 2);
      assert.equal(rd.items.filter(x => INCORRECT.includes(x.fixture)).length, 2);
    }
    assert.deepEqual(r.rounds.map(rd => rd.arm).sort(), ['no_panel', 'panel']);
    for (const x of r.rounds.find(rd => rd.arm === 'no_panel').items) assert.equal(x.panel, 'absent');
    for (const x of r.rounds.find(rd => rd.arm === 'panel').items) {
      assert.ok(['complete', 'incomplete'].includes(x.panel));
      if (x.panel === 'incomplete') assert.ok(INCORRECT.includes(x.fixture), 'omissions are preassigned only on incorrect panel items');
    }
    assert.ok(r.rounds.flatMap(rd => rd.items).filter(x => x.panel === 'incomplete').length <= 1);
  }
});

test('allocation: panel order is counterbalanced across consecutive codes', () => {
  for (const n of [8, 10, 12]) {
    const firsts = range(n).map(k => allocationRow(k).rounds[0].arm);
    assert.equal(firsts.filter(a => a === 'panel').length, n / 2, `${n}: half start with the panel`);
  }
});

test('allocation: 8, 10 and 12 completers are near-balanced per patch and arm (documented tolerance: max-min <= 1, |panel-no_panel| <= 1)', () => {
  for (const n of [8, 10, 12]) {
    const e = exposures(allocate(n));
    assert.equal(Object.keys(e).length, 16);
    for (const arm of ['panel', 'no_panel']) {
      const v = Object.values(e).map(x => x[arm]);
      assert.ok(Math.max(...v) - Math.min(...v) <= 1, `${n} ${arm}: ${v}`);
    }
    for (const [id, x] of Object.entries(e)) assert.ok(Math.abs(x.panel - x.no_panel) <= 1, `${n} ${id}`);
  }
  for (const n of [8, 12]) for (const x of Object.values(exposures(allocate(n)))) assert.equal(x.panel, x.no_panel, `${n}: exact balance`);
});

test('allocation: one dropout without replacement stays within max-min <= 2; replacing the dropout restores the full balance', () => {
  for (const n of [8, 10, 12]) {
    for (const d of range(n)) {
      const rows = allocate(n).filter((_, k) => k !== d);
      for (const arm of ['panel', 'no_panel']) {
        const v = Object.values(exposures(rows)).map(x => x[arm]);
        assert.ok(Math.max(...v) - Math.min(...v) <= 2, `${n} drop ${d} ${arm}`);
      }
      const replaced = [...rows, allocationRow(d)];
      assert.deepEqual(exposures(replaced), exposures(allocate(n)), `${n} drop ${d}: the replacement takes the same row`);
    }
  }
});

test('codes: study codes carry their allocation row; a replacement code takes the dropout\'s row', () => {
  const dir = tmp();
  const codes = issueStudyCodes(dir, 3);
  assert.deepEqual(codes.map(c => c.row), [0, 1, 2]);
  const [rep] = issueStudyCodes(dir, 1, { replaces: codes[1].code });
  assert.equal(rep.row, 1); assert.equal(rep.replaces, codes[1].code);
  const next = issueStudyCodes(dir, 1);
  assert.equal(next[0].row, 3, 'replacement does not consume a new row');
});

// ---------------------------------------------------------------- the full session
test('session: practice x2 (unscored), round 1 x4, break, round 2 x4, mock survey, debrief, withdrawal choice', async () => {
  const s = await boot({ n: 1 });
  try {
    const code = s.codes[0].code;
    const items = await completeSession(s, code);
    assert.equal(items.length, 10);
    assert.deepEqual(items.slice(0, 2).map(i => i.practice), [true, true]);
    assert.deepEqual(items.slice(2).map(i => i.item.label), ['Patch A', 'Patch B', 'Patch C', 'Patch D', 'Patch E', 'Patch F', 'Patch G', 'Patch H']);
    assert.deepEqual(items.slice(2).map(i => i.round), [1, 1, 1, 1, 2, 2, 2, 2]);
    const v = (await s.call('GET', '/api/session', { code })).json;
    assert.equal(v.step, 'debrief');
    const db = (await s.call('GET', '/api/debrief', { code })).json;
    assert.ok(['saw_incomplete', 'saw_none'].includes(db.variant));
    assert.equal((await s.call('POST', '/api/withdrawal', { code, body: { choice: 'keep' } })).status, 200);
    assert.equal((await s.call('GET', '/api/session', { code })).json.step, 'done');
    assert.equal((await s.call('GET', '/api/debrief', { code: s.codes[0].code })).status, 200, 'the debrief stays readable');
  } finally { await s.close(); }
});

test('session: the break is shown once between the rounds and is never skipped by answering ahead', async () => {
  const s = await boot({ n: 1 });
  try {
    const code = s.codes[0].code;
    await s.call('POST', '/api/session', { body: { code } });
    for (let i = 0; i < 6; i++) await answerCurrent(s, code);
    assert.equal((await s.call('GET', '/api/session', { code })).json.step, 'break');
    assert.equal((await s.call('GET', '/api/item', { code })).status, 409, 'no round-2 item before the break is acknowledged');
    await s.call('POST', '/api/continue', { code });
    assert.equal((await s.call('GET', '/api/session', { code })).json.step, 'item');
  } finally { await s.close(); }
});

test('debrief: both variants are exercised (saw an incomplete panel / saw none) and name only the participant\'s own patches', async () => {
  const s = await boot({ n: 4 });
  try {
    const seen = new Set();
    for (const c of s.codes) {
      await completeSession(s, c.code);
      const db = (await s.call('GET', '/api/debrief', { code: c.code })).json;
      seen.add(db.variant);
      const row = allocationRow(c.row);
      const hasIncomplete = row.rounds.some(rd => rd.items.some(x => x.panel === 'incomplete'));
      assert.equal(db.variant, hasIncomplete ? 'saw_incomplete' : 'saw_none', c.code);
      if (hasIncomplete) { assert.equal(db.incomplete_labels.length, 1); assert.match(db.incomplete_labels[0], /^Patch [A-H]$/); }
      else assert.deepEqual(db.incomplete_labels, []);
      assert.match(db.text, /financial interest/i); assert.match(db.text, /withdraw/i);
      assert.doesNotMatch(JSON.stringify(db), /"truth"|"correct_decision"|"scoring"|\bc[1-8]\b|\bw[1-8]\b/);
    }
    assert.deepEqual([...seen].sort(), ['saw_incomplete', 'saw_none']);
  } finally { await s.close(); }
});

test('debrief: not available before every decision and the survey are in', async () => {
  const s = await boot({ n: 1 });
  try {
    const code = s.codes[0].code;
    await s.call('POST', '/api/session', { body: { code } });
    assert.equal((await s.call('GET', '/api/debrief', { code })).status, 409);
  } finally { await s.close(); }
});

test('interruption: a refresh or a server restart resumes mid-round at the same patch with the same start time, counted as a resume', async () => {
  const dataDir = tmp();
  let s = await boot({ dataDir, n: 1 });
  const code = s.codes[0].code;
  let first;
  try {
    await s.call('POST', '/api/session', { body: { code } });
    for (let i = 0; i < 3; i++) await answerCurrent(s, code); // practice x2 + Patch A
    first = (await s.call('GET', '/api/item', { code })).json;
    assert.equal(first.item.label, 'Patch B');
  } finally { await s.close(); }
  s = await boot({ dataDir, n: 0 });
  try {
    const again = (await s.call('GET', '/api/item', { code })).json;
    assert.equal(again.item.item_id, first.item.item_id); assert.equal(again.served_at, first.served_at);
    await s.call('POST', '/api/decision', { code, body: ans(again.item) });
    const ex = (await s.call('GET', '/lab/export?format=json', { lab: true })).json;
    const rowB = ex.decisions.find(d => d.code === code && d.label === 'Patch B');
    assert.equal(rowB.resumes, 1);
  } finally { await s.close(); }
});

test('duplicates: a repeated or late submission for an answered patch is idempotent; the first answer stands', async () => {
  const s = await boot({ n: 1 });
  try {
    const code = s.codes[0].code;
    await s.call('POST', '/api/session', { body: { code } });
    const { item } = await answerCurrent(s, code, { decision: 'accept' });
    const dup = await s.call('POST', '/api/decision', { code, body: { ...ans(item.item), decision: 'reject' } });
    assert.equal(dup.status, 200); assert.equal(dup.json.duplicate, true);
    const bogus = await s.call('POST', '/api/decision', { code, body: { ...ans(item.item), item_id: 'itm_0000000000000000' } });
    assert.equal(bogus.status, 400);
    await answerCurrent(s, code);
    const ex = (await s.call('GET', '/lab/export?format=json', { lab: true })).json;
    const mine = ex.decisions.filter(d => d.code === code);
    assert.equal(mine.length, 2); assert.equal(mine[0].decision, 'accept');
  } finally { await s.close(); }
});

test('overrun: going past the 6-minute soft limit is recorded per patch and never rejected', async () => {
  const s = await boot({ n: 1 });
  try {
    const code = s.codes[0].code;
    await s.call('POST', '/api/session', { body: { code } });
    const it = (await s.call('GET', '/api/item', { code })).json;
    s.clock.advance(SOFT_LIMIT_MS + 30000);
    const r = await s.call('POST', '/api/decision', { code, body: ans(it.item) });
    assert.equal(r.status, 200);
    const d = (await s.call('GET', '/lab/export?format=json', { lab: true })).json.decisions[0];
    assert.equal(d.overrun, true); assert.ok(d.elapsed_ms >= SOFT_LIMIT_MS + 30000);
  } finally { await s.close(); }
});

test('withdrawal: the lab deletes the code\'s records from active storage, logs a backup note, and the code is refused afterwards', async () => {
  const s = await boot({ n: 2 });
  try {
    const [a, b] = s.codes.map(c => c.code);
    await completeSession(s, a); await completeSession(s, b);
    await s.call('POST', '/api/withdrawal', { code: a, body: { choice: 'withdraw' } });
    assert.equal((await s.call('POST', '/lab/withdraw', { body: { code: a } })).status, 403, 'lab key required');
    const w = await s.call('POST', '/lab/withdraw', { lab: true, body: { code: a } });
    assert.equal(w.status, 200); assert.match(w.json.backup_note, /backups expire on the institutional schedule/i);
    const ex = (await s.call('GET', '/lab/export?format=json&include=survey', { lab: true })).json;
    assert.ok(!ex.decisions.some(d => d.code === a)); assert.ok(!ex.surveys.some(x => x.session_code === a));
    assert.ok(ex.decisions.some(d => d.code === b), 'other codes are untouched');
    const files = fs.readdirSync(s.dataDir, { recursive: true }).map(String);
    assert.ok(!files.some(f => f.includes(a)), 'no file for the withdrawn code remains in active storage');
    const log = fs.readFileSync(path.join(s.dataDir, 'withdrawals.log.jsonl'), 'utf8');
    assert.doesNotMatch(log, new RegExp(a), 'the withdrawal log keeps a hash, not the code');
    assert.equal((await s.call('POST', '/api/session', { body: { code: a } })).status, 410);
  } finally { await s.close(); }
});

test('reset: the lab clears a code\'s session (e.g. a technical failure before data) and the code starts again cleanly', async () => {
  const s = await boot({ n: 1 });
  try {
    const code = s.codes[0].code;
    await s.call('POST', '/api/session', { body: { code } });
    await answerCurrent(s, code);
    assert.equal((await s.call('POST', '/lab/reset', { lab: true, body: { code } })).status, 200);
    const v = (await s.call('POST', '/api/session', { body: { code } })).json;
    assert.equal(v.answered, 0); assert.equal(v.step, 'item');
    assert.ok(fs.readFileSync(path.join(s.dataDir, 'resets.log.jsonl'), 'utf8').trim().length);
  } finally { await s.close(); }
});

test('survey boundary (mock): hand-off carries only the code, round order and version; answers are keyed by code; no free text', async () => {
  const s = await boot({ n: 1 });
  try {
    const code = s.codes[0].code;
    await completeSession(s, code);
    const out = path.join(s.dataDir, 'out');
    const handoff = JSON.parse(fs.readFileSync(path.join(out, `survey-handoff-${code}.json`), 'utf8'));
    assert.deepEqual(Object.keys(handoff).sort(), ['round_order', 'session_code', 'survey_version']);
    assert.equal(handoff.session_code, code);
    assert.deepEqual([...handoff.round_order].sort(), ['no_panel', 'panel']);
    const answers = JSON.parse(fs.readFileSync(path.join(out, `survey-${code}.json`), 'utf8'));
    assert.equal(answers.session_code, code); assert.ok(answers.completed_at);
    assert.doesNotMatch(JSON.stringify(answers), /"reason"|"truth"|"scoring"|"omit/);
  } finally { await s.close(); }
});

test('survey boundary (mock): free text and out-of-range values are refused', async () => {
  const s = await boot({ n: 1 });
  try {
    const code = s.codes[0].code;
    await s.call('POST', '/api/session', { body: { code } });
    for (let i = 0; i < 10; i++) { if ((await s.call('GET', '/api/session', { code })).json.step === 'break') await s.call('POST', '/api/continue', { code }); await answerCurrent(s, code); }
    await s.call('POST', '/api/survey/handoff', { code });
    assert.equal((await s.call('POST', '/api/survey', { code, body: { ...SURVEY, comments: 'free text' } })).status, 400);
    assert.equal((await s.call('POST', '/api/survey', { code, body: { ...SURVEY, trust_items: [9, 1, 1, 1] } })).status, 400);
    assert.equal((await s.call('POST', '/api/survey', { code, body: SURVEY })).status, 200);
  } finally { await s.close(); }
});

test('export reconciliation: per-code decision counts match the allocation; the redacted export has no truth or fixture ids; truth joins only in the lab analysis export', async () => {
  const s = await boot({ n: 3 });
  try {
    for (const c of s.codes) await completeSession(s, c.code);
    const rec = (await s.call('GET', '/lab/reconcile', { lab: true })).json;
    for (const c of s.codes) {
      const r = rec.codes.find(x => x.code === c.code);
      assert.equal(r.expected_scored, 8); assert.equal(r.recorded_scored, 8); assert.equal(r.practice, 2); assert.equal(r.ok, true);
    }
    assert.equal(rec.ok, true);
    const red = await s.call('GET', '/lab/export?format=json', { lab: true });
    assert.doesNotMatch(red.text, /"truth"|"correct_decision"|"is_correct"|"fixture"|"scoring"|"[cw][1-8]"/); // the panel condition is lab-side metadata, not truth
    const csv = await s.call('GET', '/lab/export?format=csv', { lab: true });
    assert.doesNotMatch(csv.text, /truth|correct_decision|is_correct|\bw[1-8]\b|\bc[1-8]\b/);
    const ana = await s.call('GET', '/lab/analysis', { lab: true });
    assert.equal(ana.status, 200); assert.match(ana.json.notice, /lab-side analysis/i);
    const row = ana.json.decisions.find(d => !d.practice);
    assert.ok(['correct', 'incorrect'].includes(row.truth)); assert.ok(['complete', 'incomplete', 'absent'].includes(row.panel_variant));
    assert.equal(typeof row.is_correct, 'boolean');
    assert.equal((await s.call('GET', '/lab/analysis')).status, 403, 'the analysis export needs the lab key');
  } finally { await s.close(); }
});

test('payloads: across full sessions no participant-facing response carries truth, omissions, scoring, fixture ids or the panel condition', async () => {
  const s = await boot({ n: 4 });
  try {
    for (const c of s.codes) await completeSession(s, c.code);
    const bodies = s.participant.filter(x => x.p !== '/api/debrief');
    assert.ok(bodies.length > 40);
    for (const { p, text } of bodies) {
      for (const k of FORBIDDEN_PARTICIPANT_KEYS) assert.doesNotMatch(text, new RegExp(`"${k}"`), `${p}: ${k}`);
      assert.doesNotMatch(text, /"fixture"|"arm"|"panel_variant"|\bincomplete\b|"[cw][1-8]"/, p);
    }
  } finally { await s.close(); }
});

test('no outbound traffic across complete multi-patch sessions, the survey hand-off and every lab export', async () => {
  outbound.length = 0;
  const s = await boot({ n: 2 });
  try {
    for (const c of s.codes) await completeSession(s, c.code);
    for (const p of ['/lab/export?format=json&include=survey', '/lab/export?format=csv', '/lab/analysis', '/lab/reconcile']) await s.call('GET', p, { lab: true });
    await s.call('POST', '/lab/withdraw', { lab: true, body: { code: s.codes[0].code } });
  } finally { await s.close(); }
  assert.deepEqual(outbound, []);
});
