/**
 * Homepage: Quarterback Cadence (owner priority "Launch Cadence on quarterbackdev.com", 2026-12-25), updated for the
 * KAN-154 homepage V3 spec (KAN-155/158, senior handoff 11269), which supersedes the #92 section copy and placement.
 * Pure file checks: no network, no browser. Same scope as before, with the V3 expectations:
 *   - nav: one high-emphasis "Open Cadence ↗" that opens https://cadence.quarterbackdev.com/login; the demo form (#beta)
 *     is reached from the hero-adjacent walkthrough and the final CTA instead of the nav menu (KAN-155);
 *   - the Cadence walkthrough (#cadence-workflow) follows the blueprint story and precedes the logo strip, reusing the
 *     play and flag vector shapes in monochrome;
 *   - the once-only drawing script (cadence.js) is retired so nothing competes with the sticky story (KAN-158);
 *   - the Cadence highlight stays monochrome: no lime token remains (KAN-156 "stay monochrome around the blue coil");
 *   - coil, logo strip, evidence, progress and the demo form are byte-for-byte unchanged.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const LP = path.join(__dirname, '..', '..', 'landing_page');
const read = (f) => fs.readFileSync(path.join(LP, f), 'utf8');
const CAD = 'https://cadence.quarterbackdev.com/login';

test('nav: one "Open Cadence ↗" that opens Cadence; #beta is reachable from the page body', () => {
  for (const f of ['src/home-nav.html', 'index.html']) {
    const nav = read(f).match(/<nav class="qbh-nav"[\s\S]*?<\/nav>/)[0];
    const cta = nav.match(/<a [^>]*class="qbh-nav-cta"[^>]*>([^<]*)<\/a>/);
    assert.ok(cta, `${f}: compact CTA`);
    assert.equal(cta[1].trim(), 'Open Cadence ↗');
    assert.match(cta[0], new RegExp(`href="${CAD}"`));
  }
  const body = read('index.html').split('</header>').slice(1).join('');
  assert.ok((body.match(/href="#beta"/g) || []).length >= 1, 'the demo form stays reachable');
});

test('the Cadence walkthrough follows the story and precedes the logo strip, in monochrome play/flag shapes', () => {
  assert.match(read('build.js'), /'home-cadence-blueprint', 'home-cadence', 'home-logos'/);
  const html = read('src/home-cadence.html');
  // KAN-164: the section keeps qbh-sec qbh-flow and adds its own cpl scope class for the pipeline artifacts
  assert.match(html, /<section class="qbh-sec qbh-flow cpl" id="cadence-workflow"/);
  assert.match(html, /class="qbh-flow-play"/);
  assert.match(html, /class="qbh-flow-flag"/);
  const idx = read('index.html');
  assert.ok(idx.indexOf('SECTION: HOME-CADENCE-BLUEPRINT') < idx.indexOf('SECTION: HOME-CADENCE →') && idx.indexOf('SECTION: HOME-CADENCE →') < idx.indexOf('SECTION: HOME-LOGOS'));
});

test('motion: the once-only drawing script is retired; nothing else observes #cadence', () => {
  assert.doesNotMatch(read('build.js'), /'src\/scripts\/cadence\.js'/);
  assert.ok(!fs.existsSync(path.join(LP, 'src/scripts/cadence.js')), 'cadence.js removed');
  assert.doesNotMatch(read('src/styles/home.css'), /qbh-trace|qbh-flag-settle/);
});

test('no lime: the Cadence highlight is monochrome', () => {
  for (const f of ['src/styles/home.css', 'src/styles/cadence-blueprint.css']) assert.doesNotMatch(read(f), /#d5f63d|--cad-lime/i, f);
});

test('coil, logo strip, evidence, progress and the demo form are unchanged', () => {
  const SHA = {
    'src/home-logos.html': '23a693bb40c7e8e4bc9740aa9ac00b1f24bcde01d7b78b1c0ac61eb89cd22660',
    'src/home-blueprint.html': '9e31662d79ba38da49d64751fb5a822399b9a9a6ca3b5714eecfc6db724b4b3a',
    // KAN-164 11494: redrawn for owner direction 11494 (pinned by its own tests)

    // KAN-164 11496: changed for owner revision 11496 (pinned by its own tests)

    'src/home-inspect.html': 'deaf549cd9aa6627ac2456a9a6b6212ab950536545bc768f579cff47bd05280f',
    // KAN-164 11494: redrawn for owner direction 11494 (pinned by its own tests)

    // KAN-164 11496: changed for owner revision 11496 (pinned by its own tests)

    'src/home-result.html': 'e2963725d678bc117c58556f4d26cdbbd0cd852c95213bcd6cb7f5780a1fdee2',
    // KAN-164 11496: changed for owner revision 11496 (pinned by its own tests)
    'src/home-progress.html': '79816ab08b4923718c779481555ed62a4dfa6630605cc2a844fe3e178cf0c59f',
    'src/beta-cta.html': '7a7804b4052458b6b388d9d0b39ccd79703338758923bb23e8fca718553b05a8',
    'src/footer.html': 'fecb09771f0f2834c08339919f76fb9a09ccf2b655253aa96fae530c6ba838c5',
    'src/orbit.svg.html': '08aff588d507dee7e8430f6609debd6bc64c6d5c75a6026f8f0ef7eff52b68ae',
    // KAN-164 11488 + owner 2026-12-29: the hero coil plays the football play, then keeps rolling with pulses (pinned in kan164-hero.test.js)
    // KAN-164 11494: redrawn for owner direction 11494 (pinned by its own tests)

    // KAN-164 11496: changed for owner revision 11496 (pinned by its own tests)

    'src/scripts/interactions.js': 'cdcef6aae537d72f155cec12b9466ecb601b1d7a58dfb69fad465b1cba88c990',
    'src/scripts/blueprint.js': 'c0cb21094f7fca753c4de312de275009a775eee04495e12c25c30fda1f487511',
    // KAN-164 11494: redrawn for owner direction 11494 (pinned by its own tests)

    // KAN-164 11496: changed for owner revision 11496 (pinned by its own tests)

    'src/scripts/evidence.js': 'e3a6b79380c54c7a83be7259a23dd5765ed268af8d89fee1c588759d30f37328',
    'src/styles/signup.css': '2f1ae8c56585ffc5c76114f065a7f295a31d6b6078c69fba6327857f26232514',
  };
  for (const [f, h] of Object.entries(SHA)) assert.equal(crypto.createHash('sha256').update(read(f)).digest('hex'), h, `${f} changed`);
  // The hero copy changes (KAN-155); the coil markup inside it must not
  assert.match(read('src/home-hero.html'), /<canvas class="qbh-coil" data-qbh-coil width="380" height="600"(?: aria-hidden="true")?><\/canvas>/);
});
