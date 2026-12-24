// AI review switch (KAN-139/142). Paid inference is NOT approved: the engine stays disabled unless
// ALL of these hold: env.ANTHROPIC_API_KEY is set, env.AI_APPROVED === "yes" (set by the owner),
// and all four caps are set to positive numbers. The Worker adds one more: the USAGE ledger DO is bound.
// The key value never leaves this module's caller (it is not part of the returned config).

export const MODEL = 'claude-sonnet-5-5';

// Placeholders the owner was offered. PROPOSED, NOT APPROVED: they are shown in the UI as
// "proposed — awaiting owner approval" and never switch the engine on by themselves.
export const PROPOSED_CAPS = Object.freeze({ user_daily_usd: 1, user_daily_reviews: 5, global_daily_usd: 10, global_monthly_usd: 25 });
export const FREE_ALLOWANCE = Object.freeze({ reviews_per_month: 5, status: 'proposed' });
export const CAPS_LABEL = 'proposed — awaiting owner approval';

export const CAP_ENV = Object.freeze({
  user_daily_usd: 'AI_CAP_USER_DAILY_USD',
  user_daily_reviews: 'AI_CAP_USER_DAILY_REVIEWS',
  global_daily_usd: 'AI_CAP_GLOBAL_DAILY_USD',
  global_monthly_usd: 'AI_CAP_GLOBAL_MONTHLY_USD',
});

// KAN-146 C1: the public beta runs with AI review off for everyone. CADENCE_BETA_NO_AI === "yes" (a plain var in
// [env.production.vars]) closes the gate whatever the other switches say, and /api/ai + /api/session report beta_off
// so the UI says "AI review is off for this beta" instead of "awaiting approval". Unset (staging, dev): no change.
export const BETA_NO_AI_ENV = 'CADENCE_BETA_NO_AI';
export const betaNoAi = (env = {}) => env[BETA_NO_AI_ENV] === 'yes';

const DEFAULTS = { max_input_tokens: 60000, max_output_tokens: 8000, timeout_ms: 90000 };

function positive(v) {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const s = String(v).trim();
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : null;
}
function intOr(v, d, min, max) {
  const n = positive(v);
  return n != null && Number.isInteger(n) && n >= min && n <= max ? n : d;
}

// Caps only (the global ledger DO reads these from its own env).
export function readCaps(env = {}) {
  const caps = {};
  const missing = [];
  for (const [k, name] of Object.entries(CAP_ENV)) {
    const n = positive(env[name]);
    if (n == null || (k === 'user_daily_reviews' && !Number.isInteger(n))) missing.push({ code: 'cap_missing', env: name, message: `${name} is not set to a positive ${k === 'user_daily_reviews' ? 'whole number' : 'number'} (proposed: ${PROPOSED_CAPS[k]}).` });
    else caps[k] = n;
  }
  return missing.length ? { caps: null, missing } : { caps, missing };
}

export function readAiConfig(env = {}) {
  const reasons = [];
  const beta_off = betaNoAi(env);
  if (beta_off) reasons.push({ code: 'beta_off', env: BETA_NO_AI_ENV, message: 'CADENCE_BETA_NO_AI is "yes": AI review is off for this beta.' });
  if (typeof env.ANTHROPIC_API_KEY !== 'string' || !env.ANTHROPIC_API_KEY.trim()) reasons.push({ code: 'no_api_key', message: 'ANTHROPIC_API_KEY is not set.' });
  if (env.AI_APPROVED !== 'yes') reasons.push({ code: 'not_approved', message: 'AI_APPROVED is not "yes": the owner has not approved paid inference.' });
  const { caps, missing } = readCaps(env);
  reasons.push(...missing);
  // Beta: the one reason that matters is the beta itself (the approval reasons are not the user's concern).
  if (beta_off) reasons.splice(1);
  return {
    enabled: reasons.length === 0,
    beta_off,
    reasons,
    model: MODEL,
    caps: caps || { ...PROPOSED_CAPS },
    caps_status: caps ? 'configured' : 'proposed',
    proposed_caps: { ...PROPOSED_CAPS },
    free_allowance: { ...FREE_ALLOWANCE },
    max_input_tokens: intOr(env.AI_MAX_INPUT_TOKENS, DEFAULTS.max_input_tokens, 1000, 900000),
    max_output_tokens: intOr(env.AI_MAX_OUTPUT_TOKENS, DEFAULTS.max_output_tokens, 1000, 64000),
    timeout_ms: intOr(env.AI_TIMEOUT_MS, DEFAULTS.timeout_ms, 1000, 600000),
  };
}
