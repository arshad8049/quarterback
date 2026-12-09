/**
 * KAN-44 senior decision 10876 (protocol open item 4):
 *   - for every experiment frozen from now on, the PRIMARY result is the operational one over the planned (assigned)
 *     denominator: did an assigned trial produce a usable, independently passing result? A security hold is ungraded,
 *     is no success and stays in the denominator;
 *   - the completed-pairs (complete-case) result is the CORROBORATING check: secondary and selection-limited, not a
 *     second primary;
 *   - the report and its JSON name both endpoints in a machine-readable way (`analysis_version`, `endpoints`);
 *   - an existing report or manifest without the new version keeps its old meaning: it is read as the old schema,
 *     never silently reinterpreted;
 *   - claim rule: a broad improvement claim needs BOTH intervals to exclude 0 in the same direction. Discordant results,
 *     insufficient complete pairs, or either interval crossing 0 give "no broad claim", with the reason. A positive
 *     operational result alone is only a scoped operational observation, attrition disclosed.
 * Producer tests run runExperiment → runArm → grader → recordTrial → reportData (test/helpers/kan44-experiment.js).
 * No model, no Docker, dummy credential only.
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const S = require('../../bench/schemas');
const stats = require('../../bench/stats');
const { reportData, buildReport, endpointsOf } = require('../../bench/report');
const { held, quiet, experiment, setup, teardown } = require('../helpers/kan44-experiment');

const FIX = path.join(__dirname, '../fixtures/kan44-10876');
const OP = 'operational_planned_denominator';
const CC = 'complete_case_completed_pairs';

before(() => setup('kan44-10876-'));
after(() => teardown());

describe('KAN-44 10876: the analysis plan is recorded in every new manifest', () => {
  test('the plan names the operational result primary and the completed-pairs result corroborating', () => {
    assert.deepEqual(stats.ENDPOINTS, { operational: OP, complete_case: CC });
    assert.equal(S.ANALYSIS_PLAN.version, 'qb-analysis/2');
    assert.equal(S.ANALYSIS_PLAN.primary_endpoint, OP);
    assert.equal(S.ANALYSIS_PLAN.corroborating_endpoint, CC);
    assert.match(S.ANALYSIS_PLAN.decided_by, /KAN-44 10876/);
  });
  test('a manifest may not name another primary endpoint (schema)', () => {
    const plan = S.ExperimentAnalysisPlan;
    assert.ok(plan.safeParse(S.ANALYSIS_PLAN).success);
    assert.ok(!plan.safeParse({ ...S.ANALYSIS_PLAN, primary_endpoint: CC }).success, 'completed pairs as primary is refused');
    assert.ok(!plan.safeParse({ ...S.ANALYSIS_PLAN, corroborating_endpoint: OP }).success);
    assert.ok(!plan.safeParse({ ...S.ANALYSIS_PLAN, extra: 1 }).success);
  });
});

describe('KAN-44 10876: new reports (qb-report/2) through the real producer', () => {
  let mixed;
  before(async () => { mixed = await experiment('one-held-v2', { repetitions: 2, agentFor: (n) => (n === 0 ? held() : quiet()) }); });

  test('the manifest carries the analysis plan; the report is qb-report/2 and names its endpoints', () => {
    const m = JSON.parse(fs.readFileSync(path.join(mixed.dir, 'manifest.json'), 'utf8'));
    assert.deepEqual(m.analysis_plan, S.ANALYSIS_PLAN);
    const d = reportData(mixed.dir);
    assert.equal(d.schema, 'qb-report/2');
    assert.deepEqual(d.analysis_plan, S.ANALYSIS_PLAN);
    assert.equal(d.analysis.analysis_version, 'qb-analysis/2');
    assert.deepEqual(d.analysis.endpoints, { primary: OP, corroborating: CC });
  });

  test('analysis.primary is the operational result over the planned denominator; the hold is assigned and no success', () => {
    const d = reportData(mixed.dir);
    const p = d.analysis.primary;
    assert.equal(p.endpoint, OP);
    assert.match(p.role, /^primary/i);
    assert.match(p.role, /planned denominator/i);
    assert.equal(p.selection_limited, false);
    const t = p.tasks.find((x) => x.task_id === 'T-30S');
    assert.equal(t.assigned, 2, 'both planned repetitions stay in the denominator, the held one included');
    assert.equal(d.analysis.operational, undefined, 'no second copy under another key');
  });

  test('analysis.corroborating is the completed-pairs result: secondary, selection-limited, never called primary', () => {
    const c = reportData(mixed.dir).analysis.corroborating;
    assert.equal(c.endpoint, CC);
    assert.match(c.role, /corroborating/i); assert.match(c.role, /secondary/i); assert.match(c.role, /selection-limited/i);
    assert.doesNotMatch(c.role, /primary/i);
    assert.equal(c.selection_limited, true);
    assert.deepEqual(c.unmatched_tasks, []);
  });

  test('holds, attrition and missing usable pairs stay visible by arm', () => {
    const d = reportData(mixed.dir);
    const heldArm = Object.entries(d.security_holds_by_arm).find(([, n]) => n === 1)[0];
    assert.equal(d.analysis.completion[heldArm].attrition.security_hold, 1);
    assert.equal(d.matched_pairs.planned_pairs_without_usable_pair, 1);
    const text = buildReport(mixed.dir);
    assert.match(text, /Security holds by arm/);
    assert.match(text, /Planned pairs: 2; without a usable pair: 1 \(1 with a security hold\)/);
  });

  test('the report text: one Primary line (operational), one Corroborating line (completed pairs, secondary), and the claim', () => {
    const text = buildReport(mixed.dir);
    const L = text.split('\n');
    const prim = L.filter((l) => /^Primary\b/.test(l));
    assert.equal(prim.length, 1);
    assert.match(prim[0], /^Primary: operational A vs E \(planned denominator/);
    const corr = L.filter((l) => /^Corroborating\b/.test(l));
    assert.equal(corr.length, 1);
    assert.match(corr[0], /^Corroborating check: complete-case A vs E \(completed pairs only; secondary, selection-limited\)/);
    const claim = L.filter((l) => /^Claim\b/.test(l));
    assert.equal(claim.length, 1);
    assert.match(claim[0], /No broad improvement claim/);
    assert.match(claim[0], /insufficient complete pairs/i);
    assert.match(text, /^Attrition by arm[^\n]*security_hold 1/m);
  });

  test('the claim is stored in the JSON, from the same intervals', () => {
    const an = reportData(mixed.dir).analysis;
    assert.deepEqual(an.claim, stats.claimFor(an));
    assert.equal(an.claim.verdict, 'no_broad_claim');
    assert.ok(an.claim.reasons.includes('insufficient_complete_pairs'));
  });

  test('endpointsOf reads a new report by its version', () => {
    const r = JSON.parse(buildReport(mixed.dir, { format: 'json' }));
    const e = endpointsOf(r);
    assert.equal(e.schema, 'qb-report/2');
    assert.equal(e.analysis_version, 'qb-analysis/2');
    assert.equal(e.reinterpreted, false);
    assert.deepEqual([e.primary.endpoint, e.primary.key], [OP, 'analysis.primary']);
    assert.deepEqual([e.corroborating.endpoint, e.corroborating.key], [CC, 'analysis.corroborating']);
    assert.deepEqual(e.claim, r.analysis.claim);
  });
});

describe('KAN-44 10876: old reports and manifests keep their meaning', () => {
  test('a stored qb-report/1 (made by 824d41f) is read as the old schema, never reinterpreted', () => {
    const raw = fs.readFileSync(path.join(FIX, 'report-v1.json'), 'utf8');
    const r = JSON.parse(raw);
    assert.equal(r.schema, 'qb-report/1');
    assert.equal(r.analysis.analysis_version, undefined);
    const e = endpointsOf(r);
    assert.equal(e.schema, 'qb-report/1');
    assert.equal(e.analysis_version, null);
    assert.equal(e.reinterpreted, false);
    // In qb-report/1, `analysis.primary` holds the completed-pairs calculation and `analysis.operational` the planned-denominator one.
    assert.deepEqual([e.primary.key, e.primary.endpoint, e.primary.role], ['analysis.primary', CC, r.analysis.primary.role]);
    assert.deepEqual([e.operational.key, e.operational.endpoint, e.operational.role], ['analysis.operational', OP, r.analysis.operational.role]);
    assert.equal(e.corroborating, null);
    assert.equal(e.claim, null, 'no claim is computed for a report frozen under the earlier protocol');
    assert.match(e.note, /old schema/i);
    assert.equal(fs.readFileSync(path.join(FIX, 'report-v1.json'), 'utf8'), raw, 'reading never rewrites the stored report');
  });

  test('a qb-report/1 from before KAN-44 10865 (no operational endpoint, other role text) keeps its own stored labels', () => {
    const r = JSON.parse(fs.readFileSync(path.join(FIX, 'report-v1.json'), 'utf8'));
    delete r.analysis.operational;
    r.analysis.primary.role = 'primary';
    const e = endpointsOf(r);
    assert.deepEqual([e.primary.endpoint, e.primary.role], [CC, 'primary']);
    assert.equal(e.operational, null);
  });

  test('an unknown or inconsistent report version is refused, not guessed', () => {
    assert.throws(() => endpointsOf({ schema: 'qb-report/9', analysis: {} }), /unknown report schema/);
    const r = JSON.parse(fs.readFileSync(path.join(FIX, 'report-v1.json'), 'utf8'));
    assert.throws(() => endpointsOf({ ...r, schema: 'qb-report/2' }), /analysis_version/);
    assert.throws(() => endpointsOf({ ...r, analysis: { ...r.analysis, analysis_version: 'qb-analysis/2' } }), /qb-report\/1/);
  });

  test('analyze() on a manifest without an analysis plan gives exactly what 824d41f gave', () => {
    const fx = JSON.parse(fs.readFileSync(path.join(FIX, 'analyze-v1.json'), 'utf8'));
    assert.deepEqual(stats.analyze(fx.input.d, fx.input.m), fx.output);
  });

  test('the same data under the new plan: the same two calculations, relabelled, nothing recomputed differently', () => {
    const fx = JSON.parse(fs.readFileSync(path.join(FIX, 'analyze-v1.json'), 'utf8'));
    const v2 = stats.analyze(fx.input.d, { ...fx.input.m, analysis_plan: S.ANALYSIS_PLAN });
    const strip = (o) => { const { role, endpoint, ...rest } = o; return rest; };
    assert.deepEqual(strip(v2.primary), strip(fx.output.operational));
    assert.deepEqual(strip(v2.corroborating), strip(fx.output.primary));
    assert.deepEqual([v2.secondary, v2.strata, v2.completion], [fx.output.secondary, fx.output.strata, fx.output.completion]);
  });

  test('an experiment whose manifest predates the plan is reported as qb-report/1, as before (real producer)', async () => {
    const old = await experiment('one-held-v1', { repetitions: 2, legacyManifest: true, agentFor: (n) => (n === 0 ? held() : quiet()) });
    const m = JSON.parse(fs.readFileSync(path.join(old.dir, 'manifest.json'), 'utf8'));
    assert.equal(m.analysis_plan, undefined);
    const d = reportData(old.dir);
    const fx = JSON.parse(fs.readFileSync(path.join(FIX, 'report-v1.json'), 'utf8'));
    assert.equal(d.schema, 'qb-report/1');
    assert.equal(d.analysis_plan, undefined);
    assert.deepEqual(Object.keys(d), Object.keys(fx), 'same top-level fields as the stored 824d41f report');
    assert.deepEqual(Object.keys(d.analysis), Object.keys(fx.analysis));
    assert.equal(d.analysis.primary.role, fx.analysis.primary.role);
    assert.equal(d.analysis.operational.role, fx.analysis.operational.role);
    const text = buildReport(old.dir);
    assert.doesNotMatch(text, /^(Primary|Corroborating|Claim)\b/m, 'the old report text is unchanged: no new endpoint names or claim');
    assert.match(text, /^Complete-case A vs E \(completed pairs only; secondary, selection-limited\)/m);
    assert.match(text, /^Operational A vs E \(predeclared; planned denominator/m);
  });
});

describe('KAN-44 10876: the claim rule', () => {
  const ci = (lo, hi, n = 5) => ({ estimate: (lo + hi) / 2, ci95: [lo, hi], n_tasks: n });
  const none = { estimate: null, ci95: null, n_tasks: 0 };
  const claim = (primary, corroborating) => stats.claimFor({ primary, corroborating });
  const W = stats.CLAIM_WORDING;

  test('both intervals exclude 0 in the positive direction: broad improvement only with an approved sample plan (KAN-44 10885) and verified coverage (KAN-44 10894)', () => {
    const c = stats.claimFor({ primary: ci(0.1, 0.5), corroborating: ci(0.05, 0.4), sample_plan: { approved: true }, coverage: { verified: true } });
    assert.deepEqual([c.verdict, c.reasons, c.scoped_operational_observation], ['broad_improvement', [], false]);
    assert.ok(c.statement.startsWith(W.broad));
    assert.equal(c.rule, 'KAN-44 10876');
    const d = claim(ci(0.1, 0.5), ci(0.05, 0.4));
    assert.deepEqual([d.verdict, d.reasons, d.broad_claim_allowed, d.broad_claim_blocked_by], ['no_broad_claim', [], false, ['sample_plan_not_approved']]);
  });

  test('discordant intervals: no broad claim, reason discordant', () => {
    const c = claim(ci(0.1, 0.5), ci(-0.4, -0.1));
    assert.equal(c.verdict, 'no_broad_claim');
    assert.ok(c.reasons.includes('discordant'));
  });

  test('insufficient complete pairs: no broad claim, even with a positive operational interval', () => {
    for (const cc of [none, ci(0.5, 0.5, 1)]) {
      const c = claim(ci(0.1, 0.5), cc);
      assert.equal(c.verdict, 'no_broad_claim');
      assert.deepEqual(c.reasons, ['insufficient_complete_pairs']);
      assert.equal(c.scoped_operational_observation, true);
    }
    assert.equal(stats.MIN_COMPLETE_PAIR_TASKS, 2);
  });

  test('either interval crossing 0 (a bound at exactly 0 included): no broad claim, with which one', () => {
    assert.deepEqual(claim(ci(-0.1, 0.4), ci(0.05, 0.4)).reasons, ['operational_interval_crosses_zero']);
    assert.deepEqual(claim(ci(0, 0.4), ci(0.05, 0.4)).reasons, ['operational_interval_crosses_zero']);
    assert.deepEqual(claim(ci(0.1, 0.4), ci(-0.2, 0.3)).reasons, ['completed_pairs_interval_crosses_zero']);
    assert.deepEqual(claim(ci(0.1, 0.4), ci(0, 0.3)).reasons, ['completed_pairs_interval_crosses_zero']);
    assert.equal(claim(ci(-0.1, 0.4), ci(-0.2, 0.3)).reasons.length, 2);
  });

  test('a positive operational result alone is a scoped operational observation, attrition disclosed, not proof', () => {
    const c = claim(ci(0.1, 0.4), ci(-0.2, 0.3));
    assert.equal(c.verdict, 'no_broad_claim');
    assert.equal(c.scoped_operational_observation, true);
    assert.equal(c.statement, `${W.none} ${W.scoped} ${W.no_sample_plan}`);
    assert.match(W.scoped, /scoped operational observation/i);
    assert.match(W.scoped, /attrition disclosed/i);
    assert.match(W.scoped, /not proof of better code or of less human review/i);
    assert.equal(claim(ci(-0.1, 0.4), ci(0.1, 0.3)).scoped_operational_observation, false, 'no scoped observation without a positive operational interval');
    assert.equal(claim(ci(-0.1, 0.4), ci(0.1, 0.3)).statement, `${W.none} ${W.no_sample_plan}`);
  });

  test('negative intervals: no improvement claim; each is reported as harm (§5)', () => {
    const c = claim(ci(-0.5, -0.1), ci(-0.4, -0.05));
    assert.equal(c.verdict, 'no_broad_claim');
    assert.deepEqual(c.reasons, ['both_intervals_negative']);
    assert.deepEqual(c.harm, [OP, CC]);
    assert.deepEqual(claim(ci(-0.5, -0.1), ci(-0.1, 0.2)).harm, [OP]);
  });

  test('no operational estimate: no claim of any kind', () => {
    const c = claim(none, ci(0.1, 0.3));
    assert.deepEqual([c.verdict, c.reasons, c.scoped_operational_observation], ['no_broad_claim', ['no_operational_estimate'], false]);
  });
});

describe('KAN-44 10876: the protocol states the decision (still a draft)', () => {
  const doc = fs.readFileSync(path.join(__dirname, '../../docs/bench/protocol.md'), 'utf8');
  const section = (n) => doc.slice(doc.indexOf(`## ${n}.`), doc.indexOf(`## ${n + 1}.`));
  test('§5 names the operational result primary and the completed-pairs result corroborating', () => {
    const s5 = section(5);
    assert.match(s5, /\*\*Primary endpoint \(KAN-44 10876\): operational, planned denominator\.\*\*/);
    assert.match(s5, /\*\*Corroborating check: complete-case \(completed pairs only\)\.\*\*[^\n]*secondary and selection-limited/);
    assert.match(s5, /qb-analysis\/2/);
    assert.match(s5, /qb-report\/1[^\n]*never reinterpreted/i);
    assert.doesNotMatch(s5, /reported next to the primary/, 'the old "next to the primary" wording is gone');
  });
  test('§5 freezes the claim wording exactly as the code emits it', () => {
    const s5 = section(5);
    for (const w of Object.values(stats.CLAIM_WORDING)) assert.ok(s5.includes(w), `protocol §5 lacks: ${w}`);
  });
  test('open item 4 is marked resolved by senior decision 10876, with the date', () => {
    const item4 = doc.slice(doc.indexOf('\n4. '));
    assert.match(item4, /^\n4\. \*\*Resolved \(KAN-44 senior decision 10876, 2026-11-28\)/);
  });
  test('the protocol is still an unreviewed draft', () => {
    assert.match(doc, /DRAFT for independent review/);
    assert.match(doc, /It has \*\*not\*\* been independently reviewed/);
  });
});
