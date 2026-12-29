/**
 * Owner 2026-12-26: "work on the 1st card, the snake hero element. add more details and use the colors that we used for
 * the cadence landing page. keep it subtle and don't completely shift from the current color scheme."
 *   - the coil keeps its blue body (BLUE [64, 72, 255]); the rim leans to Cadence mint (#88E4CF), the base to Cadence
 *     lavender (#B5A0FF), and Cadence lime (#D5F63D) appears only as one small tracer dot;
 *   - every coil colour literal lives on the one palette line; other colours are built with an rgba(c, a) helper;
 *   - added detail: a spine through the disc centres, a tilted orbit ring drawn in back and front halves, the lime tracer
 *     on that orbit, an inner ring on each disc sprite, a soft lavender floor glow;
 *   - reduced motion still draws one still frame (draw(2600)).
 * Pure file checks: no network, no browser.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const IX = fs.readFileSync(path.join(__dirname, '..', '..', 'landing_page', 'src', 'scripts', 'interactions.js'), 'utf8');
const start = IX.indexOf("const coil = document.querySelector('[data-qbh-coil]')");
const COIL = IX.slice(start, IX.indexOf('\n  }\n', start));
const PAL = (COIL.match(/^\s*const MINT = [^\n]*$/m) || [''])[0];
const arr = (name) => { const m = PAL.match(new RegExp(`${name} = \\[(\\d+), (\\d+), (\\d+)\\]`)); return m && m.slice(1).map(Number); };

test('owner note names the 2026-12-26 Cadence colour direction', () => {
  assert.ok(start > 0, 'coil block found');
  assert.match(IX, /owner 2026-12-26: Cadence landing colours, subtle/);
});

test('palette: Cadence lavender added, blue body kept, mint leans to Cadence mint (lime now lives in the revolving tiles)', () => {
  assert.deepEqual(arr('LAV'), [181, 160, 255]);
  assert.deepEqual(arr('BLUE'), [64, 72, 255]);
  const mint = arr('MINT'), old = [226, 250, 236], cad = [136, 228, 207];
  assert.ok(mint, 'MINT defined');
  const d = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
  assert.ok(d(mint, cad) < d(old, cad), `MINT ${mint} is closer to #88E4CF than before`);
});

test('every coil colour literal is on the palette line; the rest use an rgba(c, a) helper', () => {
  const rest = COIL.replace(PAL, '').replace(/\/\/[^\n]*/g, '');
  assert.doesNotMatch(rest, /rgba?\(\s*\d/, 'no numeric rgb()/rgba() outside the palette line');
  assert.doesNotMatch(rest, /\[\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\]/, 'no colour arrays outside the palette line');
  assert.doesNotMatch(rest, /#[0-9a-f]{3,8}\b/i, 'no hex outside the palette line');
  assert.match(COIL, /const rgba = \(c, a\) =>/);
});

test('detail kept: inner ring and lavender floor glow; owner 2026-12-26 removed the dotted spine, orbit, ticks and tracer', () => {
  assert.match(COIL, /\/\/ inner ring/);
  assert.match(COIL, /rgba\(LAV, [^)]*\)[\s\S]*floor|floor[\s\S]*rgba\(LAV, /);
  assert.doesNotMatch(COIL, /setLineDash|const spine|const orbit|TRACER|LIME/);
});

// KAN-164 11494 restores the wave's opening frame (2600 ms) as the still; a paused coil holds where it stopped
test('reduced motion still draws one frame', () => {
  assert.match(COIL, /else \{ if \(raf2\) cancelAnimationFrame\(raf2\); raf2 = 0; draw\(still\(\) \? 2600 : held\); \}/);
});
