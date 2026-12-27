// KAN-146 senior 11257: service logs carry fixed event names and allowlisted codes only — never exception messages,
// stacks, OAuth error details, tokens, logins or request content. Synthetic markers only; fake GitHub, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import worker from '../worker/index.js';
import { setup, ORIGIN } from './ghfakes.js';
import { safeCode } from '../worker/log.js';

const MARKERS = ['SECRET_MARKER_12345', 'DIFF_MARKER', 'ghu_FAKEtoken0000000000', 'MarkerErrorName'];

async function capture(fn) {
  const logs = [];
  const orig = { log: console.log, warn: console.warn, error: console.error };
  for (const k of Object.keys(orig)) console[k] = (...a) => logs.push(a.map(x => (x instanceof Error ? `${x.name} ${x.message} ${x.stack}` : String(x))).join(' '));
  try { await fn(); } finally { Object.assign(console, orig); }
  return logs;
}
const clean = logs => { for (const l of logs) for (const m of MARKERS) assert.ok(!l.includes(m), `log line leaks ${m}: ${l}`); };
function markerError() {
  const e = new Error('boom SECRET_MARKER_12345 DIFF_MARKER ghu_FAKEtoken0000000000');
  e.name = 'MarkerErrorName'; e.code = 'Has Spaces SECRET_MARKER_12345'; e.detail = 'SECRET_MARKER_12345';
  return e;
}
const throwingEnv = name => Object.defineProperty({ CADENCE_ENV: 'test', FIXTURES: 'off', ASSETS: { fetch: async () => new Response('') } }, name, { get() { throw markerError(); }, enumerable: true });

test('auth catch block: fixed event name, no message/stack/name/code from the exception', async () => {
  const logs = await capture(async () => {
    const r = await worker.fetch(new Request(ORIGIN + '/auth/github/login'), throwingEnv('SESSION_SECRET'));
    assert.equal(r.status, 500);
  });
  assert.ok(logs.some(l => l.startsWith('cadence auth error')), logs.join('\n'));
  clean(logs);
});

test('webhook catch block: fixed event name, no message/stack/name/code from the exception', async () => {
  const logs = await capture(async () => {
    const r = await worker.fetch(new Request(ORIGIN + '/api/github/webhook', { method: 'POST', body: '{}' }), throwingEnv('GITHUB_WEBHOOK_SECRET'));
    assert.equal(r.status, 500);
  });
  assert.ok(logs.some(l => l.startsWith('cadence webhook error')), logs.join('\n'));
  clean(logs);
});

test('sign-in failure: the OAuth error detail never reaches the log; the allowlisted code does', async () => {
  const t = await setup();
  const inner = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const u = new URL(input instanceof Request ? input.url : input);
    if (u.pathname === '/login/oauth/access_token') return new Response(JSON.stringify({ error: 'SECRET_MARKER_12345' }), { status: 200, headers: { 'content-type': 'application/json' } });
    return inner(input, init);
  };
  try {
    const logs = await capture(async () => { const { callback } = await t.signIn(t.jar(), 'code-alice'); assert.equal(callback.status, 302); });
    assert.ok(logs.some(l => l.startsWith('cadence sign-in failed') && l.includes('oauth_exchange_failed')), logs.join('\n'));
    clean(logs);
  } finally { globalThis.fetch = inner; t.restore(); }
});

test('no console call in worker/ logs .stack, .message, .detail or a raw exception', () => {
  const dir = new URL('../worker/', import.meta.url);
  const files = [];
  const walk = d => { for (const f of readdirSync(d, { withFileTypes: true })) { if (f.isDirectory()) walk(new URL(f.name + '/', d)); else if (f.name.endsWith('.js')) files.push(new URL(f.name, d)); } };
  walk(dir);
  for (const f of files) {
    for (const line of readFileSync(f, 'utf8').split('\n')) {
      if (!/console\.(log|warn|error)\(/.test(line)) continue;
      assert.doesNotMatch(line, /\.stack|\.message|\.detail|\|\| e\)/, `${f.pathname.split('/worker/')[1]}: ${line.trim()}`);
    }
  }
});

// KAN-146 senior 11262: safeCode checked shape, not membership, so any lowercase marker (e.g. a private note slug)
// was logged unchanged. It must pass only a closed set of known internal codes.
test('11262: safeCode drops lowercase values that are not known internal codes', () => {
  for (const v of ['sample_private_note', 'my_secret_repo', 'acme_payroll', 'x', 'storage_failed_extra']) assert.equal(safeCode(v), null, v);
  for (const v of [undefined, null, 42, {}, 'Storage_Failed', 'storage-failed']) assert.equal(safeCode(v), null, String(v));
});

test('11262: safeCode keeps the known internal codes the worker logs', () => {
  for (const v of ['storage_failed', 'storage_unsupported', 'internal', 'github_unreachable', 'github_rate_limited', 'oauth_exchange_failed',
    'sign_in_failed', 'github_user_failed', 'provider_error', 'provider_refused', 'provider_timeout', 'malformed_output']) assert.equal(safeCode(v), v, v);
});

test('11262: every code literal the worker throws or returns is in the closed set (no silent drop of a new code)', () => {
  const dir = new URL('../worker/', import.meta.url);
  const files = readdirSync(dir, { recursive: true }).filter((f) => String(f).endsWith('.js')).map((f) => readFileSync(new URL(String(f), dir), 'utf8')).join('\n');
  const codes = new Set();
  for (const re of [/new (?:StoreError|GhError|HttpError)\(\d{3}, ?'([a-z_]+)'/g, /\bfail\(\d{3}, ?'([a-z_]+)'/g, /\bcode: ?'([a-z_]+)'/g, /\breason: ?'([a-z_]+)'/g, /: '(provider_[a-z_]+)'/g]) for (const m of files.matchAll(re)) codes.add(m[1]);
  assert.ok(codes.size > 40, `found ${codes.size} codes`);
  for (const c of codes) assert.equal(safeCode(c), c, `${c} missing from the closed set`);
});
