/**
 * The KAN-44 10865 benchmark fixture, shared by the 10865 and 10876 tests: one experiment (A and E) run through the
 * real producer (runExperiment -> runArm -> grader -> recordTrial) with a stand-in agent. A held patch carries a
 * DUMMY credential and a credential scan that reports a finding. No model, no Docker.
 * Call setup() in a before() hook and teardown() in after().
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runExperiment, taskEntries, armDefinitions } = require('../../bench/experiment-run');
const { createExperiment } = require('../../bench/experiment');
const { GRADER_FILES } = require('../../bench/grader');
const { qualify } = require('../../bench/qualify');
const budget = require('../../lib/budget');
const S = require('../../bench/schemas');
const { mockFetch, ollamaReply } = require('./mocks');
const { gradingFixture, IMPL } = require('./grading-fixture');

const DUMMY = 'sk-ant-DUMMYDUMMYDUMMY0000kan44test';   // not a real credential
const HELD_PATCH = `diff --git a/src/duration.js b/src/duration.js\n--- a/src/duration.js\n+++ b/src/duration.js\n@@ -1 +1,2 @@\n module.exports.formatDuration = (ms) => \`\${ms}ms\`;\n+// ${DUMMY}\n`;
const ORACLE = { approved_by: 'qb-test-oracle', goal: 'formatDuration should show 30,000 ms as 30s',
  required_behavior: ['formatDuration(30000) returns "30s"'],
  acceptance_criteria: [{ id: 'AC-1', criterion: 'formatDuration(30000) returns "30s"', kind: 'non_behavioral', requirement_ids: ['R-1'] }],
  requirements: [{ id: 'R-1', quote: 'formatDuration should show 30,000 ms as 30s' }], verification_plan: ['run the tests'], scope: { allowed_changes: ['**'] } };
const PROBES = { git: (args) => Buffer.from(args[0] === 'rev-parse' ? `${'a'.repeat(40)}\n` : ''), claudeVersion: () => 'unknown',
  agentVersion: () => 't', agentConfig: () => ({}), images: () => ({}), models: () => [], ensureImages: async () => {} };

const report = (pass) => [
  { type: 'qb:start', format: 'qb-node-test-events/1' },
  { type: pass ? 'test:pass' : 'test:fail', name: 'hidden', nesting: 0, path: [], file: '/verify/test/a.test.js', kind: 'test', skip: false, todo: false,
    ...(pass ? {} : { failureType: 'testCodeFailure', error: 'expected 30s' }) },
  { type: 'test:summary', file: null, counts: { tests: 1, passed: pass ? 1 : 0, failed: pass ? 0 : 1, cancelled: 0, skipped: 0, todo: 0 }, success: pass },
  { type: 'qb:end' },
].map((e) => JSON.stringify(e)).join('\n') + '\n';
/** The grading stand-in (as in qb30-agent-failure): records every call; passes exactly when the patch installs the correct implementation. */
const graderRunner = (calls = []) => async (o) => {
  calls.push(o);
  const added = String(o.applyPatch || '').split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1)).join('\n') + '\n';
  const pass = added === IMPL.correct;
  return { status: 'completed', changes: [{ file: 'src/duration.js' }], sandbox: { stages: { agent: { exit_code: 0 } },
    verification: { status: 'ran', state: pass ? 'completed' : 'execution_error', exit_code: pass ? 0 : 1, report: report(pass), report_error: null, output: '' } } };
};

const held = () => ({ status: 'completed', diff: HELD_PATCH, patch_raw: Buffer.from(HELD_PATCH), changes: [{ file: 'src/duration.js', additions: 1, deletions: 0 }],
  unsupported_changes: [], exit_code: 0,
  sandbox: { isolation: 'none-test-only', stages: { agent: { state: 'completed', exit_code: 0, duration_ms: 1000 } },
    credential_scan: { schema: 'qb-credential-scan/2', status: 'finding', findings: [{ kind: 'anthropic_key', count: 1, file_index: 1, where: 'content' }], unscanned: { binary_files: 0 }, limits: [] } } });
const quiet = () => ({ status: 'no_change', diff: null, changes: [], unsupported_changes: [], exit_code: 0,
  sandbox: { isolation: 'none-test-only', stages: { agent: { state: 'completed', exit_code: 0, duration_ms: 1000 } } } });

let tmp; const fixtures = [];
function setup(prefix = 'kan44-') { tmp = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); process.env.QB_JUDGE_CACHE_DIR = path.join(tmp, 'jc'); }
function teardown() { for (const f of fixtures.splice(0)) f.cleanup(); fs.rmSync(tmp, { recursive: true, force: true }); delete process.env.QB_JUDGE_CACHE_DIR; }

/** Every file under dir, recursively. */
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));

/**
 * One experiment (A and E) run through the real producer. `agentFor(call)` picks the stand-in agent's reply per call.
 * Returns the experiment dir, the runs dir, the agent and grader call counts, and a `rerun()` that resumes it.
 * `legacyManifest: true` removes `analysis_plan` from the stored manifest before any trial runs: a manifest frozen
 * before KAN-44 10876, as an existing experiment directory has it. `analysisPlan` replaces the default analysis plan
 * (KAN-44 10894: a test-only sample plan).
 */
async function experiment(label, { repetitions, agentFor, legacyManifest = false, analysisPlan }) {
  const f = gradingFixture(); fixtures.push(f);
  const q = await qualify({ spec: f.spec, suitesRoot: f.suitesRoot, runSandboxed: graderRunner(), reference: f.patch('correct'),
    incorrect: [{ label: '5m', patch: f.patch('fiveMinutes') }, { label: 'off-by-one', patch: f.patch('offByOne') }] });
  const spec = { ...f.spec, oracle: ORACLE, qualification: q };
  const pins = { qb: { commit: 'a'.repeat(40), dirty: false, dirty_patch_sha256: null }, agent: { name: 'claude-code', adapter_version: 't', cli_version: 'unknown' },
    images: {}, node: process.version, grader: { files: Object.fromEntries(GRADER_FILES.map((g) => [g, S.sha256File(path.join(__dirname, '../..', g))])) }, models: [] };
  const { dir } = createExperiment({ dir: path.join(tmp, label), kind: 'exploratory', tasks: taskEntries([spec]), arms: armDefinitions(['A', 'E']),
    primary_comparison: ['A', 'E'], budget: { agent_time_ms: 60_000, trial_deadline_ms: 120_000, model_call_deadline_ms: 30_000, total_compute_controlled: false },
    repetitions, pins, memory: { starting_store_sha256: null }, ...(analysisPlan ? { analysis_plan: analysisPlan } : {}) });
  if (legacyManifest) {
    const mf = path.join(dir, 'manifest.json');
    const j = JSON.parse(fs.readFileSync(mf, 'utf8'));
    delete j.analysis_plan;
    fs.writeFileSync(mf, `${JSON.stringify(j, null, 2)}\n`);
  }
  const runsDir = path.join(tmp, `${label}-runs`);
  const state = { agentCalls: 0, graderCalls: [] };
  const agent = async () => agentFor(state.agentCalls++);
  const go = async () => {
    const m = mockFetch(ollamaReply({ met: false, evidence: 'no change', repair: 'Render whole seconds' }));
    try {
      await runExperiment(dir, { specs: { [spec.id]: spec }, runSandboxed: agent, runsDir, preflight: { probes: PROBES },
        grader: { suitesRoot: f.suitesRoot, runSandboxed: graderRunner(state.graderCalls) } });
    } finally { m.restore(); budget.endRun(); }
  };
  await go();
  return { dir, runsDir, state, rerun: go };
}

module.exports = { DUMMY, HELD_PATCH, held, quiet, walk, experiment, setup, teardown };
