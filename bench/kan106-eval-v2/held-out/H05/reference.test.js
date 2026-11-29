'use strict'
// HAND-WRITTEN reference (frozen with the item). It validates the CONTROLS offline; it is never a compiler input.
// Graded: only what spec.json grading_scope lists. Out-of-scope inputs are never tested here.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const Playlist = require('../src/Playlist')
const fresh = () => new Playlist().add('a').add('b').add('c').add('d')
const outOfRange = (from, to) => { const p = fresh(); assert.equal(p.moveTrack(from, to), false); assert.deepEqual(p.list(), ['a', 'b', 'c', 'd']) }
test('move-forward', () => { const p = fresh(); assert.equal(p.moveTrack(0, 2), true); assert.deepEqual(p.list(), ['b', 'c', 'a', 'd']) })
test('move-backward', () => { const p = fresh(); assert.equal(p.moveTrack(3, 1), true); assert.deepEqual(p.list(), ['a', 'd', 'b', 'c']) })
test('out-to-high', () => outOfRange(0, 4))
test('out-from-high', () => outOfRange(4, 0))
test('out-from-negative', () => outOfRange(-1, 0))
test('out-to-negative', () => outOfRange(0, -1))
// KAN-106 10907: on an empty list every index is out of range (false); a same-index move is a valid move that keeps the order.
test('empty-list', () => { const p = new Playlist(); assert.equal(p.moveTrack(0, 0), false); assert.deepEqual(p.list(), []) })
test('same-index', () => {
  for (const i of [0, 1, 3]) { const p = fresh(); assert.equal(p.moveTrack(i, i), true); assert.deepEqual(p.list(), ['a', 'b', 'c', 'd']) }
})
