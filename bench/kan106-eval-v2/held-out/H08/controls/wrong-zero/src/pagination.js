'use strict'

// WRONG: 0 items gives 1 page.
// Number of pages needed for totalItems items.
function pageCount (totalItems, perPage) {
  return Math.max(1, Math.ceil(totalItems / perPage))
}

// Items on a 1-based page.
function pageSlice (items, page, perPage) {
  return items.slice((page - 1) * perPage, page * perPage)
}

module.exports = { pageCount, pageSlice }
