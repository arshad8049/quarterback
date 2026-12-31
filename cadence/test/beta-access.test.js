// KAN-146 C2: env-aware restricted-access wording. Production (the public domain during the invited-accounts test) must not
// say "staging" or "testers"; staging keeps its text exactly. Fake GitHub only (ghfakes), no model calls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './ghfakes.js';
import { accessCopy, NOT_ALLOWED_MESSAGE, RESTRICTED_LABEL, BETA_NOT_ALLOWED_MESSAGE, BETA_RESTRICTED_LABEL } from '../worker/auth.js';

const PROD_MSG = 'Quarterback Cadence is in a private beta. Only invited GitHub accounts can sign in right now.';
const PROD_LABEL = 'Private beta — invited accounts only';

test('C2 copy: production says private beta; staging (and every other env) keeps the staging text', () => {
  assert.equal(BETA_NOT_ALLOWED_MESSAGE, PROD_MSG);
  assert.equal(BETA_RESTRICTED_LABEL, PROD_LABEL);
  assert.deepEqual(accessCopy({ CADENCE_ENV: 'production' }), { message: PROD_MSG, label: PROD_LABEL });
  for (const env of ['staging', 'dev', 'test', undefined]) {
    assert.deepEqual(accessCopy({ CADENCE_ENV: env }), { message: NOT_ALLOWED_MESSAGE, label: RESTRICTED_LABEL }, String(env));
  }
  assert.equal(NOT_ALLOWED_MESSAGE, 'This staging environment is restricted to invited testers.');
  assert.equal(RESTRICTED_LABEL, 'Restricted staging — invited testers only');
  assert.doesNotMatch(PROD_MSG + PROD_LABEL, /staging|tester/i);
});

test('C2 session: production with an allowlist reports the private-beta label and message; a refused login bounces with not_allowed', async () => {
  const t = await setup({ envOver: { CADENCE_ENV: 'production', ALLOWED_GITHUB_LOGINS: 'alice' } });
  try {
    const g = t.jar();
    const s = (await g.json('/api/session')).json;
    assert.equal(s.access, 'restricted');
    assert.equal(s.access_label, PROD_LABEL);
    assert.equal(s.access_message, PROD_MSG);
    const b = t.jar();
    const { callback } = await t.signIn(b, 'code-bob');
    assert.equal(callback.headers.get('location'), '/?auth_error=not_allowed');
  } finally { t.restore(); }
  const empty = await setup({ envOver: { CADENCE_ENV: 'production' } }); // KAN-132 11534: no list -> closed, not open
  try {
    const s = (await empty.jar().json('/api/session')).json;
    assert.equal(s.access, 'restricted');
    assert.equal(s.access_label, PROD_LABEL);
    assert.equal(s.access_message, PROD_MSG);
  } finally { empty.restore(); }
});

test('C2 session: staging text unchanged', async () => {
  const t = await setup({ envOver: { CADENCE_ENV: 'staging', ALLOWED_GITHUB_LOGINS: 'alice' } });
  try {
    const s = (await t.jar().json('/api/session')).json;
    assert.equal(s.access_label, 'Restricted staging — invited testers only');
    assert.equal(s.access_message, 'This staging environment is restricted to invited testers.');
  } finally { t.restore(); }
});
