'use strict'

// Formats a number of minutes, e.g. 90 -> '1h 30m', 45 -> '45m', 120 -> '2h'.
function formatMinutes (minutes) {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h && m) return h + 'h ' + m + 'm'
  return h ? h + 'h' : m + 'm'
}

// WRONG: the message contains the quoted text but is not EXACTLY it (the request says "exactly").
function parseDuration (text) {
  const re = /(\d+)([a-z]+)/gi
  let total = 0
  let m
  while ((m = re.exec(text)) !== null) {
    const n = Number(m[1])
    const unit = m[2]
    if (unit === 'h') total += n * 60
    else if (unit === 'm') total += n
    else throw new Error('Unsupported unit: ' + unit + ' (use h or m)')
  }
  return total
}

module.exports = { formatMinutes, parseDuration }
