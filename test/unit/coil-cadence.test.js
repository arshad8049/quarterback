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

test('palette: Cadence lime and lavender added, blue body kept, mint leans to Cadence mint', () => {
  assert.deepEqual(arr('LIME'), [213, 246, 61]);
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

test('added detail: spine, orbit halves, lime tracer, inner ring, lavender floor glow', () => {
  assert.match(COIL, /const spine = /);
  assert.match(COIL, /const orbit = \(front\)/);
  assert.match(COIL, /orbit\(false\)[\s\S]*drawImage[\s\S]*orbit\(true\)/, 'orbit back half before the discs, front half after');
  assert.match(COIL, /rgba\(LIME, /, 'lime is used');
  const discs = COIL.slice(COIL.indexOf('for (let i = 0; i < N; i++) {'), COIL.indexOf('sprites.push(c);'));
  assert.doesNotMatch(discs, /LIME/, 'lime never paints the discs: only the tracer and its halo');
  assert.doesNotMatch(COIL.slice(COIL.indexOf('const draw = '), COIL.indexOf('const orbit = ')), /LIME/, 'nor the floor or spine');
  assert.match(COIL, /\/\/ inner ring/);
  assert.match(COIL, /rgba\(LAV, [^)]*\)[\s\S]*floor|floor[\s\S]*rgba\(LAV, /);
});

test('lime stays subtle: the tracer alpha is at most 0.9 and its radius small', () => {
  const m = COIL.match(/const TRACER = \{ r: ([\d.]+), a: ([\d.]+) \}/);
  assert.ok(m, 'TRACER constants');
  assert.ok(+m[1] <= 4 && +m[2] <= 0.9);
});

test('the orbit stays inside the canvas and reduced motion still draws one frame', () => {
  const m = COIL.match(/const orx = cw \* ([\d.]+)/);
  assert.ok(m && +m[1] <= 0.49, 'orbit rx <= 0.49 cw');
  assert.match(COIL, /else \{ if \(raf2\) cancelAnimationFrame\(raf2\); raf2 = 0; draw\(2600\); \}/);
});
