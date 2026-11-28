'use strict'
// HAND-WRITTEN reference (frozen with the item). It validates the CONTROLS offline; it is never a compiler input.
// Graded: only what spec.json grading_scope lists. Out-of-scope inputs are never tested here.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { pageCount, pageSlice } = require('../src/pagination')
test('bug-45', () => assert.equal(pageCount(45, 10), 5))
test('keep-40', () => assert.equal(pageCount(40, 10), 4))
test('zero', () => assert.equal(pageCount(0, 10), 0))
test('round-up-1', () => assert.equal(pageCount(1, 10), 1))
test('round-up-41', () => assert.equal(pageCount(41, 10), 5))
test('keep-slice', () => {
  assert.deepEqual(pageSlice([1, 2, 3, 4, 5], 1, 2), [1, 2])
  assert.deepEqual(pageSlice([1, 2, 3, 4, 5], 2, 2), [3, 4])
  assert.deepEqual(pageSlice([1, 2, 3, 4, 5], 3, 2), [5])
})
