/**
 * KAN-44 senior ruling 11065 item 3(iii): what "zero repair attempts" means on the command line.
 *
 * `--max-retries N` is the TOTAL number of agent attempts (validated 1..10; lib/run-options.js), so the bounded
 * walkthrough's "one initial attempt, zero repair attempts" is `--max-retries 1`. `--max-retries 0` is rejected
 * before any run record, model call or agent (exit 2). The old help text, "Max repair loop attempts", said
 * otherwise; it now states the real meaning.
 *
 * Through qb.js end to end (as QB-28's golden test): a failing attempt that WOULD be repaired (the control with
 * --max-retries 2 launches a second, repair attempt) launches exactly once with --max-retries 1. Fake sandbox and a
 * stub local judge: no Claude, no network, no Docker.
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
const GOAL = 'Fix parseDuration';
const HELPERS = (v) => `function parseDuration(s) {\n  return ${v};\n}\nmodule.exports = { parseDuration };\n`;
const NO = JSON.stringify({ met: false, evidence: 'parseDuration ignores minutes', repair: 'Handle the m unit in parseDuration' });

let tmp, repo, n = 0;
before(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'k11065-')); repo = makeRepo({ 'src/utils/helpers.js': HELPERS('NaN'), 'README.md': '# demo\n' }); });
after(() => { fs.rmSync(tmp, { recursive: true, force: true }); repo.cleanup(); });

/** qb.js end to end with the fake sandbox and a stub judge that always says "not met, with a repair" (as QB-28's golden test). */
function launchesWith(maxRetries) {
  const dir = path.join(tmp, `run${n++}`); fs.mkdirSync(dir);
  const file = path.join(dir, 'contract.json');
  fs.writeFileSync(file, JSON.stringify({ goal: GOAL, required_behavior: ['parseDuration handles minutes'],
    acceptance_criteria: [{ id: 'AC-1', criterion: 'parseDuration handles minutes', kind: 'non_behavioral', requirement_ids: ['R-1'] }],
    verification_plan: ['read helpers'], requirements: [{ id: 'R-1', quote: GOAL }], scope: { allowed_changes: ['**'] } }));
  const script = path.join(dir, 'agent.json');
  fs.writeFileSync(script, JSON.stringify({ attempts: [1, 2, 3].map((v) => ({ steps: [{ write: 'src/utils/helpers.js', content: HELPERS(v) }] })) }));
  const runs = path.join(dir, 'runs');
  const res = spawnSync(process.execPath, ['--require', path.join(ROOT, 'test/helpers/preload-ollama.js'), '--require', path.join(ROOT, 'test/helpers/preload-fake-sandbox.js'),
    path.join(ROOT, 'qb.js'), GOAL, '--repo', repo.dir, '--agent', 'claude-code', '--no-llm-context', '--max-retries', String(maxRetries), '--contract-file', file],
  { encoding: 'utf8', timeout: 60_000, env: { ...process.env, NODE_TEST_CONTEXT: '', QB_FAKE_AGENT_SCRIPT: script, QB_FAKE_AGENT_COUNTER: path.join(dir, 'counter'),
    QB_FAKE_AGENT_BRIEFING_LOG: path.join(dir, 'briefings.jsonl'), QB_RUNS_DIR: runs, QB_MEMORY_DIR: path.join(dir, 'mem'), QB_JUDGE_CACHE_DIR: path.join(dir, 'jc'),
    QB_TEST_OLLAMA_SEQUENCE: JSON.stringify(Array(30).fill(NO)) } });
  const run = store.loadRun(fs.readdirSync(runs)[0], runs);
  const launches = fs.readFileSync(path.join(dir, 'briefings.jsonl'), 'utf8').trim().split('\n').length;
  return { launches, run, res };
}

describe('11065 3(iii): one initial attempt and zero repair attempts is --max-retries 1', () => {
  test('control: a failing attempt is repaired when the bound allows (--max-retries 2 → 2 launches)', () => {
    const { launches, run, res } = launchesWith(2);
    assert.equal(launches, 2, res.stdout + res.stderr);
    assert.equal(run.manifest.attempts.length, 2);
    assert.equal(run.manifest.attempts[1].parent_attempt, 1, 'the second launch is a repair attempt');
  });
  test('--max-retries 1 → exactly 1 agent launch and 0 repair attempts', () => {
    const { launches, run, res } = launchesWith(1);
    assert.equal(launches, 1, res.stdout + res.stderr);
    assert.equal(run.manifest.attempts.length, 1);
    assert.equal(run.manifest.attempts[0].parent_attempt, null);
    assert.match(res.stdout, /Attempts: 1 \/ 1/);
  });
  test('--max-retries 0 is refused up front (no run, no model, no agent)', () => {
    const v = validateRunOptions({ maxRetries: '0', agent: 'dry-run', repo: repo.dir }, GOAL);
    assert.ok(v.errors.some((e) => /--max-retries must be a whole number from 1/.test(e)), v.errors.join('; '));
  });
  test('the help text states total attempts, with 1 meaning no repair', () => {
    const r = spawnSync(process.execPath, [path.join(__dirname, '..', '..', 'qb.js'), '--help'], { encoding: 'utf8', env: { ...process.env, QB_OLLAMA_URL: 'http://127.0.0.1:9' } });
    const help = (r.stdout + r.stderr).replace(/\s+/g, ' ');
    assert.doesNotMatch(help, /Max repair loop attempts/);
    assert.match(help, /--max-retries <n>\s+Agent attempts in total, 1\.\.10 \(1 = no repair attempt\)/);
  });
});
