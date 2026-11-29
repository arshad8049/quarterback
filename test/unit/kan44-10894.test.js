/**
 * KAN-44 senior ruling 10894 (#41):
 *   "Approval fields plus a timestamp alone cannot establish that results met the sample plan. Before
 *    broad_claim_allowed=true, verify actual task/repository coverage against the frozen requirements OR require explicit
 *    reviewer sign-off tied to that exact immutable plan and report. Until then fail closed with coverage_not_verified.
 *    A bounded manual review is acceptable; no generic statistical framework is requested. Independence remains a human
 *    assertion requiring review."
 *
 * What is checked here:
 *   - an approved, prospectively frozen sample plan alone never allows a broad claim: `coverage_not_verified`;
 *   - route (i): `task_repository_coverage` in the machine-checkable shape ({ required_task_ids, min_distinct_repositories })
 *     is checked exactly against the tasks and known repositories that have a completed pair;
 *   - route (ii): a reviewer sign-off (`coverage-signoff.json`, qb-coverage-signoff/1) names the sha256 (canonical JSON) of
 *     the exact sample plan AND of the exact analysis; both must match what the code recomputes;
 *   - mismatched hashes, missing coverage, a sign-off for another plan, analysis or experiment, and a timestamp or approval
 *     fields alone all fail closed;
 *   - independence of the review is reported as a human assertion, never verified by code;
 *   - qb-report/1 is unchanged.
 * Multi-task cases go through stats.analyze (the code reportData calls); the sign-off file is read by the real producer
 * path (runExperiment -> recordTrial -> reportData). No model, no Docker, dummy credential only. Every plan and sign-off
 * here is a TEST FIXTURE, not a real approval.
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
const BASE = Object.freeze({ frozen: true, frozen_at: '2026-11-30T00:00:00.000Z', independent_review: true,
  reviewed_by: 'test-reviewer (fixture, not a real approval)', review_ref: 'TEST-ONLY-0000', sample_size_justification: 'fixture only' });
/** Coverage in prose only: valid, approved, but not machine-checkable (needs a sign-off). TEST ONLY. */
const PROSE = Object.freeze({ ...BASE, task_repository_coverage: 'three tasks from three repositories (prose, not machine-checkable)' });
/** Machine-checkable coverage: these three tasks, from at least three known repositories. TEST ONLY. */
const COVER = Object.freeze({ ...BASE, task_repository_coverage: { required_task_ids: ['T-1', 'T-2', 'T-3'], min_distinct_repositories: 3 } });

function data(spec, { samplePlan, createdAt = CREATED, id = 'e-10894' } = {}) {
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
    m: { experiment_id: id, created_at: createdAt, tasks, arms: [{ id: 'A' }, { id: 'E' }], trial_plan: { seed: 's' }, analysis_plan } };
}
const analyze = (spec, o = {}) => { const { d, m } = data(spec, o); return stats.analyze(d, m, { coverage_signoff: o.signoff }); };
const WIN = ['fail', 'pass'];
const THREE = Object.freeze({ 'T-1': { repo: 'repo-a', reps: [WIN] }, 'T-2': { repo: 'repo-b', reps: [WIN] }, 'T-3': { repo: 'repo-c', reps: [WIN] } });
/** A sign-off built from what the code reports for `an` (hashes copied from the report, as a reviewer would). */
const signoffFor = (an, over = {}) => ({ schema: 'qb-coverage-signoff/1', experiment_id: 'e-10894',
  sample_plan_sha256: an.coverage.sample_plan_sha256, analysis_sha256: an.coverage.analysis_sha256,
  attests: 'actual_coverage_meets_frozen_sample_plan', reviewed_by: 'test-reviewer (fixture)', review_ref: 'TEST-ONLY-0001',
  signed_at: '2026-12-02T00:00:00.000Z', ...over });

before(() => setup('kan44-10894-'));
after(() => teardown());

describe('KAN-44 10894: an approved plan alone fails closed with coverage_not_verified', () => {
  test('approved, prospectively frozen plan, both intervals positive, guard met, no coverage check possible: not allowed', () => {
    const an = analyze(THREE, { samplePlan: PROSE });
    assert.ok(an.primary.ci95[0] > 0 && an.corroborating.ci95[0] > 0, 'fixture: both intervals exclude 0 positively');
    assert.equal(an.sample_plan.approved, true);
    assert.deepEqual(an.claim.reasons, []);
    assert.equal(an.claim.broad_claim_allowed, false);
    assert.deepEqual(an.claim.broad_claim_blocked_by, ['coverage_not_verified']);
    assert.equal(an.claim.verdict, 'no_broad_claim');
    assert.equal(an.claim.descriptive_only, true);
    assert.equal(an.coverage.rule, 'KAN-44 10894');
    assert.deepEqual([an.coverage.verified, an.coverage.reason, an.coverage.method], [false, 'coverage_not_verified', null]);
    assert.ok(an.claim.statement.includes(stats.CLAIM_WORDING.no_coverage));
    assert.doesNotMatch(an.claim.statement, /Broad improvement claim supported/);
    assert.ok(an.claim.cross_repository_blocked_by.includes('coverage_not_verified'));
    assert.equal(an.claim.cross_repository_claim_allowed, false);
  });

  test('claimFor with an approved plan but no coverage result: fails closed', () => {
    const ci = (lo, hi) => ({ estimate: (lo + hi) / 2, ci95: [lo, hi], n_tasks: 5 });
    const c = stats.claimFor({ primary: ci(0.1, 0.5), corroborating: ci(0.05, 0.4), sample_plan: { approved: true } });
    assert.deepEqual([c.broad_claim_allowed, c.broad_claim_blocked_by], [false, ['coverage_not_verified']]);
    const c2 = stats.claimFor({ primary: ci(0.1, 0.5), corroborating: ci(0.05, 0.4), sample_plan: { approved: true }, coverage: { verified: 'yes' } });
    assert.equal(c2.broad_claim_allowed, false, 'only verified === true counts');
  });

  test('without an approved plan the reason stays sample_plan_not_approved (coverage is checked against the plan)', () => {
    const an = analyze(THREE);
    assert.deepEqual(an.claim.broad_claim_blocked_by, ['sample_plan_not_approved']);
    assert.equal(an.coverage.verified, false);
    assert.equal(an.coverage.sample_plan_sha256, null);
  });
});

describe('KAN-44 10894 route (i): machine-checkable coverage, checked exactly', () => {
  test('the schema accepts coverage as prose or as { required_task_ids, min_distinct_repositories }, nothing looser', () => {
    const P = S.ExperimentAnalysisPlan;
    const ok = (cov) => P.safeParse({ ...S.ANALYSIS_PLAN, sample_plan: { ...BASE, task_repository_coverage: cov } }).success;
    assert.ok(ok('prose'));
    assert.ok(ok({ required_task_ids: ['T-1'] }));
    assert.ok(ok({ min_distinct_repositories: 2 }));
    assert.ok(ok({ required_task_ids: ['T-1', 'T-2'], min_distinct_repositories: 2 }));
    assert.ok(!ok({}), 'no requirement at all');
    assert.ok(!ok({ required_task_ids: [] }), 'empty task list');
    assert.ok(!ok({ required_task_ids: ['T-1', 'T-1'] }), 'duplicate task ids');
    assert.ok(!ok({ min_distinct_repositories: 0 }));
    assert.ok(!ok({ min_distinct_repositories: 1.5 }));
    assert.ok(!ok({ required_task_ids: ['T-1'], statistical_power: 0.8 }), 'strict: no generic statistical framework');
  });

  test('every required task has a completed pair and enough known repositories: verified, broad claim allowed', () => {
    const an = analyze(THREE, { samplePlan: COVER });
    assert.deepEqual([an.coverage.verified, an.coverage.method, an.coverage.reason], [true, 'task_repository_coverage', null]);
    assert.deepEqual(an.coverage.missing_task_ids, []);
    assert.deepEqual(an.coverage.observed, { task_ids: ['T-1', 'T-2', 'T-3'], distinct_repositories: 3, repositories: ['repo-a', 'repo-b', 'repo-c'] });
    assert.deepEqual([an.claim.broad_claim_allowed, an.claim.broad_claim_blocked_by, an.claim.verdict], [true, [], 'broad_improvement']);
  });

  test('a required task missing from the results: not verified, the missing task is named', () => {
    const spec = { 'T-1': { repo: 'repo-a', reps: [WIN] }, 'T-2': { repo: 'repo-b', reps: [WIN] }, 'T-4': { repo: 'repo-c', reps: [WIN] } };
    const an = analyze(spec, { samplePlan: COVER });
    assert.deepEqual(an.claim.reasons, [], 'fixture: the statistics alone would allow it');
    assert.deepEqual([an.coverage.verified, an.coverage.reason, an.coverage.missing_task_ids], [false, 'coverage_not_verified', ['T-3']]);
    assert.deepEqual([an.claim.broad_claim_allowed, an.claim.broad_claim_blocked_by], [false, ['coverage_not_verified']]);
  });

  test('a required task present but without a completed pair does not count as covered', () => {
    const spec = { ...THREE, 'T-3': { repo: 'repo-c', reps: [['pass', null]] }, 'T-4': { repo: 'repo-d', reps: [WIN] } };
    const an = analyze(spec, { samplePlan: COVER });
    assert.deepEqual(an.coverage.missing_task_ids, ['T-3']);
    assert.equal(an.claim.broad_claim_allowed, false);
  });

  test('too few distinct known repositories: not verified; an unknown repository does not count', () => {
    const two = { 'T-1': { repo: 'repo-a', reps: [WIN] }, 'T-2': { repo: 'repo-b', reps: [WIN] }, 'T-3': { repo: 'repo-b', reps: [WIN] } };
    const a = analyze(two, { samplePlan: COVER });
    assert.deepEqual([a.coverage.verified, a.coverage.observed.distinct_repositories], [false, 2]);
    assert.equal(a.claim.broad_claim_allowed, false);
    const unknown = { 'T-1': { repo: 'repo-a', reps: [WIN] }, 'T-2': { repo: 'repo-b', reps: [WIN] }, 'T-3': { reps: [WIN] } };
    const b = analyze(unknown, { samplePlan: COVER });
    assert.deepEqual([b.coverage.verified, b.coverage.observed.distinct_repositories], [false, 2]);
    assert.equal(b.claim.broad_claim_allowed, false);
  });

  test('prose coverage is not machine-checkable: not verified without a sign-off', () => {
    const an = analyze(THREE, { samplePlan: PROSE });
    assert.equal(an.coverage.verified, false);
    assert.match(an.coverage.detail.join(' '), /not machine-checkable/);
  });
});

describe('KAN-44 10894 route (ii): a reviewer sign-off tied to the exact plan and analysis hashes', () => {
  test('the hashes are sha256 over canonical JSON of the sample plan and of the analysis (before eligibility)', () => {
    const an = analyze(THREE, { samplePlan: PROSE });
    assert.equal(an.coverage.sample_plan_sha256, S.hashOf(PROSE));
    const { experiment_id } = data(THREE, { samplePlan: PROSE }).m;
    const expected = S.hashOf({ experiment_id, analysis_version: an.analysis_version, endpoints: an.endpoints, primary: an.primary,
      corroborating: an.corroborating, secondary: an.secondary, strata: an.strata, completion: an.completion });
    assert.equal(an.coverage.analysis_sha256, expected);
    assert.match(an.coverage.analysis_sha256, /^[0-9a-f]{64}$/);
  });

  test('a matching sign-off verifies coverage: broad claim allowed (fixture only)', () => {
    const an0 = analyze(THREE, { samplePlan: PROSE });
    const an = analyze(THREE, { samplePlan: PROSE, signoff: signoffFor(an0) });
    assert.deepEqual([an.coverage.verified, an.coverage.method, an.coverage.reason], [true, 'reviewer_signoff', null]);
    assert.deepEqual(an.coverage.signoff, { reviewed_by: 'test-reviewer (fixture)', review_ref: 'TEST-ONLY-0001', signed_at: '2026-12-02T00:00:00.000Z' });
    assert.equal(an.claim.broad_claim_allowed, true);
    assert.equal(an.coverage.analysis_sha256, an0.coverage.analysis_sha256, 'the sign-off does not change the analysis hash');
  });

  test('a sign-off for a different plan fails closed', () => {
    const an0 = analyze(THREE, { samplePlan: PROSE });
    const other = S.hashOf({ ...PROSE, review_ref: 'OTHER' });
    const an = analyze(THREE, { samplePlan: PROSE, signoff: signoffFor(an0, { sample_plan_sha256: other }) });
    assert.deepEqual([an.coverage.verified, an.coverage.reason], [false, 'coverage_not_verified']);
    assert.match(an.coverage.detail.join(' '), /sample plan/);
    assert.equal(an.claim.broad_claim_allowed, false);
  });

  test('a sign-off for a different report/analysis fails closed', () => {
    const otherAn = analyze({ ...THREE, 'T-4': { repo: 'repo-d', reps: [WIN] } }, { samplePlan: PROSE });
    const an = analyze(THREE, { samplePlan: PROSE, signoff: signoffFor(otherAn) });
    assert.notEqual(otherAn.coverage.analysis_sha256, an.coverage.analysis_sha256);
    assert.equal(an.coverage.verified, false);
    assert.match(an.coverage.detail.join(' '), /analysis/);
    assert.equal(an.claim.broad_claim_allowed, false);
  });

  test('a sign-off for another experiment fails closed', () => {
    const an0 = analyze(THREE, { samplePlan: PROSE });
    const an = analyze(THREE, { samplePlan: PROSE, signoff: signoffFor(an0, { experiment_id: 'e-other' }) });
    assert.equal(an.coverage.verified, false);
    assert.equal(an.claim.broad_claim_allowed, false);
  });

  test('a timestamp alone, or approval fields plus a timestamp, fail closed', () => {
    const an0 = analyze(THREE, { samplePlan: PROSE });
    const cases = [
      { signed_at: '2026-12-02T00:00:00.000Z' },
      { reviewed_by: 'r', review_ref: 'x', signed_at: '2026-12-02T00:00:00.000Z', approved: true },
      (({ analysis_sha256: _, ...rest }) => rest)(signoffFor(an0)),
      (({ sample_plan_sha256: _, ...rest }) => rest)(signoffFor(an0)),
      signoffFor(an0, { attests: 'approved' }),
      signoffFor(an0, { analysis_sha256: an0.coverage.analysis_sha256.toUpperCase() }),
      { ...signoffFor(an0), extra: true },
      'approved',
      null,
    ];
    for (const s of cases) {
      const an = analyze(THREE, { samplePlan: PROSE, signoff: s });
      assert.equal(an.coverage.verified, false, `sign-off ${JSON.stringify(s)} must fail closed`);
      assert.equal(an.claim.broad_claim_allowed, false);
      assert.ok(an.claim.broad_claim_blocked_by.includes('coverage_not_verified'));
    }
  });

  test('a sign-off never rescues a missing plan or a failing statistical rule', () => {
    const an0 = analyze(THREE, { samplePlan: PROSE });
    const noPlan = analyze(THREE, { signoff: signoffFor(an0) });
    assert.deepEqual([noPlan.claim.broad_claim_allowed, noPlan.claim.broad_claim_blocked_by], [false, ['sample_plan_not_approved']]);
    const mixedSpec = { 'T-1': { repo: 'repo-a', reps: [WIN] }, 'T-2': { repo: 'repo-b', reps: [['pass', 'fail']] } };
    const m0 = analyze(mixedSpec, { samplePlan: PROSE });
    const mixed = analyze(mixedSpec, { samplePlan: PROSE, signoff: signoffFor(m0) });
    assert.equal(mixed.coverage.verified, true);
    assert.equal(mixed.claim.broad_claim_allowed, false);
  });
});

describe('KAN-44 10894: independence stays a human assertion', () => {
  test('the analysis labels the independent review a human assertion, not verified by code, with or without a plan', () => {
    for (const o of [{}, { samplePlan: PROSE }, { samplePlan: COVER }]) {
      const ind = analyze(THREE, o).sample_plan.independence;
      assert.equal(ind.status, 'human_assertion');
      assert.equal(ind.verified_by_code, false);
      assert.match(ind.note, /requires review/);
    }
  });
});

describe('KAN-44 10894 through the real producer: coverage-signoff.json in the experiment directory', () => {
  const PLAN = { ...S.ANALYSIS_PLAN, sample_plan: { ...PROSE, frozen_at: '2020-01-01T00:00:00.000Z' } };
  let run;
  before(async () => { run = await experiment('cov-10894', { repetitions: 2, agentFor: () => quiet(), analysisPlan: PLAN }); });

  test('without a sign-off: coverage_not_verified, with both hashes printed for a reviewer', () => {
    const an = reportData(run.dir).analysis;
    assert.equal(an.sample_plan.approved, true);
    assert.deepEqual([an.coverage.verified, an.coverage.reason], [false, 'coverage_not_verified']);
    assert.ok(an.claim.broad_claim_blocked_by.includes('coverage_not_verified'));
    const text = buildReport(run.dir);
    assert.ok(text.includes(an.coverage.sample_plan_sha256) && text.includes(an.coverage.analysis_sha256));
    assert.match(text, /^Coverage \(KAN-44 10894\): not verified \(coverage_not_verified/m);
    assert.match(text, /^Independent review: a human assertion, not verified by code; requires review\./m);
    assert.equal(buildReport(run.dir), text, 'byte-identical');
  });

  test('a matching sign-off file verifies coverage; the guard (1 task) still blocks the claim', () => {
    const an0 = reportData(run.dir).analysis;
    const file = path.join(run.dir, 'coverage-signoff.json');
    fs.writeFileSync(file, JSON.stringify({ ...signoffFor(an0), experiment_id: JSON.parse(fs.readFileSync(path.join(run.dir, 'manifest.json'), 'utf8')).experiment_id }));
    try {
      const an = reportData(run.dir).analysis;
      assert.deepEqual([an.coverage.verified, an.coverage.method], [true, 'reviewer_signoff']);
      assert.equal(an.claim.broad_claim_allowed, false, 'the completed-pairs guard is not met with one task');
      assert.match(buildReport(run.dir), /^Coverage \(KAN-44 10894\): verified by reviewer sign-off/m);
      fs.writeFileSync(file, JSON.stringify({ ...signoffFor(an0), analysis_sha256: 'f'.repeat(64) }));
      assert.equal(reportData(run.dir).analysis.coverage.verified, false);
      fs.writeFileSync(file, '{ not json');
      const bad = reportData(run.dir).analysis.coverage;
      assert.deepEqual([bad.verified, bad.reason], [false, 'coverage_not_verified']);
    } finally { fs.rmSync(file, { force: true }); }
  });
});

describe('KAN-44 10894: qb-report/1 unchanged, docs state the rule', () => {
  test('a manifest without an analysis plan gets exactly the old output', () => {
    const fx = JSON.parse(fs.readFileSync(path.join(FIX, 'analyze-v1.json'), 'utf8'));
    const out = stats.analyze(fx.input.d, fx.input.m);
    assert.deepEqual(out, fx.output);
    assert.equal(out.coverage, undefined);
    assert.doesNotMatch(fs.readFileSync(path.join(FIX, 'report-v1.json'), 'utf8'), /coverage_not_verified|coverage-signoff/);
  });

  test('protocol §5 and experiments.md state coverage_not_verified, the two routes and independence as a human assertion', () => {
    const doc = fs.readFileSync(path.join(__dirname, '../../docs/bench/protocol.md'), 'utf8');
    const s5 = doc.slice(doc.indexOf('## 5.'), doc.indexOf('## 6.'));
    for (const re of [/KAN-44 10894/, /coverage_not_verified/, /required_task_ids/, /min_distinct_repositories/, /coverage-signoff\.json/,
      /qb-coverage-signoff\/1/, /analysis_sha256/, /sample_plan_sha256/, /human assertion/i, /timestamp alone/i]) assert.match(s5, re);
    for (const w of Object.values(stats.CLAIM_WORDING)) assert.ok(s5.includes(w), `protocol §5 lacks: ${w}`);
    const ex = fs.readFileSync(path.join(__dirname, '../../docs/bench/experiments.md'), 'utf8');
    for (const re of [/KAN-44 10894/, /coverage_not_verified/, /coverage-signoff\.json/, /human assertion/i]) assert.match(ex, re);
  });
});
