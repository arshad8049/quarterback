// KAN-143 senior 11457: D5 activation is held until the tests are isolated. With clearance set and the clock inside the
// real D5 window, no test may reach the network or create the owner's one-use ledger. Every subprocess runs in the
// sandbox (kan143-sandbox.mjs: temporary home, offline, simulated clock); the refusal case runs against a deliberately
// UNCLEARED fixture and the cleared positive path against a CLEARED fixture with fake transport, simulated time and a
// temporary home only. The shipping guard has no test override. No model call, no key, no spend.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runSandboxed, sandbox, readLog, RUN_MJS, url, D5_IN_WINDOW, BEFORE_D5, realLedgerPath } from './kan143-sandbox.mjs';
import { spawnSync } from 'node:child_process';

const TEST_DIR = fileURLToPath(new URL('.', import.meta.url));
const REPO = path.resolve(TEST_DIR, '..', '..');
const KEY = 'placeholder-not-a-key-11457';
const LIVE_ENV = Object.freeze({
  KAN143_EVAL_LIVE: 'yes', KAN143_EVAL_MAX_USD: '0.50', KAN143_EVAL_STOP: 'first-failure',
  KAN143_EVAL_WINDOW_START: '2026-12-31T16:00:00Z', KAN143_EVAL_WINDOW_END: '2026-12-31T17:00:00Z',
  KAN143_EVAL_API_KEY: KEY, KAN143_EVAL_PRICING_CONFIRMED: '2026-12-31',
});
const realLedgerBefore = fs.existsSync(realLedgerPath());
const node = (script, opts) => runSandboxed(['--input-type=module', '-e', script, ...(opts.argv || [])], opts);
const clean = (r, label) => {
  assert.deepEqual(r.network, [], `${label}: nothing left the process`);
  assert.deepEqual(r.unsandboxed, [], `${label}: no unsandboxed child`);
  assert.equal(r.realLedgerChanged, false, `${label}: the owner's real D5 ledger path is untouched`);
  assert.doesNotMatch(r.stdout + r.stderr, new RegExp(KEY), `${label}: the key is never printed`);
};

test('11457 sandbox: temporary home for the D5 ledger, offline, simulated clock, and node children refused unless sandboxed', () => {
  const script = `
    import os from 'node:os'; import net from 'node:net'; import { execFileSync } from 'node:child_process';
    import { d5LedgerPath } from ${JSON.stringify(url('../eval/kan143/harness.mjs'))};
    const out = { home: os.userInfo().homedir, ledger: d5LedgerPath(), now: new Date().toISOString(), nowMs: Date.now() };
    try { await fetch('https://example.invalid/'); out.fetch = 'sent'; } catch (e) { out.fetch = e.code; }
    try { net.connect(443, 'example.invalid'); out.socket = 'sent'; } catch (e) { out.socket = e.code; }
    try { execFileSync(process.execPath, ['-e', '1'], { env: { PATH: process.env.PATH } }); out.child = 'ran'; } catch (e) { out.child = e.code; }
    out.sandboxedChild = execFileSync(process.execPath, ['-e', 'process.stdout.write(require("os").userInfo().homedir)'], { encoding: 'utf8' });
    console.log(JSON.stringify(out));`;
  const r = node(script, { now: D5_IN_WINDOW });
  assert.equal(r.code, 0, r.stderr);
  const o = JSON.parse(r.stdout.trim().split('\n').at(-1));
  assert.equal(fs.realpathSync(o.home), fs.realpathSync(r.home));
  assert.ok(o.ledger.startsWith(o.home + path.sep), 'the fixed D5 ledger resolves inside the temporary home');
  assert.notEqual(o.ledger, realLedgerPath());
  assert.equal(o.fetch, 'QBTEST_OFFLINE');
  assert.equal(o.socket, 'QBTEST_OFFLINE');
  assert.equal(o.child, 'QBTEST_UNSANDBOXED', 'a node child given a bare env is refused');
  assert.equal(fs.realpathSync(o.sandboxedChild), fs.realpathSync(r.home), 'an inheriting child is sandboxed too');
  assert.ok(Math.abs(Date.parse(o.now) - Date.parse(D5_IN_WINDOW)) < 60e3 && Math.abs(o.nowMs - Date.parse(D5_IN_WINDOW)) < 60e3, 'simulated clock');
  assert.deepEqual(r.network.map(e => e.kind), ['fetch', 'socket']);
  assert.deepEqual(r.unsandboxed.map(e => e.kind), ['execFileSync']);
  assert.equal(r.realLedgerChanged, false);
  // the preload refuses to run at all without a temporary home
  const bare = spawnSync(process.execPath, ['--import', url('./kan143-sandbox-preload.mjs'), '-e', '1'], { env: { PATH: process.env.PATH }, encoding: 'utf8' });
  assert.equal(bare.status, 97);
  assert.match(bare.stderr, /QBTEST_HOME/);
});

// Narrow, structural exemption: a helper may import child_process only if its sole use is execFileSync('git', ...)
// (no shell, no node child, no network; it cannot reach the D5 ledger). baseline.js (KAN-146 #127) reads the 51ad541
// source from git history for the rollback drills. Any other child_process use in it fails this test.
const GIT_ONLY_HELPERS = new Set(['baseline.js']);
function gitOnly(src) {
  const imports = [...src.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"](?:node:)?child_process['"]/g)].map(m => m[1].split(',').map(s => s.trim()).filter(Boolean));
  if (imports.length !== 1 || imports[0].length !== 1 || imports[0][0] !== 'execFileSync') return false;
  if (/require\(\s*['"](?:node:)?child_process['"]\s*\)|import\(\s*['"](?:node:)?child_process['"]\s*\)/.test(src)) return false;
  const calls = [...src.matchAll(/execFileSync\s*\(\s*([^,)]+)/g)].map(m => m[1].trim());
  return calls.length > 0 && calls.every(a => a === "'git'" || a === '"git"');
}
test('11457: no cadence test starts a subprocess except through the sandbox helper', () => {
  const offenders = fs.readdirSync(TEST_DIR).filter(f => /\.(m?js|cjs)$/.test(f) && f !== 'kan143-sandbox.mjs' && f !== 'kan143-sandbox-preload.mjs')
    .filter(f => f !== path.basename(fileURLToPath(import.meta.url)))
    .filter(f => {
      const src = fs.readFileSync(path.join(TEST_DIR, f), 'utf8');
      if (!/['"](node:)?child_process['"]/.test(src)) return false;
      return !(GIT_ONLY_HELPERS.has(f) && gitOnly(src));
    });
  assert.deepEqual(offenders, [], 'these tests start subprocesses outside the sandbox');
});
test('11457: the git-only exemption is structural (a non-git or shell use would not be exempt)', () => {
  assert.equal(gitOnly("import { execFileSync } from 'node:child_process';\nconst g = a => execFileSync('git', a);"), true);
  assert.equal(gitOnly("import { execFileSync } from 'node:child_process';\nexecFileSync(process.execPath, ['-e','1']);"), false);
  assert.equal(gitOnly("import { execFileSync, spawn } from 'node:child_process';\nexecFileSync('git', []);"), false);
  assert.equal(gitOnly("import { execSync } from 'node:child_process';\nexecSync('git status');"), false);
  assert.equal(gitOnly("import { execFileSync } from 'node:child_process';\nexecFileSync('git', []); require('child_process');"), false);
});

test('11457 refusal case, deliberately UNCLEARED fixture: every owner switch and a dummy key, inside the simulated D5 window -> refused for want of clearance only, no ledger, no output, offline', () => {
  const out = path.join(sandbox({ now: D5_IN_WINDOW }).root, 'out');
  const r = runSandboxed([RUN_MJS, '--live', '--out', out], { env: LIVE_ENV, now: D5_IN_WINDOW, clearance: 'uncleared' });
  assert.equal(r.code, 3, r.stderr);
  assert.match(r.stderr, /live evaluation refused: no senior code clearance is recorded/);
  assert.doesNotMatch(r.stderr, /KAN143_EVAL_|window|already used|substitution/, 'every owner switch passed; only the clearance is missing');
  assert.equal(r.sandboxLedgerWritten, false, 'no ledger, even in the temporary home');
  assert.equal(fs.existsSync(path.join(out, 'result.json')), false);
  clean(r, 'uncleared CLI');
});

const POSITIVE = `
  import fs from 'node:fs';
  import { createLiveProvider, SENIOR_CODE_CLEARANCE, QBTEST_FIXTURE } from ${JSON.stringify(url('../eval/kan143/live-provider.mjs'))};
  import { executeBatch } from ${JSON.stringify(url('../eval/kan143/harness.mjs'))};
  import { recordedAnswer } from ${JSON.stringify(url('../eval/kan143/stubs.mjs'))};
  const pick = u => (u.includes('Math.floor') ? 'pr3' : u.includes('shipping: ship') ? 'pr2' : u.includes('test.skip') ? 'pr5' : 'pr4');
  const used = {}; const seen = { calls: 0, keys: new Set(), hosts: new Set() };
  // Fake transport: answers like the Messages API (HTTP 200, recorded text, end_turn, valid raw usage). No network.
  const fake = async (u, init) => {
    seen.calls++; seen.keys.add(init.headers['x-api-key'] === process.env.T_KEY); seen.hosts.add(new URL(u).host);
    const req = JSON.parse(init.body); const id = pick(req.messages[0].content); const k = used[id] = (used[id] ?? -1) + 1;
    const text = JSON.stringify(recordedAnswer(id, k));
    return new Response(JSON.stringify({ id: 'msg_fake', type: 'message', role: 'assistant', model: req.model, content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 3000, output_tokens: 600 } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const live = createLiveProvider(JSON.parse(process.env.T_ENV), { fetch: fake });
  const r = await executeBatch({ provider: live.provider, providerName: 'live', allowed: live.allowed, out: process.argv[1] });
  const ledger = fs.readFileSync(live.allowed.ledger_path, 'utf8').trim().split('\\n').map(l => JSON.parse(l).type);
  console.log(JSON.stringify({ fixture: QBTEST_FIXTURE, cleared: !!SENIOR_CODE_CLEARANCE, calls: seen.calls, keyed: [...seen.keys], hosts: [...seen.hosts], runs: r.runs.length, stopped: r.stopped, spent: r.spent_usd, ledger_path: live.allowed.ledger_path, ledger }));`;

test('11457 cleared positive path, CLEARED fixture: fake transport, simulated D5 time, temporary home -> six calls, ledger only in the temporary home, nothing on the network', () => {
  const sb = sandbox({ now: D5_IN_WINDOW });
  const out = path.join(sb.root, 'out');
  const r = node(POSITIVE, { now: D5_IN_WINDOW, clearance: 'cleared', argv: [out], env: { T_ENV: JSON.stringify(LIVE_ENV), T_KEY: KEY } });
  assert.equal(r.code, 0, r.stderr);
  const o = JSON.parse(r.stdout.trim().split('\n').at(-1));
  assert.equal(o.fixture, 'cleared'); assert.equal(o.cleared, true);
  assert.equal(o.calls, 6, 'all six attempts went to the fake transport');
  assert.deepEqual(o.keyed, [true], 'the dedicated key was handed to the transport (a placeholder)');
  assert.deepEqual(o.hosts, ['api.anthropic.com'], 'the Worker request shape, answered by the fake');
  assert.equal(o.runs, 6); assert.equal(o.stopped, null); assert.ok(o.spent > 0 && o.spent <= 0.5);
  assert.equal(o.ledger_path, r.sandboxLedger, 'the fixed D5 ledger, resolved inside the temporary home');
  assert.equal(o.ledger[0], 'open'); assert.equal(o.ledger.at(-1), 'close');
  assert.equal(o.ledger.filter(t => t === 'reserve').length, 6);
  assert.ok(fs.existsSync(path.join(out, 'sanitized.json')));
  clean(r, 'cleared positive path');
});

test('11457 worst case: the CLEARED CLI started by a test inside the simulated window with every switch and a dummy key is offline and writes only the temporary ledger', () => {
  const out = path.join(sandbox({ now: D5_IN_WINDOW }).root, 'out');
  const r = runSandboxed([RUN_MJS, '--live', '--out', out], { env: LIVE_ENV, now: D5_IN_WINDOW, clearance: 'cleared' });
  assert.equal(r.code, 4, r.stderr + r.stdout); // the batch ran and stopped on the first (refused) call
  assert.equal(r.network.length, 1, 'exactly one attempt, refused inside the process');
  assert.equal(r.network[0].kind, 'fetch');
  assert.match(r.network[0].target, /^https:\/\/api\.anthropic\.com\//);
  assert.equal(r.sandboxLedgerWritten, true, 'the ledger exists only in the temporary home');
  const ledger = fs.readFileSync(r.sandboxLedger, 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.deepEqual(ledger.map(e => e.type), ['open', 'reserve', 'settle', 'close']);
  assert.equal(ledger[2].billing, 'estimated');
  assert.deepEqual(r.unsandboxed, []);
  assert.equal(r.realLedgerChanged, false);
  assert.doesNotMatch(r.stdout + r.stderr + fs.readFileSync(r.sandboxLedger, 'utf8'), new RegExp(KEY));
});

test('11457: the whole KAN-143 and QB-36 test set passes with clearance SET and the clock INSIDE the D5 window, offline, never touching the real ledger', () => {
  const self = path.basename(fileURLToPath(import.meta.url));
  const files = fs.readdirSync(TEST_DIR).filter(f => /^kan143-.*\.test\.js$/.test(f) && f !== self).map(f => path.join(TEST_DIR, f));
  files.push(path.join(REPO, 'test', 'unit', 'qb36-legacy-proxy.test.js'));
  assert.ok(files.length >= 6, files.join(', '));
  const r = runSandboxed(['--test', '--test-reporter=tap', ...files], { now: D5_IN_WINDOW, clearance: 'cleared' });
  const summary = (r.stdout.match(/^# (tests|pass|fail) \d+$/gm) || []).join(', ');
  const failing = [...r.stdout.matchAll(/^\s*not ok \d+ - (.*)$/gm)].map(m => m[1]);
  assert.deepEqual(r.unsandboxed.map(e => `${e.kind} ${e.args.join(' ')}`), [], 'tests started children outside the sandbox');
  assert.deepEqual(r.network, [], 'tests reached for the network');
  assert.deepEqual(failing, [], `failing under simulated clearance inside the window (${summary})`);
  assert.equal(r.code, 0, summary);
  assert.equal(r.realLedgerChanged, false);
  assert.equal(fs.existsSync(realLedgerPath()), realLedgerBefore);
});
