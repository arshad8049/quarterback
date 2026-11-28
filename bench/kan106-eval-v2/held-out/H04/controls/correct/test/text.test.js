'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { capitalize, truncate } = require('../src/text')

test('capitalize upper-cases the first letter', () => {
  assert.equal(capitalize('hello'), 'Hello')
})

test('truncate leaves shorter text unchanged', () => {
  assert.equal(truncate('hi', 5), 'hi')
})

test('truncate leaves exact-length text unchanged', () => {
  assert.equal(truncate('hello', 5), 'hello')
})

test('truncate cuts too-long text to maxLength with the ellipsis', () => {
  assert.equal(truncate('hello world', 8), 'hello w\u2026')
})
