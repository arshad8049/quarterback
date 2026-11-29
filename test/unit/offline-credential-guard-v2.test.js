/**
 * Offline credential guard v2: KAN-44 10908 (senior review of the 2026-11-28 incident fix,
 * docs/review/incidents/2026-11-28-live-auth-call.md).
 *
 * Findings covered, as defense in depth INSIDE the test process (the OS boundary is scripts/test-offline.sh):
 *   F1  a fake is an explicitly registered exact path + content hash, not "any file under the temp dir or test/";
 *   F2  child_process (spawn*, exec*, execFile*, fork), shell and node wrappers and clean-env children stay offline;
 *   F3  an injected refresh does not skip the volume / credential-copy guard; every stored-volume path asserts;
 *   F4  the live-credential permission is a capability only qb.js (as the main program) can mint, passed down;
 *   F5  network: only loopback test servers; Ollama's live port, telemetry and external hosts are refused;
 *   C   benchmark entry points refuse Mode S before reading any .env (no silent fall back to a billed API key);
 *   A   the sandboxed runner exists, prints its enforced profile and fails closed.
 *
 * Canaries, all dummies: recording stand-ins for docker/claude (test/helpers/recording-fakes.js; the PATH ones are
 * never registered, so ANY invocation of them is a live call that slipped through), a loopback HTTP canary that
 * records every hit, and a unix-socket canary named docker.sock in a temp directory (it stands in for the Docker
 * socket; the real one is never contacted). External-host attempts use reserved names and addresses only
 * (*.invalid, TEST-NET-3 203.0.113.0/24), which no service answers.
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');
const { spawn, spawnSync } = require('child_process');
const { makeFakes } = require('../helpers/recording-fakes');
const { freshRegistry, registerFake } = require('../helpers/fake-registry');

const ROOT = path.join(__dirname, '..', '..');
const J = (p) => JSON.stringify(p);
const AUTH = path.join(ROOT, 'lib', 'sandbox', 'auth.js');
const DOCKER = path.join(ROOT, 'lib', 'sandbox', 'docker.js');
const PROC = path.join(ROOT, 'lib', 'proc.js');
const CREDCHECK = path.join(ROOT, 'lib', 'sandbox', 'credential-check.js');
const OFFLINE_LIB = path.join(ROOT, 'lib', 'offline.js');
const BUDGET = path.join(ROOT, 'lib', 'budget.js');
const TELEMETRY = path.join(ROOT, 'lib', 'telemetry.js');
const DOCTOR = path.join(ROOT, 'lib', 'doctor.js');
const MODEL_RELEASE = path.join(ROOT, 'lib', 'model-release.js');
const QB = path.join(ROOT, 'qb.js');
const PRELOAD_OFFLINE = path.join(ROOT, 'test', 'helpers', 'preload-offline.js');
const PRELOAD_OLLAMA = path.join(ROOT, 'test', 'helpers', 'preload-ollama.js');
const PRELOAD_DOTENV = path.join(ROOT, 'test', 'helpers', 'preload-dotenv-spy.js');
const GATE_FAKE = path.join(ROOT, 'test', 'helpers', 'fake-docker-gate.js');
const RUNNER = path.join(ROOT, 'scripts', 'test-offline.sh');
const BLOCKED = 'OFFLINE_LIVE_CALL_BLOCKED';
const NOT_ALLOWED = 'LIVE_CREDENTIALS_NOT_ALLOWED';
const BENCH_MSG = /Mode S \(subscription\) is not permitted for benchmark runs; set a Mode K variable only if you intend a billed API run, KAN-44 10908/;

const CODE_OF = `
  const codeOf = async (fn) => {
    try { const r = await fn(); return r && r.error ? (r.error.code || 'spawn-error') : 'ran'; }
    catch (e) { return e.code || (e.cause && e.cause.code) || e.name || e.message; }
  };`;

function parseLast(stdout) { try { return JSON.parse((stdout || '').trim().split('\n').pop()); } catch { return null; } }

/** Run `code` in a child `node -e` (sync). Last stdout line is parsed as JSON. */
function child(code, env, preloads = []) {
  const r = spawnSync(process.execPath, [...preloads.flatMap((p) => ['--require', p]), '-e', code], { env, encoding: 'utf8', timeout: 60_000 });
  return { out: parseLast(r.stdout), status: r.status, raw: `status ${r.status}\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}` };
}

/** Same, but asynchronous, so servers in THIS process (the canaries) can answer while the child runs. */
function childAsync(code, env, preloads = []) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [...preloads.flatMap((p) => ['--require', p]), '-e', code], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = ''; let stderr = '';
    c.stdout.on('data', (d) => { stdout += d; });
    c.stderr.on('data', (d) => { stderr += d; });
    const t = setTimeout(() => c.kill('SIGKILL'), 60_000);
    c.on('close', (status) => { clearTimeout(t); resolve({ out: parseLast(stdout), status, raw: `status ${status}\nstdout:\n${stdout}\nstderr:\n${stderr}` }); });
  });
}

const DOCKER_VERSION = `(async () => { const D = require(${J(DOCKER)}); const r = await D.op(['version']); console.log(JSON.stringify({ ok: r.ok, code: r.code || null })); })();`;

describe('F1: explicit fake registration replaces location-based fakes (KAN-44 10908 finding 1)', () => {
  test('an unregistered executable in the OS temp directory is not a fake: QB_DOCKER_BIN is refused offline and never runs', () => {
    const f = makeFakes({ register: false });
    try {
      const { out, raw } = child(DOCKER_VERSION, f.env({ QB_FAKE_REGISTRY: freshRegistry() }), [PRELOAD_OFFLINE]);
      assert.deepEqual(out, { ok: false, code: BLOCKED }, raw);
      assert.deepEqual(f.binCalls(), [], 'the unregistered stand-in ran');
    } finally { f.cleanup(); }
  });

  test('an unregistered file under test/ is not a fake either', () => {
    const f = makeFakes({ register: false });
    const state = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-v2-gate-'));
    try {
      const { out, raw } = child(DOCKER_VERSION, f.env({ QB_FAKE_REGISTRY: freshRegistry(), QB_DOCKER_BIN: GATE_FAKE, FAKE_DOCKER_DIR: state }), [PRELOAD_OFFLINE]);
      assert.deepEqual(out, { ok: false, code: BLOCKED }, raw);
      assert.equal(fs.existsSync(path.join(state, 'calls.jsonl')), false, 'the unregistered test/ stand-in ran');
    } finally { f.cleanup(); fs.rmSync(state, { recursive: true, force: true }); }
  });

  test('a registered fake whose content changed after registration is refused (exact path AND content hash)', () => {
    const f = makeFakes({ register: false });
    try {
      const reg = freshRegistry();
      registerFake(f.bin, reg);
      fs.appendFileSync(f.bin, '// changed after registration\n');
      const { out, raw } = child(DOCKER_VERSION, f.env({ QB_FAKE_REGISTRY: reg }), [PRELOAD_OFFLINE]);
      assert.deepEqual(out, { ok: false, code: BLOCKED }, raw);
      assert.deepEqual(f.binCalls(), []);
    } finally { f.cleanup(); }
  });

  test('a registered fake (exact path + hash) runs', () => {
    const f = makeFakes({ register: false });
    try {
      const reg = freshRegistry();
      registerFake(f.bin, reg);
      const { out, raw } = child(DOCKER_VERSION, f.env({ QB_FAKE_REGISTRY: reg }), [PRELOAD_OFFLINE]);
      assert.equal(out && out.code, null, raw);
      assert.deepEqual(f.binCalls(), [['version']]);
    } finally { f.cleanup(); }
  });
});

describe('F2: direct child_process routes, wrappers and clean-env children stay offline (finding 2)', () => {
  const SYNC = `const sync = (fn) => { try { const r = fn(); return r && r.error ? (r.error.code || 'spawn-error') : 'ran'; } catch (e) { return e.code || e.message; } };`;

  test('every child_process entry point refuses docker/claude before spawning (spawn, spawnSync, exec, execSync, execFile, execFileSync)', () => {
    const f = makeFakes();
    try {
      const code = `
        const cp = require('child_process'); ${SYNC}
        const res = {};
        res.spawnSync = sync(() => cp.spawnSync('docker', ['volume', 'inspect', 'qb-claude-auth']));
        res.spawn = sync(() => { const c = cp.spawn('docker', ['version']); c.on('error', () => {}); });
        res.execSync = sync(() => cp.execSync('docker version', { stdio: 'pipe' }));
        res.exec = sync(() => { cp.exec('claude -p hi', () => {}); });
        res.execFile = sync(() => { cp.execFile('docker', ['ps'], () => {}); });
        res.execFileSync = sync(() => cp.execFileSync('claude', ['-p', 'x'], { stdio: 'pipe' }));
        setTimeout(() => console.log(JSON.stringify(res)), 300);`;
      const { out, raw } = child(code, f.env(), [PRELOAD_OFFLINE]);
      assert.ok(out, raw);
      for (const [k, v] of Object.entries(out)) assert.equal(v, BLOCKED, `${k}\n${raw}`);
      assert.deepEqual(f.pathCalls(), [], 'a docker/claude stand-in on PATH ran');
    } finally { f.cleanup(); }
  });

  test('shell wrappers are refused (sh -c docker ..., shell:true, env docker, an absolute path), and indirection a string check cannot see lands on the offline shim', () => {
    const f = makeFakes();
    try {
      const code = `
        const cp = require('child_process'); ${SYNC}
        const res = {};
        res.shC = sync(() => cp.spawnSync('sh', ['-c', 'docker volume inspect qb-claude-auth']));
        res.shEc = sync(() => cp.spawnSync('/bin/sh', ['-ec', 'claude -p "Reply with exactly OK." --max-turns 1']));
        res.shellTrue = sync(() => cp.spawnSync('docker volume ls', { shell: true }));
        res.envWrapper = sync(() => cp.execFileSync('env', ['docker', 'ps'], { stdio: 'pipe' }));
        res.absolute = sync(() => cp.spawnSync('sh', ['-c', ${J(path.join('FAKEDIR', 'docker'))}.replace('FAKEDIR', process.env.FAKES_DIR) + ' version']));
        const ind = cp.spawnSync('sh', ['-c', '"$X" version'], { env: { ...process.env, X: 'docker' }, encoding: 'utf8' });
        res.indirect = { status: ind.status, blocked: /${BLOCKED}/.test(ind.stderr || '') };
        console.log(JSON.stringify(res));`;
      const { out, raw } = child(code, f.env({ FAKES_DIR: f.dir }), [PRELOAD_OFFLINE]);
      assert.ok(out, raw);
      const { indirect, ...direct } = out;
      for (const [k, v] of Object.entries(direct)) assert.equal(v, BLOCKED, `${k}\n${raw}`);
      assert.deepEqual(indirect, { status: 126, blocked: true }, raw);
      assert.deepEqual(f.pathCalls(), [], 'a docker/claude stand-in on PATH ran');
    } finally { f.cleanup(); }
  });

  const INNER = `const cp = require('child_process'); let c; try { cp.spawnSync('docker', ['version']); c = 'ran'; } catch (e) { c = e.code || e.message; }
    process.stdout.write(JSON.stringify({ offline: process.env.QB_OFFLINE || null, code: c }));`;

  test('node wrappers stay offline: a node child, a node child running a shell, and fork()', () => {
    const f = makeFakes();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-v2-fork-'));
    try {
      const forked = path.join(dir, 'forked.js');
      fs.writeFileSync(forked, `${INNER.replace('process.stdout.write(', 'process.send(')}`);
      const code = `
        const cp = require('child_process');
        const res = {};
        const a = cp.spawnSync(process.execPath, ['-e', ${J(INNER)}], { encoding: 'utf8' });
        res.node = JSON.parse(a.stdout || 'null');
        const b = cp.spawnSync(process.execPath, ['-e', "let c; try { require('child_process').execSync('docker version', { stdio: 'pipe' }); c = 'ran'; } catch (e) { c = e.code || 'failed'; } process.stdout.write(JSON.stringify(c));"], { encoding: 'utf8' });
        res.nodeShell = JSON.parse(b.stdout || 'null');
        const k = cp.fork(${J(forked)}, [], { env: { PATH: process.env.PATH }, execArgv: [] });
        k.on('message', (m) => { res.fork = JSON.parse(m); k.kill(); console.log(JSON.stringify(res)); });
        k.on('error', (e) => { res.fork = e.code || e.message; console.log(JSON.stringify(res)); });`;
      const { out, raw } = child(code, f.env(), [PRELOAD_OFFLINE]);
      assert.ok(out, raw);
      assert.deepEqual(out.node, { offline: '1', code: BLOCKED }, raw);
      assert.equal(out.nodeShell, BLOCKED, raw);
      assert.deepEqual(out.fork, { offline: '1', code: BLOCKED }, raw);
      assert.deepEqual(f.pathCalls(), []);
    } finally { f.cleanup(); fs.rmSync(dir, { recursive: true, force: true }); }
  });

  test('a clean-env child (env: {} or only PATH) keeps offline mode: QB_OFFLINE and the guard are carried over', () => {
    const f = makeFakes();
    try {
      const code = `
        const cp = require('child_process');
        const res = {};
        for (const [k, env] of [['empty', {}], ['pathOnly', { PATH: process.env.PATH }]]) {
          const r = cp.spawnSync(process.execPath, ['-e', ${J(INNER)}], { env, encoding: 'utf8' });
          res[k] = JSON.parse(r.stdout || 'null');
        }
        console.log(JSON.stringify(res));`;
      const { out, raw } = child(code, f.env(), [PRELOAD_OFFLINE]);
      assert.deepEqual(out, { empty: { offline: '1', code: BLOCKED }, pathOnly: { offline: '1', code: BLOCKED } }, raw);
      assert.deepEqual(f.pathCalls(), []);
    } finally { f.cleanup(); }
  });

  test('sentinel: inside a test runner (NODE_TEST_CONTEXT) or the sandboxed runner (QB_TEST_SANDBOX=1), a missing QB_OFFLINE means offline; only an explicit QB_OFFLINE=0 is not', () => {
    const f = makeFakes();
    try {
      const code = `const OFF = require(${J(OFFLINE_LIB)}); const proc = require(${J(PROC)});
        let c; try { proc.run('docker', ['version']); c = 'ran'; } catch (e) { c = e.code; }
        console.log(JSON.stringify({ offline: OFF.isOffline(), run: c }));`;
      const cases = [
        [{ NODE_TEST_CONTEXT: 'child-v8', QB_TEST_SANDBOX: '' }, { offline: true, run: BLOCKED }],
        [{ NODE_TEST_CONTEXT: '', QB_TEST_SANDBOX: '1' }, { offline: true, run: BLOCKED }],
        [{ NODE_TEST_CONTEXT: 'child-v8', QB_TEST_SANDBOX: '1', QB_OFFLINE: '0' }, { offline: false }],
      ];
      for (const [extra, want] of cases) {
        const { out, raw } = child(code, f.env(extra));
        if (want.offline) assert.deepEqual(out, want, raw);
        else assert.equal(out && out.offline, false, raw);
      }
      // the explicit QB_OFFLINE=0 case ran the PATH stand-in (bare docker is not refused outside offline mode): by design
      assert.ok(f.pathCalls().every((l) => l === 'docker version'), f.pathCalls().join('\n'));
    } finally { f.cleanup(); }
  });
});

describe('F5: network: loopback test servers only; external hosts, the Docker socket, Ollama and telemetry are refused (finding 5)', () => {
  let canary; let hits = []; let sockServer; let sockHits = 0; let sockDir;
  before(async () => {
    canary = http.createServer((req, res) => { hits.push(req.url); res.end('canary'); });
    await new Promise((r) => canary.listen(0, '127.0.0.1', r));
    sockDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-v2-sock-'));
    sockServer = net.createServer((s) => { sockHits++; s.destroy(); });
    await new Promise((r) => sockServer.listen(path.join(sockDir, 'docker.sock'), r));
  });
  after(() => { canary.closeAllConnections(); canary.close(); sockServer.close(); fs.rmSync(sockDir, { recursive: true, force: true }); });

  test('fetch, http(s).request/get, net.connect and tls.connect: loopback canary allowed; every external host and the docker.sock canary refused before connecting', async () => {
    hits = []; sockHits = 0;
    const f = makeFakes();
    try {
      const code = `(async () => {
        ${CODE_OF}
        const http = require('http'), https = require('https'), net = require('net'), tls = require('tls');
        const T = 1500;
        const req = (mod, o) => new Promise((ok, no) => {
          const r = mod.request(o, (s) => { s.resume(); s.on('end', ok); });
          r.on('error', no); r.setTimeout(T, () => r.destroy(Object.assign(new Error('timeout'), { code: 'TIMEOUT' }))); r.end();
        });
        const sock = (fn) => new Promise((ok, no) => { const s = fn(); s.setTimeout(T, () => s.destroy(Object.assign(new Error('timeout'), { code: 'TIMEOUT' })));
          s.on('connect', () => { s.destroy(); ok(); }); s.on('secureConnect', () => { s.destroy(); ok(); }); s.on('error', no); });
        const res = {};
        res.fetchLoopback = await codeOf(async () => (await fetch(process.env.CANARY + '/fetch')).text());
        res.httpLoopback = await codeOf(() => req(http, process.env.CANARY + '/http'));
        res.fetchInvalid = await codeOf(() => fetch('http://qb-offline-canary.invalid/x', { signal: AbortSignal.timeout(T) }));
        res.fetchTestNet = await codeOf(() => fetch('https://203.0.113.7/x', { signal: AbortSignal.timeout(T) }));
        res.httpExternal = await codeOf(() => req(http, { host: '203.0.113.7', port: 80, path: '/' }));
        res.httpsExternal = await codeOf(() => req(https, 'https://qb-offline-canary.invalid/'));
        res.httpGet = await codeOf(() => new Promise((ok, no) => { const r = http.get('http://203.0.113.7/', (s) => { s.resume(); ok(); }); r.on('error', no); r.setTimeout(T, () => r.destroy(new Error('timeout'))); }));
        res.netConnect = await codeOf(() => sock(() => net.connect({ host: '203.0.113.7', port: 443 })));
        res.tlsConnect = await codeOf(() => sock(() => tls.connect({ host: 'qb-offline-canary.invalid', port: 443 })));
        res.dockerSocketHttp = await codeOf(() => req(http, { socketPath: process.env.CANARY_SOCK, path: '/version' }));
        res.dockerSocketNet = await codeOf(() => sock(() => net.connect(process.env.CANARY_SOCK)));
        res.ollamaPort = await codeOf(() => fetch('http://127.0.0.1:11434/api/tags', { signal: AbortSignal.timeout(T) }));
        console.log(JSON.stringify(res));
      })();`;
      const { out, raw } = await childAsync(code, f.env({ CANARY: `http://127.0.0.1:${canary.address().port}`, CANARY_SOCK: path.join(sockDir, 'docker.sock') }), [PRELOAD_OFFLINE]);
      assert.ok(out, raw);
      const { fetchLoopback, httpLoopback, ...refused } = out;
      assert.deepEqual([fetchLoopback, httpLoopback], ['ran', 'ran'], raw);
      for (const [k, v] of Object.entries(refused)) assert.equal(v, BLOCKED, `${k}\n${raw}`);
      assert.deepEqual(hits.sort(), ['/fetch', '/http'], 'the loopback canary saw exactly the allowed requests');
      assert.equal(sockHits, 0, 'the docker.sock canary was contacted');
    } finally { f.cleanup(); }
  });

  test('QB\'s own Ollama, model-release, doctor and telemetry calls are refused offline before fetch is called (a recording fetch sees only the loopback test server)', async () => {
    const f = makeFakes();
    try {
      const code = `(async () => {
        ${CODE_OF}
        const rec = [];
        const recorder = async (u) => { rec.push(String(u)); throw Object.assign(new Error('recorder: never networked'), { code: 'RECORDER' }); };
        recorder[Symbol.for('qb.offline.networkFetch')] = true;   // stands in for the real, network-capable fetch
        globalThis.fetch = recorder;
        const budget = require(${J(BUDGET)});
        const res = {};
        res.ollamaLocal = await codeOf(() => budget.modelCall('http://127.0.0.1:11434/api/chat', { model: 'dummy', messages: [] }));
        res.ollamaRemote = await codeOf(() => budget.modelCall('http://ollama.invalid:11434/api/chat', { model: 'dummy', messages: [] }));
        res.loopbackTestServer = await codeOf(() => budget.modelCall(process.env.CANARY + '/api/chat', { model: 'dummy', messages: [] }));
        res.telemetry = await require(${J(TELEMETRY)}).sendMetrics({ x: 1 }, { token: 'qbt_dummy_not_a_token' });
        res.doctorTags = await require(${J(DOCTOR)}).defaultDeps().modelTags('http://127.0.0.1:11434');
        const rel = await require(${J(MODEL_RELEASE)}).releaseLocalModel({ url: 'http://127.0.0.1:11434', model: 'dummy', waitMs: 50, pollMs: 10 });
        res.release = rel.status;
        res.rec = rec;
        console.log(JSON.stringify(res));
      })();`;
      const CANARY = 'http://127.0.0.1:47010';
      const { out, raw } = await childAsync(code, f.env({ CANARY }), [PRELOAD_OFFLINE]);
      assert.ok(out, raw);
      assert.equal(out.ollamaLocal, BLOCKED, raw);
      assert.equal(out.ollamaRemote, BLOCKED, raw);
      assert.equal(out.loopbackTestServer, 'RECORDER', `a loopback test server stays reachable\n${raw}`);
      assert.deepEqual(out.telemetry, { sent: false, reason: 'offline_blocked' }, raw);
      assert.equal(out.doctorTags, null, raw);
      assert.equal(out.release, 'failed', raw);
      assert.deepEqual(out.rec, [`${CANARY}/api/chat`], 'fetch was called for a refused destination');
    } finally { f.cleanup(); }
  });
});

const CRED_CALL = (opts) => `(async () => {
  const A = require(${J(AUTH)});
  let called = 0;
  const state = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'qb-v2-state-'));
  try {
    const c = await A.credentialsForRun({ runId: 'qb-v2', image: 'dummy-image' }, state,
      { stageDeadlineMs: 1000, refresh: async () => { called++; return { ok: true }; }, ${opts || ''} });
    console.log(JSON.stringify({ ok: true, mode: c.mode, called }));
  } catch (e) { console.log(JSON.stringify({ ok: false, code: e.code || e.message, called })); }
})();`;

/** Every other path that inspects, reads, copies or mounts the stored login volume. */
const VOLUME_PATHS = `(async () => {
  ${CODE_OF}
  const A = require(${J(AUTH)});
  const CC = require(${J(CREDCHECK)});
  const state = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'qb-v2-state-'));
  const res = {};
  res.authVolumeExists = await codeOf(() => A.authVolumeExists());
  res.storedCredentialExpiry = await codeOf(() => A.storedCredentialExpiry());
  res.credentialExpiry = await codeOf(() => A.credentialExpiry(A.AUTH_VOLUME, 'dummy-image'));
  res.prepareAuthVolume = await codeOf(() => A.prepareAuthVolume());
  res.login = await codeOf(() => A.login(state));
  res.logout = await codeOf(() => A.logout(state));
  res.exactModeS = await codeOf(() => CC.exactModeS(Buffer.from('dummy'), { image: 'dummy-image', authVolume: A.AUTH_VOLUME }));
  console.log(JSON.stringify(res));
})();`;

describe('F3: an injected refresh does not skip the volume / credential-copy guard; every stored-volume path asserts (finding 3)', () => {
  test('offline, injected refresh, unregistered Docker stand-in: refused before the volume is inspected; the refresh is never called', () => {
    const f = makeFakes({ register: false });
    try {
      const { out, raw } = child(CRED_CALL(), f.env({ FAKE_DOCKER_MODE: 'answer', QB_FAKE_REGISTRY: freshRegistry() }), [PRELOAD_OFFLINE]);
      assert.deepEqual(out, { ok: false, code: BLOCKED, called: 0 }, raw);
      assert.deepEqual([f.binCalls(), f.pathCalls()], [[], []]);
    } finally { f.cleanup(); }
  });

  test('outside offline mode, injected refresh, the DEFAULT login volume and no capability: LIVE_CREDENTIALS_NOT_ALLOWED with zero Docker calls', () => {
    const f = makeFakes();
    try {
      const { out, raw } = child(CRED_CALL(), f.env({ FAKE_DOCKER_MODE: 'answer', QB_OFFLINE: '0', QB_AUTH_VOLUME: '' }));
      assert.deepEqual(out, { ok: false, code: NOT_ALLOWED, called: 0 }, raw);
      assert.deepEqual([f.binCalls(), f.pathCalls()], [[], []]);
    } finally { f.cleanup(); }
  });

  test('injected refresh with a disposable qb-test-* volume (integration style) still works through the fakes, offline (registered fake) and not', () => {
    for (const offline of [true, false]) {
      const f = makeFakes();
      try {
        const env = f.env({ FAKE_DOCKER_MODE: 'answer', QB_AUTH_VOLUME: 'qb-test-v2-dummy', ...(offline ? {} : { QB_OFFLINE: '0' }) });
        const { out, raw } = child(CRED_CALL(), env, offline ? [PRELOAD_OFFLINE] : []);
        assert.deepEqual(out, { ok: true, mode: 'S', called: 1 }, raw);
        assert.ok(f.binCalls().every((c) => !c.join(' ').includes('qb-claude-auth')), 'only the dummy volume is named');
        assert.deepEqual(f.pathCalls(), []);
      } finally { f.cleanup(); }
    }
  });

  test('outside offline mode, the DEFAULT volume without the capability: inspect, expiry, prepare, login, logout and the credential check are all refused with zero Docker calls', () => {
    const f = makeFakes();
    try {
      const { out, raw } = child(VOLUME_PATHS, f.env({ FAKE_DOCKER_MODE: 'answer', QB_OFFLINE: '0', QB_AUTH_VOLUME: '' }));
      assert.ok(out, raw);
      for (const [k, v] of Object.entries(out)) assert.equal(v, NOT_ALLOWED, `${k}\n${raw}`);
      assert.deepEqual([f.binCalls(), f.pathCalls()], [[], []]);
    } finally { f.cleanup(); }
  });

  test('offline with an unregistered Docker stand-in: the same paths are refused with zero Docker calls', () => {
    const f = makeFakes({ register: false });
    try {
      const { out, raw } = child(VOLUME_PATHS, f.env({ FAKE_DOCKER_MODE: 'answer', QB_FAKE_REGISTRY: freshRegistry() }), [PRELOAD_OFFLINE]);
      assert.ok(out, raw);
      for (const [k, v] of Object.entries(out)) assert.equal(v, BLOCKED, `${k}\n${raw}`);
      assert.deepEqual([f.binCalls(), f.pathCalls()], [[], []]);
    } finally { f.cleanup(); }
  });
});

describe('F4: the live-credential permission is a capability only qb.js can mint (finding 4)', () => {
  test('lib/sandbox/auth exports no string-accepting grant', () => {
    const f = makeFakes();
    try {
      const { out, raw } = child(`const A = require(${J(AUTH)}); console.log(JSON.stringify({ allow: typeof A.allowLiveCredentials,
        allowed: typeof A.liveCredentialsAllowed, issue: typeof A.issueLiveCredentials, check: typeof A.isLiveCredentialToken }))`, f.env());
      assert.deepEqual(out, { allow: 'undefined', allowed: 'undefined', issue: 'function', check: 'function' }, raw);
    } finally { f.cleanup(); }
  });

  test('library callers cannot obtain it: node -e, a script run as main, a forged main module, a spoofed require.main.filename', () => {
    const f = makeFakes();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-v2-cap-'));
    try {
      const TRY = `const A = require(${J(AUTH)});
        const tryIssue = (m) => { try { A.issueLiveCredentials(m); return 'issued'; } catch (e) { return e.code || e.message; } };`;
      const e = child(`${TRY} console.log(JSON.stringify([tryIssue(require.main), tryIssue(module), tryIssue({ filename: ${J(QB)}, id: '.', loaded: false }), tryIssue('qb.js run')]))`, f.env());
      assert.deepEqual(e.out, [NOT_ALLOWED, NOT_ALLOWED, NOT_ALLOWED, NOT_ALLOWED], e.raw);
      const script = path.join(dir, 'main.js');
      fs.writeFileSync(script, `${TRY} const a = tryIssue(require.main); require.main.filename = ${J(QB)}; process.argv[1] = ${J(QB)}; const b = tryIssue(require.main);
        console.log(JSON.stringify([a, b]));`);
      const r = spawnSync(process.execPath, [script], { env: f.env(), encoding: 'utf8' });
      assert.deepEqual(parseLast(r.stdout), [NOT_ALLOWED, NOT_ALLOWED], r.stderr);
    } finally { f.cleanup(); fs.rmSync(dir, { recursive: true, force: true }); }
  });

  test('forged capabilities ({}, a string, a frozen object, a symbol) are rejected by credentialsForRun with zero Docker calls', () => {
    const f = makeFakes();
    try {
      for (const forged of ['{}', "'qb.js run'", 'Object.freeze(Object.create(null))', "Symbol('qb')", 'true']) {
        const { out, raw } = child(CRED_CALL(`liveCredentials: ${forged}`), f.env({ FAKE_DOCKER_MODE: 'answer', QB_OFFLINE: '0', QB_AUTH_VOLUME: '' }));
        assert.deepEqual(out, { ok: false, code: NOT_ALLOWED, called: 0 }, `${forged}\n${raw}`);
      }
      assert.deepEqual([f.binCalls(), f.pathCalls()], [[], []]);
    } finally { f.cleanup(); }
  });
});

describe('C: benchmark entry points refuse Mode S and never fall back to an API key (Bench Mode S decision)', () => {
  test('bench/run.js and bench/experiment-run.js refuse Mode S with the decided message, before any .env is read, with zero Docker calls', () => {
    const f = makeFakes();
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-v2-bench-'));
    try {
      const tasks = path.join(tmp, 'tasks.json');
      fs.writeFileSync(tasks, JSON.stringify({ meta: { repo: tmp }, tasks: [] }));
      const cfg = path.join(tmp, 'cfg.json');
      fs.writeFileSync(cfg, JSON.stringify({ kind: 'dev', specs: [], arms: ['A'], primary: ['A'], repetitions: 1, budget: {} }));
      const entries = [
        [path.join(ROOT, 'bench', 'run.js'), ['--tasks', tasks, '--no-baseline', '--results', path.join(tmp, 'results')]],
        [path.join(ROOT, 'bench', 'experiment-run.js'), ['--config', cfg, '--out', path.join(tmp, 'experiments')]],
      ];
      for (const [entry, args] of entries) {
        for (const extra of [{}, { ANTHROPIC_AUTH_TOKEN: 'dummy-not-mode-k' }]) {
          const log = path.join(tmp, `dotenv-${path.basename(entry)}.log`);
          const r = spawnSync(process.execPath, ['--require', PRELOAD_OFFLINE, '--require', PRELOAD_OLLAMA, '--require', PRELOAD_DOTENV, entry, ...args],
            { env: f.env({ QB_TEST_DOTENV_LOG: log, QB_RUNS_DIR: path.join(tmp, 'runs'), QB_MEMORY_DIR: path.join(tmp, 'mem'), ...extra }), encoding: 'utf8', timeout: 60_000 });
          const raw = `${entry}\nstatus ${r.status}\n${r.stdout}\n${r.stderr}`;
          assert.notEqual(r.status, 0, raw);
          assert.match(r.stderr, BENCH_MSG, raw);
          assert.equal(fs.existsSync(log), false, `a .env loader was required before the refusal\n${raw}`);
        }
      }
      assert.deepEqual([f.binCalls(), f.pathCalls()], [[], []]);
      assert.equal(fs.existsSync(path.join(tmp, 'experiments')), false, 'nothing was pinned');
    } finally { f.cleanup(); fs.rmSync(tmp, { recursive: true, force: true }); }
  });
});

describe('A: the sandboxed offline runner (scripts/test-offline.sh)', () => {
  test('package.json: test:offline runs the sandboxed runner; integration and daemon suites declare QB_OFFLINE=0 and do not load the offline preload', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    assert.match(pkg.scripts['test:offline'] || '', /scripts\/test-offline\.sh/);
    for (const s of ['test:integration', 'test:integration:ci', 'test:daemon', 'test:daemon:ci']) {
      assert.match(pkg.scripts[s], /QB_OFFLINE=0 /, s);
      assert.doesNotMatch(pkg.scripts[s], /preload-offline/, s);
    }
    assert.ok(fs.statSync(RUNNER).mode & 0o111, 'the runner is executable');
  });

  test('only the guard tests use the explicit QB_OFFLINE=0 escape in the unit suite', () => {
    const dir = path.join(ROOT, 'test', 'unit');
    const users = fs.readdirSync(dir).filter((n) => n.endsWith('.js') && /QB_OFFLINE:\s*'0'/.test(fs.readFileSync(path.join(dir, n), 'utf8')));
    assert.deepEqual(users.sort(), ['offline-credential-guard-v2.test.js', 'offline-credential-guard.test.js']);
  });

  test('--print-profile shows the enforced boundary: network denied except loopback (not Ollama\'s port), the real home unreadable except the repo and temp, no Docker socket, docker/claude not executable', () => {
    const r = spawnSync('bash', [RUNNER, '--print-profile'], { encoding: 'utf8', env: { ...process.env } });
    assert.equal(r.status, 0, r.stderr);
    const home = os.userInfo().homedir;
    if (process.platform === 'darwin') {
      const p = r.stdout;
      for (const rule of ['(deny network*)', '(allow network-outbound (remote ip "localhost:*"))', '(deny network-outbound (remote ip "*:11434"))',
        `(deny file-read* (subpath ${J(home)}))`, '(deny file-read* (literal "/var/run/docker.sock"))', '(deny process-exec']) {
        assert.ok(p.includes(rule), `missing ${rule}\n${p}`);
      }
      assert.ok(p.indexOf(`(allow file-read* (subpath ${J(fs.realpathSync(ROOT))}))`) > p.indexOf(`(deny file-read* (subpath ${J(home)}))`), 'the repo is re-allowed after the home deny');
    } else {
      assert.match(r.stdout, /unshare|docker run --network none/);
    }
  });

  test('fails closed: when no sandbox can be established it refuses to run anything', () => {
    const r = spawnSync('bash', [RUNNER, '--skip-prepare', 'test/unit/does-not-exist.test.js'], { encoding: 'utf8',
      env: { ...process.env, QB_SANDBOX_EXEC: '/nonexistent/qb-offline/sandbox-exec', QB_UNSHARE: '/nonexistent/qb-offline/unshare', QB_OFFLINE_DOCKER_FALLBACK: '' } });
    assert.equal(r.status, 3, `${r.stdout}\n${r.stderr}`);
    assert.match(r.stderr, /refusing to run unsandboxed/);
    assert.doesNotMatch(r.stdout, /# tests/);
  });

  test('inside the sandboxed runner: fresh HOME, no Docker socket, allowlisted env, and raw egress denied by the OS', { skip: process.env.QB_TEST_SANDBOX !== '1' && 'only under npm run test:offline' }, () => {
    assert.notEqual(os.homedir(), os.userInfo().homedir);
    assert.match(process.env.DOCKER_HOST, /^unix:\/\/\/nonexistent\//);
    const allowed = new Set((process.env.QB_TEST_SANDBOX_ENV_ALLOWLIST || '').split(','));
    // node:test and this guard add their own variables to each test file process; macOS adds __CF_USER_TEXT_ENCODING
    const extra = Object.keys(process.env).filter((k) => !allowed.has(k) && !/^(NODE_TEST_CONTEXT|NODE_OPTIONS|QB_FAKE_REGISTRY|QB_OFFLINE_SHIMS|QB_OFFLINE|__CF_USER_TEXT_ENCODING)$/.test(k));
    assert.deepEqual(extra, []);
    // a raw socket from a process WITHOUT the in-process guard (QB_OFFLINE=0): only the OS sandbox can stop it
    const raw = spawnSync(process.execPath, ['-e', `const s = require('net').connect({ host: '192.0.2.1', port: 9 });
      s.setTimeout(3000, () => { process.stdout.write('TIMEOUT'); process.exit(0); });
      s.on('connect', () => { process.stdout.write('CONNECTED'); process.exit(0); }); s.on('error', (e) => { process.stdout.write(e.code); process.exit(0); });`],
    { env: { ...process.env, QB_OFFLINE: '0', NODE_OPTIONS: '' }, encoding: 'utf8' });
    assert.match(raw.stdout, /^(EPERM|EACCES|ENETUNREACH)$/, raw.stdout + raw.stderr);
    if (process.env.QB_TEST_SANDBOX_CANARY) assert.throws(() => fs.readFileSync(process.env.QB_TEST_SANDBOX_CANARY), /EPERM|EACCES/);
  });
});
