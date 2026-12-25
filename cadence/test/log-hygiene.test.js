// KAN-146 senior 11257: service logs carry fixed event names and allowlisted codes only — never exception messages,
// stacks, OAuth error details, tokens, logins or request content. Synthetic markers only; fake GitHub, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import worker from '../worker/index.js';
import { setup, ORIGIN } from './ghfakes.js';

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
