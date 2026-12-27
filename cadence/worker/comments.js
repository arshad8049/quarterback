// Quarterback Cadence — opt-in inline review comments (KAN-150, slice 2; slice 1 is the check run in publish.js).
// A reviewer picks findings that cite a file:line on the reviewed head and posts them as ONE pull request review with
// event COMMENT: never APPROVE or REQUEST_CHANGES, so Cadence never approves or blocks a PR. Each post is previewed
// (POST .../github-comments/preview returns the exact payload and never writes) and sent only on an explicit
// POST .../github-comments {confirm: true}.
// A GitHub ```suggestion block is added only from text the human reviewer typed in Cadence for that post. Model output
// (an AI finding's text or proposed fix) is never turned into a suggestion. A suggestion that redaction would change
// is refused rather than posted altered, because accepting it would commit the redaction marker into the code.
// Same gates as slice 1: CADENCE_GITHUB_WRITE = "on", signed in, App-connected repo, not a fixture, not stale, PR head
// unchanged (409 head_moved, nothing posted). Idempotent per review, finding fingerprint and head. Without the optional
// "Pull requests: read and write" App permission GitHub answers 403/404 -> write_permission_missing.
// Senior 11323: this slice comments on the RIGHT (new) side only, so a finding that cites the old (base) side is refused
// (409 old_side_citation) instead of landing on whatever new line has the same number; the picker leaves them out.
// The confirm carries the preview's reference (worker/preview-ref.js); the server recomputes the payload from the
// confirm's selection and refuses a missing, expired or changed preview with zero GitHub writes.

import { redactText } from './ai/redact.js';
import { fail, clean, writeEnabled, publishable, githubContext, assertHead, isOldSide, findingClass } from './publish.js';
import { previewBinding, issuePreview, takePreview, previewMismatch } from './preview-ref.js';

const BODY_MAX = 4000; // per comment (GitHub allows 65536; keep comments short)
const SUGGESTION_MAX = 5000;
const BATCH_MAX = 20;

// Pure: new-side line numbers present in a unified diff (added "+" and unchanged context lines), per path.
// Only these lines can carry an inline comment on side RIGHT.
export function rightSideLines(diff) {
  const out = new Map();
  let path = null, line = 0, inHunk = false;
  for (const raw of String(diff || '').replace(/\r\n/g, '\n').split('\n')) {
    if (raw.startsWith('diff --git ')) { path = null; inHunk = false; continue; }
    if (!inHunk && raw.startsWith('+++ ')) {
      const p = raw.slice(4).replace(/\t.*$/, '');
      path = p === '/dev/null' ? null : p.replace(/^b\//, '');
      if (path && !out.has(path)) out.set(path, new Set());
      continue;
    }
    const h = raw.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (h) { line = Number(h[1]); inHunk = true; continue; }
    if (!inHunk || !path) continue;
    if (raw.startsWith('+') || raw.startsWith(' ')) { out.get(path).add(line); line++; }
    else if (raw.startsWith('-') || raw.startsWith('\\')) continue;
    else inHunk = false;
  }
  return out;
}

const kindLabel = f => findingClass(f).label;
const keyOf = f => f.fingerprint || f.id;

function suggestionText(raw) {
  if (raw == null || raw === '') return null;
  if (typeof raw !== 'string' || raw.length > SUGGESTION_MAX) fail(400, 'invalid_input', `A suggested replacement is text of at most ${SUGGESTION_MAX} characters.`);
  const t = raw.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  if (t.includes('```')) fail(400, 'invalid_input', 'A suggested replacement cannot contain ``` (it would break the suggestion block).');
  if (redactText(t).text !== t) fail(400, 'invalid_input', 'The suggested replacement contains what looks like a secret or credential, so it was not posted. Remove it and try again.');
  return t;
}

// Pure: the exact body of POST /repos/:o/:r/pulls/:n/reviews for the selected findings.
// comments: [{finding_id, suggestion?}] in the order to post. Throws PublishError on any invalid selection.
export function reviewCommentsPayload({ review: r, request: q, diff, comments, origin }) {
  if (!Array.isArray(comments) || !comments.length || comments.length > BATCH_MAX) fail(400, 'invalid_input', `Choose between 1 and ${BATCH_MAX} findings to post.`);
  const lines = rightSideLines(diff);
  const link = origin ? `${origin}/reviews/${r.id}` : `/reviews/${r.id}`;
  const seen = new Set();
  const out = comments.map(c => {
    const f = (r.findings || []).find(x => x.id === (c && c.finding_id));
    if (!f) fail(404, 'finding_not_found', `No finding ${String(c && c.finding_id).slice(0, 40)} in this review.`);
    if (seen.has(f.id)) fail(400, 'invalid_input', 'Each finding can be posted once per request.');
    seen.add(f.id);
    if (isOldSide(f)) fail(409, 'old_side_citation', `${clean(f.file, 200)}:${Number(f.line)} cites the old side of the diff (the base version), a line that is not in the reviewed head. Inline comments here go on new-side lines only, so it was not posted. Nothing was posted.`);
    if (!f.file || f.line == null) fail(409, 'line_not_in_diff', 'This finding is diff-wide (it cites no line), so it cannot be posted as an inline comment.');
    if (!(lines.get(f.file) && lines.get(f.file).has(Number(f.line)))) fail(409, 'line_not_in_diff', `${clean(f.file, 200)}:${Number(f.line)} is not a new-side line of the reviewed diff, so GitHub cannot place a comment there. Nothing was posted.`);
    const sug = suggestionText(c.suggestion);
    const body = [
      `**Quarterback Cadence** · ${kindLabel(f)}${f.criterion_id ? ' · ' + clean(f.criterion_id, 20) : ''}`,
      '',
      clean(f.text, 1000),
      ...(sug != null ? ['', 'Suggested by the reviewer:', '```suggestion', sug, '```'] : []),
      '',
      `_Posted by a reviewer from Quarterback Cadence (advisory). Review: ${link}_`,
    ].join('\n');
    return { finding: f, comment: { path: f.file, line: Number(f.line), side: 'RIGHT', body: body.length > BODY_MAX && sug == null ? body.slice(0, BODY_MAX - 1) + '…' : body }, suggestion: sug != null };
  });
  const title = clean(q && q.title, 200) || 'Request';
  const payload = {
    commit_id: r.head_sha, event: 'COMMENT',
    body: `Quarterback Cadence: ${out.length} comment${out.length === 1 ? '' : 's'} from the review of “${title}” (approved version v${r.version}) at ${String(r.head_sha).slice(0, 7)}. Advisory, posted by a reviewer. ${link}`,
    comments: out.map(o => o.comment),
  };
  // The selected findings travel with the payload for storing ids afterwards; non-enumerable, so never serialized.
  Object.defineProperty(payload, '_selected', { value: out, enumerable: false });
  return payload;
}

const publicPayload = p => (p ? { commit_id: p.commit_id, event: p.event, body: p.body, comments: p.comments } : null);

// POST /api/reviews/:id/github-comments/preview and POST /api/reviews/:id/github-comments.
export async function commentsRoute(dobj, { method, id, preview, body }, h) {
  if (!writeEnabled(dobj.env)) fail(403, 'github_write_disabled', 'Posting to GitHub is switched off in this environment.');
  if (h.guest) fail(401, 'not_signed_in', 'Sign in with GitHub to post review comments to GitHub.');
  if (method !== 'POST') fail(405, 'method_not_allowed', `${method} is not allowed here.`);
  const s = dobj.state;
  const { r, q, link, repo } = await publishable(dobj, id, h);
  const asked = body && Array.isArray(body.comments) ? body.comments : null;
  if (!asked) fail(400, 'invalid_input', 'Send {"comments": [{"finding_id": "...", "suggestion"?: "..."}]}.');
  const posted = (r.github_comments || []).filter(x => x.head_sha === r.head_sha);
  const byKey = new Map(posted.map(x => [x.fingerprint, x]));
  const skipped = [], fresh = [];
  for (const c of asked) {
    const f = (r.findings || []).find(x => x.id === (c && c.finding_id));
    if (!f) fail(404, 'finding_not_found', `No finding ${String(c && c.finding_id).slice(0, 40)} in this review.`);
    const prev = byKey.get(keyOf(f));
    if (prev) skipped.push({ finding_id: f.id, comment_id: prev.comment_id, html_url: prev.html_url, reason: 'already_posted' });
    else fresh.push(c);
  }
  if (fresh.length && !(s.diffs && typeof s.diffs[r.id] === 'string') && dobj.store) await dobj.store.loadDiff(s, r.id);
  const diff = s.diffs && s.diffs[r.id];
  const payload = fresh.length ? reviewCommentsPayload({ review: r, request: q, diff, comments: fresh, origin: dobj.origin }) : null;
  const binding = previewBinding({ kind: 'comments', workspace: s.workspace && s.workspace.id, actor: dobj.ghUser, repo, review_id: r.id, head_sha: r.head_sha, payload: { review: publicPayload(payload), skipped } });
  dobj.previewRefs ||= new Map();
  if (preview) {
    const pv = await issuePreview(dobj.previewRefs, dobj.now(), binding);
    return { status: 200, json: { review: publicPayload(payload), skipped, repo: repo.full_name, preview: pv }, persist: false };
  }

  if (body.confirm !== true) fail(400, 'confirmation_required', 'Posting writes to GitHub; send {"confirm": true, "comments": [...], "preview_ref": "..."} after reviewing the preview.');
  // Single use, taken before any GitHub call; the payload recomputed from this confirm's selection must equal the preview's.
  const taken = takePreview(dobj.previewRefs, dobj.now(), body.preview_ref, { kind: 'comments', review_id: r.id });
  if (!taken.ok) fail(409, taken.code, taken.message);
  const changed = await previewMismatch(taken.rec, binding);
  if (changed) fail(409, changed.code, changed.message);
  if (!payload) return { status: 200, json: { posted: [], skipped, duplicate: true }, persist: false };
  const key = `${r.id}:${r.head_sha}:comments`;
  dobj.publishing ||= new Set();
  if (dobj.publishing.has(key)) fail(409, 'conflict', 'Comments for this review are already being posted. Reload in a moment.');
  dobj.publishing.add(key);
  try {
    const { api, headers } = await githubContext(dobj, repo, h);
    await assertHead({ api, headers, repo, link, review: r });
    const number = Number(link.pr && link.pr.number);
    let res;
    try { res = await fetch(`${api}/pulls/${number}/reviews`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(publicPayload(payload)), signal: AbortSignal.timeout(15000) }); }
    catch { fail(502, 'github_unreachable', 'Could not reach api.github.com.'); }
    if (res.status === 403 || res.status === 404) fail(403, 'write_permission_missing', permissionMessage(repo.full_name));
    if (res.status < 200 || res.status >= 300) fail(502, 'github_error', `GitHub returned ${res.status} when creating the review.`);
    const j = await res.json().catch(() => null);
    if (!j || !Number.isSafeInteger(j.id)) fail(502, 'github_error', 'GitHub returned no review id.');
    // Comment ids (best effort: the review exists even if this read fails; ids stay null and the post is not repeated).
    let ghComments = [];
    try {
      const cr = await fetch(`${api}/pulls/${number}/reviews/${j.id}/comments`, { method: 'GET', headers, signal: AbortSignal.timeout(15000) });
      if (cr.ok) ghComments = (await cr.json().catch(() => [])) || [];
    } catch { /* keep nulls */ }
    const at = new Date(dobj.now()).toISOString(), by = (h.user && h.user.login) || null;
    const safeUrl = u => (typeof u === 'string' && u.startsWith('https://github.com/') ? u : null);
    const rows = payload._selected.map((o, i) => {
      const gc = Array.isArray(ghComments) ? ghComments.find(x => x && x.path === o.comment.path && Number(x.line) === o.comment.line && x.body === o.comment.body) || ghComments[i] : null;
      return {
        fingerprint: keyOf(o.finding), finding_id: o.finding.id, head_sha: r.head_sha, review_id: j.id,
        comment_id: gc && Number.isSafeInteger(gc.id) ? gc.id : null, html_url: safeUrl(gc && gc.html_url) || safeUrl(j.html_url),
        path: o.comment.path, line: o.comment.line, suggestion: o.suggestion, posted_at: at, by,
      };
    });
    r.github_comments = [...(r.github_comments || []), ...rows];
    s.events.unshift({ at, type: 'review.commented', ref: r.id, detail: `${rows.length} inline comment${rows.length === 1 ? '' : 's'} (review ${j.id}, event COMMENT) on ${repo.full_name} @ ${String(r.head_sha).slice(0, 7)}` });
    if (s.events.length > 200) s.events.length = 200;
    return { status: 201, json: { posted: rows, skipped, review_id: j.id, duplicate: false }, persist: true };
  } finally { dobj.publishing.delete(key); }
}

const permissionMessage = full => `The Quarterback Cadence GitHub App cannot comment on pull requests in ${full}. To post review comments, the account owner grants the optional "Pull requests: read and write" permission to the App on GitHub. Reading and reviewing keep working without it.`;
