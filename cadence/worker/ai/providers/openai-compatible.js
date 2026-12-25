// KAN-152 Stage 0 adapter stub: a ReviewModel for any OpenAI-compatible chat endpoint, the shape vLLM and SGLang serve
// (self-hosted Qwen3.8-27B FP8 for Stage 2). NOT wired: the Worker never constructs this (model.js). Unit-tested with an
// injected fake fetch only; there is no default host.
//
// Request: POST {baseUrl}/v1/chat/completions, { model, max_tokens, messages, response_format: { type: 'json_schema',
// json_schema: { name, schema, strict: true } } }. vLLM enforces the schema at decode time (xgrammar/guidance), so
// validity should be ~100%, but the strict check + citation verification still run on every answer.
import { ProviderError } from '../errors.js';

const kindFor = s => (s === 429 ? 'rate_limited' : s === 401 || s === 403 ? 'auth' : s >= 500 ? 'server' : 'bad_request');

export function openAiCompatibleProvider(baseUrl, { model, apiKey = null, fetch: fetchFn = globalThis.fetch, timeoutMs = 90000 } = {}) {
  if (typeof baseUrl !== 'string' || !/^https?:\/\/\S+$/.test(baseUrl)) throw new Error('openAiCompatibleProvider needs a base URL (http:// or https://)');
  if (typeof model !== 'string' || !model) throw new Error('openAiCompatibleProvider needs a model name');
  const url = baseUrl.replace(/\/+$/, '') + '/v1/chat/completions';
  return {
    kind: 'openai-compatible',
    async complete({ max_tokens, system, user, schema }) {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), timeoutMs);
      let res;
      try {
        res = await fetchFn(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
          body: JSON.stringify({
            model, max_tokens,
            messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
            response_format: { type: 'json_schema', json_schema: { name: 'cadence_review', schema, strict: true } },
          }),
          signal: ctl.signal,
        });
      } catch (e) {
        throw new ProviderError(ctl.signal.aborted ? 'timeout' : 'server');
      } finally { clearTimeout(timer); }
      if (!res.ok) { try { await res.body?.cancel(); } catch {} throw new ProviderError(kindFor(res.status), res.status); }
      let j;
      try { j = await res.json(); } catch { throw new ProviderError('bad_response', res.status); }
      const ch = Array.isArray(j?.choices) ? j.choices[0] : null;
      const text = typeof ch?.message?.content === 'string' ? ch.message.content : '';
      const fr = ch?.finish_reason;
      const u = j?.usage || {};
      return { text, usage: { input_tokens: u.prompt_tokens | 0, output_tokens: u.completion_tokens | 0 }, stop_reason: fr === 'length' ? 'max_tokens' : fr === 'stop' ? 'end_turn' : (typeof fr === 'string' ? fr : null) };
    },
  };
}
