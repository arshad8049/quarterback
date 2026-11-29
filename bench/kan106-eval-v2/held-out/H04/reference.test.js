'use strict'
// HAND-WRITTEN reference (frozen with the item). It validates the CONTROLS offline; it is never a compiler input.
// Graded: only what spec.json grading_scope lists. Out-of-scope inputs are never tested here.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const path = require('path')
const { truncate } = require('../src/text')
const ROOT = path.join(__dirname, '..')
test('export', () => assert.equal(typeof truncate, 'function'))
test('short', () => assert.equal(truncate('hello', 10), 'hello'))
test('exact', () => assert.equal(truncate('hello', 5), 'hello'))
test('too-long', () => assert.equal(truncate('hello world', 8), 'hello w\u2026'))
test('too-long-length', () => {
  const r = truncate('abcdefghij', 4)
  assert.equal(r.length, 4)
  assert.equal(r, 'abc\u2026')
})
// The requested tests, STATIC part only: test/text.test.js must declare a node:test case that calls truncate. That
// they pass is decided by QB's own test run (verify/added-tests.js, adds_tests), not here: this repository forbids
// child_process outside lib/proc.js (test/unit/no-shell-subprocess.test.js), and this file runs in a temporary copy.
// Whether they cover the three named cases is a human-review question (spec.json grading_scope).
test('adds-tests', () => {
  const src = fs.readFileSync(path.join(ROOT, 'test', 'text.test.js'), 'utf8')
  assert.match(src, /\btest\s*\(/)
  assert.match(src, /\btruncate\s*\(/)
})
// KAN-106 10907: maxLength 1 follows the stated rule (the ellipsis alone); the cut keeps exactly maxLength - 1 leading
// characters, with no extra trimming ("hello world" cut to 7 keeps "hello " and its space).
test('max-one', () => assert.equal(truncate('hello', 1), '\u2026'))
test('no-trim', () => {
  const r = truncate('hello world', 7)
  assert.equal(r, 'hello \u2026')
  assert.equal(r.length, 7)
})
