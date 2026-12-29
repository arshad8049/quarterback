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
// What a sighted visitor reads at rest: drops screen-reader-only spans and the hover/focus card (hidden until then)
const dropCard = (s) => s.replace(/<span class="qbh-atx-card"[\s\S]*?<\/span><\/span><\/span>/g, '');
const visible = (s) => text(dropCard(s).replace(/<span class="qbh-sr">[\s\S]*?<\/span>/g, ''));

const URL = 'https://www.atxfc.org/startups/quarterback';
const CAD = 'https://cadence.quarterbackdev.com/login';
const CLAIMS = /\b(award(s|ed)?|winner|won|backed|backing|invest(or|ors|ed|ment)|partner(s|ship|ed)?|endorse(d|s|ment)?|trusted by|used by|customers?|independently|tested by|certified|verified by|accelerator|selected)\b/i;

describe('KAN-162 Option A: atx/founders link in the hero', () => {
  const hero = read('src/home-hero.html');
  const kicker = (hero.match(/<p class="qbh-kicker">[\s\S]*?<\/p>/) || [''])[0];

  test('the "New" badge is gone; the kicker names Quarterback Cadence and keeps the directory link', () => {
    // KAN-164 supersedes the one-line kicker: the eyebrow is "Quarterback Cadence · Product preview" and the directory link
    // moves to its own line (the "/" separator stays in the markup, aria-hidden, and is hidden by CSS)
    assert.doesNotMatch(noComments(hero), /qbh-new|>New</);
    assert.match(kicker, /<span class="qbh-kicker-name">Quarterback Cadence · Product preview<\/span>/);
    assert.match(kicker, /<span class="qbh-kicker-sep" aria-hidden="true">\/<\/span>/);
    assert.match(read('src/styles/home-v3.css'), /^\.qbh-kicker-sep \{ display: none; \}$/m);
    assert.equal(visible(kicker).replace(' / ', ' '), 'Quarterback Cadence · Product preview Featured in the atx/founders startup directory ↗');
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
    assert.match(attrs, / aria-describedby="qbh-atx-card"/, 'the hover/focus card is the link\'s description');
    assert.match(body, /<span class="qbh-atx-name">atx\/founders<\/span>/);
    assert.match(body, /<span class="qbh-atx-arrow" aria-hidden="true">↗<\/span>/);
    assert.match(body, /<span class="qbh-sr">\(opens in a new tab\)<\/span>/);
    assert.doesNotMatch(body, /<img|<svg|<picture/, 'no borrowed logo or screenshot');
  });

  test('the link sits above the H1, so it shows from first paint; H1, actions and beta notice kept', () => {
    assert.ok(hero.indexOf('class="qbh-atx"') < hero.indexOf('<h1'), 'above the H1');
    // KAN-164 supersedes the H1, the action order and the beta wording
    assert.equal(text((hero.match(/<h1[\s\S]*?<\/h1>/) || [''])[0]), 'AI code review against the contract you approved.');
    assert.match(hero, /<a href="#ai-review" class="qbh-btn qbh-btn-light">See the AI review ↓<\/a>/);
    assert.match(hero, new RegExp(`<a href="${CAD}" class="qbh-btn qbh-btn-outline">Open Cadence ↗</a>`));
    assert.match(hero, /<p class="qbh-beta-note">Private beta · Invited GitHub accounts\. AI drafting and review are in development\. /);
    assert.equal((hero.match(/<canvas class="qbh-coil" data-qbh-coil/g) || []).length, 1, 'the coil');
    assert.equal((hero.match(/<svg class="qbh-hint-tile"/g) || []).length, 7, 'its seven tiles');
  });

  test('exact lowercase "atx/founders"; listing wording only, no claims', () => {
    const t = text(hero);
    // the only other form is the community's full name on the hover card, "Austin Founders Community"
    assert.doesNotMatch(t.replace(/atx\/founders/g, '').replace(/Austin Founders Community/g, ''), /atx|founders/i, 'no other spelling (ATX Founders, Atx/Founders, ...)');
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
    assert.deepEqual(hrefs, [URL]);
    assert.doesNotMatch(idx, /(src|srcset|poster|data)="https?:\/\/(?!quarterbackdev\.com)/, 'no remote asset');
    assert.doesNotMatch(idx, /<link [^>]*href="https?:\/\/[^"]*atxfc/, 'no prefetch/preconnect to the listing');
    assert.doesNotMatch(read('developers.html'), /atxfc|atx\/founders/);
  });
});

/* Owner 2026-12-27: Option A chosen, plus a subtle hover reveal. On hover (fine pointers) and on keyboard focus the link
   shows a small static card just below it. WCAG 1.4.13: dismissible (Escape), hoverable (a bridge lets the pointer move
   onto the card), persistent (stays while hovered or focused). The card is in the DOM without JS (hidden by CSS) and is the
   link's accessible description (role="tooltip", aria-describedby). Touch-only devices and phones: no visual change. */
describe('KAN-162 Option A + hover reveal: the atx/founders card', () => {
  const hero = read('src/home-hero.html');
  const css = read('src/styles/home.css');
  const kicker = (hero.match(/<p class="qbh-kicker">[\s\S]*?<\/p>/) || [''])[0];
  const wrap = (kicker.match(/<span class="qbh-atx-wrap">[\s\S]*<\/span>(?=<\/p>)/) || [''])[0];
  const card = (kicker.match(/<span class="qbh-atx-card"[\s\S]*?<\/span><\/span><\/span>/) || [''])[0];
  const rule = (sel) => (css.match(new RegExp(`(?:^|\\n)${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{[^}]*\\}`)) || [''])[0];

  test('markup: a wrapper holds the link and, after it, the card (outside the link, so the link name is unchanged)', () => {
    assert.ok(wrap, 'wrapper span inside the kicker');
    assert.ok(card, 'card inside the wrapper');
    assert.ok(wrap.indexOf('</a>') < wrap.indexOf('class="qbh-atx-card"'), 'card follows the link, not inside it');
    assert.match(card, /^<span class="qbh-atx-card" id="qbh-atx-card" role="tooltip">/);
    assert.doesNotMatch(card, /<a |<img|<svg|<picture|<button|href=|tabindex/, 'static: no link, image, logo or control');
  });

  test('card text: three lines, directory listing only, no claims', () => {
    const lines = [...card.matchAll(/<span class="qbh-atx-card-l(?: [^"]*)?">([^<]*)<\/span>/g)].map((m) => m[1]);
    assert.deepEqual(lines, ['atx/founders', 'Austin Founders Community · startup directory', 'Listed under AI and developer tools · Private beta']);
    assert.match(card, /<span class="qbh-atx-card-l qbh-atx-card-t">atx\/founders<\/span>/, 'first line is the medium title');
    assert.doesNotMatch(text(card), CLAIMS);
  });

  test('CSS: hidden by default (no layout space), dark grey card, Inter 13px, max ~300px, no glow', () => {
    const w = rule('.qbh-atx-wrap');
    assert.match(w, /position: relative/);
    // the hero copy's settle animation makes each line a stacking context: the kicker is lifted so the H1 never paints over the card
    assert.match(css, /(?:^|\n)\.qbh-kicker \{ position: relative; z-index: 1; \}/);
    const c = rule('.qbh-atx-card');
    assert.ok(c, 'card rule');
    assert.match(c, /position: absolute/, 'out of flow: no layout shift');
    assert.match(c, /top: 100%/);
    assert.match(c, /visibility: hidden/);
    assert.match(c, /opacity: 0/);
    assert.match(c, /pointer-events: none/, 'a hidden card never catches the pointer');
    assert.match(c, /background: #111/);
    assert.match(c, /border: 1px solid #2a2a2a/);
    assert.match(c, /border-radius: 8px/);
    assert.match(c, /font-size: 13px/);
    // QA: at 300px the third line wrapped and at 320px the card ran past the hero's edge; each line stays whole, and the
    // card never runs wider than the screen allows
    assert.match(c, /max-width: min\(340px, calc\(100vw - 72px\)\)/);
    assert.match(c, /white-space: normal/, 'the desktop kicker is nowrap; the card wraps');
    assert.match(c, /transition: opacity 120ms ease, visibility 0s linear 120ms/, 'opacity-only fade, at most 120ms');
    assert.doesNotMatch(c, /box-shadow|text-shadow|filter|transform|animation/, 'no glow, no motion');
    assert.match(rule('.qbh-atx-card-t'), /font-weight: 500/);
    // the hoverable bridge: covers the gap between the link and the card
    assert.match(rule('.qbh-atx-card::before'), /content: "";[^}]*position: absolute;[^}]*bottom: 100%/);
  });

  test('CSS: shows on hover only with a fine pointer that can hover; on keyboard focus anywhere; Escape hides it', () => {
    const show = /visibility: visible; opacity: 1; pointer-events: auto; transition-delay: 0s;/;
    const hover = (css.match(/@media \(hover: hover\) and \(pointer: fine\) \{ \.qbh-atx-wrap:hover:not\(\.is-dismissed\) \.qbh-atx-card \{ ([^}]*)\} \}/) || [])[1];
    assert.ok(hover, 'hover rule scoped to (hover: hover) and (pointer: fine)');
    assert.match(hover, show);
    const focus = (css.match(/(?:^|\n)\.qbh-atx-wrap:not\(\.is-dismissed\) \.qbh-atx:focus-visible \+ \.qbh-atx-card \{ ([^}]*)\}/) || [])[1];
    assert.ok(focus, 'keyboard focus rule (focus-visible, any device)');
    assert.match(focus, show);
    assert.doesNotMatch(css.replace(/@media \(hover: hover\) and \(pointer: fine\) \{[^\n]*\n/g, ''), /\.qbh-atx-wrap:hover/, 'no hover reveal outside the fine-pointer query');
    assert.doesNotMatch(css, /\.qbh-atx[\w-]*:focus(?!-visible)/, 'mouse/touch focus alone never shows it');
  });

  test('CSS: no fade under reduced motion or the site motion-off setting; card colours are greys', () => {
    assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{ \.qbh-atx-card \{ transition: none; \} \}/);
    assert.match(css, /(?:^|\n)\.qb-motion-off \.qbh-atx-card \{ transition: none; \}/);
    const block = css.slice(css.indexOf('.qbh-atx-wrap {'), css.indexOf('.qb-motion-off .qbh-atx-card'));
    for (const [h] of block.matchAll(/#[0-9a-f]{3,6}\b/gi)) {
      const v = h.slice(1).length === 3 ? h.slice(1).split('').map((c) => c + c).join('') : h.slice(1);
      const [r, g, b] = [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16));
      assert.ok(Math.max(r, g, b) - Math.min(r, g, b) <= 6, `${h} is a grey`);
    }
  });

  test('JS: a small deferred script only for Escape; it hides the card without moving focus, resets on leave/blur', () => {
    assert.ok(fs.existsSync(path.join(LP, 'src/scripts/atx-card.js')), 'src/scripts/atx-card.js');
    const js = read('src/scripts/atx-card.js');
    assert.match(js, /'Escape'/);
    assert.match(js, /classList\.add\('is-dismissed'\)/);
    assert.match(js, /classList\.remove\('is-dismissed'\)/);
    assert.match(js, /'mouseleave'/);
    assert.match(js, /'blur'|'focusout'/);
    assert.doesNotMatch(js, /\.focus\(|\.blur\(\)|preventDefault|fetch\(|XMLHttpRequest|new Image|import\(|https?:\/\//, 'no focus move, no request');
    assert.match(read('build.js'), /'src\/scripts\/atx-card\.js'/);
    const idx = read('index.html');
    assert.match(idx, /<script src="\.\/src\/scripts\/atx-card\.js" defer><\/script>/);
    assert.match(idx, /id="qbh-atx-card" role="tooltip"/, 'built homepage carries the card');
    assert.doesNotMatch(read('developers.html'), /atx-card/);
  });
});
