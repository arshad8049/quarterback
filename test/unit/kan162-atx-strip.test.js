/**
 * KAN-162 (Option B, preview branch): Option A plus a low editorial strip between the hero and the Cadence story.
 * Pure file checks: no network, no browser.
 *   - One story: "Austin, TX · Community" after a short hairline, "Quarterback in the atx/founders directory", "View listing ↗".
 *   - Warm paper, charcoal type, one thin orange underline; 80-104px high on desktop; wraps naturally on phones.
 *   - Motion: only the rule and source text slide 20-28px over 350-450ms, once (IntersectionObserver), from a class that
 *     JavaScript adds; reduced motion, qb-motion-off or no JavaScript give the complete static row. No ticker, clones,
 *     wheel capture, pinning or extra scroll height. No logo, image or remote asset; nothing loads before the click.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const LP = path.join(__dirname, '..', '..', 'landing_page');
const read = (f) => fs.readFileSync(path.join(LP, f), 'utf8');
const noComments = (s) => s.replace(/<!--[\s\S]*?-->/g, '');
const text = (s) => noComments(s).replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const visible = (s) => text(s.replace(/<span class="qbh-sr">[\s\S]*?<\/span>/g, ''));
const URL = 'https://www.atxfc.org/startups/quarterback';
const CLAIMS = /\b(award(s|ed)?|winner|won|backed|backing|invest(or|ors|ed|ment)|partner(s|ship|ed)?|endorse(d|s|ment)?|trusted by|used by|customers?|independently|tested by|certified|verified by|accelerator|selected)\b/i;

describe('KAN-162 Option B: atx/founders editorial strip', () => {
  const S = read('src/home-atx-strip.html');
  const CSS = read('src/styles/atx-strip.css');
  const JS = read('src/scripts/atx-strip.js');
  const B = read('build.js');

  test('build.js: the strip sits between the hero and the Cadence story; its stylesheet and script are homepage-only', () => {
    const home = B.match(/file: 'index\.html'[\s\S]*?file: 'developers\.html'/)[0];
    assert.match(home, /sections: \['home-nav', 'home-hero', 'home-atx-strip', 'home-cadence-blueprint',/);
    assert.match(home, /'src\/styles\/atx-strip\.css'/);
    assert.match(home, /'src\/scripts\/atx-strip\.js'/);
    const dev = B.match(/file: 'developers\.html'[\s\S]*?\n  \},/)[0];
    assert.doesNotMatch(dev, /atx/);
  });

  test('one story, exact copy, exact link; decorative arrow and hairline; no logo or image', () => {
    assert.match(S, /^<!--[\s\S]*?-->\n<aside class="qbh-atx-strip" data-qbh-atx-strip aria-label="Community directory listing">/);
    assert.equal(visible(S), 'Austin, TX · Community Quarterback in the atx/founders directory View listing ↗');
    assert.match(S, /<p class="qbh-atx-strip-src"><span class="qbh-atx-strip-rule" aria-hidden="true"><\/span>Austin, TX · Community<\/p>/);
    assert.match(S, /<p class="qbh-atx-strip-title">Quarterback in the atx\/founders directory<\/p>/);
    const links = [...S.matchAll(/<a ([^>]*)>([\s\S]*?)<\/a>/g)];
    assert.equal(links.length, 1);
    assert.equal(links[0][1].match(/href="([^"]*)"/)[1], URL);
    assert.match(links[0][1], /target="_blank" rel="noopener noreferrer"/);
    assert.match(links[0][2], /<span aria-hidden="true">↗<\/span>/);
    assert.match(links[0][2], /<span class="qbh-sr">\(opens in a new tab\)<\/span>/);
    assert.doesNotMatch(noComments(S), /<img|<svg|<picture|<video|<iframe|src=|is-armed|is-in/, 'no media; static markup (no motion class without JS)');
    assert.doesNotMatch(text(S), CLAIMS);
    assert.doesNotMatch(text(S).replace(/atx\/founders/g, ''), /atx|founders/i);
  });

  test('CSS: warm paper, charcoal, one thin orange underline, 80-104px on desktop, wraps on phones, never overflows', () => {
    const base = (CSS.match(/(?:^|\n)\.qbh-atx-strip \{ display[^}]*\}/) || [''])[0];
    assert.match(base, /background: var\(--atx-paper\)/);
    assert.match(base, /color: var\(--atx-ink\)/);
    assert.match(base, /overflow: hidden/);
    const h = +(base.match(/min-height: (\d+)px/) || [])[1];
    assert.ok(h >= 80 && h <= 104, `min-height ${h}`);
    assert.match(CSS, /^\.qbh-atx-strip \{ --atx-paper: #[0-9A-Fa-f]{6}; --atx-ink: #[0-9A-Fa-f]{6}; --atx-orange: #[0-9A-Fa-f]{6}; \}$/m);
    assert.equal((CSS.match(/var\(--atx-orange\)/g) || []).length, 1, 'one orange underline');
    assert.match(CSS, /text-decoration-color: var\(--atx-orange\)/);
    assert.match(CSS, /@media \(max-width: 767px\) \{[^@]*flex-wrap: wrap/);
    assert.doesNotMatch(CSS, /@keyframes|animation|position: sticky|position: fixed|height: \d+vh|svh/);
  });

  test('motion: only the rule and source text slide 20-28px over 350-450ms, from a JS-added class, off when motion is off', () => {
    const armed = (CSS.match(/\.qbh-atx-strip\.is-armed \.qbh-atx-strip-src \{ transform: translateX\((-?\d+)px\); \}/) || []);
    assert.ok(armed[1] && Math.abs(+armed[1]) >= 20 && Math.abs(+armed[1]) <= 28, 'slide distance');
    const ms = +(CSS.match(/\.qbh-atx-strip\.is-armed\.is-in \.qbh-atx-strip-src \{ transform: none; transition: transform (\d+)ms/) || [])[1];
    assert.ok(ms >= 350 && ms <= 450, `duration ${ms}`);
    assert.equal((CSS.match(/transform: translateX/g) || []).length, 1, 'nothing else moves');
    assert.match(CSS, /@media \(prefers-reduced-motion: reduce\) \{ \.qbh-atx-strip \.qbh-atx-strip-src \{ transform: none !important; transition: none !important; \} \}/);
    assert.match(CSS, /\.qb-motion-off \.qbh-atx-strip \.qbh-atx-strip-src \{ transform: none !important; transition: none !important; \}/);
  });

  test('script: IntersectionObserver once, respects reduced motion and qb-motion-off, no ticker, clones, wheel or scroll capture', () => {
    assert.match(JS, /new IntersectionObserver/);
    assert.match(JS, /io\.disconnect\(\)/);
    assert.match(JS, /prefers-reduced-motion: reduce/);
    assert.match(JS, /qb-motion-off/);
    assert.match(JS, /classList\.add\('is-armed'\)/);
    assert.doesNotMatch(JS, /setInterval|cloneNode|addEventListener\('(wheel|scroll|touchmove)'|preventDefault|fetch\(|XMLHttpRequest|scrollTo/);
  });

  test('built homepage: the strip follows the hero, both links use the exact URL, no remote asset; developers.html clean', () => {
    const idx = noComments(read('index.html'));
    assert.ok(idx.indexOf('data-qbh-hero') < idx.indexOf('data-qbh-atx-strip') && idx.indexOf('data-qbh-atx-strip') < idx.indexOf('data-cadence-story'));
    assert.deepEqual([...idx.matchAll(/href="(https:\/\/www\.atxfc\.org[^"]*)"/g)].map((m) => m[1]), [URL, URL]);
    assert.doesNotMatch(idx, /(src|srcset|poster|data)="https?:\/\/(?!quarterbackdev\.com)/);
    assert.doesNotMatch(read('developers.html'), /atxfc|atx\/founders/);
  });
});
