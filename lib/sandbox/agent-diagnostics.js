/**
 * lib/sandbox/agent-diagnostics.js — KAN-44 11065 3(ii): what QB keeps from the agent stage's own output.
 *
 * Gate 1's invalid-key drill (run fe3239df) ended ERROR with nothing to say why: QB kept only stderr (raw, unredacted)
 * and dropped stdout, where `claude -p --output-format text` reports its errors. This keeps, for the run record:
 *   - stderr_tail: always, redacted and bounded;
 *   - stdout_tail: only when the agent stage did NOT complete (on success stdout is the agent's prose, not evidence);
 *   - failure_class: "agent_auth" only on EXPLICIT authentication evidence in a failed stage, otherwise null. A
 *     generic error, a rate limit, an overload, a bare "401" or a network error is not classified: unknown stays
 *     unknown, and nothing here triggers a retry or a different credential.
 * Redaction happens here, before anything is returned, so no caller can persist the raw text.
 */
'use strict';
const { sanitizeDetail } = require('./failure-reason');

const MAX_TAIL = 2000;

/** Each is an explicit statement that the credential was rejected (Claude Code's own message, or the API's error type). */
const AUTH_EVIDENCE = [
  /\binvalid api key\b/i,
  /"type"\s*:\s*"authentication_error"/,
  /\binvalid x-api-key\b/i,
  /\boauth token has expired\b/i,
  /\bplease run \/login\b/i,
];

const tail = (text) => {
  const s = sanitizeDetail(text, MAX_TAIL);
  return s ? s : null;
};

/**
 * @param {{ state: string, stdout?: string|Buffer, stderr?: string|Buffer }} stage  the agent stage result (docker runStage)
 * @returns {{ stderr_tail: string|null, stdout_tail: string|null, failure_class: 'agent_auth'|null }}
 */
function agentDiagnostics(stage) {
  const failed = Boolean(stage) && stage.state !== 'completed';
  const out = String((stage && stage.stdout) || '');
  const err = String((stage && stage.stderr) || '');
  const authed = failed && AUTH_EVIDENCE.some((re) => re.test(out) || re.test(err));
  return {
    stderr_tail: tail(err),
    stdout_tail: failed ? tail(out) : null,
    failure_class: authed ? 'agent_auth' : null,
  };
}

module.exports = { agentDiagnostics, AUTH_EVIDENCE, MAX_TAIL };
