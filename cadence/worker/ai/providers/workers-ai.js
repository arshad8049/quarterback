// KAN-152 Stage 0 adapter stub: a ReviewModel backed by a Cloudflare Workers AI binding (env.AI), e.g.
// workersAiProvider(env.AI, '@cf/qwen/qwen3.8-27b'). NOT wired: wrangler.toml declares no AI binding and the Worker never
// constructs this (model.js). Unit-tested with a fake binding only.
//
// Call shape: binding.run(model, { messages, max_tokens, response_format: { type: 'json_schema', json_schema } }).
// Workers AI JSON mode is best effort (it can fail with "JSON Mode couldn't be met"); that maps to bad_response, and the
// strict check + one repair (schema.js completeWithRepair) is the defence. Responses may arrive as a string or as an
// already-parsed object; both become `text`.
import { ProviderError } from '../errors.js';

const kindForMessage = m => (/json mode/i.test(m) ? 'bad_response'
  : /\b(?:401|403|unauthori[sz]ed|forbidden)\b/i.test(m) ? 'auth'
  : /\b(?:429|rate.?limit|too many)\b/i.test(m) ? 'rate_limited'
  : /\b(?:400|invalid input|bad request)\b/i.test(m) ? 'bad_request'
  : 'server');

export function workersAiProvider(binding, model) {
  if (!binding || typeof binding.run !== 'function') throw new Error('workersAiProvider needs a Workers AI binding (env.AI)');
  if (typeof model !== 'string' || !model) throw new Error('workersAiProvider needs a model id');
  return {
    kind: 'workers-ai',
    async complete({ max_tokens, system, user, schema }) {
      let out;
      try {
        out = await binding.run(model, {
          messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
          max_tokens,
          response_format: { type: 'json_schema', json_schema: schema },
        });
      } catch (e) {
        throw new ProviderError(kindForMessage(String(e && e.message || e)));
      }
      const r = out && out.response;
      const text = typeof r === 'string' ? r : r && typeof r === 'object' ? JSON.stringify(r) : '';
      const u = out && out.usage || {};
      return { text, usage: { input_tokens: u.prompt_tokens | 0, output_tokens: u.completion_tokens | 0 }, stop_reason: text ? 'end_turn' : null };
    },
  };
}
