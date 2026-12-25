// KAN-146 go 1 follow-up: production guests (FIXTURES off) were told "Guest (staging)" and "Demo workspace — sample
// data", but production has no sample data. Production guests get plain copy; staging and dev keep theirs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decorateSession } from '../worker/github.js';
import { DEMO_LABEL } from '../worker/guest.js';

const session = env => decorateSession({ env, state: {}, ghUser: null }, { workspace: { id: 'ws_x', name: 'Workspace' }, user: { id: 'guest', name: 'Guest (staging)' } });
export const PROD_GUEST_LABEL = 'Guest workspace — sign in with GitHub to review your repositories. Deleted after 24 hours of inactivity.';

test('production guest: no "staging", no sample-data demo label', () => {
  const s = session({ CADENCE_ENV: 'production', FIXTURES: 'off' });
  assert.equal(s.user.name, 'Guest');
  assert.equal(s.workspace.kind, 'guest');
  assert.equal(s.workspace.demo, false);
  assert.equal(s.workspace.label, PROD_GUEST_LABEL);
  assert.doesNotMatch(JSON.stringify(s), /staging|sample data/i);
});

test('staging guest keeps "Guest (staging)" and the demo label', () => {
  const s = session({ CADENCE_ENV: 'staging', FIXTURES: 'on' });
  assert.equal(s.user.name, 'Guest (staging)');
  assert.equal(s.workspace.demo, true);
  assert.equal(s.workspace.label, DEMO_LABEL);
});
