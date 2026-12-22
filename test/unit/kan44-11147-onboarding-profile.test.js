/**
 * KAN-44 11147 §4 (senior): docs-only onboarding change. docs/onboarding.md says "historically tested profile",
 * never "validated profile", keeping the 54c2f24 walkthrough reference, the current beta caveat and the platform limits.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const doc = fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'onboarding.md'), 'utf8');
const lines = doc.split('\n');
const osRow = lines.find((l) => l.startsWith('| OS |')) || '';
const runIn = lines.find((l) => l.startsWith('Run in: any folder. These commands are for Ubuntu 24.04')) || '';

test('onboarding never says "validated profile"; both places say "historically tested profile"', () => {
  assert.doesNotMatch(doc, /validated profile/i);
  assert.match(osRow, /\*\*Ubuntu 24\.04 LTS on x86_64 with Docker Engine\*\* is the only historically tested profile: a walkthrough passed there at `54c2f24`\./);
  assert.match(runIn, /These commands are for Ubuntu 24\.04 on x86_64, the only historically tested profile\./);
});
test('the OS row keeps the beta caveat and the platform limits', () => {
  assert.match(osRow, /The current version has not completed beta validation\./);
  assert.match(osRow, /Other Linux: unqualified\./);
  assert.match(osRow, /macOS with Docker Desktop: \*\*unvalidated\*\*/);
  assert.match(osRow, /Windows is not supported\./);
  assert.match(runIn, /macOS is unvalidated, so this guide gives no macOS steps\./);
});
