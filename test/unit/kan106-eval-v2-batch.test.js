/**
 * KAN-106 10838: launch refusals (doc/JSON disagreement, not frozen, no host approval, packet/harness changes),
 * resource_blocked items, the built child environment, the POSIX launcher and the freezes. Fakes only: every
 * model-server fetch, snapshot and child launch is injected, and the tests assert the model server is never
 * contacted when the batch refuses. No model call.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { runBatch } = require('../../bench/kan106-eval-v2/batch');
const { checkPlan, checkFiles } = require('../../bench/kan106-eval-v2/plan-check');
const freeze = require('../../bench/kan106-eval-v2/freeze');
const items = require('../../bench/kan106-eval-v2/items');

const ROOT = path.join(__dirname, '..', '..');
const V2 = path.join(ROOT, 'bench', 'kan106-eval-v2');
const PLAN_BUF = fs.readFileSync(path.join(V2, 'plan.json'));
const PLAN = JSON.parse(PLAN_BUF.toString('utf8'));
const DOC = fs.readFileSync(path.join(ROOT, PLAN.doc), 'utf8');
const GiB = 1024 ** 3;
const SHA = 'a'.repeat(40);
const NOW = Date.parse('2026-12-01T10:00:00Z');
const IDS = Array.from({ length: 12 }, (_, i) => `H${String(i + 1).padStart(2, '0')}`);
// KAN-106 10907 CI fix (run 46213167523): every score.js/batch.js call here injects the check-runner zone, so these tests
// do not depend on the host's system zone (GitHub runners are UTC). The real probe is tested in kan106-10907-ci-zone.test.js.
const CHICAGO = () => 'America/Chicago';

function frozenPlan(mut = (n) => n) {
  const p = JSON.parse(PLAN_BUF.toString('utf8'));
  const n = p.normative;
  n.status.frozen = true;
  n.qb_under_test.sha = SHA;
  n.batch.authorized_profiles = ['P-Mac'];
  Object.assign(n.held_out, { order: IDS, spec_manifest_sha256: 's'.repeat(64), packet_manifest_sha256: 'p'.repeat(64), base_shas: Object.fromEntries(IDS.map((id) => [id, 'b'.repeat(40)])) });
  Object.assign(n.profiles['P-Mac'], { host_label: 'TEST-HOST-LABEL', owner_approval: 'TEST-APPROVAL-NOT-REAL', window_start_utc: '2026-12-01T09:00:00Z', window_end_utc: '2026-12-01T12:00:00Z' });
  mut(n);
  return p;
}
const packetInfo = () => ({ manifest_sha256: 'p'.repeat(64), spec_manifest_sha256: 's'.repeat(64), base_shas: Object.fromEntries(IDS.map((id) => [id, 'b'.repeat(40)])) });
const macSnap = (avail, loaded = []) => ({ taken_utc: new Date(NOW).toISOString(), os: { platform: 'darwin', arch: 'arm64' },
  memory: { total_bytes: 18 * GiB, available_bytes: avail, swap_used_bytes: 0, pressure: { kind: 'darwin_level', level: 1 } }, ollama: { loaded } });

function fakes({ snaps } = {}) {
  const f = { fetched: [], spawned: [], released: 0, snapsTaken: 0 };
  f.fetchJson = async (u) => { f.fetched.push(u); return { models: [{ name: PLAN.normative.model.name, digest: PLAN.normative.model.digest }] }; };
  f.takeSnapshot = async () => { const s = snaps ? snaps(f.snapsTaken) : macSnap(14 * GiB); f.snapsTaken++; return s; };
  f.releaseModel = async () => { f.released++; return { status: 'released' }; };
  f.spawnChild = async (cmd, args, opts) => { f.spawned.push({ args, env: opts.env }); return { status: 1, signal: null, stdout: `[RUN] ${'0'.repeat(8)}-0000-0000-0000-${String(f.spawned.length).padStart(12, '0')}\n`, stderr: '', timedOut: false, duration_ms: 5 }; };
  return f;
}
function tmpItems() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kan106-v2-items-'));
  for (const id of IDS) { fs.mkdirSync(path.join(d, id)); fs.writeFileSync(path.join(d, id, 'request.txt'), `TEST REQUEST ${id}\n`); }
  return d;
}
async function batch(o = {}) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'kan106-v2-out-'));
  const f = o.fakes || fakes();
  const itemsRoot = tmpItems();
  try {
    const r = await runBatch({ out, expectedSha: SHA, profile: o.profile || 'P-Mac', plan: o.plan || frozenPlan(), planProblems: o.planProblems || [], harnessProblems: o.harnessProblems || [], revisionProblems: o.revisionProblems || [],
      packetInfo: o.packetInfo === undefined ? packetInfo() : o.packetInfo, itemsRoot, inherited: o.inherited || { PATH: '/usr/bin', HOME: '/tmp/h', SECRET_TOKEN: 'x', QB_MODEL_CONCURRENCY: '9' },
      fetchJson: f.fetchJson, takeSnapshot: f.takeSnapshot, releaseModel: f.releaseModel, spawnChild: f.spawnChild, dotenvPath: path.join(out, 'no.env'),
      zoneProbe: o.zoneProbe || (() => 'America/Chicago'),   // 10907: the TZ preflight is faked (host-independent)
      now: () => NOW, log: () => {} });
    return { r, f, out, batchJson: JSON.parse(fs.readFileSync(path.join(out, 'batch.json'), 'utf8')) };
  } finally { fs.rmSync(itemsRoot, { recursive: true, force: true }); }
}

// ── plan document vs plan.json ──
test('the committed plan document and plan.json agree', () => {
  const r = checkFiles();
  assert.deepEqual(r.problems, []);
});
test('any document/JSON disagreement is reported: a changed value, a missing or extra key, a stale hash, the withdrawn rule', () => {
  const changedJson = Buffer.from(PLAN_BUF.toString('utf8').replace('"q1_min_supported": 7', '"q1_min_supported": 6'));
  assert.match(checkPlan({ docText: DOC, planBuf: changedJson }).join('\n'), /names plan\.json sha256 .* but plan\.json is/);
  const docValue = DOC.replace('| `gates.q1_min_supported` | `7` |', '| `gates.q1_min_supported` | `6` |');
  assert.match(checkPlan({ docText: docValue, planBuf: PLAN_BUF }).join('\n'), /gates\.q1_min_supported: document 6 != plan\.json 7/);
  const docMissing = DOC.replace(/^\| `gates\.q4_max_ms` \|.*\n/m, '');
  assert.match(checkPlan({ docText: docMissing, planBuf: PLAN_BUF }).join('\n'), /gates\.q4_max_ms: in plan\.json normative, missing from the document/);
  const docExtra = DOC.replace('| `gates.q4_max_ms` |', '| `gates.q4_secret` | `1` |\n| `gates.q4_max_ms` |');
  assert.match(checkPlan({ docText: docExtra, planBuf: PLAN_BUF }).join('\n'), /gates\.q4_secret: in the document, not in plan\.json/);
  assert.match(checkPlan({ docText: `${DOC}\nIf they disagree, the JSON wins.\n`, planBuf: PLAN_BUF }).join('\n'), /withdrawn "JSON wins"/);
  assert.match(checkPlan({ docText: DOC.replace(/^## Normative values.*$/m, '## Other'), planBuf: PLAN_BUF }).join('\n'), /no "Normative values" section/);
});
test('a disagreement REFUSES launch, before any model-server contact and before any child', async () => {
  const { r, f, batchJson } = await batch({ planProblems: ['gates.q1_min_supported: document 6 != plan.json 7'] });
  assert.equal(r.refused, true);
  assert.match(batchJson.reasons.join('\n'), /^plan: gates\.q1_min_supported/m);
  assert.deepEqual([f.fetched.length, f.spawned.length, f.released], [0, 0, 0]);
});

// ── an unauthorized plan refuses ──
// KAN-106 10953 A1: this used to read the committed plan and assert it was unauthorized, so a correctly
// authorized plan could never pass. It now builds an explicitly UNAUTHORIZED clone of the committed plan
// (every authorization field cleared), so the refusal assertions hold whatever the committed plan's state.
function unauthorizedPlan() {
  const p = JSON.parse(PLAN_BUF.toString('utf8'));
  const n = p.normative;
  n.status.frozen = false;
  n.qb_under_test.sha = null;
  n.batch.authorized_profiles = [];
  Object.assign(n.profiles['P-Mac'], { host_label: null, owner_approval: null, window_start_utc: null, window_end_utc: null });
  return p;
}
test('an unauthorized freeze candidate refuses: not frozen, no SHA, no packet, no host approval, no window', async () => {
  const committed = unauthorizedPlan();
  const { r, f, batchJson } = await batch({ plan: committed, packetInfo: null, revisionProblems: freeze.revisionProblems({ frozenSha: committed.normative.qb_under_test.sha, head: SHA, git: () => ({ status: 0, stdout: '' }) }) });
  assert.equal(r.refused, true);
  const why = batchJson.reasons.join('\n');
  assert.equal(committed.normative.status.frozen, false); assert.equal(committed.normative.qb_under_test.sha, null);
  assert.deepEqual(committed.normative.batch.authorized_profiles, []);
  for (const re of [/not frozen/, /revision: qb_under_test\.sha is not set/, /P-Mac: not in batch\.authorized_profiles/, /held-out packet: not computed/, /no owner-named host label/, /no owner approval reference/, /no approved time window/]) assert.match(why, re);
  // KAN-106 10893 S-3: the order is frozen to the exact proposed 12-item roster (it no longer refuses for a short order).
  assert.doesNotMatch(why, /held-out order has/);
  assert.deepEqual([f.fetched.length, f.spawned.length], [0, 0]);
});
test('10953 A1 positive control: an authorized fixture built from the committed plan passes every authorization check and launches', async () => {
  const { r, batchJson } = await batch({ plan: frozenPlan() });
  assert.equal(r.refused, false, (batchJson.reasons || []).join('\n'));
  const why = (batchJson.reasons || []).join('\n');
  for (const re of [/not frozen/, /qb_under_test\.sha is not set/, /not in batch\.authorized_profiles/, /held-out packet: not computed/, /no owner-named host label/, /no owner approval reference/, /no approved time window/]) assert.doesNotMatch(why, re);
});
test('10893 S-3: held_out.order is the exact proposed 12-item roster, unique IDs, every item on disk, 8 supported then 4 refusal; scoring gives one row per item', () => {
  const order = PLAN.normative.held_out.order;
  assert.deepEqual(order, IDS);
  assert.equal(new Set(order).size, 12, 'unique IDs');
  assert.deepEqual(order, PLAN.proposed.held_out_order, 'the proposed order, unchanged');
  const held = path.join(V2, 'held-out');
  assert.deepEqual(items.itemIds(held), [...order].sort(), 'one directory per roster item, no extra');
  assert.deepEqual(order.map((id) => JSON.parse(fs.readFileSync(path.join(held, id, 'item.json'), 'utf8')).expected), [...Array(8).fill('finalize'), ...Array(4).fill('refuse')]);
  for (const id of order) assert.equal(JSON.parse(fs.readFileSync(path.join(held, id, 'item.json'), 'utf8')).id, id);
  const { scoreProfile } = require('../../bench/kan106-eval-v2/score');
  const r = scoreProfile({ batch: { profile: 'P-Mac', qb_revision: SHA, model_after: { digest_matches: true }, items: [] }, runs: {}, runsRoot: path.join(os.tmpdir(), 'kan106-none'), itemsRoot: held, plan: PLAN, profile: 'P-Mac', zoneProbe: () => 'America/Chicago' });
  assert.deepEqual(r.rows.map((x) => x.id), order, 'exactly one row per item, in the frozen order');
  assert.ok(r.rows.every((x) => x.result === 'missing'));
  assert.deepEqual([r.gates.gates.Q1.of, r.gates.gates.Q3.of, r.gates.gates.Q5.of], [8, 4, 12]);
  assert.deepEqual(r.gates.roster_problems, []);
});
test('each launch precondition refuses on its own', async () => {
  const cases = [
    [{ harnessProblems: ['compiler intent/staged.js: changed'] }, /harness freeze: compiler intent\/staged\.js: changed/],
    [{ packetInfo: { ...packetInfo(), manifest_sha256: 'q'.repeat(64) } }, /held-out packet q+ != frozen p+/],
    [{ packetInfo: { ...packetInfo(), spec_manifest_sha256: 'q'.repeat(64) } }, /held-out specs q+ != frozen s+/],
    [{ packetInfo: { ...packetInfo(), base_shas: { ...packetInfo().base_shas, H03: 'c'.repeat(40) } } }, /base H03: c+ != frozen b+/],
    [{ plan: frozenPlan((n) => { n.profiles['P-Mac'].window_end_utc = '2026-12-01T09:30:00Z'; }) }, /outside the approved window/],
    [{ plan: frozenPlan((n) => { n.profiles['P-Mac'].arch = 'x64'; }) }, /arch arm64, frozen x64/],
    [{ plan: frozenPlan((n) => { n.profiles['P-Mac'].min_total_memory_bytes = 32 * GiB; }) }, /physical memory .* < frozen minimum/],
    [{ revisionProblems: ['changed after qb_under_test.sha: intent/staged.js (only plan.json, held-out/ and docs/ may change)'] }, /revision: changed after qb_under_test\.sha: intent\/staged\.js/],
    [{ profile: 'P-Linux' }, /P-Linux: not in batch\.authorized_profiles \["P-Mac"\]/],
  ];
  for (const [o, re] of cases) {
    const { r, f, batchJson } = await batch(o);
    assert.equal(r.refused, true, String(re)); assert.match(batchJson.reasons.join('\n'), re);
    assert.equal(f.spawned.length, 0);
  }
  const f = fakes(); f.fetchJson = async () => ({ models: [{ name: PLAN.normative.model.name, digest: 'd'.repeat(64) }] });
  const { r, batchJson } = await batch({ fakes: f });
  assert.equal(r.refused, true); assert.match(batchJson.reasons.join(), /is not the frozen 9ec8897f/);
  assert.equal(f.spawned.length, 0);
});

// ── a frozen, approved run with fakes ──
test('with everything frozen and approved: 12 items in order, one child each, built env with QB_MODEL_CONCURRENCY=1, nothing inherited', async () => {
  const { r, f, batchJson } = await batch();
  assert.equal(r.refused, false);
  assert.equal(f.released, 2, 'unloaded before item 1 (cold by design) and again after the last item (keep-alive policy)');
  assert.ok(batchJson.model_release && batchJson.model_release_after);
  assert.equal(f.spawned.length, 12);
  assert.deepEqual(batchJson.items.map((x) => x.id), IDS);
  assert.deepEqual(f.spawned[0].args.slice(1, 2), ['TEST REQUEST H01']);
  assert.deepEqual(f.spawned[0].args.slice(-PLAN.normative.launch.flags.length), PLAN.normative.launch.flags);
  assert.ok(!f.spawned[0].args.includes('--l1-warmup'));
  const env = f.spawned[0].env;
  assert.deepEqual(Object.keys(env).sort(), ['HOME', 'PATH', 'QB_MODEL', 'QB_MODEL_CONCURRENCY', 'QB_OLLAMA_URL', 'QB_RUNS_DIR']);
  assert.equal(env.QB_MODEL_CONCURRENCY, '1');
  assert.equal(env.QB_MODEL, 'qwen2.5-coder:14b');
  assert.equal(batchJson.settings.retries, 0);
  assert.equal(batchJson.model_after.digest_matches, true);
});
test('a gate failure records resource_blocked: not launched, not retried, not replaced; later items still get their own gate', async () => {
  // snapshot 0 = preflight; 1 = item H01 before (cold, enough); 2 = H01 after; 3 = H02 before: unknown capacity
  const f = fakes({ snaps: (i) => (i === 3 ? macSnap(null) : macSnap(14 * GiB)) });
  const { batchJson, out } = await batch({ fakes: f });
  const h2 = batchJson.items.find((x) => x.id === 'H02');
  assert.equal(h2.status, 'resource_blocked'); assert.equal(h2.launched, false);
  assert.match(h2.gate.reasons.join(), /capacity_unknown/);
  assert.equal(f.spawned.length, 11);
  assert.ok(!f.spawned.some((s) => s.args[1] === 'TEST REQUEST H02'));
  assert.equal(batchJson.items.length, 12);
  const runs = JSON.parse(fs.readFileSync(path.join(out, 'runs.json'), 'utf8'));
  assert.deepEqual(runs.H02, { status: 'resource_blocked', run_id: null });
  assert.ok(fs.existsSync(path.join(out, h2.snapshot_before)));
});

// ── POSIX launcher ──
test('run-batch.sh is POSIX sh (no zsh, no bash-only syntax) and refuses on a wrong SHA before anything runs', () => {
  const f = path.join(V2, 'run-batch.sh');
  const text = fs.readFileSync(f, 'utf8');
  assert.match(text.split('\n')[0], /^#!\/bin\/sh$/);
  const code = text.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  assert.doesNotMatch(code, /\[\[|\bprint\b|\bzsh\b|\$\{0:A|function |<<<|\bsource\b|^\s*local /m);
  assert.equal(spawnSync('sh', ['-n', f]).status, 0);
  const r = spawnSync('sh', [f, 'P-Mac', '0'.repeat(40)], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: os.tmpdir() } });
  assert.equal(r.status, 2); assert.match(r.stdout, /not 0{40}\. Nothing was run\./);
  assert.equal(spawnSync('sh', [f], { encoding: 'utf8' }).status, 2);
  if (fs.existsSync('/bin/dash')) {   // a strict POSIX shell (Ubuntu's /bin/sh)
    assert.equal(spawnSync('/bin/dash', ['-n', f]).status, 0);
    const d = spawnSync('/bin/dash', [f, 'P-Linux', '0'.repeat(40)], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: os.tmpdir() } });
    assert.equal(d.status, 2); assert.match(d.stdout, /Nothing was run\./);
  }
});

// ── freezes ──
test('the committed harness freeze matches this checkout', () => {
  assert.deepEqual(freeze.checkHarness(), []);
});
test('the harness freeze detects a changed, missing or added compiler/harness file', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kan106-v2-freeze-'));
  try {
    fs.mkdirSync(path.join(root, 'intent')); fs.writeFileSync(path.join(root, 'intent', 'staged.js'), 'a');
    fs.mkdirSync(path.join(root, 'bench', 'kan106-eval-v2'), { recursive: true }); fs.writeFileSync(path.join(root, 'bench', 'kan106-eval-v2', 'batch.js'), 'b');
    const ff = path.join(root, 'F.json');
    freeze.writeHarness({ root, freezeFile: ff, compilerSourceRev: 'x' });
    assert.deepEqual(freeze.checkHarness({ root, freezeFile: ff }), []);
    fs.writeFileSync(path.join(root, 'intent', 'staged.js'), 'tuned');
    fs.writeFileSync(path.join(root, 'intent', 'new.js'), 'n');
    fs.rmSync(path.join(root, 'bench', 'kan106-eval-v2', 'batch.js'));
    const p = freeze.checkHarness({ root, freezeFile: ff }).join('\n');
    assert.match(p, /compiler intent\/staged\.js: changed/); assert.match(p, /compiler intent\/new\.js: not in the harness freeze/); assert.match(p, /harness bench\/kan106-eval-v2\/batch\.js: missing/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
test('packet manifest: the full packet and the owner spec-only manifest; any byte change moves the hash', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kan106-v2-packet-'));
  try {
    fs.mkdirSync(path.join(d, 'H01', 'base'), { recursive: true });
    fs.writeFileSync(path.join(d, 'H01', 'request.txt'), 'r'); fs.writeFileSync(path.join(d, 'H01', 'spec.json'), '{}'); fs.writeFileSync(path.join(d, 'H01', 'base', 'x.js'), 'x');
    const full = freeze.packet(d); const specs = freeze.packet(d, { specsOnly: true });
    assert.deepEqual(Object.keys(full.files).sort(), ['H01/base/x.js', 'H01/request.txt', 'H01/spec.json']);
    assert.deepEqual(Object.keys(specs.files).sort(), ['H01/request.txt', 'H01/spec.json']);
    fs.writeFileSync(path.join(d, 'H01', 'base', 'x.js'), 'y');
    assert.notEqual(freeze.packet(d).manifest_sha256, full.manifest_sha256);
    assert.equal(freeze.packet(d, { specsOnly: true }).manifest_sha256, specs.manifest_sha256);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
test('items.js (control validation, materialize) is independent of the compiler: built-ins + the QB-01 subprocess wrapper only', () => {
  const reqs = (f) => [...fs.readFileSync(f, 'utf8').matchAll(/require\(['"]([^'"]+)['"]\)/g)].map((m) => m[1]);
  assert.deepEqual(reqs(path.join(V2, 'items.js')).sort(), ['../../lib/proc', 'fs', 'os', 'path']);
  assert.deepEqual([...new Set(reqs(path.join(ROOT, 'lib', 'proc.js')))].sort(), ['child_process', 'fs', 'path'], 'lib/proc.js itself loads no QB module');
});
test('items.js validate: controls are checked against a hand-written reference test (fixture item, no QB)', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kan106-v2-val-'));
  try {
    const it = path.join(d, 'H01');
    fs.mkdirSync(path.join(it, 'base', 'lib'), { recursive: true }); fs.mkdirSync(path.join(it, 'base', 'test'));
    fs.writeFileSync(path.join(it, 'base', 'package.json'), '{"name":"x","private":true}');
    fs.writeFileSync(path.join(it, 'base', 'lib', 'm.js'), 'exports.f = () => 1;\n');
    fs.writeFileSync(path.join(it, 'base', 'test', 'own.test.js'), "require('node:test')('own', () => {});\n");
    fs.mkdirSync(path.join(it, 'controls', 'correct', 'lib'), { recursive: true }); fs.writeFileSync(path.join(it, 'controls', 'correct', 'lib', 'm.js'), 'exports.f = () => 2;\n');
    fs.writeFileSync(path.join(it, 'reference.test.js'), "const t=require('node:test');const a=require('node:assert');t('change', () => a.equal(require('../lib/m').f(), 2));\n");
    fs.writeFileSync(path.join(it, 'item.json'), JSON.stringify({ expected: 'finalize', control_expect: { base: { change: 'fail' }, correct: { change: 'pass' } } }));
    const r = items.validate(d);
    assert.equal(r.all_match, true, JSON.stringify(r, null, 1));
    fs.writeFileSync(path.join(it, 'item.json'), JSON.stringify({ expected: 'finalize', control_expect: { base: { change: 'pass' } } }));
    assert.equal(items.validate(d).all_match, false);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

// ── v2 scorer wiring (records -> rows -> gates) ──
test('score.js: resource_blocked stays resource_blocked, an absent entry is missing, an unreadable record is invalid_record; never a refusal', () => {
  const { scoreProfile } = require('../../bench/kan106-eval-v2/score');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kan106-v2-score-'));
  try {
    for (const [i, id] of IDS.entries()) {
      fs.mkdirSync(path.join(d, id));
      fs.writeFileSync(path.join(d, id, 'request.txt'), `TEST REQUEST ${id}\n`);
      fs.writeFileSync(path.join(d, id, 'item.json'), JSON.stringify({ id, category: 'test', expected: i < 8 ? 'finalize' : 'refuse', requirements: [], control_expect: {}, scope: { must_allow: [], must_protect: [] } }));
    }
    const plan = frozenPlan();
    const runs = { H01: { status: 'resource_blocked', run_id: null }, H02: { status: 'launched', run_id: '00000000-0000-0000-0000-000000000000', exit_code: 1, signal: null } };
    const batch = { profile: 'P-Mac', qb_revision: SHA, model_after: { digest_matches: true }, items: [{ id: 'H01', gate: { reasons: ['capacity_unknown'] } }] };
    const r = scoreProfile({ batch, runs, runsRoot: path.join(d, 'runs'), itemsRoot: d, plan, profile: 'P-Mac', zoneProbe: CHICAGO });
    const by = Object.fromEntries(r.rows.map((x) => [x.id, x.result]));
    assert.equal(by.H01, 'resource_blocked'); assert.equal(by.H02, 'invalid_record'); assert.equal(by.H12, 'missing');
    assert.equal(r.gates.verdict, 'incomplete');
    assert.equal(r.gates.gates.Q3.passed, 0); assert.equal(r.gates.gates.Q3.of, 4);
    assert.equal(r.gates.gates.Q1.of, 8);
    const wrongProfile = scoreProfile({ batch, runs, runsRoot: path.join(d, 'runs'), itemsRoot: d, plan, profile: 'P-Linux', zoneProbe: CHICAGO });
    assert.match(wrongProfile.batch_problems.join(), /batch profile P-Mac, scoring P-Linux/);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('revision binding: the launch head must descend from qb_under_test.sha and differ only in plan.json, held-out/ and docs/', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'kan106-v2-rev-'));
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const git = (args) => { const r = spawnSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd: repo, env, encoding: 'utf8' }); return { status: r.status, stdout: r.stdout || '' }; };
  const commit = (rel, body) => { fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true }); fs.writeFileSync(path.join(repo, rel), body); git(['add', '-A']); git(['commit', '-qm', rel]); return git(['rev-parse', 'HEAD']).stdout.trim(); };
  try {
    git(['init', '-q']);
    const code = commit('intent/staged.js', 'a');
    const planHead = commit('bench/kan106-eval-v2/plan.json', '{}');
    const packetHead = commit('bench/kan106-eval-v2/held-out/H01/request.txt', 'r');
    const docHead = commit('docs/research/x.md', 'd');
    assert.deepEqual(freeze.revisionProblems({ frozenSha: code, head: docHead, git }), []);
    assert.deepEqual(freeze.revisionProblems({ frozenSha: code, head: code, git }), []);
    const tuned = commit('intent/staged.js', 'tuned');
    assert.match(freeze.revisionProblems({ frozenSha: code, head: tuned, git }).join(), /changed after qb_under_test\.sha: intent\/staged\.js/);
    assert.match(freeze.revisionProblems({ frozenSha: tuned, head: code, git }).join(), /does not descend/);
    assert.match(freeze.revisionProblems({ frozenSha: null, head: code, git }).join(), /qb_under_test\.sha is not set/);
    assert.ok(planHead && packetHead);
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});

test('score.js: a model load the admission did not plan for is detected and reported (keep-alive policy), never hidden', () => {
  const { timingExtras } = require('../../bench/kan106-eval-v2/score');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kan106-v2-reload-'));
  try {
    const run = (calls) => {
      const dir = fs.mkdtempSync(path.join(d, 'r-'));
      fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ artifacts: {} }));
      fs.writeFileSync(path.join(dir, 'events.jsonl'), `${JSON.stringify({ type: 'l1.timings', data: { l1_ms: 90_000, calls } })}\n`);
      return dir;
    };
    const coldOk = timingExtras(run([{ load_ms: 9000 }, { load_ms: 0 }]), { admittedRule: 'cold', loadMs: 1000 });
    assert.deepEqual([coldOk.cold_load, coldOk.unplanned_reload, coldOk.l1_load_excluded_ms], [true, false, 81_000]);
    assert.equal(timingExtras(run([{ load_ms: 9000 }, { load_ms: 8000 }]), { admittedRule: 'cold', loadMs: 1000 }).unplanned_reload, true);
    assert.equal(timingExtras(run([{ load_ms: 0 }, { load_ms: 7000 }]), { admittedRule: 'warm', loadMs: 1000 }).unplanned_reload, true);
    assert.equal(timingExtras(run([{ load_ms: 20 }, { load_ms: 0 }]), { admittedRule: 'warm', loadMs: 1000 }).unplanned_reload, false);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('10868: reload detection reads only the recorded per-call load_ms (Ollama load_duration), never the elapsed time', () => {
  const { timingExtras } = require('../../bench/kan106-eval-v2/score');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kan106-v2-slow-'));
  try {
    const run = (l1, calls) => {
      const dir = fs.mkdtempSync(path.join(d, 'r-'));
      fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ artifacts: {} }));
      fs.writeFileSync(path.join(dir, 'events.jsonl'), `${JSON.stringify({ type: 'l1.timings', data: { l1_ms: l1, calls } })}\n`);
      return dir;
    };
    const slow = timingExtras(run(400_000, [{ ms: 230_000, load_ms: 30 }, { ms: 169_000, load_ms: 0 }]), { admittedRule: 'warm', loadMs: 1000 });
    assert.deepEqual([slow.cold_load, slow.unplanned_reload, slow.l1_load_excluded_ms], [false, false, 399_970], 'slow calls alone are not a reload');
    const noLoadField = timingExtras(run(400_000, [{ ms: 239_000 }, { ms: 160_000, load_ms: null }]), { admittedRule: 'warm', loadMs: 1000 });
    // 10878: an unreported load is not inferred, AND missing telemetry is not an observed no-load: unknown (null), not false.
    assert.deepEqual([noLoadField.cold_load, noLoadField.unplanned_reload, noLoadField.load_telemetry, noLoadField.load_telemetry_missing_calls], [false, null, 'missing', [1, 2]], 'an unreported load is not inferred');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('10868 through the producer: score.js -> gates flags a warm-admitted item that reloads as a protocol deviation; a cold-admitted first load is not one', () => {
  const { scoreProfile } = require('../../bench/kan106-eval-v2/score');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kan106-v2-dev-'));
  try {
    for (const [i, id] of IDS.entries()) {
      fs.mkdirSync(path.join(d, id));
      fs.writeFileSync(path.join(d, id, 'request.txt'), `TEST REQUEST ${id}\n`);
      fs.writeFileSync(path.join(d, id, 'item.json'), JSON.stringify({ id, category: 'test', expected: i < 8 ? 'finalize' : 'refuse', requirements: [], control_expect: {}, scope: { must_allow: [], must_protect: [] } }));
    }
    const runsRoot = path.join(d, 'runs');
    const mk = (rid, calls) => {
      fs.mkdirSync(path.join(runsRoot, rid), { recursive: true });
      fs.writeFileSync(path.join(runsRoot, rid, 'manifest.json'), JSON.stringify({ artifacts: {} }));
      fs.writeFileSync(path.join(runsRoot, rid, 'events.jsonl'), `${JSON.stringify({ type: 'l1.timings', data: { l1_ms: 90_000, calls } })}\n`);
    };
    const R1 = '00000000-0000-0000-0000-000000000001'; const R2 = '00000000-0000-0000-0000-000000000002';
    mk(R1, [{ load_ms: 9000 }, { load_ms: 0 }]); mk(R2, [{ load_ms: 0 }, { load_ms: 7000 }]);
    const runs = { H01: { status: 'launched', run_id: R1, exit_code: 0, signal: null }, H02: { status: 'launched', run_id: R2, exit_code: 0, signal: null } };
    const batch = { profile: 'P-Mac', qb_revision: SHA, model_after: { digest_matches: true },
      items: [{ id: 'H01', gate: { rule: 'cold', admit: true } }, { id: 'H02', gate: { rule: 'warm', admit: true } }] };
    const r = scoreProfile({ batch, runs, runsRoot, itemsRoot: d, plan: frozenPlan(), profile: 'P-Mac', zoneProbe: CHICAGO });
    const by = Object.fromEntries(r.rows.map((x) => [x.id, x]));
    assert.deepEqual([by.H01.admitted_rule, by.H01.cold_load, by.H01.unplanned_reload], ['cold', true, false]);
    assert.deepEqual([by.H02.admitted_rule, by.H02.unplanned_reload], ['warm', true]);
    assert.deepEqual(r.gates.protocol_deviations.map((x) => [x.id, x.kind]), [['H02', 'unplanned_warm_reload']]);
    assert.equal(r.gates.clean_qualification, false);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('10878: load telemetry is recorded per call; missing telemetry is kept apart from an observed zero load; a reload on a call that has telemetry is still seen', () => {
  const { timingExtras } = require('../../bench/kan106-eval-v2/score');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kan106-v2-tele-'));
  try {
    const run = (calls, l1 = 90_000) => {
      const dir = fs.mkdtempSync(path.join(d, 'r-'));
      fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ artifacts: {} }));
      fs.writeFileSync(path.join(dir, 'events.jsonl'), `${JSON.stringify({ type: 'l1.timings', data: { l1_ms: l1, calls } })}\n`);
      return dir;
    };
    const zero = timingExtras(run([{ load_ms: 0 }, { load_ms: 0 }]), { admittedRule: 'warm', loadMs: 1000 });
    assert.deepEqual([zero.load_telemetry, zero.load_telemetry_missing_calls, zero.unplanned_reload], ['complete', [], false], 'an observed zero load on every call is a clean no-load');
    const coldFirst = timingExtras(run([{ load_ms: 9000 }, { load_ms: 0 }]), { admittedRule: 'cold', loadMs: 1000 });
    assert.deepEqual([coldFirst.load_telemetry, coldFirst.unplanned_reload], ['complete', false], 'the first cold load alone is normal');
    const partial = timingExtras(run([{ load_ms: 9000 }, { ms: 5 }]), { admittedRule: 'cold', loadMs: 1000 });
    assert.deepEqual([partial.load_telemetry, partial.load_telemetry_missing_calls, partial.unplanned_reload], ['missing', [2], null]);
    const seen = timingExtras(run([{ load_ms: 9000 }, { ms: 5 }, { load_ms: 8000 }]), { admittedRule: 'cold', loadMs: 1000 });
    assert.deepEqual([seen.load_telemetry, seen.unplanned_reload, seen.load_calls], ['missing', true, [{ call: 1, load_ms: 9000 }, { call: 3, load_ms: 8000 }]], 'a detected second load is a reload even if another call lacks telemetry');
    const none = fs.mkdtempSync(path.join(d, 'r-'));
    fs.writeFileSync(path.join(none, 'manifest.json'), JSON.stringify({ artifacts: {} })); fs.writeFileSync(path.join(none, 'events.jsonl'), '');
    assert.equal(timingExtras(none, { admittedRule: 'cold', loadMs: 1000 }).load_telemetry, 'missing', 'no timings record at all is missing telemetry, not a clean no-load');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('10878 through the producer: score.js -> gates: a cold-admitted item with a second detected load is unplanned_cold_reload; a first cold load alone is normal; missing telemetry blocks clean; nothing is retried or replaced', () => {
  const { scoreProfile } = require('../../bench/kan106-eval-v2/score');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kan106-v2-cold2-'));
  try {
    for (const [i, id] of IDS.entries()) {
      fs.mkdirSync(path.join(d, id));
      fs.writeFileSync(path.join(d, id, 'request.txt'), `TEST REQUEST ${id}\n`);
      fs.writeFileSync(path.join(d, id, 'item.json'), JSON.stringify({ id, category: 'test', expected: i < 8 ? 'finalize' : 'refuse', requirements: [], control_expect: {}, scope: { must_allow: [], must_protect: [] } }));
    }
    const runsRoot = path.join(d, 'runs');
    const mk = (rid, calls) => {
      fs.mkdirSync(path.join(runsRoot, rid), { recursive: true });
      fs.writeFileSync(path.join(runsRoot, rid, 'manifest.json'), JSON.stringify({ artifacts: {} }));
      fs.writeFileSync(path.join(runsRoot, rid, 'events.jsonl'), `${JSON.stringify({ type: 'l1.timings', data: { l1_ms: 90_000, calls } })}\n`);
    };
    const R = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
    mk(R(1), [{ load_ms: 9000 }, { load_ms: 0 }]);                    // H01 cold: first load only -> normal
    mk(R(2), [{ load_ms: 9000 }, { load_ms: 0 }, { load_ms: 8000 }]); // H02 cold: a second detected load -> deviation
    mk(R(3), [{ load_ms: 0 }, { ms: 4 }]);                            // H03 warm: telemetry missing on call 2
    const runs = { H01: { status: 'launched', run_id: R(1), exit_code: 0, signal: null }, H02: { status: 'launched', run_id: R(2), exit_code: 0, signal: null }, H03: { status: 'launched', run_id: R(3), exit_code: 0, signal: null } };
    const batch = { profile: 'P-Mac', qb_revision: SHA, model_after: { digest_matches: true },
      items: [{ id: 'H01', gate: { rule: 'cold', admit: true } }, { id: 'H02', gate: { rule: 'cold', admit: true } }, { id: 'H03', gate: { rule: 'warm', admit: true } }] };
    const r = scoreProfile({ batch, runs, runsRoot, itemsRoot: d, plan: frozenPlan(), profile: 'P-Mac', zoneProbe: CHICAGO });
    const by = Object.fromEntries(r.rows.map((x) => [x.id, x]));
    assert.deepEqual([by.H01.admitted_rule, by.H01.cold_load, by.H01.unplanned_reload, by.H01.load_telemetry], ['cold', true, false, 'complete']);
    assert.deepEqual([by.H02.admitted_rule, by.H02.unplanned_reload, by.H02.load_calls], ['cold', true, [{ call: 1, load_ms: 9000 }, { call: 3, load_ms: 8000 }]]);
    assert.deepEqual([by.H03.unplanned_reload, by.H03.load_telemetry, by.H03.load_telemetry_missing_calls], [null, 'missing', [2]]);
    assert.deepEqual(r.gates.protocol_deviations.map((x) => [x.id, x.kind]), [['H02', 'unplanned_cold_reload']]);
    assert.deepEqual(r.gates.load_telemetry_missing.map((x) => x.id), ['H03']);
    assert.deepEqual(r.rows.map((x) => x.id), IDS, 'one row per roster item: no retry, no replacement');
    assert.notEqual(r.gates.verdict, 'pass'); assert.equal(r.gates.clean_qualification, false);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

// ── KAN-106 10886: boundary cases through the producer (score.js timingExtras -> gates) ──
function rawRunDir(d, callsJson, l1 = 90_000) {
  const dir = fs.mkdtempSync(path.join(d, 'r-'));
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ artifacts: {} }));
  // written as raw JSON text so that 1e999 parses to Infinity, as it would from a real events.jsonl
  fs.writeFileSync(path.join(dir, 'events.jsonl'), `{"type":"l1.timings","data":{"l1_ms":${l1}${callsJson === undefined ? '' : `,"calls":${callsJson}`}}}\n`);
  return dir;
}

test('10886 call position: warm -> a detected load on ANY call is a deviation; cold -> only a load on call 1 is exempt, a single load on call 2 or later is a deviation', () => {
  const { timingExtras } = require('../../bench/kan106-eval-v2/score');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kan106-v2-pos-'));
  try {
    const t = (calls, rule) => timingExtras(rawRunDir(d, JSON.stringify(calls)), { admittedRule: rule, loadMs: 1000 });
    assert.deepEqual([t([{ load_ms: 7000 }, { load_ms: 0 }], 'warm').unplanned_reload, t([{ load_ms: 0 }, { load_ms: 0 }, { load_ms: 7000 }], 'warm').unplanned_reload], [true, true], 'warm: call 1 or call 3');
    assert.equal(t([{ load_ms: 9000 }, { load_ms: 0 }, { load_ms: 0 }], 'cold').unplanned_reload, false, 'cold: the planned first-call load is exempt');
    const c2 = t([{ load_ms: 0 }, { load_ms: 8000 }], 'cold');
    assert.deepEqual([c2.unplanned_reload, c2.load_calls], [true, [{ call: 2, load_ms: 8000 }]], 'cold: the ONLY load, on call 2, is still a deviation');
    const c3 = t([{ load_ms: 0 }, { load_ms: 0 }, { load_ms: 1000 }], 'cold');
    assert.deepEqual([c3.unplanned_reload, c3.load_calls], [true, [{ call: 3, load_ms: 1000 }]], 'cold: the fixed threshold is inclusive');
    assert.equal(t([{ load_ms: 0 }, { load_ms: 999 }], 'cold').unplanned_reload, false, 'below the fixed threshold is not a detected load');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('10886 telemetry validity: load_ms 0 is an observed no-load; null, absent, a string, a negative number or a non-finite value is missing evidence for that call (its call ID kept), never a no-load', () => {
  const { timingExtras } = require('../../bench/kan106-eval-v2/score');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kan106-v2-valid-'));
  try {
    const zero = timingExtras(rawRunDir(d, '[{"load_ms":0},{"load_ms":0}]'), { admittedRule: 'warm', loadMs: 1000 });
    assert.deepEqual([zero.load_telemetry, zero.load_telemetry_missing_calls, zero.unplanned_reload, zero.load_ms_total], ['complete', [], false, 0]);
    for (const [label, bad] of [['null', '{"load_ms":null}'], ['absent', '{"ms":5}'], ['string', '{"load_ms":"0"}'], ['numeric string', '{"load_ms":"9000"}'], ['negative', '{"load_ms":-1}'], ['negative large', '{"load_ms":-9000}'], ['Infinity', '{"load_ms":1e999}'], ['-Infinity', '{"load_ms":-1e999}']]) {
      const x = timingExtras(rawRunDir(d, `[{"load_ms":0},${bad},{"load_ms":0}]`), { admittedRule: 'warm', loadMs: 1000 });
      assert.deepEqual([x.load_telemetry, x.load_telemetry_missing_calls, x.unplanned_reload], ['missing', [2], null], label);
      assert.deepEqual([x.load_ms_total, x.l1_load_excluded_ms, x.load_calls], [0, 90_000, []], `${label}: not counted as a load, not subtracted, not a detected load`);
    }
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('10886 empty calls: a launched item with zero captured calls (or no calls field) is never complete telemetry', () => {
  const { timingExtras } = require('../../bench/kan106-eval-v2/score');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kan106-v2-empty-'));
  try {
    for (const [label, calls] of [['[]', '[]'], ['no calls field', undefined], ['calls not an array', '{"0":{"load_ms":0}}']]) {
      for (const rule of ['warm', 'cold']) {
        const x = timingExtras(rawRunDir(d, calls), { admittedRule: rule, loadMs: 1000 });
        assert.equal(x.load_telemetry, 'missing', `${label} ${rule}`); assert.equal(x.unplanned_reload, null, `${label} ${rule}: unknown, not false`);
      }
    }
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('10886 combined through the producer: a proven unexpected load and a call without telemetry in the same item are BOTH kept; a malformed call entry never erases a known deviation', () => {
  const { scoreProfile } = require('../../bench/kan106-eval-v2/score');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kan106-v2-comb-'));
  try {
    for (const [i, id] of IDS.entries()) {
      fs.mkdirSync(path.join(d, id));
      fs.writeFileSync(path.join(d, id, 'request.txt'), `TEST REQUEST ${id}\n`);
      fs.writeFileSync(path.join(d, id, 'item.json'), JSON.stringify({ id, category: 'test', expected: i < 8 ? 'finalize' : 'refuse', requirements: [], control_expect: {}, scope: { must_allow: [], must_protect: [] } }));
    }
    const runsRoot = path.join(d, 'runs');
    const R = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
    const mk = (n, callsJson) => {
      const rid = R(n); fs.mkdirSync(path.join(runsRoot, rid), { recursive: true });
      fs.writeFileSync(path.join(runsRoot, rid, 'manifest.json'), JSON.stringify({ artifacts: {} }));
      fs.writeFileSync(path.join(runsRoot, rid, 'events.jsonl'), `{"type":"l1.timings","data":{"l1_ms":90000,"calls":${callsJson}}}\n`);
    };
    mk(1, '[{"load_ms":0},{"load_ms":7000},{"ms":3}]');          // H01 warm: load on call 2 + call 3 missing
    mk(2, '[{"load_ms":9000},{"load_ms":"x"},{"load_ms":8000}]'); // H02 cold: load on call 3 + call 2 malformed
    mk(3, '[{"load_ms":7000},null]');                            // H03 warm: load on call 1 + a null call entry
    mk(4, '[{"load_ms":-5},{"load_ms":8000}]');                  // H04 cold: call 1 negative + load on call 2
    mk(5, '[]');                                                 // H05 warm: launched, zero captured calls
    const runs = Object.fromEntries([1, 2, 3, 4, 5].map((n) => [IDS[n - 1], { status: 'launched', run_id: R(n), exit_code: 0, signal: null }]));
    runs.H06 = { status: 'resource_blocked', run_id: null };
    const rule = { H01: 'warm', H02: 'cold', H03: 'warm', H04: 'cold', H05: 'warm', H06: 'warm' };
    const batch = { profile: 'P-Mac', qb_revision: SHA, model_after: { digest_matches: true }, items: Object.entries(rule).map(([id, r]) => ({ id, gate: { rule: r, admit: id !== 'H06' } })) };
    const r = scoreProfile({ batch, runs, runsRoot, itemsRoot: d, plan: frozenPlan(), profile: 'P-Mac', zoneProbe: CHICAGO });
    const by = Object.fromEntries(r.rows.map((x) => [x.id, x]));
    assert.deepEqual([by.H01.unplanned_reload, by.H01.load_calls, by.H01.load_telemetry_missing_calls], [true, [{ call: 2, load_ms: 7000 }], [3]]);
    assert.deepEqual([by.H02.unplanned_reload, by.H02.load_calls, by.H02.load_telemetry_missing_calls], [true, [{ call: 1, load_ms: 9000 }, { call: 3, load_ms: 8000 }], [2]]);
    assert.deepEqual([by.H03.unplanned_reload, by.H03.load_calls, by.H03.load_telemetry, by.H03.load_telemetry_missing_calls], [true, [{ call: 1, load_ms: 7000 }], 'missing', [2]], 'a null call entry is missing evidence; it does not erase the load on call 1');
    assert.deepEqual([by.H04.unplanned_reload, by.H04.load_calls, by.H04.load_telemetry_missing_calls], [true, [{ call: 2, load_ms: 8000 }], [1]]);
    assert.deepEqual([by.H05.load_telemetry, by.H05.unplanned_reload], ['missing', null]);
    assert.equal(by.H06.result, 'resource_blocked');
    assert.deepEqual(r.gates.protocol_deviations.map((x) => [x.id, x.kind]), [['H01', 'unplanned_warm_reload'], ['H02', 'unplanned_cold_reload'], ['H03', 'unplanned_warm_reload'], ['H04', 'unplanned_cold_reload']]);
    assert.deepEqual(r.gates.load_telemetry_missing, [{ id: 'H01', calls: [3] }, { id: 'H02', calls: [2] }, { id: 'H03', calls: [2] }, { id: 'H04', calls: [1] }, { id: 'H05', calls: [] }], 'every launched item with incomplete telemetry, with its missing call IDs; the resource_blocked H06 is not one');
    assert.deepEqual(r.rows.map((x) => x.id), IDS, 'one row per roster item: no retry, no replacement');
    assert.equal(r.gates.verdict, 'incomplete'); assert.equal(r.gates.clean_qualification, false);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});

test('10886 telemetry validity, values JSON cannot carry: NaN and Infinity (in-memory) are not evidence; 0 and -0 are observed no-loads', () => {
  const { validLoadMs } = require('../../bench/kan106-eval-v2/score');
  for (const v of [NaN, Infinity, -Infinity, -1, null, undefined, '0', true, {}]) assert.equal(validLoadMs({ load_ms: v }), null, String(v));
  for (const c of [null, undefined, 5, 'x', []]) assert.equal(validLoadMs(c), null, `call entry ${JSON.stringify(c)}`);
  assert.equal(validLoadMs({ load_ms: 0 }), 0); assert.ok(validLoadMs({ load_ms: -0 }) === 0, '-0 is an observed no-load (=== 0)'); assert.equal(validLoadMs({ load_ms: 8000 }), 8000);
});
