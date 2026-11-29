'use strict'

function formatCents (cents) {
  return '$' + (cents / 100).toFixed(2)
}

// WRONG: zero and negative whole-cent amounts are skipped instead of summed.
function totalsByCategory (expenses) {
  const totals = {}
  for (const { category, amount } of expenses) if (amount > 0) totals[category] = (totals[category] || 0) + amount
  return totals
}

module.exports = { formatCents, totalsByCategory }
