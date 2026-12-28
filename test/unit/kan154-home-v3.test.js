/**
 * KAN-154 Quarterback homepage V3 (senior spec KAN-155..160, handoff 11269). Pure file checks: no network, no browser.
 *   KAN-155 hierarchy: one H1 "Call the play before you code.", the Cadence product label, the exact supporting line, the
 *           primary "Open Cadence ↗" to the Cadence login (same tab), "See how it works ↓" to #cadence, the private-beta
 *           notice under the actions; nav Cadence / Technology / Research / Developers / GitHub with exactly one
 *           high-emphasis Open Cadence action, outside the collapsible menu; Request demo leaves the nav; coil kept.
 *   KAN-156 the illustrative example: request v1 "Add safety stock", C3, the 10/10/0 → 100 + 20 = 120 numbers,
 *           PR #1 stock.py line 17 returning only the total, the reviewer's exact note, C3 marked Gap, the proposed change
 *           in a native disclosure with "Re-review needed"; valid Python before and after; always labelled.
 *   KAN-157 scoped files, six planes at the specified depths, perspective 1400px, smoothstep progress, pathLength=1
 *           connector, passive scroll + one rAF, IntersectionObserver gate, no wheel interception or idle loop.
 *   KAN-158 section order, unique ids, walkthrough copy, final CTA, metadata, JSON-LD branch, share image, cadence.js.
 *   KAN-159 no-JS fallback content, Skip example, aria-hidden decorative layers with nothing focusable inside.
 *   KAN-160 unsupported-claim guard, developers.html unchanged, untouched sections pinned.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const LP = path.join(__dirname, '..', '..', 'landing_page');
const read = (f) => fs.readFileSync(path.join(LP, f), 'utf8');
const exists = (f) => fs.existsSync(path.join(LP, f));
const CAD = 'https://cadence.quarterbackdev.com/login';
const noComments = (s) => s.replace(/<!--[\s\S]*?-->/g, '');
const text = (s) => noComments(s).replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#10;/g, '\n').replace(/\s+/g, ' ').trim();
const inner = (html) => text(html);
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

const ORDER = ['home-nav', 'home-hero', 'home-cadence-blueprint', 'home-cadence', 'home-logos', 'home-under-hood', 'home-blueprint', 'home-inspect', 'home-result', 'home-progress', 'home-final', 'beta-cta', 'footer'];

/* ───────────────────────── KAN-155: navigation ───────────────────────── */
describe('KAN-155 navigation', () => {
  for (const f of ['src/home-nav.html', 'index.html']) {
    test(`${f}: brand, Cadence, Technology, Research, Developers, GitHub`, () => {
      const nav = noComments(read(f)).match(/<nav class="qbh-nav"[\s\S]*?<\/nav>/)[0];
      assert.match(nav, /<a href="\.\/" class="qbh-brand">/);
      const links = [...nav.match(/<div class="qbh-links"[\s\S]*?<\/div>/)[0].matchAll(/<a ([^>]*)>([\s\S]*?)<\/a>/g)].map(([, a, t]) => [a.match(/href="([^"]*)"/)[1], inner(t)]);
      assert.deepEqual(links, [['#cadence', 'Cadence'], ['#open-run', 'Technology'], ['./research.html', 'Research'], ['./developers', 'Developers'], ['https://github.com/arshad8049/quarterback', 'GitHub']]);
    });
    test(`${f}: exactly one high-emphasis "Open Cadence ↗", outside the menu, same tab`, () => {
      const nav = noComments(read(f)).match(/<nav class="qbh-nav"[\s\S]*?<\/nav>/)[0];
      const ctas = [...nav.matchAll(/<a [^>]*>[^<]*Open Cadence[^<]*<\/a>/g)].map((m) => m[0]);
      assert.equal(ctas.length, 1, 'one Open Cadence action in the header');
      assert.match(ctas[0], /class="qbh-nav-cta"/);
      assert.match(ctas[0], new RegExp(`href="${CAD}"`));
      assert.doesNotMatch(ctas[0], /target=|aria-label=/, 'same tab; the accessible name is the visible text');
      assert.equal(inner(ctas[0]), 'Open Cadence ↗');
      const menu = nav.match(/<div class="qbh-links"[\s\S]*?<\/div>/)[0];
      assert.doesNotMatch(menu, /Open Cadence|Request demo|#beta/, 'no duplicate action and no demo link in the expanded menu');
      assert.match(nav, /<button class="qbh-nav-toggle"[^>]*aria-expanded="false"[^>]*aria-controls="qbh-links"/);
    });
  }
  test('the nav CTA shows at every width and sits beside the hamburger on phones', () => {
    const css = read('src/styles/home.css');
    assert.doesNotMatch(css, /^\.qbh-nav-cta \{ display: none; \}$/m, 'the CTA is no longer phone-only');
    assert.match(css, /\.qbh-nav-cta \{[^}]*display: inline-flex/);
  });
  test('anchors land below the sticky header', () => {
    const css = read('src/styles/home.css');
    const rule = css.match(/^\.qbh #run, [^{]*\{ scroll-margin-top: [^}]*\}/m);
    assert.ok(rule, 'scroll-margin rule');
    for (const id of ['#cadence', '#cadence-workflow', '#open-run', '#inspect', '#result', '#progress', '#beta']) assert.ok(rule[0].includes(`.qbh ${id}`), `${id} has scroll-margin-top`);
  });
});

/* ───────────────────────── KAN-155: hero ───────────────────────── */
describe('KAN-155 hero', () => {
  const hero = read('src/home-hero.html');
  test('the exact copy', () => {
    // owner 2026-12-26: simple, more technical copy; Cadence named as a new product; Quarterback kept as its own thing
    // KAN-162: the "New" badge became the atx/founders directory link (pinned in kan162-atx-founders.test.js)
    // owner 2026-12-28 (hero declutter): one short line under the H1; the kicker already names Quarterback Cadence
    assert.match(hero, /<p class="qbh-kicker"><span class="qbh-kicker-name">Quarterback Cadence<\/span>/);
    assert.equal(inner(hero.match(/<h1 id="hero-h" class="qbh-h1">[\s\S]*?<\/h1>/)[0]), 'Check the code against the plan.');
    assert.equal(inner(hero.match(/<p class="qbh-lead">[\s\S]*?<\/p>/)[0]), 'Write the requirements, then review the pull request against each one.');
  });
  test('actions: Open Cadence ↗ (login, same tab), See how it works ↓ (#cadence), then the beta notice outside the H1', () => {
    const actions = hero.match(/<div class="qbh-actions">[\s\S]*?<\/div>/)[0];
    const a = [...actions.matchAll(/<a ([^>]*)>([\s\S]*?)<\/a>/g)].map(([, at, t]) => [at.match(/href="([^"]*)"/)[1], inner(t), at]);
    assert.deepEqual(a.map(([h, t]) => [h, t]), [[CAD, 'Open Cadence ↗'], ['#cadence', 'See how it works ↓']]);
    assert.doesNotMatch(a[0][2], /target=/);
    // owner 2026-12-28 (hero declutter, Option 2): one primary button; "See how it works" is a quiet text link
    assert.match(a[0][2], /class="qbh-btn qbh-btn-light"/);
    assert.match(a[1][2], /class="qbh-textlink"/);
    assert.doesNotMatch(a[1][2], /qbh-btn/);
    const after = hero.slice(hero.indexOf(actions) + actions.length);
    assert.match(after, /<p class="qbh-beta-note">Private beta · invited accounts only<\/p>/);
    assert.doesNotMatch(hero.match(/<h1[\s\S]*?<\/h1>/)[0], /beta/i);
  });
  test('the coil is kept: markup and data hooks unchanged', () => {
    const coil = `<div class="qbh-coil-wrap" aria-hidden="true">
    <div class="qbh-coil-move" data-qbh-art-move>
      <div class="qbh-coil-pop" data-qbh-pin-pop>
        <canvas class="qbh-coil" data-qbh-coil width="380" height="600"></canvas>
      </div>
    </div>
  </div>`;
    assert.ok(hero.includes(coil));
    assert.match(hero, /<section class="qbh-hero" data-qbh-hero aria-labelledby="hero-h">/);
  });
  test('at most two faint play paths: decorative, hidden from assistive tech and pointer input', () => {
    const paths = hero.match(/<svg class="qbh-hero-plays"[\s\S]*?<\/svg>/);
    if (!paths) return;
    assert.match(paths[0], /aria-hidden="true"/);
    assert.match(paths[0], /focusable="false"/);
    assert.ok((paths[0].match(/<path /g) || []).length <= 2);
    assert.match(read('src/styles/home.css'), /\.qbh-hero-plays \{[^}]*pointer-events: none/);
  });
  test('type: 44–80px desktop, 32–40px phones, 1.04 line height', () => {
    const css = read('src/styles/home.css');
    assert.match(css, /\.qbh-h1 \{[^}]*font-size: clamp\(44px, [^,]+, 80px\)[^}]*line-height: 1\.04/);
    assert.match(css, /\.qbh-h1 \{ font-size: clamp\(32px, [^,]+, 40px\)/);
  });
  test('one H1 on the built homepage', () => {
    assert.equal((noComments(read('index.html')).match(/<h1\b/g) || []).length, 1);
  });
});

/* ───────────────────────── KAN-156/157: the blueprint story ───────────────────────── */
describe('KAN-156 the illustrative example', () => {
  const S = read('src/home-cadence-blueprint.html');
  const T = text(S);
  test('the section is #cadence with a unique data-cadence-story root', () => {
    assert.match(S, /<section [^>]*id="cadence"[^>]*data-cadence-story/);
    assert.equal((read('index.html').match(/data-cadence-story/g) || []).length, 1);
  });
  test('always labelled "Illustrative example"', () => {
    assert.match(S, /<span class="cbp-sample">Illustrative example<\/span>/);
  });
  test('request v1 with C3 and the exact numbers', () => {
    for (const s of ['Approved request · v1', 'Add safety stock', 'Show safety stock as a separate line in the reorder report.', 'two extra days', '10 units a day', '10 days lead time', '0 in stock', '100', '20', '120']) assert.ok(T.includes(s), `missing: ${s}`);
    assert.match(S, /data-cbp-anchor="c3"/);
  });
  test('PR #1 stock.py, line 17 returns only the total', () => {
    assert.ok(T.includes('PR #1'));
    assert.ok(T.includes('stock.py'));
    assert.match(S, /<span class="cbp-ln is-hit" data-line="17"[^>]*>    return \{<\/span>/);
    assert.match(S, /<span class="cbp-ln[^"]*" data-line="18"[^>]*>        "total": reorder_units,<\/span>/);
    assert.doesNotMatch(S.match(/<pre class="cbp-code" data-py="before">[\s\S]*?<\/pre>/)[0], /safety_units"/, 'the field is absent before');
  });
  test('the reviewer note, C3 marked Gap by the reviewer', () => {
    assert.ok(T.includes('The total includes the extra 20 units. The report doesn’t show them separately.'));
    assert.match(S, /class="cbp-state cbp-gap"[^>]*>Gap<\/span>/);
    assert.ok(/recorded by the reviewer/i.test(T));
  });
  test('the proposed change: native disclosure, the added line, "Re-review needed"', () => {
    const d = S.match(/<details class="cbp-fix">[\s\S]*?<\/details>/);
    assert.ok(d, 'details');
    assert.match(d[0], /<summary>See the proposed change<\/summary>/);
    assert.match(d[0], /\+        "safety_units": safety_units,/);
    assert.ok(text(d[0]).includes('Re-review needed'));
    assert.doesNotMatch(text(d[0]), /applied|passed|merged|fixed/i, 'never implies the code was applied or a test passed');
  });
  test('before and after snippets are valid Python', () => {
    const code = (attr) => {
      const pre = S.match(new RegExp(`<pre class="cbp-code" data-py="${attr}">([\\s\\S]*?)</pre>`))[1];
      let src = pre.replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
      if (attr === 'after') src = src.split('\n').map((l) => l.slice(1)).join('\n');   // drop the diff sign column
      return src;
    };
    for (const which of ['before', 'after']) {
      const src = code(which);
      assert.ok(src.trim().length > 0);
      let py = null;
      try { execFileSync('python3', ['--version'], { stdio: 'ignore' }); py = 'python3'; } catch { /* no python: bracket check below */ }
      const wrapped = 'SAFETY_DAYS = 2\n' + (which === 'after' ? 'def f(reorder_units, safety_units):\n' + src.split('\n').map((l) => '    ' + l.replace(/^    /, '')).join('\n') : src) + '\n';
      if (py) execFileSync(py, ['-c', 'import ast,sys; ast.parse(sys.stdin.read())'], { input: wrapped });
      const bal = (o, c) => (src.split(o).length - 1) === (src.split(c).length - 1);
      assert.ok(bal('{', '}') && bal('(', ')') && bal('[', ']'), `${which}: brackets balance`);
    }
  });
  test('no model verdict, automatic detection or test outcome in the example', () => {
    assert.doesNotMatch(T, /\b(passed|failing test|tests? pass|AI found|automatically (found|detected|flagged)|verdict|confidence|score)\b/i);
  });
});

describe('KAN-157 scroll depth: scoped, reversible, native scroll', () => {
  const CSS = read('src/styles/cadence-blueprint.css');
  const JS = read('src/scripts/cadence-blueprint.js');
  const S = read('src/home-cadence-blueprint.html');
  test('six registered planes from back to front at -300, -220, -110, 0, 110, 220', () => {
    const z = [...S.matchAll(/data-cbp-plane="(-?\d+)"/g)].map((m) => +m[1]);
    assert.deepEqual(z, [-300, -220, -110, 0, 110, 220]);
    assert.equal((S.match(/class="cbp-plane cbp-ui"/g) || []).length, 1, 'one filled plane');
  });
  test('perspective 1400px, preserve-3d groups, 500svh track (owner 2026-12-26: more scroll time), sticky frame', () => {
    assert.match(CSS, /perspective: 1400px/);
    assert.match(CSS, /transform-style: preserve-3d/);
    assert.match(CSS, /height: 500svh/);
    assert.match(CSS, /position: sticky/);
  });
  test('progress, smoothstep and the storyboard windows', () => {
    assert.match(JS, /t \* t \* \(3 - 2 \* t\)/);
    assert.match(JS, /S\(\.15, \.3\) \* \(1 - S\(\.85, 1\)\)/);
    assert.match(JS, /S\(\.3, \.5\) \* \(1 - S\(\.85, 1\)\)/);
    assert.match(JS, /S\(\.5, \.7\)/);
    assert.match(JS, /rotateX\(/); assert.match(JS, /rotateY\(/);
    assert.match(JS, /-5\b/); assert.match(JS, /-29\b/); assert.match(JS, /\.88\b/);
  });
  test('connector: pathLength=1, separate screen-space overlay', () => {
    assert.match(S, /<svg class="cbp-overlay"[^>]*aria-hidden="true"[^>]*>[\s\S]*?<path class="cbp-trace"[^>]*pathLength="1"/);
  });
  test('native scroll: passive listener, one rAF per dirty frame, offscreen gate, no wheel/touch interception', () => {
    assert.match(JS, /addEventListener\('scroll', [^,]+, \{ passive: true \}\)/);
    assert.match(JS, /requestAnimationFrame/);
    assert.match(JS, /IntersectionObserver/);
    assert.doesNotMatch(JS, /addEventListener\('(wheel|mousewheel|touchmove|touchstart)'/);
    assert.doesNotMatch(JS, /preventDefault|setInterval|scrollTo\(|scrollBy\(/);
    assert.doesNotMatch(JS, /data-bp/, 'does not touch the technical blueprint selectors');
  });
  test('fallback gates: width 900, height 620, reduced motion, qb-motion-off, fit check', () => {
    assert.match(JS, /min-width: 900px/);
    assert.match(JS, /min-height: 620px/);
    assert.match(JS, /prefers-reduced-motion: reduce/);
    assert.match(JS, /qb-motion-off/);
    assert.match(JS, /function fits\(/);
  });
  test('scoped: classes and ids are cbp-prefixed', () => {
    for (const [, id] of S.matchAll(/\sid="([^"]+)"/g)) assert.ok(id === 'cadence' || id.startsWith('cbp-'), `id ${id}`);
    for (const [, cls] of S.matchAll(/\sclass="([^"]+)"/g)) for (const c of cls.split(/\s+/)) assert.ok(/^(cbp-|is-)/.test(c), `class ${c}`);
    for (const sel of CSS.replace(/\/\*[\s\S]*?\*\//g, '').match(/[^{}]+(?=\{)/g)) {
      if (/^\s*(@|from|to|\d)/.test(sel)) continue;
      for (const part of sel.split(',')) assert.match(part.trim(), /^(\.qb-motion-off |html |\.qbh )?\.cbp|^\[data-cadence-story\]/, `unscoped selector: ${part.trim()}`);
    }
  });
});

/* ───────────────────────── KAN-159: fallbacks and accessibility ───────────────────────── */
describe('KAN-159 fallbacks', () => {
  const S = read('src/home-cadence-blueprint.html');
  test('"Skip example" jumps to #cadence-workflow', () => {
    assert.match(S, /<a class="cbp-skip" href="#cadence-workflow">Skip example<\/a>/);
  });
  test('decorative layers are aria-hidden with nothing focusable inside', () => {
    const deco = [...S.matchAll(/<(div|svg) [^>]*aria-hidden="true"[^>]*>/g)];
    assert.ok(deco.length >= 6);
    for (const m of S.matchAll(/<div class="cbp-plane cbp-deco"[\s\S]*?<\/div>/g)) {
      assert.match(m[0], /aria-hidden="true"/);
      assert.doesNotMatch(m[0], /<a |<button|tabindex="0"|<input|<summary/);
    }
  });
  test('without JavaScript the story is a normal-flow read: request, diff, note, fix, link', () => {
    const T = text(S);
    const order = ['Show safety stock as a separate line', 'stock.py', 'The total includes the extra 20 units', 'See the proposed change', 'Open Cadence ↗'];
    let at = -1;
    for (const s of order) { const i = T.indexOf(s, at + 1); assert.ok(i > at, `${s} in order`); at = i; }
    const css = read('src/styles/cadence-blueprint.css');
    assert.match(css, /\.cbp-story:not\(\.is-3d\) \.cbp-deco[^{]*\{[^}]*display: none/, 'decorative planes only in 3D mode');
  });
  test('the caption list is not a live region', () => {
    assert.doesNotMatch(S, /aria-live|role="status"|role="alert"/);
  });
});

/* ───────────────────────── KAN-158: page assembly, walkthrough, metadata ───────────────────────── */
describe('KAN-158 page order and walkthrough', () => {
  test('build.js homepage order', () => {
    const m = read('build.js').match(/file: 'index\.html'[\s\S]*?sections: \[([^\]]*)\]/);
    assert.deepEqual(m[1].split(',').map((s) => s.trim().replace(/'/g, '')), ORDER);
  });
  test('built homepage follows the order', () => {
    const idx = read('index.html');
    const at = ORDER.map((s) => idx.indexOf(`SECTION: ${s.toUpperCase()} →`));
    at.forEach((v, i) => assert.ok(v > (i ? at[i - 1] : -1), `${ORDER[i]} in order`));
  });
  test('unique ids on the built homepage', () => {
    const ids = [...noComments(read('index.html')).matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    const dup = ids.filter((v, i) => ids.indexOf(v) !== i);
    assert.deepEqual(dup, []);
    for (const id of ['cadence', 'cadence-workflow', 'open-run', 'inspect', 'result', 'progress', 'beta', 'beta-form', 'email', 'stack', 'form-feedback', 'form-status']) assert.ok(ids.includes(id), `#${id}`);
  });
  test('the walkthrough: heading, four steps, Open Cadence', () => {
    const W = read('src/home-cadence.html');
    assert.match(W, /<section [^>]*id="cadence-workflow"/);
    assert.doesNotMatch(W, /id="cadence"/);
    assert.equal(inner(W.match(/<h2[^>]*>[\s\S]*?<\/h2>/)[0]), 'From the request to the next revision.');
    const steps = [...W.matchAll(/<li class="qbh-flow-step">[\s\S]*?<h3[^>]*>([\s\S]*?)<\/h3>\s*<p>([\s\S]*?)<\/p>/g)].map(([, h, p]) => [inner(h), inner(p)]);
    assert.deepEqual(steps, [
      ['Write the request', 'Save what should change and what must stay the same.'],
      ['Link the PR', 'Connect a public GitHub pull request to the approved version.'],
      ['Review the evidence', 'Read the diff alongside each requirement. Record what you checked and what remains open.'],
      ['Check the fix', 'Review the next commit against the same request.'],
    ]);
    assert.match(W, new RegExp(`<a class="qbh-btn qbh-btn-dark" href="${CAD}">Open Cadence ↗</a>`));
    for (const m of W.matchAll(/href="https:\/\/cadence\.quarterbackdev\.com\/auth\/github\/login"[^>]*>([\s\S]*?)<\/a>/g)) assert.match(inner(m[1]), /Continue with GitHub/);
  });
  test('the final CTA, then the demo form', () => {
    const F = read('src/home-final.html');
    assert.equal(inner(F.match(/<h2[^>]*>[\s\S]*?<\/h2>/)[0]), 'Review your own pull request.');
    assert.match(F, new RegExp(`href="${CAD}"[^>]*>Open Cadence ↗</a>`));
    assert.match(F, /href="#beta"[^>]*>Request a guided demo<\/a>/);
  });
  test('the technical section is introduced as "Under the hood of Quarterback"', () => {
    const U = read('src/home-under-hood.html');
    assert.match(U, /Under the hood of Quarterback/);
    assert.doesNotMatch(U, /\sid="/, 'no new anchor competes with #open-run');
  });
  test('cadence.js: no longer loaded; its once-only animation rules are gone', () => {
    assert.doesNotMatch(read('build.js'), /src\/scripts\/cadence\.js/);
    assert.doesNotMatch(read('index.html'), /scripts\/cadence\.js/);
    assert.doesNotMatch(read('src/styles/home.css'), /qbh-cad\.is-(armed|in)/);
  });
  test('the new CSS and deferred JS load on the homepage only', () => {
    const idx = read('index.html'), dev = read('developers.html');
    assert.match(idx, /<link rel="stylesheet" href="\.\/src\/styles\/cadence-blueprint\.css">/);
    assert.match(idx, /<script src="\.\/src\/scripts\/cadence-blueprint\.js" defer><\/script>/);
    assert.doesNotMatch(dev, /cadence-blueprint/);
  });
});

describe('KAN-158 metadata', () => {
  const idx = read('index.html');
  const meta = (attr, name) => (idx.match(new RegExp(`<meta ${attr}="${name}"\\s+content="([^"]*)"`)) || [])[1];
  const T = 'Quarterback Cadence | Review GitHub pull requests against requirements';
  const D = 'Write down what a change should do. Link a public GitHub pull request and compare its diff with your approved requirements in Cadence.';
  test('title, description, social title and description', () => {
    assert.match(idx, new RegExp(`<title>${T.replace(/\|/g, '\\|')}</title>`));
    assert.equal(meta('name', 'description'), D);
    assert.equal(meta('property', 'og:title'), T); assert.equal(meta('property', 'og:description'), D);
    assert.equal(meta('name', 'twitter:title'), T); assert.equal(meta('name', 'twitter:description'), D);
    assert.match(idx, /<link rel="canonical" href="https:\/\/quarterbackdev\.com\/">/);
  });
  test('a dedicated 1200×630 share image with the specified alt', () => {
    assert.equal(meta('property', 'og:image'), 'https://quarterbackdev.com/og-cadence.png');
    assert.equal(meta('name', 'twitter:image'), 'https://quarterbackdev.com/og-cadence.png');
    assert.equal(meta('property', 'og:image:alt'), 'Quarterback Cadence shows an approved requirement beside a pull request.');
    const png = fs.readFileSync(path.join(LP, 'og-cadence.png'));
    assert.equal(png.readUInt32BE(16), 1200); assert.equal(png.readUInt32BE(20), 630);
    assert.ok(png.length < 300 * 1024, 'share image under 300 KB');
  });
  test('JSON-LD: Cadence as a web app, without the CLI-only Ubuntu requirement', () => {
    const ld = JSON.parse(idx.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
    assert.equal(ld['@type'], 'WebApplication');
    assert.equal(ld.name, 'Quarterback Cadence');
    assert.equal(ld.url, 'https://quarterbackdev.com/');
    assert.ok(!('operatingSystem' in ld) || !/ubuntu/i.test(ld.operatingSystem));
  });
  test('developers.html is byte-for-byte the baseline (metadata preserved)', () => {
    assert.equal(sha(read('developers.html')), '139bcb9a3ab1c21e0d6ac02d41302e13c4ccd13415d7b2aab0ab1551c823ab52');
  });
});

/* ───────────────────────── KAN-160: truth and scope ───────────────────────── */
describe('KAN-160 truth and scope', () => {
  const NEW = ['src/home-hero.html', 'src/home-cadence-blueprint.html', 'src/home-cadence.html', 'src/home-under-hood.html', 'src/home-final.html'];
  test('no unsupported product claims in the new homepage copy', () => {
    const BAD = /\b(AI[- ]review(s|ed)?|AI[- ]powered|automatically (generates?|detects?|finds?|reviews?|writes?)|private repo(sitor(y|ies))?s? supported|supports private|runs your (code|tests)|executes|writes to your repo|sign up (now|free)|open to everyone|catch(es)? every|guarantee)/i;
    for (const f of NEW) assert.doesNotMatch(text(read(f)), BAD, f);
  });
  test('no public-signup claim: the restricted-beta notice stays', () => {
    assert.match(text(read('index.html')), /Private beta · invited accounts only/);
  });
  test('no new third-party scripts, remote fonts or autoplay media on the homepage', () => {
    const idx = noComments(read('index.html'));
    for (const [, src] of idx.matchAll(/<script [^>]*src="([^"]+)"/g)) assert.match(src, /^\.\/src\/scripts\//);
    assert.doesNotMatch(idx, /fonts\.googleapis|<video|autoplay/);
  });
  test('untouched sections and scripts are byte-for-byte unchanged', () => {
    const SHA = {
      'src/home-logos.html': '23a693bb40c7e8e4bc9740aa9ac00b1f24bcde01d7b78b1c0ac61eb89cd22660',
      'src/home-blueprint.html': '9e31662d79ba38da49d64751fb5a822399b9a9a6ca3b5714eecfc6db724b4b3a',
      'src/home-inspect.html': '3b1a8e3288b174a6026dacc1e7d422645aa93507d1a4c5fb370713c876fb3d68',
      'src/home-result.html': 'a59a70a89080e280f0dd7becb576b247cfd7f341997f6db8e970548b66f91934',
      'src/home-progress.html': 'a832a11945941a1b0276e703434316cccc607e8d039814fdaf624fed0bcbb75f',
      'src/beta-cta.html': '7a7804b4052458b6b388d9d0b39ccd79703338758923bb23e8fca718553b05a8',
      'src/footer.html': 'fecb09771f0f2834c08339919f76fb9a09ccf2b655253aa96fae530c6ba838c5',
      'src/orbit.svg.html': '08aff588d507dee7e8430f6609debd6bc64c6d5c75a6026f8f0ef7eff52b68ae',
      'src/scripts/interactions.js': 'c70eb9590f7ade677d9f4dffe36b039b4b24967977bef401646c131ece7146a6',
      'src/scripts/blueprint.js': 'c0cb21094f7fca753c4de312de275009a775eee04495e12c25c30fda1f487511',
      'src/scripts/evidence.js': '7f89e9cd5c8119ac2814e9e17e1827c9eca8adcdab44ba4a04756cc25482a5c7',
      'src/styles/signup.css': '2f1ae8c56585ffc5c76114f065a7f295a31d6b6078c69fba6327857f26232514',
    };
    for (const [f, h] of Object.entries(SHA)) assert.equal(sha(read(f)), h, `${f} changed`);
  });
});

describe('KAN-154 review-request defects (11274 "Remaining defects")', () => {
  test('the trace runs through the band between the code panel and the reviewer note, not across the note label', () => {
    const J = read('src/scripts/cadence-blueprint.js');
    // the band is measured on the flat interface: halfway between the bottom of the code panel and the top of the note
    assert.match(J, /const band = \(code\.y \+ code\.h \+ note\.y\) \/ 2;/);
    // C3 → into the band (curve) → along the band (straight) → up to line 17 → down to the note
    assert.match(J, /trace\.setAttribute\('d', `M[^`]*C[^`]*L[^`]*C[^`]*C[^`]*`\)/);
  });
  test('the step-04 flag icon is drawn at a readable size: viewBox cropped to the glyph, 20px or larger', () => {
    const H = read('src/home-cadence.html'), C = read('src/styles/home-v3.css');
    assert.match(H, /<svg class="qbh-flow-flag" viewBox="22 14 54 70"/);
    const m = C.match(/\.qbh-flow-flag \{[^}]*height: (\d+)px/);
    assert.ok(m && +m[1] >= 20, 'flag height >= 20px');
  });
});

describe('owner 2026-12-26: more blueprint in the Cadence story, more scroll time', () => {
  const S = read('src/home-cadence-blueprint.html'), CSS = read('src/styles/cadence-blueprint.css'), J = read('src/scripts/cadence-blueprint.js');
  const plane = (z) => S.match(new RegExp(`data-cbp-plane="${z}"[\\s\\S]*?</svg>`))[0];
  test('the track is 500svh (was 320svh): each storyboard window gets about 1.56x the scroll', () => {
    assert.match(CSS, /\.cbp-story\.is-3d \.cbp-track \{ height: 500vh; height: 500svh; \}/);
    assert.doesNotMatch(CSS + S + J, /320svh/);
  });
  test('the front sheet carries registration crosses, minor ticks, grid references and a title block', () => {
    const b = plane(220);
    assert.match(b, /class="cbp-cross"/);
    assert.match(b, /class="cbp-tick cbp-minor"/);
    const refs = [...b.matchAll(/<text class="cbp-ref"[^>]*>([^<]+)<\/text>/g)].map((m) => m[1]);
    assert.ok(refs.length >= 10, `grid references: ${refs.length}`);
    assert.match(b, /<g class="cbp-titleblock"><rect /);
    // its labels are HTML on the same plane: Chrome skips small SVG text on these tilted layers
    assert.match(S, /data-cbp-plane="220"[\s\S]*?<\/svg><p class="cbp-tb">(<span>[^<]+<\/span>){4}<\/p>/);
  });
  test('a dimension bracket on the return block, and callouts in the screen-space overlay beside the markers', () => {
    assert.match(plane(110), /data-cbp-shape="dim-blk"/);
    assert.match(J, /shape\('dim-blk'\)\.setAttribute\('d'/);
    const ov = S.match(/<svg class="cbp-overlay"[\s\S]*?<\/svg>/)[0];
    for (const t of ['c3', 'l17']) assert.match(ov, new RegExp(`<text class="cbp-tag" data-cbp-tag="${t}">`), t);
    assert.match(J, /tags\.forEach\(\(t, n\) => \{ t\.setAttribute\('x'/);
  });
  test('blueprint text is drawn, not stroked, in neutral grey', () => {
    assert.match(CSS, /\.cbp-story\.is-3d \.cbp-svg text \{[^}]*fill: rgba\(240, 240, 240, [.\d]+\);[^}]*stroke: none;/);
  });
  test('the added labels make no product claims', () => {
    const labels = [...S.matchAll(/<(?:text|span)[^>]*>([^<]+)<\/(?:text|span)>/g)].map((m) => m[1]).join(' ');
    assert.doesNotMatch(labels, /\b(passed|verdict|score|confidence|AI|detected|found)\b/i);
  });
});

describe('owner 2026-12-26: Cadence card art in the walkthrough, subtle', () => {
  const H = read('src/home-cadence.html'), C = read('src/styles/home-v3.css');
  const steps = [...H.matchAll(/<li class="qbh-flow-step">([\s\S]*?)<\/li>/g)].map((m) => m[1]);
  test('each step has a tab in a Cadence tone and one small decorative tile from the login vectors', () => {
    assert.equal(steps.length, 4);
    const tones = steps.map((s) => (s.match(/<span class="qbh-flow-tab" data-tone="(\w+)"/) || [])[1]);
    assert.deepEqual(tones, ['lime', 'lavender', 'mint', 'peach']);
    for (const s of steps) {
      const t = s.match(/<svg class="qbh-flow-tile"[^>]*>/);
      assert.ok(t, 'tile');
      assert.match(t[0], /aria-hidden="true"/); assert.match(t[0], /focusable="false"/); assert.match(t[0], /viewBox="0 0 96 96"/);
    }
    assert.match(steps[0], /M26 58c6-14 16-12 24-16s10-12 18-18/, 'play diagram');
    assert.match(steps[1], /M50 22h8c6 0 10 4 10 10v24/, 'pull request');
    assert.match(steps[2], />3<\/tspan>[\s\S]*>4<\/tspan>/, '3/4 criteria');
    assert.match(steps[3], /M39 48l6 6 12-13/, 'goalpost check');
  });
  test('the Cadence colours are tokens on the walkthrough only, and the tabs are softened, not full strength', () => {
    const tok = C.match(/\.qbh-flow \{ (--qbh-c-[^}]*)\}/);
    assert.ok(tok, 'token rule');
    for (const [k, v] of [['lime', '#d5f63d'], ['lavender', '#b5a0ff'], ['mint', '#88e4cf'], ['peach', '#ffc5b2']]) assert.match(tok[1].toLowerCase(), new RegExp(`--qbh-c-${k}: ${v};`));
    assert.match(C, /\.qbh-flow-tab \{[^}]*background: color-mix\(in srgb, var\(--tone\) (\d+)%, var\(--paper\)\)/);
    const pct = +C.match(/color-mix\(in srgb, var\(--tone\) (\d+)%, var\(--paper\)\)/)[1];
    assert.ok(pct <= 60, `tab tint ${pct}% <= 60%`);
    assert.match(C, /\.qbh-flow-tile \{[^}]*width: (4\d|5\d|6[0-4])px/, 'tile 40-64px');
  });
  test('the tiles do not animate under reduced motion', () => {
    assert.match(C, /@media \(prefers-reduced-motion: reduce\) \{[^}]*\.qbh-flow-tile[^}]*\{[^}]*transition: none/);
  });
});

describe('owner 2026-12-26: card tiles on the story captions and a faint hint beside the coil', () => {
  const S = read('src/home-cadence-blueprint.html'), CB = read('src/styles/cadence-blueprint.css');
  const HE = read('src/home-hero.html'), HC = read('src/styles/home.css');
  test('each of the six captions opens with one small decorative tile, no text inside it', () => {
    const caps = [...S.matchAll(/<li class="cbp-cap[^"]*">([\s\S]*?)<\/li>/g)].map((m) => m[1]);
    assert.equal(caps.length, 6);
    for (const c of caps) {
      const t = c.match(/^<h3 class="cbp-cap-h"><svg class="cbp-tile" width="26" height="26" viewBox="0 0 96 96" aria-hidden="true" focusable="false">([\s\S]*?)<\/svg>/);
      assert.ok(t, 'tile first in the heading');
      assert.doesNotMatch(t[1], /<text/, 'no text in the tile (headings read the same)');
    }
    assert.match(CB, /\.cbp-tile \{[^}]*width: (2\d|3\d)px/, 'tile 20-39px');
  });
  test('the coil hint is a ring of card tiles: decorative, outside the coil markup, hidden until the script runs', () => {
    const h = HE.match(/<div class="qbh-coil-hints" aria-hidden="true">([\s\S]*?)<\/div>/);
    assert.ok(h);
    assert.ok((h[1].match(/<svg class="qbh-hint-tile" width="40" height="40" viewBox="0 0 96 96" focusable="false">/g) || []).length >= 6, '6+ tiles');
    assert.match(HC, /\.qbh-coil-hints \{[^}]*display: none/, 'hidden without the script');
    assert.match(HC, /\.qbh-coil-hints\.is-on \{ display: block; \}/);
    assert.match(HC, /@media \(max-width: 899px\) \{[^}]*\.qbh-coil-hints\.is-on \{ display: none; \}/);
  });
});

describe('tiles carry their own size (a stale or missing stylesheet must not blow them up: preview incident 26 Dec)', () => {
  test('every tile SVG has width and height attributes', () => {
    for (const f of ['src/home-hero.html', 'src/home-cadence-blueprint.html', 'src/home-cadence.html', 'index.html']) {
      const tiles = [...read(f).matchAll(/<svg class="(?:qbh-hint-tile|cbp-tile|qbh-flow-tile)"[^>]*>/g)].map((m) => m[0]);
      assert.ok(tiles.length > 0, f);
      for (const t of tiles) assert.match(t, /\swidth="\d+" height="\d+"/, `${f}: ${t.slice(0, 60)}`);
    }
  });
});

describe('owner 2026-12-26: revolving tiles, no dotted lines, Cadence as a new product beside its own Quarterback', () => {
  const HE = read('src/home-hero.html'), HC = read('src/styles/home.css'), IX = read('src/scripts/interactions.js');
  const TJ = exists('src/scripts/hero-tiles.js') ? read('src/scripts/hero-tiles.js') : '';
  test('no dotted lines around the coil: the play paths are gone and the coil draws no dashed spine, orbit or ticks', () => {
    assert.doesNotMatch(HE, /qbh-hero-plays/);
    assert.doesNotMatch(HC, /qbh-hero-plays/);
    const coil = IX.slice(IX.indexOf('const coil = document.querySelector'));
    assert.doesNotMatch(coil, /setLineDash|const spine|const orbit/);
  });
  test('the tiles revolve: one rAF loop, paused off screen and in hidden tabs, still under reduced motion and qb-motion-off', () => {
    assert.match(read('build.js'), /'src\/scripts\/hero-tiles\.js'/);
    assert.match(TJ, /requestAnimationFrame/);
    assert.match(TJ, /IntersectionObserver/);
    assert.match(TJ, /document\.hidden/);
    assert.match(TJ, /prefers-reduced-motion: reduce/);
    assert.match(TJ, /qb-motion-off/);
    assert.match(TJ, /zIndex = /, 'tiles pass in front of and behind the coil');
    assert.doesNotMatch(TJ, /setInterval|addEventListener\('(wheel|touchmove)'/);
    const period = +(TJ.match(/const PERIOD = (\d+);/) || [])[1];
    assert.ok(period >= 24000, `one revolution >= 24s (calm), got ${period}`);
    const top = +(TJ.match(/const MAX_OPACITY = ([.\d]+);/) || [])[1];
    assert.ok(top > 0 && top <= 0.85, `max opacity ${top}`);
  });
  test('KAN-162: the kicker link stays quiet: no pill, glow or animation on it', () => {
    assert.doesNotMatch(HC, /\.qbh-new \{/);
    assert.doesNotMatch((HC.match(/\.qbh \.qbh-hero a\.qbh-atx:not\(#qbh-none\) \{[^}]*\}/) || ['x'])[0], /animation|background|box-shadow|border-radius: 999/);
    assert.match(HC, /\.qbh \.qbh-hero a\.qbh-atx:not\(#qbh-none\) \{/);
  });
  test('Quarterback keeps its own identity: the Quarterback CLI has its own section below the hero, reached from the nav', () => {
    // owner 2026-12-28 (hero declutter, Option 2): the hero's Quarterback line moved below the fold, where the
    // "Under the hood" section already introduces the original Quarterback CLI; the nav's Technology link goes there
    assert.doesNotMatch(HE, /qbh-hero-family|href="#open-run"/);
    assert.match(read('src/home-under-hood.html'), /the original Quarterback CLI/);
    assert.match(read('src/home-nav.html'), /href="#open-run"[^>]*>Technology</);
    assert.doesNotMatch(inner(HE.match(/<h1[\s\S]*?<\/h1>/)[0]), /Quarterback/, 'the headline is about the job, not a merged brand');
  });
});
