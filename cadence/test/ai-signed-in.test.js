// Staging regression (24 Dec): a real signed-in owner saw "Sign in with GitHub to use AI review".
// The OAuth callback stores state.github.user.id as a STRING; githubDeps passed it through as
// github_id, and signedInUser() requires a positive integer, so every real user looked like a guest.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { secrets } from './ghfakes.js';
import { githubDeps } from '../worker/github.js';
import { signedInUser, aiGate } from '../worker/ai/routes.js';

const switches = { ANTHROPIC_API_KEY: 'placeholder-not-a-key', AI_APPROVED: 'yes', AI_CAP_USER_DAILY_USD: '1',
  AI_CAP_USER_DAILY_REVIEWS: '5', AI_CAP_GLOBAL_DAILY_USD: '10', AI_CAP_GLOBAL_MONTHLY_USD: '25', USAGE: {} };

test('a user stored by the real OAuth callback (string id) counts as signed in for AI review', async () => {
  const env = { ...(await secrets()), ...switches };
  const dobj = { env, ghUser: '4242', state: { github: { user: { id: '4242', login: 'alice', name: 'Alice' } } } };
  const { user } = githubDeps(dobj);
  assert.equal(user.github_id, 4242);
  assert.ok(signedInUser(user), 'signed-in user must pass the AI sign-in check');
  const gate = aiGate(env, user);
  assert.ok(!(gate.reasons || []).some(r => r.code === 'sign_in_required'), JSON.stringify(gate.reasons));
});

test('a malformed stored id still never counts as signed in', async () => {
  const env = { ...(await secrets()), ...switches };
  for (const id of ['', 'abc', '-3', '0', '1.5', null]) {
    const { user } = githubDeps({ env, ghUser: '1', state: { github: { user: { id, login: 'x', name: 'x' } } } });
    assert.equal(signedInUser(user), null, `id ${JSON.stringify(id)}`);
  }
});
