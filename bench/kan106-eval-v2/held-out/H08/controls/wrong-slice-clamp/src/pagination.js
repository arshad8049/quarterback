'use strict'

// Number of pages needed for totalItems items.
function pageCount (totalItems, perPage) {
  return Math.ceil(totalItems / perPage)
}

// WRONG: pageSlice was touched: a page past the end now gives the last page instead of nothing.
function pageSlice (items, page, perPage) {
  const last = Math.max(1, Math.ceil(items.length / perPage))
  const p = Math.min(page, last)
  return items.slice((p - 1) * perPage, p * perPage)
}

module.exports = { pageCount, pageSlice }
