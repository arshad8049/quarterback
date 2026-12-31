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
- No execution of PR code. Public repositories only, always. GitHub credentials (KAN-143): in a signed-in workspace every
  GitHub REST call is authenticated, never unauthenticated: an installation token when the repo is in an active connected
  installation (a connected `github-app` repo, or a public repo of one of the user's non-suspended installations in the
  membership cache), otherwise the user's own OAuth user-to-server token from `gh_auth` (refreshed when expired; the
  user's 5,000/h quota). No stored token → 401 `github_reauth_required` with no GitHub call. Unauthenticated REST is left
  only for guest workspaces, which ruling E already keeps off real GitHub. A PR whose base repository GitHub reports as
  private (now visible through a user token) is refused with 422 `private_repo_unsupported`. Signed-in rate limits answer
  503 `github_rate_limited` naming "your GitHub account", never the unauthenticated server limit.
  Real GitHub data is read **only for signed-in users** (senior ruling E); guest workspaces are demos on fixture data.
- No secrets, no personal emails in fixtures.

## Identity — guest mode (always available): demo workspaces (senior ruling E, KAN-131 comment 11175)
Ruling E: "Require GitHub sign-in before saving customer data on the server. Verify account and repo access on each protected
operation. Keep anonymous demos isolated, disposable and synthetic. No automatic adoption of anonymous records." Existing staging
may continue with synthetic examples only.

`GET /api/session` sets cookie `cad_ws` (HttpOnly, Secure, SameSite=Lax, 1 year) holding a random
128-bit workspace id if absent. Each workspace is one Durable Object (`WORKSPACE.idFromName(id)`),
so two browsers never see each other's data. User shown as `{ id: "guest", name: "Guest (staging)" }`.
- **Synthetic.** Guests may create, edit and approve requests (the free text they type is stored in the demo workspace), seed and
  push fixtures, and review fixture PRs (`fixture:*`). Every real-GitHub path answers **401 `sign_in_required`**, message
  "Sign in with GitHub to review real repositories. Guest demos use sample data only.", before any GitHub request is made:
  `POST /api/repos` (any manual repo), `POST /api/imports` and `POST /api/requests/:id/links` with a github.com URL,
  `POST /api/reviews` and `POST …/links/:link_id/rereview` on a non-fixture link, `POST /api/inbox/refresh` with a real
  `repo_id`. A refresh without `repo_id` refreshes the fixture repo only; real repos get a result `{status:"error",
  error:{code:"sign_in_required", message}}` and their queued refresh jobs are cancelled (also when `GET /api/inbox` runs due
  jobs). AI review stays 403 `sign_in_required` (below). Guard: `worker/guest.js guestGate`, applied in `worker/github.js`.
- **Labelled.** Session `workspace` adds `demo:true`, `label:"Demo workspace — sample data, deleted after 24 hours of inactivity"`,
  `retention_hours:24`. The UI shows a "Demo workspace" pill in the top bar; Import and Repositories show the sign-in
  requirement ("Sign in with GitHub", disabled "coming soon" while sign-in is off) instead of a URL / repo form, and Import offers
  the sample PR ("Import sample as retrospective"). The empty Overview offers "Load sample demo".
- **Disposable.** Each guest write stores `guest_expires_at` (= now + 24 h) and sets the DO alarm to it; a visit to an older guest
  workspace with stored data and no alarm schedules one. The alarm reschedules if a write moved the time, otherwise
  `storage.deleteAll()`. Signed-in (`gh:<id>`) workspaces never get the key or an alarm, and an alarm finding a GitHub user or
  `gh_auth` deletes nothing.
- **No automatic adoption.** Signing in switches to the `gh:<id>` Durable Object; no code path reads, copies, merges or migrates
  the guest workspace, which stays untouched (and still expires) and reappears after sign-out.

## Staging access — invited testers only (KAN-132 senior 11176)
"Restrict staging access before real data, authentication secrets or live integrations. A fixture label does not prevent
people from entering real requests."
- Var `ALLOWED_GITHUB_LOGINS`: comma-separated GitHub logins, trimmed, case-insensitive. Set (non-empty) → only those logins
  may sign in. Unset/empty → `CADENCE_ENV = "staging"` **and** `"production"` fail closed: nobody signs in (KAN-132, KAN-131
  11534: production is a private beta and public signup is not authorized). Any other environment (local, dev, test) stays
  open. Staging ships `ALLOWED_GITHUB_LOGINS = "arshad8049"` (wrangler.toml); production's list is the owner-managed secret
  (never committed). Opening production signup later needs an explicit code change and its own go, not an empty secret.
- OAuth callback: after `GET /user`, a login not on the list → 302 `/?auth_error=not_allowed` ("This staging environment is
  restricted to invited testers."): no `cad_session`, no `gh_auth`, no `gh:<id>` workspace, no installation lookup or index
  registration (the short-lived OAuth token is used for `GET /user` only and then dropped).
- Staging with an empty list: `/auth/github/login` and `/auth/github/install` 302 straight to `/?auth_error=not_allowed` (no
  GitHub call); `/api/session` reports `auth.github:"restricted"`, `login_url:null`.
- Every request carrying `cad_session` re-checks the session's login against the current list; a login no longer listed is
  treated as guest and the cookie is cleared. Guests stay demo-only (ruling E): GitHub endpoints → 401 `not_signed_in` /
  `sign_in_required`, AI → 403 `sign_in_required`, zero GitHub or model calls.
- `/api/session` adds `access:"restricted"|"open"` and `access_label` ("Restricted staging — invited testers only" or null).
- KAN-146 C2: the wording is env-aware (`accessCopy(env)` in `worker/auth.js`). `CADENCE_ENV = "production"`: label "Private beta —
  invited accounts only" and not_allowed text "Quarterback Cadence is in a private beta. Only invited GitHub accounts can sign in right
  now." (pill short form "Private beta"); every other env keeps the staging text above. `/api/session` also adds `access_message`
  (this environment's not_allowed text, present even while access is open), which the UI uses for the `?auth_error=not_allowed` toast.
  The UI shows that notice in the top bar for guests (short "Restricted staging" below 1600 px, lock icon only at <= 520 px;
  full text in its tooltip and accessible name), under the sidebar sign-in button and on the sign-in tooltips.
- Recommended extra layer (owner-managed, outside this code): Cloudflare Access in front of the staging hostname.

## Identity — GitHub sign-in (KAN-135), switched off by default
On only when **all six** are set (Worker secrets): `GITHUB_APP_ID`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`,
`GITHUB_PRIVATE_KEY` (PKCS#8 PEM, `BEGIN PRIVATE KEY`), `GITHUB_WEBHOOK_SECRET`, `SESSION_SECRET` (>= 32 chars).
A PKCS#1 key or a short session secret reports `auth.github: "misconfigured"` and stays off. Optional var `GITHUB_APP_SLUG`
enables the "Install the GitHub App" button (and is the only source of the install link: without it there is no install link anywhere in the UI, KAN-146). When off: `/auth/*` and `/api/github/*` answer 404 `auth_disabled`
(the webhook answers 404), a `cad_session` cookie is ignored, and everything behaves exactly as guest mode.
- `GET /auth/github/login?next=/path` → 302 to `github.com/login/oauth/authorize` with `state` (HMAC-SHA256-signed,
  purpose-tagged, 10-minute expiry) and PKCE S256; sets one-time cookie `cad_oauth` (HttpOnly, Secure, SameSite=Lax,
  Path=/auth/github, 10 min) binding the state to this browser. `GET /auth/github/install` does the same towards
  `github.com/apps/<slug>/installations/new`.
- `GET /auth/github/callback` → verifies state signature, expiry and the `cad_oauth` nonce; exchanges the code at
  `github.com/login/oauth/access_token` (with the PKCE verifier), reads `GET /user`, hands the tokens to the user's
  Durable Object, sets `cad_session` and 302s to `next` (or `/repositories?installed=1` after an install). Failures 302 to
  `/?auth_error=<bad_state|access_denied|sign_in_failed|github_unreachable|github_error|not_allowed>`. An install callback without
  our state restarts sign-in (`/auth/github/login?next=%2Frepositories`) instead of being trusted.
- `cad_session` = `b64url(JSON{uid, login, name, iat, exp, p:"s"}).b64url(HMAC-SHA256)`; HttpOnly, Secure, SameSite=Lax,
  Path=/, 12 h. Tampered / expired / wrong-purpose cookies are treated as guest and cleared. `POST /auth/logout` (same
  origin) clears it; the guest workspace in `cad_ws` is untouched and reappears.
- Signed-in workspace = Durable Object `idFromName("gh:<github user id>")`, public id `ws_` + first 16 hex of
  sha256(`gh:<id>`). The guest workspace stays separate (no auto-merge).
- GitHub user tokens (and refresh tokens) live only in that DO's storage key `gh_auth`, never in `state`, never in a
  response or cookie. Expiring tokens are refreshed (`grant_type=refresh_token`) 60 s before expiry; a failed refresh
  drops them and answers 401 `github_reauth_required`. Installation tokens (App JWT RS256, iat-60, exp now+540) are kept
  in memory only.
- Membership: every protected operation on a GitHub-connected repo (link, import, review, re-review, inbox refresh, and on its
  reviews: diff, export, export.json, decisions, QB evidence, AI run) re-checks that the account still has the repo in one of
  its installations (`GET /user/installations` + `/repositories`, cached ≤ 5 minutes). Reading the stored review and deleting it
  stay possible. Lost access → 403 `repo_access_revoked` and the repo is marked `removed`/`revoked`/`suspended`;
  a repo that became private → 422 `private_repo_unsupported`.

## Data (schema_version 1) — stored inside the workspace DO (as bounded records: see "Storage")
```
Workspace  { schema_version:1, id, name, created_at }
Repo       { id, full_name:"owner/name", source:"github-public"|"github-app"|"fixture", fixture, added_at, html_url, default_branch,
             // github-app only (KAN-135, additive): installation_id, github_repo_id,
             status:"active"|"removed"|"revoked"|"suspended", status_reason|null, status_at|null }
Request    { id, title, repo_id|null, mode:"pre-coding"|"retrospective", fixture,
             created_at, created_by, versions:[Version], approved_version:int|null,
             links:[Link], archived:false }
Version    { n, description, criteria:[{id:"C1",text}], exclusions:[string], allowed_paths:[glob],   // allowed_paths optional (ruling 11175)
             author, created_at, digest:"sha256:<hex of canonical JSON {description,criteria,exclusions[,allowed_paths when non-empty]}>",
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
// KAN-135/138 additions (additive, schema stays 1; absent in older workspaces = empty):
state.github { user:{id,login,name}|null, installations:[{id, account_login, account_type, suspended, repo_count, fetched_at}],
               inbox:{ [key]: InboxEntry }, refreshed_at:{ [repo_id]: iso }, deliveries:[X-GitHub-Delivery, cap 500], registered:[installation ids] }
InboxEntry { key:"owner/repo#n" (lower-case), repo_id, full_name, number, url, title, state:"open"|"closed"|"merged", draft,
             head_sha, base_sha, author_login, updated_at, seen_at, source:"webhook"|"refresh"|"fixture", fixture }
state.jobs [{ id:"job_…", kind:"inbox-refresh"|<future kinds>, repo_id, status:"queued"|"running"|"done"|"cancelled",
              created_at, run_after, cancelled_reason|null, finished_at? }]   // queued work; cancelled when repo access ends
state.jobs (kind "rereview", KAN-152) add { key:"owner/repo#n|<base>|<head>|<version digest>", request_id, link_id, pr_key,
              head_sha, base_sha, version, trigger:"synchronize"|"opened"|"reopened", status also "failed"|"skipped",
              attempts, review_id|null, reviewed_head_sha|null, error:{code, message}|null }   // automatic re-review; see "Automatic re-review"
              // head_sha is the head that queued the job (the trigger); reviewed_head_sha is the head actually reviewed
Review.auto { at, head_sha, trigger_head_sha, job_id, trigger } | null   // set on a review created by an automatic re-review;
                                                                      // head_sha = reviewed head, trigger_head_sha = queued head
```
Index Durable Object `idFromName("index")` (same class, header-selected): `inst:<installation id>` → [workspace names],
`ws:<gh:id>` → [installation ids], `deliveries` → last 5000 delivery ids. Filled when a signed-in user's installations are listed.
IDs: `req_`, `rev_`, `lnk_`, `repo_` + 12 base32 chars.

## Endpoints (JSON; errors `{error:{code,message}}` with 4xx/5xx)
| Method | Path | Body | Returns |
|---|---|---|---|
| GET | /api/health | – | `{ok:true, service:"quarterback-cadence", env, revision, schema_version:1, storage_schema_version:2}` (record shapes are schema 1; storage layout is format 2, see Storage) |
| GET | /api/session | – | `{workspace, user, fixtures_enabled}` |
| GET | /api/overview | – | `{counts:{requests,awaiting_approval,approved_unlinked,reviews_open,stale}, recent:[Event]}` |
| GET | /api/repos | – | `{repos:[Repo]}` |
| POST | /api/repos | `{full_name}` | `{repo, install_hint?}` (guests: 401 `sign_in_required`, no GitHub call). Signed in (KAN-143): a repo in one of the user's installations is connected through it (`source:"github-app"`, same as `POST /api/github/repos`; private → 422 `private_repo_unsupported`); otherwise validated as a public repo with the user's token (404 → `repo_not_found`), added as `github-public`, and the answer carries `install_hint:{message:"Install Quarterback Cadence on this repository to connect it", install_url}` (`/auth/github/install` when this environment's `GITHUB_APP_SLUG` is set; otherwise `install_url:null` and `code:"install_unavailable"`, and the UI shows the message with no link — KAN-146: never a hardcoded App URL, so production never points at the staging App), shown next to the field. KAN-149 11459 a: for a quarantined repository the answer is 409 `conflict` unless `reconnect:true` is sent and its purge disposition is complete; a reconnect creates a new record (`generation`, `previous_repo_id`, same `github_repo_id`). KAN-149 11469: GitHub's answer must carry a valid repository id (positive safe integer), checked before its visibility; otherwise 502 `github_error` and nothing is stored. A reconnect whose id differs from the quarantined record's is 409 `conflict`. Adding again a name already added with another id is 409 `conflict`; `POST /api/github/repos` never rebinds an existing record to another id (409 `conflict`). KAN-149 11475: adding again (or connecting through the App) a record stored before the id was recorded never binds it: on explicit public evidence it answers 201 with a FRESH record for the confirmed id plus `notice` (earlier history unavailable, nothing deleted); the older record becomes `status:"superseded"`, is kept, never matched by name again, and its links (`repo_ref`), reviews, exports and jobs stay 403 `repo_access_revoked`. |
| DELETE | /api/repos/:id | – | `{ok:true}` |
| GET | /api/requests | `?limit=1..200` (default 50), `?cursor=` | `{requests:[Request summary + latest version + status], next_cursor:string\|null}` (newest first; see Pagination) |
| POST | /api/requests | `{title, repo_id?, description, criteria:[string], exclusions:[string]}` | `{request}` (mode pre-coding, version 1 unapproved) |
| GET | /api/requests/:id | – | `{request, reviews:[Review summary]}` |
| POST | /api/requests/:id/versions | `{description, criteria:[string|{id,text}], exclusions}` | `{request}` (new version; marks reviews on older versions stale) |
| POST | /api/requests/:id/approve | `{version}` | `{request, retro_link}` (409 if not latest; `retro_link` null unless retrospective, see ruling 11175 B) |
| POST | /api/requests/:id/retro-link | `{head_sha?}` | 11175 B. `{request, link, retro_link}`: with `head_sha` confirms a moved head (201; 409 `head_changed` if the PR is no longer at it); without it re-checks after an error (201 when linked). 409 `not_retrospective` / `not_approved` |
| POST | /api/requests/:id/links | `{pr_url}` | `{request, link}` (409 `not_approved` if no approved version; guests: github.com URL → 401 `sign_in_required`) |
| POST | /api/imports | `{pr_url, title?}` | `{request, link}` (mode retrospective, version 1 empty criteria; PR body returned as `pr_description`, never stored as the request; guests: github.com URL → 401 `sign_in_required`) |
| POST | /api/reviews | `{request_id, link_id}` | `{review, created}` (runs rule flags on the diff; AI marked disabled). KAN-139 11350: idempotent for the same current review: **201** `created:true` on creation, **200** `created:false` with the canonical review on repeat (decisions and notes untouched). See "Review identity" below |
| GET | /api/reviews | `?limit`, `?cursor` | `{reviews:[summary], next_cursor}` (newest first) |
| GET | /api/events | `?limit`, `?cursor` | `{events:[Event], next_cursor}` (newest first, cap 200; KAN-142) |
| GET | /api/reviews/:id | – | `{review, request, link}` |
| GET | /api/reviews/:id/diff | – | `text/plain` unified diff (proxied from GitHub or fixture) |
| PUT | /api/reviews/:id/items/:criterion_id | `{state, note}` | `{review}` (supported/gap require note ≥ 3 chars) |
| POST | /api/reviews/:id/evidence | qb-review-evidence/1 JSON | `{review}` (binding must match link head/base or items stay unknown) |
| GET | /api/reviews/:id/export | – | `text/plain` export with request version digest + diff sha256 |
| POST | /api/fixtures/seed | – | `{ok}` (403 `fixtures_disabled` when FIXTURES != on) |
| POST | /api/requests/:id/links/:link_id/rereview | – | KAN-140. Unchanged head: 200 `{changed:false, head_sha, review, link}`. Moved head: 201 `{changed:true, head_sha, previous_head_sha, review, link, previous_review_id}` (409 `version_superseded` when the PR's newest link is not bound to the approved version) |
| GET | /api/reviews/:id/export.json | – | KAN-141. `cadence-review-export/1` JSON with `export_sha256` |
| POST | /api/fixtures/push | `{pr_url:"fixture:invoice-js#1"}` | KAN-140. `{ok, fixture:true, label, pr_url, revision, head_sha, previous_head_sha}`; 403 `fixtures_disabled`, 409 `no_more_revisions` |
| POST | /api/workspace/reset | – | `{ok}` (clears this workspace only) |
| GET | /api/session (additions) | – | `+ auth:{github:"off"|"on"|"misconfigured"|"restricted", signed_in, login_url, install_url, logout_url}`, `access:"restricted"|"open"`, `access_label`, `workspace.kind:"guest"|"github"`; signed in: `user:{id:"gh:<id>", login, name, kind:"github"}` |
| GET | /api/github/installations[?fresh=1] | – | `{fetched_at, installations:[{id, account_login, account_type, suspended, repos:[{id, full_name, private, html_url, default_branch, connectable, connected_repo_id, connected_status}]}]}` (401 `not_signed_in`, 404 `auth_disabled`) |
| POST | /api/github/repos | `{installation_id, repo_id}` | `{repo}` 201 (200 when reconnecting/upgrading a manual repo); 404 `installation_not_found` / `repo_not_in_installation`; 422 `private_repo_unsupported`; 409 `conflict` for a quarantined repository (KAN-149 11459 a: needs `reconnect:true` and a completed purge disposition; the reconnect is a new record, 201) |
| GET | /api/inbox[?state=all] | – | `{github:{enabled, signed_in}, entries:[InboxEntry + linked:[{request_id, request_title, mode, link_id, version, head_sha, current}]], repos:[{id, full_name, source, status, status_reason, fixture, in_inbox, last_refreshed_at}], jobs:[queued]}`; runs due queued refreshes |
| POST | /api/inbox/refresh | `{repo_id?}` | inbox body + `results:[{repo_id, full_name, status:"refreshed"|"throttled"|"error", open?, retry_after_s?, error?}]`; ≤ 1 GitHub call per repo per minute (a throttled refresh is queued once) |
| POST | /api/github/webhook | GitHub payload | `X-Hub-Signature-256` verified (constant time) else 401 `bad_signature`; idempotent on `X-GitHub-Delivery` (`{duplicate:true}`); 404 when sign-in is off. Success: 200 `{ok, delivered, applied, noop, duplicates}`. Delivery failures (senior 11176, 11199): see "Webhook delivery failures" below; a failure answers 503 `{error:{code:"delivery_failed"}, failed, delivered}` and the delivery is not marked seen |

Inbox sources: active `github-app` repos (webhooks + refresh with an installation token), `github-public` repos (refresh
with the user's token; signed-in users only) and the fixture repo when fixtures are on. Inbox actions reuse `POST /api/requests/:id/links` ("Link to
request…") and `POST /api/imports` ("Import (retrospective)") with the entry's `url`.

Webhooks handled: `installation` (`deleted` → repos `revoked`; `suspend`/`unsuspend` → `suspended`/`active`),
`installation_repositories` (`removed` → repo `removed`), `pull_request` (`opened`/`reopened`/`edited`/`closed`/`synchronize` →
inbox entry). A repo leaving `active` drops its inbox entries and cancels its queued jobs. `synchronize` marks open reviews of
links bound to an older head stale through `rereview.js markHeadMoved` (same semantics as a re-review, without creating
the new review): `stale_reason: "superseded by head <new7> — new commits pushed (head <old7> → <new7>)"`, `stale_head_sha`;
the next re-review sets `superseded_by`.

### Automatic re-review (KAN-152)
- **Queued by the webhook.** `pull_request` `synchronize`, `opened` or `reopened` on a PR whose newest link in a request is bound
  to that request's approved version and to an older head queues one job of kind `rereview` (worker/autoreview.js
  `enqueueAutoRereview`, called from `applyWebhook`). Key = (PR, base, linked head → new head, approved version digest; the
  linked head was added in 11324): a second delivery or a
  repeated push of the same head queues nothing. A newer push cancels the queued job for an older head of the same PR and
  request ("Superseded by a newer push"). Guest workspaces never queue jobs (webhooks only reach `gh:<id>` workspaces, and the
  queue checks for a GitHub user). An unlinked PR only updates the inbox.
- **Hourly cap.** At most 10 automatic re-reviews are admitted per workspace per rolling hour; the next one is recorded as
  `skipped` with "Automatic re-review limit reached (10 an hour). Press Re-review to review the new head." Only admitted
  jobs count toward the window; skipped jobs never extend it (11283). The window is `auto_admissions` (stored as `m:auto_admissions`):
  the admission times in ms of the last hour, numbers only, at most 10, kept apart from the job display history, so pruning
  finished jobs, a restart, cancellation or supersession never frees it; simultaneous links are one admission each (11324).
- **Reset (11324).** `POST /api/workspace/reset` also drops every job record (finished history with PR keys, SHAs and errors,
  and pending work), the inbox and its refresh times; the DO removes `auto_ws`, so an old alarm recreates nothing after a
  restart. Only numeric caps stay (`usage`, `auto_admissions`).
- **Deduplication (11283).** A delivery is a no-op only when it repeats the current transition: the newest non-cancelled
  job for that request and PR has the same key. Returning to an earlier head (A → B → C → B) queues again, and so does a real
  return to B after an automatic B trigger was resolved against C (the link is on C, so C → B is a new transition; 11324).
- **Evidence binds to the reviewed head (11283).** Before running, the job is cancelled if the approved version or the
  link's version changed since it was queued. The run reviews the head GitHub reports at run time; the review, the
  `review.auto_rereview` event, `reviewed_head_sha` and `auto_rereview[].head_sha` name that head, and the queued head is
  kept as `trigger_head_sha`. A stale redelivery of an older head therefore finds the current head already reviewed and
  creates nothing.
- **Run by the DO alarm, never by a page load.** After a write that leaves a queued job, the workspace DO stores `auto_ws`
  (its workspace id) and sets its alarm to the earliest `run_after`. `alarm()` loads the workspace, checks the repository and
  account like a manual re-review (`verifyRepo`), and runs `POST /api/requests/:id/links/:link/rereview` as the actor
  `cadence (automatic)`: same result as the button (new link + review on the new head, older reviews superseded, earlier
  decisions as hints, every criterion Open). It runs rules and deterministic checks only and **never calls an AI model or
  reserves AI spend**; AI review stays a manual action on the new review. `auto_ws` is deleted when no job is queued.
- **Lost alarm recovery (KAN-146 11364 item 5).** If the alarm is lost while a job is queued (e.g. the previous Worker's
  `alarm()` consumed it during a rollback), the first signed-in workspace request after roll-forward rearms it: a write or a
  GitHub-routed request runs the scheduling above, and any other signed-in GET (a plain page load such as
  `GET /api/requests/:id`) checks `getAlarm()` and, only when a job is queued and no alarm is armed, stores `auto_ws` and sets
  the alarm. The job still runs only from the alarm, never inline, and never calls a model; nothing is written when no job
  is queued or an alarm is already armed. Guests never get `auto_ws` or a re-review alarm (a workspace without a GitHub user
  counts as having no jobs; the guest retention alarm is unchanged). Jobs left by an older Worker's reset are cancelled by
  the alarm ("The request or its link no longer exists."), never revived. Concurrent requests arm it once (single-flight
  per object); duplicate or concurrent alarm runs still make one review; a job in retry backoff is rearmed at its
  `run_after`, not earlier. Opening the Inbox remains a manual fallback.
- **Retries.** `github_unreachable`, `github_error` (5xx), `github_rate_limited` and `head_moved` are retried after 1 and
  5 minutes (3 attempts); any other error, or the third failure, marks the job `failed` with GitHub's plain message.
- **What users see.** `GET /api/requests/:id` adds `auto_rereview: [{pr_key, status, head_sha, trigger_head_sha, at, review_id, reason, attempts}]`
  (newest job per PR). The PR card shows "Re-reviewed automatically on <head7> · <time>", "Automatic re-review queued for
  head <head7>.", or "Automatic re-review failed: <reason> Press Re-review to try again." The manual Re-review always works.
- **Retention.** Queued jobs stay until they run; the newest 100 finished automatic re-review jobs are kept, older ones pruned.

### Webhook delivery failures (KAN-132 senior 11199)

Each target workspace answers the Worker's fan-out with an explicit acknowledgement: `{ack:"applied"}` only after the
event was saved, `{ack:"noop", reason}` when intentionally nothing needs writing (`repo_not_connected`, `private_repo`,
`unusable_pull_request`, `irrelevant_event`; nothing is stored, not even the delivery id), `{ack:"duplicate"}` when this
delivery was already applied in that workspace. The Worker counts a workspace as successful **only** on HTTP 2xx with one
of those acks; any other status (4xx including 413 `record_too_large`, 5xx), a missing, garbled or unknown ack, or a
thrown fetch is a failure. Only when every workspace succeeded does the index mark the delivery seen and apply index
changes (`installation.deleted` removes the installation mapping); otherwise the answer is 503
`{error:{code:"delivery_failed", message:"Delivery failed; redeliver from the GitHub App's Advanced → Recent Deliveries after fixing the cause."}, failed:<n>, delivered:<m>}`
and the Worker logs `cadence webhook delivery_failed <delivery id> failed=<n>` (ids only, no payload).

**GitHub does not redeliver failed deliveries automatically.** Recovery is manual at this stage: the operator fixes the
cause and redelivers the same delivery (App settings → Advanced → Recent Deliveries → Redeliver, or
`POST /app/hook/deliveries/{delivery_id}/attempts` with an App JWT;
https://docs.github.com/en/webhooks/testing-and-troubleshooting-webhooks/redelivering-webhooks). Because workspaces dedupe
per delivery id, the redelivery applies exactly once per workspace (workspaces that already applied it answer
`duplicate`); a later replay of a completed delivery answers 200 `{duplicate:true}`. Runbook: docs/RUNBOOK.md section C.

Attribution: `deps.user.id` (the GitHub login when signed in) is recorded as `created_by`, version `author`, `approved_by`,
`linked_by` and decision `by`; guests record `"guest"`.

PR URL formats accepted: `https://github.com/<owner>/<repo>/pull/<n>` and `fixture:invoice-js#1`.

## Pagination (KAN-142, senior ruling D, additive)
`GET /api/requests`, `/api/reviews` and `/api/events` return one page: `?limit=` 1–200 (default 50) and `?cursor=` the previous
page's `next_cursor` (opaque; `null` on the last page). The cursor names the last item of the previous page, so items added at
the front do not shift later pages; a cursor whose item is gone (or a malformed one) → 400 `invalid_cursor` (reload from the
start); a bad `limit` → 400 `invalid_input`. Response shapes are unchanged apart from the added `next_cursor`; the UI follows
`next_cursor` (200 per call). `GET /api/requests/:id` (reviews of one request) and `/api/overview` (`recent`: 20) are not paged.

## Storage (format 2, KAN-142, senior ruling D — KAN-131 comment 11175)
"Keep current storage for fixture staging. Before production beta use bounded records in the existing SQLite-backed Durable
Object, with paginated reads and lazy diff loading." Implemented in `worker/store.js` on the DO storage key-value API (which a
SQLite-backed DO keeps in its SQLite database; the same API exists in every test fake, so all paths are unit-tested on Node 20+).
- **Keys** (one record each): `meta:schema_version` = 2; `m:<field>` for each other top-level field (`workspace`, `repos`,
  `usage`, `github`, `fixture_heads`, …); `req:<id>`, `rev:<id>`, `job:<id>`; `meta:order:<requests|reviews|jobs>` = ids in
  display order; `ev:<12-digit seq>` per event + `meta:ev_seq`; `diff:<review id>` (unchanged from format 1); `state` = a small
  compatibility stub (below); `legacy_state_v1`; `rollback_state_v1:<iso time>`. `gh_auth`, `guest_expires_at`, `ledger` and
  the index DO's keys are untouched. `auto_ws` (KAN-152) = the workspace id, present only while an automatic re-review job
  is queued, so the DO alarm can load the workspace after a restart.
- **Reads.** A DO activation loads the request, review and job records and the events with paged `list()` calls (512 keys
  each) — no diff. A diff is read (one key) only by `GET /api/reviews/:id/diff`, `/export`, `/export.json`,
  `POST /api/reviews/:id/ai` and `/evidence`; at most 4 stored diffs stay in memory between requests.
- **Writes.** A save compares every record with what was last stored and writes only changed records, the order index of a
  collection whose membership or order changed, new events (and deletes those pushed past the cap), new diffs and deletions
  (a deleted review deletes its `diff:` key) — in one `storage.transaction()`. Saves run one at a time per DO. A decision on a
  review writes 3 keys (its `rev:` record, one `ev:` key, `meta:ev_seq`) whatever the workspace size.
- **Failed writes.** If storage throws, nothing of that save is stored, the in-memory workspace is discarded and reloaded on
  the next request, and the call answers 503 `storage_failed` ("…nothing was changed. Try again."). A request that started
  before the discard and saves afterwards also gets 503 `storage_failed`. A failed load answers 503 `storage_failed`.
  Storage written by a newer format → 503 `storage_unsupported` (nothing is overwritten).
- **Limits** (checked before writing; nothing is stored when refused): 2,000 requests, 5,000 reviews, 500 repositories per
  workspace → 409 `limit_reached` (only growth is refused); one record over 1.5 MB of JSON (e.g. a request with very many
  versions) → 413 `record_too_large`; one diff over 1.5 MB → 413 `diff_too_large` (the domain already refuses diffs over 1 MiB
  with the same code). The DO's per-value limit is 2 MB.
- **Migration** (format 1 → 2, automatic on the first request after deploy). Format 1 kept the whole state (without diffs) in
  one value `state`, rewritten on every save, and loaded every `diff:` key at start-up. On load, when `meta:schema_version` is
  absent and `state` holds a format-1 blob, one transaction writes every record, `meta:schema_version` = 2, a copy of the blob
  under `legacy_state_v1`, and replaces `state` with the compatibility stub. `diff:` keys stay as they are. A failure stores
  nothing (503 `storage_failed`); the next request migrates again. `legacy_state_v1` is removed only by a later cleanup.
- **Rollback** to a format-1 Worker after migration. The old code reads `state` and finds the stub: an empty workspace named
  "Workspace (newer storage format)" whose one event says to roll forward; it shows no data and deletes nothing (it never
  touches `req:`/`rev:`/`ev:`/`m:` keys, `legacy_state_v1` or `diff:` keys). Anything written while rolled back goes into
  `state`; after rolling forward, the first load sees the changed stub, moves it to `rollback_state_v1:<time>`, restores the
  stub and records a `storage.rollback_parked` event — those writes are kept for manual recovery, never merged. The current
  Worker never rewrites the whole workspace to keep the old code working (ruling D), so **roll forward rather than back** once a
  workspace has migrated; to get format-1 data back exactly, restore the DO with point-in-time recovery to before the migration
  (this loses later writes) or read `legacy_state_v1`.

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
"Example of the finding format (fixture — no model was called)", after the "AI review off" notice.

## Static responses
`public/_headers` gives every non-API response Content-Security-Policy (the page's meta CSP plus `frame-ancestors 'none'`),
X-Frame-Options DENY, X-Content-Type-Options nosniff and Referrer-Policy no-referrer. `/api/*` responses set their own headers in the Worker.

## Re-review and tracked findings (KAN-140, additive)
- `Link` may carry `rereview_of` (the link it refreshed) and `superseded_by` (the link that bound the newer head).
- `Review` adds `previous_review_id`, `previous_head_sha`, `superseded_by` (review id), `resolved_findings:[Finding]`,
  `finding_changes:{new, still_present, resolved}`. Each finding adds `fingerprint:"fp_<16 hex>"` = SHA-256 of canonical JSON
  `[kind, criterion_id||"", normalized text, file||""]` (text lower-cased, digit runs → `#`, whitespace collapsed; line numbers ignored)
  and `change:"new"|"still-present"` (`"resolved"` in `resolved_findings`). A first review marks every finding `new`.
- Senior ruling 11351 (KAN-140, additive; no storage format change): a missing assessment cannot establish a fix. At review creation
  only sources rerun over the whole diff — `rule` (unless the rule analysis failed), `check`, `fixture` — are compared by absence and
  can be `resolved`. Earlier AI findings, and the previous review's own pending items, are carried instead: `Review` adds
  `pending_findings:[Pending]` (still not re-checked) and `carried_findings:[Pending]` (the set carried at creation, never edited).
  `Pending` = the finding's `kind/subkind/criterion_id/status/text/label/fingerprint` plus `id` = `identity` (the id the finding was
  first recorded with; kept through any number of pushes), `change:"pending"`, `file:null`, `line:null` (the old citation is never a
  current location), `prior_head_sha`, `prior_review_id`, `prior_run_id`, `prior_citation:{file, line, head_sha}|null`,
  `prior_citations:[{file, line, quote?, head_sha}]`, `recheck_reason` (`not-rechecked` | `not-assessed` | `uncertain` |
  `insufficient-coverage` | `no-current-evidence` | `no-linked-evidence` | `no-trustworthy-match` | `ambiguous-match` | `over-limit`; 11365 replaced
  `still-present-without-current-citation`). `finding_changes` adds `not_rechecked`.
  A successful AI run on the review (`POST /api/reviews/:id/ai`) reassesses exactly the carried AI items (prompt prior ids = identities)
  and reconciles by identity, never by criterion alone: a current AI finding with the same fingerprint, or one on the same criterion when
  the model says `still-present`, is the recurrence (`change:"still-present"`, `prior_finding_id`, `identity`, `prior_head_sha`) — one
  entry, never resolved and new. `resolved` counts only when supported: the cited file was shown to the model (not in
  `truncation.dropped`; an uncited item needs an untruncated prompt) and the criterion's current assessment is not cannot-tell /
  needs-human-review; it moves to `resolved_findings` with `resolution:{source:"ai-reassessment", run_id, head_sha, at, note}`.
  Everything else (cannot-tell, omitted, unknown outcome) stays pending. Unlinked AI findings get `change:"new"`, `identity:id`.
  `review.ai.recheck = {still_present, resolved, not_rechecked}`. Each run recomputes from `carried_findings`. AI off, refused (403),
  failed (502: timeout, provider error, malformed, refusal) leave pending untouched. A result that arrives after the review became
  stale or superseded is ignored: `409 review_stale`, nothing written, `review.ai` restored, event `review.ai_ignored`.
  Manual and automatic re-reviews share this path. Pending items appear in `unresolved` (request page and export) with
  `change:"pending"`, `category:"pending"`, `head_sha` = the current review head, `prior_head_sha`, `prior_citation`; they are never
  new defects, resolutions, `corrected` (Insights) or passes. `countCategories` / `unresolved_counts` add `not_rechecked`;
  `categorySummary` reads "N not re-checked on this head". The export adds `criteria[].ai.not_rechecked`, and the text export a
  "Not re-checked on this head (N)" section ("found on head <short>; cited <file:line> on that head (not current evidence)").
  Insights adds `not_rechecked` (latest head; not in `raised`) and counts an AI finding as `corrected` only with a `resolution`.
  The hand-off refuses a pending item (`HANDOFF_NOT_RECHECKED`). Records stored before the ruling (no `pending_findings`) are read
  through `rereview.js reviewView`: an AI finding in `resolved_findings` without `resolution` reads as pending (prior head =
  `previous_head_sha`), in the review page, request page, history, export and Insights; deterministic resolutions are unchanged.
- Senior ruling 11365 (KAN-140, corrects 11351; additive, no storage format change):
  a. `resolved` needs positive current evidence AND an explicit `"resolved"` outcome. Positive evidence = the prior cited file was
  shown to the model in full on this head (`rereview.js shownFiles(prompt.index, truncation)`: in the prompt with at least one
  new-side line, not dropped or cut) and, for an item with a criterion, that criterion's current assessment is definite (not
  cannot-tell / needs-human-review / missing) and cites this head. Not being listed in `truncation.dropped` is not coverage: omitted,
  reverted, renamed-away, deleted and truncated files, and a prior item with no cited file, stay pending (`insufficient-coverage`);
  an uncited current assessment stays pending (`no-current-evidence`). `resolution` adds `evidence:{file_shown, criterion_status,
  citations:[{file, line}]}`.
  b. Linking: an identical fingerprint links only when unique on both sides; a `still-present` outcome links only to a current AI
  finding with the same criterion and subkind AND the prior cited file, one to one. Never by array order or criterion/subkind alone;
  no candidate (`no-trustworthy-match`) or more than one either way (`ambiguous-match`) stays pending.
  c. At most `REASSESS_LIMIT` = 30 carried AI items per run (`reassessmentBatch`, the same selection for the prompt and the
  reconciliation). `review.ai.recheck` adds `assessed`, `remaining`, `limit`; items not sent stay pending (`over-limit`), never
  resolved; one run = one batch, nothing is spent on the rest. The review page shows "AI reassessed N of M earlier findings on this
  head (at most 30 per run). K not sent stay not re-checked; nothing more was spent on them."
  d. Mutation responses return the normalized public view (`reviewView`), as GET does: `POST /api/reviews`, `PUT
  /api/reviews/:id/items/:cid`, `POST /api/reviews/:id/evidence`, `POST /api/reviews/:id/ai` (200 and the 502 body) and
  `POST /api/requests/:id/links/:lid/rereview` (new review, or the unchanged-head reply with the existing review). Stored records
  are not rewritten by reads or by these responses; an AI run on a legacy record rewrites only that record (carried set, and
  `finding_changes.resolved` / `not_rechecked` recomputed).
  e. Resolution is refused while the criterion is cannot-tell, needs-human-review or has no assessment (`uncertain`), and when the
  outcome is missing (`not-assessed`).
- Senior ruling 11375 (KAN-140, tightens 11365 a; no storage format change): for an item with a criterion, the current evidence must
  be linked to THAT prior: at least one validated current citation of the criterion (`verified:true`, i.e. checked against this
  head's diff by `validateOutput`) in the prior's own cited file, which was shown in full. A citation of the same criterion in
  another file is not linked (prior C2 in `a.js`, C2 now cites only `b.js:4`, explicit `"resolved"` → pending
  `no-linked-evidence`). `resolution.evidence.citations` lists only the linked citations. The model output format has no
  cross-file mapping (`prior_findings` items carry `prior_id`, `outcome`, `note`; any other field is dropped by `validateOutput`),
  so a moved or cross-file resolution is not supported and stays pending. The uncertain (`uncertain`) and over-limit
  (`over-limit`) protections are unchanged.
- Each item adds `previous:null|{state, note, by, at, head_sha, review_id}`: the earlier non-Open decision, a hint only. Every item
  starts `human.state:"open"` on the new head; QB evidence never carries over.
- Re-review on a moved head: a new link binds the new head to the same approved version, a new review runs on it, and older reviews
  of that PR become `stale:true`, `stale_reason:"superseded by head <short sha>"`, `superseded_by:<new review id>`. Their decisions and
  QB evidence are kept and shown as applying to the old head.
- Starting a review on a link whose head has moved (GitHub or fixture) fails `409 head_moved`, naming Re-review.
- `GET /api/requests/:id` adds `unresolved:[{...finding, change, review_id, head_sha, review_stale}]` (new + still-present findings of the
  latest non-superseded review of each PR) and `history:[{review_id, link_id, version, head_sha, base_sha, created_at, status, stale,
  stale_reason, superseded_by, previous_review_id, coverage:{items,supported,gap,open,not_applicable}, finding_changes, fixture}]`, oldest first.
  Review summaries add `superseded_by`, `previous_review_id`, `finding_changes`.
  In `history` and the export, `finding_changes` is counted from the review's current findings (KAN-153 follow-up 1): a finding with
  no `change` mark (added by an AI run after the review was created) counts as `new`, `resolved` is `resolved_findings.length`, so the
  request page's history agrees with its outstanding findings. The stored `review.finding_changes` stays the creation-time comparison.
- Finding categories (senior 11227 #2; one pure module, `public/js/categories.js`, used by the Worker, the mock and the browser):
  `finding` — rule hints, fixtures, AI at-risk, and an AI finding with a missing/null `status` (unknown; never an all-clear);
  `needs-decision` — AI cannot-tell (cited or not: insufficient evidence) and needs-human-review (distinct and undecided per 11213;
  never passed) on a criterion still Open; `decided` — those two once a person decided the criterion (kept as evidence, not active
  work; the decision itself is in coverage). Each `unresolved` entry (request page and export) adds `category` and `human_state`
  (the criterion's decision, null without a criterion). `finding_changes` in `history` and the export is
  `{new, still_present, resolved, needs_decision, decided}`: new/still_present count only `finding`s, so new + still_present +
  needs_decision + decided = the review's current findings (no double counting). The export adds
  `unresolved_counts:{findings, needs_decision, decided}` and the text export a "Counts:" line plus `[needs a decision]` /
  `[decided: <state>]` tags. The request page reads "2 findings · 1 needs a decision" on the PR row, above the outstanding list and
  on criterion notes; history adds "· N need a decision"; cannot-tell rows say "Needs a decision" or "Decided: <state>". An
  undecided cannot-tell stays in the review page's queue and "Next unresolved" on a current review; deciding it removes it. Stored
  creation-time `review.finding_changes` (re-review toast and comparison card) are unchanged: they hold rule/fixture comparisons.
- AI `status` on findings (senior 11227 #3): optional on `unresolved` entries and export findings; present (possibly `null`) on every
  AI finding exported now. Missing or null means unknown: the request page labels it "AI status: unknown", the text export tags it
  `[AI status: unknown]`, and it counts as a `finding` (never an all-clear, never "needs a decision"). Exports made before 11227 have
  no `status`, `category` or `unresolved_counts`; their `export_sha256` / text footer still verify unchanged (digests cover whatever
  fields the export holds), and re-rendering one tags its AI rows unknown and prints no Counts line
  (`test/fixtures/exports/export-pre-11227.*`, made with the pre-11227 code).
- Fixture `fixture:invoice-js#1` has two labelled revisions: head 1 `8c27db9…` (`fixtures/invoice-js.diff`) and head 2 `3f9a1c2…`
  (`fixtures/invoice-js-fix.diff`: Math.floor reverted to Math.round, `test.skip` back to `test`), so a re-review shows the C3 rule finding
  and the C2 fixture AI-format finding resolved. The workspace keeps `fixture_heads`; reset returns to head 1.

## Export (KAN-141, additive)
- Shared builder `worker/rereview.js` (also used by the mock). `GET /api/reviews/:id/export` is text: request title, mode label
  ("Pre-coding — written before the change" / "Retrospective — written after the change"), approved version + digest + approver/time,
  PR url + head/base, diff sha256, per criterion Automated (with binding: bound / NOT bound — reason / none), AI (advisory), Rule,
  Human (+ note, who/when), previous decision hint, diff-wide flags, unresolved findings, resolved findings (re-reviews), stale status and
  review history. Its last line is `export_sha256: sha256:<hex>` = SHA-256 of every byte before that line.
- `GET /api/reviews/:id/export.json`: `{schema:"cadence-review-export/1", schema_version, exported_at, fixture, request, version,
  pull_request, diff, review, qb_evidence, criteria, diff_flags, unresolved, resolved, history, export_sha256}` where
  `export_sha256 = "sha256:" + SHA-256(canonical JSON of the object without export_sha256)`. Verify with `verifyExportText` /
  `verifyExportJson` in `worker/rereview.js` or by recomputing as described.
- KAN-141 closure audit: every string in both exports goes through the shared redaction rules (`public/js/redact.js`, without link
  stripping) before the digest is computed, so the secret shapes and local paths those rules recognise in user-entered text are
  removed from exports. Redaction is pattern-based (see Redaction, "Limits"): it does not guarantee that every secret is removed.
  SHAs, digests, repo-relative paths and URLs are unchanged and stored records are untouched.
- `qb_evidence.provenance` (senior 11349: file-reported run details stay separate from what Cadence recorded) =
  `{reported_by_file: {label:"reported by the uploaded file (unverified)", run_id, qb_revision, agent, started_at, finished_at},
  recorded_by_cadence: {label:"recorded by Cadence", received_at, uploaded_by}}`. `received_at` and `uploaded_by` are set by the
  server at upload; same-named fields in the file are ignored. `uploaded_by` is null for evidence stored before it was recorded.
  Nothing under `reported_by_file` is verified: a run ID from the uploaded file cannot authenticate itself, and `verified` stays
  `"unknown"` until a trusted source independently matches run ID, base, head and patch digest (deferred, KAN-141). The text export
  prints `  Reported by the uploaded file (unverified): run …, QB revision …, agent …, run <start> → <finish>` and
  `  Recorded by Cadence: received at <time>, attached by <user|unknown>`.
- Compatibility (senior 11416): `cadence-review-export/1` stays additive. The seven flat keys shipped in #111 (production
  51ad541 / bf75d74) — `qb_evidence.provenance.{run_id, qb_revision, agent, started_at, finished_at, received_at, uploaded_by}` —
  are kept as **deprecated aliases** next to the two blocks. They are copied from the same canonical values (`run_id` …
  `finished_at` = `reported_by_file.*`, `received_at`, `uploaded_by` = `recorded_by_cadence.*`), so they are equal in every
  export, also after redaction, and null where the block is null. The text export keeps the #111 line
  `  Provenance: run …, QB revision …, agent …, run <start> → <finish>; attached by <user|unknown> at <time>` (deprecated) and
  prints the two labelled lines after it. Exports made before this change (flat keys only, one `Provenance:` line) still verify
  unchanged (fixture `test/fixtures/exports/export-111-provenance.*`). Transition: new consumers read `reported_by_file` /
  `recorded_by_cadence`; existing #111 readers keep working unchanged. The aliases and the legacy line are removed only together
  with a new schema version (an export `schema_version` greater than 1 or a new `cadence-review-export/N` id), never within /1.
- KAN-143 (senior 11205): a gated AI result keeps the model's answer in both forms. JSON: `criteria[].ai.model_status` + `criteria[].ai.gate`,
  and `model_status`, `status`, `gate` on that criterion's AI finding (also in `unresolved`). Text: after `AI (advisory): <status> — <model text>`
  the lines `    Model said: at-risk (model text kept as recorded above)`, `    Cadence test check: needs human review|kept at-risk — <message>` and
  `      evidence: <file>:<line>[ (old side)] <text>`; finding lines carry ` [needs human review — model said at-risk]`.

## Deterministic test check in every review (KAN-143 slice A, additive)
`worker/testcheck.js` (shared with the mock) runs `analyzeTestChanges` (`worker/testpreserve.js`, the same analysis as the AI gate) on
the diff in **every** `createReview`, AI off included (production beta). No model, no network, no test execution.
- Findings `{kind:"check", label:"Test check (deterministic)", status, check_kind, confidence, file, line, side:"old"|"new", test,
  criterion_id, text}`. `check_kind`: `removed` (a test removed with no matching rename or move; cited on the old side),
  `disabled` / `focused` (an added skip/only marker; new side), `assertion-removed` (old side), `moved` (a test left one file and a
  matching test appeared in another).
- Status: `at-risk` for lost-coverage evidence. When the analysis confidence is `low` (for example a moved test, or a removed suite with
  no removed test), **every** check finding is `needs-human-review` instead, and a moved test is always `needs-human-review`: low
  confidence routes to a person (the same rule as the AI gate's `uncertain`). Renames and updated expectations are not removals:
  nothing is reported. Test files in languages Cadence does not parse produce no claim; the stored analysis notes say so.
- `criterion_id` (senior 11283): only a criterion that unambiguously covers the test. A criterion is *scoped* when it names which
  tests ("Keep the invoice tests passing", "tests for checkout"; it covers a finding whose file or test name contains that word), *all
  tests* when it is about the existing tests as a whole ("Keep all existing tests running", "No test may be skipped"), otherwise it
  covers nothing (a keyword such as "Skip weekends…" or a request for new tests). One scoped match wins, else exactly one all-tests
  criterion; none or two candidates → `null` (diff-wide). Attribution never changes the status. With AI on, a deterministic check and a
  gated AI finding about the same test are both kept with their own labels (no deduplication; two reports are not two confirmed
  defects). Categories (`public/js/categories.js`): an at-risk check is a `finding`; a needs-human-review check is
  `needs-decision` while its criterion is Open (and while diff-wide), `decided` once decided.
- `review.test_check = {version:"cadence-test-check/1", analysis: compactAnalysis(...)}` (bounded lists) or `{analysis:null, error}`.
  The review page and the text export print `testCheckLine()` (`public/js/testcheck-text.js`), which always says what was analysed
  ("no test files changed … not evidence that tests pass", "JS/TS and Python test files only; it does not run tests"): **never an
  all-clear**. Reviews created before this change have no `test_check`; the page says so and re-review runs it.
- Export (additive; older exports and digests unchanged): JSON `criteria[].check[]` (slim findings with `status`, `check_kind`,
  `side`, `confidence`), top-level `test_check` and `diff_checks[]` (check findings with no criterion), and check findings in
  `unresolved`/`resolved` with the same fields. Text: per criterion `  Test check (deterministic; reads the diff, does not run tests): …`,
  a `Test check (…)` summary line before the diff-wide flags, ` (old side)` after an old-side citation and ` [test check: at risk|needs
  human review]` on check lines. Re-review compares check findings like any other finding (fingerprint: kind + criterion + text + file).
- Hand-off: an at-risk check can be handed off (kind text "Test check (deterministic) — read from the diff; no model was called, no
  tests were run"); a needs-human-review check cannot (a person decides).
- With AI on, the AI gate (`gateTestFindings`) is unchanged; a deterministic check finding and a gated AI finding about the same test
  can both appear (one is Cadence's own reading of the diff, the other the model's claim with Cadence's gate decision). Not deduplicated.
- The diff view anchors old-side lines too (`anchorId(file, line, "old")`), so View line on a removal opens the removed line.
- `no-tests` rule (`worker/diffrules.js`): now fires only when non-test **source code** changed (by extension: JS/TS, Python, Go, Ruby,
  Java/Kotlin/Scala, Rust, C#, PHP, Swift, C/C++, …) and no lines were added in recognised test paths. Docs, config, manifests and
  lockfiles alone never ask for tests. Text: "Source code changed (N files) with no additions in recognized test paths. Check the test plan."

## AI review (KAN-139) and usage limits (KAN-142) — additive
Paid inference is **not approved**. The engine is **off** unless ALL hold: the request comes from a **signed-in GitHub user** (KAN-135 session;
guest workspaces get `403 sign_in_required` and the reason `sign_in_required` is listed first; no provider object is ever built for a guest), `ANTHROPIC_API_KEY` is set (secret),
`AI_APPROVED === "yes"` (set by the owner as a secret, like the caps: a dashboard plain var is wiped by the next `wrangler deploy`; KAN-146), and `AI_CAP_USER_DAILY_USD`, `AI_CAP_USER_DAILY_REVIEWS`,
`AI_CAP_GLOBAL_DAILY_USD`, `AI_CAP_GLOBAL_MONTHLY_USD` are positive numbers (`AI_CAP_USER_DAILY_REVIEWS` a whole number); the Worker also needs the `USAGE`
Durable Object binding. Until then no provider object exists and no model is called. Placeholder caps shown in the UI,
labelled **"proposed — awaiting owner approval"**: user $1/day and 5 reviews/day; global $10/day and $25/month; block at cap;
free allowance placeholder 5 reviews/month. Settings (KAN-153 follow-up 5): when `GET /api/ai` reports `enabled:true` with
`caps_status:"configured"` the caps read "Caps (in force)"; configured while off reads "configured by the owner; AI review is off";
the free allowance always reads "5 reviews / month — proposed, not in force" (no pricing). The mock reports `configured` when AI is on, like the Worker. Optional: `AI_MAX_INPUT_TOKENS` (default 60000), `AI_MAX_OUTPUT_TOKENS` (8000), `AI_TIMEOUT_MS` (90000).

**Beta mode, AI off for everyone (KAN-146 C1).** Plain var `CADENCE_BETA_NO_AI` (exactly `"yes"`; set in `[env.production.vars]`
and, since KAN-146 11364, in `[env.staging.vars]`; absent on dev). When set, the gate is closed whatever the key, `AI_APPROVED` or the caps say: `reasons` is
`[{code:"beta_off", env:"CADENCE_BETA_NO_AI"}]` (plus `sign_in_required` first for a guest), no provider object is built and no
model host is fetched. `GET /api/ai` adds `beta_off:true|false`; `/api/session` adds `ai_beta_off:true|false`. The UI then shows,
for guests and signed-in users alike, the review notice "AI review is off for this beta. No code or diff is sent to an AI model."
(+ "Rules, QB evidence and your decisions work as usual."), a top-bar pill "Beta — AI review off" (short "Beta" at 900 px and below),
the sign-in note "Connect public repositories and review pull requests against approved criteria." and in Settings "AI review: off
for the beta" ("No AI model is called. No code or diff leaves Cadence for an AI provider.") without the reasons, the caps block, the
Model row or the administrator details. With the var unset nothing changes (staging: the approval reasons and caps as before).

Model `claude-sonnet-5-5` via `POST https://api.anthropic.com/v1/messages` (plain fetch, `anthropic-version: 2026-10-21`,
structured JSON output). Pricing $2 / MTok input, $10 / MTok output from https://platform.claude.com/docs/en/about-claude/pricing (read 2026-12-23).

| Method | Path | Returns |
|---|---|---|
| GET | /api/ai | `{ai:{enabled, beta_off, reasons:[{code,message,env?}], model, advisory:true, pricing, caps, caps_status:"proposed"\|"configured", caps_label, proposed_caps, free_allowance, limits, usage:{user:{today_usd,today_reviews,month_usd}, global:{today_usd,month_usd,pending_usd}\|null}}}` |
| POST | /api/reviews/:id/ai | `{review}`; 403 `sign_in_required` (guest; +`reasons`), 403 `ai_disabled` (+`reasons`), 402 `cap_reached` (+`cap`: user_daily_usd\|user_daily_reviews\|global_daily_usd\|global_monthly_usd, `limit`), 409 `review_stale`\|`ai_running` (+`canonical_review_id`)\|`duplicate_review` (+`canonical_review_id`)\|`ai_incomplete` (+`canonical_review_id`, `incomplete_review_ids`)\|`ai_retry_limit`\|`no_diff`, 413 `prompt_too_large`, 503 `ledger_unavailable`, 502 `{error:{code:"ai_failed", message, reason, retryable:true}, review}` (`review` = the normalized public view with the stored failure in `review.ai`; the review stays usable; the mock returns the same shape); 200 `{review, ai_reused:true, canonical_review_id}` when the identity holds a valid completed run (KAN-139 11350, senior 11375; see "Review identity and AI admission"). Optional body `{"rerun_incomplete": true}`: the explicit recovery from `ai_incomplete` |
| DELETE | /api/reviews/:id | `{ok:true}`: removes the review, its stored diff and all AI output |

**Review identity and AI admission (KAN-139, senior 11350).** Two reviews are "the same current review" when they share
the workspace (one Durable Object), request, request version, immutable PR (source + `owner/repo#number`, case-insensitive),
base SHA (the base GitHub reports at review time, stored as `observed_base_sha` when it differs from the link's), head SHA
and diff digest (`diff_sha256`). Link ids are not part of it, so equivalent links (a re-link, or a re-review chain that returns
to a head) converge. Stale reviews are never current. The canonical review of a group is chosen by one deterministic rule
shared by `POST /api/reviews` and AI admission (`canonicalOf`, KAN-139 senior 11363), across the whole current group,
scanning oldest first: (1) a review whose AI run is running and **fresh** (started within the provider window,
`timeout_ms` × attempts + 60 s), else (2) a review holding a valid completed result (`ai.status` done with a run id), else
(3) the oldest. A running mark older than the window is expired: it never blocks a run and never wins over a completed
result. Older duplicates created before this change are kept as they are (no record is rewritten).

* `POST /api/reviews` always re-fetches the PR with the workspace's credentials first (access and freshness are
  revalidated: a moved head still marks the reviews of that link stale and fails 409 `head_moved`; an unreadable PR fails as
  before). If a current review of the same identity exists it is returned (200). If the request, version, PR and head match
  but the diff or base changed, the older review is marked stale ("PR diff changed at head …") and kept, and a new review is
  created (201). Returning to an old head never reuses that head's stale review. The identity check and the insert run with
  no await between them, so concurrent repeats converge on one review.
* `POST /api/reviews/:id/ai` admits at most one run per identity, across duplicate review ids, before any budget
  reservation or provider call (check and "running" mark with no await between them):
  * the canonical review's run is in flight (fresh running) → 409 `ai_running` with `canonical_review_id`, on any id of the group;
  * the canonical review holds a valid completed run (on any id, also when another review of the group holds an expired running mark) → **200** `{review: <canonical>, ai_reused: true, canonical_review_id}`, with no
    reservation, no ledger charge and no provider call (no implicit paid rerun; `review` may be a different id than the path).
    Senior 11375: "valid completed" is ONE predicate, `domain.js validDone` (`ai.status === "done"` AND a non-empty string
    `ai.run_id`), used by selection (`canonicalOf`: creation dedupe and AI admission), by reuse and by the prior-findings lookup.
    The normalized reuse response: `review` = `rereview.js reviewView(<canonical record>)` (the same public view as GET and every
    mutation response; the stored record is not rewritten), `ai_reused` = `true`, `canonical_review_id` = `review.id`. It is absent
    (`undefined`) on a fresh run's 200;
  * no valid completed run, but a record of the group holds a terminal `"done"` without a run id (no provenance) → **409**
    `ai_incomplete` with `canonical_review_id` and `incomplete_review_ids`, on any id: never reused, never rerun implicitly, no
    reservation, no ledger charge, no provider call. A valid completed sibling, if one exists, always wins instead (either id
    order, also after a reload). Recovery is explicit: the same `POST /api/reviews/:id/ai` with body `{"rerun_incomplete": true}`
    on the canonical review, which then continues through the rules below (duplicate check, retry bound, caps, reservation) like any
    run and replaces that record's `ai` with the new result; the flag has no effect when nothing is incomplete. The UI shows such a
    record as "AI result incomplete" (never "runs once per PR head") with a **Rerun AI review** button that sends the flag;
  * `:id` is not the canonical review → 409 `duplicate_review` with `canonical_review_id` (run AI there);
  * a failed attempt (`ai_failed`) may be retried explicitly under the existing gates and caps; at most
    `MAX_RUNS_PER_REVIEW` = 3 admitted runs per identity, then 409 `ai_retry_limit` (+`canonical_review_id`).
  `review.ai_runs` counts admitted runs. `duplicate_review`, `ai_running`, `ai_incomplete` and `ai_retry_limit` are in the log allowlist
  (`worker/log.js` CODES). The UI hides the run button once a run is done ("AI review runs once per PR head"), opens the
  canonical review on a 200 with another id or on `duplicate_review`, and says so in a toast when "Start another review"
  returns an existing review. The mock (`test-ui/mock-server.cjs`) mirrors the 201/200 repeat, the reuse of a valid done run, `ai_incomplete` and
  `rerun_incomplete` (test-only `POST /api/__mock/strip-ai-run-id {review_id}` makes such a record), the 502 `ai_failed` body
  shape, `duplicate_review` and the retry bound (its diffs are fixed per link and its AI run is synchronous, so it has no changed-diff or in-flight case).

Prompt: built only from the **approved request version** (description, criteria, exclusions) and the PR diff. The PR title and
description are never sent. Every model-bound field is redacted with the shared spec (see "Redaction" below): the diff
(line count and new-side numbers unchanged), the version description, each criterion text, each exclusion and each prior
finding's text and file; `redactions` counts the hits across all of them. Lockfiles, binaries and minified files are dropped, and the rest is
cut to the input budget; `review.ai.truncation = {truncated, dropped:[{file, reason:"lockfile"|"binary"|"generated"|"no-text-hunks"|"budget"|"partial"}], notice, budget_tokens, redactions}`.
Re-assessment uses prior AI findings (at-risk + unrequested) of earlier heads of the SAME PR only (same owner/repo/number, or
the same fixture PR, in the same request; KAN-143): first the KAN-140 link chain (`previous_review_id`, then back along it to the
nearest review with a completed AI run on an older head of that PR); without a chain, the most recent earlier-head review of that
PR with a completed AI run. Different PRs linked to one request are independent: none of their findings are ever "prior".

Validation: per criterion `status` ∈ at-risk | no-evidence-of-violation | cannot-tell, `finding`, `confidence` ∈ low|medium|high,
`citations:[{file, line (new side), quote, verified:true}]`. A citation survives only if that file/line is in the diff that was
sent and the quote matches the line; otherwise it is dropped. An uncited at-risk becomes cannot-tell (`downgraded_from:"at-risk"`).
Unknown statuses become cannot-tell; missing criteria get cannot-tell. AI never sets `automated`, never sets a human decision and never completes a review.

Test-removal evidence gate (KAN-143, senior ruling KAN-131 comment 11205; `worker/testpreserve.js`, `gateTestFindings` in `worker/ai/review.js`):
after citation checks, a model `at-risk` whose criterion text is about tests being skipped/removed/kept running AND whose finding text
claims a test was removed, skipped, disabled, renamed or rewritten needs evidence of lost coverage from the deterministic analysis of the
diff that was sent (a removed test with no rename match in the same file, an added skip/only marker or decorator, or removed assertions).
With evidence it stays `at-risk` and gets `gate:{decision:"kept", reason:"lost-coverage", message, evidence:[{kind, file, line, side:"old"|"new", text}], analysis}`.
Without it the status becomes **`needs-human-review`** (set by Cadence only; not in the model's output schema) with
`gate:{decision:"needs-human-review", reason:"renames"|"no-test-removal"|"uncertain", message, evidence:[], analysis}`; `uncertain` = low
confidence (for example a test moved to another file). Both cases record `model_status:"at-risk"` and keep the model's `finding` text and
citations unchanged. Approved criteria are never edited; other criteria, other statuses and unrequested changes are not gated.
Senior 11211: evidence must be relevant to the claim (`alignClaim`): tests named in the finding text, or the changed test whose new-side lines
contain a cited line (renames count under both names); an old-side removal also matches a citation in the same file within 2 lines of the
deletion when the cited line is in no test. Only matching items go in `gate.evidence`; all other lost coverage goes in `gate.other_evidence`
(never attached; shown separately), and `gate.claim_tests` lists the identified tests. Extra reasons: `unaligned` (no identifiable test while
coverage is lost elsewhere) and `not-this-test` (the named/cited test was not removed or disabled). When `other_evidence` is non-empty the
message ends "Lost coverage elsewhere in this diff is listed separately." Senior 11216: test identity is (file, side, name, location), with
rename/move pairs linked; citations scope the claim to the cited files (a name counts only for a test in a cited file), a name that exists
only outside the cited files is reason `conflict`, and with no citation inside a changed test (none, or only unchanged lines cited) a name shared by more than one test is reason `ambiguous` (both
needs-human-review). Senior 11220: a precise citation (a line inside a changed test) selects that test span and its pair only, never
other same-titled tests in the file; new-side evidence must lie inside a claimed new-side span; a name-only claim must resolve to one test. The `ambiguous` gate message and hand-off status line say "no cited line inside a changed test" (11222 integration: a cited unchanged line is still a cited line).
`gate.claim_tests` = `[{file, name}]`. Text export: `      also in this diff (not tied to this finding): <file>:<line> <text>`.
The prompt (`prompt_version:"cadence-ai-review/2"`) adds rule 8 (renamed tests / updated expected values are not removals; cite the
disabling line and name the test) and a `<test_change_analysis>` block: the analysis summary of the redacted diff, each line redacted with
the shared spec, declared untrusted data. Evaluation: `docs/C4-EVAL.md`, `test/c4-eval.test.js`.
UI and hand-off on the redesign (KAN-131 senior 11213; integration of #81 and #82): `needs-human-review` is its own state everywhere,
never at-risk and never a pass. Review page: the compact criterion row reads "AI: needs human review" (warn, person icon) and the AI
evidence row a "Needs human review" pill with the same icon, the gate message, "Model said: at-risk", then `other_evidence` on its own
set-apart line after everything about the finding. Request page outstanding findings: the row adds "Needs human review" (icon + text),
"Model said: <status> · <gate message>" and a "View finding" link to the review at that criterion. Counting: Overview and the Requests /
Reviews lists count human decisions only (gaps, undecided), so a needs-human-review criterion counts as undecided (needs attention) until a
person decides it, never as a gap, at-risk or passed; on the request page it is one of the "N outstanding findings", labelled distinctly. The review page's "Next unresolved" jump
(senior 11212) follows the same rule: an Open criterion with an outstanding needs-human-review finding is unresolved; once a person decides
it (Supported, Gap or N.A.) the human decision governs. Every outstanding finding, needs-human-review included, has the 11212 "View finding" link.
Hand-off brief (`public/js/handoff.js`): after `Kind:` it adds `Status: needs human review (model said at-risk; the diff shows <reason>)`
(reason text from the gate reason code, not model text; covers renames, no-test-removal, uncertain, not-this-test, unaligned and the 11216 ambiguous / conflict) and asks the agent to verify whether coverage was actually lost before changing
anything; `other_evidence` never enters the brief; nothing else in the brief changes. Tests: `test/handoff.test.js`,
`test/integration-nhr.test.js` (exports + hand-off through the Worker), `test-ui/ui.test.cjs` "11213" block.
Duplicate test names (senior 11216 repro) on the integrated tree: `test/integration-nhr.test.js` "11216 dup" (real Worker path) and the UI
"11216 dup" tests (mock `{gate:'dup', claim:'invoice'|'math'|'none'}` runs the Worker's real `analyzeTestChanges` + `gateTestFindings` on the
repro diff). Through the Worker an uncited at-risk becomes cannot-tell at the citation check, before the gate, so a no-citation claim is
stored as cannot-tell; the gate's `ambiguous` output is covered at the gate (node) and rendered through the UI mock.

Stored (additive fields): `item.ai = {status: at-risk|no-evidence-of-violation|cannot-tell|needs-human-review, finding, confidence, citations, dropped_citations, uncited, downgraded_from, line_ref, advisory:true, run_id, at, model_status?, gate?}`;
findings `{kind:"ai", criterion_id, status, confidence, file, line, citations, uncited, text, label:"AI (advisory) — never a pass", run_id, model_status?, gate?}` (at-risk, cannot-tell and needs-human-review are listed) and
`{kind:"ai", subkind:"unrequested", criterion_id:null, ...}`; `review.ai = {status:"running"|"done"|"ai_failed", run_id, model, prompt_version, at, attempts, advisory, usage:{input_tokens, output_tokens, cost_usd, estimated}, truncation, unrequested, reassessment:[{prior_finding_id, prior_review_id, prior_head_sha, criterion_id, outcome:"resolved"|"still-present"|"cannot-tell"|"not-assessed", note}], prior_review_id, test_analysis:{version:"testpreserve/1", files, lost_coverage, confidence, counts, removed, disabled, renamed, moved, expectations_changed, assertions_removed, evidence, notes} (lists ≤ 20), gated:[{criterion_id, decision, reason}]}` (failed: `reason, message, retryable`); `review.ai_status` mirrors `review.ai.status`.

Failure recovery: at most 2 calls per run. Malformed JSON → one retry; 429/5xx/network → one backoff (retry-after, max 10 s) then retry;
refusal, 4xx and timeouts are not retried. Then `ai_failed` with a Retry button.

Usage ledgers (numbers only, never content): before a run the maximum possible cost (2 calls × (input estimate at ~2.5 chars/token × input
price + max_tokens × output price)) is **reserved** in the workspace ledger (`state.usage.runs`, user caps, checked synchronously) and in the global
ledger DO `USAGE.idFromName("usage-global")` (`/reserve`, `/commit`, `/release`, `/status`; serialized, so parallel reviews cannot overshoot).
Per-user caps are keyed on the GitHub user id (`user_id`/`user: "gh:<id>"`): the global ledger enforces `user_daily_usd` and `user_daily_reviews`
per GitHub account across all of that user's workspaces; workspace `state.usage.runs` entries carry `user_id`.
Repo guard `test/unit/qb36-legacy-proxy.test.js` allows exactly `cadence/worker/ai/provider.js` to name the API host (reviewed under KAN-139,
pending senior ruling F, KAN-131) and checks it is imported only by `cadence/worker/ai/routes.js`, whose gate refuses guests.
After the run the actual cost from `usage` is **committed**; with no billed tokens the reservation is **released**. A timed-out call is charged at
the per-call maximum (`estimated:true`). An unsettled global reservation expires after 15 minutes as spent. The usage ledger survives
"Delete this review" and workspace reset (so caps cannot be reset away).

Privacy: console output from AI code is `cadence ai <done|failed|refused> <review id> <run id> [reason]` only. Prompts, diffs, model text and keys are never logged;
the generic error handlers log the error name only.


### Draft criteria from a sentence (KAN-152 M3) — additive, off everywhere

`POST /api/requests/draft` `{ intent, context? }` returns a **draft** that the user edits in the request editor. **Nothing is stored except the usage-ledger run (`kind: "draft"`) and a `request.drafted` event.** The request is created only by the ordinary `POST /api/requests` when the user presses Save. Approval stays the separate, explicit `POST /api/requests/:id/approve`, and drafts are never auto-approved.

- **Gate:** `CADENCE_DRAFT_MODEL` must be exactly `"on"` (no wrangler environment sets it), so the default answer is `403 draft_disabled`. With the flag on, the AI gate still applies: signed in, owner approval, caps and the ledger. Otherwise `403 sign_in_required` or `ai_disabled`.
- **Input:** `intent` is a 1–500 character sentence (`400 invalid_input` otherwise). `context` may carry only `paths` (file names, no contents), `pr_text` and `readme_text` (public, redacted, capped at 4,000 characters). Every other key is dropped. Code bodies are never sent (`CONTEXT_POLICY.code_bodies = false`) until owner decision D2.
- **Output:** `{ draft: { criteria: [{ text, kind: "must" | "must_not" }] (1–8), exclusions, allowed_paths, notes }, origin: "drafted", intent, note, model, prompt_version, attempts, usage, advisory: true }`. The model's answer is checked against a strict schema (own keys only) plus task limits. An invalid answer gets one repair; two invalid answers give `502 draft_failed` with a `reason`. Billed tokens are charged, and a call that billed nothing is released.
- **Saving:** `POST /api/requests` accepts `source: "drafted"` (the only allowed value). It is stored on v1 as `version.source` and is **not** part of the digest, so the approved content is hashed exactly as if it had been typed. Later versions carry no source.
- `GET /api/session` reports `draft_enabled`.

## Review model interface and output schema (KAN-152 Stage 0), additive

No behaviour change: production still builds only the Anthropic provider, `CADENCE_BETA_NO_AI` stays authoritative, and
no binding or secret was added.

**ReviewModel** (`worker/ai/model.js`). The only shape review code uses to reach a model:
`complete({ model, max_tokens, system, user, schema }, meta?) -> { text, usage: { input_tokens, output_tokens }, stop_reason }`.
Failures throw `ProviderError(kind)`, where `kind` is one of rate_limited | server | timeout | bad_request | auth | refused | bad_response.
`meta` is optional; real providers ignore it.

* `createReviewModel(env, config, { fetch, anthropic })` builds the provider. `routes.js` passes the Anthropic constructor in, because the QB-36 guard allows only the gated AI routes to import `provider.js`. `ProviderError` moved to `errors.js` and is re-exported from `provider.js`, so callers are unchanged.
  * With `CADENCE_REVIEW_MODEL` unset (every environment today), it returns `anthropicProvider` exactly as before.
  * Any other value throws "not wired", so no other provider can be switched on by configuration alone.
  * `makeAiDeps` now calls the factory. A test shows the request bytes and headers are identical to calling `anthropicProvider` directly.
* There are two adapter stubs. Each is unit-tested with an injected fake and never constructed by the Worker:
  * `providers/workers-ai.js`: `workersAiProvider(env.AI, '@cf/qwen/…')`, calling `binding.run(model, { messages, max_tokens, response_format: { type: 'json_schema', json_schema } })`. "JSON Mode couldn't be met" maps to `bad_response`.
  * `providers/openai-compatible.js`: `openAiCompatibleProvider(baseUrl, { model })`, for vLLM or SGLang. It sends `POST /v1/chat/completions` with `response_format.json_schema.strict = true`, and maps `finish_reason: length` to `max_tokens`.

**Strict output check** (`worker/ai/schema.js`).
* `validateSchema(value, OUTPUT_SCHEMA)` enforces the documented shape exactly: required keys, enums, integer line numbers and no extra keys.
* `checkReviewOutput(text)` accepts the bare object or a fenced ```json block. Prose is invalid.
* This sits in front of the existing lenient `validateOutput`, which still verifies every citation against the lines actually sent and downgrades an uncited at-risk claim to cannot-tell.

**Repair policy.** `completeWithRepair(provider, req)` makes at most one repair call. It re-sends the original request with `REPAIR_NOTE` and the validation errors appended. Provider errors propagate untouched: transport retries and their cost accounting stay in `routes.js callModel`, which is unchanged in this release. Stage 1 will switch `callModel` to this policy.

**Offline eval** (`cadence/eval/`, `npm run eval -- --provider <name>`). It scores a provider on labelled cases through the real `buildPrompt -> provider -> strict check + repair -> validateOutput` path. The metrics and the thresholds that gate Stage 1 are in `eval/README.md`.

## Senior ruling 11175 (KAN-131 comment, PR #80), additive
**A. Imported QB evidence is never verified.** `worker/evidence.js` (shared with the mock). Every uploaded qb-review-evidence/1
file is labelled **"Imported — unverified"** (`qb_evidence.trust:"imported-unverified"`, `trust_label`, `verified:"unknown"`). Every
asserted identifier must agree with the PR: `base_sha` required; `head_sha` and `patch_sha256` each checked when present (a matching head
never overrides a conflicting digest); at least one of them must be present. `qb_evidence.identifiers:[{name, asserted, expected,
status:"match"|"mismatch"|"missing"|"not-asserted"}]`, `matches_link` (all agree), `mismatch` (problems). Mapping: a file criterion maps to
item C*n* only when its `id` equals C*n* AND its normalized `title` equals the normalized text of C*n* in the approved version the review
is bound to. Normalization: Unicode NFKC, lower case, whitespace runs collapsed to one space, trimmed (punctuation and wording kept).
Rejected (`reason`): `duplicate_id`, `duplicate_text`, `conflicting_text` (id matches, text differs), `missing_text`, `ambiguous` (text
matches a criterion under another or no id; never mapped by text alone). Anything else is `unmapped` (unrelated check).
`qb_evidence.mapping:[{evidence_id, title, criterion_id, status:"mapped"|"rejected"|"unmapped", reason, problem, reported}]`.
Item: `automated = {status:"unknown", source:"none", trust, trust_label, mapping:"mapped"|"rejected"|"not-in-file",
reported:{status, source, evidence, checks?}|null ("reported by the file"), identifiers_match, problems:[...], evidence}`. Status is
always `unknown`; the UI shows the file's result only as "Reported by the file: …". Export JSON: `qb_evidence.{trust, trust_label,
verified, identifiers_match, identifiers, problems, reported_problems, mapping}` (no `bound` flag); per criterion `automated.{status:"unknown",
trust, mapping, reported, problems, binding:"identifiers-match"|"not-bound"|"none"}`. Text export prints the trust label, each identifier,
problems, mapping lines and "reported by the file".

**Scope.** `worker/scope.js` (shared). Version `allowed_paths` (≤ 100 relative globs, no leading `/`, no `..`; omitted on a new version =
kept from the latest). Globs: `*` one segment, `**` any depth, `?` one char, trailing `/` = whole folder. Each review stores
`scope = {declared, allowed_paths, files:[{path, status:"in-scope"|"out-of-scope"|"unknown", matched}], counts, label}`; with no allowed
paths every file is `unknown` and `label` = "Scope not declared — unknown". Shown on the review page ("Files vs allowed paths") and in both
exports. Scope never changes coverage, item state or automated evidence, and is separate from the rule hints.

**B. Retrospective origin.** `request.origin` = `"pre-coding"` | `"retrospective"` (fixed at creation; never changed by edits, approvals or
request bodies); imports also store `origin_label` and `imported:{pr_url, head_sha, base_sha, link_id, at}`. Approving a retrospective
request re-fetches the imported PR (newest link of that PR): unchanged head → a link bound to the approved version is created automatically
(`auto_linked:"retrospective-revalidated"`, no URL re-entry); moved head → `request.retro_relink = {status:"head-changed", version,
pr_url, head_sha, previous_head_sha, pr:{...}}` and nothing is linked until `POST /retro-link {head_sha}` ("Link new head",
`auto_linked:"retrospective-confirmed"`); a GitHub failure keeps the approval and records `status:"error"` (retry with `{}`).

**C. Rule hints.** Keyword links stay as findings `kind:"rule"` with `advisory:true, hint:true`; UI: "Advisory hint — no credit, coverage or
verdict change." and "→ C*n* (hint)" next to the diff-wide flag, which stays listed. They never change coverage, review status or automated.

## Redaction (KAN-137 / KAN-142, senior review KAN-131 comment 11192), additive

One module, `public/js/redact.js` (plain ES module), is the single spec. The browser hand-off brief imports it directly;
the Worker imports the same file through `worker/ai/redact.js` (a re-export, bundled by wrangler), so the two cannot drift
(a test asserts the Worker's functions are the shared ones). Marker: `<redacted>`; local paths become `<path>`.

Rules, in order:
- **(0) Unicode first.** Each line is normalised before matching: zero-width, bidi and control characters (except tab) are
  removed and NFKC folds look-alikes (fullwidth `ＡＰＩ_ＫＥＹ` becomes `API_KEY`). Only characters inside lines change, so line
  counts and diff line numbers stay valid; the normalised text is what is sent or copied.
- **(a) Whole blocks.** A line containing `-----BEGIN <LABEL>-----` (PEM, OpenSSH, PGP, certificates, any label) and every line
  up to and including the matching `-----END <LABEL>-----` become `<redacted>` (header, body and footer; a block whose body sits on
  the BEGIN line, e.g. a JSON string with `\n` escapes, goes with that line). Labels match with any run of spaces
  (`-----BEGIN  DEMO   PRIVATE  KEY-----`) and in any case. Line count is kept. A block with no END is redacted to the end of the
  field. In a diff an open block stays open across `@@` and `diff --git` boundaries until its END, or to the end of the diff
  when there is none; structural lines (`diff --git`, `index`, `---`/`+++`, `@@` ranges) are never blanked.
- **(b) Token shapes** anywhere: `sk-ant-…`, `sk-…`, `sk_/rk_/pk_live|test_…`, `gh[pousr]_…`, `github_pat_…`, `AKIA…`, `AIza…`,
  `xox[abprs]-…`, `Bearer …`, `Basic …`, JWT-like `eyJ….….…`.
- **(b2) Long values near a secret word.** A 32+ character hex value, or a 32+ character base64-like value with letters and
  digits, within three words after secret/token/key/password/passphrase/credential/signature/api key/bearer/auth (or a word
  ending in `_secret`, `_token`, `_key`, `-password`, …) is redacted ("webhook secret 0123…"). A commit SHA in ordinary
  context ("commit <sha>", "head <sha>") has no secret word nearby and is kept.
- **(c) URLs**: `scheme://user:pass@` credentials and token-like query parameters (`token`, `access_token`, `key`, `api_key`,
  `sig`, `signature`, `code`, `password`, `secret`, `session`, `client_secret`, AWS `x-amz-*`).
- **(d) Assignments** to secret-like names: `NAME=value`, `NAME: value`, `NAME := value`, `NAME == value`, `"name": "value"`,
  `export NAME=…`, quoted or unquoted, one line. The name is kept and the value becomes `<redacted>`. A name is secret-like when
  one of its words (split on `_ - .` and camelCase) is key, secret(s), token, password, passwd, pwd, pass, passphrase,
  credential(s), auth, authorization, private, bearer, cookie, session, sessionid, signature, or a compound apikey, accesskey,
  secretkey, privatekey, clientsecret, authtoken, accesstoken, refreshtoken, sessiontoken. Prose words that merely contain
  "key" ("keyboard", "monkey") are not names. Left alone: booleans/null, type names (`token: string`), code references
  (`process.env.X`, `env.X`, `config.X`, `req.X`, …), member access without digits (`form.password`), calls (`getToken()`),
  1–3 digit numbers, and after `:` a single lowercase
  word (prose like "auth: users must sign in").
- **(e) Local paths** (`/Users/…`, `/home/…`, `/tmp/…`, `~/…`, `C:\…`) become `<path>`.
- **(f) Hand-off brief only:** every link becomes `[link removed]`: any `scheme://…`; `javascript:`, `vbscript:`, `data:`,
  `mailto:`, `about:`, `blob:`, `tel:`, `sms:`, `intent:`; `www.` hosts; and a bare host whose last label looks like a TLD
  followed by a path (`evil.example.invalid/payload.sh`). Ordinary file paths (`src/invoice.js`, `test/test_stock.py`) are kept:
  a last label that is a code file extension (js, py, md, json, …) is not a host. Model-bound text keeps ordinary links
  (only credentials and token query parameters are redacted there).

Where it runs: the AI prompt redacts the diff with `redactDiff` and every other field with `redactText` before building the
prompt; the citation index is built from the redacted diff, so a citation is checked against exactly the text that was sent (a
quote of a redacted line validates as `<redacted>`; a quote of the original value does not match and is dropped). The hand-off
brief redacts the whole diff (block-aware) BEFORE extracting the cited line, and redacts every quoted field (finding text,
criterion, exclusions, allowed paths, title, location) as a whole text, links stripped; the copied text is exactly the preview.

Cannot-tell (KAN-153 follow-up 3): a cannot-tell AI result is not a violation claim. It stays listed (and counted) as an outstanding
finding, but the request page labels it "AI: cannot tell" (muted), never "New on this head"; `unresolved` and export findings carry
`status` for every AI finding. "Hand off to your agent" is not offered for a cannot-tell result with no verified citation
(`handoffApplies()` in `public/js/handoff.js`; the AI row says "Nothing to hand off: the AI could not tell from the diff. Decide this
criterion yourself."); at-risk, needs-human-review, unrequested changes, rule and fixture findings are unchanged.

Cannot-tell hand-off (senior 11227 #1, supersedes the cited exception above): "cannot tell" means insufficient evidence, and a verified
location alone establishes no defect, so NO cannot-tell result is handed off as a fix instruction, cited or not, from any entry point.
`handoffApplies()` is false for every cannot-tell; `handoffFactory()` renders no button for a finding it does not apply to; the producer
`buildHandoff()` itself returns `{text:"", refused:true, reason: HANDOFF_CANNOT_TELL}` for a cannot-tell finding, and `openHandoff()`
then opens nothing (it shows the reason). There is no hand-off keyboard shortcut. The AI row keeps its citation chips (View line) and
the human decision form. A future investigation-only brief would be a separate feature.

Review page Re-review (KAN-153 follow-up 6, next-action.js semantics): a review that still counts for the link's head (not stale, link
head = reviewed head) has no header Re-review; More offers "Check the PR for new commits" (same endpoint; an unchanged head says so).
A stale review on a link that can be re-reviewed keeps the header button: primary when the PR head moved, secondary when the
requirements changed.

Hand-off when disabled: a superseded review reads "This review is superseded — Open latest review"; "This review is out of
date — Re-review first" only where the page offers Re-review (current link bound to the approved version); otherwise "This
review is out of date — Open request".

Regression corpus: `test/fixtures/redaction-corpus.mjs` (81 synthetic red-team cases) runs through `redactText`/`redactDiff`,
the final hand-off text and the serialized provider HTTP body in `test/redaction-corpus.test.js`.

Limits: redaction is best-effort pattern matching. It does not catch secrets with no recognisable name or shape (a bare
random string, a password in prose, a key split across a multi-line string literal without BEGIN/END markers, base64 blobs),
may over-redact code values assigned to names such as `key` or `token`, and does not redact criterion ids or diff file paths
beyond rules (b)–(e).

## Publish to GitHub (KAN-150, opt-in, additive)

Off unless the environment variable `CADENCE_GITHUB_WRITE` is `"on"`. No `wrangler.toml` environment sets it (a test
asserts this). `GET /api/session` carries `github_write: true` only when the flag is on and the user is signed in with GitHub.

* `GET /api/reviews/:id/github-check/preview` → `200 { check, published, repo, preview: {ref, expires_at} }`. `check` is the exact body that would be
  sent to `POST /repos/:owner/:repo/check-runs`: `name "Quarterback Cadence review"`, the reviewed `head_sha`,
  `status "completed"`, `conclusion "neutral"` (never `success` or `failure`), `external_id` = review id, and `output`
  `{title, summary}`. The title gives criteria counts with their denominator; the summary lists each criterion with its
  reviewer state, findings with `file:line`, and a link back to the review. Each finding says what it is: an AI
  "possible violation" (`at-risk`), AI "uncertain" (`cannot-tell` or `needs-human-review`; not a violation), an AI
  unrequested change, or a rule hint (heuristic); the findings heading counts them. A citation on the old (base) side of
  the diff (`side: "old"`) is marked "old side: base version, not in the reviewed head". All user text is redacted with
  the shared redaction module (see Redaction). `published` is the stored check for this head, or null. Preview never
  writes to GitHub.
  `preview.ref` (`pv_` + 32 hex) is a single-use reference valid for 10 minutes (senior 11323). The workspace Durable
  Object keeps, in memory only, its review id, expiry and a SHA-256 of the canonical binding {kind, workspace, actor
  (GitHub user id), repo (id, full_name, installation_id), review id, head SHA, exact outbound payload}. A DO restart
  forgets every reference.
* `POST /api/reviews/:id/github-check` with `{"confirm": true, "preview_ref": "pv_…"}`: after the usual gates the
  reference is taken (single use, before any GitHub call), the payload is recomputed from current state and its binding
  hash compared with the preview's. Only then → `201 { published, duplicate: false }`, or
  `200 { published, duplicate: true }` when this review and head were already published (no second GitHub call).
  The check is created with an installation token of the connected GitHub App; the review stores
  `github_check {id, html_url, head_sha, conclusion, published_at, by}` and the event `review.published` is recorded.

Errors: `403 github_write_disabled` (flag off) · `401 not_signed_in` · `404 review_not_found` ·
`409 fixture_not_publishable` · `409 github_app_required` (only App-connected repositories) · `409 review_stale` ·
`400 confirmation_required` · `409 preview_required` (no reference, unknown, already used, or from another review) ·
`409 preview_expired` · `409 preview_changed` (what would be posted changed since the preview, e.g. a human decision at the
same head) — all three need a fresh preview and make zero GitHub calls · `409 head_moved` (the PR head changed since the review; nothing is posted) ·
`404 pr_not_found` · `403 write_permission_missing` (GitHub answered 403/404 to the check: the App lacks the optional
"Checks: read and write" permission; nothing is stored and reading keeps working) · `409 conflict` (a publish of the same
review and head is in flight) · `502 github_error` / `github_unreachable` / `github_forbidden`.

Nothing is posted automatically.

### Inline review comments (KAN-150 slice 2, same flag and gates)

* `POST /api/reviews/:id/github-comments/preview` with `{"comments": [{"finding_id", "suggestion"?}]}` (1–20) →
  `200 { review, skipped, repo, preview: {ref, expires_at} }`. `review` is the exact body for `POST /repos/:owner/:repo/pulls/:n/reviews`:
  `commit_id` = the reviewed head, `event "COMMENT"` (never `APPROVE` or `REQUEST_CHANGES`), a short `body`, and one
  `comments[]` entry per finding `{path, line, side "RIGHT", body}` on the finding's cited new-side line. A
  ```` ```suggestion ```` block is added only from the `suggestion` text the reviewer typed for that post; an AI finding's
  text or proposed fix is never turned into a suggestion. `skipped` lists findings already posted on this head
  (`reason "already_posted"`, with their `comment_id`); `review` is null when nothing is left. Preview never writes.
  Comment bodies label each finding as in the check summary (possible violation / uncertain / unrequested / rule hint).
  This slice comments on the RIGHT (new) side only: a finding citing the old side (`side: "old"`) is refused as
  `409 old_side_citation`, never placed on whatever new line has the same number; the UI does not offer it.
  `preview.ref` works as for the check run (single use, 10 minutes, kind `comments`; a check-run reference does not
  confirm comments); its binding payload is `{review, skipped}` as previewed.
* `POST /api/reviews/:id/github-comments` with the same body plus `"confirm": true, "preview_ref"` → the payload is
  recomputed from this body's selection and compared with the preview (`409 preview_required` / `preview_expired` /
  `preview_changed`, e.g. a suggestion edited after the preview, with zero GitHub calls) → `201 { posted, skipped, review_id }`
  (one GitHub review per call), or `200 { posted: [], skipped, duplicate: true }` when every finding was already posted
  on this head (no GitHub call). Idempotent per review, finding fingerprint and head. The review stores
  `github_comments[] {fingerprint, finding_id, head_sha, review_id, comment_id, html_url, path, line, suggestion,
  posted_at, by}` and the event `review.commented` is recorded.

Errors, in addition to the check-run ones: `404 finding_not_found` · `409 old_side_citation` · `409 line_not_in_diff` (the finding is diff-wide or
its line is not an added or context line of the reviewed diff; nothing is posted) · `400 invalid_input` (no findings,
more than 20, a duplicate, or a suggestion over 5,000 characters, containing ```` ``` ````, or containing anything the
redaction module would change: it is refused rather than posted altered) · `403 write_permission_missing` (GitHub
answered 403/404: the App lacks the optional "Pull requests: read and write" permission).
