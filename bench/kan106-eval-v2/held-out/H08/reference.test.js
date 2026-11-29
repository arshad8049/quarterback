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
// KAN-106 10907: broader SAMPLING of "rounds up" and of "Don't touch pageSlice" (its current results, pages past the end
// and page 0 included). A finite sample: it is not proof that pageSlice is untouched for every input.
test('round-up-more', () => {
  assert.equal(pageCount(10, 10), 1)
  assert.equal(pageCount(11, 10), 2)
  assert.equal(pageCount(5, 1), 5)
  assert.equal(pageCount(7, 3), 3)
  assert.equal(pageCount(100, 25), 4)
})
test('keep-slice-more', () => {
  const five = [1, 2, 3, 4, 5]
  assert.deepEqual(pageSlice(five, 4, 2), [])
  assert.deepEqual(pageSlice(five, 10, 2), [])
  assert.deepEqual(pageSlice(five, 0, 2), [])
  assert.deepEqual(pageSlice(five, 1, 10), [1, 2, 3, 4, 5])
  assert.deepEqual(pageSlice([], 1, 10), [])
  assert.deepEqual(pageSlice(Array.from({ length: 25 }, (_, i) => i + 1), 3, 10), [21, 22, 23, 24, 25])
  assert.deepEqual(pageSlice([1, 2, 3, 4, 5, 6, 7], 2, 3), [4, 5, 6])
})
