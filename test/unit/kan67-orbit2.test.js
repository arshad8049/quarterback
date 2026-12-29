/**
 * "Inspect the evidence" as one vector play diagram (KAN-164 owner direction 11494; supersedes the KAN-67 orbit of glossy
 * pucks, its stock pictograms, shadows, changing centre word and turning ring). Pure file checks plus the dialog wiring
 * in a vm sandbox with fakes:
 *   - two distinct labelled paths: "Recorded run · 18 Nov 2026" (Request, Checklist, Checks, Patch, Run; a solid route
 *     ending in an arrow) and "Later engineering changes" (Cleanup, Safety, Memory, Diagnostics, Approval; its own
 *     dashed track with its own start and an end bar); the second never continues the first;
 *   - an original symbol on each stop and a permanent text label; no coins, icon tiles, shields, gradients or images;
 *   - each stop is a native <details> (no JS: every record opens in place); from 768px a click opens the existing
 *     detail dialog and Close returns focus to the stop; hover or keyboard focus highlights the one segment into it;
 *   - the routes trace once on entry, never under reduced motion or qb-motion-off; nothing else moves;
 *   - phones: two vertical tracks, 44px+ targets, no route animation; the section ends in a hairline at --qbh-route-x.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const LP = path.join(__dirname, '..', '..', 'landing_page');
const read = (f) => fs.readFileSync(path.join(LP, f), 'utf8');
const strip = (s) => s.replace(/<!--[\s\S]*?-->/g, '');
const BODY = strip(read('src/home-inspect.html'));
const CSS = read('src/styles/evidence.css');
const JS = read('src/scripts/evidence.js');
const track = (key) => (BODY.match(new RegExp(`<section class="qbi-track qbi-track-${key}"[\\s\\S]*?</section>`)) || [''])[0];
const labels = (t) => [...t.matchAll(/<span class="qbi-lab">([^<]+)<\/span>/g)].map((m) => m[1]);
const block = (sel) => (CSS.match(new RegExp(`(?:^|\\n)${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`)) || [])[1] || '';

describe('the orbit is retired', () => {
  test('no pucks, orbit, ring, changing word, Previous/Next or card buttons', () => {
    assert.doesNotMatch(BODY, /qbi-card|qbi-pic|qbi-cards|qbi-stage|qbi-live|qbi-words|data-qbi-prev|data-qbi-next|qbi-blueprint/);
    assert.doesNotMatch(CSS, /is-orbit|is-compact|qbi-turn|qbi-glare|box-shadow: 0 14px|--qbi-tilt/);
    assert.doesNotMatch(JS, /arcTable|TURN = |angleOf|phase|is-orbit|qbi-open/);
  });
  test('heading keeps one stable name and the section keeps its id', () => {
    assert.match(BODY, /<section id="inspect" class="qbh-sec qbi" aria-labelledby="inspect-h" data-qbi>/);
    assert.match(BODY, /<h2 id="inspect-h" class="qbi-h">Inspect the evidence\.<\/h2>/);
  });
});

describe('two distinct labelled paths', () => {
  test('"Recorded run · 18 Nov 2026" joins Request, Checklist, Checks, Patch, Run and ends in a route arrow', () => {
    const t = track('run');
    assert.match(t, /<h3 id="qbi-t-run" class="qbi-track-h">Recorded run · 18 Nov 2026<\/h3>/);
    assert.match(t, /<p class="qbi-track-sub">Run 0e9eede7 · supervised rehearsal · files pinned at d30deb8<\/p>/);
    assert.deepEqual(labels(t), ['Request', 'Checklist', 'Checks', 'Patch', 'Run']);
    assert.match(t, /<path class="qbi-arrow" /);
    assert.doesNotMatch(t, /qbi-bar/);
  });
  test('"Later engineering changes" is its own track: own heading, own start, dashed, an end bar, no arrow', () => {
    const t = track('later');
    assert.match(t, /<h3 id="qbi-t-later" class="qbi-track-h">Later engineering changes<\/h3>/);
    assert.match(t, /<p class="qbi-track-sub">Merged into main 28 Nov – 8 Dec 2026 · not part of the run<\/p>/);
    assert.deepEqual(labels(t), ['Cleanup', 'Safety', 'Memory', 'Diagnostics', 'Approval']);
    assert.match(t, /<path class="qbi-start" /);
    assert.match(t, /<path class="qbi-bar" /);
    assert.doesNotMatch(t, /qbi-arrow/);
    assert.match(CSS, /\.qbi-track-later \.qbi-seg \{ stroke-dasharray: 5 6;/);
  });
  test('the second path never continues the first: two separate SVG routes, each starting at its own left edge', () => {
    const routes = BODY.match(/<svg class="qbi-route"[\s\S]*?<\/svg>/g);
    assert.equal(routes.length, 2);
    for (const r of routes) { assert.match(r, /<path class="qbi-start" d="M14 40V60"\/>/); assert.match(r, /class="qbi-seg" data-i="0" d="M14 50H100"/); }
    assert.ok(BODY.indexOf('qbi-track-run') < BODY.indexOf('qbi-track-later'));
    assert.equal((BODY.match(/<section class="qbi-track /g) || []).length, 2);
  });
  test('each path has five route segments, one leading into each stop', () => {
    for (const k of ['run', 'later']) for (let i = 0; i < 5; i++) assert.match(track(k), new RegExp(`class="qbi-seg" data-i="${i}"`));
  });
});

describe('original symbols with permanent labels', () => {
  const syms = BODY.match(/<svg class="qbi-sym"[\s\S]*?<\/svg>/g) || [];
  test('ten inline symbols, each decorative, sized, on an open node circle', () => {
    assert.equal(syms.length, 10);
    for (const s of syms) {
      assert.match(s, /^<svg class="qbi-sym" viewBox="0 0 64 64" width="64" height="64" aria-hidden="true" focusable="false"><circle class="qbi-node" cx="32" cy="32" r="29"\/>/);
      assert.doesNotMatch(s, /<image|<text|gradient|filter|href=|fill="#|stroke="#/, 'drawn strokes only; colours come from evidence.css');
    }
  });
  test('the symbols match the brief: prompt branching into lines, checks on marks, a split diff rejoining, a terminal; clearing, gate, memory, magnified trace, sign-off', () => {
    const s = (id) => (BODY.match(new RegExp(`id="qbi-${id}"[\\s\\S]*?</svg>`)) || [''])[0];
    assert.match(s('request'), /<rect x="13" y="21" width="22" height="16" rx="3"\/>/);
    assert.match(s('checklist'), /M8 32c5 0 6-9 10-9M8 32h10M8 32c5 0 6 9 10 9/);
    assert.equal((s('checks').match(/class="qbi-lime"/g) || []).length, 3);
    assert.match(s('patch'), /qbi-mint-s[\s\S]*qbi-dash/);
    assert.match(s('run'), /<rect x="15" y="19" width="34" height="26" rx="3"\/>/);
    assert.match(s('cleanup'), /qbi-dash qbi-faint/);
    assert.match(s('safety'), /class="qbi-lav-s" d="M19 29h26"/);
    assert.match(s('memory'), /M11 45h7v-6h7v-6h7v-6h7v-5h6/);
    assert.match(s('diagnostics'), /<path d="M45 35l7 7"\/>/);
    assert.match(s('approval'), /class="qbi-mint-s" d="M40 24l4 4 9-10"/);
  });
  test('no coins, icon tiles or shields; no glossy shading', () => {
    assert.doesNotMatch(BODY, /shield|coin|qbh-flow-tile|cbp-tile|rx="20"/i);
    assert.doesNotMatch(CSS.slice(CSS.indexOf('Inspect the evidence (KAN-164')), /gradient|box-shadow|drop-shadow/);
  });
  test('accents: lavender, mint and lime only, as tokens on one line, used for symbol details', () => {
    assert.match(CSS, /^\.qbi \{ --qbi-lav: #B5A0FF; --qbi-mint: #88E4CF; --qbi-mint-ink: #0F6A4F; --qbi-lime: #D5F63D; \}/m);
  });
});

describe('interaction', () => {
  test('every stop is a native <details> whose summary is the target (no JS: it opens in place)', () => {
    const stops = BODY.match(/<li class="qbi-stop"[\s\S]*?<\/li>/g);
    assert.equal(stops.length, 10);
    for (const s of stops) assert.match(s, /<details class="qbi-rec">\s*<summary class="qbi-hit"><svg class="qbi-sym"[\s\S]*?<span class="qbi-lab">[^<]+<\/span><span class="qbi-src">[^<]+<\/span><\/summary>\s*<div class="qbi-body">/);
  });
  test('stops carry stable ids for direct links, and a direct link opens its record', () => {
    for (const id of ['request', 'checklist', 'checks', 'patch', 'run', 'cleanup', 'safety', 'memory', 'diagnostics', 'approval']) assert.match(BODY, new RegExp(`id="qbi-${id}"`));
    assert.match(JS, /window\.addEventListener\('hashchange', openHash\)/);
  });
  test('hover or keyboard focus highlights only the segment into that stop (CSS :has, mirrored for focus by the script)', () => {
    for (let i = 0; i < 5; i++) assert.ok(CSS.includes(`.qbi-lane:has(.qbi-stop[data-i="${i}"] .qbi-hit:is(:hover, :focus-visible)) .qbi-seg[data-i="${i}"]`));
    assert.ok(CSS.includes('.qbi-lane.is-hl-2 .qbi-seg[data-i="2"]'));
    assert.match(JS, /lane\.classList\.toggle\('is-hl-' \+ li\.dataset\.i, onOff\)/);
  });
  test('targets stay still: no transform, translate or animation on stops, symbols or labels', () => {
    const insp = CSS.slice(CSS.indexOf('Inspect the evidence (KAN-164'), CSS.indexOf('/* Detail dialog'));
    const rules = insp.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\.qbi-hit::after \{[^}]*\}/, '');   // the +/− cue is centred with a translate
    assert.doesNotMatch(rules, /transform|translate|animation|@keyframes/);
  });

  // The dialog wiring, run against fakes: from 768px a click opens the record in the dialog; closing returns focus
  function sandbox(wide) {
    const listeners = {};
    const el = (tag, cls) => {
      const e = { tag, className: cls || '', children: [], attrs: {}, style: {}, listeners: {}, open: false, dataset: {}, textContent: '',
        classList: { set: new Set(), toggle(c, on) { on ? this.set.add(c) : this.set.delete(c); }, add(c) { this.set.add(c); }, contains(c) { return this.set.has(c); } },
        setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; }, getAttribute(k) { return this.attrs[k]; },
        addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); },
        dispatch(t, ev) { (this.listeners[t] || []).forEach((f) => f(ev || { preventDefault() { this.dp = true; } })); },
        append(...k) { this.children.push(...k); }, appendChild(k) { this.children.push(k); return k; },
        cloneNode() { return { ...this, id: '' }; }, focus() { focused = this; }, matches() { return false; },
        querySelector: () => null, querySelectorAll: () => [], closest: () => null };
      return e;
    };
    let focused = null;
    const h4 = el('h4'); const lane = el('div', 'qbi-lane'); const li = el('li', 'qbi-stop'); li.dataset = { i: '3', cat: 'run' };
    const hit = el('summary', 'qbi-hit'); const rec = el('details', 'qbi-rec'); const sym = el('svg', 'qbi-sym');
    hit.querySelector = (q) => (q === '.qbi-sym' ? sym : null);
    li.querySelector = (q) => ({ '.qbi-hit': hit, '.qbi-rec': rec }[q]);
    li.querySelectorAll = () => [h4];
    li.closest = () => lane;
    let dialog = null;
    const insp = el('section', 'qbi'); insp.querySelectorAll = (q) => (q === '.qbi-stop' ? [li] : []); insp.querySelector = () => null;
    insp.appendChild = (k) => { dialog = k; return k; };
    const document = {
      documentElement: el('html'), hidden: false,
      querySelector: (q) => (q === '[data-qbi]' ? insp : null),
      createElement: (t) => { const e = el(t); if (t === 'dialog') { e.showModal = () => { e.open = true; }; e.close = () => { e.open = false; e.dispatch('close'); }; } if (t === 'div') { e.querySelector = (q) => (q === 'h4' ? h4 : null); } return e; },
      addEventListener() {},
    };
    const mq = (m) => ({ matches: m, addEventListener() {} });
    const window = { matchMedia: (q) => mq(/min-width: 768px/.test(q) ? wide : false), addEventListener() {}, innerHeight: 800, CSS: { escape: (s) => s } };
    const ctx = { window, document, location: { hash: '' }, requestAnimationFrame: (f) => f(0), CSS: window.CSS, IntersectionObserver: undefined };
    vm.runInNewContext(JS, ctx);
    return { hit, rec, li, lane, get dialog() { return dialog; }, get focused() { return focused; } };
  }
  test('from 768px: a click opens the record in the dialog (not in place); Close returns focus to the stop', () => {
    const s = sandbox(true);
    let prevented = false;
    s.hit.dispatch('click', { preventDefault() { prevented = true; } });
    assert.ok(prevented, 'the details does not toggle');
    assert.equal(s.dialog.open, true);
    assert.equal(s.dialog.attrs['aria-labelledby'], 'qbi-dialog-h');
    s.dialog.close();
    assert.equal(s.focused, s.hit, 'focus returns to the stop');
  });
  test('under 768px a tap opens the record in place (the click is not intercepted)', () => {
    const s = sandbox(false);
    let prevented = false;
    s.hit.dispatch('click', { preventDefault() { prevented = true; } });
    assert.equal(prevented, false);
    assert.equal(s.dialog.open, false);
    assert.equal(s.hit.attrs['aria-haspopup'], undefined);
  });
  test('keyboard focus on a stop highlights its segment and blur clears it', () => {
    const s = sandbox(true);
    s.hit.dispatch('focus'); assert.ok(s.lane.classList.contains('is-hl-3'));
    s.hit.dispatch('blur'); assert.ok(!s.lane.classList.contains('is-hl-3'));
  });
});

describe('motion: one entry trace, and only with motion allowed', () => {
  test('the routes reveal once on entry (clip-path, IntersectionObserver, disconnect); symbols never animate', () => {
    assert.match(CSS, /\.qbi\.is-armed \.qbi-route \{ clip-path: inset\(0 100% 0 0\); \}/);
    assert.match(CSS, /\.qbi\.is-armed\.is-drawn \.qbi-route \{ clip-path: inset\(0 0 0 0\); transition: clip-path 1300ms/);
    assert.match(JS, /io\.disconnect\(\);/);
    assert.match(JS, /const still = \(\) => reduced \|\| html\.classList\.contains\('qb-motion-off'\);/);
    assert.match(JS, /if \(!still\(\) && 'IntersectionObserver' in window\)/);
  });
  test('reduced motion and qb-motion-off: fully drawn (the arming class has no effect), no transitions', () => {
    assert.match(CSS, /@media \(prefers-reduced-motion: reduce\) \{ \.qbi-seg, \.qbi-node \{ transition: none; \} \.qbi\.is-armed \.qbi-route \{ clip-path: none; \} \}/);
    assert.match(CSS, /\.qb-motion-off \.qbi\.is-armed \.qbi-route \{ clip-path: none; \}/);
  });
  test('without JavaScript nothing is armed: the markup has no is-armed class', () => {
    assert.doesNotMatch(BODY, /is-armed|is-drawn/);
  });
});

describe('phones: two vertical tracks, every record a tap away', () => {
  const phone = CSS.slice(CSS.indexOf('@media (max-width: 767px) {\n  .qbi-note'));
  test('the stretched route is hidden; a vertical rail runs through the stops, dashed for the later path', () => {
    assert.match(phone, /\.qbi-route \{ display: none; \}/);
    assert.match(phone, /\.qbi-stops::before \{[^}]*border-left: 1\.5px solid #141414;/);
    assert.match(phone, /\.qbi-track-later \.qbi-stops::before \{ border-left-style: dashed; \}/);
  });
  test('each stop is a 56px row with its symbol, label and source, and a +/− cue; source links are 44px everywhere', () => {
    assert.match(phone, /\.qbi-hit \{[^}]*min-height: 56px;/);
    assert.match(phone, /\.qbi-rec\[open\] > \.qbi-hit::after \{ content: "\\2212"; \}/);
    assert.match(CSS, /^\.qbi-detail p > a \{ display: inline-flex; align-items: center; min-height: 44px; \}/m, 'in place and in the dialog, at every width');
  });
});

describe('the thin line into the results section', () => {
  test('a 1px hairline leaves the section at --qbh-route-x, the hero text edge where the results line arrives (36px on phones)', () => {
    assert.match(CSS, /^\.qbi \{ position: relative; --qbh-route-x: calc\(var\(--gutter, 24px\) \+ clamp\(28px, 6vw, 96px\)\); \}/m);
    assert.match(CSS, /@media \(max-width: 767px\) \{[\s\S]*?\.qbi \{ --qbh-route-x: 36px; \}/);
    assert.match(block('.qbi::after'), /left: var\(--qbh-route-x\); bottom: 0; width: 1px;/);
  });
});
