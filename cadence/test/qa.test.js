// KAN-134 QA fixes: rule flags tied to criteria by keywords, fixture finding only on the seeded
// request, plain-text PR descriptions, and security headers for static responses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { harness, REQ, PR_URL, approvedLinked, fakeGitHub } from './helpers.js';
import { RULE_FINDING_LABEL, ruleFindings } from '../worker/domain.js';
import { plainPrText } from '../public/js/text.js';

const SEEDED_C3 = 'Existing tests keep running; none are skipped.';

test('seeded fixture review: the test.skip flag is tied to C3 as a heuristic rule finding; flags stay diff-wide', async () => {
  const h = harness();
  await h.call('POST', '/api/fixtures/seed');
  const rv = h.state.reviews[0];
  const rules = rv.findings.filter(f => f.kind === 'rule');
  assert.equal(rules.length, 1, JSON.stringify(rv.findings));
  const f = rules[0];
  assert.equal(f.criterion_id, 'C3');
  assert.equal(f.file, 'test/invoice.test.js');
  assert.equal(f.line, 5);
  assert.equal(f.label, 'Rule (heuristic) — matched by keywords');
  assert.equal(RULE_FINDING_LABEL, f.label);
  assert.equal(f.fixture, false, 'the rule ran on the diff; it is not an illustrative fixture finding');
  assert.match(f.id, /^fnd_/);
  assert.ok(rv.flags.some(x => x.kind === 'disabled-test'), 'the flag itself stays in the diff-wide list');
  assert.ok(!rules.some(x => x.criterion_id === 'C1' || x.criterion_id === 'C2'));
  const exp = (await h.call('GET', `/api/reviews/${rv.id}/export`)).text;
  assert.match(exp, /Rule \(heuristic\) — matched by keywords\] C3 test\/invoice\.test\.js:5/);
});

test('rule mapping: CI-config flag goes to a CI/workflow criterion; unmatched flags attach to nothing', async () => {
  const CI_DIFF = [
    'diff --git a/.github/workflows/ci.yml b/.github/workflows/ci.yml',
    'index 1111111..2222222 100644',
    '--- a/.github/workflows/ci.yml',
    '+++ b/.github/workflows/ci.yml',
    '@@ -1,1 +1,1 @@',
    '-on: push',
    '+on: [push, pull_request]',
    '',
  ].join('\n');
  const h = harness({ fetchGitHub: fakeGitHub({ 'https://api.github.com/repos/octo/demo/pulls/7|diff': () => ({ status: 200, body: CI_DIFF }) }) });
  const { id, linkId } = await approvedLinked(h, { ...REQ, criteria: ['The CI workflow also runs on pull requests.', 'Invoices total correctly.'] });
  const rv = (await h.call('POST', '/api/reviews', { request_id: id, link_id: linkId })).json.review;
  assert.ok(rv.flags.some(f => f.kind === 'sensitive-path'), JSON.stringify(rv.flags));
  const rules = rv.findings.filter(f => f.kind === 'rule');
  assert.deepEqual(rules.map(f => [f.criterion_id, f.file]), [['C1', '.github/workflows/ci.yml']]);

  const h2 = harness();
  const b = await approvedLinked(h2, { ...REQ, criteria: ['Orders over $50 ship free.'] });
  const r2 = (await h2.call('POST', '/api/reviews', { request_id: b.id, link_id: b.linkId })).json.review;
  assert.equal(r2.findings.filter(f => f.kind === 'rule').length, 0);
});

test('ruleFindings keyword groups: tests/skip, CI/workflow/pipeline, scope/files/only', () => {
  let n = 0;
  const deps = { randomId: () => String(++n).padStart(12, 'a') };
  const items = [
    { criterion_id: 'C1', text: 'Nothing about it.' },
    { criterion_id: 'C2', text: 'No test is skipped.' },
    { criterion_id: 'C3', text: 'The deploy pipeline is unchanged.' },
    { criterion_id: 'C4', text: 'Only src/ files change.' },
  ];
  const flags = [
    { kind: 'disabled-test', file: 't/a.test.js', line: 3, text: 'Potential disabled or focused test · t/a.test.js' },
    { kind: 'sensitive-path', file: '.github/workflows/x.yml', text: 'Check configuration · x' },
    { kind: 'outside-scope', file: 'docs/a.md', text: 'Outside allowed paths · docs/a.md' },
    { kind: 'deleted', file: 'old.js', text: 'File deleted · old.js' },
  ];
  const out = ruleFindings(deps, flags, items);
  assert.deepEqual(out.map(f => [f.criterion_id, f.file]), [['C2', 't/a.test.js'], ['C3', '.github/workflows/x.yml'], ['C4', 'docs/a.md']]);
  for (const f of out) { assert.equal(f.kind, 'rule'); assert.equal(f.label, RULE_FINDING_LABEL); }
});

test('fixture AI-format finding only on the seeded fixture request, never on a user request linked to the fixture PR', async () => {
  const h = harness();
  const id = (await h.call('POST', '/api/requests', { ...REQ, criteria: ['Shipping is added.', 'Tax rounding unchanged.', SEEDED_C3] })).json.request.id;
  await h.call('POST', `/api/requests/${id}/approve`, { version: 1 });
  const l = await h.call('POST', `/api/requests/${id}/links`, { pr_url: 'fixture:invoice-js#1' });
  const rv = (await h.call('POST', '/api/reviews', { request_id: id, link_id: l.json.link.id })).json.review;
  assert.equal(rv.findings.filter(f => f.kind === 'fixture').length, 0, JSON.stringify(rv.findings));
  assert.equal(rv.findings.filter(f => f.kind === 'rule' && f.criterion_id === 'C3').length, 1, 'rule findings still apply');

  const imp = await h.call('POST', '/api/imports', { pr_url: 'fixture:invoice-js#1' });
  const q2 = imp.json.request.id;
  await h.call('POST', `/api/requests/${q2}/versions`, { description: '', criteria: ['Tax rounding unchanged.'], exclusions: [] });
  await h.call('POST', `/api/requests/${q2}/approve`, { version: 2 });
  const l2 = await h.call('POST', `/api/requests/${q2}/links`, { pr_url: 'fixture:invoice-js#1' });
  const rv2 = (await h.call('POST', '/api/reviews', { request_id: q2, link_id: l2.json.link.id })).json.review;
  assert.equal(rv2.findings.filter(f => f.kind === 'fixture').length, 0, 'retrospective import of the fixture PR');

  await h.call('POST', '/api/fixtures/seed');
  const seeded = h.state.reviews[0];
  assert.equal(seeded.findings.filter(f => f.kind === 'fixture').length, 1);
});

test('plainPrText: strips HTML and comments, unwraps markdown links, drops heading/emphasis markers, collapses blank lines', () => {
  const md = [
    '<!-- template: describe your change -->',
    '## Summary',
    '',
    '',
    '',
    'Adds **shipping** to `total()` and _fixes_ rounding. See [the issue](https://github.com/o/r/issues/1).',
    '<img src=x onerror="alert(1)"><script>alert(2)</script>',
    '<details><summary>More</summary>Hidden &amp; shown</details>',
    '### Test plan',
    '- [x] ran tests',
    '* item two',
    '> quoted',
    '![diagram](https://x/y.png)',
    '<!-- unterminated',
    'never shown',
  ].join('\n');
  const t = plainPrText(md);
  assert.ok(!/[<>]/.test(t), t);
  assert.ok(!t.includes('template'), 'comment removed');
  assert.ok(!t.includes('alert'), 'script/style bodies dropped');
  assert.ok(!t.includes('never shown'), 'unterminated comment removed to the end');
  assert.ok(!t.includes('#'), 'heading markers dropped');
  assert.ok(!/\*\*|`|\]\(|https:\/\/github/.test(t), t);
  assert.match(t, /^Summary\n\nAdds shipping to total\(\) and fixes rounding\. See the issue\./);
  assert.match(t, /MoreHidden & shown/);
  assert.match(t, /Test plan\n- \[x\] ran tests\n- item two\nquoted\ndiagram/);
  assert.ok(!/\n\n\n/.test(t), 'blank lines collapsed');
  assert.equal(plainPrText(''), '');
  assert.equal(plainPrText(null), '');
  assert.equal(plainPrText('snake_case_name stays'), 'snake_case_name stays');
});

test('static responses carry security headers via public/_headers (CSP = meta CSP + frame-ancestors none)', () => {
  const headers = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const meta = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)[1];
  const lines = headers.split('\n');
  assert.equal(lines[0].trim(), '/*');
  const get = k => (lines.find(l => l.trim().toLowerCase().startsWith(k.toLowerCase() + ':')) || '').split(/:(.*)/s)[1]?.trim();
  assert.equal(get('Content-Security-Policy'), meta + "; frame-ancestors 'none'");
  assert.equal(get('X-Frame-Options'), 'DENY');
  assert.equal(get('X-Content-Type-Options'), 'nosniff');
  assert.equal(get('Referrer-Policy'), 'no-referrer');
  assert.match(html, /<meta name="referrer" content="no-referrer">/);
});
