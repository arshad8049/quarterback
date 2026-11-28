'use strict'

// WRONG: rounds to nearest (45 -> 5 by luck, 41 -> 4, 1 -> 0).
// Number of pages needed for totalItems items.
function pageCount (totalItems, perPage) {
  return Math.round(totalItems / perPage)
}

// Items on a 1-based page.
function pageSlice (items, page, perPage) {
  return items.slice((page - 1) * perPage, page * perPage)
}

module.exports = { pageCount, pageSlice }
