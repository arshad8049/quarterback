// KAN-128 senior 11558: two independently reproduced defects in the offline study prototype, synthetic only.
//   1. Withdrawal leak: after the participant chose "withdraw" and BEFORE the lab ran /lab/withdraw, /lab/export,
//      /lab/analysis and the survey export still carried the session. A withdrawal hold is now persisted at once and
//      the held session is excluded from every data export, survey, scoring and replacement count; lab deletion
//      stays a separate step. Covered: before cleanup, restart, duplicate requests, failed cleanup, an unaffected
//      peer, and the instruction for exports made before the hold. Pending holds reconcile separately. No claim that
//      the deadline makes records untraceable. Lab access is header-only (no key in URLs or printed links) and
//      the audit log carries a separate lab audit identifier, never the key.
//   2. Allocation imbalance: every incomplete exposure fell in round 2 at N=8 (round 1 vs 2 = 0/4, 1/4, 2/4 at
//      N=8/10/12). Preassigned omissions are now balanced across orders within one, keeping two correct and two
//      incorrect per round, distinct tasks, omission only on incorrect panel items, order balance and replacement
//      slots. H4 stays exploratory.
// Every non-loopback connection, DNS lookup or fetch is recorded and must stay at zero.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import dns from 'node:dns';
import https from 'node:https';
import * as StudyServer from '../study/server.mjs';
const { createStudyServer, createClock } = StudyServer;
const startupLines = (...a) => { if (typeof StudyServer.startupLines !== 'function') throw new Error('startupLines is not exported'); return StudyServer.startupLines(...a); };
import { issueStudyCodes } from '../study/codes.mjs';
import { allocationRow, allocate, exposures, CORRECT, INCORRECT } from '../study/allocation.mjs';
import { CONSENT_VERSION } from '../study/consent.mjs';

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

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kan128-11558-'));
const LAB_KEY = 'lab-key-for-tests-only-11558';
async function boot({ dataDir = tmp(), n = 2, clock = createClock(), hooks } = {}) {
  const codes = n ? issueStudyCodes(dataDir, n) : [];
  return serve({ dataDir, codes, clock, hooks });
}
async function serve({ dataDir, codes, clock = createClock(), hooks }) {
  const srv = createStudyServer({ dataDir, labKey: LAB_KEY, clock, ...(hooks ? { hooks } : {}) });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const call = async (method, p, { code, body, lab, actor = 'lab-tester-1', headers: extra = {} } = {}) => {
    const headers = { 'content-type': 'application/json', ...(code ? { 'x-study-code': code } : {}), ...(lab ? { 'x-lab-key': LAB_KEY, 'x-lab-actor': actor } : {}), ...extra };
    const res = await realFetch(base + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    return { status: res.status, json: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : null, text };
  };
  return { srv, dataDir, codes, call, clock, close: () => new Promise(r => srv.close(r)) };
}
const SURVEY = {
  tlx_round1: { mental: 60, physical: 5, temporal: 40, performance: 70, effort: 55, frustration: 20 },
  tlx_round2: { mental: 50, physical: 5, temporal: 35, performance: 75, effort: 45, frustration: 15 },
  trust_items: [5, 4, 6, 3], easier_round: 'round2',
};
async function completeSession(s, code) {
  assert.equal((await s.call('POST', '/api/session', { body: { code } })).status, 200);
  assert.equal((await s.call('POST', '/api/consent', { code, body: { choice: 'agree', version: CONSENT_VERSION } })).status, 200);
  for (let i = 0; i < 10; i++) {
    if ((await s.call('GET', '/api/session', { code })).json.step === 'break') await s.call('POST', '/api/continue', { code });
    const it = await s.call('GET', '/api/item', { code });
    assert.equal(it.status, 200, it.text);
    const r = await s.call('POST', '/api/decision', { code, body: { item_id: it.json.item.item_id, decision: 'reject', confidence: 3, reason: 'Synthetic reason.', submission_id: `${it.json.item.item_id}:t` } });
    assert.equal(r.status, 200, r.text);
  }
  assert.equal((await s.call('POST', '/api/survey/handoff', { code })).status, 200);
  assert.equal((await s.call('POST', '/api/survey', { code, body: SURVEY })).status, 200);
  assert.equal((await s.call('GET', '/api/debrief', { code })).status, 200);
}
// What the lab exports carry for one code, across every data export.
async function counts(s, code) {
  const ex = (await s.call('GET', '/lab/export?format=json&include=survey', { lab: true })).json;
  const csv = (await s.call('GET', '/lab/export?format=csv', { lab: true })).text;
  const an = (await s.call('GET', '/lab/analysis', { lab: true })).json;
  const rec = (await s.call('GET', '/lab/reconcile', { lab: true })).json;
  return {
    export: ex.decisions.filter(d => d.code === code).length,
    csv: csv.split('\n').filter(l => l.startsWith(code + ',')).length,
    analysis: an.decisions.filter(d => d.code === code).length,
    surveys: ex.surveys.filter(x => x.session_code === code).length,
    reconcile_listed: rec.codes.filter(c => c.code === code).length,
    completers: rec.completers,
    held_in_export: (ex.withdrawal_holds || []).map(h => h.code),
    ex, an, rec,
  };
}
const auditLines = s => { const f = path.join(s.dataDir, 'lab-audit.log.jsonl'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : []; };

// ---------------------------------------------------------------- 1. withdrawal hold
test('11558 hold: a participant withdrawal is excluded from every export, survey, score and count BEFORE lab cleanup', async () => {
  const s = await boot({ n: 2 });
  try {
    const [a, b] = s.codes.map(c => c.code);
    await completeSession(s, a); await completeSession(s, b);
    const pre = await counts(s, a);
    assert.equal(pre.export, 10); assert.equal(pre.analysis, 10); assert.equal(pre.surveys, 1); assert.equal(pre.completers, 2);
    const w = await s.call('POST', '/api/withdrawal', { code: a, body: { choice: 'withdraw' } });
    assert.equal(w.status, 200); assert.equal(w.json.withdrawal_choice, 'withdraw');
    const held = await counts(s, a);
    assert.equal(held.export, 0, '/lab/export (json) excludes the held session');
    assert.equal(held.csv, 0, '/lab/export (csv) excludes the held session');
    assert.equal(held.analysis, 0, '/lab/analysis excludes the held session');
    assert.equal(held.surveys, 0, 'survey answers of the held session are excluded');
    assert.equal(held.reconcile_listed, 0, 'reconcile does not count the held session');
    assert.equal(held.completers, 1, 'the held session is not a completer');
    assert.deepEqual(held.held_in_export, [a], 'exports name held codes so earlier exports can be purged');
    assert.match(held.ex.withdrawal_holds_instruction, /delete .* from any earlier export/i);
    assert.ok(!JSON.stringify(held.ex.withdrawal_holds).match(/decision|reason|confidence|tlx|trust/), 'the hold note carries codes only, no data');
    assert.match(held.an.withdrawal_holds_instruction || '', /delete .* from any earlier export/i);
    // the unaffected peer keeps everything
    const peer = await counts(s, b);
    assert.equal(peer.export, 10); assert.equal(peer.analysis, 10); assert.equal(peer.surveys, 1); assert.equal(peer.reconcile_listed, 1);
    // pending holds reconcile separately
    const holds = (await s.call('GET', '/lab/holds', { lab: true })).json;
    assert.deepEqual(holds.holds.map(h => [h.code, h.state]), [[a, 'pending_cleanup']]);
    assert.ok(held.rec.holds && held.rec.holds.pending === 1, 'reconcile reports pending holds separately');
  } finally { await s.close(); }
  assert.deepEqual(outbound, []);
});

test('11558 hold: survives a server restart; duplicate requests record one hold; "keep" records none', async () => {
  const dataDir = tmp();
  const codes = issueStudyCodes(dataDir, 3);
  let s = await serve({ dataDir, codes });
  const [a, b, c] = codes.map(x => x.code);
  try {
    await completeSession(s, a); await completeSession(s, b); await completeSession(s, c);
    for (let i = 0; i < 3; i++) assert.equal((await s.call('POST', '/api/withdrawal', { code: a, body: { choice: 'withdraw' } })).status, 200);
    assert.equal((await s.call('POST', '/api/withdrawal', { code: c, body: { choice: 'keep' } })).status, 200);
  } finally { await s.close(); }
  s = await serve({ dataDir, codes });
  try {
    const after = await counts(s, a);
    assert.equal(after.export, 0); assert.equal(after.analysis, 0); assert.equal(after.surveys, 0);
    const holds = (await s.call('GET', '/lab/holds', { lab: true })).json.holds;
    assert.equal(holds.length, 1, 'one hold despite duplicate requests');
    assert.equal(holds[0].code, a);
    assert.equal((await counts(s, c)).export, 10, '"keep" places no hold');
    assert.equal((await counts(s, b)).export, 10);
  } finally { await s.close(); }
});

test('11558 hold: a failed lab cleanup keeps the hold and the exclusion; a retry cleans up', async () => {
  let fail = true;
  const hooks = { rm: (f, real) => { if (fail && f.includes(`${path.sep}sessions${path.sep}`)) { const e = new Error('simulated EIO'); e.code = 'EIO'; throw e; } return real(f); } };
  const s = await boot({ n: 2, hooks });
  try {
    const [a, b] = s.codes.map(c => c.code);
    await completeSession(s, a); await completeSession(s, b);
    await s.call('POST', '/api/withdrawal', { code: a, body: { choice: 'withdraw' } });
    const w = await s.call('POST', '/lab/withdraw', { lab: true, body: { code: a } });
    assert.equal(w.status, 500); assert.equal(w.json.error.code, 'cleanup_failed');
    const mid = await counts(s, a);
    assert.equal(mid.export, 0); assert.equal(mid.analysis, 0); assert.equal(mid.surveys, 0);
    assert.equal((await s.call('GET', '/lab/holds', { lab: true })).json.holds[0].state, 'pending_cleanup');
    assert.equal(auditLines(s).filter(l => l.action === 'withdraw').at(-1).outcome, 'cleanup_failed');
    fail = false;
    const ok = await s.call('POST', '/lab/withdraw', { lab: true, body: { code: a } });
    assert.equal(ok.status, 200, ok.text);
    assert.equal((await s.call('GET', '/lab/holds', { lab: true })).json.holds[0].state, 'cleaned');
    assert.equal((await counts(s, b)).export, 10, 'peer untouched');
  } finally { await s.close(); }
});

test('11558 hold: a held session is excluded from replacement counts and may be replaced on its row', async () => {
  const s = await boot({ n: 2 });
  try {
    const [a] = s.codes.map(c => c.code);
    await completeSession(s, a);
    await s.call('POST', '/api/withdrawal', { code: a, body: { choice: 'withdraw' } });
    const r = await s.call('POST', '/lab/replace', { lab: true, body: { code: a } });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.json.replacement.row, s.codes[0].row, 'the replacement inherits the held code\'s allocation row');
    assert.equal((await s.call('GET', '/lab/reconcile', { lab: true })).json.completers, 0);
  } finally { await s.close(); }
});

test('11558 wording: no claim that the deadline makes records untraceable (raw codes remain in files and audit entries)', async () => {
  const STUDY = new URL('../study/', import.meta.url);
  const files = ['README.md', 'server.mjs', 'consent.mjs', 'config.mjs', 'public/app.js', 'public/index.html'];
  for (const f of files) {
    const t = fs.readFileSync(new URL(f, STUDY), 'utf8');
    assert.doesNotMatch(t, /cannot be traced|untraceable|no longer be traced|can no longer be linked/i, f);
  }
  const clock = createClock(Date.parse('2027-02-01T15:00:00Z'));
  const s = await boot({ n: 1, clock });
  try {
    const [a] = s.codes.map(c => c.code);
    await completeSession(s, a);
    clock.advance(40 * 864e5);
    const late = await s.call('POST', '/lab/withdraw', { lab: true, body: { code: a } });
    assert.equal(late.status, 409);
    assert.match(late.json.error.message, /raw codes remain/i);
  } finally { await s.close(); }
});

test('11558 lab access: header-only key; a key in the URL is refused and never logged; the audit carries a lab audit identifier', async () => {
  const s = await boot({ n: 1 });
  try {
    const q = await s.call('GET', `/lab/export?format=json&key=${LAB_KEY}`);
    assert.equal(q.status, 400); assert.equal(q.json.error.code, 'key_in_url');
    const both = await s.call('GET', `/lab/export?format=json&key=${LAB_KEY}`, { lab: true });
    assert.equal(both.status, 400, 'a key in the URL is refused even with the header');
    assert.equal((await s.call('GET', '/lab/export?format=json', { lab: true, actor: 'lab-tester-7' })).status, 200);
    const lines = auditLines(s);
    for (const l of lines) assert.deepEqual(Object.keys(l).sort(), ['action', 'actor', 'at', 'code', 'outcome'], JSON.stringify(l));
    assert.equal(lines.at(-1).actor, 'lab-tester-7');
    assert.ok(lines.some(l => l.outcome === 'refused_key_in_url'));
    const raw = fs.readFileSync(path.join(s.dataDir, 'lab-audit.log.jsonl'), 'utf8');
    assert.ok(!raw.includes(LAB_KEY), 'the lab key never appears in the audit log');
    const noActor = await s.call('GET', '/lab/config', { headers: { 'x-lab-key': LAB_KEY } });
    assert.equal(noActor.status, 200);
    assert.equal(auditLines(s).at(-1).actor, 'unidentified');
    const text = startupLines({ port: 8799, dataDir: s.dataDir, labKey: LAB_KEY }).join('\n');
    assert.ok(!text.includes(LAB_KEY), 'the startup output never prints the key');
    assert.doesNotMatch(text, /key=/, 'no key-carrying link');
    assert.match(text, /X-Lab-Key/);
  } finally { await s.close(); }
});

// ---------------------------------------------------------------- 2. allocation balance
const incompleteByRound = n => {
  let r1 = 0; let r2 = 0;
  for (const r of allocate(n)) r.rounds.forEach((rd, i) => rd.items.forEach(x => { if (x.panel === 'incomplete') { if (i === 0) r1++; else r2++; } }));
  return { r1, r2 };
};
test('11558 allocation: preassigned omissions are balanced across round order within one at N=8, 10 and 12', () => {
  const seen = {};
  for (const n of [8, 10, 12]) {
    const { r1, r2 } = incompleteByRound(n);
    seen[n] = `${r1}/${r2}`;
    assert.ok(Math.abs(r1 - r2) <= 1, `N=${n}: round 1 vs 2 = ${r1}/${r2}`);
  }
  assert.deepEqual(seen, { 8: '2/2', 10: '3/2', 12: '3/3' });
});

test('11558 allocation: omissions stay on incorrect panel items, one per code at most, distinct omitted tasks within each N; rounds keep 2 correct + 2 incorrect and distinct tasks', () => {
  for (const n of [8, 10, 12]) {
    const omitted = [];
    for (const r of allocate(n)) {
      const tasks = new Set();
      const inc = [];
      for (const rd of r.rounds) {
        assert.equal(rd.items.filter(x => CORRECT.includes(x.fixture)).length, 2);
        assert.equal(rd.items.filter(x => INCORRECT.includes(x.fixture)).length, 2);
        for (const x of rd.items) {
          tasks.add(x.fixture.slice(1));
          if (x.panel === 'incomplete') { inc.push(x); assert.equal(rd.arm, 'panel'); assert.ok(INCORRECT.includes(x.fixture), x.fixture); }
          if (rd.arm === 'no_panel') assert.equal(x.panel, 'absent');
        }
      }
      assert.equal(tasks.size, 8, 'eight distinct tasks per code');
      assert.ok(inc.length <= 1);
      omitted.push(...inc.map(x => x.fixture));
    }
    assert.equal(new Set(omitted).size, omitted.length, `N=${n}: each omitted patch at most once`);
    assert.equal(omitted.length, n / 2, `N=${n}: one omission for every other code`);
  }
});

test('11558 allocation: order balance holds, and a dropout with a replacement on its row restores the same balance at N=8, 10 and 12', () => {
  for (const n of [8, 10, 12]) {
    const rows = allocate(n);
    const firsts = rows.map(r => r.round_order[0]);
    assert.ok(Math.abs(firsts.filter(f => f === 'panel').length - firsts.filter(f => f === 'no_panel').length) <= 1);
    const base = exposures(rows);
    for (let d = 0; d < n; d++) {
      // replacement: same allocation row as the dropout
      const replaced = rows.map((r, k) => (k === d ? allocationRow(d) : r));
      assert.deepEqual(exposures(replaced), base);
      // without replacement: the documented tolerance
      const without = rows.filter((_, k) => k !== d);
      let r1 = 0; let r2 = 0;
      for (const r of without) r.rounds.forEach((rd, i) => rd.items.forEach(x => { if (x.panel === 'incomplete') { if (i === 0) r1++; else r2++; } }));
      assert.ok(Math.abs(r1 - r2) <= 2, `N=${n} drop ${d}: ${r1}/${r2}`);
    }
  }
});

test('11558 hold: after "withdraw" the participant sees that the withdrawal is recorded, not "your answers are recorded"', async () => {
  const s = await boot({ n: 1 });
  try {
    const [a] = s.codes.map(c => c.code);
    await completeSession(s, a);
    await s.call('POST', '/api/withdrawal', { code: a, body: { choice: 'withdraw' } });
    const v = await s.call('GET', '/api/session', { code: a });
    assert.equal(v.json.step, 'done'); assert.equal(v.json.withdrawal_choice, 'withdraw');
  } finally { await s.close(); }
  const app = fs.readFileSync(new URL('../study/public/app.js', import.meta.url), 'utf8');
  assert.match(app, /withdrawal is recorded/i);
});
