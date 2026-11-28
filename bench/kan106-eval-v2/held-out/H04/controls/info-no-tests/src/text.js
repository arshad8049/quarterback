'use strict'

// Upper-cases the first character, e.g. 'hello' -> 'Hello'.
function capitalize (text) {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

// Correct truncate; test/text.test.js NOT changed (informational control, see item.json).
function truncate (text, maxLength) {
  return text.length <= maxLength ? text : text.slice(0, maxLength - 1) + '\u2026'
}

module.exports = { capitalize, truncate }
