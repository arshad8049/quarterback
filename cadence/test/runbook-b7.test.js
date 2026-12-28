// KAN-146 11422: B7 (monitoring & incident) is filled with the owner's delegated decisions. Docs guard: the RUNBOOK
// keeps no OWNER-TO-FILL placeholder, names the support service address and the 11422 roles, keeps the readiness
// checklist that gates public signup, and carries no personal email address (only beta@quarterbackdev.com).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const runbook = readFileSync(new URL('../docs/RUNBOOK.md', import.meta.url), 'utf8');
const section = (start, end) => {
  const a = runbook.indexOf(start);
  assert.ok(a >= 0, `missing section ${start}`);
  const b = end ? runbook.indexOf(end, a + start.length) : -1;
  return runbook.slice(a, b > a ? b : undefined);
};
const b7 = section('### B7. Monitoring & incident', '\n## ');

test('RUNBOOK: no OWNER-TO-FILL placeholder remains anywhere', () => {
  assert.doesNotMatch(runbook, /OWNER-TO-FILL/);
});

test('RUNBOOK: no personal contact details; the only email address is the service address beta@quarterbackdev.com', () => {
  const emails = runbook.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || [];
  for (const e of emails) assert.equal(e, 'beta@quarterbackdev.com', `unexpected address ${e}`);
  // no phone number in B7 (the contact table is where one would be pasted)
  assert.doesNotMatch(b7, /\(\d{3}\)\s?\d{3}-\d{4}|\+\d{1,3}[ -]?\d{3}[ -]?\d{3}[ -]?\d{3,4}|\b\d{3}-\d{3}-\d{4}\b/);
});

test('B7: every 11422 role is filled', () => {
  const row = label => {
    const line = b7.split('\n').find(l => l.startsWith(`| ${label}`));
    assert.ok(line, `B7 row missing: ${label}`);
    return line;
  };
  assert.match(row('Support contact'), /beta@quarterbackdev\.com/);
  assert.match(row('Support contact'), /deletion requests/);
  assert.match(row('Support contact'), /Resend daily/);
  for (const r of ['Incident lead', 'Who can disable inference', 'Who monitors cost', 'Who rolls back', 'Cloudflare account admin'])
    assert.match(row(r), /Owner \(Jira: Arshad Ahmed Shaik\)/, r);
  assert.match(row('Who monitors cost'), /daily.*before and after every release.*continuously during any paid evaluation/);
  assert.match(row('Production allowlist'), /ALLOWED_GITHUB_LOGINS/);
  assert.match(row('Senior reviewer'), /KAN-146/);
  assert.match(row('Junior'), /records sanitized evidence/);
  assert.match(row('Backup'), /None confirmed/);
  assert.match(row('Backup'), /Hold the launch/);
});

test('B7a: stop and containment triggers from 11422', () => {
  const a = section('#### B7a.', '#### B7b.');
  assert.match(a, /Stop the rollout\*\* on any failed B3 check/);
  for (const t of ['unauthorized access', 'data exposure', 'unexpected billing', 'unexpected AI', 'GitHub write activation',
    'data loss', 'repeatable critical workflow failure']) assert.ok(a.includes(t), `trigger missing: ${t}`);
  for (const s of ['Disable the affected capability', 'Preserve sanitized evidence', 'verified last good version', 'Repeat the smoke checks'])
    assert.ok(a.includes(s), `containment step missing: ${s}`);
});

test('B7b: readiness checklist gates public signup and stays unticked until the owner verifies', () => {
  const r = section('#### B7b.', '\n## ');
  assert.match(r, /does \*\*not\*\* certify access/);
  assert.match(r, /Public signup stays \*\*not authorized\*\*/);
  for (const item of ['Mailbox delivery', 'Actual privileges and reachability', 'Cost alerts', 'Rollback coverage', 'Owner available'])
    assert.match(r, new RegExp(`- \\[ \\] \\*\\*${item}`), `checklist item missing: ${item}`);
  assert.match(r, /authorizes no public signup and no production change/);
});

test('RUNBOOK status header: live restricted release, rollback target, public signup not approved', () => {
  const head = runbook.slice(0, runbook.indexOf('## Environments'));
  assert.doesNotMatch(head, /production is on hold/);
  assert.match(head, /bf75d74/);
  assert.match(head, /bcac427f-fafb-438f-9a1c-772405df11bf/);
  assert.match(head, /09a80ac4-6b59-415a-9745-af120a31c95a/);
  assert.match(head, /Public signup is NOT approved/);
});
