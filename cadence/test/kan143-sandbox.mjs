// KAN-143 senior 11457: the ONLY way a cadence test starts a subprocess. Every child runs inside the sandbox
// (kan143-sandbox-preload.mjs): a fresh temporary home (so the fixed D5 ledger resolves there), no network (fetch,
// sockets and DNS refused and recorded), node grandchildren refused unless sandboxed too, and a SIMULATED clock that
// the caller must choose (no test depends on today's date). Optionally the live adapter is loaded as a deliberately
// uncleared or cleared fixture (kan143-clearance-loader.mjs). Test-only; the shipping guard knows nothing of it.
//
// Each result reports what the sandbox saw: network attempts, unsandboxed spawns, whether the sandboxed D5 ledger was
// written, and whether the owner's REAL ledger path (read-only existence check in this, unsandboxed, process) changed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { d5LedgerPath } from '../eval/kan143/harness.mjs';

export const PRELOAD = fileURLToPath(new URL('./kan143-sandbox-preload.mjs', import.meta.url));
export const RUN_MJS = fileURLToPath(new URL('../eval/kan143/run.mjs', import.meta.url));
export const url = rel => new URL(rel, import.meta.url).href; // absolute file URL, for scripts run with -e
export const D5_IN_WINDOW = '2026-12-31T16:10:00.000Z';
export const BEFORE_D5 = '2026-12-28T12:00:00.000Z';
export const AFTER_D5 = '2027-01-01T16:10:00.000Z';

const lexists = p => { try { fs.lstatSync(p); return true; } catch { return false; } };
// The owner's real ledger location, as this unsandboxed process sees it. Only its existence is ever checked.
export const realLedgerPath = () => d5LedgerPath();

export function sandbox({ now, clearance, home } = {}) {
  if (!now || !Number.isFinite(Date.parse(now))) throw new Error('kan143 sandbox: a simulated clock (now) is required');
  if (clearance !== undefined && !['uncleared', 'cleared'].includes(clearance)) throw new Error(`kan143 sandbox: bad clearance ${clearance}`);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kan143-sandbox-'));
  const h = fs.realpathSync(home ?? fs.mkdtempSync(path.join(root, 'home-')));
  const log = path.join(root, 'sandbox.log.jsonl');
  fs.writeFileSync(log, '');
  const env = {
    TMPDIR: os.tmpdir(), TMP: os.tmpdir(), TEMP: os.tmpdir(),
    HOME: h, USERPROFILE: h, QBTEST_HOME: h, QBTEST_LOG: log, QBTEST_NOW: new Date(now).toISOString(),
    NODE_OPTIONS: `--import=${pathToFileURL(PRELOAD).href}`,
    ...(clearance ? { QBTEST_CLEARANCE: clearance } : {}),
  };
  return { root, home: h, log, env };
}

export function readLog(log) {
  return fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
}

function report(sb, code, stdout, stderr, realBefore) {
  const events = readLog(sb.log);
  return {
    code, stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), home: sb.home, events,
    network: events.filter(e => e.type === 'network'),
    unsandboxed: events.filter(e => e.type === 'unsandboxed_spawn'),
    sandboxLedger: d5LedgerPath({ home: sb.home }),
    sandboxLedgerWritten: lexists(d5LedgerPath({ home: sb.home })),
    realLedgerChanged: lexists(realLedgerPath()) !== realBefore,
  };
}

// The caller's env is applied FIRST; the sandbox variables are applied last and cannot be dropped or overridden.
const childEnv = (env, sb) => ({ PATH: process.env.PATH, ...env, ...sb.env });

export function runSandboxed(args, { env = {}, now, clearance, home, timeout = 240000 } = {}) {
  const sb = sandbox({ now, clearance, home });
  const realBefore = lexists(realLedgerPath());
  const r = spawnSync(process.execPath, args, { env: childEnv(env, sb), encoding: 'utf8', timeout, maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw r.error;
  return report(sb, r.status, r.stdout, r.stderr, realBefore);
}

export function spawnSandboxed(args, { env = {}, now, clearance, home, timeout = 240000 } = {}) {
  const sb = sandbox({ now, clearance, home });
  const realBefore = lexists(realLedgerPath());
  return new Promise((resolve, reject) => {
    const c = spawn(process.execPath, args, { env: childEnv(env, sb), stdio: ['ignore', 'pipe', 'pipe'], timeout });
    let out = ''; let err = '';
    c.stdout.on('data', d => { out += d; }); c.stderr.on('data', d => { err += d; });
    c.on('error', reject);
    c.on('close', code => resolve(report(sb, code, out, err, realBefore)));
  });
}
