/**
 * KAN-162 (Option A, hero only): the homepage hero names the atx/founders community startup directory listing.
 * Pure file checks: no network, no browser.
 *   - The small "New" badge is replaced by a quiet text link beside the "Quarterback Cadence" kicker, above the H1.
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
// What a sighted visitor reads: drops screen-reader-only spans
const visible = (s) => text(s.replace(/<span class="qbh-sr">[\s\S]*?<\/span>/g, ''));

const URL = 'https://www.atxfc.org/startups/quarterback';
const CAD = 'https://cadence.quarterbackdev.com/login';
const CLAIMS = /\b(award(s|ed)?|winner|won|backed|backing|invest(or|ors|ed|ment)|partner(s|ship|ed)?|endorse(d|s|ment)?|trusted by|used by|customers?|independently|tested by|certified|verified by|accelerator|selected)\b/i;

describe('KAN-162 Option A: atx/founders link in the hero', () => {
  const hero = read('src/home-hero.html');
  const kicker = (hero.match(/<p class="qbh-kicker">[\s\S]*?<\/p>/) || [''])[0];

  test('the "New" badge is gone; the kicker keeps "Quarterback Cadence" and adds the directory link', () => {
    assert.doesNotMatch(noComments(hero), /qbh-new|>New</);
    assert.match(kicker, /<span class="qbh-kicker-name">Quarterback Cadence<\/span>/);
    assert.match(kicker, /<span class="qbh-kicker-sep" aria-hidden="true">\/<\/span>/);
    assert.equal(visible(kicker), 'Quarterback Cadence / Featured in the atx/founders startup directory ↗');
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
    assert.match(body, /<span class="qbh-atx-name">atx\/founders<\/span>/);
    assert.match(body, /<span class="qbh-atx-arrow" aria-hidden="true">↗<\/span>/);
    assert.match(body, /<span class="qbh-sr">\(opens in a new tab\)<\/span>/);
    assert.doesNotMatch(body, /<img|<svg|<picture/, 'no borrowed logo or screenshot');
  });

  test('the link sits above the H1, so it shows from first paint; H1, lead, actions and beta notice unchanged', () => {
    assert.ok(hero.indexOf('class="qbh-atx"') < hero.indexOf('<h1'), 'above the H1');
    assert.equal(text((hero.match(/<h1[\s\S]*?<\/h1>/) || [''])[0]), 'Check the code against the plan.');
    assert.match(hero, new RegExp(`<a href="${CAD}" class="qbh-btn qbh-btn-light">Open Cadence ↗</a>`));
    assert.match(hero, /<a href="#cadence" class="qbh-btn qbh-btn-outline">See how it works ↓<\/a>/);
    assert.match(hero, /<p class="qbh-beta-note">Private beta · Invited GitHub accounts only<\/p>/);
    assert.equal((hero.match(/<canvas class="qbh-coil" data-qbh-coil/g) || []).length, 1, 'the coil');
    assert.equal((hero.match(/<svg class="qbh-hint-tile"/g) || []).length, 7, 'its seven tiles');
  });

  test('exact lowercase "atx/founders"; listing wording only, no claims', () => {
    const t = text(hero);
    assert.doesNotMatch(t.replace(/atx\/founders/g, ''), /atx|founders/i, 'no other spelling (ATX Founders, Atx/Founders, ...)');
    assert.doesNotMatch(t, CLAIMS);
  });

  test('CSS: quiet text link, no pill or glow, visible focus ring, generous hit area, two lines on phones', () => {
    const css = read('src/styles/home.css');
    assert.doesNotMatch(css, /\.qbh-new \{/, 'the badge rule is removed with the badge');
    const rule = (sel) => (css.match(new RegExp(`(?:^|\\n)${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{[^}]*\\}`)) || [''])[0];
    const link = rule('.qbh .qbh-hero a.qbh-atx:not(#qbh-none)');
    assert.ok(link, 'link rule');
    assert.match(link, /font-size: 15px/);
    assert.match(link, /font-weight: 500/);
    assert.match(link, /text-decoration: none/);
    assert.match(link, /padding: 8px 6px/, 'hit area beyond the text');
    assert.match(link, /margin: -8px -6px/, 'the hit area does not move the layout');
    assert.doesNotMatch(link, /background|border-radius: 999|box-shadow|animation|border:/);
    assert.match(rule('.qbh-atx-name'), /text-decoration: underline;[^}]*text-decoration-thickness: 1px/);
    assert.match(rule('.qbh .qbh-hero a.qbh-atx:not(#qbh-none):focus-visible'), /outline: 2px solid/);
    assert.match(rule('.qbh-sr'), /clip: rect\(0 0 0 0\)/);
    // Phones, and the narrow two-column hero (900-1199px) where one line would not fit: two left-aligned lines, no separator
    const two = (css.match(/@media \(max-width: 767px\), \(min-width: 900px\) and \(max-width: 1199px\) \{ \.qbh-kicker-name, \.qbh \.qbh-hero a\.qbh-atx:not\(#qbh-none\) \{ display: (?:block|flex)[^}]*\} \.qbh-kicker-sep \{ display: none; \} \}/) || [''])[0];
    assert.ok(two, 'two left-aligned lines on phones and narrow desktops, no separator');
    // From 1200px the desktop line never wraps (it may use the copy column's right padding, never the coil's column)
    assert.match(css, /@media \(min-width: 1200px\) \{ \.qbh-kicker \{ white-space: nowrap; \} \}/);
    // Phones: the link line is set at 14px (the spec's 14-15px range) so it stays one line at 390px (measured: 15px wrapped "directory")
    assert.match(css, /@media \(max-width: 767px\) \{ \.qbh \.qbh-hero a\.qbh-atx:not\(#qbh-none\) \{ font-size: 14px;[^}]*\} \}/);
  });

  test('built homepage: one listing link with the exact href, no remote asset, developers.html has none', () => {
    const idx = noComments(read('index.html'));
    const hrefs = [...idx.matchAll(/href="(https:\/\/www\.atxfc\.org[^"]*)"/g)].map((m) => m[1]);
    // Option B branch: the strip adds the second link (kan162-atx-strip.test.js)
    assert.deepEqual(hrefs, [URL, URL]);
    assert.doesNotMatch(idx, /(src|srcset|poster|data)="https?:\/\/(?!quarterbackdev\.com)/, 'no remote asset');
    assert.doesNotMatch(idx, /<link [^>]*href="https?:\/\/[^"]*atxfc/, 'no prefetch/preconnect to the listing');
    assert.doesNotMatch(read('developers.html'), /atxfc|atx\/founders/);
  });
});
