/**
 * The public site and the welcome email match the accepted beta scope
 * (docs/review/kan44-scope-and-recovery-draft.md at 417f16d, applied to docs/support.md in 23b4b79):
 *   - no release SHA approved, so nothing is qualified;
 *   - Ubuntu 24.04 x86_64 + Docker Engine is the only validated profile, per commit after a
 *     walkthrough, and validated is not qualified;
 *   - macOS is unvalidated (not "limited successful runs");
 *   - Claude Code and both sign-in modes (subscription, API key) are unqualified;
 *   - private repositories are not supported.
 * Pre-fix: the pages and the email said "Supported today", "Currently supported",
 * "macOS: limited successful runs", "Claude Code (supported)" and "operatingSystem": "Linux".
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { workerEnv, SKIP } = require('../helpers/worker-harness');

const ROOT = path.join(__dirname, '..', '..');
const LP = path.join(ROOT, 'landing_page');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const PUBLIC = [
  'landing_page/index.html',
  'landing_page/developers.html',
  'landing_page/build.js',
  'landing_page/_worker.js',
  ...fs.readdirSync(path.join(LP, 'src')).filter((f) => f.endsWith('.html')).map((f) => `landing_page/src/${f}`),
];

const BANNED = [
  /limited successful runs/i,
  /Currently supported/i,
  /Supported today/i,
  /"operatingSystem":\s*"Linux"/,
  /Claude Code \(supported\)/i,
  /not a validated supported environment/i,
];

// The scope statements a reader must see where the platform and sign-in are described.
const scopeClaims = (t, where) => {
  assert.match(t, /macOS[^.]{0,20}unvalidated/i, `${where}: macOS is unvalidated`);
  assert.match(t, /Ubuntu 24\.04[^.]*only validated/i, `${where}: Ubuntu 24.04 is the only validated profile`);
  assert.match(t, /per commit after a walkthrough/i, `${where}: validated per commit after a walkthrough`);
  assert.match(t, /validated is not qualified/i, `${where}: validated is not qualified`);
  assert.match(t, /sign-in modes?[^.]*unqualified/i, `${where}: both sign-in modes are unqualified`);
  assert.match(t, /private repositories[^.]{0,20}not supported/i, `${where}: private repositories are not supported`);
};
const text = (html) => html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');

describe('site scope copy (KAN-44 accepted scope)', () => {
  test('no public page, build template or worker source carries the pre-scope support claims', () => {
    for (const f of PUBLIC) {
      const t = read(f);
      for (const re of BANNED) assert.doesNotMatch(t, re, `${f} still says ${re}`);
    }
  });

  test('the developers scope table, the demo panel and both built pages state the accepted scope', () => {
    for (const f of ['landing_page/src/supported.html', 'landing_page/src/beta-cta.html', 'landing_page/index.html', 'landing_page/developers.html']) {
      scopeClaims(text(read(f)), f);
    }
    assert.match(text(read('landing_page/src/supported.html')), /No release is approved, so nothing here is qualified/);
  });

  test('the homepage logo strip makes no "supported" claim and names the validated profile', () => {
    const strip = read('landing_page/src/home-logos.html').replace(/<!--[\s\S]*?-->/g, '');
    assert.doesNotMatch(strip, /supported/i, 'no "supported" in visible text, alt text or aria labels');
    assert.match(strip, /Validated profile/);
    assert.match(strip, /Ubuntu 24\.04/);
  });

  test('the structured data names Ubuntu 24.04, not Linux, and the nav link says Scope', () => {
    for (const f of ['landing_page/index.html', 'landing_page/developers.html']) {
      assert.match(read(f), /"operatingSystem": "Ubuntu 24\.04"/, f);
    }
    assert.match(read('landing_page/developers.html'), /href="#supported" class="qb-nav-link"[^>]*>Scope</);
  });

  test('index.html and developers.html are exactly what build.js produces from src/', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-site-build-'));
    try {
      fs.mkdirSync(path.join(tmp, 'src'));
      for (const f of fs.readdirSync(path.join(LP, 'src')).filter((n) => n.endsWith('.html'))) {
        fs.copyFileSync(path.join(LP, 'src', f), path.join(tmp, 'src', f));
      }
      const r = spawnSync(process.execPath, [path.join(LP, 'build.js')], { cwd: tmp, encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      for (const f of ['index.html', 'developers.html']) {
        assert.equal(fs.readFileSync(path.join(tmp, f), 'utf8'), fs.readFileSync(path.join(LP, f), 'utf8'), `${f} is stale: run node build.js in landing_page`);
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('welcome email scope copy', { skip: SKIP }, () => {
  test('the welcome email (HTML and text) states the accepted scope, with no pre-scope claims', async () => {
    const w = await workerEnv({ env: { EMAIL_PROVIDER: 'gmail', GMAIL_CLIENT_ID: 'cid.apps.googleusercontent.com', GMAIL_CLIENT_SECRET: 'csecret', GMAIL_REFRESH_TOKEN: '1//refresh', RESEND_API_KEY: '' } });
    await w.call('POST', '/api/beta-access', { body: { email: 'scope@example.com', agent: 'Claude Code' }, headers: { 'CF-Connecting-IP': '203.0.113.9' } });
    const welcome = w.emails.find((e) => e.body.to === 'scope@example.com');
    assert.ok(welcome, 'a welcome email was sent');
    for (const [part, t] of [['html', text(welcome.body.html)], ['text', welcome.body.text]]) {
      for (const re of BANNED) assert.doesNotMatch(t, re, `${part} still says ${re}`);
      scopeClaims(t, `welcome ${part}`);
    }
  });
});
