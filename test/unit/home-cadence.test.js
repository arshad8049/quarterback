/**
 * Homepage: Quarterback Cadence section (owner priority "Launch Cadence on quarterbackdev.com", 2026-12-25; senior patch
 * Quarterback-Cadence.patch + direction). Pure file checks: no network, no browser.
 *   - nav: the compact CTA and the menu CTA both read "Open Cadence ↗" and open https://cadence.quarterbackdev.com/login;
 *     the demo form (#beta) stays reachable from the nav menu;
 *   - the Cadence section sits immediately after the logo strip, with the direction's exact copy and the private-beta
 *     note (public signup not confirmed yet);
 *   - the play diagram draws itself once when the section scrolls into view (IntersectionObserver), then the flag
 *     settles, with Login V2's easing and 130 ms stagger; reduced motion shows the final state; same-origin script only;
 *   - lime (#D5F63D, Login V2) appears once, as the Cadence section's interactive-highlight token;
 *   - hero, coil, logo strip, evidence, progress and the demo form are byte-for-byte unchanged.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const LP = path.join(__dirname, '..', '..', 'landing_page');
const read = (f) => fs.readFileSync(path.join(LP, f), 'utf8');
const CAD = 'https://cadence.quarterbackdev.com/login';

test('nav: compact and menu CTAs both read "Open Cadence ↗" and open Cadence', () => {
  for (const f of ['src/home-nav.html', 'index.html']) {
    const nav = read(f).match(/<nav class="qbh-nav"[\s\S]*?<\/nav>/)[0];
    const cta = nav.match(/<a [^>]*class="qbh-nav-cta"[^>]*>([^<]*)<\/a>/);
    assert.ok(cta, `${f}: compact CTA`);
    assert.equal(cta[1].trim(), 'Open Cadence ↗');
    assert.match(cta[0], new RegExp(`href="${CAD}"`));
    const menu = nav.match(/<a [^>]*class="qbh-btn qbh-btn-dark qbh-link"[^>]*>([^<]*)<\/a>/);
    assert.equal(menu[1].trim(), 'Open Cadence ↗');
    assert.match(menu[0], new RegExp(`href="${CAD}"`));
    assert.match(nav.match(/<div class="qbh-links"[\s\S]*?<\/div>/)[0], /<a href="#beta" class="qbh-link">Request demo<\/a>/, `${f}: the demo form stays reachable from the menu`);
  }
});

test('the Cadence section follows the logo strip, with the exact copy and the private-beta note', () => {
  const build = read('build.js');
  assert.match(build, /'home-logos', 'home-cadence', 'home-blueprint'/);
  const html = read('src/home-cadence.html');
  assert.match(html, /<p class="qbh-cad-label">Quarterback Cadence/);
  assert.match(html, /<h2 class="qbh-h2" id="cad-title">Does the pull request match the ask\?<\/h2>/);
  assert.match(html, /<p>Write down what the change needs to do\. Link a public GitHub pull request and review the diff against each requirement\.<\/p>/);
  assert.match(html, /href="https:\/\/cadence\.quarterbackdev\.com\/auth\/github\/login"[\s\S]*?Continue with GitHub\s*<\/a>/);
  assert.match(html, /Invited accounts only\./);
  assert.match(html, /<details>\s*<summary>See the change<\/summary>/);
  const idx = read('index.html');
  assert.ok(idx.indexOf('SECTION: HOME-LOGOS') < idx.indexOf('SECTION: HOME-CADENCE') && idx.indexOf('SECTION: HOME-CADENCE') < idx.indexOf('SECTION: HOME-BLUEPRINT'));
});

test('motion: the route draws on scroll-in, then the flag settles, with Login V2 timing; reduced motion = final state', () => {
  const build = read('build.js');
  assert.match(build, /'src\/scripts\/cadence\.js'/, 'the homepage loads the same-origin cadence.js');
  assert.match(read('index.html'), /<script src="\.\/src\/scripts\/cadence\.js" defer><\/script>/);
  const js = read('src/scripts/cadence.js');
  assert.match(js, /IntersectionObserver/);
  assert.match(js, /prefers-reduced-motion: reduce/);
  assert.match(js, /unobserve|disconnect/, 'runs once');
  const css = read('src/styles/home.css');
  assert.match(css, /--cad-ease: cubic-bezier\(\.2, \.8, \.2, 1\)/, 'Login V2 --ease-out');
  assert.match(css, /--cad-stagger: 130ms/, 'Login V2 stagger');
  assert.match(css, /\.qbh-cad\.is-in \.qbh-cad-route \{[^}]*animation: qbh-trace/);
  assert.match(css, /\.qbh-cad\.is-in \.qbh-cad-flag \{[^}]*animation: qbh-flag-settle/);
  assert.doesNotMatch(css, /:hover,:focus-within\) \.qbh-cad-route/, 'no hover-triggered drawing');
  const reduce = css.match(/@media \(prefers-reduced-motion: reduce\) \{[^@]*qbh-cad[^@]*\}/);
  assert.ok(reduce, 'a reduced-motion block for the Cadence section');
  assert.match(read('src/home-cadence.html'), /class="qbh-cad-row qbh-cad-gap"[\s\S]*class="qbh-cad-flag"/);
});

test('lime appears once, as the Cadence highlight token, and is only used through it', () => {
  const css = read('src/styles/home.css');
  const lime = css.split('\n').filter((l) => /#d5f63d/i.test(l));
  assert.deepEqual(lime, ['.qbh-cad { --cad-lime: #D5F63D; } /* Login V2 lime: Cadence section interactive highlights only (owner direction 2026-12-25) */']);
  for (const l of css.split('\n').filter((x) => /var\(--cad-lime\)/.test(x))) assert.match(l, /^\.qbh-cad[\s\S]*:(focus-visible|hover)/, `lime only on interactive states: ${l}`);
});

test('hero, coil, logo strip, evidence, progress and the demo form are unchanged', () => {
  const SHA = {
    'src/home-hero.html': '113fb6997e4537af53b067094a051979b75cd7d9eb76c675e60bd992b6bd00fb',
    'src/home-logos.html': '23a693bb40c7e8e4bc9740aa9ac00b1f24bcde01d7b78b1c0ac61eb89cd22660',
    'src/home-blueprint.html': '9e31662d79ba38da49d64751fb5a822399b9a9a6ca3b5714eecfc6db724b4b3a',
    'src/home-inspect.html': '3b1a8e3288b174a6026dacc1e7d422645aa93507d1a4c5fb370713c876fb3d68',
    'src/home-result.html': 'a59a70a89080e280f0dd7becb576b247cfd7f341997f6db8e970548b66f91934',
    'src/home-progress.html': 'a832a11945941a1b0276e703434316cccc607e8d039814fdaf624fed0bcbb75f',
    'src/beta-cta.html': '7a7804b4052458b6b388d9d0b39ccd79703338758923bb23e8fca718553b05a8',
    'src/footer.html': 'fecb09771f0f2834c08339919f76fb9a09ccf2b655253aa96fae530c6ba838c5',
    'src/orbit.svg.html': '08aff588d507dee7e8430f6609debd6bc64c6d5c75a6026f8f0ef7eff52b68ae',
    'src/scripts/interactions.js': '2d94693d3745fe7138aa21afb50bf5df0ef9dc69c29adbf7ad337ef5c76a86d5',
    'src/scripts/blueprint.js': 'c0cb21094f7fca753c4de312de275009a775eee04495e12c25c30fda1f487511',
    'src/scripts/evidence.js': '7f89e9cd5c8119ac2814e9e17e1827c9eca8adcdab44ba4a04756cc25482a5c7',
    'src/styles/signup.css': '2f1ae8c56585ffc5c76114f065a7f295a31d6b6078c69fba6327857f26232514',
  };
  for (const [f, h] of Object.entries(SHA)) assert.equal(crypto.createHash('sha256').update(read(f)).digest('hex'), h, `${f} changed`);
});
