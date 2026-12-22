/**
 * KAN-44 11144 item 7 (senior): docs-only README change. The platform row says "historically tested profile",
 * never "validated profile", and keeps the 54c2f24 walkthrough reference and the current beta caveat,
 * consistent with docs/support.md.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..');
const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
const row = readme.split('\n').find((l) => l.startsWith('| Platform |')) || '';

test('README platform row says "historically tested profile", not "validated profile"', () => {
  assert.ok(row, 'platform row present');
  assert.doesNotMatch(readme, /validated profile/i);
  assert.match(row, /\*\*Ubuntu 24\.04 LTS on x86_64 with Docker Engine and 16 GB RAM\*\* is the only historically tested profile/);
});
test('README platform row keeps the 54c2f24 reference and the current beta caveat', () => {
  assert.match(row, /a walkthrough passed there at `54c2f24`/);
  assert.match(row, /The current version has not completed beta validation\./);
  assert.match(readme, /No route, platform or sign-in mode is qualified for the private beta yet, and no release SHA is approved\./);
});
