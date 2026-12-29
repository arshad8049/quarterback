/**
 * Homepage hero declutter (owner 2026-12-28: "the first part of the landing page is too cluttered with text").
 * Pure file checks on landing_page/src/home-hero.html: no network, no browser.
 * KAN-164 owner direction 11488 supersedes the KAN-164 product-preview copy and its 80-word budget: one question, one
 * supporting line, one action and the disclosure; the art carries the story with a five-word caption. Desktop and phones
 * each read their own eyebrow and headline (the other is display: none), so the budget is checked per view.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const LP = path.join(__dirname, '..', '..', 'landing_page');
const read = (f) => fs.readFileSync(path.join(LP, f), 'utf8');
const noComments = (s) => s.replace(/<!--[\s\S]*?-->/g, '');
const text = (s) => noComments(s).replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const visible = (s, hide) => text(noComments(s).replace(/<span class="qbh-sr">[\s\S]*?<\/span>/g, '').replace(new RegExp(`<span class="${hide}">[^<]*</span>`, 'g'), ''));
const words = (s) => s.split(/\s+/).filter((w) => /[A-Za-z0-9]/.test(w)).length;
const BUDGET = 45; // every word is specified in 11488: eyebrow, question, one line, action, disclosure, caption, Replay

describe('homepage hero: less text in the first viewport', () => {
  const hero = noComments(read('src/home-hero.html'));
  const stage = hero.slice(0, hero.indexOf('</section>'));

  test(`the hero's resting text is at most ${BUDGET} words on desktop and on phones`, () => {
    const desk = visible(stage, 'qbh-v-m'), phone = visible(stage.replace(/<p class="qbh-lead">[\s\S]*?<\/p>/, ''), 'qbh-v-d');
    assert.ok(words(desk) <= BUDGET, `${words(desk)} words: ${desk}`);
    assert.ok(words(phone) < words(desk), 'phones read less');
  });
  test('the supporting line is one sentence, two lines at most (16 words or fewer); phones save it for the next view', () => {
    const lead = text((stage.match(/<p class="qbh-lead">[\s\S]*?<\/p>/) || [''])[0]);
    assert.equal((lead.match(/[.!?](\s|$)/g) || []).length, 1, lead);
    assert.ok(words(lead) <= 16);
    assert.match(read('src/styles/home-v3.css'), /@media \(max-width: 767px\) \{[\s\S]*\.qbh-hero-copy \.qbh-lead \{ display: none; \}/);
  });
  test('one action, one footnote, no paragraph of instructions', () => {
    assert.equal((stage.match(/class="qbh-btn/g) || []).length, 1);
    assert.equal((stage.match(/<p class="qbh-beta-note">/g) || []).length, 1);
    assert.doesNotMatch(stage, /qbh-hero-family|qbh-finding|qbh-coil-hints/);
  });
  test('no new badge, pill or accent colour in the hero copy', () => {
    const copy = stage.slice(stage.indexOf('<div class="qbh-hero-copy">'), stage.indexOf('<div class="qbh-coil-wrap'));
    assert.doesNotMatch(copy, /qbh-label|qbh-new|qbh-dot|badge|pill/i);
  });
});
