/**
 * KAN-44 senior review 11132 of PR #70 (scripts/qb31-walkthrough.sh only). Fixtures and a registered fake `docker`
 * only: no Docker, no model, no network, no key.
 *   D1  while each proxy exists, capture its image's Config.Volumes and its Mounts (scoped fields only), tied to the
 *       sandbox run id and the container id, plus each volume's references; after the run's cleanup, check each
 *       captured volume and its references against the step 6 baseline. A missing capture or an inspect error marks
 *       the evidence incomplete (the step FAILS); never a raw inspect, never Env or credentials; no prune or rm.
 *   D2  a live walkthrough (resume included) is refused before any live action unless --no-llm-context AND an
 *       explicit valid --agent-model are given; --no-agent rehearsal is unaffected.
 *   D5  the kit is fetched by its own full commit SHA and its SHA-256 is verified before it runs; --ref is the
 *       candidate only. A live walkthrough also refuses unless --kit-sha256 matches the kit file itself.
 *
 * Safety for the red phase: no test runs the whole kit unless preflight_args() exists in it, so an old kit (which
 * would go on to step 1) is never executed.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const KIT = path.join(__dirname, '..', '..', 'scripts', 'qb31-walkthrough.sh');
const SRC = fs.readFileSync(KIT, 'utf8');
const KIT_SHA = crypto.createHash('sha256').update(fs.readFileSync(KIT)).digest('hex');
const has = (name) => SRC.includes(`\n${name}() {`);
const fn = (name) => { const i = SRC.indexOf(`\n${name}() {`); assert.ok(i >= 0, `${name}() defined`); return SRC.slice(i, SRC.indexOf('\n}\n', i) + 3); };
const { registerFake } = require('../helpers/fake-registry');
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const fnD = (name, bin) => fn(name).replace(/\bdocker\b/g, bin);
const bash = (script, env = {}) => spawnSync('bash', ['-c', script], { encoding: 'utf8', env: { ...process.env, ...env }, timeout: 60_000 });

const RID = 'qb-mxj9rf3y-8f4144';
const PI = `${RID}-proxy-inference`, PD = `${RID}-proxy-deps`;
const V1 = 'a'.repeat(64), V2 = 'b'.repeat(64);

// ── D2 + D5: argument preflight ─────────────────────────────────────────────
/** Run the whole kit, only when it has the preflight (never an old kit). Evidence dir must not appear on refusal. */
function kit(args) {
  assert.ok(has('preflight_args'), 'preflight_args() defined (the kit must refuse before any action)');
  const home = tmp('kan44-11132-home-'); const ev = path.join(home, 'ev');
  const r = spawnSync('bash', [KIT, ...args], { encoding: 'utf8', timeout: 20_000,
    env: { ...process.env, HOME: home, QB31_EVIDENCE: ev, ANTHROPIC_API_KEY: '' } });
  const out = { r, evExists: fs.existsSync(ev), work: fs.existsSync(path.join(home, 'qb31')) };
  fs.rmSync(home, { recursive: true, force: true });
  return out;
}
function preflight(vars, kitFile = KIT) {
  const r = bash(`KIT_FILE='${kitFile}'; ${vars}\n${fn('kit_sha256')}\n${fn('preflight_args')}\npreflight_args; echo "rc=$?"`);
  return { r, rc: Number((/rc=(\d+)/.exec(r.stdout) || [])[1]), out: r.stdout + r.stderr };
}
const LIVE_OK = `NO_AGENT=0; NO_LLM_CONTEXT=1; HAVE_MODEL=1; AGENT_MODEL=claude-opus-5-5; KIT_SHA256=${KIT_SHA}`;

describe('11132 D2: a live walkthrough needs --no-llm-context and an explicit valid --agent-model', () => {
  const base = ['--ref', 'a9a221a3d34be482c2f5357c9a027535e120fabf', '--kit-sha256', KIT_SHA];
  for (const [name, args, re] of [
    ['--no-llm-context missing', [...base, '--agent-model', 'claude-opus-5-5'], /--no-llm-context is required/],
    ['--agent-model missing', [...base, '--no-llm-context'], /--agent-model <id> is required/],
    ['--agent-model blank', [...base, '--no-llm-context', '--agent-model', ''], /--agent-model/],
    ['--agent-model malformed', [...base, '--no-llm-context', '--agent-model', 'opus; rm -rf ~'], /not a valid model id/],
    ['--agent-model given with no value (last argument)', [...base, '--no-llm-context', '--agent-model'], /--agent-model/],
    ['a resume (--from 9) without either flag', [...base, '--from', '9'], /is required/],
  ]) {
    test(`refused before any action: ${name}`, () => {
      const { r, evExists, work } = kit(args);
      assert.equal(r.status, 2, r.stdout + r.stderr);
      assert.match(r.stdout + r.stderr, re);
      assert.equal(evExists, false, 'no evidence directory: nothing ran');
      assert.equal(work, false, 'no work directory: nothing ran');
      assert.doesNotMatch(r.stdout, /1\/12|Prerequisites/, 'no step started');
    });
  }
  test('both flags present (and the kit checksum): the preflight passes', () => {
    const p = preflight(LIVE_OK);
    assert.equal(p.rc, 0, p.out);
  });
  test('--no-agent rehearsal needs neither flag nor a kit checksum', () => {
    const p = preflight('NO_AGENT=1; NO_LLM_CONTEXT=0; HAVE_MODEL=0; AGENT_MODEL=; KIT_SHA256=');
    assert.equal(p.rc, 0, p.out);
  });
  test('the preflight runs before the work/evidence directories are created and before run_steps', () => {
    const call = SRC.indexOf('\npreflight_args ');
    assert.ok(call > 0, 'preflight_args is called at top level');
    assert.ok(call < SRC.indexOf('mkdir -p "$WORK"'), 'before any directory is created');
    assert.ok(call < SRC.lastIndexOf('\nrun_steps'), 'before run_steps');
  });
  test('no product default changes: the kit still passes the flags through unchanged', () => {
    assert.match(SRC, /CONTEXT_ARGS="--no-llm-context"/);
    assert.match(SRC, /MODEL_ARGS="--agent-model \$AGENT_MODEL"/);
  });
});

describe('11132 D5: the kit is fetched by its own commit and verified by SHA-256 before it runs', () => {
  test('mismatched --kit-sha256: refused before any action', () => {
    const { r, evExists } = kit(['--ref', 'a9a221a3d34be482c2f5357c9a027535e120fabf', '--no-llm-context', '--agent-model', 'claude-opus-5-5', '--kit-sha256', '0'.repeat(64)]);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stdout + r.stderr, /kit checksum mismatch/);
    assert.equal(evExists, false);
  });
  test('missing --kit-sha256 on a live walkthrough: refused', () => {
    const { r, evExists } = kit(['--ref', 'a9a221a3d34be482c2f5357c9a027535e120fabf', '--no-llm-context', '--agent-model', 'claude-opus-5-5']);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stdout + r.stderr, /--kit-sha256 <sha256> is required/);
    assert.equal(evExists, false);
  });
  test('a malformed --kit-sha256 is refused', () => {
    const p = preflight(LIVE_OK.replace(`KIT_SHA256=${KIT_SHA}`, 'KIT_SHA256=xyz'));
    assert.notEqual(p.rc, 0, p.out);
    assert.match(p.out, /--kit-sha256/);
  });
  test('a modified kit file fails its own check (the checksum is of the file that runs)', () => {
    const d = tmp('kan44-11132-kitcopy-'); const copy = path.join(d, 'qb31.sh');
    fs.writeFileSync(copy, SRC + '\n# tampered\n');
    const p = preflight(LIVE_OK, copy);
    fs.rmSync(d, { recursive: true, force: true });
    assert.notEqual(p.rc, 0, p.out);
    assert.match(p.out, /kit checksum mismatch/);
  });
  test('the usage text fetches by the kit commit and verifies the SHA-256 before running; --ref is the candidate', () => {
    const head = SRC.slice(0, SRC.indexOf('\nset -uo pipefail'));
    assert.match(head, /raw\.githubusercontent\.com\/arshad8049\/quarterback\/\$KIT_COMMIT\/scripts\/qb31-walkthrough\.sh/);
    assert.doesNotMatch(head, /quarterback\/<ref>\/scripts/, 'the kit is never fetched by the candidate ref');
    assert.match(head, /sha256sum -c/);
    assert.match(head, /--ref \$CANDIDATE/);
    assert.match(head, /--kit-sha256 \$KIT_SHA256/);
  });
  test('the documented verification command refuses a mismatch and accepts the right checksum', () => {
    const m = /^#\s+(echo "\$KIT_SHA256  qb31\.sh" \| sha256sum -c -.*)$/m.exec(SRC);
    assert.ok(m, 'a documented `echo "$KIT_SHA256  qb31.sh" | sha256sum -c -` line');
    const hasSha256sum = spawnSync('bash', ['-c', 'command -v sha256sum'], { encoding: 'utf8' }).status === 0;
    if (!hasSha256sum) return;   // macOS dev hosts; CI (Ubuntu) runs it
    const d = tmp('kan44-11132-verify-'); fs.copyFileSync(KIT, path.join(d, 'qb31.sh'));
    const run = (sha) => spawnSync('bash', ['-c', `cd '${d}' && KIT_SHA256=${sha}; ${m[1]}`], { encoding: 'utf8' });
    const good = run(KIT_SHA), bad = run('0'.repeat(64));
    fs.rmSync(d, { recursive: true, force: true });
    assert.equal(good.status, 0, good.stdout + good.stderr);
    assert.notEqual(bad.status, 0);
  });
});

// ── D1: volume and mount capture ────────────────────────────────────────────
/**
 * A registered fake `docker`, argv logged. Behaviour per $FAKE (comma list):
 *   gone      container inspect: No such container (vanished before capture)
 *   daemon    container inspect: daemon unreachable
 *   imgerr    image inspect fails
 *   mnterr    the Mounts inspect fails
 *   refserr   ps --filter volume= fails
 *   vremain   volume inspect: the volume still exists (else: No such volume)
 *   vdaemon   volume inspect: daemon unreachable
 */
function fakeDocker(dir) {
  const bin = path.join(dir, 'bin'); fs.mkdirSync(bin, { recursive: true });
  const file = path.join(bin, 'docker');
  fs.writeFileSync(file, `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$FAKE_LOG"
on() { case ",\${FAKE:-}," in *",$1,"*) return 0 ;; esac; return 1; }
if [ "$1" = inspect ]; then
  case "$3" in
    *Mounts*) on mnterr && { echo "Error response from daemon: boom" >&2; exit 1; }
      printf 'volume\\t${V1}\\t/var/log/squid\\ttrue\\nvolume\\t${V2}\\t/var/spool/squid\\ttrue\\n'; exit 0 ;;
    *Image*) on gone && { echo "Error response from daemon: No such container: $4" >&2; exit 1; }
      on daemon && { echo "Cannot connect to the Docker daemon at unix:///var/run/docker.sock." >&2; exit 1; }
      echo "${'c'.repeat(64)} sha256:${'1'.repeat(64)}"; exit 0 ;;
  esac
fi
if [ "$1" = image ] && [ "$2" = inspect ]; then
  on imgerr && { echo "Error: No such image: $5" >&2; exit 1; }
  echo '{"/var/log/squid":{},"/var/spool/squid":{}}'; exit 0
fi
if [ "$1" = ps ]; then on refserr && { echo "Error response from daemon: x" >&2; exit 1; }; echo "${PI}"; exit 0; fi
if [ "$1" = volume ] && [ "$2" = inspect ]; then
  on vdaemon && { echo "Cannot connect to the Docker daemon" >&2; exit 1; }
  on vremain && { echo "$5"; exit 0; }
  echo "Error response from daemon: get $5: no such volume" >&2; exit 1
fi
exit 0
`, { mode: 0o755 });
  return registerFake(fs.realpathSync(file));
}
function capture(containers, fake = '') {
  const d = tmp('kan44-11132-cap-'); const bin = fakeDocker(d); const px = path.join(d, 'proxy', '07'); fs.mkdirSync(px, { recursive: true });
  const log = path.join(d, 'argv.log'); fs.writeFileSync(log, '');
  const r = bash(`LOGS='${d}'\n${fnD('proxy_mounts', bin)}\n${containers.map((c) => `proxy_mounts ${c} '${px}'`).join('\n')}`, { FAKE: fake, FAKE_LOG: log });
  const read = (f) => { try { return fs.readFileSync(path.join(px, f), 'utf8'); } catch { return ''; } };
  const out = { r, mounts: read('mounts.tsv'), status: read('mounts-status.tsv'), argv: fs.readFileSync(log, 'utf8'), d, px, bin };
  return out;
}

describe('11132 D1: proxy volumes and mounts are captured while each proxy exists', () => {
  test('normal capture: run id, container id, image Config.Volumes, scoped mounts and references', () => {
    const c = capture([PI]);
    try {
      assert.match(c.status, new RegExp(`^${PI}\\tok\\t/var/log/squid,/var/spool/squid$`, 'm'), c.r.stdout + c.r.stderr);   // 11134: + declared destinations
      const rows = c.mounts.trim().split('\n').map((l) => l.split('\t'));
      assert.equal(rows.length, 2, c.mounts);
      for (const row of rows) {
        assert.equal(row[0], RID, 'tied to the sandbox run id');
        assert.equal(row[1], PI, 'container name');
        assert.equal(row[2], 'c'.repeat(64), 'container id');
        assert.equal(row[3], `sha256:${'1'.repeat(64)}`, 'image id');
        assert.equal(row[4], '{"/var/log/squid":{},"/var/spool/squid":{}}', 'image Config.Volumes');
        assert.equal(row[5], 'volume');
        assert.equal(row[9], PI, 'references at capture time');
      }
      assert.deepEqual(rows.map((r) => r[6]).sort(), [V1, V2]);
      assert.deepEqual(rows.map((r) => r[7]).sort(), ['/var/log/squid', '/var/spool/squid']);
    } finally { fs.rmSync(c.d, { recursive: true, force: true }); }
  });
  test('read-only and scoped: every inspect has a format; never Env, Labels, Source or raw JSON of a container', () => {
    const c = capture([PI]);
    try {
      for (const l of c.argv.trim().split('\n')) {
        assert.match(l, /^(inspect -f |image inspect -f |ps -a --filter volume=|volume inspect -f )/, `unexpected command: ${l}`);
        assert.doesNotMatch(l, /Env|Labels|Source|Config\.(?!Volumes)|prune|\brm\b/, l);
      }
      assert.doesNotMatch(fn('proxy_mounts'), /\.Config\.Env|\.Source|json \.Mounts|prune|volume rm|docker rm/);
    } finally { fs.rmSync(c.d, { recursive: true, force: true }); }
  });
  for (const [name, fake, re] of [
    ['a container that vanished before capture', 'gone', /^.*\tfailed: container inspect: .*No such container/m],
    ['a daemon error on the container inspect', 'daemon', /\tfailed: container inspect: Cannot connect/],
    ['an image inspect error', 'imgerr', /\tfailed: image inspect/],
    ['a Mounts inspect error', 'mnterr', /\tfailed: mounts inspect/],
    ['a references listing error', 'refserr', /\tfailed: references of /],
  ]) {
    test(`capture incomplete: ${name}`, () => {
      const c = capture([PI], fake);
      try {
        assert.doesNotMatch(c.status, /\tok$/m);
        assert.match(c.status, re, c.status);
      } finally { fs.rmSync(c.d, { recursive: true, force: true }); }
    });
  }
});

describe('11132 D1: after cleanup, captured volumes and references are checked against the baseline', () => {
  function after(fake, { baseline = '', followers = [PI], statuses = { [PI]: 'ok\t/var/log/squid,/var/spool/squid' } } = {}) {
    const c = capture([PI]);
    fs.writeFileSync(path.join(c.d, 'volumes-before.txt'), baseline);
    fs.writeFileSync(path.join(c.d, 'resources-before.status'), 'ok\n');   // ruling 11134: a clean verdict needs the step 6 baseline
    fs.writeFileSync(path.join(c.px, 'followers.tsv'), followers.map((f) => `${f}\t1\n`).join(''));
    fs.writeFileSync(path.join(c.px, 'mounts-status.tsv'), Object.entries(statuses).map(([k, v]) => `${k}\t${v}\n`).join(''));
    const r = bash(`LOGS='${c.d}'\n${fnD('proxy_volumes_after', c.bin)}\n${fn('volume_check')}\nproxy_volumes_after '${c.px}'\nvolume_check 07; echo "rc=$?"`,
      { FAKE: fake, FAKE_LOG: path.join(c.d, 'argv.log') });
    const res = { r, rc: Number((/rc=(\d+)/.exec(r.stdout) || [])[1]),
      after: fs.readFileSync(path.join(c.px, 'volumes-after.tsv'), 'utf8'),
      report: fs.existsSync(path.join(c.d, '07-volumes.log')) ? fs.readFileSync(path.join(c.d, '07-volumes.log'), 'utf8') : '',
      argv: fs.readFileSync(path.join(c.d, 'argv.log'), 'utf8') };
    fs.rmSync(c.d, { recursive: true, force: true });
    return res;
  }
  test('volumes gone after cleanup: complete, reported gone', () => {
    const a = after('');
    assert.equal(a.rc, 0, a.r.stdout + a.r.stderr + a.report);
    assert.match(a.after, new RegExp(`^${V1}\\tgone$`, 'm'));
    assert.match(a.after, new RegExp(`^${V2}\\tgone$`, 'm'));
    assert.match(a.report, /2 captured volume\(s\): 2 gone, 0 remain/);
  });
  test('volumes that remain are reported with their references and whether they are new since step 6', () => {
    // Ruling 11134 #70.2 overrules "remaining volumes are reported, not failed" for new run-owned volumes: V1 is new
    // (anonymous, this run's) and fails cleanup; V2 is in the baseline and is only reported.
    const a = after('vremain', { baseline: `${V2}\n` });
    assert.equal(a.rc, 2, 'a new run-owned volume left after cleanup fails cleanup (evidence complete)');
    assert.match(a.after, new RegExp(`^${V1}\\tremains \\(references: ${PI}\\); new since step 6$`, 'm'), a.after);
    assert.match(a.after, new RegExp(`^${V2}\\tremains \\(references: ${PI}\\); in the step 6 baseline$`, 'm'), a.after);
    assert.match(a.report, /0 gone, 2 remain/);
  });
  test('an after-cleanup inspect error makes the evidence incomplete', () => {
    const a = after('vdaemon');
    assert.notEqual(a.rc, 0);
    assert.match(a.after, /\tunknown \(volume inspect failed: Cannot connect/);
    assert.match(a.report, /incomplete/);
  });
  test('a proxy followed without a capture makes the evidence incomplete', () => {
    const a = after('', { followers: [PI, PD], statuses: { [PI]: 'ok\t/var/log/squid,/var/spool/squid' } });
    assert.notEqual(a.rc, 0);
    assert.match(a.report, new RegExp(`${PD}: no mounts capture`));
  });
  test('a failed capture makes the evidence incomplete', () => {
    const a = after('', { statuses: { [PI]: 'failed: container inspect: gone' } });
    assert.notEqual(a.rc, 0);
    assert.match(a.report, /failed: container inspect/);
  });
  test('after-cleanup checks are read-only: no prune, no volume or container removal', () => {
    const a = after('vremain');
    assert.doesNotMatch(a.argv, /prune|volume rm|^rm /m);
  });
});

describe('11132 D1: wiring', () => {
  test('the proxy watcher captures each newly seen proxy while it exists', () => {
    assert.match(fn('proxy_watch_start'), /proxy_mounts "\$p" "\$LOGS\/proxy\/\$1"/);
  });
  test('each real run checks its volumes after cleanup, and Mode K steps fail on incomplete volume evidence', () => {
    assert.match(fn('demo_run'), /proxy_watch_stop\n\s*proxy_volumes_after "\$PROXY_DIR"/);
    assert.match(fn('s9b'), /proxy_watch_stop\n\s*proxy_volumes_after "\$PROXY_DIR"/);
    for (const [s, tag] of [['s7', '07'], ['s9', '09c'], ['s9b', '09d']]) assert.match(fn(s), new RegExp(`volume_check ${tag}`), s);
  });
});
