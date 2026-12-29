/**
 * KAN-164 homepage first screen, owner direction 11488 (supersedes the product-preview hero with its C3 finding box).
 * Pure file checks on landing_page/src/home-hero.html, the hero rules in src/styles/home-v3.css, the coil in
 * src/scripts/interactions.js and the built index.html: no network, no browser.
 *   - Exact hierarchy: eyebrow, question, one supporting line, one action (#ai-review), the disclosure, visible without
 *     interaction; phones get their own eyebrow and headline from the same markup.
 *   - Removed: the repeated Open Cadence (the nav keeps it), the icon tiles, the C3 tag, leader and example box.
 *   - KAN-164 11494: the bare original coil leads (0a5c079's travelling loop plus a turning light seam, a discreet
 *     Pause motion button); the three-route play moved into the transition to the finding; the caption and art link to
 *     the same finding as the action.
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

describe('KAN-164 11494 the bare coil leads (supersedes the 11488/11492 play overlay, pulses and Replay)', () => {
  const OLD = fs.readFileSync(path.join(__dirname, 'fixtures', 'kan164-coil-0a5c079-draw.txt'), 'utf8');
  test('no route overlay, pins, bursts or Replay in the hero', () => {
    assert.doesNotMatch(stage, /qbh-play-(r|m|end|tick|miss|chalk|stub|case|track|fx|comet|burst)\b|<svg class="qbh-play/);
    assert.doesNotMatch(hero, /data-qbh-replay|Replay/);
    assert.doesNotMatch(coilJs, /svgAt|fxAt|comet|burst|replay/i);
  });
  test('the original travelling loop from 0a5c079, unchanged: depth, compression/expansion, tempo, phase per ring, scale', () => {
    // the pinned lines of the earlier draw loop (fixture copied from 0a5c079 landing_page/src/scripts/interactions.js)
    for (const line of OLD.split('\n').filter(Boolean)) assert.ok(coilJs.includes(line.trim()), `kept: ${line.trim()}`);
    assert.match(coilJs, /travel \* \(0\.5 - 0\.5 \* Math\.cos\(t \* 0\.00055 - i \* 0\.2\)\)/);   // ~11.4 s a cycle
    assert.match(coilJs, /const s = 0\.9 \+ 0\.1 \* Math\.sin\(t \* 0\.00055 - i \* 0\.2\);/);
    assert.match(coilJs, /const w = sw \* s, h = sh \* s, x = \(cw - w\) \/ 2, y = ys\[i\] \+ \(sh - h\) \/ 2;\n\s*ctx\.drawImage\(sprites\[i\], x, y, w, h\);/, 'each disc drawn where 0a5c079 drew it');
  });
  test('a light seam turns around the upright cylinder: the same dots, brighter in front, faint behind', () => {
    assert.match(coilJs, /const SEAM = 0\.00031;/);
    assert.match(coilJs, /const a = t \* SEAM \+ i \* 0\.07, front = Math\.cos\(a\);/);
    assert.match(coilJs, /ctx\.globalCompositeOperation = 'lighter';/);
    assert.match(coilJs, /ctx\.globalAlpha = front > 0 \? 0\.25 \+ 0\.6 \* front : 0\.12 \* \(1 \+ front\);/);
    assert.doesNotMatch(coilJs, /rotate\(|ctx\.transform\(|setTransform\(/, 'the cylinder stays upright');
  });
  test('the caption and the art link to the finding, like the action; labelled Example', () => {
    const link = stage.match(/<a class="qbh-play-link" href="#ai-review">([\s\S]*?)<\/a>/);
    assert.ok(link);
    assert.match(link[1], /<canvas class="qbh-coil"/);
    assert.match(link[1], /<span class="qbh-play-cap"><span class="qbh-play-ex">Example<\/span> <span class="qbh-play-t">3 requested\. 2 in the patch\.<\/span>/);
  });
  test('a discreet accessible pause/resume: a real button outside the link, aria-pressed, 44px, hidden without JS or when still', () => {
    const b = stage.match(/<button class="qbh-motion" type="button" data-qbh-motion aria-pressed="false" hidden>([\s\S]*?)<\/button>/);
    assert.ok(b);
    assert.match(b[1], /<span data-qbh-motion-label>Pause motion<\/span>/);
    assert.ok(stage.indexOf('data-qbh-motion') > stage.indexOf('</a>', stage.indexOf('qbh-play-link')), 'not nested in the link');
    assert.match(css, /\.qbh \.qbh-motion \{[^}]*min-width: 44px; min-height: 44px;/);
    assert.match(coilJs, /toggle\.setAttribute\('aria-pressed', String\(paused\)\);/);
    assert.match(coilJs, /paused \? 'Play motion' : 'Pause motion'/);
    assert.match(coilJs, /if \(toggle\) toggle\.hidden = still\(\);/);
  });
});

describe('KAN-164 11494 the coil\'s motion', () => {
  test('runs only on screen, in a visible tab, with motion allowed and not paused; one rAF loop; no interval or scroll capture', () => {
    assert.match(coilJs, /const running = \(\) => onScreen && !document\.hidden && !still\(\) && !paused;/);
    assert.match(coilJs, /const still = \(\) => reduced\(\) \|\| document\.documentElement\.classList\.contains\('qb-motion-off'\);/);
    assert.equal((coilJs.match(/requestAnimationFrame\(loop\)/g) || []).length, 2);
    assert.doesNotMatch(coilJs, /setInterval|addEventListener\('(wheel|touchmove)'|scrollTo|scrollBy/);
  });
  test('paused off screen and in hidden tabs; resumes from the frame where it stopped', () => {
    assert.match(coilJs, /new IntersectionObserver\(\(es\) => \{ onScreen = es\[0\]\.isIntersecting; start\(\); \}\)\.observe\(coil\)/);
    assert.match(coilJs, /document\.addEventListener\('visibilitychange', start\)/);
    assert.match(coilJs, /if \(!t0\) t0 = t - held; held = t - t0; draw\(held\);/);
    assert.match(coilJs, /draw\(still\(\) \? 2600 : held\)/, 'the still frame (reduced motion / no motion) is the opening frame');
  });
  test('no competing loops: the revolving tiles are gone', () => {
    assert.ok(!fs.existsSync(path.join(LP, 'src/scripts/hero-tiles.js')));
  });
});

describe('KAN-164 11494 the three-route play moved into the transition to the finding', () => {
  const story = noComments(read('src/home-cadence-blueprint.html'));
  const fig = (story.match(/<figure class="cbp-play" data-cbp-play>[\s\S]*?<\/figure>/) || [''])[0];
  const SC = read('src/styles/cadence-blueprint.css'), FJ = read('src/scripts/cadence-finding.js');
  test('sits at the start of the story, before the example track, as one image with a text alternative', () => {
    assert.ok(fig);
    assert.ok(story.indexOf('data-cbp-play') < story.indexOf('class="cbp-track"'));
    assert.match(fig, /role="img" aria-labelledby="cbp-play-t"/);
    assert.match(fig, /<title id="cbp-play-t">Example play: three things requested; two routes reach the patch; the third stops short of its target\.<\/title>/);
  });
  test('three hollow markers, three routes, two checked ends, the third stops short of a dashed amber target, one chalk circle', () => {
    assert.equal((fig.match(/class="cbp-play-m"/g) || []).length, 3);
    assert.equal((fig.match(/class="cbp-play-r"/g) || []).length, 3);
    assert.equal((fig.match(/<g class="cbp-play-end"/g) || []).length, 2);
    assert.equal((fig.match(/class="cbp-play-miss"/g) || []).length, 1);
    assert.equal((fig.match(/class="cbp-play-chalk"/g) || []).length, 1);
    const ends = [...fig.matchAll(/d="M40 \d+C[^"]* (\d+) (\d+)"/g)].map((m) => +m[1]);
    assert.deepEqual(ends.sort((x, y) => x - y), [528, 596, 596], 'two routes reach the patch column, one stops short');
    assert.match(SC, /\.cbp-play-miss \{[^}]*stroke: var\(--cbp-amber\);[^}]*stroke-dasharray:/);
  });
  test('drawn once on entry only with motion allowed; drawn without JS, under reduced motion and on a direct link', () => {
    assert.match(FJ, /if \(window\.matchMedia\('\(prefers-reduced-motion: reduce\)'\)\.matches \|\| document\.documentElement\.classList\.contains\('qb-motion-off'\)\) return;/);
    assert.match(FJ, /if \(fig\.getBoundingClientRect\(\)\.top < window\.innerHeight\) return;/);
    assert.match(FJ, /io\.disconnect\(\);/);
    assert.match(SC, /\.cbp-play\.is-armed \.cbp-play-r, \.cbp-play\.is-armed \.cbp-play-chalk \{ stroke-dashoffset: 1; \}/);
    assert.doesNotMatch(SC, /^\.cbp-play-r \{[^}]*stroke-dashoffset: 1/m, 'undrawn only when armed');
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
