/**
 * Homepage hero declutter (owner 2026-12-28: "the first part of the landing page is too cluttered with text").
 * Pure file checks on landing_page/src/home-hero.html: no network, no browser.
 *   - The hero's resting text (no screen-reader-only spans, no hover/focus card) stays within a word budget.
 *   - Kept: the "Check the code against the plan." H1, the atx/founders kicker link and its card, Open Cadence to the
 *     login, the private-beta notice, the coil and its seven tiles.
 *   - At most two short lines of body copy under the H1 (lead + one footnote); no new badge or pill.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const LP = path.join(__dirname, '..', '..', 'landing_page');
const read = (f) => fs.readFileSync(path.join(LP, f), 'utf8');
const noComments = (s) => s.replace(/<!--[\s\S]*?-->/g, '');
const text = (s) => noComments(s).replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const dropCard = (s) => s.replace(/<span class="qbh-atx-card"[\s\S]*?<\/span><\/span><\/span>/g, '');
const visible = (s) => text(dropCard(noComments(s)).replace(/<span class="qbh-sr">[\s\S]*?<\/span>/g, ''));
const words = (s) => s.split(/\s+/).filter((w) => /[A-Za-z0-9]/.test(w)).length;

const URL = 'https://www.atxfc.org/startups/quarterback';
const CAD = 'https://cadence.quarterbackdev.com/login';
const BUDGET = 36; // was 63 before the declutter (Option 1: 44)

describe('homepage hero: less text in the first viewport', () => {
  const hero = read('src/home-hero.html');
  const copy = hero.slice(hero.indexOf('<div class="qbh-hero-copy">'), hero.indexOf('<div class="qbh-coil-hints"'));

  test(`the hero's resting text is at most ${BUDGET} words`, () => {
    const n = words(visible(copy));
    assert.ok(n > 0 && n <= BUDGET, `${n} words: ${visible(copy)}`);
  });

  test('the lead is one short sentence (at most 12 words)', () => {
    const lead = text((hero.match(/<p class="qbh-lead">[\s\S]*?<\/p>/) || [''])[0]);
    assert.ok(lead, 'a lead');
    assert.equal((lead.match(/[.!?](\s|$)/g) || []).length, 1, lead);
    assert.ok(words(lead) <= 12, `${words(lead)} words`);
  });

  test('no more than one footnote line under the actions', () => {
    assert.equal((copy.match(/<p class="qbh-beta-note">/g) || []).length, 1);
    assert.doesNotMatch(copy, /qbh-hero-family/);
  });

  test('kept: H1, atx/founders link and card, Open Cadence to the login, beta notice, coil and tiles', () => {
    assert.equal(text((hero.match(/<h1[\s\S]*?<\/h1>/) || [''])[0]), 'Check the code against the plan.');
    assert.match(hero, new RegExp(`<a class="qbh-atx" href="${URL}" target="_blank" rel="noopener noreferrer" aria-describedby="qbh-atx-card">`));
    assert.match(hero, /<span class="qbh-atx-card" id="qbh-atx-card" role="tooltip">/);
    assert.ok(hero.indexOf('class="qbh-atx"') < hero.indexOf('<h1'), 'kicker link above the H1');
    assert.match(hero, new RegExp(`<a href="${CAD}" class="qbh-btn qbh-btn-light">Open Cadence ↗</a>`));
    assert.match(text((hero.match(/<p class="qbh-beta-note">[\s\S]*?<\/p>/) || [''])[0]), /^Private beta · invited (GitHub )?accounts/);
    assert.equal((hero.match(/<canvas class="qbh-coil" data-qbh-coil/g) || []).length, 1, 'the coil');
    assert.equal((hero.match(/<svg class="qbh-hint-tile"/g) || []).length, 7, 'its seven tiles');
  });

  test('Option 2: one button; "See how it works" is a quiet text link, greys only, a 44px target', () => {
    assert.equal((copy.match(/class="qbh-btn[ "]/g) || []).length, 1);
    assert.match(copy, /<a href="#cadence" class="qbh-textlink">See how it works ↓<\/a>/);
    const css = read('src/styles/home.css');
    const rule = (css.match(/\.qbh main a\.qbh-textlink[^{]*\{[^}]*\}/) || [''])[0];
    assert.match(rule, /min-height: 44px/);
    assert.doesNotMatch(rule, /background|border:|box-shadow|var\(--(hi|accent)/);
    assert.equal(text((hero.match(/<p class="qbh-beta-note">[\s\S]*?<\/p>/) || [''])[0]), 'Private beta · invited accounts only');
  });

  test('no new badge, pill or accent colour in the hero copy', () => {
    assert.doesNotMatch(copy, /qbh-label|qbh-new|qbh-dot|badge|pill/i);
  });
});
