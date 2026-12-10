/**
 * KAN-67 signup (senior brief 10995 "SIGNUP", owner overrides): build on the existing signup section, fix its
 * colours and states only. Same layout, same copy, the site's own palette (no blue/indigo/violet).
 *
 *   - SIGNUP_API is exactly the map on kan67-v2 (16c639c); _worker.js is byte-for-byte unchanged;
 *   - the real submit handler in interactions.js, run with a fake DOM:
 *       idle "Send me the setup guide" -> pending (spinner + "Sending…", the button alone disabled, duplicate
 *       submits ignored) -> success (check + "Registered") ONLY when the server says registered:true, with the
 *       existing welcome_email notes (sent / simulated / not_sent / pending) and the duplicate note unchanged ->
 *       or a recoverable error (400 / 429 / fallback messages unchanged) that keeps what was typed;
 *       status is announced through the existing #form-status live region;
 *   - persistent visible labels (no placeholder-only fields), the approved #56 scope sentences verbatim;
 *   - no orange/green hover wash on the signup form: the global button:hover / input:focus paint and the copper
 *     pointer glow are neutralised inside #beta; no orange/green paint on the signup surfaces; focus ring white on
 *     the charcoal card on both pages (owner 2026-12-09: the whole site is white and charcoal, see kan67-mono.test.js);
 *   - pressed scale(.98); under reduced motion the spinner does not spin and the button does not animate.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const LP = path.join(__dirname, '..', '..', 'landing_page');
const read = (f) => fs.readFileSync(path.join(LP, f), 'utf8');
const exists = (f) => fs.existsSync(path.join(LP, f));
const IX_SRC = read('src/scripts/interactions.js');
const CTA = read('src/beta-cta.html');
const SIGNUP_CSS = exists('src/styles/signup.css') ? read('src/styles/signup.css') : '';
const PAGES = { 'index.html': read('index.html'), 'developers.html': read('developers.html') };
const rulesOf = (css) => [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}@]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));

/* ───────────────────────── the real handler with a fake DOM ───────────────────────── */
function fakeEl(extra = {}) {
  return {
    attrs: {}, dataset: {}, listeners: {}, style: { setProperty() {}, removeProperty() {} },
    classList: { set: new Set(), add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); }, toggle(c, on) { if (on === undefined ? !this.set.has(c) : on) this.set.add(c); else this.set.delete(c); }, contains(c) { return this.set.has(c); } },
    textContent: '', innerHTML: '', disabled: false, readOnly: false,
    addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); },
    setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
    removeAttribute(k) { delete this.attrs[k]; }, hasAttribute(k) { return k in this.attrs; },
    querySelector() { return null; }, querySelectorAll() { return []; }, matches() { return false; }, closest() { return null; },
    contains() { return false; }, focus(o) { this.focused = o || {}; }, scrollIntoView() {}, getBoundingClientRect() { return { top: 0, left: 0, bottom: 0, width: 0, height: 0 }; },
    ...extra,
  };
}

function harness({ host = 'localhost', fetchImpl } = {}) {
  const label = fakeEl({ textContent: 'Send me the setup guide' });
  const btn = fakeEl({ type: 'submit', querySelector: (s) => (s === '[data-label]' ? label : null) });
  btn.textContent = 'Send me the setup guide';
  const email = fakeEl({ name: 'email', value: 'dev@example.com' });
  const agent = fakeEl({ name: 'agent', value: 'Claude Code' });
  const form = fakeEl({
    querySelector: (s) => ({ 'button[type="submit"]': btn, '[name="email"]': email, '[name="agent"]': agent }[s] || null),
    querySelectorAll: (s) => (s === 'input, button' ? [email, agent, btn] : s === 'input' ? [email, agent] : []),
  });
  const feedbackHTML = 'Quarterback runs on your machine. <a href="./privacy.html">Data and privacy</a>';
  const feedback = fakeEl({ innerHTML: feedbackHTML, textContent: 'Quarterback runs on your machine. Data and privacy' });
  feedback.attrs.role = 'status';
  const status = fakeEl();
  const byId = { 'beta-form': form, 'form-feedback': feedback, 'form-status': status };
  const calls = [];
  const sandbox = {
    console, setTimeout, clearTimeout, Promise, JSON, Math, Object, Array, encodeURIComponent,
    location: { hostname: host, hash: '' }, history: { replaceState() {} },
    scrollY: 0, innerHeight: 800, innerWidth: 1440,
    requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    addEventListener() {}, removeEventListener() {}, scrollTo() {},
    matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
    IntersectionObserver: function () { return { observe() {}, unobserve() {}, disconnect() {} }; },
    fetch: (url, opts) => { calls.push({ url, opts }); return fetchImpl(url, opts); },
    document: {
      hidden: false, documentElement: fakeEl(),
      getElementById: (id) => byId[id] || null,
      querySelector: () => null, querySelectorAll: () => [],
      addEventListener() {}, createElement: () => fakeEl(),
    },
  };
  sandbox.window = sandbox;
  vm.runInNewContext(IX_SRC, sandbox, { filename: 'interactions.js' });
  const submit = () => Promise.all((form.listeners.submit || []).map((f) => f({ preventDefault() {} })));
  return { btn, label, email, agent, form, feedback, feedbackHTML, status, calls, submit };
}
const deferred = () => { let resolve; const p = new Promise((r) => { resolve = r; }); return { p, resolve }; };
const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

describe('SIGNUP_API and the worker are unchanged', () => {
  test('SIGNUP_API is exactly the kan67-v2 map', () => {
    const literal = IX_SRC.match(/const SIGNUP_API = (\{[\s\S]*?\});/);
    assert.ok(literal, 'SIGNUP_API literal present');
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
  test('_worker.js is byte-for-byte the kan67-v2 file, except the email colour line (owner 2026-12-10: white and charcoal)', () => {
    const NEW = "// Owner 2026-12-10: the emails use the site's white and charcoal (no green or orange)\nconst BRAND = { ink: '#141414', body: '#3A3A3A', muted: '#6B6B6B', line: '#E4E4E4', accent: '#141414', warm: '#141414', bg: '#F7F7F7' };";
    const OLD = "const BRAND = { ink: '#14201C', body: '#3B4A44', muted: '#6B7A74', line: '#E3E8E5', accent: '#2F7D62', warm: '#B8642B', bg: '#F4F6F5' };";
    const src = fs.readFileSync(path.join(LP, '_worker.js'), 'utf8');
    assert.equal(src.split(NEW).length, 2, 'the colour line appears exactly once');
    const sha = crypto.createHash('sha256').update(src.replace(NEW, OLD)).digest('hex');
    assert.equal(sha, 'e9e124691556af056ab7ef834d2682826c2675b674b6ea9af4990232d72c1734', 'nothing else in the worker changed');
  });
});

describe('signup states through the real handler', () => {
  test('pending: the button alone is disabled, spinner state + "Sending…", announced, a duplicate submit is ignored', async () => {
    const d = deferred();
    const h = harness({ fetchImpl: () => d.p });
    const first = h.submit();
    assert.equal(h.btn.dataset.state, 'pending');
    assert.equal(h.btn.disabled, true);
    assert.equal(h.btn.getAttribute('aria-busy'), 'true');
    assert.equal(h.label.textContent, 'Sending…');
    assert.equal(h.email.disabled, false, 'unrelated controls stay usable');
    assert.equal(h.agent.disabled, false, 'unrelated controls stay usable');
    assert.match(h.status.textContent, /Sending…/);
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
    test(`success after registered:true (${body.duplicate ? 'duplicate' : body.welcome_email}): check + "Registered", note "${note}"`, async () => {
      const h = harness({ fetchImpl: async () => reply(200, body) });
      await h.submit();
      assert.equal(h.btn.dataset.state, 'success');
      assert.equal(h.label.textContent, 'Registered', 'registered, never "delivered"');
      assert.equal(h.btn.disabled, true, 'no resubmission after success');
      assert.equal(h.status.textContent, `Request received: ${note}.`);
      assert.ok(h.feedback.textContent.includes(note), 'the note is visible, not only announced');
      assert.doesNotMatch(h.feedback.textContent + h.label.textContent, /delivered|in your inbox/i);
      assert.equal(h.email.value, 'dev@example.com', 'the form keeps what was sent');
    });
  }

  test('a 200 without registered:true is not a success: recoverable error, input kept', async () => {
    const h = harness({ fetchImpl: async () => reply(200, { ok: true }) });
    await h.submit();
    assert.equal(h.btn.dataset.state, 'error');
    assert.equal(h.btn.disabled, false);
    assert.equal(h.label.textContent, 'Send me the setup guide');
    assert.equal(h.email.value, 'dev@example.com');
    assert.equal(h.agent.value, 'Claude Code');
    assert.match(h.feedback.innerHTML, /mailto:ashaik8\.us@gmail\.com\?subject=QB%20Beta%20Access&body=Email%3A%20dev%40example\.com/);
    assert.doesNotMatch(h.status.textContent, /Request received/);
    assert.equal(h.status.textContent, '', '"Sending…" is cleared; #form-feedback (role=status) announces the error once');
  });
  test('400 and 429 keep their messages and the typed input', async () => {
    for (const [code, msg] of [[400, 'Please check the email address (and keep the agent field under 80 characters).'], [429, 'Too many attempts from this network. Please try again in an hour.']]) {
      const h = harness({ fetchImpl: async () => reply(code, { error: 'x' }) });
      await h.submit();
      assert.equal(h.feedback.textContent, msg);
      assert.equal(h.status.textContent, '', 'announced once, by #form-feedback (role=status)');
      assert.equal(h.feedback.getAttribute('role'), 'status', '#form-feedback keeps its live role');
      assert.equal(h.btn.dataset.state, 'error');
      assert.equal(h.btn.disabled, false);
      assert.equal(h.email.value, 'dev@example.com');
      assert.equal(h.agent.value, 'Claude Code');
    }
  });
  test('a network failure is recoverable; a retry restores the privacy note and submits again', async () => {
    let n = 0;
    const h = harness({ fetchImpl: async () => { n++; if (n === 1) throw new Error('offline'); return reply(200, { registered: true, welcome_email: 'sent' }); } });
    await h.submit();
    assert.equal(h.btn.dataset.state, 'error');
    assert.match(h.feedback.innerHTML, /Something went wrong on our end/);
    const retry = h.submit();
    assert.equal(h.feedback.innerHTML, h.feedbackHTML, 'a retry clears the old error and restores the note');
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
  test('messages the handler writes carry no inline orange/green colour', () => {
    const block = IX_SRC.slice(IX_SRC.indexOf('const betaForm'), IX_SRC.indexOf('/* ── Hero coil'));
    assert.doesNotMatch(block, /style="color:#(E08A4C|6FBF9F)/i);
    assert.doesNotMatch(block, /6FBF9F|E08A4C|8A948F/i);
  });
});

describe('markup: persistent labels, button parts, scope copy', () => {
  test('both fields have a visible <label for> and are not placeholder-only', () => {
    for (const id of ['email', 'stack']) {
      const lab = CTA.match(new RegExp(`<label for="${id}"([^>]*)>([^<]+)</label>`));
      assert.ok(lab, `label for #${id}`);
      assert.doesNotMatch(lab[1], /qbx-sr|hidden|sr-only/, 'the label is visible');
      assert.ok(lab[2].trim().length > 3);
      assert.match(CTA, new RegExp(`<input id="${id}"`));
    }
  });
  test('the button: idle text in a [data-label] span, a hidden spinner and check, data-state="idle"', () => {
    const btn = CTA.match(/<button\b[^>]*type="submit"[^>]*>[\s\S]*?<\/button>/)[0];
    assert.match(btn, /data-state="idle"/);
    assert.match(btn, /<span[^>]*data-label[^>]*>Send me the setup guide<\/span>/);
    assert.match(btn, /class="qbx-spin"[^>]*aria-hidden="true"/);
    assert.match(btn, /class="qbx-check"[^>]*aria-hidden="true"/);
  });
  test('the existing live regions stay: #form-feedback (role=status) in the form, #form-status after it', () => {
    assert.match(CTA, /<p id="form-feedback" role="status"/);
    assert.ok(CTA.indexOf('id="form-status"') > CTA.indexOf('</form>'));
  });
  test('the approved #56 scope sentences are verbatim', () => {
    assert.ok(CTA.includes('<li><span>Projects</span>Public, disposable JavaScript/Node projects only. No confidential code or production secrets. Current beta validation is still in progress. Tests use node:test.</li>'));
    assert.ok(CTA.includes('<li><span>Computer</span>Ubuntu 24.04 (x86_64) with Docker Engine and 16 GB of memory. A walkthrough passed on Ubuntu 24.04 x86_64 at 54c2f24. The current version has not completed beta validation. macOS is unvalidated. No Windows.</li>'));
    assert.ok(CTA.includes('<li><span>Assistant</span>Claude Code, with your own Claude subscription or API key.</li>'));
  });
});

describe('colours: no wash, no blue, accent focus ring', () => {
  const ORANGE_GREEN = /#EF9A5E|#E08A4C|#e08547|var\(--orange\)|rgba\(\s*224,\s*13[38],\s*(76|71)|rgba\(\s*111,\s*191,\s*159|var\(--mint\)\b|var\(--mint-text\)/i;
  test('signup.css exists and both pages load it, after their other page styles', () => {
    assert.ok(SIGNUP_CSS.length > 0, 'src/styles/signup.css');
    for (const [f, html] of Object.entries(PAGES)) {
      const links = [...html.matchAll(/<link rel="stylesheet" href="\.\/([^"]+)">/g)].map((m) => m[1]);
      assert.ok(links.includes('src/styles/signup.css'), `${f} loads signup.css`);
      for (const s of ['src/styles/main.css', 'src/styles/home.css']) if (links.includes(s)) assert.ok(links.indexOf(s) < links.indexOf('src/styles/signup.css'), `${f}: ${s} before signup.css`);
    }
  });
  test('the global orange button:hover / input:focus paint is neutralised inside #beta (with !important, higher specificity)', () => {
    const rules = rulesOf(SIGNUP_CSS);
    const hover = rules.find((r) => /#beta[^,{]*button[^,{]*:hover/.test(r.sel));
    assert.ok(hover, 'a #beta … button:hover rule');
    assert.match(hover.body, /box-shadow:\s*none\s*!important/);
    assert.match(hover.body, /transform:\s*none\s*!important/);
    assert.match(hover.body, /background(-color)?:[^;]*!important/);
    const focus = rules.find((r) => /#beta[^,{]*input[^,{]*:focus/.test(r.sel));
    assert.ok(focus, 'a #beta … input:focus rule');
    assert.match(focus.body, /border-color:[^;]*!important/);
    assert.match(focus.body, /box-shadow:\s*none\s*!important/);
  });
  test('no orange/green paint or gradient on any signup rule', () => {
    const bad = rulesOf(SIGNUP_CSS).filter((r) => (/gradient\(/.test(r.body) || ORANGE_GREEN.test(r.body)) && !/:focus-visible/.test(r.sel));
    assert.deepEqual(bad.map((r) => r.sel), []);
    const home = rulesOf(read('src/styles/home.css')).filter((r) => /qbx-form-card|qbx-input|qbx-label|qbx-btn-primary|qbx-form-note/.test(r.sel) && ORANGE_GREEN.test(r.body));
    assert.deepEqual(home.map((r) => r.sel), [], 'home.css no longer paints the form mint/orange');
  });
  test('owner 2026-12-09 (3): the whole site is white and charcoal, so no page token the form could inherit is orange or mint', () => {
    const home = read('src/styles/home.css');
    assert.doesNotMatch(home, /--orange-text|--mint-text|--mint-deep/, 'the homepage accent tokens are neutral names now');
    assert.doesNotMatch(read('src/styles/main.css'), /--qbx-mint|--qbx-orange/, '/developers accent tokens are neutral names now');
  });
  test('the copper pointer glow is not drawn on the signup section', () => {
    const rules = rulesOf(SIGNUP_CSS);
    assert.ok(rules.some((r) => /#beta[^{]*\.qbh-glow-clip/.test(r.sel) && /display:\s*none/.test(r.body)), 'glow clip hidden in #beta');
    assert.ok(rules.some((r) => /\.qbh #beta\b/.test(r.sel) && /background:\s*var\(--paper\)/.test(r.body)), 'the section is opaque paper, so the page glow does not wash it');
  });
  test('owner 2026-12-09 (2): the signup form is white and charcoal only, the same on both pages: no green, no orange', () => {
    const css = SIGNUP_CSS.replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(css, /mint|orange|#6FBF9F|#86D0B2|#E08A4C|#EF9A5E|rgba\(\s*(111|224)\s*,/i, 'no mint/orange tokens or literals in signup.css');
    const rules = rulesOf(SIGNUP_CSS);
    const base = rules.find((r) => /^#beta$/.test(r.sel)).body;
    assert.match(base, /--su-card:\s*#141414/i, 'charcoal card');
    assert.match(base, /--su-btn:\s*#FFFFFF/i, 'white button');
    assert.match(base, /--su-btn-text:\s*#141414/i, 'charcoal button text');
    assert.ok(!rules.some((r) => /^\.qbh #beta /.test(r.sel) && /--su-(card|btn|ring)/.test(r.body)), 'no per-page colour override: identical on both pages');
    // every colour literal in signup.css is a neutral (r≈g≈b)
    for (const m of css.matchAll(/#([0-9a-f]{6})\b/gi)) {
      const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
      assert.ok(Math.max(r, g, b) - Math.min(r, g, b) <= 6, `#${m[1]} is not a neutral white/grey/charcoal`);
    }
  });
  test('focus ring: white on the charcoal card on both pages; links inside #beta are white/charcoal, not orange', () => {
    const rules = rulesOf(SIGNUP_CSS);
    assert.ok(rules.some((r) => /^#beta[^{]*:focus-visible/.test(r.sel) && /outline:[^;]*var\(--su-ring\)/.test(r.body)));
    assert.ok(rules.some((r) => /#beta[^{]*\ba\b/.test(r.sel) && /color:\s*(#FFFFFF|#141414|var\(--su-)/i.test(r.body)), 'a link colour rule in #beta');
  });
  test('no blue/indigo/violet in signup.css or beta-cta.html', () => {
    const hexes = [...(SIGNUP_CSS + CTA).matchAll(/#([0-9a-f]{6})\b/gi)].map((m) => m[1]);
    for (const h of hexes) {
      const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
      assert.ok(!(b > r + 24 && b > g + 8), `#${h} is blue-ish`);
    }
  });
  test('pressed scale(.98); the spinner shows only while pending and does not spin under reduced motion', () => {
    assert.match(SIGNUP_CSS, /#beta[^{]*button[^{]*:active[^{]*\{[^}]*scale\(\s*0?\.98\s*\)\s*!important/);
    assert.match(SIGNUP_CSS, /\[data-state="pending"\][^{]*\.qbx-spin[^{]*\{[^}]*display:\s*inline-block/);
    assert.match(SIGNUP_CSS, /\[data-state="success"\][^{]*\.qbx-check[^{]*\{[^}]*display:\s*inline-block/);
    assert.match(SIGNUP_CSS, /@media \(prefers-reduced-motion: reduce\)\s*\{[^@]*\.qbx-spin[^}]*animation:\s*none/);
    assert.match(SIGNUP_CSS, /\.qb-motion-off[^{]*\.qbx-spin[^{]*\{[^}]*animation:\s*none/);
    assert.match(SIGNUP_CSS, /@media \(prefers-reduced-motion: reduce\)\s*\{[^@]*#beta[^{]*button[^}]*transition:\s*none\s*!important/);
  });
});
