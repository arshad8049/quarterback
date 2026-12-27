// Shared ReviewModel error type (KAN-139; moved here from provider.js in KAN-152 Stage 0, re-exported there).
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
