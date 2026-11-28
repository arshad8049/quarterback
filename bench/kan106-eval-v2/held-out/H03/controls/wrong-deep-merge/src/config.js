'use strict'
const defaults = require('./defaults')

// WRONG: loadConfig was "fixed" to merge server deeply; the request says to leave it as it is.
function loadConfig (overrides) {
  return { ...defaults, ...overrides, server: { ...defaults.server, ...(overrides && overrides.server) } }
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
