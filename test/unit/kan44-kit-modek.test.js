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
 *   and each agent run is bounded (now --max-retries 1, ruling 11065 3(iii)).
 * Superseded by ruling 11065 item 4 (test/unit/kan44-kit-v2.test.js): the per-run capture directory, the new
 * PROXY_HOSTS_JS interface (capture dir + sandbox run ids, allowed vs denied), step 12 and --max-retries 1; the
 * assertions below that conflicted with it were updated to match, and the old file-list host checks moved there.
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
  // Superseded by ruling 11144 #1: Mode K is chosen explicitly with --mode-k (never inferred from the environment);
  // the key and conflicting credentials are checked by preflight_mode_k (test/unit/kan44-kit-k2-11144.test.js).
  test('MODE_K is chosen with --mode-k only, not from ANTHROPIC_API_KEY being set (its value is never printed)', () => {
    assert.match(SRC, /--mode-k\) MODE_K=1;/);
    assert.doesNotMatch(SRC, /\] && MODE_K=1/);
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
    assert.match(fn('proxy_watch_start'), /follow "\$p" /);   // 11072 #1: follow() runs docker logs -f and records its exit status
    assert.match(fn('follow'), /docker logs -f/);
    assert.match(fn('proxy_watch_start'), /\$LOGS\/proxy\//);
    assert.match(fn('proxy_watch_stop'), /kill/);
    const dr = fn('demo_run');
    assert.ok(dr.indexOf('proxy_watch_start') >= 0 && dr.indexOf('proxy_watch_start') < dr.indexOf('rec "$1"'));
    assert.ok(dr.indexOf('proxy_watch_stop') > dr.indexOf('rec "$1"'));
  });
  // The PROXY_HOSTS_JS fixture checks (host list, other hosts, no evidence) are in kan44-kit-v2.test.js: the
  // interface is now <capture dir> <sandbox run id>..., and a denied request no longer fails (11065 #1 (a)).
  test('steps 7 and 9 record the host check result; a failed check fails the step', () => {
    for (const s of ['s7', 's9']) {
      assert.match(fn(s), /proxy_check/);
    }
    assert.match(fn('proxy_check'), /node -e "\$PROXY_HOSTS_JS"/);
  });
});

describe('(c) invalid-credential drill (step 9b) and bounded runs', () => {
  // Superseded by ruling 11144 #4: the real key is revoked after the final real task and the kit unsets it in its own
  // environment before the drill (after the operator pause), so only the dummy key reaches the drill; never exported.
  test('9b uses a dummy key only for that one command, and runs only in Mode K', () => {
    const s9b = fn('s9b');
    assert.match(s9b, /\[ \$MODE_K -eq 1 \]/);
    assert.match(s9b, /ANTHROPIC_API_KEY=sk-ant-qb31-invalid-drill-0000/);
    assert.doesNotMatch(s9b, /export ANTHROPIC_API_KEY/);
    assert.ok(s9b.indexOf('operator_pause') < s9b.indexOf('unset ANTHROPIC_API_KEY') && s9b.indexOf('unset ANTHROPIC_API_KEY') < s9b.indexOf('09d-invalid-key'), 'unset after the pause, before the drill');
    assert.match(s9b, /VERIFIED/);
    assert.match(s9b, /patch/);
  });
  test('9b runs after step 9 in the main loop', () => {
    assert.match(SRC, /for n in 1 2 3 4 5 6 7 8 9 9b 10 11 12; do/);
  });
  test('every agent run is bounded: --max-retries 1', () => {
    assert.match(fn('demo_run'), /--max-retries 1/);
  });
});

test('kit-only: the candidate is checked out unchanged (no patching of lib/ or qb.js by the kit)', () => {
  assert.doesNotMatch(SRC, /(sed -i|cat >|tee)[^\n]*(\$QBDIR\/(lib|qb\.js))/);
});
