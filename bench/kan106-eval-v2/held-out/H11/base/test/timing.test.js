'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { sleep } = require('../src/timing')

test('sleep resolves', async () => {
  const t0 = Date.now()
  await sleep(10)
  assert.ok(Date.now() - t0 >= 5)
})
