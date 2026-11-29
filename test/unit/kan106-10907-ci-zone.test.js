/**
 * KAN-106 10907 CI fix (ci run 46213167523: unit 20/22/24 red on UTC runners, green on an America/Chicago Mac).
 *
 * The post-run grading-zone check in score.js and the preflight in batch.js use the REAL check-runner zone probe by
 * default. That probe gives its child only PATH, HOME and NODE_ENV (exactly what qb-check-runner.mjs gives generated
 * checks), so the child sees the host's SYSTEM zone and setting TZ on the test process cannot change it. Tests that go
 * through score.js or batch.js must therefore inject the probe, or they depend on the host zone.
 *
 *   1. Hermeticity guard: every v2 scoreProfile / runBatch call in test/unit injects zoneProbe.
 *   2. The real check is not weakened:
 *      - the probe ignores the parent's TZ (TZ=UTC on the parent cannot make it report something else, and cannot make a
 *        non-Chicago host pass);
 *      - scoreProfile with NO injected probe uses the real one and refuses whenever it does not report America/Chicago
 *        (on a UTC runner this runs the refusal branch for real);
 *      - under a simulated UTC host (the probe's child reports UTC; lib/proc.run is wrapped only for that one probe
 *        command), the default score.js and batch.js paths refuse: environment_error rows / preflight_tz.
 * No model, no Ollama, no real batch.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const V2 = path.join(ROOT, 'bench', 'kan106-eval-v2');
const HELD = path.join(V2, 'held-out');
const PLAN = JSON.parse(fs.readFileSync(path.join(V2, 'plan.json'), 'utf8'));
const proc = require('../../lib/proc');
const hostSnapshot = require('../../bench/kan106-eval-v2/host-snapshot');
const SHA = 'a'.repeat(40);
const IDS = Array.from({ length: 12 }, (_, i) => `H${String(i + 1).padStart(2, '0')}`);

test('hermeticity guard: every v2 scoreProfile / runBatch call in test/unit injects zoneProbe (the default probe reads the host system zone)', () => {
  const dir = path.join(ROOT, 'test', 'unit');
  const offenders = [];
  for (const f of fs.readdirSync(dir).filter((x) => /^kan106.*\.test\.js$/.test(x) && x !== path.basename(__filename))) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    if (!/kan106-eval-v2\/(score|batch)/.test(src)) continue;   // v1 runBatch is another function
    const calls = [...src.matchAll(/\b(scoreProfile|runBatch)\(\{/g)];
    for (const m of calls) {
      // the call's object literal, up to its matching "})"
      let depth = 0; let i = m.index + m[0].length - 1; let end = i;
      for (; end < src.length; end++) { if (src[end] === '{') depth++; else if (src[end] === '}') { depth--; if (depth === 0) break; } }
      if (!/\bzoneProbe\b/.test(src.slice(i, end))) offenders.push(`${f}:${src.slice(0, m.index).split('\n').length} ${m[1]}`);
    }
  }
  assert.deepEqual(offenders, [], 'inject zoneProbe in these calls');
});

test('the real probe ignores the parent TZ: TZ=UTC (or Tokyo) on the parent never reaches it, exactly as for qb-check-runner children', () => {
  const base = { PATH: process.env.PATH, HOME: process.env.HOME };
  const host = hostSnapshot.checkRunnerZone(base);
  assert.equal(typeof host, 'string');
  for (const tz of ['UTC', 'Asia/Tokyo', 'America/Chicago']) {
    assert.deepEqual(Object.keys(hostSnapshot.checkRunnerEnv({ ...base, TZ: tz })), ['PATH', 'HOME', 'NODE_ENV']);
    assert.equal(hostSnapshot.checkRunnerZone({ ...base, TZ: tz }), host, `TZ=${tz} on the parent does not change the probe`);
  }
});

test('scoreProfile with NO injected probe uses the real one and refuses whenever it does not report America/Chicago (the refusal branch runs for real on a UTC host)', () => {
  const score = require('../../bench/kan106-eval-v2/score');
  const real = hostSnapshot.checkRunnerZone(process.env);
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kan106-ci-zone-'));
  try {
    const r = score.scoreProfile({ batch: { profile: 'P-Mac', qb_revision: SHA, model_after: { digest_matches: true }, items: [] }, runs: {}, runsRoot: path.join(d, 'runs'), itemsRoot: HELD, plan: PLAN, profile: 'P-Mac' });
    assert.equal(r.grading_zone.check_runner_zone, real);
    assert.equal(r.grading_zone.ok, real === 'America/Chicago');
    assert.equal(r.environment_errors.some((e) => e.kind === 'grading_tz'), real !== 'America/Chicago');
    assert.equal(r.gates.profile_validity, real === 'America/Chicago' ? 'valid' : 'invalid_environment');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

/** Simulate a host whose SYSTEM zone is UTC (a GitHub runner): the probe's TZ-less child reports UTC. Only that one
 *  probe command is intercepted; the real checkRunnerZone/checkRunnerEnv code runs. */
function onUtcHost(fn) {
  const realRun = proc.run;
  proc.run = function (cmd, args, opts) {
    if (Array.isArray(args) && /resolvedOptions\(\)\.timeZone/.test(args.join(' ')) && opts && opts.env && !('TZ' in opts.env)) return { status: 0, stdout: 'UTC', stderr: '' };
    return realRun.apply(this, arguments);
  };
  try { return fn(); } finally { proc.run = realRun; }
}

test('under TZ=UTC (simulated UTC host) the REAL default checks still fire: score.js grades nothing (environment_error, invalid_environment), batch.js refuses preflight_tz before any model contact', async () => {
  const score = require('../../bench/kan106-eval-v2/score');
  const { runBatch } = require('../../bench/kan106-eval-v2/batch');
  assert.equal(onUtcHost(() => hostSnapshot.checkRunnerZone(process.env)), 'UTC');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kan106-ci-zone-utc-'));
  const oldTz = process.env.TZ;
  process.env.TZ = 'America/Chicago';   // even a Chicago TZ on the scorer itself cannot make it pass
  try {
    const runs = { H01: { status: 'launched', run_id: '00000000-0000-0000-0000-000000000001', exit_code: 1, signal: null } };
    const r = onUtcHost(() => score.scoreProfile({ batch: { profile: 'P-Mac', qb_revision: SHA, model_after: { digest_matches: true }, items: [{ id: 'H01', gate: { rule: 'cold', admit: true } }] },
      runs, runsRoot: path.join(d, 'runs'), itemsRoot: HELD, plan: PLAN, profile: 'P-Mac' }));
    assert.deepEqual(r.grading_zone, { frozen: 'America/Chicago', check_runner_zone: 'UTC', ok: false });
    assert.equal(r.rows.find((x) => x.id === 'H01').result, 'environment_error');
    assert.equal(r.gates.profile_validity, 'invalid_environment');
    assert.equal(r.gates.verdict, 'incomplete');

    // batch.js default probe (no zoneProbe injected), everything else faked and frozen-looking
    const p = JSON.parse(JSON.stringify(PLAN));
    const n = p.normative;
    n.status.frozen = true; n.qb_under_test.sha = SHA; n.batch.authorized_profiles = ['P-Mac'];
    Object.assign(n.held_out, { order: IDS, spec_manifest_sha256: 's'.repeat(64), packet_manifest_sha256: 'p'.repeat(64), base_shas: Object.fromEntries(IDS.map((id) => [id, 'b'.repeat(40)])) });
    Object.assign(n.profiles['P-Mac'], { platform: process.platform, arch: process.arch, min_total_memory_bytes: 1, host_label: 'TEST', owner_approval: 'TEST-NOT-REAL', window_start_utc: '2000-01-01T00:00:00Z', window_end_utc: '2100-01-01T00:00:00Z' });
    const fetched = []; const spawned = [];
    const out = path.join(d, 'out');
    const b = await (async () => {
      const realRun = proc.run;
      proc.run = function (cmd, args, opts) {
        if (Array.isArray(args) && /resolvedOptions\(\)\.timeZone/.test(args.join(' ')) && opts && opts.env && !('TZ' in opts.env)) return { status: 0, stdout: 'UTC', stderr: '' };
        return realRun.apply(this, arguments);
      };
      try {
        return await runBatch({ out, expectedSha: SHA, profile: 'P-Mac', plan: p, packetInfo: { manifest_sha256: 'p'.repeat(64), spec_manifest_sha256: 's'.repeat(64), base_shas: Object.fromEntries(IDS.map((id) => [id, 'b'.repeat(40)])) },
          itemsRoot: HELD, inherited: { PATH: process.env.PATH, HOME: process.env.HOME, TZ: 'America/Chicago' },
          fetchJson: async (u) => { fetched.push(u); return null; }, spawnChild: async () => { spawned.push(1); return { status: 0 }; },
          takeSnapshot: async () => ({ os: { platform: process.platform, arch: process.arch }, memory: { total_bytes: 64 * 1024 ** 3, available_bytes: 64 * 1024 ** 3, swap_used_bytes: 0, pressure: { kind: 'darwin_level', level: 1 } }, ollama: { loaded: [] } }),
          releaseModel: async () => ({}), dotenvPath: path.join(d, 'no.env'), now: () => Date.now(), log: () => {} });
      } finally { proc.run = realRun; }
    })();
    assert.equal(b.refused, true);
    assert.ok(b.reasons.some((x) => /^preflight_tz: /.test(x)), b.reasons.join('\n'));
    assert.deepEqual([fetched.length, spawned.length], [0, 0], 'no model server contact, no child');
    assert.equal(JSON.parse(fs.readFileSync(path.join(out, 'batch.json'), 'utf8')).model_failure, false);
  } finally {
    if (oldTz === undefined) delete process.env.TZ; else process.env.TZ = oldTz;
    fs.rmSync(d, { recursive: true, force: true });
  }
});
