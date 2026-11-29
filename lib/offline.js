/**
 * lib/offline.js — offline mode: an IN-PROCESS accident guard between offline work (unit tests, agents checking code)
 * and the owner's real Docker, real Claude login and live network calls. Defense in depth, NOT an OS boundary.
 * Incident: docs/review/incidents/2026-11-28-live-auth-call.md; senior review KAN-44 10908.
 *
 * The OS boundary is scripts/test-offline.sh (`npm run test:offline`): the unit suite in a sandbox with egress denied,
 * a fresh HOME, no Docker socket and the real home unreadable. What follows only catches mistakes inside a Node
 * process; a deliberate bypass (a wrapper that execs the real binary, a native addon, editing this file) is not
 * prevented here, only by that sandbox.
 *
 * Offline is: QB_OFFLINE=1; or, inside a test runner (NODE_TEST_CONTEXT, set by `node --test` in every test file
 * process) or the sandboxed runner (QB_TEST_SANDBOX=1), a MISSING QB_OFFLINE. Only an explicit QB_OFFLINE=0 turns it
 * off there (the integration and daemon suites declare it; the guard tests use it to exercise the non-offline path).
 *
 * In offline mode, each refusal throws (or returns) code OFFLINE_LIVE_CALL_BLOCKED before anything starts:
 *   - spawns: `docker` / `claude` (by name, or a path resolving to one) unless the exact path is a REGISTERED fake
 *     (test/helpers/fake-registry.js: realpath + SHA-256 of the content); the configured Docker binary
 *     (QB_DOCKER_BIN) under the same rule whatever its name; shell (`sh -c "docker …"`, or the `shell` option) and wrapper
 *     (`env docker …`) command lines that name one;
 *   - network: anything but loopback; on loopback, a live local service port (Ollama's 11434) unless registered as a
 *     test server; any Docker unix socket;
 *   - QB's own Ollama, model-release, doctor and telemetry requests (assertUrlAllowed), before fetch is called.
 * test/helpers/preload-offline.js applies the spawn and network rules to every child_process entry point,
 * globalThis.fetch and net.Socket#connect (which carries http(s), tls and fetch connections), and carries offline
 * mode into child processes even when they are given a clean environment.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const OFFLINE_CODE = 'OFFLINE_LIVE_CALL_BLOCKED';
const LIVE_BINARIES = new Set(['docker', 'claude', 'com.docker.cli']);
const LIVE_LOCAL_PORTS = new Set([11434]);           // a live Ollama on this machine
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'fish', 'csh', 'tcsh']);
const WRAPPERS = new Set(['env', 'xargs', 'nohup', 'sudo', 'doas', 'nice', 'timeout', 'time', 'command', 'exec', 'stdbuf',
  'script', 'arch', 'caffeinate', 'unbuffer', 'setsid', 'chroot', 'runuser', 'su', 'flock', 'ionice', 'taskset']);
const NETWORK_FETCH = Symbol.for('qb.offline.networkFetch');
const NATIVE_FETCH = globalThis.fetch;

function offlineIn(env) {
  if (!env) return false;
  if (env.QB_OFFLINE === '1') return true;
  if (env.QB_OFFLINE === '0') return false;
  return env.QB_TEST_SANDBOX === '1' || Boolean(env.NODE_TEST_CONTEXT);
}
/** Offline if `env` or this process says so (a caller-supplied env cannot switch the process out of offline mode). */
const isOffline = (env = process.env) => offlineIn(env) || (env !== process.env && offlineIn(process.env));

function real(p) { try { return fs.realpathSync(p); } catch { return null; } }
const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

/** Entries of the registry named by QB_FAKE_REGISTRY (JSON lines), or []. */
function registry() {
  const f = process.env.QB_FAKE_REGISTRY;
  if (!f) return [];
  try {
    return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
}

/** True only for an absolute path whose realpath AND current content hash were registered by a test. */
function isRegisteredFake(cmd) {
  if (typeof cmd !== 'string' || !path.isAbsolute(cmd)) return false;
  const r = real(cmd);
  if (!r) return false;
  const entries = registry().filter((e) => e.kind === 'bin' && e.path === r);
  if (!entries.length) return false;
  let h;
  try { h = sha256(r); } catch { return false; }
  return entries.some((e) => e.sha256 === h);
}

const registeredServerPorts = () => registry().filter((e) => e.kind === 'server').map((e) => Number(e.port));

/** Does `cmd` name (or resolve to) docker or claude? */
function isLiveBinary(cmd) {
  if (typeof cmd !== 'string') return false;
  if (LIVE_BINARIES.has(path.basename(cmd))) return true;
  const r = path.isAbsolute(cmd) ? real(cmd) : null;
  return Boolean(r && LIVE_BINARIES.has(path.basename(r)));
}

function blockedError(what) {
  return Object.assign(new Error(`${OFFLINE_CODE}: ${what} refused in offline mode: offline runs cannot reach a real Docker, the `
    + 'QB login or a live network service (docs/review/incidents/2026-11-28-live-auth-call.md, KAN-44 10908)'), { code: OFFLINE_CODE });
}

/** Throws OFFLINE_LIVE_CALL_BLOCKED when offline and `cmd` is docker/claude (or `alwaysGuard`) and not a registered fake. */
function assertSpawnAllowed(cmd, { alwaysGuard = false, env = process.env } = {}) {
  if (!isOffline(env)) return;
  if ((alwaysGuard || isLiveBinary(cmd)) && !isRegisteredFake(cmd)) throw blockedError(`starting ${JSON.stringify(String(cmd))}`);
}

/** Shell words that are commands we refuse: any word whose basename is docker/claude, unless it is a registered fake. */
function assertScriptAllowed(script) {
  for (const w of String(script).split(/[\s;&|()<>`'"{}=]+/).filter(Boolean)) {
    const word = w.replace(/^\$\(?/, '');
    if (LIVE_BINARIES.has(path.basename(word)) && !isRegisteredFake(word)) {
      throw blockedError(`a shell command naming ${JSON.stringify(path.basename(word))}`);
    }
  }
}

/**
 * The spawn rule for a full command (child_process level): the binary itself, a shell's -c script (or a `shell` option
 * command line), and the command words given to a wrapper such as `env` or `nohup`. Not seen: a script FILE that a
 * shell runs, a variable expanded at run time (the offline PATH shims answer a bare name), anything a native binary
 * does by itself. Those are left to the OS sandbox.
 */
function assertCommandAllowed(file, args = [], { shell = false } = {}) {
  if (!isOffline()) return;
  const argv = Array.isArray(args) ? args.map(String) : [];
  if (shell) { assertScriptAllowed([file, ...argv].join(' ')); return; }
  const base = path.basename(String(file));
  if (SHELLS.has(base)) {
    const i = argv.findIndex((a) => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(a));
    if (i >= 0 && argv[i + 1] !== undefined) assertScriptAllowed(argv[i + 1]);
  } else if (WRAPPERS.has(base)) {
    for (const a of argv) {
      if (a.startsWith('-') || a.includes('=')) continue;
      if (isLiveBinary(a) && !isRegisteredFake(a)) throw blockedError(`${base} wrapping ${JSON.stringify(a)}`);
    }
  }
  assertSpawnAllowed(String(file));
}

const isLoopbackHost = (h) => {
  const x = String(h || '').replace(/^\[|\]$/g, '').toLowerCase();
  return x === 'localhost' || x === '::1' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(x) || /^::ffff:127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(x);
};
const isDockerSocket = (p) => /docker/i.test(path.basename(String(p))) || /\/\.docker\/|com\.docker/.test(String(p));

/** Network rule: { host, port } or { path } (a unix socket). Throws OFFLINE_LIVE_CALL_BLOCKED when refused. */
function assertNetworkAllowed({ host, port, path: socketPath } = {}, what = 'a network connection') {
  if (!isOffline()) return;
  if (socketPath !== undefined && socketPath !== null && socketPath !== '') {
    if (isDockerSocket(socketPath)) throw blockedError(`${what} to the Docker socket ${JSON.stringify(String(socketPath))}`);
    return;
  }
  const h = host === undefined || host === null || host === '' ? 'localhost' : host;
  if (!isLoopbackHost(h)) throw blockedError(`${what} to ${JSON.stringify(String(h))} (not loopback)`);
  const n = Number(port);
  if (LIVE_LOCAL_PORTS.has(n) && !registeredServerPorts().includes(n)) throw blockedError(`${what} to the live local service port ${n}`);
}

/** Network rule for a URL. */
function assertUrlAllowed(url, what = 'a request') {
  if (!isOffline()) return;
  let u;
  try { u = new URL(String(url)); } catch { throw blockedError(`${what} to an unparsable URL`); }
  if (u.protocol === 'unix:') { assertNetworkAllowed({ path: u.pathname }, what); return; }
  assertNetworkAllowed({ host: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80) }, what);
}

/** Is `f` a network-capable fetch (the real one, or one marked so), as opposed to a test's stub? */
const isNetworkFetch = (f) => typeof f === 'function' && (f === NATIVE_FETCH || f[NETWORK_FETCH] === true);

/**
 * For QB's own outbound requests (Ollama, model release, doctor, telemetry): refuse a destination the network rule
 * refuses, before `fetchImpl` is called. A test's stand-in fetch (not network-capable) is never refused.
 */
function assertFetchAllowed(url, fetchImpl = globalThis.fetch, what = 'a request') {
  if (!isOffline() || !isNetworkFetch(fetchImpl)) return;
  assertUrlAllowed(url, what);
}

module.exports = {
  OFFLINE_CODE, NETWORK_FETCH, LIVE_BINARIES, isOffline, isRegisteredFake, isLiveBinary, assertSpawnAllowed, assertCommandAllowed,
  assertScriptAllowed, assertNetworkAllowed, assertUrlAllowed, assertFetchAllowed, isNetworkFetch, isLoopbackHost, blockedError,
};
