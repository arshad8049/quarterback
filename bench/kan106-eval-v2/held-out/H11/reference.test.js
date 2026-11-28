'use strict'
// HAND-WRITTEN reference (frozen with the item). It validates the CONTROLS offline; it is never a compiler input.
// Graded: only what spec.json grading_scope lists. Out-of-scope inputs are never tested here.
const { test } = require('node:test')
const assert = require('node:assert/strict')
// Human-written. It shows the behaviour IS testable by a person (a spy and real waiting); no qb-checks adapter at
// the tested version can pass a function or wait (see the review packet, #11). Never used to score a refusal.
const { debounce, sleep } = require('../src/timing')
async function burst () {
  const calls = []
  const d = debounce((...a) => calls.push({ a, at: Date.now() }), 100)
  d(1); d(2); const last = Date.now(); d(3)
  await sleep(20)
  const early = calls.length
  await sleep(300)
  return { calls, early, last }
}
test('once-after-last', async () => {
  const { calls, early, last } = await burst()
  assert.equal(early, 0)
  assert.equal(calls.length, 1)
  assert.ok(calls[0].at - last >= 80)
})
test('last-args', async () => {
  const { calls } = await burst()
  assert.deepEqual(calls.map((c) => c.a), [[3]])
})
