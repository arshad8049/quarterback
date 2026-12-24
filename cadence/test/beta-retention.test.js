// KAN-146 C3 (pending owner approval of Terms/Privacy): the retention text must match the code. Signed-in workspaces have
// no 30-day pruning: diffs and findings stay until the review is deleted (DELETE /api/reviews/:id) or the workspace is
// reset; guest workspaces are deleted by the DO alarm after 24 hours without a change (GUEST_TTL_HOURS).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GUEST_TTL_HOURS } from '../worker/guest.js';

const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');
export const RETENTION = 'Kept until you delete the review or reset your workspace. Guest workspaces are deleted after 24 hours without a change.';

test('C3: Privacy and Settings no longer promise 30-day deletion; they state what the code does', () => {
  assert.equal(GUEST_TTL_HOURS, 24);
  const privacy = read('../public/legal/privacy.html');
  const settings = read('../public/js/views/settings.js');
  for (const [name, text] of [['privacy.html', privacy], ['settings.js', settings]]) {
    assert.doesNotMatch(text, /30 days/, `${name} still promises 30-day deletion`);
    assert.ok(text.includes(RETENTION), `${name} states the real retention`);
  }
});
