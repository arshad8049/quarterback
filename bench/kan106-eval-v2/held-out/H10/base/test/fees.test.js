'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { calculateLateFee, calculateServiceFee, calculateCancellationFee } = require('../src/fees')

test('late fee', () => {
  assert.equal(calculateLateFee(10000, 3), 2500)
  assert.equal(calculateLateFee(10000, 0), 0)
})
test('service fee', () => {
  assert.equal(calculateServiceFee(10000), 300)
  assert.equal(calculateServiceFee(1000), 100)
})
test('cancellation fee', () => {
  assert.equal(calculateCancellationFee(5000, 72), 0)
  assert.equal(calculateCancellationFee(5000, 24), 2500)
  assert.equal(calculateCancellationFee(50000, 1), 10000)
})
