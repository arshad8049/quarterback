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

test('KAN-139 exception: the Cadence AI provider is imported only by the AI routes, whose gate refuses guests', async () => {
  const { pathToFileURL } = require('url');
  // (a) only cadence/worker/ai/routes.js imports provider.js
  const importers = sourceFiles().map(f => path.relative(ROOT, f)).filter(f => f !== CADENCE_AI_PROVIDER)
    .filter(f => /(?:from\s*|import\s*\(\s*|require\s*\(\s*)['"][^'"]*provider(?:\.js)?['"]/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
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
