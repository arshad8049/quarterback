// Same-origin client for /api/* (cadence/CONTRACT.md, schema v1).

export class ApiError extends Error {
  constructor(message, code, status, details = null) { super(message); this.code = code; this.status = status; this.details = details; }
}

// KAN-149 11459 b: a quarantined repository's content must not survive in the browser either. When the API says
// content is unavailable, drop what the client cached (PR descriptions kept for retrospective requests, the search
// index built from the lists) so pages and search read again from the API.
let onUnavailable = () => {};
export const setUnavailableHook = (fn) => { onUnavailable = fn; };
function dropCachedContent() {
  try { for (const k of Object.keys(sessionStorage)) if (k.startsWith('cadence.prdesc.')) sessionStorage.removeItem(k); } catch { /* ignore */ }
  try { onUnavailable(); } catch { /* ignore */ }
}

// KAN-146 11607 ruling 4: a read answered without content Cadence couldn't verify with GitHub says so (partial: true).
// The page shows one generic notice with a retry; it never names or counts what was held back.
let partialSeen = false;
export const takePartial = () => { const p = partialSeen; partialSeen = false; return p; };
export const resetPartial = () => { partialSeen = false; };

async function call(method, path, body, { text = false } = {}) {
  const init = { method, headers: { accept: text ? 'text/plain' : 'application/json' }, credentials: 'same-origin' };
  if (body !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(path, init);
  } catch {
    throw new ApiError('Cannot reach the Cadence API. Check your connection and try again.', 'network', 0);
  }
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    let code = 'http_' + res.status;
    let details = null;
    try {
      const j = await res.json();
      if (j && j.error) { message = j.error.message || message; code = j.error.code || code; details = j.error; }
    } catch { /* non-JSON error body */ }
    if (res.status === 403 && code === 'repo_access_revoked') dropCachedContent();
    throw new ApiError(message, code, res.status, details);
  }
  if (text) return res.text();
  if (res.status === 204) return {};
  const j = await res.json();
  if (j && j.partial === true) partialSeen = true;
  return j;
}

const enc = encodeURIComponent;
// KAN-142 ruling D: list endpoints page (?limit, ?cursor -> next_cursor). The UI reads every page, 200 at a time.
async function allPages(path, key) {
  let out = null;
  let cursor = null;
  for (let i = 0; i < 50; i++) {
    const j = await call('GET', `${path}?limit=200${cursor ? '&cursor=' + enc(cursor) : ''}`);
    out = out ? { ...j, [key]: out[key].concat(j[key] || []) } : j;
    cursor = j.next_cursor;
    if (!cursor) break;
  }
  return out;
}
export const api = {
  health: () => call('GET', '/api/health'),
  session: () => call('GET', '/api/session'),
  overview: () => call('GET', '/api/overview'),
  repos: () => call('GET', '/api/repos'),
  addRepo: (full_name) => call('POST', '/api/repos', { full_name }),
  removeRepo: (id) => call('DELETE', `/api/repos/${enc(id)}`),
  requests: () => allPages('/api/requests', 'requests'),
  createRequest: (body) => call('POST', '/api/requests', body),
  draftCriteria: (body) => call('POST', '/api/requests/draft', body), // KAN-152 M3 (flag off everywhere)
  request: (id) => call('GET', `/api/requests/${enc(id)}`),
  newVersion: (id, body) => call('POST', `/api/requests/${enc(id)}/versions`, body),
  approve: (id, version) => call('POST', `/api/requests/${enc(id)}/approve`, { version }),
  retroLink: (id, head_sha) => call('POST', `/api/requests/${enc(id)}/retro-link`, head_sha ? { head_sha } : {}),
  link: (id, pr_url) => call('POST', `/api/requests/${enc(id)}/links`, { pr_url }),
  importPr: (pr_url, title) => call('POST', '/api/imports', title ? { pr_url, title } : { pr_url }),
  startReview: (request_id, link_id) => call('POST', '/api/reviews', { request_id, link_id }),
  reviews: () => allPages('/api/reviews', 'reviews'),
  review: (id) => call('GET', `/api/reviews/${enc(id)}`),
  diff: (id) => call('GET', `/api/reviews/${enc(id)}/diff`, undefined, { text: true }),
  decide: (id, cid, state, note) => call('PUT', `/api/reviews/${enc(id)}/items/${enc(cid)}`, { state, note }),
  attachEvidence: (id, json) => call('POST', `/api/reviews/${enc(id)}/evidence`, json),
  exportUrl: (id) => `/api/reviews/${enc(id)}/export`,
  exportJsonUrl: (id) => `/api/reviews/${enc(id)}/export.json`,
  rereview: (id, link_id) => call('POST', `/api/requests/${enc(id)}/links/${enc(link_id)}/rereview`),
  fixturePush: (pr_url) => call('POST', '/api/fixtures/push', { pr_url }),
  // KAN-139/142: advisory AI review (disabled until the owner approves paid inference), usage, deletion
  aiStatus: () => call('GET', '/api/ai'),
  runAi: (id, body) => call('POST', `/api/reviews/${enc(id)}/ai`, body), // body {rerun_incomplete:true}: explicit recovery (11375)
  deleteReview: (id) => call('DELETE', `/api/reviews/${enc(id)}`),
  githubCheckPreview: (id) => call('GET', `/api/reviews/${enc(id)}/github-check/preview`),
  publishGithubCheck: (id, previewRef) => call('POST', `/api/reviews/${enc(id)}/github-check`, { confirm: true, preview_ref: previewRef }),
  githubCommentsPreview: (id, comments) => call('POST', `/api/reviews/${enc(id)}/github-comments/preview`, { comments }),
  postGithubComments: (id, comments, previewRef) => call('POST', `/api/reviews/${enc(id)}/github-comments`, { confirm: true, comments, preview_ref: previewRef }),
  seed: () => call('POST', '/api/fixtures/seed'),
  // KAN-148: Insights and per-repository rule policy
  insights: () => call('GET', '/api/insights'),
  policies: () => call('GET', '/api/policies'),
  setPolicy: (repo, muted_rules) => { const [o, n] = String(repo).split('/'); return call('PUT', `/api/policies/${enc(o)}/${enc(n)}`, { muted_rules }); },
  setSeverity: (repo, high_kinds) => { const [o, n] = String(repo).split('/'); return call('PUT', `/api/policies/${enc(o)}/${enc(n)}/severity`, { high_kinds }); },
  // KAN-135/138: GitHub sign-in, installations and the PR inbox
  inbox: (all = false) => call('GET', all ? '/api/inbox?state=all' : '/api/inbox'),
  refreshInbox: (repo_id) => call('POST', '/api/inbox/refresh', repo_id ? { repo_id } : {}),
  installations: (fresh = false) => call('GET', fresh ? '/api/github/installations?fresh=1' : '/api/github/installations'),
  connectRepo: (installation_id, repo_id) => call('POST', '/api/github/repos', { installation_id, repo_id }),
  logout: () => call('POST', '/auth/logout'),
  reset: () => call('POST', '/api/workspace/reset'),
};

// ---- shape helpers (tolerant of summary vs full objects) ----
export function latestVersion(r) {
  if (!r) return null;
  if (r.latest_version) return r.latest_version;
  if (r.latest) return r.latest;
  if (Array.isArray(r.versions) && r.versions.length) return r.versions[r.versions.length - 1];
  return null;
}

// Derived lifecycle state for a request (falls back to server `status` when fields are missing).
export function requestState(r) {
  const l = latestVersion(r);
  const links = Array.isArray(r.links) ? r.links.length : (r.links_count || 0);
  if (l && r.approved_version != null && r.approved_version === l.n) return links ? 'linked' : 'approved';
  if (l && (r.approved_version == null || r.approved_version !== l.n)) return r.mode === 'retrospective' && l.criteria && !l.criteria.length ? 'needs_criteria' : 'awaiting_approval';
  return r.status || 'awaiting_approval';
}

export const STATE_LABEL = {
  awaiting_approval: 'Awaiting approval',
  needs_criteria: 'Needs criteria',
  approved: 'Approved · no PR',
  linked: 'PR linked',
};
