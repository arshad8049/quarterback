/**
 * KAN-44 kit v2, review of the green commit: a refused live step on resume must not overwrite the evidence row the
 * step already recorded. Resuming with --from 7 after step 7 finished keeps step 7's real PASS/FAIL row; only a step
 * that was started but has no row yet (e.g. the kit was killed mid-run) is recorded as SKIPPED. Fixtures only.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SRC = fs.readFileSync(path.join(__dirname, '..', '..', 'scripts', 'qb31-walkthrough.sh'), 'utf8');
const fn = (name) => { const i = SRC.indexOf(`\n${name}() {`); assert.ok(i >= 0, `${name}() defined`); return SRC.slice(i, SRC.indexOf('\n}\n', i) + 3); };

function refuse(stepsBefore) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kan44-refuse-'));
  const steps = path.join(d, 'steps.tsv'); const runs = path.join(d, 'run-ids.txt');
  fs.writeFileSync(steps, stepsBefore); fs.writeFileSync(runs, 'demo: 1d0e3fad-0187-4f6e-9e72-9b318069df1a\n');
  const r = spawnSync('bash', ['-c', `STEPS='${steps}'; RUNS='${runs}'\n${fn('step')}\n${fn('refuse_live')}\nrefuse_live 7 "Demo run (§3)" "verdict pass" demo`], { encoding: 'utf8' });
  const after = fs.readFileSync(steps, 'utf8'); fs.rmSync(d, { recursive: true, force: true });
  return { r, after };
}

test('an existing row is kept as it was', () => {
  const row = '7\tDemo run (§3)\tverdict pass\trun 1d0e3fad; outcome VERIFIED\tPASS\t325s\n';
  const { r, after } = refuse(row);
  assert.equal(after, row, r.stdout + r.stderr);
  assert.match(r.stdout, /not run again/);
});
test('a step with no row yet was interrupted: recorded as FAIL (11125 #70.2), naming the earlier run, not run again', () => {
  const { after } = refuse('');
  assert.match(after, /^7\t.*interrupted.*not run again.*1d0e3fad.*\tFAIL\t/m);
});
test('s7, s9 and s9b refuse through refuse_live', () => {
  for (const [s, k] of [['s7', 'demo'], ['s9', 'rerun after recovery'], ['s9b', 'invalid-key drill']]) {
    assert.ok(new RegExp(`live_guard "${k}" \\|\\| \\{ refuse_live `).test(fn(s)), s);
  }
});
