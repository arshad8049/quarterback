/**
 * Offline credential guard (incident 2026-11-28, docs/review/incidents/2026-11-28-live-auth-call.md).
 *
 * A junior agent confirming auth routing offline called credentialsForRun from a `node -e` one-off with only a dummy
 * ANTHROPIC_AUTH_TOKEN set. That is not Mode K, so it fell through to Mode S; the real `qb-claude-auth` volume
 * existed, so the default refresh made ONE real `claude -p "Reply with exactly OK." --max-turns 1` call on the
 * owner's subscription.
 *
 * Owner: "A reminder in agent instructions is not enough. Offline tests must be unable to reach my real credentials
 * or make live calls. Add a regression test proving that separation, and preserve the incident details."
 *
 * Every case runs in a CHILD process that can only reach recording fakes: a fake `docker` and `claude` FIRST on
 * PATH and a fake QB_DOCKER_BIN, with a dummy volume name. Only dummy values are used. No real Docker, no real
 * Claude, no real credential is reachable from these tests, even on the code before the fix.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { makeFakes } = require('../helpers/recording-fakes');
const { makeRepo } = require('../helpers/tmprepo');

const ROOT = path.join(__dirname, '..', '..');
const AUTH = path.join(ROOT, 'lib', 'sandbox', 'auth.js');
const PROC = path.join(ROOT, 'lib', 'proc.js');
const DOCKER = path.join(ROOT, 'lib', 'sandbox', 'docker.js');
const PRELOAD_OFFLINE = path.join(ROOT, 'test', 'helpers', 'preload-offline.js');
const PRELOAD_OLLAMA = path.join(ROOT, 'test', 'helpers', 'preload-ollama.js');
const PRELOAD_SPY = path.join(ROOT, 'test', 'helpers', 'preload-sandbox-spy.js');
const PRELOAD_PROBE = path.join(ROOT, 'test', 'helpers', 'preload-credentials-probe.js');
const QB = path.join(ROOT, 'qb.js');
const DUMMY = 'dummy-not-a-real-token-0000';

/** Run `code` in a child `node -e`; it prints one JSON line (the last stdout line) that is returned parsed. */
function child(code, env, preloads = []) {
  const r = spawnSync(process.execPath, [...preloads.flatMap((p) => ['--require', p]), '-e', code],
    { env, encoding: 'utf8', timeout: 60_000 });
  const last = (r.stdout || '').trim().split('\n').pop();
  let out = null;
  try { out = JSON.parse(last); } catch { out = null; }
  return { out, raw: `status ${r.status}\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}` };
}

/** The incident's call: credentialsForRun with no Mode K variable and the default refresh. */
const INCIDENT_CALL = (pre = '') => `
  (async () => {
    const A = require(${JSON.stringify(AUTH)});
    ${pre}
    const state = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'qb-offline-state-'));
    try {
      const c = await A.credentialsForRun({ runId: 'qb-offline-test', image: 'dummy-image' }, state, { stageDeadlineMs: 1000 });
      console.log(JSON.stringify({ ok: true, mode: c.mode, offline: process.env.QB_OFFLINE || null }));
    } catch (e) {
      console.log(JSON.stringify({ ok: false, code: e.code || null, message: e.message, offline: process.env.QB_OFFLINE || null }));
    }
  })();`;

/** Docker or claude invocations that look like real work: a volume, a container run, or a claude call. */
const realLooking = (calls) => calls.filter((c) => /\b(volume|run|create|claude)\b/.test(Array.isArray(c) ? c.join(' ') : c));

describe('offline credential guard (incident 2026-11-28)', () => {
  test('(i) under the test preload, offline mode is set and the incident call (no Mode K variable) throws OFFLINE_LIVE_CALL_BLOCKED; the recording fakes see zero invocations', () => {
    const f = makeFakes();
    try {
      // Exactly the incident's shape: only a dummy ANTHROPIC_AUTH_TOKEN, which is not a Mode K variable.
      const { out, raw } = child(INCIDENT_CALL(), f.env({ ANTHROPIC_AUTH_TOKEN: DUMMY }), [PRELOAD_OFFLINE]);
      assert.ok(out, raw);
      assert.equal(out.offline, '1', `the test preload must set QB_OFFLINE=1\n${raw}`);
      assert.equal(out.ok, false, raw);
      assert.equal(out.code, 'OFFLINE_LIVE_CALL_BLOCKED', raw);
      assert.deepEqual(f.pathCalls(), [], 'a docker/claude on PATH was invoked');
      assert.deepEqual(f.binCalls(), [], 'the fake QB_DOCKER_BIN was invoked');
      assert.deepEqual(realLooking([...f.pathCalls(), ...f.binCalls()]), []);
    } finally { f.cleanup(); }
  });

  test('(i) offline mode blocks every docker/claude spawn that is not a declared fake, before the spawn; a declared fake still runs', () => {
    const f = makeFakes();
    try {
      const code = `
        (async () => {
          const proc = require(${JSON.stringify(PROC)});
          const res = {};
          const codeOf = (fn) => { try { const r = fn(); return r && r.error ? (r.error.code || 'spawn-error') : 'ran'; } catch (e) { return e.code || e.message; } };
          res.runDocker = codeOf(() => proc.run('docker', ['volume', 'inspect', 'qb-claude-auth']));
          res.runClaude = codeOf(() => proc.run('claude', ['-p', 'Reply with exactly OK.', '--max-turns', '1']));
          try { await proc.runBounded('docker', ['run', '--rm', 'x']); res.bounded = 'ran'; } catch (e) { res.bounded = e.code || e.message; }
          try { proc.spawnDetached('claude', ['-p', 'x'], { logFile: require('path').join(require('os').tmpdir(), 'qb-offline-detached.log') }); res.detached = 'ran'; } catch (e) { res.detached = e.code || e.message; }
          // the registered fake (test/helpers/fake-registry.js) keeps working for the existing tests
          const D = require(${JSON.stringify(DOCKER)});
          const v = await D.op(['version']);
          res.fakeRan = require('fs').existsSync(process.env.FAKE_BIN_LOG);
          res.fakeStatus = v.status;
          console.log(JSON.stringify(res));
        })();`;
      const { out, raw } = child(code, f.env(), [PRELOAD_OFFLINE]);
      assert.ok(out, raw);
      assert.deepEqual([out.runDocker, out.runClaude, out.bounded, out.detached], Array(4).fill('OFFLINE_LIVE_CALL_BLOCKED'), raw);
      assert.deepEqual(f.pathCalls(), [], 'a docker/claude on PATH was invoked');
      assert.equal(out.fakeRan, true, `the registered fake must still be usable offline\n${raw}`);
      assert.deepEqual(f.binCalls(), [['version']]);
    } finally { f.cleanup(); }
  });

  test('(i) offline mode refuses a QB_DOCKER_BIN that is not a registered fake (e.g. a real install path) without spawning it', () => {
    const f = makeFakes();
    try {
      // A path that does not exist, so even the code before the fix cannot reach anything real.
      const code = `
        (async () => {
          const D = require(${JSON.stringify(DOCKER)});
          const r = await D.op(['volume', 'inspect', 'qb-claude-auth']);
          console.log(JSON.stringify({ ok: r.ok, code: r.code || null, stderr: r.stderr }));
        })();`;
      const { out, raw } = child(code, f.env({ QB_DOCKER_BIN: '/nonexistent-qb-offline-test/bin/docker' }), [PRELOAD_OFFLINE]);
      assert.ok(out, raw);
      assert.equal(out.ok, false, raw);
      assert.equal(out.code, 'OFFLINE_LIVE_CALL_BLOCKED', raw);
      assert.match(out.stderr, /OFFLINE_LIVE_CALL_BLOCKED/);
      assert.deepEqual(f.pathCalls(), []);
    } finally { f.cleanup(); }
  });

  test('(ii) outside test mode, a library caller (node -e) without the CLI capability is refused before any docker call', () => {
    const f = makeFakes();
    try {
      // QB_OFFLINE=0: the explicit, test-only way to exercise the non-offline code path (lib/offline.js).
      const env = f.env({ ANTHROPIC_AUTH_TOKEN: DUMMY, QB_OFFLINE: '0', QB_AUTH_VOLUME: '' });   // the incident's shape: the default volume
      const { out, raw } = child(INCIDENT_CALL(), env);
      assert.ok(out, raw);
      assert.equal(out.offline, '0', raw);
      assert.equal(out.ok, false, raw);
      assert.equal(out.code, 'LIVE_CREDENTIALS_NOT_ALLOWED', raw);
      assert.match(out.message, /qb CLI/);
      assert.deepEqual(f.binCalls(), [], 'docker was called before the refusal');
      assert.deepEqual(f.pathCalls(), []);
    } finally { f.cleanup(); }
  });

  /** qb.js --agent claude-code on a throwaway repo, with `preloads` (the sandbox launch replaced by a test hook). */
  function runQb(f, envExtra, preloads) {
    const repo = makeRepo({ 'src/utils.js': 'module.exports = {};\n' });
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-offline-cli-'));
    try {
      const contract = {
        goal: 'Add a clamp function',
        required_behavior: ['clamp(n, min, max) returns n bounded to [min, max]'],
        constraints: [],
        acceptance_criteria: [{ id: 'AC-1', criterion: 'clamp is exported from src/utils.js', requirement_ids: ['R-1'] }],
        requirements: [{ id: 'R-1', quote: 'Add a clamp function to src/utils.js' }],
        verification_plan: ['run tests'], relevant_context: [], ambiguity_flags: [], clarifying_question: null,
      };
      const contractFile = path.join(tmp, 'contract.json');
      fs.writeFileSync(contractFile, JSON.stringify(contract));
      const log = path.join(tmp, 'hook.log');
      const r = spawnSync(process.execPath, [...preloads.flatMap((p) => ['--require', p]), '--require', PRELOAD_OLLAMA, QB,
        'Add a clamp function to src/utils.js', '--repo', repo.dir, '--agent', 'claude-code', '--no-llm-context', '--no-llm-verify',
        '--max-retries', '1', '--contract-file', contractFile], {
        env: f.env({ QB_TEST_SANDBOX_LOG: log, QB_TEST_CRED_LOG: log, QB_RUNS_DIR: path.join(tmp, 'runs'), QB_MEMORY_DIR: path.join(tmp, 'mem'),
          QB_TEST_OLLAMA_REPLY: JSON.stringify(contract), NODE_TEST_CONTEXT: '', ...envExtra }),
        encoding: 'utf8', timeout: 60_000 });
      const lines = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
      return { lines, raw: `status ${r.status}\n${r.stdout}\n${r.stderr}` };
    } finally { repo.cleanup(); fs.rmSync(tmp, { recursive: true, force: true }); }
  }

  test('(iii) with the CLI capability (qb.js obtains it and passes it down), outside offline mode, Mode S on the default volume behaves as before: refresh, expiry, copy, through the fakes only', () => {
    const f = makeFakes();
    try {
      // The DEFAULT volume name (qb-claude-auth) reaches only the registered recording fake, never a real daemon.
      const env = { FAKE_DOCKER_MODE: 'answer', QB_OFFLINE: '0', QB_AUTH_VOLUME: '' };
      const { lines, raw } = runQb(f, env, [PRELOAD_PROBE]);
      assert.equal(lines.length >= 1, true, raw);
      for (const l of lines) assert.deepEqual(JSON.parse(l), { ok: true, mode: 'S' }, raw);
      const calls = f.binCalls().map((c) => c.join(' '));
      assert.ok(calls.some((c) => c.startsWith('volume inspect qb-claude-auth')), calls.join('\n'));
      assert.ok(calls.some((c) => /^run .*exec claude -p "Reply with exactly OK\." --max-turns 1/.test(c)), `the refresh ran in the (fake) auth container\n${calls.join('\n')}`);
      assert.ok(calls.some((c) => /^run .*qb-claude-auth:\/src:ro/.test(c)), 'the credential copy ran');
      assert.deepEqual(f.pathCalls(), [], 'nothing on PATH was invoked');
    } finally { f.cleanup(); }
  });

  test('(iii) the CLI capability is still refused in offline mode', () => {
    const f = makeFakes();
    try {
      const { lines, raw } = runQb(f, { FAKE_DOCKER_MODE: 'answer', QB_AUTH_VOLUME: '' }, [PRELOAD_OFFLINE, PRELOAD_PROBE]);
      assert.equal(lines.length >= 1, true, raw);
      for (const l of lines) assert.equal(JSON.parse(l).code, 'OFFLINE_LIVE_CALL_BLOCKED', raw);
      assert.deepEqual([f.binCalls(), f.pathCalls()], [[], []]);
    } finally { f.cleanup(); }
  });

  test('(iii) the real CLI path (qb.js --agent claude-code) passes a valid capability to the sandbox; a library import holds none', () => {
    const f = makeFakes();
    try {
      const { lines, raw } = runQb(f, {}, [PRELOAD_OFFLINE, PRELOAD_SPY]);
      assert.ok(lines.length >= 1, `qb.js reached the sandbox\n${raw}`);
      for (const l of lines) assert.match(l, /live_token=true$/, l);
      assert.deepEqual([f.binCalls(), f.pathCalls()], [[], []], 'nothing real-looking was spawned');

      // a library import of the same module exposes no grant and cannot mint the capability
      const lib = child(`const A = require(${JSON.stringify(AUTH)});
        let issued = 'no-throw'; try { A.issueLiveCredentials(require.main); } catch (e) { issued = e.code || e.message; }
        console.log(JSON.stringify({ allow: typeof A.allowLiveCredentials, allowed: typeof A.liveCredentialsAllowed, issued }))`, f.env());
      assert.deepEqual(lib.out, { allow: 'undefined', allowed: 'undefined', issued: 'LIVE_CREDENTIALS_NOT_ALLOWED' }, lib.raw);
    } finally { f.cleanup(); }
  });

  for (const k of ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN']) {
    test(`(iv) Mode K (${k}, dummy value) still works, offline and without the opt-in, and touches no docker`, () => {
      const f = makeFakes();
      try {
        const code = `
          (async () => {
            const A = require(${JSON.stringify(AUTH)});
            const c = await A.credentialsForRun({ runId: 'r', image: 'i' }, require('os').tmpdir(), { stageDeadlineMs: 1000 });
            console.log(JSON.stringify({ mode: c.mode, variable: c.variable, args: c.credentialArgs, offline: process.env.QB_OFFLINE || null }));
          })().catch((e) => console.log(JSON.stringify({ error: e.code || e.message })));`;
        for (const preloads of [[PRELOAD_OFFLINE], []]) {
          const { out, raw } = child(code, f.env({ [k]: DUMMY, ...(preloads.length ? {} : { QB_OFFLINE: '0' }) }), preloads);
          assert.deepEqual(out, { mode: 'K', variable: k, args: ['-e', k], offline: preloads.length ? '1' : '0' }, raw);
        }
        assert.deepEqual([f.binCalls(), f.pathCalls()], [[], []]);
      } finally { f.cleanup(); }
    });
  }

  test('(v) meta: npm test runs under the offline preload, the preload sets QB_OFFLINE=1, and child processes inherit it', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    for (const s of ['test', 'test:ci']) {
      assert.match(pkg.scripts[s], /--require[ =]\.?\/?test\/helpers\/preload-offline\.js/, `package.json "${s}" must load the offline preload`);
    }
    const env = { ...process.env }; delete env.QB_OFFLINE; delete env.NODE_OPTIONS;
    const r = spawnSync(process.execPath, ['--require', PRELOAD_OFFLINE, '-e',
      `const c = require('child_process').spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.env.QB_OFFLINE))'], { encoding: 'utf8' });
       process.stdout.write(JSON.stringify({ self: process.env.QB_OFFLINE, child: c.stdout }));`], { env, encoding: 'utf8' });
    assert.deepEqual(JSON.parse(r.stdout), { self: '1', child: '1' }, r.stderr);
    // under `npm test` / `npm run test:ci` this very process runs offline
    if (['test', 'test:ci'].includes(process.env.npm_lifecycle_event)) assert.equal(process.env.QB_OFFLINE, '1');
  });
});
