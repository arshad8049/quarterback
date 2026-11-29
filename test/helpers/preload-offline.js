/**
 * preload-offline.js — `node --require` hook loaded by `npm test`, `npm run test:ci` and `npm run test:offline`
 * (package.json, scripts/test-offline.sh) for the WHOLE unit run. Incident docs/review/incidents/2026-11-28-live-auth-call.md;
 * senior review KAN-44 10908.
 *
 * In-process defense in depth (the OS boundary is scripts/test-offline.sh). Loaded once per process, it:
 *   1. sets QB_OFFLINE=1, creates the fake registry (QB_FAKE_REGISTRY, test/helpers/fake-registry.js) and a directory
 *      of offline shims (QB_OFFLINE_SHIMS: `docker`, `claude`, `com.docker.cli`, each refusing with exit 126) put
 *      FIRST on PATH, so a bare name a shell expands at run time lands on a refusal, not on a real install;
 *   2. puts itself into NODE_OPTIONS, so every node child loads it too;
 *   3. wraps every child_process entry point (spawn, spawnSync, exec, execSync, execFile, execFileSync, fork):
 *      lib/offline.js assertCommandAllowed refuses docker/claude (and shell/wrapper command lines naming them) unless
 *      registered, before anything starts; a child given its own environment (even `{}`) gets QB_OFFLINE=1, this
 *      preload in NODE_OPTIONS, the registry and the shims back, unless that environment says QB_OFFLINE=0 explicitly;
 *   4. wraps globalThis.fetch and net.Socket#connect (the path every http, https, tls and fetch connection takes):
 *      loopback only, never a live local service port (Ollama 11434) unless registered, never a Docker socket.
 * Not covered here (left to the OS sandbox): UDP and DNS, native addons, a process that is not node and does not
 * go through a shell command line this preload sees, and any deliberate bypass.
 *
 * test/unit/offline-credential-guard.test.js (v) and offline-credential-guard-v2.test.js fail if this stops working.
 */
const KEY = Symbol.for('qb.offline.preload');
if (!globalThis[KEY]) {
  globalThis[KEY] = true;
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const OFF = require('../../lib/offline');
  const { ensureRegistry } = require('./fake-registry');

  process.env.QB_OFFLINE = '1';
  const hadRegistry = Boolean(process.env.QB_FAKE_REGISTRY && fs.existsSync(process.env.QB_FAKE_REGISTRY));
  const registryFile = ensureRegistry();
  const created = hadRegistry ? [] : [path.dirname(registryFile)];

  // ── 1. shims first on PATH ──────────────────────────────────────────────────
  let shims = process.env.QB_OFFLINE_SHIMS;
  if (!shims || !fs.existsSync(shims)) {
    shims = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-offline-shims-'));
    for (const name of OFF.LIVE_BINARIES) {
      // single-quoted, nothing expanded: the shim never runs anything (a command substitution here would find itself)
      fs.writeFileSync(path.join(shims, name), `#!/bin/sh\necho '${OFF.OFFLINE_CODE}: ${name} refused in offline mode (QB_OFFLINE=1): this is the offline shim, not ${name}' >&2\nexit 126\n`, { mode: 0o755 });
    }
    process.env.QB_OFFLINE_SHIMS = shims;
    created.push(shims);
  }
  // the process that created them (the test runner) removes them when it exits; its children only reuse them
  if (created.length) process.on('exit', () => { for (const d of created) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* best effort */ } } });
  const withShims = (p) => (String(p || '').split(path.delimiter)[0] === shims ? p : [shims, p || '/usr/bin:/bin'].join(path.delimiter));
  process.env.PATH = withShims(process.env.PATH);

  // ── 2. NODE_OPTIONS carries this preload ───────────────────────────────────
  const SELF = __filename;
  const req = `--require ${/\s/.test(SELF) ? JSON.stringify(SELF) : SELF}`;
  const withPreload = (o) => (String(o || '').includes(SELF) ? o : [o, req].filter(Boolean).join(' '));
  process.env.NODE_OPTIONS = withPreload(process.env.NODE_OPTIONS);

  /** The environment a child gets: offline carried over unless it explicitly says QB_OFFLINE=0. */
  function childEnv(env) {
    if (!env || typeof env !== 'object') return env;
    // the explicit, test-only opt-out: honoured for that child, and this preload is not carried into it
    if (env.QB_OFFLINE === '0') return { ...env, NODE_OPTIONS: String(env.NODE_OPTIONS || '').split(req).join('').trim() };
    return { ...env, QB_OFFLINE: '1', NODE_OPTIONS: withPreload(env.NODE_OPTIONS), QB_FAKE_REGISTRY: env.QB_FAKE_REGISTRY || process.env.QB_FAKE_REGISTRY,
      QB_OFFLINE_SHIMS: shims, PATH: withShims(env.PATH) };
  }

  // ── 3. child_process ───────────────────────────────────────────────────────
  const cp = require('child_process');
  // (file, args?, options?, cb?) → { args, options, index of options }
  function parse(rest) {
    let i = 0; let args = [];
    if (Array.isArray(rest[0])) { args = rest[0]; i = 1; }
    const oi = rest[i] && typeof rest[i] === 'object' ? i : -1;
    return { args, options: oi >= 0 ? rest[oi] : null, oi, ai: i === 1 ? 0 : -1 };
  }
  function fixEnv(rest, p) {
    if (p.options && p.options.env) { rest[p.oi] = { ...p.options, env: childEnv(p.options.env) }; }
    return rest;
  }
  const wrapFile = (orig) => function guardedFile(file, ...rest) {
    const p = parse(rest);
    OFF.assertCommandAllowed(file, p.args, { shell: Boolean(p.options && p.options.shell) });
    return orig.call(this, file, ...fixEnv(rest, p));
  };
  const wrapCommand = (orig) => function guardedCommand(command, ...rest) {
    OFF.assertCommandAllowed(command, [], { shell: true });
    const oi = rest[0] && typeof rest[0] === 'object' ? 0 : -1;
    if (oi === 0 && rest[0].env) rest[0] = { ...rest[0], env: childEnv(rest[0].env) };
    return orig.call(this, command, ...rest);
  };
  const wrapFork = (orig) => function guardedFork(modulePath, ...rest) {
    const p = parse(rest);
    OFF.assertCommandAllowed(process.execPath, []);
    return orig.call(this, modulePath, ...fixEnv(rest, p));
  };
  for (const k of ['spawn', 'spawnSync', 'execFile', 'execFileSync']) cp[k] = wrapFile(cp[k]);
  for (const k of ['exec', 'execSync']) cp[k] = wrapCommand(cp[k]);
  cp.fork = wrapFork(cp.fork);

  // ── 4. network ─────────────────────────────────────────────────────────────
  const nativeFetch = globalThis.fetch;
  if (typeof nativeFetch === 'function') {
    const guardedFetch = function fetch(input, init) {
      const url = typeof input === 'string' || input instanceof URL ? input : input && input.url;
      try { OFF.assertUrlAllowed(url, 'fetch'); } catch (e) { return Promise.reject(e); }
      return nativeFetch(input, init);
    };
    guardedFetch[OFF.NETWORK_FETCH] = true;
    globalThis.fetch = guardedFetch;
  }
  const net = require('net');
  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function guardedConnect(...args) {
    let a = args;
    if (Array.isArray(a[0])) a = a[0];                       // node's internal normalized form [options, cb]
    const o = a[0];
    if (o && typeof o === 'object') OFF.assertNetworkAllowed({ host: o.host, port: o.port, path: o.path }, 'a socket connection');
    else if (typeof o === 'string' && !/^\d+$/.test(o)) OFF.assertNetworkAllowed({ path: o }, 'a socket connection');
    else OFF.assertNetworkAllowed({ host: typeof a[1] === 'string' ? a[1] : 'localhost', port: o }, 'a socket connection');
    return connect.apply(this, args);
  };
}
