'use strict'
// HAND-WRITTEN reference (frozen with the item). It validates the CONTROLS offline; it is never a compiler input.
// Graded: only what spec.json grading_scope lists. Out-of-scope inputs are never tested here.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')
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
// The requested tests: test/text.test.js must call truncate and pass. Whether they cover the three named cases is a
// human-review question (spec.json grading_scope); this check is only the mechanical part.
test('adds-tests', () => {
  const file = path.join(ROOT, 'test', 'text.test.js')
  assert.match(fs.readFileSync(file, 'utf8'), /\btruncate\s*\(/)
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT
  const r = spawnSync(process.execPath, ['--test', file], { cwd: ROOT, env, encoding: 'utf8', timeout: 60000 })
  assert.equal(r.status, 0, r.stdout + r.stderr)
})
