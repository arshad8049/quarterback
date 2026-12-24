# Quarterback Cadence — what a customer can do today vs at launch

As of 23 December 2026. Launch target: `cadence.quarterbackdev.com` — **production is on hold** (KAN-146: needs the
senior's approval of the release head, the owner's go naming the SHA, a production GitHub App and secrets, and the
monitoring/incident owners; see `RUNBOOK.md`).

## Today (staging: https://cadence-staging.velorallc.workers.dev)

Staging is a test environment for **invited testers**: sign-in with GitHub is live but restricted to the GitHub
logins in `ALLOWED_GITHUB_LOGINS` (the gate is being added in a separate change; until it is deployed, staging is
reachable by anyone with the URL). Everyone else gets a guest demo workspace.

| Can do | Notes |
|---|---|
| Open Cadence with no account (guest) | A disposable **demo workspace** per browser (cookie), sample data only, deleted after 24 h without a write. Guests cannot read real GitHub data: those actions answer 401 `sign_in_required` and make no GitHub call. |
| **Sign in with GitHub** (invited testers) | Staging GitHub App `quarterback-cadence`. A signed-in workspace survives a cookie clear; it is separate from the guest one. |
| Install the App and connect public repos | "Install on repositories" → the staging App; connected repos are read with the installation token, other public repos with the user's own token. Private repos are refused. |
| **New request**: write the request, criteria and exclusions before coding | Versions are immutable; editing creates the next version. |
| Approve a version | Pins what the change will be reviewed against. |
| Link a public GitHub PR to the approved version | Signed in only. |
| **Import a PR** for existing work | Always labelled "Retrospective — written after the change". |
| Review criterion by criterion next to the diff | Rule (heuristic) flags tied to criteria by keywords; human decisions with notes. |
| **AI review** (advisory) | **Approved for staging only**, for signed-in testers, with owner-set caps (per-user daily USD and review count, global daily and monthly USD); blocked at cap. Inputs are redacted first (CONTRACT.md "Redaction"). |
| **Re-review** after the PR head moves | A moved head marks the old review stale (`head_moved`, "PR head moved to …"); **Re-review** starts a review of the new head, carries tracked findings forward and marks the old one superseded. A new request version also makes reviews stale. Nothing is deleted. |
| Hand off a finding to an agent | Advisory brief built in the browser, redacted, copied to the clipboard; no request is sent. |
| Attach Quarterback evidence (`qb-review-evidence/1`) | Counts only when bound to the linked head/base. |
| Export a review | Text/JSON export with the request version digest and the diff sha256. |
| Try the labelled fixture demo | "Fixture" data on staging only. |

Demo repositories (public, for the release test): `arshad8049/cadence-demo-invoice` (PRs #1–#5) and
`arshad8049/cadence-demo-stock` (PR #1).

Not available today: sharing a workspace with someone else, private repos, writing to GitHub, running tests.

## At launch (production, if approved)

| Change from today | Status |
|---|---|
| Production address `cadence.quarterbackdev.com`, no "Staging" badge | Config prepared (`[env.production]`, no route); the route change waits on branch `kan146-launch-routes`, unmerged |
| Fixtures off: no demo data, seeding returns 403 | Prepared (`FIXTURES = "off"`, tested in `test/config.test.js`) |
| GitHub sign-in | Needs the **production** GitHub App (own callback and webhook; the staging App stays staging-only) and its six secrets set by the owner — not done |
| AI review | **Off** in production unless the owner approves paid inference for production (the staging approval does not extend); kill switch: delete the `AI_APPROVED` secret |
| Spending caps written and set | KAN-132 — precondition if AI is approved |
| Monitoring & incident owners | RUNBOOK B7 — all OWNER-TO-FILL; precondition |
| Beta Terms and Privacy notice | Drafts at `/legal/terms.html` and `/legal/privacy.html`; not linked from the app until the owner approves |
| Release test with fresh reviewers (JS and Python stacks) | Script in `RELEASE-TEST.md`; demo repos published |

Still not at launch: private repositories, writing to GitHub (comments, statuses), running a PR's
code, team workspaces, paid plans.
