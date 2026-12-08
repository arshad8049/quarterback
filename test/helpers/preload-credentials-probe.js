/**
 * preload-credentials-probe.js — `node --require` hook (TEST ONLY) for the offline credential guard tests
 * (docs/review/incidents/2026-11-28-live-auth-call.md, KAN-44 10908 finding 4).
 *
 * Replaces the sandbox launch (lib/sandbox/pipeline.js runSandboxed) with ONE call to the real credentialsForRun,
 * passing exactly the capability the caller handed down (o.liveCredentials). The outcome is appended as a JSON line
 * to $QB_TEST_CRED_LOG and the launch is reported as blocked. Docker is whatever QB_DOCKER_BIN is (the tests give a
 * registered recording fake answering with dummy values), so this proves that the REAL CLI (qb.js) obtains the
 * capability and passes it down, without any real Docker, login or model call.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const pipeline = require('../../lib/sandbox/pipeline');

require('../../lib/sandbox/live-restore').liveRestore = async () => 'disabled';

pipeline.runSandboxed = async (o) => {
  const A = require('../../lib/sandbox/auth');
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-cred-probe-'));
  let line;
  try {
    const c = await A.credentialsForRun({ runId: 'qb-cred-probe', image: 'dummy-image' }, state,
      { stageDeadlineMs: 1000, liveCredentials: o && o.liveCredentials });
    line = { ok: true, mode: c.mode };
  } catch (e) { line = { ok: false, code: e.code || null, message: e.message }; }
  if (process.env.QB_TEST_CRED_LOG) fs.appendFileSync(process.env.QB_TEST_CRED_LOG, `${JSON.stringify(line)}\n`);
  return { status: 'blocked', reason: 'test probe: no sandbox', diff: null, changes: [], unsupported_changes: [], sandbox: {} };
};
