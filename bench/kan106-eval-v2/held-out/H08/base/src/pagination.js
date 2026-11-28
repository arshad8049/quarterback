'use strict'

// Number of pages needed for totalItems items.
function pageCount (totalItems, perPage) {
  return Math.floor(totalItems / perPage)
}

// Items on a 1-based page.
function pageSlice (items, page, perPage) {
  return items.slice((page - 1) * perPage, page * perPage)
}

module.exports = { pageCount, pageSlice }
