# Quarterback Cadence — what a customer can do today vs at launch

As of 23 December 2026. Launch target: `cadence.quarterbackdev.com` on 27 December — **not approved yet**
(needs the senior review and the owner's go; see `RUNBOOK.md`).

## Today (staging: https://cadence-staging.velorallc.workers.dev)

| Can do | Notes |
|---|---|
| Open Cadence with no account | A random workspace per browser (cookie). Clearing cookies loses access to that workspace. |
| **New request**: write the request, criteria and exclusions before coding | Versions are immutable; editing creates the next version. |
| Approve a version | Pins what the change will be reviewed against. |
| Link a public GitHub PR to the approved version | Unauthenticated GitHub REST: public repos only, shared rate limit (`github_rate_limited` is explained in the UI). |
| **Import a PR** for existing work | Always labelled "Retrospective — written after the change". |
| Review criterion by criterion next to the diff | Rule (heuristic) flags tied to criteria by keywords; human decisions with notes. |
| See stale reviews | A new request version or a moved PR head marks older reviews stale; coverage is invalidated, nothing is deleted. |
| Attach Quarterback evidence (`qb-review-evidence/1`) | Counts only when bound to the linked head/base. |
| Export a review | Text export with the request version digest and the diff sha256. |
| Try the labelled fixture demo | "Fixture" data on staging only. |

Not available today: sign-in, sharing a workspace with someone else, private repos, AI review
(the UI shows "AI review not enabled on staging" and a labelled fixture example), running tests.

## At launch (production, if approved)

| Change from today | Status |
|---|---|
| Production address `cadence.quarterbackdev.com`, no "Staging" badge | Config prepared (`[env.production]`), not deployed |
| Fixtures off: no demo data, seeding returns 403 | Prepared (`FIXTURES = "off"`, tested in `test/config.test.js`) |
| GitHub sign-in so a workspace survives a cookie clear | KAN-135 — must be merged and reviewed before launch, or launch keeps cookie workspaces |
| Spending caps written and set | KAN-132 — precondition |
| Beta Terms and Privacy notice | Drafts at `/legal/terms.html` and `/legal/privacy.html`; not linked from the app until the owner approves |
| AI review | Stays **off** at launch unless the owner approves paid inference; kill switch `AI_APPROVED` |
| Release test with fresh reviewers (JS and Python stacks) | Script in `RELEASE-TEST.md`; demo repos prepared locally, not published |

Still not at launch: private repositories, writing to GitHub (comments, statuses), running a PR's
code, team workspaces, paid plans.
