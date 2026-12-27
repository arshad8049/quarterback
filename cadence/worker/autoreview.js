// KAN-152: automatic re-review when new commits arrive.
//
// A GitHub `pull_request` webhook (synchronize / opened / reopened) on a PR that is linked to an approved
// request queues ONE durable job of kind "rereview" in the workspace (state.jobs, stored as job:<id> records,
// storage format 2). The workspace Durable Object runs due jobs from its alarm, never on page load. A job runs
// the same re-review as the "Re-review" button (worker/domain.js rereview(): new link + new review on the new
// head, older reviews superseded, earlier decisions shown as hints, every criterion Open again). It runs rules
// and deterministic checks only: it never calls an AI model, so it never spends money; AI review stays a
// manual action on the new review.
//
// Pure state functions only (no I/O, no imports from domain.js); the runner lives in worker/github.js.

export const AUTO_KIND = 'rereview';
export const AUTO_ACTOR = 'cadence (automatic)';
export const AUTO_HOURLY_CAP = 10; // automatic re-reviews queued per workspace per rolling hour
export const AUTO_BACKOFF_MS = [60_000, 300_000]; // retry delays after the 1st and 2nd failed attempt
export const AUTO_MAX_ATTEMPTS = AUTO_BACKOFF_MS.length + 1;
export const AUTO_KEEP_FINISHED = 100; // finished rereview jobs kept for the request page; older ones are pruned
const HOUR = 3_600_000;
export const AUTO_ACTIONS = new Set(['synchronize', 'opened', 'reopened']);
export const CAP_REASON = `Automatic re-review limit reached (${AUTO_HOURLY_CAP} an hour). Press Re-review to review the new head.`;

const prKeyOf = pr => `${pr.owner}/${pr.repo}#${pr.number}`.toLowerCase();
const short = sha => String(sha || '').slice(0, 7);

// GitHub errors worth retrying: unreachable, 5xx, rate limits. Everything else fails the job at once.
export const RETRYABLE = new Set(['github_unreachable', 'github_error', 'github_rate_limited', 'head_moved']);

function addEvent(state, deps, type, ref, detail) {
  state.events ||= [];
  state.events.unshift({ at: deps.now(), type, ref, detail: String(detail ?? '').slice(0, 300) });
  if (state.events.length > 200) state.events.length = 200;
}

// Queues automatic re-reviews for one webhook PR entry ({key, repo_id, head_sha, base_sha}).
// Returns the jobs it created (queued or skipped). Guest workspaces (no GitHub user) never get jobs.
export function enqueueAutoRereview(state, deps, entry, action) {
  if (!AUTO_ACTIONS.has(action) || !state.github || !state.github.user) return [];
  state.jobs ||= [];
  const nowIso = deps.now();
  const nowMs = Date.parse(nowIso);
  const made = [];
  for (const q of state.requests || []) {
    if (q.approved_version == null) continue;
    const mine = (q.links || []).filter(l => l.pr && prKeyOf(l.pr) === entry.key);
    const cur = mine[mine.length - 1]; // newest link of this PR in this request
    if (!cur || cur.version !== q.approved_version || cur.pr.head_sha === entry.head_sha) continue;
    const digest = q.versions[cur.version - 1]?.digest || '';
    // 11324: a transition is (linked head -> new head). A completed trigger for B that was resolved against C leaves
    // the link on C, so a later real return to B is the new transition C -> B and is not suppressed by the old B job.
    const key = `${entry.key}|${entry.base_sha}|${cur.pr.head_sha}>${entry.head_sha}|${digest}`;
    // 11283: dedupe against the current transition only — the newest non-cancelled job for this request and PR.
    // A duplicate delivery of that transition is a no-op; a return to an earlier head after another job (A → B → C → B)
    // queues again. A stale redelivery is harmless: the runner reviews whatever head GitHub reports (see runAutoJobs).
    const latestJob = state.jobs.filter(j => j.kind === AUTO_KIND && j.request_id === q.id && j.pr_key === entry.key && j.status !== 'cancelled')
      .reduce((m, j) => (!m || String(j.created_at) >= String(m.created_at) ? j : m), null);
    if (latestJob && latestJob.key === key) continue;
    // A newer push supersedes a queued job for an older head of the same PR and request.
    for (const j of state.jobs) {
      if (j.kind === AUTO_KIND && j.status === 'queued' && j.request_id === q.id && j.pr_key === entry.key) {
        j.status = 'cancelled'; j.cancelled_reason = `Superseded by a newer push (head ${short(entry.head_sha)}).`; j.finished_at = nowIso;
      }
    }
    // 11283/11324: the rolling cap counts admissions only (skips never extend it), from state.auto_admissions: the
    // admission times (ms) of the last hour, kept apart from the job display history so pruning finished jobs never
    // frees the cap. Superseded and cancelled admissions still count. Numbers only; at most AUTO_HOURLY_CAP entries.
    const admissions = recentAdmissions(state, nowMs);
    const recent = admissions.length;
    const job = {
      id: 'job_' + deps.randomId(), kind: AUTO_KIND, key, request_id: q.id, link_id: cur.id, repo_id: entry.repo_id ?? null,
      pr_key: entry.key, head_sha: entry.head_sha, base_sha: entry.base_sha, version: cur.version, trigger: action,
      status: 'queued', attempts: 0, created_at: nowIso, run_after: nowIso, finished_at: null,
      review_id: null, error: null, cancelled_reason: null,
    };
    if (recent >= AUTO_HOURLY_CAP) {
      job.status = 'skipped'; job.finished_at = nowIso; job.error = { code: 'auto_rereview_capped', message: CAP_REASON };
      addEvent(state, deps, 'review.auto_skipped', q.id, `${entry.key} @ ${short(entry.head_sha)}: hourly automatic re-review limit reached`);
    } else {
      admissions.push(nowMs);
      addEvent(state, deps, 'review.auto_queued', q.id, `${entry.key} @ ${short(entry.head_sha)}: automatic re-review queued`);
    }
    state.jobs.push(job);
    made.push(job);
  }
  pruneAutoJobs(state);
  return made;
}

// The last hour of admission times (ms), pruned in place on state.auto_admissions.
function recentAdmissions(state, nowMs) {
  const kept = (Array.isArray(state.auto_admissions) ? state.auto_admissions : []).filter(t => Number.isFinite(t) && t > nowMs - HOUR && t <= nowMs + HOUR);
  state.auto_admissions = kept;
  return kept;
}

// KAN-152 11324 reset coverage: job records carry PR keys, SHAs and errors, so a workspace reset drops them all,
// with any pending work (queued automatic re-reviews and inbox refreshes). state.auto_admissions (numbers only)
// is kept, so the hourly cap cannot be reset away.
export function resetAutoWork(state) {
  state.jobs = [];
}

export const dueAutoJobs = (state, nowMs) => (state.jobs || []).filter(j => j.kind === AUTO_KIND && j.status === 'queued' && Date.parse(j.run_after) <= nowMs);

// Earliest run_after (ms) of a queued automatic re-review, or null.
export function nextAutoAt(state) {
  let at = null;
  for (const j of state.jobs || []) {
    if (j.kind !== AUTO_KIND || j.status !== 'queued') continue;
    const t = Date.parse(j.run_after);
    if (Number.isFinite(t) && (at === null || t < at)) at = t;
  }
  return at;
}

// Records the outcome of one attempt. `result` is {review} (a new review was created), {unchanged:true}
// (the head is already reviewed) or {error:{status, code, message}}.
export function settleAutoJob(state, deps, job, result, nowMs) {
  const nowIso = new Date(nowMs).toISOString();
  job.attempts = (job.attempts || 0) + 1;
  // 11283: evidence is bound to the head actually reviewed (GitHub's current head at run time), which can be newer
  // than the head that queued the job; the queued head is kept separately as the trigger.
  if (result.review) {
    const reviewed = result.head_sha || result.review.head_sha || job.head_sha;
    job.status = 'done'; job.finished_at = nowIso; job.review_id = result.review.id; job.error = null; job.reviewed_head_sha = reviewed;
    result.review.auto = { at: nowIso, head_sha: reviewed, trigger_head_sha: job.head_sha, job_id: job.id, trigger: job.trigger };
    const via = reviewed === job.head_sha ? '' : ` (queued for ${short(job.head_sha)})`;
    addEvent(state, deps, 'review.auto_rereview', result.review.id, `${job.pr_key} re-reviewed automatically at ${short(reviewed)}${via}`);
    return job;
  }
  if (result.unchanged) {
    job.status = 'done'; job.finished_at = nowIso; job.review_id = result.review_id || null; job.error = null; job.note = 'already_current';
    job.reviewed_head_sha = result.head_sha || null;
    return job;
  }
  const e = result.error || { code: 'internal', message: 'Unexpected error.' };
  const retry = RETRYABLE.has(e.code) && job.attempts < AUTO_MAX_ATTEMPTS;
  job.error = { code: String(e.code || 'error').slice(0, 60), message: String(e.message || '').slice(0, 300) };
  if (retry) {
    job.run_after = new Date(nowMs + AUTO_BACKOFF_MS[job.attempts - 1]).toISOString();
    return job;
  }
  job.status = 'failed'; job.finished_at = nowIso;
  addEvent(state, deps, 'review.auto_failed', job.request_id, `${job.pr_key} @ ${short(job.head_sha)}: automatic re-review failed (${job.error.code})`);
  return job;
}

export function cancelAutoJob(state, deps, job, reason) {
  job.status = 'cancelled'; job.cancelled_reason = reason; job.finished_at = deps.now();
}

// Keeps queued jobs and the newest finished automatic re-reviews; drops older finished ones.
export function pruneAutoJobs(state) {
  const fin = (state.jobs || []).filter(j => j.kind === AUTO_KIND && j.status !== 'queued' && j.status !== 'running');
  if (fin.length <= AUTO_KEEP_FINISHED) return;
  fin.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  const drop = new Set(fin.slice(AUTO_KEEP_FINISHED));
  state.jobs = state.jobs.filter(j => !drop.has(j));
}

// What the request page shows per PR: the latest automatic re-review job for each PR of this request.
// {pr_key, status: queued|done|failed|skipped, head_sha, at, review_id, reason}
export function autoStatusFor(state, requestId) {
  const out = {};
  for (const j of state.jobs || []) {
    if (j.kind !== AUTO_KIND || j.request_id !== requestId || j.status === 'cancelled') continue;
    const prev = out[j.pr_key];
    if (prev && String(prev._created) > String(j.created_at)) continue;
    out[j.pr_key] = {
      _created: j.created_at, pr_key: j.pr_key, status: j.status, head_sha: j.reviewed_head_sha || j.head_sha, trigger_head_sha: j.head_sha,
      at: j.finished_at || j.created_at, review_id: j.review_id || null,
      reason: j.status === 'failed' || j.status === 'skipped' ? (j.error && j.error.message) || 'Automatic re-review did not run.' : null,
      attempts: j.attempts || 0,
    };
  }
  return Object.values(out).map(({ _created, ...x }) => x);
}
