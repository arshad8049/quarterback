/**
 * lib/sandbox/agent-diagnostics.js — KAN-44 11065 3(ii): what QB keeps from the agent stage's own output.
 *
 * Gate 1's invalid-key drill (run fe3239df) ended ERROR with nothing to say why: QB kept only stderr (raw, unredacted)
 * and dropped stdout, where `claude -p --output-format text` reports its errors. This keeps, for the run record:
 *   - stderr_tail: always, redacted and bounded;
 *   - stdout_tail: only when the agent stage did NOT complete (on success stdout is the agent's prose, not evidence);
 *   - failure_class: "agent_auth" only on EXPLICIT authentication evidence (11069 #3: an execution_error stage whose last
 *     line is a terminal CLI/API authentication error; see AUTH_TERMINAL), otherwise null. A
 *     generic error, a rate limit, an overload, a bare "401" or a network error is not classified: unknown stays
 *     unknown, and nothing here triggers a retry or a different credential.
 * Redaction happens here, before anything is returned, so no caller can persist the raw text.
 */
'use strict';
const { sanitizeDetail } = require('./failure-reason');

const MAX_TAIL = 2000;

/**
 * KAN-44 11069 #3: terminal error forms only. Each is matched against the LAST non-empty line of a stream, from its
 * first character, so agent prose, quoted repository/test text ("> Invalid API key …", "the test for invalid api key")
 * and negations do not match. Claude Code prints its own message on stdout; the API's error line may be on either.
 */
const AUTH_TERMINAL = [
  /^Invalid API key\s*[·.]\s*Please run \/login\s*$/,
  /^OAuth token has expired\.\s/,
  /^API Error: 401 \{.*"type"\s*:\s*"authentication_error".*\}\s*$/,
];
/** A terminal error is short; more than this many non-empty stdout lines is the agent's prose, not a CLI error. */
const MAX_TERMINAL_STDOUT_LINES = 5;

const lines = (t) => String(t || '').split(/\r?\n/).filter((l) => l.trim());
function terminalAuthError(text, { maxLines = Infinity } = {}) {
  const ls = lines(text);
  if (!ls.length || ls.length > maxLines) return false;
  const last = ls[ls.length - 1];
  return AUTH_TERMINAL.some((re) => re.test(last));
}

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
  // Only the agent's own error exit: timeout, OOM, cancellation and infra failures keep their own cause.
  const authed = Boolean(stage) && stage.state === 'execution_error'
    && (terminalAuthError(out, { maxLines: MAX_TERMINAL_STDOUT_LINES }) || terminalAuthError(err));
  return {
    stderr_tail: tail(err),
    stdout_tail: failed ? tail(out) : null,
    failure_class: authed ? 'agent_auth' : null,
  };
}

module.exports = { agentDiagnostics, AUTH_TERMINAL, MAX_TAIL, MAX_TERMINAL_STDOUT_LINES };
