'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { isWeekend, addDays, daysBetween, formatDate } = require('../src/dates')

test('isWeekend with three numbers', () => {
  assert.equal(isWeekend(2026, 11, 28), true)
  assert.equal(isWeekend(2026, 11, 30), false)
})
test('addDays crosses a month', () => assert.equal(addDays('2026-01-30', 3), '2026-02-02'))
test('daysBetween', () => assert.equal(daysBetween('2026-01-01', '2026-01-31'), 30))
test('formatDate pads', () => assert.equal(formatDate(2026, 1, 5), '2026-01-05'))
