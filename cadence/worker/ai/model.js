// KAN-152 Stage 0: the ReviewModel interface. Review logic (review.js prompt + validation, routes.js run/cost/ledger)
// talks to a model only through this shape, so the provider can change (Anthropic today; Workers AI or a self-hosted
// vLLM Qwen later) without touching review code.
//
//   interface ReviewModel {
//     complete(req: { model, max_tokens, system, user, schema }, meta?): Promise<{
//       text: string,                                  // the model's answer; the JSON object (OUTPUT_SCHEMA)
//       usage: { input_tokens: number, output_tokens: number, ...optional cache counters },
//       stop_reason: 'end_turn' | 'max_tokens' | 'refusal' | string | null,
//     }>
//     // throws ProviderError(kind) with kind in rate_limited | server | timeout | bad_request | auth | refused | bad_response
//   }
//
// `meta` is an optional second argument that real providers ignore (the offline eval passes the case to its fakes).
//
// Wiring today: the Worker builds ONLY the Anthropic provider, exactly as before. Other kinds have adapters
// (providers/workers-ai.js, providers/openai-compatible.js) that are unit-tested with fakes but deliberately NOT
// selectable in the Worker until an owner decision and a passing eval (cadence/eval/README.md): asking for one throws.

export const REVIEW_MODEL_KINDS = ['anthropic', 'workers-ai', 'openai-compatible'];

export function assertReviewModel(p) {
  if (!p || typeof p !== 'object' || typeof p.complete !== 'function') throw new TypeError('not a ReviewModel: complete(req) is required');
  return p;
}

// env.CADENCE_REVIEW_MODEL is reserved for Stage 1; unset (today, every environment) means "anthropic".
// The Anthropic constructor is passed in by routes.js: the QB-36 guard (test/unit/qb36-legacy-proxy.test.js) allows only
// the gated AI routes to import provider.js, the one module that names the paid host.
export function createReviewModel(env = {}, config = {}, { fetch, anthropic } = {}) {
  const kind = env.CADENCE_REVIEW_MODEL ? String(env.CADENCE_REVIEW_MODEL) : 'anthropic';
  if (kind !== 'anthropic') throw new Error(`review model "${kind}" is not wired in the Worker yet (KAN-152 Stage 1 needs an owner decision and a passing eval)`);
  if (typeof anthropic !== 'function') throw new Error('createReviewModel needs the Anthropic provider constructor (routes.js passes it)');
  return assertReviewModel(anthropic({ apiKey: env.ANTHROPIC_API_KEY, timeoutMs: config.timeout_ms, ...(fetch ? { fetch } : {}) }));
}
