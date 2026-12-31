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
 *   KAN-164 (product preview) supersedes several of these rulings; every changed assertion says so in a comment.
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
    // KAN-164 supersedes the owner 2026-12-26/28 copy: product-preview eyebrow, AI review against the approved contract
    // KAN-164 11488 supersedes the product-preview copy: one question, one supporting line; phones get their own eyebrow/headline
    assert.match(hero, /<p class="qbh-kicker"><span class="qbh-v-d">Cadence · Product preview<\/span><span class="qbh-v-m">Cadence · AI code review preview<\/span><\/p>/);
    assert.match(hero, /<h1 id="hero-h" class="qbh-h1"><span class="qbh-v-d">Did the code do everything you asked\?<\/span><span class="qbh-v-m">What did the patch miss\?<\/span><\/h1>/);
    assert.equal(inner(hero.match(/<p class="qbh-lead">[\s\S]*?<\/p>/)[0]), 'AI code review compares the patch with the contract you approved.');
  });
  test('actions: See the AI review ↓ (#ai-review), Open Cadence ↗ (login, same tab), then the beta notice outside the H1', () => {
    // KAN-164 supersedes "Open Cadence ↗, See how it works ↓ (#cadence)": the primary action jumps to the C3 finding
    const actions = hero.match(/<div class="qbh-actions">[\s\S]*?<\/div>/)[0];
    const a = [...actions.matchAll(/<a ([^>]*)>([\s\S]*?)<\/a>/g)].map(([, at, t]) => [at.match(/href="([^"]*)"/)[1], inner(t), at]);
    // KAN-164 11488 supersedes the two actions: one action; Open Cadence stays in the nav; the CLI link moves to evidence/nav
    assert.deepEqual(a.map(([h, t]) => [h, t]), [['#ai-review', 'See what slipped through ↓']]);
    const after = hero.slice(hero.indexOf(actions) + actions.length);
    assert.match(after, /<p class="qbh-beta-note">Private beta by invitation\. AI drafting and review are in development\.<\/p>/);
    assert.match(read('src/home-nav.html'), new RegExp(`<a href="${CAD.replace(/[.\/]/g, '\\$&')}" class="qbh-nav-cta">Open Cadence ↗</a>`));
    assert.doesNotMatch(hero.match(/<h1[\s\S]*?<\/h1>/)[0], /beta/i);
  });
  test('the coil is kept: markup and data hooks unchanged', () => {
    // KAN-164 11488 supersedes the decorative wrapper: the coil now carries the play and links to the finding; hooks unchanged
    assert.match(hero, /<span class="qbh-coil-move" data-qbh-art-move>\s*<span class="qbh-coil-pop" data-qbh-pin-pop>/);
    assert.match(hero, /<canvas class="qbh-coil" data-qbh-coil width="380" height="600" aria-hidden="true"><\/canvas>/);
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
  test('always labelled "Illustrative AI review · Product preview"', () => {
    // KAN-164 supersedes the "Illustrative example" pill: one persistent product-preview label in the story head
    assert.match(S, /<p class="cbp-ptag">Illustrative AI review · Product preview<\/p>/);
    assert.ok(S.indexOf('cbp-ptag') < S.indexOf('cbp-stage'), 'the label sits in the sticky head, outside the planes');
  });
  test('the request, the approved contract v1 with C3, and the exact numbers', () => {
    // KAN-164 supersedes "Approved request · v1 / Add safety stock": a prompt, then the contract AI drafts and the developer approves
    for (const s of ['Keep two extra days of stock', 'Include them in the reorder quantity', 'separately', 'Approved by developer · v1', 'Reserve two days of demand.', 'Include that reserve in the reorder total.', 'Return the reserve separately as safety_units .', '10/day × 10 days = 100', '10/day × 2 days = 20', '100 + 20 − 0 = 120']) assert.ok(T.includes(s), `missing: ${s}`);
    assert.match(S, /<li class="cbp-row" data-c="3">/);
  });
  test('PR #1 revision A, stock.py: lines 17–19 return only the total', () => {
    assert.ok(T.includes('PR #1 · revision A'));
    assert.ok(T.includes('stock.py'));
    assert.match(S, /<span class="cbp-ln" data-line="17"><span class="cbp-sign"> <\/span><span class="cbp-src">    return \{<\/span><\/span>/);
    assert.match(S, /<span class="cbp-ln" data-line="18"><span class="cbp-sign"> <\/span><span class="cbp-src">        "total": reorder_units,<\/span><\/span>/);
    assert.doesNotMatch(S.match(/<pre class="cbp-code cbp-diff" data-py="before">[\s\S]*?<\/pre>/)[0], /safety_units"/, 'the field is absent in revision A');
  });
  test('the AI finding on C3: exact copy, citation, expected and actual, reviewer decision open', () => {
    // KAN-164 supersedes the reviewer-note climax ("C3 recorded by the reviewer" / Gap): the AI finding is the centrepiece
    const F = text(S.match(/<article class="cbp-finding" id="ai-review"[\s\S]*?<\/article>/)[0]);
    // KAN-164 11488 supersedes "The report is incomplete." with "The report is missing a field."
    for (const s of ['AI review · C3 · At risk', 'The total is right. The report is missing a field.', 'The calculation includes 20 reserve units, but the return value only contains total. A caller can’t display the reserve separately.', 'stock.py · L17–19', '{"total":120,"safety_units":20}', '{"total":120}', 'Reviewer decision · Open']) assert.ok(F.includes(s), `finding: ${s}`);
  });
  test('the hand-off brief is a native disclosure; revision B adds one line; nothing implies it was applied, passed or merged', () => {
    // KAN-164 supersedes "See the proposed change" / "Re-review needed": a local agent brief and a re-reviewed revision B
    const d = S.match(/<details class="cbp-hand">[\s\S]*?<\/details>/);
    assert.ok(d, 'details');
    assert.match(d[0], /<summary>Hand off to your agent<\/summary>/);
    assert.ok(text(d[0]).includes('Nothing is sent to GitHub or to an agent from this page.'));
    const h = S.match(/<section class="cbp-hunk"[\s\S]*?<\/section>/)[0];
    assert.match(h, /<span class="cbp-sign">\+<\/span><span class="cbp-src">        "safety_units": safety_units,<\/span>/);
    for (const s of ['AI review · Missing field addressed', 'Reviewer decision · Open', 'Tests · Not run', 'Same contract. New commit. See what changed.']) assert.ok(text(h).includes(s), s);
    assert.doesNotMatch(text(d[0]) + ' ' + text(h), /applied|passed|merged|\bfixed\b/i, 'never implies the code was applied, merged or a test passed');
  });
  test('before and after snippets are valid Python', () => {
    // KAN-164: the before block is a unified diff; only new-file lines (data-line) are code, signs and gap labels are not
    const code = (attr) => {
      const pre = S.match(new RegExp(`<pre class="cbp-code[^"]*" data-py="${attr}">([\\s\\S]*?)</pre>`))[1];
      const lines = [...pre.matchAll(/<span class="cbp-ln[^"]*" data-line="\d+"[^>]*>[\s\S]*?<span class="cbp-src">([^<]*)<\/span><\/span>/g)].map((m) => m[1]);
      return lines.join('\n').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
    };
    for (const which of ['before', 'after']) {
      const src = code(which);
      assert.ok(src.trim().length > 0);
      let py = null;
      try { execFileSync('python3', ['--version'], { stdio: 'ignore' }); py = 'python3'; } catch { /* no python: bracket check below */ }
      const wrapped = which === 'after' ? 'def f(reorder_units, safety_units):\n' + src + '\n' : src + '\n';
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
  test('six planes at the KAN-164 depths: grid -90, request -45, patch 0, hunk +30, slip +55, finding +90', () => {
    // KAN-164 supersedes the KAN-157 depths (-300, -220, -110, 0, 110, 220) and the single filled plane
    const z = [...S.matchAll(/data-cbp-plane="(-?\d+)"/g)].map((m) => +m[1]);
    assert.deepEqual([...z].sort((a, b) => a - b), [-90, -45, 0, 30, 55, 90]);
    assert.equal((S.match(/class="cbp-plane cbp-deco"/g) || []).length, 1, 'one decorative plane (the drafting grid); every other plane is functional');
  });
  test('perspective 1400px, preserve-3d groups, 600svh track, sticky frame', () => {
    // KAN-164 supersedes the 500svh track (six beats need more scroll)
    assert.match(CSS, /perspective: 1400px/);
    assert.match(CSS, /transform-style: preserve-3d/);
    assert.match(CSS, /height: 600svh/);
    assert.match(CSS, /position: sticky/);
  });
  test('progress, smoothstep and the storyboard windows', () => {
    // KAN-164 supersedes the KAN-157 windows and tilt: yaw starts near 11° and settles near 2° for reading
    assert.match(JS, /t \* t \* \(3 - 2 \* t\)/);
    assert.match(JS, /const yaw = 11 - 9 \* settle/);
    assert.match(JS, /rotateX\(/); assert.match(JS, /rotateY\(/);
    assert.match(JS, /const c1 = S\(0\.45, 0\.49\), c2 = S\(0\.49, 0\.53\), c3 = S\(0\.55, 0\.6\)/, 'C1, C2, then C3 for the longest beat');
  });
  test('connectors: pathLength=1, separate screen-space overlay, blue for correspondence and amber for the gap', () => {
    // KAN-164 supersedes the single monochrome trace
    const ov = S.match(/<svg class="cbp-overlay"[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/svg>/);
    assert.ok(ov);
    for (const k of ['c1', 'c2']) assert.match(ov[0], new RegExp(`<path class="cbp-path cbp-blue" data-k="${k}" pathLength="1"`));
    assert.match(ov[0], /<path class="cbp-path cbp-amber" data-k="c3" pathLength="1"/);
  });
  test('native scroll: passive listener, one rAF per dirty frame, offscreen gate, no wheel/touch interception', () => {
    assert.match(JS, /addEventListener\('scroll', [^,]+, \{ passive: true \}\)/);
    assert.match(JS, /requestAnimationFrame/);
    assert.match(JS, /IntersectionObserver/);
    assert.doesNotMatch(JS, /addEventListener\('(wheel|mousewheel|touchmove|touchstart)'/);
    assert.doesNotMatch(JS, /setInterval|scrollBy\(/);
    // KAN-164 supersedes "no scrollTo / preventDefault": the only programmatic scroll is the direct jump to a beat
    // (#ai-review, the step rail, Replay), and the only preventDefault is on those in-page anchor clicks
    assert.equal((JS.match(/scrollTo\(/g) || []).length, 2, 'scrollTo only inside scrollNow (with its fallback)');
    assert.equal((JS.match(/preventDefault\(/g) || []).length, 1, 'one preventDefault: the in-page anchor jump');
    assert.match(JS, /a\[href\^="#"\]/);
    assert.doesNotMatch(JS, /data-bp/, 'does not touch the technical blueprint selectors');
  });
  test('fallback gates: width 900, height 620, reduced motion, qb-motion-off, fit check', () => {
    assert.match(JS, /min-width: 900px/);
    assert.match(JS, /min-height: 620px/);
    assert.match(JS, /prefers-reduced-motion: reduce/);
    assert.match(JS, /qb-motion-off/);
    assert.match(JS, /const fits = \(\) =>/);
  });
  test('scoped: classes and ids are cbp-prefixed', () => {
    // KAN-164: #ai-review is the one unprefixed id, the hero's "See the AI review ↓" target
    for (const [, id] of S.matchAll(/\sid="([^"]+)"/g)) assert.ok(id === 'cadence' || id === 'ai-review' || id.startsWith('cbp-'), `id ${id}`);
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
    // KAN-164 supersedes ">= 6 decorative layers": one decorative grid plane plus the connector overlay; the other five
    // planes carry real content, and their purely illustrative bits (draft chip, approve button, gap label) are aria-hidden
    const deco = [...S.matchAll(/<(div|svg) [^>]*aria-hidden="true"[^>]*>/g)];
    assert.ok(deco.length >= 2);
    assert.match(S, /<svg class="cbp-overlay" aria-hidden="true" focusable="false">/);
    for (const m of S.matchAll(/<(?:span|p)[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/(?:span|p)>/g)) assert.doesNotMatch(m[0], /<a |<button|tabindex="0"|<input|<summary/);
    for (const m of S.matchAll(/<div class="cbp-plane cbp-deco"[\s\S]*?<\/div>/g)) {
      assert.match(m[0], /aria-hidden="true"/);
      assert.doesNotMatch(m[0], /<a |<button|tabindex="0"|<input|<summary/);
    }
  });
  test('without JavaScript the story is a normal-flow read: request, contract, patch, calculation, finding, hand-off, revision B, link', () => {
    // KAN-164 supersedes request → diff → reviewer note → proposed change
    const T = text(S);
    const order = ['Keep two extra days of stock', 'Return the reserve separately as', 'stock.py', '100 + 20 − 0 = 120', 'The total is right. The report is missing a field.', 'Hand off to your agent', 'Same contract. New commit. See what changed.', 'Private beta · Invited GitHub accounts. AI drafting and review are in development.', 'Open Cadence ↗'];
    let at = -1;
    for (const s of order) { const i = T.indexOf(s, at + 1); assert.ok(i > at, `${s} in order`); at = i; }
    const css = read('src/styles/cadence-blueprint.css');
    assert.match(css, /\.cbp-story:not\(\.is-3d\) \.cbp-deco[^{]*\{[^}]*display: none/, 'decorative planes only in 3D mode');
  });
  test('the caption list is not a live region', () => {
    // KAN-164 11488 supersedes "no live region in the story": only the phone Send to myself status line is polite-live
    assert.doesNotMatch(S.match(/<ol class="cbp-captions">[\s\S]*?<\/ol>/)[0], /aria-live|role="status"|role="alert"/);
    assert.equal((S.match(/aria-live/g) || []).length, 1);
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
    // KAN-164 supersedes "From the request to the next revision." and its four steps
    assert.equal(inner(W.match(/<h2[^>]*>[\s\S]*?<\/h2>/)[0]), 'What happens between the prompt and the patch?');
    const steps = [...W.matchAll(/<li class="qbh-flow-step[^"]*">[\s\S]*?<h3[^>]*>([\s\S]*?)<\/h3>\s*<p>([\s\S]*?)<\/p>/g)].map(([, h, p]) => [inner(h), inner(p)]);
    assert.deepEqual(steps, [
      ['Draft the contract', 'AI turns the request into requirements you can edit and approve.'],
      ['Capture the patch', 'A coding agent works from the approved contract, or you link a GitHub PR.'],
      ['Review with AI', 'Compare each requirement with the changed lines. See the missing field even when the total looks right.'],
      ['Check the next revision', 'Copy the brief into your agent. Check the fix against the same contract.'],  // senior 11484 copy polish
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
    // KAN-164 supersedes the ban on "AI review": it is now required, labelled copy ("AI review · C3", "Illustrative AI
    // review · Product preview"). Claims that AI already reviewed, found or detected something stay banned.
    const BAD = /\b(AI[- ]reviewed|AI[- ]powered|AI found|automatically (fix(es|ed)?|merges?|detected)|automatically (generates?|detects?|finds?|reviews?|writes?)|private repo(sitor(y|ies))?s? supported|supports private|runs your (code|tests)|executes|writes to your repo|sign up (now|free)|open to everyone|catch(es)? every|guarantee)/i;
    for (const f of NEW) assert.doesNotMatch(text(read(f)), BAD, f);
  });
  test('no public-signup claim: the restricted-beta notice stays', () => {
    // KAN-164 supersedes "Private beta · invited GitHub accounts" with the in-development wording
    // KAN-164 11488: the hero says "Private beta by invitation."; either restricted-beta wording counts, never a public one
    const NOTE = /Private beta (?:· Invited GitHub accounts|by invitation)\. AI drafting and review are in development\./;
    assert.match(text(read('index.html')), NOTE);
    for (const f of ['src/home-hero.html', 'src/home-cadence-blueprint.html', 'src/home-cadence.html']) assert.match(text(read(f)), NOTE, `${f}: notice near the entry point`);
  });
  test('no new third-party scripts, remote fonts or autoplay media on the homepage', () => {
    const idx = noComments(read('index.html'));
    for (const [, src] of idx.matchAll(/<script [^>]*src="([^"]+)"/g)) assert.match(src, /^\.\/src\/scripts\//);
    assert.doesNotMatch(idx, /fonts\.googleapis|<video|autoplay/);
  });
  test('untouched sections and scripts are byte-for-byte unchanged', () => {
    const SHA = {
      'src/home-logos.html': 'a3bf231f797a3f4887609c4eb0c9ec431cf86b7e93227c8cdc2e5487ccc90e13',
      'src/home-blueprint.html': '9e31662d79ba38da49d64751fb5a822399b9a9a6ca3b5714eecfc6db724b4b3a',
      // KAN-164 11494: redrawn for owner direction 11494 (pinned by its own tests)

      // KAN-164 11496: changed for owner revision 11496 (pinned by its own tests)

      'src/home-inspect.html': 'deaf549cd9aa6627ac2456a9a6b6212ab950536545bc768f579cff47bd05280f',
      // KAN-164 11494: redrawn for owner direction 11494 (pinned by its own tests)

      // KAN-164 11496: changed for owner revision 11496 (pinned by its own tests)

      'src/home-result.html': '2e1f426866adad96f27d39038f56cd2cf8327c2e54e54bee713e31d9ed5f5993',
      // KAN-164 11496: changed for owner revision 11496 (pinned by its own tests)
      'src/home-progress.html': '79816ab08b4923718c779481555ed62a4dfa6630605cc2a844fe3e178cf0c59f',
      'src/beta-cta.html': '7a7804b4052458b6b388d9d0b39ccd79703338758923bb23e8fca718553b05a8',
      'src/footer.html': 'fecb09771f0f2834c08339919f76fb9a09ccf2b655253aa96fae530c6ba838c5',
      'src/orbit.svg.html': '08aff588d507dee7e8430f6609debd6bc64c6d5c75a6026f8f0ef7eff52b68ae',
      // KAN-164 11488 + owner 2026-12-29: the hero coil plays the football play, then keeps rolling with pulses (pinned in kan164-hero.test.js); the rest is unchanged
      // KAN-164 11494: redrawn for owner direction 11494 (pinned by its own tests)

      // KAN-164 11496: changed for owner revision 11496 (pinned by its own tests)

      'src/scripts/interactions.js': '2251545358d602d51d530b6407c8bc803cd2ba3a3a34eae0306a0c8fbbc7e31e',
      'src/scripts/blueprint.js': 'c0cb21094f7fca753c4de312de275009a775eee04495e12c25c30fda1f487511',
      // KAN-164 11494: redrawn for owner direction 11494 (pinned by its own tests)

      // KAN-164 11496: changed for owner revision 11496 (pinned by its own tests)

      'src/scripts/evidence.js': 'e3a6b79380c54c7a83be7259a23dd5765ed268af8d89fee1c588759d30f37328',
      'src/styles/signup.css': '2f1ae8c56585ffc5c76114f065a7f295a31d6b6078c69fba6327857f26232514',
    };
    for (const [f, h] of Object.entries(SHA)) assert.equal(sha(read(f)), h, `${f} changed`);
  });
});

describe('KAN-154 review-request defects (11274 "Remaining defects")', () => {
  test('connector endpoints are projected from measured anchors on their own planes', () => {
    // KAN-164 supersedes the KAN-154 "band" route (there is no reviewer note to route around): each connector runs from a
    // contract row on the request plane to its cited line on the patch or hunk plane, both projected with the scene matrix
    const J = read('src/scripts/cadence-blueprint.js');
    assert.match(J, /function project\(pt, z\)/);
    assert.match(J, /project\(T\(A\.rowL\[i\]/, 'contract rows are measured anchors');
    assert.match(J, /C3 ends at the bracket around the whole return object, then \(revision B\) at the added line/);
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
  test('the track is 600svh (was 500svh, before that 320svh): six beats, the C3 finding parked longest', () => {
    // KAN-164 supersedes the 500svh track
    assert.match(CSS, /\.cbp-story\.is-3d \.cbp-track \{ height: 600vh; height: 600svh; \}/);
    assert.doesNotMatch(CSS + S + J, /320svh|500svh/);
  });
  test('the drafting grid carries registration marks, ticks and a title block; the patch carries a revision tab', () => {
    // KAN-164 moves the drafting marks to the grid plane (-90); numbered grid references give way to numbered step anchors
    const b = plane(-90);
    assert.match(b, /class="cbp-cross"/);
    assert.match(b, /class="cbp-tick"/);
    assert.ok((b.match(/class="cbp-reg"/g) || []).length >= 4, 'registration marks');
    assert.match(b, /<g class="cbp-titleblock">/);
    // its labels are HTML on the same plane: Chrome skips small SVG text on these tilted layers
    assert.match(S, /data-cbp-plane="-90"[\s\S]*?<\/svg><p class="cbp-tb">(<span>[^<]+<\/span>){4}<\/p>/);
    assert.match(S, /<span class="cbp-revtab" aria-hidden="true">REV A<\/span>/);
    assert.equal((S.match(/<span class="cbp-step-n">0[1-6]<\/span>/g) || []).length, 6, 'numbered anchors 01–06');
  });
  test('an amber bracket around the whole lifted return object, with a dashed insertion row after total', () => {
    // KAN-164 supersedes the KAN-154 dimension bracket and the C3/L17 overlay tags
    assert.match(CSS, /\.cbp-story\.is-3d \.cbp-retcode::after \{[^}]*border: 1\.5px solid var\(--cbp-amber\)/);
    assert.match(CSS, /\.cbp-story\.is-3d \.cbp-gap \{[^}]*border: 1px dashed var\(--cbp-amber\)/);
    // KAN-164 11488: the gap row also carries the hero's open amber circle
    assert.match(S, /<span class="cbp-gap" aria-hidden="true"><span class="cbp-ring"><\/span>missing · "safety_units"<\/span>/);
    assert.match(CSS, /\.cbp-story\.is-3d \.cbp-diff \.cbp-ret \{[^}]*outline: 1px dashed/, 'ghost outline left where the block lifted from');
  });
  test('colour always comes with text and shape: amber for the gap, mint for the changed line, blue for correspondence', () => {
    // KAN-164 supersedes "blueprint text in neutral grey only"
    for (const k of ['blue', 'amber', 'mint']) assert.match(CSS, new RegExp(`--cbp-${k}: #[0-9a-f]{6};`, 'i'), k);
    assert.match(S, /<span class="cbp-chip cbp-risk">AI review · C3 · At risk<\/span>/);
    // KAN-164 11488: the circle closes (solid mint ring) when revision B returns the field
    assert.match(S, /<li class="cbp-chip cbp-mint cbp-done"><span class="cbp-ring is-solid" aria-hidden="true"><\/span>AI review · Missing field addressed<\/li>/);
  });
  test('the added labels make no outcome claims', () => {
    // KAN-164 makes "AI review" required copy; outcome words stay banned
    const labels = [...S.matchAll(/<(?:text|span|li)[^>]*>([^<]+)<\/(?:text|span|li)>/g)].map((m) => m[1]).join(' ');
    assert.doesNotMatch(labels, /\b(passed|verdict|score|confidence|detected|found|merged|applied)\b/i);
    assert.doesNotMatch(labels, /\bAI (found|detected|fixed)\b/i);
  });
});

describe('owner 2026-12-26: Cadence card art in the walkthrough, subtle', () => {
  const H = read('src/home-cadence.html'), C = read('src/styles/home-v3.css');
  // KAN-164: steps carry extra classes (cpl-step, cpl-step-key) and nested lists, so split on the step items themselves
  const steps = H.split(/<li class="qbh-flow-step[^"]*">/).slice(1);
  test('each step has a tab in a Cadence tone and one small decorative tile from the login vectors', () => {
    assert.equal(steps.length, 4);
    const tones = steps.map((s) => (s.match(/<span class="qbh-flow-tab" data-tone="(\w+)"/) || [])[1]);
    assert.deepEqual(tones, ['lime', 'lavender', 'mint', 'peach']);
    // KAN-164 supersedes the step-03 "3/4" tile: that step shows the real return hunk and C3 instead (visual priority)
    steps.forEach((s, i) => {
      const t = s.match(/<svg class="qbh-flow-tile"[^>]*>/);
      if (i === 2) { assert.ok(!t, 'step 03 has no decorative tile'); return; }
      assert.ok(t, 'tile');
      assert.match(t[0], /aria-hidden="true"/); assert.match(t[0], /focusable="false"/); assert.match(t[0], /viewBox="0 0 96 96"/);
    });
    assert.match(steps[0], /M26 58c6-14 16-12 24-16s10-12 18-18/, 'play diagram');
    assert.match(steps[1], /M50 22h8c6 0 10 4 10 10v24/, 'pull request');
    assert.doesNotMatch(steps[2], />3<\/tspan>[\s\S]*>4<\/tspan>/, 'no 3/4 criteria tile');
    assert.match(steps[2], /<span class="cpl-ln" data-line="17">    return \{<\/span>/, 'the return hunk');
    assert.match(steps[2], /<span class="cpl-id cpl-id-gap">C3<\/span>/, 'C3');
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
  test('each of the six captions opens with its numbered anchor, 01–06', () => {
    // KAN-164 supersedes the caption card tiles with numbered anchors that match the step rail and the scene panels
    const caps = [...S.matchAll(/<li class="cbp-cap[^"]*">([\s\S]*?)<\/li>/g)].map((m) => m[1]);
    assert.equal(caps.length, 6);
    caps.forEach((c, i) => assert.match(c, new RegExp(`^<h3 class="cbp-cap-h"><span class="cbp-cap-n">0${i + 1}</span>`)));
    assert.doesNotMatch(S, /class="cbp-tile"/);
  });
  test('KAN-164 11488 supersedes the coil hint tiles: the floating icon tiles are gone from the hero', () => {
    assert.doesNotMatch(HE, /qbh-coil-hints|qbh-hint-tile/);
  });
});

describe('tiles carry their own size (a stale or missing stylesheet must not blow them up: preview incident 26 Dec)', () => {
  test('every tile SVG has width and height attributes', () => {
    // KAN-164: the story no longer carries tiles (numbered anchors instead), so it is not in this list
    // KAN-164 11488: the hero has no tiles any more
    for (const f of ['src/home-cadence.html', 'index.html']) {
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
  test('KAN-164 11488 supersedes the revolving tiles: no tile script, no competing hero loop', () => {
    assert.doesNotMatch(read('build.js'), /hero-tiles\.js/);
    assert.ok(!exists('src/scripts/hero-tiles.js'));
  });
  test('KAN-162: the kicker link stays quiet: no pill, glow or animation on it', () => {
    assert.doesNotMatch(HC, /\.qbh-new \{/);
    assert.doesNotMatch((HC.match(/\.qbh \.qbh-hero a\.qbh-atx:not\(#qbh-none\) \{[^}]*\}/) || ['x'])[0], /animation|background|box-shadow|border-radius: 999/);
    assert.match(HC, /\.qbh \.qbh-hero a\.qbh-atx:not\(#qbh-none\) \{/);
  });
  test('Quarterback keeps its own identity: the one quiet hero footnote points to the Quarterback CLI, separate from Cadence', () => {
    // owner 2026-12-28 (hero declutter): the beta notice and the Quarterback line share one footnote
    assert.doesNotMatch(HE, /qbh-hero-family/);
    const note = HE.match(/<p class="qbh-beta-note">([\s\S]*?)<\/p>/);
    assert.ok(note);
    // KAN-164 11488 supersedes the hero CLI link: it stays with the evidence section (#open-run) and the Technology nav item
    assert.equal(inner(note[0]), 'Private beta by invitation. AI drafting and review are in development.');
    assert.match(read('src/home-nav.html'), /<a href="#open-run" class="qbh-link">Technology<\/a>/);
    assert.match(read('src/home-cadence.html'), /href="#open-run"/);
    assert.doesNotMatch(inner(HE.match(/<h1[\s\S]*?<\/h1>/)[0]), /Quarterback/, 'the headline is about the job, not a merged brand');
  });
});
