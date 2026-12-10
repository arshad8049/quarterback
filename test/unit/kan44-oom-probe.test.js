/**
 * KAN-44 senior ruling, decision A: the candidate-qualification host gate's `oom_evidence` probe.
 *
 * Run 48238540281 failed the integration host gate with `OOMKilled=false exit=137`: the KAN-96 Docker-flag miss. The
 * probe now also accepts POSITIVE cgroup `memory.events` oom_kill evidence tied to the probe container itself and its
 * lifetime, decided by the same KAN-96 rule product code uses (lib/sandbox/states.js oomEvidenced) and produced by
 * the same producer (lib/sandbox/docker.js runStage: trusted start gate + host-side observer). Exit 137 alone,
 * evidence from another container or the host, and a stale or unchanged counter all fail.
 *
 * The end-of-job host re-check does not rerun the probe: it reports "not rerun" and keeps the initial verdict and
 * evidence. When the required initial probe is missing, the re-check still fails.
 *
 * Docker is a registered fake (test/helpers/fake-docker-gate.js); cgroup and /proc files are fake directories. No real
 * Docker, model, or credential path runs.
 */
'use strict';
const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-kan44-oom-'));
process.env.QB_DOCKER_BIN = require('../helpers/fake-registry').registerFake(path.join(__dirname, '..', 'helpers', 'fake-docker-gate.js'));   // explicit fake (KAN-44 10908)
process.on('exit', () => fs.rmSync(TMP, { recursive: true, force: true }));

const ROOT = path.join(__dirname, '..', '..');
const E = require('../../scripts/candidate-evidence');
let P;
try { P = require('../../scripts/candidate-oom-probe'); } catch (e) { P = { runProbe: async () => { throw e; } }; }

const ID = 'c'.repeat(64);
const OTHER = 'd'.repeat(64);
const NAME = 'qb-qual-oom-probe-48238540281-integration-4242';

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

/** A probe record as factsFromRaw builds it: Docker's flag + exit, the probe's identity, the observer's evidence. */
function probe(over = {}, cg = {}) {
  return {
    name: NAME, stage_name: NAME, container_id: ID, oom_killed: false, exit_code: 137, status: 'exited', oom_signal: 'cgroup',
    cgroup: { observer: 'armed', gate: 'released', container: ID, cgroup_path: `/system.slice/docker-${ID}.scope`, baseline: 0, last: 1, final: false, why: null, ...cg },
    ...over,
  };
}
const oomCheck = (f, opts) => E.hostDecision(f, opts).checks.find((c) => c.id === 'oom_evidence');

describe('decision A: the oom_evidence check (controls)', () => {
  test('Docker flag true → pass', () => {
    const c = oomCheck(goodFacts({ oom_probe: probe({ oom_killed: true, oom_signal: 'inspect' }, { observer: 'not_used', baseline: null, last: null, why: 'no observer' }) }));
    assert.equal(c.ok, true, JSON.stringify(c));
    assert.equal(c.evidence.basis, 'docker_flag');
  });

  test('flag false + container-scoped oom_kill increase → pass, with the evidence recorded', () => {
    const c = oomCheck(goodFacts({ oom_probe: probe() }));
    assert.equal(c.ok, true, JSON.stringify(c));
    assert.equal(c.evidence.basis, 'cgroup');
    assert.equal(c.evidence.oom_killed, false);
    assert.equal(c.evidence.exit_code, 137);
    assert.equal(c.evidence.container_id, ID);
    assert.equal(c.evidence.cgroup_path, `/system.slice/docker-${ID}.scope`);
    assert.equal(c.evidence.baseline, 0);
    assert.equal(c.evidence.post, 1);
    assert.equal(c.evidence.increase, 1);
    assert.match(c.value, /OOMKilled=false exit=137/);
    assert.match(c.value, /oom_kill 0→1 \(\+1\)/);
    assert.ok(c.value.includes(ID.slice(0, 12)), c.value);
  });

  test('flag false + no evidence → fail', () => {
    const c = oomCheck(goodFacts({ oom_probe: probe({ exit_code: 0, oom_signal: 'unavailable' }, { observer: 'not_used', baseline: null, last: null, why: 'no observer' }) }));
    assert.equal(c.ok, false);
    assert.equal(c.evidence.basis, null);
  });

  test('exit 137 alone → fail (run 48238540281: OOMKilled=false exit=137, no cgroup evidence)', () => {
    assert.equal(oomCheck(goodFacts({ oom_probe: { oom_killed: false, exit_code: 137 } })).ok, false);
    const c = oomCheck(goodFacts({ oom_probe: probe({ oom_signal: 'unavailable' }, { observer: 'armed', baseline: 0, last: 0, why: 'the cgroup disappeared before a final observation' }) }));
    assert.equal(c.ok, false);
    assert.match(c.value, /OOMKilled=false exit=137/);
  });

  for (const [what, over, cg] of [
    ['evidence from an unrelated container', {}, { container: OTHER, cgroup_path: `/system.slice/docker-${OTHER}.scope` }],
    ['the observer\'s container is the probe but the cgroup path is another container\'s', {}, { cgroup_path: `/system.slice/docker-${OTHER}.scope` }],
    ['host-level cgroup (root)', {}, { cgroup_path: '/' }],
    ['host-level cgroup (system.slice)', {}, { cgroup_path: '/system.slice' }],
    ['the probe container id is not Docker\'s for the probe name', { container_id: OTHER }, {}],
    ['the stage record is for another container name', { stage_name: 'someone-else' }, {}],
    ['no container id from Docker', { container_id: null }, {}],
    ['stale counter (already 1 before the probe ran)', {}, { baseline: 1, last: 1 }],
    ['stale counter that grew (baseline not clean)', {}, { baseline: 1, last: 2 }],
    ['no increase during the probe lifetime', { oom_signal: 'none' }, { baseline: 0, last: 0, final: true }],
    ['observer not armed before the workload', {}, { observer: 'not_armed' }],
    ['signal says no cgroup evidence', { oom_signal: 'unavailable' }, {}],
  ]) {
    test(`fail: ${what}`, () => {
      const c = oomCheck(goodFacts({ oom_probe: probe(over, cg) }));
      assert.equal(c.ok, false, JSON.stringify(c));
    });
  }

  test('no probe at all → fail', () => assert.equal(oomCheck(goodFacts({ oom_probe: null })).ok, false));
});

describe('decision A: raw evidence files → facts', () => {
  test('factsFromRaw reads oom-probe-stage.json beside Docker\'s State and the probe name', () => {
    const stage = { schema: 'qb-oom-probe/1', name: NAME, container_id: ID, state: 'oom', exit_code: 137, oom_killed: false, oom_signal: 'cgroup',
      oom_evidence: { observer: 'armed', gate: 'released', why: null, container: ID, cgroup_path: `/system.slice/docker-${ID}.scope`, baseline: 0, last: 1, final: false } };
    const { facts } = E.factsFromRaw({ 'oom-probe.json': JSON.stringify({ OOMKilled: false, ExitCode: 137, Status: 'exited' }), 'oom-probe-name.txt': `${NAME}\n`,
      'oom-probe-stage.json': JSON.stringify(stage) });
    assert.equal(facts.oom_probe.name, NAME);
    assert.equal(facts.oom_probe.stage_name, NAME);
    assert.equal(facts.oom_probe.container_id, ID);
    assert.equal(facts.oom_probe.oom_signal, 'cgroup');
    assert.equal(facts.oom_probe.cgroup.baseline, 0);
    assert.equal(facts.oom_probe.cgroup.last, 1);
    assert.equal(oomCheck(goodFacts({ oom_probe: facts.oom_probe })).ok, true);
  });
  test('without the stage file only Docker\'s flag can pass', () => {
    const { facts } = E.factsFromRaw({ 'oom-probe.json': JSON.stringify({ OOMKilled: false, ExitCode: 137, Status: 'exited' }), 'oom-probe-name.txt': NAME });
    assert.equal(oomCheck(goodFacts({ oom_probe: facts.oom_probe })).ok, false);
  });
});

describe('decision A: through the producer (scripts/candidate-oom-probe.js → lib/sandbox/docker.js runStage, fake Docker)', () => {
  let dir;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(TMP, 'd-'));
    process.env.FAKE_DOCKER_DIR = dir;
    process.env.FAKE_CGROUP_ROOT = path.join(dir, 'cg');
    process.env.FAKE_PROC_ROOT = path.join(dir, 'proc');
    process.env.FAKE_DOCKER_IMAGE = P.IMAGE;
  });
  const roots = () => ({ force: true, cgroupRoot: path.join(dir, 'cg'), procRoot: path.join(dir, 'proc') });
  const run = async (scenario, name) => {
    process.env.FAKE_DOCKER_SCENARIO = scenario;
    const out = path.join(dir, 'raw');
    fs.mkdirSync(out);
    fs.writeFileSync(path.join(out, 'oom-probe-name.txt'), `${name}\n`);
    await P.runProbe(out, name, { oomObserver: roots() });
    const raw = {};
    for (const f of fs.readdirSync(out)) raw[f] = fs.readFileSync(path.join(out, f), 'utf8');
    return { raw, facts: E.factsFromRaw(raw).facts };
  };

  test('the probe container is created with the probe label, no network, 64 MiB and no swap, behind the KAN-96 gate', async () => {
    const name = `qb-qual-oom-probe-unit-${process.pid}-1`;
    await run('oom-missed', name);
    const a = JSON.parse(fs.readFileSync(path.join(dir, `${name}.create.json`), 'utf8'));
    for (const [k, v] of [['--label', 'qb.qualification=oom-probe'], ['--network', 'none'], ['--memory', '64m'], ['--memory-swap', '64m']]) {
      assert.equal(a[a.indexOf(k) + 1] === v || a.some((x, i) => x === k && a[i + 1] === v), true, `${k} ${v}`);
    }
    assert.ok(a.includes('--mount'), 'gated');
  });

  test('Docker misses the kill (OOMKilled=false) but the probe\'s own cgroup counted it → pass, evidence recorded', async () => {
    const name = `qb-qual-oom-probe-unit-${process.pid}-2`;
    const { raw, facts } = await run('oom-missed', name);
    assert.ok(raw['oom-probe-stage.json'], 'stage evidence written');
    assert.ok(raw['oom-probe.json'], 'Docker State written');
    assert.equal(facts.oom_probe.oom_killed, false);
    const id = fs.readFileSync(path.join(dir, `${name}.ids`), 'utf8').trim().split('\n').pop();
    assert.equal(facts.oom_probe.container_id, id);
    const c = oomCheck(goodFacts({ oom_probe: facts.oom_probe }));
    assert.equal(c.ok, true, JSON.stringify(c));
    assert.equal(c.evidence.basis, 'cgroup');
    assert.equal(c.evidence.increase, 1);
  });

  test('no kill at all (healthy) → fail', async () => {
    const { facts } = await run('healthy', `qb-qual-oom-probe-unit-${process.pid}-3`);
    assert.equal(oomCheck(goodFacts({ oom_probe: facts.oom_probe })).ok, false);
  });

  test('a stale counter (already 1 before the workload) in a container that did not run the gate → fail', async () => {
    const { facts } = await run('wrong-path', `qb-qual-oom-probe-unit-${process.pid}-4`);
    assert.equal(oomCheck(goodFacts({ oom_probe: facts.oom_probe })).ok, false);
  });
});

describe('decision A: the end-of-job re-check reports "not rerun"', () => {
  const before = (oom_probe) => {
    const facts = goodFacts({ oom_probe });
    const d = E.hostDecision(facts);
    return { ok: d.ok, checks: d.checks, facts };
  };
  const after = () => goodFacts({ oom_probe: null });

  test('initial probe passed (cgroup evidence) → "not rerun", the initial verdict and evidence kept', () => {
    const c = oomCheck(after(), { initial: before(probe()) });
    assert.equal(c.ok, true, JSON.stringify(c));
    assert.match(c.value, /^not rerun/);
    assert.doesNotMatch(c.value, /no probe/);
    assert.equal(c.evidence.rerun, false);
    assert.equal(c.evidence.initial.ok, true);
    assert.equal(c.evidence.initial.evidence.basis, 'cgroup');
    assert.equal(c.evidence.initial.evidence.container_id, ID);
    assert.equal(E.hostDecision(after(), { initial: before(probe()) }).ok, true);
  });

  test('initial probe failed → "not rerun", still a failure', () => {
    const c = oomCheck(after(), { initial: before({ oom_killed: false, exit_code: 137 }) });
    assert.equal(c.ok, false);
    assert.match(c.value, /^not rerun/);
  });

  test('the REQUIRED initial probe is missing → fail', () => {
    for (const initial of [null, {}, { ok: true, checks: [], facts: {} }, before(null)]) {
      const c = oomCheck(after(), { initial });
      assert.equal(c.ok, false, JSON.stringify(initial));
      assert.match(c.value, /initial probe/);
    }
  });

  test('a recorded initial verdict of pass is not trusted without its evidence', () => {
    const b = before(probe());
    b.facts.oom_probe = { oom_killed: false, exit_code: 137 };
    assert.equal(oomCheck(after(), { initial: b }).ok, false);
  });

  test('CLI: host --initial <missing file> writes a failing oom_evidence check, not "no probe"', () => {
    const d = fs.mkdtempSync(path.join(TMP, 'cli-'));
    const raw = path.join(d, 'raw-after');
    fs.mkdirSync(raw);
    const out = path.join(d, 'host-after.json');
    spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'candidate-evidence.js'), 'host', raw, out, '--initial', path.join(d, 'host-before.json')], { encoding: 'utf8' });
    const c = JSON.parse(fs.readFileSync(out, 'utf8')).checks.find((x) => x.id === 'oom_evidence');
    assert.equal(c.ok, false);
    assert.match(c.value, /not rerun/);
    assert.match(c.value, /initial probe/);
  });

  test('CLI: host --initial <passing host-before.json> keeps the initial verdict', () => {
    const d = fs.mkdtempSync(path.join(TMP, 'cli-'));
    const raw = path.join(d, 'raw-after');
    fs.mkdirSync(raw);
    fs.writeFileSync(path.join(d, 'host-before.json'), JSON.stringify(before(probe())));
    const out = path.join(d, 'host-after.json');
    spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'candidate-evidence.js'), 'host', raw, out, '--initial', path.join(d, 'host-before.json')], { encoding: 'utf8' });
    const c = JSON.parse(fs.readFileSync(out, 'utf8')).checks.find((x) => x.id === 'oom_evidence');
    assert.equal(c.ok, true, JSON.stringify(c));
    assert.match(c.value, /^not rerun/);
    assert.equal(c.evidence.initial.evidence.basis, 'cgroup');
  });
});

describe('decision A: workflow and collector wiring (static)', () => {
  const wf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'candidate-qualification.yml'), 'utf8');
  const sh = fs.readFileSync(path.join(ROOT, 'scripts', 'candidate-host-facts.sh'), 'utf8');
  test('every end-of-job host re-check is given the initial host evidence', () => {
    const lines = wf.split('\n').filter((l) => /candidate-evidence\.js host "\$EV\/raw-after"/.test(l));
    assert.ok(lines.length >= 7, `${lines.length}`);
    for (const l of lines) assert.match(l, /--initial "\$EV\/host-before\.json"/, l.trim());
  });
  test('the probe runs through candidate-oom-probe.js (the KAN-96 producer), not a bare docker run', () => {
    assert.match(sh, /candidate-oom-probe\.js/);
    assert.doesNotMatch(sh, /docker run /);
    assert.match(sh, /timeout \d+ docker pull/);
  });
});
