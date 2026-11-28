'use strict'

// Formats a number of minutes, e.g. 90 -> '1h 30m', 45 -> '45m', 120 -> '2h'.
function formatMinutes (minutes) {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h && m) return h + 'h ' + m + 'm'
  return h ? h + 'h' : m + 'm'
}

module.exports = { formatMinutes }
