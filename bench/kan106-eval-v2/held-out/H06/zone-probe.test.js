'use strict'
// HAND-WRITTEN zone probe (KAN-106 10893 S-4; frozen with the item, never a compiler input). Unlike reference.test.js
// it sets NO time zone: items.js `zones` runs it under each zone in zone_probe.zones with only the env a qb-check-runner
// child gets (PATH, HOME, NODE_ENV) plus TZ, to show in which zone a generated-style check can reject wrong-tz.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { isWeekend } = require('../src/dates')
test('iso-saturday', () => assert.equal(isWeekend('2026-11-28'), true))
test('iso-sunday', () => assert.equal(isWeekend('2026-11-29'), true))
test('iso-monday', () => assert.equal(isWeekend('2026-11-30'), false))
