// KAN-146 legal v1.0 (owner approval, senior 11237/11253): the published Terms and Privacy pages carry no draft or
// "proposed" wording, say hosted AI is off for the beta, match the code's retention, and leave only the three facts
// the owner still has to supply (operator legal name, contact address, governing law).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { RETENTION } from './beta-retention.test.js';

const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');
const privacy = read('../public/legal/privacy.html');
const terms = read('../public/legal/terms.html');
const placeholders = t => (t.match(/\[OWNER:/g) || []).length;

test('legal pages: no draft callout, no "proposed" items, version 1.0', () => {
  for (const [name, t] of [['privacy', privacy], ['terms', terms]]) {
    assert.doesNotMatch(t, /Draft — not yet approved/, `${name} still has the draft callout`);
    assert.doesNotMatch(t, /proposed/i, `${name} still has proposed items`);
    assert.doesNotMatch(t, /\(draft/i, `${name} still says draft`);
    assert.match(t, /Version: 1\.0 · Last updated: 25 December 2026 · Effective: 25 December 2026/);
  }
});

test('legal pages: hosted AI is disabled for the beta; no AI provider listed', () => {
  for (const t of [privacy, terms]) assert.match(t, /Hosted AI review is disabled for this beta\./);
  assert.doesNotMatch(privacy, /Anthropic/);
  assert.match(privacy, /No AI provider receives your data in this beta\./);
});

test('privacy: retention matches the code; backups via point-in-time recovery; logs not stored; 7-day deletion', () => {
  assert.ok(privacy.includes(RETENTION));
  assert.match(privacy, /point-in-time recovery/);
  assert.doesNotMatch(privacy, /kept for 30 days/i);
  assert.match(privacy, /Cadence does not store its logs; they are visible only live while being watched\./);
  assert.match(privacy, /within 7 days of confirming the request came from you/);
});

test('terms: liability clause written; only operator, contact and governing law remain for the owner', () => {
  assert.match(terms, /our total liability for any claim is limited to the amount you paid for it, which is nothing/);
  // Owner facts (chat, 25 Dec): operator Arshad, contact beta@quarterbackdev.com, governing law Texas.
  assert.equal(placeholders(privacy), 0, 'privacy: no placeholders left');
  assert.equal(placeholders(terms), 0, 'terms: no placeholders left');
  for (const t of [privacy, terms]) {
    assert.match(t, /is (?:a hosted review dashboard )?operated by Arshad\b/);
    assert.match(t, /<a href="mailto:beta@quarterbackdev\.com">beta@quarterbackdev\.com<\/a>/);
  }
  assert.match(terms, /Governing law: the laws of the State of Texas, United States/);
});
