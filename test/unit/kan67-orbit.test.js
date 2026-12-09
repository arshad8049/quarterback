/**
 * KAN-67 planetary orbit ("Inspect the evidence", senior note 10995 with the owner's overrides), built on the
 * existing orbit, not a new section:
 *   - left-tilted elliptical track (rotateZ about -12deg) with a modest perspective (about 1400px); card faces are
 *     counter-rotated so their text stays upright; depth varies scale (about 0.90-1.0), opacity (about 0.75-1.0) and
 *     shadow, and the front card is on top;
 *   - 14-16px card corners; a warm, not blue, highlight from the site's own palette;
 *   - pauses on hover, keyboard focus, an open detail and the explicit Pause; the speed eases so nothing jumps;
 *     reduced motion (and no JS) is static;
 *   - two categories, "Run artifacts" (the pinned rehearsal) and "Engineering progress" (merged pull requests with
 *     dates), never mixed; at most six cards in the orbit at once; the central phrase follows the category while the
 *     heading keeps one stable accessible name;
 *   - no stock photos presented as evidence: the cards are text excerpts copied from the pinned files.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const LP = path.join(__dirname, '..', '..', 'landing_page');
const read = (f) => fs.readFileSync(path.join(LP, f), 'utf8');
const strip = (s) => s.replace(/<!--[\s\S]*?-->/g, '');
const HTML = read('src/home-inspect.html');
const BODY = strip(HTML);
const CSS = read('src/styles/evidence.css');
const JS = read('src/scripts/evidence.js');
const INDEX = read('index.html');

// The two groups, by their data attribute
function group(name) {
  const m = BODY.match(new RegExp(`<div class="qbi-group"[^>]*data-qbi-group="${name}"[\\s\\S]*?</ul>\\s*</div>`));
  assert.ok(m, `group ${name} is present`);
  return m[0];
}
const cardsIn = (g) => (g.match(/<li class="qbi-card"/g) || []).length;

describe('two categories, never mixed', () => {
  test('a "Run artifacts" group and an "Engineering progress" group, each with its own heading', () => {
    assert.match(group('run'), /<h3[^>]*class="qbi-group-h"[^>]*>Run artifacts<\/h3>/);
    assert.match(group('progress'), /<h3[^>]*class="qbi-group-h"[^>]*>Engineering progress<\/h3>/);
  });
  test('at most six cards in each group (the orbit shows one group at a time)', () => {
    for (const g of ['run', 'progress']) {
      const n = cardsIn(group(g));
      assert.ok(n >= 5 && n <= 6, `${g}: ${n} cards`);
    }
  });
  test('run artifacts are the five records of the pinned rehearsal, each linking to its file at d30deb8', () => {
    const g = group('run');
    for (const name of ['Request', 'Checklist', 'Checks', 'Patch', 'Run']) assert.match(g, new RegExp(`<h4>${name}</h4>`));
    assert.equal((g.match(/blob\/d30deb8fb0d68ac4de180af56bd99e7fe6d34802\//g) || []).length, 5);
    assert.doesNotMatch(g, /\/pull\/\d+/, 'no engineering milestone inside the run group');
  });
  test('engineering progress: the five merged changes with dates and pull-request links, framed as after the run', () => {
    const g = group('progress');
    for (const pr of [35, 36, 37, 38, 40, 46]) assert.match(g, new RegExp(`https://github\\.com/arshad8049/quarterback/pull/${pr}"`));
    for (const d of ['28 Nov 2026', '8 Dec 2026']) assert.match(g, new RegExp(d));
    assert.match(g, /after (?:that|the) rehearsal/i);
    assert.doesNotMatch(g, /d30deb8|blob\//, 'no run file inside the progress group');
  });
  test('public wording: no internal ticket labels, no 4-of-50 diagnostic number, cleanup bounded to the run', () => {
    assert.doesNotMatch(BODY, /\bKAN-\d+/);
    assert.doesNotMatch(BODY, /4 of 50/);
    assert.doesNotMatch(BODY, /nothing is still running/i);
  });
});

describe('no stock photos presented as evidence', () => {
  test('home-inspect has no images and no Unsplash or stock reference', () => {
    assert.doesNotMatch(HTML, /<img\b/);
    assert.doesNotMatch(HTML, /unsplash|stock/i);
    assert.doesNotMatch(HTML, /media\/evidence\//);
  });
  test('the stock tiles are no longer shipped', () => {
    for (const f of ['request', 'checklist', 'checks', 'patch', 'run']) assert.equal(fs.existsSync(path.join(LP, `media/evidence/${f}.webp`)), false);
    assert.doesNotMatch(CSS, /qbi-photo/);
  });
  test('each run card face is an excerpt copied from its file', () => {
    const g = group('run');
    assert.match(g, /if \(minutes === 0\) return `\$\{seconds\}s`;/);
    assert.match(g, /outcome=VERIFIED {2}reproduced/);
    assert.match(g, /"id": "CHK-30S"/);
  });
});

describe('tilted orbit, upright faces, depth', () => {
  test('the track is tilted to the left by about 12 degrees, with a perspective of about 1400px', () => {
    assert.match(CSS, /--qbi-tilt:\s*-12deg/);
    assert.match(CSS, /\.qbi\.is-orbit \.qbi-cards\s*\{[^}]*transform:\s*rotateZ\(var\(--qbi-tilt\)\)/);
    assert.match(CSS, /perspective:\s*1400px/);
  });
  test('card faces are counter-rotated so the text stays upright', () => {
    assert.match(JS, /rotateZ\('\s*\+\s*\(-tilt\)/);
  });
  test('depth varies scale (0.90 to 1.0), opacity (0.75 to 1.0) and shadow; the front card is on top', () => {
    assert.match(JS, /0\.9 \+ 0\.1 \* d/);
    assert.match(JS, /0\.75 \+ 0\.25 \* d/);
    assert.match(JS, /zIndex/);
    assert.match(CSS, /--qbi-d/);
  });
  test('orbit cards have 14 to 16px corners', () => {
    const m = CSS.match(/\.qbi\.is-orbit \.qbi-card\s*\{[^}]*border-radius:\s*(\d+)px/);
    assert.ok(m && +m[1] >= 14 && +m[1] <= 16, m && m[1]);
  });
  test('the highlight is warm (the site\'s own orange glow), not blue', () => {
    assert.match(CSS, /\.qbi-card\.is-front[^{]*\{[^}]*radial-gradient\([^)]*rgba\(224, 133, 71/);
  });
  test('the period stays about one turn in 58 seconds', () => {
    const m = JS.match(/TURN = (\d+)/);
    assert.ok(m && +m[1] >= 50000 && +m[1] <= 60000);
  });
});

describe('pause and reduced motion', () => {
  test('held on hover, keyboard focus, an open detail and the explicit Pause; speed eases instead of jumping', () => {
    assert.match(JS, /const held = \(\) => userPaused \|\| hover >= 0 \|\| focus >= 0 \|\| dlg\.open/);
    assert.match(BODY, /data-qbi-play>Pause</);
    assert.match(JS, /STOP_MS/);
  });
  test('touch gets a swipe row with explicit buttons, not the orbit', () => {
    assert.match(JS, /wide\.matches && fine\.matches \? 'orbit' : 'row'/);
    assert.match(BODY, /data-qbi-prev>Previous</);
    assert.match(BODY, /data-qbi-next>Next</);
  });
  test('reduced motion is static (the grid), and the word change has no transition', () => {
    assert.match(JS, /reduced \? 'grid'/);
    assert.match(CSS, /@media \(prefers-reduced-motion: reduce\) \{[^}]*\.qbi-words > span \{ transition: none; \}/);
  });
});

describe('category switch and central phrase', () => {
  test('two category buttons with aria-pressed', () => {
    assert.match(BODY, /<button type="button" class="qbh-marquee-btn" data-qbi-cat="run" aria-pressed="true">Run artifacts<\/button>/);
    assert.match(BODY, /<button type="button" class="qbh-marquee-btn" data-qbi-cat="progress" aria-pressed="false">Engineering progress<\/button>/);
  });
  test('the central phrase has words for both categories; the heading keeps one stable accessible name', () => {
    assert.match(BODY, /<span class="qbi-static">Inspect the evidence\.<\/span><span class="qbi-live" aria-hidden="true">/);
    assert.match(BODY, /data-w="0" data-cat="run">request</);
    assert.match(BODY, /data-cat="progress">/);
  });
});

describe('built page', () => {
  test('index.html carries the new orbit', () => {
    assert.match(INDEX, /data-qbi-group="progress"/);
    assert.doesNotMatch(INDEX, /media\/evidence\/[a-z]+\.webp/);
  });
});
