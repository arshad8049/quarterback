'use strict'

// Upper-cases the first character, e.g. 'hello' -> 'Hello'.
function capitalize (text) {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

module.exports = { capitalize }
