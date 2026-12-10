/**
 * KAN-67/120 (senior ruling after 11040): the owner's change to the static-on-mobile design rule is ACCEPTED, so the
 * audit's rule is updated explicitly instead of reporting seven "product defects". It is not turned into an
 * accessibility pass:
 *   - the hard rule coil-static-mobile (ruling 10989) is gone; the owner's rule replaces it: on phones the coil
 *     animates (a still coil is the failure now), and reduced motion still stops everything;
 *   - continuous automatic motion with no page-level way to pause, stop or hide it is reported as an OPEN accessibility
 *     finding (WCAG 2.2.2 Pause, Stop, Hide), never a pass. Holding hover/focus does not count and reduced-motion
 *     support alone is not evidence that closes it;
 *   - the report names the recorded KAN-120 coverage gaps (a real phone, an actual 200% text resize, WebKit), which the
 *     owner's approval of the appearance does not close;
 *   - open findings do not change the exit code (they are not design-rule failures) but are printed every run.
 * Source-level: the audit needs a browser, so this pins its rules as written.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const SRC = fs.readFileSync(path.join(__dirname, '..', '..', 'scripts', 'kan120-mobile-audit.mjs'), 'utf8');

test('the static-on-mobile coil rule is replaced by the owner rule: on phones a still coil fails', () => {
  assert.doesNotMatch(SRC, /F\('coil-static-mobile'/);
  assert.match(SRC, /F\('coil-animates-mobile'/);
  assert.match(SRC, /m\.motion\.coilFrames <= 1/);
  assert.match(SRC, /owner 2026-12-10/);
});

test('reduced motion still requires the coil to stop', () => {
  assert.match(SRC, /F\('reduced-motion-off'[\s\S]{0,40}/);
  assert.match(SRC, /mo\.coilFrames > 1/);
});

test('continuous motion without a pause/stop/hide control is an OPEN WCAG 2.2.2 finding, not a pass', () => {
  assert.match(SRC, /O\('wcag-2\.2\.2-pause-stop-hide'/);
  assert.match(SRC, /hover or focus hold is not a pause control/i);
  assert.match(SRC, /reduced-motion support alone does not close it/i);
  assert.match(SRC, /not an accessibility pass/i);
});

test('the recorded coverage gaps are printed with every report', () => {
  for (const g of [/real phone/i, /actual 200% text resize/i, /WebKit/]) assert.match(SRC, new RegExp(`COVERAGE_GAPS[\\s\\S]{0,600}${g.source}`, g.flags));
});

test('open findings are reported separately and do not change the exit code', () => {
  assert.match(SRC, /openFindings/);
  assert.match(SRC, /process\.exitCode = failing\.length \? 1 : 0/);
});
