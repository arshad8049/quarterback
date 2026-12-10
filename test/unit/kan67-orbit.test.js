/**
 * KAN-67 planetary orbit ("Inspect the evidence", senior note 10995 with the owner's overrides), built on the
 * existing orbit, not a new section:
 *   - left-tilted elliptical track (rotateZ about -12deg) with a modest perspective (about 1400px); card faces are
 *     counter-rotated so their text stays upright; depth varies scale (about 0.90-1.0), opacity (about 0.75-1.0) and
 *     shadow, and the front card is on top;
 *   - 14-16px card corners; a warm, not blue, highlight from the site's own palette;
 *   - pauses on hover, keyboard focus, an open detail and the explicit Pause; the speed eases so nothing jumps;
 *     reduced motion (and no JS) is static;
 *   - two kinds of card, records of the pinned rehearsal and merged pull requests with dates, never confused; since
 *     the owner's second pass (kan67-orbit2.test.js) they share ONE orbit, each card labelled with its kind; the
 *     central phrase follows the front card while the heading keeps one stable accessible name;
 *   - no stock photos presented as evidence: the card excerpts are copied from the pinned files, and the only
 *     pictures are the site's own drawn illustrations (media/orbit/).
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

// The two kinds of card, by their data attribute (one orbit since the owner's second pass)
function group(kind) {
  const cards = (BODY.match(/<li class="qbi-card"[\s\S]*?<\/li>/g) || []).filter((c) => c.includes(`data-cat="${kind}"`));
  assert.ok(cards.length, `cards of kind ${kind} are present`);
  return cards.join('\n');
}
const cardsIn = (g) => (g.match(/<li class="qbi-card"/g) || []).length;

describe('two kinds of card, never confused, in one orbit', () => {
  test('each kind is labelled on the card: "Run 0e9eede7" or "Merged after the run"', () => {
    assert.equal((group('run').match(/<p class="qbi-kind">Run 0e9eede7<\/p>/g) || []).length, 5);
    assert.equal((group('progress').match(/<p class="qbi-kind">Merged after the run<\/p>/g) || []).length, 5);
  });
  test('five cards of each kind, ten in the one orbit', () => {
    for (const g of ['run', 'progress']) assert.equal(cardsIn(group(g)), 5, g);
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
    assert.match(BODY, /after (?:that|the) rehearsal/i);
    assert.doesNotMatch(g, /d30deb8|blob\//, 'no run file inside the progress group');
  });
  test('public wording: no internal ticket labels, no 4-of-50 diagnostic number, cleanup bounded to the run', () => {
    assert.doesNotMatch(BODY, /\bKAN-\d+/);
    assert.doesNotMatch(BODY, /4 of 50/);
    assert.doesNotMatch(BODY, /nothing is still running/i);
  });
});

describe('no stock photos presented as evidence', () => {
  test('home-inspect has no photos and no Unsplash or stock reference; its only images are the drawn media/orbit/ SVGs', () => {
    for (const m of HTML.matchAll(/<img\b[^>]*>/g)) assert.match(m[0], /src="\.\/media\/orbit\/[a-z-]+\.svg"/);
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
  test('orbit cards are round pucks (owner 2026-12-09: no tile behind the puck)', () => {
    assert.match(CSS, /\.qbi\.is-orbit \.qbi-card\s*\{[^}]*border-radius:\s*50%/);
  });
  test('the front-card highlight is a neutral charcoal glow (owner 2026-12-09: white and charcoal), not orange or blue', () => {
    assert.match(CSS, /\.qbi-card\.is-front[^{]*\{[^}]*radial-gradient\([^)]*rgba\(20, 20, 20/);
    assert.doesNotMatch(CSS, /rgba\(224, 133, 71/);
  });
  test('the period stays about one turn in 58 seconds', () => {
    const m = JS.match(/TURN = (\d+)/);
    assert.ok(m && +m[1] >= 50000 && +m[1] <= 60000);
  });
});

describe('pause and reduced motion', () => {
  test('held on hover, keyboard focus and an open detail (no Pause button, owner 2026-12-10); speed eases instead of jumping', () => {
    // owner 2026-12-10: no Pause button anywhere; hover, focus, an open detail and touch still hold the ring
    assert.match(JS, /const held = \(\) => hover >= 0 \|\| focus >= 0 \|\| dlg\.open/);
    assert.doesNotMatch(BODY, /data-qbi-play/);
    assert.match(JS, /STOP_MS/);
  });
  test('touch keeps the orbit (compact below 900px), with explicit Previous and Next buttons', () => {
    assert.match(JS, /const want = reduced \? 'grid' : 'orbit'/);
    assert.match(BODY, /data-qbi-prev>Previous</);
    assert.match(BODY, /data-qbi-next>Next</);
  });
  test('reduced motion is static (the grid), and the word change has no transition', () => {
    assert.match(JS, /reduced \? 'grid'/);
    assert.match(CSS, /@media \(prefers-reduced-motion: reduce\) \{[^}]*\.qbi-words > span \{ transition: none; \}/);
  });
});

describe('one orbit and central phrase', () => {
  test('no category buttons (the owner merged the two tabs into one orbit)', () => {
    assert.doesNotMatch(BODY, /data-qbi-cat\b|aria-pressed/);
  });
  test('the central phrase has a word for every card; the heading keeps one stable accessible name', () => {
    assert.match(BODY, /<span class="qbi-static">Inspect the evidence\.<\/span><span class="qbi-live" aria-hidden="true">/);
    assert.match(BODY, /data-w="0">request</);
    assert.match(BODY, /data-w="9">approvals</);
  });
});

describe('built page', () => {
  test('index.html carries the new orbit', () => {
    assert.match(INDEX, /data-cat="progress"/);
    assert.doesNotMatch(INDEX, /media\/evidence\/[a-z]+\.webp/);
  });
});
