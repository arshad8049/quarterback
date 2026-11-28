'use strict'

// Kilometres to miles.
function kmToMiles (km) {
  return km * 0.621371
}

// WRONG: a unit to itself goes through Celsius, so it does not just return the value (0.1 K -> 0.10000000000002274).
function convertTemperature (value, from, to) {
  const c = from === 'C' ? value : from === 'F' ? (value - 32) * 5 / 9 : value - 273.15
  return to === 'C' ? c : to === 'F' ? c * 9 / 5 + 32 : c + 273.15
}

module.exports = { kmToMiles, convertTemperature }
