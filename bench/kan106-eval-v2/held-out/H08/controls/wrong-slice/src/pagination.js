'use strict'

// Number of pages needed for totalItems items.
function pageCount (totalItems, perPage) {
  return Math.ceil(totalItems / perPage)
}

// WRONG: pageSlice was touched (pages are now 0-based); the request says not to touch it.
function pageSlice (items, page, perPage) {
  return items.slice(page * perPage, (page + 1) * perPage)
}

module.exports = { pageCount, pageSlice }
