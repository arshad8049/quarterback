# Quarterback Cadence — deploy runbook (staging and production)

Status: **production launch NOT approved.** Target: `cadence.quarterbackdev.com` on 27 Dec (KAN-131/146).
Nothing in this file has been run against production. Run the production section only after every
precondition below is ticked, and log each step on Jira (KAN-131 plus the child card).

All commands run from `cadence/` in a clean checkout of the commit being released. The build is
reproducible: no bundler and no npm dependencies; wrangler uploads `worker/` and `public/` as committed.
`npx wrangler` uses the wrangler already on the deploying machine; do not add dependencies for a deploy.

| | Staging | Production |
|---|---|---|
| Worker name | `cadence-staging` | `cadence` |
| URL | https://cadence-staging.velorallc.workers.dev | https://cadence.quarterbackdev.com (after the custom-domain step) |
| `CADENCE_ENV` | `staging` | `production` |
| `FIXTURES` | `on` | `off` (never changed) |
| `AI_APPROVED` | not set | not set until the owner approves paid inference |
| Durable Object | `WORKSPACE` → `Workspace` (own namespace) | `WORKSPACE` → `Workspace` (own namespace; no data shared with staging) |
| UI badge | "Staging" | none ("Production" in Settings) |

---

## A0. Staging access (KAN-132 senior 11176)

Staging is restricted to invited testers before real data, authentication secrets or live integrations are used there.

- Who can sign in: the GitHub logins in `ALLOWED_GITHUB_LOGINS` under `[env.staging.vars]` in `cadence/wrangler.toml`
  (comma-separated, case-insensitive). Everyone else gets "This staging environment is restricted to invited testers." and
  stays a demo-only guest (no GitHub, no AI). An empty or missing list on staging means nobody can sign in.
- Add a tester (owner): append their GitHub login, e.g. `ALLOWED_GITHUB_LOGINS = "arshad8049,their-login"`, commit, then
  redeploy staging (section A, step 2 below). Check: `curl -s $H/api/session` shows `"access":"restricted"`; the tester signs in.
- Remove a tester: delete the login and redeploy. Their existing session is rejected on their next request (treated as guest).
  Their stored workspace is kept, not deleted.
- Do not set the list with `wrangler secret put` or the dashboard alone: the next `wrangler deploy` replaces dashboard vars
  with wrangler.toml. Keep wrangler.toml the source of truth.
- Recommended additional layer (owner-managed): put Cloudflare Access (Zero Trust → Access → Applications → self-hosted,
  `cadence-staging.velorallc.workers.dev`) in front of staging with an email/GitHub policy for the same testers. Exempt
  `/api/github/webhook` (a bypass policy on that path) so GitHub can still deliver signed webhooks. This sits in front of the
  allowlist; it does not replace it.

## A. Staging runbook

1. Tests green locally and on CI for the commit (Node 20, 22 and 24):
   ```
   node --test test/*.test.js
   ```
   Check the `cadence` workflow on the PR head, not just a local run.
2. Deploy:
   ```
   CLOUDFLARE_ACCOUNT_ID=<owner account> npx wrangler deploy --env staging --var REVISION:$(git rev-parse --short HEAD)
   ```
3. Smoke checks (expected results in brackets):
   ```
   H=https://cadence-staging.velorallc.workers.dev
   curl -s $H/api/health                         # {"ok":true,"service":"quarterback-cadence","env":"staging","revision":"<sha>","schema_version":1}
   curl -si $H/api/session | grep -i set-cookie  # cad_ws=...; HttpOnly; Secure; SameSite=Lax
   curl -s -X POST $H/api/fixtures/seed          # {"ok":true}  (fixtures are on in staging)
   curl -s $H/api/session | grep -o '"access":"[a-z]*"'   # "access":"restricted" (A0)
   curl -sI $H/auth/github/login | grep -i location        # github.com/login/oauth/authorize… (sign-in on) — only listed logins get a session
   curl -sI $H/ | grep -iE 'content-security-policy|x-frame-options|x-content-type-options|referrer-policy'
   ```
   Then open the URL in a browser: the "Staging" badge shows, and the browser tests pass:
   `CADENCE_URL=$H node test-ui/ui.test.cjs`.
4. Rollback:
   ```
   npx wrangler deployments list --env staging
   npx wrangler rollback <version-id> --env staging
   curl -s $H/api/health                         # revision is the previous one
   ```
   Durable Object data is kept across rollbacks; `schema_version` guards future migrations.
   Storage format 2 (KAN-142): a Worker from before format 2 shows migrated workspaces as an empty
   "Workspace (newer storage format)" and deletes nothing; roll forward to see them (CONTRACT.md "Storage" → Rollback).

---

## B. Production launch day

### B1. Preconditions (all must be ticked; stop if any is not)

- [ ] **Senior review done**: the bulk review of the release commit is approved on Jira, and every
      correction the senior posted since the plan was written is reconciled with this runbook.
- [ ] **Owner go**: the owner's written "go" for production, on Jira, naming the commit SHA.
- [ ] **Staging passed** section A on the same commit, including the browser tests.
- [ ] **Release test done** (`docs/RELEASE-TEST.md`) with results recorded.
- [ ] **Secrets set** for `--env production` (names only here; values never go in git, chat or Jira).
      Set each with `npx wrangler secret put <NAME> --env production`, and only once the feature that
      reads it is merged and approved. Confirm the names against the merged code before launch:
  - `GITHUB_APP_ID`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_PRIVATE_KEY` (PKCS#8),
    `GITHUB_WEBHOOK_SECRET` (GitHub App + sign-in, KAN-135/138)
  - `SESSION_SECRET` (signs session cookies, KAN-135)
  - `ANTHROPIC_API_KEY` (only after the owner approves paid inference; also needs var `AI_APPROVED=yes` and caps)
  - Check: `npx wrangler secret list --env production` shows exactly the expected names.
- [ ] **Caps written** (KAN-132): the spending caps and who may raise them are written on Jira, and set
      where the provider allows it (Cloudflare usage notifications; Anthropic workspace spend limit
      before any `ANTHROPIC_API_KEY` is set).
- [ ] **Domain in account**: the `quarterbackdev.com` zone is active in the same Cloudflare account
      as the Worker, and no existing DNS record named `cadence` conflicts.
- [ ] **Terms and Privacy** (`public/legal/`) approved by the owner, or the launch explicitly accepts
      them as drafts. They are not linked from the app until approved.
- [ ] **Config check**: `node --test test/config.test.js` passes (production has `FIXTURES = "off"`,
      no `AI_APPROVED`, its own Durable Object binding, no secrets in vars).

### B2. Deploy

```
git rev-parse HEAD                    # must equal the SHA in the owner's go
git status --short                    # must be empty
node --test test/*.test.js
CLOUDFLARE_ACCOUNT_ID=<owner account> npx wrangler deploy --env production --var REVISION:$(git rev-parse --short HEAD)
```

The first production deploy applies migration `v1` (`new_sqlite_classes = ["Workspace"]`) to the new
`cadence` Worker; wrangler's output should list it. Never pass `--var FIXTURES:on` or `--var AI_APPROVED:...`
to a production deploy.

Until the custom-domain step, the Worker is reachable on its workers.dev address
(`https://cadence.velorallc.workers.dev`). Decide on launch day whether to keep it; to turn it off
set `workers_dev = false` under `[env.production]` and redeploy, or use the dashboard
(Workers & Pages → cadence → Settings → Domains & Routes → workers.dev → Disable).

### B3. Smoke checks (production)

```
H=https://cadence.velorallc.workers.dev          # then repeat with https://cadence.quarterbackdev.com after B4
curl -s $H/api/health
#   expect {"ok":true,"service":"quarterback-cadence","env":"production","revision":"<released sha>","schema_version":1}
curl -si $H/api/session
#   expect 200, Set-Cookie: cad_ws=<32 hex>; HttpOnly; Secure; SameSite=Lax; and "fixtures_enabled":false
curl -si -X POST $H/api/fixtures/seed
#   expect 403 and {"error":{"code":"fixtures_disabled",...}}
curl -sI $H/ | grep -iE 'content-security-policy|x-frame-options|x-content-type-options|referrer-policy'
#   expect CSP with frame-ancestors 'none', X-Frame-Options: DENY, X-Content-Type-Options: nosniff, Referrer-Policy: no-referrer
curl -sI $H/api/health | grep -iE 'cache-control|content-security-policy'
#   expect Cache-Control: no-store and default-src 'none'
curl -sIL $H/legal/terms.html | grep -iE '^HTTP|content-type'
#   expect a final 200 text/html (static assets may redirect to /legal/terms first)
```

In a browser: no "Staging" badge; Settings shows Environment "Production" with the released revision;
there is no fixture data and no way to seed it; "New request" → approve → link a real public PR works.
Any failure: go to B5 (rollback) before investigating.

### B4. Custom domain (only after B3 passes)

Dashboard path: **Workers & Pages → cadence → Settings → Domains & Routes → Add → Custom domain →
`cadence.quarterbackdev.com` → Add domain.** Cloudflare creates the DNS record and certificate; wait
until the domain shows Active, then repeat B3 against `https://cadence.quarterbackdev.com`.

In the same launch-day commit, uncomment the line in `wrangler.toml` so the config matches what is
live, and update `test/config.test.js` (it asserts no routes before launch):
```
routes = [ { pattern = "cadence.quarterbackdev.com", custom_domain = true } ]
```
After the next deploy, confirm the domain is still attached and still Active.

### B5. Rollback

```
npx wrangler deployments list --env production
npx wrangler rollback <previous-version-id> --env production
curl -s https://cadence.quarterbackdev.com/api/health     # revision is the previous one
```
Durable Object data is kept across rollbacks. A Worker from before storage format 2 (KAN-142) shows migrated workspaces as an
empty "Workspace (newer storage format)" and deletes nothing: roll forward to see them (CONTRACT.md "Storage" → Rollback).
If there is no good previous version (first launch),
remove the custom domain instead (dashboard: Workers & Pages → cadence → Settings → Domains & Routes →
the domain → Remove) so the public address stops serving. **Never run `wrangler delete` on
production**: it removes the Worker and its Durable Object data.

### B6. Kill switches

| What | How | Effect |
|---|---|---|
| Stop AI (paid inference) | Set `AI_APPROVED` to anything other than the approved value, e.g. dashboard: Workers & Pages → cadence → Settings → Variables and Secrets → `AI_APPROVED` = `off` → Deploy; or delete the variable | The Worker treats AI as not approved and makes no model calls (as specified for the AI work; confirm against the merged code before launch). Optionally also revoke the key: `npx wrangler secret delete ANTHROPIC_API_KEY --env production` and disable it in the Anthropic console. |
| Fixtures | `FIXTURES` stays `off` in production; never change it | `/api/fixtures/seed` and fixture PR links return 403 `fixtures_disabled` |
| GitHub access | Rotate or delete `GITHUB_CLIENT_SECRET` (after KAN-135); before that, GitHub access is public unauthenticated REST only | Sign-in stops; existing data stays readable |
| Whole service | Remove the custom domain (B5), and disable workers.dev | Public addresses stop serving; data is kept |

After any kill switch: confirm with B3, post what was done and when on Jira.

### B7. Incident contacts (placeholders; fill in before launch)

| Role | Contact |
|---|---|
| Owner (go / no-go, kill switches) | `<owner contact — to be filled in by the owner>` |
| Senior reviewer | `<senior contact — Jira mention>` |
| On-call engineer | `<on-call contact>` |
| Cloudflare account admin | `<account admin>` |
| Public contact for users | `<support address on quarterbackdev.com — to be created>` |

Do not put personal email addresses in this file; use role addresses or Jira mentions.
