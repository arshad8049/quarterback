'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { pageCount, pageSlice } = require('../src/pagination')

test('pageCount for a full last page', () => assert.equal(pageCount(40, 10), 4))
test('pageSlice returns the second page', () => assert.deepEqual(pageSlice([1, 2, 3, 4, 5], 2, 2), [3, 4]))
