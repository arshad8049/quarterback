/**
 * QB-36 — no unauthenticated route may reach a paid upstream API.
 *
 * The legacy Netlify compile proxy forwarded any POST to api.anthropic.com
 * when QB_PROXY_SECRET was unset. It had no remaining callers and was
 * removed; this test keeps it (and any similar proxy) from coming back.
 */

const { test } = require('node:test');
const assert   = require('node:assert/strict');
const fs       = require('fs');
const path     = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const SKIP = new Set(['node_modules', '.git', 'test', 'devudu_docs', 'docs', 'bench']);

// What deploys is what the repository tracks: scan git-tracked source files only,
// so local worktrees (e.g. .claude/worktrees/…), caches and untracked scratch
// never count. Same skips as before.
function sourceFiles() {
  return execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter(Boolean)
    .filter((f) => !f.split('/').some((seg) => SKIP.has(seg)) && /\.(js|mjs|cjs|ts)$/.test(f))
    .map((f) => path.join(ROOT, f));
}

test('the legacy compile proxy and its routing are gone', () => {
  assert.ok(!fs.existsSync(path.join(ROOT, 'netlify', 'functions', 'compile.js')));
  const toml = fs.existsSync(path.join(ROOT, 'netlify.toml')) ? fs.readFileSync(path.join(ROOT, 'netlify.toml'), 'utf8') : '';
  assert.ok(!/\[functions\]/.test(toml), 'netlify.toml still deploys functions');
  assert.ok(!/\.netlify\/functions/.test(toml), 'netlify.toml still routes /api to functions');
});

// Files that may name the host only as egress-policy data (QB-02 §4.3: the
// sandbox proxy's allowlist). Each must make no network requests itself.
const POLICY_ONLY = new Set([path.join('lib', 'sandbox', 'egress.js')]);

// Exception reviewed under KAN-139: authenticated, owner-approved (AI_APPROVED), capped; pending senior ruling F (KAN-131).
// Exactly one file may name the host to make requests: the Cadence AI provider. The next test proves it is
// reachable only through the gate that refuses guests (no GitHub sign-in) even with every env switch on.
const CADENCE_AI_PROVIDER = path.join('cadence', 'worker', 'ai', 'provider.js');
const CADENCE_AI_ROUTES = path.join('cadence', 'worker', 'ai', 'routes.js');

test('no deployed code forwards requests to the Anthropic API', () => {
  const hits = sourceFiles().filter(f => fs.readFileSync(f, 'utf8').includes('api.anthropic.com'));
  const rel = hits.map(f => path.relative(ROOT, f));
  assert.deepEqual(rel.filter(f => !POLICY_ONLY.has(f) && f !== CADENCE_AI_PROVIDER), []);
  for (const f of rel.filter(f => POLICY_ONLY.has(f))) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    assert.doesNotMatch(src, /\bfetch\s*\(|require\(['"](https?|net|tls|undici)['"]\)/, `${f} must not make network requests`);
  }
});

// KAN-143 senior 11417 finding 4: ONE further exception, for exactly this file (no directory exemption). It is the
// isolated evaluation's live adapter; it refuses without senior code clearance and every owner D5 switch. routes.js
// stays the sole RUNTIME importer.
const KAN143_LIVE_ADAPTER = path.join('cadence', 'eval', 'kan143', 'live-provider.mjs');
const KAN143_RUNNER = path.join('cadence', 'eval', 'kan143', 'run.mjs');
const PROVIDER_IMPORTERS = [KAN143_LIVE_ADAPTER, CADENCE_AI_ROUTES]; // git ls-files order

// Every import/require specifier in `src` (static, dynamic with a literal, re-export, require).
const SPEC = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+|\bexport\s*\*\s*from\s*)['"`]([^'"`]+)['"`]/gm;
const specifiers = (src) => [...src.matchAll(SPEC)].map(m => m[1]);
// Files (repo-relative) whose imports RESOLVE to `target` (a repo-relative path), so .js, .mjs, .cjs, ./x and ../x all count.
function importersOf(target, files) {
  return files.filter(f => f !== target).filter(f => {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    return specifiers(src).some(sp => sp.startsWith('.') && [sp, sp + '.js', sp + '.mjs'].some(c => path.normalize(path.join(path.dirname(f), c)) === target));
  });
}
const trackedRel = () => sourceFiles().map(f => path.relative(ROOT, f));

test('KAN-143 11417: the provider importer set is exact (routes.js + the one eval adapter), and a third importer is rejected', () => {
  assert.deepEqual(importersOf(CADENCE_AI_PROVIDER, trackedRel()), PROVIDER_IMPORTERS);
  // The detector itself: a synthetic third importer (in a scratch file under the repo root, never committed) is caught,
  // whatever its extension or specifier form.
  const dir = fs.mkdtempSync(path.join(ROOT, 'cadence', 'eval', '.qb36-tmp-'));
  try {
    const forms = {
      'a.mjs': "import { anthropicProvider } from '../../worker/ai/provider.js';",
      'b.js': "const p = await import('../../worker/ai/provider.js');",
      'c.cjs': "const p = require('../../worker/ai/provider');",
      'd.mjs': "export * from '../../worker/ai/provider.js';",
    };
    for (const [name, src] of Object.entries(forms)) {
      const rel = path.relative(ROOT, path.join(dir, name));
      fs.writeFileSync(path.join(ROOT, rel), src);
      const found = importersOf(CADENCE_AI_PROVIDER, [...trackedRel(), rel]);
      assert.ok(found.includes(rel), `${name} must be detected as an importer`);
      assert.notDeepEqual(found, PROVIDER_IMPORTERS, `${name}: a third importer must fail the exact-set check`);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('KAN-143 11417: no directory exemption, and the adapter names no host and calls no fetch itself', () => {
  for (const f of trackedRel().filter(f => f.startsWith(path.join('cadence', 'eval') + path.sep) && f !== KAN143_LIVE_ADAPTER)) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    assert.ok(!specifiers(src).some(sp => /(^|\/)provider(\.m?js)?$/.test(sp)), `${f} must not import the paid provider`);
  }
  const src = fs.readFileSync(path.join(ROOT, KAN143_LIVE_ADAPTER), 'utf8');
  assert.deepEqual(specifiers(src).filter(sp => /provider/.test(sp)), ['../../worker/ai/provider.js']);
  assert.doesNotMatch(src, /https?:\/\//);
  assert.doesNotMatch(src, /\bfetch\s*\(/);
  assert.doesNotMatch(src, /api\.anthropic\.com/);
});

test('KAN-143 11417: no Worker, UI or CI entry reaches the eval adapter; only the eval CLI imports it', () => {
  assert.deepEqual(importersOf(KAN143_LIVE_ADAPTER, trackedRel()), [KAN143_RUNNER]);
  const harness = path.join('cadence', 'eval', 'kan143', 'harness.mjs');
  const runtime = trackedRel().filter(f => /^cadence\/(worker|public|test-ui)\//.test(f.split(path.sep).join('/')));
  for (const f of runtime) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    assert.doesNotMatch(src, /eval\/kan143|live-provider/, `${f} must not reference the eval adapter`);
  }
  assert.deepEqual(importersOf(harness, runtime), []);
  // Workers config: the deployed entry is the Worker, never eval/.
  const toml = fs.readFileSync(path.join(ROOT, 'cadence', 'wrangler.toml'), 'utf8');
  assert.match(toml, /^main\s*=\s*"worker\//m);
  assert.doesNotMatch(toml, /eval\//);
  // CI: no workflow runs the kan143 eval CLI or sets its live switch / key.
  const wf = path.join(ROOT, '.github', 'workflows');
  for (const f of fs.readdirSync(wf)) {
    const y = fs.readFileSync(path.join(wf, f), 'utf8');
    assert.doesNotMatch(y, /eval\/kan143|live-provider|KAN143_EVAL_(LIVE|API_KEY)/, `${f} must not run the live evaluation`);
  }
});

// 11457: the refusal case runs against a deliberately UNCLEARED fixture of the adapter (cadence/test/kan143-clearance-loader.mjs
// loads it with SENIOR_CODE_CLEARANCE = null and nothing else changed), so it holds whatever the shipping constant is and
// never depends on that constant being null. The shipping guard itself has no test override.
test('KAN-143 11417/11457: the eval adapter (UNCLEARED fixture) refuses by default and without every owner switch, and nothing is fetched', async () => {
  const { pathToFileURL } = require('url');
  require('node:module').register(pathToFileURL(path.join(ROOT, 'cadence', 'test', 'kan143-clearance-loader.mjs')).href, pathToFileURL(__filename), { data: { clearance: 'uncleared' } });
  const live = await import(pathToFileURL(path.join(ROOT, KAN143_LIVE_ADAPTER)).href);
  assert.equal(live.QBTEST_FIXTURE, 'uncleared', 'the deliberately uncleared fixture is loaded (never the shipping constant)');
  let fetched = 0;
  const spy = async () => { fetched++; throw new Error('no network in this test'); };
  const realFetch = globalThis.fetch; globalThis.fetch = spy;
  try {
    assert.equal(live.SENIOR_CODE_CLEARANCE, null, 'the fixture carries no clearance');
    const refusedWith = (env, now) => { try { live.createLiveProvider(env, { now, fetch: spy }); return null; } catch (e) { assert.equal(e.code, 'live_refused'); return e.reasons; } };
    // by default (no env at all)
    const bare = refusedWith({}, new Date('2026-12-31T16:10:00Z'));
    assert.ok(bare.some(r => /code clearance/.test(r)));
    assert.ok(bare.some(r => /KAN143_EVAL_LIVE/.test(r)));
    // every owner switch set, inside the D5 window: still refused for want of code clearance only
    // 11438: the D5 ledger is fixed in code (never chosen by env); if it was already used on this machine, that reason is expected too
    const harness = await import(pathToFileURL(path.join(ROOT, 'cadence', 'eval', 'kan143', 'harness.mjs')).href);
    const LEDGER = harness.d5LedgerPath(); const ledgerBefore = fs.existsSync(LEDGER);
    const env = {
      KAN143_EVAL_LIVE: 'yes', KAN143_EVAL_MAX_USD: '0.50', KAN143_EVAL_STOP: 'first-failure',
      KAN143_EVAL_WINDOW_START: '2026-12-31T16:00:00Z', KAN143_EVAL_WINDOW_END: '2026-12-31T17:00:00Z',
      KAN143_EVAL_API_KEY: 'placeholder-not-a-key', KAN143_EVAL_PRICING_CONFIRMED: '2026-12-31',
    };
    const other = r => !/code clearance/.test(r) && !(ledgerBefore && /already used/.test(r));
    assert.deepEqual(refusedWith(env, new Date('2026-12-31T16:10:00Z')).filter(other), []);
    // 11438: a caller-chosen ledger path is refused (path substitution)
    assert.ok(refusedWith({ ...env, KAN143_EVAL_LEDGER: path.join(require('os').tmpdir(), 'qb36-other.jsonl') }, new Date('2026-12-31T16:10:00Z')).some(r => /substitution/.test(r)));
    // each owner switch missing is named, independently of the clearance
    for (const k of Object.keys(env)) {
      const { [k]: _, ...rest } = env;
      const reasons = refusedWith(rest, new Date('2026-12-31T16:10:00Z'));
      assert.ok(reasons.some(other), `${k} missing must be refused on its own`);
    }
    // outside the window (no rollover)
    assert.ok(refusedWith(env, new Date('2027-01-01T16:10:00Z')).some(r => /D5 window/.test(r)));
    assert.equal(fs.existsSync(LEDGER), ledgerBefore, 'a refused start writes no ledger');
    assert.equal(fetched, 0, 'no request left the process');
  } finally { globalThis.fetch = realFetch; }
});

// 11457: the shipping switch is exactly one line, `null` (off) or one non-empty string literal naming the clearance, so
// the activation is a single reviewed one-line diff and no test asserts which of the two it is.
test('KAN-143 11457: the shipping SENIOR_CODE_CLEARANCE is one line, null or a single non-empty string literal', () => {
  const src = fs.readFileSync(path.join(ROOT, KAN143_LIVE_ADAPTER), 'utf8');
  const lines = src.split('\n').filter(l => /SENIOR_CODE_CLEARANCE\s*=/.test(l));
  assert.equal(lines.length, 1, 'assigned exactly once');
  assert.match(lines[0], /^export const SENIOR_CODE_CLEARANCE = (null|'[^'\\]+');$/);
  assert.doesNotMatch(src, /process\.env\.[A-Z_]*CLEARANCE|QBTEST_/, 'no environment or test override of the clearance in the shipping adapter');
});

test('KAN-139 exception: the Cadence AI provider is imported only by the AI routes, whose gate refuses guests', async () => {
  const { pathToFileURL } = require('url');
  // (a) routes.js is the sole RUNTIME importer of provider.js (the other importer is the KAN-143 eval adapter, above)
  const importers = importersOf(CADENCE_AI_PROVIDER, trackedRel()).filter(f => f !== KAN143_LIVE_ADAPTER);
  assert.deepEqual(importers, [CADENCE_AI_ROUTES]);
  // (b) with every env switch on, a guest is refused and nothing is fetched
  const realFetch = globalThis.fetch;
  let fetched = 0;
  const spy = async () => { fetched++; throw new Error('no network in this test'); };
  globalThis.fetch = spy;
  try {
    const routes = await import(pathToFileURL(path.join(ROOT, CADENCE_AI_ROUTES)).href);
    const domain = await import(pathToFileURL(path.join(ROOT, 'cadence', 'worker', 'domain.js')).href);
    const usage = { idFromName: (n) => ({ n }), get: () => ({ fetch: async () => Response.json({ ok: true }) }) };
    const env = {
      ANTHROPIC_API_KEY: 'placeholder-not-a-key', AI_APPROVED: 'yes', USAGE: usage,
      AI_CAP_USER_DAILY_USD: '1', AI_CAP_USER_DAILY_REVIEWS: '5', AI_CAP_GLOBAL_DAILY_USD: '10', AI_CAP_GLOBAL_MONTHLY_USD: '25',
    };
    for (const guest of [undefined, null, { id: 'guest' }]) {
      const gate = routes.aiGate(env, guest);
      assert.equal(gate.enabled, false);
      assert.ok(gate.reasons.some(r => r.code === 'sign_in_required'));
      assert.equal(routes.makeAiDeps(env, guest, { fetch: spy }).provider, null, 'no provider object for a guest');
    }
    // the endpoint itself, on a guest workspace
    let n = 0; let k = 0;
    const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
    const deps = {
      now: () => new Date(Date.parse('2026-12-23T10:00:00Z') + (n++) * 1000).toISOString(),
      randomId: () => { let x = ++k; let s = ''; for (let i = 0; i < 12; i++) { s = B32[x % 32] + s; x = Math.floor(x / 32); } return s; },
      fetchGitHub: spy, fixtures: true, env: 'test', ai: routes.makeAiDeps(env, undefined, { fetch: spy }),
    };
    const state = domain.newState('ws_guard', '2026-12-23T09:00:00.000Z');
    const seeded = await domain.route(state, { method: 'POST', path: '/api/fixtures/seed' }, deps);
    assert.equal(seeded.status, 200);
    const r = await domain.route(state, { method: 'POST', path: `/api/reviews/${seeded.json.review_id}/ai` }, deps);
    assert.equal(r.status, 403);
    assert.equal(r.json.error.code, 'sign_in_required');
    assert.equal(fetched, 0, 'no request left the process');
  } finally { globalThis.fetch = realFetch; }
});
