/**
 * KAN-164 homepage first screen (product preview). Pure file checks on landing_page/src/home-hero.html, the hero rules in
 * src/styles/home-v3.css and the built index.html: no network, no browser.
 *   - Exact eyebrow, H1, supporting copy and the two actions (See the AI review ↓ → #ai-review, Open Cadence ↗ → login).
 *   - The private-beta / in-development notice is visible text beside the actions (never a tooltip-only disclosure).
 *   - The coil's purpose: a decorative leader (aria-hidden) through a C3 marker to a finding preview whose text is real text.
 *   - Kept: the atx/founders link and card, the coil markup and its seven tiles, one H1 on the page.
 *   - No fake live indicator and no local-model claim.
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
const BETA = 'Private beta · Invited GitHub accounts. AI drafting and review are in development.';

describe('KAN-164 hero: product preview', () => {
  const hero = noComments(read('src/home-hero.html'));
  const copy = hero.slice(hero.indexOf('<div class="qbh-hero-copy">'), hero.indexOf('<div class="qbh-finding-cell">'));

  test('eyebrow names the product preview; the atx/founders link and its card are kept', () => {
    assert.match(hero, /<p class="qbh-kicker"><span class="qbh-kicker-name">Quarterback Cadence · Product preview<\/span>/);
    assert.match(hero, /<a class="qbh-atx" href="https:\/\/www\.atxfc\.org\/startups\/quarterback" target="_blank" rel="noopener noreferrer" aria-describedby="qbh-atx-card">/);
    assert.match(hero, /<span class="qbh-atx-card" id="qbh-atx-card" role="tooltip">/);
  });

  test('exact H1 and supporting copy', () => {
    assert.equal(text(hero.match(/<h1 id="hero-h" class="qbh-h1">[\s\S]*?<\/h1>/)[0]), 'AI code review against the contract you approved.');
    assert.equal(text(hero.match(/<p class="qbh-lead">[\s\S]*?<\/p>/)[0]), 'Describe the change. Review the requirements Cadence drafts. Then see where the pull request meets them, misses them, or needs a closer look.');
  });

  test('actions: See the AI review ↓ (#ai-review) first, then Open Cadence ↗ (login, same tab)', () => {
    const actions = copy.match(/<div class="qbh-actions">[\s\S]*?<\/div>/)[0];
    const a = [...actions.matchAll(/<a ([^>]*)>([\s\S]*?)<\/a>/g)].map(([, at, t]) => ({ href: at.match(/href="([^"]*)"/)[1], t: text(t), at }));
    assert.deepEqual(a.map((x) => [x.href, x.t]), [['#ai-review', 'See the AI review ↓'], [CAD, 'Open Cadence ↗']]);
    for (const x of a) assert.doesNotMatch(x.at, /target=/);
    assert.match(a[0].at, /qbh-btn-light/, 'the AI review is the primary action');
  });

  test('the beta and in-development notice is visible text right after the actions, not a tooltip', () => {
    const actions = copy.match(/<div class="qbh-actions">[\s\S]*?<\/div>/)[0];
    const after = copy.slice(copy.indexOf(actions) + actions.length);
    const note = after.match(/<p class="qbh-beta-note">([\s\S]*?)<\/p>/);
    assert.ok(note, 'beta note follows the actions');
    assert.ok(text(note[1]).startsWith(BETA));
    assert.doesNotMatch(note[0], /role="tooltip"|aria-hidden|hidden|title=/);
    assert.match(note[1], /<a href="#open-run">Built on the Quarterback CLI ↓<\/a>/);
    const css = read('src/styles/home-v3.css') + read('src/styles/home.css');
    assert.doesNotMatch(css, /\.qbh-beta-note\s*\{[^}]*(display:\s*none|visibility:\s*hidden)/);
  });

  test('coil purpose: decorative leader through a C3 marker to a readable finding preview', () => {
    const cell = hero.match(/<div class="qbh-finding-cell">[\s\S]*?<\/p>\s*<\/div>/)[0];
    const lead = cell.match(/<span class="qbh-finding-lead" aria-hidden="true">[\s\S]*?<\/span><\/span>/);
    assert.ok(lead, 'the leader is aria-hidden');
    assert.match(lead[0], /<span class="qbh-finding-mark">C3<\/span>/);
    const card = cell.match(/<p class="qbh-finding">([\s\S]*?)<\/p>/);
    assert.ok(card, 'the finding is real text');
    assert.doesNotMatch(card[0], /aria-hidden|aria-label/);
    assert.match(text(card[1]), /^AI review · C3 .*The total is right\. The report is missing safety stock\.$/);
    assert.match(card[1], /Example/, 'labelled as an example');
  });

  test('preview layout: shares the coil cell on desktop, normal flow under the copy below 900px; no animation', () => {
    const css = read('src/styles/home-v3.css');
    assert.match(css, /@media \(min-width: 900px\) \{[\s\S]*?\.qbh-hero > \.qbh-coil-wrap, \.qbh-finding-cell \{ grid-column: 2; grid-row: 1;/);
    assert.match(css, /\.qbh-finding-lead \{ display: none; \}/, 'leader hidden by default (phones)');
    const block = css.slice(css.indexOf('KAN-164 hero'));
    assert.doesNotMatch(block, /animation|@keyframes|transition/);
    // DOM order: copy, then the preview, then the coil — so phones read the finding right under the actions
    assert.ok(hero.indexOf('qbh-hero-copy') < hero.indexOf('qbh-finding-cell') && hero.indexOf('qbh-finding-cell') < hero.indexOf('qbh-coil-wrap'));
  });

  test('kept: coil markup and its seven tiles', () => {
    assert.ok(hero.includes('<canvas class="qbh-coil" data-qbh-coil width="380" height="600"></canvas>'));
    assert.equal((hero.match(/class="qbh-hint-tile"/g) || []).length, 7);
    assert.match(hero, /<section class="qbh-hero" data-qbh-hero aria-labelledby="hero-h">/);
  });

  test('no fake live indicator or local-model claim in the hero', () => {
    assert.doesNotMatch(text(hero), /\blive\b|running now|real[- ]time|on your machine|locally|on-device/i);
  });

  test('one H1 on the built homepage, and it is the new one', () => {
    const idx = noComments(read('index.html'));
    assert.equal((idx.match(/<h1\b/g) || []).length, 1);
    assert.match(idx, /<h1 id="hero-h" class="qbh-h1">AI code review against the contract you approved\.<\/h1>/);
  });
});
