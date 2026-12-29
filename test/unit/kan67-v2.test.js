/**
 * KAN-67 v2 (owner ruling after the slice 1 preview): the redesign builds on the existing site.
 *   - no blue, indigo, violet or purple anywhere in the site's sources (html, css, js, svg), brand marks or built pages
 *     (the slice 1 accent #4636d8, its family and the #2f5f7d steel dots); only the hero coil keeps its palette
 *     (owner 2026-12-09: coil stays as is); the colours stay the existing site's;
 *   - no tokens.css (the slice 1 palette) and no "Workflow illustration" on either page;
 *   - the existing hero coil, the blueprint and the developers orbit stay;
 *   - the homepage hero has no "Supervised demos" pill;
 *   - footer on both pages: the large "quarterback" wordmark and a Back to top link to a real, focusable #top;
 *     Back to top through the real script: smooth scroll only without reduced motion, focus moves to #top;
 *   - logo: the refined V3 arrow + check mark, charcoal on light (home nav), white on dark (developers nav),
 *     an SVG favicon with a PNG fallback; the old colour mark is gone from both pages.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const LP = path.join(__dirname, '..', '..', 'landing_page');
const read = (f) => fs.readFileSync(path.join(LP, f), 'utf8');
const exists = (f) => fs.existsSync(path.join(LP, f));
const PAGES = { 'index.html': read('index.html'), 'developers.html': read('developers.html') };
const strip = (s) => s.replace(/<!--[\s\S]*?-->/g, '');

/* ───────────────────────── colour ───────────────────────── */
// Senior review of 6ba2514: the old check started at hue 215 and missed the #2f5f7d status dots (hue ~203). Now any
// blue, indigo, violet or purple fails: hue 180-300 with meaningful saturation (HSL s > 0.2) and chroma (> 0.06), so
// near-greys such as the ink #0c0e0e (hue 180, s 0.08) stay allowed. Hex (3, 4, 6, 8 digits), rgb()/rgba() (comma or
// space separated), hsl()/hsla() and, in scripts, [r, g, b] colour arrays are all read.
const BANNED = ['#4636d8', '#3829bd', '#eeecfc', '#cdc8f6', '#aea7ff', '#4338ca', '#5753c9', '#6366f1', '#7c3aed', '#4048ff', '#4812e6', '#4f46e5', '#8b5cf6', '#6d28d9', '#2f5f7d'];
function hsl(r, g, b) {
  [r, g, b] = [r, g, b].map((v) => v / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, l = (mx + mn) / 2;
  if (!d) return { h: 0, s: 0, c: 0 };
  let x = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  x = (x * 60 + 360) % 360;
  return { h: x, s: d / (1 - Math.abs(2 * l - 1)), c: d };
}
const blueHue = ({ h, s, c }) => h >= 180 && h <= 300 && s > 0.2 && c > 0.06;
const isBlueRgb = (r, g, b) => [r, g, b].every((v) => v >= 0 && v <= 255) && blueHue(hsl(r, g, b));
function hexRgb(hex) {
  let h = hex.slice(1);
  if (h.length <= 4) h = h.slice(0, 3).split('').map((c) => c + c).join('');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}
const isBlueViolet = (hex) => isBlueRgb(...hexRgb(hex));
// owner 2026-12-09: coil stays as is; 2026-12-26: Cadence landing colours, subtle. The hero coil's canvas palette
// (src/scripts/interactions.js) is the only allowed blue.
const COIL_FILE = 'src/scripts/interactions.js';
const COIL = ['[84, 184, 236]', '[64, 72, 255]', '[96, 60, 236]', '[40, 12, 150]', '[181, 160, 255]'];
function blueIn(src, file = '') {
  const out = [];
  // KAN-164 11496: "PR #119" / "PR #129" are pull-request numbers, not colours
  for (const m of src.matchAll(/(?<!PR )#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b/gi)) {
    const v = m[0].toLowerCase();
    if (BANNED.includes(v) || isBlueViolet(v)) out.push(v);
  }
  for (const m of src.matchAll(/rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)/gi)) {
    if (isBlueRgb(+m[1], +m[2], +m[3])) out.push(m[0]);
  }
  for (const m of src.matchAll(/hsla?\(\s*([\d.]+)(?:deg)?\s*[,\s]\s*([\d.]+)%\s*[,\s]\s*([\d.]+)%/gi)) {
    const h = +m[1] % 360, s = +m[2] / 100, l = +m[3] / 100, c = s * (1 - Math.abs(2 * l - 1));
    if (blueHue({ h, s, c })) out.push(m[0]);
  }
  if (/\.js$/.test(file)) {
    for (const m of src.matchAll(/\[\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\]/g)) {
      if (file === COIL_FILE && COIL.includes(m[0])) continue; // owner: the coil palette
      if (isBlueRgb(+m[1], +m[2], +m[3])) out.push(m[0]);
    }
  }
  return out;
}
function walk(dir) {
  return fs.readdirSync(path.join(LP, dir), { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
}

describe('no blue, indigo or violet', () => {
  // every source file (html, css, js, svg) under src/, the brand marks, the favicon and the built pages
  const files = [
    ...walk('src').filter((f) => /\.(html|css|js|svg)$/.test(f)),
    ...walk('brand').filter((f) => /\.svg$/.test(f)),
    'favicon.svg', 'index.html', 'developers.html',
    ...walk('media/orbit').filter((f) => /\.svg$/.test(f)),
  ];
  test('the orbit illustrations are covered by this check (ten SVGs)', () => {
    assert.ok(files.filter((f) => f.startsWith('media/orbit/')).length >= 10);
  });
  test('the scan covers scripts and the brand marks', () => {
    for (const f of ['src/scripts/interactions.js', 'src/styles/home.css', 'src/home-progress.html', 'brand/mark-charcoal.svg']) assert.ok(files.includes(f), f);
  });
  // owner 2026-12-26: the walkthrough's Cadence card tiles (lavender strokes) are the one exception besides the coil
  // KAN-164 owner direction 11494: the evidence play diagram's Cadence login accents (one token line in evidence.css)
  const CADENCE_ART = /<svg class="qbh-flow-tile" |<svg class="cbp-tile" |<div class="qbh-coil-hints" |^\.qbh-flow \{ --qbh-c-lime: |^\.qbi \{ --qbi-lav: #B5A0FF; /;
  const scanned = (f) => read(f).split('\n').filter((l) => !(['src/home-cadence.html', 'src/home-cadence-blueprint.html', 'src/home-hero.html', 'index.html', 'src/styles/home-v3.css', 'src/styles/evidence.css'].includes(f) && CADENCE_ART.test(l))).join('\n');
  // KAN-164 supersedes "no blue" for the AI-review story and the pipeline section only: one correspondence blue family
  // (HSL hue 214–234, e.g. #8ab4ff, #2f5bff), always paired with text and shape. Indigo, violet and purple stay banned there.
  const KAN164_BLUE = ['src/styles/cadence-blueprint.css', 'src/styles/cadence-pipeline.css'];
  const toRgb = (v) => { const m = v.match(/^#([0-9a-f]+)$/i); if (m) { let h = m[1]; if (h.length <= 4) h = h.slice(0, 3).split('').map((c) => c + c).join(''); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); } const n = v.match(/([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)/); return n ? [+n[1], +n[2], +n[3]] : null; };
  const hue = ([r0, g0, b0]) => { const mx = Math.max(r0, g0, b0), mn = Math.min(r0, g0, b0), d = mx - mn; if (!d) return -1; let h = mx === r0 ? ((g0 - b0) / d) % 6 : mx === g0 ? (b0 - r0) / d + 2 : (r0 - g0) / d + 4; h *= 60; return h < 0 ? h + 360 : h; };
  const correspondenceBlue = (v) => { const c = toRgb(v); if (!c) return false; const h = hue(c); return h >= 214 && h <= 234; };
  for (const f of files) test(`${f}`, () => assert.deepEqual(blueIn(scanned(f), f).filter((v) => !(KAN164_BLUE.includes(f) && correspondenceBlue(v))), []));
  test('KAN-164: the correspondence-blue allowance admits only hue 214–234, and only in the story and pipeline styles', () => {
    for (const v of ['#8ab4ff', '#2f5bff', '#2a55c9', '#eaf0ff', 'rgba(138, 180, 255']) assert.ok(correspondenceBlue(v), v);
    for (const v of ['#4636d8', '#6366f1', '#7c3aed', '#b5a0ff', '#2f5f7d']) assert.ok(!correspondenceBlue(v), v);
    assert.deepEqual(KAN164_BLUE, ['src/styles/cadence-blueprint.css', 'src/styles/cadence-pipeline.css']);
  });
  test('the colour check itself catches the slice 1 accent and its family', () => {
    assert.deepEqual(blueIn('a{color:#4636d8;background:#4338CA;border-color:#5753C9} b{color:#6366F1;fill:#7C3AED;box-shadow:0 0 0 3px rgba(70, 54, 216, 0.28)}').length, 6);
  });
  test('the colour check catches the #2f5f7d steel blue (hue ~203) in every notation', () => {
    for (const s of ['fill="#2f5f7d"', 'color:#2F5F7DCC', 'color: rgb(47, 95, 125)', 'color: rgb(47 95 125 / .5)', 'color:rgba(47,95,125,0.4)', 'color: hsl(203, 45%, 34%)', 'color: hsla(203deg 45% 34% / 1)']) {
      assert.equal(blueIn(s).length, 1, s);
    }
    for (const s of ['color:#25f', 'color:#0ff8', 'color:#36c', 'color:#80f', 'color:#a0f']) assert.equal(blueIn(s).length, 1, s); // 3/4-digit blue, cyan, violet, purple
    assert.deepEqual(blueIn('const X = [47, 95, 125];', 'src/scripts/x.js'), ['[47, 95, 125]']);
    assert.deepEqual(blueIn('const X = [70, 170, 255];', 'src/scripts/other.js'), ['[70, 170, 255]'], 'the coil allowlist is bound to its file');
  });
  test('the site palette passes: charcoal, ink, off-white, warm orange, mint and near-greys', () => {
    const ok = 'a{color:#141414;color:#0c0e0e;color:#050606;background:#f5f5f2;color:#F4F1EA;background:#0D100F;stroke:#1B2621;' +
      'color:#e08547;color:#a8501a;background:rgba(224,133,71,0.12);color:#6FBF9F;color:#6eb696;color:#8fd0b3;color:#2f7d5c;' +
      'border-color:rgba(12, 14, 14, 0.1);color:rgba(245, 245, 242, 0.32);color:rgba(236,255,240,0.5);color:#fff;color:#000}';
    assert.deepEqual(blueIn(ok), []);
    assert.deepEqual(blueIn('const A = [0, 2, 4], B = [226, 250, 236];', 'src/scripts/x.js'), []);
  });
  // KAN-164 11496 retired the homepage progress cards (and their dots); the update and the archive carry no blue
  test('progress: no blue status colour in the update or the archived log (owner 2026-12-09: white and charcoal only)', () => {
    for (const f of ['src/home-progress.html', 'src/home-result.html', 'research.html']) assert.doesNotMatch(read(f), /#2f5f7d/i, f);
  });
  test('the slice 1 palette (tokens.css) is not loaded and not shipped', () => {
    for (const html of Object.values(PAGES)) assert.doesNotMatch(html, /tokens\.css|system\.css/);
    assert.equal(exists('src/styles/tokens.css'), false);
  });
});

/* ───────────────────────── existing site kept ───────────────────────── */
describe('the existing site stays', () => {
  test('no "Workflow illustration" anywhere on either page', () => {
    for (const html of Object.values(PAGES)) assert.doesNotMatch(html, /workflow illustration/i);
  });
  test('home: the hero coil and the blueprint are there', () => {
    assert.match(PAGES['index.html'], /data-qbh-coil\b/);
    assert.match(PAGES['index.html'], /blueprint\.js/);
    assert.match(PAGES['index.html'], /blueprint\.css/);
  });
  test('developers: the planetary orbit is there', () => {
    assert.match(read('build.js'), /\{\{ORBIT\}\}/);
    assert.match(strip(PAGES['developers.html']), /<svg[^>]*class="[^"]*orbit/i);
  });
  // KAN-155 (homepage V3) replaced the headline; KAN-164 supersedes the owner 2026-12-26 copy. The no-pill rule is unchanged
  // KAN-164 11488 supersedes the headline again: a question on desktop, a shorter one on phones
  test('home hero: no "Supervised demos" pill; headline is the KAN-164 11488 copy', () => {
    const hero = strip(read('src/home-hero.html'));
    assert.doesNotMatch(hero, /Supervised demos|qbh-label/);
    assert.match(hero, /<h1 id="hero-h" class="qbh-h1"><span class="qbh-v-d">Did the code do everything you asked\?<\/span><span class="qbh-v-m">What did the patch miss\?<\/span><\/h1>/);
  });
});

/* ───────────────────────── footer and Back to top ───────────────────────── */
describe('footer: wordmark and Back to top on both pages', () => {
  for (const [file, html] of Object.entries(PAGES)) {
    test(`${file}: one focusable #top before <main>`, () => {
      const top = html.match(/<[a-z]+\b[^>]*\sid="top"[^>]*>/);
      assert.ok(top, 'an element with id="top"');
      assert.match(top[0], /\stabindex="-1"/);
      assert.ok(top.index < html.indexOf('<main'), '#top comes before <main>');
      assert.equal((html.match(/\sid="top"/g) || []).length, 1);
    });
    test(`${file}: the footer has the "quarterback" wordmark and Back to top -> #top`, () => {
      const i = html.indexOf('<footer class="qs-foot"'); // index.html also has the blueprint's <footer class="bp-foot">
      assert.ok(i > 0);
      const foot = html.slice(i, html.indexOf('</footer>', i));
      assert.match(foot, /class="[^"]*qs-wordmark[^"]*"[^>]*aria-hidden="true"[^>]*>quarterback</);
      assert.match(foot, /<a href="#top" class="qs-top">Back to top/);
      assert.match(html, /src="\.\/src\/scripts\/top\.js"/);
    });
  }
  test('the wordmark sizes to its container (fits 320px) and the footer CSS has no blue', () => {
    const css = read('src/styles/footer.css');
    assert.match(css, /\.qs-foot-inner\s*\{[^}]*container-type:\s*inline-size/);
    assert.match(css, /\.qs-wordmark\s*\{[^}]*font-size:\s*18\.2cqi/);
    assert.match(css, /\.qs-wordmark\s*\{[^}]*white-space:\s*nowrap/);
    assert.deepEqual(blueIn(css), []);
  });

  const SRC = exists('src/scripts/top.js') ? read('src/scripts/top.js') : '';
  function run(reduced) {
    const top = { id: 'top', focused: null, scrolled: null, focus(o) { this.focused = o || {}; }, scrollIntoView(o) { this.scrolled = o; } };
    const link = { listeners: {}, getAttribute: (n) => (n === 'href' ? '#top' : null), addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); } };
    let replaced = null;
    const sandbox = {
      matchMedia: (q) => ({ matches: /reduced-motion/.test(q) ? reduced : false, addEventListener() {}, addListener() {} }),
      location: { pathname: '/', search: '', hash: '' },
      history: { replaceState(a, b, u) { replaced = u; } },
      document: { getElementById: (id) => (id === 'top' ? top : null), querySelectorAll: (s) => (/#top/.test(s) ? [link] : []) },
    };
    sandbox.window = sandbox;
    vm.runInNewContext(SRC, sandbox, { filename: 'top.js' });
    let prevented = false;
    (link.listeners.click || []).forEach((f) => f({ preventDefault() { prevented = true; } }));
    return { top, prevented, replaced };
  }
  for (const reduced of [false, true]) {
    test(`Back to top through the real script: ${reduced ? 'no smooth scroll under reduced motion' : 'smooth scroll'}; focus moves to #top`, () => {
      assert.ok(SRC, 'src/scripts/top.js exists');
      const r = run(reduced);
      assert.equal(r.prevented, true);
      assert.equal(r.top.scrolled && r.top.scrolled.behavior, reduced ? 'auto' : 'smooth');
      assert.equal(r.top.focused && r.top.focused.preventScroll, true);
      assert.equal(r.replaced, '/', 'no #top left in the address bar');
    });
  }
});

/* ───────────────────────── logo ───────────────────────── */
describe('logo: refined V3 mark, charcoal on light and white on dark', () => {
  test('the brand files exist and carry no colour but charcoal or white', () => {
    const c = read('brand/mark-charcoal.svg'), w = read('brand/mark-white.svg');
    // the V3 rounded geometry: arrow M-318 0 H0, check M0 0 L78 78 L284 -128
    for (const s of [c, w]) {
      assert.match(s, /M-318 0 H0 M-150 -150 L0 0 L-150 150/);
      assert.match(s, /M0 0 L78 78 L284 -128/);
      assert.match(s, /stroke-linecap="round"/);
    }
    const colours = (s) => [...new Set([...s.matchAll(/(?:stroke|fill)="(#[0-9a-f]+)"/gi)].map((m) => m[1].toLowerCase()))];
    assert.deepEqual(colours(c).filter((x) => x !== '#000' && x !== '#fff'), ['#141414']);
    assert.deepEqual(colours(w).filter((x) => x !== '#000' && x !== '#fff' && x !== '#ffffff'), []);
    assert.match(w, /stroke="#(?:fff|ffffff)"/i);
  });
  test('home nav: the charcoal V3 mark; developers nav: the white V3 mark', () => {
    assert.match(PAGES['index.html'], /<a href="\.\/" class="qbh-brand"><img src="\.\/brand\/mark-charcoal\.svg"/);
    assert.match(PAGES['developers.html'], /class="qb-logo-link"[^>]*>\s*<img src="\.\/brand\/mark-white\.svg"/);
  });
  test('the old colour mark is gone from both pages and their sources', () => {
    for (const html of [...Object.values(PAGES), read('src/home-nav.html'), read('src/nav.html')]) {
      assert.doesNotMatch(html, /logo-mark\.svg|logo\.png|#e08547" fill-rule|#6eb696" fill-rule/);
    }
    assert.equal(exists('logo-mark.svg'), false);
  });
  test('favicon: an SVG with a dark-scheme variant, a PNG fallback and the apple-touch-icon', () => {
    for (const html of Object.values(PAGES)) {
      assert.match(html, /<link rel="icon" type="image\/svg\+xml" href="\.\/favicon\.svg">/);
      assert.match(html, /<link rel="icon" type="image\/png" href="\.\/favicon\.png">/);
      assert.match(html, /<link rel="apple-touch-icon" href="\.\/apple-touch-icon\.png">/);
    }
    const fav = read('favicon.svg');
    assert.match(fav, /#141414/);
    assert.match(fav, /prefers-color-scheme:\s*dark/);
    assert.deepEqual(blueIn(fav), []);
  });
});
