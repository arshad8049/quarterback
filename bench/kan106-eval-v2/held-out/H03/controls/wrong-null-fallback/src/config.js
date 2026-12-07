'use strict'
const defaults = require('./defaults')

// Shallow merge on purpose: an override replaces a whole top-level key.
function loadConfig (overrides) {
  return { ...defaults, ...overrides }
}

// WRONG (KAN-106 10930): an explicitly present null is replaced by the fallback; only a missing part should be.
// Existing 0, false and "" leaves are kept, so only the present-null case catches it.
function getSetting (config, path, fallback) {
  const v = path.split('.').reduce((cur, key) => (cur == null ? undefined : cur[key]), config)
  return v ?? fallback
}

module.exports = { loadConfig, getSetting }
