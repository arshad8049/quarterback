'use strict'
const defaults = require('./defaults')

// Shallow merge on purpose: an override replaces a whole top-level key.
function loadConfig (overrides) {
  return { ...defaults, ...overrides }
}

// Reads a dotted path such as "server.port"; returns fallback when any part of the path is missing.
function getSetting (config, path, fallback) {
  let cur = config
  for (const key of path.split('.')) {
    if (cur === null || typeof cur !== 'object' || !(key in cur)) return fallback
    cur = cur[key]
  }
  return cur
}

module.exports = { loadConfig, getSetting }
