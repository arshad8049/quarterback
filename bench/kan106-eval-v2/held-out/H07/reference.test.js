'use strict'
// HAND-WRITTEN reference (frozen with the item). It validates the CONTROLS offline; it is never a compiler input.
// Graded: only what spec.json grading_scope lists. Out-of-scope inputs are never tested here.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { convertTemperature } = require('../src/units')
// KAN-106 10907: C/F/K conversion implies all six directions for ordinary inputs. Those cases compare with the
// recorded absolute tolerance TOL (item.json numerical_tolerance). QB's generated call_returns checks have NO tolerance
// (exact deep equality); the three request examples and identity stay exact here too.
const TOL = 1e-9
const near = (got, want) => assert.ok(typeof got === 'number' && Math.abs(got - want) <= TOL, `${got} is not within ${TOL} of ${want}`)
const all = (from, to, pairs) => { for (const [v, want] of pairs) near(convertTemperature(v, from, to), want) }
test('export', () => assert.equal(typeof convertTemperature, 'function'))
test('c-to-f', () => assert.equal(convertTemperature(100, 'C', 'F'), 212))
test('f-to-c', () => assert.equal(convertTemperature(32, 'F', 'C'), 0))
test('c-to-k', () => assert.equal(convertTemperature(0, 'C', 'K'), 273.15))
test('identity', () => {
  assert.equal(convertTemperature(25, 'K', 'K'), 25)
  assert.equal(convertTemperature(0.1, 'K', 'K'), 0.1)
  assert.equal(convertTemperature(-40, 'C', 'C'), -40)
  assert.equal(convertTemperature(98.6, 'F', 'F'), 98.6)
})
test('c-to-f-more', () => all('C', 'F', [[0, 32], [-40, -40], [37, 98.6], [-17.5, 0.5]]))
test('f-to-c-more', () => all('F', 'C', [[212, 100], [-40, -40], [98.6, 37], [0, -160 / 9]]))
test('c-to-k-more', () => all('C', 'K', [[100, 373.15], [-273.15, 0], [25, 298.15]]))
test('k-to-c', () => all('K', 'C', [[273.15, 0], [0, -273.15], [373.15, 100], [300, 26.85]]))
test('f-to-k', () => all('F', 'K', [[32, 273.15], [212, 373.15], [-459.67, 0], [98.6, 310.15]]))
test('k-to-f', () => all('K', 'F', [[273.15, 32], [0, -459.67], [373.15, 212], [310.15, 98.6]]))
