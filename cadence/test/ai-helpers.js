// Fakes for the AI review tests (KAN-139/142). NO real model calls: every provider here is scripted,
// and the "API key" below is a placeholder string that is never sent anywhere.
import { readAiConfig } from '../worker/ai/config.js';
import { GlobalLedger } from '../worker/ai/ledger.js';
import { ProviderError } from '../worker/ai/provider.js';

export const FAKE_KEY = 'fake-key-for-tests-only';
export const ENABLED_ENV = {
  ANTHROPIC_API_KEY: FAKE_KEY, AI_APPROVED: 'yes',
  AI_CAP_USER_DAILY_USD: '1', AI_CAP_USER_DAILY_REVIEWS: '5', AI_CAP_GLOBAL_DAILY_USD: '10', AI_CAP_GLOBAL_MONTHLY_USD: '25',
};
// A signed-in GitHub user as deps.user looks after KAN-135 sign-in (login + numeric GitHub id).
export const GH_USER = Object.freeze({ id: 'octocat', name: 'The Octocat', github_id: 583231 });
export const GH_USER_2 = Object.freeze({ id: 'hubot', name: 'Hubot', github_id: 480938 });
export const FLOOR_LINE = '  return Math.floor(discounted + discounted * taxPct / 100) + shippingCents;';

// In-memory async storage (like DurableObjectStorage get/put), with an optional delay so
// concurrent callers really interleave.
export function memStorage({ delay = 0 } = {}) {
  const map = new Map();
  const wait = () => (delay ? new Promise(r => setTimeout(r, delay)) : Promise.resolve());
  return {
    map,
    async get(k) { await wait(); return map.has(k) ? structuredClone(map.get(k)) : undefined; },
    async put(k, v) { await wait(); map.set(k, structuredClone(v)); },
  };
}

const usage = (i = 1000, o = 200) => ({ input_tokens: i, output_tokens: o });
export const reply = (obj, u = usage()) => ({ text: typeof obj === 'string' ? obj : JSON.stringify(obj), usage: u, stop_reason: 'end_turn' });
export const failWith = (kind, status) => ({ throw: new ProviderError(kind, status) });

// Scripted provider: each complete() call consumes the next step.
export function fakeProvider(steps = []) {
  const calls = [];
  return {
    calls,
    async complete(req) {
      calls.push(req);
      const s = steps.shift();
      if (!s) throw new ProviderError('server', 500);
      const v = typeof s === 'function' ? s(req) : s;
      if (v.throw) throw v.throw;
      return v;
    },
  };
}

export function aiDeps({ env = ENABLED_ENV, steps = [], ledger, sleep } = {}) {
  const config = readAiConfig(env);
  const slept = [];
  return {
    config,
    provider: fakeProvider(steps),
    ledger: ledger || new GlobalLedger(memStorage(), config.caps),
    sleep: sleep || (async ms => { slept.push(ms); }),
    slept,
  };
}

// The scripted answer for the invoice-js fixture: C2 at risk, citing the Math.floor line (new side 6).
export function invoiceAnswer(over = {}) {
  return {
    criteria: [
      { criterion_id: 'C1', status: 'cannot-tell', finding: 'The diff adds shippingCents but no $50 threshold or $5.99 amount.', confidence: 'medium', citations: [{ file: 'src/invoice.js', line: 3, quote: 'function total(items, { discountPct = 0, taxPct = 0, shippingCents = 0 } = {}) {' }] },
      { criterion_id: 'C2', status: 'at-risk', finding: 'Tax is now floored with Math.floor instead of rounded half-up to the cent.', confidence: 'high', citations: [{ file: 'src/invoice.js', line: 6, quote: FLOOR_LINE.trim() }] },
      { criterion_id: 'C3', status: 'at-risk', finding: 'A new test is skipped with test.skip.', confidence: 'high', citations: [{ file: 'test/invoice.test.js', line: 5, quote: "test.skip('adds shipping after tax', () => assert.equal(total([{ cents: 1000, qty: 1 }], { taxPct: 10, shippingCents: 500 }), 1600));" }] },
    ],
    unrequested_changes: [
      { description: 'Rounding changed from Math.round (half-up) to Math.floor; no criterion asked for this.', citations: [{ file: 'src/invoice.js', line: 6, quote: FLOOR_LINE.trim() }] },
    ],
    prior_findings: [],
    ...over,
  };
}
