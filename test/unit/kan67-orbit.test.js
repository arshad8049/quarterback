/**
 * "Inspect the evidence": the records it carries (KAN-67), kept through the KAN-164 owner direction 11494 redesign, which
 * retires the glossy orbit of ten bevelled pucks for one two-path vector play diagram (kan67-orbit2.test.js pins the
 * diagram). This file pins the content: every one of the ten records keeps its title, kind, file or merge date, the
 * excerpt copied from its file, its detail text and its source link, exactly as they read before the redesign
 * (test/fixtures/kan164-inspect-records.json, extracted from src/home-inspect.html at e189e78). The two kinds are never
 * confused: run records link only to files pinned at d30deb8, merged changes only to their pull requests.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const LP = path.join(__dirname, '..', '..', 'landing_page');
const read = (f) => fs.readFileSync(path.join(LP, f), 'utf8');
const strip = (s) => s.replace(/<!--[\s\S]*?-->/g, '');
const BODY = strip(read('src/home-inspect.html'));
const INDEX = read('index.html');
const OLD = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'kan164-inspect-records.json'), 'utf8'));
const STOPS = BODY.match(/<li class="qbi-stop"[\s\S]*?<\/li>/g) || [];
const track = (key) => (BODY.match(new RegExp(`<section class="qbi-track qbi-track-${key}"[\\s\\S]*?</section>`)) || [''])[0];

describe('KAN-164 11494: all ten records survive the redesign', () => {
  test('ten stops, five per path, in the original order', () => {
    assert.equal(STOPS.length, 10);
    assert.equal((track('run').match(/<li class="qbi-stop"/g) || []).length, 5);
    assert.equal((track('later').match(/<li class="qbi-stop"/g) || []).length, 5);
    const titles = STOPS.map((s) => s.match(/<h4>(.*?)<\/h4>/)[1]);
    assert.deepEqual(titles, OLD.map((r) => r.h4));
  });
  OLD.forEach((r, i) => {
    test(`${r.h4}: kind, file, excerpt, detail and source link unchanged`, () => {
      const s = STOPS[i];
      assert.match(s, new RegExp(`data-cat="${r.cat}"`));
      assert.ok(s.includes(`<p class="qbi-kind">${r.kind}`), 'kind');
      assert.ok(s.includes(`<p class="qbi-file">${r.file}</p>`), 'file or merge date');
      if (r.crop != null) assert.ok(s.includes(`<p class="qbi-crop">${r.crop}</p>`), 'excerpt copied from the file');
      assert.ok(s.includes(`<div class="qbi-detail">${r.detail}</div>`), 'detail and source link');
    });
  });
});

describe('two kinds of record, never confused', () => {
  test('run records: "Run 0e9eede7 · 18 Nov 2026", each linking only to its file at d30deb8', () => {
    for (const s of STOPS.slice(0, 5)) {
      assert.match(s, /<p class="qbi-kind">Run 0e9eede7 · 18 Nov 2026<\/p>/);
      assert.equal((s.match(/blob\/d30deb8fb0d68ac4de180af56bd99e7fe6d34802\//g) || []).length, 1);
      assert.doesNotMatch(s, /\/pull\/\d+/);
    }
  });
  test('merged changes: "Merged after the run", dates and pull-request links only, framed as after the rehearsal', () => {
    const later = STOPS.slice(5).join('\n');
    for (const s of STOPS.slice(5)) { assert.match(s, /<p class="qbi-kind">Merged after the run<\/p>/); assert.doesNotMatch(s, /d30deb8|blob\//); }
    for (const pr of [35, 36, 37, 38, 40, 46]) assert.match(later, new RegExp(`https://github\\.com/arshad8049/quarterback/pull/${pr}"`));
    for (const d of ['28 Nov 2026', '8 Dec 2026']) assert.match(later, new RegExp(d));
    assert.match(BODY, /<p class="qbi-note">[^<]*run 0e9eede7[^<]*d30deb8[^<]*after that rehearsal[^<]*not private-beta qualification/i);
  });
  test('public wording: no internal ticket labels, no 4-of-50 diagnostic number, cleanup bounded to the run', () => {
    assert.doesNotMatch(BODY, /\bKAN-\d+/);
    assert.doesNotMatch(BODY, /4 of 50/);
    assert.doesNotMatch(BODY, /nothing is still running/i);
  });
});

describe('no stock pictures presented as evidence', () => {
  test('no photos, no <img>, no Unsplash or stock reference; the pucks (media/orbit/) are no longer used', () => {
    assert.doesNotMatch(BODY, /<img|unsplash|stock photo|\.jpe?g|\.webp|media\/orbit\//i);
    assert.doesNotMatch(INDEX, /media\/orbit\//);
  });
});

describe('built page', () => {
  test('index.html carries the two-path diagram with all ten records', () => {
    assert.match(INDEX, /<section id="inspect" class="qbh-sec qbi" aria-labelledby="inspect-h" data-qbi>/);
    assert.equal((INDEX.match(/<li class="qbi-stop"/g) || []).length, 10);
    assert.match(INDEX, /<script src="\.\/src\/scripts\/evidence\.js" defer><\/script>/);
  });
});
