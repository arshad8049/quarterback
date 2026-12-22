/**
 * KAN-44 senior ruling 11147 (scripts/qb31-walkthrough.sh), kit round 6. Fakes only: extracted kit functions
 * (test/helpers/kan44-kit-harness.js), temp evidence dir and HOME, every system binary the kit could reach replaced by
 * a stub on PATH that records, at its own entry, only whether the key value is anywhere in its environment
 * (PRESENT/ABSENT) and whether it is in its argv (ARGV-LEAK); a Perl flock(2) stand-in; a dummy sk-ant-api03-FAKE key.
 *   §2 the key is never exported by default: the kit refuses an ANTHROPIC_API_KEY (or other credential variable) in
 *      its own environment, reads the key from the operator's terminal into an unexported variable, and delivers it
 *      only to the QB commands that need it (the task launches and doctor), for that one command. The lock holder and
 *      its descendants, ollama serve, the proxy watcher, docker, the install steps, the pauses and the drill never
 *      see it; it is cleared after REVOKED and on exit or a signal. Reproduced first with the senior's setup: the
 *      isolated take_lock, a stub lock and a sentinel passed to a child shell.
 *   §3 no launch with less than its 20-minute bound left in the 2-hour or the 90-minute window; the read-only audit
 *      and the final usage reconciliation still run after the cutoff.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { SRC, KIT, KIT_SHA, CAND, has, tmp, read, allFns, vars, cleanEnv } = require('../helpers/kan44-kit-harness');
const { registerFake } = require('../helpers/fake-registry');

const SENT = 'sk-ant-api03-FAKE-sentinel-11147-0123456789abcdef';
const FAKEFLOCK = path.join(__dirname, '..', 'helpers', 'fakeflock', 'flock');
const NOW = 1_800_000_000;
const need = (...n) => { for (const x of n) assert.ok(has(x), `${x}() defined`); };
const killGroup = (r) => { if (r && r.pid) { try { process.kill(-r.pid, 'SIGKILL'); } catch { /* gone */ } } };
const walk = (dir, skip = []) => { const out = []; const go = (p) => { for (const e of fs.readdirSync(p, { withFileTypes: true })) { const f = path.join(p, e.name); if (e.isDirectory()) { if (!skip.includes(e.name)) go(f); } else out.push(f); } }; go(dir); return out; };

/** Stubs on PATH, each recording "<name> PRESENT|ABSENT [ARGV-LEAK] <args>" in $d/entry at its own entry. */
function stubs(d) {
  const b = path.join(d, 'sbin'); fs.mkdirSync(b, { recursive: true });
  const head = (n) => `#!/bin/sh\nk=ABSENT; env | grep -q '${SENT}' && k=PRESENT\na=; case "$*" in *'${SENT}'*) a=ARGV-LEAK ;; esac\necho "${n} $k $a $*" >> '${d}/entry'\n`;
  const w = (n, body) => fs.writeFileSync(path.join(b, n), head(n) + body + '\n', { mode: 0o755 });
  for (const n of ['curl', 'apt-get', 'npm', 'git', 'pkill', 'systemctl']) w(n, 'exit 0');
  w('sudo', `case "$*" in *ollama*) : > '${d}/ollama-up' ;; esac\nexit 0`);   // systemd hosts: systemctl start ollama
  w('flock', `exec '${FAKEFLOCK}' "$@"`);
  w('sleep', 'exec /bin/sleep "$@"');
  w('docker', 'case "$1" in volume) [ "$2" = ls ] && cat "$LOGS_DIR/volumes-now.txt" 2>/dev/null ;; esac\nexit 0');
  w('ollama', `case "$1" in serve) : > '${d}/ollama-up'; exec /bin/sleep 20 ;; list) [ -e '${d}/ollama-up' ] && { echo "deepseek-r1:7b x"; exit 0; }; exit 1 ;; esac\nexit 0`);
  w('script', 'bash -c "$2" > "$3" 2>&1');
  // node: `qb.js doctor` prints a Mode K doctor; a task launch prints nothing; anything else fails (node is not needed)
  w('dummy', 'exit 0');
  w('node', `case "$*" in *qb.js\\ doctor*) printf '%s\\n' '✓ memory ok' '! agent-auth   ANTHROPIC_API_KEY is set; validity not verified' '✓ repository' '✓ test-runner node-test' '✓ docker'; exit 0 ;; *qb.js*) exit 0 ;; esac\nexit 97`);
  return { b, docker: registerFake(fs.realpathSync(path.join(b, 'docker'))) };
}
/** A harness bash in its own process group: the key arrives as the operator would give it (fd 9), never exported. */
function run(d, body, { input = '', env = {} } = {}) {
  const { b, docker } = stubs(d);
  const script = `set -uo pipefail\nexec 9<&0\n${vars(d)}\n${allFns(docker)}\nbold() { :; }\nnow() { echo ${NOW}; }
unset -f sudo apt-get curl ollama npm script git nohup systemctl pkill dockerd node
export LOGS_DIR="$LOGS"\n${body}`;
  const r = spawnSync('bash', ['-c', script], { encoding: 'utf8', detached: true, input, timeout: 90_000,
    env: cleanEnv({ PATH: `${b}:/usr/bin:/bin:/usr/sbin`, ...env }) });
  killGroup(r);
  const entry = read(path.join(d, 'entry')).split('\n').filter(Boolean);
  return { r, out: r.stdout + r.stderr, entry };
}
const absent = (entry, re, what) => { const l = entry.filter((x) => re.test(x)); assert.ok(l.length > 0, `${what} ran: ${entry.join('\n')}`); for (const x of l) assert.match(x, / ABSENT /, `${what} saw the key at entry: ${x}`); };

// ── §2 the senior's reproduction ────────────────────────────────────────────
describe('11147 §2: the run-lock holder and its descendants never inherit the key', () => {
  test('take_lock with the key exported to the kit (the old procedure): flock, its sh and sleep start without it', () => {
    need('take_lock');
    const d = tmp('kan44-k2r6-lock-');
    try {
      const o = run(d, `export ANTHROPIC_API_KEY='${SENT}'
take_lock; echo "took=$?"; sleep 1.2
if [ -r "/proc/$LOCK_HOLDER_SH/environ" ]; then tr '\\0' '\\n' < "/proc/$LOCK_HOLDER_SH/environ" | grep -c '${SENT}' > "$EV/proc-env"; fi
lock_release`);
      assert.match(o.r.stdout, /took=0/, o.out);
      absent(o.entry, /^flock /, 'the lock holder (flock)');
      absent(o.entry, /^sleep +\S* *1$/, 'the holder\'s sleep 1');   // (sleep 0.1 is take_lock's own poll in the kit, which here was given the key on purpose)
      if (fs.existsSync('/proc/self/environ')) assert.equal(read(path.join(d, 'proc-env')).trim(), '0', 'the holder sh environment (/proc/<pid>/environ) carries the key');
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  });
});

// ── §2 key acquisition ──────────────────────────────────────────────────────
describe('11147 §2: the kit asks for the key on the terminal; never inherited from the operator shell', () => {
  test('read_key reads the key from the terminal (fd 9) into an unexported variable; no child sees it', () => {
    need('read_key');
    const d = tmp('kan44-k2r6-read-');
    try {
      const o = run(d, `read_key; echo "rc=$?"\n[ "$QB31_KEY" = '${SENT}' ] && echo key-held\ndeclare -p QB31_KEY | grep -q -- '-x' && echo exported\nenv | grep -c '${SENT}' > "$EV/env-count"; git status`, { input: `${SENT}\n` });
      assert.match(o.r.stdout, /rc=0/, o.out);
      assert.match(o.r.stdout, /key-held/);
      assert.doesNotMatch(o.r.stdout, /exported/);
      assert.equal(read(path.join(d, 'env-count')).trim(), '0');
      absent(o.entry, /^git /, 'a child started after read_key');
      assert.ok(!o.out.includes(SENT), 'the key is never echoed');
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  });
  for (const [name, key] of [['a blank line', ' '], ['an OAuth token', 'sk-ant-oat01-FAKE-test-0123456789abcdef'], ['a short key', 'sk-ant-api03-short'], ['a trailing space', `${SENT} `], ['nothing (end of input)', null]]) {
    test(`read_key refuses ${name}, never echoing it`, () => {
      need('read_key');
      const d = tmp('kan44-k2r6-shape-');
      try {
        const o = run(d, 'read_key; echo "rc=$?"; echo "held=${QB31_KEY:+yes}"', { input: key === null ? '' : `${key}\n` });
        assert.match(o.r.stdout, /rc=1/, o.out);
        assert.match(o.r.stdout, /held=$/m, 'nothing kept');
        if (key && key.trim().length > 4) assert.ok(!o.out.includes(key.trim()));
      } finally { fs.rmSync(d, { recursive: true, force: true }); }
    });
  }
  function kit(args, env) {
    need('read_key');   // never run an older kit whole
    const home = tmp('kan44-k2r6-kit-'); const ev = path.join(home, 'ev');
    const r = spawnSync('bash', [KIT, ...args], { encoding: 'utf8', timeout: 20_000, input: '', env: cleanEnv({ HOME: home, QB31_EVIDENCE: ev, PATH: `/nonexistent-k2r6:${process.env.PATH}`, ...env }) });
    const o = { r, out: r.stdout + r.stderr, ev: fs.existsSync(ev) }; fs.rmSync(home, { recursive: true, force: true }); return o;
  }
  const LIVE = ['--ref', CAND, '--kit-sha256', KIT_SHA, '--no-llm-context', '--agent-model', 'claude-opus-5-5', '--mode-k'];
  for (const [name, env] of [['the key exported', { ANTHROPIC_API_KEY: SENT }], ['an empty ANTHROPIC_API_KEY exported', { ANTHROPIC_API_KEY: '' }]]) {
    for (const from of ['1', '2', '12']) {
      test(`the whole kit refuses ${name} (--from ${from}) before any action, never printing it`, () => {
        const o = kit([...LIVE, '--from', from], env);
        assert.equal(o.r.status, 2, o.out);
        assert.match(o.out, /ANTHROPIC_API_KEY is in the kit's environment: unset it/);
        assert.equal(o.ev, false);
        assert.ok(!o.out.includes(SENT));
      });
    }
  }
  test('the kit reads the key after opening the terminal and before the lock, only for --from 1 and 2', () => {
    const at = (s) => SRC.indexOf(s);
    const call = at('read_key || exit 2');
    assert.ok(call > at('exec 9<"$PAUSE_TTY"') && call < at('take_lock || exit 2'), 'after the terminal, before the lock');
    const line = SRC.slice(SRC.lastIndexOf('\n', call), SRC.indexOf('\n', call));
    assert.match(line, /FROM/); assert.match(line, /12/); assert.match(line, /NO_AGENT/);
  });
});

// ── §2 delivery scoped to the QB commands; absent everywhere else ────────────
describe('11147 §2: the key reaches only the QB commands that need it', () => {
  test('install steps, ollama serve, docker, the watcher, the lock holder, pauses: ABSENT; doctor and the task launches: PRESENT; never in argv or evidence', () => {
    need('read_key', 'with_key');
    const d = tmp('kan44-k2r6-scope-');
    try {
      const o = run(d, `read_key || exit 9
has_systemd() { return 1; }   # force the nohup ollama serve path (CI runners have systemd)
take_lock
s1; s2; s3; s4; s5; s6
echo ${NOW - 600} > "$LOGS/window-start"; echo ${NOW - 300} > "$LOGS/window-step7"; printf '%s' '07: x\nRESULT complete; cleanup clean\n' > "$LOGS/07-volumes.log"
operator_pause 09-pre "the recovery task (step 9)" 07 0
newest_run() { :; }; proxy_volumes_after() { :; }
demo_run 07-demo-run 07 >/dev/null
echo "--- end" >> "$EV/entry"
lock_release
write_evidence >/dev/null 2>&1`, { input: `${SENT}\n0.40\nFRESH\nCLEAR\n` });
      const e = o.entry.filter((l) => !/^--- end/.test(l));
      for (const [re, what] of [[/^sudo /, 'sudo (install)'], [/^curl /, 'curl (install)'], [/^npm /, 'npm'], [/^git /, 'git'], [/^ollama .*serve/, 'ollama serve'],
        [/^docker /, 'docker'], [/^flock /, 'the lock holder'], [/^script .*\/0[123]-/, 'script for the install steps']]) absent(e, re, what);
      const doctor = e.filter((l) => /^node .*qb\.js doctor/.test(l)), task = e.filter((l) => /^node .*qb\.js Add a clamp/.test(l));
      assert.ok(doctor.length >= 3, `doctor ran: ${e.join('\n')}`);
      for (const l of doctor) assert.match(l, /^node PRESENT /, `doctor needs the key (no API call): ${l}`);
      assert.equal(task.length, 1, `the demo launched once: ${e.join('\n')}`);
      assert.match(task[0], /^node PRESENT /);
      for (const l of e) assert.doesNotMatch(l, /ARGV-LEAK/, `the key is in argv: ${l}`);
      const leaks = walk(d, ['sbin']).filter((f) => !f.endsWith('/entry') && read(f).includes(SENT));
      assert.deepEqual(leaks, [], 'the key is in no evidence, log or work file');
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  });
  test('after REVOKED the drill and everything after it never see the real key; the kit has dropped it', () => {
    need('read_key');
    const d = tmp('kan44-k2r6-drill-');
    try {
      const o = run(d, `read_key || exit 9
echo ${NOW - 600} > "$LOGS/window-start"; echo ${NOW - 300} > "$LOGS/window-step7"; printf '%s' '09c: x\nRESULT complete; cleanup clean\n' > "$LOGS/09c-volumes.log"
proxy_watch_start() { PROXY_DIR="$LOGS/proxy/$1"; mkdir -p "$PROXY_DIR"; }; proxy_watch_stop() { :; }; proxy_volumes_after() { :; }
newest_run() { if [ -e "$EV/nr" ]; then echo run-9b; else : > "$EV/nr"; fi; }
run_field() { case "$2" in outcome) echo ERROR ;; outcome_reason) echo agent_auth_failed ;; attempts.length) echo 1 ;; *) echo null ;; esac; }
proxy_check() { : > "$LOGS/$1-proxy-hosts.log"; }; volume_check() { printf '%s' 'x\nRESULT complete; cleanup clean\n' > "$LOGS/$1-volumes.log"; }; context_ok() { return 0; }; context_note() { :; }
s9b
echo "after: key=\${QB31_KEY:+held}"; git log`, { input: `${SENT}\n0.40\nFRESH\nREVOKED\nCLEAR\n0.40\nFRESH\nREVOKED\n` });
      assert.match(o.r.stdout, /after: key=$/m, `the kit still holds the key after REVOKED: ${o.out}`);
      const drill = o.entry.filter((l) => /^node .*Add a clamp/.test(l));
      assert.equal(drill.length, 1, o.entry.join('\n'));
      assert.match(drill[0], /^node ABSENT /, 'the drill saw the real key');
      absent(o.entry, /^git /, 'a command after the drill');
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  });
  test('on_exit and on_signal clear the key from the kit', () => {
    need('read_key', 'on_signal');
    const d = tmp('kan44-k2r6-clear-');
    try {
      const a = run(d, `read_key; on_exit; echo "exit: key=\${QB31_KEY:+held}"`, { input: `${SENT}\n` });
      assert.match(a.r.stdout, /exit: key=$/m, a.out);
      const b = run(d, `read_key; s12() { :; }; write_evidence() { echo "at evidence: key=\${QB31_KEY:+held}" > "$EV/k"; }; CURRENT_STEP=7; on_signal TERM`, { input: `${SENT}\n` });
      assert.match(read(path.join(d, 'k')), /at evidence: key=$/m, b.out);
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  });
});

// ── §3 timing ────────────────────────────────────────────────────────────────
describe('11147 §3: no launch without its 20-minute bound left; the audit runs after the cutoff', () => {
  function lo(start, step7) {
    need('read_key');
    const d = tmp('kan44-k2r6-time-');
    try {
      const o = run(d, `read_key\necho ${start} > "$LOGS/window-start"; echo ${step7} > "$LOGS/window-step7"\nlaunch_ok rerun; echo "rc=$?"`, { input: `${SENT}\n` });
      return { out: o.out, rc: Number((/rc=(\d+)/.exec(o.r.stdout) || [])[1]) };
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  }
  test('19:59 left in the 2-hour window → refused (rc 1), naming the 20-minute bound', () => { const o = lo(NOW - (7200 - 1199), NOW - 60); assert.equal(o.rc, 1, o.out); assert.match(o.out, /20-minute/); });
  test('20:00 left in the 2-hour window → allowed', () => assert.equal(lo(NOW - (7200 - 1200), NOW - 60).rc, 0));
  test('19:59 left in the 90 minutes from step 7 → refused (rc 1)', () => { const o = lo(NOW - 600, NOW - (5400 - 1199)); assert.equal(o.rc, 1, o.out); assert.match(o.out, /20-minute/); });
  test('20:00 left in the 90 minutes from step 7 → allowed', () => assert.equal(lo(NOW - 600, NOW - (5400 - 1200)).rc, 0));
  test('after the cutoff the read-only audit (step 12) and the final usage record still run', () => {
    const d = tmp('kan44-k2r6-after-');
    try {
      const o = run(d, `echo ${NOW - 9000} > "$LOGS/window-start"; echo ${NOW - 8000} > "$LOGS/window-step7"; echo 'demo: r1' > "$RUNS"
resources_snapshot() { : > "$LOGS/volumes-$1.txt"; echo x > "$LOGS/resources-$1.txt"; echo ok > "$LOGS/resources-$1.status"; }
s12; attempt_end; cat "$STEPS"; cat "$LOGS/pause-final.log"`, { input: '0.80\nFRESH\nREVOKED\n' });
      assert.match(o.r.stdout, /^12\t.*\tPASS\t/m, o.out);
      assert.match(o.r.stdout, /RESULT CLEAR/);
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  });
});

describe('11147 documentation', () => {
  test('the header: no export of the key; the kit asks for it; delivery scoped; owner timers for in-flight stops and revocation', () => {
    const head = SRC.slice(0, SRC.indexOf('\nset -uo pipefail'));
    assert.doesNotMatch(head, /export ANTHROPIC_API_KEY/);
    assert.match(head, /asks for the key/i);
    assert.match(head, /11147/);
    assert.match(head, /owner .*timer/i);
    assert.match(head, /20-minute/);
  });
});

// Round-6 re-review M1: inherited shell options or startup files (SHELLOPTS=allexport / xtrace, BASH_ENV) must not
// export the key to children or write it to stderr.
describe('round-6 review M1: inherited allexport / xtrace / BASH_ENV cannot leak the key', () => {
  test('SHELLOPTS=allexport: after read_key, a plain child sees neither QB31_KEY nor the value', () => {
    need('read_key');
    const d = tmp('kan44-k2r6m1-ae-');
    try {
      run(d, `read_key >/dev/null 2>&1\nbash -c 'env' > "$EV/child-env"`, { input: `${SENT}\n`, env: { SHELLOPTS: 'allexport' } });
      const e = read(path.join(d, 'child-env'));
      assert.ok(e.length > 0, 'the child ran');
      assert.doesNotMatch(e, /^QB31_KEY=/m, 'QB31_KEY exported as a variable (exported function bodies under allexport mention the name only)');
      assert.ok(!e.includes(SENT), 'the key value reached a child through allexport');
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  });
  test('SHELLOPTS=xtrace: read_key and with_key never write the key to stderr', () => {
    need('read_key', 'with_key');
    const d = tmp('kan44-k2r6m1-xt-');
    try {
      const r = spawnSync('bash', ['-c', `exec 9<&0\n${vars(d)}\n${allFns()}\nbold() { :; }\nread_key; with_key true; echo done`],
        { encoding: 'utf8', input: `${SENT}\n`, timeout: 60_000, env: cleanEnv({ PATH: '/usr/bin:/bin', SHELLOPTS: 'xtrace' }) });
      assert.match(r.stdout, /done/, r.stdout + r.stderr);
      assert.ok(!r.stderr.includes(SENT), 'the key was traced to stderr');
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  });
  test('the kit turns off allexport and xtrace and drops BASH_ENV/ENV/BASH_XTRACEFD before anything else', () => {
    const top = SRC.split('\n').slice(0, 120).join('\n');
    assert.match(top, /^set \+a \+x$/m);
    assert.match(top, /^unset BASH_ENV ENV BASH_XTRACEFD$/m);
    assert.ok(SRC.indexOf('set +a +x') < SRC.indexOf('\npreflight_mode_k ') || SRC.indexOf('set +a +x') < SRC.indexOf('read_key\n'), 'before the key is read');
  });
});
