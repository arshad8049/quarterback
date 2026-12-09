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

describe('a picture on every card', () => {
  test('ten cards, each with one picture from media/orbit/ and a title outside it', () => {
    assert.equal(CARDS.length, 10);
    const srcs = [];
    for (const c of CARDS) {
      const img = c.match(/<img class="qbi-pic" src="\.\/media\/orbit\/([a-z-]+\.svg)" alt="([^"]+)" width="240" height="160"[^>]*>/);
      assert.ok(img, `picture missing: ${c.slice(0, 80)}`);
      assert.ok(fs.existsSync(path.join(ORBIT_DIR, img[1])), img[1]);
      srcs.push(img[1]);
      assert.match(c.slice(c.indexOf(img[0]) + img[0].length), /<h4>[^<]{3,40}<\/h4>/, 'a short title after the picture');
    }
    assert.equal(new Set(srcs).size, 10, 'every card has its own picture');
  });
  test('the pictures are drawn SVG: no text, no fonts, no embedded or linked images, no scripts', () => {
    assert.ok(SVGS.length >= 10);
    for (const f of SVGS) {
      const s = fs.readFileSync(path.join(ORBIT_DIR, f), 'utf8');
      assert.match(s, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 240 160"/, f);
      assert.doesNotMatch(s, /<(text|tspan|textPath|title|desc|image|foreignObject|script|style|use|a)\b/i, f);
      assert.doesNotMatch(s, /href|font|url\(|data:/i, f);
      assert.ok(fs.statSync(path.join(ORBIT_DIR, f)).size < 12000, `${f} stays small`);
    }
  });
  test('the pictures use only the warm palette (no blue, indigo, violet or purple, by hex or by name)', () => {
    const ok = new Set(['#141414', '#fbf8f3', '#efe4d4', '#e2c4a0', '#f4ece1', '#e08547', '#f5d6bd', '#6eb696', '#d3eadf', '#1f6146', '#b8b0a4']);
    for (const f of SVGS) {
      const s = fs.readFileSync(path.join(ORBIT_DIR, f), 'utf8');
      for (const m of s.matchAll(/#[0-9a-f]{3,8}\b/gi)) assert.ok(ok.has(m[0].toLowerCase()), `${f}: ${m[0]}`);
      assert.doesNotMatch(s, /\b(blue|navy|indigo|violet|purple|magenta|cyan|teal|lavender)\b|rgb|hsl/i, f);
    }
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
    assert.match(JS, /const held = \(\) => userPaused \|\| hover >= 0 \|\| focus >= 0 \|\| dlg\.open \|\| touching/);
    assert.match(JS, /pointerType !== 'mouse'/);
    assert.match(JS, /RESUME_MS/);
    assert.match(JS, /dragged/);
  });
});

describe('polish: a phone ring that fits, a laptop ring that fits', () => {
  test('phone ring: only the front card shows its title and label (below its picture); every other card is picture only', () => {
    assert.match(CSS, /\.qbi\.is-compact \.qbi-card:not\(\.is-front\) h4,\s*\.qbi\.is-compact \.qbi-card:not\(\.is-front\) \.qbi-kind\s*\{[^}]*visibility:\s*hidden/);
    assert.match(CSS, /\.qbi\.is-compact \.qbi-card h4\s*\{[^}]*position:\s*absolute;[^}]*top:\s*calc\(100% \+/);
    assert.doesNotMatch(CSS, /opacity:\s*calc\(\(var\(--qbi-d\)/, 'no half-faded text fragments');
  });
  test('phone ring: the front card and its two neighbours are prominent; the rest of the ring fades right back', () => {
    assert.match(JS, /compact \? 0\.06 \+ 0\.94 \* clamp01\(\(d - 0\.6\) \/ 0\.3\)/);
  });
  test('phone ring: the radius puts the neighbours at the stage edge (full width inside the gutters), with room for the caption', () => {
    assert.match(JS, /const NEAR = Math\.abs\(Math\.cos\(Math\.PI \/ 2 \+ TAU \/ N\)\)/);
    assert.match(JS, /capH/);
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
