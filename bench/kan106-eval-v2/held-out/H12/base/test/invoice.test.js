'use strict'
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { invoiceLine } = require('../src/invoice')

test('invoiceLine', () => assert.equal(invoiceLine('Tea', 350), 'Tea: $3.50'))
