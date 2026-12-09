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
  assert.match(s, /aria-label="Coding agents, the historically tested profile, and research collaborations"/);
});
test('the generated pages carry the same wording', () => {
  assert.match(read('developers.html'), /historically tested profile \(Ubuntu 24\.04 x86_64 with Docker Engine\)/);
  assert.match(read('index.html'), />Historically tested profile</);
});
