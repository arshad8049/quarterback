import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parsePatch, ruleFlags, analyzeDiff } from '../worker/diffrules.js';
import { INVOICE_JS_DIFF } from '../fixtures/invoice-js.js';

const diffFile = readFileSync(new URL('../fixtures/invoice-js.diff', import.meta.url), 'utf8');

test('fixture JS module is byte-identical to fixtures/invoice-js.diff', () => {
  assert.equal(INVOICE_JS_DIFF, diffFile);
});

test('parsePatch reads the invoice-js diff', () => {
  const files = parsePatch(INVOICE_JS_DIFF);
  assert.deepEqual(files.map(f => [f.path, f.plus, f.minus, f.deleted]), [
    ['src/invoice.js', 4, 4, false], ['test/invoice.test.js', 1, 0, false],
  ]);
});

test('rule flags on the invoice-js diff flag the test.skip with its line', () => {
  const flags = ruleFlags(parsePatch(INVOICE_JS_DIFF), { scope: [], tests: true });
  const skip = flags.filter(f => f.kind === 'disabled-test');
  assert.equal(skip.length, 1);
  assert.equal(skip[0].file, 'test/invoice.test.js');
  assert.equal(skip[0].line, 5);
  assert.match(skip[0].text, /disabled or focused test/i);
  assert.ok(!flags.some(f => f.kind === 'no-tests'), 'the diff adds lines in a test path');
});

test('outside allowed paths, no test additions, deleted files, sensitive paths', () => {
  const diff = [
    'diff --git a/src/a.js b/src/a.js', '--- a/src/a.js', '+++ b/src/a.js', '@@ -1 +1 @@', '-a', '+b',
    'diff --git a/old.js b/old.js', 'deleted file mode 100644', '--- a/old.js', '+++ /dev/null', '@@ -1 +0,0 @@', '-gone',
    'diff --git a/.github/workflows/ci.yml b/.github/workflows/ci.yml', '--- a/.github/workflows/ci.yml', '+++ b/.github/workflows/ci.yml', '@@ -1 +1 @@', '-x', '+y',
    'diff --git a/package.json b/package.json', '--- a/package.json', '+++ b/package.json', '@@ -1 +1 @@', '-{}', '+{ }',
    '',
  ].join('\n');
  const flags = ruleFlags(parsePatch(diff), { scope: ['src/'], tests: true });
  const kinds = flags.map(f => f.kind + ':' + (f.file || ''));
  assert.ok(kinds.includes('outside-scope:old.js'));
  assert.ok(kinds.includes('outside-scope:package.json'));
  assert.ok(!kinds.includes('outside-scope:src/a.js'));
  assert.ok(kinds.includes('no-tests:'));
  assert.ok(kinds.includes('deleted:old.js'));
  assert.ok(kinds.includes('sensitive-path:.github/workflows/ci.yml'));
  assert.ok(kinds.includes('sensitive-path:package.json'));
});

test('focused tests and other frameworks are flagged', () => {
  const mk = (p, line) => [`diff --git a/${p} b/${p}`, `--- a/${p}`, `+++ b/${p}`, '@@ -1 +1,2 @@', ' x', '+' + line, ''].join('\n');
  for (const [p, l] of [['test/a.test.js', "it.only('x', () => {})"], ['tests/test_a.py', '@pytest.mark.skip'], ['src/__tests__/b.js', "xit('y')"], ['FooTest/spec_x.rb', "describe.todo('z')"]]) {
    const flags = ruleFlags(parsePatch(mk(p, l)), { scope: [], tests: false });
    assert.ok(flags.some(f => f.kind === 'disabled-test'), p);
  }
});

test('parsePatch rejects malformed input like the Review Desk', () => {
  for (const bad of ['', 'hello', 'diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n-a\n+b\n', 'x\0y']) assert.throws(() => parsePatch(bad));
});

test('analyzeDiff is tolerant: unsupported blocks (rename, binary) become flags, others still checked', () => {
  const diff = [
    'diff --git a/a.png b/a.png', 'index 1..2 100644', 'Binary files a/a.png and b/a.png differ',
    'diff --git a/old.js b/new.js', 'similarity index 100%', 'rename from old.js', 'rename to new.js',
    'diff --git a/test/x.test.js b/test/x.test.js', '--- a/test/x.test.js', '+++ b/test/x.test.js', '@@ -1 +1,2 @@', ' a', "+test.skip('b')",
    '',
  ].join('\n');
  const a = analyzeDiff(diff, { scope: [], tests: true });
  assert.equal(a.files.length, 1);
  assert.equal(a.flags.filter(f => f.kind === 'unparsed-file').length, 2);
  assert.ok(a.flags.some(f => f.kind === 'disabled-test'));
});
