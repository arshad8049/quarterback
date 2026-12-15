/**
 * lib/agent-model.js — KAN-44 11065 3(i): what a Claude model id given to the sandboxed agent may look like.
 * It becomes one argv entry after `--model` (no shell); refusing a leading "-", whitespace, "/" and shell text keeps it
 * from ever being read as another Claude Code flag or path.
 */
'use strict';
const AGENT_MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const agentModelProblem = (m) => (typeof m === 'string' && AGENT_MODEL_RE.test(m) ? null
  : `--agent-model must be a Claude model id (letters, digits, ".", "_", "-"; not starting with "-"; at most 100 characters), got ${JSON.stringify(m)}`);
module.exports = { AGENT_MODEL_RE, agentModelProblem };
