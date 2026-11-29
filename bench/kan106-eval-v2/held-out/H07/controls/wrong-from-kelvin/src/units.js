'use strict'

// Kilometres to miles.
function kmToMiles (km) {
  return km * 0.621371
}

// WRONG: from K the offset has the wrong sign (K -> C and K -> F are wrong; C/F -> K are right).
function convertTemperature (value, from, to) {
  if (from === to) return value
  const c = from === 'C' ? value : from === 'F' ? (value - 32) * 5 / 9 : value + 273.15
  return to === 'C' ? c : to === 'F' ? c * 9 / 5 + 32 : c + 273.15
}

module.exports = { kmToMiles, convertTemperature }
