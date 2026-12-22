/**
 * KAN-44 senior review 11072 of PR #70 (scripts/qb31-walkthrough.sh only). Fixtures and fake `docker` only: no Docker,
 * no model, no network, no key.
 *   1. a proxy log follower is complete only when it exited 0 AND its container is no longer running; a follower that
 *      emits valid records and then exits nonzero (a Docker/transport error) is not complete, and the check fails;
 *   2. T-POLICY success is only the recognised tunnel form TCP_TUNNEL/200; failed CONNECTs are reported separately,
 *      a failed CONNECT to any other host fails (the ACL admitted it), unknown forms fail, and an access-like line
 *      that does not parse fails even when its timestamp does not match the record prefix;
 *   3. stop-on-failure: after a FAIL row no later step runs except the read-only step 12 listing (evidence is still
 *      written); step 9 launches its rerun only after the Docker-down doctor failed as expected AND the
 *      post-restart doctor succeeded;
 *   4. resource evidence propagates failures: docker images / volume listing errors fail the snapshot, s6 fails on a
 *      failed baseline, and s12 passes only with a good baseline, a good after-snapshot and every per-volume inspect;
 *   5. --no-llm-context reaches all three agent invocations and each live step requires config.llmContext=false.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const KIT = path.join(__dirname, '..', '..', 'scripts', 'qb31-walkthrough.sh');
const SRC = fs.readFileSync(KIT, 'utf8');
const fn = (name) => { const i = SRC.indexOf(`\n${name}() {`); assert.ok(i >= 0, `${name}() defined`); return SRC.slice(i, SRC.indexOf('\n}\n', i) + 3); };
const hostsJs = () => { const m = /PROXY_HOSTS_JS=\$\(cat <<'JS'\n([\s\S]*?)\nJS\n\)/.exec(SRC); assert.ok(m, 'PROXY_HOSTS_JS heredoc'); return m[1]; };
const { registerFake } = require('../helpers/fake-registry');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
// Offline mode (test/helpers/preload-offline.js) refuses any shell text naming docker unless it is a REGISTERED fake
// called by its absolute path. fnD swaps the kit's docker calls for the registered fake; nothing reaches a real Docker.
const fnD = (name, bin) => fn(name).replace(/\bdocker\b/g, bin);
const bash = (script, env = {}) => spawnSync('bash', ['-c', script], { encoding: 'utf8', env: { ...process.env, ...env }, timeout: 60_000 });

const RID = 'qb-mxj9rf3y-8f4144';
const UP = '==> /tmp/access.log <==\n    listening port: 127.0.0.1:3128\nsquid up (pid 7)';
const T = (st, method, url) => `1797010803.814 ${st} ${method} ${url} 160.79.104.10 443`;
const OK = (h = 'api.anthropic.com:443') => T('TCP_TUNNEL/200', 'CONNECT', h);

function check(logs, ids = [RID], capture) {
  const d = tmp('kan44-11072-');
  for (const [name, text] of Object.entries(logs)) fs.writeFileSync(path.join(d, `${name}.log`), text);
  const cap = capture || Object.fromEntries(Object.keys(logs).map((k) => [k, 'complete']));
  fs.writeFileSync(path.join(d, 'capture.tsv'), Object.entries(cap).map(([k, v]) => `${k}\t${v}`).join('\n') + '\n');
  const r = spawnSync(process.execPath, ['-e', hostsJs(), d, ...ids], { encoding: 'utf8' });
  fs.rmSync(d, { recursive: true, force: true });
  return r;
}
const inf = (...lines) => ({ [`${RID}-proxy-inference`]: [UP, ...lines].join('\n') + '\n', [`${RID}-proxy-deps`]: `${UP}\n` });

/** A registered fake `docker` (absolute path): `logs -f <c>` prints squid up + one tunnel then exits $FAKE_LOGS_RC; `inspect` prints
 * $FAKE_RUNNING (or exits 1 "No such object" when it is "gone"); other commands follow FAKE_<CMD>_RC. */
function fakeDocker(dir) {
  const bin = path.join(dir, 'bin'); fs.mkdirSync(bin, { recursive: true });
  const file = path.join(bin, 'docker');
  fs.writeFileSync(file, `#!/usr/bin/env bash
case "$1" in
  logs) printf '%s\\n' '${UP.replace(/\n/g, "' '")}' '${OK()}'; exit "\${FAKE_LOGS_RC:-0}" ;;
  inspect) [ "\${FAKE_RUNNING:-gone}" = gone ] && { echo "Error: No such object: $3" >&2; exit 1; }; echo "\${FAKE_RUNNING}"; exit 0 ;;
  images) echo "REPOSITORY TAG DIGEST"; echo "qb-sandbox-tools latest sha256:x"; exit "\${FAKE_IMAGES_RC:-0}" ;;
  volume)
    if [ "$2" = ls ]; then printf 'v-old\\nv-new\\n'; exit "\${FAKE_VOLLS_RC:-0}"; fi
    if [ "$2" = inspect ]; then [ "\${FAKE_VOLINSPECT_RC:-0}" = 0 ] && echo '  labels: {}' || echo "Error: inspect failed" >&2; exit "\${FAKE_VOLINSPECT_RC:-0}"; fi ;;
  ps|network) echo "ok"; exit 0 ;;
esac
exit 0
`, { mode: 0o755 });
  return registerFake(fs.realpathSync(file));
}

describe('11072 #1: follower exit status and container lifecycle decide "complete"', () => {
  function stop({ logsRc, running }) {
    const d = tmp('kan44-follow-'); const bin = fakeDocker(d); const px = path.join(d, 'proxy', '07'); fs.mkdirSync(px, { recursive: true });
    const r = bash(`LOGS='${d}'; PROXY_DIR='${px}'; : > '${px}/followers.tsv'
redact() { :; }
${fnD('follow', bin)}
${fnD('proxy_watch_stop', bin)}
follow ${RID}-proxy-inference '${px}' &
printf '%s\\t%s\\n' ${RID}-proxy-inference $! >> '${px}/followers.tsv'
sleep 30 & PROXY_WATCH=$!
proxy_watch_stop
cat '${px}/capture.tsv'`, { FAKE_LOGS_RC: String(logsRc), FAKE_RUNNING: running });
    const capture = fs.readFileSync(path.join(px, 'capture.tsv'), 'utf8');
    // 11125 #70.4: only the inference proxy is followed here, so the run's evidence says the deps proxy was not started
    const verdict = spawnSync(process.execPath, ['-e', hostsJs(), px, `${RID}:deps-unused=skip`], { encoding: 'utf8' });
    fs.rmSync(d, { recursive: true, force: true });
    return { r, capture, verdict };
  }
  test('valid records, then the follower exits nonzero → not complete, and the check FAILS', () => {
    const { r, capture, verdict } = stop({ logsRc: 3, running: 'gone' });
    assert.doesNotMatch(capture, /\tcomplete$/m, r.stdout + r.stderr);
    assert.match(capture, /exit 3/);
    assert.equal(verdict.status, 1, verdict.stdout);
    assert.match(verdict.stdout, /RESULT FAIL/);
  });
  test('exit 0 but the container is still running → not complete', () => {
    const { capture, verdict } = stop({ logsRc: 0, running: 'true' });
    assert.doesNotMatch(capture, /\tcomplete$/m);
    assert.equal(verdict.status, 1);
  });
  test('control: exit 0 and the container is gone (removed with its run) → complete, the check PASSES', () => {
    const { r, capture, verdict } = stop({ logsRc: 0, running: 'gone' });
    assert.match(capture, new RegExp(`^${RID}-proxy-inference\\tcomplete$`, 'm'), r.stdout + r.stderr);
    // the deps log is not followed in this fixture, so only the inference log is present
    assert.match(verdict.stdout, /inference allowed api\.anthropic\.com:443 1/);
    assert.equal(verdict.status, 0, verdict.stdout);
  });
  test('control: exit 0 and the container exited (not running) → complete', () => {
    const { capture } = stop({ logsRc: 0, running: 'false' });
    assert.match(capture, /\tcomplete$/m);
  });
  test('proxy_watch_start follows through follow(), which records the exit status', () => {
    assert.match(fn('proxy_watch_start'), /follow "\$p" /);
    assert.match(fn('follow'), /docker logs -f "\$1"/);
    assert.match(fn('follow'), /\.exit"/);
  });
});

describe('11072 #2: only TCP_TUNNEL/200 is a successful tunnel; failed and unknown forms are separate', () => {
  test('TCP_MISS/503 CONNECT api.anthropic.com:443 is not a tunnel: alone it FAILS (no successful tunnel)', () => {
    const r = check(inf(T('TCP_MISS/503', 'CONNECT', 'api.anthropic.com:443')));
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stdout, /inference failed TCP_MISS\/503 api\.anthropic\.com:443 1/);
  });
  test('a failed CONNECT to api.anthropic.com:443 next to good tunnels is reported, not counted, and does not fail', () => {
    const r = check(inf(OK(), T('TCP_MISS/503', 'CONNECT', 'api.anthropic.com:443'), OK()));
    assert.equal(r.status, 0, r.stdout);
    assert.match(r.stdout, /inference allowed api\.anthropic\.com:443 2/);
    assert.match(r.stdout, /inference failed TCP_MISS\/503 api\.anthropic\.com:443 1/);
  });
  test('a failed CONNECT to another host FAILS: the ACL admitted it', () => {
    const r = check(inf(OK(), T('TCP_MISS/503', 'CONNECT', 'evil.example:443')));
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stdout, /FAIL: .*evil\.example:443/);
  });
  for (const [name, line] of [
    ['an unknown tag (TCP_HIT/200 CONNECT)', T('TCP_HIT/200', 'CONNECT', 'api.anthropic.com:443')],
    ['TCP_TUNNEL with a non-200 success-range code (TCP_TUNNEL/302)', T('TCP_TUNNEL/302', 'CONNECT', 'api.anthropic.com:443')],
    ['an aborted tunnel tag (TCP_TUNNEL_ABORTED/200)', T('TCP_TUNNEL_ABORTED/200', 'CONNECT', 'api.anthropic.com:443')],
    ['an allowed non-CONNECT (TCP_MISS/200 GET)', T('TCP_MISS/200', 'GET', 'http://api.anthropic.com/')],
  ]) {
    test(`unknown or disallowed form FAILS: ${name}`, () => {
      const r = check(inf(OK(), line));
      assert.equal(r.status, 1, r.stdout);
      assert.match(r.stdout, /RESULT FAIL/);
    });
  }
  for (const [name, line] of [
    ['no milliseconds in the timestamp', '1797010803 TCP_TUNNEL/200 CONNECT evil.example:443 1.2.3.4 443'],
    ['leading whitespace', '  1797010803.814 TCP_TUNNEL/200 CONNECT evil.example:443 1.2.3.4 443'],
    ['no timestamp at all', 'TCP_TUNNEL/200 CONNECT evil.example:443 1.2.3.4 443'],
    ['a CONNECT line with a short tail', '1797010803.814 TCP_TUNNEL/200 CONNECT evil.example:443'],
  ]) {
    test(`a malformed access-like line FAILS instead of being skipped: ${name}`, () => {
      const r = check(inf(OK(), line));
      assert.equal(r.status, 1, r.stdout);
      assert.match(r.stdout, /unparseable/);
    });
  }
  test('denied requests and squid noise are reported and do not fail', () => {
    const r = check(inf(OK(), '1797010809.190 TCP_DENIED/403 CONNECT registry.npmjs.org:443 - -',
      '1797010798.942 NONE_NONE/000 - error:transaction-end-before-headers - -', '1797010809.191 TCP_DENIED/403 GET http://example.com/ - -'));
    assert.equal(r.status, 0, r.stdout);
    assert.match(r.stdout, /inference denied registry\.npmjs\.org:443 1/);
  });
  test('regression: the real gate 1 proxy logs (cache.log lines included) still PASS', () => {
    const dir = path.join(__dirname, '..', '..', 'docs', 'review', 'kan44-live-walkthrough', 'logs');
    for (const id of ['qb-mxj9rf3y-8f4144', 'qb-mxj9ygmj-6369f0']) {
      const logs = {};
      for (const p of ['inference', 'deps']) logs[`${id}-proxy-${p}`] = fs.readFileSync(path.join(dir, `proxy-${id}-proxy-${p}.log`), 'utf8');
      const r = check(logs, [id]);
      assert.equal(r.status, 0, `${id}: ${r.stdout}`);
      assert.match(r.stdout, /inference allowed api\.anthropic\.com:443 3/);
    }
  });
});

describe('11072 #3: stop on failure before any later live action', () => {
  const STEP_FNS = ['step', 'step_title', 'first_fail', 'run_steps'];
  function runSteps({ failAt, from = 1 }) {
    const d = tmp('kan44-stop-'); const steps = path.join(d, 'steps.tsv'); const trace = path.join(d, 'trace');
    fs.writeFileSync(steps, ''); fs.writeFileSync(trace, '');
    const stubs = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '9b', '10', '11', '12'].map((n) =>
      `s${n}() { echo s${n} >> '${trace}'; ${n === failAt ? `step ${n} "stub" "x" "y" FAIL 0;` : `step ${n} "stub" "x" "y" PASS 0;`} }`).join('\n');
    const r = bash(`STEPS='${steps}'; FROM=${from}\n${STEP_FNS.map(fn).join('\n')}\n${stubs}\nrun_steps`);
    const out = { r, trace: fs.readFileSync(trace, 'utf8').trim().split('\n').filter(Boolean), steps: fs.readFileSync(steps, 'utf8') };
    fs.rmSync(d, { recursive: true, force: true });
    return out;
  }
  test('step 7 FAIL (failed demo or proxy check) → no later step runs except the read-only step 12 listing', () => {
    const { r, trace, steps } = runSteps({ failAt: '7' });
    assert.deepEqual(trace, ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's12'], r.stdout + r.stderr);
    for (const n of ['8', '9', '9b', '10', '11']) assert.match(steps, new RegExp(`^${n}\\t.*stop-on-failure after step 7.*\\tSTOPPED\\t`, 'm'), n);
  });
  test('step 9 FAIL (recovery) → the invalid-key drill (9b) and later steps do not run', () => {
    const { trace } = runSteps({ failAt: '9' });
    assert.deepEqual(trace, ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's12']);
  });
  test('a FAIL already recorded before a resume still stops the resumed steps', () => {
    const d = tmp('kan44-stop-'); const steps = path.join(d, 'steps.tsv'); const trace = path.join(d, 'trace');
    fs.writeFileSync(steps, '7\tDemo\tx\ty\tFAIL\t1s\n'); fs.writeFileSync(trace, '');
    const stubs = ['8', '9', '9b', '10', '11', '12'].map((n) => `s${n}() { echo s${n} >> '${trace}'; }`).join('\n');
    bash(`STEPS='${steps}'; FROM=8\n${STEP_FNS.map(fn).join('\n')}\n${stubs}\nrun_steps`);
    assert.deepEqual(fs.readFileSync(trace, 'utf8').trim().split('\n'), ['s12']);
    fs.rmSync(d, { recursive: true, force: true });
  });
  test('control: all PASS → every step runs', () => {
    const { trace } = runSteps({ failAt: 'none' });
    assert.equal(trace.length, 13);
  });
  test('the kit ends with run_steps, then evidence is written', () => {
    assert.match(SRC, /\nrun_steps\n(attempt_end\n)?(\[ "\$WITH_CHECKPOINT" -eq 1 \] && checkpoint\n)?write_evidence\n/);   // 11144 round 2: attempt_end (final usage) after run_steps
  });

  // s9 names docker only in the doctor lines it greps for (docker_stop/docker_start are stubbed): the word is renamed
  // in both the kit text and the fixture logs so the offline guard has nothing to refuse and the logic is unchanged.
  const W = 'dockr';
  function s9({ downRc, downText, upRc, upText }) {
    downText = downText.replace(/docker/g, W); upText = upText.replace(/docker/g, W);
    const d = tmp('kan44-s9-'); const logs = path.join(d, 'logs'); fs.mkdirSync(logs);
    const steps = path.join(d, 'steps.tsv'); const launches = path.join(d, 'launches'); fs.writeFileSync(steps, ''); fs.writeFileSync(launches, '');
    const runs = path.join(d, 'run-ids.txt'); fs.writeFileSync(runs, '');
    const r = bash(`LOGS='${logs}'; STEPS='${steps}'; RUNS='${runs}'; NO_AGENT=0; MODE_K=1; NO_LLM_CONTEXT=0
${fn('step')}
${fn('live_guard')}
${fn('live_done')}
bold() { :; }
docker_stop() { :; }
docker_start() { :; }
nokey() { "$@"; }
with_key() { "$@"; }   # 11147 §2: doctor gets the key for that one command (kan44-kit-k2r6-11147)
operator_pause() { return 0; }   # ruling 11144 #4 pause and Mode K/window check: tested in kan44-kit-k2-11144
launch_ok() { return 0; }
rec() { case "$1" in 09a-*) printf '%s\\n' '${downText}' > "$LOGS/$1.log"; return ${downRc} ;; 09b-*) printf '%s\\n' '${upText}' > "$LOGS/$1.log"; return ${upRc} ;; esac; }
demo_run() { echo LAUNCH >> '${launches}'; echo run-1; }
outcome_of() { echo VERIFIED; }
proxy_check() { echo ok > "$LOGS/$1-proxy-hosts.log"; return 0; }
volume_check() { printf '%s\\n' "$1: 2 captured volume(s): 2 gone, 0 remain" "RESULT complete" > "$LOGS/$1-volumes.log"; return 0; }   # ruling 11132 D1 (tested in kan44-kit-v2-11132)
context_ok() { return 0; }
context_note() { :; }
${fn('s9').replace(/\bdocker\b/g, W)}
s9`);
    const out = { r, launches: fs.readFileSync(launches, 'utf8'), steps: fs.readFileSync(steps, 'utf8'), runs: fs.readFileSync(runs, 'utf8') };
    fs.rmSync(d, { recursive: true, force: true });
    return out;
  }
  test('post-restart doctor fails → step 9 FAILS and the rerun is never launched', () => {
    const { r, launches, steps, runs } = s9({ downRc: 1, downText: '✗ docker', upRc: 1, upText: '✗ docker' });
    assert.equal(launches, '', r.stdout + r.stderr);
    assert.match(steps, /^9\t.*\tFAIL\t/m);
    assert.match(runs, /^rerun after recovery: not run \(recovery preflight failed\)$/m, 'the guard key stays, so a resume does not retry it');
  });
  test('the Docker-down doctor unexpectedly succeeds → the drill expectation failed; no rerun', () => {
    const { launches, steps } = s9({ downRc: 0, downText: '✓ docker', upRc: 0, upText: '✓ docker' });
    assert.equal(launches, '');
    assert.match(steps, /^9\t.*\tFAIL\t/m);
  });
  test('control: Docker-down doctor ✗ as expected, post-restart doctor ✓ → the rerun is launched once', () => {
    const { r, launches, steps } = s9({ downRc: 1, downText: '✗ docker', upRc: 0, upText: '✓ docker' });
    assert.equal(launches, 'LAUNCH\n', r.stdout + r.stderr);
    assert.match(steps, /^9\t.*\tPASS\t/m);
  });
});

describe('11072 #4: resource evidence propagates failures', () => {
  function snap(env) {
    const d = tmp('kan44-snap-'); const bin = fakeDocker(d); const logs = path.join(d, 'logs'); fs.mkdirSync(logs);
    const r = bash(`LOGS='${logs}'\nset -o pipefail\n${fnD('resources_snapshot', bin)}\nresources_snapshot before; echo "rc=$?"`, env);
    const status = fs.existsSync(path.join(logs, 'resources-before.status')) ? fs.readFileSync(path.join(logs, 'resources-before.status'), 'utf8') : '';
    fs.rmSync(d, { recursive: true, force: true });
    return { r, status };
  }
  test('docker images failing fails the snapshot', () => {
    const { r, status } = snap({ FAKE_IMAGES_RC: '1' });
    assert.match(r.stdout, /rc=1/);
    assert.match(status, /^failed/);
  });
  test('the volume-name listing failing fails the snapshot', () => {
    const { r, status } = snap({ FAKE_VOLLS_RC: '1' });
    assert.match(r.stdout, /rc=1/);
    assert.match(status, /^failed/);
  });
  test('control: every command succeeds → ok', () => {
    const { r, status } = snap({});
    assert.match(r.stdout, /rc=0/);
    assert.equal(status.trim(), 'ok');
  });

  function s12({ before, after, inspectRc = '0' }) {
    const d = tmp('kan44-s12-'); const bin = fakeDocker(d); const logs = path.join(d, 'logs'); fs.mkdirSync(logs);
    const steps = path.join(d, 'steps.tsv'); fs.writeFileSync(steps, '');
    fs.writeFileSync(path.join(logs, 'volumes-before.txt'), 'v-old\n');
    if (before !== undefined) fs.writeFileSync(path.join(logs, 'resources-before.status'), `${before}\n`);
    const r = bash(`LOGS='${logs}'; STEPS='${steps}'
bold() { :; }
${fn('step')}
resources_snapshot() { printf 'v-new\\nv-old\\n' > "$LOGS/volumes-$1.txt"; echo x > "$LOGS/resources-$1.txt"; echo '${after}' > "$LOGS/resources-$1.status"; [ '${after}' = ok ]; }
${fnD('s12', bin)}
s12`, { FAKE_VOLINSPECT_RC: inspectRc });
    const out = { r, steps: fs.readFileSync(steps, 'utf8') };
    fs.rmSync(d, { recursive: true, force: true });
    return out;
  }
  test('s12 FAILS when the baseline failed', () => assert.match(s12({ before: 'failed: docker images', after: 'ok' }).steps, /^12\t.*\tFAIL\t/m));
  test('s12 FAILS when there is no baseline', () => assert.match(s12({ after: 'ok' }).steps, /^12\t.*\tFAIL\t/m));
  test('s12 FAILS when the after-snapshot failed (a nonempty file with an error is not a snapshot)', () => assert.match(s12({ before: 'ok', after: 'failed: docker-ps' }).steps, /^12\t.*\tFAIL\t/m));
  test('s12 FAILS when a per-volume inspect fails', () => assert.match(s12({ before: 'ok', after: 'ok', inspectRc: '1' }).steps, /^12\t.*\tFAIL\t/m));
  test('control: good baseline, good after-snapshot, every inspect ok → PASS with the new volume counted', () => {
    const { r, steps } = s12({ before: 'ok', after: 'ok' });
    assert.match(steps, /^12\t.*1 new volume.*\tPASS\t/m, r.stdout + r.stderr);
  });
  test('s6 records a failed baseline as a FAIL instead of ignoring it', () => {
    const s = fn('s6');
    assert.match(s, /resources_snapshot before/);
    assert.match(s, /baseline/);
    assert.doesNotMatch(s, /\[ -e "\$LOGS\/resources-before\.txt" \] \|\| resources_snapshot before\s/);
  });
});

describe('11072 #5: --no-llm-context reaches every agent run and is checked in the run record', () => {
  test('the option is parsed and forwarded by demo_run (steps 7 and 9) and the drill (9b)', () => {
    assert.match(SRC, /--no-llm-context\) NO_LLM_CONTEXT=1/);
    assert.match(fn('demo_run'), /\$CONTEXT_ARGS/);
    assert.match(fn('s9b'), /\$CONTEXT_ARGS/);
    for (const s of ['s7', 's9', 's9b']) assert.match(fn(s), /context_ok/, s);
    assert.match(fn('machine_table'), /L2 context/);
  });
  function ctx(noLlm, manifest) {
    const d = tmp('kan44-ctx-'); fs.mkdirSync(path.join(d, 'run-1'));
    if (manifest) fs.writeFileSync(path.join(d, 'run-1', 'manifest.json'), JSON.stringify(manifest));
    // 11125 #70.3 also requires one skipped context.enrichment event (covered in kan44-kit-v2-11125); present here
    fs.writeFileSync(path.join(d, 'run-1', 'events.jsonl'), JSON.stringify({ seq: 1, type: 'context.enrichment', data: { status: 'skipped' } }) + '\n');
    const r = bash(`QB_RUNS='${d}'; NO_LLM_CONTEXT=${noLlm}\n${fn('run_field')}\n${fn('enrichment_evidence')}\n${fn('context_ok')}\ncontext_ok run-1; echo "rc=$?"`);
    fs.rmSync(d, { recursive: true, force: true });
    return r.stdout;
  }
  test('selected: config.llmContext=false passes; true, absent or unreadable fails', () => {
    assert.match(ctx(1, { config: { llmContext: false } }), /rc=0/);
    assert.match(ctx(1, { config: { llmContext: true } }), /rc=1/);
    assert.match(ctx(1, { config: {} }), /rc=1/);
    assert.match(ctx(1, null), /rc=1/);
  });
  test('not selected: no requirement', () => assert.match(ctx(0, { config: { llmContext: true } }), /rc=0/));
});

test('the kit is still valid bash', () => {
  const r = spawnSync('bash', ['-n', KIT], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});
