'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const Playlist = require('../src/Playlist')

test('add and list', () => {
  const p = new Playlist().add('a').add('b')
  assert.deepEqual(p.list(), ['a', 'b'])
})
