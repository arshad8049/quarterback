'use strict'

// Upper-cases the first character, e.g. 'hello' -> 'Hello'.
function capitalize (text) {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

// WRONG: the ellipsis is added after maxLength characters (result is maxLength + 1 long).
function truncate (text, maxLength) {
  return text.length <= maxLength ? text : text.slice(0, maxLength) + '\u2026'
}

module.exports = { capitalize, truncate }
