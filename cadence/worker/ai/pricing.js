// Per-token pricing used for cost estimates and cap accounting.
// Source: https://platform.claude.com/docs/en/about-claude/pricing ("Model pricing" table),
// read 2026-12-23: Claude Sonnet 5.5 = Base input $2 / MTok, 5m cache writes $2.50 / MTok,
// cache hits $0.10 / MTok, output $10 / MTok; the full 1M context is billed at standard rates
// ("Long context pricing"). Not taken from memory. Re-check this page before the owner approves spend.

export const PRICING_SOURCE = 'https://platform.claude.com/docs/en/about-claude/pricing';
export const PRICING_READ_AT = '2026-12-23';

export const PRICING = Object.freeze({
  'claude-sonnet-5-5': Object.freeze({ input_per_mtok: 2, output_per_mtok: 10, cache_write_per_mtok: 2.5, cache_read_per_mtok: 0.1 }),
});

const round6 = n => Math.round(n * 1e6) / 1e6;
const nonneg = v => (Number.isFinite(v) && v > 0 ? v : 0);

export function costUsd(model, usage = {}) {
  const p = PRICING[model];
  if (!p) throw new Error('no documented pricing for this model');
  return round6((nonneg(usage.input_tokens) * p.input_per_mtok + nonneg(usage.output_tokens) * p.output_per_mtok +
    nonneg(usage.cache_creation_input_tokens) * p.cache_write_per_mtok + nonneg(usage.cache_read_input_tokens) * p.cache_read_per_mtok) / 1e6);
}

// Upper bound for one call: every input token at the input rate plus max_tokens of output
// (thinking tokens count as output and are bounded by max_tokens).
export function maxCallCostUsd(model, inputTokens, maxOutputTokens) {
  return costUsd(model, { input_tokens: inputTokens, output_tokens: maxOutputTokens });
}
export { round6 };
