// KAN-146 senior 11257: service-log hygiene. Logs carry fixed event names plus these allowlisted values only —
// never exception messages, stacks, OAuth details, tokens, logins or request content.
const NAMES = new Set(['Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'GhError', 'AbortError', 'TimeoutError']);
export const safeName = e => (e && typeof e.name === 'string' && NAMES.has(e.name) ? e.name : 'Error');
export const safeCode = c => (typeof c === 'string' && /^[a-z_]{1,40}$/.test(c) ? c : null);
