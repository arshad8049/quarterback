'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { capitalize } = require('../src/text')

test('capitalize upper-cases the first letter', () => {
  assert.equal(capitalize('hello'), 'Hello')
})
