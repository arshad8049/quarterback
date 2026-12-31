// Quarterback Cadence domain logic (CONTRACT.md, schema v1). Pure and storage-agnostic:
// route(state, {method, path, body}, deps) mutates `state` in place and returns a response
// description ({status, json} or {status, text, contentType}). deps = {now(), randomId(),
// fetchGitHub(url, accept), fixtures:boolean, env}. No secrets, no PR code execution.

import { analyzeDiff, parsePatch, DIFF_LIMIT } from './diffrules.js';
import { safeName } from './log.js';
import { INVOICE_JS_DIFF } from '../fixtures/invoice-js.js';
import { aiRoutes, runningFreshFn } from './ai/routes.js';
import * as INS from './insights.js';
import { INVOICE_JS_FIX_DIFF } from '../fixtures/invoice-js-fix.js';
import * as RR from './rereview.js';
import * as TC from './testcheck.js';
import { pageOf } from './paging.js'; // KAN-142 ruling D: ?limit&cursor on list endpoints
import * as EV from './evidence.js';
import * as SC from './scope.js';
import { autoStatusFor, resetAutoWork } from './autoreview.js'; // KAN-152: automatic re-review status per PR
import { isPrivate, QUARANTINED } from './private-policy.js'; // KAN-149: the single privacy gate (not enabled)
import { reconnectDecision, nextGeneration, heldRecords, validRepoId, NO_ID_MESSAGE, OTHER_REPO_MESSAGE, RECONNECT_OTHER_MESSAGE, SUPERSEDED, isLegacyUnbound, supersedeLegacy, LEGACY_READD_NOTICE, linkIdentity, LINK_UNBOUND_MESSAGE, LINK_OTHER_MESSAGE } from './quarantine.js'; // KAN-149 11459 a, 11469, 11475

export const SCHEMA_VERSION = 1;
// KAN-152 11324: a reset drops the GitHub inbox (PR titles, authors, SHAs) and its refresh times; the signed-in user,
// installations and delivery ids (dedupe only, no content) stay.
function resetInbox(g) { g.inbox = {}; g.refreshed_at = {}; }
export const USER = Object.freeze({ id: 'guest', name: 'Guest (staging)' });
// Who acts: deps.user.id (the GitHub login when signed in, KAN-135), else the guest user.
export const actor = deps => (deps && deps.user && typeof deps.user.id === 'string' && deps.user.id) || USER.id;
export const RETRO_LABEL = 'Retrospective — written after the change';
export const PR_BODY_LABEL = "PR description (author's, not pre-change intent)";
export const FIXTURE_FINDING_LABEL = 'Fixture — shows the AI finding format; no model was called';
export const AI_DISABLED = 'AI review is disabled until paid inference is approved.';
export const RULE_FINDING_LABEL = 'Rule (heuristic) — matched by keywords';
const EVENTS_CAP = 200;
const HUMAN_STATES = ['open', 'supported', 'gap', 'not-applicable'];
const ID_RE = { req: /^req_[a-z2-7]{12}$/, rev: /^rev_[a-z2-7]{12}$/, lnk: /^lnk_[a-z2-7]{12}$/, repo: /^repo_[a-z2-7]{12}$/ };
const SHA40 = /^[0-9a-f]{40}$/;

// ---------- errors / responses ----------
class HttpError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const fail = (status, code, message) => { throw new HttpError(status, code, message); };
const ok = (json, status = 200) => ({ status, json });
export const errorBody = (code, message) => ({ error: { code, message } });

// ---------- small utils ----------
export function canonicalJson(v) {
  if (Array.isArray(v)) return '[' + v.map(canonicalJson).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => JSON.stringify(k) + ':' + canonicalJson(v[k])).join(',') + '}';
  return JSON.stringify(v);
}
export async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
// allowed_paths (ruling 11175) is part of the digest only when declared, so older digests are unchanged.
export async function versionDigest({ description, criteria, exclusions, allowed_paths }) {
  return 'sha256:' + await sha256Hex(canonicalJson({ description, criteria: criteria.map(c => ({ id: c.id, text: c.text })), exclusions,
    allowed_paths: Array.isArray(allowed_paths) && allowed_paths.length ? allowed_paths : undefined }));
}

const SECRET = [
  /sk-ant-[A-Za-z0-9_-]{8,}/g, /\bsk-[A-Za-z0-9]{20,}/g, /\bgh[pousr]_[A-Za-z0-9]{20,}/g, /github_pat_[A-Za-z0-9_]{20,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g, /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, /Bearer\s+[A-Za-z0-9._~+/=-]{12,}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/g,
];
const PATHS = [
  /(?:\/Users|\/home|\/root|\/workspaces|\/private\/var|\/tmp|\/var\/folders)\/[^\s"'`<>)\]]*/g,
  /~\/[^\s"'`<>)\]]*/g, /\b[A-Za-z]:\\[^\s"'`<>]*/g,
];
export function scrub(value, max = 2000) {
  if (value == null) return null;
  let s = String(value);
  for (const re of SECRET) s = s.replace(re, '<secret>');
  for (const re of PATHS) s = s.replace(re, '<path>');
  return s.length > max ? s.slice(0, max) + '…' : s;
}

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
function str(v, field, { min = 0, max = 20000, optional = false } = {}) {
  if (v === undefined || v === null) {
    if (optional) return undefined;
    fail(400, 'invalid_input', `${field} is required.`);
  }
  if (typeof v !== 'string') fail(400, 'invalid_input', `${field} must be a string.`);
  const t = v.trim();
  if (t.length < min) fail(400, 'invalid_input', min === 1 ? `${field} must not be empty.` : `${field} must be at least ${min} characters.`);
  if (t.length > max) fail(400, 'invalid_input', `${field} must be at most ${max} characters.`);
  return t;
}
function body(b) { if (!isObj(b)) fail(400, 'invalid_input', 'Send a JSON object body.'); return b; }
function findOr404(list, id, kind, label) {
  const x = ID_RE[kind].test(String(id)) ? list.find(e => e.id === id) : null;
  if (!x) fail(404, `${label}_not_found`, `No ${label.replace('_', ' ')} with id ${String(id).slice(0, 40)} in this workspace.`);
  return x;
}
const short = sha => String(sha || '').slice(0, 7);

// ---------- state ----------
export function newState(workspaceId, createdAt) {
  return {
    schema_version: SCHEMA_VERSION,
    workspace: { schema_version: SCHEMA_VERSION, id: workspaceId, name: 'Workspace', created_at: createdAt },
    repos: [], requests: [], reviews: [], events: [], diffs: {},
  };
}
function event(state, deps, type, ref, detail) {
  state.events.unshift({ at: deps.now(), type, ref, detail: scrub(detail, 300) });
  if (state.events.length > EVENTS_CAP) state.events.length = EVENTS_CAP;
}
const newId = (deps, prefix) => prefix + '_' + deps.randomId();

// ---------- PR URLs ----------
export function parsePrUrl(s) {
  if (typeof s !== 'string' || s.length > 500) return null;
  const t = s.trim();
  let m = t.match(/^fixture:([a-z0-9][a-z0-9-]{0,49})#([1-9]\d{0,8})$/);
  if (m) return { kind: 'fixture', name: m[1], number: Number(m[2]), url: `fixture:${m[1]}#${m[2]}` };
  m = t.match(/^https:\/\/github\.com\/([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9._-]{1,100})\/pull\/([1-9]\d{0,9})(?:\/(?:files|commits|checks))?\/?(?:[?#][^\s]*)?$/);
  if (!m || m[2] === '.' || m[2] === '..') return null;
  const number = Number(m[3]);
  if (!Number.isSafeInteger(number) || number > 2147483647) return null;
  return { kind: 'github', owner: m[1], repo: m[2], number, url: `https://github.com/${m[1]}/${m[2]}/pull/${number}` };
}

// ---------- GitHub (public repositories) ----------
// deps.fetchGitHub decides the credentials: unauthenticated only in guest workspaces (which ruling E keeps off real
// GitHub anyway); in a signed-in workspace an installation token or the user's own token (github.js, KAN-143).
const GH_JSON = 'application/vnd.github+json';
const GH_DIFF = 'application/vnd.github.diff';

async function ghFetch(deps, url, accept, notFoundCode, what) {
  let r;
  try { r = await deps.fetchGitHub(url, accept); }
  catch (e) {
    if (e && Number.isInteger(e.status) && typeof e.code === 'string') fail(e.status, e.code, e.message); // e.g. github_reauth_required
    fail(502, 'github_unreachable', 'Could not reach api.github.com. Try again shortly.');
  }
  const remaining = r.headers.get('x-ratelimit-remaining');
  if (r.status === 429 || (r.status === 403 && (remaining === '0' || r.headers.get('retry-after')))) {
    const reset = Number(r.headers.get('x-ratelimit-reset'));
    const when = Number.isFinite(reset) && reset > 0 ? ' after ' + new Date(reset * 1000).toISOString().slice(11, 16) + ' UTC' : ' later';
    fail(503, 'github_rate_limited', deps.user
      ? `GitHub's API rate limit for your GitHub account is exhausted. Try again${when}.`
      : `GitHub's public API rate limit is exhausted for this server (unauthenticated access only). Try again${when}.`);
  }
  if (r.status === 404 || r.status === 410 || r.status === 451)
    fail(404, notFoundCode, `GitHub has no public ${what}. Private repositories are not supported yet.`);
  if (r.status === 403) fail(502, 'github_forbidden', `GitHub refused access to the ${what} (403).`);
  if (r.status === 406 || r.status === 422) fail(422, 'github_unprocessable', `GitHub could not produce the ${what} (${r.status}); it may be too large.`);
  if (r.status < 200 || r.status >= 300) fail(502, 'github_error', `GitHub returned ${r.status} for the ${what}.`);
  const len = Number(r.headers.get('content-length'));
  if (len > DIFF_LIMIT) fail(413, 'github_too_large', `The ${what} is larger than 1 MiB.`);
  const text = await r.text();
  if (text.length > DIFF_LIMIT) fail(413, 'github_too_large', `The ${what} is larger than 1 MiB.`);
  if (accept === GH_DIFF) return text;
  try { return JSON.parse(text); } catch { fail(502, 'github_error', `GitHub returned unreadable JSON for the ${what}.`); }
}

const ghPullUrl = p => `https://api.github.com/repos/${p.owner}/${p.repo}/pulls/${p.number}`;

async function fetchGitHubPr(deps, p) {
  const j = await ghFetch(deps, ghPullUrl(p), GH_JSON, 'pr_not_found', `pull request ${p.owner}/${p.repo}#${p.number}`);
  const head = j?.head?.sha, base = j?.base?.sha;
  if (!SHA40.test(head || '') || !SHA40.test(base || '')) fail(502, 'github_error', 'GitHub returned a pull request without head/base commits.');
  if (isPrivate(j?.base?.repo)) fail(422, 'private_repo_unsupported', 'Private repositories are not supported yet: Cadence connects public repositories only.');
  // KAN-146 11607 ruling 2: every new link is bound to the numeric GitHub id of the PR's base repository. Without a
  // valid id there is nothing to bind, so nothing is linked.
  if (!validRepoId(j?.base?.repo?.id)) fail(502, 'github_error', `GitHub returned pull request ${p.owner}/${p.repo}#${p.number} without its repository's id. Nothing was linked.`);
  const int = v => (Number.isSafeInteger(v) && v >= 0 ? v : 0);
  return {
    github_repo_id: j.base.repo.id,
    pr: {
      owner: p.owner, repo: p.repo, number: p.number, url: p.url,
      title: scrub(typeof j.title === 'string' ? j.title : `PR #${p.number}`, 300),
      head_sha: head, base_sha: base,
      state: j.merged || j.merged_at ? 'merged' : (j.state === 'closed' ? 'closed' : 'open'),
      additions: int(j.additions), deletions: int(j.deletions), changed_files: int(j.changed_files),
      author_login: typeof j?.user?.login === 'string' ? j.user.login.slice(0, 100) : null,
    },
    body: typeof j.body === 'string' ? j.body.slice(0, 65536) : '',
  };
}

// ---------- fixtures ----------
const FIXTURE_FILES = parsePatch(INVOICE_JS_DIFF);
// Labelled fixture revisions (KAN-140): head 1 is the original PR, head 2 the simulated "fix push"
// (Math.floor reverted to Math.round, test.skip back to test). POST /api/fixtures/push advances it.
const FIXTURE_REVISIONS = {
  'invoice-js#1': [
    { n: 1, head_sha: '8c27db94e1f0a3b5c6d7e8f90a1b2c3d4e5f6a7b', diff: INVOICE_JS_DIFF },
    { n: 2, head_sha: '3f9a1c2b7d4e6f8091a2b3c4d5e6f708192a3b4c', diff: INVOICE_JS_FIX_DIFF },
  ],
};
const fixtureRevision = (state, key) => {
  const revs = FIXTURE_REVISIONS[key];
  const n = Math.min((state?.fixture_heads || {})[key] || 1, revs.length);
  return revs[n - 1];
};
const FIXTURE_PRS = {
  'invoice-js#1': {
    pr: {
      owner: 'fixture', repo: 'invoice-js', number: 1, url: 'fixture:invoice-js#1',
      title: 'Add shipping to invoice totals (fixture)',
      head_sha: '8c27db94e1f0a3b5c6d7e8f90a1b2c3d4e5f6a7b', base_sha: 'b0278a8d2c4e6f8a0b1c3d5e7f9a2b4c6d8e0f13',
      state: 'open',
      additions: FIXTURE_FILES.reduce((n, f) => n + f.plus, 0),
      deletions: FIXTURE_FILES.reduce((n, f) => n + f.minus, 0),
      changed_files: FIXTURE_FILES.length,
      author_login: 'fixture-author',
    },
    body: 'Adds a shipping charge to invoice totals. (Fixture PR description.)',
    diff: INVOICE_JS_DIFF,
  },
};
export const FIXTURE_REQUEST = {
  title: 'Add shipping without changing tax rounding',
  description: 'Add a shipping charge to invoice totals without changing how tax is computed or rounded. (Fixture scenario.)',
  criteria: [
    'Orders over $50 ship free; otherwise shipping is $5.99.',
    'Tax is computed on the item subtotal only and rounded half-up to the cent (unchanged behaviour).',
    'Existing tests keep running; none are skipped.',
  ],
  exclusions: ['No change to currency formatting.'],
};

async function resolvePr(deps, p, state = null) {
  if (p.kind === 'fixture') {
    if (!deps.fixtures) fail(403, 'fixtures_disabled', 'Fixture data is disabled in this environment.');
    const key = `${p.name}#${p.number}`;
    const f = FIXTURE_PRS[key];
    if (!f) fail(404, 'fixture_not_found', `No fixture pull request ${p.url}.`);
    const rev = fixtureRevision(state, key);
    const files = parsePatch(rev.diff);
    return {
      pr: { ...f.pr, head_sha: rev.head_sha, additions: files.reduce((n, x) => n + x.plus, 0), deletions: files.reduce((n, x) => n + x.minus, 0), changed_files: files.length },
      body: f.body, source: 'fixture', fixture: true,
    };
  }
  const g = await fetchGitHubPr(deps, p);
  return { ...g, source: 'github-public', fixture: false };
}
// KAN-146 11607 ruling 2: the identity a new GitHub link records, and the check that it is the repository the request
// (or the active record holding that name) is bound to.
const bindOf = resolved => (resolved.fixture || !validRepoId(resolved.github_repo_id) ? {} : { github_repo_id: resolved.github_repo_id });
function checkBinding(state, q, resolved) {
  if (resolved.fixture) return;
  const full = `${resolved.pr.owner}/${resolved.pr.repo}`.toLowerCase();
  const own = q && q.repo_id ? state.repos.find(r => r.id === q.repo_id) : null;
  const named = state.repos.find(r => (r.status || 'active') === 'active' && (r.source === 'github-app' || r.source === 'github-public') && r.full_name.toLowerCase() === full);
  for (const rec of [own, named]) {
    if (rec && rec.full_name.toLowerCase() === full && validRepoId(rec.github_repo_id) && rec.github_repo_id !== resolved.github_repo_id) fail(409, 'conflict', OTHER_REPO_MESSAGE(rec.full_name));
  }
}
// An existing link's later revisions (re-review, retrospective re-link) must still come from the repository the link
// is bound to; an unbound legacy link is never rebound from today's answer for its name.
function checkSameRepo(state, q, cur, resolved) {
  if (resolved.fixture || cur.source === 'fixture' || cur.fixture) return;
  const bound = linkIdentity(state, q, cur);
  if (!bound) fail(403, 'link_identity_unbound', LINK_UNBOUND_MESSAGE);
  if (bound !== resolved.github_repo_id) fail(403, 'repo_access_revoked', LINK_OTHER_MESSAGE);
}
const prKey = pr => `${pr.owner}/${pr.repo}#${pr.number}`.toLowerCase();

// ---------- requests ----------
function maxCriterionNumber(request) {
  let n = 0;
  for (const v of request?.versions || []) for (const c of v.criteria) n = Math.max(n, Number(c.id.slice(1)));
  return n;
}
function normCriteria(input, request) {
  if (!Array.isArray(input)) fail(400, 'invalid_input', 'criteria must be an array.');
  if (input.length < 1) fail(400, 'invalid_input', 'Add at least one criterion.');
  if (input.length > 50) fail(400, 'invalid_input', 'At most 50 criteria.');
  const known = new Set((request?.versions || []).flatMap(v => v.criteria.map(c => c.id)));
  let next = maxCriterionNumber(request);
  const seen = new Set();
  const out = [];
  for (const c of input) {
    let id = null, text;
    if (typeof c === 'string') text = c;
    else if (isObj(c)) {
      text = c.text;
      if (c.id !== undefined && c.id !== null) {
        if (typeof c.id !== 'string' || !/^C[1-9]\d{0,3}$/.test(c.id) || !known.has(c.id)) fail(400, 'invalid_input', `Unknown criterion id ${String(c.id).slice(0, 20)}.`);
        id = c.id;
      }
    } else fail(400, 'invalid_input', 'Each criterion must be a string or {id, text}.');
    text = str(text, 'Criterion text', { min: 1, max: 1000 });
    if (id && seen.has(id)) fail(400, 'invalid_input', `Criterion id ${id} appears twice.`);
    out.push({ id, text });
    if (id) seen.add(id);
  }
  for (const c of out) if (!c.id) { do next++; while (seen.has('C' + next)); c.id = 'C' + next; seen.add(c.id); }
  return out;
}
function normExclusions(input) {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) fail(400, 'invalid_input', 'exclusions must be an array of strings.');
  if (input.length > 50) fail(400, 'invalid_input', 'At most 50 exclusions.');
  return input.map(e => { if (typeof e !== 'string') fail(400, 'invalid_input', 'exclusions must be strings.'); return e.trim(); })
    .filter(Boolean).map(e => { if (e.length > 500) fail(400, 'invalid_input', 'Each exclusion must be at most 500 characters.'); return e; });
}
function normAllowed(input, fallback = []) {
  if (input === undefined) return [...fallback];
  const r = SC.normAllowedPaths(input);
  if (r.error) fail(400, 'invalid_input', r.error);
  return r.paths;
}
async function makeVersion(deps, n, description, criteria, exclusions, allowed_paths = []) {
  const v = { n, description, criteria, exclusions, allowed_paths, author: actor(deps), created_at: deps.now(), digest: null, approved_at: null, approved_by: null };
  v.digest = await versionDigest(v);
  return v;
}
const latest = q => q.versions[q.versions.length - 1];
function requestStatus(q) {
  const l = latest(q);
  if (q.approved_version == null) return 'awaiting-approval';
  if (q.approved_version < l.n) return 'edited-since-approval';
  return q.links.length ? 'linked' : 'approved';
}
function requestSummary(state, q) {
  return {
    id: q.id, title: q.title, repo_id: q.repo_id, mode: q.mode, origin: originOf(q), label: q.label, fixture: q.fixture,
    created_at: q.created_at, created_by: q.created_by, approved_version: q.approved_version, archived: q.archived,
    latest_version: latest(q), version_count: q.versions.length, links_count: q.links.length,
    reviews_count: state.reviews.filter(r => r.request_id === q.id).length, status: requestStatus(q),
  };
}
// Ruling 11175 B: where a request came from is fixed at creation and never changes.
const originOf = q => q.origin || (q.mode === 'retrospective' ? 'retrospective' : 'pre-coding');
function markStale(state, deps, pred, reason) {
  for (const r of state.reviews) if (!r.stale && pred(r)) {
    r.stale = true; r.stale_reason = typeof reason === 'function' ? reason(r) : reason;
    event(state, deps, 'review.stale', r.id, r.stale_reason);
  }
}

async function createRequest(state, deps, b, { fixture = false } = {}) {
  b = body(b);
  const title = str(b.title, 'title', { min: 1, max: 200 });
  const description = str(b.description ?? '', 'description', { max: 20000 });
  let repo_id = null;
  if (b.repo_id !== undefined && b.repo_id !== null) repo_id = findOr404(state.repos, b.repo_id, 'repo', 'repo').id;
  const criteria = normCriteria(b.criteria, null);
  const exclusions = normExclusions(b.exclusions);
  const allowed = normAllowed(b.allowed_paths);
  // KAN-152 M3: "drafted" marks a v1 the user saved from a model draft (metadata only, not in the digest).
  if (b.source !== undefined && b.source !== 'drafted') fail(400, 'invalid_input', 'source may only be "drafted".');
  const q = {
    id: newId(deps, 'req'), title, repo_id, mode: 'pre-coding', origin: 'pre-coding', label: null, fixture,
    created_at: deps.now(), created_by: actor(deps),
    versions: [b.source === 'drafted' ? { ...(await makeVersion(deps, 1, description, criteria, exclusions, allowed)), source: 'drafted' } : await makeVersion(deps, 1, description, criteria, exclusions, allowed)],
    approved_version: null, links: [], archived: false,
  };
  state.requests.unshift(q);
  event(state, deps, 'request.created', q.id, q.title);
  return q;
}

async function addVersion(state, deps, id, b) {
  b = body(b);
  const description = str(b.description ?? '', 'description', { max: 20000 });
  const q0 = findOr404(state.requests, id, 'req', 'request');
  const criteria = normCriteria(b.criteria, q0);
  const exclusions = normExclusions(b.exclusions);
  const allowed = normAllowed(b.allowed_paths, latest(q0).allowed_paths || []); // omitted: kept from the latest version
  const n = latest(q0).n + 1;
  const v = await makeVersion(deps, n, description, criteria, exclusions, allowed);
  const q = findOr404(state.requests, id, 'req', 'request'); // re-read after await
  if (latest(q).n + 1 !== n) fail(409, 'conflict', 'The request changed meanwhile. Reload and try again.');
  if (v.digest === latest(q).digest) fail(409, 'no_change', 'Nothing changed: this matches the latest version.');
  q.versions.push(v);
  markStale(state, deps, r => r.request_id === q.id && r.version < n, `Request edited: version ${n} supersedes version ${n - 1}; coverage of the older version is invalidated.`);
  event(state, deps, 'request.version', q.id, `Version ${n} saved (unapproved)`);
  return q;
}

function approveVersion(state, deps, id, b) {
  b = body(b);
  const q = findOr404(state.requests, id, 'req', 'request');
  if (!Number.isInteger(b.version) || b.version < 1) fail(400, 'invalid_input', 'version must be a positive integer.');
  const l = latest(q);
  if (b.version > l.n) fail(404, 'version_not_found', `Version ${b.version} does not exist.`);
  if (b.version !== l.n) fail(409, 'not_latest', `Only the latest version (${l.n}) can be approved.`);
  if (!l.criteria.length) fail(409, 'no_criteria', 'Add at least one criterion before approving.');
  if (q.approved_version === l.n) return q;
  l.approved_at = deps.now();
  l.approved_by = actor(deps);
  q.approved_version = l.n;
  event(state, deps, 'request.approved', q.id, `Version ${l.n} approved`);
  return q;
}
async function approve(state, deps, id, b) {
  const before = findOr404(state.requests, id, 'req', 'request').approved_version;
  const q = approveVersion(state, deps, id, b);
  const retro = originOf(q) === 'retrospective' && q.approved_version !== before ? await revalidateRetro(state, deps, q.id) : null;
  return { q: findOr404(state.requests, id, 'req', 'request'), retro };
}

// ---------- retrospective re-link (ruling 11175 B) ----------
// On approval of a retrospective request's criteria the imported PR is fetched again. An unchanged head
// is linked to the approved version automatically (no second URL entry); a moved head is recorded in
// request.retro_relink ("head-changed") and linked only through POST /retro-link {head_sha}.
const linkPrRef = l => (l.source === 'fixture'
  ? { kind: 'fixture', name: l.pr.repo, number: l.pr.number, url: l.pr.url }
  : { kind: 'github', owner: l.pr.owner, repo: l.pr.repo, number: l.pr.number, url: l.pr.url });
function importedLink(q) {
  const first = q.links.find(l => l.id === q.imported?.link_id) || q.links[0] || null;
  if (!first) return null;
  return [...q.links].reverse().find(l => prKey(l.pr) === prKey(first.pr)) || first; // newest link of that PR
}
function bindRetro(state, deps, q, cur, pr, resolved, how) {
  const link = { id: newId(deps, 'lnk'), version: q.approved_version, pr, linked_at: deps.now(), linked_by: actor(deps), source: resolved.source, fixture: resolved.fixture, auto_linked: how, revalidated_from: cur.id, ...bindOf(resolved) };
  const older = q.links.filter(l => prKey(l.pr) === prKey(pr) && l.pr.head_sha !== pr.head_sha).map(l => l.id);
  markStale(state, deps, r => older.includes(r.link_id), r => `PR head moved to ${short(pr.head_sha)}; this review covered head ${short(r.head_sha)}.`);
  q.links.push(link);
  q.retro_relink = { status: 'linked', version: q.approved_version, pr_url: pr.url, head_sha: pr.head_sha, previous_head_sha: cur.pr.head_sha, link_id: link.id, how, checked_at: deps.now() };
  event(state, deps, 'link.created', q.id, `${pr.url} @ ${short(pr.head_sha)} bound to version ${link.version} (${how === 'retrospective-revalidated' ? 'imported PR unchanged, linked automatically' : 'new head confirmed'})`);
  return link;
}
async function revalidateRetro(state, deps, id, confirmHead = null) {
  let q = findOr404(state.requests, id, 'req', 'request');
  const cur0 = importedLink(q);
  if (!cur0 || q.approved_version == null) return null;
  const v = q.approved_version;
  const bound = () => q.links.find(l => prKey(l.pr) === prKey(cur0.pr) && l.version === v && !l.superseded_by);
  if (bound()) return { status: 'already-linked', version: v, link_id: bound().id };
  let resolved;
  try { resolved = await resolvePr(deps, linkPrRef(cur0), state); }
  catch (e) {
    if (!(e instanceof HttpError)) throw e;
    q = findOr404(state.requests, id, 'req', 'request');
    q.retro_relink = { status: 'error', version: v, pr_url: cur0.pr.url, code: e.code, message: e.message, checked_at: deps.now() };
    if (confirmHead) throw e;
    return q.retro_relink;
  }
  q = findOr404(state.requests, id, 'req', 'request');
  if (q.approved_version !== v) fail(409, 'conflict', 'The request changed meanwhile. Reload and try again.');
  if (bound()) return { status: 'already-linked', version: v, link_id: bound().id };
  const cur = importedLink(q);
  const pr = resolved.pr;
  checkSameRepo(state, q, cur, resolved);
  const how = confirmHead ? (pr.head_sha === confirmHead ? 'retrospective-confirmed' : null) : (pr.head_sha === cur.pr.head_sha ? 'retrospective-revalidated' : null);
  if (how) { const link = bindRetro(state, deps, q, cur, pr, resolved, how); return { ...q.retro_relink, link }; }
  q.retro_relink = {
    status: 'head-changed', version: v, pr_url: pr.url, head_sha: pr.head_sha, previous_head_sha: cur.pr.head_sha,
    pr: { title: pr.title, additions: pr.additions, deletions: pr.deletions, changed_files: pr.changed_files, state: pr.state }, checked_at: deps.now(),
  };
  event(state, deps, 'request.retro_head_changed', q.id, `Imported PR ${pr.url} moved ${short(cur.pr.head_sha)} → ${short(pr.head_sha)}; confirm to link v${v}`);
  if (confirmHead) fail(409, 'head_changed', `The PR head is now ${short(pr.head_sha)}, not ${short(confirmHead)}. Check the new revision and confirm again.`);
  return q.retro_relink;
}
async function retroLink(state, deps, id, b) {
  b = body(b);
  const q = findOr404(state.requests, id, 'req', 'request');
  if (originOf(q) !== 'retrospective') fail(409, 'not_retrospective', 'Only an imported (retrospective) request re-links its imported PR.');
  if (q.approved_version == null) fail(409, 'not_approved', 'Approve a version of the request before linking a pull request.');
  if (b.head_sha !== undefined && (typeof b.head_sha !== 'string' || !SHA40.test(b.head_sha))) fail(400, 'invalid_input', 'head_sha must be a 40-character commit SHA.');
  const res = await revalidateRetro(state, deps, id, b.head_sha || null);
  const q2 = findOr404(state.requests, id, 'req', 'request');
  if (res && res.status === 'already-linked') return { status: 200, out: { request: q2, link: q2.links.find(l => l.id === res.link_id), retro_link: res } };
  if (res && res.link) return { status: 201, out: { request: q2, link: res.link, retro_link: q2.retro_relink } };
  return { status: 200, out: { request: q2, link: null, retro_link: res } };
}

async function addLink(state, deps, id, b) {
  b = body(b);
  let q = findOr404(state.requests, id, 'req', 'request');
  if (q.approved_version == null) fail(409, 'not_approved', 'Approve a version of the request before linking a pull request.');
  const p = parsePrUrl(b.pr_url);
  if (!p) fail(400, 'bad_pr_url', 'Enter a public GitHub pull request URL like https://github.com/owner/repo/pull/123, or fixture:invoice-js#1.');
  checkRepoMatch(state, q, p);
  const resolved = await resolvePr(deps, p, state);
  q = findOr404(state.requests, id, 'req', 'request');
  if (q.approved_version == null) fail(409, 'not_approved', 'Approve a version of the request before linking a pull request.');
  const pr = resolved.pr;
  checkBinding(state, q, resolved);
  const same = q.links.find(l => prKey(l.pr) === prKey(pr) && l.pr.head_sha === pr.head_sha && l.version === q.approved_version && (l.source === 'fixture' || l.fixture || l.github_repo_id === resolved.github_repo_id));
  if (same) return { q, link: same, created: false };
  const older = q.links.filter(l => prKey(l.pr) === prKey(pr) && l.pr.head_sha !== pr.head_sha).map(l => l.id);
  markStale(state, deps, r => older.includes(r.link_id), r => `PR head moved to ${short(pr.head_sha)}; this review covered head ${short(r.head_sha)}.`);
  const link = { id: newId(deps, 'lnk'), version: q.approved_version, pr, linked_at: deps.now(), linked_by: actor(deps), source: resolved.source, fixture: resolved.fixture, ...bindOf(resolved) };
  q.links.push(link);
  event(state, deps, 'link.created', q.id, `${pr.url} @ ${short(pr.head_sha)} bound to version ${link.version}`);
  return { q, link, created: true };
}
function checkRepoMatch(state, q, p) {
  if (!q.repo_id) return;
  const repo = state.repos.find(r => r.id === q.repo_id);
  if (!repo) return;
  const full = p.kind === 'fixture' ? `fixture/${p.name}` : `${p.owner}/${p.repo}`;
  if (repo.full_name.toLowerCase() !== full.toLowerCase()) fail(409, 'repo_mismatch', `This request is for ${repo.full_name}; the PR is in ${full}.`);
}

async function importPr(state, deps, b) {
  b = body(b);
  const p = parsePrUrl(b.pr_url);
  if (!p) fail(400, 'bad_pr_url', 'Enter a public GitHub pull request URL like https://github.com/owner/repo/pull/123, or fixture:invoice-js#1.');
  const title = str(b.title, 'title', { min: 1, max: 200, optional: true });
  const resolved = await resolvePr(deps, p, state);
  checkBinding(state, null, resolved);
  const full = `${resolved.pr.owner}/${resolved.pr.repo}`.toLowerCase();
  const repo = state.repos.find(r => (r.status || 'active') !== SUPERSEDED && r.full_name.toLowerCase() === full); // 11475: never an older record
  const v = await makeVersion(deps, 1, '', [], []);
  const q = {
    id: newId(deps, 'req'), title: title || (resolved.pr.title || `PR #${p.number}`).slice(0, 200), repo_id: repo ? repo.id : null,
    mode: 'retrospective', origin: 'retrospective', origin_label: RETRO_LABEL, label: RETRO_LABEL, fixture: resolved.fixture,
    created_at: deps.now(), created_by: actor(deps), versions: [v], approved_version: null, links: [], archived: false,
  };
  const link = { id: newId(deps, 'lnk'), version: 1, pr: resolved.pr, linked_at: deps.now(), linked_by: actor(deps), source: resolved.source, fixture: resolved.fixture, ...bindOf(resolved) };
  q.links.push(link);
  q.imported = { pr_url: resolved.pr.url, head_sha: resolved.pr.head_sha, base_sha: resolved.pr.base_sha, link_id: link.id, at: link.linked_at };
  state.requests.unshift(q);
  event(state, deps, 'request.imported', q.id, `${resolved.pr.url} imported (retrospective)`);
  // The PR body is returned for display only and never stored as (or in) the request.
  return { request: q, link, pr_description: { label: PR_BODY_LABEL, text: resolved.body || '' } };
}

// ---------- reviews ----------
function reviewSummary(state, r) {
  const q = state.requests.find(x => x.id === r.request_id);
  const link = q?.links.find(l => l.id === r.link_id);
  const count = s => r.items.filter(i => i.human.state === s).length;
  return {
    id: r.id, request_id: r.request_id, request_title: q?.title ?? null, link_id: r.link_id, pr_url: link?.pr.url ?? null,
    pr_title: link?.pr.title ?? null, version: r.version, head_sha: r.head_sha, created_at: r.created_at, status: r.status,
    stale: r.stale, stale_reason: r.stale_reason, fixture: r.fixture,
    superseded_by: r.superseded_by ?? null, previous_review_id: r.previous_review_id ?? null, finding_changes: RR.reviewView(r).finding_changes ?? null, auto: r.auto ?? null,
    counts: { items: r.items.length, open: count('open'), supported: count('supported'), gap: count('gap'), not_applicable: count('not-applicable'), flags: r.flags.length },
  };
}

async function loadDiff(deps, state, link) {
  const headMoved = now => {
    markStale(state, deps, r => r.link_id === link.id, `PR head moved to ${short(now)}; this review covered head ${short(link.pr.head_sha)}.`);
    fail(409, 'head_moved', `The PR head moved since it was linked (now ${short(now)}, linked ${short(link.pr.head_sha)}). Press Re-review to review the new head, or link the PR again.`);
  };
  if (link.source === 'fixture') {
    if (!deps.fixtures) fail(403, 'fixtures_disabled', 'Fixture data is disabled in this environment.');
    const key = `${link.pr.repo}#${link.pr.number}`;
    if (!FIXTURE_PRS[key]) fail(404, 'fixture_not_found', 'Fixture pull request not found.');
    const cur = fixtureRevision(state, key);
    if (cur.head_sha !== link.pr.head_sha) headMoved(cur.head_sha);
    return { diff: cur.diff, base: link.pr.base_sha };
  }
  const p = { owner: link.pr.owner, repo: link.pr.repo, number: link.pr.number, url: link.pr.url };
  const before = await fetchGitHubPr(deps, p);
  if (before.pr.head_sha !== link.pr.head_sha) headMoved(before.pr.head_sha);
  const diff = await ghFetch(deps, ghPullUrl(p), GH_DIFF, 'pr_not_found', `diff for ${p.owner}/${p.repo}#${p.number}`);
  const after = await fetchGitHubPr(deps, p);
  if (after.pr.head_sha !== link.pr.head_sha) headMoved(after.pr.head_sha);
  if (!diff) fail(422, 'empty_diff', 'GitHub returned an empty diff for this pull request.');
  return { diff, base: after.pr.base_sha }; // KAN-139 11350: the base GitHub reports now (part of the review identity)
}

function fixtureFinding(deps, diff, items) {
  const m = analyzeLines(diff, 'src/invoice.js', /Math\.floor/);
  if (!m) return null;
  return {
    id: 'fnd_' + deps.randomId(), kind: 'fixture', criterion_id: items.some(i => i.criterion_id === 'C2') ? 'C2' : null,
    file: 'src/invoice.js', line: m.line, status: 'at-risk',
    text: 'At risk: tax is now floored with Math.floor instead of rounded half-up to the cent, so totals can drop by a cent. Cited line: ' + m.text.trim(),
    fixture: true, label: FIXTURE_FINDING_LABEL,
  };
}
// Ties deterministic rule flags to criteria by keywords in the criterion text. A heuristic, labelled
// as such: a flag with no matching criterion stays diff-wide only (it is always kept in review.flags).
// Ruling 11175 C: these links are advisory hints only; they never give credit and never change
// coverage, the review status or automated evidence.
const RULE_KEYWORDS = [
  { kinds: ['disabled-test', 'no-tests'], re: /\b(tests?|skip|skips|skipped|skipping)\b/i },
  { kinds: ['sensitive-path'], re: /\b(ci|workflows?|pipelines?)\b/i },
  { kinds: ['outside-scope'], re: /\b(scope|files?|only)\b/i },
];
export function ruleFindings(deps, flags, items) {
  const out = [];
  for (const f of flags || []) {
    const group = RULE_KEYWORDS.find(g => g.kinds.includes(f.kind));
    if (!group) continue;
    for (const i of items) {
      if (!group.re.test(i.text || '')) continue;
      out.push({
        id: 'fnd_' + deps.randomId(), kind: 'rule', criterion_id: i.criterion_id, file: f.file ?? null, line: f.line ?? null,
        flag_kind: f.kind, text: f.text, fixture: false, label: RULE_FINDING_LABEL, advisory: true, hint: true,
      });
    }
  }
  return out;
}
function analyzeLines(diff, path, re) {
  try {
    const f = parsePatch(diff).find(x => x.path === path);
    return f?.added.find(a => re.test(a.text)) || null;
  } catch { return null; }
}

// ---------- review identity (KAN-139 senior 11350) ----------
// "The same current review": one workspace (one state), one request and version, one immutable PR (source +
// owner/repo#number), one base and head, and the same diff digest. Link ids are not part of it, so equivalent
// links (a re-review chain that returns to a head, a re-link) converge. Stale reviews are never "current".
export function reviewIdentity(state, r) {
  const q = state.requests.find(x => x.id === r.request_id);
  const l = q && q.links.find(x => x.id === r.link_id);
  if (!l || !r.head_sha || !r.diff_sha256) return null;
  // KAN-146 11607 ruling 2: the repository id the link is bound to is part of the identity, so a fresh, bound link of
  // the same PR never reuses (inherits) a review made through an unbound or differently bound link.
  const bound = l.source === 'fixture' || l.fixture ? '' : (validRepoId(l.github_repo_id) ? String(l.github_repo_id) : 'unbound');
  return [r.request_id, 'v' + r.version, (l.source === 'fixture' ? 'fixture:' : 'github:') + prKey(l.pr) + (bound ? '@' + bound : ''), r.observed_base_sha || r.base_sha || '', r.head_sha, r.diff_sha256].join('|');
}
export const currentDuplicates = (state, key) => (key ? state.reviews.filter(x => !x.stale && reviewIdentity(state, x) === key) : []);
// KAN-139 11363: the canonical review of a group, one deterministic rule shared by creation dedupe (POST /api/reviews)
// and AI admission (POST /api/reviews/:id/ai), across the whole current identity group:
//   1. a record whose AI run is running and fresh (in flight; it still excludes a new run), oldest first;
//   2. else a record holding a valid completed result (ai.status "done" with a run id), oldest first;
//   3. else the oldest record (an expired running mark, a failed attempt or no run are all treated alike).
// state.reviews is newest first (persisted order), so the scan runs oldest first; duplicates created in the same
// second stay deterministic. Nothing is rewritten: history is preserved.
// Senior 11375: the ONE valid-completion predicate, shared by selection (here) and AI reuse (worker/ai/routes.js runAi).
// A "done" record without a run id has no provenance: it is never selected as completed and never reused.
export const validDone = x => !!(x && x.ai && x.ai.status === 'done' && typeof x.ai.run_id === 'string' && x.ai.run_id);
export function canonicalOf(state, group, deps) {
  if (!group.length) return null;
  const set = new Set(group);
  const oldestFirst = state.reviews.filter(x => set.has(x)).reverse();
  for (const x of group) if (!oldestFirst.includes(x)) oldestFirst.push(x);
  const fresh = runningFreshFn(deps);
  return oldestFirst.find(fresh) || oldestFirst.find(validDone) || oldestFirst[0];
}

async function createReview(state, deps, b, { previous = null, dedupe = false } = {}) {
  b = body(b);
  let q = findOr404(state.requests, b.request_id, 'req', 'request');
  let link = q.links.find(l => l.id === b.link_id);
  if (!link || !ID_RE.lnk.test(String(b.link_id))) fail(404, 'link_not_found', 'No such link on this request.');
  // Every call (a repeat included) re-fetches the PR with this workspace's credentials: access and freshness are
  // revalidated before an existing review is returned (a moved head marks it stale and fails head_moved).
  const { diff, base: observedBase } = await loadDiff(deps, state, link);
  if (new TextEncoder().encode(diff).length > DIFF_LIMIT) fail(413, 'diff_too_large', 'The diff is larger than 1 MiB.');
  const diffSha = await sha256Hex(diff);
  q = findOr404(state.requests, b.request_id, 'req', 'request');
  link = q.links.find(l => l.id === b.link_id);
  if (!link) fail(404, 'link_not_found', 'No such link on this request.');
  const version = q.versions[link.version - 1];
  let analysis;
  let rulesRan = true;
  try { analysis = analyzeDiff(diff, { scope: [], tests: true }); }
  catch (e) { rulesRan = false; analysis = { files: [], plus: 0, minus: 0, flags: [{ kind: 'unparsed-file', file: null, text: 'Diff could not be checked by rules: ' + e.message }] }; }
  const items = version.criteria.map(c => ({
    criterion_id: c.id, text: c.text, automated: null, ai: null,
    human: { state: 'open', note: '', by: null, at: null },
  }));
  const l = latest(q);
  const r = {
    id: newId(deps, 'rev'), request_id: q.id, link_id: link.id, version: link.version,
    head_sha: link.pr.head_sha, base_sha: link.pr.base_sha, created_at: deps.now(), status: 'open',
    stale: l.n > link.version, stale_reason: l.n > link.version ? `Request has a newer version (${l.n}) than the reviewed version ${link.version}.` : null,
    fixture: !!link.fixture, ai_status: 'disabled', ai_note: AI_DISABLED,
    items, flags: analysis.flags, findings: [], qb_evidence: null,
    diff_sha256: 'sha256:' + diffSha, diff_stats: { files: analysis.files.length, additions: analysis.plus, deletions: analysis.minus },
    previous_review_id: previous ? previous.id : null, previous_head_sha: previous ? previous.head_sha : null, superseded_by: null,
    scope: SC.scopeReport(SC.changedPaths(diff), version.allowed_paths || []), // ruling 11175: compared separately from rule hints
  };
  if (observedBase && observedBase !== r.base_sha) r.observed_base_sha = observedBase;
  r.findings.push(...ruleFindings(deps, r.flags, items));
  // KAN-143 slice A: the deterministic C4 test check runs in every review (AI off included); no model, no network.
  const tc = TC.testCheckFindings(TC.runTestCheck(diff), items, () => newId(deps, 'fnd'));
  r.findings.push(...tc.findings);
  r.test_check = tc.summary;
  // The illustrative AI-format finding belongs to the seeded fixture scenario only, never to a
  // user's own request that happens to link the fixture PR (seed is the only pre-coding fixture request).
  if (link.fixture && q.fixture && q.mode === 'pre-coding') { const f = fixtureFinding(deps, diff, items); if (f) r.findings.push(f); }
  // KAN-140: fingerprint findings; on a re-review compare with the previous head and carry
  // decisions over as hints only (every item starts Open on the new code).
  RR.carryDecisions(previous, items);
  // Senior 11351: only sources rerun here over the whole diff are compared by absence. Earlier AI findings (and the
  // previous review's own pending items) are carried as "Not re-checked on this head" until an AI run on this head
  // reassesses them (worker/ai/routes.js -> RR.reconcileReassessment).
  const cmp = await RR.compareFindings(previous ? [...RR.pendingOf(previous), ...previous.findings] : null, r.findings,
    { prevReview: previous, notRerun: rulesRan ? [] : ['rule'] });
  r.resolved_findings = cmp.resolved;
  r.pending_findings = cmp.pending;
  r.carried_findings = cmp.pending.map(p => ({ ...p }));
  r.finding_changes = cmp.counts;
  if (dedupe) {
    // KAN-139 11350: check and insert with no await in between (one Durable Object; concurrent repeats converge).
    q = findOr404(state.requests, b.request_id, 'req', 'request');
    if (!q.links.some(l => l.id === link.id)) fail(404, 'link_not_found', 'No such link on this request.');
    const key = reviewIdentity(state, r);
    const existing = canonicalOf(state, currentDuplicates(state, key), deps);
    if (existing) return { review: existing, created: false };
    // Same request, version, PR and head but another diff or base: the older review's evidence is stale. It is kept
    // (history) and marked, never silently reused.
    const pk = prKey(link.pr);
    const prOfReview = x => { const l2 = q.links.find(y => y.id === x.link_id); return l2 ? prKey(l2.pr) : null; };
    markStale(state, deps, x => x.request_id === q.id && x.version === r.version && x.head_sha === r.head_sha && prOfReview(x) === pk && reviewIdentity(state, x) !== key,
      x => `PR diff changed at head ${short(r.head_sha)} (base or content); this review covered diff ${String(x.diff_sha256 || '').slice(7, 19)}. A new review covers the current diff.`);
  }
  state.reviews.unshift(r);
  state.diffs[r.id] = diff;
  event(state, deps, 'review.created', r.id, `${link.pr.url} against version ${link.version}`);
  return dedupe ? { review: r, created: true } : r;
}

function reviewParts(state, id) {
  const r = findOr404(state.reviews, id, 'rev', 'review');
  const q = state.requests.find(x => x.id === r.request_id) || null;
  const link = q?.links.find(l => l.id === r.link_id) || null;
  return { r, q, link };
}

function setDecision(state, deps, id, cid, b) {
  b = body(b);
  const { r } = reviewParts(state, id);
  const item = r.items.find(i => i.criterion_id === cid);
  if (!item) fail(404, 'criterion_not_found', `No criterion ${String(cid).slice(0, 20)} in this review.`);
  if (!HUMAN_STATES.includes(b.state)) fail(400, 'invalid_input', `state must be one of ${HUMAN_STATES.join(', ')}.`);
  const note = str(b.note ?? '', 'note', { max: 5000 });
  if ((b.state === 'supported' || b.state === 'gap') && note.length < 3) fail(400, 'note_required', 'A note of at least 3 characters is required for "supported" and "gap".');
  if (r.stale) fail(409, 'review_stale', 'This review is stale: ' + r.stale_reason + ' Start a new review.');
  item.human = { state: b.state, note, by: actor(deps), at: deps.now() };
  r.status = r.items.length && r.items.every(i => i.human.state !== 'open') ? 'done' : 'open';
  event(state, deps, 'review.decision', r.id, `${cid}: ${b.state}`);
  return r;
}

// Ruling 11175 A: uploaded evidence is imported and unverified (worker/evidence.js). Items keep
// status "unknown"; the file's own result is stored as `reported`, mapping needs id AND approved text.
function addEvidence(state, deps, id, b) {
  if (!isObj(b)) fail(400, 'invalid_input', 'Send qb-review-evidence/1 JSON.');
  if (b.schema !== 'qb-review-evidence/1') fail(400, 'invalid_input', 'schema must be "qb-review-evidence/1".');
  if (!isObj(b.binding) || typeof b.binding.status !== 'string') fail(400, 'invalid_input', 'binding must be an object with a status.');
  if (!Array.isArray(b.criteria) || b.criteria.length > 500) fail(400, 'invalid_input', 'criteria must be an array (at most 500).');
  const { r, q, link } = reviewParts(state, id);
  if (r.stale) fail(409, 'review_stale', 'This review is stale: ' + r.stale_reason + ' Start a new review.');
  if (!link) fail(409, 'link_missing', 'The link for this review no longer exists.');
  const version = q?.versions[r.version - 1];
  const items = r.items.map(i => ({ criterion_id: i.criterion_id, text: (version?.criteria || []).find(c => c.id === i.criterion_id)?.text ?? i.text }));
  const { summary, automated } = EV.assessEvidence({ body: b, link, diffSha256: r.diff_sha256, items, clean: scrub, now: deps.now() });
  for (const item of r.items) item.automated = automated[item.criterion_id];
  summary.uploaded_by = actor(deps); // KAN-141 provenance: who attached the file
  r.qb_evidence = summary;
  event(state, deps, 'review.evidence', r.id, summary.matches_link
    ? `QB evidence imported (unverified): identifiers match; ${summary.mapping.filter(m => m.status === 'mapped').length} mapped, ${summary.rejected_count} rejected`
    : 'QB evidence imported (unverified), not bound: ' + summary.mismatch[0]);
  return r;
}

// ---------- re-review (KAN-140) ----------
// Refreshes the PR head of a link. Unchanged head: nothing is created. Moved head: a new link binds
// the new head to the same approved version, a new review runs on it (findings compared by
// fingerprint, earlier decisions kept as hints), and older reviews of that PR become stale
// "superseded by head <short>" (kept, never deleted).
async function rereview(state, deps, reqId, linkId) {
  let q = findOr404(state.requests, reqId, 'req', 'request');
  const link0 = ID_RE.lnk.test(String(linkId)) ? q.links.find(l => l.id === linkId) : null;
  if (!link0) fail(404, 'link_not_found', 'No such link on this request.');
  const key = prKey(link0.pr);
  const newest = () => [...q.links].reverse().find(l => prKey(l.pr) === key);
  let cur = newest();
  if (q.approved_version == null) fail(409, 'not_approved', 'Approve a version of the request before re-reviewing.');
  if (cur.version !== q.approved_version)
    fail(409, 'version_superseded', `This PR is bound to v${cur.version}, but v${q.approved_version} is approved. Link the PR again to review it against v${q.approved_version}.`);
  const p = cur.source === 'fixture'
    ? { kind: 'fixture', name: cur.pr.repo, number: cur.pr.number, url: cur.pr.url }
    : { kind: 'github', owner: cur.pr.owner, repo: cur.pr.repo, number: cur.pr.number, url: cur.pr.url };
  const resolved = await resolvePr(deps, p, state);
  q = findOr404(state.requests, reqId, 'req', 'request');
  cur = newest();
  checkSameRepo(state, q, cur, resolved);
  const samePr = r => r.request_id === q.id && q.links.some(l => l.id === r.link_id && prKey(l.pr) === key);
  const previous = state.reviews.find(r => samePr(r) && r.version === cur.version) || null;
  if (resolved.pr.head_sha === cur.pr.head_sha) return { status: 200, out: { changed: false, head_sha: cur.pr.head_sha, review: RR.reviewView(previous), link: cur } };
  const link = { id: newId(deps, 'lnk'), version: cur.version, pr: resolved.pr, linked_at: deps.now(), linked_by: actor(deps), source: resolved.source, fixture: resolved.fixture, rereview_of: cur.id, ...bindOf(resolved) };
  q.links.push(link);
  let r;
  try { r = await createReview(state, deps, { request_id: q.id, link_id: link.id }, { previous }); }
  catch (e) { q.links = q.links.filter(l => l !== link); throw e; }
  cur.superseded_by = link.id;
  const reason = `superseded by head ${short(link.pr.head_sha)}`;
  for (const old of state.reviews) {
    if (old === r || old.superseded_by || !samePr(old) || old.link_id === link.id) continue;
    old.stale = true; old.stale_reason = reason; old.superseded_by = r.id;
    event(state, deps, 'review.stale', old.id, reason);
  }
  event(state, deps, 'review.rereview', r.id, `${link.pr.url} re-reviewed at ${short(link.pr.head_sha)} (was ${short(cur.pr.head_sha)})`);
  return { status: 201, out: { changed: true, head_sha: link.pr.head_sha, previous_head_sha: cur.pr.head_sha, review: RR.reviewView(r), link, previous_review_id: previous ? previous.id : null } };
}

function fixturePush(state, deps, b) {
  if (!deps.fixtures) fail(403, 'fixtures_disabled', 'Fixture data is disabled in this environment (FIXTURES is not "on").');
  b = body(b);
  const p = parsePrUrl(b.pr_url);
  if (!p || p.kind !== 'fixture') fail(400, 'bad_pr_url', 'Use a fixture pull request such as fixture:invoice-js#1.');
  const key = `${p.name}#${p.number}`;
  const revs = FIXTURE_REVISIONS[key];
  if (!revs) fail(404, 'fixture_not_found', `No fixture pull request ${p.url}.`);
  const before = fixtureRevision(state, key);
  if (before.n >= revs.length) fail(409, 'no_more_revisions', `The fixture PR is already at its last revision (head ${short(before.head_sha)}).`);
  state.fixture_heads = { ...(state.fixture_heads || {}), [key]: before.n + 1 };
  const after = revs[before.n];
  event(state, deps, 'fixtures.push', p.url, `Fixture PR head moved to ${short(after.head_sha)} (simulated fix push)`);
  return { ok: true, fixture: true, label: RR.FIXTURE_PUSH_LABEL, pr_url: p.url, revision: after.n, head_sha: after.head_sha, previous_head_sha: before.head_sha };
}

function requestExtras(state, q) {
  const mine = state.reviews.filter(r => r.request_id === q.id);
  const keyOf = r => { const l = q.links.find(x => x.id === r.link_id); return l ? prKey(l.pr) : r.link_id; };
  return { unresolved: RR.unresolvedFor(mine, keyOf), history: RR.requestHistory(mine), auto_rereview: autoStatusFor(state, q.id) };
}

// ---------- export (KAN-141) ----------
async function exportObject(state, deps, id) {
  const { r, q, link } = reviewParts(state, id);
  const diff = state.diffs[r.id] ?? '';
  const keyOf = x => { const l = q?.links.find(y => y.id === x.link_id); return l ? prKey(l.pr) : x.link_id; };
  const k = keyOf(r);
  const history = RR.requestHistory(state.reviews.filter(x => x.request_id === r.request_id && keyOf(x) === k));
  return RR.withDigest(RR.buildExport({
    review: r, request: q, link, version: q?.versions[r.version - 1], latestN: q ? latest(q).n : null, approvedN: q?.approved_version ?? null,
    diffSha256: 'sha256:' + await sha256Hex(diff), history, exportedAt: deps.now(), schemaVersion: SCHEMA_VERSION,
  }));
}
async function exportReview(state, deps, id) {
  const { export_sha256, ...x } = await exportObject(state, deps, id);
  return RR.exportText(x);
}

// ---------- repos ----------
async function addRepo(state, deps, b) {
  b = body(b);
  const full = typeof b.full_name === 'string' ? b.full_name.trim() : '';
  const m = full.match(/^([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9._-]{1,100})$/);
  if (!m || m[2] === '.' || m[2] === '..') fail(400, 'invalid_input', 'full_name must look like owner/name.');
  // KAN-149 11459 a: a quarantined record is never returned or reactivated; reconnecting is explicit, needs a
  // completed disposition and GitHub's public answer below, and makes a fresh record (next generation).
  // 11469: GitHub's answer must carry a valid repository id (checked before its visibility) or nothing is stored.
  // 11475: a record added by name before the id was recorded (no trustworthy binding) is never given today's id on
  // its name alone. Adding the name again, on explicit public evidence only, makes a FRESH record for the confirmed id
  // and supersedes the older one (kept, never bound, blocked, its links pinned to it; see quarantine.js). A bound
  // record is never rebound to another id.
  const live = r => { const st = r.status || 'active'; return st !== QUARANTINED && st !== SUPERSEDED; };
  const existing = state.repos.find(r => live(r) && r.full_name.toLowerCase() === full.toLowerCase());
  if (existing && !isLegacyUnbound(existing)) return { repo: existing, created: false };
  const pending = existing ? [] : heldRecords(state, { fullName: full });
  if (pending.length) { const d = reconnectDecision(state, pending, { explicit: b.reconnect }); if (!d.ok) fail(409, 'conflict', d.message); }
  const j = await ghFetch(deps, `https://api.github.com/repos/${m[1]}/${m[2]}`, GH_JSON, 'repo_not_found', `repository ${full}`);
  const githubId = isObj(j) && validRepoId(j.id) ? j.id : null; // the immutable GitHub repository id
  if (githubId == null) fail(502, 'github_error', NO_ID_MESSAGE(full));
  if (isPrivate(j)) fail(404, 'repo_not_found', `GitHub has no public repository ${full}.`);
  const fullName = typeof j.full_name === 'string' && /^[\w.-]+\/[\w.-]+$/.test(j.full_name) ? j.full_name : full;
  const target = existing || state.repos.find(r => live(r) && r.full_name.toLowerCase() === fullName.toLowerCase());
  const legacy = isLegacyUnbound(target) ? target : null;
  if (target && !legacy) {
    if (target.github_repo_id !== githubId) fail(409, 'conflict', OTHER_REPO_MESSAGE(target.full_name));
    return { repo: target, created: false };
  }
  const held = heldRecords(state, { fullName, githubId });
  if (held.length) {
    const d = reconnectDecision(state, held, { explicit: b.reconnect });
    if (!d.ok) fail(409, 'conflict', d.message);
    if (held.some(r => r.github_repo_id !== githubId)) fail(409, 'conflict', RECONNECT_OTHER_MESSAGE(fullName));
  }
  const repo = {
    id: newId(deps, 'repo'), full_name: fullName, source: 'github-public', fixture: false, added_at: deps.now(),
    html_url: `https://github.com/${fullName}`, default_branch: typeof j.default_branch === 'string' ? j.default_branch.slice(0, 200) : null,
    github_repo_id: githubId, ...(held.length ? nextGeneration(held, githubId) : {}),
  };
  if (legacy) supersedeLegacy(state, legacy, deps.now()); // only after every check above passed
  state.repos.push(repo);
  event(state, deps, 'repo.added', repo.id, legacy ? `${repo.full_name} (added again as a new connection; earlier history unavailable)`
    : held.length ? `${repo.full_name} (reconnected as a new connection, generation ${repo.generation})` : repo.full_name);
  return { repo, created: true, ...(legacy ? { notice: LEGACY_READD_NOTICE(repo.full_name) } : {}) };
}

// ---------- fixtures ----------
async function seed(state, deps) {
  if (!deps.fixtures) fail(403, 'fixtures_disabled', 'Fixture seeding is disabled in this environment (FIXTURES is not "on").');
  const existing = state.requests.find(q => q.fixture && q.title === FIXTURE_REQUEST.title);
  if (existing) return { ok: true, seeded: false, request_id: existing.id };
  let repo = state.repos.find(r => r.full_name === 'fixture/invoice-js');
  if (!repo) {
    repo = { id: newId(deps, 'repo'), full_name: 'fixture/invoice-js', source: 'fixture', fixture: true, added_at: deps.now(), html_url: null, default_branch: 'main' };
    state.repos.push(repo);
  }
  const q = await createRequest(state, deps, { ...FIXTURE_REQUEST, repo_id: repo.id }, { fixture: true });
  approveVersion(state, deps, q.id, { version: 1 });
  const { link } = await addLink(state, deps, q.id, { pr_url: 'fixture:invoice-js#1' });
  const r = await createReview(state, deps, { request_id: q.id, link_id: link.id });
  event(state, deps, 'fixtures.seeded', q.id, 'Fixture scenario seeded');
  return { ok: true, seeded: true, request_id: q.id, review_id: r.id };
}

// ---------- router ----------
const ROUTES = [
  ['GET', /^\/api\/session$/, (s, d) => ok({ workspace: s.workspace, user: USER, fixtures_enabled: !!d.fixtures, draft_enabled: !!d.draft })],
  ['GET', /^\/api\/overview$/, s => {
    const active = s.requests.filter(q => !q.archived);
    return ok({
      counts: {
        requests: active.length,
        awaiting_approval: active.filter(q => q.approved_version !== latest(q).n).length,
        approved_unlinked: active.filter(q => q.approved_version != null && !q.links.length).length,
        reviews_open: s.reviews.filter(r => r.status === 'open' && !r.stale).length,
        stale: s.reviews.filter(r => r.stale).length,
      },
      recent: s.events.slice(0, 20),
    });
  }],
  ['GET', /^\/api\/repos$/, s => ok({ repos: s.repos })],
  ['POST', /^\/api\/repos$/, async (s, d, b) => { const { repo, created, notice } = await addRepo(s, d, b); return ok({ repo, ...(notice ? { notice } : {}) }, created ? 201 : 200); }],
  ['DELETE', /^\/api\/repos\/([^/]+)$/, (s, d, b, [id]) => {
    const repo = findOr404(s.repos, id, 'repo', 'repo');
    s.repos = s.repos.filter(r => r !== repo);
    for (const q of s.requests) if (q.repo_id === repo.id) q.repo_id = null;
    event(s, d, 'repo.removed', repo.id, repo.full_name);
    return ok({ ok: true });
  }],
  ['GET', /^\/api\/requests$/, (s, d, b, m, query) => { const p = pageOf(s.requests, query, q => q.id, fail); return ok({ requests: p.items.map(q => requestSummary(s, q)), next_cursor: p.next_cursor }); }],
  ['POST', /^\/api\/requests$/, async (s, d, b) => ok({ request: await createRequest(s, d, b) }, 201)],
  ['GET', /^\/api\/requests\/([^/]+)$/, (s, d, b, [id]) => {
    const q = findOr404(s.requests, id, 'req', 'request');
    return ok({ request: q, reviews: s.reviews.filter(r => r.request_id === q.id).map(r => reviewSummary(s, r)), ...requestExtras(s, q) });
  }],
  ['POST', /^\/api\/requests\/([^/]+)\/versions$/, async (s, d, b, [id]) => ok({ request: await addVersion(s, d, id, b) })],
  ['POST', /^\/api\/requests\/([^/]+)\/approve$/, async (s, d, b, [id]) => { const { q, retro } = await approve(s, d, id, b); return ok({ request: q, retro_link: retro }); }],
  ['POST', /^\/api\/requests\/([^/]+)\/retro-link$/, async (s, d, b, [id]) => { const { status, out } = await retroLink(s, d, id, b); return ok(out, status); }],
  ['POST', /^\/api\/requests\/([^/]+)\/links\/([^/]+)\/rereview$/, async (s, d, b, [id, lid]) => { const { status, out } = await rereview(s, d, id, lid); return ok(out, status); }],
  ['POST', /^\/api\/requests\/([^/]+)\/links$/, async (s, d, b, [id]) => { const { q, link, created } = await addLink(s, d, id, b); return ok({ request: q, link }, created ? 201 : 200); }],
  ['POST', /^\/api\/imports$/, async (s, d, b) => ok(await importPr(s, d, b), 201)],
  ['GET', /^\/api\/reviews$/, (s, d, b, m, query) => { const p = pageOf(s.reviews, query, r => r.id, fail); return ok({ reviews: p.items.map(r => reviewSummary(s, r)), next_cursor: p.next_cursor }); }],
  ['GET', /^\/api\/events$/, (s, d, b, m, query) => { const p = pageOf(s.events, query, e => `${e.at}|${e.type}|${e.ref}|${e.detail}`, fail); return ok({ events: p.items, next_cursor: p.next_cursor }); }],
  // KAN-139 11350: idempotent for the same current review: 201 on creation, 200 with the canonical review on repeat.
  // KAN-140 11365: either way the response carries the normalized public view (stored record not rewritten).
  ['POST', /^\/api\/reviews$/, async (s, d, b) => { const { review, created } = await createReview(s, d, b, { dedupe: true }); return ok({ review: RR.reviewView(review), created }, created ? 201 : 200); }],
  // KAN-148: the review carries its repository's rule policy; the page hides muted rule hints (the review is unchanged).
  ['GET', /^\/api\/reviews\/([^/]+)$/, (s, d, b, [id]) => {
    const { r, q, link } = reviewParts(s, id);
    const repo = INS.linkRepo(link);
    // KAN-140 11351: read through reviewView, so a record stored before the ruling shows its AI "resolved by absence" as not re-checked.
    return ok({ review: RR.reviewView(r), request: q, link, policy: { repo, muted_rules: [...INS.mutedRules(s, repo)], high_kinds: [...INS.highKinds(s, repo)] } });
  }],
  // KAN-148: Insights (what reviewers recorded, with denominators) and per-repository rule policy.
  ['GET', /^\/api\/insights$/, (s, d) => ok(INS.insights(s, { now: d.now() }))],
  ['GET', /^\/api\/policies$/, s => ok({ policies: INS.policies(s), mutable_rules: INS.MUTABLE_RULES.map(k => ({ kind: k, label: INS.RULE_LABELS[k] })), orderable_kinds: INS.ORDERABLE_KINDS.map(k => ({ kind: k, label: INS.KIND_LABELS[k] })) })],
  ['PUT', /^\/api\/policies\/([^/]+)\/([^/]+)\/severity$/, (s, d, b, [owner, name]) => {
    const policy = INS.setSeverity(s, { repo: `${owner}/${name}`, body: b, at: d.now(), by: actor(d) }, fail);
    event(s, d, 'policy.updated', policy.key, policy.high_kinds.length ? `${policy.repo}: show first ${policy.high_kinds.join(', ')}` : `${policy.repo}: no kinds shown first`);
    return ok({ policy });
  }],
  ['PUT', /^\/api\/policies\/([^/]+)\/([^/]+)$/, (s, d, b, [owner, name]) => {
    const policy = INS.setPolicy(s, { repo: `${owner}/${name}`, body: b, at: d.now(), by: actor(d) }, fail);
    event(s, d, 'policy.updated', policy.key, policy.muted_rules.length ? `${policy.repo}: muted ${policy.muted_rules.join(', ')}` : `${policy.repo}: no rules muted`);
    return ok({ policy });
  }],
  ['GET', /^\/api\/reviews\/([^/]+)\/diff$/, (s, d, b, [id]) => {
    const { r } = reviewParts(s, id);
    return { status: 200, text: s.diffs[r.id] ?? '', contentType: 'text/plain; charset=utf-8' };
  }],
  // KAN-142: deleting a review removes its stored diff and every AI output (they live on the review).
  ['DELETE', /^\/api\/reviews\/([^/]+)$/, (s, d, b, [id]) => {
    const { r } = reviewParts(s, id);
    s.reviews = s.reviews.filter(x => x !== r);
    delete s.diffs[r.id];
    event(s, d, 'review.deleted', r.id, 'Review deleted with its diff and AI output');
    return ok({ ok: true });
  }],
  ...aiRoutes({ reviewParts, event, reviewIdentity, currentDuplicates, canonicalOf, runningFreshFn, validDone }), // KAN-139/142: GET /api/ai, POST /api/reviews/:id/ai
  ['PUT', /^\/api\/reviews\/([^/]+)\/items\/([^/]+)$/, (s, d, b, [id, cid]) => ok({ review: RR.reviewView(setDecision(s, d, id, cid, b)) })],
  ['POST', /^\/api\/reviews\/([^/]+)\/evidence$/, (s, d, b, [id]) => ok({ review: RR.reviewView(addEvidence(s, d, id, b)) })],
  ['GET', /^\/api\/reviews\/([^/]+)\/export$/, async (s, d, b, [id]) => ({ status: 200, text: await exportReview(s, d, id), contentType: 'text/plain; charset=utf-8' })],
  ['GET', /^\/api\/reviews\/([^/]+)\/export\.json$/, async (s, d, b, [id]) => ok(await exportObject(s, d, id))],
  ['POST', /^\/api\/fixtures\/seed$/, async (s, d) => ok(await seed(s, d))],
  ['POST', /^\/api\/fixtures\/push$/, (s, d, b) => ok(fixturePush(s, d, b))],
  ['POST', /^\/api\/workspace\/reset$/, (s, d) => {
    s.repos = []; s.requests = []; s.reviews = []; s.events = []; s.diffs = {}; s.fixture_heads = {}; s.policies = {}; s.purge_retained = true; // s.usage (numbers only) is kept so caps cannot be reset away
    event(s, d, 'workspace.reset', s.workspace.id, 'Workspace cleared');
    resetAutoWork(s); if (s.github) resetInbox(s.github); // KAN-152 11324: job history, pending work and inbox content go too
    return ok({ ok: true });
  }],
];

export async function route(state, { method, path, body: b, query }, deps) {
  try {
    let pathMatched = false;
    for (const [m, re, fn] of ROUTES) {
      const hit = re.exec(path);
      if (!hit) continue;
      pathMatched = true;
      if (m !== method) continue;
      return await fn(state, deps, b, hit.slice(1).map(decodeURIComponent), query);
    }
    if (pathMatched) return { status: 405, json: errorBody('method_not_allowed', `${method} is not allowed on ${path}.`) };
    return { status: 404, json: errorBody('not_found', 'No such API endpoint.') };
  } catch (e) {
    if (e instanceof HttpError) return { status: e.status, json: errorBody(e.code, e.message) };
    if (e instanceof URIError) return { status: 400, json: errorBody('invalid_input', 'Malformed path.') };
    console.error('cadence internal error', safeName(e)); // KAN-142: no messages/stacks (they can carry content)
    return { status: 500, json: errorBody('internal', 'Unexpected server error.') };
  }
}
