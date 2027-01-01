// Quarterback Cadence — quarantined repository content (KAN-149, senior rulings 11459 a, b and d). Pure functions, no
// I/O, no domain.js import: the Worker (github.js, domain.js, index.js) and the local mock API
// (test-ui/mock-server.cjs loads it with import()) restrict exactly the same content.
//
// A repository GitHub confirms is no longer public is quarantined (github.js quarantineRepo, 11440 Q2). Its content
// stays stored, held for a deletion review, and is unavailable everywhere:
//   (b) request detail, request/review lists, links, activity (events, overview), search (built from the lists),
//       Insights, policies, exports and every review route. A request that belongs to the repository (repo_id) or
//       was imported from one of its PRs is unavailable as a whole; a request with links to other repositories keeps
//       those links, and the restricted ones are left out with no title, summary, path or count.
//   (a) the quarantined record is never reactivated. A reconnect is explicit, needs confirmed public status from
//       GitHub and a completed disposition of every purge queued for the repository, and makes a fresh record (new
//       id, next generation). Content captured by a purge entry stays unavailable after a reconnect.
//   (d) the purge itself is never executed here; purgeScope() only says what an approved executor would remove,
//       limited to what the entry captured, so an old purge cannot reach a later generation's data.

import { QUARANTINED, PURGE_DONE } from './private-policy.js';

// KAN-146 11622 copy: also shown for revoked, removed and identity-replaced records, so it names no single cause.
export const UNAVAILABLE_MESSAGE = 'Repository unavailable or identity changed. This content is held and cannot be shown.';
export const RECONNECT_EXPLICIT_MESSAGE = 'This repository is quarantined. Reconnecting starts a new connection and never restores the quarantined content: send reconnect: true to confirm.';
export const RECONNECT_PENDING_MESSAGE = 'This repository is quarantined and its stored content is still held for a deletion review. It can be reconnected once that review is complete.';

// Senior 11469: a repository's identity is GitHub's immutable id, a positive safe integer. A GitHub answer without
// one, or with another one than the record stores, is never used for a visibility decision, persistence, quarantine
// or a queued purge.
export const validRepoId = v => Number.isSafeInteger(v) && v > 0;
export const NO_ID_MESSAGE = name => `GitHub did not return a valid repository id for ${name}, so Cadence cannot tell it is the repository you added. Try again later.`;
export const UNBOUND_MESSAGE = name => `${name} was added before Cadence recorded which GitHub repository it is. Add it again from Repositories to confirm it.`;
export const OTHER_REPO_MESSAGE = name => `${name} now names a different GitHub repository than the one you added. Remove it and add it again.`;
export const RECONNECT_OTHER_MESSAGE = name => `${name} now names a different GitHub repository than the quarantined one, so it cannot be reconnected as the same repository.`;

const lc = s => (typeof s === 'string' ? s.toLowerCase() : '');
const statusOf = r => r.status || 'active';

// Senior 11475: an older record (added by name before github_repo_id was recorded) is never given today's id on its
// name alone. Adding the name again makes a FRESH record for the confirmed public id and marks the older record
// SUPERSEDED: kept (nothing deleted), never bound, never matched by name again, and blocked at every boundary. Every
// link that belonged to it (request repo_id) or to its name before the re-add is pinned to it (link.repo_ref), so its
// reviews, exports and queued work never resolve by name to the fresh record. History is restored only from
// independent, trustworthy identity evidence (not built).
export const SUPERSEDED = 'superseded';
export const SUPERSEDED_REASON = 'Added before Cadence recorded which GitHub repository it is. It was added again as a new connection; its earlier history is unavailable.';
export const LEGACY_HISTORY_MESSAGE = name => `${name}: this history is from before Cadence recorded which GitHub repository it is, so it is unavailable. Nothing was deleted. New work on ${name} uses the new connection.`;
export const LEGACY_READD_NOTICE = name => `${name} was added again as a new connection. New reviews work; earlier history for ${name} is unavailable because Cadence cannot confirm it belongs to this repository. Nothing was deleted.`;
// KAN-146 11607 ruling 2: links are bound to the numeric GitHub id of their PR's base repository.
export const LINK_UNBOUND_MESSAGE = 'This pull request was linked before Cadence recorded which GitHub repository it belongs to. Link it again to review it; its earlier results stay unavailable.';
export const LINK_OTHER_MESSAGE = 'This pull request was linked from a different GitHub repository than the one that has this name now, so its content is unavailable. Link the pull request again to review it.';
// The GitHub repository id a link is bound to. New links carry it (github_repo_id, the PR's base repository id when
// linked). An older link with none may use an independently recorded identity: the request's own repository record,
// when that record has a valid id, carries the link's name, is not superseded, and existed before the link was made
// (a link filed under a record was checked against that record when made). Never today's answer for the name alone.
// Returns a positive integer, or null (unbound: withheld, link again).
export function linkIdentity(state, q, l) {
  if (!l || !l.pr) return null;
  if (validRepoId(l.github_repo_id)) return l.github_repo_id;
  const rec = q && q.repo_id ? ((state && state.repos) || []).find(r => r.id === q.repo_id) : null;
  if (!rec || !(rec.source === 'github-app' || rec.source === 'github-public') || !validRepoId(rec.github_repo_id) || statusOf(rec) === SUPERSEDED) return null;
  if (lc(rec.full_name) !== lc(`${l.pr.owner}/${l.pr.repo}`)) return null;
  // 11613: both timestamps must be valid persisted ISO values and the record strictly older than the link. Missing,
  // malformed, equal or reversed dates withhold (null), never fall through to the record's id.
  const made = isoTime(l.linked_at), added = isoTime(rec.added_at);
  if (made === null || added === null || !(added < made)) return null;
  return rec.github_repo_id;
}
const ISO_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
// 11617: Date.parse normalizes impossible dates (2026-02-30 -> 03-02), so the instant must round-trip to the same canonical string.
const isoTime = v => {
  if (typeof v !== 'string' || !ISO_TS.test(v)) return null;
  const ms = Date.parse(v);
  if (!Number.isFinite(ms)) return null;
  const canonical = v.slice(0, 19) + '.' + v.slice(20, -1).padEnd(3, '0') + 'Z';
  return new Date(ms).toISOString() === canonical ? ms : null;
};
export const isLegacyUnbound = r => !!r && r.source === 'github-public' && !validRepoId(r.github_repo_id) && statusOf(r) !== 'quarantined';
const linkName = l => (l && l.pr && l.pr.owner && l.pr.repo ? lc(`${l.pr.owner}/${l.pr.repo}`) : '');
export function supersedeLegacy(state, old, at) {
  const name = lc(old.full_name);
  for (const q of state.requests || []) {
    for (const l of q.links || []) {
      if (l.source === 'fixture' || l.fixture || l.repo_ref) continue;
      if (q.repo_id === old.id || linkName(l) === name) l.repo_ref = old.id;
    }
  }
  old.status = SUPERSEDED; old.status_reason = SUPERSEDED_REASON; old.status_at = at;
}
const linkFull = l => (l && l.source !== 'fixture' && l.pr && l.pr.owner && l.pr.repo ? lc(`${l.pr.owner}/${l.pr.repo}`) : null);
const prUrlFull = s => {
  const m = typeof s === 'string' && s.trim().match(/^https:\/\/github\.com\/([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9._-]{1,100})\/pull\/\d+/);
  return m ? lc(`${m[1]}/${m[2]}`) : null;
};
const purgesOf = state => (state.github && Array.isArray(state.github.purge_queue) ? state.github.purge_queue : []);

const NONE = Object.freeze({ any: false, names: new Set(), repoIds: new Set(), links: new Set(), reviews: new Set(), requests: new Set(), jobs: new Set(), urls: new Set() });

// What is unavailable in this workspace now.
//   names     repository names (lower case) held by a quarantined record with no active later generation
//   repoIds   quarantined record ids
//   links / reviews / jobs   ids captured by a purge entry, plus links (and their reviews) to a held name
//   requests  requests unavailable as a whole (repo_id is a quarantined record, or imported from a restricted link)
//   urls      PR URLs (lower case) of restricted links, to keep them out of activity
// KAN-146 11598/11607: `withheld` (optional, per request, never stored) adds content whose current public visibility
// or identity could not be confirmed for this request: { repoIds: Set of record ids, names: Set of lower-case names,
// links: Set of link ids (a link bound to another repository id, an unbound legacy link, or a link whose bound
// repository could not be checked) }. It is left out exactly like a quarantined repository's, for this response only;
// nothing is changed.
const HELD_STATUSES = new Set([QUARANTINED, 'revoked', 'removed', 'suspended']);
export function restrictedSets(state, withheld = null) {
  const repos = (state && state.repos) || [];
  // KAN-146 11620 S9(b): a revoked, removed or suspended App record withholds its history like a quarantined one.
  const quarantined = repos.filter(r => HELD_STATUSES.has(statusOf(r)));
  const purges = purgesOf(state || {});
  const exIds = withheld && withheld.repoIds && withheld.repoIds.size ? withheld.repoIds : null;
  const exNames = withheld && withheld.names && withheld.names.size ? withheld.names : null;
  const exLinks = withheld && withheld.links && withheld.links.size ? withheld.links : null;
  if (!quarantined.length && !purges.length && !exIds && !exNames && !exLinks) return NONE;
  const live = new Set(repos.filter(r => !HELD_STATUSES.has(statusOf(r)) && statusOf(r) !== SUPERSEDED).map(r => lc(r.full_name)));
  const names = new Set(quarantined.map(r => lc(r.full_name)).filter(n => !live.has(n)));
  const repoIds = new Set(quarantined.map(r => r.id));
  if (exNames) for (const n of exNames) names.add(lc(n));
  if (exIds) for (const id of exIds) repoIds.add(id);
  const links = new Set(), reviews = new Set(), requests = new Set(), jobs = new Set(), urls = new Set();
  for (const p of purges) {
    for (const x of p.link_refs || []) links.add(x.link_id);
    for (const id of p.review_ids || []) reviews.add(id);
    for (const id of p.job_ids || []) jobs.add(id);
  }
  if (exLinks) for (const id of exLinks) links.add(id);
  const reqs = state.requests || [];
  for (const q of reqs) for (const l of q.links || []) if (names.has(linkFull(l))) links.add(l.id);
  for (const q of reqs) {
    if ((q.repo_id && repoIds.has(q.repo_id)) || (q.imported && links.has(q.imported.link_id))) requests.add(q.id);
    for (const l of q.links || []) {
      if (requests.has(q.id)) links.add(l.id);
      if (links.has(l.id) && l.pr && typeof l.pr.url === 'string') urls.add(lc(l.pr.url));
    }
  }
  for (const r of state.reviews || []) if (links.has(r.link_id) || requests.has(r.request_id)) reviews.add(r.id);
  for (const j of state.jobs || []) {
    const pk = typeof j.pr_key === 'string' ? j.pr_key.split('#')[0] : null;
    if (repoIds.has(j.repo_id) || requests.has(j.request_id) || (pk && names.has(lc(pk)))) jobs.add(j.id);
  }
  return { any: true, names, repoIds, links, reviews, requests, jobs, urls };
}

export function eventVisible(set, e) {
  if (!set.any || !e) return true;
  if (set.reviews.has(e.ref) || set.requests.has(e.ref) || set.links.has(e.ref) || set.jobs.has(e.ref) || set.urls.has(lc(e.ref))) return false;
  const d = lc(e.detail);
  if (!d) return true;
  for (const u of set.urls) if (d.includes(u)) return false;
  for (const n of set.names) if (d.includes(`github.com/${n}/`)) return false;
  return true;
}

const withoutLinks = (set, q) => (q.links || []).some(l => set.links.has(l.id)) ? { ...q, links: q.links.filter(l => !set.links.has(l.id)) } : q;

// The state the read routes answer from: restricted requests, reviews, links, jobs and events left out, and held
// repository records left out (Insights and policies never name them). The stored state is not changed.
export function visibleState(state, set = restrictedSets(state)) {
  if (!set.any) return state;
  return {
    ...state,
    repos: (state.repos || []).filter(r => !(statusOf(r) === QUARANTINED && set.names.has(lc(r.full_name))) && !set.repoIds.has(r.id)),
    requests: (state.requests || []).filter(q => !set.requests.has(q.id)).map(q => withoutLinks(set, q)),
    reviews: (state.reviews || []).filter(r => !set.reviews.has(r.id)),
    jobs: (state.jobs || []).filter(j => !set.jobs.has(j.id)),
    events: (state.events || []).filter(e => eventVisible(set, e)),
  };
}

// A write route's response can carry the whole request (links, approve, versions, retro-link): leave restricted
// links out of it, as the read routes do.
export function redactResponse(set, json) {
  if (!set.any || !json || typeof json !== 'object') return json;
  return json.request && typeof json.request === 'object' && Array.isArray(json.request.links) ? { ...json, request: withoutLinks(set, json.request) } : json;
}

// True when a route touches restricted content (any method). Deleting a review stays allowed: it removes data.
export function restrictedTarget(state, method, path, body, set = restrictedSets(state)) {
  if (!set.any) return false;
  const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  if (method === 'POST' && isObj(body) && (/^\/api\/requests\/[^/]+\/links$/.test(path) || path === '/api/imports')) {
    const full = prUrlFull(body.pr_url);
    if (full && set.names.has(full)) return true;
  }
  if (method === 'POST' && path === '/api/reviews' && isObj(body)) return set.requests.has(body.request_id) || set.links.has(body.link_id);
  let m = path.match(/^\/api\/requests\/([^/]+)(?:\/(.*))?$/);
  if (m && m[1] !== 'draft') {
    if (set.requests.has(safeDecode(m[1]))) return true;
    const l = (m[2] || '').match(/^links\/([^/]+)/);
    if (l && set.links.has(safeDecode(l[1]))) return true;
    return false;
  }
  m = path.match(/^\/api\/reviews\/([^/]+)(\/.*)?$/);
  if (m && !(method === 'DELETE' && !m[2])) return set.reviews.has(safeDecode(m[1]));
  return false;
}
function safeDecode(s) { try { return decodeURIComponent(s); } catch { return s; } }

// Ruling a: may this repository be connected again? held = the quarantined records with its name or GitHub id.
// { ok: true } | { ok: false, why: 'explicit' | 'pending', message }
export function reconnectDecision(state, held, { explicit }) {
  if (!held.length) return { ok: true };
  if (explicit !== true) return { ok: false, why: 'explicit', message: RECONNECT_EXPLICIT_MESSAGE };
  const ids = new Set(held.map(r => r.id));
  const mine = purgesOf(state).filter(p => ids.has(p.repo_id));
  if (!mine.length || mine.some(p => p.status !== PURGE_DONE)) return { ok: false, why: 'pending', message: RECONNECT_PENDING_MESSAGE };
  return { ok: true };
}
// The fresh connection's lineage: generation follows the held record of the same GitHub repository (immutable id).
export function nextGeneration(held, githubId) {
  const same = held.filter(r => Number.isSafeInteger(githubId) && r.github_repo_id === githubId);
  if (!same.length) return { generation: 1, previous_repo_id: null };
  const prev = same.reduce((a, b) => ((b.generation || 1) > (a.generation || 1) ? b : a));
  return { generation: (prev.generation || 1) + 1, previous_repo_id: prev.id };
}
// KAN-146 11628: quarantine is terminal. A record counts as quarantine-held while its status is quarantined, and also
// when an older build overwrote that status (revoked/removed/suspended) after its disposition was queued: the queued
// purge entry still names it. Such a record is never reactivated; reconnects follow reconnectDecision.
export const quarantineHeld = (state, r) => !!r && (statusOf(r) === QUARANTINED
  || (statusOf(r) !== 'active' && statusOf(r) !== SUPERSEDED && purgesOf(state || {}).some(p => p.repo_id === r.id)));
export const heldRecords = (state, { fullName, githubId = null }) => (state.repos || []).filter(r => quarantineHeld(state, r)
  && (lc(r.full_name) === lc(fullName) || (Number.isSafeInteger(githubId) && r.github_repo_id === githubId)));

// Ruling d: what an approved executor would remove for one purge entry, limited to what the entry captured. Inbox
// entries go only while they still belong to the quarantined record (a later generation's entry for the same PR has
// another repo_id), and rollback copies only up to the time the purge was queued. Nothing here deletes anything.
export function purgeScope(state, entry, storageKeys = []) {
  const inbox = (state.github && state.github.inbox) || {};
  const at = Date.parse(entry.queued_at);
  return {
    review_ids: [...(entry.review_ids || [])],
    job_ids: [...(entry.job_ids || [])],
    inbox_keys: (entry.inbox_keys || []).filter(k => inbox[k] && inbox[k].repo_id === entry.repo_id),
    link_refs: (entry.link_refs || []).map(x => ({ ...x })),
    rollback_until: Number.isFinite(at) ? at : null,
    keys: storageKeys,
  };
}
