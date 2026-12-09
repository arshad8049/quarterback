/**
 * KAN-67 first visual slice (senior brief 10995, KAN-120 10994): hero, one real-run story, signup states, footer.
 * Copy follows docs/website/kan67-copy.md (branch kan67-evidence) where it overlaps.
 *
 *   - hero: no "Supervised demos" pill; the approved headline, explanation and CTAs ("See a real run" to #run,
 *     "Request a demo" to #beta); a product workflow visual labelled "Workflow illustration" (never "live"); no coil;
 *   - run story (#run): request -> reviewed checklist -> isolated execution -> checks -> patch as a static <ol>
 *     (readable without JavaScript), each stage with a real excerpt copied from the pinned rehearsal evidence and an
 *     evidence link; a hidden-by-default tablist (JavaScript shows it) whose tabs control the stages; the caption says
 *     the checklist sign-off followed the run; the old blueprint / inspect / result sections are folded into it and
 *     their evidence links stay reachable; no stock photos presented as evidence;
 *   - signup: the real submit handler in interactions.js, run with a fake DOM: pending (disabled, "Sending…",
 *     duplicate submits ignored), success only when the server says registered:true, the welcome_email notes and
 *     the duplicate note unchanged, recoverable errors (400 / 429 / fallback) keep the typed input; SIGNUP_API is
 *     exactly the approved map; unknown hosts still fail closed;
 *   - no orange/green wash: no global button:hover / input:focus paint, no gradient on the signup surfaces, no
 *     pointer glow;
 *   - footer on both pages: a large "quarterback" wordmark and a Back to top link to a real #top target that is
 *     focusable, and the in-page handler scrolls smoothly only when reduced motion is not requested;
 *   - no em dashes in visible copy, attributes or script strings.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const acorn = require('acorn');

const LP = path.join(__dirname, '..', '..', 'landing_page');
const read = (f) => fs.readFileSync(path.join(LP, f), 'utf8');
const INDEX = read('index.html');
const DEV = read('developers.html');
const PAGES = { 'index.html': INDEX, 'developers.html': DEV };

const decode = (s) => s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&rsquo;|&lsquo;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#10;/g, '\n').replace(/&hellip;/g, '…').replace(/&mdash;/g, '—').replace(/&#8212;/g, '—');
const strip = (html) => html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ');
const text = (html) => decode(strip(html).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
/** The element that opens with the first tag matching `open` and closes at its balanced end tag. */
function element(html, open) {
  const m = html.match(open);
  if (!m) return null;
  const start = m.index;
  const tag = m[0].match(/^<([a-z0-9]+)/i)[1].toLowerCase();
  const re = new RegExp(`<${tag}\\b|</${tag}\\s*>`, 'gi');
  re.lastIndex = start + 1;
  let depth = 1, t;
  while ((t = re.exec(html))) {
    if (t[0][1] === '/') depth--; else depth++;
    if (!depth) return html.slice(start, re.lastIndex);
  }
  return html.slice(start);
}
const heroOf = (html) => element(html, /<section\b[^>]*\bclass="[^"]*\bqs-hero\b[^"]*"[^>]*>/);
const runOf = (html) => element(html, /<section\b[^>]*\bid="run"[^>]*>/);
const attr = (tag, name) => { const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`)); return m ? m[1] : null; };
const anchors = (html) => [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].map((m) => ({ tag: `<a${m[1]}>`, href: attr(`<a${m[1]}>`, 'href'), text: text(m[2]) }));

const PIN = 'd30deb8fb0d68ac4de180af56bd99e7fe6d34802';
const GH = 'https://github.com/arshad8049/quarterback';

/* ───────────────────────── hero ───────────────────────── */
describe('hero (brief 10995: copy, CTAs, workflow illustration)', () => {
  const hero = heroOf(INDEX) || '';
  test('the home hero is a .qs-hero section with the approved headline and explanation', () => {
    assert.ok(hero, 'a <section class="qs-hero"> on the homepage');
    const h1 = hero.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/);
    assert.ok(h1, 'hero h1');
    assert.equal(text(h1[1]), 'Review AI-written changes with evidence.');
    assert.ok(text(hero).includes('Approve the requirements. Quarterback runs Claude Code, checks the change, and gives you a patch to review.'));
  });
  test('the "Supervised demos" pill is gone from the hero', () => {
    assert.doesNotMatch(text(hero), /Supervised demos/i);
    assert.doesNotMatch(hero, /qbh-label/);
  });
  test('CTAs: "See a real run" goes to #run and "Request a demo" goes to #beta', () => {
    const a = anchors(hero);
    assert.ok(a.some((x) => x.text === 'See a real run' && x.href === '#run'), 'See a real run -> #run');
    assert.ok(a.some((x) => x.text === 'Request a demo' && x.href === '#beta'), 'Request a demo -> #beta');
  });
  test('the workflow visual is labelled "Workflow illustration" and never claims to be live', () => {
    const fig = element(hero, /<figure\b[^>]*data-wf[^>]*>/);
    assert.ok(fig, 'a <figure data-wf> workflow visual in the hero');
    assert.match(text(fig), /Workflow illustration/);
    assert.doesNotMatch(text(hero), /\blive\b/i);
    for (const part of ['Request', 'Checklist', 'Patch', 'Evidence']) assert.match(text(fig), new RegExp(`\\b${part}\\b`), `the illustration shows the ${part} card`);
  });
  test('the disconnected coil is gone (no canvas, no coil script)', () => {
    assert.ok(!/data-qbh-coil/.test(INDEX), 'index.html still has the coil canvas');
    assert.doesNotMatch(read('src/scripts/interactions.js'), /data-qbh-coil/);
  });
});

/* ───────────────────────── run story ───────────────────────── */
describe('real-run story (#run)', () => {
  const run = runOf(INDEX) || '';
  const stages = [...run.matchAll(/<li\b[^>]*data-rs-stage[^>]*>[\s\S]*?(?=<li\b[^>]*data-rs-stage|<\/ol>)/g)].map((m) => m[0]);
  test('#run is a section whose stages are a static ordered list, visible without JavaScript', () => {
    assert.ok(run, '<section id="run">');
    assert.match(run, /<ol\b[^>]*data-rs-stages/);
    assert.equal(stages.length, 5, 'five stages');
    for (const s of stages) {
      const open = s.match(/^<li\b[^>]*>/)[0];
      assert.doesNotMatch(open, /\shidden\b|display:\s*none|aria-hidden/, 'a stage is hidden in the markup');
    }
  });
  test('the stages keep the real order: request, reviewed checklist, isolated run, checks, patch', () => {
    const titles = stages.map((s) => text((s.match(/<h3\b[^>]*>([\s\S]*?)<\/h3>/) || [])[1] || ''));
    assert.deepEqual(titles, ['Request', 'Reviewed checklist', 'Isolated run', 'Checks', 'Patch']);
  });
  test('each stage shows a real excerpt and links its pinned evidence', () => {
    const excerpts = [
      'Show durations under one minute as seconds only, for example 30000 ms as \\"30s\\" instead of \\"0m 30s\\".', // manifest.redacted.json
      '"allowed_changes": ["src/duration.js", "test/**"]', // velora-duration-contract.json
      '[L3]   Execution done  (105756ms)  status=completed', // recorded terminal
      'outcome=VERIFIED  reproduced', // replay.txt
      '+  if (minutes === 0) return `${seconds}s`;', // candidate.diff
    ];
    assert.equal(stages.length, 5, 'five stages');
    stages.forEach((s, i) => {
      const pre = s.match(/<pre\b[^>]*>([\s\S]*?)<\/pre>/);
      assert.ok(pre, `stage ${i + 1} has a <pre> excerpt`);
      assert.ok(decode(pre[1].replace(/<[^>]*>/g, '')).includes(excerpts[i]), `stage ${i + 1} excerpt contains ${excerpts[i]}`);
      assert.ok(anchors(s).some((a) => a.href && a.href.startsWith(GH) && /\/(blob|tree)\/[0-9a-f]{40}\//.test(a.href)), `stage ${i + 1} links pinned evidence`);
    });
  });
  test('stage navigation: a tablist, hidden until JavaScript runs, whose tabs control the stages', () => {
    const list = run.match(/<div\b[^>]*role="tablist"[^>]*>/);
    assert.ok(list, 'role="tablist"');
    assert.match(list[0], /\shidden[\s>]/, 'the tablist ships hidden (the static list is the no-JS view)');
    assert.ok(attr(list[0], 'aria-label'), 'the tablist is labelled');
    const tabs = [...run.matchAll(/<button\b[^>]*role="tab"[^>]*>/g)].map((m) => m[0]);
    assert.equal(tabs.length, 5);
    const ids = stages.map((s) => attr(s.match(/^<li\b[^>]*>/)[0], 'id'));
    tabs.forEach((t, i) => {
      assert.equal(attr(t, 'aria-controls'), ids[i], `tab ${i + 1} controls stage ${i + 1}`);
      assert.equal(attr(t, 'aria-selected'), i === 0 ? 'true' : 'false');
      assert.equal(attr(t, 'type'), 'button');
    });
  });
  test('the caption keeps the real order: the checklist sign-off followed the run', () => {
    assert.match(text(run), /signed (it )?off after the run/i);
    assert.match(text(run), /One run, not a reliability (rate|figure)\./);
  });
  test('the story is told once: blueprint, inspect and result sections are folded into it', () => {
    assert.ok(!/id="open-run"|data-bp\b|data-qbi\b|id="inspect"|id="result"/.test(INDEX), 'the blueprint/inspect/result sections are still built');
    assert.ok(!/media\/evidence\/\w+\.webp/.test(INDEX), 'stock photos are not shown as evidence');
    assert.equal((INDEX.match(/\sid="run"/g) || []).length, 1, 'one #run target');
  });
  test('the folded sections\' evidence links stay reachable from the homepage', () => {
    const hrefs = anchors(INDEX).map((a) => a.href);
    for (const h of [
      `${GH}/tree/${PIN}/docs/demo/evidence/2026-11-18-velora-rehearsal`,
      `${GH}/blob/${PIN}/docs/demo/velora-duration-contract.json`,
      `${GH}/blob/${PIN}/docs/demo/evidence/2026-11-18-velora-rehearsal/candidate.diff`,
      `${GH}/blob/${PIN}/docs/demo/evidence/2026-11-18-velora-rehearsal/replay.txt`,
      `${GH}/blob/${PIN}/docs/demo/evidence/2026-11-18-velora-rehearsal/manifest.redacted.json`,
      `${GH}/blob/${PIN}/docs/demo/evidence/2026-11-18-velora-rehearsal/README.md`,
      `${GH}/blob/fb6b6210685c5a6953be550b00a9776a9e745acd/docs/security/agent-sandbox.md`,
      `${GH}/tree/main/landing_page/evidence/2026-10-15-hero-run`,
      './developers#example',
    ]) assert.ok(hrefs.includes(h), `homepage links ${h}`);
  });
  test('the pre-release / public-disposable-repo limitation stays visible near signup', () => {
    const beta = element(INDEX, /<section\b[^>]*\bid="beta"[^>]*>/);
    assert.ok(text(beta).includes('Public, disposable JavaScript/Node projects only.'));
    assert.match(text(beta), /pre-release/i);
  });
});

describe('story.js (the real module)', () => {
  const story = require(path.join(LP, 'src', 'scripts', 'story.js'));
  test('mode: static under reduced motion, swipe on touch (any width), tabs on a wide fine pointer', () => {
    assert.equal(story.modeFor({ reduced: true, touch: false, wide: true }), 'static');
    assert.equal(story.modeFor({ reduced: true, touch: true, wide: false }), 'static');
    assert.equal(story.modeFor({ reduced: false, touch: true, wide: true }), 'swipe', 'a >=768px landscape touch device swipes');
    assert.equal(story.modeFor({ reduced: false, touch: false, wide: false }), 'swipe');
    assert.equal(story.modeFor({ reduced: false, touch: false, wide: true }), 'tabs');
  });
  test('keyboard: arrows move and wrap, Home/End jump, other keys do nothing', () => {
    assert.equal(story.nextIndex('ArrowRight', 0, 5), 1);
    assert.equal(story.nextIndex('ArrowDown', 3, 5), 4);
    assert.equal(story.nextIndex('ArrowRight', 4, 5), 0);
    assert.equal(story.nextIndex('ArrowLeft', 0, 5), 4);
    assert.equal(story.nextIndex('ArrowUp', 2, 5), 1);
    assert.equal(story.nextIndex('Home', 3, 5), 0);
    assert.equal(story.nextIndex('End', 1, 5), 4);
    assert.equal(story.nextIndex('Enter', 1, 5), null);
  });
  test('the touch query uses hover/pointer, not width alone, and offscreen work stops (IntersectionObserver)', () => {
    const src = read('src/scripts/story.js');
    assert.match(src, /\(hover:\s*none\)/);
    assert.match(src, /\(pointer:\s*coarse\)/);
    assert.match(src, /prefers-reduced-motion:\s*reduce/);
    assert.match(src, /IntersectionObserver/);
  });
  test('the homepage loads story.js', () => {
    assert.match(INDEX, /<script src="\.\/src\/scripts\/story\.js" defer><\/script>/);
  });
});

/* ───────────────────────── signup, through the real handler ───────────────────────── */
const IX_SRC = read('src/scripts/interactions.js');

function fakeEl(extra = {}) {
  const el = {
    attrs: {}, dataset: {}, listeners: {}, style: { setProperty() {}, removeProperty() {} },
    classList: { set: new Set(), add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); }, toggle(c, on) { if (on === undefined ? !this.set.has(c) : on) this.set.add(c); else this.set.delete(c); }, contains(c) { return this.set.has(c); } },
    textContent: '', innerHTML: '', disabled: false,
    addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); },
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    removeAttribute(k) { delete this.attrs[k]; }, hasAttribute(k) { return k in this.attrs; },
    querySelector() { return null; }, querySelectorAll() { return []; }, matches() { return false; }, closest() { return null; },
    contains() { return false; }, focus(o) { this.focused = o || {}; }, scrollIntoView(o) { this.scrolled = o; },
    ...extra,
  };
  return el;
}

function harness({ host = 'localhost', reduced = false, fetchImpl, links = [] } = {}) {
  const label = fakeEl({ textContent: 'Send me the setup guide' });
  const btn = fakeEl({ type: 'submit', querySelector: (s) => (s === '[data-label]' ? label : null) });
  btn.textContent = 'Send me the setup guide';
  const email = fakeEl({ name: 'email', value: 'dev@example.com' });
  const agent = fakeEl({ name: 'agent', value: 'Claude Code' });
  const form = fakeEl({
    querySelector: (s) => ({ 'button[type="submit"]': btn, '[name="email"]': email, '[name="agent"]': agent }[s] || null),
    querySelectorAll: (s) => (s === 'input, button' ? [email, agent, btn] : []),
  });
  const feedback = fakeEl({ textContent: 'Quarterback runs on your machine.' });
  const status = fakeEl();
  const top = fakeEl({ id: 'top' });
  top.attrs.tabindex = '-1';
  const byId = { 'beta-form': form, 'form-feedback': feedback, 'form-status': status, top };
  const calls = [];
  const sandbox = {
    console, setTimeout, clearTimeout, Promise, JSON, Math, Object, Array, encodeURIComponent,
    location: { hostname: host, hash: '' },
    history: { replaceState() {} },
    scrollY: 0, innerHeight: 800,
    requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    addEventListener() {}, removeEventListener() {}, scrollTo() {},
    matchMedia: (q) => ({ matches: /reduced-motion/.test(q) ? reduced : false, addEventListener() {}, addListener() {} }),
    fetch: (url, opts) => { calls.push({ url, opts }); return fetchImpl(url, opts); },
    document: {
      hidden: false,
      documentElement: fakeEl(),
      getElementById: (id) => byId[id] || null,
      querySelector: () => null,
      querySelectorAll: (s) => (s === 'a[href^="#"]' ? links : []),
      addEventListener() {}, createElement: () => fakeEl(),
    },
  };
  sandbox.window = sandbox;
  vm.runInNewContext(IX_SRC, sandbox, { filename: 'interactions.js' });
  const submit = () => Promise.all((form.listeners.submit || []).map((f) => f({ preventDefault() {} })));
  return { btn, label, email, agent, form, feedback, status, top, calls, submit };
}
const deferred = () => { let resolve; const p = new Promise((r) => { resolve = r; }); return { p, resolve }; };
const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

describe('signup states (the real interactions.js handler with a fake DOM)', () => {
  test('pending: disabled, "Sending…", announced, and a second submit is ignored', async () => {
    const d = deferred();
    const h = harness({ fetchImpl: () => d.p });
    const first = h.submit();
    assert.equal(h.btn.disabled, true);
    assert.equal(h.btn.dataset.state, 'pending');
    assert.equal(h.label.textContent, 'Sending…');
    assert.equal(h.btn.getAttribute('aria-busy'), 'true');
    assert.match(h.status.textContent, /Sending/);
    await h.submit();
    assert.equal(h.calls.length, 1, 'duplicate submission while pending');
    assert.equal(h.calls[0].url, '/api/beta-access');
    assert.deepEqual(JSON.parse(h.calls[0].opts.body), { email: 'dev@example.com', agent: 'Claude Code' });
    d.resolve(reply(200, { registered: true, welcome_email: 'sent' }));
    await first;
  });

  const NOTES = [
    [{ registered: true, welcome_email: 'sent' }, 'confirmation email sent'],
    [{ registered: true, welcome_email: 'simulated' }, 'saved in the test environment (preview): no email is sent'],
    [{ registered: true, welcome_email: 'not_sent' }, 'you are registered; we could not send a confirmation email, and we will contact you directly'],
    [{ registered: true, welcome_email: 'pending' }, 'you are registered; the confirmation email is delayed and will be retried'],
    [{ registered: true, duplicate: true, welcome_email: 'sent' }, 'you were already on the list'],
  ];
  for (const [body, note] of NOTES) {
    test(`success only after registered:true (${body.duplicate ? 'duplicate' : body.welcome_email}): check state and "${note}"`, async () => {
      const h = harness({ fetchImpl: async () => reply(200, body) });
      await h.submit();
      assert.equal(h.btn.dataset.state, 'success');
      assert.equal(h.label.textContent, 'Registered', 'the button says registered, not delivered');
      assert.equal(h.btn.disabled, true, 'no resubmission after success');
      assert.equal(h.status.textContent, `Request received: ${note}.`);
      assert.ok(h.form.innerHTML.includes(note) || h.feedback.textContent.includes(note) || h.feedback.innerHTML.includes(note), 'the note is shown, not only announced');
    });
  }

  test('a 200 without registered:true is not a success; the input is kept and the form is usable again', async () => {
    const h = harness({ fetchImpl: async () => reply(200, { ok: true }) });
    await h.submit();
    assert.notEqual(h.btn.dataset.state, 'success');
    assert.equal(h.btn.dataset.state, 'error');
    assert.equal(h.btn.disabled, false);
    assert.equal(h.label.textContent, 'Send me the setup guide');
    assert.equal(h.email.value, 'dev@example.com');
    assert.match(h.feedback.innerHTML, /mailto:ashaik8\.us@gmail\.com\?subject=QB%20Beta%20Access&body=Email%3A%20dev%40example\.com/);
    assert.doesNotMatch(h.status.textContent, /Request received/);
  });
  test('400 and 429 keep their messages and the typed input', async () => {
    for (const [code, msg] of [[400, 'Please check the email address (and keep the agent field under 80 characters).'], [429, 'Too many attempts from this network. Please try again in an hour.']]) {
      const h = harness({ fetchImpl: async () => reply(code, { error: 'x' }) });
      await h.submit();
      assert.equal(h.feedback.textContent, msg);
      assert.equal(h.btn.dataset.state, 'error');
      assert.equal(h.btn.disabled, false);
      assert.equal(h.email.value, 'dev@example.com');
      assert.equal(h.agent.value, 'Claude Code');
    }
  });
  test('a network failure is recoverable: fallback message, button usable, a retry submits again', async () => {
    let n = 0;
    const h = harness({ fetchImpl: async () => { n++; if (n === 1) throw new Error('offline'); return reply(200, { registered: true, welcome_email: 'sent' }); } });
    await h.submit();
    assert.equal(h.btn.dataset.state, 'error');
    assert.match(h.feedback.innerHTML, /Something went wrong on our end/);
    const retry = h.submit();
    assert.doesNotMatch(h.feedback.innerHTML, /Something went wrong/, 'a retry clears the old error message');
    await retry;
    assert.equal(h.calls.length, 2);
    assert.equal(h.btn.dataset.state, 'success');
  });
  test('an unknown host still fails closed and never calls fetch', async () => {
    const h = harness({ host: 'evil.example.com', fetchImpl: async () => reply(200, { registered: true }) });
    assert.equal(h.btn.disabled, true);
    assert.equal(h.email.disabled, true);
    assert.match(h.feedback.innerHTML, /href="https:\/\/quarterbackdev\.com\/#beta"/);
    await h.submit();
    assert.equal(h.calls.length, 0);
  });
  test('the preview posts to staging', async () => {
    const h = harness({ host: 'arshad8049.github.io', fetchImpl: async () => reply(200, { registered: true, welcome_email: 'simulated' }) });
    await h.submit();
    assert.equal(h.calls[0].url, 'https://quarterback-staging.velorallc.workers.dev/api/beta-access');
  });
  test('SIGNUP_API is exactly the approved map', () => {
    const literal = IX_SRC.match(/const SIGNUP_API = (\{[\s\S]*?\});/);
    assert.deepEqual(JSON.parse(JSON.stringify(vm.runInNewContext(`(${literal[1]})`))), {
      'quarterbackdev.com': '',
      'www.quarterbackdev.com': '',
      'quarterback.velorallc.workers.dev': '',
      'quarterback-staging.velorallc.workers.dev': '',
      'arshad8049.github.io': 'https://quarterback-staging.velorallc.workers.dev',
      localhost: '',
      '127.0.0.1': '',
    });
  });
  test('the form markup: persistent visible labels, a button with a label span and a spinner, idle text', () => {
    const src = read('src/beta-cta.html');
    assert.match(src, /<label for="email"[^>]*>Work email<\/label>/);
    assert.match(src, /<label for="stack"[^>]*>[^<]+<\/label>/);
    const btn = element(src, /<button\b[^>]*type="submit"[^>]*>/);
    assert.match(btn, /<span[^>]*data-label[^>]*>Send me the setup guide<\/span>/);
    assert.match(btn, /class="[^"]*qbx-spin[^"]*"[^>]*aria-hidden="true"/);
  });
});

/* ───────────────────────── no orange/green wash ───────────────────────── */
describe('no decorative orange/green wash on signup', () => {
  const sheets = ['src/styles/main.css', 'src/styles/home.css', 'src/styles/system.css', 'src/styles/tokens.css'].filter((f) => fs.existsSync(path.join(LP, f)));
  const rules = sheets.flatMap((f) => [...read(f).replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map((m) => ({ f, sel: m[1].trim(), body: m[2] })));
  const ORANGE_GREEN = /#EF9A5E|#E08A4C|rgba\(\s*224,\s*13[38],\s*(76|71)|rgba\(\s*111,\s*191,\s*159/i;
  test('no global button:hover / input:focus rule paints orange', () => {
    const bad = rules.filter((r) => r.sel.split(',').some((s) => /^(button|input)(:hover|:focus|:active)/.test(s.trim())) && ORANGE_GREEN.test(r.body));
    assert.deepEqual(bad.map((r) => `${r.f}: ${r.sel}`), []);
  });
  test('the signup surfaces carry no gradient or orange/green paint', () => {
    const bad = rules.filter((r) => /qbx-try|qbx-form-card|qbx-input|qbx-btn-primary|#beta\b/.test(r.sel) && (/gradient\(/.test(r.body) || ORANGE_GREEN.test(r.body)));
    assert.deepEqual(bad.map((r) => `${r.f}: ${r.sel}`), []);
  });
  test('no pointer glow is drawn over the page or the form', () => {
    assert.doesNotMatch(IX_SRC, /qbh-glow/);
  });
  test('the button has a pressed scale(.98) and the spinner stops under reduced motion', () => {
    const sys = read('src/styles/system.css');
    assert.match(sys, /qbx-btn-primary:active[^{]*\{[^}]*scale\(\s*0?\.98\s*\)/);
    assert.match(sys, /@media \(prefers-reduced-motion: reduce\)[\s\S]*qbx-spin/);
  });
});

/* ───────────────────────── footer and back to top ───────────────────────── */
describe('footer: wordmark and Back to top on both pages', () => {
  for (const [file, html] of Object.entries(PAGES)) {
    test(`${file}: a real, focusable #top target at the top of the page`, () => {
      const top = html.match(/<[a-z]+\b[^>]*\sid="top"[^>]*>/);
      assert.ok(top, 'an element with id="top"');
      assert.equal(attr(top[0], 'tabindex'), '-1', '#top takes programmatic focus');
      assert.ok(top.index < html.indexOf('<main'), '#top comes before <main>');
      assert.equal((html.match(/\sid="top"/g) || []).length, 1);
    });
    test(`${file}: the footer has the "quarterback" wordmark and a Back to top link to #top`, () => {
      const foot = element(html, /<footer\b[^>]*>/);
      assert.ok(foot);
      assert.match(foot, /class="[^"]*qs-wordmark[^"]*"[^>]*>quarterback</);
      assert.ok(anchors(foot).some((a) => a.href === '#top' && /^Back to top/.test(a.text)), 'Back to top -> #top');
    });
  }
  const link = { getAttribute: (n) => (n === 'href' ? '#top' : null), listeners: {}, addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); } };
  for (const reduced of [false, true]) {
    test(`Back to top through the real handler: ${reduced ? 'no smooth scroll under reduced motion' : 'smooth scroll'} and focus moves to #top`, () => {
      link.listeners = {};
      const h = harness({ reduced, links: [link], fetchImpl: async () => reply(500, {}) });
      let prevented = false;
      link.listeners.click.forEach((f) => f({ preventDefault() { prevented = true; } }));
      assert.equal(prevented, true);
      assert.equal(h.top.scrolled.behavior, reduced ? 'auto' : 'smooth');
      assert.equal(h.top.focused && h.top.focused.preventScroll, true, "focus moves to #top without a second jump");
    });
  }
});

/* ───────────────────────── em dashes ───────────────────────── */
describe('no em dashes in visible copy', () => {
  const DASH = /—|&mdash;|&#8212;|&#x2014;/i;
  for (const [file, html] of Object.entries(PAGES)) {
    test(`${file}: text and attributes`, () => {
      const t = text(html);
      const hit = t.match(new RegExp(`.{0,40}${DASH.source}.{0,40}`, 'i'));
      assert.equal(hit, null, hit && hit[0]);
      const attrs = [...strip(html).matchAll(/\s(?:alt|aria-label|title|placeholder|content)="([^"]*)"/g)].map((m) => m[1]).filter((v) => DASH.test(v));
      assert.deepEqual(attrs, []);
    });
  }
  for (const f of ['src/scripts/interactions.js', 'src/scripts/story.js']) {
    test(`${f}: string literals`, () => {
      const lits = [];
      const ast = acorn.parse(read(f), { ecmaVersion: 'latest', sourceType: 'script', allowReturnOutsideFunction: true });
      (function walk(n) {
        if (!n || typeof n.type !== 'string') return;
        if (n.type === 'Literal' && typeof n.value === 'string') lits.push(n.value);
        if (n.type === 'TemplateElement') lits.push(n.value.cooked);
        for (const k of Object.keys(n)) { const v = n[k]; if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v.type === 'string') walk(v); }
      })(ast);
      assert.deepEqual(lits.filter((s) => DASH.test(s)), []);
    });
  }
});
