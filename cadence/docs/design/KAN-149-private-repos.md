# KAN-149 · Private repositories and developer workflows (design)

Status: **design only, private access not enabled**. Owner decisions P1–P5 were delegated and made in KAN-149
11420; section 11 implements them and supersedes any conflicting proposal in sections 3–9 (for example the 30-day
retention choice in section 5). Nothing in this document is built unless it says "today". Cadence today serves **public
GitHub.com repositories only**, refuses private ones (`422 private_repo_unsupported`), runs with hosted AI off in
production, and never writes to a repository. Widening access is an owner decision (section 9); this document
does not make it.

Card acceptance: *verify least privilege, deletion and consistent evidence across IDE, CLI and web before
widening access.* Sections 3, 5 and 6 turn each of those into checks that must pass first.

## 1. Goals and non-goals

Goals
- A signed-in user can connect a **private** repository they administer and review its pull requests against an
  approved request, with the same evidence rules as public repositories.
- Retention controls the user can see and act on: per-workspace retention period, delete a review, delete a
  request, delete everything, with deletion that can be shown to be complete.
- A **local pre-push check** (CLI) and an **editor view** (IDE) that show the same approved request, the same
  head, the same diff digest and the same findings as the web review, so a developer is never looking at a
  different "truth" in each surface.

Non-goals (this card)
- Writing to repositories (checks, comments, suggested changes): that is KAN-150, a separate opt-in write flow.
- Executing repository code on Cadence's servers. Unchanged rule: *no execution of PR code*.
- GitHub Enterprise Server and customer hosting: KAN-151.
- Turning hosted AI on for private code: owner decisions D1/D2/D5 (KAN-152 plan). Private-repo support must work
  with AI off.

## 2. What exists today (grounding)

| Area | Today (file) |
|---|---|
| Public-only rule | `CONTRACT.md` Product rules; private base repo → 422 `private_repo_unsupported`; a repo made private after connecting is refused on the next repo-scoped action (`worker/github.js`, `test/inbox.test.js`) |
| App permissions | Metadata, Contents, Pull requests: **read-only**; event `pull_request` (`docs/RUNBOOK.md` "GitHub App per environment") |
| Membership | every protected operation re-checks installation membership (cached ≤ 5 min); lost access → 403 `repo_access_revoked` |
| Tokens | user tokens only in DO key `gh_auth`; installation tokens in memory only (`worker/github.js`) |
| Storage | one SQLite-backed Durable Object per workspace, format 2 records (`worker/store.js`, `CONTRACT.md` Storage) |
| Diffs | stored per review under `diff:<review id>`, ≤ 1 MiB; read lazily |
| Deletion | `DELETE /api/reviews/:id` (deletes its `diff:` key), `DELETE /api/repos/:id`, `POST /api/workspace/reset`; guest workspaces `deleteAll()` after 24 h; signed-in deletion on request within 7 days (`public/legal/privacy.html`) |
| Evidence binding | request version digest `sha256:` of canonical JSON; review bound to `head_sha`; export carries diff sha256 and `export_sha256` (`worker/rereview.js`); QB runs bind `run_id + base_sha + patch_sha256` (`review/bridge.cjs`, `worker/evidence.js`) |
| Local QB | `verify/` (checks, evidence bundles with content-addressed IDs), `sandbox/` (credential-free container), `review/bridge.cjs` (run folder → `qb-review-evidence/1`) |

## 3. Least privilege: GitHub App permission diff

Private support needs **no new permission scope**. It needs the existing read scopes to be granted on private
repositories, which GitHub controls per installation (the user picks repositories at install time).

| Permission | Today | Private support | Why |
|---|---|---|---|
| Metadata | read | read | repo identity, visibility, default branch |
| Contents | read | read | file reads for context; diff of the PR |
| Pull requests | read | read | PR metadata, head/base SHAs, `pull_request` events |
| Checks | — | **not requested** | KAN-150 only, separate opt-in App or permission request |
| Issues, Discussions | — | **not requested** | not used |
| Contents **write**, Pull requests **write** | — | **not requested** | Cadence never writes (KAN-150 is separate) |
| Administration, Members, Secrets, Actions, Workflows, Environments, Deployments | — | **not requested** | not used |
| Account-level (email, followers, etc.) | — | **not requested** | sign-in reads `GET /user` only |

Event subscriptions stay `pull_request` only (plus the installation events GitHub always sends).

Checks before widening:
- A config test asserts the documented permission set (the RUNBOOK table) and fails if a write scope appears.
- The product rule changes from "public only" to "**public, or private when the repository is in one of the
  user's own installations**". A private repository reached only through a user's OAuth token (not an
  installation) stays refused, which is today's `private_repo_unsupported` path and must keep its test.
- Org repositories: an org installation needs an org owner to approve the App. Cadence must not fall back to a
  user token to read org code the App was not granted.

## 4. Threat model

| Threat | Today's control | Added for private |
|---|---|---|
| Cross-workspace read (user B reads user A's private code) | one DO per `gh:<id>`; direct-URL isolation tested (`test/auth.test.js`) | per-operation membership check must include `private:true` repos; test with a private fixture repo |
| Access revoked on GitHub but data still readable in Cadence | membership re-check on every protected read; **revoked, removed and suspended records withhold their whole history** (KAN-146 11622, section 11.1d): request and review reads, lists, counts, search, overview, inbox, activity, Insights and file metadata, plus diff/export/AI/jobs | history stays stored (no purge); only an explicit App reconnect (fresh installation list, public, same GitHub id) makes it readable again. *Superseded (11622):* the earlier choice "revoked repos refuse diff/export/AI; keep the request text readable". For a private repo, deleting stored diffs on revocation stays a separate, unapproved design choice |
| Code leaks through logs | closed-set `safeCode` logging, no bodies (`worker/log.js`) | unchanged; add a test that a private diff never appears in any `console.*` call |
| Code leaks to a model | AI off in production; prompts redacted (`public/js/redact.js`) | private repos **excluded from AI** until the owner decides D2 for private code; gate checked server-side |
| Code leaks through exports | exports are user-initiated downloads | export header states the repository is private; no shareable export URLs (none exist today) |
| Stale backups | provider point-in-time recovery up to ~1 month (privacy policy) | stated in the private-repo consent text before connecting |
| Token theft | tokens only in DO storage, never in responses or cookies | unchanged |
| Local tools sending code | CLI and IDE are new surfaces | local pre-push runs locally and uploads **digests and findings only** by default (section 6) |

## 5. Data flow, retention and deletion

What is stored for a private repository (same records as public):
- `repos` entry (full name, ids, `private: true` added as a field).
- `req:<id>` request versions (the user's own text, no code).
- `rev:<id>` review records: criterion items, decisions, notes, findings with file and line, and the cited line
  text where a finding quotes code.
- `diff:<review id>`: the PR diff (≤ 1 MiB). **This is the bulk of private code at rest.**
- `ev:` events: titles and short details (PR title, numbers), no code.

Retention controls (design):
- Workspace setting `private_diff_retention_days` (choices 1, 7, 30; default 7 for private repos). A DO alarm
  deletes `diff:` keys of private-repo reviews older than the setting. The review record stays, marked "diff
  expired", and the export says so. Public repos keep today's behaviour (no expiry) unless the owner decides
  otherwise.
- Cited line text in findings for private repos is stored as file + line + a SHA-256 of the line, not the text,
  once the diff has expired.

Deletion paths and what each must prove (tests, before widening):

| Action | Must delete | Proof (test asserts storage keys after the call) |
|---|---|---|
| Delete a review | `rev:<id>`, `diff:<id>`, its order entry | today: `diff:` deleted with the review |
| Delete a request | `req:<id>` and every review bound to it (with diffs) | new endpoint; no `rev:`/`diff:` keys reference the request afterwards |
| Disconnect / revoke a private repo | every `diff:` of that repo's reviews; queued jobs cancelled | today cancels jobs; add diff deletion |
| Reset workspace | all records, diffs and events | **gap today:** `legacy_state_v1` and `rollback_state_v1:*` are not removed by reset. Production workspaces started on format 2 and have no legacy key, but the reset must delete both prefixes before private data is accepted, and the test must enumerate every remaining key against an allowlist (`meta:*` stub, `gh_auth`, usage counters, workspace id) |
| Delete my account | `deleteAll()` of the `gh:<id>` DO, plus the index DO entries `ws:<gh:id>` and this workspace from every `inst:<id>` | new endpoint; index entries gone; a later webhook for that installation is a no-op |
| Guest expiry | unchanged (`deleteAll()` after 24 h) | today, tested |

Backups: the provider's point-in-time recovery window is outside Cadence's control. The consent text says so.

## 6. Evidence consistency across web, CLI and IDE

One contract, already used by the web review and exports, becomes the binding for every surface:

```
binding = {
  request_version_digest: "sha256:…"   // canonical JSON of {description, criteria, exclusions[, allowed_paths]}
  repo: "owner/name", pr: <number>,
  head_sha: <40 hex>, base_sha: <40 hex>,
  diff_sha256: "sha256:…"               // of the exact unified diff reviewed
}
```

- **Web (today):** reviews carry `version`, `head_sha`; exports carry the version digest, head/base and diff
  sha256, and `export_sha256` over the whole export.
- **CLI pre-push (design):** `qb cadence check` computes the binding locally from `git` (head, base = merge-base
  with the PR base branch, `git diff base..head` → diff sha256) and fetches the approved request version by id.
  It runs the deterministic checks locally (the C4 test-preservation check from `worker/testpreserve.js`, the rule
  hints from `worker/diffrules.js`; both are pure modules that already run in Node) and, optionally, QB's
  sandboxed verification (`verify/`, `sandbox/`). It prints findings and uploads, by default, **only** the binding
  and the findings (file, line, kind, criterion id), never file contents. An executed-check result is uploaded as
  `qb-review-evidence/1` through the existing evidence path, where it stays "Imported, unverified" until trusted
  ingestion exists (ruling 11175; `worker/evidence.js`).
- **IDE (design):** a read-only view that calls the same API and shows the review for the current branch's
  binding. If the local head differs from the review's `head_sha`, it says "This review is for <short sha>; your
  branch is at <short sha>" and offers re-review. It never shows a review for a different digest as current.

Consistency rule: two surfaces show the same findings **iff** their bindings are byte-equal. Tests: the same
fixture PR reviewed via web and via the CLI's local computation yields identical `diff_sha256` and identical
deterministic findings; a one-byte change to the diff changes the digest and marks the web review stale.

## 7. Rollout gates (all must hold before private access is offered)

1. Permission config test (section 3) green; RUNBOOK table unchanged except the private-repo note.
2. Deletion tests (section 5) green, including the reset-key allowlist and account deletion.
3. Private repos excluded from AI, enforced server-side and tested, until D2 is decided.
4. Consistency tests (section 6) green on a fixture.
5. Privacy policy and consent text updated (private code at rest, retention choice, backup window), reviewed
   by the owner.
6. Staging only first, allowlisted accounts (`ALLOWED_GITHUB_LOGINS`), with an owner-controlled private test
   repository and no customer code.

## 8. Test plan

- Fixture private repo in `test/ghfakes.js` (`alice/secret` already exists as `private: true`): connect, link,
  review, export, revoke, delete; assert storage keys at every step.
- Log hygiene: run the private flow with `console` spied; assert no diff line text appears.
- CLI: unit tests for the binding computation against a fixture git repo; parity test with the web export.
- UI: the "Private" label on repo rows and review headers; retention setting; delete flows with confirmation.

## 9. Owner decisions (decided in 11420; see section 11)

- **P1** Offer private repositories at all, and to whom first (allowlist, plan tier).
- **P2** Default diff retention for private repos (proposal: 7 days) and whether public repos get one too.
- **P3** Whether private code may ever be sent to a model (extends D2), and on which inference path (D1).
- **P4** Org installations: allowed in the first release or personal accounts only.
- **P5** Whether the CLI may upload diffs (off by default in this design) for teams that want web-side quotes.

## 10. Open risks

- Point-in-time recovery means "deleted" data can persist at the provider for up to about a month.
- Membership cache (≤ 5 min) leaves a short window after revocation; the design deletes diffs on the next
  check, not instantly.
- Org policy variance (SAML-protected orgs, IP allowlists) may block installation tokens; the error must say
  so plainly rather than fall back to user tokens.
- A local CLI can be modified by its user; uploaded findings stay labelled as self-reported.

## 11. Decisions P1–P5 (KAN-149 11420) and how they are implemented

Delegated owner decisions, recorded verbatim in substance:

| # | Decision | Where it lives |
|---|---|---|
| P1 | Invite-only **personal** private-repo pilot, for **explicitly selected repositories**, after the public beta. No public plan entitlement yet. | `privateAccess()`: `pilot.invited` (GitHub logins) and `pilot.selected[login]` (GitHub repo ids). Anything else → `private_repo_unsupported`. |
| P2 | Private diff retention **at most 7 days from ingestion**, earlier on reset, disconnect or delete. Deletion covers excerpts, caches, jobs, backups/rollback paths and derived copies. Public retention unchanged. Deletion is promised only with proof. | `privateRetention()`, `stripExcerpts()`, `privateDeletionPlan()`, `deletionProof()`. |
| P3 | Private code stays out of models, **including prompts, paths and metadata**, for the pilot. | `modelEgressAllowed()` (false for any private repo, with no pilot override), `modelInputLeaks()`. |
| P4 | No org installations in the pilot. | `privateAccess()` requires `account_type === "User"` and the installation account to be the signed-in login. |
| P5 | CLI diff upload off; local review stays local. | `CLI_DIFF_UPLOAD = false`; `cliUploadPlan()` uploads **nothing** for a private repo, and digests plus slim findings (file, line, kind, criterion id) for a public one. |

Activation conditions (11420): design and fakes only until permission review, deletion and isolation tests,
disclosures, and a **separate activation approval**. No access expansion.

### 11.1 Today (built in this slice)

- `worker/private-policy.js` is the **single gate**. Every refusal site in `worker/github.js` and
  `worker/domain.js` calls `isPrivate()` / `privateRefused()`; a test scans `worker/` and fails if any other file
  reads `.private` or `visibility`.
- The worker only ever uses `DISABLED_PILOT` (`enabled: false`, frozen). `pilotConfig(env)` ignores `env`: no
  environment variable can turn private access on, and a test sets several plausible ones to prove it. Enabling
  is a reviewed code change.
- **Explicit public evidence only (senior 11440).** `visibilityOf()` returns `public` only for
  `private === false` **and** `visibility === "public"` (exact lowercase string). `private === true` with
  `visibility` `private`/`internal` is a *confirmed* private/internal repository. Everything else (absent fields,
  `null`, wrong types, unknown or differently cased strings, contradictions such as `private: false` with
  `visibility: "private"` or `private: true` with `visibility: "public"`) is `unconfirmed` and refused like a private
  repository. GitHub's REST repository objects (`GET /repos/{o}/{r}`, installation repository lists, a pull
  request's `base.repo`) and webhook `repository` objects all carry both `private` and `visibility`; a public
  repository is `"private": false, "visibility": "public"`, so legitimate public flows are unchanged.
  The earlier rule (private only if `private` was truthy or `visibility` said private/internal) treated `{}`,
  `{private: null}` and `{visibility: "unknown"}` as public and model-eligible; the senior reproduced that in 11440.
- Normalized records keep the evidence: the installation-list cache and slimmed webhooks store
  `normalizeVisibility()` (`private` boolean plus `visibility` = `public`/`private`/`internal`/`unconfirmed`), so
  re-checking a normalized record gives the same answer as GitHub's object. A webhook without explicit public
  evidence is skipped (`noop`, reason `visibility_unconfirmed`, nothing written); the next inbox refresh re-reads.
- **Q3:** `internal` is restricted and never eligible for the personal pilot (`privateAccess` rule
  `internal_restricted`, even when selected in an enabled pilot fixture). **Q1:** for anything not explicitly
  public the CLI uploads nothing: no diff, no digests, no binding metadata, no findings.
- Refusal stays the existing closed-set code `422 private_repo_unsupported` (webhooks: `noop`, nothing written;
  `POST /api/repos` for a repo outside the user's installations keeps `404 repo_not_found` so it does not
  confirm that a private repo exists). No new error codes. The installations API adds a `visibility` field to each
  repository (`private` stays a boolean and is `true` for anything not explicitly public).
- Tests: `test/kan149-private-guards.test.js` (fake GitHub, every ingestion path, no storage write of a refused
  repo's name or PR title), `test/kan149-private-policy.test.js` (pure P1–P5 fixtures) and
  `test/kan149-11440-visibility.test.js` (14 not-explicitly-public shapes on every ingestion path, normalized records,
  token routing, Q1, Q3).

### 11.1a Loss of public visibility (senior 11440 Q2, built; separate from the classification fix)

- **Confirmed loss** = GitHub says, consistently, `private: true` with `visibility` `private` or `internal`, on the
  installation recheck (`verifyRepo`, before every protected route, inbox refresh and automatic re-review), a
  `pull_request` webhook, or the inbox PR list (every PR's `base.repo`, also for repos added by name).
- On a confirmed loss the repository is **quarantined** at once (status `quarantined`): every review route (read,
  diff, export, export.json, the model route, decisions, evidence, publish), re-review, new reviews, links, imports,
  inbox refresh and webhooks are refused with `403 repo_access_revoked`; queued jobs are cancelled and the alarm
  runs none; the repo's inbox entries are hidden. Deleting a review stays allowed.
- An **auditable purge** is queued in `github.purge_queue` (trigger `visibility_lost`, `status: queued`,
  `live_deletion: false`) listing review ids, job ids, inbox keys and request links, and covering diffs, reviews,
  jobs, inbox entries, request links, `legacy_state_v1` and retained `rollback_state_v1:*` copies. Events
  `repo.quarantined` and `purge.queued` record it. **No live deletion is approved, so the worker never executes the
  queue**; `test/kan149-11440-lifecycle.test.js` runs the plan on a copy of fake storage and checks
  `deletionProof` and that no copy of the code remains.
- **Not a confirmed loss:** a failed or rate-limited lookup, or an incomplete/contradictory payload. Processing is
  blocked (`502`/`503`/`422`) and nothing is quarantined, queued or deleted; access returns when GitHub answers
  with explicit public evidence.
- The two open points above were ruled in 11459 (section 11.1b).

### 11.1b Senior 11459 rulings (built)

- **(a) Reconnect.** A quarantined record is never reactivated and stays inaccessible. `POST /api/github/repos` and
  `POST /api/repos` answer `409 conflict` for a quarantined repository unless the body says `reconnect: true` **and**
  every purge entry queued for it has status `completed` (set only by a separately approved executor; the worker
  never sets it, so today a reconnect is not possible live) **and** GitHub confirms explicit public visibility in
  that same call. A reconnect makes a fresh record (new id) with the same immutable `github_repo_id`,
  `generation` = previous + 1 and `previous_repo_id`. Content the old purge captured stays unavailable. An old purge
  cannot reach new data: `quarantine.js purgeScope()` limits it to the ids it captured, inbox entries still owned by
  the old record, and rollback copies up to `queued_at` (`privateDeletionPlan(..., { rollback_until })`); a later
  generation's inbox entry replaces, never merges into, an older record's entry. Repos added by name now record
  `github_repo_id`.
- **(b) Projections.** `worker/quarantine.js` (pure, also loaded by the mock API) works out what is restricted: the
  quarantined (and, since 11622, revoked, removed or suspended; section 11.1d) record's requests (by `repo_id`, or imported from one of its PRs), every link to a held name or
  captured by a purge, their reviews and jobs. Every route touching them answers a generic `403
  repo_access_revoked` (generic text, no names; since 11622 "Repository unavailable or identity changed…"). Reads answer from `visibleState()`: request
  lists and detail, review lists, review pages, exports, events, overview, Insights, policies and the inbox leave
  them out, with counts computed without them; mixed requests keep their other links. Write responses carrying a
  request drop restricted links. `/api/repos` still lists the quarantined record with its status. The browser drops
  cached PR descriptions and the search index on that 403, and shows an "Unavailable" placeholder.
- **(c) Repos added by name** are rechecked with `GET /repos/{owner}/{repo}` (private, visibility, id) at content
  access (review routes, request detail), ingestion (links, imports, new reviews, re-reviews, inbox refresh), job
  execution (queued refresh jobs, automatic jobs) and the model route; one lookup per repository per request.
  Confirmed private/internal quarantines; incomplete evidence → 422; another repository id under the name → 403;
  404, 5xx, unreachable, rate limited → blocked with that error. None of these quarantine, queue or delete.
- **(d) Deletion stays disabled.** `PURGE_EXECUTION_ENABLED = false`, `purgeExecutionAllowed(env)` ignores env; purge
  entries carry `execution: "disabled"` and `approval: "separate_approval_required"`; no worker module references the
  plan/scope/proof functions (source-scan test). Fixture purges run on copies of fake storage only.


### 11.1c Senior 11469 identity rulings (built)

- **Identity before anything else.** For a repository added by name, `github.js lookupNamed` uses GitHub's answer to
  `GET /repos/{owner}/{repo}` only when its `id` is a positive safe integer **equal** to the stored `github_repo_id`.
  That is checked before any visibility decision, persistence, quarantine or queueing; the lookup never binds or
  writes an id. Absent or malformed id (missing, `null`, `0`, negative, fractional, string, above
  `Number.MAX_SAFE_INTEGER`) -> `502 github_error`; another id -> `403 repo_access_revoked`. Either way the record,
  its jobs and the purge queue are unchanged. Only a private/internal answer for the stored id quarantines, and the
  purge entry carries that id. The senior's two cases are reproduced exactly in `test/kan149-11469-identity.test.js`.
- **Initial add and reconnect** (`domain.js addRepo`) need a valid id before the visibility check, or nothing is
  stored (502). A reconnect whose id differs from the quarantined record's is `409 conflict`.
- **Older records with no trustworthy binding.** A `github-public` record stored before the id was recorded has no
  `github_repo_id`. It is never bound on first use and never quarantined on an answer that cannot be tied to it:
  every content boundary answers `403 repo_access_revoked` ("added before Cadence recorded which GitHub repository it
  is. Add it again from Repositories to confirm it."). A bound record is never rebound.
- **Re-adding an older record (senior 11475).** Today's id is never assigned to an unverified older record on its
  name alone (the name can change hands). Adding the name again, on explicit public evidence with a valid id, creates
  a FRESH `github-public` record for that id; connecting it through the GitHub App does the same (`github-app`). The
  older record is marked `status:"superseded"` and kept (nothing deleted): it never gets an id, is never matched by
  name again (add, import, PR-link resolution, App connect, inbox) and answers `403 repo_access_revoked` with no
  GitHub call. At that moment every link that belonged to it (request `repo_id`) or to its name is pinned to it
  (`link.repo_ref`), so old reviews, exports, re-reviews and queued jobs never resolve by name to the fresh record;
  a new link on a request filed under it is refused too. This holds across a reload (it is stored state). The add
  answer carries `notice` ("added again as a new connection … earlier history is unavailable … Nothing was
  deleted."), shown as a toast; the Repositories row shows "Earlier history unavailable". A private or id-less
  answer changes nothing. Restoring old history needs independent, trustworthy identity evidence (not built).
- **Similar paths audited.** Installation recheck and webhooks already match by id (`verifyRepo` finds the
  installation repository by `github_repo_id`; `pull_request` deliveries by `repository.id`; installation lists drop
  items without a positive id). Changed: `connectRepo` refuses (409) to rebind an existing record to another id, and
  the PR-list read (`listPulls`) refuses (403, nothing ingested, quarantined or queued) when a list item's base
  repository carries an id other than the stored one; items without an id rely on the identity check made just
  before in the same request.
- **Follow-up (not built, per 11469).** PR links to repositories that are not in the repository registry, and list
  freshness. Requirements recorded for it: fresh public identity from GitHub before serving stored review content
  or sending it to a model for a link outside the registry; stored list results are never presented as fresh
  visibility proof (list routes answer from stored state and say nothing about current visibility).

### 11.1d Revoked, removed and suspended App records (KAN-146 11622, 2027-01-01, built)

S9 on RC3 staging showed that after the App was uninstalled, the request text, review findings and file names of a
still-public sandbox repository were readable in the workspace. Once the installation is gone, Cadence can no longer
use it to establish continued access, so the senior ruled option (b):

- **Scope.** A GitHub App record whose status is `revoked` (App uninstalled, or the installation no longer listed
  for the user), `removed` (taken out of the installation) or `suspended` (installation suspended; held while
  suspended and restored by the unsuspend event) is held exactly like a quarantined record: `quarantine.js
  restrictedSets()` treats these statuses as held.
- **From the first read after the status change** (webhook or the per-route installation recheck), server-side:
  request and review detail, re-review, both exports, the diff, the model route and jobs answer `403
  repo_access_revoked`; request and review lists, search, counts, overview, inbox, activity/events, Insights and
  file metadata (findings, `diff_stats`) leave that content out. Unrelated active records are unaffected.
- **History is kept.** Nothing is purged or queued for deletion; stored requests, links and reviews stay as they
  were.
- **No fallback, no rebinding.** Adding the same name by hand returns the held record unchanged (still held, no new
  record); a link or record is never rebound to another GitHub id (11469); a later private status or a same-name
  replacement leaves the history withheld.
- **Restore.** Only an explicit reconnect through the App (`POST /api/github/repos`, or an add that resolves to an
  installation) restores access: it uses a fresh installation list, requires the repository to be public
  (`privateRefused`) and matches the record's stored `github_repo_id` (another id → `409`). The same record returns
  to `active`. Reinstalling the App by itself restores nothing.
- **Unchanged.** Quarantined and superseded records stay blocked under 11.1b and 11475.
- **Workspace view.** `/api/repos` and the Repositories page keep the record with its status, reason and a recovery
  hint ("Reconnect it from Repositories"); nothing else about its content is shown. The record's own status event
  may name it (accepted within the authorized workspace, 11622).
- **Copy.** The generic withheld message is "Repository unavailable or identity changed…" (11622 copy fix), replacing
  text that said the repository "is no longer public", which was wrong for uninstall and identity replacement.
- **Tests.** `test/kan146-s9-revoked.test.js` and `test/kan146-s9-11622.test.js` (red on RC3 `4f46d6e`, green on the fix): uninstall and individual
  removal, first read and reload, later private status, same-name replacement, legacy links, by-name add, explicit
  reconnect, and an unrelated visible control.
- **Quarantine and supersede are terminal (KAN-146 11628).** Uninstall, removal, suspend and unsuspend never
  overwrite a `quarantined` or `superseded` status (`setRepoStatus` guard). A record whose status an older build
  overwrote after its disposition was queued still counts as quarantine-held (`quarantineHeld`: the queued purge entry
  names it), so App connect applies `heldRecords`/`reconnectDecision` and makes a fresh generation; the held record is
  never reactivated. Removal updates every binding of the removed GitHub id, so the current binding is reached even
  when a held historical record shares the id. Unsuspend restores only records still `suspended` (senior accepted;
  the usual fresh public and same-id checks run before content is served). Tests: `test/kan146-11628-lifecycle.test.js`.
### 11.2 Data handling for the pilot (design)

**Stored for a private repo** (same records as public, plus): `repos[].private = true`, `ingested_at` on every
`diff:` and on every review that quotes code.

**Never stored**: PR bodies (already display-only), file contents outside the diff, anything from a repository
that is not explicitly selected (webhooks for unselected private repos are `noop` before any write).

**Retention (P2).** `private_diff_retention_days` per workspace, integer 1–7, default 7; any other value means 7.
The clock starts at **ingestion** (the diff fetch), not at review time, and is never extended by a re-review: a
re-review is a new ingestion with its own clock. An unknown ingestion time counts as expired. A DO alarm runs
`privateDeletionPlan(keys, {trigger: "retention_expired"})`: `diff:<id>` and the repo's `job:<id>` are deleted,
`rev:<id>` is rewritten through `stripExcerpts()` (citation `quote` text removed wherever nested; prose findings,
file and line stay), and the review shows "diff expired". Public repositories keep today's retention.

**Derived copies.** Citation quotes in reviews, re-review prior citations, AI records (none for private: P3),
queued jobs, the in-memory diff cache (`KEEP_DIFFS`, dropped on the same request), exports (user downloads, not
stored), `legacy_state_v1` and `rollback_state_v1:*` (whole blobs that cannot be edited, so any private deletion
deletes them). The provider's point-in-time recovery window (up to about 30 days) is outside Cadence's control
and must be in the disclosure; it is the reason "deleted" is worded "deleted from Cadence storage".

**Earlier deletion triggers.** `review_deleted`, `request_deleted`, `repo_disconnected`, `repo_access_revoked`
(membership check or webhook), `workspace_reset`, `account_deleted`. Each runs the plan for that scope; all but
`retention_expired` delete the review records too.

**Proof before promise.** `privateDeletionPlan()` classifies every storage key; any key it does not recognise makes
`can_promise: false` and the UI must not say "deleted". After the delete, `deletionProof(keysAfter, plan)` must
return `proven: true` (no planned key remains, no rewritten record still quotes code) before the activity log
records "deleted". Tests enumerate storage after each trigger against an allowlist (as the reset test does).

**Redaction and models (P3).** No model call for a private repository, whatever the AI switches say: the AI route
checks `modelEgressAllowed(repo)` server-side before admission, and the draft flow refuses a request bound to a
private repo. Defence in depth: before any provider call, `modelInputLeaks(prompt, markers)` with the workspace's
private repo names, file paths, PR titles and cited lines must return `[]`, else the call is refused with an
existing closed-set code. Logs keep the closed-set codes only (`worker/log.js`); a pilot test spies `console` and
asserts no private marker appears.

**Permissions (P1, P4).** GitHub App scopes unchanged (Metadata, Contents, Pull requests: read). Private access
only through an installation on the signed-in user's **personal** account, never via the user OAuth token alone
(`installationFor()` already skips private repos), never an org installation, never a suspended installation.
Membership re-check (≤ 5 min cache) runs on every protected action; loss of access triggers
`repo_access_revoked` deletion.

**Consent and disclosure.** Before the first private connect: a one-time consent screen per repository naming
the repository, what is stored, the retention chosen (≤ 7 days), that no model sees it, that the CLI keeps
private reviews local, the backup window, and how to delete. Consent is recorded as `{repo_id, version of the
disclosure text, at}` in the workspace; changing the disclosure text requires new consent. Privacy policy and
terms updated and owner-reviewed before activation.

**Audit.** Activity events (no code, no paths): `private.consented`, `private.connected`, `private.diff_ingested`
(review id, ingestion time), `private.diff_expired`, `private.deleted` (trigger, key count, `proven`),
`private.refused` (closed-set code only). Events are capped like today's and are themselves deleted on
`account_deleted`.

**CLI (P5).** `qb cadence check` on a private repository runs entirely locally and uploads nothing, not even the
binding. On a public repository it may upload the binding and slim findings; never the diff (`CLI_DIFF_UPLOAD`
stays false; turning it on would need a new decision).

### 11.3 What activation would need (none of it done)

1. Permission review of the App on a personal account with one owner-controlled private test repository.
2. Retention alarm, deletion triggers and `deletionProof` wired, with storage-enumeration tests per trigger.
3. Cross-workspace isolation tests with a private fixture (user B cannot read user A's private review by id).
4. Server-side P3 check in the AI and draft routes plus the `modelInputLeaks` pre-flight, tested with AI on in a
   fake provider.
5. Consent screen, disclosure text, privacy policy update, owner review.
6. A code change replacing `DISABLED_PILOT` for staging only, with the invited logins and selected repo ids, and
   the **separate activation approval** recorded on KAN-149.
