/**
 * "Explore the evidence" (#inspect), KAN-164 owner revision 11496: the KAN-67 orbit is restored (elliptical track, depth,
 * slow turn, selection, source details) with new art. Supersedes the 11494 two-path diagram. Pure file checks on
 * src/home-inspect.html, src/scripts/evidence.js and src/styles/evidence.css (content: kan67-orbit.test.js).
 *   - Ten flat Cadence planets: one disc and two to four bold shapes each, colours only through palette classes (deep green
 *     ink, warm ivory, lime, lavender, mint), round-ended strokes, no glass, bevels, stock icons, images or shadows.
 *   - The title "Explore the evidence"; the record being read shows its name, "Recorded run" or "Later change" and one
 *     sentence; dates, files, hashes and links stay in its details (dialog on the wide ring, in place on the compact ring).
 *   - Pause on hover, keyboard focus and touch; a visible Pause, Previous and Next; an accessible list of all ten that
 *     selects without chasing a moving planet; reduced motion, off-screen pause and no JS give the still grid.
 *   - The 11494 paths, their long intro and the hairline into results are gone.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const LP = path.join(__dirname, '..', '..', 'landing_page');
const read = (f) => fs.readFileSync(path.join(LP, f), 'utf8');
const strip = (s) => s.replace(/<!--[\s\S]*?-->/g, '');
const H = strip(read('src/home-inspect.html'));
const JS = read('src/scripts/evidence.js');
const INSP = JS.slice(JS.indexOf('── Explore the evidence (#inspect).'));
const CSS = read('src/styles/evidence.css');
const QCSS = CSS.slice(CSS.indexOf('── Explore the evidence (#inspect).'));
const PLANETS = H.match(/<svg class="qbi-pic qbi-planet"[\s\S]*?<\/svg>/g) || [];
const IDS = ['request', 'checklist', 'checks', 'patch', 'run', 'cleanup', 'safety', 'memory', 'diagnostics', 'approval'];
const planet = (id) => { const c = (H.match(new RegExp(`<li class="qbi-card" id="qbi-${id}"[\\s\\S]*?</li>`)) || [''])[0]; return (c.match(/<svg class="qbi-pic qbi-planet"[\s\S]*?<\/svg>/) || [''])[0]; };
const shapes = (svg) => (svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '').match(/<(path|circle|rect|ellipse|line|polyline|polygon)\b[^>]*>/g) || []);

describe('11496: the 11494 diagram is gone; the orbit section is back', () => {
  test('no two horizontal paths, stops, long intro paragraph or hairline into results', () => {
    assert.doesNotMatch(H, /qbi-track|qbi-stop|qbi-note|qbi-play|qbi-route|--qbh-route-x/);
    assert.doesNotMatch(CSS, /qbi-track|qbi-stop|--qbh-route-x|qbi-exit/);
    assert.doesNotMatch(H, /The first path is run/);
  });
  test('heading "Explore the evidence" (#inspect, accessible name), one short eyebrow', () => {
    assert.match(H, /<section id="inspect" class="qbh-sec qbi" aria-labelledby="inspect-h" data-qbi>/);
    assert.match(H, /<h2 id="inspect-h" class="qbi-h">Explore the evidence<\/h2>/);
    const eb = (H.match(/<p class="qbh-eyebrow">([^<]*)<\/p>/) || ['', ''])[1];
    assert.ok(eb && eb.split(/\s+/).length <= 12, eb);
  });
  test('the original orbit engine is restored: arc-length spacing, tilt counter-rotation, depth, one slow revolution', () => {
    assert.match(INSP, /const TURN = 58000, STOP_MS = 250, RESUME_MS = 2500, SEEK_MS = 600;/);
    assert.match(INSP, /const buildArc = \(\) => \{/);
    assert.match(INSP, /rotateZ\(' \+ \(-tilt\) \+ 'deg\)/, 'symbols stay upright as planets orbit');
    assert.match(INSP, /d = \(Math\.sin\(a\) \+ 1\) \/ 2;/);
    assert.match(QCSS, /\.qbi\.is-orbit \.qbi-cards \{ --qbi-tilt: -12deg;[^}]*perspective: 1400px;/);
    assert.match(QCSS, /\.qbi\.is-orbit \.qbi-stage \{[^}]*overflow: clip;[^}]*touch-action: pan-y;/);
  });
});

describe('11496: ten flat Cadence planets', () => {
  test('ten round planets, decorative, upright, one disc plus two to four bold shapes, no text inside', () => {
    assert.equal(PLANETS.length, 10);
    for (const p of PLANETS) {
      assert.match(p, /^<svg class="qbi-pic qbi-planet" viewBox="0 0 120 120" width="120" height="120" aria-hidden="true" focusable="false"><circle class="pf-(ink|iv|la|mi)( ps-ink w3)?" cx="60" cy="60" r="57"\/>/);
      const n = shapes(p).length - 1;
      assert.ok(n >= 2 && n <= 5, `two or three bold shapes (a few strokes may be split): ${n}`);
      assert.doesNotMatch(p, /<text|<image|<rect[^>]*width="1[0-9]{2}"|Gradient|filter|<use|opacity="/, 'no text, picture, card, gradient or effect');
      assert.doesNotMatch(p, /\s(fill|stroke)="#/, 'colours only through palette classes');
    }
  });
  test('palette: one token line with deep green ink, warm ivory, lime, lavender and mint; strokes round-ended; no shadow or glass', () => {
    assert.match(CSS, /^\.qbi \{ --qbi-lav: #B5A0FF; --qbi-mint: #88E4CF; --qbi-lime: #D5F63D; --qbi-ink: #13201F; --qbi-ivory: #F0F3E8; --qbi-mint-dk: #1F6B5E; \}$/m);
    assert.match(QCSS, /\.qbi-planet \[class\*="ps-"\] \{ fill: none; stroke-linecap: round; stroke-linejoin: round; \}/);
    assert.doesNotMatch(QCSS, /drop-shadow|box-shadow: 0 \d|radial-gradient|glare|qbi-turn|rotateY|bevel/i);
  });
  test('Request: two ivory Xs, a lavender O and a hooked lime route arrow on dark green', () => {
    const p = planet('request');
    assert.match(p, /<circle class="pf-ink" cx="60" cy="60" r="57"\/>/);
    assert.match(p, /<path class="ps-iv w6" d="M24 72l12 12M36 72L24 84M42 82l11 11M53 82L42 93"\/>/);
    assert.match(p, /<circle class="ps-la w6"/);
    assert.equal((p.match(/class="ps-li w7"/g) || []).length, 2, 'route and its hooked head');
  });
  test('Checklist: three chunky marks and a dotted fourth slot, no score', () => {
    const p = planet('checklist');
    assert.equal((p.match(/<rect class="pf-ink"/g) || []).length, 3);
    assert.equal((p.match(/<rect class="ps-ink w4 dot"/g) || []).length, 1);
    assert.doesNotMatch(p, /\d\s*\/\s*\d|<text/);
  });
  test('Approval: the lime check between upright goalposts', () => {
    const p = planet('approval');
    assert.match(p, /<path class="ps-ink w7" d="M30 22v62M90 22v62"\/>/);
    assert.match(p, /<circle class="pf-ink" cx="60" cy="58" r="20"\/><path class="ps-li w7"/);
  });
  test('the other seven follow the brief: steps, diff strips, terminal, field marks, gate, stack, lens', () => {
    assert.equal((planet('checks').match(/<path class="ps-(ink|mi-dk) w[78]" d="M\d+ \d+l\d+ \d+ \d+-\d+"\/>/g) || []).length, 3, 'three stepped checks');
    const pt = planet('patch'); assert.match(pt, /<rect class="pf-mi"/); assert.match(pt, /<rect class="pf-la"/); assert.match(pt, /M66 45h-12M60 39v12/, 'cut-out plus'); assert.match(pt, /M56 77h14/, 'cut-out minus');
    assert.match(planet('run'), /<path class="ps-iv w8" d="M28 42l18 15-18 15"\/><rect class="pf-li"/, 'chevron and lime cursor');
    assert.match(planet('cleanup'), /o70[\s\S]*o40[\s\S]*o15/, 'fading field marks');
    assert.match(planet('safety'), /M32 28v66M88 28v66[\s\S]*M32 48h56M32 72h56/, 'a closed gate');
    const mem = planet('memory'); assert.equal((mem.match(/<rect /g) || []).length, 3); assert.match(mem, /class="ps-ink w4 dash" d="M18 28h84"/, 'limit line');
    const dg = planet('diagnostics'); assert.match(dg, /<path class="ps-ink w6" d="M14 74h18/); assert.match(dg, /<circle class="ps-iv w7"/, 'pulse under a lens');
  });
});

describe('11496: reading, selection and details', () => {
  test('the readout shows the name, "Recorded run" or "Later change" and one sentence; details behind a button', () => {
    assert.match(INSP, /read\.innerHTML = '<p class="qbi-read-t"><\/p><p class="qbi-read-k"><\/p><p class="qbi-read-s"><\/p>'/);
    assert.match(INSP, /rT\.textContent = field\(c, 'h4'\)\.textContent;/);
    assert.match(INSP, /rK\.textContent = field\(c, '\.qbi-label'\)\.textContent;/);
    assert.match(INSP, /rS\.innerHTML = field\(c, '\.qbi-sum'\)\.innerHTML;/);
    assert.match(INSP, /fill\(hover >= 0 \? hover : focus >= 0 \? focus : selected >= 0 \? selected : front\);/);
  });
  test('wide ring: details in a modal dialog that returns focus to its opener; compact ring: details in place', () => {
    assert.match(INSP, /dlg\.addEventListener\('close', \(\) => \{ if \(opener\) opener\.focus\(\{ preventScroll: true \}\); kick\(\); \}\);/);
    assert.match(INSP, /if \(compact\) \{\s*const open = rMore\.hidden;[\s\S]*?rBtn\.setAttribute\('aria-expanded', String\(open\)\);/);
    assert.match(INSP, /\['\.qbi-pic', 'h4', '\.qbi-label', '\.qbi-sum', '\.qbi-more'\]/);
  });
  test('a click or tap selects a planet (front, held); the selected front planet opens its details', () => {
    assert.match(INSP, /b\.addEventListener\('click', \(\) => \{ if \(selected === i && front === i && !seek\) details\(i, b\); else select\(i\); \}\);/);
    assert.match(INSP, /const select = \(i\) => \{[\s\S]*?selected = i; syncPause\(\);\s*if \(mode === 'orbit'\) toFront\(i\);/);
  });
  test('hover, keyboard focus, touch, a selection or Pause hold the ring; Play clears the selection', () => {
    assert.match(INSP, /const paused = \(\) => userPaused \|\| selected >= 0;/);
    assert.match(INSP, /const held = \(\) => paused\(\) \|\| hover >= 0 \|\| focus >= 0 \|\| dlg\.open \|\| touching;/);
    assert.match(INSP, /if \(paused\(\)\) \{ userPaused = false; selected = -1;/);
    assert.match(INSP, /pauseBtn\.setAttribute\('aria-pressed', String\(p\)\);\s*pauseLabel\.textContent = p \? 'Play' : 'Pause';/);
  });
  test('controls: Pause, Previous and Next, hidden without the script, 44px targets', () => {
    const ctl = (H.match(/<div class="qbi-controls" data-qbi-controls hidden>[\s\S]*?<\/div>/) || [''])[0];
    assert.match(ctl, /<button type="button" class="qbi-btn" data-qbi-pause aria-pressed="false">[\s\S]*<span data-qbi-pause-label>Pause<\/span><\/button>/);
    assert.match(ctl, /data-qbi-prev>Previous<\/button>/);
    assert.match(ctl, /data-qbi-next>Next<\/button>/);
    assert.match(QCSS, /\.qbh \.qbi-btn \{[^}]*min-width: 44px; min-height: 44px;/);
    assert.match(QCSS, /\.qbi-more summary \{[^}]*min-height: 44px;/);
    assert.match(QCSS, /\.qbh main \.qbi-list a \{[^}]*min-height: 44px;/);
    assert.match(QCSS, /\.qbh main \.qbi-detail p > a, \.qbh main \.qbi-read-more a \{[^}]*min-height: 44px;/);
  });
  test('the list reaches all ten without chasing a moving planet: in the orbit a link selects, in the grid it jumps', () => {
    assert.match(INSP, /picks\.forEach\(\(a, i\) => a\.addEventListener\('click', \(e\) => \{\s*if \(mode !== 'orbit'\) return;\s*e\.preventDefault\(\);\s*select\(i\);/);
    assert.match(INSP, /picks\.forEach\(\(a, i\) => \{ if \(i === selected\) a\.setAttribute\('aria-current', 'true'\);/);
  });
  test('a direct link to a record selects it and aims the view at the ring', () => {
    assert.match(INSP, /const fromHash = \(e\) => \{/);
    assert.match(INSP, /window\.addEventListener\('hashchange', fromHash\);/);
    assert.match(INSP, /window\.addEventListener\('load', \(\) => setTimeout\(\(\) => \{ if \(!moved && mode === 'orbit'\) aim\(\); \}, 300\)\);/);
  });
});

describe('11496: phones, motion and fallbacks', () => {
  test('compact ring below 900px: the selected planet in front and large, controls under it, then the readout', () => {
    assert.match(INSP, /const small = want === 'orbit' && !wide\.matches;/);
    assert.match(INSP, /else if \(mode === 'orbit'\) \{ wrap\.insertBefore\(head, wrap\.firstChild\); stage\.after\(ctl\); ctl\.after\(read\); \}/);
    assert.match(INSP, /const sc = compact \? 0\.6 \+ 0\.4 \* d : 0\.82 \+ 0\.18 \* d;/);
    assert.match(QCSS, /\.qbi\.is-compact \.qbi-controls \.qbi-btn \{ flex: 1 1 0;/);
  });
  test('reduced motion or no script: the still grid with every record, its sentence and details; no controls', () => {
    assert.match(INSP, /const want = reduced \? 'grid' : 'orbit';/);
    assert.match(INSP, /if \(mode === 'grid'\) buttons\[i\]\.remove\(\); else c\.appendChild\(buttons\[i\]\);/);
    assert.match(QCSS, /^\.qbi-cards \{ display: grid;/m);
    assert.match(QCSS, /^\.qbi\.is-orbit \.qbi-body \{ display: none; \}$/m);
    assert.match(QCSS, /^\.qbi-read \{ display: none; \}$/m);
  });
  test('paused off screen and in hidden tabs; one shared frame loop, no interval', () => {
    assert.match(INSP, /new IntersectionObserver\(\(es\) => \{ visible = es\[0\]\.isIntersecting; kick\(\); \}\)\.observe\(stage\)/);
    assert.match(INSP, /if \(mode !== 'orbit' \|\| !visible\) return false;/);
    assert.match(JS, /if \(more && !document\.hidden\) raf = requestAnimationFrame\(tick\);/);
    assert.doesNotMatch(JS, /setInterval/);
  });
});
