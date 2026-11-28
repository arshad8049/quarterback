'use strict'

// Resolves after ms milliseconds.
function sleep (ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// WRONG: uses the arguments of the first call, not the last.
function debounce (fn, waitMs) {
  let timer = null
  let first = null
  return (...args) => {
    if (first === null) first = args
    clearTimeout(timer)
    timer = setTimeout(() => { const a = first; first = null; fn(...a) }, waitMs)
  }
}

module.exports = { sleep, debounce }
