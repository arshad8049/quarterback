/**
 * KAN-44 10955 (C2-C4): the pure parts of scripts/candidate-evidence.js, the evidence helper of
 * .github/workflows/candidate-qualification.yml, exercised with fixture input; plus guard checks on the workflow file
 * itself (dispatch only, read-only permissions, no secrets, no retries, no model / sign-in commands).
 *
 * Nothing here runs Docker, git against the network, a model, or any credential path.
 */

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const E = require('../../scripts/candidate-evidence');

const ROOT = path.join(__dirname, '..', '..');
const SHA = '9326980b0e5f3c3e0a1d2b4c6d8e0f1a2b3c4d5e';

// node:test TAP (Node 20, two files): a pass, a skip, a TODO, a failure. Paths are fixtures, not a real home.
const TAP = `TAP version 13
# Subtest: suite A
    # Subtest: passes
    ok 1 - passes
      ---
      duration_ms: 0.346625
      ...
    # Subtest: skipped one
    ok 2 - skipped one # SKIP needs Docker
      ---
      duration_ms: 0.051334
      ...
    1..2
ok 1 - suite A
  ---
  duration_ms: 0.952375
  type: 'suite'
  ...
# Subtest: todo one
not ok 2 - todo one # TODO known defect D-1
  ---
  duration_ms: 0.131208
  location: '/home/runner/work/quarterback/quarterback/cand/test/unit/a.test.js:3:1'
  failureType: 'testCodeFailure'
  error: 'x'
  ...
# Subtest: fails
not ok 3 - fails
  ---
  duration_ms: 0.761166
  location: '/home/runner/work/quarterback/quarterback/cand/test/unit/kan44-10908.test.js:2:1'
  failureType: 'testCodeFailure'
  error: 'boom'
  code: 'ERR_TEST_FAILURE'
  ...
# Subtest: also passes
ok 4 - also passes
  ---
  duration_ms: 0.08
  ...
1..4
# tests 5
# suites 1
# pass 2
# fail 1
# cancelled 0
# skipped 1
# todo 1
# duration_ms 41.051667
`;

const GREEN_TAP = TAP.replace(/# Subtest: fails\nnot ok 3 - fails[\s\S]*?\.\.\.\n/, '').replace('# pass 2', '# pass 3').replace('# fail 1', '# fail 0');

describe('checkSha: the candidate is a full 40-hex commit id', () => {
  test('accepts a full lowercase SHA-1', () => assert.equal(E.checkSha(SHA).ok, true));
  for (const [name, v] of [
    ['short', '9326980'], ['uppercase', SHA.toUpperCase()], ['sha256-length', 'a'.repeat(64)], ['trailing newline', `${SHA}\n`],
    ['branch name', 'main'], ['shell injection', `${SHA.slice(0, 39)};`], ['empty', ''], ['undefined', undefined],
  ]) test(`rejects ${name}`, () => { const r = E.checkSha(v); assert.equal(r.ok, false); assert.ok(r.reason); });
});

describe('parseTap: complete totals and named skips / TODOs / failures', () => {
  test('totals, skipped and todo tests with reasons, failures with file location', () => {
    const t = E.parseTap(TAP);
    assert.equal(t.complete, true);
    assert.deepEqual({ tests: t.tests, suites: t.suites, pass: t.pass, fail: t.fail, cancelled: t.cancelled, skipped: t.skipped, todo: t.todo },
      { tests: 5, suites: 1, pass: 2, fail: 1, cancelled: 0, skipped: 1, todo: 1 });
    assert.deepEqual(t.skipped_tests, [{ name: 'skipped one', reason: 'needs Docker' }]);
    assert.deepEqual(t.todo_tests, [{ name: 'todo one', reason: 'known defect D-1' }]);
    assert.equal(t.failed_tests.length, 1);
    assert.equal(t.failed_tests[0].name, 'fails');
    assert.equal(t.failed_tests[0].file, 'test/unit/kan44-10908.test.js');
    assert.equal(t.failed_tests[0].error, 'boom');
  });
  test('a TAP without the totals is incomplete (a crashed or truncated run)', () => {
    const t = E.parseTap(TAP.split('1..4')[0]);
    assert.equal(t.complete, false);
  });
  test('empty or missing input is incomplete, never a pass', () => {
    for (const v of ['', null, undefined]) assert.equal(E.parseTap(v).complete, false);
  });
});

describe('host parsers', () => {
  test('parseMeminfo', () => {
    const m = E.parseMeminfo('MemTotal:       16365072 kB\nMemFree:         1000 kB\nMemAvailable:   15012345 kB\n');
    assert.deepEqual(m, { mem_total_bytes: 16365072 * 1024, mem_available_bytes: 15012345 * 1024 });
    assert.deepEqual(E.parseMeminfo(''), { mem_total_bytes: null, mem_available_bytes: null });
  });
  test('parseLsmem: total online memory in binary units', () => {
    assert.equal(E.parseLsmem('RANGE ...\n\nMemory block size:       128M\nTotal online memory:      16G\nTotal offline memory:      0B\n'), 16 * 1024 ** 3);
    assert.equal(E.parseLsmem('Total online memory:    15.5G\n'), Math.round(15.5 * 1024 ** 3));
    assert.equal(E.parseLsmem('lsmem: command not found'), null);
  });
  test('parseOsRelease', () => {
    assert.deepEqual(E.parseOsRelease('PRETTY_NAME="Ubuntu 24.04.1 LTS"\nNAME="Ubuntu"\nVERSION_ID="24.04"\nID=ubuntu\n'),
      { id: 'ubuntu', version_id: '24.04', pretty_name: 'Ubuntu 24.04.1 LTS' });
  });
});

function goodFacts(over = {}) {
  return {
    arch: 'x86_64', os_id: 'ubuntu', os_version: '24.04', kernel: '6.8.0-1017-azure',
    cgroup_fs: 'cgroup2fs', docker_cgroup_version: '2', docker_server_version: '27.5.1', docker_operating_system: 'Ubuntu 24.04.1 LTS',
    live_restore: 'false', qb_live_restore: 'disabled', node_version: 'v22.12.0', git_version: 'git version 2.47.1',
    cpu_count: 4, physical_ram_bytes: 16 * 1024 ** 3, mem_total_bytes: 16365072 * 1024, mem_available_bytes: 15e9,
    admission: { ok: true, memory_checked: true, peak: 9807863808, mem_available: 15e9 },
    oom_probe: { oom_killed: true, exit_code: 137 },
    model_credentials_present: [],
    ...over,
  };
}

describe('hostDecision (C2): fail closed', () => {
  test('a qualifying Ubuntu 24.04 x86_64 Docker Engine host', () => {
    const d = E.hostDecision(goodFacts());
    assert.equal(d.ok, true, JSON.stringify(d.checks.filter((c) => !c.ok)));
  });
  for (const [name, over, id] of [
    ['live-restore enabled', { live_restore: 'true' }, 'live_restore_off'],
    ['live-restore unreadable', { live_restore: '' }, 'live_restore_off'],
    ['QB reads live-restore as unknown', { qb_live_restore: 'unknown' }, 'live_restore_off'],
    ['cgroup v1', { cgroup_fs: 'tmpfs' }, 'cgroup_v2'],
    ['Docker on cgroup v1', { docker_cgroup_version: '1' }, 'cgroup_v2'],
    ['arm64', { arch: 'aarch64' }, 'arch'],
    ['Ubuntu 22.04', { os_version: '22.04' }, 'os'],
    ['Docker Desktop', { docker_operating_system: 'Docker Desktop' }, 'docker_engine'],
    ['no Docker server', { docker_server_version: null }, 'docker_engine'],
    ['under 16 GB physical', { physical_ram_bytes: 15e9 }, 'physical_ram'],
    ['admission refused', { admission: { ok: false, reason: 'insufficient_host_resources', needed: 11.9e9, mem_available: 9e9 } }, 'admission'],
    ['admission without a memory reading', { admission: { ok: true, memory_checked: false } }, 'admission'],
    ['no container OOM evidence', { oom_probe: { oom_killed: false, exit_code: 0 } }, 'oom_evidence'],
    ['an untested Node major', { node_version: 'v18.20.0' }, 'node'],
    ['git missing', { git_version: null }, 'git'],
    ['a model credential in the environment', { model_credentials_present: ['ANTHROPIC_API_KEY'] }, 'no_model_credentials'],
  ]) {
    test(`refuses: ${name}`, () => {
      const d = E.hostDecision(goodFacts(over));
      assert.equal(d.ok, false);
      assert.ok(d.checks.some((c) => c.id === id && !c.ok), `${id} should fail: ${JSON.stringify(d.checks)}`);
    });
  }
  test('a missing fact fails closed', () => {
    const f = goodFacts(); delete f.mem_available_bytes; delete f.admission;
    const d = E.hostDecision(f);
    assert.equal(d.ok, false);
    assert.ok(d.checks.some((c) => c.id === 'admission' && !c.ok));
  });
});

describe('securityUnchanged: no AppArmor / sysctl / Docker security weakening during a job', () => {
  const before = { apparmor_enabled: 'Y', 'kernel.apparmor_restrict_unprivileged_userns': '1', docker_security_options: ['name=apparmor', 'name=seccomp,profile=builtin', 'name=cgroupns'] };
  test('unchanged', () => assert.deepEqual(E.securityUnchanged(before, { ...before }), { ok: true, changed: [] }));
  test('a relaxed sysctl is reported', () => {
    const r = E.securityUnchanged(before, { ...before, 'kernel.apparmor_restrict_unprivileged_userns': '0' });
    assert.equal(r.ok, false); assert.deepEqual(r.changed, ['kernel.apparmor_restrict_unprivileged_userns']);
  });
  test('a missing after-reading fails closed', () => assert.equal(E.securityUnchanged(before, null).ok, false));
});

describe('source snapshot: a CONTENT hash, not a path list', () => {
  const entries = [{ path: 'b.js', sha256: 'b'.repeat(64) }, { path: 'a.js', sha256: 'a'.repeat(64) }];
  test('order-independent and content-sensitive', () => {
    const d1 = E.snapshotDigest(entries), d2 = E.snapshotDigest([...entries].reverse());
    assert.equal(d1.sha256, d2.sha256);
    assert.equal(d1.files, 2);
    assert.match(d1.sha256, /^[0-9a-f]{64}$/);
    assert.match(d1.list, /^a{64} {2}a\.js\nb{64} {2}b\.js\n$/);
    const d3 = E.snapshotDigest([{ path: 'a.js', sha256: 'c'.repeat(64) }, entries[0]]);
    assert.notEqual(d3.sha256, d1.sha256);
  });
  test('parseOfflineManifest: archived and excluded paths, head', () => {
    const m = E.parseOfflineManifest(`# qb offline snapshot manifest (KAN-44 10931): x\n# head ${SHA} (tracked paths with their working-tree content); archived 2, excluded 1\n+ a.js\n+ "we\\tird"\n- intent/.env.example\tenv file\n`);
    assert.equal(m.head, SHA);
    assert.deepEqual(m.included, ['a.js', 'we\tird']);
    assert.deepEqual(m.excluded, [{ path: 'intent/.env.example', rule: 'env file' }]);
  });
  test('parseOfflineProbe: the established sandbox and its probe answers', () => {
    const p = E.parseOfflineProbe('x\ntest-offline: sandbox established (container): canary=EACCES host_canary=ENOENT docker_sock=absent home=absent ifaces=none egress=ENETUNREACH loopback=ok\ny');
    assert.equal(p.established, true);
    assert.equal(p.mode, 'container');
    assert.equal(p.probe.egress, 'ENETUNREACH');
    const bad = E.parseOfflineProbe('test-offline: probe rejected: egress=connected (PROBE ...)\ntest-offline: refusing to run unsandboxed: no sandbox');
    assert.equal(bad.established, false);
    assert.equal(E.parseOfflineProbe('').established, false);
  });
});

describe('redact', () => {
  test('home paths, emails and token shapes; SHAs untouched', () => {
    const out = E.redact(`/home/runner/work/x and /Users/somebody/Desktop/y; mail someone@example.com; sk-ant-api03-ABCdef123456789; ghp_abcdefghijklmnopqrstuvwxyz0123456789; Authorization: Bearer abcdefghijklmnop1234; ${SHA}`);
    assert.doesNotMatch(out, /\/home\/runner|\/Users\/somebody|someone@example\.com|sk-ant-api03-ABC|ghp_abcdef|abcdefghijklmnop1234/);
    assert.match(out, /~\/work\/x/);
    assert.match(out, new RegExp(SHA));
  });
});

describe('auditSummary, cleanupState, stepResult', () => {
  test('npm audit counts by severity', () => {
    const a = E.auditSummary(JSON.stringify({ auditReportVersion: 2, vulnerabilities: { zod: { severity: 'moderate' } }, metadata: { vulnerabilities: { info: 0, low: 0, moderate: 1, high: 0, critical: 0, total: 1 } } }));
    assert.deepEqual(a.counts, { info: 0, low: 0, moderate: 1, high: 0, critical: 0, total: 1 });
    assert.deepEqual(a.packages, ['zod']);
    assert.ok(E.auditSummary('not json').error);
  });
  test('leftover QB containers / volumes / networks are unresolved state; the qualification OOM probe is not', () => {
    const ps = [JSON.stringify({ ID: 'c1', Names: 'qb-run1-workload', Labels: 'qb.run=run1,qb.role=workload', State: 'exited' }),
      JSON.stringify({ ID: 'c2', Names: 'probe', Labels: 'qb.qualification=oom-probe', State: 'exited' }),
      JSON.stringify({ ID: 'c3', Names: 'other', Labels: '', State: 'running' })].join('\n');
    const vol = JSON.stringify({ Name: 'qb-claude-auth', Labels: 'qb.auth=1' });
    const r = E.cleanupState(ps, vol, '');
    assert.equal(r.ok, false);
    assert.deepEqual(r.qb_containers.map((c) => c.ID), ['c1']);
    assert.equal(r.auth_volume_present, true);
    assert.deepEqual(E.cleanupState('', '', '').ok, true);
  });
  test('stepResult: every recorded exit code must be 0', () => {
    assert.equal(E.stepResult({ build: 0, compare: 0 }).status, 'pass');
    assert.equal(E.stepResult({ build: 0, compare: 1 }).status, 'fail');
    assert.equal(E.stepResult({}).status, 'fail');
    assert.equal(E.stepResult({ build: 'x' }).status, 'fail');
  });
});

const ALL_REGRESSION_FILES = [
  'test/unit/kan107-foundation.test.js', 'test/unit/kan107-consistency.test.js', 'test/unit/kan107-10933.test.js',
  'test/unit/kan107-seed-infra-reason.test.js',
  'test/unit/kan44-10876.test.js', 'test/unit/kan44-10885.test.js', 'test/unit/kan44-10894.test.js', 'test/unit/kan44-10908.test.js',
  'test/unit/offline-credential-guard-v4.test.js',
  'test/unit/kan96-oom-producer.test.js', 'test/unit/kan44-live-restore.test.js',
  'test/daemon/qb02-docker-stop.test.js', 'test/integration/qb02-sandbox-lifecycle.test.js',
];

describe('regressionCoverage: KAN-107 / KAN-119 / #41 and the rest are present and green', () => {
  test('all present, none failed', () => {
    const r = E.regressionCoverage([...ALL_REGRESSION_FILES, 'test/unit/other.test.js'], []);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.ok(r.groups['KAN-107'].present.includes('test/unit/kan107-consistency.test.js'));
    assert.ok(!r.groups['KAN-107'].present.includes('test/unit/kan107-seed-infra-reason.test.js'), 'the KAN-119 file is not counted as KAN-107');
  });
  test('a missing KAN-119 file fails', () => {
    const r = E.regressionCoverage(ALL_REGRESSION_FILES.filter((f) => !/seed-infra/.test(f)), []);
    assert.equal(r.ok, false);
    assert.deepEqual(r.groups['KAN-119'].missing, ['test/unit/kan107-seed-infra-reason.test.js']);
  });
  test('a failure located in a #41 file fails that group', () => {
    const r = E.regressionCoverage(ALL_REGRESSION_FILES, [{ name: 'x', file: 'test/unit/kan44-10908.test.js' }]);
    assert.equal(r.ok, false);
    assert.equal(r.groups['#41'].failed.length, 1);
  });
});

function goodJobs() {
  const checkout = { head: SHA, expected: SHA, clean: true, source: { sha256: 'd'.repeat(64), files: 900 }, git_archive_sha256: 'e'.repeat(64) };
  const host = { ok: true, facts: goodFacts(), checks: [] };
  const sec = { apparmor_enabled: 'Y' };
  const job = (name, taps, extra = {}) => ({
    name, checkout, host_before: { ...host, security: sec }, host_after: { ...host, security: sec },
    taps: Object.fromEntries(taps.map((l) => [l, E.parseTap(GREEN_TAP)])), cleanup: { ok: true, qb_containers: [], qb_volumes: [], qb_networks: [] }, extra,
  });
  return [
    job('preflight', [], { files: ALL_REGRESSION_FILES }),
    job('unit-node20', ['unit']), job('unit-node22', ['unit']), job('unit-node24', ['unit']),
    job('offline-container', ['unit-offline'], { offline: { probe: { established: true, mode: 'container' }, snapshot: { sha256: 'f'.repeat(64) } } }),
    job('integration', ['integration', 'daemon']),
    job('bench', [], { bench: { status: 'pass' } }),
    job('onboarding', [], { onboarding: { status: 'pass' } }),
    job('audit-docs', [], { audit: { root: { counts: { total: 0 } } }, docs: { status: 'not_available' } }),
  ];
}
const META = { candidate_sha: SHA, run_id: '123', run_attempt: '1', workflow_sha: 'a'.repeat(40), repository: 'owner/repo' };

describe('assembleReport: one verdict over C2-C4', () => {
  test('everything green: pass, with skips / TODOs listed as attention, not hidden', () => {
    const r = E.assembleReport(goodJobs(), META);
    assert.equal(r.verdict, 'pass', JSON.stringify(r.failures));
    assert.equal(r.candidate_sha, SHA);
    assert.ok(r.attention.some((a) => /skipped/.test(a)), JSON.stringify(r.attention));
    assert.ok(r.attention.some((a) => /todo/i.test(a)));
    assert.ok(r.attention.some((a) => /doc/i.test(a)), 'no doc/link check script is recorded as attention');
    assert.equal(r.totals.fail, 0);
  });
  const mutate = (fn) => { const j = goodJobs(); fn(j); return E.assembleReport(j, META); };
  for (const [name, fn, re] of [
    ['a job is missing', (j) => j.splice(j.findIndex((x) => x.name === 'integration'), 1), /integration/],
    ['a job tested another commit', (j) => { j[1].checkout = { ...j[1].checkout, head: 'b'.repeat(40) }; }, /unit-node20/],
    ['a dirty checkout', (j) => { j[2].checkout = { ...j[2].checkout, clean: false }; }, /unit-node22/],
    ['a different source snapshot', (j) => { j[3].checkout = { ...j[3].checkout, source: { sha256: '0'.repeat(64) } }; }, /source/],
    ['a test failure', (j) => { j[5].taps.integration = E.parseTap(TAP); }, /integration/],
    ['an incomplete TAP', (j) => { j[5].taps.daemon = E.parseTap(''); }, /daemon/],
    ['a missing TAP', (j) => { delete j[4].taps['unit-offline']; }, /unit-offline/],
    ['a host that does not qualify', (j) => { j[5].host_before = { ...j[5].host_before, ok: false }; }, /host/],
    ['a security setting changed', (j) => { j[5].host_after = { ...j[5].host_after, security: { apparmor_enabled: 'N' } }; }, /security/],
    ['leftover QB state', (j) => { j[5].cleanup = { ok: false, qb_containers: [{ ID: 'c1' }], qb_volumes: [], qb_networks: [] }; }, /cleanup/],
    ['the offline probe was not established', (j) => { j[4].extra.offline.probe.established = false; }, /offline/],
    ['the benchmark did not reproduce', (j) => { j[6].extra.bench.status = 'fail'; }, /bench/],
    ['the onboarding rehearsal failed', (j) => { j[7].extra.onboarding.status = 'fail'; }, /onboarding/],
    ['a regression file is missing', (j) => { j[0].extra.files = ALL_REGRESSION_FILES.slice(1); }, /KAN-107/],
  ]) {
    test(`fail: ${name}`, () => {
      const r = mutate(fn);
      assert.equal(r.verdict, 'fail');
      assert.ok(r.failures.some((f) => re.test(f)), JSON.stringify(r.failures));
    });
  }
  test('a re-run attempt is a retry: fail', () => {
    const r = E.assembleReport(goodJobs(), { ...META, run_attempt: '2' });
    assert.equal(r.verdict, 'fail');
    assert.ok(r.failures.some((f) => /attempt/.test(f)));
  });
  test('the candidate SHA in the report must be valid', () => {
    assert.equal(E.assembleReport(goodJobs(), { ...META, candidate_sha: 'main' }).verdict, 'fail');
  });
  test('audit advisories are attention, not failure', () => {
    const j = goodJobs(); j[8].extra.audit = { root: { counts: { moderate: 1, total: 1 } } };
    const r = E.assembleReport(j, META);
    assert.equal(r.verdict, 'pass');
    assert.ok(r.attention.some((a) => /audit/.test(a)));
  });
  test('renderMarkdown names the verdict, the SHA, every job and the skip/todo totals', () => {
    const md = E.renderMarkdown(E.assembleReport(goodJobs(), META));
    assert.match(md, /Verdict: \*\*PASS\*\*/);
    assert.match(md, new RegExp(SHA));
    for (const j of goodJobs()) assert.match(md, new RegExp(j.name));
    assert.match(md, /skipped/i);
    assert.match(md, /todo/i);
  });
});

describe('the workflow file (guards)', () => {
  const file = path.join(ROOT, '.github', 'workflows', 'candidate-qualification.yml');
  const src = fs.readFileSync(file, 'utf8');
  const code = src.split('\n').filter((l) => !/^\s*#/.test(l)).map((l) => l.replace(/\s+#.*$/, '')).join('\n');
  test('workflow_dispatch only, with a required candidate_sha', () => {
    const on = /^on:\n([\s\S]*?)\n(?=\S)/m.exec(code)[1];
    assert.match(on, /^ {2}workflow_dispatch:/m);
    assert.doesNotMatch(on, /^ {2}(push|pull_request|pull_request_target|schedule|workflow_run|repository_dispatch):/m);
    assert.match(on, /candidate_sha:\n(?:\s+.*\n)*?\s+required: true/);
  });
  test('read-only permissions, no secrets, no retries, no continue-on-error', () => {
    assert.match(code, /^permissions:\n {2}contents: read\n+(?=\S)/m);
    assert.doesNotMatch(code, /secrets\./);
    assert.doesNotMatch(code, /continue-on-error/);
    assert.doesNotMatch(code, /retry|rerun/i);
  });
  test('no model, sign-in or real-agent commands', () => {
    assert.doesNotMatch(code, /\bollama\b|11434|qb auth|auth login|--agent claude-code|credentialsForRun|api\/generate/i);
    assert.doesNotMatch(code, /qb31-walkthrough\.sh/);
  });
  test('every test step runs from the candidate checkout and the report job runs last over every job', () => {
    assert.match(code, /npm run test:ci/);
    assert.match(code, /npm run test:offline -- --container --ci/);
    assert.match(code, /npm run test:integration:ci/);
    assert.match(code, /npm run test:daemon:ci/);
    assert.match(code, /qb30-reproduce-check\.js/);
    assert.match(code, /node: \[20, 22, 24\]/);
    assert.match(code, /candidate-report/);
  });
});
