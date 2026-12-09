/**
 * KAN-120 (ruling 10989, item 1): long supporting evidence collapses into native <details> on phones only.
 *   - The markup ships every collapsible block OPEN, so desktop and no-JavaScript visitors see it expanded.
 *   - landing_page/src/scripts/collapse.js closes the [data-qb-collapse] blocks while
 *     matchMedia('(max-width: 767px)') matches and reopens them when the window crosses to desktop.
 *   - A link or URL fragment that points inside a closed block opens it first, so the target is visible.
 *   - Both built pages load the script.
 * Tested through the real module with a fake window/document (no browser, no network).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const SITE = path.join(__dirname, '..', '..', 'landing_page');
const collapse = require(path.join(SITE, 'src', 'scripts', 'collapse.js'));

function fakeMedia(matches) {
  const listeners = [];
  return {
    matches,
    addEventListener: (type, fn) => { if (type === 'change') listeners.push(fn); },
    fire(m) { this.matches = m; listeners.forEach((fn) => fn({ matches: m })); },
  };
}

function fakeDetails(id) {
  const d = { tagName: 'DETAILS', id, open: true, parentElement: null };
  return d;
}

function fakeEnv({ small, hash = '' }) {
  const blocks = [fakeDetails('a'), fakeDetails('b')];
  const inner = { id: 'deep', tagName: 'DIV', parentElement: blocks[1] };
  const byId = { a: blocks[0], b: blocks[1], deep: inner };
  const media = fakeMedia(small);
  const docListeners = {};
  const winListeners = {};
  const win = {
    matchMedia: (q) => { assert.equal(q, '(max-width: 767px)'); return media; },
    location: { hash },
    addEventListener: (t, fn) => { (winListeners[t] = winListeners[t] || []).push(fn); },
  };
  const doc = {
    querySelectorAll: (sel) => { assert.equal(sel, 'details[data-qb-collapse]'); return blocks; },
    getElementById: (id) => byId[id] || null,
    addEventListener: (t, fn) => { (docListeners[t] = docListeners[t] || []).push(fn); },
  };
  return { win, doc, blocks, media, inner, docListeners, winListeners };
}

test('on a phone the collapsible blocks close; on desktop they stay open', () => {
  const phone = fakeEnv({ small: true });
  collapse.init(phone.win, phone.doc);
  assert.deepEqual(phone.blocks.map((d) => d.open), [false, false]);

  const desk = fakeEnv({ small: false });
  collapse.init(desk.win, desk.doc);
  assert.deepEqual(desk.blocks.map((d) => d.open), [true, true]);
});

test('crossing the 767/768 edge reopens on desktop and closes again on a phone', () => {
  const env = fakeEnv({ small: true });
  collapse.init(env.win, env.doc);
  env.blocks[0].open = true;              // the visitor opens one on the phone
  env.media.fire(false);                  // rotate / resize to desktop width
  assert.deepEqual(env.blocks.map((d) => d.open), [true, true]);
  env.media.fire(true);
  assert.deepEqual(env.blocks.map((d) => d.open), [false, false]);
});

test('a URL fragment inside a closed block opens that block', () => {
  const env = fakeEnv({ small: true, hash: '#deep' });
  collapse.init(env.win, env.doc);
  assert.equal(env.blocks[1].open, true, 'the block holding #deep is opened');
  assert.equal(env.blocks[0].open, false);
});

test('an in-page link to an element inside a closed block opens it before the jump', () => {
  const env = fakeEnv({ small: true });
  collapse.init(env.win, env.doc);
  assert.equal(env.blocks[1].open, false);
  const link = { getAttribute: (n) => (n === 'href' ? '#deep' : null) };
  const evt = { target: { closest: (sel) => (sel === 'a[href^="#"]' ? link : null) } };
  (env.docListeners.click || []).forEach((fn) => fn(evt));
  assert.equal(env.blocks[1].open, true);
});

test('on desktop a collapsible block cannot be closed by its summary (content stays expanded)', () => {
  const env = fakeEnv({ small: false });
  collapse.init(env.win, env.doc);
  const summary = { tagName: 'SUMMARY', parentElement: env.blocks[0] };
  let prevented = false;
  const evt = { target: { closest: (sel) => (sel === 'summary' ? summary : null) }, preventDefault: () => { prevented = true; } };
  (env.docListeners.click || []).forEach((fn) => fn(evt));
  assert.equal(prevented, true, 'desktop summary click is cancelled');

  const phone = fakeEnv({ small: true });
  collapse.init(phone.win, phone.doc);
  let p2 = false;
  const s2 = { tagName: 'SUMMARY', parentElement: phone.blocks[0] };
  const e2 = { target: { closest: (sel) => (sel === 'summary' ? s2 : null) }, preventDefault: () => { p2 = true; } };
  (phone.docListeners.click || []).forEach((fn) => fn(e2));
  assert.equal(p2, false, 'on a phone the summary toggles normally');
});

test('every [data-qb-collapse] block in the page sources ships open, with a summary', () => {
  const src = path.join(SITE, 'src');
  let n = 0;
  for (const f of fs.readdirSync(src).filter((x) => x.endsWith('.html'))) {
    const html = fs.readFileSync(path.join(src, f), 'utf8');
    for (const m of html.matchAll(/<details\b[^>]*data-qb-collapse[^>]*>\s*(<summary\b)?/g)) {
      n++;
      assert.match(m[0], /\sopen[\s>]/, `${f}: a data-qb-collapse block must ship open (desktop and no-JS keep it expanded)`);
      assert.ok(m[1], `${f}: a data-qb-collapse block must start with a <summary>`);
    }
  }
  assert.ok(n >= 4, `expected the long evidence blocks on both pages to be collapsible, found ${n}`);
});

test('both built pages load collapse.js', () => {
  for (const page of ['index.html', 'developers.html']) {
    const html = fs.readFileSync(path.join(SITE, page), 'utf8');
    assert.match(html, /<script src="\.\/src\/scripts\/collapse\.js" defer><\/script>/, `${page} loads collapse.js`);
  }
});
