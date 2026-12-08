/**
 * KAN-44 10955 (C2-C4) + 10969 rulings E2-E7 and corrections 1-5: the pure parts of scripts/candidate-evidence.js, the
 * evidence helper of .github/workflows/candidate-qualification.yml, exercised with fixture input; the workflow-owned
 * test reporter and suite runner against throwaway node:test fixtures; and guard checks on the workflow file itself
 * (dispatch only, read-only permissions, no secrets, no retries, pinned actions, no model / sign-in commands).
 *
 * Nothing here runs Docker, git against the network, a model, or any credential path. The only subprocesses are
 * `node --test` on temporary fixture files and `git` on a temporary local repository.
 */

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const E = require('../../scripts/candidate-evidence');

const ROOT = path.join(__dirname, '..', '..');
const SHA = '9326980b0e5f3c3e0a1d2b4c6d8e0f1a2b3c4d5e';
const WF_SHA = 'a'.repeat(40);
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
const tmpdir = (tag) => fs.mkdtempSync(path.join(os.tmpdir(), `qb-kan44-${tag}-`));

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

// No failure; still one skip ("skipped one") and one TODO.
const GREEN_TAP = TAP.replace(/# Subtest: fails\nnot ok 3 - fails[\s\S]*?\.\.\.\n/, '').replace('# pass 2', '# pass 3').replace('# fail 1', '# fail 0');
// "skipped one" ran and passed; the TODO remains.
const RAN_TAP = GREEN_TAP.replace('ok 2 - skipped one # SKIP needs Docker', 'ok 2 - skipped one').replace('# pass 3', '# pass 4').replace('# skipped 1', '# skipped 0');
// Nothing skipped, nothing TODO (what a required integration / daemon suite must look like).
const PLAIN_TAP = RAN_TAP.replace(/# Subtest: todo one\nnot ok 2 - todo one[\s\S]*?\.\.\.\n/, '').replace('# todo 1', '# todo 0');

// A fixture allowlist: the skip is allowed on Node 20 only and must run on Node 22; the TODO is allowed in unit suites.
const ALLOW = {
  schema: 'qb-candidate-unit-skip-allowlist/1', version: 1,
  entries: [
    { kind: 'skip', name: 'skipped one', file: 'test/unit/a.test.js', reason_match: '^needs Docker$', suites: ['unit-node20/unit'], required_in: ['unit-node22/unit'], why: 'fixture: only meaningful with Docker' },
    { kind: 'todo', name: 'todo one', file: 'test/unit/a.test.js', reason_match: '^known defect D-1$', suites: ['unit-node20/unit', 'unit-node22/unit', 'unit-node24/unit', 'offline-container/unit-offline'], why: 'fixture: known defect D-1' },
  ],
};

describe('checkSha: the candidate is a full 40-hex commit id', () => {
  test('accepts a full lowercase SHA-1', () => assert.equal(E.checkSha(SHA).ok, true));
  for (const [name, v] of [
    ['short', '9326980'], ['uppercase', SHA.toUpperCase()], ['sha256-length', 'a'.repeat(64)], ['trailing newline', `${SHA}\n`],
    ['branch name', 'main'], ['shell injection', `${SHA.slice(0, 39)};`], ['empty', ''], ['undefined', undefined],
  ]) test(`rejects ${name}`, () => { const r = E.checkSha(v); assert.equal(r.ok, false); assert.ok(r.reason); });
});

describe('parseTap: complete totals and named skips / TODOs / failures / passes', () => {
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
  test('passed test names are recorded (execution evidence by name), skips / TODOs / failures are not among them', () => {
    const t = E.parseTap(TAP);
    assert.ok(t.passed_tests.includes('passes'));
    assert.ok(t.passed_tests.includes('also passes'));
    for (const n of ['skipped one', 'todo one', 'fails']) assert.ok(!t.passed_tests.includes(n), n);
    assert.ok(E.parseTap(RAN_TAP).passed_tests.includes('skipped one'));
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
  test('parseLsmem: exact bytes from `lsmem --bytes`; a unit-suffixed (rounded) total is marked inexact', () => {
    assert.deepEqual(E.parseLsmem('RANGE ...\n\nMemory block size:       134217728\nTotal online memory:      17179869184\nTotal offline memory:      0\n'), { bytes: 17179869184, exact: true });
    assert.deepEqual(E.parseLsmem('Total online memory:      16G\n'), { bytes: 16 * 1024 ** 3, exact: false });
    assert.deepEqual(E.parseLsmem('Total online memory:    15.5G\n'), { bytes: Math.round(15.5 * 1024 ** 3), exact: false });
    assert.equal(E.parseLsmem('lsmem: command not found'), null);
  });
  test('parseOsRelease', () => {
    assert.deepEqual(E.parseOsRelease('PRETTY_NAME="Ubuntu 24.04.1 LTS"\nNAME="Ubuntu"\nVERSION_ID="24.04"\nID=ubuntu\n'),
      { id: 'ubuntu', version_id: '24.04', pretty_name: 'Ubuntu 24.04.1 LTS' });
  });
});

describe('E2: "16 GB physical" is 16,000,000,000 bytes (decimal), recorded exactly, never rounded up', () => {
  test('the threshold is decimal 16e9 bytes, not 16 GiB', () => {
    assert.equal(E.PHYSICAL_RAM_MIN, 16_000_000_000);
    assert.notEqual(E.PHYSICAL_RAM_MIN, 16 * 1024 ** 3);
  });
  test('ramReading: exact bytes plus GB and GiB, truncated (never rounded up)', () => {
    assert.deepEqual(E.ramReading(16_000_000_000), { bytes: 16_000_000_000, gb: 16, gib: 14.9 });
    const r = E.ramReading(15_999_999_999);
    assert.equal(r.bytes, 15_999_999_999);
    assert.equal(r.gb, 15.99, 'never rounded up to 16.00');
    assert.deepEqual(E.ramReading(16 * 1024 ** 3), { bytes: 17179869184, gb: 17.17, gib: 16 });
    assert.equal(E.ramReading(null), null);
  });
  test('15,999,999,999 bytes fails; exactly 16e9 and 16 GiB pass; the value records bytes, GB and GiB', () => {
    const at = (b) => E.hostDecision(goodFacts({ physical_ram_bytes: b })).checks.find((c) => c.id === 'physical_ram');
    assert.equal(at(15_999_999_999).ok, false);
    assert.equal(at(16_000_000_000).ok, true);
    assert.equal(at(16 * 1024 ** 3).ok, true);
    const v = String(at(15_999_999_999).value);
    assert.match(v, /15999999999 bytes/);
    assert.match(v, /15\.99 GB/);
    assert.match(v, /14\.9\d? GiB/);
    assert.doesNotMatch(v, /16(\.0+)? GB/);
  });
  test('installed RAM alone is insufficient: plenty of RAM but the candidate admission gate refuses = no', () => {
    const d = E.hostDecision(goodFacts({ physical_ram_bytes: 64e9, admission: { ok: false, memory_checked: true, needed: 11.9e9, mem_available: 9e9 } }));
    assert.equal(d.ok, false);
    assert.ok(d.checks.find((c) => c.id === 'physical_ram').ok);
    assert.equal(d.checks.find((c) => c.id === 'admission').ok, false);
  });
  test('factsFromRaw prefers exact lsmem bytes, never a rounded lsmem total (falls back to MemTotal and says so)', () => {
    const exact = E.factsFromRaw({ 'lsmem.txt': 'Total online memory: 17179869184\n', 'meminfo.txt': 'MemTotal: 16365072 kB\nMemAvailable: 15012345 kB\n' }).facts;
    assert.equal(exact.physical_ram_bytes, 17179869184);
    assert.equal(exact.physical_ram_source, 'lsmem --bytes');
    assert.deepEqual(exact.physical_ram, E.ramReading(17179869184));
    const rounded = E.factsFromRaw({ 'lsmem.txt': 'Total online memory: 16G\n', 'meminfo.txt': 'MemTotal: 16365072 kB\nMemAvailable: 15012345 kB\n' }).facts;
    assert.equal(rounded.physical_ram_bytes, 16365072 * 1024);
    assert.equal(rounded.physical_ram_source, 'MemTotal');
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

// ── correction 1: a mandatory security reading schema ─────────────────────────────────────────────────────────────

function goodSecurity(over = {}) {
  const readings = {};
  for (const k of E.SECURITY_SCHEMA.required) readings[k] = { status: 'ok', value: k === 'docker_security_options' ? ['name=apparmor', 'name=seccomp,profile=builtin', 'name=cgroupns'] : (k === 'apparmor_enabled' ? 'Y' : '1') };
  for (const k of E.SECURITY_SCHEMA.optional) readings[k] = { status: 'ok', value: '1' };
  return { schema: 'qb-host-security/1', readings: { ...readings, ...over } };
}
const withoutKey = (sec, k) => { const s = JSON.parse(JSON.stringify(sec)); delete s.readings[k]; return s; };

describe('correction 1: securityUnchanged compares only VALID before/after readings of a mandatory schema', () => {
  test('the schema: AppArmor, Docker security options and the userns / ptrace / kptr / bpf / perf / protected_* sysctls are required', () => {
    for (const k of ['apparmor_enabled', 'docker_security_options', 'kernel.apparmor_restrict_unprivileged_userns', 'kernel.yama.ptrace_scope',
      'kernel.kptr_restrict', 'kernel.unprivileged_bpf_disabled', 'fs.protected_symlinks', 'fs.protected_hardlinks']) assert.ok(E.SECURITY_SCHEMA.required.includes(k), k);
    for (const k of E.SECURITY_SCHEMA.optional) assert.ok(!E.SECURITY_SCHEMA.required.includes(k));
  });
  test('unchanged and complete: ok', () => {
    assert.deepEqual(E.securityUnchanged(goodSecurity(), goodSecurity()), { ok: true, changed: [], incomplete: [] });
  });
  test('a relaxed sysctl is reported as changed', () => {
    const r = E.securityUnchanged(goodSecurity(), goodSecurity({ 'kernel.apparmor_restrict_unprivileged_userns': { status: 'ok', value: '0' } }));
    assert.equal(r.ok, false); assert.deepEqual(r.changed, ['kernel.apparmor_restrict_unprivileged_userns']);
  });
  test('a missing after-reading fails closed', () => assert.equal(E.securityUnchanged(goodSecurity(), null).ok, false));
  for (const k of ['apparmor_enabled', 'docker_security_options', 'kernel.yama.ptrace_scope', 'kernel.apparmor_restrict_unprivileged_userns']) {
    test(`required ${k} MISSING ON BOTH SIDES: not ok (incomplete), never "unchanged"`, () => {
      const r = E.securityUnchanged(withoutKey(goodSecurity(), k), withoutKey(goodSecurity(), k));
      assert.equal(r.ok, false);
      assert.ok(r.incomplete.includes(k), JSON.stringify(r));
    });
    test(`required ${k} NULL / read error on both sides: not ok (incomplete)`, () => {
      for (const bad of [{ status: 'ok', value: null }, { status: 'error', value: 'permission denied' }, { status: 'unsupported', value: null }]) {
        const r = E.securityUnchanged(goodSecurity({ [k]: bad }), goodSecurity({ [k]: bad }));
        assert.equal(r.ok, false, JSON.stringify(bad));
        assert.ok(r.incomplete.includes(k));
      }
    });
  }
  test('an optional key explicitly unsupported on both sides is fine', () => {
    const k = E.SECURITY_SCHEMA.optional[0];
    const un = { [k]: { status: 'unsupported', value: null } };
    assert.equal(E.securityUnchanged(goodSecurity(un), goodSecurity(un)).ok, true);
  });
  test('an optional key MISSING on both sides (neither read nor declared unsupported) is incomplete', () => {
    const k = E.SECURITY_SCHEMA.optional[0];
    const r = E.securityUnchanged(withoutKey(goodSecurity(), k), withoutKey(goodSecurity(), k));
    assert.equal(r.ok, false);
    assert.ok(r.incomplete.includes(k));
  });
  test('an optional key with a read error is incomplete; unsupported before but readable after is a change', () => {
    const k = E.SECURITY_SCHEMA.optional[0];
    assert.ok(E.securityUnchanged(goodSecurity({ [k]: { status: 'error', value: 'EIO' } }), goodSecurity({ [k]: { status: 'error', value: 'EIO' } })).incomplete.includes(k));
    const r = E.securityUnchanged(goodSecurity({ [k]: { status: 'unsupported', value: null } }), goodSecurity());
    assert.equal(r.ok, false); assert.ok(r.changed.includes(k));
  });
  test('the old reading shape (flat keys, no schema) is not accepted', () => {
    const flat = { apparmor_enabled: 'Y', docker_security_options: null };
    assert.equal(E.securityUnchanged(flat, flat).ok, false);
  });
  test('parseSecurityTsv: ok / unsupported / error statuses per key', () => {
    const r = E.parseSecurityTsv('apparmor_enabled\tok\tY\nkernel.unprivileged_userns_clone\tunsupported\t\nkernel.kptr_restrict\terror\tPermission denied\n');
    assert.deepEqual(r, { apparmor_enabled: { status: 'ok', value: 'Y' }, 'kernel.unprivileged_userns_clone': { status: 'unsupported', value: null }, 'kernel.kptr_restrict': { status: 'error', value: 'Permission denied' } });
  });
  test('factsFromRaw: no security.tsv and no docker info on BOTH sides is incomplete, not "unchanged"', () => {
    const a = E.factsFromRaw({}).security, b = E.factsFromRaw({}).security;
    const r = E.securityUnchanged(a, b);
    assert.equal(r.ok, false);
    assert.ok(r.incomplete.includes('docker_security_options'));
    assert.ok(r.incomplete.includes('apparmor_enabled'));
  });
  test('factsFromRaw: a full raw reading is complete and compares equal to itself', () => {
    const tsv = [...E.SECURITY_SCHEMA.required.filter((k) => k !== 'docker_security_options').map((k) => `${k}\tok\t1`),
      ...E.SECURITY_SCHEMA.optional.map((k) => `${k}\tunsupported\t`)].join('\n');
    const raw = { 'security.tsv': tsv, 'docker-info.json': JSON.stringify({ SecurityOptions: ['name=apparmor', 'name=seccomp,profile=builtin'] }) };
    const s = E.factsFromRaw(raw).security;
    assert.deepEqual(E.securityUnchanged(s, E.factsFromRaw(raw).security), { ok: true, changed: [], incomplete: [] });
  });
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

describe('stepResult', () => {
  test('every recorded exit code must be 0', () => {
    assert.equal(E.stepResult({ build: 0, compare: 0 }).status, 'pass');
    assert.equal(E.stepResult({ build: 0, compare: 1 }).status, 'fail');
    assert.equal(E.stepResult({}).status, 'fail');
    assert.equal(E.stepResult({ build: 'x' }).status, 'fail');
  });
});

// ── correction 4: cleanup ─────────────────────────────────────────────────────────────────────────────────────────

describe('correction 4: cleanup checks the exact OOM probe, test auth volumes, and QB run resources only', () => {
  const PROBE = 'qb-qual-oom-probe-123-unit-4242';
  const ps = (...rows) => rows.map((r) => JSON.stringify(r)).join('\n');
  test('clean: unrelated resources are not QB leftovers and are not required to be deleted', () => {
    const r = E.cleanupState(ps({ ID: 'c3', Names: 'other', Labels: '', State: 'running' }),
      ps({ Name: 'buildx_buildkit_state', Labels: '' }), ps({ Name: 'bridge', Labels: '' }, { Name: 'host', Labels: '' }), { probeNames: [PROBE] });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.probe_checked, true);
  });
  test('the qualification OOM probe left behind (by its exact name) is unresolved state', () => {
    const r = E.cleanupState(ps({ ID: 'c2', Names: PROBE, Labels: '', State: 'exited' }), '', '', { probeNames: [PROBE] });
    assert.equal(r.ok, false);
    assert.deepEqual(r.probe_containers.map((c) => c.Names), [PROBE]);
  });
  test('any qb.qualification-labelled container left behind is unresolved state (no longer excluded)', () => {
    const r = E.cleanupState(ps({ ID: 'c2', Names: 'probe', Labels: 'qb.qualification=oom-probe', State: 'exited' }), '', '', { probeNames: [PROBE] });
    assert.equal(r.ok, false);
    assert.equal(r.probe_containers.length, 1);
  });
  test('a fake test-auth volume left behind is unresolved state, not attention', () => {
    for (const v of [{ Name: 'qb-test-auth-4242', Labels: '' }, { Name: 'x', Labels: 'qb.auth=1' }, { Name: 'qb-claude-auth', Labels: '' }]) {
      const r = E.cleanupState('', ps(v), '', { probeNames: [PROBE] });
      assert.equal(r.ok, false, JSON.stringify(v));
      assert.deepEqual(r.test_auth_volumes, [v.Name]);
    }
  });
  test('QB run containers / volumes / networks (qb.run / qb.role) are unresolved state', () => {
    const r = E.cleanupState(ps({ ID: 'c1', Names: 'qb-run1-workload', Labels: 'qb.run=run1,qb.role=workload', State: 'exited' }),
      ps({ Name: 'qb-run1-ws', Labels: 'qb.run=run1' }), ps({ Name: 'qb-run1-net', Labels: 'qb.run=run1' }), { probeNames: [PROBE] });
    assert.equal(r.ok, false);
    assert.deepEqual([r.run_containers.length, r.run_volumes.length, r.run_networks.length], [1, 1, 1]);
  });
  test('without the probe name the probe check is not done: not ok', () => {
    const r = E.cleanupState('', '', '', {});
    assert.equal(r.probe_checked, false);
    assert.equal(r.ok, false);
  });
  test('cleanupFromRaw: a missing listing (Docker unreachable) is unresolved, never ok', () => {
    const raw = { 'docker-ps.jsonl': '', 'docker-volumes.jsonl': '', 'probe-names.txt': `${PROBE}\n` };
    const r = E.cleanupFromRaw(raw);
    assert.equal(r.ok, false);
    assert.match(r.error, /docker-networks/);
    assert.equal(E.cleanupFromRaw({ ...raw, 'docker-networks.jsonl': '' }).ok, true);
  });
  test('an unparseable listing line is unresolved', () => assert.equal(E.cleanupState('not json', '', '', { probeNames: [PROBE] }).ok, false));
});

// ── E5 + correction 2: skips, TODOs and execution evidence ────────────────────────────────────────────────────────

describe('E5: the versioned unit skip/TODO allowlist', () => {
  const doc = readJson('scripts/candidate-allowlists/unit-skips.v1.json');
  test('the committed allowlist is valid: versioned, a reason per entry, unit suites only', () => {
    assert.equal(doc.version, 1);
    assert.deepEqual(E.validateSkipAllowlist(doc), []);
    for (const e of doc.entries) {
      assert.ok(e.why && e.why.length > 20, e.name);
      for (const s of [...e.suites, ...(e.required_in || [])]) assert.doesNotMatch(s, /^integration\//);
    }
  });
  test('validateSkipAllowlist rejects an entry without a reason, an integration/daemon suite, a bad regex, or no version', () => {
    const base = ALLOW.entries[0];
    assert.ok(E.validateSkipAllowlist({ ...ALLOW, entries: [{ ...base, why: '' }] }).length);
    assert.ok(E.validateSkipAllowlist({ ...ALLOW, entries: [{ ...base, suites: ['integration/integration'] }] }).length);
    assert.ok(E.validateSkipAllowlist({ ...ALLOW, entries: [{ ...base, suites: ['integration/daemon'] }] }).length);
    assert.ok(E.validateSkipAllowlist({ ...ALLOW, entries: [{ ...base, reason_match: '(' }] }).length);
    assert.ok(E.validateSkipAllowlist({ ...ALLOW, version: undefined }).length);
    assert.deepEqual(E.validateSkipAllowlist(ALLOW), []);
  });
  test('the committed allowlist covers the known Node 20 skips only on Node 20, with the tests required on Node 22 and 24', () => {
    const sqlite = doc.entries.filter((e) => /sqlite/.test(e.reason_match));
    assert.ok(sqlite.length > 0);
    for (const e of sqlite) { assert.deepEqual(e.suites, ['unit-node20/unit']); assert.deepEqual(e.required_in, ['unit-node22/unit', 'unit-node24/unit']); }
    const offline = doc.entries.filter((e) => /offline/.test(e.reason_match));
    assert.equal(offline.length, 2);
    for (const e of offline) assert.deepEqual(e.required_in, ['offline-container/unit-offline']);
  });
  // Senior ruling on v3 (before dispatch): the Resend suite merged in #48 skips on Node 20 (no node:sqlite); it gets the
  // exact Node 20 allowance and must run and pass on Node 22 and 24. Nothing else newly merged skips on Node 20.
  const RESEND = 'Resend provider on quarterbackdev.com';
  const RESEND_REASON = 'node:sqlite unavailable on node v20.20.2 (CI runs Node 22/24)';
  const skipTap = (name, reason) => ({ skipped: 1, skipped_tests: [{ name, reason }], todo: 0, todo_tests: [], passed_tests: [] });
  const ranTap = (names) => ({ skipped: 0, skipped_tests: [], todo: 0, todo_tests: [], passed_tests: names });
  test('the Resend suite (#48) has exactly one entry: Node 20 only, the sqlite reason, required to pass on Node 22 and 24', () => {
    const hits = doc.entries.filter((e) => e.name === RESEND);
    assert.equal(hits.length, 1);
    const e = hits[0];
    assert.deepEqual(Object.keys(e).sort(), ['file', 'kind', 'name', 'reason_match', 'required_in', 'suites', 'why']);
    assert.equal(e.kind, 'skip');
    assert.equal(e.file, 'test/unit/signup-resend-domain.test.js');
    assert.equal(e.reason_match, '^node:sqlite unavailable on node v20\\.\\d+\\.\\d+ \\(CI runs Node 22/24\\)$');
    assert.deepEqual(e.suites, ['unit-node20/unit']);
    assert.deepEqual(e.required_in, ['unit-node22/unit', 'unit-node24/unit']);
    assert.ok(new RegExp(e.reason_match).test(RESEND_REASON));
    assert.ok(!new RegExp(e.reason_match).test('node:sqlite unavailable on node v22.1.0 (CI runs Node 22/24)'), 'never on Node 22');
  });
  test('a Resend skip is a pass only on Node 20 with the sqlite reason and the suite passing on Node 22 and 24', () => {
    const ran = { 'unit-node22/unit': ranTap([RESEND]), 'unit-node24/unit': ranTap([RESEND]) };
    assert.equal(E.skipPolicy(skipTap(RESEND, RESEND_REASON), 'unit-node20/unit', doc, ran).ok, true);
    const without = { ...doc, entries: doc.entries.filter((e) => e.name !== RESEND) };
    const r = E.skipPolicy(skipTap(RESEND, RESEND_REASON), 'unit-node20/unit', without, ran);
    assert.equal(r.ok, false, 'an unlisted Resend skip is a NON-PASS');
    assert.deepEqual(r.unexpected.map((x) => x.name), [RESEND]);
    for (const ctx of ['unit-node22/unit', 'unit-node24/unit', 'offline-container/unit-offline']) {
      assert.equal(E.skipPolicy(skipTap(RESEND, RESEND_REASON), ctx, doc, ran).ok, false, `skipped in ${ctx}`);
    }
    assert.equal(E.skipPolicy(skipTap(RESEND, 'flaky'), 'unit-node20/unit', doc, ran).ok, false, 'another reason');
    const unmet = E.skipPolicy(skipTap(RESEND, RESEND_REASON), 'unit-node20/unit', doc, { 'unit-node22/unit': ranTap([RESEND]), 'unit-node24/unit': ranTap([]) });
    assert.equal(unmet.ok, false);
    assert.deepEqual(unmet.unmet.map((x) => x.required_in), ['unit-node24/unit']);
  });
});

describe('E5: skipPolicy over one suite (a skip / TODO not on the allowlist is a NON-PASS)', () => {
  const taps = (over = {}) => ({ 'unit-node20/unit': E.parseTap(GREEN_TAP), 'unit-node22/unit': E.parseTap(RAN_TAP), ...over });
  test('allowlisted skip and TODO in an allowed suite, and the skip ran and passed where required: ok', () => {
    const r = E.skipPolicy(E.parseTap(GREEN_TAP), 'unit-node20/unit', ALLOW, taps());
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(r.allowed.map((x) => x.name).sort(), ['skipped one', 'todo one']);
  });
  test('a skip that is not on the allowlist: not ok', () => {
    const r = E.skipPolicy(E.parseTap(GREEN_TAP), 'unit-node20/unit', { ...ALLOW, entries: ALLOW.entries.slice(1) }, taps());
    assert.equal(r.ok, false);
    assert.deepEqual(r.unexpected.map((x) => x.name), ['skipped one']);
  });
  test('an allowlisted skip in a suite it is not allowed in: not ok', () => {
    assert.equal(E.skipPolicy(E.parseTap(GREEN_TAP), 'unit-node24/unit', ALLOW, taps()).ok, false);
  });
  test('the same name skipped for a different reason: not ok', () => {
    assert.equal(E.skipPolicy(E.parseTap(GREEN_TAP.replace('# SKIP needs Docker', '# SKIP flaky')), 'unit-node20/unit', ALLOW, taps()).ok, false);
  });
  test('an allowlisted skip whose required suite did not run it: not ok', () => {
    const r = E.skipPolicy(E.parseTap(GREEN_TAP), 'unit-node20/unit', ALLOW, taps({ 'unit-node22/unit': E.parseTap(GREEN_TAP) }));
    assert.equal(r.ok, false);
    assert.deepEqual(r.unmet.map((x) => x.name), ['skipped one']);
    assert.equal(E.skipPolicy(E.parseTap(GREEN_TAP), 'unit-node20/unit', ALLOW, { 'unit-node20/unit': E.parseTap(GREEN_TAP) }).ok, false, 'required suite missing');
  });
  test('a skip or TODO in an integration or daemon suite is never allowed', () => {
    const wide = { ...ALLOW, entries: ALLOW.entries.map((e) => ({ ...e, suites: [...e.suites, 'integration/integration', 'integration/daemon'] })) };
    for (const ctx of ['integration/integration', 'integration/daemon']) assert.equal(E.skipPolicy(E.parseTap(GREEN_TAP), ctx, wide, taps()).ok, false, ctx);
  });
  test('more skips counted than named (unnamed skips): not ok', () => {
    const r = E.skipPolicy(E.parseTap(GREEN_TAP.replace('# skipped 1', '# skipped 3')), 'unit-node20/unit', ALLOW, taps());
    assert.equal(r.ok, false);
    assert.ok(r.unnamed.length);
  });
});

// Execution events as written by scripts/candidate-test-reporter.mjs (one JSON line per test, file relative to the
// candidate root, then an end line).
const ev = (file, name, extra = {}) => JSON.stringify({ t: 'test:pass', file, name, nesting: 0, ...extra });
const END = JSON.stringify({ t: 'end' });

describe('correction 2: summarizeEvents (per-file execution evidence)', () => {
  test('counts pass / fail / skip / todo / cancelled per file, ignores suite wrappers, needs the end line', () => {
    const text = [ev('test/unit/a.test.js', 'p1'), ev('test/unit/a.test.js', 'S', { type: 'suite' }), ev('test/unit/a.test.js', 's1', { skip: 'why' }),
      ev('test/unit/b.test.js', 't1', { todo: 'later' }), JSON.stringify({ t: 'test:fail', file: 'test/unit/b.test.js', name: 'f1', nesting: 0 }),
      JSON.stringify({ t: 'test:fail', file: 'test/unit/b.test.js', name: 'c1', nesting: 1, failureType: 'cancelledByParent' }), END].join('\n');
    const s = E.summarizeEvents(text);
    assert.equal(s.complete, true);
    assert.deepEqual(s.files['test/unit/a.test.js'].counts, { pass: 1, fail: 0, cancelled: 0, skip: 1, todo: 0 });
    assert.deepEqual(s.files['test/unit/b.test.js'].counts, { pass: 0, fail: 1, cancelled: 1, skip: 0, todo: 1 });
    assert.deepEqual(s.files['test/unit/a.test.js'].skipped, [{ name: 's1', reason: 'why' }]);
    assert.equal(E.summarizeEvents(text.replace(END, '')).complete, false, 'no end line = truncated');
    assert.equal(E.summarizeEvents('').complete, false);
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
const UNIT_CTX = ['unit-node20/unit', 'unit-node22/unit', 'unit-node24/unit'];
const suiteOf = (f) => (f.startsWith('test/unit/') ? 'unit' : f.startsWith('test/daemon/') ? 'daemon' : 'integration');
/** Execution summaries: every regression file has one passing test in each context that runs its suite. */
function goodExecution(mod = (ctx, lines) => lines) {
  const out = {};
  for (const ctx of [...UNIT_CTX, 'integration/integration', 'integration/daemon']) {
    const suite = ctx.split('/')[1];
    let lines = ALL_REGRESSION_FILES.filter((f) => suiteOf(f) === suite).map((f) => ev(f, `${path.basename(f)} works`));
    lines.push(ev('test/unit/other.test.js', 'other'));
    lines = mod(ctx, lines);
    out[ctx] = E.summarizeEvents([...lines, END].join('\n'));
  }
  return out;
}

describe('correction 2: regressionCoverage needs EXECUTION evidence, not file presence', () => {
  const files = [...ALL_REGRESSION_FILES, 'test/unit/other.test.js'];
  const taps = { 'offline-container/unit-offline': E.parseTap(PLAIN_TAP) };
  test('all present, ran and passed in every suite context: ok', () => {
    const r = E.regressionCoverage(files, goodExecution(), taps, ALLOW);
    assert.equal(r.ok, true, JSON.stringify(r, null, 1));
    assert.ok(r.groups['KAN-107'].present.includes('test/unit/kan107-consistency.test.js'));
    assert.ok(!r.groups['KAN-107'].present.includes('test/unit/kan107-seed-infra-reason.test.js'), 'the KAN-119 file is not counted as KAN-107');
    assert.equal(r.incomplete.length, 0);
  });
  test('a missing KAN-119 file fails', () => {
    const r = E.regressionCoverage(files.filter((f) => !/seed-infra/.test(f)), goodExecution(), taps, ALLOW);
    assert.equal(r.ok, false);
    assert.deepEqual(r.groups['KAN-119'].missing, ['test/unit/kan107-seed-infra-reason.test.js']);
  });
  test('present but never executed on one Node (no events for the file): fails, even with no failure anywhere', () => {
    const exec = goodExecution((ctx, lines) => (ctx === 'unit-node22/unit' ? lines.filter((l) => !/kan44-10908/.test(l)) : lines));
    const r = E.regressionCoverage(files, exec, taps, ALLOW);
    assert.equal(r.ok, false);
    assert.ok(r.groups['#41'].not_run.some((x) => x.file === 'test/unit/kan44-10908.test.js' && x.context === 'unit-node22/unit'), JSON.stringify(r.groups['#41']));
  });
  test('a required test that was SKIPPED (not allowlisted) fails its group', () => {
    const exec = goodExecution((ctx, lines) => (ctx === 'unit-node24/unit' ? [...lines, ev('test/unit/kan96-oom-producer.test.js', 'oom skipped', { skip: 'no docker' })] : lines));
    const r = E.regressionCoverage(files, exec, taps, ALLOW);
    assert.equal(r.ok, false);
    assert.ok(r.groups['KAN-96 OOM'].skipped.length);
  });
  test('a required test that is TODO fails its group', () => {
    const exec = goodExecution((ctx, lines) => (ctx === 'unit-node20/unit' ? [...lines, ev('test/unit/kan44-live-restore.test.js', 'lr', { todo: 'later' })] : lines));
    assert.equal(E.regressionCoverage(files, exec, taps, ALLOW).ok, false);
  });
  test('a failed or cancelled required test fails its group', () => {
    for (const extra of [{}, { failureType: 'cancelledByParent' }]) {
      const exec = goodExecution((ctx, lines) => (ctx === 'unit-node20/unit' ? [...lines, JSON.stringify({ t: 'test:fail', file: 'test/unit/kan44-10908.test.js', name: 'x', nesting: 0, ...extra })] : lines));
      const r = E.regressionCoverage(files, exec, taps, ALLOW);
      assert.equal(r.ok, false);
      assert.equal(r.groups['#41'].failed.length, 1);
    }
  });
  test('T-LIFE: the daemon test must have RUN in the integration job', () => {
    const exec = goodExecution((ctx, lines) => (ctx === 'integration/daemon' ? lines.filter((l) => !/qb02-docker-stop/.test(l)) : lines));
    const r = E.regressionCoverage(files, exec, taps, ALLOW);
    assert.equal(r.ok, false);
    assert.ok(r.groups['T-LIFE'].not_run.some((x) => x.context === 'integration/daemon'));
  });
  test('no execution evidence at all for a context: not ok (incomplete), never a pass', () => {
    const exec = goodExecution(); delete exec['unit-node24/unit'];
    const r = E.regressionCoverage(files, exec, taps, ALLOW);
    assert.equal(r.ok, false);
    assert.ok(r.incomplete.some((x) => /unit-node24/.test(x)));
    const t = goodExecution(); t['unit-node20/unit'] = E.summarizeEvents(ev('test/unit/kan44-10908.test.js', 'x'));
    assert.equal(E.regressionCoverage(files, t, taps, ALLOW).ok, false, 'truncated events (no end line)');
  });
  test('an environment-scoped regression skip passes only through an allowlist entry whose required suite ran it', () => {
    const allow = { ...ALLOW, entries: [...ALLOW.entries, { kind: 'skip', name: 'only in container', file: 'test/unit/offline-credential-guard-v4.test.js', reason_match: '^container only$', suites: UNIT_CTX, required_in: ['offline-container/unit-offline'], why: 'fixture: runs in the offline container' }] };
    const exec = goodExecution((ctx, lines) => (ctx.startsWith('unit-') ? [...lines, ev('test/unit/offline-credential-guard-v4.test.js', 'only in container', { skip: 'container only' })] : lines));
    const ran = { 'offline-container/unit-offline': E.parseTap(PLAIN_TAP.replace('ok 4 - also passes', 'ok 4 - only in container')) };
    assert.equal(E.regressionCoverage(files, exec, ran, allow).ok, true);
    assert.equal(E.regressionCoverage(files, exec, taps, allow).ok, false, 'the container run did not show it passing');
    assert.equal(E.regressionCoverage(files, exec, ran, ALLOW).ok, false, 'not on the allowlist');
  });
});

// ── correction 3: images, audits, doc links ──────────────────────────────────────────────────────────────────────

const L = (n) => `sha256:${String(n).repeat(64).slice(0, 64)}`;
const BASE = { Id: L(1), RepoTags: ['node:22-bookworm'], RepoDigests: [`node@${L(2)}`], RootFS: { Layers: [L(3), L(4)] } };
const BUILT = { Id: L(5), RepoTags: ['qb-offline-unit:node22'], RepoDigests: [], RootFS: { Layers: [L(3), L(4), L(6)] } };
const PAIRS = [{ built: 'qb-offline-unit:node22', base: 'node:22-bookworm' }];

describe('correction 3: imageIdentity requires usable built AND base image identities', () => {
  test('built id, base id + registry digest, base layers a prefix of the built image: ok', () => {
    const r = E.imageIdentity(PAIRS, [BASE, BUILT], [BASE]);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.images[0].built_id, BUILT.Id);
    assert.equal(r.images[0].base_id, BASE.Id);
    assert.deepEqual(r.images[0].base_repo_digests, BASE.RepoDigests);
  });
  for (const [name, inspect, before] of [
    ['the built image is missing', [BASE], [BASE]],
    ['the base image is missing', [BUILT], [BASE]],
    ['the base has no registry digest', [{ ...BASE, RepoDigests: [] }, BUILT], [BASE]],
    ['the built image is not on top of that base', [BASE, { ...BUILT, RootFS: { Layers: [L(7), L(6)] } }], [BASE]],
    ['the base changed between the pre-pull and the end of the job', [BASE, BUILT], [{ ...BASE, Id: L(8) }]],
    ['no inspect output at all', [], [BASE]],
  ]) test(`not ok: ${name}`, () => assert.equal(E.imageIdentity(PAIRS, inspect, before).ok, false));
  test('no pairs: not ok', () => assert.equal(E.imageIdentity([], [BASE, BUILT], [BASE]).ok, false));
  test('dockerfileBase: the last FROM of a Dockerfile; ARG-based or missing = null', () => {
    assert.equal(E.dockerfileBase('FROM rust:1-slim-bookworm AS build\nRUN x\nFROM debian:trixie-slim\nCOPY --from=build /a /a\n'), 'debian:trixie-slim');
    assert.equal(E.dockerfileBase('FROM --platform=linux/amd64 node:24-bookworm-slim AS x\n'), 'node:24-bookworm-slim');
    assert.equal(E.dockerfileBase('ARG NODE_IMAGE\nFROM ${NODE_IMAGE}\n'), null);
    assert.equal(E.dockerfileBase(''), null);
  });
});

const AUDIT_JSON = (vulns, meta) => JSON.stringify({ auditReportVersion: 2, vulnerabilities: vulns, metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0, ...meta } } });
const HIGH = AUDIT_JSON({ tar: { name: 'tar', severity: 'high', via: [{ source: 1101, name: 'tar', title: 'path traversal', url: 'https://github.com/advisories/GHSA-aaaa-bbbb-cccc', severity: 'high' }] } }, { high: 1, total: 1 });

describe('correction 3: npm audit is required; high/critical advisories block unless dispositioned', () => {
  test('auditSummary: counts by severity and the high/critical advisories by id', () => {
    const a = E.auditSummary(HIGH);
    assert.equal(a.counts.high, 1);
    assert.deepEqual(a.advisories, [{ package: 'tar', severity: 'high', id: 'GHSA-aaaa-bbbb-cccc', url: 'https://github.com/advisories/GHSA-aaaa-bbbb-cccc', title: 'path traversal' }]);
    assert.ok(E.auditSummary('not json').error);
    assert.ok(E.auditSummary(JSON.stringify({ error: { code: 'ENOAUDIT', summary: 'registry unreachable' } })).error);
  });
  const all = (a) => Object.fromEntries(E.AUDIT_DIRS.map((d) => [d, a]));
  const clean = E.auditSummary(AUDIT_JSON({}, {}));
  test('clean everywhere: no failures, nothing incomplete', () => {
    const r = E.auditDecision(all(clean), []);
    assert.deepEqual([r.failures, r.incomplete], [[], []]);
  });
  test('an audit error is UNKNOWN: incomplete (non-pass), not attention', () => {
    const r = E.auditDecision({ ...all(clean), intent: { error: 'registry unreachable' } }, []);
    assert.ok(r.incomplete.some((x) => /intent/.test(x)));
  });
  test('a package directory without an audit is incomplete', () => {
    const a = all(clean); delete a.bench;
    assert.ok(E.auditDecision(a, []).incomplete.some((x) => /bench/.test(x)));
  });
  test('a high advisory without a disposition blocks; with one it is recorded as attention', () => {
    const a = { ...all(clean), root: E.auditSummary(HIGH) };
    assert.ok(E.auditDecision(a, []).failures.some((x) => /GHSA-aaaa-bbbb-cccc/.test(x)));
    const d = E.auditDecision(a, [{ package: 'tar', advisory: 'GHSA-aaaa-bbbb-cccc', severity: 'high', reason: 'not reachable: tar is only used by the bench builder on fixture archives', approved_by: 'senior' }]);
    assert.deepEqual(d.failures, []);
    assert.ok(d.attention.some((x) => /GHSA-aaaa-bbbb-cccc/.test(x)));
  });
  test('lower findings are recorded as attention, not blocking', () => {
    const mod = E.auditSummary(AUDIT_JSON({ zod: { name: 'zod', severity: 'moderate', via: [{ source: 1, url: 'https://github.com/advisories/GHSA-x', severity: 'moderate', title: 't' }] } }, { moderate: 1, total: 1 }));
    const r = E.auditDecision({ ...all(clean), root: mod }, []);
    assert.deepEqual([r.failures, r.incomplete], [[], []]);
    assert.ok(r.attention.some((x) => /moderate/.test(x)));
  });
  test('the dispositions file is versioned and every disposition needs package, advisory, severity and a reason', () => {
    const doc = readJson('scripts/candidate-allowlists/npm-advisories.v1.json');
    assert.equal(doc.version, 1);
    assert.deepEqual(E.validateDispositions(doc), []);
    assert.ok(E.validateDispositions({ version: 1, dispositions: [{ package: 'tar', advisory: 'GHSA-x', severity: 'high' }] }).length, 'no reason');
    assert.ok(E.validateDispositions({ dispositions: [] }).length, 'no version');
  });
});

// ── correction 5 / E7: tracked cleanliness and the benchmark output exception ─────────────────────────────────────

const Z = (...entries) => entries.map((e) => `${e}\0`).join('');
describe('correction 5: treeState (tracked cleanliness after install and at the end of every job)', () => {
  test('clean tree: ok', () => assert.equal(E.treeState(E.parsePorcelainZ(''), []).ok, true));
  test('a modified tracked file is unexplained', () => {
    const r = E.treeState(E.parsePorcelainZ(Z(' M lib/run.js')), []);
    assert.equal(r.ok, false); assert.deepEqual(r.unexplained, ['lib/run.js']);
  });
  test('a deleted or modified lockfile is unexplained', () => {
    assert.equal(E.treeState(E.parsePorcelainZ(Z(' M package-lock.json')), []).ok, false);
    assert.equal(E.treeState(E.parsePorcelainZ(Z(' D intent/package-lock.json')), []).ok, false);
  });
  test('a new untracked lockfile, package.json or spec is unexplained; other untracked files are recorded only', () => {
    assert.equal(E.treeState(E.parsePorcelainZ(Z('?? agent/package-lock.json')), []).ok, false);
    assert.equal(E.treeState(E.parsePorcelainZ(Z('?? bench/specs/XX-01.json')), []).ok, false);
    const r = E.treeState(E.parsePorcelainZ(Z('?? scratch.log')), []);
    assert.equal(r.ok, true); assert.deepEqual(r.untracked, ['scratch.log']);
  });
  test('allowed paths (the bench draft outputs) are explained', () => {
    assert.equal(E.treeState(E.parsePorcelainZ(Z(' M bench/specs/AV-01.draft.json')), ['bench/specs/AV-01.draft.json']).ok, true);
    assert.equal(E.treeState(E.parsePorcelainZ(Z(' M bench/specs/AV-01.json')), ['bench/specs/AV-01.draft.json']).ok, false);
  });
  test('parsePorcelainZ: renames carry both paths', () => {
    assert.deepEqual(E.parsePorcelainZ(Z('R  new.js', 'old.js', ' M a.js')), [{ xy: 'R ', path: 'new.js', orig: 'old.js' }, { xy: ' M', path: 'a.js', orig: null }]);
  });
});

describe('E7: the benchmark draft regeneration is an explicit, constrained output exception', () => {
  const allow = readJson('scripts/candidate-allowlists/bench-drafts.v1.json');
  const lockIds = Object.keys(readJson('bench/specs.lock.json').specs).sort();
  test('the committed allowance lists exactly one draft per frozen task (30)', () => {
    assert.equal(allow.version, 1);
    assert.equal(allow.paths.length, 30);
    assert.deepEqual(allow.paths, lockIds.map((id) => `bench/specs/${id}.draft.json`));
  });
  test('benchPre: tracked drafts == allowance == lock: ok; any difference refuses (before anything is deleted)', () => {
    assert.equal(E.benchPre({ tracked: allow.paths, lock_ids: lockIds, expected: allow.paths }).ok, true);
    const extra = E.benchPre({ tracked: [...allow.paths, 'bench/specs/ZZ-99.draft.json'], lock_ids: lockIds, expected: allow.paths });
    assert.equal(extra.ok, false); assert.ok(extra.problems.some((p) => /ZZ-99/.test(p)));
    assert.equal(E.benchPre({ tracked: allow.paths.slice(1), lock_ids: lockIds, expected: allow.paths }).ok, false);
    assert.equal(E.benchPre({ tracked: allow.paths, lock_ids: lockIds.slice(1), expected: allow.paths }).ok, false);
  });
  const pre = { ok: true, expected: ['bench/specs/AV-01.draft.json'], frozen: { 'bench/specs/AV-01.json': 'f'.repeat(64), 'bench/specs.lock.json': 'e'.repeat(64) },
    drafts_before: { 'bench/specs/AV-01.draft.json': 'd'.repeat(64) } };
  test('benchPost: regenerated drafts only, frozen specs unchanged: ok, with the generated hashes recorded', () => {
    const r = E.benchPost({ pre, drafts_after: { 'bench/specs/AV-01.draft.json': 'c'.repeat(64) }, frozen_after: { ...pre.frozen }, entries: E.parsePorcelainZ(Z(' M bench/specs/AV-01.draft.json')) });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(r.generated, { 'bench/specs/AV-01.draft.json': 'c'.repeat(64) });
  });
  for (const [name, over] of [
    ['a frozen spec changed', { frozen_after: { ...pre.frozen, 'bench/specs/AV-01.json': '0'.repeat(64) } }],
    ['a lockfile changed', { entries: E.parsePorcelainZ(Z(' M bench/specs/AV-01.draft.json', ' M bench/package-lock.json')) }],
    ['a source file changed', { entries: E.parsePorcelainZ(Z(' M bench/curate.js')) }],
    ['a draft was not regenerated', { drafts_after: { 'bench/specs/AV-01.draft.json': null } }],
    ['the pre-check did not pass', { pre: { ...pre, ok: false } }],
  ]) {
    test(`benchPost not ok: ${name}`, () => {
      const args = { pre, drafts_after: { 'bench/specs/AV-01.draft.json': 'c'.repeat(64) }, frozen_after: { ...pre.frozen }, entries: [], ...over };
      assert.equal(E.benchPost(args).ok, false);
    });
  }
  test('bench-pre --remove (CLI) deletes exactly the allowed drafts; with an unexpected tracked draft it deletes nothing and exits 1', () => {
    const dir = tmpdir('bench');
    const git = (...a) => spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...a], { encoding: 'utf8' });
    fs.mkdirSync(path.join(dir, 'bench', 'specs'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'bench', 'specs.lock.json'), JSON.stringify({ specs: { 'AA-01': {}, 'AA-02': {} } }));
    for (const id of ['AA-01', 'AA-02']) { fs.writeFileSync(path.join(dir, 'bench', 'specs', `${id}.json`), `{"id":"${id}"}`); fs.writeFileSync(path.join(dir, 'bench', 'specs', `${id}.draft.json`), `{"draft":"${id}"}`); }
    fs.writeFileSync(path.join(dir, 'keep.txt'), 'x');
    assert.equal(git('init', '-q').status, 0); git('add', '-A'); assert.equal(git('commit', '-qm', 'base').status, 0);
    const allowFile = path.join(dir, 'allow.json');
    fs.writeFileSync(allowFile, JSON.stringify({ version: 1, paths: ['bench/specs/AA-01.draft.json', 'bench/specs/AA-02.draft.json'] }));
    const out = path.join(dir, 'pre.json');
    const run = () => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'candidate-evidence.js'), 'bench-pre', dir, allowFile, out, '--remove'], { encoding: 'utf8' });
    let r = run();
    assert.equal(r.status, 0, r.stderr);
    const rec = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.equal(rec.ok, true);
    assert.deepEqual(rec.removed, ['bench/specs/AA-01.draft.json', 'bench/specs/AA-02.draft.json']);
    assert.match(rec.drafts_before['bench/specs/AA-01.draft.json'], /^[0-9a-f]{64}$/);
    assert.ok(!fs.existsSync(path.join(dir, 'bench', 'specs', 'AA-01.draft.json')));
    assert.ok(fs.existsSync(path.join(dir, 'bench', 'specs', 'AA-01.json')), 'the frozen spec is untouched');
    git('checkout', '--', '.');
    fs.writeFileSync(path.join(dir, 'bench', 'specs', 'ZZ-99.draft.json'), '{}'); git('add', '-A'); git('commit', '-qm', 'extra');
    r = run();
    assert.equal(r.status, 1);
    assert.ok(fs.existsSync(path.join(dir, 'bench', 'specs', 'AA-01.draft.json')), 'nothing deleted when the list differs');
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

// ── E6: action pins ───────────────────────────────────────────────────────────────────────────────────────────────

// Verified with `gh api repos/actions/<name>/git/ref/tags/<tag>` (all four are lightweight tags on commits).
const PINS = {
  'actions/checkout': ['11d5960a326750d5838078e36cf38b85af677262', 'v4.4.0'],
  'actions/setup-node': ['49933ea5288caeca8642d1e84afbd3f7d6820020', 'v4.4.0'],
  'actions/upload-artifact': ['ea165f8d65b6e75b540449e92b4886f43607fa02', 'v4.6.2'],
  'actions/download-artifact': ['d3f86a106a0bac45b974a628896c90dbdf5c8093', 'v4.3.0'],
};

describe('E6: actionPins', () => {
  test('full commit SHA with a # vX.Y.Z comment: pinned; a tag or a short SHA: not', () => {
    const r = E.actionPins(`    - uses: actions/checkout@${PINS['actions/checkout'][0]} # v4.4.0\n      - uses: actions/setup-node@v4\n  - uses: actions/upload-artifact@ea165f8 # v4.6.2\n`);
    assert.equal(r.ok, false);
    assert.deepEqual(r.actions.map((a) => a.pinned), [true, false, false]);
    assert.equal(r.actions[0].version, 'v4.4.0');
    assert.equal(E.actionPins('').ok, false, 'no actions found = not ok');
  });
});

// ── the report ────────────────────────────────────────────────────────────────────────────────────────────────────

const CLEAN_TREE = { ok: true, tracked_changes: [], untracked: [], unexplained: [] };
const CLEAN_CLEANUP = { ok: true, probe_checked: true, run_containers: [], run_volumes: [], run_networks: [], probe_containers: [], test_auth_volumes: [] };
const CLEAN_AUDIT = () => Object.fromEntries(E.AUDIT_DIRS.map((d) => [d, { counts: { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 }, packages: [], advisories: [] }]));

function goodJobs() {
  const checkout = { head: SHA, expected: SHA, clean: true, source: { sha256: 'd'.repeat(64), files: 900 }, git_archive_sha256: 'e'.repeat(64) };
  const host = { ok: true, facts: goodFacts(), checks: [] };
  const exec = goodExecution();
  const job = (name, taps, extra = {}, install = false) => ({
    name, checkout, workflow: { qual_head: WF_SHA }, host_before: { ...host, security: goodSecurity() }, host_after: { ...host, security: goodSecurity() },
    taps: Object.fromEntries(Object.entries(taps).map(([l, t]) => [l, E.parseTap(t)])),
    tests: Object.fromEntries(Object.keys(taps).filter((l) => exec[`${name}/${l}`]).map((l) => [l, exec[`${name}/${l}`]])),
    cleanup: { ...CLEAN_CLEANUP }, tree: { final: { ...CLEAN_TREE }, ...(install ? { install: { ...CLEAN_TREE } } : {}) }, extra,
  });
  return [
    job('preflight', {}, { files: [...ALL_REGRESSION_FILES, 'test/unit/other.test.js'] }),
    job('unit-node20', { unit: GREEN_TAP }, {}, true), job('unit-node22', { unit: RAN_TAP }, {}, true), job('unit-node24', { unit: RAN_TAP }, {}, true),
    job('offline-container', { 'unit-offline': RAN_TAP }, { offline: { probe: { established: true, mode: 'container' }, snapshot: { sha256: 'f'.repeat(64), files: 880 }, manifest: { head: SHA, sha256: '9'.repeat(64) } },
      images: E.imageIdentity(PAIRS, [BASE, BUILT], [BASE]) }),
    job('integration', { integration: PLAIN_TAP, daemon: PLAIN_TAP }, { images: E.imageIdentity(PAIRS, [BASE, BUILT], [BASE]) }, true),
    job('bench', {}, { bench: { status: 'pass' }, bench_pre: { ok: true }, bench_post: { ok: true } }, true),
    job('onboarding', {}, { onboarding: { status: 'pass' } }, true),
    job('audit-docs', {}, { audit: CLEAN_AUDIT(), docs: { status: 'pass', files_checked: 49, relative: 102, broken: [] } }),
  ];
}
const META = { candidate_sha: SHA, run_id: '123', run_attempt: '1', workflow_sha: WF_SHA, repository: 'owner/repo', allowlist: ALLOW, dispositions: [],
  actions: { ok: true, actions: Object.entries(PINS).map(([action, [sha, version]]) => ({ action, sha, version, pinned: true })) } };
const byName = (jobs, n) => jobs.find((j) => j.name === n);

describe('assembleReport: one verdict over C2-C4; pass only with complete evidence', () => {
  test('everything green: pass, allowlisted skips / TODOs listed as attention, not hidden', () => {
    const r = E.assembleReport(goodJobs(), META);
    assert.equal(r.verdict, 'pass', JSON.stringify({ f: r.failures, i: r.incomplete }));
    assert.equal(r.candidate_sha, SHA);
    assert.ok(r.attention.some((a) => /skipped one/.test(a)), JSON.stringify(r.attention));
    assert.ok(r.attention.some((a) => /todo one/i.test(a)));
    assert.equal(r.totals.fail, 0);
    assert.deepEqual(r.incomplete, []);
  });
  test('the workflow commit is recorded separately from the candidate', () => {
    const r = E.assembleReport(goodJobs(), META);
    assert.equal(r.run.workflow_sha, WF_SHA);
    assert.equal(r.candidate_sha, SHA);
    assert.deepEqual(r.workflow.checkout_heads, [WF_SHA]);
    assert.ok(r.workflow.actions.every((a) => a.pinned));
  });
  const mutate = (fn, meta = META) => { const j = goodJobs(); fn(j); return E.assembleReport(j, meta); };
  for (const [name, fn, re] of [
    ['a job is missing', (j) => j.splice(j.findIndex((x) => x.name === 'integration'), 1), /integration/],
    ['a job tested another commit', (j) => { j[1].checkout = { ...j[1].checkout, head: 'b'.repeat(40) }; }, /unit-node20/],
    ['a dirty checkout', (j) => { j[2].checkout = { ...j[2].checkout, clean: false }; }, /unit-node22/],
    ['a different source snapshot', (j) => { j[3].checkout = { ...j[3].checkout, source: { sha256: '0'.repeat(64) } }; }, /source/],
    ['a test failure', (j) => { byName(j, 'integration').taps.integration = E.parseTap(TAP); }, /integration/],
    ['an incomplete TAP', (j) => { byName(j, 'integration').taps.daemon = E.parseTap(''); }, /daemon/],
    ['a missing TAP', (j) => { delete byName(j, 'offline-container').taps['unit-offline']; }, /unit-offline/],
    ['a suite that ran no tests', (j) => { byName(j, 'integration').taps.daemon = E.parseTap('# tests 0\n# pass 0\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n'); }, /daemon.*no tests/],
    ['a cancelled test', (j) => { byName(j, 'integration').taps.integration = E.parseTap(PLAIN_TAP.replace('# cancelled 0', '# cancelled 1')); }, /cancelled/],
    ['a skip in the integration suite (E5)', (j) => { byName(j, 'integration').taps.integration = E.parseTap(GREEN_TAP); }, /integration\/integration.*(skip|todo)/i],
    ['a TODO in the daemon suite (E5)', (j) => { byName(j, 'integration').taps.daemon = E.parseTap(RAN_TAP); }, /daemon.*todo/i],
    ['a unit skip not on the allowlist (E5)', (j) => { byName(j, 'unit-node24').taps.unit = E.parseTap(GREEN_TAP); }, /unit-node24.*skipped one/],
    ['a host that does not qualify', (j) => { j[5].host_before = { ...j[5].host_before, ok: false }; }, /host/],
    ['a security setting changed', (j) => { j[5].host_after = { ...j[5].host_after, security: goodSecurity({ apparmor_enabled: { status: 'ok', value: 'N' } }) }; }, /security/],
    ['leftover QB state', (j) => { j[5].cleanup = { ...CLEAN_CLEANUP, ok: false, run_containers: [{ ID: 'c1' }] }; }, /cleanup/],
    ['a leftover test auth volume', (j) => { j[5].cleanup = { ...CLEAN_CLEANUP, ok: false, test_auth_volumes: ['qb-test-auth-1'] }; }, /qb-test-auth-1/],
    ['a leftover OOM probe', (j) => { j[5].cleanup = { ...CLEAN_CLEANUP, ok: false, probe_containers: [{ Names: 'qb-qual-oom-probe-1' }] }; }, /probe/],
    ['the offline probe was not established', (j) => { byName(j, 'offline-container').extra.offline.probe.established = false; }, /offline/],
    ['the offline snapshot is of another commit', (j) => { byName(j, 'offline-container').extra.offline.manifest.head = 'b'.repeat(40); }, /snapshot/],
    ['unusable offline image identity', (j) => { byName(j, 'offline-container').extra.images = E.imageIdentity(PAIRS, [BUILT], [BASE]); }, /image/],
    ['unusable integration image identity', (j) => { byName(j, 'integration').extra.images = E.imageIdentity(PAIRS, [BASE], [BASE]); }, /image/],
    ['the benchmark did not reproduce', (j) => { byName(j, 'bench').extra.bench.status = 'fail'; }, /bench/],
    ['an unexplained bench mutation (E7)', (j) => { byName(j, 'bench').extra.bench_post = { ok: false, unexplained: ['bench/curate.js'] }; }, /bench/],
    ['the bench draft list differed (E7)', (j) => { byName(j, 'bench').extra.bench_pre = { ok: false, problems: ['x'] }; }, /bench/],
    ['the onboarding rehearsal failed', (j) => { byName(j, 'onboarding').extra.onboarding.status = 'fail'; }, /onboarding/],
    ['a regression file is missing', (j) => { j[0].extra.files = ALL_REGRESSION_FILES.slice(1); }, /KAN-107/],
    ['a regression file did not run', (j) => { byName(j, 'unit-node22').tests.unit = E.summarizeEvents([ev('test/unit/other.test.js', 'x'), END].join('\n')); }, /regressions/],
    ['a tracked change after npm ci (correction 5)', (j) => { byName(j, 'onboarding').tree.install = { ok: false, unexplained: ['package-lock.json'] }; }, /onboarding.*package-lock/],
    ['a tracked change at the end of a job (correction 5)', (j) => { byName(j, 'integration').tree.final = { ok: false, unexplained: ['lib/x.js'] }; }, /integration.*lib\/x\.js/],
    ['the doc/link check failed', (j) => { byName(j, 'audit-docs').extra.docs = { status: 'fail', broken: [{ file: 'README.md', line: 1, target: 'x.md', reason: 'missing' }] }; }, /doc/],
    ['a high advisory without disposition', (j) => { byName(j, 'audit-docs').extra.audit.root = E.auditSummary(HIGH); }, /GHSA/],
    ['a job ran another workflow commit', (j) => { j[3].workflow = { qual_head: 'c'.repeat(40) }; }, /workflow/],
  ]) {
    test(`fail: ${name}`, () => {
      const r = mutate(fn);
      assert.equal(r.verdict, 'fail');
      assert.ok(r.failures.some((f) => re.test(f)), JSON.stringify(r.failures));
    });
  }
  for (const [name, fn, re, meta] of [
    ['no npm audit recorded', (j) => { delete byName(j, 'audit-docs').extra.audit; }, /audit/],
    ['an npm audit error (unknown)', (j) => { byName(j, 'audit-docs').extra.audit.agent = { error: 'registry unreachable' }; }, /agent/],
    ['no doc/link check recorded', (j) => { delete byName(j, 'audit-docs').extra.docs; }, /doc/],
    ['the doc/link check "not available" (never a pass)', (j) => { byName(j, 'audit-docs').extra.docs = { status: 'not_available' }; }, /doc/],
    ['no image identity recorded', (j) => { delete byName(j, 'integration').extra.images; }, /image/],
    ['no offline snapshot identity', (j) => { delete byName(j, 'offline-container').extra.offline.snapshot; }, /snapshot/],
    ['no cleanup evidence', (j) => { delete j[2].cleanup; }, /cleanup/],
    ['cleanup unresolved (Docker unreachable)', (j) => { j[2].cleanup = { ...CLEAN_CLEANUP, ok: false, error: 'missing (Docker unreachable?): docker-ps.jsonl' }; }, /cleanup/],
    ['cleanup without the probe check', (j) => { j[2].cleanup = { ...CLEAN_CLEANUP, probe_checked: false }; }, /probe/],
    ['no security reading after the job', (j) => { j[4].host_after = { ...j[4].host_after, security: null }; }, /security/],
    ['a required security key missing on both sides', (j) => { j[4].host_before.security = withoutKey(goodSecurity(), 'docker_security_options'); j[4].host_after.security = withoutKey(goodSecurity(), 'docker_security_options'); }, /docker_security_options/],
    ['no final tree check', (j) => { delete j[6].tree.final; }, /tree/],
    ['no post-install tree check in a job that installs', (j) => { delete byName(j, 'bench').tree.install; }, /bench.*install/],
    ['no workflow commit recorded by a job', (j) => { delete j[1].workflow; }, /workflow/],
    ['no bench mutation record', (j) => { delete byName(j, 'bench').extra.bench_post; }, /bench/],
    ['no execution evidence for a unit run', (j) => { delete byName(j, 'unit-node24').tests.unit; }, /unit-node24/],
    ['action pins not recorded', () => {}, /action/, { ...META, actions: undefined }],
    ['an unpinned action', () => {}, /action/, { ...META, actions: { ok: false, actions: [{ action: 'actions/checkout', sha: null, version: null, pinned: false, uses: 'actions/checkout@v4' }] } }],
  ]) {
    test(`not a pass (incomplete or fail): ${name}`, () => {
      const r = mutate(fn, meta || META);
      assert.notEqual(r.verdict, 'pass');
      assert.ok([...r.failures, ...r.incomplete].some((f) => re.test(f)), JSON.stringify({ f: r.failures, i: r.incomplete }));
    });
  }
  test('incomplete evidence alone yields verdict "incomplete", never "pass" or "accepted"', () => {
    const r = mutate((j) => { delete byName(j, 'audit-docs').extra.docs; });
    assert.equal(r.verdict, 'incomplete');
    assert.deepEqual(r.failures, []);
    const md = E.renderMarkdown(r);
    assert.match(md, /Verdict: \*\*INCOMPLETE\*\*/);
    assert.doesNotMatch(md, /\bPASS\b|accepted/i);
  });
  test('a re-run attempt is a retry: fail; no "dispatch a new run instead" advice', () => {
    const r = E.assembleReport(goodJobs(), { ...META, run_attempt: '2' });
    assert.equal(r.verdict, 'fail');
    const f = r.failures.find((x) => /attempt/.test(x));
    assert.ok(f);
    assert.doesNotMatch(f, /dispatch a new run/i);
    assert.match(f, /diagnos/i);
  });
  test('the candidate SHA in the report must be valid', () => {
    assert.equal(E.assembleReport(goodJobs(), { ...META, candidate_sha: 'main' }).verdict, 'fail');
  });
  test('renderMarkdown names the verdict, both SHAs, every job, the skip/todo totals and the onboarding scope (E4)', () => {
    const md = E.renderMarkdown(E.assembleReport(goodJobs(), META));
    assert.match(md, /Verdict: \*\*PASS\*\*/);
    assert.match(md, new RegExp(SHA));
    assert.match(md, new RegExp(WF_SHA));
    for (const j of goodJobs()) assert.match(md, new RegExp(j.name));
    assert.match(md, /skipped/i);
    assert.match(md, /todo/i);
    for (const re of [/NOT fresh-user onboarding/, /real auth/, /model quality/, /private-beta qualification/]) assert.match(md, re);
    assert.match(md, /model-free/);
    assert.match(md, /not network-free/i);
  });
  test('the report never calls the qual/ checkout a security boundary', () => {
    const md = E.renderMarkdown(E.assembleReport(goodJobs(), META));
    assert.match(md, /not a security boundary/);
  });
});

// ── the workflow-owned reporter and suite runner, against throwaway node:test fixtures ────────────────────────────

describe('correction 2: scripts/candidate-test-reporter.mjs + candidate-run-suite.sh record per-file execution', () => {
  function fixture() {
    const dir = tmpdir('suite');
    fs.mkdirSync(path.join(dir, 'test', 'unit'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'test', 'unit', 'a.test.js'),
      "const { test, describe } = require('node:test');\ndescribe('grp', () => { test('a1', () => {}); test('a2', { skip: 'why' }, () => {}); });\ntest('a3', { todo: 'later' }, () => {});\n");
    fs.writeFileSync(path.join(dir, 'test', 'unit', 'b.test.js'), "const { test } = require('node:test');\ntest('b1', () => {});\n");
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: {
      'test:ci': 'node --test --test-reporter=spec --test-reporter-destination=stdout --test-reporter=tap --test-reporter-destination=unit.tap test/unit/*.test.js',
      'test:none': 'echo no test runner here' } }));
    return dir;
  }
  const runSuite = (dir, script, out) => spawnSync('bash', [path.join(ROOT, 'scripts', 'candidate-run-suite.sh'), dir, script, out], { encoding: 'utf8' });
  test('the candidate\'s own script runs unchanged (its TAP still written) plus one observer reporter; per-file events', () => {
    const dir = fixture(); const out = path.join(dir, 'events.jsonl');
    const r = runSuite(dir, 'test:ci', out);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.ok(fs.existsSync(path.join(dir, 'unit.tap')), 'the candidate TAP reporter still ran');
    const s = E.summarizeEvents(fs.readFileSync(out, 'utf8'));
    assert.equal(s.complete, true);
    assert.deepEqual(Object.keys(s.files).sort(), ['test/unit/a.test.js', 'test/unit/b.test.js'], 'relative to the candidate root');
    assert.deepEqual(s.files['test/unit/a.test.js'].counts, { pass: 1, fail: 0, cancelled: 0, skip: 1, todo: 1 });
    assert.deepEqual(s.files['test/unit/b.test.js'].counts, { pass: 1, fail: 0, cancelled: 0, skip: 0, todo: 0 });
    fs.rmSync(dir, { recursive: true, force: true });
  });
  test('a failing suite keeps its non-zero exit', () => {
    const dir = fixture();
    fs.writeFileSync(path.join(dir, 'test', 'unit', 'c.test.js'), "require('node:test')('c1', () => { throw new Error('x'); });\n");
    const out = path.join(dir, 'events.jsonl');
    assert.notEqual(runSuite(dir, 'test:ci', out).status, 0);
    assert.equal(E.summarizeEvents(fs.readFileSync(out, 'utf8')).files['test/unit/c.test.js'].counts.fail, 1);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  test('a script without a node --test runner, or a missing script, is refused (exit 3), not silently run', () => {
    const dir = fixture(); const out = path.join(dir, 'events.jsonl');
    assert.equal(runSuite(dir, 'test:none', out).status, 3);
    assert.equal(runSuite(dir, 'test:missing', out).status, 3);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

// ── E4: the onboarding rehearsal states its scope ─────────────────────────────────────────────────────────────────

describe('E4: the dry-run rehearsal says what it does NOT validate', () => {
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'candidate-onboarding-rehearsal.sh'), 'utf8');
  test('the scope statement is written into the rehearsal output and the shared constant', () => {
    for (const re of [/NOT fresh-user onboarding/, /real auth/, /model quality/, /private-beta qualification/]) {
      assert.match(src, re);
      assert.match(E.ONBOARDING_SCOPE.statement, re);
    }
    assert.match(src, /scope\.txt/);
    assert.doesNotMatch(src, /^# .*model-free onboarding rehearsal/m, 'not called an onboarding rehearsal');
  });
});

// ── the host-facts collector (static: it needs Linux and Docker, which this suite never runs) ────────────────────

describe('scripts/candidate-host-facts.sh (static checks)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'scripts', 'candidate-host-facts.sh'), 'utf8');
  test('E2: exact bytes from lsmem --bytes', () => assert.match(src, /lsmem --bytes --summary=only/));
  test('correction 1: security.tsv with ok / unsupported / error per key, from /proc/sys', () => {
    assert.match(src, /security\.tsv/);
    for (const s of ['unsupported', 'error', '/proc/sys/']) assert.ok(src.includes(s), s);
    for (const k of [...E.SECURITY_SCHEMA.required, ...E.SECURITY_SCHEMA.optional].filter((x) => x.includes('.'))) assert.ok(src.includes(k), k);
  });
  test('correction 4: the probe name is recorded and handed to cleanup', () => {
    assert.match(src, /oom-probe-name\.txt/);
    assert.match(src, /probe-names\.txt/);
  });
  test('Docker reads are time-bounded so the evidence upload still runs', () => assert.match(src, /timeout \d+ docker/));
});

// ── the workflow file (guards) ────────────────────────────────────────────────────────────────────────────────────

describe('the workflow file (guards)', () => {
  const file = path.join(ROOT, '.github', 'workflows', 'candidate-qualification.yml');
  const src = fs.readFileSync(file, 'utf8');
  const code = src.split('\n').filter((l) => !/^\s*#/.test(l)).map((l) => l.replace(/\s+#.*$/, '')).join('\n');
  const jobs = {};
  { const body = code.split(/^jobs:\n/m)[1]; const parts = body.split(/^ {2}([\w-]+):\n/m); for (let i = 1; i < parts.length; i += 2) jobs[parts[i]] = parts[i + 1]; }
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
  test('E6: every action is pinned to a verified full commit SHA with a # vX.Y.Z comment', () => {
    const uses = src.split('\n').filter((l) => /^\s*(-\s+)?uses:/.test(l));
    assert.ok(uses.length >= 20);
    for (const l of uses) {
      const m = /uses: ([\w-]+\/[\w-]+)@([0-9a-f]{40}) # (v\d+\.\d+\.\d+)\s*$/.exec(l);
      assert.ok(m, `not pinned: ${l.trim()}`);
      assert.deepEqual([m[2], m[3]], PINS[m[1]], `${m[1]}: unexpected pin`);
    }
    const r = E.actionPins(src);
    assert.equal(r.ok, true);
    assert.deepEqual([...new Set(r.actions.map((a) => a.action))].sort(), Object.keys(PINS).sort());
  });
  test('E6: every job records the workflow commit separately from the candidate', () => {
    for (const [n, body] of Object.entries(jobs)) if (n !== 'report') assert.match(body, /candidate-evidence\.js workflow qual /, n);
  });
  test('every test step runs from the candidate checkout with execution evidence; the report job runs last over every job', () => {
    assert.match(code, /candidate-run-suite\.sh cand test:ci /);
    assert.match(code, /npm run test:offline -- --container --ci/);
    assert.match(code, /candidate-run-suite\.sh cand test:integration:ci /);
    assert.match(code, /candidate-run-suite\.sh cand test:daemon:ci /);
    assert.match(code, /qb30-reproduce-check\.js/);
    assert.match(code, /node: \[20, 22, 24\]/);
    assert.match(code, /candidate-report/);
  });
  test('correction 5: every job that installs dependencies checks tracked cleanliness after the install; every job at the end', () => {
    for (const [n, body] of Object.entries(jobs)) {
      if (n === 'report') continue;
      if (/npm ci/.test(body)) assert.match(body, /candidate-evidence\.js tree cand "\$EV\/tree-install\.json"/, `${n}: post-install tree check`);
      assert.match(body, /candidate-evidence\.js tree cand "\$EV\/tree-final\.json"/, `${n}: final tree check`);
    }
    assert.match(jobs.bench, /tree-final\.json" --allow qual\/scripts\/candidate-allowlists\/bench-drafts\.v1\.json/);
  });
  test('correction 5: qual/ is organizational separation only, never called a security boundary', () => {
    assert.match(src, /not a security boundary/);
    assert.doesNotMatch(src, /cannot change how it is judged/);
    assert.doesNotMatch(fs.readFileSync(path.join(ROOT, 'scripts', 'candidate-evidence.js'), 'utf8'), /cannot change how it is judged/);
  });
  test('no "dispatch a new run instead": a new dispatch after a failure still needs diagnosis and approval', () => {
    for (const f of [src, fs.readFileSync(path.join(ROOT, 'scripts', 'candidate-evidence.js'), 'utf8')]) assert.doesNotMatch(f, /dispatch a new run/i);
    assert.match(src, /diagnos/i);
  });
  test('E7: drafts are removed only through the constrained bench-pre list; bench-post records the mutations', () => {
    assert.doesNotMatch(code, /rm -f bench\/specs\/\*\.draft\.json/);
    assert.match(jobs.bench, /candidate-evidence\.js bench-pre cand qual\/scripts\/candidate-allowlists\/bench-drafts\.v1\.json "\$EV\/extra\/bench_pre\.json" --remove/);
    assert.match(jobs.bench, /candidate-evidence\.js bench-post cand "\$EV\/extra\/bench_pre\.json" "\$EV\/extra\/bench_post\.json"/);
  });
  test('correction 3: image identity is required (no `|| true` on Docker reads), base images recorded before the build', () => {
    for (const l of code.split('\n')) if (/docker /.test(l)) assert.doesNotMatch(l, /\|\| true/, l.trim());
    for (const n of ['offline-container', 'integration']) {
      assert.match(jobs[n], /candidate-evidence\.js images /, n);
      assert.match(jobs[n], /docker pull/, n);
    }
  });
  test('correction 3: the doc/link check always runs (workflow-owned), "no script" is not an outcome', () => {
    assert.match(jobs['audit-docs'], /node qual\/scripts\/check-doc-links\.js cand --json "\$EV\/extra\/docs\.json"/);
    assert.doesNotMatch(code, /not_available/);
    assert.doesNotMatch(jobs['audit-docs'], /advisories do not fail/);
  });
  test('correction 4: cleanup is told the exact OOM probe name', () => {
    assert.match(code, /candidate-host-facts\.sh cleanup "\$EV\/raw-cleanup" "\$EV\/raw-before\/oom-probe-name\.txt"/);
  });
  test('correction 4: evidence is uploaded before runner teardown (always, after time-bounded steps)', () => {
    const steps = src.split(/\n(?= {6}- )/);
    for (const s of steps) if (/uses: actions\/upload-artifact@/.test(s)) assert.match(s, /if: always\(\)/);
    for (const s of steps) if (/name: Evidence \(after\)/.test(s)) assert.match(s, /timeout-minutes: \d+/, s.split('\n')[0]);
    // Long test / build steps have their own timeouts below the job's, so a hang cannot eat the upload's time.
    let long = 0;
    for (const s of steps) if (/candidate-run-suite\.sh|test:offline|curate\.js qualify|repos\.js build/.test(s)) { long++; assert.match(s, /timeout-minutes: \d+/, s.split('\n')[0]); }
    assert.ok(long >= 7, `long steps found: ${long}`);
  });
  test('E3: the integration suite is described as model-free, NOT network-free', () => {
    assert.match(src, /model-free/);
    assert.match(src, /NOT network-free/);
    assert.doesNotMatch(src.replace(/NOT network-free/g, ''), /network-free/i);
  });
  test('E4: the onboarding job is a dry-run route rehearsal, with its scope in the evidence', () => {
    assert.match(jobs.onboarding, /candidate-onboarding-rehearsal\.sh/);
    assert.doesNotMatch(src, /Model-free onboarding rehearsal/);
    assert.match(src, /NOT fresh-user onboarding/);
  });
});
