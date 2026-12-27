# KAN-149 · Private repositories and developer workflows (design)

Status: **design only**. Nothing in this document is built unless it says "today". Cadence today serves **public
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
| Access revoked on GitHub but data still readable in Cadence | membership re-check ≤ 5 min; revoked repos refuse diff/export/AI | **design choice:** on revocation of a private repo, delete its stored diffs immediately (not only refuse); keep the request text (user's own words) unless the user deletes it |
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

## 9. Owner decisions needed (not decided here)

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
