'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { formatCents } = require('../src/expenses')

test('formatCents formats cents as dollars', () => {
  assert.equal(formatCents(1250), '$12.50')
})
