/**
 * KAN-44 senior ruling 11144 (items 1, 4, 5, 6), kit "K2" (scripts/qb31-walkthrough.sh only). Fakes only: a registered
 * fake `docker`, fake sudo/curl/apt-get/git/npm/ollama/script/node on PATH in temp dirs, stubbed kit functions. No
 * Docker, no model, no network, no real key (dummy strings only), never the qb-claude-auth volume.
 *   K2-1  --mode-k is required for any live walkthrough; ANTHROPIC_API_KEY must be set and no conflicting credential
 *         (CLAUDE_CODE_OAUTH_TOKEN, ANTHROPIC_AUTH_TOKEN) may be; refused before any step. The kit never runs
 *         `qb auth login`. Mode K is re-checked right before each launch.
 *   K2-2  installation, prerequisite and background processes run without ANTHROPIC_API_KEY; the key never lands in
 *         the evidence directory.
 *   K2-3  QB_RUN_DEADLINE_MS=1200000 for every QB task; CANCELLED (deadline) is FAIL and ends the attempt.
 *   K2-4  a step 6 baseline volume removed during a run holds acceptance (HELD, apart from the rc 1/2 verdicts),
 *         shown prominently in evidence.md, and stops every later launch; step 12 still runs.
 *   K2-5  default-stop operator pauses before the recovery task and before the drill: typed usage (a number; blank or
 *         anything else holds), FRESH, CLEAR (and REVOKED before the drill); usage >= 5 holds. The kit unsets the real
 *         key in its own process before the drill.
 *   K2-6  no launch more than 2 h after the kit's first start or 90 min after step 7 started (pauses included).
 *   K2-7  the drill: unmatched auth error or missing evidence is FAIL, no retry; a post-drill usage record (strict, with
 *         revocation) and any increase over the pre-drill figure holds.
 *   K2-8  resume: only --from 2 after step 1 PENDING with nothing else recorded, once, same pins and flags, the
 *         original PENDING row retained, prerequisites rechecked, typed zero usage. One attempt per evidence dir.
 *   K2-9  --with-checkpoint refused in Mode K.   K2-10  Bash 5 or later, fail closed at start.
 * Red-phase safety: the whole kit is only run when preflight_mode_k() exists (so it refuses before any action), with a
 * stub PATH and a temp HOME; every other test runs extracted kit functions against fakes.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { registerFake } = require('../helpers/fake-registry');

const KIT = path.join(__dirname, '..', '..', 'scripts', 'qb31-walkthrough.sh');
const SRC = fs.readFileSync(KIT, 'utf8');
const KIT_SHA = crypto.createHash('sha256').update(fs.readFileSync(KIT)).digest('hex');
const has = (name) => SRC.includes(`\n${name}() {`);
const need = (...names) => { for (const n of names) assert.ok(has(n), `${n}() defined`); };
const fn = (name) => { const i = SRC.indexOf(`\n${name}() {`); assert.ok(i >= 0, `${name}() defined`); return SRC.slice(i, SRC.indexOf('\n}\n', i) + 3); };
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');
const CAND = 'a9a221a3d34be482c2f5357c9a027535e120fabf';
const KEY = 'sk-ant-api03-FAKE-test-k2-0123456789abcdef';   // the shape 11144 round 2 requires (R8)
const CRED_VARS = ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_AUTH_TOKEN'];

/** process.env without any credential variable, plus `extra`. */
/** process.env without credential variables, plus `extra`; GNU sed first on PATH where sed is BSD (test/helpers/kan44-kit-harness.js). */
const cleanEnv = (extra = {}) => require('../helpers/kan44-kit-harness').cleanEnv(extra);

/** Every top-level function definition of the kit (one-liners and multi-line), in order: definitions only. */
function allFns() {
  const lines = SRC.split('\n'); const out = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^([a-z_][a-z0-9_]*)\(\) \{(.*)$/.exec(lines[i]);
    if (!m) continue;
    if (/\}\s*$/.test(m[2])) { out.push(lines[i]); continue; }
    let j = i; while (j < lines.length && lines[j] !== '}') j++;
    out.push(lines.slice(i, j + 1).join('\n')); i = j;
  }
  return out.join('\n');
}
/** allFns() with every bare `docker` renamed (a registered fake path, or "dockr"), so the offline guard has nothing to refuse. */
const ALLF = (bin = "dockr") => allFns().replace(/docker-in-docker/g, "dind").replace(/\bdocker\b/g, bin);

/** A registered fake docker (trace: args and whether the API key was in its environment). */
function fakeDocker(dir) {
  const bin = path.join(dir, 'dbin'); fs.mkdirSync(bin, { recursive: true });
  const f = path.join(bin, 'docker');
  fs.writeFileSync(f, `#!/usr/bin/env bash
k=ABSENT; [ -n "\${ANTHROPIC_API_KEY:-}" ] && k=PRESENT
echo "docker KEY=$k $*" >> "$TRACE"
case "$1" in volume) [ "$2" = ls ] && exit 0 ;; esac
exit 0
`, { mode: 0o755 });
  return registerFake(fs.realpathSync(f));
}
/** Fakes on PATH: each logs "<name> KEY=PRESENT|ABSENT <args>" to $TRACE. */
function fakePath(dir) {
  const bin = path.join(dir, 'fbin'); fs.mkdirSync(bin, { recursive: true });
  const node = process.execPath;
  const w = (n, body) => fs.writeFileSync(path.join(bin, n), `#!/usr/bin/env bash
k=ABSENT; [ -n "\${ANTHROPIC_API_KEY:-}" ] && k=PRESENT
echo "${n} KEY=$k $*" >> "$TRACE"
${body}
`, { mode: 0o755 });
  for (const n of ['curl', 'apt-get', 'npm', 'pkill', 'systemctl']) w(n, 'exit 0');
  w('sudo', 'case "$*" in *ollama*) : > "$TRACE.ollama-up" ;; esac\nexit 0');
  w('git', 'exit 0');
  w('ollama', 'case "$1" in serve) : > "$TRACE.ollama-up"; exit 0 ;; list) [ -e "$TRACE.ollama-up" ] && { echo "deepseek-r1:7b  x"; exit 0; }; exit 1 ;; esac\nexit 0');
  // script -qefc "<command>" <log>: runs the command (fakes on PATH), its output to the log
  w('script', 'bash -c "$2" > "$3" 2>&1');
  // node: `qb.js doctor` prints a Mode K doctor; anything else is the real node
  w('node', `case "$1 $2" in *qb.js\\ doctor*) printf '%s\\n' '✓ memory  ok' '! agent-auth   set; validity not verified' '✓ repository' '✓ test-runner  node-test'; exit 0 ;; esac\nexec '${node}' "$@"`);
  return bin;
}
// 11147 §2: a key given here is the kit's unexported QB31_KEY, never an exported variable (test/helpers/kan44-kit-harness.js keyed)
const bash = (script, { env = {}, input = '' } = {}) => { const k = require('../helpers/kan44-kit-harness').keyed(script, env);
  return spawnSync('bash', ['-c', `set -uo pipefail\nexec 9<&0\n${k.script}`], { encoding: 'utf8', env: cleanEnv(k.env), input, timeout: 90_000 }); };

/** Kit variables for a harness in dir d (evidence dir d, logs d/logs). */
const vars = (d) => `EV='${d}'; LOGS='${d}/logs'; STEPS='${d}/steps.tsv'; RUNS='${d}/run-ids.txt'; WORK='${d}/work'; QBDIR='${d}/work/quarterback'; DEMO='${d}/work/qb-demo'
QB_RUNS='${d}/runs'; QB_MODEL=deepseek-r1:7b; REF=${CAND}; FROM=1; NO_AGENT=0; MODE_K=1; WITH_CHECKPOINT=0; NO_LLM_CONTEXT=1; HAVE_MODEL=1
AGENT_MODEL=claude-opus-5-5; KIT_SHA256=${KIT_SHA}; KIT_FILE='${KIT}'; MODEL_ARGS="--agent-model $AGENT_MODEL"; CONTEXT_ARGS=--no-llm-context
REPO_URL=x; CHECKPOINT_REF=0123456789abcdef; PROXY_HOSTS_JS=''; ATTEMPT_MARKER='${d}/home/.qb31-attempt'; PAUSE_TTY='${d}/no-tty'; CURRENT_STEP=''
mkdir -p "$LOGS" "$WORK" "$QBDIR" "$QB_RUNS" '${d}/home'; touch "$STEPS" "$RUNS"
[ -e "$LOGS/volumes-before.txt" ] || : > "$LOGS/volumes-before.txt"; [ -e "$LOGS/resources-before.status" ] || echo ok > "$LOGS/resources-before.status"
# round 2: a fake for the names-only baseline check (no comment may end this line: harnesses append "; FROM=n")
dockr() { case "$1 \${2:-}" in "volume ls") cat "$LOGS/volumes-now.txt" 2>/dev/null ;; esac; return 0; }`;
const NOW = 1_800_000_000;
const ALL = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '9b', '10', '11', '12'];
const rows = (list) => list.map(([n, res]) => `${n}\tstub\tx\ty\t${res}\t1s\n`).join('');
const CLEAN = '07: 2 captured volume(s): 2 gone, 0 remain (0 in the step 6 baseline, 0 new run-owned)\nRESULT complete; cleanup clean\n';

// ── K2-1, K2-9, K2-10: refusals at start, before any step ─────────────────────
describe('K2-1/K2-9/K2-10: the whole kit refuses before any action', () => {
  const LIVE = ['--ref', CAND, '--kit-sha256', KIT_SHA, '--no-llm-context', '--agent-model', 'claude-opus-5-5'];
  function kit(args, env) {
    need('preflight_mode_k');   // never run an old kit whole: it would go on to step 1
    const home = tmp('kan44-k2-kit-'); const ev = path.join(home, 'ev'); const trace = path.join(home, 'trace');
    const r = spawnSync('bash', [KIT, ...args], { encoding: 'utf8', timeout: 20_000, input: '',
      env: cleanEnv({ HOME: home, QB31_EVIDENCE: ev, TRACE: trace, PATH: `${fakePath(home)}:${process.env.PATH}`, ...env }) });
    const o = { r, out: r.stdout + r.stderr, ev: fs.existsSync(ev), work: fs.existsSync(path.join(home, 'qb31')), trace: read(trace) };
    fs.rmSync(home, { recursive: true, force: true });
    return o;
  }
  const refused = (o, re) => {
    assert.equal(o.r.status, 2, o.out);
    assert.match(o.out, re);
    assert.equal(o.ev, false, 'no evidence directory: nothing ran');
    assert.equal(o.work, false, 'no work directory');
    assert.equal(o.trace, '', 'no command was run');
    assert.doesNotMatch(o.out, /1\/12|Prerequisites/);
    assert.ok(!o.out.includes(KEY), 'the key is never printed');
  };
  for (const [name, args, env, re] of [
    ['a live walkthrough without --mode-k (key exported)', LIVE, { ANTHROPIC_API_KEY: KEY }, /--mode-k is required/],
    // 11147 §2 supersedes "--mode-k without ANTHROPIC_API_KEY → refused": the key is no longer exported (the kit asks for it)
    ['--mode-k with ANTHROPIC_API_KEY exported', [...LIVE, '--mode-k'], { ANTHROPIC_API_KEY: KEY }, /ANTHROPIC_API_KEY is in the kit's environment: unset it/],
    ['--mode-k with an empty ANTHROPIC_API_KEY exported', [...LIVE, '--mode-k'], { ANTHROPIC_API_KEY: '' }, /ANTHROPIC_API_KEY is in the kit's environment: unset it/],
    ['--mode-k with CLAUDE_CODE_OAUTH_TOKEN also set', [...LIVE, '--mode-k'], { ANTHROPIC_API_KEY: KEY, CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat01-FAKE-test' }, /conflicting credentials: CLAUDE_CODE_OAUTH_TOKEN/],
    ['--mode-k with ANTHROPIC_AUTH_TOKEN also set', [...LIVE, '--mode-k'], { ANTHROPIC_API_KEY: KEY, ANTHROPIC_AUTH_TOKEN: 'FAKE-test-token' }, /conflicting credentials: ANTHROPIC_AUTH_TOKEN/],
    ['K2-9: --mode-k with --with-checkpoint', [...LIVE, '--mode-k', '--with-checkpoint'], { ANTHROPIC_API_KEY: KEY }, /--with-checkpoint is refused/],
    ['K2-8: --mode-k --from 4', [...LIVE, '--mode-k', '--from', '4'], { ANTHROPIC_API_KEY: KEY }, /--from 4 is refused/],
    ['K2-8: --mode-k --from 7', [...LIVE, '--mode-k', '--from', '7'], { ANTHROPIC_API_KEY: KEY }, /--from 7 is refused/],
    ['K2-8: --mode-k --from 9b', [...LIVE, '--mode-k', '--from', '9b'], { ANTHROPIC_API_KEY: KEY }, /--from 9b is refused/],
    // --from 12 is now the audit-only continuation (11144 round 2 R1, kan44-kit-k2r2-11144); --from 11 stays refused
    ['K2-8: --mode-k --from 11', [...LIVE, '--mode-k', '--from', '11'], { ANTHROPIC_API_KEY: KEY }, /--from 11 is refused/],
    ['--mode-k with --no-agent', ['--ref', CAND, '--no-agent', '--mode-k'], { ANTHROPIC_API_KEY: KEY }, /--mode-k and --no-agent/],
  ]) test(`refused: ${name}`, () => refused(kit(args, env), re));

  // CI (E5) forbids skipped tests: the round-1 full-kit Bash<5 test (skipped where bash is 5+) is replaced by bash_ok
  // with explicit majors and the source-order check below (11144 round 4).
  test('K2-10: bash_ok refuses a major version below 5 and accepts 5 and 6', () => {
    need('bash_ok');
    const r = bash(`${ALLF()}\nfor v in 3 4 5 6 ''; do bash_ok "$v"; echo "v$v=$?"; done`);
    assert.match(r.stdout, /v3=1/); assert.match(r.stdout, /v4=1/); assert.match(r.stdout, /v5=0/); assert.match(r.stdout, /v6=0/);
    assert.match(r.stdout, /v=1/, 'an empty version is refused (fail closed)');
  });
  test('K2-10: the kit checks the running shell\'s own major version at top level, refusing with exit 2, before any step', () => {
    assert.match(SRC, /\nbash_ok "\$\{BASH_VERSINFO\[0\]\}" \|\| \{ echo "Bash 5 or later is required[^\n]*exit 2; \}\n/);
    const at = (x) => SRC.indexOf(x);
    const call = at('\nbash_ok "${BASH_VERSINFO[0]}"');
    for (const later of ['mkdir -p "$WORK"', '\nattempt_preflight ', '\ntake_lock', 'exec 9<"$PAUSE_TTY"']) assert.ok(call < at(later), `before ${later.trim()}`);
    assert.ok(call < SRC.lastIndexOf('\nrun_steps'));
  });
  test('the start-up order: preflights and the Bash check before any directory or step; one attempt checked before steps', () => {
    const at = (s) => SRC.indexOf(s);
    for (const s of ['\npreflight_mode_k ', '\nbash_ok ', '\nattempt_preflight ']) {
      assert.ok(at(s) > 0, `${s.trim()} is called at top level`);
      assert.ok(at(s) < at('mkdir -p "$WORK"'), `${s.trim()} before any directory is created`);
      assert.ok(at(s) < SRC.lastIndexOf('\nrun_steps'), `${s.trim()} before run_steps`);
    }
    assert.ok(at('\npreflight_args ') < at('\npreflight_mode_k '));
  });
});

describe('K2-1: the kit never signs in with the subscription, and re-checks Mode K before each launch', () => {
  test('s4 outside Mode K (defensive) FAILS and never runs qb auth login', () => {
    const d = tmp('kan44-k2-s4-'); const T = path.join(d, 'trace');
    const r = bash(`${vars(d)}; MODE_K=0
${ALLF()}
bold() { :; }
qb() { echo "qb $*" >> '${T}'; }
node() { echo "node $*" >> '${T}'; }
rec() { echo "rec $*" >> '${T}'; : > "$LOGS/$1.log"; }
write_evidence() { :; }
( s4 ); echo "rc=$?"`, { env: { ANTHROPIC_API_KEY: KEY } });
    const steps = read(path.join(d, 'steps.tsv')), tr = read(T);
    fs.rmSync(d, { recursive: true, force: true });
    assert.doesNotMatch(tr, /auth login|qb auth/, tr);
    assert.match(steps, /^4\t.*\tFAIL\t/m, r.stdout + r.stderr);
    assert.doesNotMatch(r.stdout, /rc=0/);
  });

  function launch(kind, { start = NOW - 600, step7, env = { ANTHROPIC_API_KEY: KEY } } = {}) {
    need('launch_ok');
    const d = tmp('kan44-k2-launch-');
    const r = bash(`${vars(d)}
${ALLF()}
now() { echo ${NOW}; }
${start === null ? '' : `echo ${start} > "$LOGS/window-start"`}
${step7 === undefined ? '' : `echo ${step7} > "$LOGS/window-step7"`}
launch_ok ${kind}; echo "rc=$?"`, { env });
    const o = { out: r.stdout + r.stderr, rc: Number((/rc=(\d+)/.exec(r.stdout) || [])[1]), step7: read(path.join(d, 'logs', 'window-step7')).trim() };
    fs.rmSync(d, { recursive: true, force: true });
    return o;
  }
  test('control: a real launch with the key and no conflicting variable, inside both windows → allowed; step 7 start recorded', () => {
    const o = launch('demo');
    assert.equal(o.rc, 0, o.out);
    assert.equal(o.step7, String(NOW), 'the demo check records the step 7 start');
    assert.ok(!o.out.includes(KEY));
  });
  test('the key no longer set at the launch → refused (rc 2)', () => assert.equal(launch('rerun', { step7: NOW - 60, env: {} }).rc, 2));
  test('a conflicting credential set at the launch → refused (rc 2)', () => {
    const o = launch('rerun', { step7: NOW - 60, env: { ANTHROPIC_API_KEY: KEY, CLAUDE_CODE_OAUTH_TOKEN: 'FAKE' } });
    assert.equal(o.rc, 2); assert.match(o.out, /conflicting credentials/);
  });
  test('the drill with the real key still set in the kit\'s process → refused (rc 2); with it unset → allowed', () => {
    assert.equal(launch('drill', { step7: NOW - 60 }).rc, 2);
    assert.equal(launch('drill', { step7: NOW - 60, env: {} }).rc, 0);
    assert.equal(launch('drill', { step7: NOW - 60, env: { ANTHROPIC_AUTH_TOKEN: 'FAKE' } }).rc, 2);
  });
});

// ── K2-6 windows ──────────────────────────────────────────────────────────────
describe('K2-6: the two-hour window and the 90 minutes from step 7, pauses included', () => {
  function lo(start, step7) {
    need('launch_ok');
    const d = tmp('kan44-k2-win-');
    const r = bash(`${vars(d)}
${ALLF()}
now() { echo ${NOW}; }
${start === null ? '' : `echo ${start} > "$LOGS/window-start"`}
${step7 === null ? '' : `echo ${step7} > "$LOGS/window-step7"`}
launch_ok rerun; echo "rc=$?"`, { env: { ANTHROPIC_API_KEY: KEY } });
    fs.rmSync(d, { recursive: true, force: true });
    return { out: r.stdout + r.stderr, rc: Number((/rc=(\d+)/.exec(r.stdout) || [])[1]) };
  }
  test('more than 2 h since the kit first started → refused (rc 1)', () => { const o = lo(NOW - 7201, NOW - 60); assert.equal(o.rc, 1, o.out); assert.match(o.out, /two-hour/); });
  test('more than 90 min since step 7 started → refused (rc 1)', () => { const o = lo(NOW - 5500, NOW - 5401); assert.equal(o.rc, 1, o.out); assert.match(o.out, /90-minute/); });
  test('no recorded start time → refused', () => assert.equal(lo(null, NOW - 60).rc, 1));
  test('no recorded step 7 start for a later launch → refused', () => assert.equal(lo(NOW - 60, null).rc, 1));
  // 11147 §3 supersedes "exactly 2 h and 90 min → allowed": a launch needs its 20-minute bound left in both windows
  test('control: exactly 20 minutes left in both windows → allowed', () => assert.equal(lo(NOW - 6000, NOW - 4200).rc, 0));

  test('s7 refused by a closed window: nothing launched, step 7 HELD, every later launch stopped, step 12 runs', () => {
    need('launch_ok');
    const d = tmp('kan44-k2-s7win-'); const T = path.join(d, 'trace');
    fs.writeFileSync(path.join(d, 'steps.tsv'), rows(['1', '2', '3', '4', '5', '6'].map((n) => [n, 'PASS'])));
    const stubs = ['8', '9', '9b', '10', '11', '12'].map((n) => `s${n}() { echo s${n} >> '${T}'; step ${n} stub x y PASS 0; }`).join('\n');
    const r = bash(`${vars(d)}; FROM=7
${ALLF()}
bold() { :; }
now() { echo ${NOW}; }
echo ${NOW - 7300} > "$LOGS/window-start"
operator_pause() { return 0; }   # the 07-pre usage baseline (round 2 R4): kan44-kit-k2r2-11144
demo_run() { echo LAUNCH >> '${T}'; echo run-7; }
${stubs}
run_steps`, { env: { ANTHROPIC_API_KEY: KEY } });
    const steps = read(path.join(d, 'steps.tsv')), tr = read(T), held = read(path.join(d, 'logs', 'acceptance-held.tsv'));
    fs.rmSync(d, { recursive: true, force: true });
    assert.doesNotMatch(tr, /LAUNCH/, r.stdout + r.stderr);
    assert.match(steps, /^7\t.*not launched.*two-hour.*\tHELD\t/m, steps);
    for (const n of ['8', '9', '9b', '10', '11']) assert.match(steps, new RegExp(`^${n}\\t.*stop-on-failure after step 7.*\\tSTOPPED\\t`, 'm'), n);
    assert.match(tr, /s12/);
    assert.match(held, /two-hour/);
  });
});

// ── K2-2 key hygiene ─────────────────────────────────────────────────────────
describe('K2-2: the real key stays out of installation, persistent services and the evidence', () => {
  test('steps 1–3 (incl. ollama serve) and step 6 run their commands without ANTHROPIC_API_KEY; doctor (4, 5) sees it; the key is in no evidence file', () => {
    const d = tmp('kan44-k2-hyg-'); const T = path.join(d, 'trace'); const bin = fakeDocker(d); const fb = fakePath(d);
    const r = bash(`${vars(d)}
${ALLF(bin)}
bold() { :; }
s1; s2; s3; s4; s5; s6
echo '--- write_evidence (version queries only)' >> "$TRACE"
echo 1 > "$LOGS/window-start"
write_evidence`, { env: { ANTHROPIC_API_KEY: KEY, TRACE: T, PATH: `${fb}:${process.env.PATH}` } });
    const tr = read(T);
    const files = []; const walk = (p) => { for (const e of fs.readdirSync(p, { withFileTypes: true })) { const f = path.join(p, e.name); if (e.isDirectory()) { if (e.name !== 'work' && e.name !== 'fbin' && e.name !== 'dbin') walk(f); } else files.push(f); } };
    walk(d);
    const leaks = files.filter((f) => f !== T && !f.startsWith(`${T}.`) && fs.readFileSync(f, 'utf8').includes(KEY));
    const ev = read(path.join(d, 'evidence.md'));
    fs.rmSync(d, { recursive: true, force: true });
    const lines = tr.split('--- write_evidence')[0].split('\n').filter(Boolean);
    const installs = lines.filter((l) => /^(sudo|curl|apt-get|npm|ollama|git) /.test(l));
    assert.ok(installs.length >= 5, `the install steps ran their (fake) commands: ${tr}\n${r.stderr}`);
    assert.ok(lines.some((l) => /^ollama KEY=\w+ serve/.test(l)) || lines.some((l) => /^sudo KEY=\w+ .*ollama/.test(l)), 'ollama was started');
    for (const l of installs) assert.match(l, /KEY=ABSENT/, `ran with the key: ${l}`);
    assert.ok(lines.some((l) => /^node KEY=PRESENT .*qb\.js doctor/.test(l)), `control: doctor (steps 4/5) sees the key: ${tr}`);
    assert.deepEqual(leaks, [], 'the key value is in no file of the evidence directory');
    assert.match(ev, /## Steps/);
  });
  test('docker stop/start (dockerd is a persistent service) and the proxy watcher run without the key', () => {
    const d = tmp('kan44-k2-svc-'); const T = path.join(d, 'trace'); const bin = fakeDocker(d); const fb = fakePath(d);
    const r = bash(`${vars(d)}
${ALLF(bin)}
wait_for() { return 0; }
has_systemd() { return 1; }
${has('nokey') ? 'nokey docker_stop; nokey docker_start' : 'docker_stop; docker_start'}
${fn('s9').includes('nokey docker_stop') || !has('nokey') ? '' : 'echo "s9 does not wrap docker_stop/start" >&2'}
proxy_watch_start 07; sleep 2; kill "$PROXY_WATCH" 2>/dev/null; wait "$PROXY_WATCH" 2>/dev/null; true`, { env: { ANTHROPIC_API_KEY: KEY, TRACE: T, PATH: `${fb}:${process.env.PATH}` } });
    const tr = read(T); fs.rmSync(d, { recursive: true, force: true });
    const svc = tr.split('\n').filter((l) => /^(sudo|docker) /.test(l));
    assert.ok(svc.some((l) => /^docker KEY=\w+ ps /.test(l)), `the watcher polled: ${tr}\n${r.stderr}`);
    for (const l of svc) assert.match(l, /KEY=ABSENT/, `ran with the key: ${l}`);
    assert.doesNotMatch(r.stderr, /does not wrap/);
  });
  test('s9 wraps docker_stop and docker_start without the key; s1–s3 and s6 use nokey', () => {
    need('nokey');
    assert.match(fn('s9'), /nokey docker_stop/); assert.match(fn('s9'), /nokey docker_start/);
    for (const s of ['s1', 's2', 's3']) assert.match(fn(s), /nokey /, s);
    // 11147 §2: step 6's demo repo setup runs without the key; its doctor --repo gets it for that command (with_key)
    assert.match(fn('s6'), /unset ANTHROPIC_API_KEY; cd "\$DEMO"/); assert.match(fn('s6'), /with_key rec 06-doctor-repo/);
  });
});

// ── K2-3 deadline ────────────────────────────────────────────────────────────
describe('K2-3: QB_RUN_DEADLINE_MS=1200000 for every QB task; CANCELLED ends the attempt', () => {
  test('demo_run (steps 7 and 9) launches qb with QB_RUN_DEADLINE_MS=1200000 and --max-retries 1', () => {
    const d = tmp('kan44-k2-dl-'); const T = path.join(d, 'trace');
    bash(`${vars(d)}
${ALLF()}
proxy_watch_start() { PROXY_DIR="$LOGS/proxy/$1"; mkdir -p "$PROXY_DIR"; }
proxy_watch_stop() { :; }
proxy_volumes_after() { :; }
newest_run() { :; }
rec() { shift; printf '%s\\n' "$*" >> '${T}'; }
demo_run 07-demo-run 07 >/dev/null`);
    const tr = read(T); fs.rmSync(d, { recursive: true, force: true });
    assert.match(tr, /QB_RUN_DEADLINE_MS=1200000 node .*qb\.js' 'Add a clamp/, tr);
    assert.match(tr, /--max-retries 1/);
  });
  test('the drill (9b) launches qb with QB_RUN_DEADLINE_MS=1200000', () => {
    assert.match(fn('s9b'), /QB_RUN_DEADLINE_MS=1200000 node '\$QBDIR\/qb\.js' 'Add a clamp/);
  });
  test('step 7 with outcome CANCELLED (deadline) → FAIL, and the attempt ends (no later launch)', () => {
    const d = tmp('kan44-k2-s7c-'); const T = path.join(d, 'trace');
    fs.writeFileSync(path.join(d, 'steps.tsv'), rows(['1', '2', '3', '4', '5', '6'].map((n) => [n, 'PASS'])));
    const stubs = ['8', '9', '9b', '10', '11', '12'].map((n) => `s${n}() { echo s${n} >> '${T}'; step ${n} stub x y PASS 0; }`).join('\n');
    const r = bash(`${vars(d)}; FROM=7
${ALLF()}
bold() { :; }
launch_ok() { return 0; }
operator_pause() { return 0; }   # the 07-pre usage baseline (round 2 R4): kan44-kit-k2r2-11144
demo_run() { echo LAUNCH >> '${T}'; echo run-7; }
outcome_of() { echo CANCELLED; }
proxy_check() { echo ok > "$LOGS/$1-proxy-hosts.log"; }
volume_check() { printf '%s' '${CLEAN}' > "$LOGS/$1-volumes.log"; }
context_ok() { return 0; }
context_note() { :; }
${stubs}
run_steps`);
    const steps = read(path.join(d, 'steps.tsv')), tr = read(T); fs.rmSync(d, { recursive: true, force: true });
    assert.match(steps, /^7\t.*CANCELLED.*\tFAIL\t/m, steps + r.stderr);
    assert.match(steps, /^7\t.*deadline/m, 'the row says the deadline/cancellation ended the attempt');
    assert.equal(tr.match(/LAUNCH/g).length, 1);
    for (const n of ['8', '9', '9b', '10', '11']) assert.match(steps, new RegExp(`^${n}\\t.*\\tSTOPPED\\t`, 'm'), n);
  });
  test('drill_verdict: CANCELLED is FAIL even with agent_auth_failed', () => {
    const v = spawnSync('bash', ['-c', `${fn('drill_verdict')}\ndrill_verdict CANCELLED agent_auth_failed 1 1 0`], { encoding: 'utf8' }).stdout.trim();
    assert.equal(v, 'FAIL');
  });
});

// ── K2-4 baseline loss ───────────────────────────────────────────────────────
describe('K2-4: a baseline volume removed during a run holds acceptance and stops later launches', () => {
  const RID = 'qb-mxj9rf3y-8f4144', PI = `${RID}-proxy-inference`;
  const V1 = 'a'.repeat(64), V2 = 'b'.repeat(64), CID = 'c'.repeat(64), IMG = `sha256:${'d'.repeat(64)}`;
  const VOLS = '{"/var/log/squid":{},"/var/spool/squid":{}}';
  const row = (v, dst) => [RID, PI, CID, IMG, VOLS, 'volume', v, dst, 'true', PI].join('\t');
  function run({ baseline }) {
    const d = tmp('kan44-k2-base-'); const T = path.join(d, 'trace'); const px = path.join(d, 'logs', 'proxy', '07');
    fs.mkdirSync(px, { recursive: true });
    fs.writeFileSync(path.join(d, 'steps.tsv'), rows(['1', '2', '3', '4', '5', '6'].map((n) => [n, 'PASS'])));
    fs.writeFileSync(path.join(d, 'logs', 'volumes-before.txt'), baseline); fs.writeFileSync(path.join(d, 'logs', 'resources-before.status'), 'ok\n');
    fs.writeFileSync(path.join(px, 'followers.tsv'), `${PI}\t1\n`);
    fs.writeFileSync(path.join(px, 'mounts-status.tsv'), `${PI}\tok\t/var/log/squid,/var/spool/squid\n`);
    fs.writeFileSync(path.join(px, 'mounts.tsv'), `${row(V1, '/var/log/squid')}\n${row(V2, '/var/spool/squid')}\n`);
    fs.writeFileSync(path.join(px, 'volumes-after.tsv'), `${V1}\tgone\n${V2}\tgone\n`);
    const stubs = ['8', '9', '9b', '10', '11', '12'].map((n) => `s${n}() { echo s${n} >> '${T}'; ${n === '9' || n === '9b' ? `echo LAUNCH${n} >> '${T}';` : ''} step ${n} stub x y PASS 0; }`).join('\n');
    const r = bash(`${vars(d)}; FROM=7
${ALLF()}
bold() { :; }
launch_ok() { return 0; }
operator_pause() { return 0; }
live_guard() { echo "$1: pending" >> "$RUNS"; }
demo_run() { echo run-7; }
outcome_of() { echo VERIFIED; }
proxy_check() { echo ok > "$LOGS/$1-proxy-hosts.log"; return 0; }
context_ok() { return 0; }
context_note() { :; }
machine_table() { echo '| machine | stub |'; }
git() { echo "git $*" >> '${T}'; }
rec() { echo "rec $1" >> '${T}'; : > "$LOGS/$1.log"; }
${stubs}
run_steps
write_evidence >/dev/null
checkpoint`);
    const o = { r, steps: read(path.join(d, 'steps.tsv')), trace: read(T), ev: read(path.join(d, 'evidence.md')),
      vlog: read(path.join(d, 'logs', '07-volumes.log')), cp: read(path.join(d, 'logs', 'cp-skipped.log')) };
    fs.rmSync(d, { recursive: true, force: true });
    return o;
  }
  test('baseline volume gone after the demo → step 7 HELD (not PASS), 8–11 STOPPED, no later launch, step 12 runs', () => {
    const o = run({ baseline: `${V1}\n` });
    assert.match(o.steps, /^7\t.*\tHELD\t/m, o.steps + o.r.stderr);
    for (const n of ['8', '9', '9b', '10', '11']) assert.match(o.steps, new RegExp(`^${n}\\t.*stop-on-failure after step 7.*\\tSTOPPED\\t`, 'm'), n);
    assert.doesNotMatch(o.trace, /LAUNCH/);
    assert.match(o.trace, /s12/);
  });
  test('evidence.md shows ACCEPTANCE HELD with the removed volume, apart from the volume verdict (still complete and clean)', () => {
    const o = run({ baseline: `${V1}\n` });
    assert.match(o.ev, /ACCEPTANCE HELD/);
    assert.ok(o.ev.indexOf('ACCEPTANCE HELD') < o.ev.indexOf('## Steps'), 'prominent: before the step table');
    assert.ok(o.ev.includes(V1), 'names the removed baseline volume');
    assert.match(o.vlog.trim().split('\n').pop(), /^RESULT complete; cleanup clean$/, 'the rc 0/1/2 volume verdict is unchanged');
  });
  test('a HELD step also blocks --with-checkpoint (rehearsal) launches', () => {
    const o = run({ baseline: `${V1}\n` });
    assert.match(o.cp, /not run: stop-on-failure/);
  });
  test('control: no baseline volume removed → step 7 PASS, no ACCEPTANCE HELD', () => {
    const o = run({ baseline: '' });
    assert.match(o.steps, /^7\t.*\tPASS\t/m, o.steps + o.r.stderr);
    assert.doesNotMatch(o.ev, /ACCEPTANCE HELD/);
  });
});

// ── K2-5 operator pauses ─────────────────────────────────────────────────────
describe('K2-5: default-stop operator pauses', () => {
  function pause(input, { revoke = 0, vol = CLEAN } = {}) {
    need('operator_pause');
    const d = tmp('kan44-k2-pause-');
    fs.mkdirSync(path.join(d, 'logs'), { recursive: true });
    if (vol !== null) fs.writeFileSync(path.join(d, 'logs', '07-volumes.log'), vol);
    const r = bash(`${vars(d)}
${ALLF()}
operator_pause 09-pre "the recovery task (step 9)" 07 ${revoke}; echo "rc=$?"`, { input });
    const o = { out: r.stdout + r.stderr, rc: Number((/rc=(\d+)/.exec(r.stdout) || [])[1]), log: read(path.join(d, 'logs', 'pause-09-pre.log')),
      usage: read(path.join(d, 'logs', 'usage.tsv')), held: read(path.join(d, 'logs', 'acceptance-held.tsv')) };
    fs.rmSync(d, { recursive: true, force: true });
    return o;
  }
  const hold = (o, re) => { assert.equal(o.rc, 1, o.out); assert.match(o.log, /HOLD/); if (re) assert.match(o.log + o.out, re); assert.match(o.held, /09-pre/); assert.equal(o.usage, ''); };
  test('control: a number, FRESH and CLEAR → cleared; the answers are recorded', () => {
    const o = pause('0.40\nFRESH\nCLEAR\n');
    assert.equal(o.rc, 0, o.out);
    assert.match(o.log, /CLEAR/); assert.match(o.log, /0\.40/);
    assert.match(o.log, /RESULT complete; cleanup clean/, 'the previous run\'s volume status is shown and recorded');
    assert.match(o.usage, /^09-pre\t0\.40$/m);
    assert.equal(o.held, '');
  });
  for (const [name, input, re] of [
    ['a blank usage (never treat a blank dashboard as zero)', '\nFRESH\nCLEAR\n', /not a number/],
    ['"?" as usage', '?\nFRESH\nCLEAR\n', /not a number/],
    ['a non-numeric usage', 'about 1\nFRESH\nCLEAR\n', /not a number/],
    ['a negative usage', '-1\nFRESH\nCLEAR\n', /not a number/],
    ['usage $5', '5\nFRESH\nCLEAR\n', /\$5|>= ?5|revoke/],
    ['usage $7.50', '7.50\nFRESH\nCLEAR\n', /\$5|>= ?5|revoke/],
    ['freshness not confirmed', '0.40\nyes\nCLEAR\n', /fresh/i],
    ['"clear" in lower case', '0.40\nFRESH\nclear\n', /not cleared|CLEAR/],
    ['nothing typed (end of input)', '', /end of input|no answer/],
    ['input ends before CLEAR', '0.40\nFRESH\n', null],
  ]) test(`HOLD: ${name}`, () => hold(pause(input), re));
  test('HOLD: the previous run\'s volume result is not complete and clean, whatever is typed', () => {
    hold(pause('0.40\nFRESH\nCLEAR\n', { vol: '07: x\nRESULT incomplete: no proxy followed;\n' }), /volume/);
    hold(pause('0.40\nFRESH\nCLEAR\n', { vol: null }), /volume/);
  });
  test('before the drill: REVOKED is required before CLEAR', () => {
    hold(pause('0.40\nFRESH\nCLEAR\n', { revoke: 1 }), /revok/i);
    assert.equal(pause('0.40\nFRESH\nREVOKED\nCLEAR\n', { revoke: 1 }).rc, 0);
  });
  test('the raw typed answer is never echoed into the hold record (a pasted secret stays out of evidence)', () => {
    const o = pause(`${KEY}\nFRESH\nCLEAR\n`);
    assert.equal(o.rc, 1);
    assert.ok(!o.log.includes(KEY) && !o.held.includes(KEY) && !o.out.includes(KEY));
  });

  function s9(input, { window = true } = {}) {
    need('operator_pause');
    const d = tmp('kan44-k2-s9-'); const T = path.join(d, 'trace');
    fs.mkdirSync(path.join(d, 'logs'), { recursive: true }); fs.writeFileSync(path.join(d, 'logs', '07-volumes.log'), CLEAN);
    const r = bash(`${vars(d)}
${ALLF()}
bold() { :; }
now() { echo ${NOW}; }
echo ${window ? NOW - 600 : NOW - 7300} > "$LOGS/window-start"; echo ${NOW - 300} > "$LOGS/window-step7"
docker_stop() { echo STOP >> '${T}'; }
docker_start() { echo START >> '${T}'; }
rec() { case "$1" in 09a-*) echo '✗ dockr' > "$LOGS/$1.log"; return 1 ;; 09b-*) echo '✓ dockr' > "$LOGS/$1.log"; return 0 ;; esac; }
demo_run() { echo LAUNCH >> '${T}'; echo run-9; }
outcome_of() { echo FAILED; }
proxy_check() { echo ok > "$LOGS/$1-proxy-hosts.log"; }
volume_check() { printf '%s' '${CLEAN}' > "$LOGS/$1-volumes.log"; }
context_ok() { return 0; }
context_note() { :; }
s9`, { input, env: { ANTHROPIC_API_KEY: KEY } });
    const o = { r, out: r.stdout + r.stderr, trace: read(T), steps: read(path.join(d, 'steps.tsv')), runs: read(path.join(d, 'run-ids.txt')) };
    fs.rmSync(d, { recursive: true, force: true });
    return o;
  }
  test('s9: a held pause stops before Docker is touched or anything is launched; step 9 HELD', () => {
    const o = s9('\n');
    assert.equal(o.trace, '', o.out);
    assert.match(o.steps, /^9\t.*pause.*\tHELD\t/m, o.steps);
    assert.doesNotMatch(o.runs, /rerun after recovery/, 'no live marker: nothing was started');
  });
  test('s9: cleared pause → the recovery drill and the rerun run once (a completed FAILED rerun passes under the step 9 checks)', () => {
    const o = s9('0.40\nFRESH\nCLEAR\n');
    assert.equal(o.trace, 'STOP\nSTART\nLAUNCH\n', o.out);
    assert.match(o.steps, /^9\t.*\tPASS\t/m, o.steps);
  });
  test('s9: cleared pause but the window has closed → no launch, step 9 HELD', () => {
    const o = s9('0.40\nFRESH\nCLEAR\n', { window: false });
    assert.doesNotMatch(o.trace, /LAUNCH/, o.out);
    assert.match(o.steps, /^9\t.*\tHELD\t/m, o.steps);
  });
});

// ── K2-5/K2-7 the drill ──────────────────────────────────────────────────────
describe('K2-5/K2-7: the drill runs with the real key unset, passes only on explicit evidence, and records final usage', () => {
  function s9b(input, { reason = 'agent_auth_failed' } = {}) {
    need('operator_pause');
    const d = tmp('kan44-k2-s9b-'); const T = path.join(d, 'trace');
    fs.mkdirSync(path.join(d, 'logs'), { recursive: true }); fs.writeFileSync(path.join(d, 'logs', '09c-volumes.log'), CLEAN.replace(/^07/, '09c'));
    const r = bash(`${vars(d)}
${ALLF()}
bold() { :; }
now() { echo ${NOW}; }
echo ${NOW - 600} > "$LOGS/window-start"; echo ${NOW - 300} > "$LOGS/window-step7"
proxy_watch_start() { PROXY_DIR="$LOGS/proxy/$1"; mkdir -p "$PROXY_DIR"; }
proxy_watch_stop() { :; }
proxy_volumes_after() { :; }
newest_run() { if [ -e "$EV/nr" ]; then echo run-9b; else : > "$EV/nr"; fi; }
rec() { local n="$1"; shift; local k=ABSENT; [ -n "\${ANTHROPIC_API_KEY:-}" ] && k=PRESENT
  echo "rec $n KEY=$k $*" >> '${T}'
  case "$n" in 09e-*) return 1 ;; esac
  echo 'agent: 401 authentication_error: invalid x-api-key' > "$LOGS/$n.log"; return 1; }
run_field() { case "$2" in outcome) echo ERROR ;; outcome_reason) echo '${reason}' ;; attempts.length) echo 1 ;; *) echo null ;; esac; }
proxy_check() { echo ok > "$LOGS/$1-proxy-hosts.log"; return 0; }
volume_check() { printf '%s' '${CLEAN}' > "$LOGS/$1-volumes.log"; return 0; }
context_ok() { return 0; }
context_note() { :; }
s9b; echo "after-drill KEY=\${ANTHROPIC_API_KEY:+PRESENT}"`, { input, env: { ANTHROPIC_API_KEY: KEY } });
    const o = { r, out: r.stdout + r.stderr, trace: read(T), steps: read(path.join(d, 'steps.tsv')), held: read(path.join(d, 'logs', 'acceptance-held.tsv')),
      diag: read(path.join(d, 'logs', '09d-invalid-key.log')), final: read(path.join(d, 'logs', 'pause-09b-final.log')) };
    fs.rmSync(d, { recursive: true, force: true });
    return o;
  }
  const PRE = '0.40\nFRESH\nREVOKED\nCLEAR\n';
  test('the drill is launched once, with the kit\'s own real key unset; the command carries the dummy key only', () => {
    const o = s9b(`${PRE}0.40\nFRESH\nREVOKED\n`);
    const launches = o.trace.split('\n').filter((l) => /^rec 09d-invalid-key /.test(l));
    assert.equal(launches.length, 1, o.out);
    assert.match(launches[0], /KEY=ABSENT/, 'the real key is not in the kit environment at the drill');
    assert.match(launches[0], /ANTHROPIC_API_KEY=sk-ant-qb31-invalid-drill-0000 /);
    assert.ok(!o.trace.includes(KEY));
  });
  test('control: matched auth error, evidence complete, usage unchanged after the drill → PASS; the final record is kept', () => {
    const o = s9b(`${PRE}0.40\nFRESH\nREVOKED\n`);
    assert.match(o.steps, /^9b\t.*\tPASS\t/m, o.steps + o.out);
    assert.match(o.final, /0\.40/);
  });
  test('usage increased during the drill → HELD (hold for reconciliation)', () => {
    const o = s9b(`${PRE}0.55\nFRESH\nREVOKED\n`);
    assert.match(o.steps, /^9b\t.*\tHELD\t/m, o.steps + o.out);
    assert.match(o.held, /increase/);
  });
  for (const [name, post] of [['blank', '\nFRESH\nREVOKED\n'], ['not fresh', '0.40\nno\nREVOKED\n'], ['revocation not confirmed', '0.40\nFRESH\nyes\n'], ['end of input', ''], ['$5 or more', '5.00\nFRESH\nREVOKED\n']]) {
    test(`final usage ${name} → HELD`, () => assert.match(s9b(`${PRE}${post}`).steps, /^9b\t.*\tHELD\t/m));
  }
  test('an unmatched auth error → FAIL, sanitized diagnostics preserved, no retry', () => {
    const o = s9b(`${PRE}0.40\nFRESH\nREVOKED\n`, { reason: 'null' });
    assert.match(o.steps, /^9b\t.*\tFAIL\t/m, o.steps);
    assert.equal(o.trace.split('\n').filter((l) => /^rec 09d-invalid-key /.test(l)).length, 1, 'no retry');
    assert.match(o.diag, /401/, 'the diagnostics log is kept');
  });
  test('a held pause before the drill → no launch, 9b HELD, the real key is not touched', () => {
    const o = s9b('0.40\nFRESH\nCLEAR\n');   // REVOKED missing
    assert.doesNotMatch(o.trace, /09d-invalid-key/, o.out);
    assert.match(o.steps, /^9b\t.*\tHELD\t/m, o.steps);
  });
  const verdict = (...a) => spawnSync('bash', ['-c', `${fn('drill_verdict')}\ndrill_verdict "$@"`, 'x', ...a.map(String)], { encoding: 'utf8' }).stdout.trim();
  test('drill_verdict: missing expected evidence is FAIL', () => {
    assert.equal(verdict('unknown', 'agent_auth_failed', 1, 1, 0), 'FAIL', 'unreadable manifest');
    assert.equal(verdict('null', 'agent_auth_failed', 1, 1, 0), 'FAIL', 'no outcome');
    assert.equal(verdict('', 'agent_auth_failed', 1, 1, 0), 'FAIL', 'blank outcome');
    assert.equal(verdict('ERROR', 'agent_auth_failed', 1, '', 0), 'FAIL', 'no patch exit status');
    assert.equal(verdict('ERROR', 'agent_auth_failed', 'unknown', 1, 0), 'FAIL', 'attempts unknown');
    assert.equal(verdict('ERROR', 'agent_auth_failed', 1, 1, ''), 'FAIL', 'no proxy check status');
    assert.equal(verdict('ERROR', 'Agent_Auth_Failed', 1, 1, 0), 'FAIL', 'exact match only');
    assert.equal(verdict('ERROR', 'agent_auth_failed', 1, 1, 0), 'PASS', 'control');
  });
});

// ── K2-8 resume and one attempt ──────────────────────────────────────────────
describe('K2-8: one attempt per evidence directory; --from 2 only after step 1 PENDING', () => {
  const PENDING = '1\tPrerequisites (§1)\tgit, Node 24, Docker, Ollama installed; docker works without sudo after re-login\tinstalled; docker needs re-login\tPENDING\t412s\n';
  function ap({ from = 2, steps = PENDING, runs = '', pins = 'same', prereqs = '', input = '0\nFRESH\n', extra = '' } = {}) {
    need('attempt_preflight');
    const d = tmp('kan44-k2-resume-');
    fs.mkdirSync(path.join(d, 'logs'), { recursive: true });
    fs.writeFileSync(path.join(d, 'steps.tsv'), steps); fs.writeFileSync(path.join(d, 'run-ids.txt'), runs);
    if (from === 2 && !extra.includes('NO_AGENT=1')) {   // round 2 R6/R7: a --from 2 continuation has the marker and the first window start
      fs.mkdirSync(path.join(d, 'home'), { recursive: true }); fs.writeFileSync(path.join(d, 'home', '.qb31-attempt'), `${d}\n`);
      fs.writeFileSync(path.join(d, 'logs', 'window-start'), '1\n');
    }
    const r = bash(`${vars(d)}; FROM=${from}
${ALLF()}
bold() { :; }
prereqs_missing() { printf '%s' '${prereqs}'; }
${pins === 'same' ? 'pins_line > "$LOGS/pins.txt"' : pins === null ? '' : `echo '${pins}' > "$LOGS/pins.txt"`}
${extra}
attempt_preflight; echo "rc=$?"`, { input, env: { ANTHROPIC_API_KEY: KEY } });
    const o = { out: r.stdout + r.stderr, rc: Number((/rc=(\d+)/.exec(r.stdout) || [])[1]), kept: read(path.join(d, 'logs', '01-pending-original.tsv')),
      steps: read(path.join(d, 'steps.tsv')), resume: read(path.join(d, 'logs', 'resume-from-2.log')) };
    fs.rmSync(d, { recursive: true, force: true });
    return o;
  }
  test('control: step 1 PENDING only, nothing launched, same pins, prerequisites ok, zero usage typed → allowed; the PENDING row is retained', () => {
    const o = ap();
    assert.equal(o.rc, 0, o.out);
    assert.equal(o.kept, PENDING, 'the original PENDING row, exactly, before step 2 rewrites it');
    assert.equal(o.steps, PENDING, 'steps.tsv is not changed by the preflight');
    assert.match(o.resume, /usage 0/);
  });
  const refuse = (o, re) => { assert.notEqual(o.rc, 0, o.out); assert.ok(Number.isInteger(o.rc), o.out); if (re) assert.match(o.out, re); assert.equal(o.kept, ''); };
  test('step 1 recorded PASS (not PENDING) → refused', () => refuse(ap({ steps: PENDING.replace('PENDING', 'PASS') })));
  test('step 1 FAIL → refused', () => refuse(ap({ steps: PENDING.replace('PENDING', 'FAIL') })));
  test('any other step recorded → refused', () => refuse(ap({ steps: `${PENDING}2\tQB install\tx\ty\tFAIL\t3s\n` })));
  test('a HELD or STOPPED row → refused', () => {
    refuse(ap({ steps: `${PENDING}7\tDemo\tx\ty\tHELD\t3s\n` }));
    refuse(ap({ steps: `${PENDING}8\tx\tx\ty\tSTOPPED\t0s\n` }));
  });
  test('an agent launch recorded (run-ids.txt, even "pending") → refused', () => refuse(ap({ runs: 'demo: pending\n' }), /launch/));
  test('a live proxy capture on disk → refused', () => refuse(ap({ extra: 'mkdir -p "$LOGS/proxy/07"' }), /launch/));
  test('the one continuation was already used → refused', () => refuse(ap({ extra: ': > "$LOGS/01-pending-original.tsv"' }), /already/));
  test('different pins or flags (or no pins record) → refused', () => {
    refuse(ap({ pins: 'ref=0000 kit=x' }), /pins/);
    refuse(ap({ pins: null }), /pins/);
  });
  test('prerequisites not met → refused', () => refuse(ap({ prereqs: ' docker-without-sudo' }), /prerequisite/));
  for (const [name, input] of [['blank usage', '\nFRESH\n'], ['usage not zero', '0.01\nFRESH\n'], ['usage "?"', '?\nFRESH\n'], ['freshness not confirmed', '0\nno\n'], ['no input', '']]) {
    test(`resume zero-usage confirmation: ${name} → refused`, () => refuse(ap({ input }), /usage|fresh|input|answer/i));
  }
  test('--from 1 on an evidence directory that already holds an attempt → refused (no restart)', () => {
    const o = ap({ from: 1 }); assert.notEqual(o.rc, 0, o.out); assert.match(o.out, /one logical attempt|already holds/);
    assert.notEqual(ap({ from: 1, steps: '', runs: 'demo: run-7\n' }).rc, 0);
  });
  test('control: --from 1 on a fresh evidence directory → allowed, no prompt', () => assert.equal(ap({ from: 1, steps: '', pins: null, input: '' }).rc, 0));
  test('--no-agent rehearsal is not affected', () => assert.equal(ap({ extra: 'NO_AGENT=1', steps: '', pins: null, input: '' }).rc, 0));
  test('prereqs_missing names node 24, git, ollama and docker without sudo', () => {
    need('prereqs_missing');
    const d = tmp('kan44-k2-pre-'); const bin = fakeDocker(d);
    const r = bash(`TRACE='${d}/t'\n${fn('prereqs_missing').replace(/\bdocker\b/g, bin)}\nnode() { echo v20.1.0; }\nprereqs_missing; echo; node() { echo v24.3.0; }\nprereqs_missing; echo "|"`, { env: { PATH: `${fakePath(d)}:${process.env.PATH}`, TRACE: `${d}/t` } });
    fs.rmSync(d, { recursive: true, force: true });
    const [first, second] = r.stdout.split('\n');
    assert.match(first, /node24/, r.stdout + r.stderr);
    assert.doesNotMatch(second, /node24|git|ollama|docker/);
  });
  test('the step 1 message tells the operator the full --mode-k --from 2 command line', () => {
    assert.match(fn('s1'), /--mode-k/); assert.match(fn('s1'), /--from 2/);
  });
});

describe('11144 documentation', () => {
  test('the header documents Mode K only, the pauses, the windows, the deadline, HELD and the single --from 2 continuation', () => {
    const head = SRC.slice(0, SRC.indexOf('\nset -uo pipefail'));
    assert.match(head, /--mode-k/);
    assert.match(head, /11144/);
    assert.match(head, /QB_RUN_DEADLINE_MS=1200000/);
    assert.match(head, /HELD/);
    assert.match(head, /CLEAR/); assert.match(head, /REVOKED/);
    assert.match(head, /--from 2/);
    assert.doesNotMatch(head, /--from 4/, 'no other resume point is documented');
    assert.match(head, /Bash 5/);
  });
});
