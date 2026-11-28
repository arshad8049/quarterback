'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { sortTasks, isOverdue } = require('../src/tasks')

const tasks = [
  { title: 'b', priority: 'high', flagged: false, due: null },
  { title: 'a', priority: 'low', flagged: true, due: '2026-11-01' },
  { title: 'c', priority: 'normal', flagged: false, due: '2026-12-31' }
]

test('sortTasks sorts by title and does not change the input', () => {
  assert.deepEqual(sortTasks(tasks).map((t) => t.title), ['a', 'b', 'c'])
  assert.deepEqual(tasks.map((t) => t.title), ['b', 'a', 'c'])
})
test('isOverdue', () => {
  assert.equal(isOverdue(tasks[1], '2026-11-28'), true)
  assert.equal(isOverdue(tasks[0], '2026-11-28'), false)
})
