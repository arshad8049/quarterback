/**
 * KAN-44 senior ruling 10865: a security-held benchmark trial.
 *   - it never reaches the grader and never gets an ordinary coding-quality score;
 *   - its patch stays out of the experiment directory (only the permitted metadata is there), and the exact original
 *     stays in the local run record, for every arm;
 *   - it stays in the planned denominator as a non-success (attrition), with hold counts by arm and the number of
 *     planned pairs that lack a usable pair;
 *   - any completed-pairs-only analysis is labelled secondary and selection-limited;
 *   - no replacement trial is run for it.
 * These run the real producer (runExperiment → runArm → grader → recordTrial → reportData) with a stand-in agent
 * whose patch carries a DUMMY credential and a credential scan that reports a finding (test/helpers/kan44-experiment.js).
 * No model, no Docker.
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { loadExperiment } = require('../../bench/experiment');
const { reportData, buildReport } = require('../../bench/report');
const S = require('../../bench/schemas');
const { DUMMY, HELD_PATCH, held, quiet, walk, experiment, setup, teardown } = require('../helpers/kan44-experiment');

before(() => setup('kan44-10865-'));
after(() => teardown());

describe('KAN-44 10865: a security-held trial in the benchmark', () => {
  let all;   // every call held: both arms of the one planned repetition
  let mixed; // only the first agent call held: one arm of repetition 1 (seeded order), everything else clean
  before(async () => {
    all = await experiment('all-held', { repetitions: 1, agentFor: () => held() });
    mixed = await experiment('one-held', { repetitions: 2, agentFor: (n) => (n === 0 ? held() : quiet()) });
  });

  test('(a) a held trial never reaches the grader and gets no ordinary score', () => {
    assert.equal(all.state.graderCalls.length, 0, 'the grader is never called for a held patch');
    const trials = loadExperiment(all.dir).trials;
    assert.deepEqual(trials.map((t) => [t.arm, t.status, t.grade_outcome, Boolean(t.artifacts['grade.json'])]).sort(),
      [['A', 'security_hold', null, false], ['E', 'security_hold', null, false]]);
    for (const r of reportData(all.dir).rows) { assert.equal(r.category, 'security_hold'); assert.equal(r.score, null); }
  });

  test('(b) the experiment directory has no patch bytes, only the permitted metadata; the exact original stays in the local run record (every arm)', () => {
    for (const file of walk(all.dir)) assert.ok(!fs.readFileSync(file).includes(DUMMY), `${path.relative(all.dir, file)} holds the held patch`);
    for (const t of loadExperiment(all.dir).trials) {
      assert.equal(t.artifacts['patch.diff'], undefined, `${t.arm}: no patch.diff`);
      const w = JSON.parse(fs.readFileSync(path.join(all.dir, t.artifacts['patch.withheld.json'].path), 'utf8'));
      assert.deepEqual(Object.keys(w).sort(), ['bytes', 'patch_sha256', 'reason']);
      assert.equal(w.patch_sha256, S.sha256(Buffer.from(HELD_PATCH)));
      // the run record of THIS trial (run.json in the experiment names it) keeps the exact bytes, locally
      const runId = JSON.parse(fs.readFileSync(path.join(all.dir, t.artifacts['run.json'].path), 'utf8')).run_id;
      const local = walk(path.join(all.runsDir, runId)).filter((p) => fs.readFileSync(p).equals(Buffer.from(HELD_PATCH)));
      assert.ok(local.length >= 1, `${t.arm}: the exact original patch is kept in the local run record ${runId}`);
    }
  });

  test('(c) a held trial stays in the planned denominator as a non-success', () => {
    const d = reportData(all.dir);
    for (const a of ['A', 'E']) {
      assert.equal(d.arms[a].planned, 1); assert.equal(d.arms[a].scored, 0); assert.equal(d.arms[a].attrition.security_hold, 1);
      assert.equal(d.analysis.completion[a].completion_rate, 0, `${a}: completion is scored / planned, the hold counts in planned`);
    }
    // KAN-44 10876: in a report made under the current analysis plan the operational (planned-denominator) result is the primary.
    assert.equal(d.analysis.primary.endpoint, 'operational_planned_denominator');
    const op = d.analysis.primary.tasks.find((t) => t.task_id === 'T-30S');
    assert.deepEqual([op.assigned, op.success_x, op.success_y], [1, 0, 0], 'operational: the held repetition is assigned and is no success');
  });

  test('(d) hold counts by arm are shown', () => {
    const d = reportData(mixed.dir);
    const heldArm = loadExperiment(mixed.dir).trials.find((t) => t.status === 'security_hold').arm;
    const other = heldArm === 'A' ? 'E' : 'A';
    assert.deepEqual(d.security_holds_by_arm, { [heldArm]: 1, [other]: 0 });
    const text = buildReport(mixed.dir);
    assert.match(text, new RegExp(`Security holds by arm[^\\n]*${heldArm} 1[^\\n]*`));
    assert.match(text, /Security holds by arm[^\n]*not graded[^\n]*no success/i);
  });

  test('(e) the report counts the planned pairs that lack a usable pair', () => {
    const d = reportData(mixed.dir);
    assert.equal(d.matched_pairs.planned_pairs, 2);
    assert.equal(d.matched_pairs.planned_pairs_without_usable_pair, 1);
    assert.equal(d.matched_pairs.planned_pairs_without_usable_pair_security_hold, 1);
    assert.equal(d.matched_pairs.count, 1);
    assert.match(buildReport(mixed.dir), /Planned pairs: 2; without a usable pair: 1 \(1 with a security hold\)/);
  });

  test('(f) every completed-pairs-only analysis is labelled secondary and selection-limited', () => {
    const d = reportData(mixed.dir);
    // KAN-44 10876: the completed-pairs result is the corroborating check (secondary), no longer under the key `primary`.
    assert.equal(d.analysis.corroborating.endpoint, 'complete_case_completed_pairs');
    assert.match(d.analysis.corroborating.role, /secondary/i);
    assert.match(d.analysis.corroborating.role, /selection-limited/i);
    assert.equal(d.analysis.corroborating.selection_limited, true);
    for (const s of d.analysis.secondary) { assert.match(s.role, /selection-limited/i); assert.equal(s.selection_limited, true); }
    assert.equal(d.analysis.primary.selection_limited, false, 'the planned-denominator endpoint is not selection-limited');
    const text = buildReport(mixed.dir);
    for (const line of text.split('\n').filter((l) => /matched pairs only|completed pairs only|complete-case/i.test(l))) {
      assert.match(line, /secondary/i, line); assert.match(line, /selection-limited/i, line);
    }
    // KAN-44 10876: the one line called primary is the operational (planned-denominator) result.
    const primaryLines = text.split('\n').filter((l) => /^Primary\b/.test(l));
    assert.equal(primaryLines.length, 1, primaryLines.join('\n'));
    assert.match(primaryLines[0], /operational/i); assert.match(primaryLines[0], /planned denominator/i);
    assert.doesNotMatch(primaryLines[0], /completed pairs only|complete-case/i, 'no completed-pairs-only line is called primary');
  });

  test('(g) no replacement trial: resuming the experiment runs nothing new for a held trial', async () => {
    const before1 = loadExperiment(all.dir).trials.map((t) => `${t.trial_id}/${t.arm}/${t.status}`).sort();
    const calls = all.state.agentCalls;
    await all.rerun();
    assert.equal(all.state.agentCalls, calls, 'no agent call on resume');
    assert.equal(all.state.graderCalls.length, 0);
    assert.deepEqual(loadExperiment(all.dir).trials.map((t) => `${t.trial_id}/${t.arm}/${t.status}`).sort(), before1);
  });
});
