// Claude Messages API provider for the Workers runtime: plain fetch, no SDK (KAN-139).
// Request shape per https://platform.claude.com/docs/en/build-with-claude/structured-outputs
// (POST https://api.anthropic.com/v1/messages, headers x-api-key + anthropic-version 2026-10-21,
// body {model, max_tokens, system, messages, output_config:{format:{type:"json_schema", schema}}};
// the JSON arrives in the first text content block). No temperature/top_p/top_k (rejected on
// 2026-10-21). No server-side refusal fallbacks: a fallback model could bill at other rates than the
// documented cap accounting assumes, so a refusal ends the run as ai_failed instead.
//
// This module is only instantiated when the engine is enabled (config.js). Tests use a fake fetch.

export const MESSAGES_URL = 'https://api.anthropic.com/v1/messages';
export const API_VERSION = '2026-10-21';

export class ProviderError extends Error {
  // kind: rate_limited | server | timeout | bad_request | auth | refused | bad_response
  constructor(kind, status = 0, retryAfterMs = null) {
    super(`provider ${kind}${status ? ' ' + status : ''}`);
    this.name = 'ProviderError';
    this.kind = kind;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

function kindFor(status) {
  if (status === 429) return 'rate_limited';
  if (status === 401 || status === 403) return 'auth';
  if (status >= 500) return 'server'; // includes 529 overloaded
  return 'bad_request';
}

export function anthropicProvider({ apiKey, fetch: fetchFn = globalThis.fetch, timeoutMs = 90000 } = {}) {
  if (typeof apiKey !== 'string' || !apiKey) throw new Error('anthropicProvider needs an API key');
  return {
    async complete({ model, max_tokens, system, user, schema }) {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(new DOMException('timeout', 'TimeoutError')), timeoutMs);
      const signal = ctl.signal;
      let res;
      try {
        res = await fetchFn(MESSAGES_URL, {
          method: 'POST',
          headers: { 'x-api-key': apiKey, 'anthropic-version': API_VERSION, 'content-type': 'application/json' },
          body: JSON.stringify({
            model, max_tokens, system,
            messages: [{ role: 'user', content: user }],
            output_config: { format: { type: 'json_schema', schema } },
          }),
          signal,
        });
      } catch (e) {
        if (signal.aborted || (e && (e.name === 'TimeoutError' || e.name === 'AbortError'))) throw new ProviderError('timeout');
        throw new ProviderError('server'); // network failure: transient
      } finally { clearTimeout(timer); }
      if (!res.ok) {
        const ra = Number(res.headers.get('retry-after'));
        try { await res.body?.cancel(); } catch {}
        throw new ProviderError(kindFor(res.status), res.status, Number.isFinite(ra) && ra > 0 ? ra * 1000 : null);
      }
      let j;
      try { j = await res.json(); } catch { throw new ProviderError('bad_response', res.status); }
      const text = (Array.isArray(j?.content) ? j.content : []).filter(b => b && b.type === 'text').map(b => b.text).join('');
      const u = j?.usage || {};
      const usage = { input_tokens: u.input_tokens | 0, output_tokens: u.output_tokens | 0 };
      if (u.cache_creation_input_tokens) usage.cache_creation_input_tokens = u.cache_creation_input_tokens | 0;
      if (u.cache_read_input_tokens) usage.cache_read_input_tokens = u.cache_read_input_tokens | 0;
      return { text, usage, stop_reason: typeof j?.stop_reason === 'string' ? j.stop_reason : null };
    },
  };
}
