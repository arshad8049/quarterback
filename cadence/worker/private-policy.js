// Quarterback Cadence — private repository policy (KAN-149, delegated owner decisions P1–P5 in KAN-149 11420;
// design: docs/design/KAN-149-private-repos.md section 11). Pure functions, no I/O.
//
// NOT ENABLED. The worker uses DISABLED_PILOT only and every private repository is refused with the existing
// closed-set code private_repo_unsupported. No environment variable turns the pilot on: activation needs a code
// change after permission review, deletion and isolation tests, disclosures and a separate activation approval.
//
// This module is the single gate: worker code reads repository privacy only through visibilityOf()/isPublic()/
// isPrivate()/privateRefused()/normalizeVisibility()
// (test/kan149-private-guards.test.js scans worker/ for any other read).
//
// Decisions encoded here:
//   P1 invite-only personal pilot for explicitly selected repositories (no public plan entitlement).
//   P2 private diffs and derived copies kept at most 7 days from ingestion, earlier on reset/disconnect/delete;
//      deletion covers excerpts, jobs, legacy/rollback copies; deletion is promised only with proof.
//   P3 private code, prompts, paths and metadata never go to a model in the pilot.
//   P4 no org installations.
//   P5 CLI diff upload off; for a private repo the local review stays local (nothing uploaded).

export const PRIVATE_REPO_CODE = 'private_repo_unsupported';
export const PRIVATE_DIFF_RETENTION_MAX_DAYS = 7;
export const CLI_DIFF_UPLOAD = false;
export const DISABLED_PILOT = Object.freeze({ enabled: false, invited: Object.freeze([]), selected: Object.freeze({}) });

const DAY_MS = 86400000;

// The pilot configuration the worker runs with. Deliberately ignores its argument: no env var enables private access.
export function pilotConfig(_env) { return DISABLED_PILOT; }

// Senior 11440: public ONLY on explicit positive evidence from GitHub. GitHub's REST repository objects (GET /repos,
// installation repository lists, a PR's base.repo) and webhook `repository` objects carry both `private` (boolean) and
// `visibility` ("public" | "private" | "internal"); a public repository has private === false AND visibility === "public".
//   'public'      private === false && visibility === 'public' (exact, lowercase strings; nothing else)
//   'private'     private === true  && visibility === 'private'   (confirmed, consistent)
//   'internal'    private === true  && visibility === 'internal'  (confirmed, consistent; Q3: restricted, never piloted)
//   'unconfirmed' anything else: absent, null, wrong types, unknown or differently cased strings, contradictions
export function visibilityOf(repo) {
  if (!repo || typeof repo !== 'object' || Array.isArray(repo)) return 'unconfirmed';
  const p = repo.private, v = repo.visibility;
  if (p === false && v === 'public') return 'public';
  if (p === true && (v === 'private' || v === 'internal')) return v;
  return 'unconfirmed';
}
export const isPublic = repo => visibilityOf(repo) === 'public';
// Fail closed: everything without explicit public evidence is treated as private (refused).
export const isPrivate = repo => !isPublic(repo);
// The two fields a normalized record (installation list cache, slimmed webhook) keeps, so the classification of the
// normalized record equals the classification of GitHub's object. 'unconfirmed' is never public.
export function normalizeVisibility(repo) {
  const v = visibilityOf(repo);
  return { private: v !== 'public', visibility: v };
}

// ---------- 11440 Q2: loss of public visibility (lifecycle) ----------
// A confirmed loss is GitHub saying, consistently, that the repository is private or internal. An incomplete or
// contradictory payload, or a failed lookup, is NOT a confirmed loss: it blocks processing but changes nothing.
export const QUARANTINED = 'quarantined';
export const QUARANTINE_REASON = 'GitHub reports this repository is no longer public';
export function confirmedNotPublic(repo) { const v = visibilityOf(repo); return v === 'private' || v === 'internal'; }

// Senior 11459 d: deletion execution stays disabled. The purge is queued and tested with fixtures only; running it
// for real needs a separate approval and a reviewed code change. No environment variable turns it on, and no worker
// module wires an executor (test/kan149-11459-rulings.test.js scans for one).
export const PURGE_EXECUTION_ENABLED = false;
export function purgeExecutionAllowed(_env) { return PURGE_EXECUTION_ENABLED; }
// The status an approved executor would record once the deletion is done and proven (never set by the worker).
// Ruling a: a quarantined repository can be reconnected only after every purge queued for it has this status.
export const PURGE_DONE = 'completed';

// The auditable purge request queued on quarantine. live_deletion stays false and execution 'disabled': no live
// deletion is approved (11440, 11459 d), so the worker never executes it. An approved executor would take
// quarantine.js purgeScope(state, entry) (limited to what the entry captured, so it never reaches a later
// connection generation), run privateDeletionPlan(storage keys, { trigger: 'visibility_lost', review_ids, job_ids,
// rollback_until }), drop the scoped inbox_keys and link_refs, then record deletionProof() before any deletion is
// promised.
export function purgeEntry({ id, repo, at, source, review_ids = [], job_ids = [], inbox_keys = [], link_refs = [], trigger = 'visibility_lost' }) {
  return {
    id, trigger, status: 'queued', live_deletion: false, execution: 'disabled', approval: 'separate_approval_required',
    queued_at: at, detected_by: source,
    repo_id: repo.id, github_repo_id: Number.isSafeInteger(repo.github_repo_id) ? repo.github_repo_id : null, generation: Number.isSafeInteger(repo.generation) ? repo.generation : 1,
    review_ids: [...review_ids], job_ids: [...job_ids], inbox_keys: [...inbox_keys], link_refs: link_refs.map(x => ({ ...x })),
    covers: ['diff:<review>', 'rev:<review>', 'job:<job>', 'm:github inbox entries', 'request links', 'legacy_state_v1', 'rollback_state_v1:* (up to queued_at)'],
  };
}

const lc = s => (typeof s === 'string' ? s.trim().toLowerCase() : '');
const decide = (allowed, rule) => ({ allowed, rule, code: allowed ? null : PRIVATE_REPO_CODE });

// ctx = { repo, installation: { id, account_type, account_login, suspended } | null, login }
export function privateAccess({ repo, installation, login } = {}, pilot = DISABLED_PILOT) {
  const vis = visibilityOf(repo);
  if (vis === 'public') return decide(true, 'not_private');
  if (vis === 'unconfirmed') return decide(false, 'visibility_unconfirmed'); // 11440: never eligible without evidence
  if (vis === 'internal') return decide(false, 'internal_restricted'); // 11440 Q3: internal is restricted, never piloted
  if (!pilot || pilot.enabled !== true) return decide(false, 'pilot_disabled');
  const who = lc(login);
  if (!who || !(Array.isArray(pilot.invited) ? pilot.invited : []).map(lc).includes(who)) return decide(false, 'not_invited');
  if (!installation || typeof installation !== 'object') return decide(false, 'no_installation');
  if (installation.account_type !== 'User') return decide(false, 'org_installation'); // P4
  if (lc(installation.account_login) !== who) return decide(false, 'not_own_installation');
  if (installation.suspended) return decide(false, 'installation_suspended');
  const sel = pilot.selected && typeof pilot.selected === 'object' ? pilot.selected : {};
  const ids = Object.entries(sel).find(([k]) => lc(k) === who)?.[1];
  if (!Array.isArray(ids) || !ids.includes(repo.id)) return decide(false, 'repo_not_selected');
  return decide(true, 'pilot_selected');
}

// What every worker refusal site calls. Always the disabled pilot.
export function privateRefused(repo, ctx = {}) { return !privateAccess({ ...ctx, repo }, DISABLED_PILOT).allowed; }

// ---------- P2 retention ----------
export function privateRetention({ ingested_at, requested_days, now }) {
  const days = Number.isInteger(requested_days) && requested_days >= 1 ? Math.min(requested_days, PRIVATE_DIFF_RETENTION_MAX_DAYS) : PRIVATE_DIFF_RETENTION_MAX_DAYS;
  const t = typeof ingested_at === 'number' ? ingested_at : typeof ingested_at === 'string' ? Date.parse(ingested_at) : NaN;
  if (!Number.isFinite(t)) return { days, expires_at: null, expired: true }; // unknown age: treat as expired
  const expires_at = t + days * DAY_MS;
  return { days, expires_at, expired: now >= expires_at };
}

// Derived excerpts: code text copied into review records (citation quotes). Removed wherever nested.
const EXCERPT_KEYS = new Set(['quote']);
export function stripExcerpts(record) {
  let n = 0;
  const walk = v => {
    if (Array.isArray(v)) return v.map(walk);
    if (!v || typeof v !== 'object') return v;
    const o = {};
    for (const [k, x] of Object.entries(v)) { if (EXCERPT_KEYS.has(k)) { n++; continue; } o[k] = walk(x); }
    return o;
  };
  const out = walk(record);
  return { ...out, excerpts_removed: n };
}

export const DELETION_TRIGGERS = Object.freeze(['retention_expired', 'review_deleted', 'request_deleted', 'repo_disconnected',
  'repo_access_revoked', 'workspace_reset', 'account_deleted', 'visibility_lost']);
// Keys whose content is known (store.js format 2, github.js, ledger); anything else is unclassified.
const KNOWN = [/^meta:/, /^m:/, /^ev:\d+$/, /^state$/, /^gh_auth$/, /^guest_expires_at$/, /^ledger/, /^req:/, /^rev:/, /^diff:/, /^job:/,
  /^legacy_state_v1$/, /^rollback_state_v1:/];

// keys: every storage key of the workspace. ids: the private repo's review/job ids in scope of the trigger.
// Whole-record deletion for the trigger; the legacy and rollback blobs can't be edited in place, so they always go.
// rollback_until (11459 a): a rollback copy written after that time (its key suffix) is newer than the purge and is
// kept, so an old purge never reaches a later generation's data.
export function privateDeletionPlan(keys, { trigger, review_ids = [], job_ids = [], rollback_until = null } = {}) {
  if (!DELETION_TRIGGERS.includes(trigger)) throw new Error('unknown deletion trigger');
  const revs = new Set(review_ids), jobs = new Set(job_ids);
  const del = [], rewrite = [], unclassified = [];
  const dropReviews = trigger !== 'retention_expired';
  const newer = k => Number.isFinite(rollback_until) && Number(k.slice('rollback_state_v1:'.length)) > rollback_until;
  for (const k of keys) {
    if (!KNOWN.some(re => re.test(k))) { unclassified.push(k); continue; }
    if (k.startsWith('rollback_state_v1:') && newer(k)) continue;
    if (k === 'legacy_state_v1' || k.startsWith('rollback_state_v1:')) del.push(k);
    else if (k.startsWith('diff:') && revs.has(k.slice(5))) del.push(k);
    else if (k.startsWith('job:') && jobs.has(k.slice(4))) del.push(k);
    else if (k.startsWith('rev:') && revs.has(k.slice(4))) (dropReviews ? del : rewrite).push(k);
  }
  return { trigger, delete: del, rewrite, unclassified, can_promise: unclassified.length === 0 };
}

// after: Map of the keys left once the plan ran. Proven only when nothing planned remains and no rewritten record
// still carries an excerpt.
export function deletionProof(after, plan) {
  const remaining = plan.delete.filter(k => after.has(k));
  const still_quoting = plan.rewrite.filter(k => after.has(k) && stripExcerpts(after.get(k)).excerpts_removed > 0);
  return { proven: plan.can_promise === true && !remaining.length && !still_quoting.length, remaining, still_quoting };
}

// ---------- P3 model egress ----------
// Private code never goes to a model, pilot or not (no pilot argument on purpose).
export function modelEgressAllowed(repo) { return isPublic(repo); } // 11440: explicit public evidence only

// Which private markers (repo name, file paths, PR title, code lines) appear in a model input. [] means none.
export function modelInputLeaks(text, { repo, paths = [], title, code = [] } = {}) {
  const hay = String(text ?? '').toLowerCase();
  const has = s => typeof s === 'string' && s.trim() !== '' && hay.includes(s.toLowerCase());
  const out = [];
  if (has(repo)) out.push('repo');
  if ((paths || []).some(has)) out.push('path');
  if (has(title)) out.push('title');
  if ((code || []).some(has)) out.push('code');
  return out;
}

// ---------- P5 CLI upload ----------
const FINDING_FIELDS = ['file', 'line', 'kind', 'criterion_id'];
export function cliUploadPlan({ repo, binding, findings = [] } = {}, _pilot = DISABLED_PILOT) {
  // 11440 Q1: anything not explicitly public uploads nothing at all: no diff, digests, binding metadata or findings.
  if (!isPublic(repo)) return { upload: false, payload: null, rule: 'private_local_only' };
  const slim = (Array.isArray(findings) ? findings : []).map(f => Object.fromEntries(FINDING_FIELDS.filter(k => f && f[k] !== undefined).map(k => [k, f[k]])));
  return { upload: true, payload: { binding, findings: slim }, rule: CLI_DIFF_UPLOAD ? 'diff_upload' : 'digests_and_findings' };
}
