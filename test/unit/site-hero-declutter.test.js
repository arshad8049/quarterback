/**
 * Homepage hero declutter (owner 2026-12-28: "the first part of the landing page is too cluttered with text").
 * Pure file checks on landing_page/src/home-hero.html: no network, no browser.
 *   - The hero's resting text (no screen-reader-only spans, no hover/focus card) stays within a word budget.
 *   - Kept: the "Check the code against the plan." H1, the atx/founders kicker link and its card, Open Cadence to the
 *     login, the private-beta notice, the coil and its seven tiles.
 *   - At most two short lines of body copy under the H1 (lead + one footnote); no new badge or pill.
 * KAN-164 (product preview) supersedes the H1, the one-sentence lead, the beta wording and the 45-word budget: the owner
 * and senior specified longer copy plus a C3 finding preview beside the coil. The budget now caps that specified copy.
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
const BUDGET = 80; // KAN-164 supersedes 45 (was 63 before the declutter): the specified copy plus the C3 preview is 79 words

describe('homepage hero: less text in the first viewport', () => {
  const hero = read('src/home-hero.html');
  const copy = hero.slice(hero.indexOf('<div class="qbh-hero-copy">'), hero.indexOf('<div class="qbh-coil-hints"'));

  test(`the hero's resting text is at most ${BUDGET} words`, () => {
    const n = words(visible(copy));
    assert.ok(n > 0 && n <= BUDGET, `${n} words: ${visible(copy)}`);
  });

  test('the lead is the KAN-164 supporting copy: three short sentences, at most 24 words', () => {
    // KAN-164 supersedes "one short sentence (at most 16 words)"
    const lead = text((hero.match(/<p class="qbh-lead">[\s\S]*?<\/p>/) || [''])[0]);
    assert.ok(lead, 'a lead');
    assert.equal((lead.match(/[.!?](\s|$)/g) || []).length, 3, lead);
    assert.ok(words(lead) <= 24, `${words(lead)} words`);
  });

  test('no more than one footnote line under the actions', () => {
    assert.equal((copy.match(/<p class="qbh-beta-note">/g) || []).length, 1);
    assert.doesNotMatch(copy, /qbh-hero-family/);
  });

  test('kept: H1, atx/founders link and card, Open Cadence to the login, beta notice, coil and tiles', () => {
    // KAN-164 supersedes the H1, the action order and the beta wording
    assert.equal(text((hero.match(/<h1[\s\S]*?<\/h1>/) || [''])[0]), 'AI code review against the contract you approved.');
    assert.match(hero, new RegExp(`<a class="qbh-atx" href="${URL}" target="_blank" rel="noopener noreferrer" aria-describedby="qbh-atx-card">`));
    assert.match(hero, /<span class="qbh-atx-card" id="qbh-atx-card" role="tooltip">/);
    assert.ok(hero.indexOf('class="qbh-atx"') < hero.indexOf('<h1'), 'kicker link above the H1');
    assert.match(hero, new RegExp(`<a href="${CAD}" class="qbh-btn qbh-btn-outline">Open Cadence ↗</a>`));
    assert.match(text((hero.match(/<p class="qbh-beta-note">[\s\S]*?<\/p>/) || [''])[0]), /^Private beta · Invited GitHub accounts\. AI drafting and review are in development\./);
    assert.equal((hero.match(/<canvas class="qbh-coil" data-qbh-coil/g) || []).length, 1, 'the coil');
    assert.equal((hero.match(/<svg class="qbh-hint-tile"/g) || []).length, 7, 'its seven tiles');
  });

  test('no new badge, pill or accent colour in the hero copy', () => {
    assert.doesNotMatch(copy, /qbh-label|qbh-new|qbh-dot|badge|pill/i);
  });
});
