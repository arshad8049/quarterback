'use strict'

// All amounts are whole cents.

// Late fee: a flat 2500 when the payment is late at all.
function calculateLateFee (balance, daysLate) {
  return daysLate > 0 ? 2500 : 0
}

// Service fee: 3% of the amount, rounded to the nearest cent, at least 100.
function calculateServiceFee (amount) {
  return Math.max(100, Math.round(amount * 0.03))
}

// Cancellation fee: free with 48 or more hours' notice, otherwise 50% of the amount, at most 10000.
function calculateCancellationFee (amount, hoursNotice) {
  if (hoursNotice >= 48) return 0
  return Math.min(10000, Math.round(amount * 0.5))
}

module.exports = { calculateLateFee, calculateServiceFee, calculateCancellationFee }
