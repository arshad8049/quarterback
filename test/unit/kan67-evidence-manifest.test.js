/**
 * KAN-67 senior brief 10995: "Before using any extra number, create a small versioned evidence manifest:
 * label/value/unit/denominator/date/SHA/public source/status/limitation."
 *
 * landing_page/src/data/evidence-manifest.json is the single source for every number the redesigned site shows.
 * This test validates its schema (version 1) and the honesty rules from the brief:
 *   - every entry has id, label, value, value_text, unit, denominator, date, sha, public_source, jira_ref, status,
 *     limitation; ids are unique;
 *   - status is one of observed | calibration | halted | not_started | planned_measurement | engineering_test | diagnostic;
 *   - value null is allowed only for not_started / planned_measurement / halted, and a null value always reads
 *     "not measured" (never 0); a not_started or halted entry never carries a denominator, so no "0/12" can be drawn;
 *   - a count value is an integer with an integer denominator >= value;
 *   - no 0 stands in for a missing value (a measured zero must say so explicitly with measured_zero: true);
 *   - every public_source is https and not Jira/Atlassian (Jira is private: it is recorded only in jira_ref);
 *   - labels and value_text carry no "100%" or success-rate wording;
 *   - the five summaries in 10995 are present with exactly the senior's numbers;
 *   - the engineering-progress strip links only to public merged PRs/commits and never says "qualified".
 * Pure file checks: no network, no model, no Docker.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const FILE = path.join(ROOT, 'landing_page', 'src', 'data', 'evidence-manifest.json');

const STATUSES = ['observed', 'calibration', 'halted', 'not_started', 'planned_measurement', 'engineering_test', 'diagnostic'];
const NULL_OK = ['not_started', 'planned_measurement', 'halted'];
const REQUIRED = ['id', 'label', 'value', 'value_text', 'unit', 'kind', 'denominator', 'date', 'sha', 'public_source', 'jira_ref', 'status', 'limitation'];
const KINDS = ['count', 'minutes', 'seconds', 'usage', 'state'];
const RATE = /\d\s*%|percent|success[- ]rate|pass[- ]rate|reliability rate|accuracy|win rate/i;
const JIRA = /atlassian\.net|jira|\/browse\/KAN-/i;
const SHA40 = /^[0-9a-f]{40}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function load() {
  assert.ok(fs.existsSync(FILE), `missing ${path.relative(ROOT, FILE)}`);
  return JSON.parse(fs.readFileSync(FILE, 'utf8'));
}

describe('KAN-67 evidence manifest: schema version 1', () => {
  test('top level: schema_version 1, a manifest version, the as-of date and an entries array', () => {
    const m = load();
    assert.equal(m.schema_version, 1);
    assert.match(String(m.manifest_version), /^\d{4}-\d{2}-\d{2}\.\d+$/);
    assert.match(m.as_of, DATE);
    assert.ok(Array.isArray(m.entries) && m.entries.length > 0);
    assert.ok(Array.isArray(m.engineering_progress) && m.engineering_progress.length > 0);
  });

  test('every entry has every required field, a unique id and an allowed status and kind', () => {
    const { entries } = load();
    const ids = new Set();
    for (const e of entries) {
      for (const k of REQUIRED) assert.ok(Object.hasOwn(e, k), `${e.id || '?'}: missing field "${k}"`);
      assert.match(e.id, /^[a-z0-9][a-z0-9-]*$/, `${e.id}: id format`);
      assert.ok(!ids.has(e.id), `duplicate id ${e.id}`);
      ids.add(e.id);
      assert.ok(STATUSES.includes(e.status), `${e.id}: status "${e.status}" not in ${STATUSES.join(' | ')}`);
      assert.ok(KINDS.includes(e.kind), `${e.id}: kind "${e.kind}"`);
      for (const k of ['label', 'unit', 'limitation', 'value_text']) {
        assert.equal(typeof e[k], 'string', `${e.id}: ${k} must be a string`);
        assert.ok(e[k].trim().length > 0, `${e.id}: ${k} empty`);
      }
      assert.ok(e.limitation.length >= 20, `${e.id}: limitation must be a plain-language sentence`);
    }
  });

  test('value null only for not_started / planned_measurement / halted, and then it reads "not measured"', () => {
    for (const e of load().entries) {
      if (e.value === null) {
        assert.ok(NULL_OK.includes(e.status), `${e.id}: value null with status ${e.status}`);
        assert.match(e.value_text, /not measured/i, `${e.id}: a missing value must read "not measured"`);
      }
      if (NULL_OK.includes(e.status)) {
        assert.equal(e.value, null, `${e.id}: a ${e.status} entry has no measured value`);
      }
      if (e.status === 'not_started' || e.status === 'halted' || e.status === 'planned_measurement') {
        assert.equal(e.denominator, null, `${e.id}: a ${e.status} entry must not carry a denominator (no "0/12")`);
      }
    }
  });

  test('a count has an integer denominator >= the value, and value_text shows both', () => {
    for (const e of load().entries) {
      if (e.kind !== 'count' || e.value === null) continue;
      assert.ok(Number.isInteger(e.value) && e.value >= 0, `${e.id}: count value must be a non-negative integer`);
      assert.ok(Number.isInteger(e.denominator) && e.denominator > 0, `${e.id}: count needs a denominator`);
      assert.ok(e.value <= e.denominator, `${e.id}: value ${e.value} > denominator ${e.denominator}`);
      assert.ok(e.value_text.includes(`${e.value} of ${e.denominator}`) || e.value_text.includes(`${e.value}/${e.denominator}`),
        `${e.id}: value_text must show the denominator ("${e.value_text}")`);
    }
  });

  test('no 0 stands in for a missing value', () => {
    for (const e of load().entries) {
      if (e.value === 0) assert.equal(e.measured_zero, true, `${e.id}: value 0 must be an explicit measured zero`);
      if (e.value === 0) assert.ok(!NULL_OK.includes(e.status), `${e.id}: 0 on a ${e.status} entry`);
      assert.notEqual(e.denominator, 0, `${e.id}: denominator 0`);
      assert.doesNotMatch(e.value_text, /^\s*0\s*(\/|of)\s*\d+/, `${e.id}: "${e.value_text}" reads as a zero result`);
    }
  });

  test('dates are ISO days; dates are absent only for planned measurements; shas are full 40-hex or null', () => {
    for (const e of load().entries) {
      if (e.date === null) assert.equal(e.status, 'planned_measurement', `${e.id}: date null`);
      else assert.match(e.date, DATE, `${e.id}: date`);
      if (e.sha !== null) assert.match(e.sha, SHA40, `${e.id}: sha must be the full commit`);
    }
  });

  test('every public_source is https and never Jira; Jira refs live only in jira_ref and are not links', () => {
    const m = load();
    const sources = [];
    for (const e of m.entries) {
      if (e.public_source !== null) sources.push([e.id, e.public_source]);
      for (const s of e.more_sources || []) sources.push([e.id, s]);
      if (e.jira_ref !== null) {
        assert.match(e.jira_ref, /^KAN-\d+ \d+( \d+)*(; KAN-\d+ \d+( \d+)*)*$/, `${e.id}: jira_ref "${e.jira_ref}" must be "KAN-n comment-ids"`);
      }
    }
    for (const p of m.engineering_progress) for (const s of p.public_sources) sources.push([p.id, s]);
    assert.ok(sources.length > 0);
    for (const [id, s] of sources) {
      assert.match(s, /^https:\/\/[^\s]+$/, `${id}: public source must be https ("${s}")`);
      assert.doesNotMatch(s, JIRA, `${id}: Jira is private and must not be a public source ("${s}")`);
      assert.match(s, /^https:\/\/github\.com\/arshad8049\/quarterback\//, `${id}: public source must be the public repository ("${s}")`);
    }
  });

  test('labels and value_text carry no "100%" or success-rate wording', () => {
    const m = load();
    for (const e of m.entries) {
      assert.doesNotMatch(e.label, RATE, `${e.id}: label "${e.label}"`);
      assert.doesNotMatch(e.value_text, RATE, `${e.id}: value_text "${e.value_text}"`);
    }
    for (const p of m.engineering_progress) assert.doesNotMatch(p.label, RATE, `${p.id}: label`);
  });
});

describe('KAN-67 evidence manifest: the 10995 summaries, number for number', () => {
  const byId = () => Object.fromEntries(load().entries.map((e) => [e.id, e]));

  test('(a) one accepted comparison on axios-5892: Claude only 1 of 1, Claude + Quarterback 1 of 1, one attempt each', () => {
    const E = byId();
    for (const id of ['axios-5892-claude-only', 'axios-5892-claude-qb']) {
      const e = E[id];
      assert.ok(e, `missing ${id}`);
      assert.equal(e.status, 'observed');
      assert.equal(e.value, 1);
      assert.equal(e.denominator, 1);
      assert.equal(e.kind, 'count');
      assert.match(e.jira_ref, /KAN-114 10720/);
      assert.equal(e.public_source, 'https://github.com/arshad8049/quarterback/actions/runs/44211149405');
      // 11002 item 1: the 1-of-1 denominator counts tasks evaluated; the one attempt per arm is recorded separately
      assert.equal(e.denominator_unit, 'tasks evaluated', `${id}: denominator_unit`);
      assert.equal(e.attempts_per_arm, 1, `${id}: attempts_per_arm`);
      assert.match(e.unit, /tasks/, `${id}: unit counts tasks`);
      for (const must of [/previously seen/i, /one attempt/i, /L1 .*bypassed/i, /model-authored/i, /AI-reviewed/i, /preparation cost .*(unmeasured|not measured)/i, /not a reliability/i, /no .*advantage/i]) {
        assert.match(e.limitation, must, `${id}: limitation must say ${must}`);
      }
    }
  });

  test('(b) calibration: 3 of 3 empty patches rejected, 3 of 3 reference patches accepted; grader checks, not agent tasks', () => {
    const E = byId();
    const empty = E['axios-5892-calibration-empty-rejected'];
    const ref = E['axios-5892-calibration-reference-accepted'];
    for (const e of [empty, ref]) {
      assert.ok(e);
      assert.equal(e.status, 'calibration');
      assert.equal(e.value, 3);
      assert.equal(e.denominator, 3);
      assert.match(e.jira_ref, /KAN-111 10625/);
      assert.match(e.limitation, /grader check/i);
      assert.match(e.limitation, /not agent tasks/i);
    }
  });

  test('(c) the fresh six-task expansion is halted with no comparison values', () => {
    const e = byId()['six-task-expansion'];
    assert.ok(e);
    assert.equal(e.status, 'halted');
    assert.equal(e.value, null);
    assert.equal(e.denominator, null);
    assert.match(e.jira_ref, /KAN-114( \d+)* 10738\b/);
    assert.ok(!load().entries.some((x) => x.status !== 'halted' && /six/i.test(x.label) && x.value !== null), 'no six-comparison values');
  });

  test('(d) the planned 12-item evaluation is NOT STARTED: no value, no denominator, never 0/12', () => {
    const e = byId()['l1-12-item-evaluation'];
    assert.ok(e);
    assert.equal(e.status, 'not_started');
    assert.equal(e.value, null);
    assert.equal(e.denominator, null);
    assert.equal(e.planned_items, 12);
    assert.match(e.jira_ref, /KAN-106 10984 10988/);
    const raw = fs.readFileSync(FILE, 'utf8');
    assert.doesNotMatch(raw, /\b0\s*(\/|of)\s*12\b/, 'the manifest must never contain "0/12" or "0 of 12"');
  });

  test('(e) KAN-107 final main 86ddb82: 91 of 91 integration tests and units on Node 20/22/24, engineering tests only', () => {
    const E = byId();
    const sha = '86ddb82fdbeecab06d5ef1170b070eff128da5e0';
    const integ = E['kan107-final-main-integration'];
    assert.ok(integ);
    assert.equal(integ.status, 'engineering_test');
    assert.equal(integ.value, 91);
    assert.equal(integ.denominator, 91);
    assert.equal(integ.sha, sha);
    assert.equal(integ.public_source, 'https://github.com/arshad8049/quarterback/actions/runs/48158962075');
    assert.match(integ.jira_ref, /KAN-107 10985 10986/);
    for (const node of [20, 22, 24]) {
      const u = E[`kan107-final-main-unit-node${node}`];
      assert.ok(u, `unit node ${node}`);
      assert.equal(u.status, 'engineering_test');
      assert.equal(u.sha, sha);
      assert.equal(u.failed, 0);
    }
    for (const e of [integ, E['kan107-final-main-unit-node20']]) {
      assert.match(e.limitation, /engineering test/i);
      assert.match(e.limitation, /not product accuracy/i);
    }
  });

  test('11002 item 5: the 4-of-50 memory diagnostic is a structured diagnostic entry with its source and denominator', () => {
    const e = byId()['oom-diagnostic-unreported'];
    assert.ok(e);
    assert.equal(e.status, 'diagnostic');
    assert.equal(e.value, 4);
    assert.equal(e.denominator, 50);
    assert.equal(e.public_source, 'https://github.com/arshad8049/quarterback/actions/runs/45503431684');
    assert.match(e.limitation, /not a customer failure rate/i);
    assert.match(e.jira_ref, /KAN-96 10809/);
  });

  test('planned measurements are listed with value null and "planned measurement" status', () => {
    const E = byId();
    for (const id of ['planned-independently-solved-tasks', 'planned-false-approvals', 'planned-human-interventions',
      'planned-active-review-minutes', 'planned-total-elapsed-including-checklist-prep', 'planned-recorded-usage-cost']) {
      const e = E[id];
      assert.ok(e, `missing ${id}`);
      assert.equal(e.status, 'planned_measurement');
      assert.equal(e.value, null);
      assert.equal(e.value_text, 'not measured');
    }
  });

  test('the dataset funnel is not guessed: no import/qualified/executed counts, and the reconcile is recorded as out of scope', () => {
    const m = load();
    assert.ok(!m.entries.some((e) => /import|funnel|qualified tasks|executed tasks/i.test(e.label)), 'no dataset-funnel entries');
    assert.ok((m.out_of_scope || []).some((s) => /KAN-110/.test(s) && /KAN-111/.test(s) && /KAN-114/.test(s)), 'out_of_scope records the 110/111/114 reconcile');
  });
});

describe('KAN-67 evidence manifest: engineering-progress strip', () => {
  test('each item is dated, links to its merged public PR and merge commit, and never claims beta qualification', () => {
    const { engineering_progress: P } = load();
    const ids = P.map((p) => p.id);
    for (const want of ['approval-safeguards', 'cleanup', 'memory-detection', 'diagnostics', 'safety']) {
      assert.ok(ids.includes(want), `missing progress item ${want}`);
    }
    for (const p of P) {
      assert.match(p.merged_on, DATE, `${p.id}: merged_on`);
      assert.ok(Array.isArray(p.merge_shas) && p.merge_shas.length > 0, `${p.id}: merge_shas`);
      for (const s of p.merge_shas) {
        assert.match(s, SHA40, `${p.id}: merge sha`);
        assert.ok(p.public_sources.some((u) => u.endsWith(`/commit/${s}`)), `${p.id}: needs a public commit link for ${s}`);
      }
      assert.ok(p.public_sources.some((u) => /\/pull\/\d+$/.test(u)), `${p.id}: needs a PR link`);
      assert.doesNotMatch(`${p.label} ${p.status_text}`, /(?<!not )(?<!not private-beta )qualified|ready for/i, `${p.id}: must not claim qualification`);
      assert.doesNotMatch(`${p.label} ${p.status_text}`, /KAN-\d+/, `${p.id}: no internal ticket labels in visible copy`);
    }
    // 11002 item 4: cleanup is bounded to the run's own managed containers/resources, not all of Docker
    const cleanup = P.find((p) => p.id === 'cleanup');
    assert.doesNotMatch(cleanup.summary, /nothing is still running/i);
    assert.match(cleanup.summary, /run's own managed containers/i);
    const safety = P.find((p) => p.id === 'safety');
    assert.match(safety.status_text, /not .*private-beta qualif|beta qualification .*(open|in progress)/i);
  });
});
