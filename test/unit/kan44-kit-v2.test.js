/**
 * KAN-44 senior ruling 11065 item 4: kit fixes for the next bounded attempt (scripts/qb31-walkthrough.sh only).
 *   (a) per-run proxy capture: each live run's proxy logs go to their own directory and are tied to that run's sandbox
 *       run ids (from the run's sandbox.run events); a log not attributable to the run fails the check (F2: step 9 no
 *       longer re-counts step 7);
 *   (b) fail closed: no run id, a missing inference log, a log without squid's start line, a capture that was cut off
 *       (the follower had to be killed), an unparseable record, or no successful tunnel at all → FAIL. Allowed, denied
 *       and other destinations are reported separately; only an allowed tunnel decides T-POLICY (11065 #1 (a)), with
 *       exact host:port matching (api.anthropic.com:443);
 *   (c) the invalid-key drill runs under the proxy watcher and passes only on explicit evidence: outcome not VERIFIED,
 *       outcome_reason agent_auth_failed, one attempt, patch refused, and complete proxy capture. A failed agent
 *       invocation alone does not pass;
 *   (d) a resource listing before deletion, with the volumes created since before the first live run;
 *   (e) --max-retries 1 (11065 3(iii): one attempt, no repair);
 *   (f) no duplicate live execution on resume: a live step that was already started (even if it never finished) is not
 *       run again from the same evidence directory;
 *   plus the kit pins itself (its own sha256 in the evidence) and an optional --agent-model is passed to every run.
 * Fixtures only: no Docker, no model, no network, no key.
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

const T = (st, method, url) => `1797010803.814 ${st} ${method} ${url} 160.79.104.10 443`;
const OK = (h = 'api.anthropic.com:443') => T('TCP_TUNNEL/200', 'CONNECT', h);
const DENY = (h) => `1797010809.190 TCP_DENIED/403 CONNECT ${h} - -`;
const NOISE = '1797010798.942 NONE_NONE/000 - error:transaction-end-before-headers - -';
const UP = '==> /tmp/access.log <==\n    listening port: 127.0.0.1:3128\nsquid up (pid 7)';

function check({ logs, capture, ids }) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kan44-kitv2-'));
  for (const [name, text] of Object.entries(logs)) fs.writeFileSync(path.join(d, `${name}.log`), text);
  fs.writeFileSync(path.join(d, 'capture.tsv'), Object.entries(capture || Object.fromEntries(Object.keys(logs).map((k) => [k, 'complete']))).map(([k, v]) => `${k}\t${v}`).join('\n') + '\n');
  const r = spawnSync(process.execPath, ['-e', hostsJs(), d, ...ids], { encoding: 'utf8' });
  fs.rmSync(d, { recursive: true, force: true });
  return r;
}
const RID = 'qb-mxj9rf3y-8f4144';
const good = () => ({ [`${RID}-proxy-inference`]: [UP, NOISE, OK(), OK(), DENY('registry.npmjs.org:443'), OK()].join('\n') + '\n',
  [`${RID}-proxy-deps`]: [UP, NOISE].join('\n') + '\n' });

describe('(a)(b) per-run, fail-closed proxy check', () => {
  test('gate 1 shape: 3 allowed api.anthropic.com tunnels and 1 denied npm request → PASS, reported separately', () => {
    const r = check({ logs: good(), ids: [RID] });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /inference allowed api\.anthropic\.com:443 3/);
    assert.match(r.stdout, /inference denied registry\.npmjs\.org:443 1/);
    assert.match(r.stdout, /RESULT PASS/);
  });
  const fails = {
    'an allowed tunnel to another host': () => ({ logs: { ...good(), [`${RID}-proxy-inference`]: `${UP}\n${OK()}\n${OK('evil.example:443')}\n` }, ids: [RID] }),
    'a look-alike host (exact match only)': () => ({ logs: { ...good(), [`${RID}-proxy-inference`]: `${UP}\n${OK('api.anthropic.com.evil.example:443')}\n` }, ids: [RID] }),
    'api.anthropic.com on another port': () => ({ logs: { ...good(), [`${RID}-proxy-inference`]: `${UP}\n${OK('api.anthropic.com:8443')}\n` }, ids: [RID] }),
    'no run id to attribute the logs to': () => ({ logs: good(), ids: [] }),
    'the run\'s inference log is missing': () => ({ logs: { [`${RID}-proxy-deps`]: `${UP}\n` }, ids: [RID] }),
    'a log without squid\'s start line (capture began late)': () => ({ logs: { ...good(), [`${RID}-proxy-inference`]: `${OK()}\n` }, ids: [RID] }),
    'a capture cut off (follower killed)': () => ({ logs: good(), capture: { [`${RID}-proxy-inference`]: 'truncated', [`${RID}-proxy-deps`]: 'complete' }, ids: [RID] }),
    'a log from another run in this run\'s directory': () => ({ logs: { ...good(), 'qb-other-1-proxy-inference': `${UP}\n${OK()}\n` }, ids: [RID] }),
    'an unparseable access record': () => ({ logs: { ...good(), [`${RID}-proxy-inference`]: `${UP}\n${OK()}\n1797010803.814 garbage\n` }, ids: [RID] }),
    'only denied requests (no successful tunnel)': () => ({ logs: { ...good(), [`${RID}-proxy-inference`]: `${UP}\n${DENY('api.anthropic.com:443')}\n` }, ids: [RID] }),
    'a capture.tsv that does not list a log': () => ({ logs: good(), capture: { [`${RID}-proxy-inference`]: 'complete' }, ids: [RID] }),
  };
  for (const [name, mk] of Object.entries(fails)) {
    test(`FAIL: ${name}`, () => {
      const r = check(mk());
      assert.equal(r.status, 1, r.stdout + r.stderr);
      assert.match(r.stdout, /RESULT FAIL/);
    });
  }
  test('each live run captures into its own directory and is checked against its own sandbox run ids (F2)', () => {
    assert.match(fn('proxy_watch_start'), /\$LOGS\/proxy\/\$1/);
    assert.match(fn('proxy_check'), /node -e "\$PROXY_HOSTS_JS" "\$LOGS\/proxy\/\$1" \$\(sandbox_ids "\$2"\)/);
    assert.match(fn('sandbox_ids'), /sandbox\.run/);
    assert.match(fn('proxy_watch_stop'), /capture\.tsv/);
    assert.match(fn('proxy_watch_stop'), /truncated/);
  });
});

describe('(c) the drill passes only on explicit authentication evidence', () => {
  const verdict = (...a) => spawnSync('bash', ['-c', `${fn('drill_verdict')}\ndrill_verdict "$@"`, 'x', ...a.map(String)], { encoding: 'utf8' }).stdout.trim();
  test('ERROR + agent_auth_failed + 1 attempt + patch refused + proxy capture ok → PASS', () => {
    assert.equal(verdict('ERROR', 'agent_auth_failed', 1, 1, 0), 'PASS');
  });
  test('a failed invocation alone does not pass', () => {
    assert.equal(verdict('ERROR', 'null', 1, 1, 0), 'FAIL', 'gate 1 shape: outcome_reason null');
    assert.equal(verdict('ERROR', 'agent_auth_failed', 2, 1, 0), 'FAIL', 'retried');
    assert.equal(verdict('ERROR', 'agent_auth_failed', 1, 0, 0), 'FAIL', 'a patch was exported');
    assert.equal(verdict('ERROR', 'agent_auth_failed', 1, 1, 1), 'FAIL', 'no complete proxy capture');
    assert.equal(verdict('VERIFIED', 'agent_auth_failed', 1, 1, 0), 'FAIL');
  });
  test('9b runs under the proxy watcher and uses that verdict', () => {
    const s = fn('s9b');
    assert.match(s, /live_guard/);
    assert.match(s, /proxy_watch_start 09d/);
    assert.match(s, /drill_verdict/);
    assert.match(s, /run_field "\$id" outcome_reason/);
  });
});

describe('(d) resource listing before deletion', () => {
  test('a snapshot is taken before the first live run, and step 12 lists resources and the volumes created since', () => {
    assert.match(fn('s6'), /resources_snapshot before/);
    const s = fn('s12');
    assert.match(s, /resources_snapshot after/);
    assert.match(s, /comm -13/);
    assert.match(SRC, /for n in 1 2 3 4 5 6 7 8 9 9b 10 11 12; do/);
    for (const c of ['docker ps -a', 'docker volume ls', 'docker network ls', 'docker images --digests']) assert.ok(fn('resources_snapshot').includes(c), c);
  });
});

describe('(e)(f) bounded and not repeated', () => {
  test('every agent run is --max-retries 1', () => {
    assert.doesNotMatch(SRC, /--max-retries 2/);
    assert.match(fn('demo_run'), /--max-retries 1/);
    assert.match(fn('s9b'), /--max-retries 1/);
  });
  const guard = (runs, key) => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kan44-guard-')); const f = path.join(d, 'run-ids.txt'); fs.writeFileSync(f, runs);
    const r = spawnSync('bash', ['-c', `RUNS='${f}'\n${fn('live_guard')}\nlive_guard "$1"; echo "rc=$?"`, 'x', key], { encoding: 'utf8' });
    const after = fs.readFileSync(f, 'utf8'); fs.rmSync(d, { recursive: true, force: true });
    return { out: r.stdout, after };
  };
  test('a fresh step is allowed and marked pending BEFORE it starts', () => {
    const { out, after } = guard('', 'demo');
    assert.match(out, /rc=0/);
    assert.match(after, /^demo: pending$/m);
  });
  test('a step already run, or started and never finished, is refused', () => {
    assert.match(guard('demo: 1d0e3fad-0187-4f6e-9e72-9b318069df1a\n', 'demo').out, /rc=1/);
    assert.match(guard('demo: pending\n', 'demo').out, /rc=1/);
    assert.match(guard('demo: 1d0e3fad\n', 'invalid-key drill').out, /rc=0/, 'other steps are unaffected');
  });
  test('s7, s9 and s9b check the guard before any live run', () => {
    for (const [s, k] of [['s7', 'demo'], ['s9', 'rerun after recovery'], ['s9b', 'invalid-key drill']]) {
      const f = fn(s);
      assert.ok(f.includes(`live_guard "${k}"`), `${s} guards "${k}"`);
      const run = f.search(/demo_run|qb\.js' 'Add a clamp/);
      assert.ok(f.indexOf('live_guard') < run, `${s}: guard before the run`);
    }
  });
});

describe('pins and options', () => {
  test('the evidence records the kit\'s own sha256 and the requested model', () => {
    assert.match(fn('machine_table'), /Kit \(`qb31-walkthrough\.sh`\) sha256/);
    assert.match(fn('machine_table'), /Requested Claude model/);
  });
  test('--agent-model is validated and passed to every agent run', () => {
    assert.match(SRC, /--agent-model\) AGENT_MODEL=/);
    assert.match(SRC, /\^\[A-Za-z0-9\]\[A-Za-z0-9\._-\]\{0,99\}\$/);
    assert.match(fn('demo_run'), /\$MODEL_ARGS/);
    assert.match(fn('s9b'), /\$MODEL_ARGS/);
  });
  test('the kit is valid bash', () => {
    const r = spawnSync('bash', ['-n', KIT], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  });
});
