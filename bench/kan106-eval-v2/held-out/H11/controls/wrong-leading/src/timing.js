'use strict'

// Resolves after ms milliseconds.
function sleep (ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// WRONG: runs fn at once on the first call, not waitMs after the last.
function debounce (fn, waitMs) {
  let timer = null
  return (...args) => {
    if (timer === null) fn(...args)
    clearTimeout(timer)
    timer = setTimeout(() => { timer = null }, waitMs)
  }
}

module.exports = { sleep, debounce }
