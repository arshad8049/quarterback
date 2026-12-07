'use strict'
// HAND-WRITTEN reference (frozen with the item). It validates the CONTROLS offline; it is never a compiler input.
// Graded: only what spec.json grading_scope lists. Out-of-scope inputs are never tested here.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { getSetting, loadConfig } = require('../src/config')
test('export', () => assert.equal(typeof getSetting, 'function'))
test('ex-present', () => assert.equal(getSetting({ server: { port: 3000 } }, 'server.port', 8080), 3000))
test('ex-missing-root', () => assert.equal(getSetting({}, 'server.port', 8080), 8080))
test('missing-leaf', () => assert.equal(getSetting({ server: {} }, 'server.port', 8080), 8080))
test('keep-loadConfig-override', () => assert.deepEqual(loadConfig({ logLevel: 'debug' }), { server: { port: 8080, host: 'localhost' }, logLevel: 'debug' }))
test('keep-loadConfig-shallow', () => assert.deepEqual(loadConfig({ server: { port: 1 } }), { server: { port: 1 }, logLevel: 'info' }))
// KAN-106 10907: the fallback is for MISSING parts only: an existing 0, false or "" leaf is returned, not the fallback.
test('falsy-leaves', () => {
  assert.equal(getSetting({ a: { b: 0 } }, 'a.b', 5), 0)
  assert.equal(getSetting({ a: { b: false } }, 'a.b', true), false)
  assert.equal(getSetting({ a: { b: '' } }, 'a.b', 'x'), '')
})
// KAN-106 10930 (owner decision): an explicitly present null is preserved; the fallback is only for MISSING parts of the path.
test('present-null', () => {
  assert.equal(getSetting({ server: { port: null } }, 'server.port', 8080), null)
  assert.equal(getSetting({ a: null }, 'a', 5), null)
})
