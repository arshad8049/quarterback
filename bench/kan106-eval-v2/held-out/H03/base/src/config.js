'use strict'
const defaults = require('./defaults')

// Shallow merge on purpose: an override replaces a whole top-level key.
function loadConfig (overrides) {
  return { ...defaults, ...overrides }
}

module.exports = { loadConfig }
