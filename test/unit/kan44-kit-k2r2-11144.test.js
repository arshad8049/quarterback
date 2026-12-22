/**
 * KAN-44 ruling 11144, kit K2 round 2: the ten gaps of the independent review of 0acbaf8 (scripts/qb31-walkthrough.sh
 * only). Fakes only (test/helpers/kan44-kit-harness.js): extracted kit functions, a shell-function fake `dockr` for
 * Docker, stubbed steps, dummy keys; GNU sed semantics (gsed shim where sed is BSD). No Docker, model, network or key.
 *   R1  an interrupted live step (INT/TERM/HUP) is recorded INTERRUPTED (stops later launches); the proxy watcher is
 *       stopped; the step 12 audit, the final usage/REVOKED record and evidence.md still run. One audit-only
 *       continuation `--mode-k --from 12` after FAIL/STOPPED/HELD/INTERRUPTED or a pending live step: launches nothing.
 *   R2  final usage and revocation are recorded at the end of any attempt in which a real task was launched, when the
 *       drill's own final record did not run.
 *   R3  any step 6 baseline volume missing from `docker volume ls -q` (names only) holds: at each pause, before each
 *       launch, and in step 12.
 *   R4  a usage baseline right before step 7 must read exactly 0; a cumulative figure lower than the last recorded one
 *       holds (stale or misread).
 *   R5  a --no-agent rehearsal refuses an evidence directory with a live attempt, and defaults to its own directory.
 *   R6  one live attempt per Codespace: a marker outside the evidence directory; prior QB runs refuse a new attempt.
 *   R7  --from 2 needs the first run's logs/window-start and never re-creates it.
 *   R8  ANTHROPIC_API_KEY must look like an API key (sk-ant-api03-…, no whitespace, no OAuth token).
 *   R9  pause answers come from the operator's terminal (fd 9 on a readonly PAUSE_TTY=/dev/tty), never stdin.
 *   R10 a --no-agent rehearsal refuses any credential variable.
 * Red-phase safety: the whole kit is run only when the round-2 functions exist (so it refuses before any action).
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const H = require('../helpers/kan44-kit-harness');
const { SRC, KIT, KIT_SHA, CAND, KEY, has, tmp, read, allFns, bash, vars, rows, CLEAN, cleanEnv } = H;

const need = (...n) => { for (const x of n) assert.ok(has(x), `${x}() defined`); };
const NOW = 1_800_000_000;
const ALL = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '9b', '10', '11', '12'];

/** Run `body` in a harness on evidence dir d (created here); returns { r, d-files } and removes d. */
function harness(body, { input = '', env = {}, setup = () => {} } = {}) {
  const d = tmp('kan44-k2r2-'); setup(d);
  const r = bash(`${vars(d)}\n${allFns()}\nbold() { :; }\nnow() { echo ${NOW}; }\n${body}`, { input, env });
  const logs = {}; for (const f of fs.existsSync(path.join(d, 'logs')) ? fs.readdirSync(path.join(d, 'logs')) : []) { const p = path.join(d, 'logs', f); if (fs.statSync(p).isFile()) logs[f] = read(p); }
  const L = (f) => logs[f] || '';
  const o = { r, out: r.stdout + r.stderr, rc: Number((/rc=(\d+)/.exec(r.stdout) || [])[1]), steps: read(path.join(d, 'steps.tsv')),
    runs: read(path.join(d, 'run-ids.txt')), ev: read(path.join(d, 'evidence.md')), held: L('acceptance-held.tsv'), usage: L('usage.tsv'), L,
    marker: read(path.join(d, 'home', '.qb31-attempt')), trace: read(path.join(d, 'trace')), exists: (f) => fs.existsSync(path.join(d, f)), d };
  o.files = {}; for (const f of Object.keys(logs)) o.files[f] = true;
  fs.rmSync(d, { recursive: true, force: true });
  return o;
}
const write = (d, f, s) => { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), s); };

// ── R1 interrupted live step and the audit-only continuation ─────────────────
describe('R1: an interrupted live step', () => {
  test('TERM during the demo: step 7 INTERRUPTED, nothing later launched, watcher stopped, step 12, final usage and evidence.md run; exit 130', () => {
    need('on_signal', 'install_traps', 'attempt_end');
    const stubs = ALL.filter((n) => n !== '7' && n !== '12').map((n) => `s${n}() { echo s${n} >> "$EV/trace"; step ${n} stub x y PASS 0; }`).join('\n');
    const o = harness(`${stubs}
s7() { echo s7 >> "$EV/trace"; echo "demo: pending" >> "$RUNS"; PROXY_DIR="$LOGS/proxy/07"; mkdir -p "$PROXY_DIR"; : > "$PROXY_DIR/followers.tsv"
  sleep 60 & PROXY_WATCH=$!; echo $PROXY_WATCH > "$EV/watch.pid"; kill -TERM $$; sleep 1; echo s7-continued >> "$EV/trace"; }
s12() { echo s12 >> "$EV/trace"; step 12 stub x y PASS 0; }
machine_table() { echo '| m | stub |'; }
install_traps
run_steps; echo "not reached" >> "$EV/trace"`, { input: '0.40\nFRESH\nREVOKED\n', setup: (d) => write(d, 'logs/07-volumes.log', CLEAN('07')) });
    assert.equal(o.r.status, 130, o.out);
    assert.match(o.steps, /^7\t.*INTERRUPTED.*\tINTERRUPTED\t/m, o.steps);
    for (const n of ['8', '9', '9b', '10', '11']) assert.doesNotMatch(o.steps, new RegExp(`^${n}\\t.*\\tPASS\\t`, 'm'), `step ${n} did not run`);
    assert.match(o.steps, /^12\t/m, 'the step 12 audit ran');
    assert.match(o.L('pause-final.log'), /usage typed: 0\.40/, 'final usage recorded');
    assert.match(o.L('pause-final.log'), /RESULT CLEAR/);
    assert.match(o.ev, /INTERRUPTED/, 'evidence.md written');
    assert.doesNotMatch(o.trace, /s7-continued|not reached|^s(8|9|9b|10|11)$/m, o.trace);
    assert.match(o.trace, /^s7$/m);
  });
  test('the watcher started by the interrupted step is stopped', () => {
    need('on_signal', 'install_traps');
    const d = tmp('kan44-k2r2-watch-');
    const r = bash(`${vars(d)}\n${allFns()}\nbold() { :; }\nmachine_table() { :; }\ns12() { :; }
s7() { echo "demo: pending" >> "$RUNS"; PROXY_DIR="$LOGS/proxy/07"; mkdir -p "$PROXY_DIR"; : > "$PROXY_DIR/followers.tsv"; sleep 60 & PROXY_WATCH=$!; echo $PROXY_WATCH > '${d}/watch.pid'; kill -TERM $$; sleep 1; }
install_traps; FROM=7; run_steps`, { input: '0\nFRESH\nREVOKED\n' });
    const pid = Number(read(path.join(d, 'watch.pid')));
    fs.rmSync(d, { recursive: true, force: true });
    assert.ok(pid > 0, r.stdout + r.stderr);
    let alive = true; try { process.kill(pid, 0); } catch { alive = false; }
    if (alive) process.kill(pid, 'SIGKILL');
    assert.equal(alive, false, 'the watcher process is gone');
  });
  test('an INTERRUPTED row stops every later step (stop-on-failure) and blocks the rehearsal checkpoint', () => {
    const o = harness(`${ALL.map((n) => `s${n}() { echo "s${n}" >> "$EV/t"; step ${n} stub x y PASS 0; }`).join('\n')}
FROM=8; run_steps; git() { :; }; rec() { :; }; checkpoint; cat "$EV/t"`, { setup: (d) => write(d, 'steps.tsv', rows([['7', 'INTERRUPTED']])) });
    assert.doesNotMatch(o.r.stdout, /^s(8|9|9b|10|11)$/m, o.out);
    assert.match(o.r.stdout, /^s12$/m);
    assert.match(o.steps, /^9\t.*stop-on-failure after step 7 \(INTERRUPTED\).*\tSTOPPED\t/m, o.steps);
    assert.match(o.L('cp-skipped.log'), /not run: stop-on-failure/);
  });
  test('the kit installs the INT/TERM/HUP trap before run_steps', () => {
    need('install_traps');
    assert.match(allFns(), /trap 'on_signal (INT|TERM|HUP)' (INT|TERM|HUP)/);
    const call = SRC.indexOf('\ninstall_traps\n');
    assert.ok(call > 0 && call < SRC.lastIndexOf('\nrun_steps\n'));
  });

  const MARK = (d) => { write(d, 'home/.qb31-attempt', `${d}\n`); };
  const PINS = 'pins_line > "$LOGS/pins.txt"';
  function audit(stepsRows, runs = '', { mark = true, extra = '' } = {}) {
    need('attempt_preflight');
    return harness(`${PINS}\n${extra}\nFROM=12\nattempt_preflight; echo "rc=$?"`, { env: {}, setup: (d) => {
      write(d, 'steps.tsv', stepsRows); write(d, 'run-ids.txt', runs); write(d, 'logs/window-start', `${NOW - 9000}\n`); if (mark) MARK(d);
    } });
  }
  test('--mode-k --from 12 passes the Mode K preflight with the key already revoked and unset', () => {
    need('preflight_mode_k');
    const o = harness('FROM=12\npreflight_mode_k; echo "rc=$?"');
    assert.equal(o.rc, 0, o.out);
    assert.notEqual(harness('FROM=12\npreflight_mode_k; echo "rc=$?"', { env: { CLAUDE_CODE_OAUTH_TOKEN: 'FAKE' } }).rc, 0, 'conflicting credentials still refused');
  });
  test('the audit-only continuation is allowed once after FAIL, STOPPED, HELD, INTERRUPTED or a pending live step', () => {
    for (const [st, runs] of [['FAIL', 'demo: r1\n'], ['STOPPED', 'demo: r1\n'], ['HELD', 'demo: r1\n'], ['INTERRUPTED', 'demo: pending\n']]) {
      const o = audit(rows([['1', 'PASS'], ['7', st]]), runs);
      assert.equal(o.rc, 0, `${st}: ${o.out}`);
      assert.ok(o.files['audit-from-12.log'], 'the continuation is recorded');
    }
    assert.equal(audit(rows([['1', 'PASS'], ['6', 'PASS']]), 'demo: pending\n').rc, 0, 'a pending live step');
  });
  test('the audit-only continuation is refused: used before, a completed attempt, another attempt, other pins', () => {
    assert.notEqual(audit(rows([['7', 'FAIL']]), 'demo: r1\n', { extra: ': > "$LOGS/audit-from-12.log"' }).rc, 0);
    assert.notEqual(audit(rows(ALL.map((n) => [n, 'PASS'])), 'demo: r1\n').rc, 0);
    assert.notEqual(audit(rows([['7', 'FAIL']]), 'demo: r1\n', { mark: false }).rc, 0);
    assert.notEqual(audit(rows([['7', 'FAIL']]), 'demo: r1\n', { extra: 'echo other > "$LOGS/pins.txt"; pins_line() { echo mine; }' }).rc, 0);
  });
  test('--from 12 runs only step 12 and the final usage record: nothing is launched', () => {
    need('attempt_end');
    const stubs = ALL.map((n) => `s${n}() { echo s${n} >> "$EV/t"; step ${n} stub x y PASS 0; }`).join('\n');
    const o = harness(`${stubs}\nFROM=12; run_steps; attempt_end; cat "$EV/t"`, { input: '0.80\nFRESH\nREVOKED\n',
      setup: (d) => { write(d, 'steps.tsv', rows([['7', 'INTERRUPTED']])); write(d, 'run-ids.txt', 'demo: pending\n'); } });
    assert.equal(o.r.stdout.trim().split('\n').filter((l) => /^s\d/.test(l)).join(' '), 's12', o.out);
    assert.match(o.L('pause-final-12.log'), /usage typed: 0\.80/);
  });
});

// ── R2 final usage whenever a real task was launched ─────────────────────────
describe('R2: final usage and revocation at the end of any attempt with a real launch', () => {
  const end = (runs, input, extra = '') => { need('attempt_end'); return harness(`${extra}\nattempt_end; echo "rc=$?"`, { input, setup: (d) => write(d, 'run-ids.txt', runs) }); };
  test('the demo ran and the attempt stopped before the drill: the final record is asked and kept', () => {
    const o = end('demo: run-7\n', '0.90\nFRESH\nREVOKED\n');
    assert.match(o.L('pause-final.log'), /usage typed: 0\.90/, o.out);
    assert.match(o.L('pause-final.log'), /RESULT CLEAR/);
  });
  test('REVOKED is required (a stop at $5 included): otherwise ACCEPTANCE HELD', () => {
    const o = end('demo: run-7\nrerun after recovery: run-9\n', '0.90\nFRESH\nyes\n');
    assert.match(o.L('pause-final.log'), /HOLD/, o.out);
    assert.match(o.held, /final/);
    assert.match(end('demo: run-7\n', '5.20\nFRESH\nREVOKED\n').held, /final/, 'usage at $5 holds too');
  });
  test('a demo that was launched but never finished (pending) still needs the final record', () => {
    assert.match(end('demo: pending\n', '0.10\nFRESH\nREVOKED\n').L('pause-final.log'), /RESULT CLEAR/);
  });
  test('no launch (or only "not run") → no final prompt', () => {
    const o = end('rerun after recovery: not run (recovery preflight failed)\n', '');
    assert.equal(o.L('pause-final.log'), '');
    assert.equal(o.held, '');
  });
  test('the drill\'s own final record covers it: not asked again', () => {
    const o = end('demo: run-7\n', '', 'echo "RESULT CLEAR" > "$LOGS/pause-09b-final.log"');
    assert.equal(o.L('pause-final.log'), '');
  });
  test('the kit calls attempt_end after run_steps, before the evidence is written', () => {
    assert.match(SRC, /\nrun_steps\nattempt_end\n/);
  });
});

// ── R3 any baseline volume missing ───────────────────────────────────────────
describe('R3: any step 6 baseline volume missing from the name listing holds', () => {
  const base = (d, before, now) => { write(d, 'logs/volumes-before.txt', before); write(d, 'logs/volumes-now.txt', now); };
  test('launch_ok refuses (rc 1) when a baseline volume that no proxy mounted is gone', () => {
    need('baseline_missing');
    const o = harness(`echo ${NOW - 60} > "$LOGS/window-start"; echo ${NOW - 30} > "$LOGS/window-step7"\nlaunch_ok rerun; echo "rc=$?"`, { env: { ANTHROPIC_API_KEY: KEY }, setup: (d) => base(d, 'basevol-gone\nbasevol-other\n', 'basevol-other\n') });
    assert.equal(o.rc, 1, o.out); assert.match(o.out, /basevol-gone/);
  });
  test('launch_ok refuses when the name listing fails (cannot verify)', () => {
    const o = harness(`dockr() { return 1; }\necho ${NOW - 60} > "$LOGS/window-start"; echo ${NOW - 30} > "$LOGS/window-step7"\nlaunch_ok rerun; echo "rc=$?"`, { env: { ANTHROPIC_API_KEY: KEY } });
    assert.equal(o.rc, 1, o.out);
  });
  test('control: every baseline volume listed (new ones allowed) → launch allowed', () => {
    const o = harness(`echo ${NOW - 60} > "$LOGS/window-start"; echo ${NOW - 30} > "$LOGS/window-step7"\nlaunch_ok rerun; echo "rc=$?"`, { env: { ANTHROPIC_API_KEY: KEY }, setup: (d) => base(d, 'a\nb\n', 'a\nb\nc\n') });
    assert.equal(o.rc, 0, o.out);
  });
  test('the pause holds when a baseline volume is gone, even with a clean volume result and right answers', () => {
    const o = harness('operator_pause 09-pre "the recovery task" 07 0; echo "rc=$?"', { input: '0.40\nFRESH\nCLEAR\n',
      setup: (d) => { base(d, 'basevol-gone\nbasevol-other\n', 'basevol-other\n'); write(d, 'logs/07-volumes.log', CLEAN('07')); write(d, 'logs/usage.tsv', '07-pre\t0\n'); } });
    assert.equal(o.rc, 1, o.out); assert.match(o.held, /basevol-gone/);
  });
  test('step 12 is HELD and lists the removed baseline volume (ACCEPTANCE HELD)', () => {
    const o = harness(`resources_snapshot() { cp "$LOGS/volumes-now.txt" "$LOGS/volumes-$1.txt"; echo x > "$LOGS/resources-$1.txt"; echo ok > "$LOGS/resources-$1.status"; }\ns12`,
      { setup: (d) => base(d, 'basevol-gone\nbasevol-other\n', 'basevol-other\n') });
    assert.match(o.steps, /^12\t.*basevol-gone.*\tHELD\t/m, o.steps + o.out);
    assert.match(o.held, /basevol-gone/);
  });
  test('the name check is names-only and read-only (docker volume ls -q; never inspect, rm or prune)', () => {
    need('baseline_missing');
    const b = allFns('docker').split('\nbaseline_missing() {')[1].split('\n}\n')[0];
    assert.match(b, /docker volume ls -q/);
    assert.doesNotMatch(b, /inspect|volume rm|prune/);
  });
});

// ── R4 usage baseline before step 7, monotonic usage ─────────────────────────
describe('R4: usage reads 0 right before step 7 and never goes down', () => {
  function s7(input) {
    return harness(`echo ${NOW - 60} > "$LOGS/window-start"
demo_run() { echo LAUNCH >> "$EV/t"; echo run-7; }
outcome_of() { echo VERIFIED; }
proxy_check() { echo ok > "$LOGS/$1-proxy-hosts.log"; }
volume_check() { printf '%s' '${CLEAN('07')}' > "$LOGS/$1-volumes.log"; }
context_ok() { return 0; }; context_note() { :; }
s7; cat "$EV/t" 2>/dev/null`, { input, env: { ANTHROPIC_API_KEY: KEY } });
  }
  test('usage above 0 before the demo → HOLD, nothing launched, step 7 HELD', () => {
    const o = s7('0.10\nFRESH\nCLEAR\n');
    assert.doesNotMatch(o.r.stdout, /LAUNCH/, o.out);
    assert.match(o.steps, /^7\t.*\tHELD\t/m, o.steps);
    assert.match(o.held, /0\.10|exactly 0|before step 7/);
  });
  test('control: exactly 0, FRESH, CLEAR → the demo is launched once and 0 is recorded', () => {
    const o = s7('0\nFRESH\nCLEAR\n');
    assert.equal((o.r.stdout.match(/LAUNCH/g) || []).length, 1, o.out);
    assert.match(o.usage, /^07-pre\t0$/m);
  });
  test('a blank or unconfirmed baseline holds', () => {
    assert.match(s7('\nFRESH\nCLEAR\n').steps, /^7\t.*\tHELD\t/m);
    assert.match(s7('0\nFRESH\nno\n').steps, /^7\t.*\tHELD\t/m);
  });
  test('a cumulative figure lower than the last recorded one → HOLD (stale or misread)', () => {
    const o = harness('operator_pause 09b-pre "the drill" 09c 1; echo "rc=$?"', { input: '1.00\nFRESH\nREVOKED\nCLEAR\n',
      setup: (d) => { write(d, 'logs/09c-volumes.log', CLEAN('09c')); write(d, 'logs/usage.tsv', '07-pre\t0\n09-pre\t3.00\n'); } });
    assert.equal(o.rc, 1, o.out); assert.match(o.held, /lower/);
  });
  test('final usage after the drill lower than the pre-drill figure → HOLD', () => {
    const o = harness('final_usage; echo "rc=$?"', { input: '0.50\nFRESH\nREVOKED\n', setup: (d) => write(d, 'logs/usage.tsv', '07-pre\t0\n09-pre\t0.40\n09b-pre\t1.00\n') });
    assert.equal(o.rc, 1, o.out); assert.match(o.held, /lower/);
  });
  test('control: equal or higher figures between pauses are accepted', () => {
    const o = harness('operator_pause 09-pre "the recovery task" 07 0; echo "rc=$?"', { input: '0.40\nFRESH\nCLEAR\n',
      setup: (d) => { write(d, 'logs/07-volumes.log', CLEAN('07')); write(d, 'logs/usage.tsv', '07-pre\t0\n'); } });
    assert.equal(o.rc, 0, o.out);
  });
});

// ── R5 rehearsal never on a live evidence directory ──────────────────────────
describe('R5: a --no-agent rehearsal keeps away from a live attempt', () => {
  const reh = (setup) => { need('attempt_preflight'); return harness('NO_AGENT=1; MODE_K=0\nattempt_preflight; echo "rc=$?"', { setup }); };
  test('refused on an evidence directory with run ids, pins, a window start or step rows of a live attempt', () => {
    assert.notEqual(reh((d) => write(d, 'run-ids.txt', 'demo: r1\n')).rc, 0);
    assert.notEqual(reh((d) => write(d, 'logs/pins.txt', 'ref=x\n')).rc, 0);
    assert.notEqual(reh((d) => write(d, 'logs/window-start', '1\n')).rc, 0);
    assert.notEqual(reh((d) => write(d, 'steps.tsv', rows([['7', 'FAIL']]))).rc, 0);
  });
  test('control: an empty directory, or one with only rehearsal rows → allowed', () => {
    assert.equal(reh(() => {}).rc, 0);
    assert.equal(reh((d) => write(d, 'steps.tsv', rows([['4', 'SKIPPED'], ['7', 'SKIPPED'], ['5', 'PASS']]))).rc, 0);
  });
  test('the rehearsal defaults to its own evidence directory', () => {
    const line = /^EV=.*$/m.exec(SRC)[0];
    const ev = (noAgent) => spawnSync('bash', ['-c', `NO_AGENT=${noAgent}; HOME=/h; ${line}; echo "$EV"`], { encoding: 'utf8', env: cleanEnv({ QB31_EVIDENCE: '' }) }).stdout.trim();
    assert.equal(ev(0), '/h/qb31-evidence');
    assert.notEqual(ev(1), ev(0));
    assert.match(ev(1), /^\/h\/qb31-rehearsal/);
  });
});

// ── R6/R7 one attempt per Codespace; --from 2 keeps the window ───────────────
describe('R6/R7: one live attempt per Codespace; --from 2 keeps the first window', () => {
  const PENDING = '1\tPrerequisites (§1)\tx\tinstalled; docker needs re-login\tPENDING\t9s\n';
  const ap = (from, setup, input = '0\nFRESH\n') => { need('attempt_preflight'); return harness(`prereqs_missing() { :; }\npins_line > "$LOGS/pins.txt"\nFROM=${from}\nattempt_preflight; echo "rc=$?"`, { input, setup }); };
  test('a new attempt is refused when the Codespace marker exists (any evidence dir)', () => {
    const o = ap(1, (d) => write(d, 'home/.qb31-attempt', '/elsewhere/qb31-evidence\n'));
    assert.notEqual(o.rc, 0, o.out); assert.match(o.out, /Codespace|attempt/);
  });
  test('a new attempt is refused when QB runs already exist', () => {
    const o = ap(1, (d) => write(d, 'runs/1d0e3fad/manifest.json', '{}'));
    assert.notEqual(o.rc, 0, o.out); assert.match(o.out, /runs/);
  });
  test('attempt_start writes the Codespace marker (the evidence path) and the window start on a fresh attempt', () => {
    need('attempt_start');
    const o = harness('attempt_start');
    assert.equal(o.marker.trim(), o.d, o.out);
    assert.match(o.L('window-start'), new RegExp(`^${NOW}`));
  });
  test('--from 2 needs the marker of this evidence dir and the first run\'s window start', () => {
    const ok = (d) => { write(d, 'steps.tsv', PENDING); write(d, 'home/.qb31-attempt', `${d}\n`); write(d, 'logs/window-start', `${NOW - 600}\n`); };
    assert.equal(ap(2, ok).rc, 0, ap(2, ok).out);
    const noWindow = ap(2, (d) => { ok(d); fs.rmSync(path.join(d, 'logs', 'window-start')); });
    assert.notEqual(noWindow.rc, 0); assert.match(noWindow.out, /window/);
    assert.notEqual(ap(2, (d) => { ok(d); write(d, 'home/.qb31-attempt', '/other\n'); }).rc, 0);
  });
  test('attempt_start never creates the window start on a continuation', () => {
    need('attempt_start');
    assert.equal(harness('FROM=2; attempt_start').L('window-start'), '');
    assert.equal(harness('FROM=12; attempt_start').L('window-start'), '');
  });
});

// ── R8 key shape, R10 rehearsal without credentials (whole kit) ──────────────
describe('R8/R10: credential shape and the rehearsal\'s empty environment (the whole kit refuses before any action)', () => {
  const LIVE = ['--ref', CAND, '--kit-sha256', KIT_SHA, '--no-llm-context', '--agent-model', 'claude-opus-5-5', '--mode-k'];
  function kit(args, env) {
    need('baseline_missing', 'on_signal');   // never run an older kit whole
    const home = tmp('kan44-k2r2-kit-'); const ev = path.join(home, 'ev');
    const r = spawnSync('bash', [KIT, ...args], { encoding: 'utf8', timeout: 20_000, input: '', env: cleanEnv({ HOME: home, QB31_EVIDENCE: ev, PATH: `/nonexistent-k2r2:${process.env.PATH}`, ...env }) });
    const o = { r, out: r.stdout + r.stderr, ev: fs.existsSync(ev), work: fs.existsSync(path.join(home, 'qb31')) };
    fs.rmSync(home, { recursive: true, force: true });
    return o;
  }
  const refused = (o, re) => { assert.equal(o.r.status, 2, o.out); assert.match(o.out, re); assert.equal(o.ev, false); assert.equal(o.work, false); };
  for (const [name, key] of [['a blank', ' '], ['a tab', '\t'], ['an OAuth token', 'sk-ant-oat01-FAKE-test-0123456789abcdef'], ['a short key', 'sk-ant-api03-short'], ['a key with a space', `${KEY} x`], ['a key with a newline', `${KEY}\n`]]) {
    test(`R8: ${name} as ANTHROPIC_API_KEY is refused, never printed`, () => {
      const o = kit(LIVE, { ANTHROPIC_API_KEY: key });
      refused(o, /does not look like an API key/);
      if (key.trim().length > 4) assert.ok(!o.out.includes(key.trim()));
    });
  }
  test('R8: launch_ok re-checks the shape (rc 2)', () => {
    const o = harness(`echo ${NOW - 60} > "$LOGS/window-start"; echo ${NOW - 30} > "$LOGS/window-step7"\nlaunch_ok rerun; echo "rc=$?"`, { env: { ANTHROPIC_API_KEY: 'sk-ant-oat01-FAKE-test-0123456789abcdef' } });
    assert.equal(o.rc, 2, o.out);
  });
  for (const v of ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_AUTH_TOKEN']) {
    test(`R10: --no-agent with ${v} set is refused`, () => refused(kit(['--ref', CAND, '--no-agent'], { [v]: v === 'ANTHROPIC_API_KEY' ? KEY : 'FAKE-test' }), /no credential|unset/));
  }
});

// ── R9 terminal-only answers ─────────────────────────────────────────────────
describe('R9: pause answers come from the operator\'s terminal only', () => {
  test('answers on stdin are not read when the terminal (fd 9) is not open and PAUSE_TTY cannot be opened → HOLD', () => {
    const o = harness('exec 9<&-\noperator_pause 09-pre "the recovery task" 07 0; echo "rc=$?"', { input: '0.40\nFRESH\nCLEAR\n',
      setup: (d) => { write(d, 'logs/07-volumes.log', CLEAN('07')); write(d, 'logs/usage.tsv', '07-pre\t0\n'); } });
    assert.equal(o.rc, 1, o.out);
    assert.match(o.L('pause-09-pre.log'), /HOLD/);
  });
  test('answers come from fd 9 (the terminal), not from stdin', () => {
    const o = harness(`exec 9<"$EV/tty"\noperator_pause 09-pre "the recovery task" 07 0 < /dev/null; echo "rc=$?"`, { input: 'garbage\n',
      setup: (d) => { write(d, 'tty', '0.40\nFRESH\nCLEAR\n'); write(d, 'logs/07-volumes.log', CLEAN('07')); write(d, 'logs/usage.tsv', '07-pre\t0\n'); } });
    assert.equal(o.rc, 0, o.out);
  });
  test('the kit holds PAUSE_TTY=/dev/tty readonly and opens it as fd 9 before any live prompt', () => {
    assert.match(SRC, /\nreadonly PAUSE_TTY=\/dev\/tty\n/);
    const open = SRC.indexOf('exec 9<"$PAUSE_TTY"');
    assert.ok(open > 0 && open < SRC.indexOf('\nattempt_preflight '), 'opened before attempt_preflight (the --from 2 prompt)');
    const ask = allFns().split('\nask() {')[1].split('\n}\n')[0];
    assert.match(ask, /<&9/);
  });
});
