/**
 * KAN-42 (senior ruling, item c): the end-to-end recall/approval interaction. General Phase 2 approval tests do not
 * show that RECALLED memory cannot carry an unapproved contract to an agent, so this test does, through the real
 * producers: a real memory store holding a past run's file hint and a past repair, the real runPipeline (L5 recall,
 * L2 context with no model, L3 orchestrate/execute and its executionGate). Only the sandbox launch is a counted seam.
 *
 * Model-free: any fetch fails the test; Docker is the empty stub. A control case with a current approval launches the
 * agent, so "zero launches" below is not vacuous. Mutation check: with executionGate forced open, cases 1 and 2 fail.
 */
require('../helpers/empty-docker');   // FIRST: no real Docker, even if a path ignores the injected seam
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const store = require('../../run/store');
const { createMemory } = require('../../memory');
const { createStore } = require('../../memory/store');
const { approve } = require('../../intent/contract-state');
const { runPipeline } = require('../../lib/qb-pipeline');
const { makeRepo } = require('../helpers/tmprepo');

const GOAL = 'formatDuration should show 30000 ms as 30s';
const CRITERION = 'formatDuration(30000) returns "30s"';
const contract = () => ({ id: 'c-kan42', goal: GOAL, clarifying_question: null, scope: { allowed_changes: ['**'] },
  acceptance_criteria: [{ id: 'AC-1', criterion: CRITERION, met: null, kind: 'non_behavioral' }] });

let repo, memRoot, memory, realFetch, fetches;

before(async () => {
  realFetch = globalThis.fetch; fetches = 0;
  globalThis.fetch = async () => { fetches++; throw new Error('model-free test: no network'); };
  repo = makeRepo({ 'src/duration.js': 'module.exports = (ms) => `${ms}ms`;\n', 'README.md': '# fixture\n' });
  memRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'kan42-mem-'));
  memory = createMemory({ root: memRoot, onWarning: () => {} });
  // A past run on this repository: its changed file becomes a file hint (written through the real remember()) ...
  await memory.remember(repo.dir, contract(), { verdict: 'pass', attempts: 1 }, { changes: [{ file: 'src/duration.js' }], duration_ms: 1 });
  // ... and a past repair for the same criterion (a legacy record: recalled as a suggestion, not a proven fix).
  createStore({ root: memRoot }).appendRepair(repo.dir, { id: crypto.randomUUID(), ts: new Date().toISOString(), repo_path: repo.dir,
    goal_keywords: ['formatduration'], failed_criterion: 'AC-1', crit_keywords: ['formatduration', '30000', '30s'],
    diagnosis: 'seconds branch missing', fix: 'return `${seconds}s` when minutes is 0', resolved: true, criterion_text: CRITERION });
});
after(() => { globalThis.fetch = realFetch; repo.cleanup(); fs.rmSync(memRoot, { recursive: true, force: true }); });

async function runWith(c) {
  const run = store.createRun({ kind: 'qb', request: GOAL, repoPath: repo.dir, runsDir: fs.mkdtempSync(path.join(os.tmpdir(), 'kan42-runs-')) });
  const launches = []; const recalled = {}; let remembered = 0;
  const outcomesBefore = createStore({ root: memRoot }).readOutcomes(repo.dir).length;
  const r = await runPipeline({ contract: c, repoPath: repo.dir, agent: 'claude-code', maxRetries: 2, run, memory: { ...memory, remember: async (...a) => { remembered++; return memory.remember(...a); } },
    noLlmContext: true, noLlmVerify: true,
    runSandboxed: async (o) => { launches.push(o.briefing); return { status: 'no_change', sandbox: { run_id: 'fake', stages: {} } }; },
    hooks: { memoryRecalled: (files, repairs) => { recalled.files = files; recalled.repairs = repairs; } } });
  const outcomesAfter = createStore({ root: memRoot }).readOutcomes(repo.dir).length;
  return { r, launches, recalled, remembered, outcomesAdded: outcomesAfter - outcomesBefore };
}

describe('KAN-42 (c): recalled material present, approval absent, zero agent launches', () => {
  test('no approval: memory recalls the past file hint and repair, yet the agent is never launched and the run is blocked', async () => {
    const { r, launches, recalled, remembered, outcomesAdded } = await runWith(contract());
    assert.ok(recalled.files.some((h) => h.file === 'src/duration.js'), 'precondition: a file hint was recalled');
    assert.ok(recalled.repairs.some((x) => x.criterion_id === 'AC-1'), 'precondition: a past repair was recalled');
    assert.equal(launches.length, 0, 'zero agent launches');
    assert.match(r.blocked, /contract not approved/);
    assert.equal(r.execution.status, 'blocked');
    assert.equal(remembered, 0, 'a blocked run writes nothing back into memory');
    assert.equal(outcomesAdded, 0);
  });
  test('an approval voided by a change after it (goal edited) also launches nothing, with the same recall present', async () => {
    const c = { ...approve(contract(), { via: 'test' }), goal: `${GOAL} and also 0 ms as 0s` };
    const { r, launches, recalled } = await runWith(c);
    assert.ok(recalled.files.length > 0);
    assert.equal(launches.length, 0);
    assert.match(r.blocked, /contract not approved/);
  });
  test('control: the same recall with a current approval launches the agent, carrying the recalled repair in the briefing', async () => {
    const { launches } = await runWith(approve(contract(), { via: 'test' }));
    assert.equal(launches.length >= 1, true, 'the seam is live');
    assert.match(launches[0], /seconds branch missing/, 'recalled material reaches the agent only after approval');
  });
  test('no model or network call was made by any case', () => {
    assert.equal(fetches, 0);
  });
});
