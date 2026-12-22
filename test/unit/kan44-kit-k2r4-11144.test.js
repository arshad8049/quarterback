/**
 * KAN-44 ruling 11144, kit K2 round 4: the re-review of 6aff3b5 (scripts/qb31-walkthrough.sh). Fakes only: extracted
 * kit functions (test/helpers/kan44-kit-harness.js), a temp evidence dir and HOME, system binaries guarded, a Perl
 * flock(2) stand-in for flock(1) (test/helpers/fakeflock/flock: a lock per open file description, like util-linux),
 * an `ollama` stub whose `serve` only sleeps, the real nohup. Each bash runs in its own process group, killed after.
 *   M1 (major) the run lock must not outlive the kit: no child the kit starts (a background `nohup ollama serve`, the
 *      proxy watcher, qb) may inherit it; after the kit exits, a fresh take_lock succeeds.
 *   M2 (minor) a stale or reused pid in logs/proxy-watch.pid is never killed: the pid must still be the watcher the
 *      kit started (its recorded start time); otherwise the stale file is removed and capture.tsv is left alone.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { has, tmp, read, allFns, vars, cleanEnv } = require('../helpers/kan44-kit-harness');

const FAKEFLOCK = path.join(__dirname, '..', 'helpers', 'fakeflock');
const need = (...n) => { for (const x of n) assert.ok(has(x), `${x}() defined`); };
const sleep = (s) => spawnSync('sleep', [String(s)]);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** bash with the harness prelude, in its own process group; the group is killed afterwards. */
function run(d, body, { env = {}, input = '' } = {}) {
  const r = spawnSync('bash', ['-c', `set -uo pipefail\nexec 9<&0\n${vars(d)}\n${allFns()}\nbold() { :; }\n${body}`],
    { encoding: 'utf8', detached: true, input, timeout: 60_000, env: cleanEnv({ PATH: `${FAKEFLOCK}:${path.join(d, 'obin')}:${process.env.PATH}`, ...env }) });
  return r;
}
const killGroup = (r) => { if (r && r.pid) { try { process.kill(-r.pid, 'SIGKILL'); } catch { /* gone */ } } };
/** An ollama stub: `serve` records its pid and sleeps (a persistent service that outlives the kit); `list` answers once serve ran. */
function ollamaStub(d) {
  const b = path.join(d, 'obin'); fs.mkdirSync(b, { recursive: true });
  fs.writeFileSync(path.join(b, 'ollama'), `#!/bin/sh\ncase "$1" in serve) echo $$ > '${d}/ollama.pid'; exec sleep 25 ;; list) [ -e '${d}/ollama.pid' ] && exit 0; exit 1 ;; esac\nexit 97\n`, { mode: 0o755 });
}

describe('M1: the run lock never outlives the kit', () => {
  test('a kit that took the lock and started `nohup ollama serve` (no systemd) exits: a later run takes the lock', () => {
    need('take_lock');
    const d = tmp('kan44-k2r4-inherit-'); ollamaStub(d);
    let r1, r2;
    try {
      r1 = run(d, 'unset -f nohup ollama\ntake_lock; echo "first=$?"\nhas_systemd() { return 1; }\nensure_ollama; echo "ollama=$?"');
      assert.match(r1.stdout, /first=0/, r1.stdout + r1.stderr);
      assert.match(r1.stdout, /ollama=0/, r1.stdout + r1.stderr);
      const op = Number(read(path.join(d, 'ollama.pid')));
      assert.ok(op > 0 && alive(op), 'the background service is still running after the kit exited');
      sleep(2);   // the kit is gone; anything it held is released within a second
      r2 = run(d, 'take_lock; echo "later=$?"');
      assert.match(r2.stdout, /later=0/, `a later run (e.g. --from 12) was refused: ${r2.stdout}${r2.stderr}`);
    } finally { killGroup(r1); killGroup(r2); const op = Number(read(path.join(d, 'ollama.pid'))); if (op > 0 && alive(op)) process.kill(op, 'SIGKILL'); fs.rmSync(d, { recursive: true, force: true }); }
  });

  const lsof = spawnSync('bash', ['-c', 'command -v lsof || ls /usr/sbin/lsof'], { encoding: 'utf8' }).stdout.trim().split('\n')[0];
  const hasProc = fs.existsSync('/proc/self/fd');
  test('neither the kit\'s own process nor a background child it starts holds the lock file open', { skip: process.platform === 'darwin' && !lsof && 'macOS without lsof (Linux always has /proc)' }, () => {
    need('take_lock');
    const d = tmp('kan44-k2r4-holders-'); ollamaStub(d);
    assert.ok(lsof || hasProc, 'lsof or /proc is available');
    const list = lsof ? `'${lsof}' -t "$LOCK_FILE" 2>/dev/null` : 'for f in /proc/[0-9]*/fd/*; do [ "$(readlink "$f" 2>/dev/null)" = "$LOCK_FILE" ] && { p=${f#/proc/}; echo "${p%%/*}"; }; done';
    let r;
    try {
      r = run(d, `unset -f nohup ollama\ntake_lock; echo "took=$?"\nhas_systemd() { return 1; }\nensure_ollama
( sleep 20 ) >/dev/null 2>&1 & echo $! > "$EV/bg.pid"
echo $$ > "$EV/kit.pid"; sleep 0.5; { ${list}; } | sort -u > "$EV/holders"`);
      assert.match(r.stdout, /took=0/, r.stdout + r.stderr);
      const holders = read(path.join(d, 'holders')).split('\n').filter(Boolean).map(Number);
      const kit = Number(read(path.join(d, 'kit.pid'))), oll = Number(read(path.join(d, 'ollama.pid'))), bg = Number(read(path.join(d, 'bg.pid')));
      assert.ok(holders.length > 0, 'the lock is held by someone (the holder) while the kit runs');
      for (const [name, pid] of [['the kit', kit], ['ollama serve', oll], ['a background subshell', bg]]) assert.ok(!holders.includes(pid), `${name} (${pid}) holds the lock file: ${holders}`);
    } finally { killGroup(r); const op = Number(read(path.join(d, 'ollama.pid'))); if (op > 0 && alive(op)) process.kill(op, 'SIGKILL'); fs.rmSync(d, { recursive: true, force: true }); }
  });

  test('while a kit runs the lock is held: a second copy is refused; it is released when that kit exits', () => {
    need('take_lock', 'install_traps');
    const e = tmp('kan44-k2r4-held-');
    const prelude = `set -uo pipefail\n${vars(e)}\n${allFns()}\nbold() { :; }\n`;
    fs.writeFileSync(path.join(e, 'first.sh'), `${prelude}take_lock; echo "first=$?"; install_traps; sleep 3\n`);
    fs.writeFileSync(path.join(e, 'next.sh'), `${prelude}take_lock; echo "$1=$?"\n`);
    let r;
    try {
      r = spawnSync('bash', ['-c', `bash "$1/first.sh" & sleep 1.5; bash "$1/next.sh" second; wait; sleep 1.5; bash "$1/next.sh" third`, 'x', e],
        { encoding: 'utf8', detached: true, timeout: 60_000, env: cleanEnv({ PATH: `${FAKEFLOCK}:${process.env.PATH}` }) });
      assert.match(r.stdout, /first=0/, r.stdout + r.stderr);
      assert.match(r.stdout, /second=1/, `a second copy is refused while the first runs: ${r.stdout}`);
      assert.match(r.stdout, /refused: another copy/);
      assert.match(r.stdout, /third=0/, `released after the first copy exited: ${r.stdout}`);
    } finally { killGroup(r); fs.rmSync(e, { recursive: true, force: true }); }
  });

  test('the kit never opens the lock file on an inheritable descriptor (no `exec N>>"$LOCK_FILE"`)', () => {
    need('take_lock');
    assert.doesNotMatch(allFns().split('\ntake_lock() {')[1].split('\n}\n')[0], /exec \d*[<>]+ *"?\$LOCK_FILE/);
  });
});

describe('M2: a stale or reused pid in logs/proxy-watch.pid is never killed', () => {
  function stale(path_) {
    need('install_traps');
    const d = tmp('kan44-k2r4-stale-');
    fs.mkdirSync(path.join(d, 'logs', 'proxy', '07'), { recursive: true });
    fs.writeFileSync(path.join(d, 'logs', 'proxy', '07', 'capture.tsv'), 'qb-x-proxy-inference\tcomplete\n');
    let r;
    try {
      r = run(d, `sleep 120 & victim=$!; echo $victim > "$EV/victim.pid"
printf '%s\\t%s\\n' "$victim" "$LOGS/proxy/07" > "$LOGS/proxy-watch.pid"   # an old run's file; the pid now belongs to an unrelated process
( s12() { :; }; machine_table() { :; }; FROM=12; install_traps
  ${path_ === 'signal' ? 'sh -c \'kill -TERM $PPID\'; sleep 1' : ':'}
  exit 0 ) >/dev/null 2>&1
sleep 0.5; kill -0 $victim 2>/dev/null && echo victim-alive; kill $victim 2>/dev/null; true`);
      return { r, capture: read(path.join(d, 'logs', 'proxy', '07', 'capture.tsv')), pidfile: fs.existsSync(path.join(d, 'logs', 'proxy-watch.pid')) };
    } finally { killGroup(r); fs.rmSync(d, { recursive: true, force: true }); }
  }
  test('normal exit: the unrelated process survives; the stale file is removed', () => {
    const o = stale('exit');
    assert.match(o.r.stdout, /victim-alive/, o.r.stdout + o.r.stderr);
    assert.equal(o.pidfile, false);
  });
  test('TERM (on_signal): the unrelated process survives and the old step\'s capture.tsv is not rewritten', () => {
    const o = stale('signal');
    assert.match(o.r.stdout, /victim-alive/, o.r.stdout + o.r.stderr);
    assert.equal(o.capture, 'qb-x-proxy-inference\tcomplete\n');
  });
  test('the pid file records the watcher\'s start time, and the kit\'s own watcher is still stopped from it', () => {
    const d = tmp('kan44-k2r4-own-');
    let r;
    try {
      r = run(d, `dockr() { return 0; }
( proxy_watch_start 07; cat "$LOGS/proxy-watch.pid" > "$EV/seen" )
w=$(cut -f1 "$EV/seen"); kill -0 "$w" && echo alive-before
PROXY_WATCH=""; proxy_watch_stop
sleep 2; kill -0 "$w" 2>/dev/null && echo alive-after; true`);
      const seen = read(path.join(d, 'seen'));
      assert.match(seen, /^\d+\t[^\t]+\/logs\/proxy\/07\t\S.*$/m, seen + r.stderr);
      assert.match(r.stdout, /alive-before/);
      assert.doesNotMatch(r.stdout, /alive-after/, 'the kit\'s own watcher (matching start time) is stopped');
    } finally { killGroup(r); fs.rmSync(d, { recursive: true, force: true }); }
  });
});
