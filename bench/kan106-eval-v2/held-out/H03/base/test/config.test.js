'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { loadConfig } = require('../src/config')

test('loadConfig applies overrides over the defaults', () => {
  const c = loadConfig({ logLevel: 'debug' })
  assert.equal(c.logLevel, 'debug')
  assert.equal(c.server.port, 8080)
})
