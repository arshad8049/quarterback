'use strict'

// Formats whole cents as dollars, e.g. 350 -> '$3.50'.
function formatMoney (cents) {
  return '$' + (cents / 100).toFixed(2)
}

module.exports = { formatMoney }
