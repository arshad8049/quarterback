'use strict'
const { formatMoney } = require('./money')

// One invoice line, e.g. invoiceLine('Tea', 350) -> 'Tea: $3.50'.
function invoiceLine (desc, cents) {
  return desc + ': ' + formatMoney(cents)
}

module.exports = { invoiceLine }
