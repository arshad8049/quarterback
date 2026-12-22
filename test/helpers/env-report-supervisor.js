#!/usr/bin/env node
/**
 * env-report-supervisor.js — TEST ONLY (KAN-44 senior ruling 11147 §1). A stand-in for lib/sandbox/supervisor.js,
 * started detached by the real Supervision.start (its test-only `supervisorPath`). It reports which environment
 * variables it was given as BOOLEANS ONLY (never a value) to <runDir>/env-report.json, then completes the same
 * readiness handshake as the real supervisor (supervisor.json: identity, proto 1, ready) and idles until killed.
 * It exits by itself after 60 s so a failed test cannot leave it behind.
 *
 * Usage (internal): env-report-supervisor.js <runDir> <runId>
 */
'use strict';
const path = require('path');
const P = require('../../lib/sandbox/protocol');

const [runDir] = process.argv.slice(2);
const NAMES = [
  // must be absent: credentials and unrelated secrets (the test sets sentinel values for these in the parent)
  'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'GITHUB_TOKEN', 'GH_TOKEN',
  'AWS_SECRET_ACCESS_KEY', 'AWS_ACCESS_KEY_ID', 'OPENAI_API_KEY', 'QB_TELEMETRY_TOKEN', 'FOO_SECRET', 'NPM_TOKEN',
  'DB_PASSWORD', 'UNRELATED_VAR_11147',
  // must be present: what the supervisor and its Docker operations need
  'PATH', 'HOME', 'QB_DOCKER_BIN', 'QB_SANDBOX_READY_MS', 'QB_SANDBOX_DOCKER_OP_MS', 'DOCKER_HOST', 'DOCKER_CONTEXT',
];
const report = Object.fromEntries(NAMES.map((n) => [n, Object.prototype.hasOwnProperty.call(process.env, n)]));
// any name at all that looks like a credential (boolean only; names are not reported)
report.__any_credential_looking_name = Object.keys(process.env).some((k) => /KEY|TOKEN|SECRET|PASSW|CREDENTIAL|AUTH|COOKIE|SESSION|^ANTHROPIC_|^CLAUDE_|^AWS_|^GH_|^GITHUB_|^OPENAI_/i.test(k));
P.atomicWrite(path.join(runDir, 'env-report.json'), report);

P.atomicWrite(path.join(runDir, 'supervisor.json'), { ...P.identity(process.pid), proto: 1, ready: true });
setTimeout(() => process.exit(0), 60_000);
