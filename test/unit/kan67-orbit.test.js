/**
 * "Explore the evidence" (#inspect): the records it carries (KAN-67), kept through the KAN-164 redesigns. Owner revision 11496
 * restores the orbit (kan67-orbit2.test.js pins the orbit, the planets and the behaviour). This file pins the content: every
 * one of the ten records keeps its title, provenance, file or merge date, the excerpt copied from its file, its detail text
 * and its source link, exactly as they read before the redesigns (test/fixtures/kan164-inspect-records.json, extracted from
 * src/home-inspect.html at e189e78), now inside each record's details. Each record also says which kind it is ("Recorded
 * run" or "Later change") with one useful sentence taken from its own detail text. The two kinds are never confused: run
 * records link only to files pinned at d30deb8, later changes only to their pull requests.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const LP = path.join(__dirname, '..', '..', 'landing_page');
const read = (f) => fs.readFileSync(path.join(LP, f), 'utf8');
const strip = (s) => s.replace(/<!--[\s\S]*?-->/g, '');
const text = (s) => s.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const BODY = strip(read('src/home-inspect.html'));
const INDEX = read('index.html');
const OLD = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'kan164-inspect-records.json'), 'utf8'));
const CARDS = BODY.match(/<li class="qbi-card"[\s\S]*?<\/li>/g) || [];
const IDS = ['request', 'checklist', 'checks', 'patch', 'run', 'cleanup', 'safety', 'memory', 'diagnostics', 'approval'];

describe('KAN-164 11496: all ten records, in the original order', () => {
  test('ten cards with stable ids for direct links: five recorded-run records, then five later changes', () => {
    assert.equal(CARDS.length, 10);
    CARDS.forEach((c, i) => assert.match(c, new RegExp(`^<li class="qbi-card" id="qbi-${IDS[i]}" data-word="${i}" data-cat="${i < 5 ? 'run' : 'progress'}">`)));
    assert.deepEqual(CARDS.map((c) => c.match(/<h4>(.*?)<\/h4>/)[1]), OLD.map((r) => r.h4));
  });
  OLD.forEach((r, i) => {
    test(`${r.h4}: provenance, file, excerpt, detail and source link unchanged, inside the details`, () => {
      const c = CARDS[i];
      const more = (c.match(/<details class="qbi-more">[\s\S]*?<\/details>/) || [''])[0];
      assert.ok(more, 'details');
      assert.match(more, /<summary>Dates, files and links<\/summary>/);
      assert.ok(more.includes(`<p class="qbi-kind">${r.kind}</p>`), 'provenance');
      assert.ok(more.includes(`<p class="qbi-file">${r.file}</p>`), 'file or merge date');
      if (r.crop != null) assert.ok(more.includes(`<p class="qbi-crop">${r.crop}</p>`), 'excerpt copied from the file');
      assert.ok(more.includes(`<div class="qbi-detail">${r.detail}</div>`), 'detail and source link');
    });
    test(`${r.h4}: says its kind and gives one useful sentence from its own record`, () => {
      const c = CARDS[i];
      assert.match(c, new RegExp(`<p class="qbi-label">${r.cat === 'run' ? 'Recorded run' : 'Later change'}</p>`));
      const sum = text((c.match(/<p class="qbi-sum">([\s\S]*?)<\/p>/) || ['', ''])[1]);
      assert.ok(sum.length > 20 && sum.length < 120, `one short sentence: ${sum}`);
      assert.equal((sum.match(/[.!?](\s|$)/g) || []).length, 1, 'one sentence');
      // drawn from the record itself (its detail or its excerpt), so the sentence adds no new claim
      const source = text(r.detail + ' ' + (r.crop || '')).toLowerCase();
      const words = sum.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 4);
      const hit = words.filter((w) => source.includes(w)).length;
      assert.ok(hit / words.length >= 0.6, `sentence wording comes from the record (${hit}/${words.length}): ${sum}`);
    });
  });
});

describe('two kinds of record, never confused', () => {
  test('recorded run: provenance "Run 0e9eede7", each linking only to its file at d30deb8', () => {
    for (const c of CARDS.slice(0, 5)) {
      assert.match(c, /<p class="qbi-kind">Run 0e9eede7<\/p>/);
      assert.equal((c.match(/blob\/d30deb8fb0d68ac4de180af56bd99e7fe6d34802\//g) || []).length, 1);
      assert.doesNotMatch(c, /\/pull\/\d+/);
    }
  });
  test('later changes: "Merged after the run", dates and pull-request links only', () => {
    const later = CARDS.slice(5).join('\n');
    for (const c of CARDS.slice(5)) { assert.match(c, /<p class="qbi-kind">Merged after the run<\/p>/); assert.doesNotMatch(c, /d30deb8|blob\//); }
    for (const pr of [35, 36, 37, 38, 40, 46]) assert.match(later, new RegExp(`https://github\\.com/arshad8049/quarterback/pull/${pr}"`));
    for (const d of ['28 Nov 2026', '8 Dec 2026']) assert.match(later, new RegExp(d));
  });
  test('the list names every record with its kind marker, and the key explains the markers', () => {
    const list = (BODY.match(/<ol class="qbi-list">[\s\S]*?<\/ol>/) || [''])[0];
    const items = [...list.matchAll(/<a href="#qbi-([a-z]+)" data-qbi-pick="(\d)"><span class="qbi-dot qbi-dot-(run|progress)" aria-hidden="true"><\/span>([^<]+)<\/a>/g)];
    assert.equal(items.length, 10);
    items.forEach((m, i) => { assert.equal(m[1], IDS[i]); assert.equal(+m[2], i); assert.equal(m[3], i < 5 ? 'run' : 'progress'); assert.equal(m[4], OLD[i].h4); });
    assert.match(BODY, /<span class="qbi-key">[^]*Recorded run[^]*Later change<\/span>/);
  });
  test('public wording: no internal ticket labels, no 4-of-50 diagnostic number, cleanup bounded to the run', () => {
    assert.doesNotMatch(BODY, /\bKAN-\d+/);
    assert.doesNotMatch(BODY, /4 of 50/);
    assert.doesNotMatch(BODY, /nothing is still running/i);
  });
});

describe('no stock pictures presented as evidence', () => {
  test('no photos, no <img>, no stock reference; the white pucks (media/orbit/) are no longer used', () => {
    assert.doesNotMatch(BODY, /<img|unsplash|stock photo|\.jpe?g|\.webp|media\/orbit\//i);
    assert.doesNotMatch(INDEX, /media\/orbit\//);
  });
});

describe('built page', () => {
  test('index.html carries the orbit section with all ten records and the script', () => {
    assert.match(INDEX, /<section id="inspect" class="qbh-sec qbi" aria-labelledby="inspect-h" data-qbi>/);
    assert.equal((INDEX.match(/<li class="qbi-card"/g) || []).length, 10);
    assert.match(INDEX, /<script src="\.\/src\/scripts\/evidence\.js" defer><\/script>/);
  });
});
