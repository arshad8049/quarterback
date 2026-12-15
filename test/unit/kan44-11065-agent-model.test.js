/**
 * KAN-44 senior ruling 11065 item 3(i): an explicit Claude model for the sandboxed agent.
 *
 * Gate 1 could not say which Claude model ran: the sandbox ran `claude -p --output-format text` with no --model, so
 * the model was Claude Code 2.1.288's default, and QB got no usage back. Now:
 *   - `qb --agent-model <id>` is validated before any run (a model id only: no leading "-", no spaces or shell text);
 *   - it reaches the agent container as two argv entries after the image, ["--model", id] (no shell; entry.sh passes
 *     "$@" to claude), and runAgent refuses an unsafe id even if a caller skips validation;
 *   - the run record says agent.requested_model (null = Claude Code's default). No resolved model is recorded: the
 *     text output does not report one, and 11065 says to record it only when actually reported.
 * No Docker (D.runStage / D.ensureImage are replaced), no model, no network.
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const store = require('../../run/store');
const { validateRunOptions } = require('../../lib/run-options');
const { makeRepo } = require('../helpers/tmprepo');

const ROOT = path.join(__dirname, '..', '..');

describe('--agent-model validation (before any run)', () => {
  let repo;
  before(() => { repo = makeRepo({ 'a.js': '1\n' }); });
  after(() => repo.cleanup());
  const errs = (m) => validateRunOptions({ maxRetries: '1', agent: 'dry-run', repo: repo.dir, agentModel: m }, 'x').errors;
  test('a model id is accepted', () => {
    for (const m of ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']) assert.deepEqual(errs(m), [], m);
    assert.deepEqual(validateRunOptions({ maxRetries: '1', agent: 'dry-run', repo: repo.dir }, 'x').errors, [], 'optional');
  });
  test('anything that is not a plain model id is refused', () => {
    for (const m of ['-p', '--dangerously-skip-permissions', 'a b', '$(id)', 'x;rm', '', 'a'.repeat(101), 'claude/../x']) {
      assert.ok(errs(m).some((e) => /--agent-model/.test(e)), JSON.stringify(m));
    }
  });
});

describe('runAgent passes it as argv after the image', () => {
  const D = require('../../lib/sandbox/docker');
  let seen, real;
  before(() => { real = { runStage: D.runStage, ensureImage: D.ensureImage }; D.ensureImage = async () => {}; D.runStage = async (name, args) => { seen = args; return { state: 'completed' }; }; });
  after(() => Object.assign(D, real));
  const ws = { runId: 'qb-test-1', mount: () => [] };
  const egress = { mount: () => [] };
  test('with a model: [..., image, "--model", id]', async () => {
    const { runAgent, AGENT_IMAGE } = require('../../lib/sandbox/agent');
    await runAgent(ws, egress, { briefing: 'b', model: 'claude-sonnet-5-5' });
    assert.deepEqual(seen.slice(seen.indexOf(AGENT_IMAGE)), [AGENT_IMAGE, '--model', 'claude-sonnet-5-5']);
  });
  test('without a model: nothing after the image (Claude Code default, as before)', async () => {
    const { runAgent, AGENT_IMAGE } = require('../../lib/sandbox/agent');
    await runAgent(ws, egress, { briefing: 'b' });
    assert.equal(seen[seen.length - 1], AGENT_IMAGE);
  });
  test('an unsafe id is refused even if validation was skipped', async () => {
    const { runAgent } = require('../../lib/sandbox/agent');
    seen = null;
    await assert.rejects(runAgent(ws, egress, { briefing: 'b', model: '--dangerously-skip-permissions' }), /model/);
    assert.equal(seen, null, 'no container started');
  });
  test('the sandbox pipeline hands the option to runAgent', () => {
    assert.match(fs.readFileSync(path.join(ROOT, 'lib/sandbox/pipeline.js'), 'utf8'), /runAgent\(ws, egress, \{[\s\S]{0,400}model: o\.agentModel/);
  });
});

describe('qb.js end to end (fake sandbox): requested model recorded and passed down', () => {
  let tmp, repo, n = 0;
  before(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'k11065m-')); repo = makeRepo({ 'src/a.js': 'module.exports = 1;\n', 'README.md': '# demo\n' }); });
  after(() => { fs.rmSync(tmp, { recursive: true, force: true }); repo.cleanup(); });
  function qb(extra) {
    const dir = path.join(tmp, `r${n++}`); fs.mkdirSync(dir);
    const file = path.join(dir, 'contract.json');
    fs.writeFileSync(file, JSON.stringify({ goal: 'Change a', required_behavior: ['a is 2'],
      acceptance_criteria: [{ id: 'AC-1', criterion: 'a is 2', kind: 'non_behavioral', requirement_ids: ['R-1'] }],
      verification_plan: ['read a'], requirements: [{ id: 'R-1', quote: 'Change a' }], scope: { allowed_changes: ['**'] } }));
    const script = path.join(dir, 'agent.json');
    fs.writeFileSync(script, JSON.stringify({ attempts: [{ steps: [{ write: 'src/a.js', content: 'module.exports = 2;\n' }] }] }));
    const runs = path.join(dir, 'runs');
    const optsLog = path.join(dir, 'opts.jsonl');
    const res = spawnSync(process.execPath, ['--require', path.join(ROOT, 'test/helpers/preload-ollama.js'), '--require', path.join(ROOT, 'test/helpers/preload-fake-sandbox.js'),
      path.join(ROOT, 'qb.js'), 'Change a', '--repo', repo.dir, '--agent', 'claude-code', '--no-llm-context', '--no-llm-verify', '--max-retries', '1', '--contract-file', file, ...extra],
    { encoding: 'utf8', timeout: 60_000, env: { ...process.env, NODE_TEST_CONTEXT: '', QB_FAKE_AGENT_SCRIPT: script, QB_FAKE_AGENT_COUNTER: path.join(dir, 'counter'),
      QB_FAKE_AGENT_BRIEFING_LOG: path.join(dir, 'briefings.jsonl'), QB_FAKE_SANDBOX_OPTS_LOG: optsLog, QB_RUNS_DIR: runs, QB_MEMORY_DIR: path.join(dir, 'mem'), QB_JUDGE_CACHE_DIR: path.join(dir, 'jc') } });
    const run = store.loadRun(fs.readdirSync(runs)[0], runs);
    const opts = fs.existsSync(optsLog) ? fs.readFileSync(optsLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
    return { res, run, opts };
  }
  test('--agent-model claude-sonnet-5-5: recorded as requested_model and given to the sandbox', () => {
    const { res, run, opts } = qb(['--agent-model', 'claude-sonnet-5-5']);
    assert.equal(run.manifest.agent.requested_model, 'claude-sonnet-5-5', res.stdout + res.stderr);
    assert.deepEqual(opts.map((o) => o.agentModel), ['claude-sonnet-5-5']);
    assert.equal('resolved_model' in run.manifest.agent, false, 'no resolved model is claimed');
  });
  test('no --agent-model: requested_model null (Claude Code default), nothing passed', () => {
    const { run, opts } = qb([]);
    assert.equal(run.manifest.agent.requested_model, null);
    assert.deepEqual(opts.map((o) => o.agentModel ?? null), [null]);
  });
  test('a bad --agent-model exits 2 with no run record', () => {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'qb.js'), 'x', '--repo', repo.dir, '--agent', 'dry-run', '--agent-model', '-p'],
      { encoding: 'utf8', env: { ...process.env, QB_OLLAMA_URL: 'http://127.0.0.1:9', QB_RUNS_DIR: path.join(tmp, 'none') } });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stdout + r.stderr, /--agent-model/);
    assert.equal(fs.existsSync(path.join(tmp, 'none')), false);
  });
});
