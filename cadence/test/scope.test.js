// Senior ruling 11175: changed paths are compared with the version's declared allowed paths, separately
// from the rule hints. Each file is in-scope, out-of-scope or unknown; with no allowed paths declared the
// review says "Scope not declared — unknown". Fakes only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { harness, fakeGitHub, ghPull, PR_URL, REQ } from './helpers.js';
import { globToRegExp, scopeReport, changedPaths, SCOPE_UNDECLARED } from '../worker/scope.js';
import { verifyExportText } from '../worker/rereview.js';

const TWO_FILE_DIFF = [
  'diff --git a/lib/a.js b/lib/a.js', 'index 1111111..2222222 100644', '--- a/lib/a.js', '+++ b/lib/a.js',
  '@@ -1,2 +1,2 @@', ' const x = 1;', '-module.exports = x;', '+module.exports = { x };',
  'diff --git a/.github/workflows/ci.yml b/.github/workflows/ci.yml', 'index 3333333..4444444 100644', '--- a/.github/workflows/ci.yml', '+++ b/.github/workflows/ci.yml',
  '@@ -1,1 +1,1 @@', '-on: push', '+on: [push, pull_request]', '',
].join('\n');

function h2() {
  return harness({ fetchGitHub: fakeGitHub({
    'https://api.github.com/repos/octo/demo/pulls/7|json': () => ({ status: 200, body: ghPull({ changed_files: 2, additions: 2, deletions: 2 }) }),
    'https://api.github.com/repos/octo/demo/pulls/7|diff': () => ({ status: 200, body: TWO_FILE_DIFF }),
  }) });
}
async function reviewWith(h, allowed) {
  const body = { ...REQ, ...(allowed === undefined ? {} : { allowed_paths: allowed }) };
  const id = (await h.call('POST', '/api/requests', body)).json.request.id;
  await h.call('POST', `/api/requests/${id}/approve`, { version: 1 });
  const l = (await h.call('POST', `/api/requests/${id}/links`, { pr_url: PR_URL })).json.link;
  return { id, review: (await h.call('POST', '/api/reviews', { request_id: id, link_id: l.id })).json.review };
}

test('glob matching: * stays in one segment, ** crosses segments, trailing / means the whole directory, ? one character', () => {
  const m = (g, p) => globToRegExp(g).test(p);
  assert.ok(m('lib/*.js', 'lib/a.js'));
  assert.ok(!m('lib/*.js', 'lib/sub/a.js'));
  assert.ok(m('lib/**/*.js', 'lib/sub/deep/a.js'));
  assert.ok(m('lib/**/*.js', 'lib/a.js'));
  assert.ok(m('lib/', 'lib/sub/a.js'));
  assert.ok(m('src/invoice.js', 'src/invoice.js'));
  assert.ok(!m('src/invoice.js', 'src/invoice.jsx'));
  assert.ok(m('src/?.js', 'src/a.js'));
  assert.ok(!m('src/a.js', 'src/a-js'), 'dots are literal');
  assert.deepEqual(changedPaths(TWO_FILE_DIFF), ['lib/a.js', '.github/workflows/ci.yml']);
});

test('scopeReport: declared vs not declared', () => {
  const none = scopeReport(['lib/a.js'], []);
  assert.equal(none.declared, false);
  assert.equal(none.label, SCOPE_UNDECLARED);
  assert.equal(SCOPE_UNDECLARED, 'Scope not declared — unknown');
  assert.deepEqual(none.files, [{ path: 'lib/a.js', status: 'unknown', matched: null }]);
  const dec = scopeReport(['lib/a.js', 'x.md'], ['lib/**']);
  assert.deepEqual(dec.files.map(f => f.status), ['in-scope', 'out-of-scope']);
  assert.equal(dec.files[0].matched, 'lib/**');
  assert.deepEqual(dec.counts, { in_scope: 1, out_of_scope: 1, unknown: 0 });
});

test('allowed_paths: optional on a version, validated, kept by later versions, part of the digest only when declared', async () => {
  const h = harness();
  const plain = (await h.call('POST', '/api/requests', REQ)).json.request;
  assert.deepEqual(plain.versions[0].allowed_paths, []);
  const withPaths = (await h.call('POST', '/api/requests', { ...REQ, allowed_paths: [' lib/** ', '', 'docs/'] })).json.request;
  assert.deepEqual(withPaths.versions[0].allowed_paths, ['lib/**', 'docs/']);
  assert.notEqual(withPaths.versions[0].digest, plain.versions[0].digest);
  for (const bad of ['lib/**', ['/etc/passwd'], ['../x'], [42], Array(101).fill('a')]) {
    const r = await h.call('POST', '/api/requests', { ...REQ, allowed_paths: bad });
    assert.equal(r.status, 400, JSON.stringify(bad).slice(0, 40));
  }
  // a version that only changes allowed paths is a real change
  const v2 = await h.call('POST', `/api/requests/${plain.id}/versions`, { description: REQ.description, criteria: plain.versions[0].criteria, exclusions: REQ.exclusions, allowed_paths: ['lib/'] });
  assert.equal(v2.status, 200);
  assert.deepEqual(v2.json.request.versions[1].allowed_paths, ['lib/']);
});

test('review compares changed files with allowed paths: in-scope / out-of-scope per file, in the review and the export', async () => {
  const h = h2();
  const { review } = await reviewWith(h, ['lib/**']);
  assert.equal(review.scope.declared, true);
  assert.deepEqual(review.scope.allowed_paths, ['lib/**']);
  assert.deepEqual(review.scope.files.map(f => [f.path, f.status]), [['lib/a.js', 'in-scope'], ['.github/workflows/ci.yml', 'out-of-scope']]);
  const x = (await h.call('GET', `/api/reviews/${review.id}/export.json`)).json;
  assert.deepEqual(x.scope.files.map(f => f.status), ['in-scope', 'out-of-scope']);
  const t = (await h.call('GET', `/api/reviews/${review.id}/export`)).text;
  assert.ok(t.includes('Scope (changed files vs allowed paths: lib/**)'), t);
  assert.ok(t.includes('  out-of-scope  .github/workflows/ci.yml'));
  assert.ok(t.includes('  in-scope  lib/a.js'));
  assert.equal((await verifyExportText(t)).ok, true);
});

test('no allowed paths declared -> every changed file unknown, "Scope not declared — unknown" in review and export', async () => {
  const h = h2();
  const { review } = await reviewWith(h);
  assert.equal(review.scope.declared, false);
  assert.equal(review.scope.label, SCOPE_UNDECLARED);
  assert.ok(review.scope.files.every(f => f.status === 'unknown'));
  assert.equal(review.scope.files.length, 2);
  const t = (await h.call('GET', `/api/reviews/${review.id}/export`)).text;
  assert.ok(t.includes(`Scope: ${SCOPE_UNDECLARED}`), t);
  assert.ok(t.includes('  unknown  lib/a.js'));
});

test('scope never changes coverage, item status or automated evidence', async () => {
  const h = h2();
  const { review } = await reviewWith(h, ['nothing/**']);
  assert.ok(review.scope.files.every(f => f.status === 'out-of-scope'));
  assert.ok(review.items.every(i => i.human.state === 'open' && i.automated === null));
  assert.equal(review.status, 'open');
});
