'use strict';
// Local dev / test mock for the Quarterback Cadence API (cadence/CONTRACT.md, schema v1).
// Serves cadence/public with an SPA fallback and keeps every workspace in memory.
// No network. Like the Worker with sign-in off, every visitor is a guest (senior ruling E): real GitHub
// URLs and manual repos answer 401 sign_in_required; guest demos use fixture:invoice-js#1 only. Workspaces
// idle (no write) for 24 hours are dropped, like the Worker's guest alarm.
//
//   node cadence/test-ui/mock-server.cjs [port]      (default 8787)
//   MOCK_ENV=production node ...                     (hides the Staging badge)
//   MOCK_FIXTURES=off node ...                       (seed refused with fixtures_disabled)
//   MOCK_BETA_NO_AI=yes node ...                     (KAN-146 C1 beta: AI off for everyone; per browser: mock_beta_no_ai=yes|no cookie)

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');
const FIXTURE_DIFF = fs.readFileSync(path.join(__dirname, 'fixtures', 'invoice-js.diff'), 'utf8');
// KAN-140: the labelled "fix push" revision (head 2) and the shared re-review/export helpers, so
// fingerprints, comparisons and the export format are the Worker's own code, not a copy.
const FIXTURE_FIX_DIFF = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'invoice-js-fix.diff'), 'utf8');
const FIXTURE_REVISIONS = [
  { n: 1, head_sha: '8c27db94e1f0a3b5c6d7e8f90a1b2c3d4e5f6a7b', diff: FIXTURE_DIFF },
  { n: 2, head_sha: '3f9a1c2b7d4e6f8091a2b3c4d5e6f708192a3b4c', diff: FIXTURE_FIX_DIFF },
];
const FIXTURE_BASE = 'b0278a8d2c4e6f8a0b1c3d5e7f9a2b4c6d8e0f13';
const FIXTURE_FINDING_LABEL = 'Fixture — shows the AI finding format; no model was called';
const SIGN_IN_REQUIRED_MESSAGE = 'Sign in with GitHub to review real repositories. Guest demos use sample data only.';
const DEMO_LABEL = 'Demo workspace — sample data, deleted after 24 hours of inactivity';
const PROD_GUEST_LABEL = 'Guest workspace — sign in with GitHub to review your repositories. Deleted after 24 hours of inactivity.';
const GUEST_TTL_MS = 24 * 3600 * 1000;
const signInRequired = () => new HttpError(401, 'sign_in_required', SIGN_IN_REQUIRED_MESSAGE);
let RR = null;
const loadRR = async () => (RR ||= await import(require('node:url').pathToFileURL(path.join(__dirname, '..', 'worker', 'rereview.js')).href));
let AR; // KAN-152: the Worker's automatic re-review state functions (pure)
const loadAR = async () => (AR ||= await import(require('node:url').pathToFileURL(path.join(__dirname, '..', 'worker', 'autoreview.js')).href));
// Ruling 11175: imported-evidence checks and declared scope are the Worker's own modules too.
let EV = null; let SC = null; let TC = null; // TC: worker/testcheck.js (KAN-143 slice A), the same code as the Worker
const workerModule = (name) => import(require('node:url').pathToFileURL(path.join(__dirname, '..', 'worker', name)).href);
// Senior 11365 a (as worker/ai/routes.js): the files the (mock) model was shown in full — text files of the stored diff with a
// new-side line. The mock sends the whole diff (no budget), so only binary/deleted/absent files are not shown.
const mockShown = async (diff) => { const { splitFiles } = await workerModule('ai/review.js'); return splitFiles(diff).filter((f) => !f.binary && f.hunks.some((h) => h.lines.some((l) => l.new != null))).map((f) => f.path); };
let INS = null; // KAN-148: worker/insights.js, the same Insights and policy code as the Worker
let Q = null; let PP = null; // KAN-149 11459 b: worker/quarantine.js and private-policy.js, the Worker's own restriction code
const loadShared = async () => { await loadRR(); EV ||= await workerModule('evidence.js'); SC ||= await workerModule('scope.js'); TC ||= await workerModule('testcheck.js'); INS ||= await workerModule('insights.js'); Q ||= await workerModule('quarantine.js'); PP ||= await workerModule('private-policy.js'); };
const unavailable = () => new HttpError(403, 'repo_access_revoked', Q.UNAVAILABLE_MESSAGE);
const fixtureRev = (ws) => FIXTURE_REVISIONS[Math.min(ws.fixture_heads['invoice-js#1'] || 1, FIXTURE_REVISIONS.length) - 1];
const short = (sha) => String(sha || '').slice(0, 7);
function diffStats(diff) {
  let files = 0; let add = 0; let del = 0;
  for (const l of diff.split('\n')) {
    if (l.startsWith('diff --git ')) files++;
    else if (l.startsWith('+') && !l.startsWith('+++ ')) add++;
    else if (l.startsWith('-') && !l.startsWith('--- ')) del++;
  }
  return { files, additions: add, deletions: del };
}

// Static responses get the same headers as the Worker's public/_headers ("/*" block).
const STATIC_HEADERS = (() => {
  const out = {};
  let inAll = false;
  for (const line of fs.readFileSync(path.join(PUBLIC_DIR, '_headers'), 'utf8').split('\n')) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) { inAll = line.trim() === '/*'; continue; }
    const i = line.indexOf(':');
    if (inAll && i > 0) out[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  return out;
})();

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.ico': 'image/x-icon', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8',
};

const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
function rid(prefix) {
  const bytes = crypto.randomBytes(12);
  let s = '';
  for (const b of bytes) s += B32[b % 32];
  return prefix + s;
}
const now = () => new Date().toISOString();
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
function canonical(v) {
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
  return JSON.stringify(v);
}

class HttpError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

const workspaces = new Map();
function newWorkspace(id) {
  return {
    workspace: { schema_version: 1, id, name: 'Guest workspace', created_at: now() },
    repos: [], requests: [], reviews: [], events: [], fixture_heads: {},
  };
}
function event(ws, type, ref, detail) {
  ws.events.unshift({ at: now(), type, ref, detail });
  if (ws.events.length > 200) ws.events.length = 200;
}

// ---------- domain helpers ----------
// Like the Worker: ids already used by the request are kept ({id,text}); new strings get C(max+1).
function normCriteria(list, prev) {
  if (!Array.isArray(list)) throw new HttpError(400, 'invalid_input', 'criteria must be an array');
  const known = new Set((prev || []).flatMap((v) => v.criteria.map((c) => c.id)));
  let next = Math.max(0, ...[...known].map((id) => Number(id.slice(1))));
  const out = [];
  list.forEach((c) => {
    const text = (typeof c === 'string' ? c : c && c.text || '').trim();
    const id = typeof c === 'object' && c && c.id != null ? c.id : null;
    if (id && !known.has(id)) throw new HttpError(400, 'invalid_input', `Unknown criterion id ${id}.`);
    if (text) out.push({ id, text });
  });
  out.forEach((c) => { if (!c.id) { next += 1; c.id = 'C' + next; } });
  return out;
}
function makeVersion(n, body, author, prev) {
  const description = String(body.description || '').trim();
  const criteria = normCriteria(body.criteria || [], prev);
  const exclusions = (Array.isArray(body.exclusions) ? body.exclusions : []).map((e) => String(e).trim()).filter(Boolean);
  // allowed_paths: omitted -> kept from the previous version (like the Worker); in the digest only when declared.
  const ap = body.allowed_paths === undefined ? { paths: prev && prev.length ? [...(prev[prev.length - 1].allowed_paths || [])] : [] } : SC.normAllowedPaths(body.allowed_paths);
  if (ap.error) throw new HttpError(400, 'invalid_input', ap.error);
  const allowed_paths = ap.paths;
  return {
    n, description, criteria, exclusions, allowed_paths, author, created_at: now(),
    digest: 'sha256:' + sha256(canonical(allowed_paths.length ? { description, criteria, exclusions, allowed_paths } : { description, criteria, exclusions })),
    approved_at: null, approved_by: null,
  };
}
const originOf = (r) => r.origin || (r.mode === 'retrospective' ? 'retrospective' : 'pre-coding');
const latest = (r) => r.versions[r.versions.length - 1];
function requestStatus(r) {
  const l = latest(r);
  if (r.approved_version == null || r.approved_version !== l.n) return 'awaiting_approval';
  return r.links.length ? 'linked' : 'approved';
}
function requestSummary(ws, r) {
  return {
    id: r.id, title: r.title, repo_id: r.repo_id, mode: r.mode, origin: originOf(r), fixture: r.fixture,
    created_at: r.created_at, approved_version: r.approved_version, links_count: r.links.length,
    reviews_count: ws.reviews.filter((v) => v.request_id === r.id).length,
    latest_version: latest(r), status: requestStatus(r),
  };
}
function reviewSummary(ws, v) {
  const r = ws.requests.find((x) => x.id === v.request_id);
  const n = (s) => v.items.filter((i) => i.human.state === s).length;
  const link = r ? r.links.find((l) => l.id === v.link_id) : null;
  const counts = { items: v.items.length, open: n('open'), supported: n('supported'), gap: n('gap'), not_applicable: n('not-applicable'), flags: v.flags.length };
  return {
    id: v.id, request_id: v.request_id, request_title: r ? r.title : null, mode: r ? r.mode : null,
    link_id: v.link_id, pr_url: link ? link.pr.url : null, pr_title: link ? link.pr.title : null, /* as the Worker's reviewSummary */ version: v.version, head_sha: v.head_sha, created_at: v.created_at,
    status: v.status, stale: v.stale, stale_reason: v.stale_reason, fixture: v.fixture, counts,
    superseded_by: v.superseded_by || null, previous_review_id: v.previous_review_id || null, finding_changes: (RR ? RR.reviewView(v).finding_changes : v.finding_changes) || null, auto: v.auto || null,
  };
}
function findRequest(ws, id) {
  const r = ws.requests.find((x) => x.id === id);
  if (!r) throw new HttpError(404, 'not_found', 'Request not found');
  return r;
}
function findReview(ws, id) {
  const v = ws.reviews.find((x) => x.id === id);
  if (!v) throw new HttpError(404, 'not_found', 'Review not found');
  return v;
}
function hex40(seed) { return sha256(seed).slice(0, 40); }

const FIXTURE_PR_BODY = 'Adds a shippingCents option to total() so checkout can pass a flat shipping fee.\n\nAlso simplifies the rounding so tax and discount are rounded once at the end.';
function resolvePr(prUrl, ws) {
  const s = String(prUrl || '').trim();
  if (s === 'fixture:invoice-js#1') {
    const rev = ws ? fixtureRev(ws) : FIXTURE_REVISIONS[0];
    const st = diffStats(rev.diff);
    return {
      source: 'fixture', fixture: true, diff: rev.diff, body: FIXTURE_PR_BODY,
      pr: {
        owner: 'fixture', repo: 'invoice-js', number: 1, url: 'fixture:invoice-js#1',
        title: 'Add shipping to invoice total', head_sha: rev.head_sha, base_sha: FIXTURE_BASE,
        state: 'open', additions: st.additions, deletions: st.deletions, changed_files: st.files, author_login: 'fixture-dev',
      },
    };
  }
  if (ws && ws.stockPrs && ws.stockPrs[s]) return ws.stockPrs[s]; // KAN-153 mock-only stock scenario (seed-stock)
  if (/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+(?:\/(?:files|commits|checks))?\/?(?:[?#]\S*)?$/.test(s)) throw signInRequired(); // guests: sample data only
  throw new HttpError(400, 'invalid_pr_url', 'Use https://github.com/<owner>/<repo>/pull/<n> or fixture:invoice-js#1');
}
const DIFFS = new Map(); // link id -> diff text

// Review Desk style heuristics over the unified diff (new-side line numbers).
function ruleFlags(diff) {
  const flags = [];
  let file = null; let line = 0;
  const removed = []; const added = [];
  for (const raw of diff.split('\n')) {
    if (raw.startsWith('+++ ')) { file = raw.slice(4).replace(/^b\//, ''); continue; }
    if (raw.startsWith('--- ') || raw.startsWith('diff ') || raw.startsWith('index ')) continue;
    const m = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(raw);
    if (m) { line = Number(m[1]); continue; }
    if (raw.startsWith('+')) {
      added.push({ file, line, text: raw.slice(1) });
      if (/\b(test|it|describe)\.skip\(|\bxit\(/.test(raw)) flags.push({ kind: 'disabled-test', file, line, text: 'Potential disabled or focused test · ' + file });
      line++;
    } else if (raw.startsWith('-')) {
      removed.push({ file, text: raw.slice(1) });
    } else if (raw.startsWith(' ')) { line++; }
  }
  return flags;
}

// Same keyword heuristic as worker/domain.js ruleFindings(): flags tied to criteria by their text.
const RULE_FINDING_LABEL = 'Rule (heuristic) — matched by keywords';
const RULE_KEYWORDS = [
  { kinds: ['disabled-test', 'no-tests'], re: /\b(tests?|skip|skips|skipped|skipping)\b/i },
  { kinds: ['sensitive-path'], re: /\b(ci|workflows?|pipelines?)\b/i },
  { kinds: ['outside-scope'], re: /\b(scope|files?|only)\b/i },
];
function ruleFindings(flags, items) {
  const out = [];
  for (const f of flags) {
    const group = RULE_KEYWORDS.find((g) => g.kinds.includes(f.kind));
    if (!group) continue;
    for (const i of items) {
      if (group.re.test(i.text || '')) out.push({ id: rid('fnd_'), kind: 'rule', criterion_id: i.criterion_id, file: f.file || null, line: f.line ?? null, flag_kind: f.kind, text: f.text, fixture: false, label: RULE_FINDING_LABEL, advisory: true, hint: true });
    }
  }
  return out;
}

// KAN-139 senior 11350 (as worker/domain.js reviewIdentity/canonicalOf): workspace + request + version + PR + base +
// head + diff digest; stale reviews are never current; canonical = the one holding an AI run, else the oldest.
function mockIdentity(ws, v) {
  const r = ws.requests.find((x) => x.id === v.request_id);
  const l = r && r.links.find((x) => x.id === v.link_id);
  if (!l || !v.head_sha || !v.diff_sha256) return null;
  return [v.request_id, 'v' + v.version, (l.fixture ? 'fixture:' : 'github:') + `${l.pr.owner}/${l.pr.repo}#${l.pr.number}`.toLowerCase(), v.base_sha || '', v.head_sha, v.diff_sha256].join('|');
}
const mockDuplicates = (ws, key) => (key ? ws.reviews.filter((x) => !x.stale && mockIdentity(ws, x) === key) : []);
// KAN-139 11363 (as worker/domain.js canonicalOf): a fresh running record first, else a completed result, else the oldest;
// an expired running mark never wins (the mock's AI run is synchronous, so a running mark here is always a leftover).
function mockCanonical(ws, group) {
  const oldestFirst = ws.reviews.filter((x) => group.includes(x)).reverse();
  const fresh = (x) => x.ai && x.ai.status === 'running' && Date.now() - Date.parse(x.ai.started_at) < 90000 * 2 + 60000;
  return oldestFirst.find(fresh) || oldestFirst.find(mockValidDone) || oldestFirst[0] || null;
}
// Senior 11375 (as worker/domain.js validDone): the one valid-completion predicate for selection and reuse.
const mockValidDone = (x) => !!(x && x.ai && x.ai.status === 'done' && typeof x.ai.run_id === 'string' && x.ai.run_id);
const MOCK_INCOMPLETE_TEXT = 'The stored AI result for this PR head is incomplete (it has no run id), so it cannot be reused. No model was called and nothing was reserved. To run AI review again, send this request with {"rerun_incomplete": true} on the canonical review; the run goes through the normal caps and is charged like any run.';

async function createReview(ws, r, link, opts = {}) {
  await loadShared();
  const versionN = link.version;
  const ver = r.versions.find((x) => x.n === versionN);
  const stale = latest(r).n > versionN;
  const diff = DIFFS.get(link.id) || '';
  const v = {
    id: rid('rev_'), request_id: r.id, link_id: link.id, version: versionN, head_sha: link.pr.head_sha,
    created_at: now(), status: 'open', stale, stale_reason: stale ? `Request has a newer version (${latest(r).n}) than the reviewed version ${versionN}.` : null, fixture: !!link.fixture,
    ai_status: 'disabled', ai_note: 'AI review is disabled until paid inference is approved.',
    items: ver.criteria.map((c) => ({
      criterion_id: c.id, text: c.text,
      automated: null,
      ai: null,
      human: { state: 'open', note: '', by: null, at: null },
    })),
    flags: ruleFlags(diff), findings: [], qb_evidence: null,
    base_sha: link.pr.base_sha, diff_stats: diffStats(diff), diff_sha256: 'sha256:' + sha256(diff),
    previous_review_id: opts.previous ? opts.previous.id : null, previous_head_sha: opts.previous ? opts.previous.head_sha : null, superseded_by: null,
    scope: SC.scopeReport(SC.changedPaths(diff), ver.allowed_paths || []),
  };
  v.findings.push(...ruleFindings(v.flags, v.items));
  { const tc = TC.testCheckFindings(TC.runTestCheck(diff), v.items, () => rid('fnd_')); v.findings.push(...tc.findings); v.test_check = tc.summary; } // as in the Worker
  // As in the Worker: the AI-format example only on the seeded fixture request, and only while the diff has the cited line.
  const hasFloor = link.fixture && r.fixture && r.mode === 'pre-coding' && diff.split('\n').some((l) => l.startsWith('+') && /Math\.floor/.test(l));
  if (hasFloor) {
    v.findings.push({
      id: rid('fnd_'), kind: 'fixture', criterion_id: 'C2', file: 'src/invoice.js', line: 6, status: 'at-risk',
      text: 'At risk: tax is now floored together with the discounted subtotal instead of being rounded half-up to the cent on the item subtotal.',
      fixture: true, label: FIXTURE_FINDING_LABEL,
    });
  }
  RR.carryDecisions(opts.previous || null, v.items);
  // As in the Worker (senior 11351): earlier AI findings are carried as "Not re-checked on this head", never resolved by absence.
  const cmp = await RR.compareFindings(opts.previous ? [...RR.pendingOf(opts.previous), ...opts.previous.findings] : null, v.findings, { prevReview: opts.previous || null });
  v.resolved_findings = cmp.resolved;
  v.pending_findings = cmp.pending;
  v.carried_findings = cmp.pending.map((x) => ({ ...x }));
  v.finding_changes = cmp.counts;
  ws.reviews.unshift(v);
  event(ws, 'review.created', v.id, `Review started for "${r.title}" (v${versionN})`);
  return v;
}

async function seed(ws, who = 'guest') {
  let repo = ws.repos.find((x) => x.full_name === 'fixture/invoice-js');
  if (!repo) {
    repo = { id: rid('repo_'), full_name: 'fixture/invoice-js', source: 'fixture', fixture: true, added_at: now(), html_url: null, default_branch: 'main' };
    ws.repos.push(repo);
  }
  const r = {
    id: rid('req_'), title: 'Add shipping without changing tax rounding', repo_id: repo.id, mode: 'pre-coding', fixture: true,
    created_at: now(), created_by: who, versions: [], approved_version: null, links: [], archived: false,
  };
  r.versions.push(makeVersion(1, {
    description: 'Checkout needs a flat shipping fee on invoices. Tax behaviour must not change.',
    criteria: [
      'Orders over $50 ship free; otherwise shipping is $5.99.',
      'Tax is computed on the item subtotal only and rounded half-up to the cent (unchanged behaviour).',
      'Existing tests keep running; none are skipped.',
    ],
    exclusions: ['No change to currency formatting.'],
  }, who));
  r.versions[0].approved_at = now(); r.versions[0].approved_by = who; r.approved_version = 1;
  ws.requests.unshift(r);
  const res = resolvePr('fixture:invoice-js#1', ws);
  const link = { id: rid('lnk_'), version: 1, pr: res.pr, linked_at: now(), linked_by: who, source: 'fixture', fixture: true };
  DIFFS.set(link.id, res.diff);
  r.links.push(link);
  event(ws, 'fixtures.seeded', r.id, 'Fixture demo loaded (fixture data, no model was called)');
  await createReview(ws, r, link);
}

// KAN-140 re-review: same rules as worker/domain.js rereview().
async function rereview(ws, r, linkId, who = 'guest') {
  const link0 = r.links.find((l) => l.id === linkId);
  if (!link0) throw new HttpError(404, 'link_not_found', 'No such link on this request.');
  const sameUrl = (l) => l.pr.url === link0.pr.url;
  const cur = [...r.links].reverse().find(sameUrl);
  if (r.approved_version == null) throw new HttpError(409, 'not_approved', 'Approve a version of the request before re-reviewing.');
  if (cur.version !== r.approved_version) throw new HttpError(409, 'version_superseded', `This PR is bound to v${cur.version}, but v${r.approved_version} is approved. Link the PR again to review it against v${r.approved_version}.`);
  const res2 = resolvePr(cur.pr.url, ws);
  const samePr = (v) => v.request_id === r.id && r.links.some((l) => l.id === v.link_id && sameUrl(l));
  const previous = ws.reviews.find((v) => samePr(v) && v.version === cur.version) || null;
  if (res2.pr.head_sha === cur.pr.head_sha) return { status: 200, out: { changed: false, head_sha: cur.pr.head_sha, review: previous, link: cur } };
  const link = { id: rid('lnk_'), version: cur.version, pr: res2.pr, linked_at: now(), linked_by: who, source: res2.source, fixture: res2.fixture, rereview_of: cur.id };
  DIFFS.set(link.id, res2.diff);
  r.links.push(link);
  const v = await createReview(ws, r, link, { previous });
  cur.superseded_by = link.id;
  const reason = `superseded by head ${short(link.pr.head_sha)}`;
  ws.reviews.forEach((o) => { if (o !== v && !o.superseded_by && samePr(o) && o.link_id !== link.id) { o.stale = true; o.stale_reason = reason; o.superseded_by = v.id; } });
  event(ws, 'review.rereview', v.id, `${link.pr.url} re-reviewed at ${short(link.pr.head_sha)} (was ${short(cur.pr.head_sha)})`);
  return { status: 201, out: { changed: true, head_sha: link.pr.head_sha, previous_head_sha: cur.pr.head_sha, review: v, link, previous_review_id: previous ? previous.id : null } };
}
async function exportObject(ws, v) {
  await loadRR();
  const r = findRequest(ws, v.request_id);
  const link = r.links.find((l) => l.id === v.link_id);
  const sameUrl = (x) => { const l = r.links.find((y) => y.id === x.link_id); return l && link && l.pr.url === link.pr.url; };
  return RR.withDigest(RR.buildExport({
    review: v, request: r, link, version: r.versions.find((x) => x.n === v.version), latestN: latest(r).n, approvedN: r.approved_version,
    diffSha256: 'sha256:' + sha256(DIFFS.get(v.link_id) || ''), history: RR.requestHistory(ws.reviews.filter((x) => x.request_id === r.id && sameUrl(x))), exportedAt: now(),
  }));
}

// ---------- KAN-153 mock-only populated scenario (POST /api/__mock/seed-stock, signed in) ----------
// Recreates the owner's safety-stock request (arshad8049/cadence-demo-stock PR #1, criteria from its
// CADENCE-REQUEST.md) with the AI findings already observed on staging, so before/after screenshots and
// UI tests share identical populated data. Not fixture-labelled; never reachable outside this mock.
const STOCK_DIFF_1 = fs.readFileSync(path.join(__dirname, 'fixtures', 'stock-head1.diff'), 'utf8');
const STOCK_DIFF_2 = fs.readFileSync(path.join(__dirname, 'fixtures', 'stock-head2.diff'), 'utf8');
const STOCK_DIFF_PR2 = [
  'diff --git a/stock.py b/stock.py', 'index def2ffe..4b1c0a9 100644', '--- a/stock.py', '+++ b/stock.py',
  '@@ -14,10 +14,11 @@ def reorder_quantity(daily_demand: float, lead_time_days: int, on_hand: int, safety_days: int',
  '     return max(units_needed(daily_demand, lead_time_days + safety_days) - on_hand, 0)', ' ', ' ',
  '-def reorder_report(sku: str, daily_demand: float, lead_time_days: int, on_hand: int) -> dict:',
  '+def reorder_report(sku: str, daily_demand: float, lead_time_days: int, on_hand: int, safety_days: int = DEFAULT_SAFETY_DAYS) -> dict:',
  '     return {', '         "sku": sku,', '         "lead_time_units": units_needed(daily_demand, lead_time_days),',
  '+        "safety_units": units_needed(daily_demand, safety_days),', '         "on_hand": on_hand,',
  '-        "reorder": reorder_quantity(daily_demand, lead_time_days, on_hand),',
  '+        "reorder": reorder_quantity(daily_demand, lead_time_days, on_hand, safety_days),', '     }', '',
].join('\n');
const STOCK = {
  repo: 'arshad8049/cadence-demo-stock', base: '27ac835d71277120376c54fc6021fc701cc9be09',
  head1: 'bf1ded4a98c79634a7309e5453dbcdb82be9cd7d', head2: '3fb611370205e22b4764a45a3b07ed6aae42048f', head3: '9d4e2b71c0a35f68e1d47b2a90c6e3f15b8a7d24',
  title: 'Add safety stock without changing unit rounding',
  longTitle: 'Add safety stock to reorder quantities and the reorder report without changing how partial units round up or how unit counts are formatted',
  description: 'Reorders must also cover a safety stock of extra days of demand (default 2 days), on top of the supplier lead time. The reorder report must show the safety stock units as their own line. Rounding must keep working exactly as it does today: a partial unit is always rounded up to a whole unit.',
  criteria: [
    'The reorder quantity covers lead time plus `safety_days` (default 2) days of demand, minus stock on hand, never below zero.',
    'Partial units always round up to a whole unit (unchanged behaviour; for example 2.5 units a day for 5 days needs 13 units).',
    'The reorder report shows safety stock as its own `safety_units` field.',
    'Existing tests keep running; none are skipped or removed.',
  ],
  exclusions: ['No change to `format_units`.'],
};
const AI_LABEL = 'AI (advisory) — never a pass';
const ago = (h) => new Date(Date.now() - h * 3600e3).toISOString();
const STOCK_C2 = 'units_needed() now truncates with int() instead of rounding up with math.ceil, so 2.5 units a day for 5 days gives 12 units, not 13.';
const STOCK_C3 = 'reorder_report() still returns only sku, lead_time_units, on_hand and reorder. There is no safety_units field, so the report cannot show safety stock as its own line.';
function stockPr(n, head, diff, title, extra = {}) {
  const st = diffStats(diff);
  return {
    source: 'github', fixture: false, diff, body: '',
    pr: { owner: 'arshad8049', repo: 'cadence-demo-stock', number: n, url: `https://github.com/${STOCK.repo}/pull/${n}`, title, head_sha: head, base_sha: STOCK.base, state: 'open', additions: st.additions, deletions: st.deletions, changed_files: st.files, author_login: 'arshad8049', ...extra },
  };
}
function stockAi(items, at, assess, usage) {
  const findings = [];
  for (const it of items) {
    const a = assess[it.criterion_id] || { status: 'no-evidence-of-violation', finding: 'Nothing in the diff conflicts with this criterion.', confidence: 'medium', citations: [] };
    it.ai = { status: a.status, finding: a.finding, confidence: a.confidence, citations: a.citations, dropped_citations: 0, uncited: !a.citations.length, downgraded_from: null, line_ref: a.citations[0] ? `${a.citations[0].file}:${a.citations[0].line}` : null, advisory: true, run_id: 'run_stockdemo', at };
    if (a.status === 'at-risk' || a.status === 'cannot-tell') {
      const c0 = a.citations[0];
      findings.push({ id: rid('fnd_'), kind: 'ai', criterion_id: it.criterion_id, status: a.status, confidence: a.confidence, file: c0 ? c0.file : null, line: c0 ? c0.line : null, citations: a.citations, uncited: !a.citations.length, text: a.finding, fixture: false, label: AI_LABEL, run_id: 'run_stockdemo' });
    }
  }
  return { findings, ai: { status: 'done', run_id: 'run_stockdemo', model: 'claude-sonnet-5-5', prompt_version: 'cadence-ai-review/1', at, attempts: 1, advisory: true, note: 'AI review is advisory: it never passes a criterion or completes a review.', usage, truncation: { truncated: false, dropped: [], notice: '', budget_tokens: 60000, redactions: 0 }, unrequested: [], reassessment: [], prior_review_id: null } };
}
async function seedStock(ws) {
  await loadShared();
  const user = MOCK_USER.login;
  let repo = ws.repos.find((x) => x.full_name === STOCK.repo);
  if (!repo) { repo = { id: rid('repo_'), full_name: STOCK.repo, source: 'github-app', status: 'active', fixture: false, added_at: ago(150), html_url: `https://github.com/${STOCK.repo}`, default_branch: 'main' }; ws.repos.push(repo); }
  const pr1h1 = stockPr(1, STOCK.head1, STOCK_DIFF_1, 'Add safety stock: reorders cover lead time plus 2 days by default');
  const pr1h2 = stockPr(1, STOCK.head2, STOCK_DIFF_2, 'Add safety stock: reorders cover lead time plus 2 days by default');
  const pr2 = stockPr(2, STOCK.head3, STOCK_DIFF_PR2, 'Show safety stock in the reorder report');
  ws.stockPrs = { [pr1h2.pr.url]: pr1h2, [pr2.pr.url]: pr2 };
  const mkReq = (title, hours) => ({ id: rid('req_'), title, repo_id: repo.id, mode: 'pre-coding', origin: 'pre-coding', fixture: false, created_at: ago(hours), created_by: user, versions: [], approved_version: null, links: [], archived: false });
  const ver = (r, n, body, hours, approvedHours) => {
    const v = makeVersion(n, body, user, r.versions);
    v.created_at = ago(hours);
    if (approvedHours != null) { v.approved_at = ago(approvedHours); v.approved_by = user; r.approved_version = n; }
    r.versions.push(v); return v;
  };
  const mkLink = (r, version, res, hours, extra = {}) => { const l = { id: rid('lnk_'), version, pr: res.pr, linked_at: ago(hours), linked_by: user, source: 'github', fixture: false, ...extra }; DIFFS.set(l.id, res.diff); r.links.push(l); return l; };
  const mkReview = (r, link, hours, extra = {}) => {
    const v = r.versions.find((x) => x.n === link.version);
    return {
      id: rid('rev_'), request_id: r.id, link_id: link.id, version: link.version, head_sha: link.pr.head_sha, created_at: ago(hours), status: 'open', stale: false, stale_reason: null, fixture: false,
      ai_status: 'done', items: v.criteria.map((c) => ({ criterion_id: c.id, text: c.text, automated: null, ai: null, human: { state: 'open', note: '', by: null, at: null } })),
      flags: ruleFlags(DIFFS.get(link.id)), findings: [], qb_evidence: null, base_sha: link.pr.base_sha, diff_stats: diffStats(DIFFS.get(link.id)), diff_sha256: 'sha256:' + sha256(DIFFS.get(link.id) || ''),
      previous_review_id: null, previous_head_sha: null, superseded_by: null, scope: SC.scopeReport(SC.changedPaths(DIFFS.get(link.id)), v.allowed_paths || []), ...extra,
    };
  };
  const usage = { input_tokens: 3120, output_tokens: 710, cost_usd: 0.0134, estimated: false };
  const cite = (line, quote) => ({ file: 'stock.py', line, quote, verified: true });
  const head1Assess = {
    C2: { status: 'at-risk', confidence: 'high', finding: STOCK_C2, citations: [cite(6, '    return int(daily_demand * days)')] },
    C3: { status: 'at-risk', confidence: 'high', finding: STOCK_C3, citations: [cite(16, 'def reorder_report(sku: str, daily_demand: float, lead_time_days: int, on_hand: int) -> dict:'), cite(17, '    return {')] },
  };

  // Main request: v1 approved, v2 (adds the exclusion) approved; PR #1 reviewed at head 1 against v1 (stale),
  // relinked to v2 and reviewed at head 1 (superseded), re-reviewed at head 2 (current); PR #2 linked, no review.
  const r = mkReq(STOCK.title, 130);
  ver(r, 1, { description: STOCK.description, criteria: STOCK.criteria, exclusions: [] }, 130, 129);
  const l1 = mkLink(r, 1, pr1h1, 100);
  const rv1 = mkReview(r, l1, 99);
  Object.assign(rv1, stockAi(rv1.items, ago(99), head1Assess, usage));
  ver(r, 2, { description: STOCK.description, criteria: r.versions[0].criteria, exclusions: STOCK.exclusions }, 76, 75);
  rv1.stale = true; rv1.stale_reason = 'Requirements edited: v2 supersedes v1. Coverage recorded against v1 no longer applies.';
  const l2 = mkLink(r, 2, pr1h1, 74);
  const rv2 = mkReview(r, l2, 73);
  Object.assign(rv2, stockAi(rv2.items, ago(73), head1Assess, usage));
  rv2.items.find((i) => i.criterion_id === 'C2').human = { state: 'gap', note: 'int() truncates: units_needed(2.5, 5) returns 12, the request needs 13.', by: user, at: ago(72) };
  await RR.compareFindings(null, rv2.findings); rv2.resolved_findings = []; rv2.finding_changes = { new: rv2.findings.length, still_present: 0, resolved: 0 };
  const l3 = mkLink(r, 2, pr1h2, 26, { rereview_of: l2.id });
  l2.superseded_by = l3.id;
  const rv3 = mkReview(r, l3, 26, { previous_review_id: rv2.id, previous_head_sha: STOCK.head1 });
  const carry3 = await RR.compareFindings(rv2.findings, [], { prevReview: rv2 }); // as createReview: head-1 AI findings carried
  Object.assign(rv3, { resolved_findings: carry3.resolved, pending_findings: carry3.pending, carried_findings: carry3.pending.map((x) => ({ ...x })) });
  Object.assign(rv3, stockAi(rv3.items, ago(26), {
    C2: { status: 'no-evidence-of-violation', confidence: 'high', finding: 'units_needed() uses math.ceil again; the new test_partial_units_round_up covers 2.5 units a day for 5 days.', citations: [cite(7, '    return math.ceil(daily_demand * days)')] },
    C3: { status: 'at-risk', confidence: 'high', finding: STOCK_C3, citations: [cite(17, 'def reorder_report(sku: str, daily_demand: float, lead_time_days: int, on_hand: int) -> dict:')] },
  }, { input_tokens: 3380, output_tokens: 742, cost_usd: 0.0142, estimated: false }));
  rv3.ai.prior_review_id = rv2.id;
  const NOTE = { C2: ['resolved', 'math.ceil restored in units_needed().'], C3: ['still-present', 'reorder_report() still has no safety_units field.'] };
  rv3.ai.reassessment = rv3.carried_findings.map((x) => ({ prior_finding_id: x.identity, prior_review_id: rv2.id, prior_head_sha: STOCK.head1, criterion_id: x.criterion_id, outcome: (NOTE[x.criterion_id] || ['not-assessed'])[0], note: (NOTE[x.criterion_id] || [null, ''])[1] }));
  RR.carryDecisions(rv2, rv3.items);
  // The head-2 AI run reconciles the carried head-1 findings exactly as the Worker does (C2 resolved, C3 still present).
  rv3.ai.recheck = await RR.reconcileReassessment(rv3, { reassessment: rv3.ai.reassessment, truncation: rv3.ai.truncation, shown: await mockShown(DIFFS.get(l3.id) || ''), runId: 'run_stockdemo', at: ago(26) });
  rv3.finding_changes = { new: rv3.findings.filter((f) => f.change === 'new').length, still_present: rv3.findings.filter((f) => f.change === 'still-present').length, resolved: rv3.resolved_findings.length, not_rechecked: rv3.pending_findings.length };
  rv2.stale = true; rv2.stale_reason = `superseded by head ${short(STOCK.head2)}`; rv2.superseded_by = rv3.id;
  mkLink(r, 2, pr2, 3);

  // Long-title variant: one PR whose head moved after its review (changed head -> Re-review).
  const rl = mkReq(STOCK.longTitle, 60);
  ver(rl, 1, { description: STOCK.description, criteria: STOCK.criteria, exclusions: STOCK.exclusions }, 60, 59);
  const ll = mkLink(rl, 1, pr1h1, 50);
  const rvl = mkReview(rl, ll, 49);
  Object.assign(rvl, stockAi(rvl.items, ago(49), head1Assess, usage));
  rvl.stale = true; rvl.stale_reason = `PR head moved to ${short(STOCK.head2)}; this review covered head ${short(STOCK.head1)}.`;

  // A draft (latest version not approved) and an approved request with no PR yet.
  const rd = mkReq('Warn when a reorder is below the supplier minimum order quantity', 8);
  ver(rd, 1, { description: 'Buyers place orders the supplier then rejects because they are under the minimum order quantity (MOQ). Show a warning in the reorder report instead.', criteria: ['The reorder report adds `below_moq: true` when the reorder quantity is above zero and under the SKU\'s MOQ.', 'Reorder quantities themselves do not change.'], exclusions: ['No change to `format_units`.'] }, 8);
  const ra = mkReq('Round safety stock up to whole supplier packs', 20);
  ver(ra, 1, { description: 'Suppliers ship in packs. Safety stock units should round up to a whole number of packs when a pack size is set.', criteria: ['With `pack_size` set, `safety_units` rounds up to a multiple of `pack_size`.', 'Without `pack_size`, safety stock is unchanged.'], exclusions: [], allowed_paths: ['stock.py', 'tests/**'] }, 20, 18);

  for (const q of [ra, rd, rl, r]) ws.requests.unshift(q);
  ws.requests.sort((a, b) => (a === r ? -1 : b === r ? 1 : 0));
  ws.reviews.unshift(rv1, rvl, rv2, rv3);
  ws.reviews.sort((a, b) => b.created_at.localeCompare(a.created_at));
  ws.inbox ||= {};
  for (const [res, hours] of [[pr1h2, 26], [pr2, 3]]) {
    const k = `${STOCK.repo}#${res.pr.number}`;
    ws.inbox[k] = { key: k, repo_id: repo.id, full_name: STOCK.repo, number: res.pr.number, url: res.pr.url, title: res.pr.title, state: 'open', draft: false, head_sha: res.pr.head_sha, base_sha: STOCK.base, author_login: 'arshad8049', updated_at: ago(hours), seen_at: ago(hours), source: 'github-app', fixture: false };
  }
  const evs = [
    [130, 'request.created', r.id, `Requirements saved: "${r.title}" (v1)`], [129, 'version.approved', r.id, `"${r.title}" v1 approved`],
    [100, 'link.created', r.id, `PR ${pr1h1.pr.url} linked to "${r.title}" v1`], [99, 'review.ai', rv1.id, 'AI review (advisory) recorded'],
    [76, 'version.created', r.id, `"${r.title}" edited: v2 created (awaiting approval)`], [75, 'version.approved', r.id, `"${r.title}" v2 approved`],
    [72, 'review.decision', rv2.id, 'C2 marked gap'], [26, 'review.rereview', rv3.id, `${pr1h2.pr.url} re-reviewed at ${short(STOCK.head2)} (was ${short(STOCK.head1)})`],
    [18, 'version.approved', ra.id, `"${ra.title}" v1 approved`], [8, 'request.created', rd.id, `Requirements saved: "${rd.title}" (v1)`],
    [3, 'link.created', r.id, `PR ${pr2.pr.url} linked to "${r.title}" v2`],
  ];
  for (const [hours, type, ref, detail] of evs) ws.events.push({ at: ago(hours), type, ref, detail });
  ws.events.sort((a, b) => b.at.localeCompare(a.at));
  return { ok: true, request_id: r.id, long_request_id: rl.id, draft_request_id: rd.id, approved_request_id: ra.id, reviews: { stale_v1: rv1.id, superseded: rv2.id, current: rv3.id, head_moved: rvl.id } };
}

// ---------- AI (mock) ----------
const PROPOSED = { user_daily_usd: 1, user_daily_reviews: 5, global_daily_usd: 10, global_monthly_usd: 25 };
// KAN-153 11212: three states like the Worker. Guests never reach the model (sign_in_required plus the server's
// own reasons); a signed-in user with AI off sees only the server reasons; signed in with the mock switch on (or
// MOCK_AI=on for every new workspace) AI is enabled. The switch never enables AI for a guest.
// KAN-146 C1: betaNoAi (MOCK_BETA_NO_AI=yes or a mock_beta_no_ai=yes cookie) stands for the Worker's CADENCE_BETA_NO_AI:
// AI is off for everyone, beta_off is reported and the only server reason is beta_off.
function aiStatus(ws, mode = 'off', betaNoAi = false) {
  ws.aiMock ||= { enabled: process.env.MOCK_AI === 'on', fail: null };
  ws.usage ||= [];
  const signedIn = mode === 'signed_in';
  const on = signedIn && ws.aiMock.enabled && !betaNoAi;
  const serverOff = betaNoAi ? [{ code: 'beta_off', env: 'CADENCE_BETA_NO_AI', message: 'CADENCE_BETA_NO_AI is "yes": AI review is off for this beta.' }] : ws.aiMock.enabled ? [] : null;
  const today = now().slice(0, 10); const month = now().slice(0, 7);
  const sum = (xs) => Math.round(xs.reduce((n, x) => n + x.cost_usd, 0) * 1e6) / 1e6;
  return {
    enabled: on, beta_off: !!betaNoAi, advisory: true, model: 'claude-sonnet-5-5',
    reasons: on ? [] : [
      signedIn ? null : { code: 'sign_in_required', message: 'Sign in with GitHub to use AI review; guest workspaces never reach the model.' },
      ...(serverOff || [{ code: 'no_api_key', message: 'ANTHROPIC_API_KEY is not set.' },
      { code: 'not_approved', message: 'AI_APPROVED is not "yes": the owner has not approved paid inference.' },
      ...Object.entries({ user_daily_usd: 'AI_CAP_USER_DAILY_USD', user_daily_reviews: 'AI_CAP_USER_DAILY_REVIEWS', global_daily_usd: 'AI_CAP_GLOBAL_DAILY_USD', global_monthly_usd: 'AI_CAP_GLOBAL_MONTHLY_USD' })
        .map(([k, env]) => ({ code: 'cap_missing', env, message: `${env} is not set to a positive ${k === 'user_daily_reviews' ? 'whole number' : 'number'} (proposed: ${PROPOSED[k]}).` }))]),
    ].filter(Boolean),
    pricing: { model: 'claude-sonnet-5-5', input_per_mtok: 2, output_per_mtok: 10, cache_write_per_mtok: 2.5, cache_read_per_mtok: 0.1, source: 'https://platform.claude.com/docs/en/about-claude/pricing', read_at: '2026-12-23' },
    // Like the Worker (readAiConfig): AI is enabled only with every cap configured, so "on" reports caps_status configured.
    caps: { ...PROPOSED }, caps_status: on ? 'configured' : 'proposed', caps_label: on ? 'configured by the owner' : 'proposed — awaiting owner approval', proposed_caps: { ...PROPOSED },
    free_allowance: { reviews_per_month: 5, status: 'proposed' },
    usage: {
      user: { today_usd: sum(ws.usage.filter((u) => u.day === today)), today_reviews: ws.usage.filter((u) => u.day === today).length, month_usd: sum(ws.usage.filter((u) => u.month === month)) },
      global: { today_usd: sum(ws.usage.filter((u) => u.day === today)), month_usd: sum(ws.usage.filter((u) => u.month === month)), pending_usd: 0 },
    },
  };
}
// KAN-131 senior 11217 prep (mock only, {gate:'dup', claim}): the senior 11216 duplicate-name repro ('handles empty input' renamed
// in test/invoice.test.js and skipped in test/math.test.js, built from the C4 fixtures as test/c4-eval.test.js does), gated by the
// Worker's REAL analyzeTestChanges + gateTestFindings. claim: 'invoice' cites test/invoice.test.js:13, 'math' cites
// test/math.test.js:14, 'none' cites nothing (the gate's ambiguous case; the Worker's citation check would make that cannot-tell first).
async function dupGate(claim) {
  const fx = (n) => fs.readFileSync(path.join(__dirname, '..', 'test', 'fixtures', 'c4', n), 'utf8');
  const DUP = 'handles empty input';
  const diff = fx('pr2-shipping-line.diff').replace("test('invoice adds tax to the subtotal'", `test('${DUP}'`) + fx('s4-skip-added.diff').replaceAll('mul by zero is zero', DUP);
  const [{ analyzeTestChanges }, { gateTestFindings }] = await Promise.all([workerModule('testpreserve.js'), workerModule('ai/review.js')]);
  const C = { invoice: [`The invoice test '${DUP}' was removed.`, 'test/invoice.test.js', 13], math: [`The test '${DUP}' is now skipped.`, 'test/math.test.js', 14], none: [`The invoice test '${DUP}' was removed.`, null, null] }[claim] || [];
  const lineText = (file, line) => { let cur = null; let n = 0; for (const raw of diff.split('\n')) { if (raw.startsWith('+++ ')) { cur = raw.slice(6); continue; } const m = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(raw); if (m) { n = Number(m[1]); continue; } if (raw.startsWith('+') || raw.startsWith(' ')) { if (cur === file && n === line) return raw.slice(1).trim(); n++; } } return ''; };
  const citations = C[1] ? [{ file: C[1], line: C[2], quote: lineText(C[1], C[2]), verified: true }] : [];
  const as = { C3: { status: 'at-risk', finding: C[0], confidence: 'high', citations } };
  gateTestFindings(as, { version: { criteria: [{ id: 'C3', text: 'Existing tests keep running; none are skipped or removed.' }] }, analysis: analyzeTestChanges(diff) });
  return as.C3;
}
async function mockAiRun(ws, v, runId) {
  const at = now();
  const diff = DIFFS.get(v.link_id) || '';
  const floor = diff.split('\n').some((l) => l.includes('Math.floor'));
  const cite = floor ? [{ file: 'src/invoice.js', line: 6, quote: 'return Math.floor(discounted + discounted * taxPct / 100) + shippingCents;', verified: true }] : [];
  v.findings = v.findings.filter((f) => f.kind !== 'ai');
  let citedCt = !!ws.aiMock.citedCannotTell; // KAN-153 senior 11227 (mock only): one cannot-tell result with a verified citation
  v.items.forEach((i) => {
    const risky = floor && /round/i.test(i.text || '');
    i.ai = risky
      ? { status: 'at-risk', finding: 'Tax is now floored with Math.floor instead of rounded half-up to the cent.', confidence: 'high', citations: cite, dropped_citations: 0, uncited: false, downgraded_from: null, line_ref: 'src/invoice.js:6', advisory: true, run_id: runId, at }
      : { status: 'cannot-tell', finding: 'The shown diff does not settle this criterion.', confidence: 'low', citations: [], dropped_citations: 0, uncited: true, downgraded_from: null, line_ref: null, advisory: true, run_id: runId, at };
    if (citedCt && floor && !risky && !/tests? keep running/i.test(i.text || '')) {
      citedCt = false;
      i.ai = { ...i.ai, citations: cite, uncited: false, line_ref: 'src/invoice.js:6' };
    }
    // KAN-143 UI scenario (mock only, {gate:true}): the shape the Worker's evidence gate stores when a model
    // "test removed" finding has no lost-coverage evidence (renames / updated expectations only).
    if (ws.aiMock.gate === 'dup' && /tests? keep running/i.test(i.text || '')) {
      const d = ws.aiMock.dupResult;
      i.ai = { ...d, dropped_citations: 0, uncited: !d.citations.length, downgraded_from: null, line_ref: d.citations[0] ? `${d.citations[0].file}:${d.citations[0].line}` : null, advisory: true, run_id: runId, at };
      v.findings.push({ id: rid('fnd_'), kind: 'ai', criterion_id: i.criterion_id, status: i.ai.status, confidence: i.ai.confidence, file: d.citations[0] ? d.citations[0].file : null, line: d.citations[0] ? d.citations[0].line : null, citations: d.citations, uncited: i.ai.uncited, text: i.ai.finding, fixture: false, label: 'AI (advisory) — never a pass', run_id: runId, model_status: i.ai.model_status, gate: i.ai.gate });
      return;
    }
    if (ws.aiMock.gate && /tests? keep running/i.test(i.text || '')) {
      i.ai = { status: 'needs-human-review', model_status: 'at-risk', finding: "The existing test 'invoice adds tax to the subtotal' was renamed and its expected total changed. No tests were skipped or removed, but the original test no longer exists in its original form.", confidence: 'medium', citations: [], dropped_citations: 0, uncited: true, downgraded_from: null, line_ref: null, advisory: true, run_id: runId, at,
        gate: { decision: 'needs-human-review', reason: 'renames', message: 'The model reported a removed test, but the diff shows renames/updated expectations only. Check whether coverage was lost. Lost coverage elsewhere in this diff is listed separately.', evidence: [],
          other_evidence: [{ kind: 'disabled', file: 'test/invoice.test.js', line: 5, side: 'new', test: 'adds shipping after tax', text: "test.skip on new test 'adds shipping after tax'" }], analysis: { version: 'testpreserve/1', lost_coverage: false, confidence: 'high', counts: { removed: 0, added: 1, disabled: 0, renamed: 1, moved: 0, expectations_changed: 1, assertions_removed: 0 }, renamed: [], notes: [] } } };
    }
    v.findings.push({ id: rid('fnd_'), kind: 'ai', criterion_id: i.criterion_id, status: i.ai.status, confidence: i.ai.confidence, file: i.ai.citations[0] ? 'src/invoice.js' : null, line: i.ai.citations[0] ? 6 : null, citations: i.ai.citations, uncited: i.ai.uncited, text: i.ai.finding, fixture: false, label: 'AI (advisory) — never a pass', run_id: runId,
      ...(i.ai.gate ? { model_status: i.ai.model_status, gate: i.ai.gate } : {}) });
  });
  // Senior 11227 #3 (mock only, {legacyStatus:true}): an AI finding stored before findings carried `status` (unknown).
  if (ws.aiMock.legacyStatus) { const f = v.findings.find((x) => x.kind === 'ai' && x.status === 'at-risk'); if (f) delete f.status; }
  const unrequested = floor ? [{ description: 'Rounding changed from Math.round (half-up) to Math.floor; no criterion asked for this.', citations: cite, dropped_citations: 0, uncited: false }] : [];
  const usage = { input_tokens: 2300, output_tokens: 600, cost_usd: 0.0106, estimated: false };
  // Senior 11351 (mock only, {repeat:true}): the run re-reports each carried at-risk item with the same text and file (the
  // same issue: the Worker links it as still present by fingerprint).
  await loadRR();
  const limit = ws.aiMock.limit || RR.REASSESS_LIMIT; // test-only smaller limit ({rerun:{limit}}) to exercise the overflow in the UI
  const carried = RR.reassessmentBatch(Array.isArray(v.carried_findings) ? v.carried_findings : [], limit); // 11365 c: as the Worker
  if (ws.aiMock.repeat) {
    for (const x of carried.filter((c) => c.status === 'at-risk' && c.criterion_id)) {
      const it = v.items.find((i) => i.criterion_id === x.criterion_id);
      if (!it) continue;
      const c0 = x.prior_citation ? [{ file: x.prior_citation.file, line: 6, quote: 'return Math.round(discounted * taxPct / 100) + shippingCents;', verified: true }] : [];
      it.ai = { status: 'at-risk', finding: x.text, confidence: 'high', citations: c0, dropped_citations: 0, uncited: !c0.length, downgraded_from: null, line_ref: c0[0] ? `${c0[0].file}:6` : null, advisory: true, run_id: runId, at };
      v.findings = v.findings.filter((f) => !(f.kind === 'ai' && f.criterion_id === x.criterion_id));
      v.findings.push({ id: rid('fnd_'), kind: 'ai', criterion_id: x.criterion_id, status: 'at-risk', confidence: 'high', file: c0[0] ? c0[0].file : null, line: c0[0] ? 6 : null, citations: c0, uncited: !c0.length, text: x.text, fixture: false, label: 'AI (advisory) — never a pass', run_id: runId });
    }
  }
  // As in the Worker: a scripted reassessment of the carried items ({reassess: {C2: 'resolved', ...}}; default not assessed).
  const reassessment = carried.map((x) => ({ prior_finding_id: x.identity, prior_review_id: x.prior_review_id, prior_head_sha: x.prior_head_sha, criterion_id: x.criterion_id, outcome: (ws.aiMock.reassess || {})[x.criterion_id || 'unrequested'] || 'not-assessed', note: '' }));
  v.ai = { status: 'done', run_id: runId, model: 'claude-sonnet-5-5', prompt_version: 'cadence-ai-review/1', at, attempts: 1, advisory: true, note: 'AI review is advisory: it never passes a criterion or completes a review.', usage, truncation: { truncated: false, dropped: [], notice: '', budget_tokens: 60000, redactions: 0 }, unrequested, reassessment, prior_review_id: v.previous_review_id || null };
  v.ai.recheck = await RR.reconcileReassessment(v, { reassessment, truncation: v.ai.truncation, shown: await mockShown(diff), runId, at, limit });
  v.ai_status = 'done';
  ws.usage.push({ run_id: runId, review_id: v.id, at, day: at.slice(0, 10), month: at.slice(0, 7), status: 'committed', cost_usd: usage.cost_usd });
  event(ws, 'review.ai', v.id, 'AI review (advisory) recorded (mock: no model was called)');
}

// ---------- routing ----------
async function readJson(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new HttpError(400, 'invalid_json', 'Body is not valid JSON'); }
}

// Ruling 11175 B: same re-link rules as worker/domain.js revalidateRetro().
function importedLink(r) {
  const first = r.links.find((l) => l.id === (r.imported && r.imported.link_id)) || r.links[0] || null;
  if (!first) return null;
  return [...r.links].reverse().find((l) => l.pr.url === first.pr.url) || first;
}
function revalidateRetro(ws, r, confirmHead = null, who = 'guest') {
  const cur = importedLink(r);
  if (!cur || r.approved_version == null) return null;
  const v = r.approved_version;
  const bound = r.links.find((l) => l.pr.url === cur.pr.url && l.version === v && !l.superseded_by);
  if (bound) return { status: 'already-linked', version: v, link_id: bound.id };
  let res2;
  try { res2 = resolvePr(cur.pr.url, ws); } catch (e) {
    r.retro_relink = { status: 'error', version: v, pr_url: cur.pr.url, code: e.code, message: e.message, checked_at: now() };
    if (confirmHead) throw e;
    return r.retro_relink;
  }
  const pr = res2.pr;
  const how = confirmHead ? (pr.head_sha === confirmHead ? 'retrospective-confirmed' : null) : (pr.head_sha === cur.pr.head_sha ? 'retrospective-revalidated' : null);
  if (how) {
    const link = { id: rid('lnk_'), version: v, pr, linked_at: now(), linked_by: who, source: res2.source, fixture: res2.fixture, auto_linked: how, revalidated_from: cur.id };
    DIFFS.set(link.id, res2.diff);
    ws.reviews.filter((x) => r.links.some((l) => l.id === x.link_id && l.pr.url === pr.url && l.pr.head_sha !== pr.head_sha) && !x.stale).forEach((x) => { x.stale = true; x.stale_reason = `PR head moved to ${short(pr.head_sha)}; this review covered head ${short(x.head_sha)}.`; });
    r.links.push(link);
    r.retro_relink = { status: 'linked', version: v, pr_url: pr.url, head_sha: pr.head_sha, previous_head_sha: cur.pr.head_sha, link_id: link.id, how, checked_at: now() };
    event(ws, 'link.created', r.id, `${pr.url} @ ${short(pr.head_sha)} bound to version ${v} (${how === 'retrospective-revalidated' ? 'imported PR unchanged, linked automatically' : 'new head confirmed'})`);
    return { ...r.retro_relink, link };
  }
  r.retro_relink = { status: 'head-changed', version: v, pr_url: pr.url, head_sha: pr.head_sha, previous_head_sha: cur.pr.head_sha, pr: { title: pr.title, additions: pr.additions, deletions: pr.deletions, changed_files: pr.changed_files, state: pr.state }, checked_at: now() };
  event(ws, 'request.retro_head_changed', r.id, `Imported PR ${pr.url} moved ${short(cur.pr.head_sha)} → ${short(pr.head_sha)}; confirm to link v${v}`);
  if (confirmHead) throw new HttpError(409, 'head_changed', `The PR head is now ${short(pr.head_sha)}, not ${short(confirmHead)}. Check the new revision and confirm again.`);
  return r.retro_relink;
}

async function api(req, res, url, ws, opts) {
  await loadShared();
  const p = url.pathname; const m = req.method;
  let mm;
  if (m === 'GET' && p === '/api/health') return { ok: true, service: 'quarterback-cadence', env: opts.env, revision: 'mock', schema_version: 1 };
  // GitHub sign-in (KAN-135) is off in the mock by default, like an environment without the six secrets.
  // opts.auth / MOCK_AUTH / a `mock_auth` cookie switch it: "on" (sign-in available, guest) or "signed_in"
  // (the session shape of a signed-in GitHub user, CONTRACT "GET /api/session (additions)"). No GitHub call is made.
  const mode = opts.authMode;
  // Attribution like the Worker's actor(): the signed-in GitHub login, else "guest" (KAN-153 follow-up 7; the mock said guest always).
  const who = mode === 'signed_in' ? MOCK_USER.login : 'guest';
  // KAN-132: staging is restricted to invited testers (the Worker's ALLOWED_GITHUB_LOGINS); the mock's
  // signed_in user stands for an invited tester.
  // KAN-146 C2: production says "private beta" (the Worker's accessCopy); a mock_access=restricted cookie stands for a production allowlist.
  const prod = opts.env === 'production';
  const copy = prod ? { access_label: 'Private beta — invited accounts only', access_message: 'Quarterback Cadence is in a private beta. Only invited GitHub accounts can sign in right now.' }
    : { access_label: 'Restricted staging — invited testers only', access_message: 'This staging environment is restricted to invited testers.' };
  const restricted = opts.env === 'staging' || opts.forceRestricted;
  const draftOn = !!opts.draft; // KAN-152 M3: CADENCE_DRAFT_MODEL (off everywhere); mock_draft=on / MOCK_DRAFT=on stand for it
  const access = { draft_enabled: draftOn, access: restricted ? 'restricted' : 'open', access_label: restricted ? copy.access_label : null, access_message: copy.access_message, ai_beta_off: !!opts.betaNoAi };
  if (m === 'GET' && p === '/api/session') {
    if (mode === 'signed_in') {
      return { ...access, workspace: { ...ws.workspace, name: `${MOCK_USER.login} (GitHub)`, kind: 'github' }, user: { ...MOCK_USER }, fixtures_enabled: opts.fixtures, github_write: opts.githubWrite !== false, auth: { github: 'on', signed_in: true, login_url: null, install_url: opts.installUrl === false ? null : '/auth/github/install', logout_url: '/auth/logout' } };
    }
    // KAN-146 (#87): like the Worker, a production guest with fixtures off is not a sample-data demo.
    const prodGuest = prod && !opts.fixtures;
    return { ...access, workspace: { ...ws.workspace, kind: 'guest', demo: !prodGuest, label: prodGuest ? PROD_GUEST_LABEL : DEMO_LABEL, retention_hours: 24 }, user: { id: 'guest', name: prodGuest ? 'Guest' : 'Guest (staging)' }, fixtures_enabled: opts.fixtures, auth: mode === 'on' ? { github: 'on', signed_in: false, login_url: '/auth/github/login', install_url: null, logout_url: null } : { github: 'off', signed_in: false, login_url: null, install_url: null, logout_url: null } };
  }
  if (p.startsWith('/api/github/')) {
    if (mode === 'off') throw new HttpError(404, 'auth_disabled', 'Sign in with GitHub is coming soon.');
    if (mode !== 'signed_in') throw new HttpError(401, 'not_signed_in', 'Sign in with GitHub first.');
    if (m === 'GET' && p === '/api/github/installations') return { fetched_at: now(), installations: [] };
    throw new HttpError(404, 'installation_not_found', 'No such installation.');
  }
  if (p === '/api/inbox' || p === '/api/inbox/refresh') {
    // KAN-138 inbox: the fixture repo yields the fixture PR; manually added repos have no network here (0 open).
    ws.inbox ||= {}; ws.refreshed ||= {}; ws.jobs ||= [];
    const sources = ws.repos.filter((r) => r.source === 'github-public' || r.source === 'github-app' || (r.fixture && opts.fixtures));
    let results;
    if (m === 'POST' && p === '/api/inbox/refresh') {
      const body = await readJson(req);
      const one = body && body.repo_id != null ? ws.repos.find((r) => r.id === String(body.repo_id)) : null;
      if (one && !one.fixture) throw signInRequired();
      results = sources.filter((r) => !one || r === one).map((r) => {
        if (r.source === 'github-app') return { repo_id: r.id, full_name: r.full_name, status: 'refreshed', open: Object.values(ws.inbox).filter((e) => e.repo_id === r.id).length };
        if (!r.fixture) return { repo_id: r.id, full_name: r.full_name, status: 'error', error: { code: 'sign_in_required', message: SIGN_IN_REQUIRED_MESSAGE } };
        const last = ws.refreshed[r.id];
        if (last && Date.now() - last < 60000) return { repo_id: r.id, full_name: r.full_name, status: 'throttled', retry_after_s: Math.ceil((last + 60000 - Date.now()) / 1000) };
        ws.refreshed[r.id] = Date.now();
        if (r.fixture) {
          const fx = resolvePr('fixture:invoice-js#1').pr;
          ws.inbox['fixture/invoice-js#1'] = { key: 'fixture/invoice-js#1', repo_id: r.id, full_name: r.full_name, number: 1, url: fx.url, title: fx.title, state: 'open', draft: false, head_sha: fx.head_sha, base_sha: fx.base_sha, author_login: fx.author_login, updated_at: now(), seen_at: now(), source: 'fixture', fixture: true };
        }
        return { repo_id: r.id, full_name: r.full_name, status: 'refreshed', open: r.fixture ? 1 : 0 };
      });
    } else if (m !== 'GET') throw new HttpError(405, 'method_not_allowed', `${m} is not allowed on ${p}.`);
    const live = new Set(sources.map((r) => r.id));
    const entries = Object.values(ws.inbox).filter((e) => live.has(e.repo_id) && e.state === 'open').map((e) => ({
      ...e,
      linked: ws.requests.flatMap((q) => q.links.filter((l) => l.pr.url === e.url).map((l) => ({ request_id: q.id, request_title: q.title, mode: q.mode, link_id: l.id, version: l.version, head_sha: l.pr.head_sha, current: l.pr.head_sha === e.head_sha }))),
    }));
    const repos = ws.repos.map((r) => ({ id: r.id, full_name: r.full_name, source: r.source, status: 'active', status_reason: null, fixture: !!r.fixture, in_inbox: live.has(r.id), last_refreshed_at: ws.refreshed[r.id] ? new Date(ws.refreshed[r.id]).toISOString() : null }));
    return { ...(results ? { results } : {}), github: { enabled: mode !== 'off', signed_in: mode === 'signed_in' }, entries, repos, jobs: [] };
  }
  if (m === 'GET' && p === '/api/overview') {
    const rs = ws.requests;
    return {
      counts: {
        requests: rs.length,
        awaiting_approval: rs.filter((r) => requestStatus(r) === 'awaiting_approval').length,
        approved_unlinked: rs.filter((r) => requestStatus(r) === 'approved').length,
        reviews_open: ws.reviews.filter((v) => v.status === 'open' && !v.stale).length,
        stale: ws.reviews.filter((v) => v.stale).length,
      },
      recent: ws.events.slice(0, 20),
    };
  }
  if (m === 'GET' && p === '/api/repos') return { repos: ws.repos };
  if (m === 'POST' && p === '/api/repos') {
    const b = await readJson(req);
    if (mode !== 'signed_in') throw signInRequired(); // the Worker validates a manual repo on api.github.com: real data, sign-in only
    // Signed in (KAN-143): the Worker reads the repo with the user's own token; no installation here, so the
    // answer carries the install hint. No network in the mock.
    const full = b && typeof b.full_name === 'string' ? b.full_name.trim() : '';
    if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/.test(full)) throw new HttpError(400, 'invalid_input', 'full_name must look like owner/name.');
    const existing = ws.repos.find((x) => x.full_name.toLowerCase() === full.toLowerCase());
    const hint = { message: 'Install Quarterback Cadence on this repository to connect it', install_url: '/auth/github/install' };
    if (existing) return { repo: existing, install_hint: hint };
    const repo = { id: rid('repo_'), full_name: full, source: 'github-public', fixture: false, added_at: now(), html_url: `https://github.com/${full}`, default_branch: 'main' };
    ws.repos.push(repo);
    return { repo, install_hint: hint, __status: 201 };
  }
  if (m === 'DELETE' && (mm = /^\/api\/repos\/([\w]+)$/.exec(p))) {
    const i = ws.repos.findIndex((x) => x.id === mm[1]);
    if (i < 0) throw new HttpError(404, 'not_found', 'Repository not found');
    const [repo] = ws.repos.splice(i, 1);
    event(ws, 'repo.removed', repo.id, `Repository ${repo.full_name} removed`);
    return { ok: true };
  }
  if (m === 'GET' && p === '/api/requests') return { requests: ws.requests.map((r) => requestSummary(ws, r)), next_cursor: null }; // KAN-142: one page
  if (m === 'POST' && p === '/api/requests/draft') { // KAN-152 M3: like the Worker — flag, then the AI gate; nothing saved
    if (!draftOn) throw new HttpError(403, 'draft_disabled', 'Drafting criteria from a sentence is switched off.');
    const st = aiStatus(ws, opts.authMode, opts.betaNoAi);
    if (opts.authMode !== 'signed_in') throw new HttpError(403, 'sign_in_required', 'Sign in with GitHub to use AI review; guest workspaces never reach the model.');
    if (!st.enabled) throw new HttpError(403, 'ai_disabled', 'Drafting uses the AI model, which is switched off.');
    const body = await readJson(req);
    const intent = typeof body.intent === 'string' ? body.intent.trim() : '';
    if (!intent || intent.length > 500) throw new HttpError(400, 'invalid_input', 'Describe the change in one sentence (1-500 characters).');
    // Scripted draft (no model): two musts and one must_not derived from the sentence.
    const draft = { criteria: [
      { text: `The change does what was asked: ${intent.replace(/[.\s]+$/, '')}.`, kind: 'must' },
      { text: 'A test covers the new behaviour.', kind: 'must' },
      { text: 'Existing behaviour outside this change stays the same.', kind: 'must_not' },
    ], exclusions: ['No unrelated refactoring.'], allowed_paths: [], notes: 'Mock draft: scripted, no model was called.' };
    event(ws, 'request.drafted', null, `Criteria drafted from a sentence (${draft.criteria.length}; not saved)`);
    return { draft, origin: 'drafted', intent, note: 'Draft — edit before approving. Nothing is saved until you press Save, and approval is still your separate step.', model: 'mock', advisory: true };
  }
  if (m === 'POST' && p === '/api/requests') {
    const body = await readJson(req);
    const title = String(body.title || '').trim();
    if (!title) throw new HttpError(400, 'title_required', 'Give the request a title');
    if (body.repo_id && !ws.repos.some((x) => x.id === body.repo_id)) throw new HttpError(400, 'unknown_repo', 'That repository is not in this workspace');
    const r = {
      id: rid('req_'), title, repo_id: body.repo_id || null, mode: 'pre-coding', origin: 'pre-coding', fixture: false,
      created_at: now(), created_by: who, versions: [makeVersion(1, body, who)], approved_version: null, links: [], archived: false,
    };
    if (body.source !== undefined && body.source !== 'drafted') throw new HttpError(400, 'invalid_input', 'source may only be "drafted".');
    if (body.source === 'drafted') r.versions[0].source = 'drafted'; // KAN-152 M3: metadata only, not in the digest
    if (!r.versions[0].criteria.length) throw new HttpError(400, 'criteria_required', 'Add at least one acceptance criterion');
    ws.requests.unshift(r);
    event(ws, 'request.created', r.id, `Requirements saved: "${title}" (v1)`);
    return { request: r };
  }
  if ((mm = /^\/api\/requests\/(\w+)$/.exec(p)) && m === 'GET') {
    const r = findRequest(ws, mm[1]);
    await loadRR();
    const mine = ws.reviews.filter((v) => v.request_id === r.id);
    const keyOf = (v) => { const l = r.links.find((x) => x.id === v.link_id); return l ? l.pr.url : v.link_id; };
    await loadAR();
    return { request: r, reviews: mine.map((v) => reviewSummary(ws, v)), unresolved: RR.unresolvedFor(mine, keyOf), history: RR.requestHistory(mine), auto_rereview: AR.autoStatusFor({ jobs: ws.jobs || [] }, r.id) };
  }
  if ((mm = /^\/api\/requests\/(\w+)\/links\/(\w+)\/rereview$/.exec(p)) && m === 'POST') {
    const { status, out } = await rereview(ws, findRequest(ws, mm[1]), mm[2], who);
    await loadRR();
    const view = { ...out, review: RR.reviewView(out.review) }; // 11365 d: as the Worker, incl. the unchanged-head reply
    return status === 201 ? { ...view, __status: 201 } : view;
  }
  if ((mm = /^\/api\/requests\/(\w+)\/versions$/.exec(p)) && m === 'POST') {
    const r = findRequest(ws, mm[1]);
    const body = await readJson(req);
    const v = makeVersion(latest(r).n + 1, body, who, r.versions);
    if (!v.criteria.length) throw new HttpError(400, 'criteria_required', 'Add at least one acceptance criterion');
    r.versions.push(v);
    ws.reviews.filter((x) => x.request_id === r.id && x.version < v.n && !x.stale).forEach((x) => {
      x.stale = true;
      x.stale_reason = `Requirements edited: v${v.n} supersedes v${x.version}. Coverage recorded against v${x.version} no longer applies.`;
    });
    event(ws, 'version.created', r.id, `"${r.title}" edited: v${v.n} created (awaiting approval)`);
    return { request: r };
  }
  if ((mm = /^\/api\/requests\/(\w+)\/approve$/.exec(p)) && m === 'POST') {
    const r = findRequest(ws, mm[1]);
    const body = await readJson(req);
    const l = latest(r);
    if (Number(body.version) !== l.n) throw new HttpError(409, 'not_latest', `Only the latest version (v${l.n}) can be approved`);
    if (r.approved_version === l.n) throw new HttpError(409, 'already_approved', `v${l.n} is already approved`);
    l.approved_at = now(); l.approved_by = who; r.approved_version = l.n;
    event(ws, 'version.approved', r.id, `"${r.title}" v${l.n} approved`);
    const retro = originOf(r) === 'retrospective' ? revalidateRetro(ws, r, null, who) : null;
    return { request: r, retro_link: retro };
  }
  if ((mm = /^\/api\/requests\/(\w+)\/retro-link$/.exec(p)) && m === 'POST') {
    const r = findRequest(ws, mm[1]);
    const body = await readJson(req);
    if (originOf(r) !== 'retrospective') throw new HttpError(409, 'not_retrospective', 'Only an imported (retrospective) request re-links its imported PR.');
    if (r.approved_version == null) throw new HttpError(409, 'not_approved', 'Approve a version of the request before linking a pull request.');
    const out = revalidateRetro(ws, r, body.head_sha || null, who);
    if (out && out.status === 'already-linked') return { request: r, link: r.links.find((l) => l.id === out.link_id), retro_link: out };
    if (out && out.link) return { request: r, link: out.link, retro_link: r.retro_relink, __status: 201 };
    return { request: r, link: null, retro_link: out };
  }
  if ((mm = /^\/api\/requests\/(\w+)\/links$/.exec(p)) && m === 'POST') {
    const r = findRequest(ws, mm[1]);
    const body = await readJson(req);
    if (Q.restrictedTarget(ws, m, p, body)) throw unavailable();
    if (r.approved_version == null) throw new HttpError(409, 'not_approved', 'Approve a version of the requirements before linking a PR');
    const res2 = resolvePr(body.pr_url, ws);
    const link = { id: rid('lnk_'), version: r.approved_version, pr: res2.pr, linked_at: now(), linked_by: who, source: res2.source, fixture: res2.fixture };
    DIFFS.set(link.id, res2.diff);
    r.links.push(link);
    event(ws, 'link.created', r.id, `PR ${res2.pr.url} linked to "${r.title}" v${link.version}`);
    return { request: r, link };
  }
  if (m === 'POST' && p === '/api/imports') {
    const body = await readJson(req);
    if (Q.restrictedTarget(ws, m, p, body)) throw unavailable();
    const res2 = resolvePr(body.pr_url, ws);
    const title = String(body.title || '').trim() || res2.pr.title;
    const r = {
      id: rid('req_'), title, repo_id: null, mode: 'retrospective', origin: 'retrospective', origin_label: 'Retrospective — written after the change', label: 'Retrospective — written after the change', fixture: res2.fixture,
      created_at: now(), created_by: who, versions: [makeVersion(1, { description: '', criteria: [], exclusions: [] }, who)],
      approved_version: null, links: [], archived: false,
    };
    const link = { id: rid('lnk_'), version: 1, pr: res2.pr, linked_at: now(), linked_by: who, source: res2.source, fixture: res2.fixture };
    DIFFS.set(link.id, res2.diff);
    r.links.push(link);
    r.imported = { pr_url: res2.pr.url, head_sha: res2.pr.head_sha, base_sha: res2.pr.base_sha, link_id: link.id, at: link.linked_at };
    ws.requests.unshift(r);
    event(ws, 'import.created', r.id, `Retrospective import of ${res2.pr.url}`);
    return { request: r, link, pr_description: { label: "PR description (author's, not pre-change intent)", text: res2.body } };
  }
  if (m === 'POST' && p === '/api/reviews') {
    const body = await readJson(req);
    if (Q.restrictedTarget(ws, m, p, body)) throw unavailable();
    const r = findRequest(ws, body.request_id);
    const link = r.links.find((l) => l.id === body.link_id);
    if (!link) throw new HttpError(404, 'not_found', 'Link not found');
    if (!r.versions.find((x) => x.n === link.version).criteria.length) throw new HttpError(409, 'no_criteria', 'Add acceptance criteria before starting a review');
    if (link.fixture && link.pr.head_sha !== fixtureRev(ws).head_sha) {
      const nowHead = fixtureRev(ws).head_sha;
      ws.reviews.filter((x) => x.link_id === link.id && !x.stale).forEach((x) => { x.stale = true; x.stale_reason = `PR head moved to ${short(nowHead)}; this review covered head ${short(link.pr.head_sha)}.`; });
      throw new HttpError(409, 'head_moved', `The PR head moved since it was linked (now ${short(nowHead)}, linked ${short(link.pr.head_sha)}). Press Re-review to review the new head, or link the PR again.`);
    }
    // KAN-139 11350: idempotent for the same current review (201 on creation, 200 with the canonical review on repeat).
    // KAN-140 11365 d: either way the reply carries the normalized public view, as the Worker.
    await loadRR();
    const diff = DIFFS.get(link.id) || '';
    const probe = { request_id: r.id, link_id: link.id, version: link.version, base_sha: link.pr.base_sha, head_sha: link.pr.head_sha, diff_sha256: 'sha256:' + sha256(diff) };
    const key = mockIdentity(ws, probe);
    const existing = mockCanonical(ws, mockDuplicates(ws, key));
    if (existing) return { review: RR.reviewView(existing), created: false };
    return { review: RR.reviewView(await createReview(ws, r, link)), created: true, __status: 201 };
  }
  if (m === 'GET' && p === '/api/reviews') return { reviews: ws.reviews.map((v) => reviewSummary(ws, v)), next_cursor: null };
  if ((mm = /^\/api\/reviews\/(\w+)$/.exec(p)) && m === 'GET') {
    const v = findReview(ws, mm[1]);
    const r = findRequest(ws, v.request_id);
    const link = r.links.find((l) => l.id === v.link_id);
    const repo = INS.linkRepo(link);
    await loadRR();
    return { review: RR.reviewView(v), request: r, link, policy: { repo, muted_rules: [...INS.mutedRules(ws, repo)], high_kinds: [...INS.highKinds(ws, repo)] } };
  }
  // KAN-148: Insights and per-repository rule policy (worker/insights.js, shared with the Worker).
  if (m === 'GET' && p === '/api/insights') return INS.insights(ws, { now: now() });
  if (m === 'GET' && p === '/api/policies') return { policies: INS.policies(ws), mutable_rules: INS.MUTABLE_RULES.map((k) => ({ kind: k, label: INS.RULE_LABELS[k] })), orderable_kinds: INS.ORDERABLE_KINDS.map((k) => ({ kind: k, label: INS.KIND_LABELS[k] })) };
  if ((mm = /^\/api\/policies\/([^/]+)\/([^/]+)\/severity$/.exec(p)) && m === 'PUT') {
    const body = await readJson(req);
    const policy = INS.setSeverity(ws, { repo: `${decodeURIComponent(mm[1])}/${decodeURIComponent(mm[2])}`, body, at: now(), by: who }, (st, code, msg) => { throw new HttpError(st, code, msg); });
    event(ws, 'policy.updated', policy.key, policy.high_kinds.length ? `${policy.repo}: show first ${policy.high_kinds.join(', ')}` : `${policy.repo}: no kinds shown first`);
    return { policy };
  }
  if ((mm = /^\/api\/policies\/([^/]+)\/([^/]+)$/.exec(p)) && m === 'PUT') {
    const body = await readJson(req);
    const policy = INS.setPolicy(ws, { repo: `${decodeURIComponent(mm[1])}/${decodeURIComponent(mm[2])}`, body, at: now(), by: who }, (st, code, msg) => { throw new HttpError(st, code, msg); });
    event(ws, 'policy.updated', policy.key, policy.muted_rules.length ? `${policy.repo}: muted ${policy.muted_rules.join(', ')}` : `${policy.repo}: no rules muted`);
    return { policy };
  }
  if ((mm = /^\/api\/reviews\/(\w+)\/diff$/.exec(p)) && m === 'GET') {
    const v = findReview(ws, mm[1]);
    return { __text: DIFFS.get(v.link_id) || '' };
  }
  if ((mm = /^\/api\/reviews\/(\w+)\/items\/(\w+)$/.exec(p)) && m === 'PUT') {
    const v = findReview(ws, mm[1]);
    const item = v.items.find((i) => i.criterion_id === mm[2]);
    if (!item) throw new HttpError(404, 'not_found', 'Criterion not in this review');
    const body = await readJson(req);
    const states = ['open', 'supported', 'gap', 'not-applicable'];
    if (!states.includes(body.state)) throw new HttpError(400, 'invalid_state', 'state must be open, supported, gap or not-applicable');
    const note = String(body.note || '').trim();
    if (v.stale) throw new HttpError(409, 'review_stale', 'This review is stale: ' + v.stale_reason + ' Start a new review.');
    if ((body.state === 'supported' || body.state === 'gap') && note.length < 3) throw new HttpError(400, 'note_required', 'A note of at least 3 characters is required for Supported or Gap');
    item.human = { state: body.state, note, by: who, at: now() };
    v.status = v.items.every((i) => i.human.state !== 'open') ? 'done' : 'open';
    event(ws, 'review.decision', v.id, `${mm[2]} marked ${body.state}`);
    await loadRR();
    return { review: RR.reviewView(v) }; // 11365 d: mutation responses read through the public view, as the Worker
  }
  if ((mm = /^\/api\/reviews\/(\w+)\/evidence$/.exec(p)) && m === 'POST') {
    const v = findReview(ws, mm[1]);
    if (v.stale) throw new HttpError(409, 'review_stale', 'This review is stale: ' + v.stale_reason + ' Start a new review.');
    const r = findRequest(ws, v.request_id);
    const link = r.links.find((l) => l.id === v.link_id);
    const body = await readJson(req);
    if (!body || body.schema !== 'qb-review-evidence/1') throw new HttpError(400, 'invalid_evidence', 'Expected a qb-review-evidence/1 JSON file');
    if (!body.binding || typeof body.binding !== 'object' || typeof body.binding.status !== 'string') throw new HttpError(400, 'invalid_evidence', 'binding must be an object with a status');
    if (!Array.isArray(body.criteria)) throw new HttpError(400, 'invalid_evidence', 'criteria must be an array');
    // Same checks, mapping and wording as worker/domain.js addEvidence() (shared worker/evidence.js).
    const ver = r.versions.find((x) => x.n === v.version) || { criteria: [] };
    const items = v.items.map((i) => ({ criterion_id: i.criterion_id, text: ((ver.criteria || []).find((c) => c.id === i.criterion_id) || {}).text ?? i.text }));
    const { summary, automated } = EV.assessEvidence({ body, link, diffSha256: 'sha256:' + sha256(DIFFS.get(link.id) || ''), items, now: now() });
    v.items.forEach((i) => { i.automated = automated[i.criterion_id]; });
    v.qb_evidence = summary;
    event(ws, 'review.evidence', v.id, summary.matches_link ? 'QB evidence imported (unverified): identifiers match' : 'QB evidence imported (unverified), not bound; items stay unknown');
    await loadRR();
    return { review: RR.reviewView(v) };
  }
  if ((mm = /^\/api\/reviews\/(\w+)\/export$/.exec(p)) && m === 'GET') {
    const v = findReview(ws, mm[1]);
    const { export_sha256, ...x } = await exportObject(ws, v);
    return { __text: await RR.exportText(x), __filename: `cadence-${v.id}.txt` };
  }
  if ((mm = /^\/api\/reviews\/(\w+)\/export\.json$/.exec(p)) && m === 'GET') return exportObject(ws, findReview(ws, mm[1]));
  if (m === 'POST' && p === '/api/fixtures/push') {
    if (!opts.fixtures) throw new HttpError(403, 'fixtures_disabled', 'Fixture data is disabled in this environment');
    const body = await readJson(req);
    if (String(body.pr_url || '').trim() !== 'fixture:invoice-js#1') throw new HttpError(String(body.pr_url || '').startsWith('fixture:') ? 404 : 400, 'fixture_not_found', 'Use fixture:invoice-js#1.');
    const before = fixtureRev(ws);
    if (before.n >= FIXTURE_REVISIONS.length) throw new HttpError(409, 'no_more_revisions', `The fixture PR is already at its last revision (head ${short(before.head_sha)}).`);
    ws.fixture_heads['invoice-js#1'] = before.n + 1;
    const after = fixtureRev(ws);
    event(ws, 'fixtures.push', 'fixture:invoice-js#1', `Fixture PR head moved to ${short(after.head_sha)} (simulated fix push)`);
    await loadRR();
    return { ok: true, fixture: true, label: RR.FIXTURE_PUSH_LABEL, pr_url: 'fixture:invoice-js#1', revision: after.n, head_sha: after.head_sha, previous_head_sha: before.head_sha };
  }
  // ---- KAN-139/142 AI review (mock: no model is ever called; "enabled" returns a scripted answer) ----
  if (m === 'POST' && p === '/api/__mock/seed-stock') { // KAN-153 screenshots/tests only, mock server only
    if (mode !== 'signed_in') throw new HttpError(403, 'mock_signed_in_only', 'seed-stock needs MOCK_AUTH=signed_in (a GitHub-connected workspace).');
    return seedStock(ws);
  }
  if (m === 'POST' && p === '/api/__mock/pr') { // KAN-143 slice A UI tests only, mock server only: serve a C4 fixture diff as a GitHub PR
    const body = await readJson(req);
    const name = String(body.fixture || '');
    const n = Number(body.number) || 7;
    if (!/^[a-z0-9-]{1,60}$/.test(name)) throw new HttpError(400, 'invalid_input', 'fixture must be a C4 fixture name');
    const diff = fs.readFileSync(path.join(__dirname, '..', 'test', 'fixtures', 'c4', name + '.diff'), 'utf8');
    const st = diffStats(diff);
    const url = `https://github.com/octo/demo/pull/${n}`;
    ws.stockPrs = ws.stockPrs || {};
    ws.stockPrs[url] = { source: 'github', fixture: false, diff, body: '', pr: { owner: 'octo', repo: 'demo', number: n, url, title: 'C4 fixture ' + name, head_sha: hex40(name + n), base_sha: hex40('base' + name), state: 'open', additions: st.additions, deletions: st.deletions, changed_files: st.files, author_login: 'octocat' } };
    return { ok: true, pr_url: url };
  }
  // KAN-152 mock only: a webhook push on the fixture PR plus the DO alarm's automatic re-review (outcome "ok"),
  // or the same push whose automatic re-review failed after its retries (outcome "fail").
  if (m === 'POST' && p === '/api/__mock/auto-rereview') {
    const body = await readJson(req);
    const r = findRequest(ws, body.request_id);
    const link = r.links.find((l) => l.id === body.link_id);
    if (!link) throw new HttpError(404, 'link_not_found', 'No such link on this request.');
    const before = fixtureRev(ws);
    if (before.n >= FIXTURE_REVISIONS.length) throw new HttpError(409, 'no_more_revisions', 'The fixture PR is already at its last revision.');
    ws.fixture_heads['invoice-js#1'] = before.n + 1;
    const after = fixtureRev(ws);
    const job = { id: rid('job_'), kind: 'rereview', request_id: r.id, pr_key: `${link.pr.owner}/${link.pr.repo}#${link.pr.number}`.toLowerCase(), head_sha: after.head_sha, created_at: now(), status: 'queued', attempts: 0, trigger: 'synchronize' };
    (ws.jobs ||= []).push(job);
    if (body.outcome === 'ok') {
      const { out } = await rereview(ws, r, link.id, 'cadence (automatic)');
      out.review.auto = { at: now(), head_sha: after.head_sha, trigger_head_sha: job.head_sha, job_id: job.id, trigger: 'synchronize' };
      Object.assign(job, { status: 'done', finished_at: now(), review_id: out.review.id, reviewed_head_sha: after.head_sha, attempts: 1 });
      return { ok: true, head_sha: after.head_sha, review_id: out.review.id };
    }
    ws.reviews.filter((v) => v.link_id === link.id && !v.stale).forEach((v) => {
      v.stale = true; v.stale_head_sha = after.head_sha;
      v.stale_reason = `superseded by head ${short(after.head_sha)} — new commits pushed (head ${short(before.head_sha)} → ${short(after.head_sha)})`;
    });
    Object.assign(job, { status: 'failed', finished_at: now(), attempts: 3, error: { code: 'github_error', message: 'GitHub returned 502 for the pull request.' } });
    return { ok: true, head_sha: after.head_sha };
  }
  if (m === 'POST' && p === '/api/__mock/quarantine') { // KAN-149 11459 b UI tests only, mock server only: GitHub reports the repo is no longer public
    const body = await readJson(req);
    const repo = ws.repos.find((r) => r.id === body.repo_id);
    if (!repo) throw new HttpError(404, 'repo_not_found', 'No such repository in this workspace.');
    if (repo.status === PP.QUARANTINED) return { ok: true, quarantined: false };
    const full = repo.full_name.toLowerCase();
    const keyOf = (l) => (l.source === 'fixture' || l.fixture ? `fixture/${l.pr.repo || String(l.pr.url).replace(/^fixture:|#.*$/g, '')}` : `${l.pr.owner}/${l.pr.repo}`).toLowerCase();
    const link_refs = [];
    for (const q of ws.requests) for (const l of q.links) if (q.repo_id === repo.id || keyOf(l) === full) link_refs.push({ request_id: q.id, link_id: l.id });
    const ids = new Set(link_refs.map((x) => x.link_id));
    const review_ids = ws.reviews.filter((v) => ids.has(v.link_id)).map((v) => v.id);
    repo.status = PP.QUARANTINED; repo.status_reason = PP.QUARANTINE_REASON; repo.status_at = now();
    ws.github ||= {};
    (ws.github.purge_queue ||= []).push(PP.purgeEntry({ id: rid('purge_'), repo, at: now(), source: 'mock', review_ids, link_refs }));
    event(ws, 'repo.quarantined', repo.id, `${repo.full_name}: ${PP.QUARANTINE_REASON}.`);
    return { ok: true, quarantined: true };
  }
  if (m === 'POST' && p === '/api/__mock/ai') { // test-only switch, mock server only
    const body = await readJson(req);
    ws.aiMock = { enabled: !!body.enabled, fail: body.fail || null, gate: body.gate === 'dup' ? 'dup' : !!body.gate, claim: body.claim || null, citedCannotTell: !!body.citedCannotTell, legacyStatus: !!body.legacyStatus,
      repeat: !!body.repeat, reassess: body.reassess && typeof body.reassess === 'object' ? body.reassess : null };
    return { ok: true };
  }
  // KAN-140 senior 11375 tests only, mock server only: drop the run id of a review's done AI record (a terminal record
  // without provenance), so the ai_incomplete path can be exercised.
  if (m === 'POST' && p === '/api/__mock/strip-ai-run-id') {
    const body = await readJson(req);
    const v = findReview(ws, String(body.review_id || ''));
    if (!v.ai || v.ai.status !== 'done') throw new HttpError(409, 'not_done', 'That review has no done AI record.');
    delete v.ai.run_id;
    return { ok: true };
  }
  // KAN-140 senior 11351 UI tests only, mock server only (any auth mode): the seeded fixture review gets a recorded AI result
  // (the mock's scripted run; no model), the fixture PR is pushed to its fix head and re-reviewed through the mock's own
  // re-review, which carries the earlier AI findings as "Not re-checked on this head".
  if (m === 'POST' && p === '/api/__mock/seed-pending') {
    const body = await readJson(req);
    if (!opts.fixtures) throw new HttpError(403, 'fixtures_disabled', 'Fixture data is disabled in this environment');
    await loadShared();
    await seed(ws, who);
    const r = ws.requests[0];
    const first = ws.reviews[0];
    ws.aiMock ||= { enabled: process.env.MOCK_AI === 'on', fail: null };
    ws.usage ||= [];
    await mockAiRun(ws, first, rid('run_'));
    ws.fixture_heads['invoice-js#1'] = 2;
    const { out } = await rereview(ws, r, r.links[0].id, who);
    // {rerun:{repeat, reassess}}: then a scripted AI run on the new head reassesses the carried items (as the Worker reconciles).
    if (body.rerun && typeof body.rerun === 'object') {
      const keep = ws.aiMock;
      ws.aiMock = { ...keep, repeat: !!body.rerun.repeat, reassess: body.rerun.reassess || null, limit: Number.isInteger(body.rerun.limit) && body.rerun.limit > 0 ? body.rerun.limit : null };
      await mockAiRun(ws, out.review, rid('run_'));
      ws.aiMock = keep;
    }
    return { ok: true, request_id: r.id, first_review_id: first.id, review_id: out.review.id, prior_head_sha: first.head_sha };
  }
  if (m === 'GET' && p === '/api/ai') return { ai: aiStatus(ws, opts.authMode, opts.betaNoAi) };
  // KAN-150 opt-in Publish to GitHub (mock): the real payload builder; signed-in, non-fixture, current head only.
  if ((mm = /^\/api\/reviews\/(\w+)\/github-check(\/preview)?$/.exec(p))) {
    if (mode !== 'signed_in' || opts.githubWrite === false) throw new HttpError(mode !== 'signed_in' ? 401 : 403, mode !== 'signed_in' ? 'not_signed_in' : 'github_write_disabled', 'Publishing to GitHub is not available.');
    const v = findReview(ws, mm[1]);
    const r = findRequest(ws, v.request_id);
    const link = r.links.find((l) => l.id === v.link_id);
    if (v.fixture || !link || link.fixture) throw new HttpError(409, 'fixture_not_publishable', 'Sample (fixture) reviews cannot be published to GitHub.');
    if (v.stale) throw new HttpError(409, 'review_stale', 'This review is stale: ' + v.stale_reason);
    const { checkRunPayload } = await import('../worker/publish.js');
    const PV = await workerModule('preview-ref.js'); // senior 11323: the Worker's own preview-reference code
    const check = checkRunPayload({ review: v, request: r, origin: `http://${req.headers.host}` });
    const published = v.github_check && v.github_check.head_sha === v.head_sha ? v.github_check : null;
    const repoName = link.pr.url.replace(/^https:\/\/github\.com\/|\/pull\/.*$/g, '');
    const binding = PV.previewBinding({ kind: 'check', workspace: ws.workspace.id, actor: String(MOCK_USER.login), repo: { full_name: repoName }, review_id: v.id, head_sha: v.head_sha, payload: check });
    ws.previewRefs ||= new Map();
    if (mm[2]) return { check, published, repo: repoName, preview: await PV.issuePreview(ws.previewRefs, Date.now(), binding) };
    if (m !== 'POST') throw new HttpError(405, 'method_not_allowed', 'POST only');
    const b = await readJson(req);
    if (!b || b.confirm !== true) throw new HttpError(400, 'confirmation_required', 'Send {"confirm": true, "preview_ref": "..."}.');
    const taken = PV.takePreview(ws.previewRefs, Date.now(), b.preview_ref, { kind: 'check', review_id: v.id });
    if (!taken.ok) throw new HttpError(409, taken.code, taken.message);
    const changed = await PV.previewMismatch(taken.rec, binding);
    if (changed) throw new HttpError(409, changed.code, changed.message);
    if (published) return { published, duplicate: true };
    ws.checkRunSeq = (ws.checkRunSeq || 5000) + 1;
    v.github_check = { id: ws.checkRunSeq, html_url: `${link.pr.url.replace(/\/pull\/.*$/, '')}/runs/${ws.checkRunSeq}`, head_sha: v.head_sha, conclusion: 'neutral', published_at: now(), by: MOCK_USER.login };
    event(ws, 'review.published', v.id, `Neutral check ${ws.checkRunSeq}`);
    return { published: v.github_check, duplicate: false };
  }
  // KAN-150 slice 2 inline review comments (mock): the real payload builder on the stored diff; same gates as the check.
  if ((mm = /^\/api\/reviews\/(\w+)\/github-comments(\/preview)?$/.exec(p))) {
    if (mode !== 'signed_in' || opts.githubWrite === false) throw new HttpError(mode !== 'signed_in' ? 401 : 403, mode !== 'signed_in' ? 'not_signed_in' : 'github_write_disabled', 'Posting to GitHub is not available.');
    if (m !== 'POST') throw new HttpError(405, 'method_not_allowed', 'POST only');
    const v = findReview(ws, mm[1]);
    const r = findRequest(ws, v.request_id);
    const link = r.links.find((l) => l.id === v.link_id);
    if (v.fixture || !link || link.fixture) throw new HttpError(409, 'fixture_not_publishable', 'Sample (fixture) reviews cannot be published to GitHub.');
    if (v.stale) throw new HttpError(409, 'review_stale', 'This review is stale: ' + v.stale_reason);
    const b = await readJson(req);
    const asked = b && Array.isArray(b.comments) ? b.comments : [];
    const done = new Map((v.github_comments || []).filter((c) => c.head_sha === v.head_sha).map((c) => [c.finding_id, c]));
    const skipped = asked.filter((c) => done.has(c.finding_id)).map((c) => ({ finding_id: c.finding_id, comment_id: done.get(c.finding_id).comment_id, reason: 'already_posted' }));
    const fresh = asked.filter((c) => !done.has(c.finding_id));
    const { reviewCommentsPayload } = await import('../worker/comments.js');
    let payload = null;
    try { if (fresh.length) payload = reviewCommentsPayload({ review: v, request: r, diff: DIFFS.get(v.link_id) || '', comments: fresh, origin: `http://${req.headers.host}` }); }
    catch (e) { throw new HttpError(e.status || 400, e.code || 'invalid_input', e.message); }
    const repo = link.pr.url.replace(/^https:\/\/github\.com\/|\/pull\/.*$/g, '');
    const outbound = payload && { commit_id: payload.commit_id, event: payload.event, body: payload.body, comments: payload.comments };
    const PV = await workerModule('preview-ref.js'); // senior 11323: the Worker's own preview-reference code
    const binding = PV.previewBinding({ kind: 'comments', workspace: ws.workspace.id, actor: String(MOCK_USER.login), repo: { full_name: repo }, review_id: v.id, head_sha: v.head_sha, payload: { review: outbound, skipped } });
    ws.previewRefs ||= new Map();
    if (mm[2]) return { review: outbound, skipped, repo, preview: await PV.issuePreview(ws.previewRefs, Date.now(), binding) };
    if (!b || b.confirm !== true) throw new HttpError(400, 'confirmation_required', 'Send {"confirm": true, "preview_ref": "..."}.');
    const taken = PV.takePreview(ws.previewRefs, Date.now(), b.preview_ref, { kind: 'comments', review_id: v.id });
    if (!taken.ok) throw new HttpError(409, taken.code, taken.message);
    const changed = await PV.previewMismatch(taken.rec, binding);
    if (changed) throw new HttpError(409, changed.code, changed.message);
    if (!payload) return { posted: [], skipped, duplicate: true };
    ws.reviewSeq = (ws.reviewSeq || 7000) + 1;
    const rows = payload.comments.map((c, i) => ({ fingerprint: fresh[i].finding_id, finding_id: fresh[i].finding_id, head_sha: v.head_sha, review_id: ws.reviewSeq, comment_id: ws.reviewSeq * 10 + i + 1, html_url: `${link.pr.url}#discussion_r${ws.reviewSeq * 10 + i + 1}`, path: c.path, line: c.line, suggestion: /```suggestion/.test(c.body), posted_at: now(), by: MOCK_USER.login }));
    v.github_comments = [...(v.github_comments || []), ...rows];
    event(ws, 'review.commented', v.id, `${rows.length} inline comments (review ${ws.reviewSeq}, event COMMENT)`);
    return { posted: rows, skipped, review_id: ws.reviewSeq, duplicate: false };
  }
  if ((mm = /^\/api\/reviews\/(\w+)\/ai$/.exec(p)) && m === 'POST') {
    const v = findReview(ws, mm[1]);
    const st = aiStatus(ws, opts.authMode, opts.betaNoAi);
    if (!st.enabled) throw Object.assign(new HttpError(403, 'ai_disabled', 'AI review is switched off.'), { extra: { reasons: st.reasons } });
    if (v.stale) throw new HttpError(409, 'review_stale', 'This review is stale: ' + v.stale_reason + ' Start a new review.');
    // KAN-139 11350 admission (as worker/ai/routes.js): reuse a completed run, refuse a duplicate id, bound retries.
    const group = mockDuplicates(ws, mockIdentity(ws, v));
    if (!group.includes(v)) group.push(v);
    const canonical = mockCanonical(ws, group) || v;
    // 11365 d (integration): a reused result is returned through the public view too, as the Worker.
    if (mockValidDone(canonical)) { await loadRR(); return { review: RR.reviewView(canonical), ai_reused: true, canonical_review_id: canonical.id }; }
    // Senior 11375 (as the Worker): a done record without a run id and no valid sibling is reported, never reused or rerun implicitly.
    const incomplete = group.filter((x) => x.ai && x.ai.status === 'done' && !mockValidDone(x));
    const b = await readJson(req);
    if (incomplete.length && b.rerun_incomplete !== true) throw Object.assign(new HttpError(409, 'ai_incomplete', MOCK_INCOMPLETE_TEXT), { extra: { canonical_review_id: canonical.id, incomplete_review_ids: incomplete.map((x) => x.id) } });
    if (canonical !== v) throw Object.assign(new HttpError(409, 'duplicate_review', 'Another review of this same request version, PR, base and head already exists; run AI review there.'), { extra: { canonical_review_id: canonical.id } });
    const runs = group.reduce((n, x) => n + (x.ai_runs || 0), 0);
    if (runs >= 3) throw Object.assign(new HttpError(409, 'ai_retry_limit', `AI review was already attempted ${runs} times on this PR head; no further run is admitted. Review the criteria by hand.`), { extra: { canonical_review_id: v.id } });
    v.ai_runs = (v.ai_runs || 0) + 1;
    const runId = rid('run_');
    if (ws.aiMock.fail) {
      v.ai = { status: 'ai_failed', run_id: runId, model: 'claude-sonnet-5-5', at: now(), attempts: 2, reason: ws.aiMock.fail, message: 'The model returned malformed JSON twice.', retryable: true, usage: { input_tokens: 2000, output_tokens: 400, cost_usd: 0.008, estimated: false }, advisory: true };
      v.ai_status = 'ai_failed';
      // Senior 11375: the Worker's 502 shape: {error:{code, message, reason, retryable}, review: <public view>}.
      await loadRR();
      return { __status: 502, error: { code: 'ai_failed', message: 'The model returned malformed JSON twice. The review is still usable; you can retry.', reason: ws.aiMock.fail, retryable: true }, review: RR.reviewView(v) };
    }
    if (ws.aiMock.gate === 'dup') ws.aiMock.dupResult = await dupGate(ws.aiMock.claim);
    await mockAiRun(ws, v, runId);
    return { review: RR.reviewView(v) };
  }
  if ((mm = /^\/api\/reviews\/(\w+)$/.exec(p)) && m === 'DELETE') {
    const v = findReview(ws, mm[1]);
    ws.reviews = ws.reviews.filter((x) => x !== v);
    event(ws, 'review.deleted', v.id, 'Review deleted with its diff and AI output');
    return { ok: true };
  }
  if (m === 'POST' && p === '/api/fixtures/seed') {
    if (!opts.fixtures) throw new HttpError(403, 'fixtures_disabled', 'Fixture data is disabled in this environment');
    await seed(ws, who);
    return { ok: true };
  }
  if (m === 'POST' && p === '/api/workspace/reset') {
    ws.repos = []; ws.requests = []; ws.reviews = []; ws.events = []; ws.fixture_heads = {}; ws.inbox = {}; ws.refreshed = {}; ws.policies = {}; // ws.usage (numbers only) is kept, as in the Worker
    return { ok: true };
  }
  throw new HttpError(404, 'not_found', `No route for ${m} ${p}`);
}

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  let file = path.join(PUBLIC_DIR, rel);
  if (!file.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end(); }
  let ok = false;
  try { ok = fs.statSync(file).isFile() && path.basename(file) !== '_headers'; } catch { ok = false; }
  if (!ok) {
    // SPA fallback only for extension-less paths; missing assets stay 404.
    if (path.extname(rel)) { res.writeHead(404, { ...STATIC_HEADERS, 'content-type': 'text/plain' }); return res.end('Not found'); }
    file = path.join(PUBLIC_DIR, 'index.html');
  }
  let body;
  try { body = fs.readFileSync(file); } catch { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { ...STATIC_HEADERS, 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
  res.end(body);
}

// Mock /auth/* (KAN-135 shapes, no GitHub): login "signs in" by setting mock_auth=signed_in and redirecting to next;
// install redirects like the Worker's install callback; logout (POST, same origin) returns to guest (mock_auth=on).
const AUTH_MODES = ['off', 'on', 'signed_in'];
const MOCK_USER = { id: 'gh:583231', login: 'octocat', name: 'The Octocat', kind: 'github' };
function mockAuth(req, res, url, mode) {
  const json = (status, obj, extra = {}) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra }); res.end(JSON.stringify(obj)); };
  const p = url.pathname.replace(/\/+$/, '');
  if (!['/auth/github/login', '/auth/github/install', '/auth/logout'].includes(p)) return json(404, { error: { code: 'not_found', message: 'No such sign-in endpoint.' } });
  if (mode === 'off') return json(404, { error: { code: 'auth_disabled', message: 'Sign in with GitHub is coming soon. This environment uses a guest workspace.' } });
  if (p === '/auth/logout') {
    if (req.method !== 'POST') return json(405, { error: { code: 'method_not_allowed', message: 'Use POST to sign out.' } });
    return json(200, { ok: true }, { 'set-cookie': 'mock_auth=on; SameSite=Lax; Path=/' });
  }
  const next = url.searchParams.get('next');
  const dest = p === '/auth/github/install' ? '/repositories?installed=1' : (next && next.startsWith('/') && !next.startsWith('//') ? next : '/');
  res.writeHead(302, { location: dest, 'set-cookie': 'mock_auth=signed_in; SameSite=Lax; Path=/', 'cache-control': 'no-store' });
  return res.end();
}

function createServer(opts = {}) {
  const o = {
    env: opts.env || process.env.MOCK_ENV || 'staging',
    fixtures: (opts.fixtures != null ? opts.fixtures : (process.env.MOCK_FIXTURES || 'on')) !== 'off',
    latency: opts.latency != null ? opts.latency : Number(process.env.MOCK_LATENCY || 0),
  };
  const baseAuth = AUTH_MODES.includes(opts.auth) ? opts.auth : AUTH_MODES.includes(process.env.MOCK_AUTH) ? process.env.MOCK_AUTH : 'off';
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const cookieMode = /(?:^|;\s*)mock_auth=(off|on|signed_in)(?:;|$)/.exec(req.headers.cookie || '');
    const authMode = cookieMode ? cookieMode[1] : baseAuth;
    const betaCookie = /(?:^|;\s*)mock_beta_no_ai=(yes|no)(?:;|$)/.exec(req.headers.cookie || '');
    const betaNoAi = betaCookie ? betaCookie[1] === 'yes' : process.env.MOCK_BETA_NO_AI === 'yes';
    const envCookie = /(?:^|;\s*)mock_env=(production|staging|dev)(?:;|$)/.exec(req.headers.cookie || '');
    const forceRestricted = /(?:^|;\s*)mock_access=restricted(?:;|$)/.test(req.headers.cookie || '');
    const fixturesCookie = /(?:^|;\s*)mock_fixtures=(on|off)(?:;|$)/.exec(req.headers.cookie || ''); // per-test FIXTURES switch
    const draftCookie = /(?:^|;\s*)mock_draft=(on|off)(?:;|$)/.exec(req.headers.cookie || ''); // KAN-152 M3 per-test flag
    const draft = draftCookie ? draftCookie[1] === 'on' : process.env.MOCK_DRAFT === 'on';
    if (url.pathname.startsWith('/auth/')) return mockAuth(req, res, url, authMode);
    if (!url.pathname.startsWith('/api/')) return serveStatic(req, res, url);
    const cookie = /(?:^|;\s*)cad_ws=([a-z0-9]+)/.exec(req.headers.cookie || '');
    let wsId = cookie && cookie[1];
    const headers = { 'cache-control': 'no-store' };
    if (!wsId || !workspaces.has(wsId)) {
      wsId = crypto.randomBytes(16).toString('hex');
      workspaces.set(wsId, newWorkspace(wsId));
      // The real Worker also sets Secure; omitted here so plain-http localhost works everywhere.
      headers['set-cookie'] = `cad_ws=${wsId}; HttpOnly; SameSite=Lax; Path=/; Max-Age=31536000`;
    }
    // Disposable guest demo: 24 h without a write and the workspace is gone (the Worker uses a DO alarm).
    if (workspaces.get(wsId).last_write && Date.now() - workspaces.get(wsId).last_write > GUEST_TTL_MS) workspaces.set(wsId, newWorkspace(wsId));
    const ws = workspaces.get(wsId);
    if (req.method !== 'GET') ws.last_write = Date.now();
    if (o.latency) await new Promise((r) => setTimeout(r, o.latency));
    try {
      // KAN-149 11459 b, as the Worker (github.js gate, index.js view): restricted content answers a generic 403 on
      // every route, reads answer from the view without it, and write responses drop restricted links.
      await loadShared();
      const held = Q.restrictedSets(ws);
      if (Q.restrictedTarget(ws, req.method, url.pathname, null, held)) throw unavailable();
      const view = req.method === 'GET' && url.pathname !== '/api/repos' ? Q.visibleState(ws, held) : ws;
      let out = await api(req, res, url, view, { ...o, ...(envCookie ? { env: envCookie[1] } : {}), ...(fixturesCookie ? { fixtures: fixturesCookie[1] === 'on' } : {}), authMode, betaNoAi, forceRestricted, draft });
      if (req.method !== 'GET' && out && out.__text == null) out = Q.redactResponse(held, out);
      if (out && out.__text != null) {
        if (out.__filename) headers['content-disposition'] = `attachment; filename="${out.__filename}"`;
        res.writeHead(200, { ...headers, 'content-type': 'text/plain; charset=utf-8' });
        return res.end(out.__text);
      }
      let status = 200;
      if (out && out.__status) { status = out.__status; delete out.__status; }
      // KAN-146 11607 ruling 4: mock_partial=yes stands for a read the Worker answered without content it couldn't
      // verify with GitHub (partial: true + generic message; nothing named or counted).
      if (req.method === 'GET' && status === 200 && out && typeof out === 'object' && !Array.isArray(out) && /(?:^|;\s*)mock_partial=yes(?:;|$)/.test(req.headers.cookie || '')) {
        out = { ...out, partial: true, partial_message: "Some results can't be shown right now because Cadence couldn't confirm with GitHub that their repositories are still public. This list may be incomplete. Try again shortly." };
      }
      res.writeHead(status, { ...headers, 'content-type': 'application/json' });
      res.end(JSON.stringify(out));
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      const code = e instanceof HttpError ? e.code : 'internal';
      if (!(e instanceof HttpError)) console.error(e);
      res.writeHead(status, { ...headers, 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { code, message: e.message, ...(e.extra || {}) } }));
    }
  });
}

module.exports = { createServer, ruleFlags, FIXTURE_DIFF };

if (require.main === module) {
  const port = Number(process.argv[2] || process.env.PORT || 8787);
  createServer().listen(port, '127.0.0.1', () => console.log(`Cadence mock on http://127.0.0.1:${port}`));
}
