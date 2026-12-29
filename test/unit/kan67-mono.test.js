/**
 * KAN-67 owner decision 2026-12-09: "make the whole site white and charcoal".
 *
 *   - every colour literal on the site is a neutral grey: |r-g|, |g-b|, |r-b| <= 6, for hex (3/4/6/8), rgb()/rgba(),
 *     hsl()/hsla() and named colours (orange, green, teal, ...), in every css/html/js/svg file under landing_page/src,
 *     the brand marks and favicon, build.js (theme-color and the /developers shell), the built pages and the pages that
 *     share main.css (privacy, research, engineering);
 *   - the only exceptions are listed in ALLOW below, each with the reason:
 *       the hero coil's one palette line (owner 2026-12-09 "the coil stays as is", recoloured 2026-12-26 to the Cadence
 *       landing colours, subtly),
 *       the logo strip, university names and third-party logos (owner: "keep the strip as it is, it is golden"),
 *       the orbit section, which branch kan67-orbit2 is redoing in neutral glass (home-inspect, evidence.js,
 *       evidence.css, media/orbit);
 *   - tokens: charcoal #141414 ink, near-black surfaces, neutral greys, white, a neutral off-white page (#f7f7f7);
 *     the mint/orange token names are gone from everything outside the orbit section;
 *   - status that relied on hue stays distinguishable without it (fill vs outline, line-through, weight, italic);
 *   - text contrast: WCAG AA 4.5:1 for body text on its surface.
 * Pure file checks: no network, no browser.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const LP = path.join(ROOT, 'landing_page');
const read = (f) => fs.readFileSync(path.join(LP, f), 'utf8');
const exists = (f) => fs.existsSync(path.join(LP, f));

/* ───────────────────────── colour parsing ───────────────────────── */
// CSS named colours that are not grey (black, white, gray/grey, silver, gainsboro, whitesmoke, transparent are fine)
const NAMED = {
  aliceblue: 'f0f8ff', antiquewhite: 'faebd7', aqua: '00ffff', aquamarine: '7fffd4', azure: 'f0ffff', beige: 'f5f5dc', bisque: 'ffe4c4',
  blanchedalmond: 'ffebcd', blue: '0000ff', blueviolet: '8a2be2', brown: 'a52a2a', burlywood: 'deb887', cadetblue: '5f9ea0', chartreuse: '7fff00',
  chocolate: 'd2691e', coral: 'ff7f50', cornflowerblue: '6495ed', cornsilk: 'fff8dc', crimson: 'dc143c', cyan: '00ffff', darkblue: '00008b',
  darkcyan: '008b8b', darkgoldenrod: 'b8860b', darkgreen: '006400', darkkhaki: 'bdb76b', darkmagenta: '8b008b', darkolivegreen: '556b2f',
  darkorange: 'ff8c00', darkorchid: '9932cc', darkred: '8b0000', darksalmon: 'e9967a', darkseagreen: '8fbc8f', darkslateblue: '483d8b',
  darkslategray: '2f4f4f', darkslategrey: '2f4f4f', darkturquoise: '00ced1', darkviolet: '9400d3', deeppink: 'ff1493', deepskyblue: '00bfff',
  dodgerblue: '1e90ff', firebrick: 'b22222', floralwhite: 'fffaf0', forestgreen: '228b22', fuchsia: 'ff00ff', ghostwhite: 'f8f8ff', gold: 'ffd700',
  goldenrod: 'daa520', green: '008000', greenyellow: 'adff2f', honeydew: 'f0fff0', hotpink: 'ff69b4', indianred: 'cd5c5c', indigo: '4b0082',
  ivory: 'fffff0', khaki: 'f0e68c', lavender: 'e6e6fa', lavenderblush: 'fff0f5', lawngreen: '7cfc00', lemonchiffon: 'fffacd', lightblue: 'add8e6',
  lightcoral: 'f08080', lightcyan: 'e0ffff', lightgoldenrodyellow: 'fafad2', lightgreen: '90ee90', lightpink: 'ffb6c1', lightsalmon: 'ffa07a',
  lightseagreen: '20b2aa', lightskyblue: '87cefa', lightslategray: '778899', lightslategrey: '778899', lightsteelblue: 'b0c4de', lightyellow: 'ffffe0',
  lime: '00ff00', limegreen: '32cd32', linen: 'faf0e6', magenta: 'ff00ff', maroon: '800000', mediumaquamarine: '66cdaa', mediumblue: '0000cd',
  mediumorchid: 'ba55d3', mediumpurple: '9370db', mediumseagreen: '3cb371', mediumslateblue: '7b68ee', mediumspringgreen: '00fa9a',
  mediumturquoise: '48d1cc', mediumvioletred: 'c71585', midnightblue: '191970', mintcream: 'f5fffa', mistyrose: 'ffe4e1', moccasin: 'ffe4b5',
  navajowhite: 'ffdead', navy: '000080', oldlace: 'fdf5e6', olive: '808000', olivedrab: '6b8e23', orange: 'ffa500', orangered: 'ff4500',
  orchid: 'da70d6', palegoldenrod: 'eee8aa', palegreen: '98fb98', paleturquoise: 'afeeee', palevioletred: 'db7093', papayawhip: 'ffefd5',
  peachpuff: 'ffdab9', peru: 'cd853f', pink: 'ffc0cb', plum: 'dda0dd', powderblue: 'b0e0e6', purple: '800080', rebeccapurple: '663399', red: 'ff0000',
  rosybrown: 'bc8f8f', royalblue: '4169e1', saddlebrown: '8b4513', salmon: 'fa8072', sandybrown: 'f4a460', seagreen: '2e8b57', seashell: 'fff5ee',
  sienna: 'a0522d', skyblue: '87ceeb', slateblue: '6a5acd', slategray: '708090', slategrey: '708090', snow: 'fffafa', springgreen: '00ff7f',
  steelblue: '4682b4', tan: 'd2b48c', teal: '008080', thistle: 'd8bfd8', tomato: 'ff6347', turquoise: '40e0d0', violet: 'ee82ee', wheat: 'f5deb3',
  yellow: 'ffff00', yellowgreen: '9acd32',
};
const NAMED_RE = new RegExp(`(?<![-\\w#.$])(${Object.keys(NAMED).sort((a, b) => b.length - a.length).join('|')})(?![-\\w])`, 'gi');
const COLOUR_PROPS = '(?:color|background(?:-color|-image)?|background|border(?:-[a-z]+)*|outline(?:-color)?|fill|stroke|stop-color|flood-color|lighting-color|box-shadow|text-shadow|text-decoration(?:-color)?|caret-color|accent-color|column-rule(?:-color)?|filter|mask(?:-image)?)';

const spread = ([r, g, b]) => Math.max(r, g, b) - Math.min(r, g, b);
const neutral = (rgb) => spread(rgb) <= 6;
const hexRgb = (h) => { if (h.length <= 4) h = h.slice(0, 3).split('').map((c) => c + c).join(''); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); };
function hslRgb(h, s, l) {
  s /= 100; l /= 100; const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)].map((v) => Math.round(v * 255));
}
const stripComments = (src, ext) => {
  let s = src;
  if (ext === '.html' || ext === '.svg') s = s.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '));
  // block comments in css and js (and in html <style>/<script>); keep line numbers
  s = s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  if (ext === '.js') s = s.replace(/(^|[^:'"`\\])\/\/[^\n]*/g, (m, p) => p + ' '.repeat(m.length - p.length));
  return s;
};

// Every colour literal in a source, with its line: [{ line, lit, rgb }]
function colourLiterals(src, ext) {
  const s = stripComments(src, ext), out = [];
  const lineOf = (i) => s.slice(0, i).split('\n').length;
  for (const m of s.matchAll(/(?<![\w&/(-])#([0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])/gi)) {
    // "PR #100" style references in prose are not colours
    if (/(?:PR|issue|pull)\s*$/i.test(s.slice(Math.max(0, m.index - 8), m.index))) continue;
    out.push({ line: lineOf(m.index), lit: m[0], rgb: hexRgb(m[1]) });
  }
  for (const m of s.matchAll(/rgba?\(\s*(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)/gi)) out.push({ line: lineOf(m.index), lit: m[0], rgb: [m[1], m[2], m[3]].map(Number) });
  for (const m of s.matchAll(/hsla?\(\s*(-?\d+(?:\.\d+)?)(?:deg)?[\s,]+(\d+(?:\.\d+)?)%[\s,]+(\d+(?:\.\d+)?)%/gi)) out.push({ line: lineOf(m.index), lit: m[0], rgb: hslRgb(((Number(m[1]) % 360) + 360) % 360, Number(m[2]), Number(m[3])) });
  // named colours, only where a colour can be: CSS declarations, style="" and SVG paint attributes, JS colour strings
  const named = (text, base) => { for (const n of text.matchAll(NAMED_RE)) out.push({ line: lineOf(base + n.index), lit: n[0], rgb: hexRgb(NAMED[n[0].toLowerCase()]) }); };
  for (const m of s.matchAll(new RegExp(`${COLOUR_PROPS}\\s*:\\s*([^;{}"<>]*)`, 'gi'))) named(m[1], m.index + m[0].length - m[1].length);
  for (const m of s.matchAll(new RegExp(`\\s${COLOUR_PROPS}\\s*=\\s*["']([^"']*)["']`, 'gi'))) named(m[1], m.index + m[0].length - m[1].length - 1);
  if (ext === '.js') for (const m of s.matchAll(/['"`]([a-z]+)['"`]/gi)) if (NAMED[m[1].toLowerCase()]) named(m[1], m.index + 1);
  return out;
}

/* ───────────────────────── what is scanned, what is allowed ───────────────────────── */
const walk = (dir) => fs.readdirSync(path.join(LP, dir), { withFileTypes: true }).flatMap((d) => d.isDirectory() ? walk(`${dir}/${d.name}`) : [`${dir}/${d.name}`]);
const SCANNED = [
  ...walk('src').filter((f) => /\.(css|html|js|svg)$/.test(f)),
  ...walk('brand').filter((f) => f.endsWith('.svg')), 'favicon.svg',
  ...walk('media').filter((f) => f.endsWith('.svg')),
  'build.js', 'index.html', 'developers.html',
  // they load src/styles/main.css, so they follow the same palette
  'privacy.html', 'research.html', 'engineering.html',
];

// Each exception names its file (or folder), optionally its exact lines, and why.
const ALLOW = [
  { file: 'src/scripts/interactions.js', lines: [/^\s*const MINT = \[178, 238, 218\], SKY = \[84, 184, 236\]/],
    why: 'owner 2026-12-26: Cadence landing colours, subtle (the hero coil canvas palette, one line)' },
  // owner 2026-12-26: the walkthrough carries the Cadence login's card art, kept quiet (tiles and the four tone tokens only)
  { file: 'src/home-cadence.html', lines: [/<svg class="qbh-flow-tile" /], why: 'owner 2026-12-26: Cadence login card tiles in the walkthrough' },
  { file: 'src/home-cadence-blueprint.html', lines: [/<svg class="cbp-tile" /], why: 'owner 2026-12-26: card tiles on the story captions' },
  { file: 'src/home-hero.html', lines: [/<div class="qbh-coil-hints" /], why: 'owner 2026-12-26: the card tiles revolving around the coil' },
  { file: 'index.html', lines: [/<svg class="qbh-flow-tile" /, /<svg class="cbp-tile" /, /<div class="qbh-coil-hints" /], why: 'owner 2026-12-26: the same tiles in the built homepage' },
  { file: 'src/styles/home-v3.css', lines: [/^\.qbh-flow \{ --qbh-c-lime: #D5F63D; --qbh-c-lavender: #B5A0FF; --qbh-c-mint: #88E4CF; --qbh-c-peach: #FFC5B2; \}$/], why: 'owner 2026-12-26: the four Cadence tone tokens, walkthrough only' },
  // KAN-164 owner revision 11496: the orbit's planets use the Cadence "Call the play" palette (deep green ink, warm ivory,
  // electric lime, lavender, mint and a darker mint for contrast on ivory); the six values are tokens on one line, the art
  // takes them through classes, and every other colour in evidence.css stays neutral
  { file: 'src/styles/evidence.css', lines: [/^\.qbi \{ --qbi-lav: #B5A0FF; --qbi-mint: #88E4CF; --qbi-lime: #D5F63D; --qbi-ink: #13201F; --qbi-ivory: #F0F3E8; --qbi-mint-dk: #1F6B5E; \}$/], why: 'owner 11496: the Cadence planet palette in the evidence orbit' },
  // KAN-164 owner revision 11496: the 29 Dec product update uses the Cadence login palette (deep green ink, warm ivory and its
  // tints, lime, mint) as tokens on one line; every other colour in results.css stays neutral
  { file: 'src/styles/results.css', lines: [/^\.qbp \{ --qbp-ink: #10201c; --qbp-ivory: #f0f3e8; /], why: 'owner 11496: Cadence palette tokens for the dated product update' },
  { file: 'src/home-logos.html', why: 'owner 2026-12-09: "keep the strip as it is, it is golden" (university strip and third-party logos)' },
  { dir: 'media/logos/', why: 'third-party brand logos keep their own colours' },
  { file: 'src/styles/home.css', lines: [/^\.qbh-marquee-btn:hover \{ color: var\(--text\); border-color: #b9b9b1; \}$/], why: 'the logo strip\'s pause button, part of the strip kept as it is' },
  // KAN-164 supersedes "monochrome" for the AI-review story, the pipeline section and the hero's C3 finding preview only:
  // blue = correspondence, amber = a gap, mint = the changed line (always with text and shape). Only those three hue
  // families pass, and only in these files; every other colour in them must still be neutral.
  { file: 'src/styles/cadence-blueprint.css', hues: 'kan164', why: 'KAN-164: blue/amber/mint in the AI review story' },
  { file: 'src/styles/cadence-pipeline.css', hues: 'kan164', why: 'KAN-164: blue/amber/mint in the pipeline artifacts and comparison' },
  // KAN-164 11488 supersedes the hero's C3 finding preview with the coil's play: mint checks, the amber missing endpoint
  { file: 'src/styles/home-v3.css', lines: [/^\s*\.qbh-play-(end|tick|miss|burst|fizz)/], hues: 'kan164', why: 'KAN-164 11488: the play on the coil (mint checks and their bursts, amber missing endpoint and its fizzle)' },
];
// KAN-164 hue families (HSL hue, degrees): blue ~224 (#8ab4ff, #2f5bff), amber ~36 (#f2b45a), mint ~163 (#88e4cf)
const KAN164_HUES = [[214, 234], [28, 44], [153, 172]];
const hueOf = ([r, g, b]) => {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (!d) return null;
  let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60; return h < 0 ? h + 360 : h;
};
const kan164Hue = (rgb) => { const h = hueOf(rgb); return h != null && KAN164_HUES.some(([a, b]) => h >= a && h <= b); };
// In the built homepage the strip and the orbit section are cut out by their SECTION markers before the scan
const BUILT_CUT = ['home-logos']; // the orbit section is neutral now (glass objects, owner 2026-12-09)
const cutSections = (html) => BUILT_CUT.reduce((h, s) => {
  const re = new RegExp(`(<!-- SECTION: ${s.toUpperCase()} → edit: src/${s}\\.html -->)[\\s\\S]*?(?=\\n\\s*<!-- =+ -->\\n\\s*<!-- SECTION: )`);
  return h.replace(re, (m) => m.replace(/[^\n]/g, ' '));
}, html);

function allowed(file, srcLine, rgb) {
  return ALLOW.some((a) => {
    if (a.dir && file.startsWith(a.dir)) return true;
    if (a.file !== file) return false;
    if (a.lines && !a.lines.some((re) => re.test(srcLine))) return false;
    if (a.hues) return !!rgb && kan164Hue(rgb);   // KAN-164: only the three hue families, never "the whole file"
    return true;
  });
}

function offenders(file) {
  let src = read(file);
  if (file === 'index.html' || file === 'developers.html') src = cutSections(src);
  const lines = src.split('\n'), ext = path.extname(file);
  return colourLiterals(src, ext).filter((c) => !neutral(c.rgb) && !allowed(file, lines[c.line - 1] || '', c.rgb))
    .map((c) => `${file}:${c.line} ${c.lit}  ${(lines[c.line - 1] || '').trim().slice(0, 110)}`);
}

describe('the colour scan itself', () => {
  test('catches hex, rgb(a), hsl(a) and named colours that are not grey', () => {
    const bad = (s, ext = '.css') => colourLiterals(s, ext).filter((c) => !neutral(c.rgb)).map((c) => c.lit);
    assert.deepEqual(bad('a{color:#E08A4C;background:#6fbf9f;border-color:#f5f5f2}'), ['#E08A4C', '#6fbf9f']);
    assert.deepEqual(bad('a{color:#0c0e0e;fill:#F4F1EA}'), ['#F4F1EA']);
    assert.deepEqual(bad('a{box-shadow:0 0 4px rgba(111,191,159,0.4), 0 0 0 1px rgba(224, 138, 76, .2)}').length, 2);
    assert.deepEqual(bad('a{color:hsl(30, 60%, 50%);background:hsla(150deg 40% 60% / .5)}').length, 2);
    assert.deepEqual(bad('a{color:orange;border:1px solid teal} b{background:linear-gradient(green, white)}'), ['orange', 'teal', 'green']);
    assert.deepEqual(bad('<circle fill="teal" stroke="#2f5f7d"/>', '.svg'), ['#2f5f7d', 'teal']);
    assert.deepEqual(bad("el.style.stroke = '#1f6146'; ctx.fillStyle = 'orange';", '.js'), ['#1f6146', 'orange']);
    assert.deepEqual(bad('a{color:#AABBCCDD}'), ['#AABBCCDD']);
  });
  test('passes greys, white, black, tokens and things that only look like colours', () => {
    const bad = (s, ext = '.css') => colourLiterals(s, ext).filter((c) => !neutral(c.rgb)).map((c) => c.lit);
    assert.deepEqual(bad('a{color:#141414;background:#fff;border-color:rgba(255,255,255,.5);fill:hsl(0, 0%, 50%);outline-color:white;stroke:transparent;color:var(--orange)}'), []);
    assert.deepEqual(bad('<p>See PR #100 and #36.&#10;<a href="#beta">Beta</a> an orange cat</p>', '.html'), []);
    assert.deepEqual(bad('/* was #E08A4C, orange */ a{color:#0b0b0b}'), []);
    assert.deepEqual(bad('// was #6fbf9f\nconst x = 1;', '.js'), []);
  });
  test('the scan covers src, brand, media, build.js, the built pages and the pages that share main.css', () => {
    for (const f of ['src/styles/main.css', 'src/styles/home.css', 'src/styles/results.css', 'src/styles/signup.css', 'src/styles/footer.css',
      'src/styles/blueprint.css', 'src/home-result.html', 'src/home-progress.html', 'src/orbit.svg.html', 'src/scripts/interactions.js',
      'brand/mark-charcoal.svg', 'favicon.svg', 'build.js', 'index.html', 'developers.html', 'research.html']) assert.ok(SCANNED.includes(f), f);
  });
});

describe('owner 2026-12-09: white and charcoal everywhere', () => {
  for (const f of SCANNED.filter(exists)) {
    test(`${f}: every colour is neutral (|r-g|,|g-b|,|r-b| <= 6) outside the allowlist`, () => {
      assert.deepEqual(offenders(f), []);
    });
  }

  test('KAN-164: the story/pipeline allowance admits only the blue, amber and mint families', () => {
    for (const ok of [[138, 180, 255], [47, 91, 255], [242, 180, 90], [136, 228, 207], [15, 106, 79]]) assert.ok(allowed('src/styles/cadence-blueprint.css', '', ok), `allowed ${ok}`);
    for (const no of [[181, 160, 255], [255, 0, 0], [213, 246, 61], [255, 105, 180]]) assert.ok(!allowed('src/styles/cadence-blueprint.css', '', no), `rejected ${no}`);
    assert.ok(!allowed('src/styles/home.css', '', [242, 180, 90]), 'not outside the KAN-164 files');
    assert.ok(!allowed('src/styles/home-v3.css', '.qbh-hero { color: #f2b45a; }', [242, 180, 90]), 'home-v3: only the play rules');
    assert.ok(!allowed('src/styles/home-v3.css', '.qbh-play-r { stroke: #f2b45a; }', [242, 180, 90]), 'home-v3: the routes stay neutral');
  });
  test('the allowlist is exact: the coil lines it names still exist and carry the owner note', () => {
    const js = read('src/scripts/interactions.js');
    assert.match(js, /owner 2026-12-26: Cadence landing colours, subtle/);
    const coil = ALLOW.find((a) => a.file === 'src/scripts/interactions.js');
    for (const re of coil.lines) assert.ok(js.split('\n').some((l) => re.test(l)), `coil line ${re} not found`);
    // the coil's palette is the owner's 2026-12-26 one (blue body kept; Cadence mint and lavender; lime moved to the tiles)
    assert.match(js, /const MINT = \[178, 238, 218\], SKY = \[84, 184, 236\], BLUE = \[64, 72, 255\], VIOLET = \[96, 60, 236\], DEEP = \[40, 12, 150\], LAV = \[181, 160, 255\];/);
  });

  test('the built homepage cuts exactly the strip, nothing else (the orbit is scanned too)', () => {
    const html = read('index.html');
    for (const s of BUILT_CUT) assert.match(html, new RegExp(`<!-- SECTION: ${s.toUpperCase()} → edit: src/${s}\\.html -->`));
    const cut = cutSections(html);
    for (const s of ['HOME-HERO', 'HOME-BLUEPRINT', 'HOME-INSPECT', 'HOME-RESULT', 'HOME-PROGRESS', 'BETA-CTA', 'FOOTER']) assert.match(cut, new RegExp(`SECTION: ${s} `));
    assert.doesNotMatch(cut, /qbh-logo-list/);
    assert.match(cut, /qbi-planet/);   // KAN-164 11496: the orbit and its planets are scanned too
  });
});

/* ───────────────────────── tokens ───────────────────────── */
const tokens = (css, sel) => {
  const body = (css.match(new RegExp(`(?:^|\\n)${sel.replace(/[.()]/g, '\\$&')}\\s*\\{([\\s\\S]*?)\\n?\\}`)) || [])[1] || '';
  return Object.fromEntries([...body.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim().toLowerCase()]));
};
const HOME = tokens(read('src/styles/home.css'), '.qbh');
const DEV = tokens(read('src/styles/main.css'), ':root');

describe('tokens: charcoal, near-black surfaces, neutral greys, white, a neutral off-white page', () => {
  test('homepage: charcoal text, near-black stage, neutral off-white page and white cards', () => {
    assert.equal(HOME['--text'], '#141414');
    assert.ok(['#0b0b0b', '#141414'].includes(HOME['--ink']), HOME['--ink']);
    assert.ok(['#f7f7f7', '#fafafa'].includes(HOME['--paper']), HOME['--paper']);
    assert.equal(HOME['--card'], '#ffffff');
    assert.match(read('src/styles/home.css'), /body:has\(> \.qbh\) \{ background: (#f7f7f7|#fafafa); \}/);
  });
  test('homepage: the accent tokens are charcoal on light and white on dark, no mint or orange', () => {
    assert.equal(HOME['--accent-text'], '#141414');
    assert.equal(HOME['--hi'], '#ffffff');
    for (const k of ['--orange-text', '--mint-text', '--mint-deep']) assert.ok(!(k in HOME), `${k} is gone`);
  });
  test('developers: charcoal and white tokens, no mint or orange names', () => {
    assert.equal(DEV['--qbx-bg'], '#0b0b0b');
    assert.equal(DEV['--qbx-surface'], '#141414');
    assert.equal(DEV['--qbx-surface-2'], '#1c1c1c');
    assert.equal(DEV['--qbx-hi'], '#ffffff');
    assert.ok(!('--qbx-mint' in DEV) && !('--qbx-orange' in DEV));
  });
  test('build.js: theme-color and the /developers shell are neutral', () => {
    const b = read('build.js');
    assert.match(b, /themeColor: '(#f7f7f7|#fafafa)'/i);
    assert.match(b, /themeColor: '#0B0B0B'/i);
    assert.match(b, /shell: `style="width: 100%; background: #0B0B0B; color: #F5F5F5;/i);
  });
  test('no mint or orange token is read anywhere (the orbit included)', () => {
    const files = SCANNED.filter((f) => /\.(css|html|js)$/.test(f) && exists(f) && !allowed(f, '') && !['index.html', 'developers.html'].includes(f));
    const hits = files.flatMap((f) => [...stripComments(read(f), path.extname(f)).matchAll(/var\(--(orange|orange-text|mint|mint-text|mint-deep|qbx-mint|qbx-orange)\)/g)].map((m) => `${f}: ${m[0]}`));
    assert.deepEqual(hits, []);
  });
  test('the copper pointer glow is a neutral white glow now', () => {
    const css = read('src/styles/home.css');
    for (const sel of ['.qbh-glow-light', '.qbh-glow-dark']) {
      const rule = (css.match(new RegExp(`\\${sel} \\{[^}]*\\}`)) || [''])[0];
      assert.match(rule, /radial-gradient\(circle closest-side, rgba\(255, 255, 255,/, sel);
    }
    assert.match(read('src/styles/main.css'), /\.qb-glow \{ background: radial-gradient\([^)]*rgba\(255,255,255,/);
  });
});

/* ───────────────────────── status without hue ───────────────────────── */
describe('status stays readable without hue', () => {
  // KAN-164 11496 retired the homepage progress cards; the archived log on research.html says its status in words
  test('archived progress log: each status is written out, never a colour alone', () => {
    const r = read('research.html');
    const log = (r.match(/<div id="homepage-progress">[\s\S]*?<\/section>/) || [''])[0];
    assert.ok((log.match(/Merged, accepted after review/g) || []).length >= 2);
    assert.match(log, /Merged; beta qualification still in progress/);
  });
  test('diffs: removed lines are struck through, added lines are bold (no red/green)', () => {
    const main = read('src/styles/main.css'), home = read('src/styles/home.css');
    assert.match(main, /\.qb-diff-del \{[^}]*text-decoration: line-through/);
    assert.match(main, /\.qb-diff-add \{[^}]*font-weight: 600/);
    assert.match(main, /\.qbx-diff \.qbx-del \{[^}]*text-decoration: line-through/);
    assert.match(main, /\.qbx-diff \.qbx-add \{[^}]*font-weight: 600/);
    assert.match(home, /\.qbh-del \{[^}]*text-decoration: line-through/);
    assert.match(home, /\.qbh-add \{[^}]*font-weight: 600/);
  });
  // KAN-164 11494 supersedes the results tiles: states in the results diagram differ by shape, dash and style, not hue
  // KAN-164 11496: the product update tells its two states apart by shape and text, not hue alone
  test('product update: the missing 13th unit is a dashed outline, the filled one solid; the open field a dashed slot; counts in text', () => {
    const r = read('src/styles/results.css'), h = read('src/home-result.html');
    assert.match(r, /\.qbp-u-miss \{ fill: none;[^}]*stroke-dasharray/);
    assert.match(r, /\.qbp-u-lime \{ fill: var\(--qbp-lime\); \}/);
    assert.match(r, /\.qbp-slot \{[^}]*border: 1\.5px dashed/);
    assert.match(h, /<strong>12 returned<\/strong>/);
    assert.match(h, /<strong>13 returned<\/strong>/);
  });
  test('developers progress tags differ by weight and shade, and each has its own label', () => {
    const m = read('src/styles/main.css').match(/\.qbx-tag-now \{ ([^}]*) \} \.qbx-tag-fix \{ ([^}]*) \} \.qbx-tag-eval \{ ([^}]*) \}/);
    assert.ok(m);
    const cols = [m[1], m[2], m[3]].map((b) => (b.match(/color: (#[0-9A-F]{6})/i) || [])[1].toLowerCase());
    assert.equal(new Set(cols).size, 3);
    assert.match(m[1], /font-weight: 600/);
  });
});

/* ───────────────────────── contrast ───────────────────────── */
const lum = (hex) => hexRgb(hex.replace('#', '')).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

describe('contrast: WCAG AA for body text (4.5:1)', () => {
  const pairs = [
    ['home text on page', HOME['--text'], HOME['--paper']],
    ['home secondary text on page', HOME['--text-2'], HOME['--paper']],
    ['home muted text on page', HOME['--muted'], HOME['--paper']],
    ['home muted text on paper-2', HOME['--muted'], HOME['--paper-2']],
    ['home links on page', HOME['--accent-text'], HOME['--paper']],
    ['home text on the dark stage', HOME['--on-ink'], HOME['--ink']],
    ['home muted text on the dark stage', HOME['--on-ink-muted'], HOME['--ink']],
    ['home muted text on dark tiles', HOME['--on-ink-muted'], HOME['--ink-2']],
    ['developers body text', DEV['--qbx-body'], DEV['--qbx-bg']],
    ['developers muted text', DEV['--qbx-muted'], DEV['--qbx-bg']],
    ['developers muted text on a surface', DEV['--qbx-muted'], DEV['--qbx-surface-2']],
    ['developers primary button', '#0b0b0b', DEV['--qbx-accent']],
    ['developers removed diff line', '#a3a3a3', '#0b0b0b'],
  ];
  for (const [name, fg, bg] of pairs) {
    test(`${name}: ${fg} on ${bg} >= 4.5:1`, () => {
      assert.ok(fg && bg, `${name}: token missing`);
      assert.ok(ratio(fg, bg) >= 4.5, `${name}: ${ratio(fg, bg).toFixed(2)}:1`);
    });
  }
  test('footer muted text on the footer background >= 4.5:1', () => {
    const f = read('src/styles/footer.css');
    const bg = (f.match(/--f-bg: (#[0-9a-f]{6})/i) || [])[1], mu = (f.match(/--f-muted: (#[0-9a-f]{6})/i) || [])[1], fo = (f.match(/--f-focus: (#[0-9a-f]{6})/i) || [])[1];
    assert.ok(ratio(mu, bg) >= 4.5, `${mu} on ${bg}`);
    assert.ok(ratio(fo, bg) >= 3, `focus ring ${fo} on ${bg}`);
  });
});
