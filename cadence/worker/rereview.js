// Re-review and export helpers (KAN-140 / KAN-141). Pure, no I/O: shared by the Worker
// (domain.js) and the local mock API (test-ui/mock-server.cjs loads it with import()), so the two
// cannot drift. Uses only globalThis.crypto.subtle and TextEncoder (Workers and Node >= 20). The one import is the
// pure finding-category module the browser uses too (senior 11227 #2).
import { findingCategory, countCategories } from '../public/js/categories.js';
import { testCheckLine } from '../public/js/testcheck-text.js';
import { redactText } from '../public/js/redact.js';
export { findingCategory, countCategories };

export const EXPORT_SCHEMA = 'cadence-review-export/1';
export const MODE_LABELS = Object.freeze({
  'pre-coding': 'Pre-coding — written before the change',
  retrospective: 'Retrospective — written after the change',
});
export const FIXTURE_PUSH_LABEL = 'Fixture — simulated fix push; no real repository changed';
const short = sha => String(sha || '').slice(0, 7);

// Same canonical form as domain.js canonicalJson (sorted keys, undefined dropped).
function canon(v) {
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
  return JSON.stringify(v);
}
async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// ---------- findings across heads ----------
// Stable identity of a finding: kind + criterion + normalized text + file. Line numbers (and any
// digits in the text) are ignored so a finding that only moved is "still present", not "new".
const normText = s => String(s || '').toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
export async function findingFingerprint(f) {
  return 'fp_' + (await sha256Hex(canon([f.kind || '', f.criterion_id || '', normText(f.text), f.file || '']))).slice(0, 16);
}

// KAN-140 senior ruling 11351: a missing assessment cannot establish a fix. Absence is compared only for sources that every
// review reruns over the whole diff (rule hints, the deterministic test check, the fixture example). Earlier AI findings
// (and any source not rerun with sufficient coverage) are carried as "Not re-checked on this head": a pending entry keeps
// the finding's stable identity (the id it was first recorded with), the head it was last assessed on and its citation
// labelled with that head. Its own file/line are null so no consumer reads the old citation as current evidence.
export const PENDING_LABEL = 'Not re-checked on this head';
const RERUN_KINDS = new Set(['rule', 'check', 'fixture']);
const isPending = f => f && f.change === 'pending';
export function pendingEntry(f, from) {
  if (isPending(f)) return f;
  const head = from?.head_sha ?? null;
  const cs = Array.isArray(f.citations) && f.citations.length ? f.citations : (f.file ? [{ file: f.file, line: f.line ?? null }] : []);
  const identity = f.identity || f.id;
  return {
    id: identity, identity, kind: f.kind, ...(f.subkind ? { subkind: f.subkind } : {}), criterion_id: f.criterion_id ?? null,
    status: f.status ?? null, ...(f.confidence ? { confidence: f.confidence } : {}), text: f.text ?? '', label: f.label ?? null,
    fixture: !!f.fixture, fingerprint: f.fingerprint ?? null, ...(f.gate ? { model_status: f.model_status ?? null, gate: f.gate } : {}),
    change: 'pending', file: null, line: null,
    prior_head_sha: head, prior_review_id: from?.id ?? null, prior_run_id: f.run_id ?? null,
    prior_citation: cs.length ? { file: cs[0].file, line: cs[0].line ?? null, head_sha: head } : null,
    prior_citations: cs.map(c => ({ file: c.file, line: c.line ?? null, ...(c.quote != null ? { quote: c.quote } : {}), head_sha: head })),
    recheck_reason: 'not-rechecked',
  };
}
const dedupeBy = (list, key) => { const seen = new Set(); return list.filter(x => { const k = key(x); if (seen.has(k)) return false; seen.add(k); return true; }); };

// Sets fingerprint + change ("new" | "still-present") on each of `next` (in place) and returns {resolved, pending, counts}.
// resolved: findings of rerun sources that no longer appear (change "resolved"). pending: everything else that no longer
// appears (AI findings, earlier pending entries, kinds named in notRerun), as pending entries. With no previous review
// every finding is "new". prevReview names the head the previous findings were assessed on.
export async function compareFindings(prev, next, { prevReview = null, notRerun = [] } = {}) {
  for (const f of next) f.fingerprint ||= await findingFingerprint(f);
  const prevList = [];
  for (const f of prev || []) prevList.push({ ...f, fingerprint: f.fingerprint || await findingFingerprint(f) });
  const skip = new Set(notRerun);
  const rerun = f => !isPending(f) && RERUN_KINDS.has(f.kind) && !skip.has(f.kind);
  const prevFps = new Set(prevList.map(f => f.fingerprint));
  const nextFps = new Set(next.map(f => f.fingerprint));
  for (const f of next) f.change = prevFps.has(f.fingerprint) ? 'still-present' : 'new';
  const resolved = dedupeBy(prevList.filter(f => rerun(f) && !nextFps.has(f.fingerprint)), f => f.fingerprint).map(f => ({ ...f, change: 'resolved' }));
  const pending = dedupeBy(prevList.filter(f => !rerun(f) && !nextFps.has(f.fingerprint)).map(f => pendingEntry(f, prevReview)), p => p.identity || p.fingerprint);
  return {
    resolved, pending,
    counts: { new: next.filter(f => f.change === 'new').length, still_present: next.filter(f => f.change === 'still-present').length, resolved: resolved.length, not_rechecked: pending.length },
  };
}

// Reviews stored before 11351 have no pending_findings: their AI findings were "resolved" at review creation by absence.
// Read time treats those (AI, no explicit resolution) as not re-checked; deterministic resolutions are unchanged.
const legacyAiResolved = f => f.kind === 'ai' && !f.resolution;
export function legacyPending(r) {
  if (!r || Array.isArray(r.pending_findings)) return [];
  return (r.resolved_findings || []).filter(legacyAiResolved).map(f => pendingEntry(f, { id: r.previous_review_id ?? null, head_sha: r.previous_head_sha ?? null }));
}
export const pendingOf = r => (r && Array.isArray(r.pending_findings) ? r.pending_findings : legacyPending(r));
// The review as every reader sees it (request page, history, export, Insights, review page): unchanged for current records.
export function reviewView(r) {
  if (!r || Array.isArray(r.pending_findings)) return r;
  const pending = legacyPending(r);
  const resolved = (r.resolved_findings || []).filter(f => !legacyAiResolved(f));
  const fc = r.finding_changes ? { ...r.finding_changes, resolved: resolved.length, not_rechecked: pending.length } : r.finding_changes;
  return { ...r, resolved_findings: resolved, pending_findings: pending, finding_changes: fc };
}

// Senior 11365 c: at most REASSESS_LIMIT carried AI items are sent to the model per run (the first ones, in carried order).
// The same selection is used to build the prompt (worker/ai/routes.js) and to reconcile, so the "assessed" and "remaining"
// counts agree with what the model saw. Overflow stays pending ("over-limit"); nothing spends for another batch.
export const REASSESS_LIMIT = 30;
export const reassessmentBatch = (carried, limit = REASSESS_LIMIT) => (carried || []).filter(p => p.kind === 'ai').slice(0, limit);
// Senior 11365 a: the files the model was shown in full on this head (in the prompt index with at least one new-side line,
// and not dropped or cut). A file that is absent from the diff (omitted, reverted), renamed away, deleted or truncated is
// not shown: "not listed as dropped" is never coverage by itself.
export function shownFiles(index, truncation) {
  const dropped = new Set(((truncation && truncation.dropped) || []).map(d => d.file));
  return [...(index || new Map())].filter(([f, lines]) => lines && lines.size > 0 && !dropped.has(f)).map(([f]) => f);
}

// After a successful AI run bound to this review's head: reconcile the items carried at creation by their stable identity.
// - Same fingerprint, one to one: that current finding is the recurrence (change "still-present", prior identity kept).
// - The model says "still-present": linked only by stable evidence — same criterion and subkind AND the prior cited file —
//   and only when the match is one to one (senior 11365 b). Never by array order or criterion/subkind alone; no file, no
//   candidate ("no-trustworthy-match") or more than one ("ambiguous-match") keeps the item pending.
// - "resolved" counts only with positive current evidence (senior 11365 a): the prior cited file was shown in full on this
//   head, and the criterion's current assessment is definite (not cannot-tell / needs-human-review / missing — 11365 e)
//   and cites this head. The resolution records that evidence. Anything else stays pending.
// - Items beyond the per-run limit stay pending ("over-limit") and are never resolved (11365 c).
// Every run recomputes from carried_findings, so a later run on the same head replaces an earlier run's reconciliation.
export async function reconcileReassessment(r, { reassessment = [], truncation = null, shown = [], runId = null, at = null, limit = REASSESS_LIMIT } = {}) {
  if (!Array.isArray(r.carried_findings)) { // stored before 11351: its AI "resolved by absence" become the carried set
    r.carried_findings = legacyPending(r);
    r.resolved_findings = (r.resolved_findings || []).filter(f => !legacyAiResolved(f));
  }
  r.resolved_findings = (r.resolved_findings || []).filter(f => !(f.resolution && f.resolution.source === 'ai-reassessment'));
  const current = (r.findings || []).filter(f => f.kind === 'ai');
  for (const f of current) {
    f.fingerprint ||= await findingFingerprint(f);
    delete f.prior_finding_id; delete f.prior_head_sha;
    f.identity = f.id; f.change = 'new';
  }
  const claimed = new Set();
  const link = (f, p) => { claimed.add(f); f.change = 'still-present'; f.prior_finding_id = p.identity; f.identity = p.identity; f.prior_head_sha = p.prior_head_sha; };
  const said = new Map((reassessment || []).map(x => [x.prior_finding_id, x]));
  const dropped = new Set(((truncation && truncation.dropped) || []).map(d => d.file));
  const shownSet = new Set((shown || []).filter(f => !dropped.has(f)));
  const sent = new Set(reassessmentBatch(r.carried_findings, limit).map(p => p.identity));
  const carriedAi = r.carried_findings.filter(p => p.kind === 'ai').length;
  const itemAi = cid => (r.items || []).find(i => i.criterion_id === cid)?.ai || null;
  const fileOf = p => (p.prior_citation && p.prior_citation.file) || null;
  const pending = [];
  const resolved = [];
  // 1. identical fingerprint, only when it is unique on both sides
  const rest = [];
  for (const p of r.carried_findings) {
    const same = p.fingerprint ? current.filter(f => !claimed.has(f) && f.fingerprint === p.fingerprint) : [];
    const rivals = p.fingerprint ? r.carried_findings.filter(q => q.fingerprint === p.fingerprint).length : 0;
    if (same.length === 1 && rivals === 1) link(same[0], p); else rest.push(p);
  }
  // 2. explicit outcomes
  const stillPresent = [];
  for (const p of rest) {
    if (p.kind !== 'ai') { pending.push(p); continue; } // a deterministic source not rerun: settled by the next review that reruns it
    if (!sent.has(p.identity)) { pending.push({ ...p, recheck_reason: 'over-limit' }); continue; }
    const x = said.get(p.identity);
    const outcome = x ? x.outcome : 'not-assessed';
    if (outcome === 'still-present') { stillPresent.push(p); continue; }
    if (outcome !== 'resolved') { pending.push({ ...p, recheck_reason: outcome === 'cannot-tell' ? 'uncertain' : 'not-assessed' }); continue; }
    const file = fileOf(p);
    if (!file || !shownSet.has(file)) { pending.push({ ...p, recheck_reason: 'insufficient-coverage' }); continue; }
    let evidence = { file_shown: file, criterion_status: null, citations: [] };
    if (p.criterion_id) {
      const a = itemAi(p.criterion_id);
      const st = a && a.status;
      if (!st || st === 'cannot-tell' || st === 'needs-human-review') { pending.push({ ...p, recheck_reason: 'uncertain' }); continue; }
      const cs = (a.citations || []).filter(c => c && c.file && c.line != null);
      if (!cs.length) { pending.push({ ...p, recheck_reason: 'no-current-evidence' }); continue; }
      // Senior 11375: the evidence must be linked to THIS prior: a validated current citation (verified against this head's
      // diff by validateOutput) in the prior's own file, shown in full. A citation of the same criterion in another file is
      // not linked. The model output has no cross-file mapping field, so a cross-file claim is unsupported and stays pending.
      const linked = cs.filter(c => c.verified === true && c.file === file && Number.isInteger(c.line) && shownSet.has(c.file));
      if (!linked.length) { pending.push({ ...p, recheck_reason: 'no-linked-evidence' }); continue; }
      evidence = { file_shown: file, criterion_status: st, citations: linked.map(c => ({ file: c.file, line: c.line })) };
    }
    resolved.push({ ...p, change: 'resolved', resolution: { source: 'ai-reassessment', run_id: runId, head_sha: r.head_sha, at, note: x.note || '', evidence } });
  }
  // 3. still-present by stable evidence, one to one
  const sameSlot = (f, p) => (f.criterion_id ?? null) === (p.criterion_id ?? null) && (f.subkind ?? null) === (p.subkind ?? null) && f.status !== 'cannot-tell';
  const cands = new Map(stillPresent.map(p => [p, fileOf(p) ? current.filter(f => !claimed.has(f) && sameSlot(f, p) && f.file === fileOf(p)) : []]));
  const claimers = f => stillPresent.filter(p => cands.get(p).includes(f)).length;
  const links = [];
  for (const p of stillPresent) {
    const c = cands.get(p);
    if (c.length === 1 && claimers(c[0]) === 1) links.push([c[0], p]);
    else pending.push({ ...p, recheck_reason: c.length === 0 ? 'no-trustworthy-match' : 'ambiguous-match' });
  }
  for (const [f, p] of links) link(f, p);
  r.pending_findings = pending;
  r.resolved_findings.push(...resolved);
  if (r.finding_changes) r.finding_changes = { ...r.finding_changes, resolved: r.resolved_findings.length, not_rechecked: pending.length };
  return { still_present: claimed.size, resolved: resolved.length, not_rechecked: pending.length, assessed: sent.size, remaining: carriedAi - sent.size, limit };
}

// Human decisions are never carried over as decisions: each item starts Open on the new head and
// keeps the earlier non-Open decision as a hint ({state, note, by, at, head_sha, review_id}).
export function carryDecisions(prevReview, items) {
  for (const item of items) {
    const p = prevReview?.items?.find(i => i.criterion_id === item.criterion_id);
    item.previous = p && p.human && p.human.state && p.human.state !== 'open'
      ? { state: p.human.state, note: p.human.note || '', by: p.human.by ?? null, at: p.human.at ?? null, head_sha: prevReview.head_sha, review_id: prevReview.id }
      : null;
  }
  return items;
}

export function coverage(r) {
  const n = s => (r.items || []).filter(i => (i.human?.state || 'open') === s).length;
  return { items: (r.items || []).length, supported: n('supported'), gap: n('gap'), open: n('open'), not_applicable: n('not-applicable') };
}
// Counted from the review's current findings, so they agree with unresolvedFor (KAN-153 follow-up 1): an AI run adds
// findings after the review was created (no `change` mark: new on this head), which the stored creation-time
// `finding_changes` does not include. Senior 11227 #2: new / still_present count only defect findings; undecided cannot-tell
// and needs-human-review are `needs_decision`, decided ones `decided` (no double counting: the four sum to the findings).
const humanStates = r => new Map((r.items || []).map(i => [i.criterion_id, i.human?.state || 'open']));
const categoryIn = (r, states = humanStates(r)) => f => findingCategory(f, f.criterion_id ? states.get(f.criterion_id) : undefined);
const changesOf = r0 => {
  const r = reviewView(r0);
  const fs = r.findings || [];
  const cat = categoryIn(r);
  const defects = fs.filter(f => cat(f) === 'finding');
  return {
    new: defects.filter(f => !f.change || f.change === 'new').length,
    still_present: defects.filter(f => f.change === 'still-present').length,
    resolved: (r.resolved_findings || []).length,
    needs_decision: fs.filter(f => cat(f) === 'needs-decision').length,
    decided: fs.filter(f => cat(f) === 'decided').length,
    not_rechecked: pendingOf(r).length, // 11351: carried, not re-checked on this head (no defect, no resolution)
  };
};
// An unresolved entry: the slim finding, its category and the criterion's human decision (null when no criterion).
function tagged(f, states) {
  const human_state = f.criterion_id ? (states.get(f.criterion_id) ?? null) : null;
  return { ...slimFinding(f), change: f.change || 'new', category: isPending(f) ? 'pending' : findingCategory(f, human_state ?? undefined), human_state };
}

// Review history of one request, oldest first. `reviews` is the workspace list (newest first).
export function requestHistory(reviews) {
  return [...reviews].reverse().map(r => ({
    review_id: r.id, link_id: r.link_id, version: r.version, head_sha: r.head_sha, base_sha: r.base_sha ?? null,
    created_at: r.created_at, status: r.status, stale: !!r.stale, stale_reason: r.stale_reason ?? null,
    superseded_by: r.superseded_by ?? null, previous_review_id: r.previous_review_id ?? null,
    coverage: coverage(r), finding_changes: changesOf(r), fixture: !!r.fixture,
  }));
}

// Unresolved = new + still-present findings of the latest review of each PR on the request.
// keyOf(review) groups reviews by PR (owner/repo#n); `reviews` is newest first.
export function unresolvedFor(reviews, keyOf) {
  const seen = new Set();
  const out = [];
  for (const r of reviews) {
    const k = keyOf(r);
    if (seen.has(k) || r.superseded_by) continue;
    seen.add(k);
    const states = humanStates(r);
    for (const f of r.findings || []) {
      if (f.change && f.change !== 'new' && f.change !== 'still-present') continue;
      out.push({ ...tagged(f, states), review_id: r.id, head_sha: r.head_sha, review_stale: !!r.stale });
    }
    // 11351: carried items wait in the queue as "Not re-checked on this head" (head_sha is this review's head; the
    // finding's own head and citation are prior_head_sha / prior_citation).
    for (const p of pendingOf(r)) out.push({ ...tagged(p, states), review_id: r.id, head_sha: r.head_sha, review_stale: !!r.stale });
  }
  return out;
}

// ---------- export ----------
function slimFinding(f) {
  return {
    fingerprint: f.fingerprint ?? null, kind: f.kind, label: f.label ?? null, criterion_id: f.criterion_id ?? null,
    file: f.file ?? null, line: f.line ?? null, text: f.text ?? '', fixture: !!f.fixture, change: f.change ?? null,
    ...(f.kind === 'rule' ? { advisory: true, hint: true } : {}),
    // KAN-153 follow-up 3: an AI finding keeps its status, so a cannot-tell result is never shown as a new problem.
    ...(f.kind === 'ai' ? { status: f.status ?? null } : {}),
    // KAN-143 slice A: a deterministic test-check finding keeps its status, what it found and which side of the diff it cites.
    ...(f.kind === 'check' ? { status: f.status ?? null, check_kind: f.check_kind ?? null, side: f.side ?? 'new', confidence: f.confidence ?? null } : {}),
    // KAN-143 (senior 11205): a gated AI finding keeps what the model said next to Cadence's gate decision.
    ...(f.gate ? { status: f.status ?? null, model_status: f.model_status ?? null, gate: f.gate } : {}),
    // KAN-140 11351: stable identity across heads; a carried item names the head its finding and citation come from.
    ...(f.identity ? { identity: f.identity } : {}),
    ...(f.prior_finding_id ? { prior_finding_id: f.prior_finding_id, prior_head_sha: f.prior_head_sha ?? null } : {}),
    ...(isPending(f) ? { status: f.status ?? null, prior_head_sha: f.prior_head_sha ?? null, prior_review_id: f.prior_review_id ?? null, prior_citation: f.prior_citation ?? null, recheck_reason: f.recheck_reason ?? null } : {}),
    ...(f.resolution ? { resolution: f.resolution } : {}),
  };
}
// Ruling 11175: uploaded QB evidence is imported and unverified. The export never shows a verified
// pass or fail for it: status is "unknown", the file's own result is `reported`, and the identifier
// check, mapping, rejections and problems are kept. (Records stored before the ruling are exported
// the same way: their old status becomes the reported one.)
export const QB_TRUST = 'imported-unverified';
export const QB_TRUST_LABEL = 'Imported — unverified';
export const PROV_FILE_LABEL = 'reported by the uploaded file (unverified)';
export const PROV_SERVER_LABEL = 'recorded by Cadence';
const qbMatches = qb => (qb ? (qb.matches_link ?? qb.bound) === true : false);
function automatedEntry(item, r) {
  const a = item.automated;
  const qb = r.qb_evidence;
  if (!qb) return { status: a?.status || 'none', source: a?.source || 'none', evidence: a?.evidence || null, binding: 'none', binding_detail: 'No QB evidence attached.' };
  const reported = a ? (a.reported !== undefined ? a.reported : (a.trust ? null : { status: a.status, source: a.source, evidence: a.evidence ?? null })) : null;
  const base = {
    status: 'unknown', source: 'none', evidence: a?.evidence || null, trust: QB_TRUST, trust_label: QB_TRUST_LABEL,
    mapping: a?.mapping || (reported ? 'mapped' : 'not-in-file'), reported, problems: [...(a?.problems || [])],
  };
  if (qbMatches(qb)) return { ...base, binding: 'identifiers-match', binding_detail: `identifiers match head ${short(qb.binding?.head_sha || r.head_sha)}` };
  const why = (qb.mismatch || qb.problems || []).join(' ') || 'QB evidence is not bound to this PR.';
  if (!base.problems.length) base.problems.push(...(qb.mismatch || []));
  return { ...base, binding: 'not-bound', binding_detail: why };
}
const UNDECLARED = 'Scope not declared — unknown';
function scopeOf(r) {
  if (r.scope) return r.scope;
  return { declared: false, allowed_paths: [], files: [], counts: { in_scope: 0, out_of_scope: 0, unknown: 0 }, label: UNDECLARED };
}

// KAN-141 (closure audit): the export leaves Cadence, so every string in it goes through the shared redaction spec
// (public/js/redact.js, the same rules as the hand-off brief and model-bound text, without link stripping): dummy
// secrets and local paths in user-entered text (title, description, criteria, exclusions, notes) never reach the text
// or JSON export. Commit SHAs, digests, repo-relative paths and URLs are left alone by those rules. Stored records
// are not changed; the digests are computed over the redacted export.
function redactDeep(v) {
  if (typeof v === 'string') return redactText(v).text;
  if (Array.isArray(v)) return v.map(redactDeep);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, redactDeep(x)]));
  return v;
}

// KAN-141 provenance (senior 11349 split, senior 11416 compatibility). The two labelled blocks are canonical; the seven
// flat keys shipped in #111 (run_id, qb_revision, agent, started_at, finished_at, received_at, uploaded_by) stay as
// deprecated aliases copied from those same values, so cadence-review-export/1 remains additive for #111 readers.
// received_at and uploaded_by come only from what Cadence stored at upload (evidence.js / domain.js addEvidence).
function provenanceOf(qb) {
  const file = {
    run_id: qb.binding?.run_id ?? qb.run_id ?? null, qb_revision: qb.qb_revision ?? null, agent: qb.agent ?? null,
    started_at: qb.started_at ?? null, finished_at: qb.finished_at ?? null,
  };
  const server = { received_at: qb.received_at ?? null, uploaded_by: qb.uploaded_by ?? null };
  return {
    ...file, ...server, // deprecated aliases (#111 shape)
    reported_by_file: { label: PROV_FILE_LABEL, ...file },
    recorded_by_cadence: { label: PROV_SERVER_LABEL, ...server },
  };
}

// Builds the export object (without export_sha256). Inputs are plain stored records.
export function buildExport(args) {
  return redactDeep(buildExportRaw(args));
}
function buildExportRaw({ review, request: q, link, version: v, latestN, approvedN, diffSha256, history, exportedAt, schemaVersion = 1 }) {
  const r = reviewView(review);
  const findings = r.findings || [];
  const pending = pendingOf(r);
  const pr = link?.pr || {};
  const qb = r.qb_evidence;
  const states = humanStates(r);
  const unresolved = [...findings.filter(f => !f.change || f.change === 'new' || f.change === 'still-present'), ...pending].map(f => tagged(f, states));
  return {
    schema: EXPORT_SCHEMA,
    schema_version: schemaVersion,
    exported_at: exportedAt,
    fixture: !!r.fixture,
    request: {
      id: q?.id ?? null, title: q?.title ?? null, mode: q?.mode ?? null, mode_label: MODE_LABELS[q?.mode] || null,
      origin: q ? (q.origin || (q.mode === 'retrospective' ? 'retrospective' : 'pre-coding')) : null, imported: q?.imported ?? null,
    },
    version: {
      n: r.version, digest: v?.digest ?? null, approved_at: v?.approved_at ?? null, approved_by: v?.approved_by ?? null,
      latest: latestN ?? null, approved: approvedN ?? null,
      description: v?.description ?? '', exclusions: v?.exclusions || [], allowed_paths: v?.allowed_paths || [],
    },
    pull_request: {
      url: pr.url ?? null, title: pr.title ?? null, head_sha: pr.head_sha ?? r.head_sha ?? null, base_sha: pr.base_sha ?? r.base_sha ?? null,
      source: link?.source ?? null, fixture: !!link?.fixture,
    },
    diff: { sha256: diffSha256, files: r.diff_stats?.files ?? null, additions: r.diff_stats?.additions ?? null, deletions: r.diff_stats?.deletions ?? null },
    review: {
      id: r.id, created_at: r.created_at, status: r.status, stale: !!r.stale, stale_reason: r.stale_reason ?? null,
      superseded_by: r.superseded_by ?? null, previous_review_id: r.previous_review_id ?? null,
      head_sha: r.head_sha, coverage: coverage(r), finding_changes: changesOf(r),
    },
    qb_evidence: qb ? {
      trust: QB_TRUST, trust_label: QB_TRUST_LABEL, verified: 'unknown',
      run_id: qb.binding?.run_id ?? qb.run_id ?? null, status: qb.binding?.status ?? null, identifiers_match: qbMatches(qb),
      head_sha: qb.binding?.head_sha ?? null, base_sha: qb.binding?.base_sha ?? null, patch_sha256: qb.binding?.patch_sha256 ?? null,
      identifiers: (qb.identifiers || []).map(i => ({ name: i.name, asserted: i.asserted ?? null, expected: i.expected ?? null, status: i.status })),
      problems: [...(qb.mismatch || [])], reported_problems: [...(qb.binding?.problems || [])],
      mapping: (qb.mapping || []).map(m => ({ evidence_id: m.evidence_id ?? null, title: m.title ?? null, criterion_id: m.criterion_id ?? null, status: m.status, reason: m.reason ?? null, problem: m.problem ?? null, reported: m.reported ?? null })),
      outcome: qb.outcome ?? null, outcome_label: 'reported by the file', negatives: [...(qb.negatives || [])], received_at: qb.received_at ?? null,
      // KAN-141 provenance. Senior 11349: what the uploaded file says about its run is kept apart from what Cadence itself
      // recorded (receipt time, uploader). A run ID from the same file cannot authenticate itself, so it stays unverified.
      provenance: provenanceOf(qb),
    } : null,
    criteria: (r.items || []).map(i => ({
      id: i.criterion_id,
      text: (v?.criteria || []).find(c => c.id === i.criterion_id)?.text ?? i.text ?? '',
      automated: automatedEntry(i, r),
      ai: {
        advisory: true, status: i.ai?.status || r.ai_status || 'disabled', finding: i.ai?.finding ?? null,
        ...(i.ai?.gate ? { model_status: i.ai.model_status ?? null, gate: i.ai.gate } : {}),
        findings: findings.filter(f => f.criterion_id === i.criterion_id && (f.kind === 'ai' || f.kind === 'fixture')).map(slimFinding),
        not_rechecked: pending.filter(p => p.criterion_id === i.criterion_id).map(slimFinding), // 11351: never current evidence
      },
      rule: findings.filter(f => f.criterion_id === i.criterion_id && f.kind === 'rule').map(slimFinding),
      check: findings.filter(f => f.criterion_id === i.criterion_id && f.kind === 'check').map(slimFinding),
      human: { state: i.human?.state || 'open', note: i.human?.note || '', by: i.human?.by ?? null, at: i.human?.at ?? null },
      previous_decision: i.previous ?? null,
    })),
    scope: scopeOf(r),
    diff_flags: (r.flags || []).map(f => ({ kind: f.kind, file: f.file ?? null, line: f.line ?? null, text: f.text })),
    // KAN-143 slice A (absent from older exports): what the deterministic test check analysed, and its diff-wide findings.
    ...(r.test_check ? { test_check: r.test_check, diff_checks: findings.filter(f => f.kind === 'check' && !f.criterion_id).map(slimFinding) } : {}),
    unresolved,
    unresolved_counts: countCategories(unresolved),
    resolved: (r.resolved_findings || []).map(slimFinding),
    history: history || [],
  };
}

export async function withDigest(obj) {
  const { export_sha256, ...rest } = obj;
  return { ...rest, export_sha256: 'sha256:' + await sha256Hex(canon(rest)) };
}
export async function verifyExportJson(obj) {
  if (!obj || typeof obj !== 'object' || typeof obj.export_sha256 !== 'string') return { ok: false, reason: 'export_sha256 missing' };
  const { export_sha256, ...rest } = obj;
  const actual = 'sha256:' + await sha256Hex(canon(rest));
  return actual === export_sha256 ? { ok: true, sha256: actual } : { ok: false, reason: 'digest mismatch', expected: export_sha256, actual };
}

const FOOTER_RE = /\nexport_sha256: sha256:([0-9a-f]{64})\n$/;
export async function verifyExportText(text) {
  const m = typeof text === 'string' ? text.match(FOOTER_RE) : null;
  if (!m) return { ok: false, reason: 'footer missing' };
  const body = text.slice(0, m.index + 1);
  const actual = await sha256Hex(body);
  return actual === m[1] ? { ok: true, sha256: 'sha256:' + actual } : { ok: false, reason: 'digest mismatch', expected: 'sha256:' + m[1], actual: 'sha256:' + actual };
}

const gateTag = f => (f.gate && f.status === 'needs-human-review' ? ` [needs human review — model said ${f.model_status}]` : '');
// Senior 11227 #3: an AI finding's `status` is optional (older records and exports have none): missing or null is unknown.
const statusTag = f => (f.kind === 'ai' && f.subkind !== 'unrequested' && f.status == null ? ' [AI status: unknown]' : '');
const catTag = f => (f.category === 'needs-decision' ? ' [needs a decision]' : f.category === 'decided' ? ` [decided: ${f.human_state || 'unknown'}]` : '');
const sideTag = f => (f.side === 'old' ? ' (old side)' : '');
const checkTag = f => (f.kind === 'check' && f.status === 'needs-human-review' ? ' [test check: needs human review]' : f.kind === 'check' ? ' [test check: at risk]' : '');
const fLine = f => `[${f.label || f.kind}] ${f.file || '-'}${f.line != null ? ':' + f.line : ''}${sideTag(f)} ${f.text}${gateTag(f)}${statusTag(f)}${checkTag(f)}`;
const changeText = c => (c === 'still-present' ? ' (still present)' : c === 'new' ? ' (new)' : c === 'resolved' ? ' (resolved)' : '');
const who = x => (x.at ? ` (${x.by || 'unknown'}, ${x.at})` : '');
// 11351: a carried item names the head it was found on; its citation is from that head, never current evidence.
const priorText = f => `found on head ${short(f.prior_head_sha) || 'unknown'}${f.prior_citation && f.prior_citation.file ? `; cited ${f.prior_citation.file}${f.prior_citation.line != null ? ':' + f.prior_citation.line : ''} on that head (not current evidence)` : ''}`;
const pendingLine = f => `[${f.label || f.kind}] ${f.criterion_id ?? '-'} (${priorText(f)}) ${f.text} [${PENDING_LABEL.toLowerCase()}]${statusTag(f)}`;

// Plain-text rendering of buildExport(); the last line is the SHA-256 of every byte above it.
export async function exportText(x) {
  const L = [];
  L.push(`Quarterback Cadence — review export (${x.schema})`, `schema_version: ${x.schema_version}`, `exported_at: ${x.exported_at}`, '');
  if (x.fixture) L.push('FIXTURE DATA — this review uses the labelled fixture pull request; it is not a real change.', '');
  L.push(`Request: ${x.request.title ?? '(deleted)'} [${x.request.id ?? '-'}]`);
  L.push(`Mode: ${x.request.mode_label ?? x.request.mode ?? '-'}`);
  const v = x.version;
  L.push(v.approved_at ? `Approved version: v${v.n}  ${v.digest}  approved by ${v.approved_by} at ${v.approved_at}` : `Version: v${v.n}  ${v.digest}  (not approved)`);
  if (v.latest != null && v.latest !== v.n) L.push(`Note: the request is now at v${v.latest}${v.approved != null ? ` (v${v.approved} approved)` : ''}; this review covers v${v.n}.`);
  if (v.description) L.push('Description:', ...v.description.split('\n').map(s => '  ' + s));
  if (v.exclusions.length) L.push('Exclusions:', ...v.exclusions.map(e => '  - ' + e));
  const p = x.pull_request;
  L.push(`Pull request: ${p.url}  "${p.title ?? ''}"${p.fixture ? ' (Fixture)' : ''}`);
  L.push(`Head: ${p.head_sha}`, `Base: ${p.base_sha}`, `Source: ${p.source ?? '-'}`);
  L.push(`Diff sha256: ${x.diff.sha256}  (${x.diff.files ?? 0} files, +${x.diff.additions ?? 0} -${x.diff.deletions ?? 0})`, '');
  const r = x.review;
  const c = r.coverage;
  L.push(`Review: ${r.id}  created ${r.created_at}  status ${r.status}`);
  L.push(`Coverage: ${c.supported} supported · ${c.gap} gap · ${c.not_applicable} n/a · ${c.open} open of ${c.items}${r.stale ? ' (not counted: stale)' : ''}`);
  L.push(r.stale ? `Stale: yes — ${r.stale_reason}` : 'Stale: no');
  if (r.superseded_by) L.push(`Superseded by: ${r.superseded_by} (decisions and QB evidence below apply to the old head ${short(r.head_sha)})`);
  if (r.previous_review_id) L.push(`Previous review: ${r.previous_review_id}`);
  const qb = x.qb_evidence;
  if (!qb) L.push('QB evidence: none attached');
  else {
    L.push(`QB evidence: ${qb.trust_label} (verified status: ${qb.verified})`);
    L.push(`  run ${qb.run_id ?? '-'}, file binding status ${qb.status ?? '-'}${qb.outcome ? `, outcome ${qb.outcome} (reported by the file)` : ''}; ${qb.identifiers_match ? `identifiers match this PR head ${short(qb.head_sha || p.head_sha)}` : 'identifiers do NOT match this PR'}`);
    const pv = qb.provenance, pf = pv?.reported_by_file, pc = pv?.recorded_by_cadence;
    // Senior 11416: the #111 line stays (deprecated, for existing readers); the two labelled lines follow it.
    if (pv) L.push(`  Provenance: run ${pv.run_id ?? '-'}, QB revision ${pv.qb_revision ?? '-'}, agent ${pv.agent ?? '-'}, run ${pv.started_at ?? '-'} → ${pv.finished_at ?? '-'}; attached by ${pv.uploaded_by ?? 'unknown'} at ${pv.received_at ?? '-'}`);
    if (pf) L.push(`  Reported by the uploaded file (unverified): run ${pf.run_id ?? '-'}, QB revision ${pf.qb_revision ?? '-'}, agent ${pf.agent ?? '-'}, run ${pf.started_at ?? '-'} → ${pf.finished_at ?? '-'}`);
    if (pc) L.push(`  Recorded by Cadence: received at ${pc.received_at ?? '-'}, attached by ${pc.uploaded_by ?? 'unknown'}`);
    for (const i of qb.identifiers || []) L.push(`  ${i.name}: ${i.status}${i.asserted ? ` (file ${short(i.asserted)}${i.expected ? `, PR ${short(i.expected)}` : ''})` : ''}`);
    for (const s of qb.problems) L.push('  Problem: ' + s);
    for (const s of qb.reported_problems) L.push('  QB reported: ' + s);
    for (const m of qb.mapping || []) L.push(`  Mapping: ${m.evidence_id ?? '(no id)'} "${m.title ?? ''}" -> ${m.status === 'mapped' ? `mapped to ${m.criterion_id}` : m.status === 'rejected' ? `rejected (${m.reason})${m.problem ? ' — ' + m.problem : ''}` : 'unmapped (unrelated check)'}${m.reported ? `; reported by the file: ${m.reported.status} (${m.reported.source})` : ''}`);
    for (const n of qb.negatives) L.push('  ! ' + n);
  }
  const sc = x.scope;
  if (sc) {
    L.push(sc.declared ? `Scope (changed files vs allowed paths: ${sc.allowed_paths.join(', ')}): ${sc.label}` : `Scope: ${sc.label}`);
    for (const f of sc.files) L.push(`  ${f.status}  ${f.path}`);
  }
  L.push('', 'Criteria');
  for (const k of x.criteria) {
    L.push(`${k.id}  ${k.text}`);
    const a = k.automated;
    if (a.binding === 'none') L.push(a.status === 'none' ? '  Automated: no QB evidence attached (binding: none)' : `  Automated: ${a.status} (${a.source})${a.evidence ? ' — ' + a.evidence : ''} (binding: none)`);
    else {
      const bind = a.binding === 'identifiers-match' ? a.binding_detail : 'NOT bound — ' + a.binding_detail;
      const rep = a.reported ? `reported by the file: ${a.reported.status} (${a.reported.source})${a.reported.evidence ? ' — ' + a.reported.evidence : ''}` : 'nothing reported by the file for this criterion';
      L.push(`  Automated: ${a.status} — ${a.trust_label}; ${rep} (${bind}; mapping: ${a.mapping})`);
      for (const pb of a.problems || []) L.push('    problem: ' + pb);
    }
    L.push(`  AI (advisory): ${k.ai.status}${k.ai.finding ? ' — ' + k.ai.finding : ''}`);
    if (k.ai.gate) {
      L.push(`    Model said: ${k.ai.model_status} (model text kept as recorded above)`);
      L.push(`    Cadence test check: ${k.ai.gate.decision === 'kept' ? 'kept at-risk' : 'needs human review'} — ${k.ai.gate.message}`);
      for (const e of k.ai.gate.evidence || []) L.push(`      evidence: ${e.file}${e.line != null ? ':' + e.line : ''}${e.side === 'old' ? ' (old side)' : ''} ${e.text}`);
      for (const e of k.ai.gate.other_evidence || []) L.push(`      also in this diff (not tied to this finding): ${e.file}${e.line != null ? ':' + e.line : ''}${e.side === 'old' ? ' (old side)' : ''} ${e.text}`);
    }
    for (const f of k.ai.findings) L.push('    - ' + fLine(f) + changeText(f.change));
    for (const f of k.ai.not_rechecked || []) L.push('    - ' + pendingLine(f));
    if (!k.rule.length) L.push('  Rule: none tied to this criterion');
    for (const f of k.rule) L.push('  Rule hint (advisory; no credit, coverage or verdict change): ' + fLine(f) + changeText(f.change));
    for (const f of k.check || []) L.push('  Test check (deterministic; reads the diff, does not run tests): ' + fLine(f) + changeText(f.change));
    L.push(`  Human: ${k.human.state}${k.human.note ? ' — ' + k.human.note : ''}${who(k.human)}`);
    if (k.previous_decision) {
      const d = k.previous_decision;
      L.push(`  Previous decision (on ${short(d.head_sha)}): ${d.state}${d.note ? ' — ' + d.note : ''}${who(d)} — hint only; re-confirm on this head`);
    }
  }
  if (x.test_check) {
    L.push('', testCheckLine(x.test_check));
    for (const f of x.diff_checks || []) L.push('  - ' + fLine(f) + changeText(f.change));
  }
  L.push('', 'Diff-wide rule flags (path and text heuristics only; a clean list proves nothing)');
  if (!x.diff_flags.length) L.push('  none');
  for (const f of x.diff_flags) L.push(`  - [${f.kind}] ${f.text}${f.line ? ' (line ' + f.line + ')' : ''}`);
  const open = x.unresolved.filter(f => f.change !== 'pending');
  const carried = x.unresolved.filter(f => f.change === 'pending');
  L.push('', `Unresolved findings (${open.length})`);
  if (x.unresolved_counts && x.unresolved.length) { // senior 11227 #2 (absent from older exports)
    const k = x.unresolved_counts;
    L.push(`  Counts: ${k.findings} ${k.findings === 1 ? 'finding' : 'findings'} · ${k.needs_decision} ${k.needs_decision === 1 ? 'needs' : 'need'} a decision · ${k.decided} decided (kept as evidence, not active work)${k.not_rechecked ? ` · ${k.not_rechecked} ${PENDING_LABEL.toLowerCase()}` : ''}`);
  }
  if (!open.length) L.push('  none');
  for (const f of open) L.push(`  - [${f.label || f.kind}] ${f.criterion_id ?? '-'} ${f.file || '-'}${f.line != null ? ':' + f.line : ''}${sideTag(f)} ${f.text}${gateTag(f)}${statusTag(f)}${checkTag(f)}${catTag(f)}${changeText(f.change)}`);
  if (carried.length) {
    L.push('', `${PENDING_LABEL} (${carried.length}) — earlier AI findings; no AI reassessment of this head has settled them. Not new, not resolved.`);
    for (const f of carried) L.push('  - ' + pendingLine(f));
  }
  if (r.previous_review_id) {
    L.push('', `Resolved since the previous review (${x.resolved.length})`);
    if (!x.resolved.length) L.push('  none');
    for (const f of x.resolved) L.push(`  - [${f.label || f.kind}] ${f.criterion_id ?? '-'} ${f.file || '-'}${f.line != null ? ':' + f.line : ''} ${f.text}`);
  }
  L.push('', 'Review history');
  x.history.forEach((e, i) => {
    const cv = e.coverage;
    const state = e.superseded_by ? `superseded by ${e.superseded_by}${e.stale_reason ? ' (' + e.stale_reason + ')' : ''}` : e.stale ? `stale: ${e.stale_reason}` : 'current';
    L.push(`  ${i + 1}. ${e.created_at}  head ${short(e.head_sha)}  v${e.version}  ${cv.supported} supported · ${cv.gap} gap · ${cv.open} open of ${cv.items}  ${state}${e.review_id === r.id ? '  <- this review' : ''}`);
  });
  const body = L.join('\n') + '\n';
  return body + `export_sha256: sha256:${await sha256Hex(body)}\n`;
}

// ---------- head moved (webhook synchronize, KAN-138) ----------
// Same staleness semantics as a re-review ("superseded by head <new>"), but without creating the new
// review: the next re-review links the new head and sets superseded_by. Returns the reviews it marked.
export function headMovedReason(oldHead, newHead) {
  return `superseded by head ${short(newHead)} — new commits pushed (head ${short(oldHead)} → ${short(newHead)})`;
}
export function markHeadMoved(reviews, isAffected, newHead) {
  const marked = [];
  for (const r of reviews || []) {
    if (r.stale || r.superseded_by || !isAffected(r)) continue;
    r.stale = true;
    r.stale_reason = headMovedReason(r.head_sha, newHead);
    r.stale_head_sha = newHead;
    marked.push(r);
  }
  return marked;
}
