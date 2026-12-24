// KAN-142 ruling D: cursor pagination for list endpoints (GET /api/requests, /api/reviews, /api/events).
// `?limit=` 1..200 (default 50), `?cursor=` the previous page's next_cursor. A cursor names the last item
// of the previous page (by id), so items added at the front of a newest-first list do not shift later pages;
// a cursor whose item is gone is refused (400 invalid_cursor) instead of silently restarting.
export const PAGE_DEFAULT = 50;
export const PAGE_MAX = 200;

const b64url = s => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = s => decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))));
export const encodeCursor = key => b64url('c1:' + key);
export function decodeCursor(c) {
  if (typeof c !== 'string' || c.length > 400) return null;
  try { const s = unb64url(c); return s.startsWith('c1:') ? s.slice(3) : null; } catch { return null; }
}

// fail(status, code, message) throws (the caller's error type). query: URLSearchParams, a plain object or undefined.
export function pageOf(list, query, keyOf, fail) {
  const get = k => (query && typeof query.get === 'function' ? query.get(k) : query ? query[k] : undefined) ?? null;
  let limit = PAGE_DEFAULT;
  const ls = get('limit');
  if (ls !== null) {
    if (!/^[1-9]\d{0,3}$/.test(String(ls)) || Number(ls) > PAGE_MAX) fail(400, 'invalid_input', `limit must be a whole number from 1 to ${PAGE_MAX}.`);
    limit = Number(ls);
  }
  let start = 0;
  const cs = get('cursor');
  if (cs !== null && cs !== '') {
    const key = decodeCursor(String(cs));
    const i = key === null ? -1 : list.findIndex(x => keyOf(x) === key);
    if (i < 0) fail(400, 'invalid_cursor', 'The list changed and this cursor no longer points at an item. Reload the list from the start.');
    start = i + 1;
  }
  const items = list.slice(start, start + limit);
  const next_cursor = items.length && start + limit < list.length ? encodeCursor(keyOf(items[items.length - 1])) : null;
  return { items, next_cursor };
}
