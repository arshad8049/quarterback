/**
 * KAN-44 senior finding 10908 (#41, on ac0286f):
 *   "coverageStatus falls through from FAILED explicit machine-checkable requirements to reviewer sign-off and can return
 *    verified. Do not let a sign-off waive an objectively unmet required_task_ids/min_distinct_repositories condition after
 *    seeing results. Machine-checkable failures must remain failures; human review is for prose/non-machine-checkable
 *    coverage. Add a regression with a correctly hashed sign-off AND a missing required task, which must still block broad
 *    claims. Keep planned-denominator accounting intact."
 *
 * What is checked here (through stats.analyze, the code reportData calls, and through the real producer for the file path):
 *   - a correctly hashed sign-off plus a missing required task: not verified, broad_claim_allowed=false, coverage_not_verified;
 *   - a correctly hashed sign-off plus a min_distinct_repositories shortfall: the same;
 *   - an object-shaped coverage that is not a valid requirement is a failure, not "prose", and is not waivable either;
 *   - the sign-off route still works for prose coverage only;
 *   - the planned denominator of the primary endpoint is unchanged: a missing required task stays in the primary
 *     (operational) endpoint as an assigned trial with no success, and the sign-off does not change the analysis.
 * Every plan and sign-off here is a TEST FIXTURE, not a real approval. No model, no Docker, dummy credential only.
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const S = require('../../bench/schemas');
const stats = require('../../bench/stats');
const { reportData, buildReport } = require('../../bench/report');
const { quiet, experiment, setup, teardown } = require('../helpers/kan44-experiment');

const CREATED = '2026-12-01T00:00:00.000Z';
const BASE = Object.freeze({ frozen: true, frozen_at: '2026-11-30T00:00:00.000Z', independent_review: true,
  reviewed_by: 'test-reviewer (fixture, not a real approval)', review_ref: 'TEST-ONLY-0000', sample_size_justification: 'fixture only' });
const PROSE = Object.freeze({ ...BASE, task_repository_coverage: 'three tasks from three repositories (prose, not machine-checkable)' });
const COVER = Object.freeze({ ...BASE, task_repository_coverage: { required_task_ids: ['T-1', 'T-2', 'T-3'], min_distinct_repositories: 3 } });
const TASKS_ONLY = Object.freeze({ ...BASE, task_repository_coverage: { required_task_ids: ['T-1', 'T-2', 'T-3'] } });
const REPOS_ONLY = Object.freeze({ ...BASE, task_repository_coverage: { min_distinct_repositories: 3 } });

function data(spec, { samplePlan, id = 'e-10908' } = {}) {
  const rows = []; const arms = { A: { planned: 0, scored: 0, pass: 0, attrition: {} }, E: { planned: 0, scored: 0, pass: 0, attrition: {} } };
  for (const [task_id, t] of Object.entries(spec)) {
    t.reps.forEach(([a, e], i) => {
      for (const [arm, score] of [['A', a], ['E', e]]) {
        rows.push({ task_id, repetition: i + 1, arm, score, planned: true });
        arms[arm].planned++; if (score) arms[arm].scored++; if (score === 'pass') arms[arm].pass++;
      }
    });
  }
  const tasks = Object.entries(spec).map(([tid, t]) => ({ id: tid, version: 1, spec_sha256: 'c'.repeat(64), split: 'dev', repo_commit: 'c'.repeat(40), lockfiles: {},
    ...(t.repo ? { stratum: { type: 'bug_fix', repository: t.repo } } : {}) }));
  const analysis_plan = samplePlan ? { ...S.ANALYSIS_PLAN, sample_plan: samplePlan } : S.ANALYSIS_PLAN;
  return { d: { primary_comparison: ['A', 'E'], rows, arms },
    m: { experiment_id: id, created_at: CREATED, tasks, arms: [{ id: 'A' }, { id: 'E' }], trial_plan: { seed: 's' }, analysis_plan } };
}
const analyze = (spec, o = {}) => { const { d, m } = data(spec, o); return stats.analyze(d, m, { coverage_signoff: o.signoff }); };
const WIN = ['fail', 'pass'];
/** T-3 is required but has no completed pair (the E trial was lost: attrition); T-4..T-7 keep the statistics positive. */
const MISSING_T3 = Object.freeze({ 'T-1': { repo: 'repo-a', reps: [WIN] }, 'T-2': { repo: 'repo-b', reps: [WIN] },
  'T-3': { repo: 'repo-c', reps: [['fail', null]] }, 'T-4': { repo: 'repo-d', reps: [WIN] }, 'T-5': { repo: 'repo-e', reps: [WIN] },
  'T-6': { repo: 'repo-f', reps: [WIN] }, 'T-7': { repo: 'repo-g', reps: [WIN] } });
/** All three required tasks complete, but from only two known repositories. */
const TWO_REPOS = Object.freeze({ 'T-1': { repo: 'repo-a', reps: [WIN] }, 'T-2': { repo: 'repo-b', reps: [WIN] }, 'T-3': { repo: 'repo-b', reps: [WIN] } });
const THREE = Object.freeze({ 'T-1': { repo: 'repo-a', reps: [WIN] }, 'T-2': { repo: 'repo-b', reps: [WIN] }, 'T-3': { repo: 'repo-c', reps: [WIN] } });
/** A sign-off whose hashes are copied from what the code reports for `an`: correctly hashed. */
const signoffFor = (an, over = {}) => ({ schema: 'qb-coverage-signoff/1', experiment_id: 'e-10908',
  sample_plan_sha256: an.coverage.sample_plan_sha256, analysis_sha256: an.coverage.analysis_sha256,
  attests: 'actual_coverage_meets_frozen_sample_plan', reviewed_by: 'test-reviewer (fixture)', review_ref: 'TEST-ONLY-0001',
  signed_at: '2026-12-02T00:00:00.000Z', ...over });

function assertBlocked(an, label) {
  assert.equal(an.sample_plan.approved, true, `${label}: fixture plan is approved`);
  assert.equal(an.coverage.verified, false, `${label}: a sign-off must not waive a failed machine-checkable requirement`);
  assert.equal(an.coverage.method, null, label);
  assert.equal(an.coverage.reason, 'coverage_not_verified', label);
  assert.equal(an.coverage.requirement_failed, true, `${label}: marked as a failed machine-checkable requirement`);
  assert.equal(an.coverage.overridable, false, `${label}: not overridable by a sign-off`);
  assert.equal(an.coverage.signoff, null, label);
  assert.match(an.coverage.detail.join(' '), /cannot waive/, `${label}: says the sign-off was not applied`);
  assert.equal(an.claim.broad_claim_allowed, false, label);
  assert.ok(an.claim.broad_claim_blocked_by.includes('coverage_not_verified'), label);
  assert.equal(an.claim.verdict, 'no_broad_claim', label);
  assert.equal(an.claim.cross_repository_claim_allowed, false, label);
}

before(() => setup('kan44-10908-'));
after(() => teardown());

describe('KAN-44 10908: a correctly hashed sign-off never waives a failed machine-checkable requirement', () => {
  test('missing required task + correctly hashed sign-off: still not verified, broad claim blocked', () => {
    for (const plan of [COVER, TASKS_ONLY]) {
      const an0 = analyze(MISSING_T3, { samplePlan: plan });
      assert.deepEqual(an0.claim.reasons, [], 'fixture: the statistics alone would allow a broad claim');
      assert.deepEqual(an0.coverage.missing_task_ids, ['T-3']);
      const so = signoffFor(an0);
      assert.equal(so.sample_plan_sha256, S.hashOf(plan), 'fixture: the sign-off names the exact plan');
      const an = analyze(MISSING_T3, { samplePlan: plan, signoff: so });
      assert.equal(an.coverage.analysis_sha256, so.analysis_sha256, 'fixture: the sign-off names the exact analysis');
      assertBlocked(an, `missing T-3 (${JSON.stringify(plan.task_repository_coverage)})`);
      assert.deepEqual(an.coverage.missing_task_ids, ['T-3']);
    }
  });

  test('min_distinct_repositories shortfall + correctly hashed sign-off: still not verified, broad claim blocked', () => {
    for (const plan of [COVER, REPOS_ONLY]) {
      const an0 = analyze(TWO_REPOS, { samplePlan: plan });
      assert.deepEqual(an0.claim.reasons, [], 'fixture: the statistics alone would allow a broad claim');
      const an = analyze(TWO_REPOS, { samplePlan: plan, signoff: signoffFor(an0) });
      assertBlocked(an, `2 of 3 repositories (${JSON.stringify(plan.task_repository_coverage)})`);
      assert.equal(an.coverage.observed.distinct_repositories, 2);
      assert.match(an.coverage.detail.join(' '), /the plan requires 3/);
    }
  });

  test('an object-shaped coverage that is not a valid requirement is a failure, not prose, and not waivable', () => {
    const an0 = analyze(THREE, { samplePlan: COVER });
    const { m } = data(THREE, { samplePlan: COVER });
    const bad = { ...COVER, task_repository_coverage: { required_task_ids: [] } };
    m.analysis_plan = { ...m.analysis_plan, sample_plan: bad };
    const an = { analysis_version: an0.analysis_version, endpoints: an0.endpoints, primary: an0.primary, corroborating: an0.corroborating,
      secondary: an0.secondary, strata: an0.strata, completion: an0.completion };
    const so = signoffFor(an0, { sample_plan_sha256: S.hashOf(bad) });
    const cv = stats.coverageStatus(m, an, stats.completedPairsGuard(an0.corroborating), so);
    assert.deepEqual([cv.verified, cv.method, cv.requirement_failed, cv.overridable], [false, null, true, false]);
    assert.doesNotMatch(cv.detail.join(' '), /prose/);
  });

  test('a met machine-checkable requirement still verifies without a sign-off (unchanged)', () => {
    const an = analyze(THREE, { samplePlan: COVER });
    assert.deepEqual([an.coverage.verified, an.coverage.method, an.coverage.requirement_failed], [true, 'task_repository_coverage', false]);
    assert.equal(an.claim.broad_claim_allowed, true);
  });

  test('the sign-off route applies to prose coverage only (unchanged)', () => {
    const an0 = analyze(THREE, { samplePlan: PROSE });
    assert.equal(an0.coverage.requirement_failed, false, 'prose is not a failed machine-checkable requirement');
    const an = analyze(THREE, { samplePlan: PROSE, signoff: signoffFor(an0) });
    assert.deepEqual([an.coverage.verified, an.coverage.method], [true, 'reviewer_signoff']);
    assert.equal(an.claim.broad_claim_allowed, true);
  });
});

describe('KAN-44 10908: planned-denominator accounting stays intact', () => {
  test('the missing required task stays in the primary endpoint as an assigned trial with no success', () => {
    const an0 = analyze(MISSING_T3, { samplePlan: COVER });
    const an = analyze(MISSING_T3, { samplePlan: COVER, signoff: signoffFor(an0) });
    assert.equal(an.primary.endpoint, 'operational_planned_denominator');
    assert.equal(an.primary.selection_limited, false);
    assert.equal(an.primary.n_tasks, 7, 'every planned task counts in the primary endpoint');
    const t3 = an.primary.tasks.find((t) => t.task_id === 'T-3');
    assert.deepEqual([t3.assigned, t3.success_x, t3.success_y, t3.effect], [1, 0, 0, 0], 'attrition counts as no success');
    assert.equal(an.corroborating.n_tasks, 6, 'only the complete-case check drops T-3');
    assert.deepEqual(an.primary, an0.primary, 'the sign-off does not change the primary endpoint');
    assert.equal(an.coverage.analysis_sha256, an0.coverage.analysis_sha256, 'the sign-off does not change the analysis');
  });
});

describe('KAN-44 10908 through the real producer: coverage-signoff.json cannot waive a missing required task', () => {
  const PLAN = { ...S.ANALYSIS_PLAN, sample_plan: { ...BASE, frozen_at: '2020-01-01T00:00:00.000Z',
    task_repository_coverage: { required_task_ids: ['T-does-not-exist'] } } };
  let run;
  before(async () => { run = await experiment('cov-10908', { repetitions: 2, agentFor: () => quiet(), analysisPlan: PLAN }); });

  test('a correctly hashed sign-off file is not applied; the report says coverage is not verified', () => {
    const an0 = reportData(run.dir).analysis;
    assert.deepEqual(an0.coverage.missing_task_ids, ['T-does-not-exist']);
    const id = JSON.parse(fs.readFileSync(path.join(run.dir, 'manifest.json'), 'utf8')).experiment_id;
    const file = path.join(run.dir, 'coverage-signoff.json');
    fs.writeFileSync(file, JSON.stringify(signoffFor(an0, { experiment_id: id })));
    try {
      const an = reportData(run.dir).analysis;
      assert.deepEqual([an.coverage.verified, an.coverage.method, an.coverage.requirement_failed], [false, null, true]);
      assert.equal(an.claim.broad_claim_allowed, false);
      assert.match(buildReport(run.dir), /^Coverage \(KAN-44 10894\): not verified \(coverage_not_verified/m);
    } finally { fs.rmSync(file, { force: true }); }
  });
});

describe('KAN-44 10908: docs state that a failed machine-checkable requirement is final', () => {
  test('protocol §5 and experiments.md: sign-off for prose coverage only; no sign-off waives a failed requirement', () => {
    const doc = fs.readFileSync(path.join(__dirname, '../../docs/bench/protocol.md'), 'utf8');
    const s5 = doc.slice(doc.indexOf('## 5.'), doc.indexOf('## 6.'));
    for (const re of [/KAN-44 10908/, /for prose coverage only/, /requirement_failed/, /overridable: false/]) assert.match(s5, re);
    const ex = fs.readFileSync(path.join(__dirname, '../../docs/bench/experiments.md'), 'utf8');
    for (const re of [/KAN-44 10908/, /prose \(not machine-checkable\) coverage only/]) assert.match(ex, re);
  });
});
