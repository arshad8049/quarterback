// Quarterback Cadence — opt-in "Publish to GitHub" (KAN-150, first slice).
// A reviewer can post ONE check run per review and head: conclusion "neutral" (never success or failure, so it never
// passes or blocks a PR), with a redacted summary of the review. Nothing is ever posted automatically: the browser shows
// the exact payload from GET .../github-check/preview and posts only on an explicit POST {confirm: true, preview_ref}.
// Senior 11323: the confirm is bound to that preview (worker/preview-ref.js): the server recomputes the payload and
// refuses a missing, expired or changed preview with zero GitHub writes; a reference is single use.
// Off unless CADENCE_GITHUB_WRITE = "on" (no wrangler environment sets it). The default GitHub App install is
// read-only; without the optional "Checks: read and write" permission GitHub answers 403/404 and the reviewer gets
// write_permission_missing with instructions, while reading and reviewing keep working.
// Inline review threads and suggested changes are later slices (see the KAN-150 PR body).

import { redactText } from './ai/redact.js';
import { previewBinding, issuePreview, takePreview, previewMismatch } from './preview-ref.js';

export class PublishError extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code; } }
export const fail = (status, code, message) => { throw new PublishError(status, code, message); };

export const CHECK_NAME = 'Quarterback Cadence review';
const SUMMARY_MAX = 60000; // GitHub caps output.summary at 65535 characters
const FINDINGS_MAX = 50;
const TEXT_MAX = 300;
const STATE_LABEL = { supported: 'supported', gap: 'gap', open: 'open', 'not-applicable': 'not applicable' };

export const writeEnabled = env => env && env.CADENCE_GITHUB_WRITE === 'on';

export const clean = (s, max = TEXT_MAX) => {
  const t = redactText(String(s == null ? '' : s)).text.replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max - 1) + '…' : t;
};
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// Senior 11323: a citation on the old (base) side of the diff names a line that no longer exists at the reviewed head.
export const isOldSide = f => !!f && (f.side === 'old' || f.side === 'LEFT' || f.side === 'left');
// Uncertainty is not a violation: an AI "at-risk" finding is a possible violation; "cannot-tell" and the evidence
// gate's "needs-human-review" are uncertain; rule hints are heuristics. All of them are advisory.
export function findingClass(f) {
  if (f.kind === 'ai' && f.subkind === 'unrequested') return { cls: 'unrequested', label: 'AI (advisory) · unrequested change' };
  if (f.kind === 'ai' && f.status === 'at-risk') return { cls: 'violation', label: 'AI (advisory) · possible violation' };
  if (f.kind === 'ai' && f.status === 'needs-human-review') return { cls: 'uncertain', label: 'AI (advisory) · uncertain, needs human review' };
  if (f.kind === 'ai') return { cls: 'uncertain', label: 'AI (advisory) · uncertain, cannot tell from the diff' };
  if (f.kind === 'rule') return { cls: 'hint', label: 'rule hint (heuristic)' };
  return { cls: 'other', label: clean(f.kind || 'finding', 40) };
}
export const findingWhere = f => (f.file
  ? `\`${clean(f.file, 200)}${f.line != null ? ':' + Number(f.line) : ''}\`${isOldSide(f) ? ' (old side: base version, not in the reviewed head)' : ''}`
  : 'diff-wide');

// Pure: the exact check run body (POST /repos/:owner/:repo/check-runs) for a review.
export function checkRunPayload({ review: r, request: q, origin }) {
  const items = Array.isArray(r.items) ? r.items : [];
  const by = s => items.filter(i => (i.human && i.human.state) === s).length;
  const total = items.length, supported = by('supported'), gaps = by('gap'), open = by('open'), na = by('not-applicable');
  const title = `Cadence review: ${supported} of ${total} criteria supported, ${plural(gaps, 'gap', 'gaps')}, ${open} open`
    + (na ? `, ${na} not applicable` : '');
  const findings = (Array.isArray(r.findings) ? r.findings : []).slice(0, FINDINGS_MAX);
  const nClass = c => findings.filter(f => findingClass(f).cls === c).length;
  const viol = nClass('violation'), unsure = nClass('uncertain'), hints = nClass('hint'), unreq = nClass('unrequested');
  const breakdown = [viol ? plural(viol, 'possible violation', 'possible violations') : null, unsure ? `${unsure} uncertain` : null,
    unreq ? plural(unreq, 'unrequested change', 'unrequested changes') : null, hints ? plural(hints, 'rule hint', 'rule hints') : null].filter(Boolean).join(', ');
  const link = origin ? `${origin}/reviews/${r.id}` : `/reviews/${r.id}`;
  const lines = [
    `**${clean(q && q.title, 200) || 'Request'}**, reviewed against approved version v${r.version} at \`${String(r.head_sha).slice(0, 7)}\`.`,
    '',
    `Criteria (${total}): ${supported} supported, ${gaps} gap, ${open} open${na ? `, ${na} not applicable` : ''}. Each state is a reviewer's decision recorded in Cadence.`,
    '',
    ...items.map(i => `- **${clean(i.criterion_id, 20)}** · ${STATE_LABEL[i.human && i.human.state] || 'open'} · ${clean(i.text)}`),
    '',
    `Findings (${findings.length}${(r.findings || []).length > FINDINGS_MAX ? ` of ${r.findings.length}` : ''})${breakdown ? ': ' + breakdown : ''}. Uncertain findings are not violations; every finding is advisory.`,
    ...(findings.length ? findings.map(f => `- ${findingWhere(f)} · ${findingClass(f).label}${f.criterion_id ? ' · ' + clean(f.criterion_id, 20) : ''} · ${clean(f.text)}`) : ['- none recorded']),
    '',
    `Open the review in Quarterback Cadence: ${link}`,
    '',
    '_Posted by a reviewer from Quarterback Cadence. Advisory: this check is neutral and never passes or blocks the pull request. Text is redacted before posting._',
  ];
  let summary = lines.join('\n');
  if (summary.length > SUMMARY_MAX) summary = summary.slice(0, SUMMARY_MAX - 40) + '\n\n…(truncated; see the review in Cadence)';
  return {
    name: CHECK_NAME, head_sha: r.head_sha, status: 'completed', conclusion: 'neutral', external_id: r.id,
    details_url: origin && /^https:\/\//.test(origin) ? link : undefined,
    output: { title, summary },
  };
}

export function partsOf(state, id) {
  const r = (state.reviews || []).find(x => x.id === id);
  if (!r) fail(404, 'review_not_found', `No review with id ${String(id).slice(0, 40)} in this workspace.`);
  const q = state.requests.find(x => x.id === r.request_id) || null;
  const link = q && q.links.find(l => l.id === r.link_id) || null;
  return { r, q, link };
}

// GET /api/reviews/:id/github-check/preview and POST /api/reviews/:id/github-check.
// h = { guest, repoForLink, verifyRepo, installationToken, ghHeaders, user } (from github.js).
// Shared gates (slice 1 check run and slice 2 review comments): the review exists, is not a fixture, belongs to a repo
// connected through the GitHub App that the user can still see, and is not stale.
export async function publishable(dobj, id, h) {
  const s = dobj.state;
  const { r, q, link } = partsOf(s, id);
  if (r.fixture || !link || link.source === 'fixture' || link.fixture) fail(409, 'fixture_not_publishable', 'Sample (fixture) reviews cannot be published to GitHub.');
  const repo = h.repoForLink(s, r.request_id, r.link_id);
  if (!repo || repo.source !== 'github-app') fail(409, 'github_app_required', 'Only repositories connected through the Quarterback Cadence GitHub App can receive a check.');
  await h.verifyRepo(dobj, repo);
  if (r.stale) fail(409, 'review_stale', 'This review is stale: ' + r.stale_reason + ' Start a new review before publishing.');
  return { r, q, link, repo };
}

// The App installation token (never the user's token) and the repo API base.
export async function githubContext(dobj, repo, h) {
  const [owner, name] = repo.full_name.split('/');
  const token = await h.installationToken(dobj, repo.installation_id);
  const api = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
  return { api, headers: { ...h.ghHeaders, Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` } };
}

// Refuses (409 head_moved, nothing posted) when the pull request moved past the reviewed head.
export async function assertHead({ api, headers, repo, link, review: r }) {
  const number = link.pr && link.pr.number;
  let cur;
  try { cur = await fetch(`${api}/pulls/${Number(number)}`, { method: 'GET', headers, signal: AbortSignal.timeout(15000) }); }
  catch { fail(502, 'github_unreachable', 'Could not reach api.github.com.'); }
  if (cur.status === 404) fail(404, 'pr_not_found', `GitHub has no pull request #${Number(number)} in ${repo.full_name} for this installation.`);
  if (cur.status === 403) fail(502, 'github_forbidden', 'GitHub refused access to the pull request (403).');
  if (cur.status < 200 || cur.status >= 300) fail(502, 'github_error', `GitHub returned ${cur.status} for the pull request.`);
  const pr = await cur.json().catch(() => null);
  const head = pr && pr.head && pr.head.sha;
  if (head !== r.head_sha) fail(409, 'head_moved', `The pull request head is now ${String(head || 'unknown').slice(0, 7)}, not the reviewed ${String(r.head_sha).slice(0, 7)}. Re-review before publishing.`);
}

export async function publishRoute(dobj, { method, id, preview, body }, h) {
  if (!writeEnabled(dobj.env)) fail(403, 'github_write_disabled', 'Publishing to GitHub is switched off in this environment.');
  if (h.guest) fail(401, 'not_signed_in', 'Sign in with GitHub to publish a review to GitHub.');
  if (preview ? method !== 'GET' : method !== 'POST') fail(405, 'method_not_allowed', `${method} is not allowed here.`);
  const s = dobj.state;
  const { r, q, link, repo } = await publishable(dobj, id, h);
  const check = checkRunPayload({ review: r, request: q, origin: dobj.origin });
  const published = r.github_check && r.github_check.head_sha === r.head_sha ? r.github_check : null;
  const binding = previewBinding({ kind: 'check', workspace: s.workspace && s.workspace.id, actor: dobj.ghUser, repo, review_id: r.id, head_sha: r.head_sha, payload: check });
  dobj.previewRefs ||= new Map();
  if (preview) {
    const pv = await issuePreview(dobj.previewRefs, dobj.now(), binding);
    return { status: 200, json: { check, published, repo: repo.full_name, preview: pv }, persist: false };
  }

  if (!body || body.confirm !== true) fail(400, 'confirmation_required', 'Publishing posts to GitHub; send {"confirm": true, "preview_ref": "..."} after reviewing the preview.');
  // Single use, taken before any await; then the recomputed payload must equal the previewed one.
  const taken = takePreview(dobj.previewRefs, dobj.now(), body.preview_ref, { kind: 'check', review_id: r.id });
  if (!taken.ok) fail(409, taken.code, taken.message);
  const changed = await previewMismatch(taken.rec, binding);
  if (changed) fail(409, changed.code, changed.message);
  if (published) return { status: 200, json: { published, duplicate: true }, persist: false };
  const key = `${r.id}:${r.head_sha}`;
  dobj.publishing ||= new Set();
  if (dobj.publishing.has(key)) fail(409, 'conflict', 'This review is already being published. Reload in a moment.');
  dobj.publishing.add(key);
  try {
    const { api, headers } = await githubContext(dobj, repo, h);
    await assertHead({ api, headers, repo, link, review: r });
    let res;
    try { res = await fetch(`${api}/check-runs`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(check), signal: AbortSignal.timeout(15000) }); }
    catch { fail(502, 'github_unreachable', 'Could not reach api.github.com.'); }
    if (res.status === 403 || res.status === 404) fail(403, 'write_permission_missing', permissionMessage(repo.full_name));
    if (res.status < 200 || res.status >= 300) fail(502, 'github_error', `GitHub returned ${res.status} when creating the check.`);
    const j = await res.json().catch(() => null);
    if (!j || !Number.isSafeInteger(j.id)) fail(502, 'github_error', 'GitHub returned no check run id.');
    r.github_check = {
      id: j.id, html_url: typeof j.html_url === 'string' && j.html_url.startsWith('https://github.com/') ? j.html_url : null,
      head_sha: r.head_sha, conclusion: 'neutral', published_at: new Date(dobj.now()).toISOString(), by: (h.user && h.user.login) || null,
    };
    s.events.unshift({ at: new Date(dobj.now()).toISOString(), type: 'review.published', ref: r.id, detail: `Neutral check ${j.id} on ${repo.full_name} @ ${String(r.head_sha).slice(0, 7)}` });
    if (s.events.length > 200) s.events.length = 200;
    return { status: 201, json: { published: r.github_check, duplicate: false }, persist: true };
  } finally { dobj.publishing.delete(key); }
}

const permissionMessage = full => `The Quarterback Cadence GitHub App cannot create checks on ${full}. To use Publish to GitHub, the account owner grants the optional "Checks: read and write" permission to the App on GitHub. Reading and reviewing keep working without it.`;
