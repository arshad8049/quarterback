/**
 * preload-sandbox-spy.js — `node --require` hook (TEST ONLY): every sandbox (agent) launch is
 * appended to $QB_TEST_SANDBOX_LOG and reported as blocked, so a CLI test can assert that no
 * agent was launched. The shipped CLI has no switch for it. Each line also says whether the process holds the
 * live-credential opt-in (lib/sandbox/auth.js allowLiveCredentials) at launch time, so a test can prove the real
 * CLI still passes it (docs/review/incidents/2026-11-28-live-auth-call.md).
 */
const fs = require('fs');
const pipeline = require('../../lib/sandbox/pipeline');

// KAN-44 10837 A: qb.js reads Docker's live-restore before the run. The stand-in has no Docker, so the read is
// answered here (test only); the real gate in runSandboxed is replaced along with the pipeline.
require('../../lib/sandbox/live-restore').liveRestore = async () => 'disabled';

pipeline.runSandboxed = async (o) => {
  if (process.env.QB_TEST_SANDBOX_LOG) {
    const A = require('../../lib/sandbox/auth');
    const live = typeof A.liveCredentialsAllowed === 'function' ? A.liveCredentialsAllowed() : 'unavailable';
    fs.appendFileSync(process.env.QB_TEST_SANDBOX_LOG, `launch ${o && o.repoPath} live_credentials=${live}\n`);
  }
  return { status: 'blocked', reason: 'test spy: no sandbox', diff: null, changes: [], unsupported_changes: [], sandbox: {} };
};
