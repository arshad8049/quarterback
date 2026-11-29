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
// KAN-106 10907: broader SAMPLING of "everything else must work exactly as it does now" (leap days, year and month ends,
// US DST dates, negative and zero offsets, reversed ranges). A finite sample: it is not proof of complete preservation.
test('iso-more', () => {
  assert.equal(isWeekend('2024-02-29'), false)
  assert.equal(isWeekend('2026-01-03'), true)
  assert.equal(isWeekend('2026-03-08'), true)
  assert.equal(isWeekend('2026-11-01'), true)
  assert.equal(isWeekend('2026-11-02'), false)
})
test('keep-numbers-more', () => {
  assert.equal(isWeekend(2024, 2, 29), false)
  assert.equal(isWeekend(2026, 1, 3), true)
  assert.equal(isWeekend(2026, 1, 4), true)
  assert.equal(isWeekend(2025, 12, 31), false)
  assert.equal(isWeekend(2026, 3, 8), true)
})
test('keep-addDays-more', () => {
  assert.equal(addDays('2024-02-28', 1), '2024-02-29')
  assert.equal(addDays('2026-12-31', 1), '2027-01-01')
  assert.equal(addDays('2026-03-01', -1), '2026-02-28')
  assert.equal(addDays('2026-03-07', 2), '2026-03-09')
  assert.equal(addDays('2026-05-05', 0), '2026-05-05')
})
test('keep-daysBetween-more', () => {
  assert.equal(daysBetween('2026-01-31', '2026-01-01'), -30)
  assert.equal(daysBetween('2024-01-01', '2025-01-01'), 366)
  assert.equal(daysBetween('2026-03-01', '2026-04-01'), 31)
  assert.equal(daysBetween('2026-05-05', '2026-05-05'), 0)
})
test('keep-formatDate-more', () => {
  assert.equal(formatDate(2026, 12, 31), '2026-12-31')
  assert.equal(formatDate(2026, 10, 9), '2026-10-09')
})
