/**
 * KAN-67 orbit, second pass (owner feedback on the planetary orbit in "Inspect the evidence"), built on the existing orbit:
 *   1. every orbit card carries a picture with no text in it, drawn for this site (standalone SVG under media/orbit/),
 *      depicting what the card is about; warm palette only (no blue, indigo, violet or purple); the card keeps a
 *      short title outside the picture;
 *   2. one orbit holding all ten cards: the "Run artifacts" / "Engineering progress" buttons are gone; each card still
 *      says which kind it is (a record of run 0e9eede7, or a change merged after it) and links only to its own kind
 *      of evidence; the ring is spaced by arc length so cards do not pile up at the sides; pause on hover, focus,
 *      an open detail and Pause stays; keyboard focus brings a card to the front;
 *   3. phones keep the rotating orbit (a compact ring scaled to the stage, clipped so the page never scrolls
 *      sideways) instead of a static list; touch pauses, a tap opens the detail, a horizontal drag turns the ring;
 *      reduced motion (and no JS) is the static grid.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const LP = path.join(__dirname, '..', '..', 'landing_page');
const read = (f) => fs.readFileSync(path.join(LP, f), 'utf8');
const strip = (s) => s.replace(/<!--[\s\S]*?-->/g, '');
const BODY = strip(read('src/home-inspect.html'));
const CSS = read('src/styles/evidence.css');
const JS = read('src/scripts/evidence.js');
const INDEX = read('index.html');
const CARDS = BODY.match(/<li class="qbi-card"[\s\S]*?<\/li>/g) || [];
const ORBIT_DIR = path.join(LP, 'media/orbit');
const SVGS = fs.existsSync(ORBIT_DIR) ? fs.readdirSync(ORBIT_DIR).filter((f) => f.endsWith('.svg')) : [];

describe('a glass object on every card, and nothing else on its face', () => {
  test('owner 2026-12-09 (second pass): each picture is a shiny white puck on a transparent background, no tile behind it', () => {
    for (const f of SVGS) {
      const s = fs.readFileSync(path.join(ORBIT_DIR, f), 'utf8');
      assert.match(s, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 200 200"/, f);
      assert.doesNotMatch(s, /<rect width="200" height="200"|id="bg"/, `${f}: no background tile`);
      assert.match(s, /<radialGradient id="puck"/, f);
      assert.match(s, /<circle cx="100" cy="96" r="84" fill="url\(#puck\)"\/>/, f);
      for (const id of ['gloss', 'hot', 'rim', 'lip', 'bounce']) assert.match(s, new RegExp(`id="${id}"`), `${f}: shine layer ${id}`);
    }
  });
  test('owner 2026-12-09: detailed pictograms, not generic icons: a main shape plus a fine detail layer, both debossed', () => {
    for (const f of SVGS) {
      const s = fs.readFileSync(path.join(ORBIT_DIR, f), 'utf8');
      const detail = s.match(/<g data-layer="detail"[^>]*>([\s\S]*?)<\/g>/g) || [];
      assert.equal(detail.length, 3, `${f}: detail drawn as highlight, shadow and face`);
      assert.ok((detail[2].match(/<(path|circle|rect|ellipse|line)\b/g) || []).length >= 4, `${f}: at least four detail shapes`);
      assert.equal((s.match(/<g data-layer="main"/g) || []).length, 3, `${f}: main shape drawn as highlight, shadow and face`);
    }
  });
  test('ten cards, each with its own picture from media/orbit/ (decorative: the open button names the card)', () => {
    assert.equal(CARDS.length, 10);
    const srcs = [];
    for (const c of CARDS) {
      const img = c.match(/<img class="qbi-pic" src="\.\/media\/orbit\/([a-z-]+\.svg)" alt="" width="200" height="200"[^>]*>/);
      assert.ok(img, `picture missing: ${c.slice(0, 80)}`);
      assert.ok(fs.existsSync(path.join(ORBIT_DIR, img[1])), img[1]);
      srcs.push(img[1]);
    }
    assert.equal(new Set(srcs).size, 10, 'every card has its own picture');
  });
  test('the card face is the picture only: title, kind, file, excerpt and detail sit in .qbi-body, which the orbit never shows', () => {
    for (const c of CARDS) {
      const inner = c.replace(/^<li[^>]*>/, '').replace(/<\/li>$/, '').trim();
      assert.match(inner, /^<img class="qbi-pic"[^>]*>\s*<div class="qbi-body">[\s\S]*<\/div>$/, 'img, then one .qbi-body');
      assert.match(inner, /<div class="qbi-body">\s*<h4>[^<]{3,40}<\/h4>/, 'the title is kept for the detail view and the grid');
    }
    assert.match(CSS, /\.qbi\.is-orbit \.qbi-body\s*\{\s*display:\s*none;?\s*\}/);
    assert.doesNotMatch(CSS, /\.qbi\.is-orbit \.qbi-card h4|\.qbi\.is-orbit \.qbi-kind|\.qbi\.is-compact \.qbi-card h4/, 'no orbit styling for face text');
  });
  test('each card stays a button whose accessible name says what it is and which kind', () => {
    assert.match(JS, /b\.setAttribute\('aria-label', 'Open details: ' \+ c\.querySelector\('h4'\)\.textContent \+ ' \\u2014 ' \+ \(c\.dataset\.cat === 'run' \? 'run 0e9eede7 record' : 'merged after the run'\)\)/);
  });
  test('the pictures are hand-authored SVG: no text, no fonts, no embedded or linked images, no scripts', () => {
    assert.ok(SVGS.length >= 10);
    for (const f of SVGS) {
      const s = fs.readFileSync(path.join(ORBIT_DIR, f), 'utf8');
      assert.match(s, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 200 200"/, f);
      assert.doesNotMatch(s, /<(text|tspan|textPath|title|desc|image|foreignObject|script|style|use|a)\b/i, f);
      assert.doesNotMatch(s, /href|font|url\((?!#)|data:/i, f);
      assert.ok(fs.statSync(path.join(ORBIT_DIR, f)).size < 16000, `${f} stays small`);
    }
  });
  test('glass, not clipart: every picture is built from gradients and transparency', () => {
    for (const f of SVGS) {
      const s = fs.readFileSync(path.join(ORBIT_DIR, f), 'utf8');
      assert.match(s, /<linearGradient\b/, f);
      assert.match(s, /stop-opacity="0?\.\d+"/, f);
      assert.match(s, /feGaussianBlur/, f);
    }
  });
  test('monochrome: white, greys and charcoal only (no green, orange, blue, violet or any other hue)', () => {
    const sat = (r, g, b) => { const mx = Math.max(r, g, b) / 255, mn = Math.min(r, g, b) / 255, l = (mx + mn) / 2; return mx === mn ? 0 : (mx - mn) / (1 - Math.abs(2 * l - 1)); };
    for (const f of SVGS) {
      const s = fs.readFileSync(path.join(ORBIT_DIR, f), 'utf8');
      for (const m of s.matchAll(/#([0-9a-f]{6}|[0-9a-f]{3})\b/gi)) {
        let h = m[1]; if (h.length === 3) h = h.split('').map((x) => x + x).join('');
        const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
        assert.ok(sat(r, g, b) < 0.08, `${f}: ${m[0]} has a hue`);
      }
      assert.doesNotMatch(s, /\b(green|orange|blue|navy|indigo|violet|purple|magenta|cyan|teal|lavender|red|yellow|lime|mint)\b|rgb|hsl/i, f);
    }
  });
  test('no tile behind the puck (owner 2026-12-09: the puck floats on the page)', () => {
    assert.doesNotMatch(CSS, /\.qbi-pic\s*\{[^}]*background:\s*radial-gradient/, 'no tile behind the puck');
  });
  test('home-inspect still has no stock photos', () => {
    assert.doesNotMatch(BODY, /unsplash|stock|\.(?:jpe?g|webp|png)\b/i);
  });
});

describe('one orbit with every card', () => {
  test('no category buttons, one list of cards', () => {
    assert.doesNotMatch(BODY, /data-qbi-cat\b/);
    assert.doesNotMatch(JS, /catBtns|showCat/);
    assert.equal((BODY.match(/data-qbi-cards/g) || []).length, 1);
  });
  test('each card names its kind and links only to its own kind of evidence', () => {
    let run = 0, merged = 0;
    for (const c of CARDS) {
      const kind = c.match(/data-cat="(run|progress)"/);
      assert.ok(kind, 'data-cat');
      if (kind[1] === 'run') {
        run++;
        assert.match(c, /<p class="qbi-kind">Run 0e9eede7<\/p>/);
        assert.match(c, /blob\/d30deb8fb0d68ac4de180af56bd99e7fe6d34802\//);
        assert.doesNotMatch(c, /\/pull\/\d+/);
      } else {
        merged++;
        assert.match(c, /<p class="qbi-kind">Merged after the run<\/p>/);
        assert.match(c, /\/pull\/\d+/);
        assert.doesNotMatch(c, /d30deb8/);
      }
    }
    assert.deepEqual([run, merged], [5, 5]);
  });
  test('the note says which cards are the run and which merged after it, and that merged code is not qualification', () => {
    assert.match(BODY, /<p class="qbi-note">[^<]*run 0e9eede7[^<]*d30deb8[^<]*after that rehearsal[^<]*not private-beta qualification/i);
  });
  test('cards are spaced by arc length on the wide ring, so they do not pile up at the sides', () => {
    assert.match(JS, /arcTable/);
    assert.match(JS, /const angleAt = /);
  });
  test('keyboard focus brings a card to the front; Previous and Next turn the ring by one card', () => {
    assert.match(JS, /focusin[\s\S]{0,200}:focus-visible[\s\S]{0,120}toFront\(/);
    assert.match(JS, /prev\.addEventListener\('click', \(\) => step\(-1\)\)/);
    assert.match(JS, /next\.addEventListener\('click', \(\) => step\(1\)\)/);
  });
});

describe('phones keep the orbit turning', () => {
  test('the layout is the orbit everywhere unless motion is reduced (no static row on touch)', () => {
    assert.match(JS, /const want = reduced \? 'grid' : 'orbit'/);
    assert.doesNotMatch(JS, /'row'/);
    assert.doesNotMatch(CSS, /is-row/);
  });
  test('a compact ring below 900px, sized from the stage, with deeper depth so the front card reads', () => {
    assert.match(JS, /insp\.classList\.toggle\('is-compact', compact\)/);
    assert.match(JS, /compact \? 0\.62 \+ 0\.38 \* d : 0\.9 \+ 0\.1 \* d/);
    assert.match(CSS, /\.qbi\.is-compact \.qbi-card\s*\{[^}]*width:\s*clamp\([^)]*vw/);
  });
  test('the stage clips the ring so the page never scrolls sideways; vertical scrolling still works over it', () => {
    assert.match(CSS, /\.qbi\.is-orbit \.qbi-stage\s*\{[^}]*overflow:\s*clip/);
    assert.match(CSS, /\.qbi\.is-orbit \.qbi-stage\s*\{[^}]*touch-action:\s*pan-y/);
  });
  test('touch holds the ring, a tap opens the detail, a horizontal drag turns it, then it resumes', () => {
    assert.match(JS, /const held = \(\) => hover >= 0 \|\| focus >= 0 \|\| dlg\.open \|\| touching/);   // owner 2026-12-10: no Pause button
    assert.match(JS, /pointerType !== 'mouse'/);
    assert.match(JS, /RESUME_MS/);
    assert.match(JS, /dragged/);
  });
});

describe('polish: a phone ring that fits, a laptop ring that fits', () => {
  test('phone ring: the front card and its two neighbours are prominent; the rest of the ring fades right back', () => {
    assert.match(JS, /compact \? 0\.06 \+ 0\.94 \* clamp01\(\(d - 0\.6\) \/ 0\.3\)/);
  });
  test('phone ring: the radius puts the neighbours at the stage edge (full width inside the gutters)', () => {
    assert.match(JS, /const NEAR = Math\.abs\(Math\.cos\(Math\.PI \/ 2 \+ TAU \/ N\)\)/);
  });
  test('phone: the note moves under the ring and its buttons, so the ring sits right under the heading', () => {
    assert.match(JS, /ctl\.after\(note\)/);
  });
  test('laptop: card size follows the viewport height too, so the ring fits a 720px-high screen', () => {
    assert.match(CSS, /\.qbi\.is-orbit \.qbi-card\s*\{[^}]*width:\s*clamp\(\d+px,\s*min\([^)]*vw,[^)]*vh\)/);
  });
});

describe('built page', () => {
  test('index.html carries the single orbit with its pictures', () => {
    assert.match(INDEX, /src="\.\/media\/orbit\/request\.svg"/);
    assert.doesNotMatch(INDEX, /data-qbi-cat\b/);
  });
});

describe('owner 2026-12-09: pucks float on the page, shine and turn on hover, and the ring is taller', () => {
  test('on the orbit a card is the puck alone: transparent, no border, no box shadow, round', () => {
    const m = CSS.match(/\.qbi\.is-orbit \.qbi-card\s*\{[^}]*\}/);
    assert.ok(m);
    assert.match(m[0], /background:\s*transparent/);
    assert.match(m[0], /border:\s*0/);
    assert.match(m[0], /border-radius:\s*50%/);
    assert.match(m[0], /overflow:\s*visible/);
    assert.doesNotMatch(CSS, /\.qbi\.is-orbit \.qbi-card\s*\{[^}]*box-shadow:\s*0 calc/);
  });
  test('hover and keyboard focus turn the puck in 3D and sweep a glare across it', () => {
    assert.match(CSS, /@keyframes qbi-turn\s*\{[^@]*rotateY\(/);
    assert.match(CSS, /@keyframes qbi-glare\s*\{/);
    assert.match(CSS, /\.qbi\.is-orbit \.qbi-card:has\(\.qbi-open:hover\) \.qbi-pic,\s*\.qbi\.is-orbit \.qbi-card:has\(\.qbi-open:focus-visible\) \.qbi-pic\s*\{[^}]*animation:\s*qbi-turn/);
    assert.match(CSS, /\.qbi\.is-orbit \.qbi-card::after\s*\{[^}]*border-radius:\s*50%/);
    assert.match(CSS, /\.qbi\.is-orbit \.qbi-card:has\(\.qbi-open:hover\)::after,\s*\.qbi\.is-orbit \.qbi-card:has\(\.qbi-open:focus-visible\)::after\s*\{[^}]*animation:\s*qbi-glare/);
    assert.match(CSS, /@media \(prefers-reduced-motion: reduce\)\s*\{[^}]*\.qbi-card[^{]*\{\s*animation:\s*none/);
  });
  test('the wide ring is taller: a taller stage and the full height used for the vertical radius', () => {
    const m = CSS.match(/\.qbi\.is-orbit \.qbi-stage\s*\{[^}]*height:\s*clamp\((\d+)px/);
    assert.ok(m && +m[1] >= 560, m && m[1]);
    assert.match(JS, /let b = H;/);
  });
});
