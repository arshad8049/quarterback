// KAN-143 live adapter: the ONE QB-36 exception outside the Worker (senior 11417 finding 4, approved in design for
// exactly this file, in a separately reviewed change). No directory exemption: test/unit/qb36-legacy-proxy.test.js
// pins the exact importer set of worker/ai/provider.js to {this file, worker/ai/routes.js}, and pins this file's only
// importer to eval/kan143/run.mjs (--live). Nothing in the Worker, UI or CI reaches it.
//
// It builds the Worker's own Anthropic provider (same request shape, no SDK) for the delegated D5 batch, and refuses
// unless BOTH hold:
//   1. SENIOR_CODE_CLEARANCE names the senior's explicit code clearance of the corrected harness and this adapter.
//      It is null in this change; recording it is a one-line, reviewed commit after that clearance.
//   2. assertLiveAllowed() passes: every owner D5 switch in the owner's shell, inside the fixed D5 window, the
//      dedicated non-shared evaluation key, the pricing re-read on the day, and an unused single-use ledger path.
// The key is read here and passed straight to the provider; it is never returned, logged or recorded.
// Senior 11438: the Worker provider is reached only through the eval-only strictEvalProvider, which reads the whole
// body under the pinned deadline and returns the RAW usage before the Worker provider's coercion; the harness bills
// anything that is not strictly valid at the full reservation and stops. worker/ai/provider.js is unchanged. The
// ledger is the fixed D5 ledger from assertLiveAllowed; this adapter never chooses one.
// Worker runtime caps, idempotency and the AI switch are untouched.
import { anthropicProvider } from '../../worker/ai/provider.js';
import { ProviderError } from '../../worker/ai/errors.js';
import { MODEL } from '../../worker/ai/config.js';
import { assertLiveAllowed, loadPlan, strictEvalProvider } from './harness.mjs';

export const SENIOR_CODE_CLEARANCE = 'KAN-143 senior code clearance 11457 (#121 05cf6fd, #126 535c547)';

export function createLiveProvider(env = {}, { now = new Date(), fetch } = {}) {
  const reasons = [];
  if (!SENIOR_CODE_CLEARANCE) reasons.push('no senior code clearance is recorded for the KAN-143 harness and live adapter (SENIOR_CODE_CLEARANCE)');
  let allowed = null;
  try { allowed = assertLiveAllowed(env, now); } catch (e) { if (e.code !== 'live_refused') throw e; reasons.push(...e.reasons); }
  if (reasons.length) { const e = new Error('live evaluation refused: ' + reasons.join('; ')); e.code = 'live_refused'; e.reasons = reasons; throw e; }
  const { plan } = loadPlan();
  const inner = strictEvalProvider(anthropicProvider, { apiKey: env.KAN143_EVAL_API_KEY, send: fetch || globalThis.fetch.bind(globalThis), timeoutMs: plan.timeout_ms });
  const end = Date.parse(allowed.window.end);
  return {
    allowed,
    provider: {
      usage_fidelity: 'raw', // the usage it returns is the body's own, read by strictEvalProvider
      // The harness checks window, remaining time, reserve, pins and the ledger before this is called; the adapter
      // repeats the two checks it can make on its own, so a wrong caller still cannot send.
      async complete(req) {
        if (req?.model !== MODEL || req.model !== plan.model) throw new ProviderError('bad_request');
        if (Date.now() + plan.timeout_ms > end) throw new ProviderError('bad_request');
        return inner.complete(req);
      },
    },
  };
}
