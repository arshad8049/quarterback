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
const GUEST_TTL_MS = 24 * 3600 * 1000;
const signInRequired = () => new HttpError(401, 'sign_in_required', SIGN_IN_REQUIRED_MESSAGE);
let RR = null;
const loadRR = async () => (RR ||= await import(require('node:url').pathToFileURL(path.join(__dirname, '..', 'worker', 'rereview.js')).href));
// Ruling 11175: imported-evidence checks and declared scope are the Worker's own modules too.
let EV = null; let SC = null;
const workerModule = (name) => import(require('node:url').pathToFileURL(path.join(__dirname, '..', 'worker', name)).href);
const loadShared = async () => { await loadRR(); EV ||= await workerModule('evidence.js'); SC ||= await workerModule('scope.js'); };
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
  const counts = { items: v.items.length, open: n('open'), supported: n('supported'), gap: n('gap'), not_applicable: n('not-applicable'), flags: v.flags.length };
  return {
    id: v.id, request_id: v.request_id, request_title: r ? r.title : null, mode: r ? r.mode : null,
    link_id: v.link_id, version: v.version, head_sha: v.head_sha, created_at: v.created_at,
    status: v.status, stale: v.stale, stale_reason: v.stale_reason, fixture: v.fixture, counts,
    superseded_by: v.superseded_by || null, previous_review_id: v.previous_review_id || null, finding_changes: v.finding_changes || null,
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
    base_sha: link.pr.base_sha, diff_stats: diffStats(diff),
    previous_review_id: opts.previous ? opts.previous.id : null, previous_head_sha: opts.previous ? opts.previous.head_sha : null, superseded_by: null,
    scope: SC.scopeReport(SC.changedPaths(diff), ver.allowed_paths || []),
  };
  v.findings.push(...ruleFindings(v.flags, v.items));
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
  const cmp = await RR.compareFindings(opts.previous ? opts.previous.findings : null, v.findings);
  v.resolved_findings = cmp.resolved;
  v.finding_changes = cmp.counts;
  ws.reviews.unshift(v);
  event(ws, 'review.created', v.id, `Review started for "${r.title}" (v${versionN})`);
  return v;
}

async function seed(ws) {
  let repo = ws.repos.find((x) => x.full_name === 'fixture/invoice-js');
  if (!repo) {
    repo = { id: rid('repo_'), full_name: 'fixture/invoice-js', source: 'fixture', fixture: true, added_at: now(), html_url: null, default_branch: 'main' };
    ws.repos.push(repo);
  }
  const r = {
    id: rid('req_'), title: 'Add shipping without changing tax rounding', repo_id: repo.id, mode: 'pre-coding', fixture: true,
    created_at: now(), created_by: 'guest', versions: [], approved_version: null, links: [], archived: false,
  };
  r.versions.push(makeVersion(1, {
    description: 'Checkout needs a flat shipping fee on invoices. Tax behaviour must not change.',
    criteria: [
      'Orders over $50 ship free; otherwise shipping is $5.99.',
      'Tax is computed on the item subtotal only and rounded half-up to the cent (unchanged behaviour).',
      'Existing tests keep running; none are skipped.',
    ],
    exclusions: ['No change to currency formatting.'],
  }, 'guest'));
  r.versions[0].approved_at = now(); r.versions[0].approved_by = 'guest'; r.approved_version = 1;
  ws.requests.unshift(r);
  const res = resolvePr('fixture:invoice-js#1', ws);
  const link = { id: rid('lnk_'), version: 1, pr: res.pr, linked_at: now(), linked_by: 'guest', source: 'fixture', fixture: true };
  DIFFS.set(link.id, res.diff);
  r.links.push(link);
  event(ws, 'fixtures.seeded', r.id, 'Fixture demo loaded (fixture data, no model was called)');
  await createReview(ws, r, link);
}

// KAN-140 re-review: same rules as worker/domain.js rereview().
async function rereview(ws, r, linkId) {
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
  const link = { id: rid('lnk_'), version: cur.version, pr: res2.pr, linked_at: now(), linked_by: 'guest', source: res2.source, fixture: res2.fixture, rereview_of: cur.id };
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

// ---------- AI (mock) ----------
const PROPOSED = { user_daily_usd: 1, user_daily_reviews: 5, global_daily_usd: 10, global_monthly_usd: 25 };
function aiStatus(ws) {
  ws.aiMock ||= { enabled: false, fail: null };
  ws.usage ||= [];
  const on = ws.aiMock.enabled;
  const today = now().slice(0, 10); const month = now().slice(0, 7);
  const sum = (xs) => Math.round(xs.reduce((n, x) => n + x.cost_usd, 0) * 1e6) / 1e6;
  return {
    enabled: on, advisory: true, model: 'claude-sonnet-5-5',
    reasons: on ? [] : [
      { code: 'sign_in_required', message: 'Sign in with GitHub to use AI review; guest workspaces never reach the model.' },
      { code: 'no_api_key', message: 'ANTHROPIC_API_KEY is not set.' },
      { code: 'not_approved', message: 'AI_APPROVED is not "yes": the owner has not approved paid inference.' },
      ...Object.entries({ user_daily_usd: 'AI_CAP_USER_DAILY_USD', user_daily_reviews: 'AI_CAP_USER_DAILY_REVIEWS', global_daily_usd: 'AI_CAP_GLOBAL_DAILY_USD', global_monthly_usd: 'AI_CAP_GLOBAL_MONTHLY_USD' })
        .map(([k, env]) => ({ code: 'cap_missing', env, message: `${env} is not set to a positive ${k === 'user_daily_reviews' ? 'whole number' : 'number'} (proposed: ${PROPOSED[k]}).` })),
    ],
    pricing: { model: 'claude-sonnet-5-5', input_per_mtok: 2, output_per_mtok: 10, cache_write_per_mtok: 2.5, cache_read_per_mtok: 0.1, source: 'https://platform.claude.com/docs/en/about-claude/pricing', read_at: '2026-12-23' },
    caps: { ...PROPOSED }, caps_status: 'proposed', caps_label: 'proposed — awaiting owner approval', proposed_caps: { ...PROPOSED },
    free_allowance: { reviews_per_month: 5, status: 'proposed' },
    usage: {
      user: { today_usd: sum(ws.usage.filter((u) => u.day === today)), today_reviews: ws.usage.filter((u) => u.day === today).length, month_usd: sum(ws.usage.filter((u) => u.month === month)) },
      global: { today_usd: sum(ws.usage.filter((u) => u.day === today)), month_usd: sum(ws.usage.filter((u) => u.month === month)), pending_usd: 0 },
    },
  };
}
function mockAiRun(ws, v, runId) {
  const at = now();
  const diff = DIFFS.get(v.link_id) || '';
  const floor = diff.split('\n').some((l) => l.includes('Math.floor'));
  const cite = floor ? [{ file: 'src/invoice.js', line: 6, quote: 'return Math.floor(discounted + discounted * taxPct / 100) + shippingCents;', verified: true }] : [];
  v.findings = v.findings.filter((f) => f.kind !== 'ai');
  v.items.forEach((i) => {
    const risky = floor && /round/i.test(i.text || '');
    i.ai = risky
      ? { status: 'at-risk', finding: 'Tax is now floored with Math.floor instead of rounded half-up to the cent.', confidence: 'high', citations: cite, dropped_citations: 0, uncited: false, downgraded_from: null, line_ref: 'src/invoice.js:6', advisory: true, run_id: runId, at }
      : { status: 'cannot-tell', finding: 'The shown diff does not settle this criterion.', confidence: 'low', citations: [], dropped_citations: 0, uncited: true, downgraded_from: null, line_ref: null, advisory: true, run_id: runId, at };
    // KAN-143 UI scenario (mock only, {gate:true}): the shape the Worker's evidence gate stores when a model
    // "test removed" finding has no lost-coverage evidence (renames / updated expectations only).
    if (ws.aiMock.gate && /tests? keep running/i.test(i.text || '')) {
      i.ai = { status: 'needs-human-review', model_status: 'at-risk', finding: "The existing test 'invoice adds tax to the subtotal' was renamed and its expected total changed. No tests were skipped or removed, but the original test no longer exists in its original form.", confidence: 'medium', citations: [], dropped_citations: 0, uncited: true, downgraded_from: null, line_ref: null, advisory: true, run_id: runId, at,
        gate: { decision: 'needs-human-review', reason: 'renames', message: 'The model reported a removed test, but the diff shows renames/updated expectations only. Check whether coverage was lost. Lost coverage elsewhere in this diff is listed separately.', evidence: [],
          other_evidence: [{ kind: 'disabled', file: 'test/invoice.test.js', line: 5, side: 'new', test: 'adds shipping after tax', text: "test.skip on new test 'adds shipping after tax'" }], analysis: { version: 'testpreserve/1', lost_coverage: false, confidence: 'high', counts: { removed: 0, added: 1, disabled: 0, renamed: 1, moved: 0, expectations_changed: 1, assertions_removed: 0 }, renamed: [], notes: [] } } };
    }
    v.findings.push({ id: rid('fnd_'), kind: 'ai', criterion_id: i.criterion_id, status: i.ai.status, confidence: i.ai.confidence, file: i.ai.citations[0] ? 'src/invoice.js' : null, line: i.ai.citations[0] ? 6 : null, citations: i.ai.citations, uncited: i.ai.uncited, text: i.ai.finding, fixture: false, label: 'AI (advisory) — never a pass', run_id: runId,
      ...(i.ai.gate ? { model_status: i.ai.model_status, gate: i.ai.gate } : {}) });
  });
  const unrequested = floor ? [{ description: 'Rounding changed from Math.round (half-up) to Math.floor; no criterion asked for this.', citations: cite, dropped_citations: 0, uncited: false }] : [];
  const usage = { input_tokens: 2300, output_tokens: 600, cost_usd: 0.0106, estimated: false };
  v.ai = { status: 'done', run_id: runId, model: 'claude-sonnet-5-5', prompt_version: 'cadence-ai-review/1', at, attempts: 1, advisory: true, note: 'AI review is advisory: it never passes a criterion or completes a review.', usage, truncation: { truncated: false, dropped: [], notice: '', budget_tokens: 60000, redactions: 0 }, unrequested, reassessment: [], prior_review_id: null };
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
function revalidateRetro(ws, r, confirmHead = null) {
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
    const link = { id: rid('lnk_'), version: v, pr, linked_at: now(), linked_by: 'guest', source: res2.source, fixture: res2.fixture, auto_linked: how, revalidated_from: cur.id };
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
  // KAN-132: staging is restricted to invited testers (the Worker's ALLOWED_GITHUB_LOGINS); the mock's
  // signed_in user stands for an invited tester.
  const access = opts.env === 'staging' ? { access: 'restricted', access_label: 'Restricted staging — invited testers only' } : { access: 'open', access_label: null };
  if (m === 'GET' && p === '/api/session') {
    if (mode === 'signed_in') {
      return { ...access, workspace: { ...ws.workspace, name: `${MOCK_USER.login} (GitHub)`, kind: 'github' }, user: { ...MOCK_USER }, fixtures_enabled: opts.fixtures, auth: { github: 'on', signed_in: true, login_url: null, install_url: opts.installUrl === false ? null : '/auth/github/install', logout_url: '/auth/logout' } };
    }
    return { ...access, workspace: { ...ws.workspace, kind: 'guest', demo: true, label: DEMO_LABEL, retention_hours: 24 }, user: { id: 'guest', name: 'Guest (staging)' }, fixtures_enabled: opts.fixtures, auth: mode === 'on' ? { github: 'on', signed_in: false, login_url: '/auth/github/login', install_url: null, logout_url: null } : { github: 'off', signed_in: false, login_url: null, install_url: null, logout_url: null } };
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
    const sources = ws.repos.filter((r) => r.source === 'github-public' || (r.fixture && opts.fixtures));
    let results;
    if (m === 'POST' && p === '/api/inbox/refresh') {
      const body = await readJson(req);
      const one = body && body.repo_id != null ? ws.repos.find((r) => r.id === String(body.repo_id)) : null;
      if (one && !one.fixture) throw signInRequired();
      results = sources.filter((r) => !one || r === one).map((r) => {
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
  if (m === 'POST' && p === '/api/requests') {
    const body = await readJson(req);
    const title = String(body.title || '').trim();
    if (!title) throw new HttpError(400, 'title_required', 'Give the request a title');
    if (body.repo_id && !ws.repos.some((x) => x.id === body.repo_id)) throw new HttpError(400, 'unknown_repo', 'That repository is not in this workspace');
    const r = {
      id: rid('req_'), title, repo_id: body.repo_id || null, mode: 'pre-coding', origin: 'pre-coding', fixture: false,
      created_at: now(), created_by: 'guest', versions: [makeVersion(1, body, 'guest')], approved_version: null, links: [], archived: false,
    };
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
    return { request: r, reviews: mine.map((v) => reviewSummary(ws, v)), unresolved: RR.unresolvedFor(mine, keyOf), history: RR.requestHistory(mine) };
  }
  if ((mm = /^\/api\/requests\/(\w+)\/links\/(\w+)\/rereview$/.exec(p)) && m === 'POST') {
    const { status, out } = await rereview(ws, findRequest(ws, mm[1]), mm[2]);
    return status === 201 ? { ...out, __status: 201 } : out;
  }
  if ((mm = /^\/api\/requests\/(\w+)\/versions$/.exec(p)) && m === 'POST') {
    const r = findRequest(ws, mm[1]);
    const body = await readJson(req);
    const v = makeVersion(latest(r).n + 1, body, 'guest', r.versions);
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
    l.approved_at = now(); l.approved_by = 'guest'; r.approved_version = l.n;
    event(ws, 'version.approved', r.id, `"${r.title}" v${l.n} approved`);
    const retro = originOf(r) === 'retrospective' ? revalidateRetro(ws, r) : null;
    return { request: r, retro_link: retro };
  }
  if ((mm = /^\/api\/requests\/(\w+)\/retro-link$/.exec(p)) && m === 'POST') {
    const r = findRequest(ws, mm[1]);
    const body = await readJson(req);
    if (originOf(r) !== 'retrospective') throw new HttpError(409, 'not_retrospective', 'Only an imported (retrospective) request re-links its imported PR.');
    if (r.approved_version == null) throw new HttpError(409, 'not_approved', 'Approve a version of the request before linking a pull request.');
    const out = revalidateRetro(ws, r, body.head_sha || null);
    if (out && out.status === 'already-linked') return { request: r, link: r.links.find((l) => l.id === out.link_id), retro_link: out };
    if (out && out.link) return { request: r, link: out.link, retro_link: r.retro_relink, __status: 201 };
    return { request: r, link: null, retro_link: out };
  }
  if ((mm = /^\/api\/requests\/(\w+)\/links$/.exec(p)) && m === 'POST') {
    const r = findRequest(ws, mm[1]);
    const body = await readJson(req);
    if (r.approved_version == null) throw new HttpError(409, 'not_approved', 'Approve a version of the requirements before linking a PR');
    const res2 = resolvePr(body.pr_url, ws);
    const link = { id: rid('lnk_'), version: r.approved_version, pr: res2.pr, linked_at: now(), linked_by: 'guest', source: res2.source, fixture: res2.fixture };
    DIFFS.set(link.id, res2.diff);
    r.links.push(link);
    event(ws, 'link.created', r.id, `PR ${res2.pr.url} linked to "${r.title}" v${link.version}`);
    return { request: r, link };
  }
  if (m === 'POST' && p === '/api/imports') {
    const body = await readJson(req);
    const res2 = resolvePr(body.pr_url, ws);
    const title = String(body.title || '').trim() || res2.pr.title;
    const r = {
      id: rid('req_'), title, repo_id: null, mode: 'retrospective', origin: 'retrospective', origin_label: 'Retrospective — written after the change', label: 'Retrospective — written after the change', fixture: res2.fixture,
      created_at: now(), created_by: 'guest', versions: [makeVersion(1, { description: '', criteria: [], exclusions: [] }, 'guest')],
      approved_version: null, links: [], archived: false,
    };
    const link = { id: rid('lnk_'), version: 1, pr: res2.pr, linked_at: now(), linked_by: 'guest', source: res2.source, fixture: res2.fixture };
    DIFFS.set(link.id, res2.diff);
    r.links.push(link);
    r.imported = { pr_url: res2.pr.url, head_sha: res2.pr.head_sha, base_sha: res2.pr.base_sha, link_id: link.id, at: link.linked_at };
    ws.requests.unshift(r);
    event(ws, 'import.created', r.id, `Retrospective import of ${res2.pr.url}`);
    return { request: r, link, pr_description: { label: "PR description (author's, not pre-change intent)", text: res2.body } };
  }
  if (m === 'POST' && p === '/api/reviews') {
    const body = await readJson(req);
    const r = findRequest(ws, body.request_id);
    const link = r.links.find((l) => l.id === body.link_id);
    if (!link) throw new HttpError(404, 'not_found', 'Link not found');
    if (!r.versions.find((x) => x.n === link.version).criteria.length) throw new HttpError(409, 'no_criteria', 'Add acceptance criteria before starting a review');
    if (link.fixture && link.pr.head_sha !== fixtureRev(ws).head_sha) {
      const nowHead = fixtureRev(ws).head_sha;
      ws.reviews.filter((x) => x.link_id === link.id && !x.stale).forEach((x) => { x.stale = true; x.stale_reason = `PR head moved to ${short(nowHead)}; this review covered head ${short(link.pr.head_sha)}.`; });
      throw new HttpError(409, 'head_moved', `The PR head moved since it was linked (now ${short(nowHead)}, linked ${short(link.pr.head_sha)}). Press Re-review to review the new head, or link the PR again.`);
    }
    return { review: await createReview(ws, r, link) };
  }
  if (m === 'GET' && p === '/api/reviews') return { reviews: ws.reviews.map((v) => reviewSummary(ws, v)), next_cursor: null };
  if ((mm = /^\/api\/reviews\/(\w+)$/.exec(p)) && m === 'GET') {
    const v = findReview(ws, mm[1]);
    const r = findRequest(ws, v.request_id);
    return { review: v, request: r, link: r.links.find((l) => l.id === v.link_id) };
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
    item.human = { state: body.state, note, by: 'guest', at: now() };
    v.status = v.items.every((i) => i.human.state !== 'open') ? 'done' : 'open';
    event(ws, 'review.decision', v.id, `${mm[2]} marked ${body.state}`);
    return { review: v };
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
    return { review: v };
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
  if (m === 'POST' && p === '/api/__mock/ai') { // test-only switch, mock server only
    const body = await readJson(req);
    ws.aiMock = { enabled: !!body.enabled, fail: body.fail || null, gate: !!body.gate };
    return { ok: true };
  }
  if (m === 'GET' && p === '/api/ai') return { ai: aiStatus(ws) };
  if ((mm = /^\/api\/reviews\/(\w+)\/ai$/.exec(p)) && m === 'POST') {
    const v = findReview(ws, mm[1]);
    const st = aiStatus(ws);
    if (!st.enabled) throw Object.assign(new HttpError(403, 'ai_disabled', 'AI review is switched off.'), { extra: { reasons: st.reasons } });
    if (v.stale) throw new HttpError(409, 'review_stale', 'This review is stale: ' + v.stale_reason + ' Start a new review.');
    const runId = rid('run_');
    if (ws.aiMock.fail) {
      v.ai = { status: 'ai_failed', run_id: runId, model: 'claude-sonnet-5-5', at: now(), attempts: 2, reason: ws.aiMock.fail, message: 'The model returned malformed JSON twice.', retryable: true, usage: { input_tokens: 2000, output_tokens: 400, cost_usd: 0.008, estimated: false }, advisory: true };
      v.ai_status = 'ai_failed';
      throw Object.assign(new HttpError(502, 'ai_failed', 'The model returned malformed JSON twice. The review is still usable; you can retry.'), { extra: { reason: ws.aiMock.fail, retryable: true } });
    }
    mockAiRun(ws, v, runId);
    return { review: v };
  }
  if ((mm = /^\/api\/reviews\/(\w+)$/.exec(p)) && m === 'DELETE') {
    const v = findReview(ws, mm[1]);
    ws.reviews = ws.reviews.filter((x) => x !== v);
    event(ws, 'review.deleted', v.id, 'Review deleted with its diff and AI output');
    return { ok: true };
  }
  if (m === 'POST' && p === '/api/fixtures/seed') {
    if (!opts.fixtures) throw new HttpError(403, 'fixtures_disabled', 'Fixture data is disabled in this environment');
    await seed(ws);
    return { ok: true };
  }
  if (m === 'POST' && p === '/api/workspace/reset') {
    ws.repos = []; ws.requests = []; ws.reviews = []; ws.events = []; ws.fixture_heads = {}; ws.inbox = {}; ws.refreshed = {}; // ws.usage (numbers only) is kept, as in the Worker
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
      const out = await api(req, res, url, ws, { ...o, authMode });
      if (out && out.__text != null) {
        if (out.__filename) headers['content-disposition'] = `attachment; filename="${out.__filename}"`;
        res.writeHead(200, { ...headers, 'content-type': 'text/plain; charset=utf-8' });
        return res.end(out.__text);
      }
      let status = 200;
      if (out && out.__status) { status = out.__status; delete out.__status; }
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
