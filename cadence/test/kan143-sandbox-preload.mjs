// KAN-143 senior 11457: the sandbox every KAN-143 test subprocess runs in (loaded with `node --import`, carried to node
// grandchildren through NODE_OPTIONS). TEST-ONLY: it lives under cadence/test and nothing in the Worker, the harness,
// the live adapter or the CLI reads it or its variables. The shipping guard has no test override; this changes the
// process around it instead:
//   1. home: os.userInfo().homedir and os.homedir() are a temporary directory (QBTEST_HOME, required, must be under the
//      OS temp directory), so the fixed D5 ledger path (harness d5LedgerPath) resolves inside it. The owner's real
//      ledger cannot be created from a sandboxed process, even inside the D5 window and even with clearance set.
//   2. offline: globalThis.fetch, net.Socket#connect (every http, https, tls and fetch-over-net connection) and DNS
//      lookups throw before anything leaves the process (loopback only is allowed, for a test's own mock server); each attempt is recorded in QBTEST_LOG (URL or host only,
//      never headers or bodies, so a key is never written).
//   3. children: a node child (or a shell command line) started WITHOUT this sandbox is refused and recorded as
//      `unsandboxed_spawn`; other programs (e.g. git) run normally.
//   4. time (optional): QBTEST_NOW fixes the clock (Date and Date.now advance from it), so no test depends on the date.
//   5. clearance (optional): QBTEST_CLEARANCE=uncleared|cleared loads live-provider.mjs as a deliberately uncleared or
//      cleared fixture (kan143-clearance-loader.mjs), independent of the shipping constant.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import dns from 'node:dns';
import cp from 'node:child_process';
import { syncBuiltinESMExports, register } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isMainThread } from 'node:worker_threads';

const SELF = fileURLToPath(import.meta.url);
const die = m => { process.stderr.write(`kan143 sandbox: ${m}\n`); process.exit(97); };

const HOME = process.env.QBTEST_HOME;
const LOG = process.env.QBTEST_LOG;
if (!HOME || !path.isAbsolute(HOME) || !fs.existsSync(HOME)) die('QBTEST_HOME must be an existing absolute temporary directory');
if (!LOG || !path.isAbsolute(LOG)) die('QBTEST_LOG must be an absolute path');
const TMP = fs.realpathSync(os.tmpdir());
const home = fs.realpathSync(HOME);
if (!home.startsWith(TMP + path.sep)) die(`QBTEST_HOME ${home} is not under the OS temp directory ${TMP}`);
const log = ev => fs.appendFileSync(LOG, JSON.stringify({ pid: process.pid, ...ev }) + '\n');

// ── 1. home ──────────────────────────────────────────────────────────────────────────────────────────────────────
const realUserInfo = os.userInfo;
os.userInfo = (...a) => ({ ...realUserInfo(...a), homedir: home });
os.homedir = () => home;
process.env.HOME = home;
process.env.USERPROFILE = home;

// ── 2. offline ───────────────────────────────────────────────────────────────────────────────────────────────────
const refuse = (kind, target) => {
  log({ type: 'network', kind, target: String(target).slice(0, 200) });
  const e = new Error(`kan143 sandbox: network refused (${kind} ${String(target).slice(0, 80)})`);
  e.code = 'QBTEST_OFFLINE';
  return e;
};
// Loopback only (a test's own in-process mock server), as in the repo's root preload-offline.js; nothing else.
const LOOPBACK = h => h === undefined || h === null || h === '' || h === 'localhost' || /^127\.\d+\.\d+\.\d+$/.test(h) || h === '::1' || h === '::ffff:127.0.0.1';
const realConnect = net.Socket.prototype.connect;
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const u = String(input?.url ?? input);
  let host = null; try { host = new URL(u).hostname.replace(/^\[|\]$/g, ''); } catch {}
  if (host && LOOPBACK(host) && /^https?:/.test(u)) return realFetch(input, init);
  throw refuse('fetch', u);
};
net.Socket.prototype.connect = function (...a) {
  const o = Array.isArray(a[0]) ? (a[0][0] || {}) : a[0] && typeof a[0] === 'object' ? a[0] : { port: a[0], host: typeof a[1] === 'string' ? a[1] : undefined };
  if (o.path) throw refuse('socket', o.path); // no IPC sockets (e.g. a Docker socket)
  if (!LOOPBACK(o.host)) throw refuse('socket', `${o.host}:${o.port}`);
  return realConnect.apply(this, a);
};
for (const fn of ['lookup', 'resolve', 'resolve4', 'resolve6', 'resolveAny']) {
  const orig = dns[fn]; const origP = dns.promises?.[fn];
  dns[fn] = function (host, ...rest) {
    if (fn === 'lookup' && LOOPBACK(host)) return orig.call(this, host, ...rest);
    const cb = rest.at(-1); const e = refuse('dns', host); if (typeof cb === 'function') process.nextTick(cb, e); else throw e;
  };
  if (origP) dns.promises[fn] = async function (host, ...rest) { if (fn === 'lookup' && LOOPBACK(host)) return origP.call(this, host, ...rest); throw refuse('dns', host); };
}
delete globalThis.WebSocket;

// ── 3. children ──────────────────────────────────────────────────────────────────────────────────────────────────
const IMPORT = `--import=${pathToFileURL(SELF).href}`;
if (!String(process.env.NODE_OPTIONS || '').includes(SELF)) process.env.NODE_OPTIONS = [process.env.NODE_OPTIONS, IMPORT].filter(Boolean).join(' ');
const sandboxed = env => { const e = env || process.env; return String(e.NODE_OPTIONS || '').includes(SELF) && !!e.QBTEST_HOME && !!e.QBTEST_LOG; };
// a child that loads this preload itself (`--import <this file>`) is sandboxed or exits 97 before running anything
const selfLoading = args => args.some(x => String(x).includes(SELF) || String(x).includes(pathToFileURL(SELF).href));
const isNode = f => f === process.execPath || /(^|[\\/])node(\.exe)?$/.test(String(f));
const optsOf = rest => rest.find(x => x && typeof x === 'object' && !Array.isArray(x)) || null;
const argsOf = rest => (Array.isArray(rest[0]) ? rest[0] : []);
function check(kind, file, rest) {
  const opts = optsOf(rest);
  const shell = kind === 'shell' || !!opts?.shell;
  if (shell || ((isNode(file) || kind === 'fork') && !sandboxed(opts?.env) && !selfLoading(argsOf(rest)))) {
    log({ type: 'unsandboxed_spawn', kind, file: String(file), args: argsOf(rest).map(String).slice(0, 6) });
    const e = new Error(`kan143 sandbox: refused to start ${kind === 'shell' ? 'a shell command' : file} outside the sandbox (temporary home, offline, simulated clock)`);
    e.code = 'QBTEST_UNSANDBOXED';
    throw e;
  }
}
for (const name of ['spawn', 'spawnSync', 'execFile', 'execFileSync']) {
  const orig = cp[name];
  cp[name] = function (file, ...rest) { check(name, file, rest); return orig.call(this, file, ...rest); };
}
const origFork = cp.fork;
cp.fork = function (mod, ...rest) { check('fork', mod, rest); return origFork.call(this, mod, ...rest); };
for (const name of ['exec', 'execSync']) cp[name] = function (cmd) { check('shell', cmd, []); };
syncBuiltinESMExports();

// ── 4. time ──────────────────────────────────────────────────────────────────────────────────────────────────────
if (process.env.QBTEST_NOW) {
  const base = Date.parse(process.env.QBTEST_NOW);
  if (!Number.isFinite(base)) die('QBTEST_NOW is not a valid time');
  const RealDate = Date; const t0 = performance.now();
  const now = () => Math.floor(base + (performance.now() - t0));
  class SimDate extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(now()); }
    static now() { return now(); }
  }
  globalThis.Date = SimDate;
}

// ── 5. clearance fixture ─────────────────────────────────────────────────────────────────────────────────────────
if (process.env.QBTEST_CLEARANCE && isMainThread) register('./kan143-clearance-loader.mjs', import.meta.url, { data: { clearance: process.env.QBTEST_CLEARANCE } });
