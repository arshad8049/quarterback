// KAN-146 C1: the AI-off-for-beta state. CADENCE_BETA_NO_AI = "yes" (a plain var in [env.production.vars]) switches AI
// review off for every user, whatever the other switches say, and /api/ai + /api/session report it so the UI can say so.
// Scripted fakes only: no real model call, no real key, no network (a fetch spy proves nothing is fetched).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { harness } from './helpers.js';
import { aiDeps, ENABLED_ENV, GH_USER, memStorage, reply, invoiceAnswer } from './ai-helpers.js';
import { readAiConfig, BETA_NO_AI_ENV } from '../worker/ai/config.js';
import { makeAiDeps, aiGate } from '../worker/ai/routes.js';
import { Workspace } from '../worker/index.js';

const BETA = { [BETA_NO_AI_ENV]: 'yes' };
const fakeUsage = () => ({ idFromName: n => ({ n }), get: () => ({ fetch: async () => Response.json({ ok: true, today_usd: 0, month_usd: 0, pending_usd: 0 }) }) });
const ALL_ON = { ...ENABLED_ENV, USAGE: fakeUsage() };

function spyFetch() {
  const calls = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (u) => { calls.push(String(u && u.url ? u.url : u)); throw new Error('no network in tests'); };
  return { calls, restore: () => { globalThis.fetch = real; } };
}

test('C1 config: CADENCE_BETA_NO_AI="yes" turns AI off even with every switch on; beta_off is reported; exact "yes" only', () => {
  assert.equal(BETA_NO_AI_ENV, 'CADENCE_BETA_NO_AI');
  const c = readAiConfig({ ...ENABLED_ENV, ...BETA });
  assert.equal(c.enabled, false);
  assert.equal(c.beta_off, true);
  assert.equal(c.reasons[0].code, 'beta_off');
  assert.equal(c.reasons.length, 1, 'with every other switch on, the beta flag is the only reason');
  for (const v of [undefined, '', 'no', 'YES', 'true', '1']) {
    const x = readAiConfig({ ...ENABLED_ENV, [BETA_NO_AI_ENV]: v });
    assert.equal(x.beta_off, false, JSON.stringify(v));
    assert.equal(x.enabled, true, `AI stays on with ${JSON.stringify(v)}`);
  }
  // flag off: the AI-off-awaiting-approval reasons are unchanged
  assert.deepEqual(readAiConfig({}).reasons.map(r => r.code), ['no_api_key', 'not_approved', 'cap_missing', 'cap_missing', 'cap_missing', 'cap_missing']);
  assert.equal(readAiConfig({}).beta_off, false);
});

test('C1 makeAiDeps: beta mode never constructs a provider for a signed-in user with every switch on; no fetch at all', () => {
  const spy = spyFetch();
  let fetched = 0;
  try {
    const d = makeAiDeps({ ...ALL_ON, ...BETA }, GH_USER, { fetch: async () => { fetched++; throw new Error('no network'); } });
    assert.equal(d.provider, null);
    assert.deepEqual(d.reasons.map(r => r.code), ['beta_off']);
    assert.equal(aiGate({ ...ALL_ON, ...BETA }, GH_USER).enabled, false);
    assert.ok(makeAiDeps(ALL_ON, GH_USER, { fetch: async () => { fetched++; } }).provider, 'staging-like env (flag off) still builds one');
  } finally { spy.restore(); }
  assert.equal(fetched, 0);
  assert.deepEqual(spy.calls, []);
});

test('C1 routes: GET /api/ai exposes beta_off; POST /api/reviews/:id/ai is refused before any provider or fetch', async () => {
  const spy = spyFetch();
  try {
    // even a scripted provider handed in is never called
    const ai = aiDeps({ env: { ...ENABLED_ENV, ...BETA }, steps: [reply(invoiceAnswer())] });
    const h = harness({ user: GH_USER, ai });
    await h.call('POST', '/api/fixtures/seed');
    const s = (await h.call('GET', '/api/ai')).json.ai;
    assert.equal(s.beta_off, true);
    assert.equal(s.enabled, false);
    const r = await h.call('POST', `/api/reviews/${h.state.reviews[0].id}/ai`);
    assert.equal(r.status, 403);
    assert.equal(r.json.error.code, 'ai_disabled');
    assert.ok(r.json.error.reasons.some(x => x.code === 'beta_off'));
    assert.equal(ai.provider.calls.length, 0);
    // the Worker wiring: real makeAiDeps, real (unbuilt) provider
    const real = makeAiDeps({ ...ALL_ON, ...BETA }, GH_USER);
    const h2 = harness({ user: GH_USER, ai: real });
    await h2.call('POST', '/api/fixtures/seed');
    const r2 = await h2.call('POST', `/api/reviews/${h2.state.reviews[0].id}/ai`);
    assert.equal(r2.status, 403);
    // flag off: /api/ai says beta_off false and the enabled state is unchanged
    const on = harness({ user: GH_USER, ai: aiDeps() });
    const s3 = (await on.call('GET', '/api/ai')).json.ai;
    assert.equal(s3.beta_off, false);
    assert.equal(s3.enabled, true);
    assert.equal((await harness().call('GET', '/api/ai')).json.ai.beta_off, false);
  } finally { spy.restore(); }
  assert.deepEqual(spy.calls, [], 'no fetch to the model host (or anywhere)');
});

test('C1 Workspace DO: /api/ai and /api/session report the beta flag; a review run makes no fetch', async () => {
  const spy = spyFetch();
  try {
    const mk = (env) => {
      const ctx = { storage: memStorage() };
      ctx.storage.list = async () => new Map();
      ctx.storage.delete = async () => true;
      ctx.storage.setAlarm = async () => {};
      ctx.storage.getAlarm = async () => null;
      ctx.storage.deleteAlarm = async () => {};
      return new Workspace(ctx, { FIXTURES: 'on', ...env });
    };
    const H = { 'x-cadence-workspace': 'ws_0011223344556677' };
    const d = mk({ ...ALL_ON, ...BETA, CADENCE_ENV: 'production' });
    const sess = await (await d.fetch(new Request('https://do/api/session', { headers: H }))).json();
    assert.equal(sess.ai_beta_off, true);
    const ai = (await (await d.fetch(new Request('https://do/api/ai', { headers: H }))).json()).ai;
    assert.equal(ai.beta_off, true);
    assert.equal(ai.enabled, false);
    await d.fetch(new Request('https://do/api/fixtures/seed', { method: 'POST', headers: H }));
    const id = (await (await d.fetch(new Request('https://do/api/reviews', { headers: H }))).json()).reviews[0].id;
    const r = await d.fetch(new Request(`https://do/api/reviews/${id}/ai`, { method: 'POST', headers: H }));
    assert.equal(r.status, 403);
    const off = mk({ CADENCE_ENV: 'staging' });
    assert.equal((await (await off.fetch(new Request('https://do/api/session', { headers: H }))).json()).ai_beta_off, false);
  } finally { spy.restore(); }
  assert.ok(!spy.calls.some(u => /anthropic\.com/.test(u)), 'no fetch to the model host');
  assert.deepEqual(spy.calls, []);
});

test('C1 wrangler.toml: production and staging set CADENCE_BETA_NO_AI = "yes" (KAN-146 11364); dev does not', () => {
  const text = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  const section = (name) => {
    const lines = text.split('\n');
    const i = lines.findIndex(l => l.trim() === `[${name}]`);
    if (i < 0) return '';
    const j = lines.findIndex((l, k) => k > i && /^\s*\[/.test(l));
    return lines.slice(i + 1, j < 0 ? undefined : j).filter(l => !l.trim().startsWith('#')).join('\n');
  };
  assert.match(section('env.production.vars'), /^CADENCE_BETA_NO_AI\s*=\s*"yes"/m);
  assert.match(section('env.staging.vars'), /^CADENCE_BETA_NO_AI\s*=\s*"yes"/m);
  assert.doesNotMatch(section('vars'), /CADENCE_BETA_NO_AI/);
});
