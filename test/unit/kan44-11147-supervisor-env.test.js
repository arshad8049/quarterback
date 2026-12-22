/**
 * KAN-44 senior ruling 11147 §1 (HIGH): the detached sandbox supervisor must not inherit QB's credentials.
 *
 * lib/sandbox/lease.js started the supervisor with spawnDetached(process.execPath, [...], { logFile }) and no env, so
 * lib/proc.js spawnDetached fell back to process.env: API keys, OAuth/auth tokens and unrelated secrets went to a
 * process that can outlive QB. The fix is at the lease call site only: an explicit minimal environment
 * (supervisorEnv), built by allowlist from the parent's, with a defensive filter that drops any credential-looking
 * name. The shared spawn default (proc.js) is unchanged and the parent's environment is never mutated.
 *
 *   (a) supervisorEnv keeps only allowlisted names; sentinel credentials never survive; the input is not mutated
 *   (b) Supervision.start passes an explicit env (not process.env) to spawnDetached, and process.env is unchanged
 *   (c) a REAL detached fixture, started by the real Supervision.start with sentinel credentials in process.env,
 *       reports (booleans only) that it got none of them and got what it needs, and readiness still completes
 *   (d) the authorized agent path is unchanged: Mode K passes the variable BY NAME to the CLI-side Docker call, and
 *       that Docker process (a registered fake) still sees the fake key (boolean only)
 *
 * Fakes only: sentinel values that are not keys, a registered fake Docker binary, no real Docker, no claude, no
 * `qb auth` path, no network.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

// A registered fake Docker (before any lib/sandbox module reads QB_DOCKER_BIN). It records, as booleans only,
// whether the Mode K variable reached its environment with the sentinel value.
const fakeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-k11147-docker-'));
const FAKE_DOCKER = path.join(fakeDir, 'docker');
fs.writeFileSync(FAKE_DOCKER, `#!/usr/bin/env node
const fs = require('fs');
fs.appendFileSync(${JSON.stringify(path.join(fakeDir, 'seen.jsonl'))}, JSON.stringify({
  argv: process.argv.slice(2),
  has_key: Object.prototype.hasOwnProperty.call(process.env, 'ANTHROPIC_API_KEY'),
  key_is_sentinel: process.env.ANTHROPIC_API_KEY === 'sk-ant-api03-SENTINEL-not-a-key-0000000000',
}) + '\\n');
process.exit(0);
`, { mode: 0o755 });
process.env.QB_DOCKER_BIN = require('../helpers/fake-registry').registerFake(FAKE_DOCKER);
process.env.QB_SANDBOX_READY_MS = '8000';

// Spy on the shared spawnDetached BEFORE lease.js destructures it; the spy records the options and calls the real one.
const proc = require('../../lib/proc');
const realSpawnDetached = proc.spawnDetached;
const spawnCalls = [];
proc.spawnDetached = (cmd, args, opts) => { spawnCalls.push({ cmd, args, opts }); return realSpawnDetached(cmd, args, opts); };

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const lease = require('../../lib/sandbox/lease');
const P = require('../../lib/sandbox/protocol');

const SENTINELS = {
  ANTHROPIC_API_KEY: 'sk-ant-api03-SENTINEL-not-a-key-0000000000',
  ANTHROPIC_AUTH_TOKEN: 'SENTINEL-anthropic-auth-token-not-real',
  CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat01-SENTINEL-not-a-token-0000000000',
  GITHUB_TOKEN: 'ghp_SENTINELnotatoken000000000000000000',
  GH_TOKEN: 'ghp_SENTINELnotatoken111111111111111111',
  AWS_SECRET_ACCESS_KEY: 'SENTINEL/not/an/aws/secret/0000000000000',
  AWS_ACCESS_KEY_ID: 'AKIASENTINEL00000000',
  OPENAI_API_KEY: 'sk-SENTINEL-not-a-key',
  QB_TELEMETRY_TOKEN: 'SENTINEL-qb-telemetry-token',
  FOO_SECRET: 'SENTINEL-foo-secret',
  NPM_TOKEN: 'SENTINEL-npm-token',
  DB_PASSWORD: 'SENTINEL-db-password',
  UNRELATED_VAR_11147: 'SENTINEL-unrelated',
};
const NEEDED = {
  PATH: '/usr/bin:/bin', HOME: '/home/qb-test-11147', USER: 'qbtest', LOGNAME: 'qbtest', LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8',
  TZ: 'UTC', TMPDIR: '/tmp/qb-test-11147', XDG_RUNTIME_DIR: '/run/user/11147',
  DOCKER_HOST: 'unix:///nonexistent/qb-test-11147.sock', DOCKER_CONTEXT: 'qb-test-11147-ctx', DOCKER_CONFIG: '/nonexistent/qb-test-11147/docker',
  DOCKER_CERT_PATH: '/nonexistent/qb-test-11147/certs', DOCKER_TLS_VERIFY: '1',
  QB_DOCKER_BIN: '/nonexistent/qb-test-11147/docker', QB_SANDBOX_READY_MS: '8000', QB_SANDBOX_DOCKER_OP_MS: '1000',
  QB_SANDBOX_RENEW_MS: '300', QB_SANDBOX_LEASE_TIMEOUT_MS: '1500', QB_SANDBOX_KILL_GRACE_MS: '500', QB_SANDBOX_ACK_MS: '3000',
  QB_SANDBOX_DOCKER_DOWN_MAX_MS: '0', QB_OFFLINE: '1',
};
const CREDENTIAL_LOOKING = /KEY|TOKEN|SECRET|PASSW|CREDENTIAL|AUTH|COOKIE|SESSION|^ANTHROPIC_|^CLAUDE_|^AWS_|^GH_|^GITHUB_|^OPENAI_/i;

/** Set sentinel credentials (and DOCKER_* fakes) in process.env for `fn`, then restore exactly what was there. */
async function withSentinels(fn) {
  const extra = { ...SENTINELS, DOCKER_HOST: NEEDED.DOCKER_HOST, DOCKER_CONTEXT: NEEDED.DOCKER_CONTEXT };
  const saved = Object.fromEntries(Object.keys(extra).map((k) => [k, Object.prototype.hasOwnProperty.call(process.env, k) ? process.env[k] : undefined]));
  Object.assign(process.env, extra);
  try { return await fn(); } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-k11147-'));
const started = [];
after(() => {
  for (const pid of started) { try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ } }
  proc.spawnDetached = realSpawnDetached;
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.rmSync(fakeDir, { recursive: true, force: true });
});

describe('(a) supervisorEnv: allowlist by construction, credential names dropped, input unchanged', () => {
  test('only allowlisted names survive; every sentinel credential and unrelated variable is dropped', () => {
    assert.equal(typeof lease.supervisorEnv, 'function', 'lib/sandbox/lease.js exports supervisorEnv(parentEnv)');
    const parent = { ...SENTINELS, ...NEEDED };
    const before = JSON.stringify(parent);
    const env = lease.supervisorEnv(parent);
    assert.notEqual(env, parent, 'a new object, not the parent');
    assert.equal(JSON.stringify(parent), before, 'the parent environment object is not mutated');
    for (const k of Object.keys(SENTINELS)) assert.equal(Object.prototype.hasOwnProperty.call(env, k), false, `${k} must not reach the supervisor`);
    for (const [k, v] of Object.entries(NEEDED)) assert.equal(env[k], v, `${k} is needed by the supervisor or its Docker operations`);
    assert.deepEqual(Object.keys(env).filter((k) => CREDENTIAL_LOOKING.test(k)), [], 'no credential-looking name at all');
  });

  test('review M1: when QB is offline (incl. only via NODE_TEST_CONTEXT or QB_TEST_SANDBOX), the supervisor env says QB_OFFLINE=1 explicitly', () => {
    const off = require('../../lib/offline');
    for (const parent of [{ PATH: '/bin', NODE_TEST_CONTEXT: 'child-v8' }, { PATH: '/bin', QB_TEST_SANDBOX: '1' }, { PATH: '/bin', QB_OFFLINE: '0', NODE_TEST_CONTEXT: 'child-v8' }]) {
      const env = lease.supervisorEnv(parent);
      assert.equal(env.QB_OFFLINE, '1', `offline must carry into the supervisor for ${JSON.stringify(parent)}`);
      assert.equal(Object.prototype.hasOwnProperty.call(env, 'NODE_TEST_CONTEXT'), false, 'the test-runner marker itself is not forwarded');
      assert.equal(off.isOffline(env), true);
    }
  });

  test('unknown names are dropped (allowlist, not denylist); missing names are not invented', () => {
    const env = lease.supervisorEnv({ PATH: '/bin', SOME_NEW_TOOL_VAR: 'x', NODE_TEST_CONTEXT: 'child-v8', SSH_AUTH_SOCK: '/tmp/qb-11147-agent.sock' });
    assert.deepEqual(env, { PATH: '/bin', QB_OFFLINE: '1' }, 'QB_OFFLINE=1 is added because this test process is offline (review M1)');
  });

  test('the defensive filter drops a credential-looking name even if it matches an allowlisted pattern', () => {
    // LC_* is allowlisted as a family; a credential-looking LC_ name must still be dropped
    const env = lease.supervisorEnv({ LC_ALL: 'C', LC_API_KEY: 'SENTINEL-lc-key', LC_SESSION_TOKEN: 'SENTINEL-lc-token' });
    assert.deepEqual(env, { LC_ALL: 'C', QB_OFFLINE: '1' }, 'QB_OFFLINE=1 is added because this test process is offline (review M1)');
  });

  test('the default reads process.env without mutating it', () => withSentinels(() => {
    const before = JSON.stringify(process.env);
    const env = lease.supervisorEnv();
    assert.equal(JSON.stringify(process.env), before);
    assert.notEqual(env, process.env);
    assert.equal(env.ANTHROPIC_API_KEY, undefined);
    assert.equal(env.PATH, process.env.PATH);
  }));
});

describe('(b)+(c) the lease call site: explicit env, and a real detached fixture reports booleans only', () => {
  const runDir = path.join(tmp, 'run-c');
  let s = null, envBefore = null, envAfter = null, call = null;
  before(() => withSentinels(async () => {
    envBefore = JSON.stringify(process.env);
    spawnCalls.length = 0;
    s = await lease.Supervision.start(runDir, 'qb-k11147-c', { supervisorPath: require.resolve('../helpers/env-report-supervisor') });
    started.push(s.supervisor.pid);
    envAfter = JSON.stringify(process.env);
    call = spawnCalls[0];
  }));
  after(() => { if (s) { s.close(); try { process.kill(s.supervisor.pid, 'SIGKILL'); } catch { /* already gone */ } } });

  test('readiness still completes through the real handshake', () => {
    assert.equal(typeof s.supervisor.pid, 'number');
    const run = P.readJson(path.join(runDir, 'run.json'));
    assert.equal(run.supervisor.pid, s.supervisor.pid);
    assert.ok(fs.readFileSync(path.join(runDir, 'events.jsonl'), 'utf8').includes('supervisor_ready'));
  });

  test('(c) the detached process received no credential and what it needs (booleans only)', () => {
    const rep = P.readJson(path.join(runDir, 'env-report.json'));
    assert.ok(rep, 'fixture wrote its report');
    for (const v of Object.values(rep)) assert.equal(typeof v, 'boolean', 'the report holds booleans only');
    for (const k of Object.keys(SENTINELS)) assert.equal(rep[k], false, `the detached supervisor received ${k}`);
    assert.equal(rep.__any_credential_looking_name, false, 'the detached supervisor received a credential-looking name');
    for (const k of ['PATH', 'HOME', 'QB_DOCKER_BIN', 'QB_SANDBOX_READY_MS', 'DOCKER_HOST', 'DOCKER_CONTEXT']) {
      assert.equal(rep[k], true, `the detached supervisor needs ${k}`);
    }
  });

  test('(b) Supervision.start passes an explicit minimal env to spawnDetached; the parent env is not mutated', () => {
    assert.ok(call, 'spawnDetached was called');
    assert.equal(call.opts.logFile, path.join(runDir, 'supervisor.log'), 'log file unchanged');
    assert.equal(envAfter, envBefore, 'the parent environment is not mutated');
    assert.ok(call.opts.env && typeof call.opts.env === 'object', 'spawnDetached got an explicit env');
    assert.notEqual(call.opts.env, process.env, 'not the parent environment object');
    for (const k of Object.keys(SENTINELS)) assert.equal(Object.prototype.hasOwnProperty.call(call.opts.env, k), false, `${k} passed to spawnDetached`);
  });

  test('proc.js keeps its shared default (no env given -> process.env); only the lease call site is scoped', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', '..', 'lib', 'proc.js'), 'utf8');
    assert.match(src, /env: env \|\| process\.env \}\)/, 'spawnDetached default unchanged');
    const leaseSrc = fs.readFileSync(path.join(__dirname, '..', '..', 'lib', 'sandbox', 'lease.js'), 'utf8');
    assert.match(leaseSrc, /spawnDetached\(process\.execPath, \[supervisorPath, runDir, runId\], \{[^}]*env: supervisorEnv\(process\.env\)/);
  });
});

describe('(d) the authorized agent path still gets its credential (fakes only)', () => {
  test('Mode K passes ANTHROPIC_API_KEY by name to the agent container args', async () => {
    const D = require('../../lib/sandbox/docker');
    const real = { runStage: D.runStage, ensureImage: D.ensureImage };
    let seen = null;
    D.ensureImage = async () => {};
    D.runStage = async (name, args) => { seen = args; return { state: 'completed' }; };
    try {
      const { runAgent } = require('../../lib/sandbox/agent');
      // credentialArgs exactly as lib/sandbox/auth.js credentialsForRun returns them for Mode K (not called here)
      await runAgent({ runId: 'qb-test-11147', mount: () => [] }, { mount: () => [] }, { briefing: 'b', credentialArgs: ['-e', 'ANTHROPIC_API_KEY'] });
    } finally { Object.assign(D, real); }
    const i = seen.indexOf('ANTHROPIC_API_KEY');
    assert.ok(i > 0 && seen[i - 1] === '-e', 'the variable is passed by name (-e ANTHROPIC_API_KEY), its value never in argv');
    assert.ok(!seen.some((a) => String(a).includes('SENTINEL')), 'no value in argv');
  });

  test('the CLI-side Docker call (which resolves -e NAME from its own env) still sees the fake key', () => withSentinels(async () => {
    const D = require('../../lib/sandbox/docker');
    const r = await D.op(['version', '--format', '{{.Server.Version}}']);
    assert.equal(r.ok, true, `fake docker ran: ${r.stderr || ''}`);
    const seen = fs.readFileSync(path.join(fakeDir, 'seen.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    const last = seen[seen.length - 1];
    assert.deepEqual(last.argv, ['version', '--format', '{{.Server.Version}}']);
    assert.equal(last.has_key, true, 'the agent-launching Docker process still receives ANTHROPIC_API_KEY');
    assert.equal(last.key_is_sentinel, true);
  }));
});
