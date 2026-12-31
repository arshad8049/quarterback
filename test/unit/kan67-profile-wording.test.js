/**
 * KAN-67 / KAN-37 item 1 (senior ruling 2026-12-09): public pages say "historically tested profile", never
 * "validated profile", with the environment named and the current-qualification limitation stated, consistently in
 * the source partials and the generated pages.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const LP = path.join(__dirname, '..', '..', 'landing_page');
const read = (f) => fs.readFileSync(path.join(LP, f), 'utf8');
const visible = (s) => s.replace(/<!--[\s\S]*?-->/g, '');
const PAGES = ['index.html', 'developers.html', 'research.html', 'engineering.html',
  ...fs.readdirSync(path.join(LP, 'src')).filter((f) => f.endsWith('.html')).map((f) => 'src/' + f)];

test('no public page calls any environment "validated" (profile, environment or "not validated")', () => {
  for (const f of PAGES) {
    const s = visible(read(f));
    assert.doesNotMatch(s, /validated profile/i, f);
    assert.doesNotMatch(s, /not validated\b/i, f);
  }
});
test('progress names the historically tested profile with its environment and the current-qualification limitation', () => {
  const s = visible(read('src/progress.html'));
  assert.equal((s.match(/historically tested profile/g) || []).length, 2);
  assert.match(s, /historically tested profile \(Ubuntu 24\.04 x86_64 with Docker Engine\)/);
  assert.match(s, /the current version is not yet qualified/);
});
test('the logo strip heading and its accessible name say "Historically tested profile"', () => {
  const s = visible(read('src/home-logos.html'));
  assert.match(s, />Historically tested profile</);
  assert.match(s, /aria-label="Coding agents and the historically tested profile"/); // KAN-37: collaborations group removed
});
test('the generated pages carry the same wording', () => {
  assert.match(read('developers.html'), /historically tested profile \(Ubuntu 24\.04 x86_64 with Docker Engine\)/);
  assert.match(read('index.html'), />Historically tested profile</);
});

// KAN-37 item 2 (senior 2026-12-09: "preview fixes need final source review"): the final source review of PR #62
// found stale or unsupported public claims; these assertions pin the corrections.
const ROOT = path.join(__dirname, '..', '..');
test('privacy: no GitHub star-count fetch (none exists; CSP is connect-src self) and a current "Last updated" date', () => {
  const s = read('privacy.html');
  assert.doesNotMatch(s, /star count|api\.github\.com/);
  assert.match(s, /Last updated: December 10, 2026/);
});
test('no unpublished internal metrics on public pages (senior 10999): no "334 seconds", no macOS "4 of 4 checks"', () => {
  for (const f of ['index.html', 'developers.html', 'src/home-progress.html', 'src/evidence.html']) {
    const s = read(f);
    assert.doesNotMatch(s, /334 seconds/, f);
    assert.doesNotMatch(s, /4 of 4 checks/, f);
  }
});
test('engineering: the 36-of-38 count is dated now and names QB-30 pending and QB-37 in review', () => {
  const s = read('engineering.html');
  assert.doesNotMatch(s, /as of November 5, 2026/);
  assert.match(s, /as of December 10, 2026/);
  assert.match(s, /the controlled evaluation \(QB-30, pending\) and public claims \(QB-37, in review\)/);
});
test('research page: dated as the October 2026 plan with the current status, no stale "under review" / scope wording', () => {
  const s = read('research.html');
  assert.match(s, /Status, December 2026: research is paused since 18 November 2026/);
  assert.doesNotMatch(s, /A policy for approved test updates is under review/);
  assert.doesNotMatch(s, /with Linux and Docker\./);
  assert.match(s, /historically tested profile \(Ubuntu 24\.04 x86_64 with Docker Engine\)/);
  assert.doesNotMatch(s, /all 28 task-specific checks/);
  assert.match(s, /28 of 28 trials per arm/);
});
test('docs/support.md (linked as the support matrix) uses the same profile wording', () => {
  const s = fs.readFileSync(path.join(ROOT, 'docs/support.md'), 'utf8');
  assert.doesNotMatch(s, /the only validated profile|in the validated profile/);
  assert.match(s, /the only historically tested profile/);
});
