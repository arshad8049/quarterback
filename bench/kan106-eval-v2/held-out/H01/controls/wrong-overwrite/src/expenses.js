'use strict'

function formatCents (cents) {
  return '$' + (cents / 100).toFixed(2)
}

// WRONG: the last amount of a category wins instead of the sum.
function totalsByCategory (expenses) {
  const totals = {}
  for (const { category, amount } of expenses) totals[category] = amount
  return totals
}

module.exports = { formatCents, totalsByCategory }
