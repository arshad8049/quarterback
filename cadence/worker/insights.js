// Quarterback Cadence — review Insights and repository rule policy (KAN-148, first slice).
// Pure: no I/O, no domain.js import, so the Worker (domain.js) and the local mock API (test-ui/mock-server.cjs loads it
// with import()) compute exactly the same numbers. Everything here is derived from what the workspace already stores:
// reviews, their findings, the reviewer's per-criterion decisions and the re-review comparison (resolved_findings).
//
// Honest mapping (Cadence records decisions per criterion, not per finding):
//   raised              defect findings ("finding" category, public/js/categories.js) on the latest review of each
//                       request+PR, plus those resolved on a later revision. AI "cannot tell" / "needs human review"
//                       are not defect claims; they are counted separately as awaiting_decision / decided_no_claim.
//   gap_recorded        the reviewer marked the finding's criterion "gap" (the concern was upheld)
//   criterion_met       the reviewer marked the criterion "supported" despite the finding (set aside)
//   not_applicable      the reviewer marked the criterion "not applicable"
//   undecided           the criterion is still open
//   diff_wide           the finding has no criterion, so no decision can be recorded for it
//   corrected           present on an earlier revision, absent from the latest one (re-review "resolved")
// Every count is reported with its denominator; the UI never shows a percentage without n/N.
import { findingCategory } from '../public/js/categories.js';
import { MUTABLE_RULES, RULE_LABELS } from '../public/js/policy.js';

// Rule kinds a repository may mute live in public/js/policy.js (shared with the browser).
export { MUTABLE_RULES, RULE_LABELS };
const REPO_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;
export const POLICY_CAP = 500;

const lower = s => String(s || '').toLowerCase();
export function linkRepo(link) {
  const pr = link?.pr;
  if (!pr) return null;
  if (pr.owner && pr.repo) return lower(`${pr.owner}/${pr.repo}`);
  const m = /github\.com\/([^/]+\/[^/]+)\/pull\//.exec(String(pr.url || ''));
  return m ? lower(m[1]) : null;
}
// Repositories this workspace knows: added or connected repos, and repos of linked PRs.
export function knownRepos(state) {
  const names = new Map();
  for (const r of state.repos || []) if (r && r.full_name) names.set(lower(r.full_name), r.full_name);
  for (const q of state.requests || []) for (const l of q.links || []) {
    const k = linkRepo(l);
    if (k && !names.has(k)) names.set(k, l.pr.owner && l.pr.repo ? `${l.pr.owner}/${l.pr.repo}` : k);
  }
  return names;
}
export const mutedRules = (state, repo) => (repo && state.policies?.[lower(repo)]?.muted_rules) || [];

// Returns the policy view for every known repository, sorted by name.
export function policies(state) {
  return [...knownRepos(state)].sort((a, b) => a[0].localeCompare(b[0])).map(([key, name]) => ({
    repo: name, key, muted_rules: [...mutedRules(state, key)],
    updated_at: state.policies?.[key]?.updated_at ?? null, updated_by: state.policies?.[key]?.updated_by ?? null,
  }));
}

// Validates and stores one repository's policy. `fail(status, code, message)` throws (domain's HttpError).
export function setPolicy(state, { repo, body, at, by }, fail) {
  const key = lower(repo);
  if (!REPO_RE.test(String(repo || ''))) fail(400, 'invalid_input', 'repo must look like owner/name.');
  if (!knownRepos(state).has(key)) fail(404, 'repo_not_found', 'No such repository in this workspace.');
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'invalid_input', 'Body must be a JSON object.');
  const list = body.muted_rules;
  if (!Array.isArray(list) || list.length > MUTABLE_RULES.length) fail(400, 'invalid_input', `muted_rules must be a list drawn from ${MUTABLE_RULES.join(', ')}.`);
  for (const k of list) if (!MUTABLE_RULES.includes(k)) fail(400, 'rule_not_mutable', `${String(k).slice(0, 40)} cannot be muted. Mutable rules: ${MUTABLE_RULES.join(', ')}.`);
  const muted = MUTABLE_RULES.filter(k => list.includes(k));
  state.policies ||= {};
  if (!muted.length) delete state.policies[key];
  else {
    if (!state.policies[key] && Object.keys(state.policies).length >= POLICY_CAP) fail(413, 'too_many_policies', `At most ${POLICY_CAP} repository policies per workspace.`);
    state.policies[key] = { muted_rules: muted, updated_at: at, updated_by: by ?? null };
  }
  return policies(state).find(p => p.key === key);
}

// ---------- Insights ----------
const zero = () => ({ raised: 0, gap_recorded: 0, criterion_met: 0, not_applicable: 0, undecided: 0, diff_wide: 0, corrected: 0, muted_by_policy: 0, by_source: {} });
const zeroCriteria = () => ({ total: 0, supported: 0, gap: 0, not_applicable: 0, open: 0 });
const fpOf = f => f.fingerprint || `k:${f.kind || ''}|${f.criterion_id || ''}|${lower(f.text).replace(/\s+/g, ' ').trim()}|${f.file || ''}`;
const sourceOf = f => (f.kind === 'fixture' || f.fixture ? 'sample' : f.kind || 'unknown');
const DECISION = { gap: 'gap_recorded', supported: 'criterion_met', 'not-applicable': 'not_applicable', open: 'undecided' };

function addInto(t, s) {
  for (const k of Object.keys(s)) {
    if (k === 'by_source') for (const [src, n] of Object.entries(s.by_source)) t.by_source[src] = (t.by_source[src] || 0) + n;
    else t[k] += s[k];
  }
}

export function insights(state) {
  const reqById = new Map((state.requests || []).map(q => [q.id, q]));
  // One chain per request + PR link, newest first (state.reviews is newest first).
  const chains = new Map();
  for (const r of state.reviews || []) {
    const q = reqById.get(r.request_id);
    const link = q?.links?.find(l => l.id === r.link_id) || null;
    const pr = link ? `${linkRepo(link)}#${link.pr.number}` : `review:${r.id}`;
    const key = `${r.request_id}|${pr}`;
    if (!chains.has(key)) chains.set(key, { repo: link ? linkRepo(link) : null, reviews: [] });
    chains.get(key).reviews.push(r);
  }
  const names = knownRepos(state);
  const perRepo = new Map();
  const total = { findings: zero(), criteria: zeroCriteria(), awaiting_decision: 0, decided_no_claim: 0, reviews: 0, pull_requests: 0, stale_latest: 0, sample_reviews: 0 };
  for (const { repo, reviews } of chains.values()) {
    const latest = reviews.find(r => !r.superseded_by) || reviews[0];
    const muted = new Set(mutedRules(state, repo));
    const states = new Map((latest.items || []).map(i => [i.criterion_id, i.human?.state || 'open']));
    const s = zero();
    const crit = zeroCriteria();
    let awaiting = 0, decidedNoClaim = 0;
    const present = new Set();
    for (const f of latest.findings || []) {
      const human = f.criterion_id ? states.get(f.criterion_id) : undefined;
      const cat = findingCategory(f, human);
      if (cat === 'needs-decision') { awaiting++; continue; }
      if (cat === 'decided') { decidedNoClaim++; continue; }
      present.add(fpOf(f));
      s.raised++;
      s.by_source[sourceOf(f)] = (s.by_source[sourceOf(f)] || 0) + 1;
      if (!f.criterion_id) s.diff_wide++;
      else s[DECISION[human] || 'undecided']++;
      if (f.kind === 'rule' && muted.has(f.flag_kind)) s.muted_by_policy++;
    }
    const corrected = new Set();
    for (const r of reviews) for (const f of r.resolved_findings || []) {
      if (findingCategory(f, undefined) !== 'finding') continue;
      const fp = fpOf(f);
      if (present.has(fp) || corrected.has(fp)) continue;
      corrected.add(fp);
      s.raised++; s.corrected++;
      s.by_source[sourceOf(f)] = (s.by_source[sourceOf(f)] || 0) + 1;
    }
    for (const st of states.values()) { crit.total++; crit[st === 'not-applicable' ? 'not_applicable' : st in crit ? st : 'open']++; }
    const key = repo || 'unlinked';
    if (!perRepo.has(key)) perRepo.set(key, { repo: repo ? (names.get(repo) || repo) : null, findings: zero(), criteria: zeroCriteria(), awaiting_decision: 0, decided_no_claim: 0, reviews: 0, pull_requests: 0, stale_latest: 0, sample_reviews: 0, muted_rules: [...muted] });
    for (const t of [perRepo.get(key), total]) {
      addInto(t.findings, s); addInto(t.criteria, crit);
      t.awaiting_decision += awaiting; t.decided_no_claim += decidedNoClaim;
      t.reviews += reviews.length; t.pull_requests += 1;
      t.stale_latest += latest.stale ? 1 : 0;
      t.sample_reviews += reviews.filter(r => r.fixture).length;
    }
  }
  return {
    label: 'What reviewers recorded',
    note: 'Counts come from your own reviews and decisions in this workspace. They are not an accuracy measure.',
    definitions: {
      raised: 'Defect findings on the latest review of each pull request, plus findings resolved on a later revision.',
      gap_recorded: 'The reviewer marked the finding\'s requirement as a gap.',
      criterion_met: 'The reviewer marked the requirement as supported despite the finding.',
      not_applicable: 'The reviewer marked the requirement as not applicable.',
      undecided: 'The requirement is still open.',
      diff_wide: 'The finding is not tied to a requirement, so no decision is recorded for it.',
      corrected: 'Present on an earlier revision and gone from the latest one.',
      muted_by_policy: 'Rule hints this repository\'s policy hides by default. Still counted here.',
      awaiting_decision: 'AI could not tell or asked for human review on a requirement that is still open. Not a defect claim.',
    },
    total,
    repos: [...perRepo.values()].sort((a, b) => String(a.repo ?? '~').localeCompare(String(b.repo ?? '~'))),
    mutable_rules: MUTABLE_RULES.map(k => ({ kind: k, label: RULE_LABELS[k] })),
  };
}
