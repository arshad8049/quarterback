/**
 * Offline credential guard v3: KAN-44 10922 (senior ruling on the v2 Linux path, option (b)).
 *
 * The Linux offline boundary is a credential-free container, not a host hardening change:
 *   W  CI (.github/workflows/ci.yml): no sysctl / AppArmor user-namespace change, nothing privileged, no Docker socket
 *      or home mount; the old `unit-sandboxed` job is gone; a `unit-offline-container` job on ubuntu-24.04 runs
 *      `npm run test:offline -- --container`; the real-Docker `integration` job stays separate.
 *   S  scripts/test-offline.sh --container: dependencies are installed in a networked image build; the suite runs in
 *      `docker run --network none --cap-drop ALL --security-opt no-new-privileges` as a non-root user, with no mount
 *      of the home, the repository, ~/.docker or a Docker socket (only, with --ci, a fresh empty output directory),
 *      and an allowlisted environment. A probe inside proves, with dummy canaries: the in-image canary credential is
 *      unreadable, a host canary outside every mount is absent, raw egress is refused, there is no Docker socket, the
 *      host home is absent and only loopback exists. Any other answer: exit 3, the suite is never started.
 *   D  the docs describe the layers truthfully (in-process wrappers, executable names and qb-test-* naming are not
 *      the security boundary).
 *
 * Every Docker call here goes to a recording stand-in written into a temp dir (never a real docker binary or daemon).
 * The probe answers are scripted by the stand-in, so these tests check the runner's DECISIONS on every outcome; the
 * real probe runs only under `npm run test:offline -- --container` (case C, skipped elsewhere).
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const RUNNER = path.join(ROOT, 'scripts', 'test-offline.sh');
const CI_YML = path.join(ROOT, '.github', 'workflows', 'ci.yml');
const SANDBOX_DOC = path.join(ROOT, 'docs', 'security', 'agent-sandbox.md');
const INCIDENT = path.join(ROOT, 'docs', 'review', 'incidents', '2026-11-28-live-auth-call.md');
const HOME_REAL = os.userInfo().homedir;

/** The jobs of ci.yml as { name: text } (two-space job keys under `jobs:`; no YAML dependency). */
function jobs() {
  const src = fs.readFileSync(CI_YML, 'utf8');
  const body = src.slice(src.indexOf('\njobs:\n') + 7);
  const out = {};
  let cur = null;
  for (const line of body.split('\n')) {
    const m = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (m) { cur = m[1]; out[cur] = ''; continue; }
    if (cur) out[cur] += `${line}\n`;
  }
  return out;
}
/** ci.yml without comment lines (comments may tell the history; only configuration counts). */
const ymlConfig = () => fs.readFileSync(CI_YML, 'utf8').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
const noComments = (t) => t.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');

describe('W: CI uses a credential-free offline container, with host hardening untouched (KAN-44 10922)', () => {
  test('no host hardening change anywhere in ci.yml: no sysctl, no AppArmor user-namespace switch', () => {
    const y = ymlConfig();
    assert.doesNotMatch(y, /sysctl/);
    assert.doesNotMatch(y, /apparmor_restrict_unprivileged_userns/);
    assert.doesNotMatch(y, /unprivileged_userns/);
  });

  test('nothing privileged and no Docker socket anywhere in ci.yml', () => {
    const y = ymlConfig();
    assert.doesNotMatch(y, /--privileged|privileged:\s*true/);
    assert.doesNotMatch(y, /--cap-add|cap_add/);
    assert.doesNotMatch(y, /docker\.sock/);
  });

  test('the advisory unit-sandboxed job (unshare + sysctl) is gone', () => {
    assert.equal(jobs()['unit-sandboxed'], undefined);
  });

  test('a unit-offline-container job on ubuntu-24.04 runs the suite through the container runner, without sudo, mounts or a home path', () => {
    const j = jobs()['unit-offline-container'];
    assert.ok(j, 'job unit-offline-container exists');
    const t = noComments(j);
    assert.match(t, /runs-on:\s*ubuntu-24\.04/);
    assert.match(t, /npm run test:offline -- [^\n]*--container/);
    assert.doesNotMatch(t, /\bsudo\b/);
    assert.doesNotMatch(t, /(^|\s)(-v|--volume|--mount)(\s|=)/m);
    assert.doesNotMatch(t, /\$HOME|\$\{\{\s*env\.HOME|~\/|\/home\/runner/);
    assert.doesNotMatch(t, /secrets\./, 'no secret reaches the offline job');
  });

  test('the real-Docker integration job stays a separate job; the unit gate still runs test:ci', () => {
    const J = jobs();
    assert.ok(J.integration, 'integration job present');
    assert.match(J.integration, /npm run test:integration:ci/);
    assert.match(J.unit, /npm run test:ci/);
    assert.doesNotMatch(J.integration, /--container/);
  });
});

describe('S: scripts/test-offline.sh --container (recording Docker stand-in; scripted probe answers)', () => {
  let tmp; let fake;
  const GOOD = 'PROBE canary=EACCES host_canary=ENOENT egress=ENETUNREACH docker_sock=absent home=absent ifaces=none loopback=ok';

  before(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-offline-v3-'));
    fake = path.join(tmp, 'fakedock');
    // Records every call (base64 per argument, so the multi-line probe survives), drains a build context, answers
    // the probe run with $FAKE_PROBE_OUT and the suite run with a marker. Never contacts anything.
    fs.writeFileSync(fake, `#!/usr/bin/env bash
{ echo CALL; for a in "$@"; do printf '%s' "$a" | base64 | tr -d '\\n'; echo; done; echo END; } >> "$FAKE_DOCKER_LOG"
case "$1" in
  build) cat > /dev/null; exit "\${FAKE_BUILD_STATUS:-0}" ;;
  image) echo "sha256:0000000000000000000000000000000000000000000000000000000000000000"; exit 0 ;;
  run)
    for a in "$@"; do if [ "$a" = "--test" ]; then echo FAKE_SUITE_RAN; exit "\${FAKE_SUITE_STATUS:-0}"; fi; done
    printf '%s\\n' "$FAKE_PROBE_OUT"; exit "\${FAKE_PROBE_STATUS:-0}" ;;
  *) exit 0 ;;
esac
`, { mode: 0o755 });
  });
  after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  function run(extraArgs, env = {}) {
    const log = path.join(tmp, `log-${Math.random().toString(36).slice(2)}`);
    fs.writeFileSync(log, '');
    const r = spawnSync('bash', [RUNNER, '--container', '--skip-prepare', ...extraArgs, 'test/unit/does-not-exist.test.js'], {
      cwd: ROOT, encoding: 'utf8', timeout: 120_000,
      env: { ...process.env, QB_SANDBOX_DOCKER: fake, QB_OFFLINE_IMAGE_TAG: IMAGE_TAG, FAKE_DOCKER_LOG: log, FAKE_PROBE_OUT: GOOD, ...env },
    });
    const calls = [];
    let cur = null;
    for (const line of fs.readFileSync(log, 'utf8').split('\n')) {
      if (line === 'CALL') cur = [];
      else if (line === 'END') { calls.push(cur); cur = null; } else if (cur) cur.push(Buffer.from(line, 'base64').toString('utf8'));
    }
    return { status: r.status, stdout: r.stdout, stderr: r.stderr, calls, raw: `status ${r.status}\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}` };
  }
  // Docker's own options of a `run` call: everything before the image (the command after it, e.g. `node -e <probe>`,
  // is not a docker option)
  const runs = (calls) => calls.filter((c) => c[0] === 'run').map((c) => c.slice(0, c.indexOf(IMAGE_TAG) < 0 ? c.length : c.indexOf(IMAGE_TAG)));
  const IMAGE_TAG = 'qb-offline-unit:v3-test';
  const flagValues = (c, ...names) => c.flatMap((a, i) => (names.includes(a) ? [c[i + 1]] : names.flatMap((n) => (a.startsWith(`${n}=`) ? [a.slice(n.length + 1)] : []))));

  test('--container --print-profile shows the container boundary on any OS', () => {
    const r = spawnSync('bash', [RUNNER, '--container', '--print-profile'], { encoding: 'utf8', env: { ...process.env } });
    assert.equal(r.status, 0, r.stderr);
    for (const s of ['--network none', '--cap-drop ALL', '--security-opt no-new-privileges']) assert.ok(r.stdout.includes(s), `missing ${s}\n${r.stdout}`);
    assert.doesNotMatch(r.stdout, /--privileged|sysctl|docker\.sock:/);
  });

  test('a good probe: the image is built from a context (dependencies installed while networked), then probe and suite run offline', () => {
    const r = run([]);
    assert.equal(r.status, 0, r.raw);
    assert.match(r.stdout, /FAKE_SUITE_RAN/, r.raw);
    assert.match(r.stderr, /sandbox established \(container\)/, r.raw);
    const b = r.calls.find((c) => c[0] === 'build');
    assert.ok(b, 'an image build happened');
    assert.ok(b.includes('-'), 'the build context comes on stdin (a copy of the repository, not a bind mount)');
    assert.doesNotMatch(b.join(' '), /--network[= ](none)/, 'the build is the networked phase');
    assert.equal(runs(r.calls).length, 2, 'probe run + suite run');
  });

  test('every docker run: --network none, all capabilities dropped, no-new-privileges, non-root, no host namespaces, nothing privileged', () => {
    const r = run([]);
    assert.equal(r.status, 0, r.raw);
    for (const c of runs(r.calls)) {
      const j = c.join(' ');
      assert.match(j, /--network none/);
      assert.match(j, /--cap-drop ALL/);
      assert.match(j, /--security-opt no-new-privileges/);
      assert.match(j, /--rm/);
      assert.doesNotMatch(j, /--privileged|--cap-add|--device|--pid[= ]host|--ipc[= ]host|--userns[= ]host|--uts[= ]host|--network[= ]host|--env-file/);
      const user = flagValues(c, '--user', '-u');
      assert.equal(user.length, 1, 'an explicit --user');
      assert.doesNotMatch(user[0], /^(0|root)(:|$)/, 'not root');
    }
  });

  test('no mount at all without --ci: not the home, not the repository, not ~/.docker, not a Docker socket', () => {
    const r = run([]);
    assert.equal(r.status, 0, r.raw);
    for (const c of runs(r.calls)) {
      assert.deepEqual(flagValues(c, '-v', '--volume', '--mount'), [], c.join(' '));
      // no option outside the explicit environment names a socket, ~/.docker or ~/.claude
      const nonEnv = c.filter((a, i) => !['-e', '--env'].includes(c[i - 1]));
      assert.doesNotMatch(nonEnv.join(' '), /docker\.sock|\/\.docker|\/\.claude/);
      assert.doesNotMatch(c.join(' '), new RegExp(`${HOME_REAL.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/\\.(docker|claude)`));
    }
  });

  test('with --ci the only mount is a fresh empty output directory outside the home and the repository', () => {
    const r = run(['--ci']);
    assert.equal(r.status, 0, r.raw);
    const full = r.calls.filter((c) => c[0] === 'run');
    const suite = runs(r.calls)[full.findIndex((c) => c.includes('--test'))];
    const mounts = flagValues(suite, '-v', '--volume', '--mount');
    assert.equal(mounts.length, 1, mounts.join(' | '));
    const src = mounts[0].split(':')[0];
    assert.ok(!src.startsWith(`${HOME_REAL}/`) && src !== HOME_REAL, `not under the home: ${src}`);
    assert.ok(!src.startsWith(fs.realpathSync(ROOT)), `not the repository: ${src}`);
    assert.doesNotMatch(mounts[0], /docker\.sock/);
    const probe = runs(r.calls)[full.findIndex((c) => !c.includes('--test'))];
    assert.deepEqual(flagValues(probe, '-v', '--volume', '--mount'), [], 'the probe has no mount');
  });

  test('the environment is an allowlist: only -e NAME=value pairs with allowlisted names, no credentials, a temp HOME', () => {
    const r = run([], { ANTHROPIC_API_KEY: 'dummy-not-a-key', CLAUDE_CODE_OAUTH_TOKEN: 'dummy-not-a-token' });
    assert.equal(r.status, 0, r.raw);
    for (const c of runs(r.calls)) {
      const envs = flagValues(c, '-e', '--env');
      for (const kv of envs) assert.match(kv, /^[A-Z_][A-Z0-9_]*=/, `-e ${kv} passes a value explicitly`);
      const names = envs.map((kv) => kv.split('=')[0]);
      assert.ok(!names.some((n) => /ANTHROPIC|CLAUDE|TOKEN|SECRET|KEY|DOCKER_CONFIG_REAL|SSH_AUTH/.test(n)), names.join(','));
      const home = envs.find((kv) => kv.startsWith('HOME='));
      assert.ok(home && !home.includes(HOME_REAL), home);
      assert.ok(envs.includes('QB_OFFLINE=1'));
      assert.ok(envs.some((kv) => /^DOCKER_HOST=unix:\/\/\/nonexistent\//.test(kv)));
      assert.doesNotMatch(c.join('\n'), /dummy-not-a-(key|token)/);
    }
  });

  const BAD = [
    ['the in-image canary credential is readable', GOOD.replace('canary=EACCES', 'canary=readable')],
    ['the host canary (outside every mount) is readable', GOOD.replace('host_canary=ENOENT', 'host_canary=readable')],
    ['raw egress connected', GOOD.replace('egress=ENETUNREACH', 'egress=connected')],
    ['raw egress timed out instead of being refused', GOOD.replace('egress=ENETUNREACH', 'egress=timeout')],
    ['a Docker socket is present', GOOD.replace('docker_sock=absent', 'docker_sock=present')],
    ['the host home is visible', GOOD.replace('home=absent', 'home=present')],
    ['a non-loopback interface exists', GOOD.replace('ifaces=none', 'ifaces=eth0')],
    ['loopback does not work', GOOD.replace('loopback=ok', 'loopback=ECONNREFUSED')],
    ['a field is missing', GOOD.replace(' docker_sock=absent', '')],
    ['no probe line at all', 'something else'],
  ];
  for (const [what, out] of BAD) {
    test(`fails closed (exit 3, suite never started) when ${what}`, () => {
      const r = run([], { FAKE_PROBE_OUT: out });
      assert.equal(r.status, 3, r.raw);
      assert.match(r.stderr, /refusing to run unsandboxed/, r.raw);
      assert.doesNotMatch(r.stdout, /FAKE_SUITE_RAN/, r.raw);
      assert.equal(r.calls.filter((c) => c[0] === 'run' && c.includes('--test')).length, 0);
    });
  }

  test('fails closed when the probe container exits non-zero, even with a good-looking line', () => {
    const r = run([], { FAKE_PROBE_STATUS: '1' });
    assert.equal(r.status, 3, r.raw);
    assert.doesNotMatch(r.stdout, /FAKE_SUITE_RAN/);
  });

  test('fails closed when the networked image build fails', () => {
    const r = run([], { FAKE_BUILD_STATUS: '1' });
    assert.equal(r.status, 3, r.raw);
    assert.equal(runs(r.calls).length, 0, 'nothing ran');
  });

  test('fails closed when no docker CLI is available', () => {
    const r = run([], { QB_SANDBOX_DOCKER: path.join(tmp, 'nonexistent-dock') });
    assert.equal(r.status, 3, r.raw);
  });

  test('the image: dependencies installed at build time, a root-owned unreadable dummy canary, a non-root runtime user', () => {
    const df = fs.readFileSync(path.join(ROOT, 'scripts', 'offline-container.Dockerfile'), 'utf8');
    assert.match(df, /npm ci/);
    assert.match(df, /chmod 0?600 [^\n]*canary/);
    assert.match(df, /^USER node$/m);
    assert.doesNotMatch(df, /docker\.sock|\.claude|\.docker|ANTHROPIC|TOKEN|--mount=type=secret/);
  });
});

describe('D: docs state the layers truthfully', () => {
  test('agent-sandbox.md names the container job, not the removed unit-sandboxed job, and says the in-process layer is not the boundary', () => {
    const d = fs.readFileSync(SANDBOX_DOC, 'utf8');
    assert.doesNotMatch(d, /unit-sandboxed/);
    assert.match(d, /unit-offline-container/);
    assert.match(d, /--network none/);
    assert.match(d, /qb-test-\*[^\n]*not (a|the) security boundary|not (a|the) security boundary[^\n]*qb-test-\*/);
  });

  test('the incident record keeps the guard unaccepted and records that the sysctl job was removed', () => {
    const d = fs.readFileSync(INCIDENT, 'utf8');
    assert.match(d, /KAN-44 10922/);
    assert.match(d, /not (yet )?accepted|unaccepted/i);
    assert.match(d, /unit-offline-container/);
  });
});

describe('C: inside the offline container (only under npm run test:offline -- --container)', () => {
  const inContainer = process.env.QB_TEST_SANDBOX_MODE === 'container';
  test('no Docker socket, the host home absent, only loopback, not root, no capabilities, no-new-privileges', { skip: !inContainer && 'only inside the offline container' }, () => {
    for (const s of ['/var/run/docker.sock', '/run/docker.sock']) assert.equal(fs.existsSync(s), false, s);
    assert.ok(process.env.QB_TEST_HOST_HOME, 'the host home path is passed (as a name only)');
    assert.equal(fs.existsSync(process.env.QB_TEST_HOST_HOME), false);
    const ifs = Object.entries(os.networkInterfaces()).filter(([, a]) => a.some((x) => !x.internal)).map(([n]) => n);
    assert.deepEqual(ifs, []);
    assert.notEqual(process.getuid(), 0);
    const st = fs.readFileSync('/proc/self/status', 'utf8');
    assert.match(st, /^CapEff:\s*0+$/m);
    assert.match(st, /^NoNewPrivs:\s*1$/m);
    assert.throws(() => fs.readFileSync(process.env.QB_TEST_SANDBOX_CANARY), /EACCES|EPERM/);
    if (process.env.QB_TEST_HOST_CANARY) assert.throws(() => fs.readFileSync(process.env.QB_TEST_HOST_CANARY), /ENOENT/);
  });
});
