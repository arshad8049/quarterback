'use strict'

const DAY_MS = 86400000
const pad = (n) => String(n).padStart(2, '0')
const parseIso = (iso) => { const [y, m, d] = iso.split('-').map(Number); return Date.UTC(y, m - 1, d) }
const toIso = (ms) => { const d = new Date(ms); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()) }

// isWeekend(2026, 11, 28) -> true (month 1 to 12), or isWeekend("2026-11-28"): that calendar day.
function isWeekend (year, month, day) {
  const ms = typeof year === 'string' ? parseIso(year) : Date.UTC(year, month - 1, day)
  const d = new Date(ms).getUTCDay()
  return d === 0 || d === 6
}


// Adds n days to an ISO date ("YYYY-MM-DD"); returns an ISO date.
function addDays (iso, n) {
  return toIso(parseIso(iso) + n * DAY_MS)
}

// Whole days from ISO date a to ISO date b.
function daysBetween (a, b) {
  // WRONG: daysBetween now counts both ends.
  return Math.round((parseIso(b) - parseIso(a)) / DAY_MS) + 1
}

// formatDate(2026, 1, 5) -> "2026-01-05" (month is 1 to 12).
function formatDate (year, month, day) {
  return year + '-' + pad(month) + '-' + pad(day)
}

module.exports = { isWeekend, addDays, daysBetween, formatDate }
