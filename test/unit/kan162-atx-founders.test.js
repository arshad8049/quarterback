/**
 * KAN-162 (Option A, hero only): the homepage hero names the atx/founders community startup directory listing.
 * Pure file checks: no network, no browser.
 *   - The small "New" badge is replaced by a quiet text link. KAN-164 owner direction 11488 moves it into a quiet credit
 *     immediately below the hero (on the white surround) and retires the hover card.
 *   - Visible text "Featured in the atx/founders startup directory ↗"; exact lowercase "atx/founders"; the arrow is decorative.
 *   - href is exactly the listing URL; opens in a new tab with rel="noopener noreferrer" (stated to assistive tech too).
 *   - Directory listing only: no award, backing, partnership, usage, endorsement or independent-testing claim; no image,
 *     borrowed logo, modal or remote asset; developers.html unchanged (pinned in kan154-home-v3.test.js).
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const LP = path.join(__dirname, '..', '..', 'landing_page');
const read = (f) => fs.readFileSync(path.join(LP, f), 'utf8');
const noComments = (s) => s.replace(/<!--[\s\S]*?-->/g, '');
const text = (s) => noComments(s).replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
// What a sighted visitor reads at rest: drops screen-reader-only spans and the hover/focus card (hidden until then)
const dropCard = (s) => s.replace(/<span class="qbh-atx-card"[\s\S]*?<\/span><\/span><\/span>/g, '');
const visible = (s) => text(dropCard(s).replace(/<span class="qbh-sr">[\s\S]*?<\/span>/g, ''));

const URL = 'https://www.atxfc.org/startups/quarterback';
const CAD = 'https://cadence.quarterbackdev.com/login';
const CLAIMS = /\b(award(s|ed)?|winner|won|backed|backing|invest(or|ors|ed|ment)|partner(s|ship|ed)?|endorse(d|s|ment)?|trusted by|used by|customers?|independently|tested by|certified|verified by|accelerator|selected)\b/i;

describe('KAN-162 Option A: atx/founders link (KAN-164 11488: a quiet credit under the hero)', () => {
  const hero = read('src/home-hero.html');
  const kicker = (hero.match(/<p class="qbh-credit">[\s\S]*?<\/p>/) || [''])[0];

  test('the "New" badge is gone; owner 2026-12-29: the credit is the first line of the hero copy and carries only the link', () => {
    assert.doesNotMatch(noComments(hero), /qbh-new|>New</);
    assert.ok(kicker, 'a credit paragraph');
    const h = noComments(hero);
    assert.ok(h.indexOf('<p class="qbh-credit">') > h.indexOf('<div class="qbh-hero-copy">'), 'inside the hero copy');
    assert.ok(h.indexOf('<p class="qbh-credit">') < h.indexOf('<p class="qbh-kicker">'), 'above the eyebrow');
    assert.equal(visible(kicker), 'Featured in the atx/founders startup directory ↗');
    assert.doesNotMatch(h.match(/<p class="qbh-kicker">[\s\S]*?<\/p>/)[0], /atx/, 'not merged into the eyebrow');
  });

  test('the link: exact listing URL, new tab with noopener noreferrer, decorative arrow, new-tab note for screen readers', () => {
    const links = [...kicker.matchAll(/<a ([^>]*)>([\s\S]*?)<\/a>/g)];
    assert.equal(links.length, 1);
    const [, attrs, body] = links[0];
    assert.match(attrs, /^class="qbh-atx" /);
    assert.equal(attrs.match(/href="([^"]*)"/)[1], URL);
    assert.match(attrs, /target="_blank"/);
    assert.match(attrs, /rel="noopener noreferrer"/);
    assert.doesNotMatch(attrs, /aria-label=|onclick|data-modal|role=/, 'accessible name starts with the visible text; no modal');
    // KAN-164 11488 retires the hover/focus card with the move to a quiet credit: no description, no tooltip
    assert.doesNotMatch(attrs, /aria-describedby/);
    assert.match(body, /<span class="qbh-atx-name">atx\/founders<\/span>/);
    assert.match(body, /<span class="qbh-atx-arrow" aria-hidden="true">↗<\/span>/);
    assert.match(body, /<span class="qbh-sr">\(opens in a new tab\)<\/span>/);
    assert.doesNotMatch(body, /<img|<svg|<picture/, 'no borrowed logo or screenshot');
  });

  test('exact lowercase "atx/founders"; listing wording only, no claims', () => {
    const t = text(hero);
    assert.doesNotMatch(t.replace(/atx\/founders/g, ''), /atx|founders/i, 'no other spelling (ATX Founders, Atx/Founders, ...)');
    assert.doesNotMatch(t, CLAIMS);
  });

  test('CSS: a quiet light-grey text link on the dark stage, no pill or glow, a 44px hit area, visible focus', () => {
    const css = read('src/styles/home-v3.css');
    const rule = (sel) => (css.match(new RegExp(`(?:^|\\n)${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{[^}]*\\}`)) || [''])[0];
    const link = rule('.qbh main .qbh-credit a.qbh-atx');
    assert.ok(link, 'link rule');
    assert.match(link, /padding: 12px 0; margin: -12px 0;/, '13px text + 2 x 12px padding is a 44px+ target without moving the layout');
    assert.match(link, /text-decoration: none/);
    assert.doesNotMatch(link, /background|border-radius: 999|box-shadow|animation|border:/);
    assert.match(rule('.qbh .qbh-credit'), /font-size: 13px/);
    assert.match(rule('.qbh-credit .qbh-atx-name'), /text-decoration: underline/);
    assert.match(rule('.qbh main .qbh-credit a.qbh-atx:focus-visible'), /outline: 2px solid/);
  });

  test('built homepage: one listing link with the exact href, no remote asset, developers.html has none', () => {
    const idx = noComments(read('index.html'));
    const hrefs = [...idx.matchAll(/href="(https:\/\/www\.atxfc\.org[^"]*)"/g)].map((m) => m[1]);
    assert.deepEqual(hrefs, [URL]);
    assert.doesNotMatch(idx, /(src|srcset|poster|data)="https?:\/\/(?!quarterbackdev\.com)/, 'no remote asset');
    assert.doesNotMatch(idx, /<link [^>]*href="https?:\/\/[^"]*atxfc/, 'no prefetch/preconnect to the listing');
    assert.doesNotMatch(read('developers.html'), /atxfc|atx\/founders/);
  });
});

describe('KAN-164 11488 retires the KAN-162 hover card', () => {
  test('no card markup, no card script, nothing in the built page', () => {
    assert.doesNotMatch(read('src/home-hero.html'), /qbh-atx-card|qbh-atx-wrap|role="tooltip"/);
    assert.ok(!fs.existsSync(path.join(LP, 'src/scripts/atx-card.js')));
    assert.doesNotMatch(read('build.js'), /atx-card\.js/);
    assert.doesNotMatch(read('index.html'), /atx-card/);
  });
});
