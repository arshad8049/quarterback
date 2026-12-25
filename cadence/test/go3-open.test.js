// KAN-146 go 3: open signup is the owner deleting ALLOWED_GITHUB_LOGINS in production (no code change). With no list,
// production access is open, the session carries no access label (so no "Private beta" line or pill), and the AI-off
// beta switch still marks the release as a beta. Restricted production keeps its private-beta copy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decorateSession } from '../worker/github.js';
import { accessPolicy, loginAllowed, BETA_RESTRICTED_LABEL } from '../worker/auth.js';

const session = env => decorateSession({ env, state: {}, ghUser: null }, { workspace: { id: 'ws_x', name: 'Workspace' }, user: { id: 'guest', name: 'Guest (staging)' } });
const PROD = { CADENCE_ENV: 'production', FIXTURES: 'off', CADENCE_BETA_NO_AI: 'yes' };

test('go 3: production without ALLOWED_GITHUB_LOGINS is open, with no private-beta label', () => {
  assert.deepEqual({ restricted: accessPolicy(PROD).restricted, closed: accessPolicy(PROD).closed }, { restricted: false, closed: false });
  assert.equal(loginAllowed(PROD, 'someone-unlisted'), true);
  const s = session(PROD);
  assert.equal(s.access, 'open');
  assert.equal(s.access_label, null);
  assert.equal(s.ai_beta_off, true, 'the beta switch still says Beta');
});

test('go 3: restricted production keeps the private-beta label (rollback = re-add the secret)', () => {
  const env = { ...PROD, ALLOWED_GITHUB_LOGINS: 'owner-login' };
  assert.equal(loginAllowed(env, 'someone-unlisted'), false);
  const s = session(env);
  assert.equal(s.access, 'restricted');
  assert.equal(s.access_label, BETA_RESTRICTED_LABEL);
});
