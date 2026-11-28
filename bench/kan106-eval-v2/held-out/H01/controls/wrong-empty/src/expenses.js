'use strict'

function formatCents (cents) {
  return '$' + (cents / 100).toFixed(2)
}

// WRONG: an empty array gives null instead of {}.
function totalsByCategory (expenses) {
  if (!expenses.length) return null
  const totals = {}
  for (const { category, amount } of expenses) totals[category] = (totals[category] || 0) + amount
  return totals
}

module.exports = { formatCents, totalsByCategory }
