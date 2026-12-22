/**
 * KAN-44 ruling 11144, kit K2 round 3: the three minors of the re-review of 2a7ce52 (scripts/qb31-walkthrough.sh).
 * Fakes only (test/helpers/kan44-kit-harness.js): extracted kit functions, a temp evidence dir and HOME, every system
 * binary the kit could reach stubbed as a failing shell function (node included), Docker as a shell-function fake.
 *   N1  the proxy watcher started inside s7/s9's `id=$(demo_run ...)` is stopped by on_signal (and on exit): its pid
 *       is kept in logs/proxy-watch.pid, readable by the parent shell. Driven through the real s7 -> demo_run path,
 *       with INT sent to the whole process group (a detached bash).
 *   N2  a signal at a usage prompt records a HOLD (ACCEPTANCE HELD); a final-usage log without a RESULT line is not
 *       a record (asked again at the end).
 *   N3  one copy of the kit at a time: an exclusive non-blocking flock on a lock file next to ~/.qb31-attempt, for
 *       every live run (--from 1, 2 and 12); refused when the lock is held or flock is missing.
 *   and the pre-step-7 prompt asks for a real "$0.00" in the Console (blank or loading is not zero).
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { SRC, KEY, has, tmp, read, allFns, vars, cleanEnv, bash } = require('../helpers/kan44-kit-harness');

const need = (...n) => { for (const x of n) assert.ok(has(x), `${x}() defined`); };
const NOW = 1_800_000_000;
const write = (d, f, s) => { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), s); };
const snap = (d) => { const o = {}; const L = path.join(d, 'logs'); for (const f of fs.existsSync(L) ? fs.readdirSync(L) : []) { const p = path.join(L, f); if (fs.statSync(p).isFile()) o[f] = read(p); } return o; };
const sleep = (s) => spawnSync('sleep', [String(s)]);

// ── N1 ────────────────────────────────────────────────────────────────────────
describe('N1: on_signal stops the proxy watcher started inside demo_run', () => {
  test('INT to the process group during the real s7 -> demo_run: exit 130, step 7 INTERRUPTED, the watcher stops polling', () => {
    need('on_signal', 'install_traps');
    const d = tmp('kan44-k2r3-orphan-');
    const script = `set -uo pipefail\nexec 9<&0\n${vars(d)}\n${allFns()}
bold() { :; }
now() { echo ${NOW}; }
dockr() { case "$1" in ps) date +%s >> "$EV/heartbeat"; return 0 ;; volume) [ "\${2:-}" = ls ] && cat "$LOGS/volumes-now.txt"; return 0 ;; esac; return 0; }
operator_pause() { return 0; }
launch_ok() { return 0; }
rec() { sleep 2; kill -INT 0; sleep 5; }
s12() { echo s12 >> "$EV/trace"; }
machine_table() { :; }
echo ${NOW} > "$LOGS/window-start"
install_traps
CURRENT_STEP=7; s7
echo "not reached" >> "$EV/trace"`;
    let r;
    try {
      r = spawnSync('bash', ['-c', script], { encoding: 'utf8', detached: true, input: '0.10\nFRESH\nREVOKED\n', timeout: 60_000, env: cleanEnv({ ANTHROPIC_API_KEY: KEY }) });
      sleep(1.5); const a = read(path.join(d, 'heartbeat')).split('\n').filter(Boolean).length;
      sleep(3); const b = read(path.join(d, 'heartbeat')).split('\n').filter(Boolean).length;
      const steps = read(path.join(d, 'steps.tsv')), trace = read(path.join(d, 'trace')), logs = snap(d);
      assert.equal(r.status, 130, r.stdout + r.stderr);
      assert.ok(a > 0, 'the watcher was running during the demo');
      assert.equal(b, a, `the watcher kept polling after the kit exited (${a} then ${b} polls)`);
      assert.match(steps, /^7\t.*\tINTERRUPTED\t/m, steps);
      assert.match(trace, /s12/); assert.doesNotMatch(trace, /not reached/);
      assert.equal(logs['proxy-watch.pid'], undefined, 'the pid file is removed once the watcher is stopped');
      assert.match(logs['pause-final.log'] || '', /RESULT CLEAR/, 'the final usage record still ran');
    } finally {
      if (r && r.pid) { try { process.kill(-r.pid, 'SIGKILL'); } catch { /* group already gone */ } }
      fs.rmSync(d, { recursive: true, force: true });
    }
  });
  test('proxy_watch_start keeps the watcher pid (and capture dir) in logs/proxy-watch.pid; proxy_watch_stop works from it alone', () => {
    const d = tmp('kan44-k2r3-pid-');
    const run = (script) => spawnSync('bash', ['-c', `set -uo pipefail\n${script}`], { encoding: 'utf8', detached: true, timeout: 60_000, env: cleanEnv() });
    let r;
    try { r = run(`${vars(d)}\n${allFns()}\ndockr() { return 0; }
( proxy_watch_start 07; cat "$LOGS/proxy-watch.pid" > "$EV/seen" )
w=$(cut -f1 "$EV/seen"); kill -0 "$w" && echo alive-before
PROXY_WATCH=""; proxy_watch_stop
sleep 2; kill -0 "$w" 2>/dev/null && echo alive-after; [ -e "$LOGS/proxy-watch.pid" ] && echo pidfile-left; [ -e "$LOGS/proxy/07/capture.tsv" ] && echo capture-written; true`);
    } finally { if (r && r.pid) { try { process.kill(-r.pid, 'SIGKILL'); } catch { /* gone */ } } }
    const seen = read(path.join(d, 'seen'));
    fs.rmSync(d, { recursive: true, force: true });
    assert.match(seen, new RegExp(`^\\d+\\t${d.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/logs/proxy/07(\\t.+)?$`, 'm'), seen + r.stderr);
    assert.match(r.stdout, /alive-before/);
    assert.doesNotMatch(r.stdout, /alive-after|pidfile-left/, r.stdout);
    assert.match(r.stdout, /capture-written/);
  });
  test('an EXIT trap also kills a watcher left behind', () => {
    assert.match(allFns(), /trap '[a-z_]+' EXIT/);
  });
});

// ── N2 ────────────────────────────────────────────────────────────────────────
describe('N2: a signal at a usage prompt holds; a header-only final log is not a record', () => {
  function sigAt(body, setup) {
    need('on_signal', 'install_traps');
    const d = tmp('kan44-k2r3-sig-'); setup(d);
    const r = bash(`${vars(d)}\n${allFns()}\nbold() { :; }\nnow() { echo ${NOW}; }\ns12() { :; }\nmachine_table() { :; }
ask() { kill -TERM $$; sleep 1; return 1; }   # the signal arrives while the operator is at the prompt
install_traps
${body}
echo "not reached"`);
    const o = { r, logs: snap(d), steps: read(path.join(d, 'steps.tsv')) };
    fs.rmSync(d, { recursive: true, force: true });
    return o;
  }
  const runs3 = 'demo: r1\nrerun after recovery: r2\ninvalid-key drill: r3\n';
  test('during the post-drill final usage prompt → RESULT HOLD in pause-09b-final.log and an ACCEPTANCE HELD entry', () => {
    const o = sigAt('CURRENT_STEP=9b; final_usage', (d) => { write(d, 'run-ids.txt', runs3); write(d, 'logs/usage.tsv', '09b-pre\t1.20\n'); });
    assert.equal(o.r.status, 130, o.r.stdout + o.r.stderr);
    assert.doesNotMatch(o.r.stdout, /not reached/);
    assert.match(o.logs['pause-09b-final.log'] || '', /^RESULT HOLD: .*interrupted/m, JSON.stringify(o.logs));
    assert.match(o.logs['acceptance-held.tsv'] || '', /09b-final/);
  });
  test('during the end-of-attempt final usage prompt → RESULT HOLD in pause-final.log and an ACCEPTANCE HELD entry', () => {
    const o = sigAt('attempt_end', (d) => { write(d, 'run-ids.txt', 'demo: r1\n'); write(d, 'logs/usage.tsv', '07-pre\t0\n'); });
    assert.equal(o.r.status, 130, o.r.stdout + o.r.stderr);
    assert.match(o.logs['pause-final.log'] || '', /^RESULT HOLD: .*interrupted/m, JSON.stringify(o.logs));
    assert.match(o.logs['acceptance-held.tsv'] || '', /\bfinal\b/);
  });
  test('during an operator pause before a launch → RESULT HOLD in its log', () => {
    const o = sigAt('CURRENT_STEP=9; operator_pause 09-pre "the recovery task" 07 0', (d) => {
      write(d, 'logs/07-volumes.log', '07: x\nRESULT complete; cleanup clean\n'); write(d, 'run-ids.txt', 'demo: r1\n'); });
    assert.match(o.logs['pause-09-pre.log'] || '', /^RESULT HOLD: .*interrupted/m, JSON.stringify(o.logs));
    assert.match(o.steps, /^9\t.*\tINTERRUPTED\t/m);
  });
  function end(setup, input) {
    need('attempt_end');
    const d = tmp('kan44-k2r3-end-'); setup(d);
    const r = bash(`${vars(d)}\n${allFns()}\nbold() { :; }\nattempt_end; echo "rc=$?"`, { input });
    const o = { r, logs: snap(d) }; fs.rmSync(d, { recursive: true, force: true }); return o;
  }
  test('a header-only pause-final.log (the kit died at the prompt) is asked again and recorded', () => {
    const o = end((d) => { write(d, 'run-ids.txt', 'demo: r1\n'); write(d, 'logs/pause-final.log', 'final usage at the end of the attempt at T; last recorded figure: 0\n'); }, '0.30\nFRESH\nREVOKED\n');
    assert.match(o.logs['pause-final.log'], /RESULT CLEAR/, o.r.stdout + o.r.stderr);
  });
  test('a header-only pause-09b-final.log does not stand for the drill\'s final record: the end record is asked', () => {
    const o = end((d) => { write(d, 'run-ids.txt', runs3); write(d, 'logs/pause-09b-final.log', 'final usage after the drill at T; pre-drill figure: 1.20\n'); }, '1.20\nFRESH\nREVOKED\n');
    assert.match(o.logs['pause-final.log'] || '', /RESULT CLEAR/, JSON.stringify(o.logs));
  });
  test('control: a final record with a RESULT line is not asked again', () => {
    const o = end((d) => { write(d, 'run-ids.txt', runs3); write(d, 'logs/pause-09b-final.log', 'x\nRESULT CLEAR\n'); }, '');
    assert.equal(o.logs['pause-final.log'], undefined);
  });
});

// ── N3 ────────────────────────────────────────────────────────────────────────
describe('N3: one copy of the kit at a time (exclusive flock)', () => {
  // Round 4: a realistic flock everywhere: the Perl flock(2) stand-in (test/helpers/fakeflock/flock), or the real
  // util-linux flock (Linux CI); the exit-code stub of round 3 could not model a lock.
  const FAKEFLOCK = path.join(__dirname, '..', 'helpers', 'fakeflock');
  function lock({ mode = 'free' } = {}) {
    need('take_lock');
    const d = tmp('kan44-k2r3-lock-'); const bin = path.join(d, 'bin'); fs.mkdirSync(bin);
    const real = spawnSync('bash', ['-c', 'command -v flock'], { encoding: 'utf8' }).stdout.trim();
    if (mode === 'real-held') assert.ok(real, 'util-linux flock is installed (Linux)');
    const p = mode === 'missing' ? bin : mode === 'real-held' ? `${path.dirname(real)}:/usr/bin:/bin` : `${FAKEFLOCK}:/usr/bin:/bin`;
    const pre = mode === 'held' ? 'flock -x "$LOCK_FILE" sleep 4 >/dev/null 2>&1 & sleep 1'
      : mode === 'real-held' ? '( flock -x 7; sleep 4 ) 7>>"$LOCK_FILE" >/dev/null 2>&1 & sleep 1' : '';
    const r = bash(`${vars(d)}\n${allFns()}\nPATH='${p}'\n${pre}\nFAKEFLOCK_TRACE='${d}/flock-trace' take_lock; echo "rc=$?"`);
    const o = { r, out: r.stdout + r.stderr, rc: Number((/rc=(\d+)/.exec(r.stdout) || [])[1]), trace: read(path.join(d, 'flock-trace')) };
    fs.rmSync(d, { recursive: true, force: true });
    return o;
  }
  test('a lock already held by another copy → refused', () => {
    const o = lock({ mode: 'held' });
    assert.equal(o.rc, 1, o.out); assert.match(o.out, /another copy/);
    assert.match(o.trace, /-n/, 'non-blocking');
  });
  test('flock missing → a live run is refused', () => {
    const o = lock({ mode: 'missing' });
    assert.equal(o.rc, 1, o.out); assert.match(o.out, /flock/);
  });
  test('control: the lock is free → taken', () => assert.equal(lock({ mode: 'free' }).rc, 0));
  const hasFlock = spawnSync('bash', ['-c', 'command -v flock'], { encoding: 'utf8' }).status === 0;
  test('with the real flock (Linux): a lock held by another process → refused', { skip: process.platform === 'darwin' && !hasFlock && 'macOS without util-linux flock (Linux CI always runs it)' }, () => {
    const o = lock({ mode: 'real-held' });
    assert.equal(o.rc, 1, o.out);
  });
  test('the lock is taken for every live run (--from 1, 2 and 12), before attempt_preflight; LOCK_FILE sits next to the marker', () => {
    const call = SRC.indexOf('take_lock || exit 2');
    assert.ok(call > 0 && call < SRC.indexOf('\nattempt_preflight '), 'before attempt_preflight');
    assert.match(SRC, /\nLOCK_FILE="\$HOME\/\.qb31-attempt\.lock"/);
    const line = SRC.slice(SRC.lastIndexOf('\n', call), SRC.indexOf('\n', call));
    assert.match(line, /NO_AGENT/, 'gated on a live run only');
    assert.doesNotMatch(line, /FROM/, 'whatever --from');
  });
});

describe('the pre-step-7 prompt', () => {
  test('asks for a real "$0.00" in the Console usage for the dedicated workspace; blank or loading is not zero', () => {
    need('operator_pause');
    const d = tmp('kan44-k2r3-zero-');
    const r = bash(`${vars(d)}\n${allFns()}\nbold() { echo "$*"; }\noperator_pause 07-pre "the demo (step 7)" - 0 zero; echo "rc=$?"`, { input: '0\nFRESH\nCLEAR\n' });
    fs.rmSync(d, { recursive: true, force: true });
    const out = r.stdout + r.stderr;
    assert.match(out, /\$0\.00/, out);
    assert.match(out, /blank|loading/i);
    assert.match(out, /Console/);
  });
});
