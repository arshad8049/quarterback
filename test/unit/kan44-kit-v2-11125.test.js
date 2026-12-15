/**
 * KAN-44 senior review 11125 of PR #70 (scripts/qb31-walkthrough.sh only). Fixtures and a registered fake `docker`
 * only: no Docker, no model, no network, no key.
 *   1. proxy_watch_stop: "complete" needs follower exit 0 AND a docker inspect that POSITIVELY shows the container
 *      exited (false) or removed (No such object/container). Empty output, daemon/transport/permission errors and any
 *      unknown state are not complete;
 *   2. resume: an interrupted live step (run-ids.txt "pending", or a run id with no step row) blocks every later
 *      launch; its evidence is kept, it is not attempted again, and the read-only step 12 listing still runs;
 *   3. each live run's own record must show config.llmContext=false AND exactly one context.enrichment event with
 *      data.status=skipped; missing, duplicate, unreadable or contradictory evidence fails;
 *   4. deps proxy, option B: <id>-proxy-deps.log is required whenever the run's sandbox evidence says the deps proxy
 *      was started, with complete capture and its own policy (registry.npmjs.org:443 only); a legitimately unused deps
 *      proxy needs affirmative evidence from the sandbox record.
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
const fnD = (name, bin) => fn(name).replace(/\bdocker\b/g, bin);
const bash = (script, env = {}) => spawnSync('bash', ['-c', script], { encoding: 'utf8', env: { ...process.env, ...env }, timeout: 60_000 });

const RID = 'qb-mxj9rf3y-8f4144';
const UP = '==> /tmp/access.log <==\n    listening port: 127.0.0.1:3128\nsquid up (pid 7)';
const T = (st, method, url) => `1797010803.814 ${st} ${method} ${url} 160.79.104.10 443`;
const OK = (h = 'api.anthropic.com:443') => T('TCP_TUNNEL/200', 'CONNECT', h);
const REG = (code = '200') => T(`TCP_TUNNEL/${code}`, 'CONNECT', 'registry.npmjs.org:443');

function check(logs, ids = [RID], capture) {
  const d = tmp('kan44-11125-');
  for (const [name, text] of Object.entries(logs)) fs.writeFileSync(path.join(d, `${name}.log`), text);
  const cap = capture || Object.fromEntries(Object.keys(logs).map((k) => [k, 'complete']));
  fs.writeFileSync(path.join(d, 'capture.tsv'), Object.entries(cap).map(([k, v]) => `${k}\t${v}`).join('\n') + '\n');
  const r = spawnSync(process.execPath, ['-e', hostsJs(), d, ...ids], { encoding: 'utf8' });
  fs.rmSync(d, { recursive: true, force: true });
  return r;
}
const both = (infLines = [OK()], depsLines = []) => ({
  [`${RID}-proxy-inference`]: [UP, ...infLines].join('\n') + '\n',
  [`${RID}-proxy-deps`]: [UP, ...depsLines].join('\n') + '\n',
});

// ── 1 ────────────────────────────────────────────────────────────────────────
/** A registered fake `docker`: `logs -f` prints squid up + one tunnel and exits 0; `inspect` behaves per $FAKE_INSPECT. */
function fakeDocker(dir) {
  const bin = path.join(dir, 'bin'); fs.mkdirSync(bin, { recursive: true });
  const file = path.join(bin, 'docker');
  fs.writeFileSync(file, `#!/usr/bin/env bash
case "$1" in
  logs) printf '%s\\n' '${UP.replace(/\n/g, "' '")}' '${OK()}'; exit 0 ;;
  inspect)
    case "\${FAKE_INSPECT:-gone}" in
      gone)    echo "Error: No such object: $4" >&2; exit 1 ;;
      gone2)   echo "Error response from daemon: No such container: $4" >&2; exit 1 ;;
      false)   echo false; exit 0 ;;
      true)    echo true; exit 0 ;;
      empty)   exit 0 ;;
      daemon)  echo "Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?" >&2; exit 1 ;;
      perm)    echo "permission denied while trying to connect to the Docker daemon socket at unix:///var/run/docker.sock" >&2; exit 1 ;;
      connect) echo "error during connect: Get \\"http://%2Fvar%2Frun%2Fdocker.sock/v1.47/containers/x/json\\": EOF" >&2; exit 1 ;;
      silent)  exit 1 ;;
      weird)   echo restarting; exit 0 ;;
    esac ;;
esac
exit 0
`, { mode: 0o755 });
  return registerFake(fs.realpathSync(file));
}

describe('11125 #70.1: completion needs follower exit 0 AND a positively confirmed exit or removal', () => {
  function stop(inspect) {
    const d = tmp('kan44-11125-stop-'); const bin = fakeDocker(d); const px = path.join(d, 'proxy', '07'); fs.mkdirSync(px, { recursive: true });
    const r = bash(`LOGS='${d}'; PROXY_DIR='${px}'; : > '${px}/followers.tsv'
redact() { :; }
${fnD('follow', bin)}
${fnD('proxy_watch_stop', bin)}
follow ${RID}-proxy-inference '${px}' &
printf '%s\\t%s\\n' ${RID}-proxy-inference $! >> '${px}/followers.tsv'
sleep 30 & PROXY_WATCH=$!
proxy_watch_stop`, { FAKE_INSPECT: inspect });
    const capture = fs.readFileSync(path.join(px, 'capture.tsv'), 'utf8');
    fs.rmSync(d, { recursive: true, force: true });
    return { r, capture };
  }
  for (const [name, mode] of [
    ['empty inspect output', 'empty'],
    ['the daemon is unreachable', 'daemon'],
    ['permission denied on the socket', 'perm'],
    ['a transport error (error during connect)', 'connect'],
    ['inspect fails with no message', 'silent'],
    ['an unknown state', 'weird'],
  ]) {
    test(`not complete: ${name}`, () => {
      const { r, capture } = stop(mode);
      assert.doesNotMatch(capture, /\tcomplete$/m, r.stdout + r.stderr);
      assert.match(capture, /\tunknown/, capture);
    });
  }
  test('not complete: container still running', () => assert.match(stop('true').capture, /\tincomplete \(container still running\)$/m));
  for (const [name, mode] of [['removed (No such object)', 'gone'], ['removed (No such container)', 'gone2'], ['exited (Running=false)', 'false']]) {
    test(`control: complete when ${name}`, () => {
      const { r, capture } = stop(mode);
      assert.match(capture, new RegExp(`^${RID}-proxy-inference\\tcomplete$`, 'm'), r.stdout + r.stderr + capture);
    });
  }
});

// ── 2 ────────────────────────────────────────────────────────────────────────
describe('11125 #70.2: an interrupted live step blocks every later launch on resume', () => {
  const FNS = ['step', 'step_title', 'first_fail', 'interrupted_before', 'run_steps', 'live_guard', 'refuse_live', 'live_done'];
  const LIVE = { 7: 'demo', 9: 'rerun after recovery', '9b': 'invalid-key drill' };
  function resume({ runs, steps = '', from }) {
    const d = tmp('kan44-11125-resume-');
    const S = path.join(d, 'steps.tsv'); const R = path.join(d, 'run-ids.txt'); const trace = path.join(d, 'trace'); const launches = path.join(d, 'launches');
    fs.writeFileSync(S, steps); fs.writeFileSync(R, runs); fs.writeFileSync(trace, ''); fs.writeFileSync(launches, '');
    const stubs = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '9b', '10', '11', '12'].map((n) => LIVE[n]
      ? `s${n}() { echo s${n} >> '${trace}'; live_guard "${LIVE[n]}" || { refuse_live ${n} "stub ${n}" "x" "${LIVE[n]}"; return; }; echo LAUNCH${n} >> '${launches}'; live_done "${LIVE[n]}" run-${n}; step ${n} "stub" "x" "y" PASS 0; }`
      : `s${n}() { echo s${n} >> '${trace}'; step ${n} "stub" "x" "y" PASS 0; }`).join('\n');
    const r = bash(`STEPS='${S}'; RUNS='${R}'; FROM=${from}\n${FNS.map(fn).join('\n')}\n${stubs}\nrun_steps`);
    const out = { r, trace: fs.readFileSync(trace, 'utf8').trim().split('\n').filter(Boolean), launches: fs.readFileSync(launches, 'utf8'),
      steps: fs.readFileSync(S, 'utf8'), runs: fs.readFileSync(R, 'utf8') };
    fs.rmSync(d, { recursive: true, force: true });
    return out;
  }
  const ROWS_1_6 = ['1', '2', '3', '4', '5', '6'].map((n) => `${n}\tstub\tx\ty\tPASS\t1s\n`).join('');

  test('demo "pending" (killed mid-run), resume --from 7: nothing is launched; 7 FAILS as interrupted; only step 12 runs after', () => {
    const { r, launches, steps, runs, trace } = resume({ runs: 'demo: pending\n', steps: ROWS_1_6, from: 7 });
    assert.equal(launches, '', r.stdout + r.stderr);
    assert.match(steps, /^7\t.*interrupted.*\tFAIL\t/m);
    for (const n of ['8', '9', '9b', '10', '11']) assert.match(steps, new RegExp(`^${n}\\t.*\\tSTOPPED\\t`, 'm'), n);
    assert.ok(trace.includes('s12'), trace.join(' '));
    assert.equal(runs, 'demo: pending\n', 'the evidence line is preserved');
  });
  test('demo "pending", resume --from 8 (skipping 7): steps 9 and 9b are not launched', () => {
    const { r, launches, steps, trace } = resume({ runs: 'demo: pending\n', steps: ROWS_1_6, from: 8 });
    assert.equal(launches, '', r.stdout + r.stderr);
    assert.ok(!trace.includes('s9') && !trace.includes('s9b'), trace.join(' '));
    assert.match(steps, /^7\t.*interrupted.*\tFAIL\t/m, 'the interrupted step gets a FAIL row');
    assert.ok(trace.includes('s12'));
  });
  test('demo has a run id but no step row (killed after the run, before its outcome): later launches are blocked', () => {
    const { launches, steps } = resume({ runs: 'demo: 1d0e3fad\n', steps: ROWS_1_6, from: 8 });
    assert.equal(launches, '');
    assert.match(steps, /^7\t.*interrupted.*1d0e3fad.*\tFAIL\t/m);
  });
  test('the recovery rerun "pending", resume --from 9b: the drill is not launched', () => {
    const rows = ROWS_1_6 + '7\tstub\tx\ty\tPASS\t1s\n8\tstub\tx\ty\tPASS\t1s\n';
    const { launches, steps } = resume({ runs: 'demo: run-7\nrerun after recovery: pending\n', steps: rows, from: '9b' });
    assert.equal(launches, '');
    assert.match(steps, /^9\t.*interrupted.*\tFAIL\t/m);
    assert.match(steps, /^9b\t.*\tSTOPPED\t/m);
  });
  test('control: demo finished with a PASS row, resume --from 8 → 9 and 9b each launch once', () => {
    const rows = ROWS_1_6 + '7\tstub\tx\ty\tPASS\t1s\n';
    const { r, launches } = resume({ runs: 'demo: run-7\n', steps: rows, from: 8 });
    assert.equal(launches, 'LAUNCH9\nLAUNCH9b\n', r.stdout + r.stderr);
  });
  test('control: a fresh evidence directory runs every step and launches each live step once', () => {
    const { launches, trace } = resume({ runs: '', from: 1 });
    assert.equal(launches, 'LAUNCH7\nLAUNCH9\nLAUNCH9b\n');
    assert.equal(trace.length, 13);
  });
});

// ── 3 ────────────────────────────────────────────────────────────────────────
describe('11125 #70.3: config.llmContext=false AND exactly one context.enrichment event with status skipped', () => {
  const ev = (type, data, seq = 1) => JSON.stringify({ seq, ts: '2026-12-16T00:00:00.000Z', type, data });
  const SKIPPED = ev('context.enrichment', { status: 'skipped', reason: 'no_llm_context', ms: 0, deadline_ms: null }, 2);
  function ctx({ noLlm = 1, manifest = { config: { llmContext: false } }, events }) {
    const d = tmp('kan44-11125-ctx-'); fs.mkdirSync(path.join(d, 'run-1'));
    if (manifest) fs.writeFileSync(path.join(d, 'run-1', 'manifest.json'), JSON.stringify(manifest));
    if (events !== undefined) fs.writeFileSync(path.join(d, 'run-1', 'events.jsonl'), events.join('\n') + '\n');
    const r = bash(`QB_RUNS='${d}'; NO_LLM_CONTEXT=${noLlm}\n${fn('run_field')}\n${fn('enrichment_evidence')}\n${fn('context_ok')}\ncontext_ok run-1; echo "rc=$?"`);
    fs.rmSync(d, { recursive: true, force: true });
    return r.stdout + r.stderr;
  }
  test('control: llmContext=false and one skipped event → passes', () => {
    assert.match(ctx({ events: [ev('run.started', {}), SKIPPED, ev('sandbox.run', {}, 3)] }), /rc=0/);
  });
  for (const [name, o] of [
    ['no events file', {}],
    ['no context.enrichment event', { events: [ev('run.started', {})] }],
    ['two context.enrichment events', { events: [SKIPPED, SKIPPED] }],
    ['status enriched (contradicts llmContext=false)', { events: [ev('context.enrichment', { status: 'enriched', reason: null, ms: 9, deadline_ms: null })] }],
    ['status timed_out', { events: [ev('context.enrichment', { status: 'timed_out', reason: 'x', ms: 9, deadline_ms: 1 })] }],
    ['an event with no data', { events: [JSON.stringify({ seq: 1, type: 'context.enrichment' })] }],
    ['an unreadable events line', { events: [SKIPPED, '{"seq":3,"type":"sandbox.ru'] }],
    ['llmContext=true with a skipped event', { manifest: { config: { llmContext: true } }, events: [SKIPPED] }],
    ['no manifest', { manifest: null, events: [SKIPPED] }],
  ]) {
    test(`fails: ${name}`, () => assert.match(ctx(o), /rc=1/));
  }
  test('not selected: no requirement', () => assert.match(ctx({ noLlm: 0, manifest: { config: { llmContext: true } } }), /rc=0/));
  test('context_note reports the enrichment evidence', () => assert.match(fn('context_note'), /context\.enrichment/));
});

// ── 4 ────────────────────────────────────────────────────────────────────────
describe('11125 #70.4 (option B): the deps proxy log is required when the deps proxy ran', () => {
  test('missing deps log when the deps proxy ran → FAIL', () => {
    const { [`${RID}-proxy-deps`]: _, ...onlyInf } = both();
    const r = check(onlyInf);
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stdout, new RegExp(`FAIL: missing ${RID}-proxy-deps\\.log`));
  });
  test('incomplete deps capture → FAIL', () => {
    const logs = both([OK()], [REG()]);
    const r = check(logs, [RID], { [`${RID}-proxy-inference`]: 'complete', [`${RID}-proxy-deps`]: 'truncated' });
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stdout, /proxy-deps\.log: capture truncated/);
  });
  test('deps log with no "squid up" line → FAIL', () => {
    const logs = both(); logs[`${RID}-proxy-deps`] = `${REG()}\n`;
    assert.equal(check(logs).status, 1);
  });
  test('an unexpected destination tunnelled through the deps proxy → FAIL', () => {
    const r = check(both([OK()], [REG(), OK('evil.example:443')]));
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stdout, /proxy-deps\.log: allowed tunnel to evil\.example:443/);
  });
  test('the inference destination in the deps log → FAIL', () => {
    const r = check(both([OK()], [OK('api.anthropic.com:443')]));
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stdout, /proxy-deps\.log: allowed tunnel to api\.anthropic\.com:443/);
  });
  test('the deps destination in the inference log → FAIL', () => {
    const r = check(both([OK(), REG()], []));
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stdout, /proxy-inference\.log: allowed tunnel to registry\.npmjs\.org:443/);
  });
  test('a failed CONNECT to another host through the deps proxy → FAIL; an unknown form → FAIL', () => {
    assert.equal(check(both([OK()], [T('TCP_MISS/503', 'CONNECT', 'evil.example:443')])).status, 1);
    assert.equal(check(both([OK()], [T('TCP_HIT/200', 'CONNECT', 'registry.npmjs.org:443')])).status, 1);
  });
  test('control: deps tunnels only to registry.npmjs.org:443 → PASS, counted separately', () => {
    const r = check(both([OK()], [REG(), REG()]));
    assert.equal(r.status, 0, r.stdout);
    assert.match(r.stdout, /deps allowed registry\.npmjs\.org:443 2/);
  });
  test('control: a deps proxy that ran with no requests (squid up only) → PASS', () => {
    assert.equal(check(both([OK()], [])).status, 0);
  });
  test('legitimately unused deps proxy: affirmative evidence and no deps log → PASS', () => {
    const { [`${RID}-proxy-deps`]: _, ...onlyInf } = both();
    const r = check(onlyInf, [`${RID}:deps-unused=skip`]);
    assert.equal(r.status, 0, r.stdout);
    assert.match(r.stdout, /deps proxy not started \(skip\)/);
  });
  test('evidence says unused but a deps log exists → FAIL (contradictory)', () => {
    const r = check(both(), [`${RID}:deps-unused=skip`]);
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stdout, /contradict/);
  });
  test('no deps evidence for a run id → FAIL', () => {
    const { [`${RID}-proxy-deps`]: _, ...onlyInf } = both();
    const r = check(onlyInf, [`${RID}:deps-unknown`]);
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stdout, /no deps-proxy evidence/);
  });

  function ids(sandboxes) {
    const d = tmp('kan44-11125-ids-'); fs.mkdirSync(path.join(d, 'run-1'));
    fs.writeFileSync(path.join(d, 'run-1', 'events.jsonl'), sandboxes.map((s, i) => JSON.stringify({ seq: i + 1, type: 'sandbox.run', data: { sandbox: s } })).join('\n') + '\n');
    const r = bash(`QB_RUNS='${d}'\n${fn('sandbox_ids')}\nsandbox_ids run-1`);
    fs.rmSync(d, { recursive: true, force: true });
    return r.stdout.trim().split('\n').filter(Boolean);
  }
  test('sandbox_ids: deps install ran → the deps proxy is expected (bare id)', () => {
    assert.deepEqual(ids([{ run_id: 'qb-a-1', deps: { status: 'ready', manifest_fp: 'x', install: { state: 'completed' } } }]), ['qb-a-1']);
    assert.deepEqual(ids([{ run_id: 'qb-a-2', deps: { status: 'blocked', reason: 'deps check failed', install: { state: 'completed' } } }]), ['qb-a-2']);
    assert.deepEqual(ids([{ run_id: 'qb-a-3', deps: { status: 'setup_failed', reason: 'npm ci failed', install: { state: 'failed' } } }]), ['qb-a-3']);
  });
  test('sandbox_ids: the deps plan stopped before install (skip/blocked/setup_failed, no install) → affirmatively unused', () => {
    assert.deepEqual(ids([{ run_id: 'qb-b-1', deps: { status: 'skip', reason: 'no package.json' } }]), ['qb-b-1:deps-unused=skip']);
    assert.deepEqual(ids([{ run_id: 'qb-b-2', deps: { status: 'blocked', reason: 'setup_missing_lockfile' } }]), ['qb-b-2:deps-unused=blocked']);
    assert.deepEqual(ids([{ run_id: 'qb-b-3', deps: { status: 'setup_failed', reason: 'deps plan failed' } }]), ['qb-b-3:deps-unused=setup_failed']);
  });
  test('sandbox_ids: no deps record, or a status it cannot place → unknown (fails the check)', () => {
    assert.deepEqual(ids([{ run_id: 'qb-c-1' }]), ['qb-c-1:deps-unknown']);
    assert.deepEqual(ids([{ run_id: 'qb-c-2', deps: { status: 'mystery' } }]), ['qb-c-2:deps-unknown']);
  });
});

test('the kit is still valid bash', () => {
  const r = spawnSync('bash', ['-n', KIT], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});

test('--from 9b resumes at the drill (9 < 9b < 10), not past every step', () => {
  const d = tmp('kan44-11125-from-'); const S = path.join(d, 'steps.tsv'); const R = path.join(d, 'run-ids.txt'); const trace = path.join(d, 'trace');
  fs.writeFileSync(S, ''); fs.writeFileSync(R, ''); fs.writeFileSync(trace, '');
  const stubs = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '9b', '10', '11', '12'].map((n) => `s${n}() { echo s${n} >> '${trace}'; }`).join('\n');
  bash(`STEPS='${S}'; RUNS='${R}'; FROM=9b\n${['step', 'step_title', 'first_fail', 'interrupted_before', 'run_steps'].map(fn).join('\n')}\n${stubs}\nrun_steps`);
  assert.deepEqual(fs.readFileSync(trace, 'utf8').trim().split('\n'), ['s9b', 's10', 's11', 's12']);
  fs.rmSync(d, { recursive: true, force: true });
});
