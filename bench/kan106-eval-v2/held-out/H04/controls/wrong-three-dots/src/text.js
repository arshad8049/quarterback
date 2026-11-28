'use strict'

// Upper-cases the first character, e.g. 'hello' -> 'Hello'.
function capitalize (text) {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

// WRONG: three full stops instead of the single character U+2026.
function truncate (text, maxLength) {
  return text.length <= maxLength ? text : text.slice(0, maxLength - 3) + '...'
}

module.exports = { capitalize, truncate }
