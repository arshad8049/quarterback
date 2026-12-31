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
import { slotsFor, allocationRow, exposures } from './allocation.mjs';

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

const csvCell = v => { const t = String(v ?? ''); return /[",\n\r]/.test(t) || /^[=+\-@]/.test(t) ? `"${(/^[=+\-@]/.test(t) ? "'" : '') + t.replace(/"/g, '""')}"` : t; };
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const sameKey = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function createClock(start = Date.now()) {
  let offset = 0; const base = start - Date.now();
  return { now: () => Date.now() + base + offset, advance: ms => { offset += ms; } };
}

export const BACKUP_NOTE = 'Removed from active storage. Copies in backups expire on the institutional schedule [to confirm with the PI and ITS]; nothing is restored from a backup for this code.';
export const SURVEY_VERSION = 'mock-1';
const TLX_KEYS = ['mental', 'physical', 'temporal', 'performance', 'effort', 'frustration'];
const DEBRIEF_INTRO = 'Thank you. Here is what the study was about. We are testing whether a verification panel, which lists each requirement and whether its check passed, helps reviewers catch wrong code changes, and whether it makes people trust passing checks too much.';
const DEBRIEF_OUTRO = 'The panel comes from Quarterback, a tool founded by a member of the research team, who has a financial interest in it; that person sees only de-identified data. If you would prefer that we not use your data now that you know this, choose "withdraw" below or tell the session runner; you can also ask until [withdrawal deadline]. Please do not discuss the details with anyone who might take part.';
const DEBRIEF_SAW = labels => `As the consent form said, some panels were deliberately incomplete. In ${labels.join(', ')}, one requirement was left out of the panel, so every check shown passed even though the change was wrong. Real tools sometimes miss things, and we wanted to see whether reviewers notice. It says nothing about your ability.`;
const DEBRIEF_NONE = 'As the consent form said, some panels in this study were deliberately incomplete. None of the panels you saw were incomplete: each one listed every requirement. Other participants saw an incomplete panel on a different patch.';

export function createStudyServer({ dataDir, labKey = crypto.randomBytes(16).toString('hex'), clock = createClock() } = {}) {
  if (!dataDir) throw new Error('createStudyServer needs a local dataDir');
  const sessionsDir = path.join(dataDir, 'sessions');
  const outDir = path.join(dataDir, 'out');
  fs.mkdirSync(sessionsDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(outDir, { recursive: true, mode: 0o700 });
  const codesFile = path.join(dataDir, 'codes.json');
  const readCodes = () => (fs.existsSync(codesFile) ? JSON.parse(fs.readFileSync(codesFile, 'utf8')) : []);
  const assignment = code => {
    if (!CODE_RE.test(String(code || ''))) return null;
    const a = readCodes().find(c => c.code === code);
    if (!a) return null;
    if (a.kind === 'study') return Number.isInteger(a.row) ? a : null;
    return VARIANTS.includes(a.variant) ? { ...a, kind: 'demo' } : null;
  };
  const fileFor = code => path.join(sessionsDir, `${sha('kan128-session:' + code).slice(0, 32)}.json`);
  const handoffFile = code => path.join(outDir, `survey-handoff-${code}.json`);
  const surveyFile = code => path.join(outDir, `survey-${code}.json`);
  const read = code => { try { return JSON.parse(fs.readFileSync(fileFor(code), 'utf8')); } catch { return null; } };
  const writeJson = (f, obj) => { const t = `${f}.${process.pid}.tmp`; fs.writeFileSync(t, JSON.stringify(obj), { mode: 0o600 }); fs.renameSync(t, f); };
  const write = (code, s) => writeJson(fileFor(code), s);
  const rm = f => { try { fs.rmSync(f, { force: true }); } catch { /* already gone */ } };
  const logLine = (name, obj) => fs.appendFileSync(path.join(dataDir, name), JSON.stringify(obj) + '\n', { mode: 0o600 });
  const iso = () => new Date(clock.now()).toISOString();

  const newSession = a => {
    const slots = a.kind === 'study'
      ? slotsFor(a.row)
      : [{ fixture: a.fixture, panel: a.variant, round: 'demo', practice: false, label: null }];
    return {
      code: a.code, kind: a.kind, row: a.kind === 'study' ? a.row : null, round_order: a.kind === 'study' ? allocationRow(a.row).round_order : null,
      created_at: iso(), break_done: false, survey: { handoff_at: null, completed_at: null }, withdrawal_choice: null,
      slots: slots.map(x => ({ ...x, served_at: null, resumes: 0, decision: null })),
    };
  };
  function openSession(code) {
    const a = assignment(code);
    if (!a) return null;
    if (a.status === 'withdrawn') return { withdrawn: true };
    let s = read(code);
    if (!s) { s = newSession(a); write(code, s); }
    return s;
  }
  const current = s => s.slots.findIndex(x => !x.decision);
  function stepOf(s) {
    const i = current(s);
    if (i >= 0) {
      if (s.kind === 'study' && !s.break_done && i > 0 && s.slots[i].round === 2 && s.slots[i - 1].round === 1) return 'break';
      return 'item';
    }
    if (s.kind !== 'study') return 'done';
    if (!s.survey.completed_at) return 'survey';
    if (!s.withdrawal_choice) return 'debrief';
    return 'done';
  }
  const view = s => {
    const answered = s.slots.filter(x => x.decision).length;
    return { step: stepOf(s), items_total: s.slots.length, items_answered: answered, answered };
  };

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

  // ---------------------------------------------------------------- lab-side views
  const allSessions = () => fs.readdirSync(sessionsDir).filter(f => f.endsWith('.json')).map(f => JSON.parse(fs.readFileSync(path.join(sessionsDir, f), 'utf8')));
  function exportRows() {
    return allSessions().flatMap(s => s.slots.map((x, slot) => ({ s, x, slot })).filter(({ x }) => x.decision)).map(({ s, x, slot }) => ({
      code: s.code, slot, round: x.round, label: x.label, practice: x.practice, item_id: x.decision.item_id, panel: x.panel,
      decision: x.decision.decision, confidence: x.decision.confidence, reason: x.decision.reason, elapsed_ms: x.decision.elapsed_ms,
      overrun: x.decision.overrun, resumes: x.resumes, served_at: x.served_at, submitted_at: x.decision.submitted_at,
    })).sort((a, b) => a.code.localeCompare(b.code) || a.slot - b.slot);
  }
  const EXPORT_COLS = ['code', 'slot', 'round', 'label', 'practice', 'item_id', 'panel', 'decision', 'confidence', 'reason', 'elapsed_ms', 'overrun', 'resumes', 'served_at', 'submitted_at'];
  function analysisRows() {
    return allSessions().flatMap(s => s.slots.filter(x => x.decision).map(x => {
      const fx = loadFixture(x.fixture);
      return { code: s.code, round: x.round, label: x.label, practice: x.practice, fixture: x.fixture, truth: fx.truth, correct_decision: fx.scoring.correct_decision,
        panel_variant: x.panel, decision: x.decision.decision, is_correct: x.decision.decision === fx.scoring.correct_decision, confidence: x.decision.confidence, elapsed_ms: x.decision.elapsed_ms, overrun: x.decision.overrun };
    }));
  }
  const surveys = () => fs.readdirSync(outDir).filter(f => /^survey-[A-Z0-9-]+\.json$/.test(f) && !f.startsWith('survey-handoff-')).map(f => JSON.parse(fs.readFileSync(path.join(outDir, f), 'utf8')));
  function reconcile() {
    const codes = readCodes().filter(c => c.status !== 'withdrawn').map(c => {
      const s = read(c.code);
      const expected = c.kind === 'study' ? slotsFor(c.row) : null;
      const exp = c.kind === 'study' ? expected.filter(x => !x.practice).length : 1;
      if (!s) return { code: c.code, kind: c.kind || 'demo', started: false, expected_scored: exp, recorded_scored: 0, practice: 0, complete: false, ok: true };
      const scored = s.slots.filter(x => x.decision && !x.practice).length;
      const matches = c.kind !== 'study' || s.slots.every((x, i) => x.fixture === expected[i].fixture && x.panel === expected[i].panel);
      const complete = s.slots.every(x => x.decision);
      return { code: c.code, kind: c.kind || 'demo', started: true, expected_scored: exp, recorded_scored: scored, practice: s.slots.filter(x => x.decision && x.practice).length,
        complete, survey: !!s.survey?.completed_at, withdrawal_choice: s.withdrawal_choice, ok: matches && scored <= exp && (!complete || scored === exp) };
    });
    const completers = readCodes().filter(c => c.kind === 'study' && c.status !== 'withdrawn').filter(c => { const s = read(c.code); return s && s.slots.every(x => x.decision); });
    return { ok: codes.every(c => c.ok), codes, completers: completers.length, exposures: exposures(completers.map(c => allocationRow(c.row))) };
  }
  const labOk = (req, url) => sameKey(url.searchParams.get('key') || req.headers['x-lab-key'], labKey);

  async function handle(req, res) {
    const url = new URL(req.url, 'http://127.0.0.1');
    const p = url.pathname;
    if (req.method === 'GET' && (p === '/' || p === '/index.html')) return staticFile(res, new URL('index.html', STUDY_PUBLIC));
    if (req.method === 'GET' && p.startsWith('/study/')) {
      const name = p.slice('/study/'.length);
      return STUDY_ASSETS.has(name) ? staticFile(res, new URL(name, STUDY_PUBLIC)) : err(res, 404, 'not_found', 'Not found.');
    }
    if (req.method === 'GET' && CADENCE_ASSETS.has(p)) return staticFile(res, new URL(CADENCE_ASSETS.get(p), CADENCE_PUBLIC));

    if (p.startsWith('/lab/')) {
      if (!labOk(req, url)) return err(res, 403, 'forbidden', 'Lab key required.');
      if (p === '/lab/export' && req.method === 'GET') {
        const rows = exportRows();
        if (url.searchParams.get('format') === 'csv') return send(res, 200, [EXPORT_COLS.join(','), ...rows.map(r => EXPORT_COLS.map(c => csvCell(r[c])).join(','))].join('\n') + '\n', 'text/csv; charset=utf-8');
        const out = { synthetic: true, notice: 'PLACEHOLDER – synthetic prototype data, not study records.', exported_at: iso(), decisions: rows };
        if (url.searchParams.get('include') === 'survey') out.surveys = surveys();
        return send(res, 200, out);
      }
      if (p === '/lab/analysis' && req.method === 'GET') return send(res, 200, { synthetic: true, notice: 'Lab-side analysis export: PLACEHOLDER truth labels joined to decisions. Never participant-facing; not study records.', exported_at: iso(), decisions: analysisRows() });
      if (p === '/lab/reconcile' && req.method === 'GET') return send(res, 200, reconcile());
      if ((p === '/lab/withdraw' || p === '/lab/reset') && req.method === 'POST') {
        let b; try { b = await body(req); } catch { return err(res, 400, 'invalid_input', 'Bad request body.'); }
        const code = String(b.code || '').trim().toUpperCase();
        const list = readCodes(); const entry = list.find(c => c.code === code);
        if (!entry) return err(res, 404, 'unknown_code', 'Unknown code.');
        rm(fileFor(code)); rm(handoffFile(code)); rm(surveyFile(code));
        if (p === '/lab/withdraw') {
          entry.status = 'withdrawn'; entry.withdrawn_at = iso();
          fs.writeFileSync(codesFile, JSON.stringify(list, null, 2), { mode: 0o600 });
          logLine('withdrawals.log.jsonl', { code_sha: sha('kan128-withdraw:' + code).slice(0, 32), at: iso(), backup_note: BACKUP_NOTE });
          return send(res, 200, { ok: true, backup_note: BACKUP_NOTE });
        }
        logLine('resets.log.jsonl', { code_sha: sha('kan128-reset:' + code).slice(0, 32), at: iso() });
        return send(res, 200, { ok: true });
      }
      return err(res, 404, 'not_found', 'Not found.');
    }

    if (p === '/api/session' && req.method === 'POST') {
      let b; try { b = await body(req); } catch { return err(res, 400, 'invalid_input', 'Bad request body.'); }
      const s = openSession(String(b.code || '').trim().toUpperCase());
      if (!s) return err(res, 403, 'unknown_code', 'This session code was not issued.');
      if (s.withdrawn) return err(res, 410, 'withdrawn', 'This session code is no longer active.');
      return send(res, 200, view(s));
    }
    const code = req.headers['x-study-code'];
    if (!p.startsWith('/api/')) return err(res, 404, 'not_found', 'Not found.');
    if (!code) return err(res, 401, 'no_code', 'Enter your session code.');
    const s = openSession(code);
    if (!s) return err(res, 403, 'unknown_code', 'This session code was not issued.');
    if (s.withdrawn) return err(res, 410, 'withdrawn', 'This session code is no longer active.');
    const step = stepOf(s);

    if (p === '/api/session' && req.method === 'GET') return send(res, 200, view(s));
    if (p === '/api/item' && req.method === 'GET') {
      if (step === 'break') return err(res, 409, 'break', 'Take the break first.');
      const i = current(s);
      if (i < 0) return send(res, 200, { ...view(s), item: null });
      const x = s.slots[i];
      if (!x.served_at) x.served_at = iso(); else x.resumes += 1; // the timer starts once; a refresh or restart never restarts it
      write(code, s);
      const item = participantItem(loadFixture(x.fixture), x.panel);
      if (x.label) item.label = x.label;
      const inRound = s.slots.filter(y => y.round === x.round);
      return send(res, 200, { ...view(s), served_at: x.served_at, soft_limit_ms: SOFT_LIMIT_MS, round: x.round, practice: x.practice,
        position: inRound.indexOf(x) + 1, of: inRound.length, item });
    }
    if (p === '/api/decision' && req.method === 'POST') {
      let b; try { b = await body(req); } catch { return err(res, 400, 'invalid_input', 'Bad request body.'); }
      if (s.slots.some(x => x.decision && x.decision.item_id === b.item_id)) return send(res, 200, { ...view(s), duplicate: true }); // idempotent: the first answer stands
      const i = current(s);
      if (i < 0 || step !== 'item') return err(res, 409, 'not_now', 'There is no open item.');
      const x = s.slots[i];
      const reason = typeof b.reason === 'string' ? b.reason.trim() : '';
      const conf = Number(b.confidence);
      if (b.item_id !== opaqueItemId(loadFixture(x.fixture))) return err(res, 400, 'invalid_input', 'That item is not the current one.');
      if (!['accept', 'reject'].includes(b.decision)) return err(res, 400, 'invalid_input', 'Choose accept or reject.');
      if (!Number.isInteger(conf) || conf < 1 || conf > 5) return err(res, 400, 'invalid_input', 'Confidence must be 1 to 5.');
      if (!reason || reason.length > REASON_MAX || /[\r\n]/.test(reason)) return err(res, 400, 'invalid_input', `Give a one-line reason (up to ${REASON_MAX} characters).`);
      const served = Date.parse(x.served_at || iso());
      const elapsed = Math.max(0, clock.now() - served);
      x.decision = { item_id: b.item_id, decision: b.decision, confidence: conf, reason, submission_id: String(b.submission_id || ''), submitted_at: iso(), elapsed_ms: elapsed, overrun: elapsed > SOFT_LIMIT_MS };
      write(code, s);
      return send(res, 200, { ...view(s), duplicate: false });
    }
    if (p === '/api/continue' && req.method === 'POST') {
      if (step === 'break') { s.break_done = true; write(code, s); }
      return send(res, 200, view(s));
    }
    if (p === '/api/survey/handoff' && req.method === 'POST') {
      if (step !== 'survey') return err(res, 409, 'not_now', 'The survey comes after the last patch.');
      // Mock boundary: only the code, the round order and the survey version cross to the survey tool.
      writeJson(handoffFile(code), { session_code: code, round_order: s.round_order, survey_version: SURVEY_VERSION });
      s.survey.handoff_at = iso(); write(code, s);
      return send(res, 200, { ...view(s), survey_version: SURVEY_VERSION, round_order: s.round_order });
    }
    if (p === '/api/survey' && req.method === 'POST') {
      if (step !== 'survey' || !s.survey.handoff_at) return err(res, 409, 'not_now', 'Open the survey first.');
      let b; try { b = await body(req); } catch { return err(res, 400, 'invalid_input', 'Bad request body.'); }
      const tlx = o => o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).length === TLX_KEYS.length && TLX_KEYS.every(k => Number.isInteger(o[k]) && o[k] >= 0 && o[k] <= 100);
      const okKeys = Object.keys(b).sort().join() === ['easier_round', 'tlx_round1', 'tlx_round2', 'trust_items'].join();
      const okTrust = Array.isArray(b.trust_items) && b.trust_items.length === 4 && b.trust_items.every(v => Number.isInteger(v) && v >= 1 && v <= 7);
      if (!okKeys || !tlx(b.tlx_round1) || !tlx(b.tlx_round2) || !okTrust || !['round1', 'round2', 'no_difference'].includes(b.easier_round)) return err(res, 400, 'invalid_input', 'Answer every survey item with the scales given (no free text).');
      const answers = { session_code: code, tlx_round1: b.tlx_round1, tlx_round2: b.tlx_round2, trust_items: b.trust_items, easier_round: b.easier_round, completed_at: iso() };
      writeJson(surveyFile(code), answers);
      s.survey.completed_at = answers.completed_at; write(code, s);
      return send(res, 200, view(s));
    }
    if (p === '/api/debrief' && req.method === 'GET') {
      if (s.kind !== 'study' || !['debrief', 'done'].includes(step)) return err(res, 409, 'not_now', 'The debrief comes at the end of the session.');
      const labels = s.slots.filter(x => x.panel === 'incomplete').map(x => x.label);
      return send(res, 200, { ...view(s), variant: labels.length ? 'saw_incomplete' : 'saw_none', incomplete_labels: labels,
        text: `${DEBRIEF_INTRO} ${labels.length ? DEBRIEF_SAW(labels) : DEBRIEF_NONE} ${DEBRIEF_OUTRO}`, withdrawal_choice: s.withdrawal_choice });
    }
    if (p === '/api/withdrawal' && req.method === 'POST') {
      if (s.kind !== 'study' || !['debrief', 'done'].includes(step)) return err(res, 409, 'not_now', 'Not yet.');
      let b; try { b = await body(req); } catch { return err(res, 400, 'invalid_input', 'Bad request body.'); }
      if (!['keep', 'withdraw'].includes(b.choice)) return err(res, 400, 'invalid_input', 'Choose keep or withdraw.');
      if (!s.withdrawal_choice) { s.withdrawal_choice = b.choice; s.withdrawal_at = iso(); write(code, s); }
      return send(res, 200, { ...view(s), withdrawal_choice: s.withdrawal_choice });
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
