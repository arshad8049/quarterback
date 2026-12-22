/**
 * KAN-44 ruling 11144, kit K2 round 5: the re-review of 79c3b7f's lock holder (scripts/qb31-walkthrough.sh). Fakes
 * only: extracted kit functions (test/helpers/kan44-kit-harness.js), a temp evidence dir and HOME, system binaries
 * guarded, the Perl flock(2) stand-in (test/helpers/fakeflock/flock: the command inherits the lock descriptor, like
 * util-linux flock without -o). Each "kit" is its own bash process in its own process group, killed afterwards.
 *   H6 HUP or TERM to the kit's process group must not free the lock while the kit is still in its signal handler
 *      (step 12, final usage, evidence): the holder ignores them and keeps the lock until the kit is gone.
 *   H3 release is immediate: a new kit right after a clean exit (EXIT trap lock_release) takes the lock at once.
 *   H1 the refusal names the real cause: an unopenable lock file is not "another copy of the kit".
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { has, tmp, allFns, vars, cleanEnv } = require('../helpers/kan44-kit-harness');

const FAKEFLOCK = path.join(__dirname, '..', 'helpers', 'fakeflock');
const need = (...n) => { for (const x of n) assert.ok(has(x), `${x}() defined`); };
const env = () => cleanEnv({ PATH: `${FAKEFLOCK}:${process.env.PATH}` });
const prelude = (d) => `set -uo pipefail\n${vars(d)}\n${allFns()}\nbold() { :; }\n`;
const killGroup = (pid) => { if (pid) { try { process.kill(-pid, 'SIGKILL'); } catch { /* gone */ } } };

describe('H6: a signal to the process group does not free the lock while the kit is in its handler', () => {
  for (const sig of ['HUP', 'TERM']) {
    test(`${sig}: kit A is still in its handler, so kit B's take_lock is refused; after A exits B gets the lock`, () => {
      need('take_lock', 'lock_release');
      const d = tmp('kan44-k2r5-sig-');
      // A: takes the lock, then a handler that keeps running (like on_signal's step 12 / final usage / evidence).
      fs.writeFileSync(path.join(d, 'a.sh'), `${prelude(d)}take_lock; echo "a=$?" > "$EV/a.out"
trap 'echo in-handler >> "$EV/a.out"; sleep 4; echo done >> "$EV/a.out"; lock_release; exit 130' ${sig}
sleep 30\n`);
      fs.writeFileSync(path.join(d, 'b.sh'), `${prelude(d)}take_lock >/dev/null 2>&1; rc=$?; lock_release; echo "$rc"\n`);
      let pg;
      try {
        // A in its own process group (setsid via perl), the signal sent to the whole group as an SSH drop / kill would.
        const r = spawnSync('bash', ['-c', `perl -e 'setpgrp(0,0); exec @ARGV' bash "$1/a.sh" & ap=$!; echo "$ap" > "$1/a.pid"
sleep 1.5; kill -${sig} -- -$ap; sleep 1.2
alive=no; kill -0 $ap 2>/dev/null && alive=yes
echo "during=$(bash "$1/b.sh") alive=$alive"
wait $ap 2>/dev/null; sleep 0.3
echo "after=$(bash "$1/b.sh")"`, 'x', d], { encoding: 'utf8', timeout: 60_000, env: env() });
        pg = Number(fs.readFileSync(path.join(d, 'a.pid'), 'utf8'));
        const aout = fs.readFileSync(path.join(d, 'a.out'), 'utf8');
        assert.match(aout, /a=0/, aout);
        assert.match(aout, /in-handler/, `A received ${sig} and ran its handler: ${aout}`);
        assert.match(r.stdout, /alive=yes/, `A is still in its handler at the check: ${r.stdout}`);
        assert.match(r.stdout, /during=1 /, `B took the lock while A was still running its handler: ${r.stdout}${r.stderr}`);
        assert.match(r.stdout, /after=0/, `B gets the lock once A has exited: ${r.stdout}`);
      } finally { killGroup(pg); fs.rmSync(d, { recursive: true, force: true }); }
    });
  }
});

describe('H3: release is immediate', () => {
  test('a kit that took the lock and released it on exit: a new kit takes the lock at once (no retry window)', () => {
    need('take_lock', 'lock_release');
    const d = tmp('kan44-k2r5-rel-');
    try {
      const r = spawnSync('bash', ['-c', `${prelude(d)}( take_lock; echo "a=$?"; lock_release )
take_lock; echo "b=$?"; lock_release`], { encoding: 'utf8', timeout: 60_000, env: env() });
      assert.match(r.stdout, /a=0/, r.stdout + r.stderr);
      assert.match(r.stdout, /b=0/, `refused right after a clean release: ${r.stdout}${r.stderr}`);
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  });

  test('lock_release stops the process that actually holds the lock (the holder\'s child), not only flock', () => {
    need('lock_release');
    const body = allFns().split('\nlock_release() {')[1].split('\n}')[0];
    assert.match(body, /LOCK_HOLDER_SH/, 'lock_release kills the recorded holder child');
  });
});

describe('H1: the refusal names the real cause', () => {
  test('a refused second take_lock in the same kit does not lose the lock it already holds', () => {
    need('take_lock', 'lock_release');
    const d = tmp('kan44-k2r5-keep-');
    try {
      const r = spawnSync('bash', ['-c', `${prelude(d)}take_lock; echo "a=$?"; take_lock >/dev/null; echo "again=$?"
( bash -c "$(declare -f take_lock lock_release); LOCK_FILE='$LOCK_FILE'; take_lock >/dev/null; echo other=\\$?" )
lock_release; take_lock; echo "after=$?"; lock_release`], { encoding: 'utf8', timeout: 60_000, env: env() });
      assert.match(r.stdout, /a=0/, r.stdout + r.stderr);
      assert.match(r.stdout, /again=1/, r.stdout);
      assert.match(r.stdout, /other=1/, `another process took the lock after a refused retry: ${r.stdout}`);
      assert.match(r.stdout, /after=0/, `the held lock was lost track of, so release did not free it: ${r.stdout}`);
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  });

  test('an unopenable lock file is refused as such, not as "another copy of the kit"', () => {
    need('take_lock');
    const d = tmp('kan44-k2r5-open-');
    try {
      const r = spawnSync('bash', ['-c', `${prelude(d)}LOCK_FILE="$EV/no-such-dir/.qb31-attempt.lock"; take_lock; echo "rc=$?"`],
        { encoding: 'utf8', timeout: 60_000, env: env() });
      assert.match(r.stdout, /rc=1/, r.stdout + r.stderr);
      assert.doesNotMatch(r.stdout, /another copy/, r.stdout);
      assert.match(r.stdout, /cannot open the run lock file/, r.stdout);
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  });

  test('a holder that never becomes ready gets its own refusal, not "another copy"', () => {
    need('take_lock');
    const body = allFns().split('\ntake_lock() {')[1].split('\n}\n')[0];
    assert.match(body, /did not start/, 'the timeout has its own wording');
    assert.match(body, /or one exited in the last few seconds/, 'the held-lock refusal mentions a just-exited copy');
  });
});
