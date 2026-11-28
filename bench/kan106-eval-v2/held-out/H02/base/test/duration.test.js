'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { formatMinutes } = require('../src/duration')

test('formatMinutes', () => {
  assert.equal(formatMinutes(90), '1h 30m')
  assert.equal(formatMinutes(45), '45m')
})
