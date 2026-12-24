// Imported QB evidence (qb-review-evidence/1), senior ruling 11175 (KAN-131/134). Pure, no I/O, no
// imports: shared by the Worker (domain.js) and the local mock API (test-ui/mock-server.cjs loads it
// with import()), so the two cannot drift.
//
// Trust: an uploaded file is self-reported. Until trusted ingestion exists it is labelled
// "Imported — unverified" and every item's verified status stays "unknown", whatever the file says
// ("bound", "passed", "executed-check"). The file's own result is kept separately as `reported`.
//
// Identifiers: every identifier the file asserts must agree with this PR. base_sha is required;
// head_sha and patch_sha256 are each checked when present (a matching head cannot override a
// conflicting patch digest), and at least one of them must be present.
//
// Mapping: a file criterion maps to a review item only when its id equals the item's criterion id AND
// its normalized title equals the normalized text of that criterion in the approved version the
// review is bound to. Normalization (normCriterionText): Unicode NFKC, lower case, every whitespace
// run collapsed to one space, trimmed; punctuation and wording are kept. Rejected: duplicate ids,
// duplicate texts, an id whose text differs (conflicting text), an id with no text, and a text that
// matches a criterion under another or no id (ambiguous: never mapped by text alone). Any other entry
// is an unrelated check and stays unmapped.

export const TRUST = 'imported-unverified';
export const TRUST_LABEL = 'Imported — unverified';
export const REPORTED_LABEL = 'reported by the file';
const STATUSES = ['passed', 'failed', 'not-verified', 'unknown', 'none'];
const SOURCES = ['executed-check', 'test-suite', 'rule', 'model-judgment', 'none'];
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const short = s => String(s || '').slice(0, 7);
const plainClean = (v, max = 2000) => (v == null ? null : String(v).slice(0, max));

export function normCriterionText(s) {
  return String(s ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}
const hexOf = v => (typeof v === 'string' ? v.trim().toLowerCase().replace(/^sha256:/, '') : '');

// link: {pr:{head_sha, base_sha}}; diffSha256: "sha256:<hex>" of the reviewed diff.
export function checkIdentifiers(bd, link, diffSha256, clean = plainClean) {
  const problems = [];
  const identifiers = [];
  if (bd.status !== 'bound') problems.push(`QB run evidence is ${clean(bd.status, 40)}, not bound.`);
  const base = typeof bd.base_sha === 'string' && bd.base_sha ? bd.base_sha : null;
  identifiers.push({ name: 'base_sha', asserted: base ? clean(base, 64) : null, expected: link.pr.base_sha, status: !base ? 'missing' : base === link.pr.base_sha ? 'match' : 'mismatch' });
  if (base !== link.pr.base_sha) problems.push(`QB base commit ${short(clean(base, 64)) || '(none)'} does not match the PR base ${short(link.pr.base_sha)}.`);
  const head = typeof bd.head_sha === 'string' && bd.head_sha ? bd.head_sha : null;
  identifiers.push({ name: 'head_sha', asserted: head ? clean(head, 64) : null, expected: link.pr.head_sha, status: !head ? 'not-asserted' : head === link.pr.head_sha ? 'match' : 'mismatch' });
  if (head && head !== link.pr.head_sha) problems.push(`QB head commit ${short(clean(head, 64))} does not match the PR head ${short(link.pr.head_sha)}.`);
  const patch = hexOf(bd.patch_sha256);
  const want = hexOf(diffSha256);
  identifiers.push({ name: 'patch_sha256', asserted: patch ? clean(patch, 64) : null, expected: want || null, status: !patch ? 'not-asserted' : patch === want ? 'match' : 'mismatch' });
  if (patch && patch !== want) problems.push('QB patch digest does not match the reviewed PR diff, so the run is not bound to this head.');
  if (!head && !patch) problems.push('QB evidence names neither a head commit nor a patch digest, so it is not tied to this head.');
  return { identifiers, problems };
}

function reportedOf(a, clean) {
  if (!isObj(a)) return { status: 'unknown', source: 'none', evidence: 'The file has no automated result for this criterion.' };
  const out = {
    status: STATUSES.includes(a.status) ? a.status : 'unknown',
    source: SOURCES.includes(a.source) ? a.source : 'none',
    evidence: clean(a.evidence ?? '', 2000),
  };
  if (Array.isArray(a.checks)) out.checks = a.checks.slice(0, 50).filter(isObj).map(k => ({ id: clean(k.id, 200), status: clean(k.status, 40), detail: clean(k.detail, 1000) }));
  return out;
}

// items: [{criterion_id, text}] with the approved-version text. Returns one entry per file criterion.
export function mapCriteria(criteria, items, clean = plainClean) {
  const entries = criteria.filter(isObj).map((c, index) => {
    const id = typeof c.id === 'string' && c.id.trim() ? c.id.trim() : null;
    const title = typeof c.title === 'string' ? c.title : (typeof c.text === 'string' ? c.text : '');
    return { index, id, title, norm: normCriterionText(title), raw: c };
  });
  const count = (key) => entries.reduce((m, e) => (e[key] ? m.set(e[key], (m.get(e[key]) || 0) + 1) : m), new Map());
  const ids = count('id');
  const texts = count('norm');
  const itemNorm = new Map(items.map(i => [i.criterion_id, normCriterionText(i.text)]));
  return entries.map(e => {
    const base = { evidence_id: e.id ? clean(e.id, 100) : null, title: clean(e.title, 500), criterion_id: null, status: 'unmapped', reason: null, problem: null, reported: reportedOf(e.raw.automated, clean) };
    const reject = (reason, problem, cid = null) => ({ ...base, status: 'rejected', reason, problem, criterion_id: cid });
    const label = e.id ? clean(e.id, 100) : '(no id)';
    const item = e.id ? items.find(i => i.criterion_id === e.id) : null;
    if (e.id && ids.get(e.id) > 1) return reject('duplicate_id', `Criterion id ${label} appears ${ids.get(e.id)} times in the file, so none of them is used.`, item ? item.criterion_id : null);
    if (e.norm && texts.get(e.norm) > 1) return reject('duplicate_text', `${texts.get(e.norm)} criteria in the file have the same text ("${clean(e.title, 120)}"), so none of them is used.`, item ? item.criterion_id : null);
    if (item) {
      if (!e.norm) return reject('missing_text', `${label} in the file has no title, so it cannot be checked against the approved ${item.criterion_id} text.`, item.criterion_id);
      if (e.norm !== itemNorm.get(item.criterion_id)) return reject('conflicting_text', `${label} in the file says "${clean(e.title, 200)}", which differs from the approved ${item.criterion_id} text.`, item.criterion_id);
      return { ...base, status: 'mapped', criterion_id: item.criterion_id };
    }
    const byText = e.norm ? items.find(i => itemNorm.get(i.criterion_id) === e.norm) : null;
    if (byText) return reject('ambiguous', `"${clean(e.title, 200)}" matches the approved text of ${byText.criterion_id} but its id is ${label}; mapping by text alone is refused.`, byText.criterion_id);
    return base;
  });
}

// Builds the stored summary and each item's `automated` record. Nothing here can make a criterion
// pass or fail: `status` is always "unknown" and the file's result is in `reported`.
export function assessEvidence({ body: b, link, diffSha256, items, clean = plainClean, now }) {
  const bd = b.binding;
  const { identifiers, problems } = checkIdentifiers(bd, link, diffSha256, clean);
  const matches = problems.length === 0;
  const mapping = mapCriteria(Array.isArray(b.criteria) ? b.criteria : [], items, clean);
  const automated = {};
  for (const it of items) {
    const mine = mapping.filter(m => m.criterion_id === it.criterion_id);
    const mapped = mine.find(m => m.status === 'mapped') || null;
    const rejected = mine.filter(m => m.status === 'rejected');
    const itemProblems = [...problems, ...rejected.map(m => m.problem)];
    let evidence;
    if (!matches) evidence = 'QB evidence is not bound to this PR: ' + problems[0];
    else if (mapped) evidence = `${TRUST_LABEL}: the file reports ${mapped.reported.status} (${mapped.reported.source}). Cadence has not run or verified this check.`;
    else if (rejected.length) evidence = 'Rejected: ' + rejected[0].problem;
    else evidence = `No criterion in the file maps to ${it.criterion_id} (its id and the approved text must both match).`;
    automated[it.criterion_id] = {
      status: 'unknown', source: 'none', trust: TRUST, trust_label: TRUST_LABEL,
      mapping: mapped ? 'mapped' : rejected.length ? 'rejected' : 'not-in-file',
      reported: mapped ? mapped.reported : null,
      identifiers_match: matches, problems: itemProblems, evidence,
    };
  }
  const strs = (a, n, max) => (Array.isArray(a) ? a.slice(0, n).map(x => clean(x, max)) : []);
  const summary = {
    schema: b.schema, trust: TRUST, trust_label: TRUST_LABEL, verified: 'unknown',
    binding: {
      status: clean(bd.status, 40), run_id: clean(bd.run_id, 64), base_sha: clean(bd.base_sha, 64),
      head_sha: typeof bd.head_sha === 'string' && bd.head_sha ? clean(bd.head_sha, 64) : null,
      patch_sha256: clean(bd.patch_sha256, 64), problems: strs(bd.problems, 50, 500),
    },
    identifiers, matches_link: matches, mismatch: problems,
    mapping: mapping.slice(0, 200),
    rejected_count: mapping.filter(m => m.status === 'rejected').length,
    unmapped: mapping.filter(m => m.status === 'unmapped').slice(0, 50).map(m => ({ id: m.evidence_id, title: m.title, reported: m.reported })),
    qb_revision: clean(b.qb_revision, 64), agent: clean(b.agent, 200), started_at: clean(b.started_at, 40), finished_at: clean(b.finished_at, 40),
    outcome: clean(b.outcome, 40), allowed_paths: strs(b.allowed_paths, 200, 300), negatives: strs(b.negatives, 100, 1000),
    patch_withheld: clean(b.patch_withheld, 300), criteria_count: mapping.length,
    received_at: now,
  };
  return { summary, automated };
}
