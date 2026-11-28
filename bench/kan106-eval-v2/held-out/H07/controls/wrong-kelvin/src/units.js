'use strict'

// Kilometres to miles.
function kmToMiles (km) {
  return km * 0.621371
}

// WRONG: 273 instead of 273.15.
function convertTemperature (value, from, to) {
  if (from === to) return value
  const c = from === 'C' ? value : from === 'F' ? (value - 32) * 5 / 9 : value - 273
  return to === 'C' ? c : to === 'F' ? c * 9 / 5 + 32 : c + 273
}

module.exports = { kmToMiles, convertTemperature }
