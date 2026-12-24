# Quarterback Cadence — API and data contract (schema v1)

Owner of this file: integration (junior). Backend (`cadence/worker/`) and frontend
(`cadence/public/`) both build against it. Change it only by agreement.

## Product rules (from KAN-131 / 134 / 136)
- Name everywhere: **Quarterback Cadence**. Staging shows a visible "Staging" badge.
- Primary path: **New request** = write down what the change must do *before* any code exists (save the original request),
  edit criteria + exclusions, **approve a version**, later **link a PR** to that approved version.
- Secondary path: **Import a PR** for existing work. Such requests have `mode: "retrospective"` and are
  always labelled "Retrospective — written after the change". A PR description is never used as
  the request; it is shown separately, labelled "PR description (author's, not pre-change intent)".
- Versions are immutable. Editing creates version n+1 (unapproved). Approving pins it. Reviews
  bound to an older version or older head SHA become `stale` (coverage invalidated), never deleted.
- Evidence kinds are kept distinct in data and UI: `automated` (independently bound executable
  evidence only, e.g. QB run via qb-review-evidence/1), `ai` (advisory; disabled until paid
  inference is approved), `rule` (deterministic diff heuristics from the Review Desk), `human`
  (a person's decision + note), `missing`.
- Fixture data carries `fixture: true` and is labelled "Fixture" in the UI. Fixture seeding is
  refused when `FIXTURES != "on"` (production will set it off).
- No execution of PR code. GitHub access is public, unauthenticated REST only until KAN-132.
- No secrets, no personal emails in fixtures.

## Identity (until GitHub sign-in, KAN-135)
`GET /api/session` sets cookie `cad_ws` (HttpOnly, Secure, SameSite=Lax, 1 year) holding a random
128-bit workspace id if absent. Each workspace is one Durable Object (`WORKSPACE.idFromName(id)`),
so two browsers never see each other's data. User shown as `{ id: "guest", name: "Guest (staging)" }`.

## Data (schema_version 1) — stored inside the workspace DO
```
Workspace  { schema_version:1, id, name, created_at }
Repo       { id, full_name:"owner/name", source:"github-public"|"fixture", fixture, added_at, html_url, default_branch }
Request    { id, title, repo_id|null, mode:"pre-coding"|"retrospective", fixture,
             created_at, created_by, versions:[Version], approved_version:int|null,
             links:[Link], archived:false }
Version    { n, description, criteria:[{id:"C1",text}], exclusions:[string],
             author, created_at, digest:"sha256:<hex of canonical JSON {description,criteria,exclusions}>",
             approved_at|null, approved_by|null }
Link       { id, version:int, pr:{ owner, repo, number, url, title, head_sha, base_sha, state,
             additions, deletions, changed_files, author_login }, linked_at, linked_by,
             source:"github-public"|"fixture", fixture }
Review     { id, request_id, link_id, version, head_sha, created_at, status:"open"|"done",
             stale:bool, stale_reason|null,
             items:[{ criterion_id, automated:{status:"passed"|"failed"|"not-verified"|"unknown"|"none", source, evidence}|null,
                      ai:{status, finding, line_ref}|null,
                      human:{state:"open"|"supported"|"gap"|"not-applicable", note, by, at} }],
             flags:[{kind, file, line?, text}],   // rule evidence, from Review Desk heuristics
             findings:[{ id, kind:"ai"|"rule"|"fixture", criterion_id|null, file, line, text, fixture, label? }],
             // kind "rule": a flag tied to a criterion by keywords in its text, label "Rule (heuristic) — matched by keywords"
             // (disabled/focused or missing tests -> test/tests/skip/skipped; sensitive path or CI config -> CI/workflow/pipeline;
             // outside allowed paths -> scope/files/only). Unmatched flags stay diff-wide only; every flag stays in `flags`.
             qb_evidence:null|{ ...qb-review-evidence/1 summary } }
Event      { at, type, ref, detail }   // activity feed, newest first, cap 200
```
IDs: `req_`, `rev_`, `lnk_`, `repo_` + 12 base32 chars.

## Endpoints (JSON; errors `{error:{code,message}}` with 4xx/5xx)
| Method | Path | Body | Returns |
|---|---|---|---|
| GET | /api/health | – | `{ok:true, service:"quarterback-cadence", env, revision, schema_version:1}` |
| GET | /api/session | – | `{workspace, user, fixtures_enabled}` |
| GET | /api/overview | – | `{counts:{requests,awaiting_approval,approved_unlinked,reviews_open,stale}, recent:[Event]}` |
| GET | /api/repos | – | `{repos:[Repo]}` |
| POST | /api/repos | `{full_name}` | `{repo}` (validates public repo via api.github.com; 404 → error `repo_not_found`) |
| DELETE | /api/repos/:id | – | `{ok:true}` |
| GET | /api/requests | – | `{requests:[Request summary + latest version + status]}` |
| POST | /api/requests | `{title, repo_id?, description, criteria:[string], exclusions:[string]}` | `{request}` (mode pre-coding, version 1 unapproved) |
| GET | /api/requests/:id | – | `{request, reviews:[Review summary]}` |
| POST | /api/requests/:id/versions | `{description, criteria:[string|{id,text}], exclusions}` | `{request}` (new version; marks reviews on older versions stale) |
| POST | /api/requests/:id/approve | `{version}` | `{request}` (409 if not latest) |
| POST | /api/requests/:id/links | `{pr_url}` | `{request, link}` (409 `not_approved` if no approved version) |
| POST | /api/imports | `{pr_url, title?}` | `{request, link}` (mode retrospective, version 1 empty criteria; PR body returned as `pr_description`, never stored as the request) |
| POST | /api/reviews | `{request_id, link_id}` | `{review}` (runs rule flags on the diff; AI marked disabled) |
| GET | /api/reviews | – | `{reviews:[summary]}` |
| GET | /api/reviews/:id | – | `{review, request, link}` |
| GET | /api/reviews/:id/diff | – | `text/plain` unified diff (proxied from GitHub or fixture) |
| PUT | /api/reviews/:id/items/:criterion_id | `{state, note}` | `{review}` (supported/gap require note ≥ 3 chars) |
| POST | /api/reviews/:id/evidence | qb-review-evidence/1 JSON | `{review}` (binding must match link head/base or items stay unknown) |
| GET | /api/reviews/:id/export | – | `text/plain` export with request version digest + diff sha256 |
| POST | /api/fixtures/seed | – | `{ok}` (403 `fixtures_disabled` when FIXTURES != on) |
| POST | /api/workspace/reset | – | `{ok}` (clears this workspace only) |

PR URL formats accepted: `https://github.com/<owner>/<repo>/pull/<n>` and `fixture:invoice-js#1`.

## Fixture scenario (labelled)
Request "Add shipping without changing tax rounding" on fixture repo `fixture/invoice-js`:
- C1 Orders over $50 ship free; otherwise shipping is $5.99.
- C2 Tax is computed on the item subtotal only and rounded half-up to the cent (unchanged behaviour).
- C3 Existing tests keep running; none are skipped.
- Exclusion: no change to currency formatting.
Fixture PR `fixture:invoice-js#1` = the invoice-js diff (Math.round → Math.floor, adds shipping, adds test.skip).
Fixture finding (kind "fixture", labelled "Fixture — shows the AI finding format; no model was called"):
C2 at-risk, cites the `Math.floor` line. Attached only to the review of the seeded fixture request (fixture:true, pre-coding),
never to a user's own request or a retrospective import that links the fixture PR. The UI shows it under
"Example of the finding format (fixture — no model was called)", after "AI review not enabled on staging".

## Static responses
`public/_headers` gives every non-API response Content-Security-Policy (the page's meta CSP plus `frame-ancestors 'none'`),
X-Frame-Options DENY, X-Content-Type-Options nosniff and Referrer-Policy no-referrer. `/api/*` responses set their own headers in the Worker.

## AI review (KAN-139) and usage limits (KAN-142) — additive
Paid inference is **not approved**. The engine is **off** unless ALL hold: `ANTHROPIC_API_KEY` is set (secret),
`AI_APPROVED === "yes"` (set by the owner), and `AI_CAP_USER_DAILY_USD`, `AI_CAP_USER_DAILY_REVIEWS`,
`AI_CAP_GLOBAL_DAILY_USD`, `AI_CAP_GLOBAL_MONTHLY_USD` are positive numbers; the Worker also needs the `USAGE`
Durable Object binding. Until then no provider object exists and no model is called. Placeholder caps shown in the UI,
labelled **"proposed — awaiting owner approval"**: user $1/day and 5 reviews/day; global $10/day and $25/month; block at cap;
free allowance placeholder 5 reviews/month. Optional: `AI_MAX_INPUT_TOKENS` (default 60000), `AI_MAX_OUTPUT_TOKENS` (8000), `AI_TIMEOUT_MS` (90000).

Model `claude-sonnet-5-5` via `POST https://api.anthropic.com/v1/messages` (plain fetch, `anthropic-version: 2026-10-21`,
structured JSON output). Pricing $2 / MTok input, $10 / MTok output from https://platform.claude.com/docs/en/about-claude/pricing (read 2026-12-23).

| Method | Path | Returns |
|---|---|---|
| GET | /api/ai | `{ai:{enabled, reasons:[{code,message,env?}], model, advisory:true, pricing, caps, caps_status:"proposed"\|"configured", caps_label, proposed_caps, free_allowance, limits, usage:{user:{today_usd,today_reviews,month_usd}, global:{today_usd,month_usd,pending_usd}\|null}}}` |
| POST | /api/reviews/:id/ai | `{review}`; 403 `ai_disabled` (+`reasons`), 402 `cap_reached` (+`cap`: user_daily_usd\|user_daily_reviews\|global_daily_usd\|global_monthly_usd, `limit`), 409 `review_stale`\|`ai_running`\|`no_diff`, 413 `prompt_too_large`, 503 `ledger_unavailable`, 502 `ai_failed` (+`reason`, `retryable:true`, and `review`; the failure is stored and the review stays usable) |
| DELETE | /api/reviews/:id | `{ok:true}`: removes the review, its stored diff and all AI output |

Prompt: built only from the **approved request version** (description, criteria, exclusions) and the PR diff. The PR title and
description are never sent. The diff is redacted (secret patterns from the Review Desk bridge, PEM blocks, quoted
password/secret/token/api_key values; line count unchanged), lockfiles, binaries and minified files are dropped, and the rest is
cut to the input budget; `review.ai.truncation = {truncated, dropped:[{file, reason:"lockfile"|"binary"|"generated"|"no-text-hunks"|"budget"|"partial"}], notice, budget_tokens, redactions}`.
Prior AI findings (at-risk + unrequested) of the most recent earlier head of the same request are passed for re-assessment.

Validation: per criterion `status` ∈ at-risk | no-evidence-of-violation | cannot-tell, `finding`, `confidence` ∈ low|medium|high,
`citations:[{file, line (new side), quote, verified:true}]`. A citation survives only if that file/line is in the diff that was
sent and the quote matches the line; otherwise it is dropped. An uncited at-risk becomes cannot-tell (`downgraded_from:"at-risk"`).
Unknown statuses become cannot-tell; missing criteria get cannot-tell. AI never sets `automated`, never sets a human decision and never completes a review.

Stored (additive fields): `item.ai = {status, finding, confidence, citations, dropped_citations, uncited, downgraded_from, line_ref, advisory:true, run_id, at}`;
findings `{kind:"ai", criterion_id, status, confidence, file, line, citations, uncited, text, label:"AI (advisory) — never a pass", run_id}` and
`{kind:"ai", subkind:"unrequested", criterion_id:null, ...}`; `review.ai = {status:"running"|"done"|"ai_failed", run_id, model, prompt_version, at, attempts, advisory, usage:{input_tokens, output_tokens, cost_usd, estimated}, truncation, unrequested, reassessment:[{prior_finding_id, prior_review_id, prior_head_sha, criterion_id, outcome:"resolved"|"still-present"|"cannot-tell"|"not-assessed", note}], prior_review_id}` (failed: `reason, message, retryable`); `review.ai_status` mirrors `review.ai.status`.

Failure recovery: at most 2 calls per run. Malformed JSON → one retry; 429/5xx/network → one backoff (retry-after, max 10 s) then retry;
refusal, 4xx and timeouts are not retried. Then `ai_failed` with a Retry button.

Usage ledgers (numbers only, never content): before a run the maximum possible cost (2 calls × (input estimate at ~2.5 chars/token × input
price + max_tokens × output price)) is **reserved** in the workspace ledger (`state.usage.runs`, user caps, checked synchronously) and in the global
ledger DO `USAGE.idFromName("usage-global")` (`/reserve`, `/commit`, `/release`, `/status`; serialized, so parallel reviews cannot overshoot).
After the run the actual cost from `usage` is **committed**; with no billed tokens the reservation is **released**. A timed-out call is charged at
the per-call maximum (`estimated:true`). An unsettled global reservation expires after 15 minutes as spent. The usage ledger survives
"Delete this review" and workspace reset (so caps cannot be reset away).

Privacy: console output from AI code is `cadence ai <done|failed|refused> <review id> <run id> [reason]` only. Prompts, diffs, model text and keys are never logged;
the generic error handlers log the error name only.
