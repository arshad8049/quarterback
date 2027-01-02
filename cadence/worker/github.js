// Quarterback Cadence — GitHub App connection (KAN-135) and PR inbox (KAN-138).
// Runs inside the workspace Durable Object (installations, repo membership, inbox, webhook apply),
// inside the "index" Durable Object (installation_id -> workspace names, delivery dedupe), and in the
// Worker (webhook signature check + fan-out). Pure state functions (applyWebhook, inboxView,
// refreshInbox, cancelJobs) take the workspace state and deps like domain.js does.
// Tokens: user tokens live in DO storage key "gh_auth" (never in `state`, never in a response);
// installation tokens live in memory only.

import { betaNoAi } from './ai/config.js';
import { isPrivate, isPublic, privateRefused, visibilityOf, normalizeVisibility, confirmedNotPublic, purgeEntry, QUARANTINED, QUARANTINE_REASON } from './private-policy.js'; // KAN-149: the single privacy gate (not enabled)
import { restrictedSets, restrictedTarget, UNAVAILABLE_MESSAGE, reconnectDecision, nextGeneration, heldRecords, quarantineHeld, NO_ID_MESSAGE, UNBOUND_MESSAGE, OTHER_REPO_MESSAGE, SUPERSEDED, isLegacyUnbound, supersedeLegacy, LEGACY_HISTORY_MESSAGE, LEGACY_READD_NOTICE, linkIdentity, LINK_UNBOUND_MESSAGE, LINK_OTHER_MESSAGE } from './quarantine.js'; // KAN-149 11459, 11469, 11475
import { safeName } from './log.js';
import { authStatus, authEnabled, appJwt, exchangeToken, verifyWebhookSignature, accessPolicy, accessCopy } from './auth.js';
import { errorBody, sha256Hex, parsePrUrl, route } from './domain.js';
import { markHeadMoved } from './rereview.js';
import { enqueueAutoRereview, dueAutoJobs, settleAutoJob, cancelAutoJob, AUTO_ACTOR } from './autoreview.js'; // KAN-152
import { guestGate, signInRequiredError, DEMO_LABEL, PROD_GUEST_LABEL, GUEST_TTL_HOURS } from './guest.js';
import { publishRoute, PublishError, writeEnabled } from './publish.js';
import { commentsRoute } from './comments.js';

const API = 'https://api.github.com';
export const MEMBERSHIP_CACHE_MS = 5 * 60 * 1000;
export const REFRESH_INTERVAL_MS = 60 * 1000;
// KAN-146 11598/11607 (Q1): read-path visibility. Senior 11607 ruling 3: a positive "still public, same GitHub id"
// verdict is never reused across requests (VIS_TTL_MS = 0); inside one request each source is looked up once. At
// most VIS_CAP sources are looked up per request; sources past the cap are withheld for that request (never served
// unverified) and the response says it is partial. The cap is not a permanent first-ten cutoff: sources are checked
// least recently checked first (dobj.visLast, memory only), so repeated loads reach every source, and a detail route
// checks only its own request's sources.
export const VIS_TTL_MS = 0;
export const VIS_CAP = 10;
// KAN-146 11622 latency follow-up: at most this many of a request's visibility lookups are in flight at once.
export const VIS_CONCURRENCY = 4;
export const VIS_UNVERIFIED_MESSAGE = "Cadence can't confirm right now that this repository is still public, so its content is withheld. Try again shortly.";
// 11607 ruling 4: generic, names nothing and counts nothing.
export const PARTIAL_MESSAGE = "Some results can't be shown right now because Cadence couldn't confirm with GitHub that their repositories are still public. This list may be incomplete. Try again shortly.";
// 11607 ruling 1: GitHub now answers with a different repository under the stored name.
export const IDENTITY_REPLACED_REASON = 'GitHub reports a different repository under this name';
const DELIVERIES_CAP = 500;
const INDEX_DELIVERIES_CAP = 5000;
const EVENTS_CAP = 200;
const SHA40 = /^[0-9a-f]{40}$/;
const GH_HEADERS = { 'User-Agent': 'quarterback-cadence', 'X-GitHub-Api-Version': '2022-11-28' };
export const PRIVATE_REPO_MESSAGE = 'Private repositories are not supported yet: Cadence connects public repositories only.';
export const INSTALL_HINT_MESSAGE = 'Install Quarterback Cadence on this repository to connect it';
const FULL_NAME_RE = /^([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9._-]{1,100})$/;
const FIXTURE_ENTRY = {
  full_name: 'fixture/invoice-js', number: 1, url: 'fixture:invoice-js#1', title: 'Add shipping to invoice totals (fixture)',
  head_sha: '8c27db94e1f0a3b5c6d7e8f90a1b2c3d4e5f6a7b', base_sha: 'b0278a8d2c4e6f8a0b1c3d5e7f9a2b4c6d8e0f13', author_login: 'fixture-author',
};

class GhError extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code; } }
const fail = (status, code, message) => { throw new GhError(status, code, message); };
const short = s => String(s || '').slice(0, 7);
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const posInt = v => Number.isSafeInteger(v) && v > 0;

export async function publicWorkspaceId(name) { return 'ws_' + (await sha256Hex(name)).slice(0, 16); }

// ---------- state ----------
export function ghState(state) {
  state.github ||= {};
  const g = state.github;
  g.user ??= null; g.installations ||= []; g.inbox ||= {}; g.refreshed_at ||= {}; g.deliveries ||= []; g.registered ||= null;
  state.jobs ||= [];
  return g;
}
function event(state, deps, type, ref, detail) {
  state.events ||= [];
  state.events.unshift({ at: deps.now(), type, ref, detail: String(detail ?? '').slice(0, 300) });
  if (state.events.length > EVENTS_CAP) state.events.length = EVENTS_CAP;
}
const repoStatus = r => r.status || 'active';
const prKey = (full, n) => `${full}#${n}`.toLowerCase();
const linkKey = l => prKey(`${l.pr.owner}/${l.pr.repo}`, l.pr.number);

// Queued work (state.jobs). Producers: throttled inbox refreshes (kind "inbox-refresh"); other modules may add kinds.
export function cancelJobs(state, deps, pred, reason) {
  let n = 0;
  for (const j of state.jobs || []) {
    if ((j.status === 'queued' || j.status === 'running') && pred(j)) { j.status = 'cancelled'; j.cancelled_reason = reason; j.finished_at = deps.now(); n++; }
  }
  return n;
}

function setRepoStatus(state, deps, repo, status, reason) {
  if (repoStatus(repo) === status) return false;
  // KAN-146 11628: quarantined and superseded are terminal; uninstall, removal, suspend and unsuspend never overwrite them.
  if (repoStatus(repo) === SUPERSEDED || quarantineHeld(state, repo)) return false;
  repo.status = status; repo.status_reason = status === 'active' ? null : reason; repo.status_at = deps.now();
  const g = ghState(state);
  if (status !== 'active') {
    for (const [k, e] of Object.entries(g.inbox)) if (e.repo_id === repo.id) delete g.inbox[k];
    const n = cancelJobs(state, deps, j => j.repo_id === repo.id, `Cancelled: ${reason}.`);
    event(state, deps, 'repo.' + status, repo.id, `${repo.full_name}: ${reason}${n ? ` (${n} queued job${n === 1 ? '' : 's'} cancelled)` : ''}`);
  } else event(state, deps, 'repo.active', repo.id, `${repo.full_name}: access restored`);
  return true;
}

// KAN-149 11440 Q2: GitHub confirmed that a connected repository is no longer public. Quarantine it at once: the
// status leaves 'active', so new ingestion (webhooks, inbox refresh), scheduled work and every protected route stop
// (quarantineGate covers reads, exports and the model route for repos added by name too); its queued jobs are
// cancelled; its inbox entries are hidden (inboxView shows active repos only) but not deleted. An auditable purge of
// its stored content and derived copies is queued, never executed here (no live deletion is approved).
function quarantineRepo(state, deps, repo, source, githubId = null, reason = QUARANTINE_REASON) {
  if (repoStatus(repo) === QUARANTINED) return false;
  const g = ghState(state);
  if (!posInt(repo.github_repo_id) && posInt(githubId)) repo.github_repo_id = githubId; // 11459 a: immutable identity for the reconnect
  const full = repo.full_name.toLowerCase();
  const link_refs = [];
  // KAN-146 11607: a link bound to another repository id under the same name is not this binding's content
  for (const q of state.requests || []) for (const l of q.links || []) if (l.source !== 'fixture' && l.pr && `${l.pr.owner}/${l.pr.repo}`.toLowerCase() === full && !(posInt(l.github_repo_id) && posInt(repo.github_repo_id) && l.github_repo_id !== repo.github_repo_id)) link_refs.push({ request_id: q.id, link_id: l.id });
  const linkIds = new Set(link_refs.map(x => x.link_id));
  const review_ids = (state.reviews || []).filter(r => linkIds.has(r.link_id)).map(r => r.id);
  const job_ids = (state.jobs || []).filter(j => j.repo_id === repo.id).map(j => j.id);
  const inbox_keys = Object.entries(g.inbox).filter(([, e]) => e.repo_id === repo.id).map(([k]) => k);
  repo.status = QUARANTINED; repo.status_reason = reason; repo.status_at = deps.now();
  const n = cancelJobs(state, deps, j => j.repo_id === repo.id, reason === QUARANTINE_REASON ? 'Cancelled: the repository is quarantined because GitHub reports it is no longer public.' : `Cancelled: the repository is quarantined because ${reason}.`);
  const entry = purgeEntry({ id: 'purge_' + deps.randomId(), repo, at: deps.now(), source, review_ids, job_ids, inbox_keys, link_refs, trigger: reason === QUARANTINE_REASON ? 'visibility_lost' : 'identity_replaced' });
  (g.purge_queue ||= []).push(entry);
  event(state, deps, 'repo.quarantined', repo.id, `${repo.full_name}: ${reason}. Reads, exports, model use, scheduled work and ingestion stopped${n ? ` (${n} queued job${n === 1 ? '' : 's'} cancelled)` : ''}.`);
  event(state, deps, 'purge.queued', entry.id, `Deletion queued for review, not executed: ${review_ids.length} review${review_ids.length === 1 ? '' : 's'} with diffs, ${job_ids.length} job${job_ids.length === 1 ? '' : 's'}, ${inbox_keys.length} inbox entr${inbox_keys.length === 1 ? 'y' : 'ies'}, legacy and rollback copies.`);
  return true;
}
const quarantinedMessage = r => `${r.full_name} is quarantined: ${r.status_reason || QUARANTINE_REASON}. Its stored content is held for deletion review.`;
// 11459 a: an inbox entry belongs to one connection generation (repo record). A later generation's delivery or
// refresh for the same PR replaces an older record's entry instead of merging into it.
const mergeEntry = (prev, e) => ({ ...(prev && prev.repo_id === e.repo_id ? prev : {}), ...e });

// Fields that make two deliveries of the same PR disagree (KAN-138 11326).
const INBOX_MATERIAL = ['state', 'head_sha', 'base_sha', 'draft', 'title'];
function entryFrom(repo, p, source, at) {
  const head = p?.head?.sha ?? p?.head_sha, base = p?.base?.sha ?? p?.base_sha;
  if (!posInt(p?.number) || !SHA40.test(head || '') || !SHA40.test(base || '')) return null;
  const login = p?.user?.login ?? p?.author_login;
  return {
    key: prKey(repo.full_name, p.number), repo_id: repo.id, full_name: repo.full_name, number: p.number,
    url: `https://github.com/${repo.full_name}/pull/${p.number}`, title: String(p.title ?? `PR #${p.number}`).slice(0, 300),
    state: p.merged || p.merged_at ? 'merged' : p.state === 'closed' ? 'closed' : 'open', draft: !!p.draft,
    head_sha: head, base_sha: base, author_login: typeof login === 'string' ? login.slice(0, 100) : null,
    updated_at: typeof p.updated_at === 'string' ? p.updated_at.slice(0, 40) : at, seen_at: at, source, fixture: false,
    refresh_needed: false, refresh_needed_at: null, // KAN-138 11326: an applied delivery or a refresh is authoritative
  };
}

// ---------- webhook (pure apply on one workspace) ----------
// msg = slimWebhook(...) output. Idempotent on msg.delivery.
// Returns an explicit acknowledgement (senior 11199): ack "applied" (state changed; the caller must persist
// before answering), "noop" (intentional: nothing to write, e.g. a repo this workspace has not connected) or
// "duplicate" (this delivery was already applied here). Anything else is not an ack and fails the delivery.
const noop = reason => ({ ack: 'noop', reason, applied: false, ignored: true });
export function applyWebhook(state, deps, msg) {
  const g = ghState(state);
  if (!msg || typeof msg.delivery !== 'string') return { ack: null, applied: false };
  if (g.deliveries.includes(msg.delivery)) return { ack: 'duplicate', applied: false, duplicate: true };
  const inst = msg.installation_id;
  const appRepos = () => state.repos.filter(r => r.source === 'github-app' && r.installation_id === inst);
  let pr = null;
  if (msg.event === 'pull_request') {
    // Decide no-ops before recording the delivery, so a no-op writes nothing (a redelivery is a no-op again).
    const repo = state.repos.find(r => r.source === 'github-app' && r.installation_id === inst && r.github_repo_id === msg.repository?.id && repoStatus(r) === 'active');
    if (!repo) return noop('repo_not_connected');
    // 11440: skip (nothing written) unless the delivery itself says explicitly that the repository is public. GitHub's
    // webhook repository objects carry private and visibility; an incomplete payload is skipped, and the next inbox
    // refresh reads the PR list with explicit evidence.
    const vis = visibilityOf(msg.repository);
    if (vis === 'unconfirmed') return noop('visibility_unconfirmed');
    if (vis !== 'public') {
      // 11440 Q2: a confirmed loss of public visibility quarantines the repo; the payload itself is not ingested.
      g.deliveries.push(msg.delivery);
      if (g.deliveries.length > DELIVERIES_CAP) g.deliveries.splice(0, g.deliveries.length - DELIVERIES_CAP);
      quarantineRepo(state, deps, repo, 'webhook');
      return { ack: 'applied', applied: true, invalidate: true, quarantined: true };
    }
    pr = entryFrom(repo, msg.pull_request, 'webhook', deps.now());
    if (!pr) return noop('unusable_pull_request');
    // KAN-138 older deliveries: GitHub does not guarantee order and retries can arrive late. An event older than
    // the stored entry (by pull_request.updated_at) must not roll the head back, reopen a closed PR or re-stale
    // reviews. It is acknowledged as a no-op so GitHub stops redelivering it.
    // Senior 11326: equal or unusable timestamps never guess an order. If the delivery agrees with the stored entry
    // it is a same-state duplicate (no-op, nothing written). If it disagrees, the entry keeps its state, head and
    // staleness and is marked refresh_needed (the next inbox refresh reconciles against the PR GitHub lists); no
    // event, no stale marking, and nothing downstream (e.g. an automatic re-review) is queued. Only a strictly newer
    // delivery or a refresh applies, and either clears the mark.
    const prev = g.inbox[pr.key];
    if (prev) {
      const tNew = Date.parse(msg.pull_request?.updated_at), tOld = Date.parse(prev.updated_at);
      const ordered = Number.isFinite(tNew) && Number.isFinite(tOld);
      if (ordered && tNew < tOld) return noop('older_delivery');
      if (!ordered || tNew === tOld) {
        if (INBOX_MATERIAL.every(f => prev[f] === pr[f])) return noop('same_state_delivery');
        const r = noop('conflicting_delivery');
        if (prev.refresh_needed !== true) { prev.refresh_needed = true; prev.refresh_needed_at = deps.now(); r.persist = true; }
        r.refresh_needed = true;
        return r;
      }
    }
  } else if (msg.event !== 'installation' && msg.event !== 'installation_repositories') return noop('irrelevant_event');
  g.deliveries.push(msg.delivery);
  if (g.deliveries.length > DELIVERIES_CAP) g.deliveries.splice(0, g.deliveries.length - DELIVERIES_CAP);
  let invalidate = false;
  if (msg.event === 'installation') {
    invalidate = true;
    if (msg.action === 'deleted') {
      for (const r of appRepos()) setRepoStatus(state, deps, r, 'revoked', 'GitHub App uninstalled');
      g.installations = g.installations.filter(i => i.id !== inst);
    } else if (msg.action === 'suspend') {
      for (const r of appRepos()) if (repoStatus(r) === 'active') setRepoStatus(state, deps, r, 'suspended', 'GitHub App installation suspended');
    } else if (msg.action === 'unsuspend') {
      for (const r of appRepos()) if (repoStatus(r) === 'suspended') setRepoStatus(state, deps, r, 'active', '');
    }
  } else if (msg.event === 'installation_repositories') {
    invalidate = true;
    if (msg.action === 'removed') {
      for (const gone of msg.repositories_removed || []) {
        // 11628: every binding of this id (setRepoStatus skips held historical records), so the current one is reached
        for (const r of appRepos().filter(x => x.github_repo_id === gone.id)) setRepoStatus(state, deps, r, 'removed', 'Removed from the GitHub App installation');
      }
    }
  } else if (msg.event === 'pull_request') {
    const e = pr;
    g.inbox[e.key] = mergeEntry(g.inbox[e.key], e);
    if (msg.action === 'synchronize') {
      const links = new Map();
      for (const q of state.requests) for (const l of q.links) if (linkKey(l) === e.key && l.pr.head_sha !== e.head_sha) links.set(l.id, l);
      for (const r of markHeadMoved(state.reviews, rv => links.has(rv.link_id), e.head_sha)) event(state, deps, 'review.stale', r.id, r.stale_reason);
    }
    enqueueAutoRereview(state, deps, e, msg.action); // KAN-152: queued here, run by the workspace DO alarm
    event(state, deps, 'inbox.' + msg.action, e.key, `${e.full_name}#${e.number} ${msg.action} @ ${short(e.head_sha)}`);
  }
  return { ack: 'applied', applied: true, invalidate };
}

// Keeps only the fields Cadence uses; null for events it ignores.
export function slimWebhook(eventName, p, delivery) {
  if (!isObj(p)) return null;
  const installation_id = posInt(p.installation?.id) ? p.installation.id : null;
  const base = { delivery, event: eventName, action: typeof p.action === 'string' ? p.action.slice(0, 40) : null, installation_id };
  if (eventName === 'installation') return base;
  if (eventName === 'installation_repositories') {
    const ids = a => (Array.isArray(a) ? a.filter(isObj).slice(0, 1000).map(r => ({ id: r.id, full_name: String(r.full_name || '').slice(0, 200) })) : []);
    return { ...base, repositories_removed: ids(p.repositories_removed), repositories_added: ids(p.repositories_added) };
  }
  if (eventName === 'pull_request') {
    const pr = p.pull_request;
    if (!isObj(pr) || !isObj(p.repository)) return null;
    return {
      ...base,
      repository: { id: p.repository.id, full_name: String(p.repository.full_name || '').slice(0, 200), ...normalizeVisibility(p.repository) },
      pull_request: {
        number: pr.number, title: typeof pr.title === 'string' ? pr.title.slice(0, 300) : null, state: pr.state, merged: !!pr.merged,
        merged_at: pr.merged_at || null, draft: !!pr.draft, updated_at: pr.updated_at || null,
        head: { sha: pr.head?.sha }, base: { sha: pr.base?.sha }, user: { login: pr.user?.login },
      },
      before: typeof p.before === 'string' ? p.before.slice(0, 40) : null, after: typeof p.after === 'string' ? p.after.slice(0, 40) : null,
    };
  }
  return null;
}

// ---------- inbox (pure) ----------
function inboxRepos(state, fixtures) {
  return state.repos.filter(r => repoStatus(r) === 'active' && (r.source === 'github-app' || r.source === 'github-public' || (r.source === 'fixture' && fixtures && r.full_name === FIXTURE_ENTRY.full_name)));
}
export function inboxView(state, { all = false, fixtures = false, github = {}, withheld = null } = {}) {
  const g = ghState(state);
  const live = new Set(inboxRepos(state, fixtures).map(r => r.id));
  const held = restrictedSets(state, withheld); // 11459 b: restricted requests and links are never listed against an entry
  // KAN-146 11598: entries of a repository withheld for this request (visibility or identity unconfirmed) are left out
  const shown = e => live.has(e.repo_id) && !held.repoIds.has(e.repo_id) && !held.names.has(String(e.full_name || '').toLowerCase());
  const entries = Object.values(g.inbox)
    .filter(e => shown(e) && (all || e.state === 'open'))
    .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))
    .map(e => {
      const linked = [];
      for (const q of state.requests) for (const l of q.links) {
        if (held.requests.has(q.id) || held.links.has(l.id)) continue;
        const k = l.source === 'fixture' ? prKey(`fixture/${l.pr.repo}`, l.pr.number) : linkKey(l);
        if (k === e.key) linked.push({ request_id: q.id, request_title: q.title, mode: q.mode, link_id: l.id, version: l.version, head_sha: l.pr.head_sha, current: l.pr.head_sha === e.head_sha });
      }
      return { ...e, linked };
    });
  const repos = state.repos.map(r => ({
    id: r.id, full_name: r.full_name, source: r.source, status: repoStatus(r), status_reason: r.status_reason ?? null, fixture: !!r.fixture,
    in_inbox: live.has(r.id), last_refreshed_at: g.refreshed_at[r.id] || null,
  }));
  const jobs = (state.jobs || []).filter(j => j.status === 'queued').map(j => ({ id: j.id, kind: j.kind, repo_id: j.repo_id, run_after: j.run_after }));
  return { github, entries, repos, jobs };
}

async function listPulls(deps, repo) {
  const url = `${API}/repos/${repo.full_name}/pulls?state=open&per_page=50&sort=updated&direction=desc`;
  let r;
  try { r = await deps.fetchGitHub(url, 'application/vnd.github+json'); }
  catch (e) { if (e instanceof GhError) throw e; fail(502, 'github_unreachable', 'Could not reach api.github.com.'); }
  if (r.status === 429 || (r.status === 403 && r.headers.get('x-ratelimit-remaining') === '0')) fail(503, 'github_rate_limited', deps.user ? "GitHub's API rate limit for your GitHub account is exhausted. Try again later." : "GitHub's API rate limit is exhausted for this server. Try again later.");
  if (r.status === 404) fail(404, 'repo_not_found', `GitHub has no public repository ${repo.full_name}.`);
  if (r.status < 200 || r.status >= 300) fail(502, 'github_error', `GitHub returned ${r.status} for the pull requests of ${repo.full_name}.`);
  let j;
  try { j = JSON.parse(await r.text()); } catch { fail(502, 'github_error', 'GitHub returned unreadable JSON.'); }
  if (!Array.isArray(j)) fail(502, 'github_error', 'GitHub returned no pull request list.');
  // 11469: PR-list evidence is about this repository only. The caller verified the repository's id just before
  // (installation list or GET /repos); a list item whose base repository carries an id must carry that same id, or
  // nothing is ingested, quarantined or queued.
  if (j.some(p => isObj(p?.base?.repo) && p.base.repo.id !== undefined && !(posInt(repo.github_repo_id) && p.base.repo.id === repo.github_repo_id))) {
    fail(403, 'repo_access_revoked', OTHER_REPO_MESSAGE(repo.full_name));
  }
  if (j.some(p => isPrivate(p?.base?.repo))) {
    const e = new GhError(422, 'private_repo_unsupported', PRIVATE_REPO_MESSAGE);
    e.visibility_lost = j.every(p => confirmedNotPublic(p?.base?.repo)); // 11440 Q2: consistent evidence only
    throw e;
  }
  return j;
}

// opts: { repoId?, nowMs, fixtures, verify(repo) (throws when access is gone), guest? (ruling E: real repos are
// skipped with a sign_in_required result and their queued jobs cancelled; no GitHub call), force? (jobs) }
export async function refreshInbox(state, deps, opts) {
  const g = ghState(state);
  const nowMs = opts.nowMs;
  let repos = inboxRepos(state, opts.fixtures);
  if (opts.repoId != null) {
    const r = state.repos.find(x => x.id === opts.repoId);
    if (!r) fail(404, 'repo_not_found', 'No such repository in this workspace.');
    if (repoStatus(r) !== 'active') fail(403, 'repo_access_revoked', `${r.full_name} is ${repoStatus(r)}: ${r.status_reason}.`);
    repos = repos.filter(x => x.id === r.id);
  }
  const results = [];
  for (const repo of repos) {
    if (opts.guest && repo.source !== 'fixture') {
      cancelJobs(state, deps, j => j.repo_id === repo.id && j.kind === 'inbox-refresh', 'Cancelled: sign in with GitHub to refresh real repositories.');
      results.push({ repo_id: repo.id, full_name: repo.full_name, status: 'error', error: signInRequiredError() });
      continue;
    }
    const last = Date.parse(g.refreshed_at[repo.id] || '');
    if (Number.isFinite(last) && nowMs - last < REFRESH_INTERVAL_MS) {
      const runAfter = new Date(last + REFRESH_INTERVAL_MS).toISOString();
      if (!state.jobs.some(j => j.status === 'queued' && j.kind === 'inbox-refresh' && j.repo_id === repo.id)) {
        state.jobs.push({ id: 'job_' + deps.randomId(), kind: 'inbox-refresh', repo_id: repo.id, status: 'queued', created_at: deps.now(), run_after: runAfter, cancelled_reason: null });
      }
      results.push({ repo_id: repo.id, full_name: repo.full_name, status: 'throttled', retry_after_s: Math.ceil((last + REFRESH_INTERVAL_MS - nowMs) / 1000) });
      continue;
    }
    try {
      const at = deps.now();
      let fresh;
      if (repo.source === 'fixture') fresh = [{ ...entryFrom(repo, FIXTURE_ENTRY, 'fixture', at), url: FIXTURE_ENTRY.url, fixture: true, updated_at: at }];
      else {
        await opts.verify(repo); // GitHub App: installation recheck; added by name: GitHub's repository record (11459 c)
        fresh = (await listPulls(deps, repo)).map(p => entryFrom(repo, p, 'refresh', at)).filter(Boolean);
      }
      const seen = new Set(fresh.map(e => e.key));
      for (const e of fresh) g.inbox[e.key] = mergeEntry(g.inbox[e.key], e);
      for (const e of Object.values(g.inbox)) if (e.repo_id === repo.id && e.state === 'open' && !seen.has(e.key)) { e.state = 'closed'; e.seen_at = at; }
      g.refreshed_at[repo.id] = new Date(nowMs).toISOString();
      for (const j of state.jobs) if (j.status === 'queued' && j.kind === 'inbox-refresh' && j.repo_id === repo.id) { j.status = 'done'; j.finished_at = at; }
      results.push({ repo_id: repo.id, full_name: repo.full_name, status: 'refreshed', open: fresh.filter(e => e.state === 'open').length });
    } catch (e) {
      if (!(e instanceof GhError)) throw e;
      if (e.visibility_lost && repo.source !== 'fixture') quarantineRepo(state, deps, repo, 'inbox_refresh');
      results.push({ repo_id: repo.id, full_name: repo.full_name, status: 'error', error: { code: e.code, message: e.message } });
    }
  }
  return { results };
}

// ---------- Durable Object side: tokens, installations, membership ----------
async function loadAuth(dobj) {
  if (dobj.ghAuth === undefined) dobj.ghAuth = (await dobj.ctx.storage.get('gh_auth')) || null;
  return dobj.ghAuth;
}
// KAN-146 11641/11646: a token-renewal failure is remembered for the rest of the operation (request or job) that
// observed it, in that operation's own context (op.tokenFails), so its later lookups withhold instead of renewing
// again. Renewals stay shared in flight: every caller that joins a renewal records the rejection it observed in its
// own context. An overlapping or later operation has its own context, so it neither resets nor inherits another's
// failure. Invalid-auth handling is unchanged (the sign-in is cleared). Nothing is cached across operations.
const opFail = (op, key) => (op && op.tokenFails && op.tokenFails.get(key)) || null;
function rememberTokenFail(op, key, e) { if (op && op.tokenFails && e instanceof GhError) op.tokenFails.set(key, e); }
async function clearAuth(dobj) { dobj.ghAuth = null; await dobj.ctx.storage.delete('gh_auth'); }
const reauth = () => fail(401, 'github_reauth_required', 'Your GitHub sign-in expired. Sign in with GitHub again.');

export async function userToken(dobj, op = null) {
  const a = await loadAuth(dobj);
  if (!a || !a.access_token) reauth();
  if (a.expires_at && Date.parse(a.expires_at) - dobj.now() < 60000) {
    // KAN-146 11622 latency follow-up: the refresh token is single-use, so concurrent lookups share one refresh.
    // 11641/11646: a refresh this operation saw fail (e.g. github_unreachable; the old sign-in stays) is not retried
    // by its other lookups.
    const f = opFail(op, 'user');
    if (f) throw f;
    if (!dobj.userRefreshFlight) dobj.userRefreshFlight = refreshUserToken(dobj, a).finally(() => { dobj.userRefreshFlight = null; });
    try { await dobj.userRefreshFlight; } catch (e) { rememberTokenFail(op, 'user', e); throw e; }
  }
  return dobj.ghAuth.access_token;
}
async function refreshUserToken(dobj, a) {
  const now = dobj.now();
  {
    if (!a.refresh_token || (a.refresh_expires_at && Date.parse(a.refresh_expires_at) <= now)) { await clearAuth(dobj); reauth(); }
    let t;
    try { t = await exchangeToken(dobj.env, { grant_type: 'refresh_token', refresh_token: a.refresh_token }, now); }
    catch (e) {
      if (e.code === 'github_unreachable') fail(502, 'github_unreachable', 'Could not reach GitHub to renew your sign-in.');
      await clearAuth(dobj); reauth();
    }
    dobj.ghAuth = { ...a, ...t, refresh_token: t.refresh_token || a.refresh_token, updated_at: new Date(now).toISOString() };
    await dobj.ctx.storage.put('gh_auth', dobj.ghAuth);
  }
  return dobj.ghAuth.access_token;
}

async function ghJson(dobj, path, token, { method = 'GET', user = true } = {}) {
  let r;
  try {
    r = await fetch(API + path, { method, headers: { ...GH_HEADERS, Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000) });
  } catch { fail(502, 'github_unreachable', 'Could not reach api.github.com.'); }
  if (r.status === 401 && user) { await clearAuth(dobj); reauth(); }
  if (r.status === 429 || (r.status === 403 && r.headers.get('x-ratelimit-remaining') === '0')) fail(503, 'github_rate_limited', "GitHub's API rate limit is exhausted. Try again later.");
  if (r.status === 404) fail(404, 'github_not_found', 'GitHub has no such installation or repository for this account.');
  if (r.status < 200 || r.status >= 300) fail(502, 'github_error', `GitHub returned ${r.status}.`);
  try { return JSON.parse(await r.text()); } catch { fail(502, 'github_error', 'GitHub returned unreadable JSON.'); }
}

const indexStub = env => env.WORKSPACE.get(env.WORKSPACE.idFromName('index'));
async function indexCall(env, path, body) {
  const r = await indexStub(env).fetch(new Request('https://index.internal' + path, { method: 'POST', headers: { 'x-cadence-index': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  return r.json();
}

// The user's installations and their repositories (user-to-server token), cached <= 5 minutes.
export async function listInstallations(dobj, { fresh = false } = {}) {
  const now = dobj.now();
  if (!fresh && dobj.instCache && now - dobj.instCache.at < MEMBERSHIP_CACHE_MS) return dobj.instCache.list;
  const token = await userToken(dobj);
  const j = await ghJson(dobj, '/user/installations?per_page=100', token);
  const list = [];
  for (const inst of (Array.isArray(j?.installations) ? j.installations : []).slice(0, 20)) {
    if (!posInt(inst?.id)) continue;
    const rj = await ghJson(dobj, `/user/installations/${inst.id}/repositories?per_page=100`, token);
    list.push({
      id: inst.id, account_login: String(inst.account?.login || '').slice(0, 100), account_type: String(inst.account?.type || '').slice(0, 40),
      suspended: !!inst.suspended_at,
      repos: (Array.isArray(rj?.repositories) ? rj.repositories : []).filter(r => posInt(r?.id) && typeof r.full_name === 'string' && /^[\w.-]+\/[\w.-]+$/.test(r.full_name))
        .map(r => ({ id: r.id, full_name: r.full_name, ...normalizeVisibility(r), html_url: `https://github.com/${r.full_name}`, default_branch: typeof r.default_branch === 'string' ? r.default_branch.slice(0, 200) : null })),
    });
  }
  dobj.instCache = { at: now, list };
  const g = ghState(dobj.state);
  const at = new Date(now).toISOString();
  g.installations = list.map(i => ({ id: i.id, account_login: i.account_login, account_type: i.account_type, suspended: i.suspended, repo_count: i.repos.length, fetched_at: at }));
  const ids = list.map(i => i.id).sort((a, b) => a - b);
  if (JSON.stringify(ids) !== JSON.stringify(g.registered)) {
    await indexCall(dobj.env, '/index/register', { workspace: 'gh:' + dobj.ghUser, installation_ids: ids });
    g.registered = ids;
  }
  dobj.ghDirty = true;
  return list;
}

// Re-checks on every repo-scoped action that a GitHub-connected repo is still in one of the user's installations.
export async function verifyRepo(dobj, repo, op = null) {
  if (repo.source === 'github-public' || repoStatus(repo) === SUPERSEDED) return verifyNamed(dobj, repo, op);
  if (repo.source !== 'github-app') return;
  if (repoStatus(repo) !== 'active') fail(403, 'repo_access_revoked', `${repo.full_name} is ${repoStatus(repo)}: ${repo.status_reason}. Reconnect it from Repositories.`);
  const list = await listInstallations(dobj);
  const inst = list.find(i => i.id === repo.installation_id);
  const gr = inst && inst.repos.find(r => r.id === repo.github_repo_id);
  if (!inst || inst.suspended || !gr) {
    const [status, reason] = !inst ? ['revoked', 'GitHub App no longer installed for your account'] : inst.suspended ? ['suspended', 'GitHub App installation suspended'] : ['removed', 'No longer in your GitHub App installation'];
    setRepoStatus(dobj.state, dobj.deps(), repo, status, reason);
    dobj.ghDirty = true;
    fail(403, 'repo_access_revoked', `${repo.full_name}: ${reason}.`);
  }
  if (confirmedNotPublic(gr)) { // 11440 Q2: confirmed loss of public visibility
    quarantineRepo(dobj.state, dobj.deps(), repo, 'installation_recheck');
    dobj.ghDirty = true;
    fail(403, 'repo_access_revoked', quarantinedMessage(repo));
  }
  if (privateRefused(gr)) fail(422, 'private_repo_unsupported', PRIVATE_REPO_MESSAGE); // unconfirmed: block, change nothing
  // KAN-146 11598: the membership list above may be up to MEMBERSHIP_CACHE_MS old. Confirm current visibility and the
  // stored identity from GitHub's own repository record (installation token) before any content, ingestion or job.
  await checkSource(dobj, { key: repo.id, name: repo.full_name.toLowerCase(), record: repo }, { budget: false, op });
}

// Senior 11459 c: a repository added by name is rechecked against GitHub's own repository record (GET /repos/{o}/{r},
// which carries private, visibility and the immutable id) at content access, ingestion, job execution and the model
// route. One lookup per repository per request (dobj.visChecks, reset per request and per scheduled job run).
// Senior 11469: the answer is about the repository that was added only when its id is a positive safe integer equal
// to the stored github_repo_id. That is checked FIRST, before any visibility decision, persistence, quarantine or
// queueing; nothing is ever bound on first use here.
//   absent or malformed id      -> 502 github_error, nothing changed
//   record with no stored id    -> 403 repo_access_revoked, nothing changed (stored before the id was recorded:
//                                  no trustworthy binding; adding the repository again binds it, see domain addRepo)
//   another repository id       -> 403 repo_access_revoked, nothing changed (the name now points elsewhere)
//   same id, private/internal   -> quarantine (status, cancelled jobs, purge queued for this id; nothing deleted), 403
//   same id, incomplete         -> 422 private_repo_unsupported, nothing changed
//   404 / 5xx / unreachable / rate limited -> blocked with that error, nothing changed (not a confirmed loss)
async function verifyNamed(dobj, repo, op = null) {
  if (repoStatus(repo) === SUPERSEDED) fail(403, 'repo_access_revoked', LEGACY_HISTORY_MESSAGE(repo.full_name)); // 11475, no GitHub call
  if (repoStatus(repo) !== 'active') fail(403, 'repo_access_revoked', UNAVAILABLE_MESSAGE);
  dobj.visChecks ||= new Map();
  if (!dobj.visChecks.has(repo.id)) dobj.visChecks.set(repo.id, lookupNamed(dobj, repo, undefined, op).then(() => null, e => e));
  const err = await dobj.visChecks.get(repo.id);
  if (err) throw err;
}
async function lookupNamed(dobj, repo, source = 'named_recheck', op = null) {
  const deps = dobj.deps();
  let r;
  try { r = await deps.fetchGitHub(`${API}/repos/${repo.full_name}`, 'application/vnd.github+json', op); }
  catch (e) { if (e instanceof GhError) throw e; fail(502, 'github_unreachable', 'Could not reach api.github.com.'); }
  if (r.status === 429 || (r.status === 403 && r.headers.get('x-ratelimit-remaining') === '0')) fail(503, 'github_rate_limited', "GitHub's API rate limit for your GitHub account is exhausted. Try again later.");
  if (r.status === 404) fail(404, 'repo_not_found', `GitHub has no public repository ${repo.full_name}.`);
  if (r.status < 200 || r.status >= 300) fail(502, 'github_error', `GitHub returned ${r.status} for ${repo.full_name}.`);
  let j;
  try { j = JSON.parse(await r.text()); } catch { fail(502, 'github_error', 'GitHub returned unreadable JSON.'); }
  // 11469: identity before anything else.
  if (!isObj(j) || !posInt(j.id)) fail(502, 'github_error', NO_ID_MESSAGE(repo.full_name));
  if (!posInt(repo.github_repo_id)) fail(403, 'repo_access_revoked', UNBOUND_MESSAGE(repo.full_name));
  if (repo.github_repo_id !== j.id) {
    // Senior 11607 ruling 1 (supersedes 11469 case 2): a confirmed, valid, different numeric id under the stored name
    // means the repository this record is bound to is gone from that name. Quarantine THIS (old) binding only: its
    // original id and generation stay as stored, nothing is rebound, purged or deleted, other records are untouched.
    quarantineRepo(dobj.state, deps, repo, source === 'named_recheck' ? 'identity_recheck' : 'identity_read_recheck', null, IDENTITY_REPLACED_REASON);
    dobj.ghDirty = true;
    fail(403, 'repo_access_revoked', UNAVAILABLE_MESSAGE);
  }
  if (confirmedNotPublic(j)) {
    quarantineRepo(dobj.state, deps, repo, source);
    dobj.ghDirty = true;
    fail(403, 'repo_access_revoked', UNAVAILABLE_MESSAGE);
  }
  if (!isPublic(j)) fail(422, 'private_repo_unsupported', PRIVATE_REPO_MESSAGE);
}

// KAN-146 11598: a PR linked by URL from a repository with no record in this workspace. There is no stored GitHub id
// to compare (links never recorded one), so only current public visibility is enforced; anything else withholds.
// Nothing is quarantined or queued: there is no record to hold.
async function lookupByName(dobj, name, expectId = null, op = null) {
  const deps = dobj.deps();
  let r;
  try { r = await deps.fetchGitHub(`${API}/repos/${name}`, 'application/vnd.github+json', op); }
  catch (e) { if (e instanceof GhError) throw e; fail(502, 'github_unreachable', 'Could not reach api.github.com.'); }
  if (r.status === 429 || (r.status === 403 && r.headers.get('x-ratelimit-remaining') === '0')) fail(503, 'github_rate_limited', "GitHub's API rate limit for your GitHub account is exhausted. Try again later.");
  if (r.status === 404) fail(404, 'repo_not_found', `GitHub has no public repository ${name}.`);
  if (r.status < 200 || r.status >= 300) fail(502, 'github_error', `GitHub returned ${r.status} for ${name}.`);
  let j;
  try { j = JSON.parse(await r.text()); } catch { fail(502, 'github_error', 'GitHub returned unreadable JSON.'); }
  if (!isObj(j) || !posInt(j.id)) fail(502, 'github_error', NO_ID_MESSAGE(name));
  // 11607 ruling 2: the link is bound to the repository id it was made against; another repository under that name
  // never serves it (there is no record to quarantine: the link alone is withheld).
  if (posInt(expectId) && j.id !== expectId) fail(403, 'repo_access_revoked', LINK_OTHER_MESSAGE);
  if (!isPublic(j)) fail(403, 'repo_access_revoked', UNAVAILABLE_MESSAGE);
}

// KAN-146 11598/11607: is this content source currently public and still the GitHub repository it is bound to?
// Resolves, or throws the GhError that withholds it. A source is a repository record ({ record }) or a repository
// name with the GitHub id a link was bound to ({ name, expectId }, no record in this workspace).
//   - 11607 ruling 3: no positive verdict is reused across requests; inside a request each source is looked up once
//     (dobj.visChecks, reset per request and per scheduled job);
//   - at most VIS_CAP lookups per request (budget); past it the source is withheld (503 repo_visibility_unverified);
//   - confirmed loss of visibility or a confirmed different id quarantines a record (lookupNamed); 404/5xx/429,
//     timeouts and incomplete answers change nothing and withhold for this request only.
async function checkSource(dobj, src, { budget = true, op = null } = {}) {
  const key = src.key;
  dobj.visChecks ||= new Map();
  dobj.visLast ||= new Map();
  if (!dobj.visChecks.has(key)) {
    if (budget) {
      dobj.visCalls = (dobj.visCalls || 0) + 1;
      if (dobj.visCalls > VIS_CAP) fail(503, 'repo_visibility_unverified', VIS_UNVERIFIED_MESSAGE);
    }
    dobj.visLast.set(key, dobj.now());
    dobj.visChecks.set(key, (src.record ? lookupNamed(dobj, src.record, 'read_recheck', op) : lookupByName(dobj, src.name, src.expectId, op)).then(() => null, e => e));
  }
  const err = await dobj.visChecks.get(key);
  if (err) throw err;
}

const ghRecord = r => r && (r.source === 'github-app' || r.source === 'github-public');

// KAN-146 11598/11607: where the stored content of these requests comes from. Returns { sources, links } where
// sources are the lookups to make (records and bound names) and links maps each GitHub link id to the source key it
// depends on, or to an immediate GhError (unbound legacy link, or bound to another id than the record now holding
// its name). Quarantined names, fixtures and links pinned to a superseded record (11475, blocked elsewhere) are not
// looked up.
function sourcesOf(state, requests, { inbox = false } = {}) {
  const active = state.repos.filter(r => repoStatus(r) === 'active' && ghRecord(r));
  const byName = new Map(active.map(r => [r.full_name.toLowerCase(), r]));
  const held = restrictedSets(state);
  const sources = new Map();
  const links = new Map();
  const addRec = r => { if (r) sources.set(r.id, { key: r.id, name: r.full_name.toLowerCase(), record: r }); return r ? r.id : null; };
  for (const q of requests) {
    if (!q) continue;
    if (q.repo_id) addRec(active.find(r => r.id === q.repo_id));
    for (const l of q.links || []) {
      if (!l || l.source === 'fixture' || l.fixture || !l.pr || l.repo_ref || !l.pr.owner || !l.pr.repo) continue;
      const n = `${l.pr.owner}/${l.pr.repo}`.toLowerCase();
      if (held.names.has(n) || held.links.has(l.id)) continue; // already unavailable (quarantine), not looked up
      const bound = linkIdentity(state, q, l);
      if (!bound) { links.set(l.id, new GhError(403, 'link_identity_unbound', LINK_UNBOUND_MESSAGE)); continue; }
      const rec = byName.get(n);
      if (rec && posInt(rec.github_repo_id)) {
        if (rec.github_repo_id !== bound) { links.set(l.id, new GhError(403, 'repo_access_revoked', LINK_OTHER_MESSAGE)); continue; }
        links.set(l.id, addRec(rec));
        continue;
      }
      if (state.repos.some(r => r.full_name.toLowerCase() === n && repoStatus(r) !== 'active' && repoStatus(r) !== SUPERSEDED)) continue; // removed/revoked: blocked elsewhere
      const key = `name:${n}#${bound}`;
      sources.set(key, { key, name: n, record: null, expectId: bound });
      links.set(l.id, key);
    }
  }
  if (inbox) for (const e of Object.values(ghState(state).inbox)) addRec(active.find(r => r.id === e.repo_id));
  return { sources: [...sources.values()], links };
}
// The requests whose content a route answers with (detail, review routes and their request, exports, writes).
function targetRequests(state, method, path, body) {
  const byId = id => state.requests.find(q => q.id === id);
  let m = path.match(/^\/api\/requests\/([^/]+)(?:\/.*)?$/);
  if (m && m[1] !== 'draft') return [byId(m[1])];
  m = path.match(/^\/api\/reviews\/([^/]+)(\/.*)?$/);
  if (m && !(method === 'DELETE' && !m[2])) { const r = state.reviews.find(x => x.id === m[1]); return r ? [byId(r.request_id)] : []; }
  if (method === 'POST' && path === '/api/reviews' && isObj(body)) return [byId(body.request_id)];
  return [];
}
const LIST_ROUTES = new Set(['/api/overview', '/api/requests', '/api/reviews', '/api/events', '/api/insights', '/api/policies', '/api/inbox', '/api/inbox/refresh']);
// Checks every source a route serves content from and returns what must be withheld for this request:
// { repoIds, names, links, errors: Map(record id | link id -> GhError), partial }. A confirmed loss has already
// quarantined its record (stored). Never throws a GhError. Sources are checked least recently checked first, so the
// per-request budget never leaves the same sources out on every load (11607 ruling 3).
async function readGate(dobj, method, path, body, op = null) {
  const s = dobj.state;
  const list = LIST_ROUTES.has(path) && (method === 'GET' || path === '/api/inbox/refresh');
  const reqs = list ? s.requests : targetRequests(s, method, path, body);
  const { sources, links } = sourcesOf(s, reqs, { inbox: list });
  dobj.visLast ||= new Map();
  const last = k => (dobj.visLast.has(k) ? dobj.visLast.get(k) : -Infinity);
  sources.sort((a, b) => last(a.key) - last(b.key));
  const withheld = { repoIds: new Set(), names: new Set(), links: new Set(), errors: new Map(), partial: false };
  const failed = new Map();
  const confirmed = new Set(); // sources quarantined now: removed by design, not a partial (unverified) result
  // Bounded concurrency: workers take sources in the sorted order, so lookups (and their budget slots) still start
  // least recently checked first. The withheld/partial result below is assembled in that same order. A confirmed
  // loss is quarantined by lookupNamed during its lookup, so that state change happens when the lookup completes,
  // not in rotation order.
  const outcome = new Array(sources.length);
  let next = 0;
  const worker = async () => {
    while (next < sources.length) {
      const i = next++;
      try { await checkSource(dobj, sources[i], { op }); outcome[i] = null; } catch (e) { outcome[i] = e; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(VIS_CONCURRENCY, sources.length) }, worker));
  for (let i = 0; i < sources.length; i++) {
    const src = sources[i], e = outcome[i];
    if (e === null) continue;
    {
      if (!(e instanceof GhError)) throw e;
      failed.set(src.key, e);
      if (src.record && repoStatus(src.record) === QUARANTINED) confirmed.add(src.key);
      else withheld.partial = true;
      if (src.record) { withheld.repoIds.add(src.record.id); withheld.names.add(src.name); withheld.errors.set(src.record.id, e); }
    }
  }
  for (const [linkId, dep] of links) {
    const e = dep instanceof GhError ? dep : failed.get(dep);
    if (!e) continue;
    withheld.links.add(linkId);
    withheld.errors.set(linkId, e);
    if (!(dep instanceof GhError) && !confirmed.has(dep)) withheld.partial = true; // unbound/mismatched/quarantined: known, not partial
  }
  return withheld;
}
// 11607 ruling 4: a list answered without some withheld content says so, generically (no names, no counts), so an
// incomplete list is never read as "nothing here".
export const partialFields = w => (w && w.partial ? { partial: true, partial_message: PARTIAL_MESSAGE } : {});
// The error a direct route answers when the content it targets was withheld for this request.
function withheldError(state, method, path, body, w) {
  const byLink = id => w.errors.get(id);
  const ofRequest = q => (q && q.repo_id && w.errors.get(q.repo_id)) || (q && (q.links || []).map(l => byLink(l.id)).find(Boolean));
  let m = path.match(/^\/api\/requests\/([^/]+)(?:\/links\/([^/]+))?/);
  if (m) { const q = state.requests.find(x => x.id === m[1]); return (m[2] && byLink(m[2])) || ofRequest(q); }
  m = path.match(/^\/api\/reviews\/([^/]+)/);
  if (m) { const r = state.reviews.find(x => x.id === m[1]); const q = r && state.requests.find(x => x.id === r.request_id); return (r && byLink(r.link_id)) || ofRequest(q); }
  if (method === 'POST' && path === '/api/reviews' && isObj(body)) { const q = state.requests.find(x => x.id === body.request_id); return byLink(body.link_id) || ofRequest(q); }
  return null;
}

async function installationToken(dobj, id, op = null) {
  const f = opFail(op, 'inst:' + id); // 11641/11646: a mint this operation saw fail (e.g. 429) is not repeated by it
  if (f) throw f;
  dobj.instTokens ||= new Map();
  const c = dobj.instTokens.get(id);
  if (c && Date.parse(c.expires_at) - dobj.now() > 60000) return c.token;
  // KAN-146 11622 latency follow-up: concurrent lookups share one renewal per installation.
  dobj.instTokenFlight ||= new Map();
  if (!dobj.instTokenFlight.has(id)) dobj.instTokenFlight.set(id, mintInstallationToken(dobj, id).finally(() => dobj.instTokenFlight.delete(id)));
  try { return await dobj.instTokenFlight.get(id); } catch (e) { rememberTokenFail(op, 'inst:' + id, e); throw e; }
}
async function mintInstallationToken(dobj, id) {
  const now = dobj.now();
  const jwt = await appJwt(dobj.env, Math.floor(now / 1000));
  const j = await ghJson(dobj, `/app/installations/${id}/access_tokens`, jwt, { method: 'POST', user: false });
  if (typeof j?.token !== 'string') fail(502, 'github_error', 'GitHub issued no installation token.');
  dobj.instTokens.set(id, { token: j.token, expires_at: j.expires_at || new Date(now + 3000000).toISOString() });
  return j.token;
}

// fetchGitHub for domain.js and the inbox in a signed-in workspace (KAN-143: never unauthenticated). In order:
// 1. an installation token when the repo is in an active connected installation (a connected github-app repo,
//    or a public repo of one of the user's non-suspended installations already in the membership cache);
// 2. otherwise the user's own OAuth user-to-server token from gh_auth (refreshed when expired), so reads count
//    against the user's 5,000/h quota, not the shared unauthenticated limit.
// No token -> 401 github_reauth_required and no GitHub call. Guests never get this function (githubDeps).
// Tokens stay server-side: they are only ever sent to api.github.com.
function installationFor(dobj, full) {
  const repo = dobj.state.repos.find(r => r.source === 'github-app' && repoStatus(r) === 'active' && r.full_name.toLowerCase() === full);
  if (repo) return repo.installation_id;
  for (const i of (dobj.instCache && dobj.instCache.list) || []) {
    if (!i.suspended && i.repos.some(r => !isPrivate(r) && r.full_name.toLowerCase() === full)) return i.id;
  }
  return null;
}
export function authedFetchGitHub(dobj) {
  return async (url, accept, op = null) => {
    if (!url.startsWith(API + '/repos/')) throw new Error('refused non-GitHub URL');
    const m = url.slice(API.length).match(/^\/repos\/([^/]+)\/([^/?#]+)/);
    const full = m ? `${m[1]}/${m[2]}`.toLowerCase() : '';
    const inst = installationFor(dobj, full);
    const token = inst != null ? await installationToken(dobj, inst, op) : await userToken(dobj, op);
    const headers = { ...GH_HEADERS, Accept: accept, Authorization: `Bearer ${token}` };
    const r = await fetch(url, { method: 'GET', headers, redirect: 'follow', signal: AbortSignal.timeout(15000) });
    if (r.status === 401 && inst == null) { await clearAuth(dobj); reauth(); }
    return r;
  };
}
export function githubDeps(dobj) {
  if (!dobj.ghUser || !authEnabled(dobj.env)) return {};
  const u = dobj.state && dobj.state.github && dobj.state.github.user;
  const gid = typeof u?.id === 'number' ? u.id : (/^[1-9]\d{0,15}$/.test(String(u?.id ?? '')) ? Number(u.id) : null); // callback stores the id as a string
  return { fetchGitHub: authedFetchGitHub(dobj), ...(u && u.login ? { user: { id: u.login, name: u.name, github_id: gid } } : {}) };
}

async function connectRepo(dobj, b, list = null) {
  if (!isObj(b) || !posInt(b.installation_id) || !posInt(b.repo_id)) fail(400, 'invalid_input', 'Send {installation_id, repo_id} as positive integers.');
  list ||= await listInstallations(dobj, { fresh: true });
  const inst = list.find(i => i.id === b.installation_id);
  if (!inst) fail(404, 'installation_not_found', 'That GitHub App installation is not one of yours.');
  const gr = inst.repos.find(r => r.id === b.repo_id);
  if (!gr) fail(404, 'repo_not_in_installation', 'That repository is not in your GitHub App installation.');
  if (privateRefused(gr)) fail(422, 'private_repo_unsupported', PRIVATE_REPO_MESSAGE);
  if (inst.suspended) fail(403, 'repo_access_revoked', 'This GitHub App installation is suspended.');
  const s = dobj.state; const deps = dobj.deps();
  const fields = { source: 'github-app', fixture: false, installation_id: inst.id, github_repo_id: gr.id, html_url: gr.html_url, default_branch: gr.default_branch };
  // 11459 a: a quarantined record is never reactivated. It stays inaccessible; a reconnect is explicit, needs the
  // public status confirmed above (fresh installation list) and a completed disposition, and makes a fresh record.
  let existing = s.repos.find(r => !quarantineHeld(s, r) && repoStatus(r) !== SUPERSEDED && ((r.source === 'github-app' && r.github_repo_id === gr.id) || r.full_name.toLowerCase() === gr.full_name.toLowerCase()));
  // 11469: a record is never rebound to another GitHub repository id (its stored content belongs to that id).
  if (existing && posInt(existing.github_repo_id) && existing.github_repo_id !== gr.id) fail(409, 'conflict', OTHER_REPO_MESSAGE(existing.full_name));
  // 11475: an older record added by name with no stored id is never bound here either: the connection is a fresh
  // record and the older one is superseded (kept, blocked, its links pinned), after every check below passes.
  const legacy = isLegacyUnbound(existing) ? existing : null;
  if (legacy) existing = null;
  const fresh = repo => { if (legacy) supersedeLegacy(s, legacy, deps.now()); return legacy ? { repo, notice: LEGACY_READD_NOTICE(repo.full_name) } : { repo }; };
  const held = existing ? [] : heldRecords(s, { fullName: gr.full_name, githubId: gr.id });
  if (held.length) {
    const d = reconnectDecision(s, held, { explicit: b.reconnect });
    if (!d.ok) fail(409, 'conflict', d.message);
    const lineage = nextGeneration(held, gr.id);
    const repo = { id: 'repo_' + deps.randomId(), full_name: gr.full_name, added_at: deps.now(), ...fields, status: 'active', status_reason: null, status_at: null, ...lineage };
    const json = fresh(repo);
    s.repos.push(repo);
    event(s, deps, 'repo.connected', repo.id, `${gr.full_name} reconnected via GitHub as a new connection (generation ${lineage.generation}); quarantined content stays unavailable`);
    return { status: 201, json };
  }
  if (existing) {
    const was = repoStatus(existing);
    Object.assign(existing, fields, { full_name: gr.full_name });
    if (was !== 'active') setRepoStatus(s, deps, existing, 'active', '');
    else { existing.status = 'active'; existing.status_reason = null; }
    event(s, deps, 'repo.connected', existing.id, `${gr.full_name} connected via GitHub`);
    return { status: 200, json: { repo: existing } };
  }
  const repo = { id: 'repo_' + deps.randomId(), full_name: gr.full_name, added_at: deps.now(), ...fields, status: 'active', status_reason: null, status_at: null };
  const json = fresh(repo);
  s.repos.push(repo);
  event(s, deps, 'repo.connected', repo.id, legacy ? `${gr.full_name} connected via GitHub as a new connection; earlier history unavailable` : `${gr.full_name} connected via GitHub`);
  return { status: 201, json };
}

function repoForPr(state, prUrl, sources = ['github-app']) {
  const p = parsePrUrl(prUrl);
  if (!p || p.kind !== 'github') return null;
  const full = `${p.owner}/${p.repo}`.toLowerCase();
  return state.repos.find(r => sources.includes(r.source) && repoStatus(r) !== QUARANTINED && repoStatus(r) !== SUPERSEDED && r.full_name.toLowerCase() === full) || null;
}
// 11475: a link pinned to a superseded older record (link.repo_ref) always resolves to that record, whatever the
// source filter, and never by name; if the record is gone it fails closed as a superseded stand-in.
function linkRepo(state, l, sources) {
  if (!l || l.source === 'fixture' || !l.pr) return null;
  if (l.repo_ref) return state.repos.find(r => r.id === l.repo_ref)
    || { id: l.repo_ref, source: 'github-public', status: SUPERSEDED, full_name: `${l.pr.owner}/${l.pr.repo}` };
  return repoForPr(state, l.pr.url, sources);
}
function repoForLink(state, reqId, linkId, sources) {
  const q = state.requests.find(x => x.id === reqId);
  return linkRepo(state, q && q.links.find(x => x.id === linkId), sources);
}
// The GitHub-connected repo a protected domain operation touches, or null (ruling E: each one re-verifies).
function protectedRepo(state, method, path, body) {
  if (method === 'POST' && isObj(body) && (/^\/api\/requests\/[^/]+\/links$/.test(path) || path === '/api/imports')) return repoForPr(state, body.pr_url);
  if (method === 'POST' && isObj(body) && path === '/api/reviews') return repoForLink(state, body.request_id, body.link_id);
  let m = path.match(/^\/api\/requests\/([^/]+)\/links\/([^/]+)\/rereview$/);
  if (m && method === 'POST') return repoForLink(state, m[1], m[2]);
  m = path.match(/^\/api\/reviews\/([^/]+)\/(diff|export|export\.json|ai|evidence|items\/[^/]+)$/);
  if (m) {
    const r = state.reviews.find(x => x.id === m[1]);
    return r ? repoForLink(state, r.request_id, r.link_id) : null;
  }
  return null;
}
// 11459 c: the repositories added by name that a request reads content from, ingests into or sends to the model:
// review routes (read, diff, export, decisions, evidence, model), request detail (its links and repository), links,
// imports, new reviews and re-reviews. Deleting a review needs no recheck (it removes data).
function namedRepos(state, method, path, body) {
  const S = ['github-public'];
  const out = new Set();
  const add = r => { if (r) out.add(r); };
  const ofRequest = q => {
    if (!q) return;
    add(state.repos.find(r => r.id === q.repo_id && r.source === 'github-public' && repoStatus(r) !== QUARANTINED));
    for (const l of q.links || []) add(linkRepo(state, l, S));
  };
  if (method === 'POST' && isObj(body) && (/^\/api\/requests\/[^/]+\/links$/.test(path) || path === '/api/imports')) add(repoForPr(state, body.pr_url, S));
  // 11475: a new link on a request filed under a superseded older record is blocked, whatever the PR's name resolves to
  let lm = path.match(/^\/api\/requests\/([^/]+)\/links$/);
  if (lm && method === 'POST') { const q = state.requests.find(x => x.id === lm[1]); add(q && state.repos.find(r => r.id === q.repo_id && repoStatus(r) === SUPERSEDED)); }
  if (method === 'POST' && isObj(body) && path === '/api/reviews') add(repoForLink(state, body.request_id, body.link_id, S));
  let m = path.match(/^\/api\/requests\/([^/]+)\/links\/([^/]+)\/rereview$/);
  if (m && method === 'POST') add(repoForLink(state, m[1], m[2], S));
  m = path.match(/^\/api\/requests\/([^/]+)$/);
  if (m && method === 'GET') ofRequest(state.requests.find(x => x.id === m[1]));
  m = path.match(/^\/api\/reviews\/([^/]+)(\/.*)?$/);
  if (m && !(method === 'DELETE' && !m[2])) {
    const r = state.reviews.find(x => x.id === m[1]);
    if (r) add(repoForLink(state, r.request_id, r.link_id, S));
  }
  return [...out];
}

const out = (status, json, persist = false) => ({ status, json, persist });

// KAN-146 D6: the install link comes only from this environment's GITHUB_APP_SLUG. There is no cross-environment
// fallback (a hardcoded App URL pointed every environment at the staging App): unset means no link.
export const installUrl = env => (env.GITHUB_APP_SLUG ? '/auth/github/install' : null);
const installHint = env => (installUrl(env)
  ? { message: INSTALL_HINT_MESSAGE, install_url: installUrl(env) }
  : { message: INSTALL_HINT_MESSAGE, install_url: null, code: 'install_unavailable' });

// KAN-143: manual "Add a repository" for a signed-in user. A repo in one of the user's installations is connected
// through that installation (as Repositories -> GitHub does). Otherwise the domain adds it as a public repo, read
// with the user's own token, and the answer carries an install hint for the field.
async function manualAdd(dobj, { method, path, query, body }) {
  const full = isObj(body) && typeof body.full_name === 'string' ? body.full_name.trim() : '';
  if (FULL_NAME_RE.test(full)) {
    const list = await listInstallations(dobj, { fresh: true });
    for (const inst of list) {
      const gr = inst.repos.find(r => r.full_name.toLowerCase() === full.toLowerCase());
      if (!gr) continue;
      if (privateRefused(gr)) fail(422, 'private_repo_unsupported', PRIVATE_REPO_MESSAGE);
      if (inst.suspended) continue;
      const r = await connectRepo(dobj, { installation_id: inst.id, repo_id: gr.id, reconnect: body.reconnect }, list);
      return out(r.status, r.json, true);
    }
  }
  const res = await route(dobj.state, { method, path, body, query }, dobj.deps());
  if (res.status >= 400) return out(res.status, res.json, false);
  const repo = res.json && res.json.repo;
  const json = repo && repo.source === 'github-app' ? res.json : { ...res.json, install_hint: installHint(dobj.env) };
  return out(res.status, json, true);
}
const errOut = e => out(e.status, errorBody(e.code, e.message));

// Handles /internal/*, /api/github/*, /api/inbox*, and pre-checks repo-scoped domain routes.
// Returns {status, json, persist} or null to fall through to domain.route.
export async function handleWorkspaceGithub(dobj, { method, path, query, body }) {
  const op = { tokenFails: new Map() }; // KAN-146 11641/11646: this request's own token-renewal failures
  const st = authStatus(dobj.env);
  const s = dobj.state;
  try {
    if (path === '/internal/auth/store' && method === 'POST') {
      if (!st.enabled || !dobj.ghUser || !isObj(body?.user) || String(body.user.id) !== dobj.ghUser) fail(400, 'bad_internal', 'Bad auth handoff.');
      const g = ghState(s);
      g.user = { id: String(body.user.id), login: String(body.user.login).slice(0, 100), name: String(body.user.name || body.user.login).slice(0, 200) };
      dobj.ghAuth = { ...body.tokens, updated_at: new Date(dobj.now()).toISOString() };
      await dobj.ctx.storage.put('gh_auth', dobj.ghAuth);
      dobj.instCache = null;
      try { await listInstallations(dobj, { fresh: true }); } catch (e) { if (!(e instanceof GhError)) throw e; } // best effort: register for webhooks
      return out(200, { ok: true }, true);
    }
    if (path === '/internal/github/webhook' && method === 'POST') {
      const r = applyWebhook(s, dobj.deps(), body);
      if (!r.ack) fail(400, 'bad_webhook', 'Bad webhook message.');
      if (r.invalidate) dobj.instCache = null;
      // "applied" is answered only after the save succeeds (the caller persists first; a failed save answers the
      // StoreError status, e.g. 413 record_too_large or 503, with no ack).
      return out(200, { ok: true, ...r }, r.ack === 'applied' || r.persist === true); // 11326: a refresh_needed mark is saved
    }
    dobj.visChecks = new Map(); // 11459 c: one named-repository lookup per request
    dobj.visCalls = 0; dobj.withheld = null; // KAN-146 11598: per-request lookup budget and withheld set
    // 11440 Q2 / 11459 b: restricted content (a quarantined repository's requests, links and reviews) is unavailable
    // on every route, with a generic message that names nothing.
    if (restrictedTarget(s, method, path, body)) fail(403, 'repo_access_revoked', UNAVAILABLE_MESSAGE);
    const guest = !st.enabled || !dobj.ghUser;
    // KAN-150: opt-in Publish to GitHub (flag first, then sign-in, then the review and repo checks).
    const pub = path.match(/^\/api\/reviews\/([^/]+)\/github-check(\/preview)?$/);
    if (pub) {
      const r = await publishRoute(dobj, { method, id: pub[1], preview: !!pub[2], body }, {
        guest, repoForLink, verifyRepo, installationToken, ghHeaders: GH_HEADERS, user: s.github && s.github.user,
      });
      return { ...r, persist: r.persist || !!dobj.ghDirty };
    }
    // KAN-150 slice 2: opt-in inline review comments (same gates; the review's diff is loaded for line checks).
    const cm = path.match(/^\/api\/reviews\/([^/]+)\/github-comments(\/preview)?$/);
    if (cm) {
      const r = await commentsRoute(dobj, { method, id: cm[1], preview: !!cm[2], body }, {
        guest, repoForLink, verifyRepo, installationToken, ghHeaders: GH_HEADERS, user: s.github && s.github.user,
      });
      return { ...r, persist: r.persist || !!dobj.ghDirty };
    }
    if (guest) { const refused = guestGate(s, { method, path, body }); if (refused) return refused; }
    // KAN-146 11598 (Q1): a signed-in read or write that answers with stored repository content first confirms each
    // source's current public visibility and stored identity. Confirmed loss quarantines (stored); anything
    // unconfirmed is withheld from this response only.
    if (!guest && !path.startsWith('/api/github/') && path !== '/api/repos' && path !== '/api/session' && path !== '/api/ai') {
      dobj.withheld = await readGate(dobj, method, path, body, op);
      if (restrictedTarget(s, method, path, body)) fail(403, 'repo_access_revoked', UNAVAILABLE_MESSAGE); // quarantined just now
    }
    if (path.startsWith('/api/github/')) {
      if (!st.enabled) fail(404, 'auth_disabled', 'Sign in with GitHub is coming soon.');
      if (!dobj.ghUser) fail(401, 'not_signed_in', 'Sign in with GitHub to connect repositories.');
      if (path === '/api/github/installations' && method === 'GET') {
        const list = await listInstallations(dobj, { fresh: query.get('fresh') === '1' });
        const conn = new Map(s.repos.filter(r => r.source === 'github-app').map(r => [r.github_repo_id, r]));
        return out(200, {
          fetched_at: new Date(dobj.instCache.at).toISOString(),
          installations: list.map(i => ({ ...i, repos: i.repos.map(r => ({ ...r, connectable: !privateRefused(r) && !i.suspended, connected_repo_id: conn.get(r.id)?.id ?? null, connected_status: conn.get(r.id) ? repoStatus(conn.get(r.id)) : null })) })),
        }, true);
      }
      if (path === '/api/github/repos' && method === 'POST') { const r = await connectRepo(dobj, body); return out(r.status, r.json, true); }
      fail(404, 'not_found', 'No such API endpoint.');
    }
    if (path === '/api/repos' && method === 'POST') return await manualAdd(dobj, { method, path, query, body }); // guests were refused above
    if (path === '/api/inbox' || path === '/api/inbox/refresh') {
      const fixtures = dobj.env.FIXTURES === 'on';
      const github = { enabled: st.enabled, signed_in: !!dobj.ghUser };
      const verify = repo => verifyRepo(dobj, repo, op);
      if (path === '/api/inbox' && method === 'GET') {
        let persist = false;
        const due = (s.jobs || []).filter(j => j.status === 'queued' && j.kind === 'inbox-refresh' && Date.parse(j.run_after) <= dobj.now());
        for (const j of due) { await refreshInbox(s, dobj.deps(), { repoId: j.repo_id, nowMs: dobj.now(), fixtures, verify, guest }).catch(() => {}); persist = true; }
        return out(200, { ...inboxView(s, { all: query.get('state') === 'all', fixtures, github, withheld: dobj.withheld }), ...partialFields(dobj.withheld) }, persist || !!dobj.ghDirty);
      }
      if (path === '/api/inbox/refresh' && method === 'POST') {
        const repoId = isObj(body) && body.repo_id != null ? String(body.repo_id) : null;
        const r = await refreshInbox(s, dobj.deps(), { repoId, nowMs: dobj.now(), fixtures, verify, guest });
        return out(200, { ...r, ...inboxView(s, { fixtures, github, withheld: dobj.withheld }), ...partialFields(dobj.withheld) }, true);
      }
      fail(405, 'method_not_allowed', `${method} is not allowed on ${path}.`);
    }
    // Protected domain operations on GitHub-connected repos (link, import, review, re-review, diff, export,
    // decisions, evidence, AI): re-check account + repo membership first (cached <= 5 minutes).
    const repo = protectedRepo(s, method, path, body);
    if (repo) {
      if (guest) fail(403, 'repo_access_revoked', `${repo.full_name} is connected via GitHub; sign in with GitHub to use it.`);
      await verifyRepo(dobj, repo, op);
    }
    if (!guest) for (const named of namedRepos(s, method, path, body)) await verifyNamed(dobj, named, op); // 11459 c
    // KAN-146 11598: a direct route whose content was withheld above (unconfirmed visibility or identity) answers
    // without it; lists answer with the withheld repositories left out (index.js passes dobj.withheld on).
    if (dobj.withheld && restrictedTarget(s, method, path, body, restrictedSets(s, dobj.withheld))) {
      throw withheldError(s, method, path, body, dobj.withheld) || new GhError(503, 'repo_visibility_unverified', VIS_UNVERIFIED_MESSAGE); // e.g. 403 identity, 503 rate limited
    }
    return null;
  } catch (e) {
    if (e instanceof GhError || e instanceof PublishError) return { ...errOut(e), persist: !!dobj.ghDirty };
    throw e;
  }
}

// KAN-152: runs due automatic re-reviews (called from the workspace DO alarm, never from a page load). Each job
// runs the same re-review as the button, as a synthetic actor, after the same repo/account check. It never runs
// AI review. Returns true when state changed.
export async function runAutoJobs(dobj) {
  const s = dobj.state;
  let changed = false;
  for (const job of dueAutoJobs(s, dobj.now())) {
    changed = true;
    dobj.visChecks = new Map(); dobj.visCalls = 0; // 11459 c / 11607: each job rechecks, nothing reused
    const base = dobj.deps();
    const q = s.requests.find(x => x.id === job.request_id);
    const cur = q && [...q.links].reverse().find(l => l.pr && linkKey(l) === job.pr_key);
    if (!q || !cur) { cancelAutoJob(s, base, job, 'The request or its link no longer exists.'); continue; }
    // 11283: recheck the approved version and the link before running; a change since queueing cancels the job.
    if (q.approved_version !== job.version) { cancelAutoJob(s, base, job, `v${q.approved_version} is approved now (queued against v${job.version}). Link the PR again to review it against v${q.approved_version}.`); continue; }
    if (cur.version !== job.version) { cancelAutoJob(s, base, job, `The PR is now linked to v${cur.version} (queued against v${job.version}).`); continue; }
    const repo = s.repos.find(r => r.id === job.repo_id);
    let result;
    try {
      if (!repo || repoStatus(repo) !== 'active') fail(403, 'repo_access_revoked', 'The repository is no longer connected. Reconnect it from Repositories.');
      await verifyRepo(dobj, repo, { tokenFails: new Map() }); // 11646: this job's own token-renewal failures
      const deps = { ...dobj.deps(), user: { id: AUTO_ACTOR, name: 'Cadence (automatic)' } };
      const res = await route(s, { method: 'POST', path: `/api/requests/${q.id}/links/${cur.id}/rereview`, body: {}, query: new URLSearchParams() }, deps);
      if (res.status === 201) result = { review: s.reviews.find(r => r.id === res.json.review.id), head_sha: res.json.head_sha };
      else if (res.status === 200) result = { unchanged: true, review_id: res.json.review ? res.json.review.id : null, head_sha: res.json.head_sha };
      else result = { error: { status: res.status, code: res.json?.error?.code, message: res.json?.error?.message } };
    } catch (e) {
      if (e && Number.isInteger(e.status) && typeof e.code === 'string') result = { error: { status: e.status, code: e.code, message: e.message } };
      else result = { error: { status: 500, code: 'internal', message: 'Unexpected error while re-reviewing.' } };
    }
    settleAutoJob(s, base, job, result, dobj.now());
  }
  return changed;
}

// /api/session additions (the domain answers the rest).
export function decorateSession(dobj, json) {
  const st = authStatus(dobj.env);
  if (st.problems.length) console.warn('cadence GitHub sign-in misconfigured:', st.problems.join(', '));
  const on = st.enabled;
  const signedIn = on && !!dobj.ghUser;
  const access = accessPolicy(dobj.env); // KAN-132: allowlist; staging or production without one is closed
  json.auth = {
    github: on && access.closed ? 'restricted' : st.state, signed_in: signedIn,
    login_url: on && !signedIn && !access.closed ? '/auth/github/login' : null,
    install_url: on && signedIn && dobj.env.GITHUB_APP_SLUG ? '/auth/github/install' : null,
    logout_url: signedIn ? '/auth/logout' : null,
  };
  json.access = access.restricted ? 'restricted' : 'open';
  const copy = accessCopy(dobj.env); // KAN-146 C2: production says "private beta", staging keeps its text
  json.access_label = access.restricted ? copy.label : null;
  json.access_message = copy.message; // the not_allowed bounce text for this environment
  json.ai_beta_off = betaNoAi(dobj.env); // KAN-146 C1: the UI shows "Beta — AI review off" from the first paint
  json.github_write = writeEnabled(dobj.env) && on && !!dobj.ghUser; // KAN-150: the UI offers Publish to GitHub only when true
  const u = dobj.state.github?.user;
  if (signedIn && u) {
    json.user = { id: 'gh:' + u.id, login: u.login, name: u.name, kind: 'github' };
    json.workspace = { ...json.workspace, name: `${u.login} (GitHub)`, kind: 'github' };
  } else if (dobj.env.CADENCE_ENV === 'production' && dobj.env.FIXTURES !== 'on') { // KAN-146: no sample data in production
    json.user = { ...json.user, name: 'Guest' };
    json.workspace = { ...json.workspace, kind: 'guest', demo: false, label: PROD_GUEST_LABEL, retention_hours: GUEST_TTL_HOURS };
  } else json.workspace = { ...json.workspace, kind: 'guest', demo: true, label: DEMO_LABEL, retention_hours: GUEST_TTL_HOURS }; // ruling E
  return json;
}

// ---------- index Durable Object (idFromName("index")) ----------
export async function handleIndex(dobj, request) {
  const storage = dobj.ctx.storage;
  const path = new URL(request.url).pathname;
  let b;
  try { b = JSON.parse(await request.text()); } catch { b = null; }
  const j = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
  if (request.method !== 'POST' || !isObj(b)) return j(400, errorBody('bad_index', 'Bad index call.'));
  if (path === '/index/register') {
    const w = String(b.workspace || '');
    if (!/^gh:[1-9]\d{0,15}$/.test(w) || !Array.isArray(b.installation_ids) || !b.installation_ids.every(posInt)) return j(400, errorBody('bad_index', 'Bad register call.'));
    const prev = (await storage.get('ws:' + w)) || [];
    const next = [...new Set(b.installation_ids)];
    for (const id of prev.filter(x => !next.includes(x))) {
      const l = ((await storage.get('inst:' + id)) || []).filter(x => x !== w);
      if (l.length) await storage.put('inst:' + id, l); else await storage.delete('inst:' + id);
    }
    for (const id of next.filter(x => !prev.includes(x))) {
      const l = (await storage.get('inst:' + id)) || [];
      if (!l.includes(w)) await storage.put('inst:' + id, [...l, w]);
    }
    await storage.put('ws:' + w, next);
    return j(200, { ok: true });
  }
  // Two phases (senior 11176, webhook delivery failures): /index/route only reads (dedupe check + targets);
  // /index/done marks the delivery seen and applies index changes, and the Worker calls it only after every
  // workspace acknowledged the event (senior 11199). A failed delivery is therefore never remembered, and a
  // manual redelivery of the same X-GitHub-Delivery (GitHub does not redeliver failed webhooks automatically)
  // is processed; workspaces dedupe on their own, so a partial fan-out is applied exactly once per workspace.
  if (path === '/index/route') {
    const seen = (await storage.get('deliveries')) || [];
    if (seen.includes(b.delivery)) return j(200, { duplicate: true, workspaces: [] });
    const ws = posInt(b.installation_id) ? (await storage.get('inst:' + b.installation_id)) || [] : [];
    return j(200, { duplicate: false, workspaces: ws });
  }
  if (path === '/index/done') {
    const seen = (await storage.get('deliveries')) || [];
    if (!seen.includes(b.delivery)) {
      seen.push(b.delivery);
      if (seen.length > INDEX_DELIVERIES_CAP) seen.splice(0, seen.length - INDEX_DELIVERIES_CAP);
      await storage.put('deliveries', seen);
    }
    const ws = posInt(b.installation_id) ? (await storage.get('inst:' + b.installation_id)) || [] : [];
    if (b.event === 'installation' && b.action === 'deleted' && ws.length) {
      await storage.delete('inst:' + b.installation_id);
      for (const w of ws) await storage.put('ws:' + w, ((await storage.get('ws:' + w)) || []).filter(x => x !== b.installation_id));
    }
    return j(200, { ok: true });
  }
  return j(404, errorBody('not_found', 'No such index call.'));
}

// ---------- Worker side: POST /api/github/webhook ----------
export const WEBHOOK_REDELIVER_MESSAGE = "Delivery failed; redeliver from the GitHub App's Advanced → Recent Deliveries after fixing the cause.";
export async function handleWebhook(request, env, readBody, respond) {
  if (!authEnabled(env)) return respond(404, errorBody('not_found', 'No such API endpoint.'));
  if (request.method !== 'POST') return respond(405, errorBody('method_not_allowed', 'Use POST.'));
  const raw = await readBody(request);
  if (raw === null) return respond(413, errorBody('body_too_large', 'Webhook body is too large.'));
  if (!(await verifyWebhookSignature(env.GITHUB_WEBHOOK_SECRET, raw, request.headers.get('x-hub-signature-256')))) {
    return respond(401, errorBody('bad_signature', 'X-Hub-Signature-256 does not match.'));
  }
  const eventName = request.headers.get('x-github-event') || '';
  const delivery = request.headers.get('x-github-delivery') || '';
  if (!/^[A-Za-z0-9-]{1,100}$/.test(delivery) || !/^[a-z_]{1,60}$/.test(eventName)) return respond(400, errorBody('bad_delivery', 'Missing X-GitHub-Event or X-GitHub-Delivery.'));
  let payload;
  try { payload = JSON.parse(raw); } catch { return respond(400, errorBody('bad_json', 'The body is not valid JSON.')); }
  if (eventName === 'ping') return respond(200, { ok: true, pong: true });
  const msg = slimWebhook(eventName, payload, delivery);
  if (!msg || !msg.installation_id) return respond(202, { ok: true, ignored: true });
  const routed = await indexCall(env, '/index/route', { delivery, installation_id: msg.installation_id, event: msg.event, action: msg.action });
  if (routed.duplicate) return respond(200, { ok: true, duplicate: true });
  const n = { applied: 0, noop: 0, duplicate: 0 }; let failed = 0;
  for (const w of routed.workspaces || []) {
    if (!/^gh:[1-9]\d{0,15}$/.test(w)) continue;
    const stub = env.WORKSPACE.get(env.WORKSPACE.idFromName(w));
    // Success only on HTTP 2xx with an explicit ack (senior 11199); any other status (4xx incl. 413, 5xx),
    // a missing, garbled or unknown ack, or a thrown fetch fails this workspace.
    let ack = null;
    try {
      const r = await stub.fetch(new Request('https://workspace.internal/internal/github/webhook', {
        method: 'POST', headers: { 'x-cadence-workspace': await publicWorkspaceId(w), 'x-cadence-gh-user': w.slice(3), 'content-type': 'application/json' }, body: JSON.stringify(msg),
      }));
      if (r.status >= 200 && r.status < 300) { const b = await r.json().catch(() => null); if (isObj(b) && Object.hasOwn(n, b.ack)) ack = b.ack; }
    } catch (e) { console.error('cadence webhook workspace error', safeName(e)); }
    if (ack) n[ack]++; else failed++;
  }
  const delivered = n.applied + n.noop + n.duplicate;
  // Any workspace failed: answer 503 (it shows in the App's Recent Deliveries) and do not mark the delivery
  // seen, so the operator's redelivery is processed. GitHub does not redeliver on its own. Ids only in the log.
  if (failed) {
    console.error(`cadence webhook delivery_failed ${delivery} failed=${failed}`);
    return respond(503, { ...errorBody('delivery_failed', WEBHOOK_REDELIVER_MESSAGE), failed, delivered });
  }
  await indexCall(env, '/index/done', { delivery, installation_id: msg.installation_id, event: msg.event, action: msg.action });
  return respond(200, { ok: true, delivered, applied: n.applied, noop: n.noop, duplicates: n.duplicate });
}
