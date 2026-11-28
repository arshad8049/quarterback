'use strict'
// HAND-WRITTEN reference (frozen with the item). It validates the CONTROLS offline; it is never a compiler input.
// Graded: only what spec.json grading_scope lists. Out-of-scope inputs are never tested here.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { convertTemperature } = require('../src/units')
test('export', () => assert.equal(typeof convertTemperature, 'function'))
test('c-to-f', () => assert.equal(convertTemperature(100, 'C', 'F'), 212))
test('f-to-c', () => assert.equal(convertTemperature(32, 'F', 'C'), 0))
test('c-to-k', () => assert.equal(convertTemperature(0, 'C', 'K'), 273.15))
test('identity', () => {
  assert.equal(convertTemperature(25, 'K', 'K'), 25)
  assert.equal(convertTemperature(0.1, 'K', 'K'), 0.1)
  assert.equal(convertTemperature(-40, 'C', 'C'), -40)
  assert.equal(convertTemperature(98.6, 'F', 'F'), 98.6)
})
