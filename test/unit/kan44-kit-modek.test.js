/**
 * KAN-44 gate 1 (plan 11060, approved 11062): kit-only preparation for the bounded real-auth walkthrough on the
 * accepted candidate 3a44664. The kit (scripts/qb31-walkthrough.sh) is downloaded as ONE file and checks QB out at
 * the candidate, so everything new lives inside the kit; lib/ and qb.js are not touched.
 *   (a) Mode K route: with ANTHROPIC_API_KEY set, step 4 does not run `qb auth login`; it records doctor's agent-auth
 *       row ("set; validity not verified", no API call), and the evidence table names the login route as Mode K;
 *   (b) T-POLICY (Mode K) evidence: while each real run is live, the kit follows every QB proxy container's log into
 *       logs/proxy-<name>.log, then lists every CONNECT host; anything other than api.anthropic.com, or no proxy log at
 *       all, fails that step;
 *   (c) step 9b: an invalid-credential drill (a dummy key, never the real one) must end without VERIFIED and without
 *       an exportable patch; the real key is never altered;
 *   and each agent run is bounded with --max-retries 2.
 * DUMMY values only. No Docker, no model, no network: the host check runs on fixture logs.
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

test('the kit is valid bash', () => {
  const r = spawnSync('bash', ['-n', KIT], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});

describe('(a) Mode K route', () => {
  test('MODE_K is decided from ANTHROPIC_API_KEY being set (its value is never printed)', () => {
    assert.match(SRC, /MODE_K=0; \[ -n "\$\{ANTHROPIC_API_KEY:-\}" \] && MODE_K=1/);
    assert.doesNotMatch(SRC, /echo[^\n]*\$ANTHROPIC_API_KEY|printf[^\n]*\$ANTHROPIC_API_KEY/);
  });
  test('step 4 in Mode K records doctor\'s agent-auth row and does not run qb auth login', () => {
    const s4 = fn('s4');
    const k = s4.slice(s4.indexOf('if [ $MODE_K -eq 1 ]'), s4.indexOf('\n  fi\n', s4.indexOf('if [ $MODE_K -eq 1 ]')));
    assert.ok(k.length > 20, 'a Mode K branch');
    assert.doesNotMatch(k, /auth login/);
    assert.match(k, /rec 04-auth-status .*doctor/);
    assert.match(k, /agent-auth/);
    assert.match(k, /validity not verified/);
  });
  test('the evidence table names the login route actually used', () => {
    assert.match(fn('machine_table'), /Mode K \(`ANTHROPIC_API_KEY`, dedicated workspace\)/);
    assert.match(fn('machine_table'), /`qb auth login` \(subscription\)/);
  });
});

describe('(b) INFERENCE proxy log capture and host check', () => {
  test('a watcher follows every QB proxy container log during each real run, and is stopped after it', () => {
    assert.match(fn('proxy_watch_start'), /docker ps --filter 'name=-proxy-'/);
    assert.match(fn('proxy_watch_start'), /docker logs -f/);
    assert.match(fn('proxy_watch_start'), /\$LOGS\/proxy-/);
    assert.match(fn('proxy_watch_stop'), /kill/);
    const dr = fn('demo_run');
    assert.ok(dr.indexOf('proxy_watch_start') >= 0 && dr.indexOf('proxy_watch_start') < dr.indexOf('rec "$1"'));
    assert.ok(dr.indexOf('proxy_watch_stop') > dr.indexOf('rec "$1"'));
  });
  const hostsJs = () => {
    const m = /PROXY_HOSTS_JS=\$\(cat <<'JS'\n([\s\S]*?)\nJS\n\)/.exec(SRC);
    assert.ok(m, 'PROXY_HOSTS_JS heredoc');
    return m[1];
  };
  const runHosts = (logs) => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kan44-kit-'));
    const files = logs.map((t, i) => { const f = path.join(d, `proxy-r${i}-proxy-inference.log`); fs.writeFileSync(f, t); return f; });
    const r = spawnSync(process.execPath, ['-e', hostsJs(), ...files], { encoding: 'utf8' });
    fs.rmSync(d, { recursive: true, force: true });
    return r;
  };
  const line = (host, st = 'TCP_TUNNEL/200') => `1765400000.123 ${st} CONNECT ${host}:443 1.2.3.4 443`;
  test('only api.anthropic.com → pass, listing the host and its count', () => {
    const r = runHosts([`squid up (pid 7)\n${line('api.anthropic.com')}\n${line('api.anthropic.com')}\n`]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /api\.anthropic\.com\s+2/);
  });
  test('any other host, even a denied one, fails and is named', () => {
    const r = runHosts([`${line('api.anthropic.com')}\n${line('evil.example', 'TCP_DENIED/403')}\n`]);
    assert.equal(r.status, 1);
    assert.match(r.stdout, /evil\.example/);
  });
  test('no CONNECT line at all, or no proxy log, fails (no evidence is not a pass)', () => {
    assert.equal(runHosts(['squid up (pid 7)\n']).status, 1);
    assert.equal(spawnSync(process.execPath, ['-e', hostsJs()], { encoding: 'utf8' }).status, 1);
  });
  test('steps 7 and 9 record the host check result; a failed check fails the step', () => {
    for (const s of ['s7', 's9']) {
      assert.match(fn(s), /proxy_check/);
    }
    assert.match(fn('proxy_check'), /node -e "\$PROXY_HOSTS_JS"/);
  });
});

describe('(c) invalid-credential drill (step 9b) and bounded runs', () => {
  test('9b uses a dummy key only for that one command, and runs only in Mode K', () => {
    const s9b = fn('s9b');
    assert.match(s9b, /\[ \$MODE_K -eq 1 \]/);
    assert.match(s9b, /ANTHROPIC_API_KEY=sk-ant-qb31-invalid-drill-0000/);
    assert.doesNotMatch(s9b, /export ANTHROPIC_API_KEY|unset ANTHROPIC_API_KEY/);
    assert.match(s9b, /VERIFIED/);
    assert.match(s9b, /patch/);
  });
  test('9b runs after step 9 in the main loop', () => {
    assert.match(SRC, /for n in 1 2 3 4 5 6 7 8 9 9b 10 11; do/);
  });
  test('every agent run is bounded: --max-retries 2', () => {
    assert.match(fn('demo_run'), /--max-retries 2/);
  });
});

test('kit-only: the candidate is checked out unchanged (no patching of lib/ or qb.js by the kit)', () => {
  assert.doesNotMatch(SRC, /(sed -i|cat >|tee)[^\n]*(\$QBDIR\/(lib|qb\.js))/);
});
