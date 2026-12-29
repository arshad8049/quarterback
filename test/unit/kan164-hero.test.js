/**
 * KAN-164 homepage first screen, owner direction 11488 (supersedes the product-preview hero with its C3 finding box).
 * Pure file checks on landing_page/src/home-hero.html, the hero rules in src/styles/home-v3.css, the coil in
 * src/scripts/interactions.js and the built index.html: no network, no browser.
 *   - Exact hierarchy: eyebrow, question, one supporting line, one action (#ai-review), the disclosure, visible without
 *     interaction; phones get their own eyebrow and headline from the same markup.
 *   - Removed: the repeated Open Cadence (the nav keeps it), the icon tiles, the C3 tag, leader and example box.
 *   - The coil draws the play "Who dropped the third route?": three hollow markers on the upper rim, three routes, two
 *     solid endpoints with checks on the lower rim, the third stopping one ring early, a dashed amber target, a chalk circle,
 *     the caption "3 requested. 2 in the patch." labelled Example; the graphic links to the same finding as the action.
 *   - Motion: the 4.5s play, then (owner 2026-12-29, after 11490) no Replay: the coil keeps rolling and light pulses run the
 *     routes, bursting on the checks and fizzling at the gap; paused off screen; finished frame under reduced motion / no JS.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const LP = path.join(__dirname, '..', '..', 'landing_page');
const read = (f) => fs.readFileSync(path.join(LP, f), 'utf8');
const noComments = (s) => s.replace(/<!--[\s\S]*?-->/g, '');
const text = (s) => noComments(s).replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const CAD = 'https://cadence.quarterbackdev.com/login';

const hero = noComments(read('src/home-hero.html'));
const stage = hero.slice(0, hero.indexOf('</section>'));
const copy = stage.slice(stage.indexOf('<div class="qbh-hero-copy">'), stage.indexOf('<div class="qbh-coil-wrap'));
const svg = (stage.match(/<svg class="qbh-play qbh-play-front"[\s\S]*?<\/svg>/) || [''])[0];
const css = read('src/styles/home-v3.css');
const IX = read('src/scripts/interactions.js');
const coilJs = IX.slice(IX.indexOf("const coil = document.querySelector('[data-qbh-coil]')"));

describe('KAN-164 11488 hero: one question, one action', () => {
  test('exact hierarchy on desktop, in order', () => {
    assert.match(copy, /<p class="qbh-kicker"><span class="qbh-v-d">Cadence · Product preview<\/span>/);
    assert.match(copy, /<h1 id="hero-h" class="qbh-h1"><span class="qbh-v-d">Did the code do everything you asked\?<\/span>/);
    assert.equal(text(copy.match(/<p class="qbh-lead">[\s\S]*?<\/p>/)[0]), 'AI code review compares the patch with the contract you approved.');
    assert.equal(text(copy.match(/<p class="qbh-beta-note">[\s\S]*?<\/p>/)[0]), 'Private beta by invitation. AI drafting and review are in development.');
    const order = ['qbh-kicker', 'qbh-h1', 'qbh-lead', 'qbh-actions', 'qbh-beta-note'].map((c) => copy.indexOf(`class="${c}"`));
    assert.deepEqual(order, [...order].sort((a, b) => a - b), 'eyebrow, H1, line, action, disclosure');
  });
  test('phones: their own eyebrow and short headline, same source; the desktop copy is hidden there and vice versa', () => {
    assert.match(copy, /<span class="qbh-v-m">Cadence · AI code review preview<\/span>/);
    assert.match(copy, /<span class="qbh-v-m">What did the patch miss\?<\/span>/);
    assert.match(css, /^\.qbh-v-m \{ display: none; \}$/m);
    assert.match(css, /@media \(max-width: 767px\) \{\n  \.qbh-v-d \{ display: none; \}\n  \.qbh-v-m \{ display: inline; \}/);
  });
  test('one action: See what slipped through ↓ to the finding; Open Cadence lives in the nav only', () => {
    const acts = [...stage.matchAll(/<a ([^>]*class="qbh-btn[^"]*"[^>]*)>([\s\S]*?)<\/a>/g)];
    assert.equal(acts.length, 1);
    assert.match(acts[0][1], /href="#ai-review"/);
    assert.equal(text(acts[0][2]), 'See what slipped through ↓');
    assert.doesNotMatch(stage, new RegExp(CAD.replace(/[.\/]/g, '\\$&')));
    assert.match(read('src/home-nav.html'), /class="qbh-nav-cta">Open Cadence ↗<\/a>/);
  });
  test('the disclosure is visible text (no tooltip, no hover), and nothing claims the beta is open', () => {
    assert.doesNotMatch(stage, /role="tooltip"|aria-describedby|title="/);
    assert.doesNotMatch(text(stage), /sign up (now|free)|open to everyone|join now/i);
  });
  test('removed from the first screen: icon tiles, C3 tag, leader, example box, CLI link', () => {
    assert.doesNotMatch(stage, /qbh-coil-hints|qbh-hint-tile|qbh-finding|C3|#open-run/);
    assert.doesNotMatch(read('build.js'), /hero-tiles\.js/);
  });
  test('the CLI link is kept with the evidence section and the Technology navigation', () => {
    assert.match(read('src/home-nav.html'), /<a href="#open-run" class="qbh-link">Technology<\/a>/);
    assert.match(read('src/home-cadence.html'), /href="#open-run"/);
  });
  test('headline, action and disclosure are stable from first paint (no entrance animation)', () => {
    assert.match(css, /^\.qbh-hero-copy > \* \{ animation: none; \}$/m);
  });
  test('no fake live indicator or local-model claim in the hero', () => {
    assert.doesNotMatch(text(stage), /\blive\b|running now|real[- ]time|on your machine|locally|on-device/i);
  });
  test('one H1 on the built homepage, and it is the new one', () => {
    const idx = noComments(read('index.html'));
    assert.equal((idx.match(/<h1\b/g) || []).length, 1);
    assert.match(idx, /<h1 id="hero-h" class="qbh-h1"><span class="qbh-v-d">Did the code do everything you asked\?<\/span><span class="qbh-v-m">What did the patch miss\?<\/span><\/h1>/);
  });
});

describe('KAN-164 11488 the play on the coil: "Who dropped the third route?"', () => {
  const num = (s, a) => +s.match(new RegExp(`${a}="([-\\d.]+)"`))[1];
  test('three hollow markers on the upper rim, three routes, two checked endpoints, one dashed amber target, one chalk circle', () => {
    assert.equal((svg.match(/<circle class="qbh-play-m"/g) || []).length, 3);
    assert.deepEqual([...new Set([...svg.matchAll(/class="qbh-play-r[^"]*" data-r="(\d)"/g)].map((m) => m[1]))].sort(), ['0', '1', '2']);
    assert.equal((svg.match(/<g class="qbh-play-end"/g) || []).length, 2);
    assert.equal((svg.match(/class="qbh-play-tick"/g) || []).length, 2);
    assert.equal((svg.match(/class="qbh-play-miss"/g) || []).length, 1);
    assert.equal((svg.match(/class="qbh-play-chalk"/g) || []).length, 1);
    assert.equal((svg.match(/class="qbh-play-stub"/g) || []).length, 1);
    assert.match(css, /\.qbh-play-m \{ fill: #030303; stroke: #f4f4f4;/, 'hollow');
    assert.match(css, /\.qbh-play-miss \{[^}]*stroke: #f2b45a;[^}]*stroke-dasharray:/, 'dashed amber');
    assert.match(css, /\.qbh-play-end circle \{ fill: #88e4cf; \}/, 'solid endpoints');
  });
  test('the routes pass in front of the rings (solid) and behind them (dashed, fainter)', () => {
    for (const k of ['0', '1', '2']) {
      assert.match(svg, new RegExp(`class="qbh-play-r" data-r="${k}"`), `route ${k} in front somewhere`);
      assert.match(svg, new RegExp(`class="qbh-play-r is-back" data-r="${k}"`), `route ${k} behind somewhere`);
    }
    assert.match(css, /\.qbh-play-r\.is-back \{[^}]*stroke-dasharray: 3 4;[^}]*opacity: 0\.6;/);
  });
  test('geometry is registered on the coil: markers on the top disc, endpoints on the bottom one, the third stops one ring early', () => {
    // the coil's final pose (interactions.js): 14 discs evenly fanned over the 380x600 box, sw = 0.92w, sh = 0.6sw, ring 31%
    assert.match(coilJs, /const N = 14;/);
    assert.match(coilJs, /sw = Math\.round\(cw \* 0\.92\); sh = Math\.round\(sw \* 0\.6\);/);
    assert.match(coilJs, /const y = travel \* \(i \/ \(N - 1\)\) \* f;/);
    assert.match(svg, /viewBox="0 0 380 600" preserveAspectRatio="none"/);
    const sw = 380 * 0.92, sh = sw * 0.6, step = (600 - sh) / 13, top = sh / 2, bot = 600 - sh / 2;
    const ms = [...svg.matchAll(/<circle class="qbh-play-m"[^>]*>/g)].map((m) => [num(m[0], 'cx'), num(m[0], 'cy')]);
    for (const [, y] of ms) assert.ok(y < top, `marker at y ${y} is on the upper rim (above the top disc's centre ${top})`);
    const ends = [...svg.matchAll(/<g class="qbh-play-end"[^>]*><circle cx="([\d.]+)" cy="([\d.]+)"/g)].map((m) => +m[2]);
    assert.equal(ends.length, 2);
    for (const y of ends) assert.ok(y > bot, `endpoint at y ${y} is on the lower rim`);
    const miss = svg.match(/<circle class="qbh-play-miss"[^>]*>/)[0];
    const stub = svg.match(/<path class="qbh-play-stub" d="M([\d.]+) ([\d.]+)H([\d.]+)"/);
    const stubX = (+stub[1] + +stub[3]) / 2, stubY = +stub[2];
    assert.ok(Math.abs(stubX - num(miss, 'cx')) < 1, 'the third route stops right above its target');
    const short = num(miss, 'cy') - stubY;
    assert.ok(short > step && short < 2 * step, `short by about one ring (${short.toFixed(1)}px, ring ${step.toFixed(1)}px)`);
  });
  test('caption and label: "3 requested. 2 in the patch." labelled Example; the graphic links to the finding', () => {
    const link = stage.match(/<a class="qbh-play-link" href="#ai-review">([\s\S]*?)<\/a>/);
    assert.ok(link, 'the art is a link to #ai-review, like the action');
    assert.match(link[1], /<canvas class="qbh-coil"/);
    assert.match(link[1], /<span class="qbh-play-cap"><span class="qbh-play-ex">Example<\/span> <span class="qbh-play-t">3 requested\. 2 in the patch\.<\/span>/);
    assert.match(svg, /aria-hidden="true" focusable="false"/, 'the drawing itself is decorative; the caption names the link');
    assert.doesNotMatch(svg, /<text|C3|tooltip/, 'no panel, tooltip or unexplained identifier');
  });
  test('owner 2026-12-29: no Replay button anywhere in the hero', () => {
    assert.doesNotMatch(hero, /data-qbh-replay|qbh-play-replay|Replay/);
    assert.doesNotMatch(css, /qbh-play-replay/);
    assert.doesNotMatch(coilJs, /replay/i);
  });
  test('senior 11492: a dark casing under every front route segment, in the same geometry', () => {
    const front = [...svg.matchAll(/<path class="qbh-play-r" data-r="\d"[^>]* d="([^"]+)"/g)].map((m) => m[1]).sort();
    const cases = [...svg.matchAll(/<path class="qbh-play-case" d="([^"]+)"/g)].map((m) => m[1]).sort();
    assert.deepEqual(cases, front);
    assert.ok(svg.indexOf('qbh-play-case') < svg.indexOf('class="qbh-play-r" data-r'), 'casings paint first');
    assert.match(css, /\.qbh-play-case \{[^}]*stroke: rgba\(3, 3, 3, 0\.5\);/);
  });
});

describe('KAN-164 11488 the play\'s motion (owner 2026-12-29: then keep rolling)', () => {
  test('the 4.5s play in the owner\'s order, then the rolling coil and pulses; one rAF loop, no interval or scroll capture', () => {
    assert.match(coilJs, /const END = 4500;/);
    assert.match(coilJs, /if \(t < END\) \{ finished = false; svgAt\(t\); \} else if \(!finished\) \{ finished = true; finish\(\); \}/);
    assert.match(coilJs, /const running = \(\) => onScreen && !document\.hidden && !still\(\);/);
    assert.equal((coilJs.match(/requestAnimationFrame\(loop\)/g) || []).length, 2, 'one loop, started in one place and continued in one');
    assert.doesNotMatch(coilJs, /setInterval|addEventListener\('(wheel|touchmove)'|scrollTo|scrollBy/);
    // 0–1s fan out and markers; 1–2.5s routes; 2.5–3.5s endpoints and the target; 3.5–4.5s chalk
    assert.match(coilJs, /span\(t, i \* 22, 700 \+ i \* 22\)/);
    assert.match(coilJs, /const rt = span\(t, 1000, 2500\);/);
    assert.match(coilJs, /span\(t, 2500 \+ k \* 160, 2900 \+ k \* 160\)/);
    assert.match(coilJs, /span\(t, 2900, 3300\)/);
    assert.match(coilJs, /span\(t, 3500, 4300\)/);
  });
  test('paused off screen and in hidden tabs; resumes where it was', () => {
    assert.match(coilJs, /new IntersectionObserver\(\(es\) => \{ onScreen = es\[0\]\.isIntersecting; start\(\); \}\)\.observe\(coil\)/);
    assert.match(coilJs, /document\.addEventListener\('visibilitychange', start\)/);
    assert.match(coilJs, /else \{ if \(raf2\) cancelAnimationFrame\(raf2\); raf2 = 0; lastT = 0; frame\(elapsed\); \}/);
  });
  test('the finished frame is the markup: no inline hiding in the HTML; the script clears its styles when done', () => {
    assert.doesNotMatch(svg, /style=|opacity="0"|stroke-dashoffset/);
    assert.match(coilJs, /const finish = \(\) => \{\s*\[\.\.\.routes[^\]]*\]\.forEach\(\(e\) => \{ e\.removeAttribute\('style'\); \}\);/);
  });
  test('the rolling: a gentle travelling wave of half a ring around the registered pose, eased in after the play', () => {
    assert.match(coilJs, /const roll = t > END \? ease\(span\(t, END, END \+ 1400\)\) \* \(travel \/ \(N - 1\)\) \* 0\.5 \* Math\.sin\(/);
  });
  test('the supernova: a comet per route, bursts on the two checked endpoints, a fizzle at the empty target; none when still', () => {
    assert.equal((svg.match(/<path class="qbh-play-track" data-r="\d"/g) || []).length, 3);
    assert.match(svg, /<g class="qbh-play-fx"><\/g>/);
    assert.match(coilJs, /fx\.bursts\.forEach\(\(b, k\) => burst\(b, land\[k\], 36, 0\)\);/);
    assert.match(coilJs, /if \(fx\.fizz\) burst\(fx\.fizz, fizz, 16, 18\);/);
    assert.match(coilJs, /if \(still\(\)\) \{[^\n]*draw\(END\); finish\(\); finished = true; fxClear\(\); return; \}/);
    assert.match(css, /\.qbh-play-fizz-ring \{[^}]*stroke: #f2b45a;/, 'the miss stays amber');
  });
  test('no competing loops: the revolving tiles are gone', () => {
    assert.ok(!fs.existsSync(path.join(LP, 'src/scripts/hero-tiles.js')));
  });
});

describe('KAN-164 11488 phones: a portrait first visit', () => {
  const phone = css.slice(css.indexOf('/* ── Phones: an independently composed first visit ── */'));
  test('one column in the owner\'s order: eyebrow, headline, art with caption, action, disclosure', () => {
    assert.match(phone, /grid-template-areas: "kicker" "h1" "art" "act" "note";/);
    assert.match(phone, /\.qbh-hero-copy \{ display: contents; \}/);
  });
  test('the art takes about 40% of a 390x844 first view and scales first on short phones', () => {
    assert.match(phone, /\.qbh \.qbh-coil \{ width: auto; height: clamp\(190px, 40svh, 360px\);/);
  });
  test('a thumb-sized action (52px), readable type, the supporting line saved for the next view', () => {
    assert.match(phone, /\.qbh-hero-copy \.qbh-actions \.qbh-btn \{ width: 100%; min-height: 52px; font-size: 16px; \}/);
    assert.match(phone, /\.qbh-hero-copy \.qbh-lead \{ display: none; \}/);
    assert.match(phone, /\.qbh-hero-copy \.qbh-beta-note \{[^}]*font-size: 13\.5px;/);
  });
});
