// KAN-37 (senior ruling 11052, KAN-131 11541 escalation 3): the "Research collaborations" group (George Mason
// University, Harvard University) is unsubstantiated: no written record or permission exists. It is removed, not
// replaced with any other claim. The rest of the logo strip and the atx/founders credit stay.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const LP = path.join(__dirname, '..', '..', 'landing_page');
const read = f => fs.readFileSync(path.join(LP, f), 'utf8');
const noComments = s => s.replace(/<!--[\s\S]*?-->/g, '');

test('KAN-37: no research-collaborations claim in the logo strip source or the built pages', () => {
  for (const f of ['src/home-logos.html', 'index.html', 'research.html']) {
    const s = noComments(read(f));
    assert.doesNotMatch(s, /Research collaborations/i, f);
    assert.doesNotMatch(s, /Harvard/i, f);
    assert.doesNotMatch(s, /logos-research/, f);
  }
  const strip = noComments(read('src/home-logos.html'));
  assert.doesNotMatch(strip, /George Mason University/, 'no university name in the logo strip');
  assert.doesNotMatch(strip, /research collaborations/i, 'the strip aria-label no longer mentions research collaborations');
});

test('KAN-37: the rest of the strip and the atx/founders credit remain', () => {
  const strip = noComments(read('src/home-logos.html'));
  assert.match(strip, /id="logos-works">Coding agents</);
  assert.match(strip, /id="logos-profile">Historically tested profile</);
  assert.match(strip, /aria-label="Coding agents and the historically tested profile"/);
  const idx = read('index.html');
  assert.match(idx, /class="qbh-atx"/);
  assert.match(idx, /atx\/founders/);
});
