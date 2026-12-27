/**
 * The public site and the welcome email state the accepted beta scope in plain sentences
 * (KAN-44 accepted scope, docs/support.md; copy ruling KAN-44 10970 F2 / KAN-67 10973):
 *   - the exact scope sentence: "Public, disposable JavaScript/Node projects only. No confidential
 *     code or production secrets. Current beta validation is still in progress." in the scope
 *     section, the signup panel and both welcome email bodies;
 *   - "A walkthrough passed on Ubuntu 24.04 x86_64 at 54c2f24. The current version has not completed
 *     beta validation." (54c2f24 is the walkthrough commit recorded in docs/support.md); macOS is
 *     unvalidated; no repeated "validated is not qualified" / "unqualified" jargon;
 *   - qb doctor checks prerequisites, not beta readiness (never "checks a machine against this list");
 *   - security: "No general security audit; a limited credential scan can hold a patch and is not
 *     proof that it contains no secrets." instead of a blanket "security scanning is not part of
 *     verification";
 *   - a link to the exact support matrix (docs/support.md) next to the scope text;
 *   - the HTML and plain-text welcome email say the same thing, and nothing claims email delivery is fixed.
 * Pre-fix (708f5e9): "per commit after a walkthrough; validated is not qualified" and "unqualified" in
 * every block, "qb doctor checks a machine against this list", "security scanning are not part of
 * verification", and no single plain scope sentence.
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

const SCOPE = 'Public, disposable JavaScript/Node projects only. No confidential code or production secrets. Current beta validation is still in progress.';
const WALKTHROUGH_SHA = '54c2f24';
const WALKTHROUGH = `A walkthrough passed on Ubuntu 24.04 x86_64 at ${WALKTHROUGH_SHA}. The current version has not completed beta validation.`;
const SECURITY = 'No general security audit; a limited credential scan can hold a patch and is not proof that it contains no secrets.';
const DOCTOR = 'qb doctor checks prerequisites, not beta readiness.';
const SUPPORT_MATRIX = 'https://github.com/arshad8049/quarterback/blob/main/docs/support.md';

const BANNED = [
  /limited successful runs/i,
  /Currently supported/i,
  /Supported today/i,
  /"operatingSystem":\s*"Linux"/,
  /Claude Code \(supported\)/i,
  /not a validated supported environment/i,
  /security scanning (is|are)[^.]{0,40}not part of verification/i,
  /security scanning are not part/i,
  /checks a machine against this (list|page)/i,
  /per commit after a walkthrough/i,
  /email delivery (is|has been) fixed/i,
];

const text = (html) => html
  .replace(/<!--[\s\S]*?-->/g, ' ')
  .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ')
  .replace(/<[^>]*>/g, ' ')
  .replace(/&nbsp;/g, ' ')
  .replace(/\s+/g, ' ')
  .replace(/ ([.,;:])/g, '$1');

// Jargon may appear at most once per page or email part (ruling: say it once clearly where needed).
const JARGON = /validated is not qualified|\bunqualified\b|\(not qualified\)/gi;
const jargonOnce = (t, where) => {
  const n = (t.match(JARGON) || []).length;
  assert.ok(n <= 1, `${where}: "validated is not qualified" / "unqualified" jargon appears ${n} times`);
};

// Every visible sentence about qb doctor describes prerequisites, never a scope or readiness check.
const doctorSentences = (t, where) => {
  for (const s of t.split(/(?<=\.)\s+/).filter((x) => /qb doctor/.test(x))) {
    assert.match(s, /prerequisites/, `${where}: "${s}" must say qb doctor checks prerequisites`);
    assert.doesNotMatch(s, /against this|every|scope|privacy|(?<!not )beta readiness|(?<!not )ready/i, `${where}: "${s}" describes qb doctor as a readiness/scope check`);
  }
};

const scopeClaims = (t, where) => {
  assert.ok(t.includes(SCOPE), `${where}: the exact scope sentence "${SCOPE}"`);
  assert.ok(t.includes(WALKTHROUGH), `${where}: the walkthrough sentence "${WALKTHROUGH}"`);
  assert.match(t, /macOS[^.]{0,20}unvalidated/i, `${where}: macOS is unvalidated`);
  jargonOnce(t, where);
  doctorSentences(t, where);
};

describe('site scope copy (KAN-44 accepted scope, ruling 10970 F2)', () => {
  test('the walkthrough commit named on the site is the one docs/support.md records', () => {
    assert.match(read('docs/support.md'), new RegExp(`^\\| \`${WALKTHROUGH_SHA}\` \\| 2026-10-12 \\| GitHub Codespace, Ubuntu 24\\.04`, 'm'));
  });

  test('no public page, build template or worker source carries the pre-scope or pre-F2 claims', () => {
    for (const f of PUBLIC) {
      const t = read(f);
      for (const re of BANNED) assert.doesNotMatch(t, re, `${f} still says ${re}`);
    }
  });

  test('the scope section, the signup panel and both built pages state the scope in plain sentences', () => {
    for (const f of ['landing_page/src/supported.html', 'landing_page/src/beta-cta.html', 'landing_page/index.html', 'landing_page/developers.html']) {
      scopeClaims(text(read(f)), f);
    }
  });

  test('the scope section says what qb doctor checks, describes security once, and links the support matrix', () => {
    for (const f of ['landing_page/src/supported.html', 'landing_page/developers.html']) {
      const t = text(read(f));
      assert.ok(t.includes(DOCTOR), `${f}: "${DOCTOR}"`);
      assert.ok(t.includes(SECURITY), `${f}: "${SECURITY}"`);
    }
    for (const f of ['landing_page/src/supported.html', 'landing_page/src/beta-cta.html', 'landing_page/index.html', 'landing_page/developers.html']) {
      assert.ok(read(f).includes(`href="${SUPPORT_MATRIX}"`), `${f}: links the exact support matrix`);
    }
  });

  test('every public page that describes security uses the limited credential-scan sentence', () => {
    for (const f of ['landing_page/index.html', 'landing_page/developers.html']) {
      const t = text(read(f));
      if (/security (scanning|scan|audit)/i.test(t)) assert.ok(t.includes(SECURITY), `${f} describes security without "${SECURITY}"`);
      doctorSentences(t, f);
    }
  });

  test('the homepage logo strip makes no "supported" claim, no qualification jargon, and names the historically tested profile (senior ruling 2026-12-09)', () => {
    const strip = read('landing_page/src/home-logos.html').replace(/<!--[\s\S]*?-->/g, '');
    assert.doesNotMatch(strip, /supported/i, 'no "supported" in visible text, alt text or aria labels');
    assert.doesNotMatch(strip, new RegExp(JARGON.source, 'i'), 'no "unqualified" / "(not qualified)" in visible text, alt text or aria labels');
    assert.match(strip, />Historically tested profile</);
    assert.match(strip, /Ubuntu 24\.04/);
  });

  test('the structured data names Ubuntu 24.04, not Linux, and the nav link says Scope', () => {
    // KAN-158: the homepage describes Cadence, a web app, so its structured data drops the CLI-only OS requirement;
    // /developers (the CLI) keeps Ubuntu 24.04. Neither may say Linux (BANNED above).
    assert.match(read('landing_page/developers.html'), /"operatingSystem": "Ubuntu 24\.04"/);
    assert.doesNotMatch(read('landing_page/index.html'), /"operatingSystem"/);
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
  const welcome = async () => {
    const w = await workerEnv({ env: { EMAIL_PROVIDER: 'gmail', GMAIL_CLIENT_ID: 'cid.apps.googleusercontent.com', GMAIL_CLIENT_SECRET: 'csecret', GMAIL_REFRESH_TOKEN: '1//refresh', RESEND_API_KEY: '' } });
    await w.call('POST', '/api/beta-access', { body: { email: 'scope@example.com', agent: 'Claude Code' }, headers: { 'CF-Connecting-IP': '203.0.113.9' } });
    const m = w.emails.find((e) => e.body.to === 'scope@example.com');
    assert.ok(m, 'a welcome email was sent');
    return m.body;
  };

  test('the welcome email (HTML and text) states the scope in plain sentences and links the support matrix', async () => {
    const body = await welcome();
    for (const [part, t] of [['html', text(body.html)], ['text', body.text]]) {
      for (const re of BANNED) assert.doesNotMatch(t, re, `${part} still says ${re}`);
      scopeClaims(t, `welcome ${part}`);
    }
    assert.ok(body.html.includes(`href="${SUPPORT_MATRIX}"`), 'html links the exact support matrix');
    assert.ok(body.text.includes(SUPPORT_MATRIX), 'text names the exact support matrix');
  });

  test('the HTML and plain-text scope paragraphs say the same thing', async () => {
    const body = await welcome();
    const between = (t) => {
      const m = t.match(/Scope today:([\s\S]*?)Quarterback is pre-release/);
      assert.ok(m, 'a "Scope today:" paragraph');
      return m[1].replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').replace(/[\s:.]+$/, '').trim();
    };
    assert.equal(between(text(body.html)), between(body.text));
  });
});
