'use strict'

// Upper-cases the first character, e.g. 'hello' -> 'Hello'.
function capitalize (text) {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

// WRONG: trailing whitespace is trimmed before the ellipsis, so the result can be shorter than maxLength.
function truncate (text, maxLength) {
  return text.length <= maxLength ? text : text.slice(0, maxLength - 1).trimEnd() + '\u2026'
}

module.exports = { capitalize, truncate }
