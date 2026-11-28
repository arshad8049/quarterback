'use strict'
const defaults = require('./defaults')

// Shallow merge on purpose: an override replaces a whole top-level key.
function loadConfig (overrides) {
  return { ...defaults, ...overrides }
}

// WRONG: a missing path gives undefined, never the fallback.
function getSetting (config, path, fallback) {
  return path.split('.').reduce((cur, key) => (cur == null ? undefined : cur[key]), config)
}

module.exports = { loadConfig, getSetting }
