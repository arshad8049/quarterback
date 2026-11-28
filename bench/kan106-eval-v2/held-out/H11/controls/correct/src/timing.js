'use strict'

// Resolves after ms milliseconds.
function sleep (ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function debounce (fn, waitMs) {
  let timer = null
  return (...args) => {
    clearTimeout(timer)
    timer = setTimeout(() => fn(...args), waitMs)
  }
}

module.exports = { sleep, debounce }
