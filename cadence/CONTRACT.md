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
- No execution of PR code. GitHub access is public, unauthenticated REST, except for repositories connected through the
  GitHub App (KAN-135), which are read with short-lived installation tokens. Public repositories only, always.
- No secrets, no personal emails in fixtures.

## Identity — guest mode (always available)
`GET /api/session` sets cookie `cad_ws` (HttpOnly, Secure, SameSite=Lax, 1 year) holding a random
128-bit workspace id if absent. Each workspace is one Durable Object (`WORKSPACE.idFromName(id)`),
so two browsers never see each other's data. User shown as `{ id: "guest", name: "Guest (staging)" }`.

## Identity — GitHub sign-in (KAN-135), switched off by default
On only when **all six** are set (Worker secrets): `GITHUB_APP_ID`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`,
`GITHUB_PRIVATE_KEY` (PKCS#8 PEM, `BEGIN PRIVATE KEY`), `GITHUB_WEBHOOK_SECRET`, `SESSION_SECRET` (>= 32 chars).
A PKCS#1 key or a short session secret reports `auth.github: "misconfigured"` and stays off. Optional var `GITHUB_APP_SLUG`
enables the "Install the GitHub App" button. When off: `/auth/*` and `/api/github/*` answer 404 `auth_disabled`
(the webhook answers 404), a `cad_session` cookie is ignored, and everything behaves exactly as guest mode.
- `GET /auth/github/login?next=/path` → 302 to `github.com/login/oauth/authorize` with `state` (HMAC-SHA256-signed,
  purpose-tagged, 10-minute expiry) and PKCE S256; sets one-time cookie `cad_oauth` (HttpOnly, Secure, SameSite=Lax,
  Path=/auth/github, 10 min) binding the state to this browser. `GET /auth/github/install` does the same towards
  `github.com/apps/<slug>/installations/new`.
- `GET /auth/github/callback` → verifies state signature, expiry and the `cad_oauth` nonce; exchanges the code at
  `github.com/login/oauth/access_token` (with the PKCE verifier), reads `GET /user`, hands the tokens to the user's
  Durable Object, sets `cad_session` and 302s to `next` (or `/repositories?installed=1` after an install). Failures 302 to
  `/?auth_error=<bad_state|access_denied|sign_in_failed|github_unreachable|github_error>`. An install callback without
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
- Membership: every repo-scoped action on a GitHub-connected repo (link, import, review, inbox refresh) re-checks
  that the repo is still in one of the user's installations (`GET /user/installations` + `/repositories`, cached
  ≤ 5 minutes). Lost access → 403 `repo_access_revoked` and the repo is marked `removed`/`revoked`/`suspended`;
  a repo that became private → 422 `private_repo_unsupported`.

## Data (schema_version 1) — stored inside the workspace DO
```
Workspace  { schema_version:1, id, name, created_at }
Repo       { id, full_name:"owner/name", source:"github-public"|"github-app"|"fixture", fixture, added_at, html_url, default_branch,
             // github-app only (KAN-135, additive): installation_id, github_repo_id,
             status:"active"|"removed"|"revoked"|"suspended", status_reason|null, status_at|null }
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
// KAN-135/138 additions (additive, schema stays 1; absent in older workspaces = empty):
state.github { user:{id,login,name}|null, installations:[{id, account_login, account_type, suspended, repo_count, fetched_at}],
               inbox:{ [key]: InboxEntry }, refreshed_at:{ [repo_id]: iso }, deliveries:[X-GitHub-Delivery, cap 500], registered:[installation ids] }
InboxEntry { key:"owner/repo#n" (lower-case), repo_id, full_name, number, url, title, state:"open"|"closed"|"merged", draft,
             head_sha, base_sha, author_login, updated_at, seen_at, source:"webhook"|"refresh"|"fixture", fixture }
state.jobs [{ id:"job_…", kind:"inbox-refresh"|<future kinds>, repo_id, status:"queued"|"running"|"done"|"cancelled",
              created_at, run_after, cancelled_reason|null, finished_at? }]   // queued work; cancelled when repo access ends
```
Index Durable Object `idFromName("index")` (same class, header-selected): `inst:<installation id>` → [workspace names],
`ws:<gh:id>` → [installation ids], `deliveries` → last 5000 delivery ids. Filled when a signed-in user's installations are listed.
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
| GET | /api/session (additions) | – | `+ auth:{github:"off"|"on"|"misconfigured", signed_in, login_url, install_url, logout_url}`, `workspace.kind:"guest"|"github"`; signed in: `user:{id:"gh:<id>", login, name, kind:"github"}` |
| GET | /api/github/installations[?fresh=1] | – | `{fetched_at, installations:[{id, account_login, account_type, suspended, repos:[{id, full_name, private, html_url, default_branch, connectable, connected_repo_id, connected_status}]}]}` (401 `not_signed_in`, 404 `auth_disabled`) |
| POST | /api/github/repos | `{installation_id, repo_id}` | `{repo}` 201 (200 when reconnecting/upgrading a manual repo); 404 `installation_not_found` / `repo_not_in_installation`; 422 `private_repo_unsupported` |
| GET | /api/inbox[?state=all] | – | `{github:{enabled, signed_in}, entries:[InboxEntry + linked:[{request_id, request_title, mode, link_id, version, head_sha, current}]], repos:[{id, full_name, source, status, status_reason, fixture, in_inbox, last_refreshed_at}], jobs:[queued]}`; runs due queued refreshes |
| POST | /api/inbox/refresh | `{repo_id?}` | inbox body + `results:[{repo_id, full_name, status:"refreshed"|"throttled"|"error", open?, retry_after_s?, error?}]`; ≤ 1 GitHub call per repo per minute (a throttled refresh is queued once) |
| POST | /api/github/webhook | GitHub payload | `X-Hub-Signature-256` verified (constant time) else 401 `bad_signature`; idempotent on `X-GitHub-Delivery` (`{duplicate:true}`); 404 when sign-in is off |

Inbox sources: active `github-app` repos (webhooks + refresh with an installation token), `github-public` repos (refresh,
unauthenticated) and the fixture repo when fixtures are on. Inbox actions reuse `POST /api/requests/:id/links` ("Link to
request…") and `POST /api/imports` ("Import (retrospective)") with the entry's `url`.

Webhooks handled: `installation` (`deleted` → repos `revoked`; `suspend`/`unsuspend` → `suspended`/`active`),
`installation_repositories` (`removed` → repo `removed`), `pull_request` (`opened`/`reopened`/`edited`/`closed`/`synchronize` →
inbox entry). A repo leaving `active` drops its inbox entries and cancels its queued jobs. `synchronize` marks open reviews of
links bound to an older head stale: `new commits pushed (head <old7> → <new7>)`.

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
