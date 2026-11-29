'use strict'
// HAND-WRITTEN reference (frozen with the item). It validates the CONTROLS offline; it is never a compiler input.
// Graded: only what spec.json grading_scope lists. Out-of-scope inputs are never tested here.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { totalsByCategory } = require('../src/expenses')
test('export', () => assert.equal(typeof totalsByCategory, 'function'))
test('example', () => assert.deepEqual(totalsByCategory([{ category: 'food', amount: 1250 }, { category: 'travel', amount: 4000 }, { category: 'food', amount: 300 }]), { food: 1550, travel: 4000 }))
test('empty', () => assert.deepEqual(totalsByCategory([]), {}))
// KAN-106 10907: "amounts are whole cents" includes zero and negative whole cents; they are summed like any other.
test('zero-negative', () => assert.deepEqual(totalsByCategory([{ category: 'a', amount: 0 }, { category: 'b', amount: -250 }, { category: 'b', amount: 100 }]), { a: 0, b: -150 }))
