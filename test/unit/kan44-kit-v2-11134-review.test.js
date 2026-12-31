/**
 * KAN-44 11134 #70, pre-review self-check of b3f3549 (an adversarial review found the gaps below; each was reproduced
 * with a registered fake `docker`). Every test runs the kit's own functions under the kit's real shell options
 * (`set -uo pipefail`). No Docker, no model, no network, no key.
 *   1  volume_check: the declared destinations come from the mounts rows' Config.Volumes as well as the status row and
 *      must agree; one proxy's rows must agree on container id, image id and Config.Volumes. Otherwise incomplete.
 *   2  proxy_volumes_after: "gone" only on Docker's exact not-found answer for that volume; anything else is unknown.
 *   3  proxy_mounts / volume_check: mount types volume, bind and tmpfs only; any other type fails the capture.
 *   4  An after-state saying "no step 6 baseline" while a valid baseline exists, or listing a reference from another
 *      run, is contradictory or ownership unknown (rc 1), never a cleanup verdict.
 *   5  A baseline volume gone after the run is reported as a note ("baseline volume removed during run"), not failed.
 *   6  --with-checkpoint launches nothing after a FAIL, a STOPPED step or an interrupted live step.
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
const bash = (script, env = {}) => spawnSync('bash', ['-c', `set -uo pipefail\n${script}`], { encoding: 'utf8', env: { ...process.env, ...env }, timeout: 60_000 });
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
const key = (s) => s.replace(/[^A-Za-z0-9]/g, '_');

const RID = 'qb-mxj9rf3y-8f4144';
const PI = `${RID}-proxy-inference`;
const OTHER = 'qb-zzzzzzzz-999999-proxy-inference';
const V1 = 'a'.repeat(64), V2 = 'b'.repeat(64);
const CID = 'c'.repeat(64), IMG = `sha256:${'d'.repeat(64)}`;
const VOLS = '{"/var/log/squid":{},"/var/spool/squid":{}}';
const DECL = '/var/log/squid,/var/spool/squid';
const BASE_ENV = { FAKE_IDS: `${CID} ${IMG}\n`, FAKE_VOLS: `${VOLS}\n`, FAKE_MOUNTS: `volume\t${V1}\t/var/log/squid\ttrue\nvolume\t${V2}\t/var/spool/squid\ttrue\n`, FAKE_REFS: `${PI}\n` };

/** Fake docker; answers by env, optionally per last argument (FAKE_<KIND>_<key>). FAKE_VSTATE: remain | gone | <exact error text>. */
function fakeDocker(dir) {
  const f = path.join(dir, 'docker');
  fs.writeFileSync(f, `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$FAKE_LOG"
last="\${@: -1}"; key=$(printf '%s' "$last" | tr -c 'A-Za-z0-9' '_')
get() { local v="FAKE_$1_$key"; if [ -n "\${!v+x}" ]; then printf '%b' "\${!v}"; else local w="FAKE_$1"; printf '%b' "\${!w-}"; fi; }
case "$1 $2" in
  "inspect -f") case "$3" in *Mounts*) get MOUNTS ;; *Image*) get IDS ;; esac; exit 0 ;;
  "image inspect") get VOLS; exit 0 ;;
  "ps -a") get REFS; exit 0 ;;
  "volume inspect") w="FAKE_VSTATE_$key"; s=\${!w:-\${FAKE_VSTATE:-gone}}
     case "$s" in remain) echo "$last"; exit 0 ;; gone) echo "Error response from daemon: get $last: no such volume" >&2; exit 1 ;; *) printf '%s\\n' "$s" >&2; exit 1 ;; esac ;;
esac
exit 0
`, { mode: 0o755 });
  return registerFake(fs.realpathSync(f));
}
function setup({ baseline = '', followers = [PI] } = {}) {
  const d = tmp('kan44-11134r-'); const px = path.join(d, 'proxy', '07'); fs.mkdirSync(px, { recursive: true });
  const log = path.join(d, 'argv.log'); fs.writeFileSync(log, '');
  if (baseline !== null) fs.writeFileSync(path.join(d, 'volumes-before.txt'), baseline);
  fs.writeFileSync(path.join(d, 'resources-before.status'), 'ok\n');
  fs.writeFileSync(path.join(px, 'followers.tsv'), followers.map((f) => `${f}\t1\n`).join(''));
  return { d, px, log };
}
function pipeline(env = {}, opts = {}) {
  const c = setup(opts); const bin = fakeDocker(c.d);
  const r = bash(`LOGS='${c.d}'\n${fnD('proxy_mounts', bin)}\n${fnD('proxy_volumes_after', bin)}\n${fn('volume_check')}
proxy_mounts '${PI}' '${c.px}'
proxy_volumes_after '${c.px}'
volume_check 07; echo "rc=$?"`, { FAKE_LOG: c.log, ...BASE_ENV, ...env });
  const o = { r, rc: Number((/rc=(\d+)/.exec(r.stdout) || [])[1]), status: read(path.join(c.px, 'mounts-status.tsv')),
    after: read(path.join(c.px, 'volumes-after.tsv')), report: read(path.join(c.d, '07-volumes.log')) };
  fs.rmSync(c.d, { recursive: true, force: true });
  return o;
}
const row = (o = {}) => [o.rid ?? RID, o.p ?? PI, o.cid ?? CID, o.img ?? IMG, o.vols ?? VOLS, o.type ?? 'volume', o.name ?? V1, o.dst ?? '/var/log/squid', o.rw ?? 'true', o.refs ?? PI].join('\t');
const GOOD = `${row()}\n${row({ name: V2, dst: '/var/spool/squid' })}\n`;
function check({ mounts = GOOD, status = `${PI}\tok\t${DECL}\n`, after = `${V1}\tgone\n${V2}\tgone\n`, ...opts } = {}) {
  const c = setup(opts);
  fs.writeFileSync(path.join(c.px, 'mounts.tsv'), mounts);
  fs.writeFileSync(path.join(c.px, 'mounts-status.tsv'), status);
  fs.writeFileSync(path.join(c.px, 'volumes-after.tsv'), after);
  const r = bash(`LOGS='${c.d}'\n${fn('volume_check')}\nvolume_check 07; echo "rc=$?"`);
  const o = { r, rc: Number((/rc=(\d+)/.exec(r.stdout) || [])[1]), report: read(path.join(c.d, '07-volumes.log')) };
  fs.rmSync(c.d, { recursive: true, force: true });
  return o;
}
const last = (o) => o.report.trim().split('\n').pop();
const incomplete = (o, re) => {
  assert.equal(o.rc, 1, `incomplete is rc 1\n${o.r.stdout}${o.r.stderr}${o.report}`);
  assert.match(last(o), /^RESULT incomplete:/, o.report);
  if (re) assert.match(o.report, re, o.report);
};

describe('review 1: declared destinations and per-proxy identity must agree across status and mounts rows', () => {
  test('status "-" but the rows\' Config.Volumes declares two destinations (one row present) → incomplete', () => {
    incomplete(check({ mounts: `${row()}\n`, status: `${PI}\tok\t-\n`, after: `${V1}\tgone\n` }), /declared destinations/);
  });
  test('status declares only /var/log/squid but the rows\' Config.Volumes declares two → incomplete', () => {
    incomplete(check({ mounts: `${row()}\n`, status: `${PI}\tok\t/var/log/squid\n`, after: `${V1}\tgone\n` }), /declared destinations/);
  });
  test('two rows of one proxy disagree on container id, image id and Config.Volumes → incomplete', () => {
    const m = `${row()}\n${row({ name: V2, dst: '/var/spool/squid', cid: 'f'.repeat(64), img: `sha256:${'e'.repeat(64)}`, vols: 'null' })}\n`;
    incomplete(check({ mounts: m }), /inconsistent/);
  });
  test('a mounts row with unreadable Config.Volumes → incomplete', () => {
    incomplete(check({ mounts: `${row({ vols: '{"/var/log/squid":' })}\n${row({ name: V2, dst: '/var/spool/squid' })}\n` }), /malformed mounts row/);
  });
  test('control: status and rows agree (declared set in another order) → clean', () => {
    const o = check({ status: `${PI}\tok\t/var/spool/squid,/var/log/squid\n` });
    assert.equal(o.rc, 0, o.report);
  });
  test('control: Config.Volumes null, status "-", an anonymous volume row → clean when gone', () => {
    const o = check({ mounts: `${row({ vols: 'null' })}\n`, status: `${PI}\tok\t-\n`, after: `${V1}\tgone\n` });
    assert.equal(o.rc, 0, o.report);
  });
});

describe('review 2: "gone" only on Docker\'s exact not-found answer for that volume', () => {
  test('an unrelated error that mentions "no such volume" → unknown, incomplete', () => {
    const o = pipeline({ FAKE_VSTATE: 'Error response from daemon: plugin "local" error: no such volume driver state; retry later' });
    assert.doesNotMatch(o.after, /\tgone$/m, o.after);
    incomplete(o, /unknown/);
  });
  test('a not-found answer naming a different volume → unknown, incomplete', () => {
    const o = pipeline({ FAKE_VSTATE: `Error response from daemon: get ${'9'.repeat(64)}: no such volume` });
    incomplete(o, /unknown/);
  });
  test('control: "Error response from daemon: get <name>: no such volume" → gone', () => {
    const o = pipeline();
    assert.equal(o.rc, 0, o.report + o.after);
    assert.match(o.after, new RegExp(`^${V1}\\tgone$`, 'm'));
  });
  test('control: "Error: No such volume: <name>" → gone', () => {
    const o = pipeline({ [`FAKE_VSTATE_${key(V1)}`]: `Error: No such volume: ${V1}`, [`FAKE_VSTATE_${key(V2)}`]: `Error: No such volume: ${V2}` });
    assert.equal(o.rc, 0, o.report + o.after);
  });
});

describe('review 3: mount types volume, bind and tmpfs only', () => {
  test('proxy_mounts: a declared destination covered by an unknown mount type → capture failed', () => {
    const o = pipeline({ FAKE_MOUNTS: `zzz\t${V1}\t/var/log/squid\ttrue\nvolume\t${V2}\t/var/spool/squid\ttrue\n` });
    assert.doesNotMatch(o.status, /\tok/, o.status);
    assert.match(o.status, /mount type/, o.status);
    incomplete(o);
  });
  test('volume_check: a hand-written row with an unknown mount type → incomplete', () => {
    incomplete(check({ mounts: `${row({ type: 'zzz' })}\n${row({ name: V2, dst: '/var/spool/squid' })}\n`, after: `${V2}\tgone\n` }), /malformed mounts row/);
  });
  test('control: bind and tmpfs may cover a declared destination (no anonymous volume is created)', () => {
    const o = pipeline({ FAKE_MOUNTS: `bind\t\t/var/log/squid\ttrue\ntmpfs\t\t/var/spool/squid\ttrue\n` });
    assert.match(o.status, /\tok\t/, o.status);
    assert.equal(o.rc, 0, o.report);
  });
});

describe('review 4: contradictory after-states are incomplete, never a cleanup verdict', () => {
  test('"no step 6 baseline" while a valid baseline exists → incomplete (was rc 2)', () => {
    incomplete(check({ after: `${V1}\tremains (references: none); no step 6 baseline\n${V2}\tgone\n` }), /baseline/);
  });
  test('a remaining new volume whose after-state lists another run\'s container → ownership unknown (was rc 2)', () => {
    incomplete(check({ after: `${V1}\tremains (references: ${OTHER}); new since step 6\n${V2}\tgone\n` }), /ownership unknown/);
  });
  test('an after-state with an invalid reference → incomplete', () => {
    incomplete(check({ after: `${V1}\tremains (references: bad name!); new since step 6\n${V2}\tgone\n` }), /malformed after-state/);
  });
  test('control: a remaining new volume referenced only by this run → cleanup FAILED (rc 2)', () => {
    const o = check({ after: `${V1}\tremains (references: ${PI}); new since step 6\n${V2}\tgone\n` });
    assert.equal(o.rc, 2, o.report);
    assert.match(last(o), /cleanup FAILED: 1 new run-owned/);
  });
});

describe('review 5: a baseline volume removed during the run is reported, not failed', () => {
  test('baseline volume gone after cleanup → rc 0 with a "baseline volume removed during run" note', () => {
    const o = check({ baseline: `${V1}\n` });
    assert.equal(o.rc, 0, o.report);
    assert.match(o.report, new RegExp(`${V1}: baseline volume removed during run`), o.report);
    assert.match(last(o), /^RESULT complete; cleanup clean$/);
  });
  test('control: no note when no baseline volume was captured', () => {
    assert.doesNotMatch(check().report, /baseline volume removed/);
  });
});

describe('review 6: --with-checkpoint launches nothing after a failure', () => {
  function runCheckpoint(rows, runs = '') {
    const d = tmp('kan44-11134r-cp-'); const S = path.join(d, 'steps.tsv'), R = path.join(d, 'run-ids.txt'), T = path.join(d, 'trace');
    fs.writeFileSync(S, rows.map(([n, res]) => `${n}\tstub\tx\ty\t${res}\t1s\n`).join('')); fs.writeFileSync(R, runs); fs.writeFileSync(T, '');
    const r = bash(`STEPS='${S}'; RUNS='${R}'; LOGS='${d}'; WORK='${d}'; REPO_URL=x; CHECKPOINT_REF=0123456789abcdef
${['step', 'step_title', 'interrupted_before', 'checkpoint'].map(fn).join('\n')}
bold() { :; }
git() { echo "git $*" >> '${T}'; }
rec() { echo "rec $1" >> '${T}'; : > "$LOGS/$1.log"; }
checkpoint; echo "rc=$?"`);
    const o = { r, trace: read(T), out: r.stdout, skipped: read(path.join(d, 'cp-skipped.log')) };
    fs.rmSync(d, { recursive: true, force: true });
    return o;
  }
  const ALL = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '9b', '10', '11', '12'];
  test('a FAIL row → checkpoint not run, the reason recorded', () => {
    const o = runCheckpoint(ALL.map((n) => [n, n === '7' ? 'FAIL' : 'PASS']));
    assert.doesNotMatch(o.trace, /rec |git /, o.trace);
    assert.match(o.skipped + o.out, /not run: stop-on-failure.*step 7/, o.out);
  });
  test('a STOPPED row → checkpoint not run', () => {
    const o = runCheckpoint(ALL.map((n) => [n, n === '10' ? 'STOPPED' : 'PASS']));
    assert.doesNotMatch(o.trace, /rec |git /, o.trace);
    assert.match(o.skipped + o.out, /not run: stop-on-failure/);
  });
  test('an interrupted live step (pending run id) → checkpoint not run', () => {
    const o = runCheckpoint(ALL.filter((n) => n !== '9').map((n) => [n, 'PASS']), 'demo: run-7\nrerun after recovery: pending\n');
    assert.doesNotMatch(o.trace, /rec |git /, o.trace);
    assert.match(o.skipped + o.out, /not run: stop-on-failure/);
  });
  test('control: every step PASS → the checkpoint runs', () => {
    const o = runCheckpoint(ALL.map((n) => [n, 'PASS']), 'demo: run-7\nrerun after recovery: run-9\ninvalid-key drill: run-9b\n');
    assert.match(o.trace, /rec cp-unit/, o.out + o.r.stderr);
    assert.match(o.trace, /rec cp-integration/);
  });
});
