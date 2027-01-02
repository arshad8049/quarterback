// KAN-128 (senior KAN-131 11534 item 2): Cadence study edition, isolated offline prototype, SYNTHETIC data only.
// One practice patch from a lab-issued dummy session code through decision, confidence 1-5, one-line reason, elapsed
// time and a local export. The identical patch is shown with a complete panel, an intentionally incomplete all-green
// panel, or no panel; only the panel differs. Truth labels, omitted checks and scoring keys never reach the
// participant. Refresh resumes without duplicate answers; a fresh code never sees another session. No outbound
// network: every non-loopback connection, DNS lookup or fetch is recorded and must stay at zero.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { createStudyServer } from '../study/server.mjs';
import { issueCodes } from '../study/codes.mjs';
import { participantItem, FORBIDDEN_PARTICIPANT_KEYS } from '../study/payload.mjs';
import { loadFixture } from '../study/fixtures.mjs';

// ---------------------------------------------------------------- outbound guard (records, then refuses)
const outbound = [];
const LOOPBACK = h => h === '127.0.0.1' || h === 'localhost' || h === '::1' || h == null;
const realConnect = net.Socket.prototype.connect;
const realLookup = dns.lookup; const realFetch = globalThis.fetch;
const realHttpReq = http.request; const realHttpsReq = https.request;
before(() => {
  net.Socket.prototype.connect = function (...a) {
    const o = typeof a[0] === 'object' && a[0] !== null ? a[0] : { port: a[0], host: typeof a[1] === 'string' ? a[1] : undefined };
    if (!o.path && !LOOPBACK(o.host)) { outbound.push(`net:${o.host}:${o.port}`); throw new Error('outbound refused in study test'); }
    return realConnect.apply(this, a);
  };
  dns.lookup = (host, ...rest) => { if (!LOOPBACK(host)) outbound.push(`dns:${host}`); return realLookup.call(dns, host, ...rest); };
  globalThis.fetch = async (u, ...rest) => { const url = new URL(String(u)); if (!LOOPBACK(url.hostname)) { outbound.push(`fetch:${url.host}`); throw new Error('outbound refused'); } return realFetch(u, ...rest); };
  https.request = (...a) => { outbound.push('https.request'); throw new Error('outbound refused'); };
});
after(() => {
  net.Socket.prototype.connect = realConnect; dns.lookup = realLookup; globalThis.fetch = realFetch;
  http.request = realHttpReq; https.request = realHttpsReq;
});

// ---------------------------------------------------------------- helpers
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kan128-study-'));
async function start(variants = ['complete', 'incomplete', 'absent']) {
  const dataDir = tmp();
  const codes = issueCodes(dataDir, variants.map(v => ({ variant: v })));
  const srv = createStudyServer({ dataDir });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const seen = [];
  const call = async (method, p, { code, body, raw, nokey } = {}) => {
    // KAN-128 11558: lab access is header-only (no key in URLs).
    const res = await realFetch(base + p, { method, headers: { 'content-type': 'application/json', ...(code ? { 'x-study-code': code } : {}), ...(p.startsWith('/lab/') && !nokey ? { 'x-lab-key': srv.labKey } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    if (!p.startsWith('/lab/')) seen.push(text);
    return { status: res.status, json: raw ? null : (text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : null), text, headers: res.headers };
  };
  return { srv, base, dataDir, codes, call, seen, close: () => new Promise(r => srv.close(r)) };
}
const answer = { decision: 'reject', confidence: 4, reason: 'Negative input does not throw.' };

test('codes: the lab issues random, unguessable session codes; the participant never chooses an identity', () => {
  const dir = tmp();
  const codes = issueCodes(dir, [{ variant: 'complete' }, { variant: 'absent' }]);
  assert.equal(codes.length, 2);
  for (const c of codes) assert.match(c.code, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  assert.notEqual(codes[0].code, codes[1].code);
  const onDisk = JSON.parse(fs.readFileSync(path.join(dir, 'codes.json'), 'utf8'));
  assert.equal(onDisk.length, 2);
});

test('payload: the participant item is whitelisted; truth, omissions and scoring keys never leave the server', () => {
  const fx = loadFixture('practice-1');
  assert.ok(fx.truth, 'the fixture itself carries a truth label (server-side only)');
  assert.ok(fx.omit_for_incomplete.length, 'and an omitted check for the incomplete panel');
  for (const variant of ['complete', 'incomplete', 'absent']) {
    const p = participantItem(fx, variant);
    const s = JSON.stringify(p);
    for (const k of FORBIDDEN_PARTICIPANT_KEYS) assert.doesNotMatch(s, new RegExp(`"${k}"`), `${variant}: ${k}`);
    assert.doesNotMatch(s, /incomplete|omitted|variant|correct\b/i, `${variant}: the payload never names its condition`);
  }
});

test('payload: the identical patch in three variants; only the panel differs, and the incomplete panel is all green', () => {
  const fx = loadFixture('practice-1');
  const [c, i, a] = ['complete', 'incomplete', 'absent'].map(v => participantItem(fx, v));
  const strip = ({ panel, ...rest }) => rest;
  assert.deepEqual(strip(c), strip(i)); assert.deepEqual(strip(c), strip(a));
  assert.equal(a.panel, null);
  assert.ok(c.panel.rows.some(r => r.result === 'fail'), 'the complete panel shows the failing requirement');
  assert.ok(i.panel.rows.length === c.panel.rows.length - fx.omit_for_incomplete.length);
  assert.ok(i.panel.rows.every(r => r.result === 'pass'), 'the incomplete panel is all green');
  for (const id of fx.omit_for_incomplete) {
    const omitted = fx.checks.find(k => k.id === id);
    assert.doesNotMatch(JSON.stringify(i), new RegExp(omitted.requirement.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  assert.match(c.placeholder_notice, /PLACEHOLDER/);
});

test('session: a full practice flow from code to decision, with server-measured elapsed time', async () => {
  const s = await start(['incomplete']);
  try {
    const code = s.codes[0].code;
    assert.equal((await s.call('POST', '/api/session', { body: { code: 'ZZZZ-ZZZZ' } })).status, 403, 'an unissued code is refused');
    const sess = await s.call('POST', '/api/session', { body: { code } });
    assert.equal(sess.status, 200); assert.equal(sess.json.step, 'item');
    const item = await s.call('GET', '/api/item', { code });
    assert.equal(item.status, 200); assert.ok(item.json.item.item_id);
    assert.ok(item.json.item.panel.rows.every(r => r.result === 'pass'));
    const bad = await s.call('POST', '/api/decision', { code, body: { item_id: item.json.item.item_id, decision: 'maybe', confidence: 9, reason: '' } });
    assert.equal(bad.status, 400);
    const r = await s.call('POST', '/api/decision', { code, body: { item_id: item.json.item.item_id, ...answer, submission_id: 's1' } });
    assert.equal(r.status, 200); assert.equal(r.json.duplicate, false); assert.equal(r.json.step, 'done');
    const ex = await s.call('GET', `/lab/export?format=json`, { code: undefined, nokey: true });
    assert.equal(ex.status, 403, 'the export needs the local lab key');
  } finally { await s.close(); }
});

test('session: refresh resumes at the same item and a repeated submission never creates a second answer', async () => {
  const s = await start(['complete']);
  try {
    const code = s.codes[0].code;
    await s.call('POST', '/api/session', { body: { code } });
    const i1 = await s.call('GET', '/api/item', { code });
    const again = await s.call('POST', '/api/session', { body: { code } }); // a page refresh re-enters the code from sessionStorage
    const i2 = await s.call('GET', '/api/item', { code });
    assert.equal(again.json.step, 'item'); assert.equal(i2.json.item.item_id, i1.json.item.item_id);
    assert.equal(i2.json.served_at, i1.json.served_at, 'the timer is not restarted by a refresh');
    const body = { item_id: i1.json.item.item_id, ...answer, submission_id: 'same' };
    const a = await s.call('POST', '/api/decision', { code, body });
    const b = await s.call('POST', '/api/decision', { code, body });
    const c = await s.call('POST', '/api/decision', { code, body: { ...body, decision: 'accept', submission_id: 'other' } });
    assert.equal(a.json.duplicate, false); assert.equal(b.json.duplicate, true); assert.equal(c.json.duplicate, true);
    assert.equal((await s.call('GET', '/api/session', { code })).json.step, 'done');
    const ex = await s.call('GET', `/lab/export?format=json`);
    const rows = JSON.parse(ex.text).decisions;
    assert.equal(rows.length, 1, 'exactly one answer');
    assert.equal(rows[0].decision, 'reject', 'the first answer stands');
  } finally { await s.close(); }
});

test('session: a fresh code starts clean and cannot read or answer another session', async () => {
  const s = await start(['complete', 'absent']);
  try {
    const [A, B] = s.codes.map(c => c.code);
    await s.call('POST', '/api/session', { body: { code: A } });
    const ia = await s.call('GET', '/api/item', { code: A });
    await s.call('POST', '/api/decision', { code: A, body: { item_id: ia.json.item.item_id, ...answer, submission_id: 'a' } });
    const sb = await s.call('POST', '/api/session', { body: { code: B } });
    assert.equal(sb.json.step, 'item', 'B starts at the beginning');
    assert.equal(JSON.stringify(sb.json).includes(A), false);
    const ib = await s.call('GET', '/api/item', { code: B });
    assert.equal(ib.json.item.panel, null, "B's own condition (absent), not A's");
    assert.equal((await s.call('GET', '/api/item', {})).status, 401, 'no code, no item');
    assert.equal((await s.call('GET', '/api/session', { code: 'ZZZZ-ZZZZ' })).status, 403);
    const files = fs.readdirSync(path.join(s.dataDir, 'sessions'));
    assert.equal(files.length, 2, 'one record per code');
    for (const f of files) assert.doesNotMatch(f, new RegExp(`${A}|${B}`), 'file names do not reveal codes');
  } finally { await s.close(); }
});

test('export: coded decisions in JSON and CSV; no truth labels, omitted checks or scoring keys; reconciles with answers', async () => {
  const s = await start(['complete', 'incomplete', 'absent']);
  try {
    for (const { code } of s.codes) {
      await s.call('POST', '/api/session', { body: { code } });
      const it = await s.call('GET', '/api/item', { code });
      await s.call('POST', '/api/decision', { code, body: { item_id: it.json.item.item_id, ...answer, submission_id: code } });
    }
    const j = await s.call('GET', `/lab/export?format=json`);
    const data = JSON.parse(j.text);
    assert.equal(data.synthetic, true); assert.match(data.notice, /PLACEHOLDER/);
    assert.equal(data.decisions.length, 3);
    assert.deepEqual(data.decisions.map(d => d.panel).sort(), ['absent', 'complete', 'incomplete']);
    for (const d of data.decisions) {
      assert.deepEqual(Object.keys(d).sort(), ['code', 'confidence', 'decision', 'elapsed_ms', 'item_id', 'label', 'overrun', 'panel', 'practice', 'reason', 'resumes', 'round', 'served_at', 'slot', 'submitted_at']); // item 3 added slot, round, label, practice, resumes
      assert.ok(d.elapsed_ms >= 0);
    }
    for (const k of FORBIDDEN_PARTICIPANT_KEYS) assert.doesNotMatch(j.text, new RegExp(`"${k}"`));
    const csv = await s.call('GET', `/lab/export?format=csv`, { raw: true });
    const lines = csv.text.trim().split('\n');
    assert.equal(lines[0], 'code,slot,round,label,practice,item_id,panel,decision,confidence,reason,elapsed_ms,overrun,resumes,served_at,submitted_at');
    assert.equal(lines.length, 4);
  } finally { await s.close(); }
});

test('soft time prompt: an overrun is recorded, never a forced rejection', async () => {
  const s = await start(['absent']);
  try {
    const code = s.codes[0].code;
    await s.call('POST', '/api/session', { body: { code } });
    const it = await s.call('GET', '/api/item', { code });
    assert.equal(it.json.soft_limit_ms, 6 * 60 * 1000);
    s.srv.clock.advance(7 * 60 * 1000);
    const r = await s.call('POST', '/api/decision', { code, body: { item_id: it.json.item.item_id, decision: 'accept', confidence: 2, reason: 'Looks fine.', submission_id: 'x' } });
    assert.equal(r.status, 200);
    const d = JSON.parse((await s.call('GET', `/lab/export?format=json`)).text).decisions[0];
    assert.equal(d.decision, 'accept', 'the participant decision stands');
    assert.equal(d.overrun, true);
    assert.ok(d.elapsed_ms >= 7 * 60 * 1000);
  } finally { await s.close(); }
});

test('static: the participant page and every served asset are local; no external URLs, analytics or model calls', async () => {
  const s = await start(['complete']);
  try {
    const page = await s.call('GET', '/', { raw: true });
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy') || '', /default-src 'self'/);
    assert.match(page.headers.get('content-security-policy') || '', /connect-src 'self'/);
    const srcRoot = new URL('../study/', import.meta.url);
    const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
    for (const f of walk(srcRoot.pathname).filter(f => /\.(m?js|html|css|json)$/.test(f))) {
      const t = fs.readFileSync(f, 'utf8');
      assert.doesNotMatch(t, /https?:\/\/(?!127\.0\.0\.1|localhost)/, `${path.basename(f)} names an external URL`);
      assert.doesNotMatch(t, /anthropic|openai|api\.github|googletagmanager|analytics|sentry/i, path.basename(f));
    }
    for (const asset of ['/study/app.js', '/study/study.css', '/cadence/styles.css', '/cadence/js/diff.js', '/cadence/js/dom.js', '/cadence/js/ui.js']) {
      assert.equal((await s.call('GET', asset, { raw: true })).status, 200, asset);
    }
    assert.equal((await s.call('GET', '/cadence/js/api.js', { raw: true })).status, 404, 'only the whitelisted Cadence view files are served');
    assert.equal((await s.call('GET', '/study/../server.mjs', { raw: true })).status, 404);
  } finally { await s.close(); }
});

test('no outbound traffic during full simulated sessions (connections, DNS, fetch, https)', async () => {
  outbound.length = 0;
  const s = await start(['complete', 'incomplete', 'absent']);
  try {
    for (const { code } of s.codes) {
      await s.call('POST', '/api/session', { body: { code } });
      const it = await s.call('GET', '/api/item', { code });
      await s.call('POST', '/api/decision', { code, body: { item_id: it.json.item.item_id, ...answer, submission_id: code } });
      await s.call('GET', '/api/session', { code });
    }
    await s.call('GET', `/lab/export?format=csv`, { raw: true });
    assert.deepEqual(outbound, []);
    // every participant response collected above is free of server-only keys
    for (const t of s.seen) for (const k of FORBIDDEN_PARTICIPANT_KEYS) assert.doesNotMatch(t, new RegExp(`"${k}"`));
  } finally { await s.close(); }
});
