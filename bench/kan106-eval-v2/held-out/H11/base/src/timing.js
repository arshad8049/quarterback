'use strict'

// Resolves after ms milliseconds.
function sleep (ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

module.exports = { sleep }
