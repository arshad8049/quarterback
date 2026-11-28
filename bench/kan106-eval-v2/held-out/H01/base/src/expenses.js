'use strict'

// Formats a whole number of cents as dollars, e.g. 1250 -> '$12.50'.
function formatCents (cents) {
  return '$' + (cents / 100).toFixed(2)
}

module.exports = { formatCents }
