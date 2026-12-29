# KAN-148 · Team roles (design and test matrix, slice 1)

Status: **model and tests only.** This follows the delegated decision in KAN-148 comment 11419: "design and test
matrix first. No access change now." `worker/teams.js` is a pure permission model. No route, job, export or
analytics path imports it yet, so this slice changes nothing anyone can do in staging or production.
`test/team-roles.test.js` is the executable test matrix the enforcement slice must keep green.

## 1. What 11419 decided

| 11419 clause | Where it lives |
|---|---|
| Team = an explicitly created shared Cadence workspace with named GitHub identities and selected repos | `createTeam`, `addMember`, `addRepo` (sections 2–3) |
| No implicit membership by domain or repo visibility | `authorize` looks up members by GitHub uid only; tests "no implicit membership" |
| Three roles in the first version | `ROLES = owner, reviewer, viewer` |
| Owner controls membership, access, policies, retention and deletion | Owner-only actions: `members.manage`, `repos.manage`, `policy.write`, `data.delete`, `workspace.delete` |
| Reviewer creates and approves requests, reviews, decides and exports within assigned repos | `request.*`, `review.run`, `review.decide`, `export.raw`, all repo-scoped |
| Viewer reads assigned sanitized reviews and Insights only; no raw export, no mutations | Viewer has `review.read_sanitized`, `insights.read` and read-only shell actions |
| Every role requires current underlying repo authorization | Every repo-scoped check calls the injected `repoAccess(uid, repo)` and fails closed, **owner included** |
| Enforce server-side across URLs, jobs, exports and analytics | `actionFor` (URLs and exports), `authorizeJob` (jobs), `visibleRepos` (analytics) |
| Test revocation, cross-workspace denial, last-owner protection and audit attribution | Test sections 3, 5, 6 and 8 |
| Personal workspaces stay isolated, no automatic migration | `personalWorkspace`: only its owner, members refused (`409 personal_workspace`), no migrate function |

## 2. Model

```
team workspace = { id: "team_<12 base32>", kind: "team", name, created_at,
                   repos: ["owner/name", ...],                    // selected by an owner, at most 50
                   members: [{ uid, login, role, repos, added_at, added_by }],   // at most 25
                   audit: [{ type, at, by_uid, by_login, ...target }] }          // newest 200 kept
personal workspace = { id, kind: "personal", owner_uid, owner_login }           // today's workspaces
```

- **Identity is the GitHub numeric user id** (`session.uid`, the same key that names a personal workspace today).
  The login is stored for display only. A login rename keeps membership, and someone who takes over an old login
  gains nothing.
- **Owners cover every team repo.** Reviewers and viewers cover only their assigned repos that are still team repos.
  A repo the owner adds is assigned to nobody until the owner assigns it.
- All model functions return `{ ok: true, ws }` or `{ ok: false, status, code, reason? }` and never mutate their
  input.

## 3. Decision order in `authorize(ws, principal, action, { workspace_id, repo, repoAccess })`

1. Personal workspace: only `owner_uid`, else `404 not_found` (`not_a_member`). Today's checks apply unchanged.
2. Principal is a member by uid, else `404 not_found` (`not_a_member`). Non-members never learn the team exists.
3. The resource belongs to this workspace (`workspace_id === ws.id`, and a missing id is never assumed local),
   else `404 not_found` (`wrong_workspace`).
4. The role allows the action, else `403 role_forbidden`. An unknown action is refused the same way.
5. For repo-scoped actions: a repo is given (`400 invalid_input` otherwise). It is in the member's scope, else
   `404 not_found` (`repo_not_assigned`). `repoAccess(uid, repo)` answers `read`, `write` or `admin`. Any other
   answer, a throw or a missing checker gives `403 repo_access_revoked`.

Refusal codes are in the closed log-code set (`worker/log.js`). The new ones are `role_forbidden`, `not_a_member`,
`repo_not_assigned`, `wrong_workspace`, `last_owner` and `personal_workspace`.

## 4. Role × action matrix

| Action | Owner | Reviewer | Viewer | Repo-scoped | Routes (from `actionFor`) |
|---|---|---|---|---|---|
| `workspace.read` | ✓ | ✓ | ✓ | – | `GET /api/session`, `GET /api/overview` |
| `repos.read` | ✓ | ✓ | ✓ | list | `GET /api/repos` |
| `ai.status` | ✓ | ✓ | ✓ | – | `GET /api/ai` |
| `insights.read` | ✓ | ✓ | ✓ | list | `GET /api/insights` |
| `review.read_sanitized` | ✓ | ✓ | ✓ | ✓ | `GET /api/reviews`, `GET /api/reviews/:id` |
| `review.read_full` | ✓ | ✓ | ✗ | ✓ | *(reserved: the unsanitized review view)* |
| `request.read` | ✓ | ✓ | ✗ | ✓ | `GET /api/requests`, `GET /api/requests/:id` |
| `request.write` | ✓ | ✓ | ✗ | ✓ | `POST /api/requests`, versions, links, retro-link, imports, draft |
| `request.approve` | ✓ | ✓ | ✗ | ✓ | `POST /api/requests/:id/approve` |
| `review.run` | ✓ | ✓ | ✗ | ✓ | `POST /api/reviews`, rereview, `POST /api/reviews/:id/ai` |
| `review.decide` | ✓ | ✓ | ✗ | ✓ | `PUT …/items/:cid`, `POST …/evidence` |
| `export.raw` | ✓ | ✓ | ✗ | ✓ | `GET …/export`, `…/export.json`, `…/diff` |
| `events.read` | ✓ | ✓ | ✗ | list | `GET /api/events` |
| `inbox.read` | ✓ | ✓ | ✗ | list | `GET /api/inbox`, `POST /api/inbox/refresh` |
| `policy.read` | ✓ | ✓ | ✗ | list | `GET /api/policies` |
| `policy.write` | ✓ | ✗ | ✗ | ✓ | `PUT /api/policies/:o/:n`, `…/severity` |
| `repos.manage` | ✓ | ✗ | ✗ | – | `POST /api/repos`, `DELETE /api/repos/:id`, `/api/github/*` |
| `members.manage` | ✓ | ✗ | ✗ | – | *(slice 2 routes)* |
| `data.delete` | ✓ | ✗ | ✗ | ✓ | `DELETE /api/reviews/:id` |
| `workspace.delete` | ✓ | ✗ | ✗ | – | `POST /api/workspace/reset` |
| `github.publish` | ✓ | ✗ | ✗ | ✓ | `…/github-check(/preview)`, `…/github-comments(/preview)` (still behind the write flag) |
| `fixtures.use` | ✗ | ✗ | ✗ | – | `POST /api/fixtures/seed`, `…/push` (guest demo only) |

"list" means the route returns many records. The enforcement slice filters each record to
`visibleRepos(ws, principal, repoAccess)` instead of refusing the whole request. A test fails if any route the
worker serves has no row here (`11419 enforcement coverage`).

## 5. Jobs, exports and analytics

- **Jobs** (automatic re-review alarms, AI runs) carry `{ workspace_id, uid, action, repo }`. `authorizeJob`
  re-runs the full check when the job executes, not when it is queued, so a removal, downgrade, unassignment or
  lost GitHub access between enqueue and run stops the job.
- **Signed webhooks** act as `SYSTEM`. The system principal may only `review.run` on a current team repo. The
  GitHub App installation authorizes it, not a person. It cannot be a request principal, and no member can hold
  the uid `system` (uids are digits).
- **Exports**: `export`, `export.json` and the raw diff are all `export.raw`, so viewers never get them.
- **Analytics**: Insights, trends and Show first are computed only over `visibleRepos`, so denominators never
  include repos the reader cannot see.

## 6. Membership rules

- Only owners add or remove members, change roles, assign repos, and add or remove team repos.
- **Last-owner protection**: the last owner cannot be removed, demoted, or remove themselves (`409 last_owner`).
  With two owners either may step down.
- Removing a team repo drops it from every assignment.
- Input is validated: a numeric uid, a valid GitHub login, a known role, and assignments that are a subset of the
  team repos. A duplicate uid gives `409 conflict`. Past 25 members you get `409 limit_reached`.
- Every accepted change is appended to `audit` with the acting uid and login, the target and the time. Refused
  changes leave no entry.

## 7. Slices after this one (not started)

1. **Storage and enforcement behind a flag**: a team Durable Object, `authorize` called from the router for every
   `actionFor` route, list filtering, job re-checks, a real `repoAccess` backed by the user's GitHub token with a
   short cache, and the `members.manage` routes. All of it stays off in every environment until reviewed.
2. **Sanitized review view**: define exactly which fields a viewer receives. Proposed: no diff text, no evidence
   excerpts and no AI raw output. Assert it through the real review route.
3. **UI**: a team switcher, a members page (owner only), and role-aware buttons, with mock-server parity.
4. **Enablement**: an owner decision. No access change until then.

## 8. Decisions for senior review

1. Identity is the GitHub **uid**, not the login.
2. **Owners also need current repo authorization** for repo-scoped actions (read as "every role"). Workspace-level
   owner actions (membership, reset) do not.
3. The minimum GitHub level is **read** for every role. Should reviewers need `write`?
4. `github.publish` is **owner-only** (11419 does not list it for reviewers). It stays behind the existing write flag.
5. Viewers get **no requests, events, inbox or policies** directly. The sanitized review carries what they need.
6. In a team, every request must belong to a team repo, so it can be assigned. Unbound requests stay personal-only.
7. `fixtures.use` is refused for every team role.
8. Caps: 25 members, 50 repos, newest 200 audit entries.
