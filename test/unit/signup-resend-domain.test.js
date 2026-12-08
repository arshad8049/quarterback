/**
 * Email through Resend from the project's own domain, quarterbackdev.com (owner, 2026-12-08: the
 * domain is bought and its Resend DKIM/SPF records are published). This replaces the Gmail API
 * route, whose refresh token stopped working on 2026-11-30 (invalid_grant), as production's provider.
 *   - Production config: EMAIL_PROVIDER=resend, EMAIL_FROM on quarterbackdev.com, SITE_URL is the domain.
 *   - The Resend request is sent From EMAIL_FROM (default: the quarterbackdev.com sender), never
 *     from Resend's sandbox address onboarding@resend.dev, which can only reach the account owner.
 *   - Replies go to REPLY_TO (default: the owner's address, as the Gmail route did), and the
 *     List-Unsubscribe header points there too.
 *   - A malformed EMAIL_FROM or REPLY_TO (no address, CR/LF) sends nothing: blocked_config.
 *   - A missing RESEND_API_KEY stays blocked_config, and Resend is never called.
 * The worker tests need node:sqlite (Node 22+); the config tests run everywhere.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { workerEnv, SKIP } = require('../helpers/worker-harness');

const ROOT = path.join(__dirname, '..', '..');
const OWNER = 'ashaik8.us@gmail.com';
const RESEND = { EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 're_test_key' };
const post = (w, body) => w.call('POST', '/api/beta-access', { body, headers: { 'CF-Connecting-IP': '203.0.113.9' } });
const rows = (w) => w.db.prepare('SELECT kind, status FROM email_deliveries ORDER BY kind').all().map((d) => [d.kind, d.status]);

/** The top-level [vars] table of wrangler.toml (production), as key -> string. */
function productionVars() {
  const toml = fs.readFileSync(path.join(ROOT, 'wrangler.toml'), 'utf8');
  const out = {};
  let section = null;
  for (const line of toml.split('\n')) {
    const t = line.replace(/#.*$/, '').trim();
    const h = t.match(/^\[\[?([^\]]+)\]\]?$/);
    if (h) { section = h[1].trim(); continue; }
    const kv = t.match(/^([A-Z_]+)\s*=\s*"([^"]*)"$/);
    if (kv && section === 'vars') out[kv[1]] = kv[2];
  }
  return out;
}

describe('production email config (wrangler.toml)', () => {
  test('production sends through Resend from quarterbackdev.com, and email links use the domain', () => {
    const v = productionVars();
    assert.equal(v.EMAIL_PROVIDER, 'resend');
    assert.match(v.EMAIL_FROM || '', /^[^<>\r\n]+ <[a-z0-9._-]+@quarterbackdev\.com>$/);
    assert.equal(v.SITE_URL, 'https://quarterbackdev.com');
    assert.equal(v.RESEND_API_KEY, undefined, 'the API key is a secret, never a plain var');
  });
  test('the worker no longer hard-codes Resend\'s sandbox sender', () => {
    const src = fs.readFileSync(path.join(ROOT, 'landing_page', '_worker.js'), 'utf8');
    assert.doesNotMatch(src, /onboarding@resend\.dev/);
  });
});

describe('Resend provider on quarterbackdev.com', { skip: SKIP }, () => {
  test('a signup sends the welcome and the owner notice through Resend from EMAIL_FROM, replies to the owner', async () => {
    const w = await workerEnv({ env: { ...RESEND, EMAIL_FROM: 'Quarterback by Velora <beta@quarterbackdev.com>', SITE_URL: 'https://quarterbackdev.com' } });
    const r = await post(w, { email: 'new.user@example.com', agent: 'Claude Code' });
    assert.deepEqual([r.status, r.json.registered, r.json.welcome_email], [200, true, 'sent']);
    assert.deepEqual(rows(w), [['owner_notify', 'sent'], ['welcome', 'sent']]);
    assert.ok(w.emails.every((e) => e.url === 'https://api.resend.com/emails'));
    assert.ok(w.emails.every((e) => e.headers.Authorization === 'Bearer re_test_key'));
    for (const e of w.emails) {
      assert.equal(e.body.from, 'Quarterback by Velora <beta@quarterbackdev.com>');
      assert.equal(e.body.reply_to, OWNER);
      assert.equal(e.body.headers['List-Unsubscribe'], `<mailto:${OWNER}?subject=unsubscribe>`);
    }
    const welcome = w.emails.find((e) => e.body.to === 'new.user@example.com');
    assert.ok(welcome.body.text, 'the welcome keeps a plain-text part');
    assert.doesNotMatch(welcome.body.html + welcome.body.text, /velorallc\.workers\.dev/, 'links use SITE_URL');
  });
  test('without EMAIL_FROM the sender is the quarterbackdev.com default, never the Resend sandbox', async () => {
    const w = await workerEnv({ env: RESEND });
    await post(w, { email: 'a@example.com', agent: 'Claude Code' });
    assert.ok(w.emails.length > 0);
    for (const e of w.emails) assert.match(e.body.from, /<[a-z0-9._-]+@quarterbackdev\.com>$/);
  });
  test('REPLY_TO overrides where replies and unsubscribe requests go', async () => {
    const w = await workerEnv({ env: { ...RESEND, REPLY_TO: 'hello@quarterbackdev.com' } });
    await post(w, { email: 'b@example.com', agent: 'Claude Code' });
    const welcome = w.emails.find((e) => e.body.to === 'b@example.com');
    assert.equal(welcome.body.reply_to, 'hello@quarterbackdev.com');
    assert.equal(welcome.body.headers['List-Unsubscribe'], '<mailto:hello@quarterbackdev.com?subject=unsubscribe>');
  });
  for (const [name, extra] of [
    ['an EMAIL_FROM with no address', { EMAIL_FROM: 'Quarterback' }],
    ['an EMAIL_FROM with CR/LF', { EMAIL_FROM: 'Quarterback <beta@quarterbackdev.com>\r\nBcc: x@example.com' }],
    ['a REPLY_TO with CR/LF', { REPLY_TO: 'a@quarterbackdev.com\nBcc: x@example.com' }],
  ]) {
    test(`${name} sends nothing: blocked_config, Resend is never called`, async () => {
      const w = await workerEnv({ env: { ...RESEND, ...extra } });
      await post(w, { email: 'c@example.com', agent: 'Claude Code' });
      assert.equal(w.emails.length, 0);
      assert.ok(rows(w).every(([, s]) => s === 'blocked_config'), JSON.stringify(rows(w)));
    });
  }
  test('a missing RESEND_API_KEY is blocked_config and Resend is never called', async () => {
    const w = await workerEnv({ env: { EMAIL_PROVIDER: 'resend', RESEND_API_KEY: '' } });
    await post(w, { email: 'd@example.com', agent: 'Claude Code' });
    assert.equal(w.emails.length, 0);
    assert.ok(rows(w).every(([, s]) => s === 'blocked_config'));
  });
});
