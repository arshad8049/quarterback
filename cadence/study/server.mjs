// KAN-128 (senior KAN-131 11534 item 2): Cadence study edition, ISOLATED OFFLINE PROTOTYPE, SYNTHETIC DATA ONLY.
// A tiny local Node server: loopback only, no GitHub login, no shared or production storage, no model, no tracking,
// no external network. Sessions are keyed by lab-issued random codes and stored as one JSON file per code (file name
// = hash of the code) in a local data directory. The participant browser receives only the whitelisted item
// (payload.mjs); truth labels, omitted checks and scoring keys stay in the fixtures on this side.
//
//   node study/server.mjs [--data <dir>] [--port 8799]      (prints the local URL and the lab export key)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { loadFixture } from './fixtures.mjs';
import { participantItem, opaqueItemId, VARIANTS } from './payload.mjs';
import { CODE_RE } from './codes.mjs';

export const SOFT_LIMIT_MS = 6 * 60 * 1000;
const REASON_MAX = 200;
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
const STUDY_PUBLIC = new URL('./public/', import.meta.url);
const CADENCE_PUBLIC = new URL('../public/', import.meta.url);
// Only these Cadence view files are reused (readable diff + styles). Nothing that talks to the hosted API.
const CADENCE_ASSETS = new Map([
  ['/cadence/styles.css', 'styles.css'], ['/cadence/js/diff.js', 'js/diff.js'], ['/cadence/js/dom.js', 'js/dom.js'], ['/cadence/js/ui.js', 'js/ui.js'],
]);
const STUDY_ASSETS = new Set(['app.js', 'study.css']);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const sameKey = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function createClock(start = Date.now()) {
  let offset = 0; const base = start - Date.now();
  return { now: () => Date.now() + base + offset, advance: ms => { offset += ms; } };
}

export function createStudyServer({ dataDir, labKey = crypto.randomBytes(16).toString('hex'), clock = createClock() } = {}) {
  if (!dataDir) throw new Error('createStudyServer needs a local dataDir');
  const sessionsDir = path.join(dataDir, 'sessions');
  fs.mkdirSync(sessionsDir, { recursive: true, mode: 0o700 });
  const codesFile = path.join(dataDir, 'codes.json');
  const assignment = code => {
    if (!CODE_RE.test(String(code || ''))) return null;
    const list = fs.existsSync(codesFile) ? JSON.parse(fs.readFileSync(codesFile, 'utf8')) : [];
    const a = list.find(c => c.code === code);
    return a && VARIANTS.includes(a.variant) ? a : null;
  };
  const fileFor = code => path.join(sessionsDir, `${sha('kan128-session:' + code).slice(0, 32)}.json`);
  const read = code => { try { return JSON.parse(fs.readFileSync(fileFor(code), 'utf8')); } catch { return null; } };
  const write = (code, s) => { const f = fileFor(code); const t = `${f}.${process.pid}.tmp`; fs.writeFileSync(t, JSON.stringify(s), { mode: 0o600 }); fs.renameSync(t, f); };
  const iso = () => new Date(clock.now()).toISOString();
  const view = s => ({ step: s.decision ? 'done' : 'item', items_total: 1, items_answered: s.decision ? 1 : 0 });

  function openSession(code) {
    const a = assignment(code);
    if (!a) return null;
    let s = read(code);
    if (!s) { s = { code, variant: a.variant, fixture: a.fixture, created_at: iso(), served_at: null, decision: null }; write(code, s); }
    return s;
  }

  const send = (res, status, body, type = 'application/json; charset=utf-8') => {
    res.writeHead(status, { 'content-type': type, 'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store' });
    res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
  };
  const err = (res, status, code, message) => send(res, status, { error: { code, message } });
  const body = req => new Promise((resolve, reject) => {
    let n = 0; const chunks = [];
    req.on('data', c => { n += c.length; if (n > 16384) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(new Error('bad json')); } });
    req.on('error', reject);
  });
  const staticFile = (res, file) => {
    try { const t = fs.readFileSync(file); send(res, 200, t, TYPES[path.extname(file.pathname || String(file))] || 'application/octet-stream'); }
    catch { err(res, 404, 'not_found', 'Not found.'); }
  };

  function exportRows() {
    return fs.readdirSync(sessionsDir).filter(f => f.endsWith('.json')).map(f => JSON.parse(fs.readFileSync(path.join(sessionsDir, f), 'utf8')))
      .filter(s => s.decision).map(s => ({
        code: s.code, item_id: s.decision.item_id, panel: s.variant, decision: s.decision.decision, confidence: s.decision.confidence,
        reason: s.decision.reason, elapsed_ms: s.decision.elapsed_ms, overrun: s.decision.overrun, served_at: s.served_at, submitted_at: s.decision.submitted_at,
      })).sort((a, b) => a.code.localeCompare(b.code));
  }
  const csvCell = v => { const t = String(v ?? ''); return /[",\n\r]/.test(t) || /^[=+\-@]/.test(t) ? `"${(/^[=+\-@]/.test(t) ? "'" : '') + t.replace(/"/g, '""')}"` : t; };

  async function handle(req, res) {
    const url = new URL(req.url, 'http://127.0.0.1');
    const p = url.pathname;
    if (req.method === 'GET' && (p === '/' || p === '/index.html')) return staticFile(res, new URL('index.html', STUDY_PUBLIC));
    if (req.method === 'GET' && p.startsWith('/study/')) {
      const name = p.slice('/study/'.length);
      return STUDY_ASSETS.has(name) ? staticFile(res, new URL(name, STUDY_PUBLIC)) : err(res, 404, 'not_found', 'Not found.');
    }
    if (req.method === 'GET' && CADENCE_ASSETS.has(p)) return staticFile(res, new URL(CADENCE_ASSETS.get(p), CADENCE_PUBLIC));

    if (p === '/lab/export' && req.method === 'GET') {
      if (!sameKey(url.searchParams.get('key') || req.headers['x-lab-key'], labKey)) return err(res, 403, 'forbidden', 'Lab key required.');
      const rows = exportRows();
      if (url.searchParams.get('format') === 'csv') {
        const cols = ['code', 'item_id', 'panel', 'decision', 'confidence', 'reason', 'elapsed_ms', 'overrun', 'served_at', 'submitted_at'];
        return send(res, 200, [cols.join(','), ...rows.map(r => cols.map(c => csvCell(r[c])).join(','))].join('\n') + '\n', 'text/csv; charset=utf-8');
      }
      return send(res, 200, { synthetic: true, notice: 'PLACEHOLDER – synthetic prototype data, not study records.', exported_at: iso(), decisions: rows });
    }

    if (p === '/api/session' && req.method === 'POST') {
      let b; try { b = await body(req); } catch { return err(res, 400, 'invalid_input', 'Bad request body.'); }
      const s = openSession(String(b.code || '').trim().toUpperCase());
      if (!s) return err(res, 403, 'unknown_code', 'This session code was not issued.');
      return send(res, 200, view(s));
    }
    const code = req.headers['x-study-code'];
    if (p.startsWith('/api/')) {
      if (!code) return err(res, 401, 'no_code', 'Enter your session code.');
      if (!assignment(code)) return err(res, 403, 'unknown_code', 'This session code was not issued.');
    }
    if (p === '/api/session' && req.method === 'GET') { const s = openSession(code); return send(res, 200, view(s)); }
    if (p === '/api/item' && req.method === 'GET') {
      const s = openSession(code);
      if (s.decision) return send(res, 200, { ...view(s), item: null });
      if (!s.served_at) { s.served_at = iso(); write(code, s); } // the timer starts once; a refresh never restarts it
      return send(res, 200, { ...view(s), served_at: s.served_at, soft_limit_ms: SOFT_LIMIT_MS, item: participantItem(loadFixture(s.fixture), s.variant) });
    }
    if (p === '/api/decision' && req.method === 'POST') {
      let b; try { b = await body(req); } catch { return err(res, 400, 'invalid_input', 'Bad request body.'); }
      const s = openSession(code);
      if (s.decision) return send(res, 200, { ...view(s), duplicate: true }); // idempotent: the first answer stands
      const fx = loadFixture(s.fixture);
      const reason = typeof b.reason === 'string' ? b.reason.trim() : '';
      const conf = Number(b.confidence);
      if (b.item_id !== opaqueItemId(fx)) return err(res, 400, 'invalid_input', 'That item is not the current one.');
      if (!['accept', 'reject'].includes(b.decision)) return err(res, 400, 'invalid_input', 'Choose accept or reject.');
      if (!Number.isInteger(conf) || conf < 1 || conf > 5) return err(res, 400, 'invalid_input', 'Confidence must be 1 to 5.');
      if (!reason || reason.length > REASON_MAX || /[\r\n]/.test(reason)) return err(res, 400, 'invalid_input', `Give a one-line reason (up to ${REASON_MAX} characters).`);
      const served = Date.parse(s.served_at || iso());
      const elapsed = Math.max(0, clock.now() - served);
      s.decision = { item_id: b.item_id, decision: b.decision, confidence: conf, reason, submission_id: String(b.submission_id || ''), submitted_at: iso(), elapsed_ms: elapsed, overrun: elapsed > SOFT_LIMIT_MS };
      write(code, s);
      return send(res, 200, { ...view(s), duplicate: false });
    }
    return err(res, 404, 'not_found', 'Not found.');
  }

  const srv = http.createServer((req, res) => { handle(req, res).catch(() => { if (!res.headersSent) err(res, 500, 'internal', 'Something went wrong.'); }); });
  srv.labKey = labKey; srv.clock = clock;
  return srv;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2); const opt = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
  const dataDir = path.resolve(opt('--data') || new URL('./study-data/', import.meta.url).pathname);
  const port = Number(opt('--port') || 8799);
  const srv = createStudyServer({ dataDir, labKey: process.env.STUDY_LAB_KEY || undefined });
  srv.listen(port, '127.0.0.1', () => {
    console.log(`Cadence study prototype (SYNTHETIC, offline): http://127.0.0.1:${port}/`);
    console.log(`data: ${dataDir}`);
    console.log(`lab export: http://127.0.0.1:${port}/lab/export?format=csv&key=${srv.labKey}`);
  });
}
