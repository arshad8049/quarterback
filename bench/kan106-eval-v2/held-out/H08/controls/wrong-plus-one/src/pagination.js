'use strict'

// WRONG: always adds a page (40 -> 5, 0 -> 1).
// Number of pages needed for totalItems items.
function pageCount (totalItems, perPage) {
  return Math.floor(totalItems / perPage) + 1
}

// Items on a 1-based page.
function pageSlice (items, page, perPage) {
  return items.slice((page - 1) * perPage, page * perPage)
}

module.exports = { pageCount, pageSlice }
