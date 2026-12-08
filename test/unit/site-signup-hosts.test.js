/**
 * Where the beta form sends sign-ups, by the host serving the page (landing_page/src/scripts/interactions.js).
 * Owner report 2026-12-08: the site moved to https://quarterbackdev.com, and the form there was
 * disabled ("This copy of the page can't take sign-ups") because the host was not in SIGNUP_API.
 *   - quarterbackdev.com (and www, if it is ever routed) post same-origin to the production worker;
 *   - the old workers.dev host keeps working; GitHub Pages previews still go to staging;
 *   - an unknown host still fails closed (form disabled), and its message points to quarterbackdev.com.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', '..', 'landing_page', 'src', 'scripts', 'interactions.js'), 'utf8');
const literal = SRC.match(/const SIGNUP_API = (\{[\s\S]*?\});/);
const SIGNUP_API = vm.runInNewContext(`(${literal[1]})`);
/** The same lookup the page does. */
const signupBase = (host) => (Object.prototype.hasOwnProperty.call(SIGNUP_API, host) ? SIGNUP_API[host] : null);

test('the production domain posts same-origin to the production worker', () => {
  assert.equal(signupBase('quarterbackdev.com'), '');
  assert.equal(signupBase('www.quarterbackdev.com'), '');
});
test('the old workers.dev host still works, and previews still go to staging', () => {
  assert.equal(signupBase('quarterback.velorallc.workers.dev'), '');
  assert.equal(signupBase('arshad8049.github.io'), 'https://quarterback-staging.velorallc.workers.dev');
});
test('an unknown host fails closed, and its message points people to quarterbackdev.com', () => {
  assert.equal(signupBase('evil.example.com'), null);
  assert.equal(signupBase('quarterbackdev.com.evil.example'), null);
  const msg = SRC.match(/fb\.innerHTML = 'This copy of the page[^\n]*/)[0];
  assert.match(msg, /href="https:\/\/quarterbackdev\.com\/#beta"/);
  assert.doesNotMatch(msg, /velorallc\.workers\.dev/);
});
