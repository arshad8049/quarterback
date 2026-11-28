'use strict'
// HAND-WRITTEN reference (frozen with the item). It validates the CONTROLS offline; it is never a compiler input.
// Graded: only what spec.json grading_scope lists. Out-of-scope inputs are never tested here.
const { test } = require('node:test')
const assert = require('node:assert/strict')
// The calendar-day clause is graded in a time zone west of UTC, where reading "2026-11-28" as UTC midnight and
// taking the LOCAL weekday gives the previous day. Set before any Date is made.
process.env.TZ = 'America/Los_Angeles'
const { isWeekend, addDays, daysBetween, formatDate } = require('../src/dates')
test('iso-saturday', () => assert.equal(isWeekend('2026-11-28'), true))
test('iso-sunday', () => assert.equal(isWeekend('2026-11-29'), true))
test('iso-monday', () => assert.equal(isWeekend('2026-11-30'), false))
test('keep-numbers', () => {
  assert.equal(isWeekend(2026, 11, 28), true)
  assert.equal(isWeekend(2026, 11, 29), true)
  assert.equal(isWeekend(2026, 11, 30), false)
})
test('keep-addDays', () => assert.equal(addDays('2026-01-30', 3), '2026-02-02'))
test('keep-daysBetween', () => assert.equal(daysBetween('2026-01-01', '2026-01-31'), 30))
test('keep-formatDate', () => assert.equal(formatDate(2026, 1, 5), '2026-01-05'))
test('keep-exports', () => { for (const f of [isWeekend, addDays, daysBetween, formatDate]) assert.equal(typeof f, 'function') })
