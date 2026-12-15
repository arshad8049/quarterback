/**
 * KAN-44 senior ruling 11065 item 3(ii): bounded agent diagnostics, redacted BEFORE persistence, with an
 * authentication classification only on explicit evidence.
 *
 * Gate 1 drill fe3239df: the agent exited 1 after 14 s; QB kept only stderr (unredacted, `.slice(-2000)`), which was
 * empty, dropped stdout, and finished ERROR with outcome_reason null, so a user could not learn the key was rejected.
 *   - the sandbox capture (lib/sandbox/pipeline.js captureEvidence) keeps a bounded, REDACTED stderr tail always and a
 *     bounded, redacted stdout tail only when the agent stage did not complete (on success stdout is the agent's prose);
 *   - failure_class "agent_auth" only for explicit authentication evidence in a FAILED agent stage; anything else
 *     (a generic error, a rate limit, an overload, a bare "401", a network error) stays unclassified (null);
 *   - qb.js: an agent_auth failure finishes ERROR with outcome_reason "agent_auth_failed" and prints a sign-in hint;
 *     the run does not retry or fall back to another credential (exactly one launch even with --max-retries 3);
 *     a generic failure keeps outcome_reason null and prints no sign-in hint.
 * DUMMY values only; no Docker (the fake sandbox stands in, using the same diagnostics function), no model, no network.
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const store = require('../../run/store');
const { makeRepo } = require('../helpers/tmprepo');

const ROOT = path.join(__dirname, '..', '..');
const DUMMY_KEY = 'sk-ant-api03-DUMMYdummy0000DUMMYdummy0000DUMMYdummy0000';
const AUTH_STDOUT = 'Invalid API key · Please run /login\n';
const API_401 = 'API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}\n';

describe('diagnostics: classification only on explicit evidence', () => {
  const diag = () => require('../../lib/sandbox/agent-diagnostics').agentDiagnostics;
  const failed = (stdout, stderr = '') => diag()({ state: 'execution_error', exit_code: 1, stdout, stderr });
  test('explicit authentication evidence → agent_auth', () => {
    assert.equal(failed(AUTH_STDOUT).failure_class, 'agent_auth');
    assert.equal(failed('', API_401).failure_class, 'agent_auth');
    assert.equal(failed('OAuth token has expired. Please obtain a new token or refresh your existing token.\n').failure_class, 'agent_auth');
  });
  test('anything else stays unclassified', () => {
    for (const t of ['Error: ENOENT: no such file or directory\n', 'API Error: 429 {"type":"error","error":{"type":"rate_limit_error"}}\n',
      'API Error: 529 {"type":"error","error":{"type":"overloaded_error"}}\n', 'exit 401\n', 'connect ECONNREFUSED 127.0.0.1:8888\n', '']) {
      assert.equal(failed(t).failure_class, null, t);
    }
  });
  test('a COMPLETED stage is never classified, and its stdout is not kept', () => {
    const d = diag()({ state: 'completed', exit_code: 0, stdout: `I fixed it. Note: ${AUTH_STDOUT}`, stderr: '' });
    assert.equal(d.failure_class, null);
    assert.equal(d.stdout_tail, null);
  });
  test('tails are bounded and redacted before they leave the function (key, env line, home path)', () => {
    const d = failed(`${'x'.repeat(5000)}\nkey ${DUMMY_KEY}\n`, `ANTHROPIC_API_KEY=${DUMMY_KEY}\n/home/someone/qb31 failed\n`);
    for (const t of [d.stdout_tail, d.stderr_tail]) {
      assert.ok(t.length <= 2000, `bounded: ${t.length}`);
      assert.doesNotMatch(t, /sk-ant-|DUMMYdummy|\/home\/someone/);
    }
    assert.match(d.stdout_tail, /\[redacted\]/);
  });
});

describe('the real sandbox capture uses it (lib/sandbox/pipeline.js captureEvidence)', () => {
  const cap = { nameStatus: [], numstat: {}, patch: Buffer.alloc(0), baseTree: 't', candidateTree: 't' };
  test('raw stderr with a key is redacted in the ExecutionResult fields; stdout tail and class are carried', () => {
    const { captureEvidence } = require('../../lib/sandbox/pipeline');
    const e = captureEvidence(cap, { state: 'execution_error', exit_code: 1, stdout: AUTH_STDOUT, stderr: `boom ${DUMMY_KEY}` });
    assert.doesNotMatch(e.stderr_tail, /sk-ant-|DUMMYdummy/);
    assert.match(e.stdout_tail, /Invalid API key/);
    assert.equal(e.failure_class, 'agent_auth');
  });
  test('the ExecutionResult schema accepts the new fields (defaults null)', () => {
    const { ExecutionResultSchema } = require('../../agent/schema');
    const shape = ExecutionResultSchema.shape;
    assert.ok(shape.stdout_tail && shape.failure_class);
  });
});

describe('qb.js end to end (fake sandbox; DUMMY key)', () => {
  let tmp, repo, n = 0;
  before(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'k11065d-')); repo = makeRepo({ 'src/a.js': 'module.exports = 1;\n', 'README.md': '# demo\n' }); });
  after(() => { fs.rmSync(tmp, { recursive: true, force: true }); repo.cleanup(); });
  function qb(steps) {
    const dir = path.join(tmp, `r${n++}`); fs.mkdirSync(dir);
    const file = path.join(dir, 'contract.json');
    fs.writeFileSync(file, JSON.stringify({ goal: 'Change a', required_behavior: ['a is 2'],
      acceptance_criteria: [{ id: 'AC-1', criterion: 'a is 2', kind: 'non_behavioral', requirement_ids: ['R-1'] }],
      verification_plan: ['read a'], requirements: [{ id: 'R-1', quote: 'Change a' }], scope: { allowed_changes: ['**'] } }));
    const script = path.join(dir, 'agent.json');
    fs.writeFileSync(script, JSON.stringify({ attempts: [{ steps }, { steps }, { steps }] }));
    const runs = path.join(dir, 'runs');
    const res = spawnSync(process.execPath, ['--require', path.join(ROOT, 'test/helpers/preload-ollama.js'), '--require', path.join(ROOT, 'test/helpers/preload-fake-sandbox.js'),
      path.join(ROOT, 'qb.js'), 'Change a', '--repo', repo.dir, '--agent', 'claude-code', '--no-llm-context', '--no-llm-verify', '--max-retries', '3', '--contract-file', file],
    { encoding: 'utf8', timeout: 60_000, env: { ...process.env, NODE_TEST_CONTEXT: '', QB_FAKE_AGENT_SCRIPT: script, QB_FAKE_AGENT_COUNTER: path.join(dir, 'counter'),
      QB_FAKE_AGENT_BRIEFING_LOG: path.join(dir, 'briefings.jsonl'), QB_RUNS_DIR: runs, QB_MEMORY_DIR: path.join(dir, 'mem'), QB_JUDGE_CACHE_DIR: path.join(dir, 'jc'),
      ANTHROPIC_API_KEY: DUMMY_KEY } });
    const run = store.loadRun(fs.readdirSync(runs)[0], runs);
    const launches = fs.readFileSync(path.join(dir, 'briefings.jsonl'), 'utf8').trim().split('\n').length;
    const record = fs.readdirSync(path.join(run.dir, 'artifacts')).map((f) => fs.readFileSync(path.join(run.dir, 'artifacts', f), 'utf8')).join('\n')
      + fs.readFileSync(path.join(run.dir, 'events.jsonl'), 'utf8') + fs.readFileSync(path.join(run.dir, 'manifest.json'), 'utf8');
    return { res, run, launches, record };
  }
  test('an authentication failure: ERROR, outcome_reason agent_auth_failed, a sign-in hint, one launch, no key persisted', () => {
    const { res, run, launches, record } = qb([{ stdout: AUTH_STDOUT }, { stderr: `debug ${DUMMY_KEY}\n` }, { exit: 1 }]);
    assert.equal(run.manifest.outcome, 'ERROR', res.stdout + res.stderr);
    assert.equal(run.manifest.outcome_reason, 'agent_auth_failed');
    assert.match(res.stdout, /credential was rejected/);
    assert.match(res.stdout, /ANTHROPIC_API_KEY/);
    assert.equal(launches, 1, 'no retry, no fallback');
    assert.doesNotMatch(record, /sk-ant-|DUMMYdummy/, 'nothing secret is persisted');
    assert.match(record, /Invalid API key/, 'the redacted evidence is kept');
  });
  test('a generic agent failure: ERROR, outcome_reason stays null, no sign-in hint', () => {
    const { res, run } = qb([{ stderr: 'Error: something broke\n' }, { exit: 1 }]);
    assert.equal(run.manifest.outcome, 'ERROR', res.stdout + res.stderr);
    assert.equal(run.manifest.outcome_reason, null);
    assert.doesNotMatch(res.stdout, /credential was rejected/);
  });
});
