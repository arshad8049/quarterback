/**
 * KAN-107 10920: CI run 46203986107 (main 9326980) failed QB-16 with {"reason":"seed infra_error: "} — the seed stage
 * recorded infra_error and the run's reason carried NOTHING about why. These tests pin what a seed infra_error must
 * record instead: a non-empty reason with an explicit failure category (or "unknown"), the exit code / signal evidence
 * that exists, and nothing sensitive (home paths, token-like strings, environment dumps).
 *
 * Everything runs through the real producers — lib/sandbox/docker.js runStage and lib/sandbox/workspace.js seed() —
 * against the stand-in Docker CLI (test/helpers/fake-docker-gate.js). Nothing here needs Docker, credentials, a model
 * or the network. These tests do NOT say why run 46203986107 failed; they make the next such failure diagnosable.
 */
'use strict';
const { test, describe, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-kan107-'));
process.env.QB_DOCKER_BIN = require('../helpers/fake-registry').registerFake(path.join(__dirname, '..', 'helpers', 'fake-docker-gate.js'));   // explicit fake (KAN-44 10908)
process.env.QB_SANDBOX_TOOLS_IMAGE = 'fake/image:1';
process.on('exit', () => fs.rmSync(TMP, { recursive: true, force: true }));

const D = require('../../lib/sandbox/docker');
const { createWorkspace } = require('../../lib/sandbox/workspace');
const pipeline = require('../../lib/sandbox/pipeline');

// Before the fix these were inline in runSandboxed (pipeline.js: the seed check and the outer catch). Until the pipeline
// exports them, the tests fall back to EXACTLY those inline expressions, so the red run reproduces what CI recorded.
const seedFailureReason = pipeline.seedFailureReason
  || ((seeded) => `seed ${seeded.stage.state}: ${seeded.error || seeded.stage.stderr.slice(-300)}`);
const thrownReason = pipeline.thrownReason || ((e) => `${e.code || 'error'}: ${e.message}`);

const HOME = '/home/runner';
const SECRETS = [HOME, '/Users/alice', 'sk-ant-oat01-LEAKLEAKLEAKLEAKLEAKLEAK', 'sk-ant-api03-ENVDUMPENVDUMPENVDUMP', 'LEAKLEAK', 'ENVDUMP',
  'ANTHROPIC_API_KEY=', 'HOME='];
let dir;
let n = 0;
const savedRunStage = D.runStage;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(TMP, 'd-'));
  process.env.FAKE_DOCKER_DIR = dir;
  process.env.FAKE_CGROUP_ROOT = path.join(dir, 'cg');
  process.env.FAKE_PROC_ROOT = path.join(dir, 'proc');
  process.env.FAKE_LEAK_HOME = HOME;
  D.runStage = savedRunStage;
});
after(() => { D.runStage = savedRunStage; });

/** The real seed path: createWorkspace → ws.seed → runStage (fake CLI) → the pipeline's seed reason. */
async function seedVia(scenario) {
  process.env.FAKE_DOCKER_SCENARIO = scenario;
  process.env.QB_OOM_OBSERVER = 'off';
  try {
    const ws = await createWorkspace(`kan107-${process.pid}-${++n}`);
    const seeded = await ws.seed(dir, { memoryBytes: 512 * 1024 * 1024 });
    return { seeded, reason: seedFailureReason(seeded) };
  } finally { delete process.env.QB_OOM_OBSERVER; }
}

const assertUseful = (reason, { category, exit, signal }) => {
  assert.equal(typeof reason, 'string');
  assert.match(reason, /^seed infra_error: \S/, `reason must not be empty after the prefix: ${JSON.stringify(reason)}`);
  assert.match(reason, new RegExp(`category=${category}\\b`), reason);
  if (exit !== undefined) assert.match(reason, new RegExp(`exit=${exit}\\b`), reason);
  if (signal !== undefined) assert.match(reason, new RegExp(`signal=${signal}\\b`), reason);
};
const assertClean = (text) => {
  for (const s of SECRETS) assert.ok(!String(text).includes(s), `${JSON.stringify(s)} leaked into ${JSON.stringify(text)}`);
};

describe('KAN-107 10920: a seed infra_error always says why (category + exit/signal evidence), never empty', () => {
  test('create fails with exit 125 and EMPTY stderr: category create_failed, exit 125, and no invented "timeout"', async () => {
    const { seeded, reason } = await seedVia('create-silent');
    assert.equal(seeded.stage.state, 'infra_error');
    assertUseful(reason, { category: 'create_failed', exit: 125, signal: 'none' });
    assert.doesNotMatch(reason, /timeout|timed_out/, 'the create did not time out; the reason must not say it did');
    assert.deepEqual(
      { category: seeded.stage.infra.category, exit_code: seeded.stage.infra.exit_code, signal: seeded.stage.infra.signal, timed_out: seeded.stage.infra.timed_out },
      { category: 'create_failed', exit_code: 125, signal: null, timed_out: false });
    assert.match(seeded.stage.infra.stage, /seed-read$/, 'which seed sub-stage failed is recorded');
  });

  test('create killed by SIGKILL with no output: the signal is recorded', async () => {
    const { seeded, reason } = await seedVia('create-sigkill');
    assert.equal(seeded.stage.state, 'infra_error');
    assertUseful(reason, { category: 'create_failed', signal: 'SIGKILL' });
    assert.equal(seeded.stage.infra.signal, 'SIGKILL');
  });

  test('`docker start -a` killed by SIGKILL, container gone (state unavailable): category + signal, not empty', async () => {
    const { seeded, reason } = await seedVia('start-sigkill-gone');
    assert.equal(seeded.stage.state, 'infra_error');
    assert.equal(seeded.stage.reason, 'container state unavailable');
    assertUseful(reason, { category: 'state_unavailable', signal: 'SIGKILL' });
    assert.equal(seeded.stage.infra.signal, 'SIGKILL');
  });

  test('`docker start -a` exits 137 silently, container gone: category + exit 137', async () => {
    const { seeded, reason } = await seedVia('start-137-gone');
    assert.equal(seeded.stage.state, 'infra_error');
    assertUseful(reason, { category: 'state_unavailable', exit: 137, signal: 'none' });
    assert.equal(seeded.stage.infra.exit_code, 137);
  });

  test('a gated stage whose container ends before the start gate, with no stderr: category start_gate + exit', async () => {
    process.env.FAKE_DOCKER_SCENARIO = 'no-start-silent';
    const r = await D.runStage(`kan107g-${process.pid}-${++n}`, ['--user', '10001:10001', '--entrypoint', '/entry.sh', 'fake/image:1', 'run'],
      { waitTimeoutMs: 20_000, oomObserver: { force: true, cgroupRoot: path.join(dir, 'cg'), procRoot: path.join(dir, 'proc') } });
    assert.equal(r.state, 'infra_error');
    assert.match(r.reason, /^start gate: /);
    assert.equal(r.infra.category, 'start_gate');
    assert.equal(r.infra.exit_code, 1);
    assertUseful(seedFailureReason({ stage: r }), { category: 'start_gate', exit: 1 });
  });

  test('sanitized: home paths, token-like strings and env lines in Docker\'s stderr never reach the reason or the record', async () => {
    const { seeded, reason } = await seedVia('create-leaky');
    assert.equal(seeded.stage.state, 'infra_error');
    assertUseful(reason, { category: 'create_failed', exit: 125 });
    assert.match(reason, /permission denied/, 'the useful part of the message is kept');
    assertClean(reason);
    assertClean(JSON.stringify(seeded.stage.infra));
    assertClean(seeded.stage.reason);
  });

  test('the real home directory of this host is never written into the reason', async () => {
    process.env.FAKE_LEAK_HOME = os.homedir();
    const { reason } = await seedVia('create-leaky');
    assert.ok(!reason.includes(os.homedir()), reason);
  });
});

describe('KAN-107 10920: a thrown failure in the seed path is described, never an empty message', () => {
  const thrownBy = async (value) => {
    process.env.QB_OOM_OBSERVER = 'off';
    process.env.FAKE_DOCKER_SCENARIO = 'healthy';
    try {
      const ws = await createWorkspace(`kan107t-${process.pid}-${++n}`);
      D.runStage = async () => { throw value; };
      await ws.seed(dir, {});
    } catch (e) { return thrownReason(e); } finally { D.runStage = savedRunStage; delete process.env.QB_OOM_OBSERVER; }
    assert.fail('seed did not throw');
  };

  test('an Error with an EMPTY message: category from its code/name, not ""', async () => {
    const r = await thrownBy(Object.assign(new Error(''), { code: 'EPIPE' }));
    assert.match(r, /\S/);
    assert.match(r, /category=epipe\b/, r);
    assert.doesNotMatch(r, /: $/);
  });

  test('an Error with no message and no code: explicit category=unknown-ish error, still non-empty', async () => {
    const r = await thrownBy(new Error());
    assert.match(r, /category=error\b/, r);
    assert.match(r, /empty message/, r);
  });

  test('a non-Error throw (a string, undefined): category non_error_throw / unknown, never "undefined" alone', async () => {
    const s = await thrownBy('boom');
    assert.match(s, /category=non_error_throw\b/, s);
    assert.match(s, /boom/);
    const u = await thrownBy(undefined);
    assert.match(u, /category=unknown\b/, u);
    assert.doesNotMatch(u, /^error: undefined$/);
  });

  test('a Docker API error object (statusCode + json.message, no Error): category docker_api, status kept, sanitized', async () => {
    const r = await thrownBy({ statusCode: 500, reason: 'server error',
      json: { message: `mkdir ${HOME}/.docker: read-only file system; token=ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123` } });
    assert.match(r, /category=docker_api\b/, r);
    assert.match(r, /status=500\b/, r);
    assert.match(r, /read-only file system/);
    assertClean(r);
    assert.ok(!r.includes('ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123'), r);
  });

  test('a signal-killed child error (signal SIGKILL, code 137, empty message): exit and signal kept', async () => {
    const r = await thrownBy(Object.assign(new Error(''), { signal: 'SIGKILL', status: 137 }));
    assert.match(r, /exit=137\b/, r);
    assert.match(r, /signal=SIGKILL\b/, r);
  });
});
