'use strict'
// HAND-WRITTEN reference (frozen with the item). It validates the CONTROLS offline; it is never a compiler input.
// Graded: only what spec.json grading_scope lists. Out-of-scope inputs are never tested here.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { parseDuration } = require('../src/duration')
test('export', () => assert.equal(typeof parseDuration, 'function'))
test('ex-1h30m', () => assert.equal(parseDuration('1h30m'), 90))
test('ex-45m', () => assert.equal(parseDuration('45m'), 45))
test('ex-2h', () => assert.equal(parseDuration('2h'), 120))
test('throws-3d', () => assert.throws(() => parseDuration('3d'), (e) => e instanceof Error && e.message === 'Unsupported unit: d'))
// KAN-106 10907: "If any other unit shows up" (not only d): it throws, with the message pattern the request gives for d.
test('throws-other-unit', () => assert.throws(() => parseDuration('5s'), (e) => e instanceof Error && e.message === 'Unsupported unit: s'))
