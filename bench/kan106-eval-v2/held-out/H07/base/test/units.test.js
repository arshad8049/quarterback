'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { kmToMiles } = require('../src/units')

test('kmToMiles', () => {
  assert.ok(Math.abs(kmToMiles(10) - 6.21371) < 1e-9)
})
