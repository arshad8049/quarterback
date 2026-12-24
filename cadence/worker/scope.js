// Declared scope (senior ruling 11175): a request version may list the files the change may touch
// (`allowed_paths`, globs). A review compares the PR's changed paths with them, separately from the
// rule hints: each file is "in-scope", "out-of-scope" or "unknown". With no allowed paths the scope is
// "Scope not declared — unknown". Pure, no I/O, no imports: shared by domain.js and the mock server.
//
// Globs: "*" matches within one path segment, "**" across segments, "?" one character other than "/",
// a trailing "/" means everything under that directory; every other character is literal.

export const SCOPE_UNDECLARED = 'Scope not declared — unknown';
export const MAX_ALLOWED_PATHS = 100;

// Returns {paths} or {error}. Empty lines are dropped; absolute paths and ".." are refused.
export function normAllowedPaths(input) {
  if (input === undefined || input === null) return { paths: [] };
  if (!Array.isArray(input)) return { error: 'allowed_paths must be an array of path globs.' };
  if (input.length > MAX_ALLOWED_PATHS) return { error: `At most ${MAX_ALLOWED_PATHS} allowed paths.` };
  const out = [];
  for (const g of input) {
    if (typeof g !== 'string') return { error: 'allowed_paths must be strings.' };
    const t = g.trim();
    if (!t) continue;
    if (t.length > 300) return { error: 'Each allowed path must be at most 300 characters.' };
    if (t.startsWith('/') || /^[A-Za-z]:/.test(t) || t.split('/').some(s => s === '..') || /[\x00-\x1f\\]/.test(t))
      return { error: `Allowed path ${t.slice(0, 60)} must be relative to the repository root (no leading "/", no "..").` };
    if (!out.includes(t)) out.push(t);
  }
  return { paths: out };
}

export function globToRegExp(glob) {
  let g = String(glob);
  if (g.endsWith('/')) g += '**';
  let re = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*' && g[i + 1] === '*') {
      i++;
      if (g[i + 1] === '/') { i++; re += '(?:.*/)?'; } else re += '.*';
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + re + '$');
}

// Changed paths of a unified git diff, in order, without duplicates (both sides of a rename).
export function changedPaths(diff) {
  const out = [];
  const add = p => { if (p && p !== '/dev/null' && !out.includes(p)) out.push(p); };
  for (const line of String(diff || '').replace(/\r\n/g, '\n').split('\n')) {
    const m = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
    if (m) { add(m[2]); add(m[1]); }
  }
  return out;
}

export function scopeReport(paths, allowed) {
  const allowedPaths = Array.isArray(allowed) ? allowed : [];
  const declared = allowedPaths.length > 0;
  const res = allowedPaths.map(g => [g, globToRegExp(g)]);
  const files = (paths || []).map(p => {
    if (!declared) return { path: p, status: 'unknown', matched: null };
    const hit = res.find(([, re]) => re.test(p));
    return { path: p, status: hit ? 'in-scope' : 'out-of-scope', matched: hit ? hit[0] : null };
  });
  const counts = { in_scope: 0, out_of_scope: 0, unknown: 0 };
  for (const f of files) counts[f.status.replace(/-/g, '_')]++;
  const label = !declared ? SCOPE_UNDECLARED
    : !files.length ? 'Changed files could not be read — unknown'
      : `${counts.in_scope} in scope · ${counts.out_of_scope} out of scope`;
  return { declared, allowed_paths: [...allowedPaths], files, counts, label };
}
