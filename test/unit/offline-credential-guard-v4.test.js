/**
 * Offline credential guard v4: KAN-44 10931 (senior review of v3: the container build context was not guaranteed
 * credential-free).
 *
 *   T  The build context of `scripts/test-offline.sh --container` is a TRACKED-ONLY snapshot of the repository
 *      (`git ls-files`, index paths only): an ignored .env, an untracked credentials.json and untracked .claude/
 *      content (agent worktrees, local settings) never enter the archive sent to `docker build`.
 *   F  Fail closed (exit 3, no `docker build`, no `docker run`) when the snapshot cannot be enumerated: git fails, the
 *      root is not a git repository, the root is not the top of its repository, or nothing is tracked. There is no
 *      fallback to a recursive copy of the filesystem.
 *   X  A reviewed denylist of credential / local-state paths is EXCLUDED from the archive even when tracked by
 *      accident (each exclusion is reported), while the intended tracked source and dummy test fixtures stay
 *      (positive control, including near-miss names).
 *   M  A snapshot manifest: the archived path count on stderr; with --ci, offline-snapshot-manifest.txt in the root,
 *      listing exactly the archived paths and the excluded ones.
 *   B  The build passes no host credential: no --secret, no build arg other than the base image, no .npmrc; the
 *      Dockerfile and docs call the build phase networked and the denylist defense in depth.
 *
 * Every repository here is a temp git repository holding DUMMY sentinel files (never this repository's files, never a
 * real credential). Every Docker call goes to a recording stand-in that saves the build context it receives.
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const RUNNER = path.join(ROOT, 'scripts', 'test-offline.sh');
const DOCKERFILE = path.join(ROOT, 'scripts', 'offline-container.Dockerfile');
const SANDBOX_DOC = path.join(ROOT, 'docs', 'security', 'agent-sandbox.md');
const INCIDENT = path.join(ROOT, 'docs', 'review', 'incidents', '2026-11-28-live-auth-call.md');
const GOOD = 'PROBE canary=EACCES host_canary=ENOENT egress=ENETUNREACH docker_sock=absent home=absent ifaces=none loopback=ok';
const IMAGE_TAG = 'qb-offline-unit:v4-test';
const MANIFEST = 'offline-snapshot-manifest.txt';
const sentinel = (name) => `QB-V4-DUMMY-SENTINEL-${name}-not-a-secret`;

// git for the temp repositories only: no global or system config (no signing, no hooks from the host)
const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_COMMON_DIR']) delete GIT_ENV[k];
function git(cwd, ...args) {
  const r = spawnSync('git', ['-c', 'user.name=qb-v4', '-c', 'user.email=qb-v4@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', env: GIT_ENV });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
}
function put(root, rel, content) {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), content);
}

// Intended tracked source and dummy fixtures: must be archived (positive control, with near-miss names)
const KEEP = [
  'package.json',
  'lib/index.js',
  'lib/key.js',
  'lib/keys/rotate.js',
  'docs/credentials.md',
  'test/unit/a.test.js',
  'test/fixtures/dummy-fixture.json',
  'test/helpers/preload-credentials-probe.js',
  'scripts/offline-container.Dockerfile',
];
// Tracked by accident: must never be archived (the reviewed denylist)
const TRACKED_DENIED = [
  '.env',
  '.env.test-sentinel',
  'app/.env.local',
  'config/credentials.json',
  'config/Credentials.prod.json',
  'deploy/server.pem',
  'certs/Server.PEM',
  'deploy/tls.key',
  'deploy/bundle.p12',
  'deploy/bundle.pfx',
  'keys/id_rsa',
  'keys/id_ed25519.pub',
  '.npmrc',
  'pkg/.npmrc',
  '.netrc',
  '.git-credentials',
  '.aws/config',
  '.ssh/known_hosts',
  '.docker/config.json',
  '.claude/settings.json',
  'sub/.claude/worktrees/wt/lib/index.js',
];

/** A temp git repository: KEEP and TRACKED_DENIED tracked; an ignored .env-like file and untracked local state. */
function makeRepo(base) {
  const repo = fs.mkdtempSync(path.join(base, 'repo-'));
  git(repo, 'init', '-q');
  put(repo, '.gitignore', 'node_modules/\n.env.ignored\n.env.*.ignored\n.claude/worktrees/\n*.tap\n');
  for (const f of KEEP) put(repo, f, f.endsWith('.json') ? `{"dummy": "tracked ${f}"}\n` : `// dummy tracked source ${f}\n`);
  for (const f of TRACKED_DENIED) put(repo, f, `${sentinel(`tracked:${f}`)}\n`);
  git(repo, 'add', '.gitignore', ...KEEP);
  git(repo, 'add', '-f', ...TRACKED_DENIED);
  git(repo, 'commit', '-q', '-m', 'dummy repository');
  // ignored, and untracked-but-not-ignored, local state
  put(repo, '.env.ignored', `${sentinel('ignored-env')}\n`);
  put(repo, '.env.prod.ignored', `${sentinel('ignored-env-prod')}\n`);
  put(repo, 'credentials.json', `${sentinel('untracked-credentials')}\n`);
  put(repo, 'lib/untracked-note.js', `${sentinel('untracked-source')}\n`);
  put(repo, '.claude/settings.local.json', `${sentinel('untracked-claude-settings')}\n`);
  put(repo, '.claude/worktrees/agent-x/lib/index.js', `${sentinel('claude-worktree')}\n`);
  put(repo, 'node_modules/dep/index.js', `${sentinel('node-modules')}\n`);
  return repo;
}

describe('KAN-44 10931: the container build context is a tracked-only, denylisted snapshot', () => {
  let tmp; let fake;
  before(() => {
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'qb-offline-v4-')));
    fake = path.join(tmp, 'fakedock');
    // Records every call (base64 per argument) and saves the build context it receives on stdin. Never contacts anything.
    fs.writeFileSync(fake, `#!/usr/bin/env bash
{ echo CALL; for a in "$@"; do printf '%s' "$a" | base64 | tr -d '\\n'; echo; done; echo END; } >> "$FAKE_DOCKER_LOG"
case "$1" in
  build) cat > "$FAKE_CONTEXT_OUT"; exit 0 ;;
  image) echo "sha256:0000000000000000000000000000000000000000000000000000000000000000"; exit 0 ;;
  run)
    for a in "$@"; do if [ "$a" = "--test" ]; then echo FAKE_SUITE_RAN; exit 0; fi; done
    printf '%s\\n' "$FAKE_PROBE_OUT"; exit 0 ;;
  *) exit 0 ;;
esac
`, { mode: 0o755 });
  });
  after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  function run(root, extraArgs = [], env = {}) {
    const id = Math.random().toString(36).slice(2);
    const log = path.join(tmp, `log-${id}`);
    const ctx = path.join(tmp, `context-${id}.tar`);
    fs.writeFileSync(log, '');
    const r = spawnSync('bash', [RUNNER, '--container', '--skip-prepare', ...extraArgs, 'test/unit/a.test.js'], {
      cwd: root, encoding: 'utf8', timeout: 120_000,
      env: { ...process.env, QB_OFFLINE_ROOT: root, QB_SANDBOX_DOCKER: fake, QB_OFFLINE_IMAGE_TAG: IMAGE_TAG, FAKE_DOCKER_LOG: log, FAKE_CONTEXT_OUT: ctx, FAKE_PROBE_OUT: GOOD, ...env },
    });
    const calls = [];
    let cur = null;
    for (const line of fs.readFileSync(log, 'utf8').split('\n')) {
      if (line === 'CALL') cur = [];
      else if (line === 'END') { calls.push(cur); cur = null; } else if (cur) cur.push(Buffer.from(line, 'base64').toString('utf8'));
    }
    let archive = null; let entries = null;
    if (fs.existsSync(ctx)) {
      archive = fs.readFileSync(ctx);
      const t = spawnSync('tar', ['-tf', ctx], { encoding: 'utf8' });
      assert.equal(t.status, 0, `the build context is a tar archive: ${t.stderr}`);
      entries = t.stdout.split('\n').filter(Boolean).map((e) => e.replace(/^\.\//, '')).filter((e) => !e.endsWith('/')).sort();
    }
    return { status: r.status, stdout: r.stdout, stderr: r.stderr, calls, archive, entries, raw: `status ${r.status}\nstdout:\n${r.stdout}\nstderr:\n${r.stderr}` };
  }
  const builds = (r) => r.calls.filter((c) => c[0] === 'build');
  const dockerRuns = (r) => r.calls.filter((c) => c[0] === 'run');
  function assertRefusedBeforeBuild(r) {
    assert.equal(r.status, 3, r.raw);
    assert.match(r.stderr, /refusing to run unsandboxed/, r.raw);
    assert.equal(builds(r).length, 0, `no docker build on refusal\n${r.raw}`);
    assert.equal(dockerRuns(r).length, 0, 'no docker run on refusal');
    assert.equal(r.archive, null, 'no build context was sent');
    assert.doesNotMatch(r.stdout, /FAKE_SUITE_RAN/);
  }

  describe('T + X: what the archive holds', () => {
    let repo; let r;
    before(() => { repo = makeRepo(tmp); r = run(repo, ['--ci']); });

    test('the run succeeds and sends exactly one build context on stdin', () => {
      assert.equal(r.status, 0, r.raw);
      assert.equal(builds(r).length, 1, r.raw);
      assert.ok(builds(r)[0].includes('-'), 'the context comes on stdin');
      assert.ok(r.entries, 'a context archive was captured');
    });

    test('positive control: the intended tracked source and dummy fixtures are in the archive', () => {
      for (const f of [...KEEP, '.gitignore']) assert.ok(r.entries.includes(f), `missing ${f}: ${r.entries.join(', ')}`);
    });

    test('the archive is exactly the tracked files minus the denylist (no untracked file, nothing else)', () => {
      assert.deepEqual(r.entries, [...KEEP, '.gitignore'].sort());
    });

    test('an ignored .env never enters the archive', () => {
      assert.ok(!r.entries.some((e) => /\.env/.test(e)), r.entries.join(', '));
      assert.ok(!r.archive.includes(sentinel('ignored-env')));
      assert.ok(!r.archive.includes(sentinel('ignored-env-prod')));
    });

    test('an untracked (not ignored) credentials.json and untracked source never enter the archive', () => {
      assert.ok(!r.entries.includes('credentials.json'));
      assert.ok(!r.entries.includes('lib/untracked-note.js'));
      assert.ok(!r.archive.includes(sentinel('untracked-credentials')));
      assert.ok(!r.archive.includes(sentinel('untracked-source')));
    });

    test('untracked .claude/ state (agent worktrees, local settings) and node_modules never enter the archive', () => {
      assert.ok(!r.entries.some((e) => e.split('/').includes('.claude')), r.entries.join(', '));
      assert.ok(!r.entries.some((e) => e.split('/').includes('node_modules')), r.entries.join(', '));
      for (const s of ['untracked-claude-settings', 'claude-worktree', 'node-modules']) assert.ok(!r.archive.includes(sentinel(s)), s);
    });

    test('credential / local-state paths tracked by accident are excluded, every one of them', () => {
      for (const f of TRACKED_DENIED) {
        assert.ok(!r.entries.includes(f), `${f} was archived`);
        assert.ok(!r.archive.includes(sentinel(`tracked:${f}`)), `${f} content was archived`);
      }
    });

    test('each excluded tracked path is reported on stderr', () => {
      for (const f of TRACKED_DENIED) assert.ok(r.stderr.includes(f), `exclusion of ${f} not reported\n${r.stderr}`);
    });

    test('M: the archived path count is printed', () => {
      const m = /snapshot: (\d+) tracked files? archived, (\d+) excluded/.exec(r.stderr);
      assert.ok(m, r.stderr);
      assert.equal(Number(m[1]), r.entries.length);
      assert.equal(Number(m[2]), TRACKED_DENIED.length);
    });

    test('M: with --ci, the manifest lists exactly the archived paths and the excluded ones', () => {
      const p = path.join(repo, MANIFEST);
      assert.ok(fs.existsSync(p), `${MANIFEST} written to the --ci output location`);
      const lines = fs.readFileSync(p, 'utf8').split('\n');
      const inc = lines.filter((l) => l.startsWith('+ ')).map((l) => l.slice(2)).sort();
      const exc = lines.filter((l) => l.startsWith('- ')).map((l) => l.slice(2).split('\t')[0]).sort();
      assert.deepEqual(inc, r.entries);
      assert.deepEqual(exc, [...TRACKED_DENIED].sort());
      assert.ok(!fs.readFileSync(p, 'utf8').includes('QB-V4-DUMMY-SENTINEL'), 'the manifest lists paths, never contents');
    });
  });

  describe('F: fail closed before any docker build when the snapshot cannot be enumerated', () => {
    test('a forced git failure (git on PATH exits non-zero): exit 3, no build, no fallback copy', () => {
      const repo = makeRepo(tmp);
      const bin = fs.mkdtempSync(path.join(tmp, 'failgit-'));
      fs.writeFileSync(path.join(bin, 'git'), '#!/bin/sh\necho "forced git failure (test stand-in)" >&2\nexit 128\n', { mode: 0o755 });
      const r = run(repo, [], { PATH: `${bin}:${process.env.PATH}` });
      assertRefusedBeforeBuild(r);
    });

    test('the root is not a git repository (a plain directory with an .env and a credentials.json): exit 3, no build', () => {
      const dir = fs.mkdtempSync(path.join(tmp, 'plain-'));
      put(dir, 'package.json', '{}\n');
      put(dir, '.env', `${sentinel('plain-env')}\n`);
      put(dir, 'credentials.json', `${sentinel('plain-credentials')}\n`);
      const r = run(dir, [], { GIT_CEILING_DIRECTORIES: tmp });
      assertRefusedBeforeBuild(r);
    });

    test('the root is a subdirectory of a repository, not its top: exit 3, no build', () => {
      const repo = makeRepo(tmp);
      const r = run(path.join(repo, 'lib'));
      assertRefusedBeforeBuild(r);
    });

    test('nothing tracked (an empty snapshot): exit 3, no build', () => {
      const repo = fs.mkdtempSync(path.join(tmp, 'empty-'));
      git(repo, 'init', '-q');
      put(repo, 'credentials.json', `${sentinel('empty-repo-credentials')}\n`);
      const r = run(repo);
      assertRefusedBeforeBuild(r);
    });

    test('a GIT_DIR / GIT_INDEX_FILE in the caller environment cannot redirect the snapshot', () => {
      const repo = makeRepo(tmp);
      const r = run(repo, [], { GIT_DIR: path.join(tmp, 'nonexistent-git-dir'), GIT_INDEX_FILE: path.join(tmp, 'nonexistent-index') });
      assert.equal(r.status, 0, r.raw);
      assert.deepEqual(r.entries, [...KEEP, '.gitignore'].sort());
    });
  });

  describe('B: the networked build gets no host credential; docs state the limits', () => {
    const script = () => fs.readFileSync(RUNNER, 'utf8');
    test('the runner has no recursive filesystem fallback and builds from the tracked list only', () => {
      const s = script();
      assert.doesNotMatch(s, /readdirSync/, 'no recursive filesystem walk');
      assert.doesNotMatch(s, /ls-files[^\n]*(-o\b|--others|-co\b)/, 'no untracked files in the snapshot');
    });

    test('the build call passes no secret, no build arg other than the base image, no .npmrc', () => {
      const repo = makeRepo(tmp);
      const r = run(repo);
      assert.equal(r.status, 0, r.raw);
      const b = builds(r)[0];
      assert.ok(!b.some((a) => /^--secret|^--ssh/.test(a)), b.join(' '));
      const args = b.flatMap((a, i) => (a === '--build-arg' ? [b[i + 1]] : a.startsWith('--build-arg=') ? [a.slice(12)] : []));
      assert.deepEqual(args.map((a) => a.split('=')[0]), ['NODE_IMAGE']);
      assert.ok(!b.join(' ').includes('npmrc'));
    });

    test('the Dockerfile copies only the snapshot, names the build networked, and takes no secret', () => {
      const df = fs.readFileSync(DOCKERFILE, 'utf8');
      assert.doesNotMatch(df, /untracked/i);
      assert.match(df, /tracked-only/i);
      assert.match(df, /networked/i);
      assert.doesNotMatch(noComments(df), /--mount=type=secret|--mount=type=ssh|npmrc|ARG [A-Z_]*(TOKEN|KEY|SECRET|PASSWORD|AUTH)/i);
    });

    test('the docs describe a tracked-only snapshot, the denylist as defense in depth, and the networked build', () => {
      for (const p of [SANDBOX_DOC, INCIDENT]) {
        const d = fs.readFileSync(p, 'utf8');
        assert.match(d, /KAN-44 10931/, p);
        assert.match(d, /tracked-only/i, p);
        assert.match(d, /denylist/i, p);
        assert.match(d, /defen[cs]e in depth/i, p);
        assert.match(d, /not (a )?proo?f|does not prove|cannot prove/i, p);
        assert.match(d, /offline-snapshot-manifest\.txt/, p);
        assert.doesNotMatch(d, /untracked-but-not-ignored files, without/i, p);
      }
    });
  });
});

function noComments(t) { return t.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n'); }
