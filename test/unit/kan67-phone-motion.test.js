/**
 * Owner direction 2026-12-10 (overrides the KAN-120 10989 "still poster" rules for the coil):
 *   1. the hero coil always animates, on phones too (still stopped under prefers-reduced-motion);
 *   2. no Pause / Play button anywhere on the page (coil, logo strip, orbit, recording); hover, focus and touch
 *      still hold the moving parts, and reduced motion still stops them;
 *   3. the coil is larger on phones and its scroll-linked magnify ("pop") runs on phones, eased so it is smooth;
 *   4. the welcome/notification email uses the site's white and charcoal (no green, orange or other hue).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const LP = path.join(__dirname, '..', '..', 'landing_page');
const read = (f) => fs.readFileSync(path.join(LP, f), 'utf8');
const IX = read('src/scripts/interactions.js');
const EV = read('src/scripts/evidence.js');
const CSS = read('src/styles/home.css');
const strip = (s) => s.replace(/<!--[\s\S]*?-->/g, '');

// KAN-164 owner revision 11496 supersedes rule 2 for the evidence orbit: it has a visible Pause (Previous and Next too), so
// continuous motion can be stopped; the logo strip and the recording still have none (the hero coil's discreet
// "Pause motion" is pinned in kan164-hero.test.js)
test('no Pause or Play control on the logo strip or the recording; the orbit has exactly one Pause toggle', () => {
  for (const f of ['src/home-logos.html', 'index.html', 'developers.html']) {
    const s = strip(read(f));
    assert.doesNotMatch(s, /data-qbh-coil-play|data-qbh-marquee-btn|data-qbi-play/, f);
    assert.doesNotMatch(s, /<button[^>]*>\s*(Pause|Play)( animation)?\s*<\/button>/i, f);
  }
  const insp = strip(read('src/home-inspect.html'));
  assert.equal((insp.match(/data-qbi-pause aria-pressed="false"/g) || []).length, 1);
  assert.doesNotMatch(EV, /Pause the recording/);
  assert.doesNotMatch(IX, /Pause the logo strip|userPlay|playBtn/);
});
// KAN-164 11494: the original coil runs at every width (phones included) while on screen, in a visible tab, with motion
// allowed and unless the visitor pressed Pause motion
test('the coil runs whenever it is on screen, the tab is visible and motion is allowed (phones included)', () => {
  assert.match(IX, /const running = \(\) => onScreen && !document\.hidden && !still\(\) && !paused;/);
  assert.match(IX, /const still = \(\) => reduced\(\) \|\| document\.documentElement\.classList\.contains\('qb-motion-off'\);/);
});
test('the scroll-linked magnify runs on phones and is eased toward its scroll target (smooth)', () => {
  assert.doesNotMatch(IX, /reduced\(\) \|\| phone\) \{ pop/);
  assert.match(IX, /const POP_MS = \d+;/);
  assert.match(IX, /1 - Math\.exp\(-dt \/ POP_MS\)/);
});
test('the coil is large on phones (no 96px thumbnail beside a button)', () => {
  assert.doesNotMatch(CSS, /\.qbh-coil \{ width: 96px; \}/);
  assert.match(CSS, /@media \(max-width: 767px\)[\s\S]*\.qbh-coil \{ width: min\(260px, 66vw\); \}/);
});
test('email colours are white, greys and charcoal only', () => {
  const W = read('_worker.js');
  const m = W.match(/const BRAND = \{([^}]*)\}/);
  assert.ok(m);
  const sat = (h) => { const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255); const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2; return mx === mn ? 0 : (mx - mn) / (1 - Math.abs(2 * l - 1)); };
  for (const c of m[1].matchAll(/#([0-9a-fA-F]{6})/g)) assert.ok(sat(c[1]) < 0.05, `BRAND ${c[0]} has a hue`);
  assert.match(m[1], /ink: '#141414'/);
});
