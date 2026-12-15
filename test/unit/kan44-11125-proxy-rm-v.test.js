/**
 * KAN-44 11125 — QB-owned egress proxy containers are removed with `rm -f -v`, so the anonymous volumes their image
 * declares (ubuntu/squid: VOLUME /var/log/squid /var/spool/squid) go with them. Scope: proxies only. Agent, tools,
 * keeper and credential-check removals keep `rm -f` without -v; no prune, no new volume removal.
 *
 * Fake CLI only (registered stand-in, argv logged to a file). This proves the commands QB constructs, not what the
 * daemon does with them; the 12-volume explanation stays provisional until the read-only capture runs.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const FAKE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-11125-'));
const FAKE = path.join(FAKE_DIR, 'fake-cli');
// Answers: `logs` → "squid up"; `ps` → ids from proxies (when filtered by qb.role=proxy) or containers;
// `rm` → fails when rm-fails exists, else drops the named ids from both lists. Everything else succeeds, silently.
fs.writeFileSync(FAKE, `#!/bin/sh
D="$(dirname "$0")"
printf '%s\\n' "$*" >> "$D/argv.log"
case "$1" in
  logs) echo "squid up" ;;
  ps) case "$*" in
        *--format*) # KAN-44 11127: one listing of id + role
          while read -r c; do [ -n "$c" ] || continue
            if grep -qx "$c" "$D/proxies" 2>/dev/null; then echo "$c proxy"; else echo "$c"; fi
          done < "$D/containers" ;;
        *qb.role=proxy*) cat "$D/proxies" 2>/dev/null ;;
        *) cat "$D/containers" 2>/dev/null ;;
      esac ;;
  rm)
    if [ -f "$D/rm-fails" ]; then echo "rm failed" >&2; exit 1; fi
    shift
    for a in "$@"; do
      case "$a" in -*) ;; *)
        for f in containers proxies; do
          if [ -f "$D/$f" ]; then grep -vx "$a" "$D/$f" > "$D/$f.t"; mv "$D/$f.t" "$D/$f"; fi
        done ;;
      esac
    done ;;
esac
exit 0
`, { mode: 0o755 });
process.env.QB_DOCKER_BIN = require('../helpers/fake-registry').registerFake(FAKE);
process.env.QB_SANDBOX_PROXY_IMAGE = 'qb-sandbox-proxy:test';
process.on('exit', () => fs.rmSync(FAKE_DIR, { recursive: true, force: true }));

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const D = require('../../lib/sandbox/docker');
const { startEgress } = require('../../lib/sandbox/egress');
const { reap } = require('../../lib/sandbox/reaper');
const P = require('../../lib/sandbox/protocol');

const RUN = 'qbu-11125-run';
const AGENT = `${RUN}-agent`, KEEPER = `${RUN}-keeper`, PI = `${RUN}-proxy-inference`, PD = `${RUN}-proxy-deps`;

function reset({ containers = [], proxies = [], rmFails = false } = {}) {
  for (const f of ['argv.log', 'containers', 'proxies', 'rm-fails']) fs.rmSync(path.join(FAKE_DIR, f), { force: true });
  fs.writeFileSync(path.join(FAKE_DIR, 'containers'), containers.map((c) => `${c}\n`).join(''));
  fs.writeFileSync(path.join(FAKE_DIR, 'proxies'), proxies.map((c) => `${c}\n`).join(''));
  if (rmFails) fs.writeFileSync(path.join(FAKE_DIR, 'rm-fails'), '');
}
const argv = () => { try { return fs.readFileSync(path.join(FAKE_DIR, 'argv.log'), 'utf8').split('\n').filter(Boolean); } catch { return []; } };
const rms = () => argv().filter((l) => l.startsWith('rm '));

/** Named volumes must survive: no prune anywhere, and no volume removal that names auth, workspace or evidence. */
function assertNamedVolumesSafe(lines) {
  for (const l of lines) {
    assert.doesNotMatch(l, /\bprune\b/, `no prune: ${l}`);
    if (/^volume rm\b/.test(l)) assert.doesNotMatch(l, /qb-claude-auth|workspace|evidence/, `named volume removed: ${l}`);
  }
}

beforeEach(() => reset());

test('normal egress stop: the proxy is removed with rm -f -v, naming only that proxy', async () => {
  reset();
  const eg = await startEgress(RUN, 'INFERENCE');
  await eg.stop();
  assert.deepEqual(rms(), [`rm -f -v ${PI}`]);
  // the proxy mounts only its own run-scoped socket volume (named), never auth/workspace/evidence volumes
  // (the squid config argument spans lines in the log, so read the whole log text)
  const log = fs.readFileSync(path.join(FAKE_DIR, 'argv.log'), 'utf8');
  assert.ok(log.includes(`run -d --name ${PI}`), 'proxy started');
  assert.deepEqual([...log.matchAll(/ -v (\S+)/g)].map((m) => m[1]).filter((x) => x !== PI), [`${RUN}-sock-inference:/sock`]);
  assertNamedVolumesSafe(argv());
  assert.deepEqual(argv().filter((l) => l.startsWith('volume rm')), [`volume rm -f ${RUN}-sock-inference`], 'volume removal unchanged');
});

test('interrupted stage: stop() in the finally after an aborted agent still uses -v', async () => {
  reset();
  const eg = await startEgress(RUN, 'DEPS');
  await assert.rejects(async () => { try { throw Object.assign(new Error('aborted'), { name: 'AbortError' }); } finally { await eg.stop(); } });
  assert.deepEqual(rms(), [`rm -f -v ${PD}`]);
});

test('removeRun: QB proxies of this run get rm -f -v; agent/keeper keep rm -f without -v', async () => {
  reset({ containers: [AGENT, KEEPER, PI, PD], proxies: [PI, PD] });
  const left = await D.removeRun(RUN);
  const lines = argv();
  // KAN-44 11127: one listing of this run's containers with their qb.role (was a separate qb.role=proxy filter).
  const proxyList = lines.find((l) => l.startsWith('ps ') && l.includes('--format') && l.includes('qb.role'));
  assert.ok(proxyList, 'containers are classified by role in one listing');
  assert.match(proxyList, new RegExp(`label=qb\\.run=${RUN}\\b`), 'ownership: filtered by this run');
  const r = rms();
  assert.deepEqual(r, [`rm -f -v ${PI} ${PD}`, `rm -f ${AGENT} ${KEEPER}`]);
  assert.equal(left.containers, 0);
  assertNamedVolumesSafe(lines);
});

test('removeRun with no proxies: no -v removal at all', async () => {
  reset({ containers: [AGENT], proxies: [] });
  await D.removeRun(RUN);
  assert.deepEqual(rms(), [`rm -f ${AGENT}`]);
});

test('failed cleanup: rm exits nonzero → reported as leftovers, no fallback prune or volume deletion', async () => {
  reset({ containers: [AGENT, PI], proxies: [PI], rmFails: true });
  const left = await D.removeRun(RUN);
  assert.equal(left.containers, 2, 'leftovers reported, not hidden');
  assert.equal(D.removed(left), false);
  const r = rms();
  assert.equal(r[0], `rm -f -v ${PI}`);
  assert.ok(r.every((l) => !/\bprune\b/.test(l)));
  assert.deepEqual(argv().filter((l) => /^volume rm|prune/.test(l)), [], 'no extra volume removal on failure');
});

test('interrupted/abandoned run: the reaper backstop removes the proxy with -v', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-11125-reap-'));
  try {
    const dir = path.join(root, RUN); fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify({ runId: RUN }));
    P.commitTerminal(dir, 'cancelled', 'cli', 'signal');
    reset({ containers: [AGENT, PI], proxies: [PI] });
    await reap(root);
    assert.deepEqual(rms(), [`rm -f -v ${PI}`, `rm -f ${AGENT}`]);
    assertNamedVolumesSafe(argv());
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('source scope: rm -f -v appears only in the proxy paths (egress stop, removeRun proxy line)', () => {
  const lib = path.join(__dirname, '..', '..', 'lib');
  const hits = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (p.endsWith('.js')) fs.readFileSync(p, 'utf8').split('\n').forEach((l, i) => { if (/'rm',\s*'-f',\s*'-v'/.test(l)) hits.push(`${path.relative(lib, p)}:${i + 1}`); });
  } };
  walk(lib);
  assert.equal(hits.length, 2, hits.join(', '));
  assert.ok(hits.some((h) => h.startsWith(path.join('sandbox', 'egress.js'))));
  assert.ok(hits.some((h) => h.startsWith(path.join('sandbox', 'docker.js'))));
  const cc = fs.readFileSync(path.join(lib, 'sandbox', 'credential-check.js'), 'utf8');
  assert.doesNotMatch(cc, /'-v'\]?\)?.*rm|'rm',\s*'-f',\s*'-v'/, 'credential-check removal keeps no -v');
  assert.doesNotMatch(fs.readFileSync(path.join(lib, 'sandbox', 'docker.js'), 'utf8'), /\bprune\b/);
});
