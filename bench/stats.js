/**
 * bench/stats.js — the predeclared analysis (QB-30, docs/bench/protocol.md).
 *
 * Statistical unit: the TASK. Repeated trials are nested within a task and tasks are
 * grouped by repository, so trials are never treated as independent observations.
 *
 *   task effect   d_t = (passes of Y − passes of X) / matched pairs, over that task's
 *                 matched repetitions (both arms scored); a task with no matched pair has
 *                 no effect and is reported as unmatched — never as 0
 *   estimate      the mean of task effects (each task weighs the same, however many trials)
 *   uncertainty   a two-stage CLUSTER BOOTSTRAP: resample repositories with replacement, then
 *                 tasks within each sampled repository with replacement; percentile 95% CI.
 *                 Seeded from the experiment, so the report stays byte-reproducible.
 *
 *   operational   success per ASSIGNED repetition: over the repetitions planned for both arms,
 *                 anything but a pass (fail, agent error, timeout, infra/grader error, missing)
 *                 counts as no success. The complete-case analysis (labelled secondary and selection-limited,
 *                 KAN-44 10865) drops a pair when either arm
 *                 has no score, so an arm that errors out on hard tasks could look better among
 *                 its surviving runs; this endpoint is reported next to it, with the same bootstrap.
 *
 * KAN-44 10876: for an experiment whose manifest carries `analysis_plan` (qb-analysis/2, every experiment created from
 * now on), the operational result is the PRIMARY endpoint (`analysis.primary`) and the completed-pairs result is the
 * corroborating check (`analysis.corroborating`, secondary, selection-limited); `claimFor` applies the claim rule.
 * KAN-44 10885: the 2-distinct-task completed-pairs guard is a reporting guard only; `broad_claim_allowed` also needs an
 * approved, prospectively frozen `analysis_plan.sample_plan` (none exists yet: `sample_plan_not_approved`).
 * KAN-44 10894: an approved plan alone is not enough. The actual coverage must be verified against the plan
 * (`coverageStatus`: its machine-checkable `task_repository_coverage`, or a qb-coverage-signoff/1 tied to the plan and
 * analysis hashes); otherwise `coverage_not_verified`. Independence of the review is a human assertion, never verified.
 * A manifest without the plan was frozen before that decision: it gets the earlier output, unchanged (`analyzeV1`).
 *
 * Ordinary McNemar over all trial rows is deliberately NOT used: it treats repeated trials
 * of one task as independent and overstates the evidence.
 */

const S = require('./schemas');

const B_DEFAULT = 2000;

function rng(seed) {
  let a = parseInt(S.sha256(Buffer.from(String(seed))).slice(0, 8), 16) >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const round = (x) => (x === null ? null : Math.round(x * 10000) / 10000);
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/**
 * Per-task paired effects of Y over X from report rows ({ task_id, repetition, arm, score }).
 * @returns {Array<{ task_id, matched, pass_x, pass_y, effect }>}
 */
function taskEffects(rows, X, Y) {
  const byTask = new Map();
  const key = (r) => `${r.task_id}\0${r.repetition}`;
  const reps = new Map();
  for (const r of rows) {
    if (!reps.has(key(r))) reps.set(key(r), { task_id: r.task_id, arms: {} });
    reps.get(key(r)).arms[r.arm] = r;
  }
  for (const g of reps.values()) {
    const x = g.arms[X]; const y = g.arms[Y];
    if (!byTask.has(g.task_id)) byTask.set(g.task_id, { task_id: g.task_id, matched: 0, pass_x: 0, pass_y: 0 });
    const t = byTask.get(g.task_id);
    if (x && y && x.score && y.score) {
      t.matched++;
      if (x.score === 'pass') t.pass_x++;
      if (y.score === 'pass') t.pass_y++;
    }
  }
  return [...byTask.values()].sort((a, b) => (a.task_id < b.task_id ? -1 : a.task_id > b.task_id ? 1 : 0))
    .map((t) => ({ ...t, effect: t.matched ? round((t.pass_y - t.pass_x) / t.matched) : null }));
}

/**
 * Per-task operational effects of Y over X: success per repetition assigned (planned) to both arms.
 * @returns {Array<{ task_id, assigned, success_x, success_y, effect }>}
 */
function operationalEffects(rows, X, Y) {
  const reps = new Map();
  for (const r of rows) {
    if (!r.planned) continue;
    const k = `${r.task_id}\0${r.repetition}`;
    if (!reps.has(k)) reps.set(k, { task_id: r.task_id, arms: {} });
    reps.get(k).arms[r.arm] = r;
  }
  const byTask = new Map();
  for (const g of reps.values()) {
    const x = g.arms[X]; const y = g.arms[Y];
    if (!x || !y) continue;
    if (!byTask.has(g.task_id)) byTask.set(g.task_id, { task_id: g.task_id, assigned: 0, success_x: 0, success_y: 0 });
    const t = byTask.get(g.task_id);
    t.assigned++;
    if (x.score === 'pass') t.success_x++;
    if (y.score === 'pass') t.success_y++;
  }
  return [...byTask.values()].sort((a, b) => (a.task_id < b.task_id ? -1 : a.task_id > b.task_id ? 1 : 0))
    .map((t) => ({ ...t, effect: round((t.success_y - t.success_x) / t.assigned) }));
}

/**
 * Two-stage cluster bootstrap of the mean task effect.
 * @param {Array<{ task_id, repository, effect }>} effects  tasks with an effect (matched ≥ 1)
 */
function clusterBootstrap(effects, { B = B_DEFAULT, seed }) {
  const usable = effects.filter((e) => e.effect !== null);
  const repos = [...new Set(usable.map((e) => e.repository))].sort();
  const byRepo = Object.fromEntries(repos.map((r) => [r, usable.filter((e) => e.repository === r).map((e) => e.effect)]));
  const estimate = round(mean(usable.map((e) => e.effect)));
  if (!usable.length) return { method: 'cluster bootstrap (repositories, then tasks)', estimate: null, ci95: null, B, n_tasks: 0, n_repositories: 0, note: 'no task has a matched pair' };
  const r = rng(seed);
  const stats = [];
  for (let b = 0; b < B; b++) {
    const sample = [];
    for (let i = 0; i < repos.length; i++) {
      const tasks = byRepo[repos[Math.floor(r() * repos.length)]];
      for (let j = 0; j < tasks.length; j++) sample.push(tasks[Math.floor(r() * tasks.length)]);
    }
    stats.push(mean(sample));
  }
  stats.sort((a, b) => a - b);
  const q = (p) => stats[Math.min(stats.length - 1, Math.max(0, Math.floor(p * stats.length)))];
  return {
    method: 'cluster bootstrap (repositories, then tasks)',
    estimate, ci95: [round(q(0.025)), round(q(0.975))], B, seed: String(seed),
    n_tasks: usable.length, n_repositories: repos.length,
    ...(repos.length < 2 ? { note: 'fewer than 2 repositories: the interval reflects task resampling within one repository only and does not generalize across repositories' } : {}),
  };
}

/**
 * The analysis as it was before KAN-44 10876 (qb-report/1). Kept byte-for-byte for manifests frozen without an
 * analysis plan: their reports must not be silently reinterpreted.
 */
function analyzeV1(d, m) {
  const [X, Y] = d.primary_comparison;
  const stratum = (id) => { const t = m.tasks.find((x) => x.id === id); return (t && t.stratum) || { type: 'unknown', repository: 'unknown' }; };
  const seed = `${m.experiment_id}\0${m.trial_plan.seed}`;
  const effectsFor = (A, Bm) => taskEffects(d.rows, A, Bm).map((e) => ({ ...e, ...stratum(e.task_id) }));
  const primaryTasks = effectsFor(X, Y);
  // KAN-44 10865: an analysis over completed pairs only drops every pair with attrition (a security hold included), so it
  // is selection-limited and labelled secondary. The key stays `primary` (the predeclared comparison's arms) for readers.
  const primary = { comparison: [X, Y], role: 'complete-case (completed pairs only): secondary, selection-limited', selection_limited: true, tasks: primaryTasks,
    unmatched_tasks: primaryTasks.filter((t) => t.effect === null).map((t) => t.task_id),
    ...clusterBootstrap(primaryTasks, { seed: `${seed}\0${X}\0${Y}` }) };
  const operationalTasks = operationalEffects(d.rows, X, Y).map((e) => ({ ...e, ...stratum(e.task_id) }));
  const operational = { comparison: [X, Y], role: 'operational (predeclared; planned denominator; attrition, security_hold included, counts as no success)', selection_limited: false, tasks: operationalTasks,
    ...clusterBootstrap(operationalTasks, { seed: `${seed}\0operational\0${X}\0${Y}` }) };
  const secondary = m.arms.map((a) => a.id).filter((a) => a !== X && a !== Y).map((Z) => {
    const tasks = effectsFor(X, Z);
    return { comparison: [X, Z], role: 'secondary (exploratory ablation; completed pairs only, selection-limited)', selection_limited: true, n_tasks: tasks.filter((t) => t.effect !== null).length,
      ...clusterBootstrap(tasks, { seed: `${seed}\0${X}\0${Z}` }) };
  });
  const strata = (field) => {
    const groups = [...new Set(primaryTasks.map((t) => t[field]))].sort();
    return groups.map((g) => {
      const ts = primaryTasks.filter((t) => t[field] === g);
      const eff = ts.filter((t) => t.effect !== null);
      return { [field]: g, tasks: ts.length, tasks_matched: eff.length, mean_effect: round(mean(eff.map((t) => t.effect))) };
    });
  };
  const completion = Object.fromEntries(Object.entries(d.arms).map(([a, s]) => [a, {
    planned: s.planned, scored: s.scored, completion_rate: s.planned ? round(s.scored / s.planned) : null,
    pass_rate_of_scored: s.scored ? round(s.pass / s.scored) : null, attrition: s.attrition,
  }]));
  return {
    unit: 'task (trials nested within tasks; tasks grouped by repository)',
    not_used: 'McNemar over trial rows (treats repeated trials as independent)',
    primary, operational, secondary, strata: { by_type: strata('type'), by_repository: strata('repository') }, completion,
  };
}


const ENDPOINTS = Object.freeze({ operational: S.ANALYSIS_PLAN.primary_endpoint, complete_case: S.ANALYSIS_PLAN.corroborating_endpoint });

// KAN-44 10876 / 10885: fewer DISTINCT tasks with a completed pair than this is "insufficient complete pairs". With a
// single task the bootstrap interval collapses to one point, which would "exclude 0" without any evidence of spread.
// Two repetitions of one task do not meet it. This is a minimum reporting/degeneracy guard ONLY (KAN-44 10885): it is not
// a sample-size rule for a broad claim and not proof that the intervals are reliable. Claim eligibility is separate and
// needs an approved sample plan (samplePlanStatus). No larger number is chosen here, and nothing runs more tasks.
const MIN_COMPLETE_PAIR_TASKS = 2;
const UNKNOWN_REPOSITORY = 'unknown';   // what analyzeV1 records for a manifest task without a stratum

// The claim wording, frozen in docs/bench/protocol.md §5 (a test checks the protocol carries these exact strings).
const CLAIM_WORDING = Object.freeze({
  broad: 'Broad improvement claim supported: the primary operational result and the corroborating completed-pairs check both exclude 0 in the positive direction. Bounded to the tested task distribution and strata.',
  none: 'No broad improvement claim.',
  scoped: "Scoped operational observation only, attrition disclosed: on the tested tasks, the second arm's assigned trials produced a usable, independently passing result more often than the first arm's. This is not proof of better code or of less human review.",
  no_sample_plan: 'Descriptive only (sample_plan_not_approved): no independently reviewed, prospectively frozen sample plan specifying task and repository coverage and a sample-size justification has been approved, so no result here, the primary operational result included, supports a broad claim.',
  no_cross_repository: 'No cross-repository claim: the completed pairs do not come from at least 2 known repositories.',
  no_coverage: 'Descriptive only (coverage_not_verified): the actual task and repository coverage has not been verified against the frozen sample plan, and no reviewer sign-off is tied to this exact sample plan and analysis, so no result here supports a broad claim.',
});

// KAN-44 10894: the code cannot verify that a review was independent; it says so wherever the plan is reported.
const INDEPENDENCE = Object.freeze({ status: 'human_assertion', verified_by_code: false,
  note: 'independent_review is a human assertion recorded in the sample plan; the code does not and cannot verify it; it requires review' });

/** Which side of 0 a 95% interval lies on: 'positive', 'negative', 'crosses_zero' (a bound at 0 included), or null. */
function side(c) {
  if (!c || c.estimate === null || c.estimate === undefined || !c.ci95) return null;
  if (c.ci95[0] > 0) return 'positive';
  if (c.ci95[1] < 0) return 'negative';
  return 'crosses_zero';
}

/**
 * KAN-44 10885: is the manifest's sample plan approved? Approved only when `analysis_plan.sample_plan` is present, has the
 * declared shape (frozen, independently reviewed, reviewer and review reference, coverage, justification) and was frozen
 * no later than the manifest's created_at (prospective). Anything else is `sample_plan_not_approved`. No manifest so far
 * has one. The code cannot judge the review itself; it only refuses to treat a missing or late plan as approval.
 */
function samplePlanStatus(m) {
  const sp = m.analysis_plan && m.analysis_plan.sample_plan;
  const no = (detail) => ({ approved: false, reason: 'sample_plan_not_approved', detail, independence: INDEPENDENCE });
  if (!sp) return no('the manifest has no analysis_plan.sample_plan');
  const parsed = S.ExperimentAnalysisPlan.shape.sample_plan.safeParse(sp);
  if (!parsed.success) return no('analysis_plan.sample_plan does not have the declared shape');
  if (!m.created_at || !(Date.parse(sp.frozen_at) <= Date.parse(m.created_at))) return no('the sample plan was not frozen before the experiment was created');
  return { approved: true, reason: null, reviewed_by: sp.reviewed_by, review_ref: sp.review_ref, frozen_at: sp.frozen_at, independence: INDEPENDENCE };
}

/**
 * KAN-44 10894: the sha256 (canonical JSON) a reviewer sign-off must name: the experiment id and every computed result
 * of the analysis, before eligibility (no `sample_plan`, `coverage` or `claim`, so the hash is not circular).
 */
function analysisHash(m, an) {
  return S.hashOf({ experiment_id: m.experiment_id, analysis_version: an.analysis_version, endpoints: an.endpoints, primary: an.primary,
    corroborating: an.corroborating, secondary: an.secondary, strata: an.strata, completion: an.completion });
}

/**
 * KAN-44 10894: is the ACTUAL task/repository coverage verified against the frozen sample plan? Two routes, either one:
 *   (i)  the plan's `task_repository_coverage` is machine-checkable ({ required_task_ids, min_distinct_repositories }) and
 *        is met exactly: every required task id has a completed pair, and the tasks with a completed pair come from at
 *        least that many distinct KNOWN repositories (repository unknown never counts);
 *   (ii) a qb-coverage-signoff/1 for this experiment names the sha256 of this exact sample plan and of this exact analysis.
 * Route (ii) applies ONLY when coverage is prose (not machine-checkable). KAN-44 10908: when the plan states a
 * machine-checkable requirement it is evaluated first, and a failure (a missing task, too few repositories, or an
 * object that is not a valid requirement) is final: `requirement_failed: true`, `overridable: false`, and a sign-off,
 * however correctly hashed, is not applied. Anything else (no plan, prose coverage without a sign-off, a malformed
 * sign-off, a sign-off for another plan, analysis or experiment, a timestamp or approval fields alone) is also
 * `coverage_not_verified`. Planned-denominator accounting is not touched: coverage only gates the claim.
 * A bounded check, not a statistical framework; the review behind a sign-off stays a human assertion.
 */
function coverageStatus(m, an, guard, signoff) {
  const sp = m.analysis_plan && m.analysis_plan.sample_plan;
  const out = { rule: 'KAN-44 10894', verified: false, method: null, reason: 'coverage_not_verified', detail: [],
    sample_plan_sha256: sp ? S.hashOf(sp) : null, analysis_sha256: analysisHash(m, an), required: null,
    observed: { task_ids: guard.task_ids, distinct_repositories: guard.distinct_repositories, repositories: guard.repositories },
    missing_task_ids: [], requirement_failed: false, overridable: true, signoff: null };
  if (!sp) { out.detail.push('no sample plan to verify coverage against'); return out; }
  const ok = (method) => Object.assign(out, { verified: true, method, reason: null });
  // KAN-44 10908: a failed machine-checkable requirement is final. A sign-off cannot waive it after the results are seen.
  const failed = (problems) => {
    Object.assign(out, { requirement_failed: true, overridable: false });
    out.detail.push(...problems, 'a reviewer sign-off cannot waive a failed machine-checkable coverage requirement (KAN-44 10908)');
    return out;
  };
  // (i) machine-checkable coverage, evaluated first
  const cov = sp.task_repository_coverage;
  if (cov !== null && typeof cov === 'object') {
    if (!S.TaskRepositoryCoverage.safeParse(cov).success) return failed(['task_repository_coverage is not a valid machine-checkable requirement']);
    out.required = cov;
    const have = new Set(guard.task_ids || []);
    const problems = [];
    if (guard.task_ids === null) problems.push('per-task completed pairs are not available');
    if (cov.required_task_ids) {
      out.missing_task_ids = cov.required_task_ids.filter((id) => !have.has(id)).sort();
      if (out.missing_task_ids.length) problems.push(`required tasks without a completed pair: ${out.missing_task_ids.join(', ')}`);
    }
    if (cov.min_distinct_repositories !== undefined && !((guard.distinct_repositories || 0) >= cov.min_distinct_repositories)) {
      problems.push(`${guard.distinct_repositories || 0} distinct known repositories among the completed pairs, the plan requires ${cov.min_distinct_repositories}`);
    }
    if (!problems.length) return Object.assign(ok('task_repository_coverage'), { overridable: false });
    return failed(problems);
  }
  out.detail.push('the sample plan states coverage in prose only: not machine-checkable');
  // (ii) prose coverage only: a reviewer sign-off tied to the exact plan and analysis
  if (signoff === undefined) { out.detail.push('no reviewer sign-off (coverage-signoff.json)'); return out; }
  const p = S.CoverageSignoff.safeParse(signoff);
  if (!p.success) { out.detail.push('the reviewer sign-off is not a valid qb-coverage-signoff/1'); return out; }
  const so = p.data;
  const bad = [];
  if (so.experiment_id !== m.experiment_id) bad.push(`the sign-off is for experiment ${so.experiment_id}`);
  if (so.sample_plan_sha256 !== out.sample_plan_sha256) bad.push('the sign-off names a different sample plan (sample_plan_sha256 mismatch)');
  if (so.analysis_sha256 !== out.analysis_sha256) bad.push('the sign-off names a different analysis (analysis_sha256 mismatch)');
  if (bad.length) { out.detail.push(...bad); return out; }
  out.signoff = { reviewed_by: so.reviewed_by, review_ref: so.review_ref, signed_at: so.signed_at };
  out.detail = [];
  return ok('reviewer_signoff');
}

/**
 * KAN-44 10885: the completed-pairs guard, counted by DISTINCT task id among tasks with at least one completed pair, with
 * the distinct repositories they come from. A task without a repository is listed as repository unknown, never guessed.
 * Without per-task rows (an interval passed on its own), the count falls back to n_tasks and repositories are unknown.
 */
function completedPairsGuard(c) {
  const role = 'minimum reporting/degeneracy guard only (KAN-44 10885): not a sample-size rule for a broad claim, not proof that the intervals are reliable';
  const base = { rule: 'KAN-44 10885', role, min_distinct_tasks: MIN_COMPLETE_PAIR_TASKS };
  if (!c || c.estimate === null || c.estimate === undefined) {
    return { ...base, completed_pairs: 0, distinct_tasks: 0, task_ids: [], distinct_repositories: 0, repositories: [], repository_unknown_tasks: [], met: false };
  }
  if (!Array.isArray(c.tasks)) {
    const n = c.n_tasks || 0;
    return { ...base, completed_pairs: null, distinct_tasks: n, task_ids: null, distinct_repositories: null, repositories: null, repository_unknown_tasks: null, met: n >= MIN_COMPLETE_PAIR_TASKS };
  }
  const withPair = c.tasks.filter((t) => t.effect !== null && t.effect !== undefined);
  const ids = [...new Set(withPair.map((t) => t.task_id))].sort();
  const repoOf = new Map(withPair.map((t) => [t.task_id, t.repository]));
  const known = (r) => typeof r === 'string' && r !== '' && r !== UNKNOWN_REPOSITORY;
  const repositories = [...new Set(ids.map((id) => repoOf.get(id)).filter(known))].sort();
  return { ...base, completed_pairs: withPair.reduce((a, t) => a + (t.matched || 0), 0), distinct_tasks: ids.length, task_ids: ids,
    distinct_repositories: repositories.length, repositories, repository_unknown_tasks: ids.filter((id) => !known(repoOf.get(id))),
    met: ids.length >= MIN_COMPLETE_PAIR_TASKS };
}

/**
 * KAN-44 10876 claim rule, with KAN-44 10885 eligibility. The statistical rule: a broad improvement needs BOTH the primary
 * (operational) and the corroborating (completed-pairs) 95% intervals to exclude 0 in the positive direction, with the
 * completed-pairs guard met (`reasons` lists what stands against it). Separately, `broad_claim_allowed` also needs an
 * approved, prospectively frozen sample plan; without one it is false with `sample_plan_not_approved`, whatever the
 * intervals. A positive operational interval is then at most a scoped operational observation, and the result is
 * descriptive only. A cross-repository claim further needs at least 2 known repositories among the completed pairs.
 * Any interval entirely below 0 is reported as harm (protocol §5).
 * @param {{ primary, corroborating, sample_plan }} an  intervals as produced by clusterBootstrap; sample_plan from samplePlanStatus
 */
function claimFor({ primary, corroborating, sample_plan: plan, coverage }) {
  const p = side(primary);
  const guard = completedPairsGuard(corroborating);
  const enough = guard.met;
  const c = enough ? side(corroborating) : null;
  const reasons = [];
  if (p === null) reasons.push('no_operational_estimate');
  else {
    if (!enough) reasons.push('insufficient_complete_pairs');
    if (p === 'crosses_zero') reasons.push('operational_interval_crosses_zero');
    if (c === 'crosses_zero') reasons.push('completed_pairs_interval_crosses_zero');
    if ((p === 'positive' && c === 'negative') || (p === 'negative' && c === 'positive')) reasons.push('discordant');
    if (p === 'negative' && c === 'negative') reasons.push('both_intervals_negative');
  }
  const approved = Boolean(plan && plan.approved === true);
  const covered = approved && Boolean(coverage && coverage.verified === true);   // KAN-44 10894: fail closed
  const blocked = !approved ? ['sample_plan_not_approved'] : covered ? [] : ['coverage_not_verified'];
  const allowed = p === 'positive' && c === 'positive' && covered;
  const scoped = !allowed && p === 'positive';
  const crossBlocked = [
    ...blocked,
    ...(allowed || blocked.length ? [] : ['broad_claim_not_allowed']),
    ...(guard.repositories === null || (guard.repository_unknown_tasks && guard.repository_unknown_tasks.length) ? ['repository_unknown'] : []),
    ...(guard.distinct_repositories !== null && guard.distinct_repositories < 2 ? ['single_repository'] : []),
  ];
  const cross = allowed && crossBlocked.length === 0;
  const harm = [[ENDPOINTS.operational, p], [ENDPOINTS.complete_case, side(corroborating)]].filter(([, x]) => x === 'negative').map(([e]) => e);
  const statement = allowed
    ? `${CLAIM_WORDING.broad}${cross ? '' : ` ${CLAIM_WORDING.no_cross_repository}`}`
    : [CLAIM_WORDING.none, scoped ? CLAIM_WORDING.scoped : null, approved ? null : CLAIM_WORDING.no_sample_plan,
      approved && !covered ? CLAIM_WORDING.no_coverage : null].filter(Boolean).join(' ');
  return {
    rule: 'KAN-44 10876',
    eligibility_rule: 'KAN-44 10885',
    verdict: allowed ? 'broad_improvement' : 'no_broad_claim',
    reasons,
    completed_pairs_guard: guard,
    broad_claim_allowed: allowed,
    broad_claim_blocked_by: blocked,
    cross_repository_claim_allowed: cross,
    cross_repository_blocked_by: crossBlocked,
    scoped_operational_observation: scoped,
    descriptive_only: !allowed,
    harm,
    statement,
  };
}

/**
 * The predeclared analysis for an experiment's report data.
 * @param {object} d   reportData() output (rows, arms, primary_comparison)
 * @param {object} m   the manifest (tasks with stratum, arms, seed; `analysis_plan` from KAN-44 10876 on)
 */
function analyze(d, m, { coverage_signoff } = {}) {
  const v1 = analyzeV1(d, m);
  if (!m.analysis_plan) return v1;   // frozen before KAN-44 10876: never reinterpreted
  const { primary: completeCase, operational, ...rest } = v1;
  const primary = { endpoint: ENDPOINTS.operational, ...operational,
    role: 'primary: operational, planned denominator (success = a usable, independently passing result per assigned trial; attrition, security_hold included, counts as no success)' };
  const corroborating = { endpoint: ENDPOINTS.complete_case, ...completeCase,
    role: 'corroborating check: complete-case (completed pairs only); secondary, selection-limited' };
  const sample_plan = samplePlanStatus(m);   // KAN-44 10885
  const an = {
    analysis_version: m.analysis_plan.version,
    endpoints: { primary: ENDPOINTS.operational, corroborating: ENDPOINTS.complete_case },
    unit: rest.unit, not_used: rest.not_used,
    primary, corroborating,
    secondary: rest.secondary, strata: rest.strata, completion: rest.completion,
  };
  const coverage = coverageStatus(m, an, completedPairsGuard(corroborating), coverage_signoff);   // KAN-44 10894
  return { ...an, sample_plan, coverage, claim: claimFor({ primary, corroborating, sample_plan, coverage }) };
}

module.exports = { taskEffects, operationalEffects, clusterBootstrap, analyze, analyzeV1, claimFor, completedPairsGuard, samplePlanStatus, coverageStatus, analysisHash, INDEPENDENCE, ENDPOINTS, CLAIM_WORDING, MIN_COMPLETE_PAIR_TASKS, B_DEFAULT };
