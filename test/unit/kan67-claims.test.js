/**
 * KAN-67 senior review of 6ba2514, item 2 (KAN-37 stale claims): the developers page's evidence table still said
 * "Two exploratory comparisons ... A controlled evaluation ... is planned" and showed an unresolved "36 of 38"
 * snapshot. Both pages' sources must agree with src/data/evidence-manifest.json and the homepage results copy:
 *   - one previously seen task, 1 of 1 tasks evaluated per setup, both solved, no advantage shown;
 *   - grader calibration on the same task: 3 of 3 empty patches rejected, 3 of 3 reference patches accepted;
 *   - the six fresh tasks were paused before any task ran (no results); review time, cost and effort not measured;
 *   - no "36 of 38" (not in the manifest; the register's count is an October 16, 2026 snapshot), no "controlled
 *     evaluation", no "exploratory comparisons", and the developers "Next" list does not present the paused
 *     comparison as simply planned.
 * Pure file checks: no network, no model, no Docker.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const LP = path.join(__dirname, '..', '..', 'landing_page');
const read = (f) => fs.readFileSync(path.join(LP, f), 'utf8');
const text = (s) => s.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
const M = JSON.parse(read('src/data/evidence-manifest.json'));
const entry = (id) => M.entries.find((e) => e.id === id);

// KAN-154 homepage V3: every homepage section, including the new ones
const HOME = ['home-nav', 'home-hero', 'home-cadence-blueprint', 'home-cadence', 'home-logos', 'home-under-hood', 'home-blueprint', 'home-inspect', 'home-result', 'home-progress', 'home-final', 'beta-cta', 'footer'];
const DEV = ['nav', 'hero', 'example', 'steps', 'supported', 'progress', 'evidence', 'beta-cta', 'footer'];
const STALE = /controlled evaluation|exploratory comparisons?|36 of 38|Neither showed a measured advantage/i;

describe('KAN-37 stale claims: no stale wording on either page', () => {
  for (const s of [...new Set([...HOME, ...DEV])]) {
    test(`src/${s}.html`, () => assert.doesNotMatch(text(read(`src/${s}.html`)), STALE));
  }
  for (const f of ['index.html', 'developers.html']) {
    test(`built ${f}`, () => assert.doesNotMatch(text(read(f)), STALE));
  }
});

describe('developers evidence table agrees with the manifest', () => {
  const EV = text(read('src/evidence.html'));
  test('the comparison row: one previously seen task, 1 of 1 per setup, no advantage shown', () => {
    assert.equal(entry('axios-5892-claude-only').value_text, '1 of 1 solved');
    assert.equal(entry('axios-5892-claude-qb').value_text, '1 of 1 solved');
    assert.match(EV, /one previously seen task/i);
    assert.match(EV, /Claude Code alone: 1 of 1 tasks evaluated solved/);
    assert.match(EV, /Claude Code with Quarterback: 1 of 1 tasks evaluated solved/);
    assert.match(EV, /no advantage/i);
    assert.match(read('src/evidence.html'), new RegExp(entry('axios-5892-claude-only').public_source.replace(/[./]/g, '\\$&')));
  });
  test('grader calibration on the same task: 3 of 3 rejected and 3 of 3 accepted', () => {
    assert.equal(entry('axios-5892-calibration-empty-rejected').value_text, '3 of 3 rejected');
    assert.equal(entry('axios-5892-calibration-reference-accepted').value_text, '3 of 3 accepted');
    assert.match(EV, /3 of 3 rejected/);
    assert.match(EV, /3 of 3 accepted/);
    assert.match(read('src/evidence.html'), new RegExp(entry('axios-5892-calibration-empty-rejected').public_source.replace(/[./]/g, '\\$&')));
  });
  test('six fresh tasks paused, not run; review time, cost and effort not measured', () => {
    assert.equal(entry('six-task-expansion').value, null);
    assert.match(EV, /six fresh tasks[^.]*paused[^.]*before any task ran/i);
    assert.match(EV, /no results/i);
    assert.match(EV, /review time, cost and effort[^.]*not (been )?measured/i);
  });
  test('the engineering-review row shows no unresolved count; the register link is pinned and its snapshot dated', () => {
    assert.doesNotMatch(EV, /\b36\b|\b38\b/);
    assert.doesNotMatch(EV, /As of November 7, 2026/);
    assert.match(EV, /October 16, 2026/);
    assert.match(read('src/evidence.html'), /quarterback\/blob\/[0-9a-f]{40}\/docs\/review\/issue-register\.md/);
  });
});

describe('developers progress: the paused comparison is not presented as simply planned', () => {
  const DP = text(read('src/progress.html'));
  test('"Next" says the independently graded comparison is paused, with no results', () => {
    assert.match(DP, /independently[^.]*paused/i);
    assert.match(DP, /no results/i);
  });
});
