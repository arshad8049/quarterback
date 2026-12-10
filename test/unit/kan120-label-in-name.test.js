/**
 * KAN-120 (Lighthouse label-content-name-mismatch on the preview, WCAG 2.5.3 Label in Name): every
 * logo link with an aria-label must contain its visible text, so speech-input users can say what they see.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const SRC = fs.readFileSync(path.join(__dirname, '..', '..', 'landing_page', 'src', 'home-logos.html'), 'utf8');
const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

test('logo links: the accessible name contains the visible text (WCAG 2.5.3)', () => {
  const links = [...SRC.matchAll(/<a\b[^>]*aria-label="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)];
  assert.ok(links.length > 0);
  for (const [, label, inner] of links) {
    const visible = inner.replace(/<img\b[^>]*alt="([^"]*)"[^>]*>/g, ' $1 ').replace(/<[^>]+>/g, '');
    // textContent joins adjacent spans with no space, as browsers do
    const textContent = inner.replace(/<img\b[^>]*>/g, '').replace(/<[^>]+>/g, '');
    assert.ok(norm(label).includes(norm(textContent)), `label "${label}" does not contain visible text "${textContent.trim()}"`);
    assert.ok(norm(visible).length > 0);
  }
});
