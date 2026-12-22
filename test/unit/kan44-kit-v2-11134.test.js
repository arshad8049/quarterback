/**
 * KAN-44 senior review 11134 of PR #70 (scripts/qb31-walkthrough.sh only), D1 volume evidence. Fixtures and a
 * registered fake `docker` only: no Docker, no model, no network, no key. Every test runs the kit's own functions.
 *   1  Completeness: every followed proxy needs one valid capture; every destination its image declares in
 *      Config.Volumes needs a valid mount row; volume names, container ids and references are validated; each
 *      distinct captured volume reconciles to exactly one valid after-state row. Missing, malformed, duplicate or
 *      contradictory evidence is incomplete (the step FAILS). Reproductions: a declared /var/log/squid with an empty
 *      successful mounts answer, and a captured volume with an empty volumes-after.tsv (both passed before).
 *   2  Cleanup is judged separately: a confirmed new run-owned anonymous Squid volume (not in the step 6 baseline,
 *      referenced only by this run's containers) still present after cleanup FAILS the live step even with complete
 *      evidence, and stop-on-failure blocks later launches. Baseline volumes are reported, not failed. Unknown
 *      ownership or a missing baseline never supports a clean verdict. Read-only: no rm, no prune.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { registerFake } = require('../helpers/fake-registry');

const KIT = path.join(__dirname, '..', '..', 'scripts', 'qb31-walkthrough.sh');
const SRC = fs.readFileSync(KIT, 'utf8');
const fn = (name) => { const i = SRC.indexOf(`\n${name}() {`); assert.ok(i >= 0, `${name}() defined`); return SRC.slice(i, SRC.indexOf('\n}\n', i) + 3); };
const fnD = (name, bin) => fn(name).replace(/\bdocker\b/g, bin);
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const bash = (script, env = {}) => spawnSync('bash', ['-c', script], { encoding: 'utf8', env: { ...process.env, ...env }, timeout: 60_000 });

const RID = 'qb-mxj9rf3y-8f4144';
const PI = `${RID}-proxy-inference`, PD = `${RID}-proxy-deps`;
const V1 = 'a'.repeat(64), V2 = 'b'.repeat(64);
const CID = 'c'.repeat(64), IMG = `sha256:${'d'.repeat(64)}`;
const VOLS = '{"/var/log/squid":{},"/var/spool/squid":{}}';
const DECL = '/var/log/squid,/var/spool/squid';
const MOUNTS2 = `volume\\t${V1}\\t/var/log/squid\\ttrue\\nvolume\\t${V2}\\t/var/spool/squid\\ttrue\\n`;

/** Fake docker. Answers are set by env (unset = the normal answer; set-but-empty = an empty successful answer):
 *  FAKE_IDS (container inspect "Id Image"), FAKE_VOLS (image Config.Volumes), FAKE_MOUNTS (printf %b rows),
 *  FAKE_REFS (ps --filter volume=), FAKE_VSTATE (volume inspect after cleanup: gone | remain). */
function fakeDocker(dir) {
  const bin = path.join(dir, 'bin'); fs.mkdirSync(bin, { recursive: true });
  const file = path.join(bin, 'docker');
  fs.writeFileSync(file, `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$FAKE_LOG"
D_VOLS='${VOLS}'; D_MOUNTS='${MOUNTS2}'; D_IDS='${CID} ${IMG}'; D_REFS='${PI}\\n'
if [ "$1" = inspect ]; then
  case "$3" in
    *Mounts*) printf '%b' "\${FAKE_MOUNTS-$D_MOUNTS}"; exit 0 ;;
    *Image*) printf '%s\\n' "\${FAKE_IDS-$D_IDS}"; exit 0 ;;
  esac
fi
if [ "$1" = image ] && [ "$2" = inspect ]; then printf '%s\\n' "\${FAKE_VOLS-$D_VOLS}"; exit 0; fi
if [ "$1" = ps ]; then printf '%b' "\${FAKE_REFS-$D_REFS}"; exit 0; fi
if [ "$1" = volume ] && [ "$2" = inspect ]; then
  [ "\${FAKE_VSTATE:-gone}" = remain ] && { echo "$5"; exit 0; }
  echo "Error response from daemon: get $5: no such volume" >&2; exit 1
fi
exit 0
`, { mode: 0o755 });
  return registerFake(fs.realpathSync(file));
}

/** A run directory with a good step 6 baseline unless told otherwise. */
function setup({ baseline = '', baselineStatus = 'ok', followers = [PI] } = {}) {
  const d = tmp('kan44-11134-'); const bin = fakeDocker(d); const px = path.join(d, 'proxy', '07'); fs.mkdirSync(px, { recursive: true });
  const log = path.join(d, 'argv.log'); fs.writeFileSync(log, '');
  if (baseline !== null) fs.writeFileSync(path.join(d, 'volumes-before.txt'), baseline);
  if (baselineStatus !== null) fs.writeFileSync(path.join(d, 'resources-before.status'), `${baselineStatus}\n`);
  fs.writeFileSync(path.join(px, 'followers.tsv'), followers.map((f) => `${f}\t1\n`).join(''));
  return { d, bin, px, log };
}
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };

/** The real pipeline: proxy_mounts while the proxy exists, proxy_volumes_after after cleanup, then volume_check. */
function pipeline(env = {}, opts = {}) {
  const c = setup(opts);
  const r = bash(`LOGS='${c.d}'\n${fnD('proxy_mounts', c.bin)}\n${fnD('proxy_volumes_after', c.bin)}\n${fn('volume_check')}
for p in ${(opts.capture || [PI]).join(' ')}; do proxy_mounts "$p" '${c.px}'; done
proxy_volumes_after '${c.px}'
volume_check 07; echo "rc=$?"`, { FAKE_LOG: c.log, ...env });
  const out = { r, rc: Number((/rc=(\d+)/.exec(r.stdout) || [])[1]), status: read(path.join(c.px, 'mounts-status.tsv')),
    mounts: read(path.join(c.px, 'mounts.tsv')), after: read(path.join(c.px, 'volumes-after.tsv')),
    report: read(path.join(c.d, '07-volumes.log')), argv: read(c.log) };
  fs.rmSync(c.d, { recursive: true, force: true });
  return out;
}

/** volume_check alone over hand-written evidence files (what a broken or tampered capture could leave). */
const row = (o = {}) => [o.rid ?? RID, o.p ?? PI, o.cid ?? CID, o.img ?? IMG, o.vols ?? VOLS, o.type ?? 'volume', o.name ?? V1, o.dst ?? '/var/log/squid', o.rw ?? 'true', o.refs ?? PI].join('\t');
const GOOD_MOUNTS = `${row()}\n${row({ name: V2, dst: '/var/spool/squid' })}\n`;
function check({ mounts = GOOD_MOUNTS, status = `${PI}\tok\t${DECL}\n`, after = `${V1}\tgone\n${V2}\tgone\n`, ...opts } = {}) {
  const c = setup(opts);
  fs.writeFileSync(path.join(c.px, 'mounts.tsv'), mounts);
  fs.writeFileSync(path.join(c.px, 'mounts-status.tsv'), status);
  fs.writeFileSync(path.join(c.px, 'volumes-after.tsv'), after);
  const r = bash(`LOGS='${c.d}'\n${fn('volume_check')}\nvolume_check 07; echo "rc=$?"`);
  const out = { r, rc: Number((/rc=(\d+)/.exec(r.stdout) || [])[1]), report: read(path.join(c.d, '07-volumes.log')) };
  fs.rmSync(c.d, { recursive: true, force: true });
  return out;
}
const incomplete = (o, re) => {
  assert.equal(o.rc, 1, `incomplete is rc 1\n${o.r.stdout}${o.r.stderr}${o.report}`);
  assert.match(o.report.trim().split('\n').pop(), /^RESULT incomplete:/, o.report);
  if (re) assert.match(o.report, re, o.report);
};

describe('11134 #70.1: the two reported false passes', () => {
  test('repro 1: Config.Volumes declares /var/log/squid, the mounts answer is empty but successful → incomplete', () => {
    const o = pipeline({ FAKE_VOLS: '{"/var/log/squid":{}}', FAKE_MOUNTS: '' });
    assert.doesNotMatch(o.status, /\tok/, o.status);
    assert.match(o.status, /failed: declared volume \/var\/log\/squid has no mount/, o.status);
    incomplete(o);
  });
  test('repro 1, checked again by volume_check: a status "ok" declaring /var/log/squid with no mount rows → incomplete', () => {
    incomplete(check({ mounts: '', status: `${PI}\tok\t/var/log/squid\n`, after: '' }), /\/var\/log\/squid: no mount row/);
  });
  test('repro 2: a captured volume row with an empty volumes-after.tsv → incomplete', () => {
    incomplete(check({ mounts: `${row()}\n`, status: `${PI}\tok\t/var/log/squid\n`, after: '' }), new RegExp(`${V1}: no after-state`));
  });
});

describe('11134 #70.1: capture validation in proxy_mounts (each makes the capture failed)', () => {
  for (const [name, env, re] of [
    ['a declared destination missing among other mounts', { FAKE_MOUNTS: `volume\\t${V1}\\t/var/log/squid\\ttrue\\n` }, /declared volume \/var\/spool\/squid has no mount/],
    ['an invalid volume name', { FAKE_MOUNTS: `volume\\t-bad name\\t/var/log/squid\\ttrue\\nvolume\\t${V2}\\t/var/spool/squid\\ttrue\\n` }, /invalid volume name/],
    ['a volume mount with no name', { FAKE_MOUNTS: `volume\\t\\t/var/log/squid\\ttrue\\nvolume\\t${V2}\\t/var/spool/squid\\ttrue\\n` }, /invalid volume name/],
    ['a relative destination', { FAKE_MOUNTS: `volume\\t${V1}\\tvar/log/squid\\ttrue\\nvolume\\t${V2}\\t/var/spool/squid\\ttrue\\n` }, /malformed mount row/],
    ['a bad rw value', { FAKE_MOUNTS: `volume\\t${V1}\\t/var/log/squid\\tmaybe\\nvolume\\t${V2}\\t/var/spool/squid\\ttrue\\n` }, /malformed mount row/],
    ['a duplicate destination', { FAKE_MOUNTS: `${MOUNTS2}volume\\t${V1}\\t/var/log/squid\\ttrue\\n` }, /duplicate mount destination/],
    ['an invalid reference', { FAKE_REFS: 'bad name!\\n' }, /invalid reference/],
    ['references that do not include the proxy itself', { FAKE_REFS: `${PD}\\n` }, /do not list the proxy itself/],
    ['empty references for a mounted volume', { FAKE_REFS: '' }, /do not list the proxy itself/],
    ['malformed Config.Volumes', { FAKE_VOLS: '{"/var/log/squid":' }, /unreadable Config.Volumes/],
    ['a malformed container id', { FAKE_IDS: `c0ffee${PI} ${IMG}` }, /unreadable answer/],
    ['a malformed image id', { FAKE_IDS: `${CID} sha256:1111` }, /unreadable answer/],
  ]) {
    test(name, () => {
      const o = pipeline(env);
      assert.doesNotMatch(o.status, /\tok/, o.status);
      assert.match(o.status, re, o.status);
      incomplete(o);
    });
  }
  test('control: no declared volumes and no mounts is a valid, complete capture', () => {
    const o = pipeline({ FAKE_VOLS: 'null', FAKE_MOUNTS: '' });
    assert.match(o.status, new RegExp(`^${PI}\\tok\\t-$`, 'm'), o.status);
    assert.equal(o.rc, 0, o.report);
  });
  test('control: a normal capture records the declared destinations in its status row', () => {
    const o = pipeline();
    assert.match(o.status, new RegExp(`^${PI}\\tok\\t${DECL}$`, 'm'), o.status);
    assert.equal(o.rc, 0, o.report);
  });
});

describe('11134 #70.1: reconciliation in volume_check (each is incomplete)', () => {
  for (const [name, args, re] of [
    ['a duplicate after-state for one volume', { after: `${V1}\tgone\n${V1}\tgone\n${V2}\tgone\n` }, new RegExp(`${V1}: 2 after-states`)],
    ['contradictory after-states for one volume', { after: `${V1}\tgone\n${V1}\tremains (references: none); new since step 6\n${V2}\tgone\n` }, new RegExp(`${V1}: 2 after-states`)],
    ['an after-state for a volume that was never captured', { after: `${V1}\tgone\n${V2}\tgone\n${'e'.repeat(64)}\tgone\n` }, /after-state for an uncaptured volume/],
    ['a malformed after-state', { after: `${V1}\tvanished\n${V2}\tgone\n` }, /malformed after-state/],
    ['an after-state that contradicts the baseline', { baseline: `${V1}\n`, after: `${V1}\tremains (references: none); new since step 6\n${V2}\tgone\n` }, /contradicts the step 6 baseline/],
    ['a malformed mounts row', { mounts: `${row()}\n${row({ name: V2, dst: '/var/spool/squid' }).split('\t').slice(0, 8).join('\t')}\n` }, /malformed mounts row/],
    ['an invalid volume name in a mounts row', { mounts: `${row()}\n${row({ name: '-x y', dst: '/var/spool/squid' })}\n` }, /malformed mounts row/],
    ['a mounts row whose run id does not match its container', { mounts: `${row()}\n${row({ name: V2, dst: '/var/spool/squid', rid: 'qb-other-000000' })}\n` }, /malformed mounts row/],
    ['a mounts row for a container that was not followed', { mounts: `${GOOD_MOUNTS}${row({ p: PD, name: 'f'.repeat(64), refs: PD })}\n` }, new RegExp(`${PD}: mounts row without an ok capture`)],
    ['two status rows for one proxy', { status: `${PI}\tok\t${DECL}\n${PI}\tfailed: x\n` }, /2 capture status rows/],
    ['a status "ok" row without its declared destinations', { status: `${PI}\tok\n` }, /malformed capture status/],
    ['no proxy followed', { followers: [] }, /no proxy followed/],
    ['a followed proxy with no capture', { followers: [PI, PD] }, new RegExp(`${PD}: no mounts capture`)],
    ['an unknown after-state', { after: `${V1}\tunknown (volume inspect failed: Cannot connect)\n${V2}\tgone\n` }, /unknown/],
  ]) {
    test(name, () => incomplete(check(args), re));
  }
});

describe('11134 #70.2: cleanup success is judged apart from evidence completeness', () => {
  test('new leftover: a new run-owned anonymous Squid volume remains → complete evidence, cleanup FAILED (rc 2)', () => {
    const o = pipeline({ FAKE_VSTATE: 'remain' });
    assert.equal(o.rc, 2, o.report + o.r.stderr);
    assert.match(o.report, /2 remain/);
    const last = o.report.trim().split('\n').pop();
    assert.match(last, /^RESULT complete; cleanup FAILED: 2 new run-owned volume\(s\) remain/, o.report);
    assert.match(last, new RegExp(V1)); assert.match(last, new RegExp(V2));
  });
  test('baseline control: volumes in the step 6 baseline that remain are reported, not failed (rc 0)', () => {
    const o = pipeline({ FAKE_VSTATE: 'remain' }, { baseline: `${V1}\n${V2}\n` });
    assert.equal(o.rc, 0, o.report);
    assert.match(o.report, /2 in the step 6 baseline/);
    assert.match(o.report.trim().split('\n').pop(), /^RESULT complete; cleanup clean$/, o.report);
  });
  test('one new leftover beside a baseline volume: only the new one fails cleanup', () => {
    const o = pipeline({ FAKE_VSTATE: 'remain' }, { baseline: `${V2}\n` });
    assert.equal(o.rc, 2, o.report);
    const last = o.report.trim().split('\n').pop();
    assert.match(last, /cleanup FAILED: 1 new run-owned volume\(s\) remain/); assert.match(last, new RegExp(V1)); assert.doesNotMatch(last, new RegExp(V2));
  });
  test('clean removal: every captured volume gone → complete, cleanup clean (rc 0)', () => {
    const o = pipeline();
    assert.equal(o.rc, 0, o.report);
    assert.match(o.report, /2 captured volume\(s\): 2 gone, 0 remain/);
    assert.match(o.report.trim().split('\n').pop(), /^RESULT complete; cleanup clean$/);
  });
  test('unknown ownership: a new remaining volume also referenced by another run\'s container → incomplete, never clean', () => {
    incomplete(pipeline({ FAKE_VSTATE: 'remain', FAKE_REFS: `${PI}\\nqb-zzzzzzzz-999999-proxy-inference\\n` }), /ownership unknown/);
  });
  test('unknown ownership: a new remaining named (non-anonymous) volume → incomplete', () => {
    const named = `${row({ name: 'squid-logs' })}\n${row({ name: V2, dst: '/var/spool/squid' })}\n`;
    incomplete(check({ mounts: named, after: `squid-logs\tremains (references: none); new since step 6\n${V2}\tgone\n` }), /squid-logs: ownership unknown/);
  });
  test('missing baseline: no clean verdict even when every volume is gone', () => {
    incomplete(pipeline({}, { baseline: null, baselineStatus: null }), /no valid step 6 baseline/);
  });
  test('failed baseline listing: no clean verdict', () => {
    incomplete(pipeline({}, { baselineStatus: 'failed: volume-names' }), /no valid step 6 baseline/);
  });
  test('read-only: no rm, no prune, no volume removal anywhere in the checks', () => {
    const o = pipeline({ FAKE_VSTATE: 'remain' });
    for (const l of o.argv.trim().split('\n')) assert.match(l, /^(inspect -f |image inspect -f |ps -a --filter volume=|volume inspect -f )/, l);
    for (const f of ['proxy_mounts', 'proxy_volumes_after', 'volume_check']) assert.doesNotMatch(fn(f), /prune|volume rm|\brm -|docker rm/, f);
  });
});

describe('11134 #70.2: a new leftover fails the live step and stops later launches', () => {
  test('step 7 FAILS on a leftover with complete evidence; steps 8–11 are STOPPED, only step 12 runs', () => {
    const d = tmp('kan44-11134-s7-'); const S = path.join(d, 'steps.tsv'); const R = path.join(d, 'run-ids.txt');
    const trace = path.join(d, 'trace'); const px = path.join(d, 'proxy', '07');
    fs.writeFileSync(S, ['1', '2', '3', '4', '5', '6'].map((n) => `${n}\tstub\tx\ty\tPASS\t1s\n`).join(''));
    fs.writeFileSync(R, ''); fs.writeFileSync(trace, '');
    fs.writeFileSync(path.join(d, 'volumes-before.txt'), ''); fs.writeFileSync(path.join(d, 'resources-before.status'), 'ok\n');
    const stubs = ['8', '9', '9b', '10', '11', '12'].map((n) => `s${n}() { echo s${n} >> '${trace}'; [ ${n} = 9 ] || [ ${n} = 9b ] && echo LAUNCH${n} >> '${trace}'; step ${n} "stub" "x" "y" PASS 0; }`).join('\n');
    const r = bash(`STEPS='${S}'; RUNS='${R}'; LOGS='${d}'; FROM=7; MODE_K=1; NO_AGENT=0
${['step', 'step_title', 'first_fail', 'interrupted_before', 'run_steps', 'volume_check', 's7'].map(fn).join('\n')}
bold() { :; }
live_guard() { echo "$1: pending" >> "$RUNS"; }
launch_ok() { return 0; }   # ruling 11144 Mode K/window check: tested in kan44-kit-k2-11144
operator_pause() { return 0; }   # 11144 round 2: the usage baseline pause before step 7 (kan44-kit-k2r2-11144)
live_done() { sed "s|^$1: pending\\$|$1: $2|" "$RUNS" > "$RUNS.tmp" && mv "$RUNS.tmp" "$RUNS"; }
demo_run() { mkdir -p '${px}'
  printf '%s\\t1\\n' '${PI}' > '${px}/followers.tsv'
  printf '%s\\tok\\t%s\\n' '${PI}' '${DECL}' > '${px}/mounts-status.tsv'
  printf '%s\\n' '${row()}' '${row({ name: V2, dst: '/var/spool/squid' })}' > '${px}/mounts.tsv'
  printf '%s\\t%s\\n' '${V1}' 'remains (references: none); new since step 6' '${V2}' 'gone' > '${px}/volumes-after.tsv'
  echo run-7; }
outcome_of() { echo VERIFIED; }
proxy_check() { echo "ok" > "$LOGS/$1-proxy-hosts.log"; return 0; }
context_ok() { return 0; }
context_note() { :; }
${stubs}
run_steps`);
    const steps = read(S), tr = read(trace);
    fs.rmSync(d, { recursive: true, force: true });
    assert.match(steps, /^7\t.*cleanup FAILED: 1 new run-owned volume.*\tFAIL\t/m, steps + r.stdout + r.stderr);
    for (const n of ['8', '9', '9b', '10', '11']) assert.match(steps, new RegExp(`^${n}\\t.*not run: stop-on-failure after step 7.*\\tSTOPPED\\t`, 'm'), n);
    assert.doesNotMatch(tr, /LAUNCH/, 'no later live launch');
    assert.match(tr, /s12/, 'the read-only step 12 listing still runs');
  });
});

describe('11134: the kit documents the verdicts', () => {
  test('header: a new run-owned volume left after cleanup fails the step; baseline volumes are reported', () => {
    const head = SRC.slice(0, SRC.indexOf('\npreflight_args() {'));
    assert.match(head, /new run-owned .*volume.* fails/i);
    assert.match(head, /baseline volumes are reported/i);
  });
  test('volume_check documents rc 0 / 1 / 2', () => {
    const i = SRC.indexOf('\nvolume_check() {'); const doc = SRC.slice(Math.max(0, i - 1500), i);
    assert.match(doc, /rc 1/); assert.match(doc, /rc 2/);
  });
});
