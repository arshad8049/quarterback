/**
 * KAN-44 11127 — removeRun must never send an unclassified proxy through generic `rm -f` (no -v).
 *
 * Senior reproduction: make only the run + role lookup fail once, let the next run-wide listing return the proxy, and
 * every later query succeed. The failure became an empty proxy list, the proxy was removed by `rm -f` without -v, the
 * final counts were 0/0/0 and removed(left) was true while two anonymous volumes stayed behind (run-label counts
 * cannot see them).
 *
 * The fake models what matters: containers with a qb.role label and a number of anonymous volumes; `rm -f` without -v
 * orphans those volumes, `rm -f -v` drops them. Any `ps` that names qb.role (a role filter or a role format) is a
 * classifying lookup and can be made to fail N times or to print malformed output. Fake CLI only (registered
 * stand-in): this proves QB's control flow and argv, not daemon behaviour.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const FAKE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-11127-'));
const FAKE = path.join(FAKE_DIR, 'fake-cli');
const STATE = path.join(FAKE_DIR, 'state.json');
fs.writeFileSync(FAKE, `#!${process.execPath}
const fs = require('fs');
const file = ${JSON.stringify(STATE)};
const s = JSON.parse(fs.readFileSync(file, 'utf8'));
const a = process.argv.slice(2);
s.argv.push(a.join(' '));
const save = () => fs.writeFileSync(file, JSON.stringify(s));
const out = (t) => { if (t) process.stdout.write(t + '\\n'); };
if (a[0] === 'ps') {
  const classifying = a.join(' ').includes('qb.role');
  if (classifying && s.failClassify > 0) { s.failClassify--; save(); process.stderr.write('Error response from daemon: transient\\n'); process.exit(1); }
  if (classifying && s.malformed) { save(); out('not a container line ###'); process.exit(0); }
  const fmt = a.indexOf('--format');
  const roleFilter = a.includes('label=qb.role=proxy');
  const list = s.containers.filter((c) => !roleFilter || c.role === 'proxy');
  if (fmt >= 0) out(list.map((c) => c.id + ' ' + (c.role || '')).join('\\n'));
  else out(list.map((c) => c.id).join('\\n'));
  save(); process.exit(0);
}
if (a[0] === 'rm') {
  const withV = a.includes('-v');
  for (const id of a.slice(1).filter((x) => !x.startsWith('-'))) {
    const c = s.containers.find((x) => x.id === id);
    if (!c) continue;
    if (!withV) s.orphanVolumes += c.anon || 0;
    s.containers = s.containers.filter((x) => x !== c);
  }
  save(); process.exit(0);
}
save(); process.exit(0);   // network ls / volume ls: nothing labelled; anything else succeeds silently
`, { mode: 0o755 });
process.env.QB_DOCKER_BIN = require('../helpers/fake-registry').registerFake(FAKE);
process.on('exit', () => fs.rmSync(FAKE_DIR, { recursive: true, force: true }));

const { test } = require('node:test');
const assert = require('node:assert/strict');
const D = require('../../lib/sandbox/docker');
const { reap } = require('../../lib/sandbox/reaper');

const PROXY = { id: 'aaaaaaaaaaa1', role: 'proxy', anon: 2 };
const PROXY2 = { id: 'aaaaaaaaaaa2', role: 'proxy', anon: 2 };
const AGENT = { id: 'bbbbbbbbbbb1', role: 'agent', anon: 0 };
const KEEPER = { id: 'bbbbbbbbbbb2', role: 'keeper', anon: 0 };

function setup({ containers = [], failClassify = 0, malformed = false } = {}) {
  fs.writeFileSync(STATE, JSON.stringify({ containers: containers.map((c) => ({ ...c })), failClassify, malformed, orphanVolumes: 0, argv: [] }));
}
const state = () => JSON.parse(fs.readFileSync(STATE, 'utf8'));
const rms = () => state().argv.filter((l) => l.startsWith('rm '));
const noPrune = () => assert.ok(!state().argv.some((l) => /prune|volume rm/.test(l)), 'no prune and no named-volume removal');

test('11127 reproduction: one failed role lookup never sends the proxy through rm -f without -v, and never reports removed', async () => {
  setup({ containers: [PROXY], failClassify: 1 });
  const left = await D.removeRun('qbu-11127');
  const s = state();
  assert.ok(!rms().some((l) => l.includes(PROXY.id) && !/\s-v(\s|$)/.test(l)), `proxy removed without -v: ${rms().join(' | ')}`);
  // Either the lookup recovered (proxy gone with its volumes) or the result is not "removed".
  if (D.removed(left)) assert.equal(s.orphanVolumes, 0, 'removed(left) true while anonymous volumes were orphaned');
  assert.equal(s.orphanVolumes, 0);
  noPrune();
});

test('11127 transient failure: the classifying lookup is retried and the proxy goes with -v', async () => {
  setup({ containers: [PROXY, AGENT], failClassify: 1 });
  const left = await D.removeRun('qbu-11127');
  assert.ok(rms().some((l) => /\s-v(\s|$)/.test(l) && l.includes(PROXY.id)), rms().join(' | '));
  assert.ok(rms().some((l) => l.includes(AGENT.id) && !/\s-v(\s|$)/.test(l)), 'agent keeps rm -f without -v');
  assert.equal(state().orphanVolumes, 0);
  assert.equal(D.removed(left), true);
  noPrune();
});

test('11127 persistent failure: nothing is removed unclassified and the result is unknown, not removed', async () => {
  setup({ containers: [PROXY, AGENT], failClassify: 100 });
  const left = await D.removeRun('qbu-11127');
  assert.deepEqual(rms(), [], 'no container removal without a classification');
  assert.equal(left.containers, null, 'containers unknown (null), so supervisor cleanup retries');
  assert.equal(D.removed(left), false);
  assert.equal(state().orphanVolumes, 0);
  assert.equal(state().containers.length, 2, 'both containers still present for a later retry');
  noPrune();
});

test('11127 malformed classification output counts as a failed lookup, not an empty list', async () => {
  setup({ containers: [PROXY], malformed: true });
  const left = await D.removeRun('qbu-11127');
  assert.deepEqual(rms(), []);
  assert.equal(D.removed(left), false);
  assert.equal(state().orphanVolumes, 0);
});

test('11127 genuine empty result: no removal, nothing left, removed', async () => {
  setup({ containers: [] });
  const left = await D.removeRun('qbu-11127');
  assert.deepEqual(rms(), []);
  assert.deepEqual(left, { containers: 0, networks: 0, volumes: 0 });
  assert.equal(D.removed(left), true);
});

test('11127 mixed roles: confirmed proxies with -v, confirmed non-proxies without -v', async () => {
  setup({ containers: [PROXY, AGENT, PROXY2, KEEPER] });
  const left = await D.removeRun('qbu-11127');
  for (const p of [PROXY, PROXY2]) assert.ok(rms().some((l) => /\s-v(\s|$)/.test(l) && l.includes(p.id)), `${p.id} with -v`);
  for (const c of [AGENT, KEEPER]) assert.ok(rms().some((l) => l.includes(c.id) && !/\s-v(\s|$)/.test(l)), `${c.id} without -v`);
  assert.ok(!rms().some((l) => /\s-v(\s|$)/.test(l) && (l.includes(AGENT.id) || l.includes(KEEPER.id))), '-v never reaches a non-proxy');
  assert.equal(state().orphanVolumes, 0);
  assert.equal(D.removed(left), true);
  noPrune();
});

test('11127 reaper: a persistent lookup failure leaves the run not removed, and a later pass cleans it with -v', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-11127-reap-'));
  try {
    const runDir = path.join(root, 'qbu-11127');
    fs.mkdirSync(runDir);
    fs.writeFileSync(path.join(runDir, 'run.json'), JSON.stringify({ cli: 0, supervisor: 0 }));
    fs.writeFileSync(path.join(runDir, 'terminal.json'), JSON.stringify({ outcome: 'ERROR' }));
    setup({ containers: [PROXY], failClassify: 100 });
    const first = await reap(root);
    const d1 = first.find((d) => d.runId === 'qbu-11127');
    if (d1 && d1.left) assert.equal(D.removed(d1.left), false);
    assert.equal(state().orphanVolumes, 0);
    const s = state(); s.failClassify = 0; fs.writeFileSync(STATE, JSON.stringify(s));
    const second = await reap(root);
    const d2 = second.find((d) => d.runId === 'qbu-11127');
    if (d2 && d2.left) assert.equal(D.removed(d2.left), true);
    assert.equal(state().orphanVolumes, 0);
    assert.equal(state().containers.length, 0);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
