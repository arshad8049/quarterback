'use strict'

// Formats a whole number of cents as dollars, e.g. 1250 -> '$12.50'.
function formatCents (cents) {
  return '$' + (cents / 100).toFixed(2)
}

// Sums the amounts (whole cents) of each category.
function totalsByCategory (expenses) {
  const totals = {}
  for (const { category, amount } of expenses) totals[category] = (totals[category] || 0) + amount
  return totals
}

module.exports = { formatCents, totalsByCategory }
