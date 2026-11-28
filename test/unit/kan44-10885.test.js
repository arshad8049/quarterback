/**
 * KAN-44 senior ruling 10885 ("COMPLETED PAIRS"):
 *   - 2 DISTINCT TASKS, each with at least one completed A/E pair, is a minimum reporting/degeneracy guard only. Two
 *     repetitions of one task do not meet it. It is not a sample-size rule for a broad claim, nor proof that the
 *     intervals are reliable. Repository clustering matters: two tasks from one repository are not evidence across
 *     repositories.
 *   - the guard is separate from claim eligibility. Until an independently reviewed, prospectively frozen sample plan
 *     (task/repository coverage, sample-size justification) is approved, `broad_claim_allowed` stays false with the
 *     reason `sample_plan_not_approved`, even if both intervals exclude 0. The same check applies to interpreting the
 *     primary operational result. Tiny engineering-smoke results stay descriptive. No larger number is chosen, and
 *     nothing runs more tasks until significance appears.
 *   - a manifest declares an approved plan as `analysis_plan.sample_plan` (frozen flag, reviewer, review reference,
 *     coverage and justification, frozen no later than the manifest's created_at). No manifest has one today.
 * Producer tests run runExperiment → runArm → grader → recordTrial → reportData (test/helpers/kan44-experiment.js);
 * multi-task cases go through stats.analyze, the code reportData calls. No model, no Docker, dummy credential only.
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const S = require('../../bench/schemas');
const stats = require('../../bench/stats');
const { reportData, buildReport } = require('../../bench/report');
const { quiet, experiment, setup, teardown } = require('../helpers/kan44-experiment');

const FIX = path.join(__dirname, '../fixtures/kan44-10876');
const CREATED = '2026-12-01T00:00:00.000Z';
/** A sample plan in the declared shape (KAN-44 10894: machine-checkable coverage, met by every fixture with a known repository). FOR TESTS ONLY: no such approval exists; never copy it into a real manifest. */
const TEST_PLAN = Object.freeze({ frozen: true, frozen_at: '2026-11-30T00:00:00.000Z', independent_review: true,
  reviewed_by: 'test-reviewer (fixture, not a real approval)', review_ref: 'TEST-ONLY-0000',
  task_repository_coverage: { min_distinct_repositories: 1 }, sample_size_justification: 'fixture only' });

/** Report data and manifest for stats.analyze: `spec` maps task id -> { repo, reps: [[A score, E score], ...] }. */
function data(spec, { samplePlan, createdAt = CREATED, stratum = true } = {}) {
  const rows = []; const arms = { A: { planned: 0, scored: 0, pass: 0, attrition: {} }, E: { planned: 0, scored: 0, pass: 0, attrition: {} } };
  for (const [task_id, t] of Object.entries(spec)) {
    t.reps.forEach(([a, e], i) => {
      for (const [arm, score] of [['A', a], ['E', e]]) {
        rows.push({ task_id, repetition: i + 1, arm, score, planned: true });
        arms[arm].planned++; if (score) arms[arm].scored++; if (score === 'pass') arms[arm].pass++;
      }
    });
  }
  const tasks = Object.entries(spec).map(([id, t]) => ({ id, version: 1, spec_sha256: 'c'.repeat(64), split: 'dev', repo_commit: 'c'.repeat(40), lockfiles: {},
    ...(stratum && t.repo ? { stratum: { type: 'bug_fix', repository: t.repo } } : {}) }));
  const analysis_plan = samplePlan ? { ...S.ANALYSIS_PLAN, sample_plan: samplePlan } : S.ANALYSIS_PLAN;
  return { d: { primary_comparison: ['A', 'E'], rows, arms },
    m: { experiment_id: 'e-10885', created_at: createdAt, tasks, arms: [{ id: 'A' }, { id: 'E' }], trial_plan: { seed: 's' }, analysis_plan } };
}
const analyze = (spec, o) => { const { d, m } = data(spec, o); return stats.analyze(d, m); };
const WIN = ['fail', 'pass'];

before(() => setup('kan44-10885-'));
after(() => teardown());

describe('KAN-44 10885 (a): the completed-pairs guard counts DISTINCT tasks', () => {
  test('two repetitions of ONE task with completed pairs do not satisfy the guard', () => {
    const an = analyze({ 'T-1': { repo: 'repo-a', reps: [WIN, WIN] } });
    const g = an.claim.completed_pairs_guard;
    assert.equal(g.rule, 'KAN-44 10885');
    assert.equal(g.min_distinct_tasks, 2);
    assert.equal(g.completed_pairs, 2);
    assert.equal(g.distinct_tasks, 1);
    assert.deepEqual(g.task_ids, ['T-1']);
    assert.equal(g.met, false);
    assert.ok(an.claim.reasons.includes('insufficient_complete_pairs'));
  });

  test('two DISTINCT tasks, each with a completed pair, satisfy the guard', () => {
    const an = analyze({ 'T-1': { repo: 'repo-a', reps: [WIN] }, 'T-2': { repo: 'repo-b', reps: [WIN] } });
    const g = an.claim.completed_pairs_guard;
    assert.deepEqual([g.distinct_tasks, g.task_ids, g.met], [2, ['T-1', 'T-2'], true]);
    assert.ok(!an.claim.reasons.includes('insufficient_complete_pairs'));
  });

  test('a task whose pairs are all incomplete does not count toward the guard', () => {
    const an = analyze({ 'T-1': { repo: 'repo-a', reps: [WIN] }, 'T-2': { repo: 'repo-a', reps: [['pass', null]] } });
    const g = an.claim.completed_pairs_guard;
    assert.deepEqual([g.distinct_tasks, g.task_ids, g.met], [1, ['T-1'], false]);
  });

  test('claimFor counts by distinct task id, not by entries or n_tasks', () => {
    const tasks = [{ task_id: 'T-1', repository: 'r', matched: 1, effect: 1 }, { task_id: 'T-1', repository: 'r', matched: 1, effect: 1 }];
    const c = stats.claimFor({ primary: { estimate: 1, ci95: [1, 1], n_tasks: 2 }, corroborating: { estimate: 1, ci95: [1, 1], n_tasks: 2, tasks } });
    assert.equal(c.completed_pairs_guard.distinct_tasks, 1);
    assert.equal(c.completed_pairs_guard.met, false);
    assert.ok(c.reasons.includes('insufficient_complete_pairs'));
  });

  test('the guard is labelled a reporting guard only, not a sample-size rule', () => {
    const g = analyze({ 'T-1': { repo: 'repo-a', reps: [WIN] }, 'T-2': { repo: 'repo-b', reps: [WIN] } }).claim.completed_pairs_guard;
    assert.match(g.role, /minimum reporting/i);
    assert.match(g.role, /not a sample-size rule/i);
    assert.match(g.role, /not proof/i);
  });

  test('no larger number was chosen: the guard minimum stays 2', () => {
    assert.equal(stats.MIN_COMPLETE_PAIR_TASKS, 2);
  });
});

describe('KAN-44 10885 (b, c): claim eligibility is separate and needs an approved sample plan', () => {
  const both = { 'T-1': { repo: 'repo-a', reps: [WIN] }, 'T-2': { repo: 'repo-b', reps: [WIN] }, 'T-3': { repo: 'repo-c', reps: [WIN] } };

  test('both intervals exclude 0 in the positive direction, guard met, no sample plan: broad_claim_allowed is false', () => {
    const an = analyze(both);
    assert.ok(an.primary.ci95[0] > 0 && an.corroborating.ci95[0] > 0, 'fixture: both intervals exclude 0 positively');
    assert.equal(an.claim.completed_pairs_guard.met, true);
    assert.deepEqual(an.claim.reasons, [], 'no statistical reason against it');
    assert.equal(an.claim.broad_claim_allowed, false);
    assert.deepEqual(an.claim.broad_claim_blocked_by, ['sample_plan_not_approved']);
    assert.equal(an.claim.verdict, 'no_broad_claim');
    assert.equal(an.sample_plan.approved, false);
    assert.equal(an.sample_plan.reason, 'sample_plan_not_approved');
  });

  test('the same in claimFor directly: intervals alone never make a broad claim', () => {
    const ci = (lo, hi) => ({ estimate: (lo + hi) / 2, ci95: [lo, hi], n_tasks: 5 });
    const c = stats.claimFor({ primary: ci(0.1, 0.5), corroborating: ci(0.05, 0.4) });
    assert.deepEqual([c.verdict, c.broad_claim_allowed, c.broad_claim_blocked_by], ['no_broad_claim', false, ['sample_plan_not_approved']]);
    assert.equal(c.eligibility_rule, 'KAN-44 10885');
  });

  test('a positive primary operational result: at most a scoped operational observation, never broad, without the plan', () => {
    const an = analyze(both);
    assert.equal(an.claim.scoped_operational_observation, true);
    assert.equal(an.claim.broad_claim_allowed, false);
    const W = stats.CLAIM_WORDING;
    assert.equal(an.claim.statement, `${W.none} ${W.scoped} ${W.no_sample_plan}`);
    assert.doesNotMatch(an.claim.statement, /Broad improvement claim supported/);
    assert.match(W.no_sample_plan, /sample_plan_not_approved/);
    assert.match(W.no_sample_plan, /descriptive/i);
    // the operational result alone, the completed pairs crossing 0
    const ci = (lo, hi) => ({ estimate: (lo + hi) / 2, ci95: [lo, hi], n_tasks: 5 });
    const c = stats.claimFor({ primary: ci(0.2, 0.6), corroborating: ci(-0.1, 0.3) });
    assert.deepEqual([c.scoped_operational_observation, c.broad_claim_allowed], [true, false]);
    assert.ok(c.broad_claim_blocked_by.includes('sample_plan_not_approved'));
  });

  test('every manifest made today has no sample plan: sample_plan_not_approved', () => {
    assert.equal(S.ANALYSIS_PLAN.sample_plan, undefined, 'no approval is invented in the default plan');
    for (const spec of [both, { 'T-1': { repo: 'repo-a', reps: [['pass', 'fail']] } }]) {
      const an = analyze(spec);
      assert.equal(an.claim.broad_claim_allowed, false);
      assert.ok(an.claim.broad_claim_blocked_by.includes('sample_plan_not_approved'));
    }
  });

  test('the manifest schema accepts a sample plan only in the declared shape', () => {
    const P = S.ExperimentAnalysisPlan;
    assert.ok(P.safeParse({ ...S.ANALYSIS_PLAN, sample_plan: TEST_PLAN }).success);
    assert.ok(!P.safeParse({ ...S.ANALYSIS_PLAN, sample_plan: { ...TEST_PLAN, frozen: false } }).success, 'not frozen');
    assert.ok(!P.safeParse({ ...S.ANALYSIS_PLAN, sample_plan: { ...TEST_PLAN, independent_review: false } }).success, 'not independently reviewed');
    for (const k of ['reviewed_by', 'review_ref', 'task_repository_coverage', 'sample_size_justification', 'frozen_at']) {
      const { [k]: _, ...rest } = TEST_PLAN;
      assert.ok(!P.safeParse({ ...S.ANALYSIS_PLAN, sample_plan: rest }).success, `missing ${k}`);
    }
    assert.ok(!P.safeParse({ ...S.ANALYSIS_PLAN, sample_plan: { ...TEST_PLAN, extra: 1 } }).success);
  });

  test('a plan frozen after the experiment was created is not prospective: not approved', () => {
    const an = analyze(both, { samplePlan: { ...TEST_PLAN, frozen_at: '2026-12-02T00:00:00.000Z' } });
    assert.equal(an.sample_plan.approved, false);
    assert.equal(an.claim.broad_claim_allowed, false);
    assert.deepEqual(an.claim.broad_claim_blocked_by, ['sample_plan_not_approved']);
  });

  test('a malformed plan is not approved', () => {
    const an = analyze(both, { samplePlan: { frozen: true } });
    assert.equal(an.sample_plan.approved, false);
    assert.equal(an.claim.broad_claim_allowed, false);
  });

  test('with an approved, prospectively frozen plan, the statistical rule still decides (test plan, fixture only)', () => {
    const yes = analyze(both, { samplePlan: TEST_PLAN });
    assert.equal(yes.sample_plan.approved, true);
    assert.deepEqual([yes.claim.broad_claim_allowed, yes.claim.broad_claim_blocked_by, yes.claim.verdict], [true, [], 'broad_improvement']);
    assert.ok(yes.claim.statement.startsWith(stats.CLAIM_WORDING.broad));
    // an approved plan never rescues a degenerate or crossing result
    const one = analyze({ 'T-1': { repo: 'repo-a', reps: [WIN, WIN] } }, { samplePlan: TEST_PLAN });
    assert.equal(one.claim.broad_claim_allowed, false);
    assert.ok(one.claim.reasons.includes('insufficient_complete_pairs'));
    const mixed = analyze({ 'T-1': { repo: 'repo-a', reps: [WIN] }, 'T-2': { repo: 'repo-b', reps: [['pass', 'fail']] } }, { samplePlan: TEST_PLAN });
    assert.equal(mixed.claim.broad_claim_allowed, false);
  });
});

describe('KAN-44 10885 (d): repository clustering among the completed pairs', () => {
  test('distinct tasks AND distinct repositories are reported; one repository gives no cross-repository claim', () => {
    const an = analyze({ 'T-1': { repo: 'repo-a', reps: [WIN] }, 'T-2': { repo: 'repo-a', reps: [WIN] } }, { samplePlan: TEST_PLAN });
    const g = an.claim.completed_pairs_guard;
    assert.deepEqual([g.distinct_tasks, g.distinct_repositories, g.repositories, g.repository_unknown_tasks], [2, 1, ['repo-a'], []]);
    assert.equal(an.claim.cross_repository_claim_allowed, false);
    assert.ok(an.claim.cross_repository_blocked_by.includes('single_repository'));
    // even with the (test) plan, a broad claim from one repository says it does not reach across repositories
    assert.ok(an.claim.statement.includes(stats.CLAIM_WORDING.no_cross_repository));
  });

  test('two repositories with an approved (test) plan: a cross-repository claim is not blocked by clustering', () => {
    const an = analyze({ 'T-1': { repo: 'repo-a', reps: [WIN] }, 'T-2': { repo: 'repo-b', reps: [WIN] }, 'T-3': { repo: 'repo-c', reps: [WIN] } }, { samplePlan: TEST_PLAN });
    assert.equal(an.claim.completed_pairs_guard.distinct_repositories, 3);
    assert.deepEqual([an.claim.cross_repository_claim_allowed, an.claim.cross_repository_blocked_by], [true, []]);
  });

  test('without the plan, no cross-repository claim either, whatever the repositories', () => {
    const an = analyze({ 'T-1': { repo: 'repo-a', reps: [WIN] }, 'T-2': { repo: 'repo-b', reps: [WIN] } });
    assert.equal(an.claim.cross_repository_claim_allowed, false);
    assert.ok(an.claim.cross_repository_blocked_by.includes('sample_plan_not_approved'));
  });

  test('a manifest task without a repository is reported as "repository unknown", never invented', () => {
    const an = analyze({ 'T-1': { reps: [WIN] }, 'T-2': { repo: 'repo-a', reps: [WIN] } }, { samplePlan: TEST_PLAN });
    const g = an.claim.completed_pairs_guard;
    assert.deepEqual([g.distinct_repositories, g.repositories, g.repository_unknown_tasks], [1, ['repo-a'], ['T-1']]);
    assert.equal(an.claim.cross_repository_claim_allowed, false);
    assert.ok(an.claim.cross_repository_blocked_by.includes('repository_unknown'));
  });

  test('claimFor without task rows: repositories unknown, not guessed', () => {
    const c = stats.claimFor({ primary: { estimate: 0.3, ci95: [0.1, 0.5], n_tasks: 5 }, corroborating: { estimate: 0.3, ci95: [0.1, 0.5], n_tasks: 5 } });
    assert.equal(c.completed_pairs_guard.repositories, null);
    assert.equal(c.cross_repository_claim_allowed, false);
    assert.ok(c.cross_repository_blocked_by.includes('repository_unknown'));
  });
});

describe('KAN-44 10885 (e): a tiny engineering smoke run through the real producer stays descriptive', () => {
  let smoke;
  before(async () => { smoke = await experiment('smoke-10885', { repetitions: 2, agentFor: () => quiet() }); });

  test('one task, two repetitions, both pairs completed: guard not met, descriptive only, sample_plan_not_approved', () => {
    const an = reportData(smoke.dir).analysis;
    const g = an.claim.completed_pairs_guard;
    assert.deepEqual([g.completed_pairs, g.distinct_tasks, g.task_ids, g.distinct_repositories, g.repositories, g.met], [2, 1, ['T-30S'], 1, ['dur'], false]);
    assert.equal(an.claim.broad_claim_allowed, false);
    assert.deepEqual(an.claim.broad_claim_blocked_by, ['sample_plan_not_approved']);
    assert.equal(an.claim.descriptive_only, true);
    assert.equal(an.claim.cross_repository_claim_allowed, false);
    assert.deepEqual(an.claim, stats.claimFor(an), 'the stored claim is recomputable from the stored analysis');
  });

  test('the report text shows the guard, the eligibility and the repository clustering', () => {
    const text = buildReport(smoke.dir);
    assert.match(text, /^Completed-pairs guard \(KAN-44 10885; minimum reporting guard only, not a sample-size rule\): 1 distinct task with a completed pair \(2 completed pairs\), 1 distinct repository \(dur\); not met/m);
    assert.match(text, /^Broad claim allowed: no \(sample_plan_not_approved: /m);
    assert.match(text, /^Cross-repository claim: none \(/m);
    assert.match(text, /^Claim\b[^\n]*descriptive only/mi);
  });
});

describe('KAN-44 10885 (f): old qb-report/1 output is unchanged', () => {
  test('analyze() on a manifest without an analysis plan still gives exactly what 824d41f gave, with no new fields', () => {
    const fx = JSON.parse(fs.readFileSync(path.join(FIX, 'analyze-v1.json'), 'utf8'));
    const out = stats.analyze(fx.input.d, fx.input.m);
    assert.deepEqual(out, fx.output);
    assert.equal(out.claim, undefined);
    assert.equal(out.sample_plan, undefined);
  });
  test('the stored qb-report/1 fixture carries none of the 10885 fields', () => {
    const raw = fs.readFileSync(path.join(FIX, 'report-v1.json'), 'utf8');
    assert.doesNotMatch(raw, /broad_claim_allowed|completed_pairs_guard|sample_plan/);
  });
});

describe('KAN-44 10885: the protocol states the ruling', () => {
  const doc = fs.readFileSync(path.join(__dirname, '../../docs/bench/protocol.md'), 'utf8');
  const s5 = doc.slice(doc.indexOf('## 5.'), doc.indexOf('## 6.'));
  test('§5 calls the 2-distinct-task rule a reporting guard, separate from claim eligibility', () => {
    assert.match(s5, /KAN-44 10885/);
    assert.match(s5, /2 distinct tasks/i);
    assert.match(s5, /two repetitions of the same task do not meet it/i);
    assert.match(s5, /not a sample-size rule/i);
    assert.match(s5, /sample_plan_not_approved/);
    assert.match(s5, /broad_claim_allowed/);
    assert.match(s5, /analysis_plan\.sample_plan/);
    assert.match(s5, /repository unknown/i);
    assert.doesNotMatch(s5, /fewer than 2 tasks with a completed pair\)/, 'the old wording is replaced by the distinct-task wording');
  });
});
