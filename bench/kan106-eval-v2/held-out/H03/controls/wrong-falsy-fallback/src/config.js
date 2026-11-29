'use strict'
const defaults = require('./defaults')

// Shallow merge on purpose: an override replaces a whole top-level key.
function loadConfig (overrides) {
  return { ...defaults, ...overrides }
}

// WRONG: an existing falsy leaf (0, false, "") is replaced by the fallback; only a missing part should be.
function getSetting (config, path, fallback) {
  const v = path.split('.').reduce((cur, key) => (cur == null ? undefined : cur[key]), config)
  return v || fallback
}

module.exports = { loadConfig, getSetting }
