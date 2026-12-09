/**
 * KAN-67 v2 (owner ruling after the slice 1 preview): the redesign builds on the existing site.
 *   - no blue, indigo or violet anywhere in the site's styles, sections or built pages (the slice 1 accent
 *     #4636d8 and its family); the colours stay the existing site's;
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
const BANNED = ['#4636d8', '#3829bd', '#eeecfc', '#cdc8f6', '#aea7ff', '#4338ca', '#5753c9', '#6366f1', '#7c3aed', '#4048ff', '#4812e6', '#4f46e5', '#8b5cf6', '#6d28d9'];
function hue(hex) {
  let h = hex.slice(1); if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (!d) return { h: 0, s: 0 };
  let x = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  x = (x * 60 + 360) % 360;
  const l = (mx + mn) / 2;
  return { h: x, s: d / (1 - Math.abs(2 * l - 1)) };
}
// blue-violet: hue 215 to 300 with real saturation. Since owner 2026-12-09 the site is white and charcoal
// (test/unit/kan67-mono.test.js checks every hue); this check stays as the narrower slice 1 guard.
const isBlueViolet = (hex) => { const { h, s } = hue(hex); return h >= 215 && h <= 300 && s > 0.3; };
function blueIn(src) {
  const out = [];
  for (const m of src.matchAll(/#(?:[0-9a-f]{6}|[0-9a-f]{3})\b/gi)) {
    const v = m[0].toLowerCase();
    if (BANNED.includes(v) || isBlueViolet(v)) out.push(v);
  }
  for (const m of src.matchAll(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/g)) {
    const [r, g, b] = [m[1], m[2], m[3]].map(Number);
    const hex = '#' + [r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('');
    if (isBlueViolet(hex)) out.push(m[0]);
  }
  return out;
}

describe('no blue, indigo or violet', () => {
  const files = [
    ...fs.readdirSync(path.join(LP, 'src/styles')).filter((f) => f.endsWith('.css')).map((f) => `src/styles/${f}`),
    ...fs.readdirSync(path.join(LP, 'src')).filter((f) => f.endsWith('.html')).map((f) => `src/${f}`),
    'index.html', 'developers.html',
    // the orbit illustrations (owner's second pass on the orbit): every drawn picture is checked too
    ...(fs.existsSync(path.join(LP, 'media/orbit')) ? fs.readdirSync(path.join(LP, 'media/orbit')).filter((f) => f.endsWith('.svg')).map((f) => `media/orbit/${f}`) : []),
  ];
  test('the orbit illustrations are covered by this check (ten drawn SVGs)', () => {
    assert.ok(files.filter((f) => f.startsWith('media/orbit/')).length >= 10);
  });
  for (const f of files) test(`${f}`, () => assert.deepEqual(blueIn(read(f)), []));
  test('the colour check itself catches the slice 1 accent and its family', () => {
    assert.deepEqual(blueIn('a{color:#4636d8;background:#4338CA;border-color:#5753C9} b{color:#6366F1;fill:#7C3AED;box-shadow:0 0 0 3px rgba(70, 54, 216, 0.28)}').length, 6);
    assert.deepEqual(blueIn('a{color:#2f5f7d;background:#e08547;color:#0c0e0e}'), []);
  });
  test('owner 2026-12-09: the old #2f5f7d steel accent is gone from the progress cards (white and charcoal only)', () => {
    assert.doesNotMatch(read('src/home-progress.html'), /#2f5f7d|#a8501a/i);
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
  test('home hero: no "Supervised demos" pill; headline unchanged', () => {
    const hero = strip(read('src/home-hero.html'));
    assert.doesNotMatch(hero, /Supervised demos|qbh-label/);
    assert.match(hero, /Review <span class="qbh-nowrap">AI-written<\/span> changes with evidence\./);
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
