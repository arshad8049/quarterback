# Quarterback Cadence — deploy runbook (staging and production)

Status: **restricted, AI-off production beta is live** (KAN-146 11414): release `bf75d74` (owner go and senior
clearance 11413) runs as Worker version `bcac427f-fafb-438f-9a1c-772405df11bf` at 100% on
`cadence.quarterbackdev.com` only. Rollback target: `09a80ac4-6b59-415a-9745-af120a31c95a` (`51ad541`; see B5a).
Sign-in is restricted to the owner-managed `ALLOWED_GITHUB_LOGINS` secret; AI, drafts and GitHub writes are off.
**Public signup is NOT approved**, and every further production change needs senior review and the owner's written
go naming the SHA (KAN-131/146). Log each production step on Jira (KAN-131 plus the child card). The go/hold gates
are listed in the KAN-146 go/hold checklist; this runbook is the procedure.

All commands run from `cadence/` in a clean checkout of the commit being released. The build is
reproducible: no bundler and no npm dependencies; wrangler uploads `worker/` and `public/` as committed.
`npx wrangler` uses the wrangler already on the deploying machine; do not add dependencies for a deploy.

## Environments (separate credentials and storage — senior comment KAN-132 11176)

Staging and production share **nothing**: different Worker, different Durable Object namespaces (no data shared),
different GitHub App, different secrets (every secret value is generated fresh for production, never copied from
staging), and different Anthropic key/caps if AI is ever approved for production. **The owner sets every secret
directly** in their own terminal with `npx wrangler secret put <NAME> --env <env>`; values never go in git, chat or Jira.

| | Staging | Production |
|---|---|---|
| Worker name | `cadence-staging` | `cadence` |
| URL | https://cadence-staging.velorallc.workers.dev | https://cadence.quarterbackdev.com (after the custom-domain step); `https://cadence.velorallc.workers.dev` before it |
| `CADENCE_ENV` | `staging` | `production` |
| `FIXTURES` | `on` | `off` (never changed) |
| Binding `WORKSPACE` | → `Workspace` DO (own namespace) | → `Workspace` DO (own namespace; no data shared with staging) |
| Binding `USAGE` | → `UsageLedger` DO (global AI usage ledger, own namespace) | → `UsageLedger` DO (own namespace) |
| Binding `ASSETS` | `public/` | `public/` |
| DO migrations | `v1` (`Workspace`) + `v2` (`UsageLedger`), applied | `v1` + `v2`, applied by the first deploy (inherited from the top level of `wrangler.toml`) |
| Sign-in | live; restricted to invited testers (`ALLOWED_GITHUB_LOGINS`, see below) | off until the production App and its six secrets exist |
| AI review | **off for the beta** (`beta_off`): `CADENCE_BETA_NO_AI = "yes"` is committed in `[env.staging.vars]` (KAN-146 11364), so no tester can run AI review even though the key, `AI_APPROVED` and caps are set as secrets (KAN-132 11179). Stays off until the owner removes that line and redeploys | off for the beta: `CADENCE_BETA_NO_AI = "yes"` in `[env.production.vars]` (KAN-146 C1); no `ANTHROPIC_API_KEY`, `AI_APPROVED` or `AI_CAP_*` unless the owner approves (gate 9) |
| UI badge | "Staging" | none ("Production" in Settings) |

### GitHub App per environment

A GitHub App has exactly **one webhook URL**, so one App cannot serve both environments. Production needs its **own**
GitHub App; the existing staging App (`quarterback-cadence`) stays staging-only. The Worker builds `redirect_uri`
from the request origin (`worker/auth.js`), so every origin where sign-in is used must be listed as a callback.
The install link comes only from the environment's own `GITHUB_APP_SLUG`; without it there is no install link at
all (KAN-146 D6: there is no fallback to another environment's App).

| | Staging App | Production App |
|---|---|---|
| App slug (`GITHUB_APP_SLUG` var) | `quarterback-cadence` (committed in `[env.staging.vars]`) | `qb-cadence` (production App "QB Cadence", committed in `[env.production.vars]`; never the staging slug; `test/config.test.js` asserts this) |
| Callback URL | `https://cadence-staging.velorallc.workers.dev/auth/github/callback` | `https://cadence.quarterbackdev.com/auth/github/callback` (add `https://cadence.velorallc.workers.dev/auth/github/callback` only if sign-in is tested on workers.dev before the domain) |
| Webhook URL | `https://cadence-staging.velorallc.workers.dev/api/github/webhook` | `https://cadence.quarterbackdev.com/api/github/webhook` |
| Install flow | Cadence → "Install on repositories" → `/auth/github/install` → `https://github.com/apps/quarterback-cadence/installations/new` → callback → `/repositories?installed=1` | Cadence → `/auth/github/install` → `https://github.com/apps/<prod-slug>/installations/new` → callback → `/repositories?installed=1` |
| Permissions / events | Metadata, Contents, Pull requests: read-only; event `pull_request`; "Request user authorization (OAuth) during installation" on | same |
| Secrets (owner sets, `--env staging` / `--env production`) | `GITHUB_APP_ID`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_PRIVATE_KEY` (PKCS#8), `GITHUB_WEBHOOK_SECRET`, `SESSION_SECRET` (≥ 32 chars) — set | the same six names with **new values from the production App**; `SESSION_SECRET` freshly generated, never staging's — not set |

`GITHUB_PRIVATE_KEY`: GitHub downloads PKCS#1; convert with `openssl pkcs8 -topk8 -nocrypt -in app.private-key.pem`
and paste the output. With any of the six missing or malformed, sign-in stays off (guest/demo mode only).

### Environment variables the Worker reads (complete list)

Bindings: `WORKSPACE`, `USAGE`, `ASSETS` (all from `wrangler.toml`).

| Name | Kind | Semantics |
|---|---|---|
| `CADENCE_ENV` | var (`wrangler.toml`) | `dev` / `staging` / `production`; reported by `/api/health`, drives the badge |
| `FIXTURES` | var (`wrangler.toml`) | `on` enables the labelled fixture demo; anything else → fixtures answer 403 `fixtures_disabled` |
| `REVISION` | var (`--var REVISION:<sha>` at deploy) | reported by `/api/health` and Settings |
| `GITHUB_APP_SLUG` | var (`wrangler.toml`, public, not a secret) | the environment's own App slug; the only source of the install link |
| `CADENCE_BETA_NO_AI` | var (`wrangler.toml`, staging and production) | exactly `yes` → AI review off for everyone (`/api/ai` reason `beta_off`), whatever the key, `AI_APPROVED` and caps say. Committed in both environments (KAN-146 C1, 11364); only the owner removes it |
| `ALLOWED_GITHUB_LOGINS` | var (staging) | invited-tester allow-list for sign-in on staging (comma-separated, case-insensitive; empty on staging = nobody signs in; see A0 and CONTRACT.md "Staging access") |
| `GITHUB_APP_ID`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_PRIVATE_KEY`, `GITHUB_WEBHOOK_SECRET`, `SESSION_SECRET` | secrets | all six required for sign-in; any missing → sign-in off |
| `ANTHROPIC_API_KEY` | secret | AI provider key (only after the owner approves paid inference) |
| `AI_APPROVED` | **secret** | AI is on only when the value is exactly `yes` (`AI_APPROVED === "yes"`); anything else or unset → off |
| `AI_CAP_USER_DAILY_USD` | **secret** | positive number (USD per user per day) |
| `AI_CAP_USER_DAILY_REVIEWS` | **secret** | positive **whole** number (AI reviews per user per day) |
| `AI_CAP_GLOBAL_DAILY_USD` | **secret** | positive number (USD per day, whole service) |
| `AI_CAP_GLOBAL_MONTHLY_USD` | **secret** | positive number (USD per month, whole service) |
| `AI_MAX_INPUT_TOKENS` | optional | integer 1000–900000, default 60000 |
| `AI_MAX_OUTPUT_TOKENS` | optional | integer 1000–64000, default 8000 |
| `AI_TIMEOUT_MS` | optional | integer 1000–600000, default 90000 |

AI is enabled only when the request is from a signed-in user **and** `ANTHROPIC_API_KEY` is set **and**
`AI_APPROVED === "yes"` **and** all four `AI_CAP_*` are valid **and** `USAGE` is bound. Any missing cap → AI off.

**Set `AI_APPROVED` and the four caps as secrets** (`npx wrangler secret put AI_APPROVED --env <env>`, and the same for
each `AI_CAP_*`), **never as dashboard plain variables**: `wrangler deploy` replaces the Worker's plain vars with
those in `wrangler.toml`, so a dashboard var is wiped by the next deploy (silently switching AI off, or leaving a
stale value on the dashboard). Secrets survive deploys. (Whether a rollback restores the secrets of the older version
is **unverified**; see B5.)

### Security notes

- Redaction: one shared module, `public/js/redact.js` (re-exported for the Worker by `worker/ai/redact.js`), redacts
  the hand-off brief and everything sent to the model (diff, description, criteria, exclusions, prior findings). The
  rules and their order are in **CONTRACT.md "Redaction"**; change them only there and in that module, with tests.
- Guests (no sign-in) never call GitHub: real-GitHub actions answer 401 `sign_in_required` with zero fetches.
- No secret names or values in `[vars]` (`test/config.test.js`).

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
   Do not add `--var CADENCE_BETA_NO_AI:yes` any more: `wrangler.toml` now sets it for staging (KAN-146 11364), so
   AI review is off on staging for the beta. Check after the deploy: `curl -s https://cadence-staging.velorallc.workers.dev/api/ai` lists the reason `beta_off`.
3. Smoke checks (expected results in comments):
   ```
   H=https://cadence-staging.velorallc.workers.dev
   curl -s $H/api/health                         # {"ok":true,"service":"quarterback-cadence","env":"staging","revision":"<sha>","schema_version":1,"storage_schema_version":2}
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
- [ ] **Production GitHub App created** by the owner (table above): its own callback, webhook and slug; the
      production slug committed to `[env.production.vars] GITHUB_APP_SLUG` in a reviewed commit.
- [ ] **Secrets set by the owner** for `--env production` (names only here). Required for sign-in (all six or
      sign-in stays off): `GITHUB_APP_ID`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_PRIVATE_KEY`,
      `GITHUB_WEBHOOK_SECRET`, `SESSION_SECRET` — all from the **production** App / freshly generated.
      AI only if the owner approves paid inference for production: Anthropic workspace spend limit first, then
      `ANTHROPIC_API_KEY`, `AI_APPROVED` (= `yes`) and the four `AI_CAP_*`, **all as secrets**.
      Check: `npx wrangler secret list --env production` shows exactly the expected names.
- [ ] **Caps written** (KAN-132): the spending caps and who may raise them are written on Jira, and set
      where the provider allows it (Cloudflare usage notifications; Anthropic workspace spend limit
      before any `ANTHROPIC_API_KEY` is set).
- [ ] **Monitoring & incident owners filled in** (section B7): no placeholder left; `node --test test/runbook-b7.test.js`
      passes. Before any public signup, every B7b readiness item is also verified.
- [ ] **Domain in account**: the `quarterbackdev.com` zone is active in the same Cloudflare account
      as the Worker, and no existing DNS record named `cadence` conflicts.
- [ ] **Terms and Privacy** (`public/legal/`) approved by the owner, or the launch explicitly accepts
      them as drafts. They are not linked from the app until approved.
- [ ] **Config check**: `node --test test/config.test.js` passes (production has `FIXTURES = "off"`,
      no `AI_APPROVED`, its own `WORKSPACE` and `USAGE` bindings, no secrets in vars, not the staging App slug).

### B2. Deploy

```
git rev-parse HEAD                    # must equal the SHA in the owner's go
git status --short                    # must be empty
node --test test/*.test.js
CLOUDFLARE_ACCOUNT_ID=<owner account> npx wrangler deploy --env production --dry-run --outdir /tmp/cad-prod-dry
#   bindings WORKSPACE→Workspace, USAGE→UsageLedger, ASSETS; CADENCE_ENV "production"; FIXTURES "off"; no AI_APPROVED
CLOUDFLARE_ACCOUNT_ID=<owner account> npx wrangler deploy --env production --var REVISION:$(git rev-parse --short HEAD)
```

The first production deploy creates the `cadence` Worker and applies **both** Durable Object migrations:
`v1` (`new_sqlite_classes = ["Workspace"]`) **and** `v2` (`new_sqlite_classes = ["UsageLedger"]`). Wrangler's output
should list both; if `v2` is missing, `USAGE` is unusable — stop and roll back (B5). Never pass `--var FIXTURES:on`
or `--var AI_APPROVED:...` to a production deploy.

The Worker is reachable on its workers.dev address (`https://cadence.velorallc.workers.dev`). It stays on through the
domain cutover (`workers_dev = true`, B4) and is retired later in a separate reviewed change.

Then the owner sets the secrets (B1) in their own terminal:
```
for s in GITHUB_APP_ID GITHUB_CLIENT_ID GITHUB_CLIENT_SECRET GITHUB_PRIVATE_KEY GITHUB_WEBHOOK_SECRET SESSION_SECRET; do npx wrangler secret put $s --env production; done
npx wrangler secret list --env production      # exactly the expected names
```

### B3. Smoke checks (production)

```
H=https://cadence.quarterbackdev.com             # production serves only the custom domain (workers.dev retired 2026-12-28)
curl -s -o /dev/null -w '%{http_code}\n' https://cadence.velorallc.workers.dev/api/health
#   expect 404: workers.dev is retired (workers_dev = false); it must not serve Cadence
curl -s $H/api/health
#   expect {"ok":true,"service":"quarterback-cadence","env":"production","revision":"<released short sha>","schema_version":1,"storage_schema_version":2}
curl -si $H/api/session
#   expect 200, Set-Cookie: cad_ws=<32 hex>; HttpOnly; Secure; SameSite=Lax; and "fixtures_enabled":false
curl -si -X POST $H/api/fixtures/seed
#   expect 403 and {"error":{"code":"fixtures_disabled",...}}
curl -sI $H/ | grep -iE 'content-security-policy|x-frame-options|x-content-type-options|referrer-policy'
#   expect CSP containing img-src 'self' data: https://avatars.githubusercontent.com and frame-ancestors 'none';
#   X-Frame-Options: DENY; X-Content-Type-Options: nosniff; Referrer-Policy: no-referrer
curl -sI $H/api/health | grep -iE 'cache-control|content-security-policy'
#   expect Cache-Control: no-store and default-src 'none'
curl -si -X POST -H 'content-type: application/json' -d '{"full_name":"octocat/Hello-World"}' $H/api/repos | head -1
#   expect 401, body code sign_in_required (guests make no GitHub call)
curl -s $H/api/ai
#   expect "enabled":false for a guest (and for everyone unless the owner approved AI for production)
curl -s -o /dev/null -D - "$H/auth/github/login?next=/" | grep -i '^location'
#   expect Location host github.com (https://github.com/login/oauth/authorize?client_id=<PRODUCTION App client id>...)
#   and redirect_uri=https%3A%2F%2Fcadence.quarterbackdev.com%2Fauth%2Fgithub%2Fcallback (the custom domain only)
curl -sIL $H/legal/terms.html | grep -iE '^HTTP|content-type'
#   expect a final 200 text/html (static assets may redirect to /legal/terms first)
```

In a browser: no "Staging" badge; Settings shows Environment "Production" with the released revision;
there is no fixture data and no way to seed it. **The real-PR step needs a signed-in tester** (guests cannot touch
real GitHub data): sign in with GitHub through the production App → install it on one demo repo → "New request" →
approve → link a real public PR → review.
Any failure: go to B5 (rollback) before investigating.

### B4. Custom domain — staged cutover (only after B3 passes and the owner's go 2; senior 11249)

Both hosts stay restricted (`ALLOWED_GITHUB_LOGINS` unchanged) for the whole cutover. Open signup is a later, separate go.

1. **Callback first.** In the production App (QB Cadence) → General → Callback URLs, make sure
   `https://cadence.quarterbackdev.com/auth/github/callback` is listed **alongside**
   `https://cadence.velorallc.workers.dev/auth/github/callback`. Keep both.
2. **Merge the reviewed route PR** (`kan146-domain`). It sets
   `routes = [ { pattern = "cadence.quarterbackdev.com", custom_domain = true } ]`, keeps `preview_urls = false`, and sets
   `workers_dev = true` **explicitly**: with routes present and `workers_dev` unset, wrangler deploys
   `workers_dev = false`, which would cut the workers.dev callback and webhook mid-cutover
   (https://developers.cloudflare.com/workers/configuration/routing/workers-dev/).
3. **Deploy from the merge SHA** (B2 command). Wrangler attaches the custom domain and creates its DNS record and
   certificate. Check the domain is Active (Workers & Pages → cadence → Settings → Domains & Routes) and that
   workers.dev is still listed as enabled.
4. **Verify the domain before moving anything:** `curl -s https://cadence.quarterbackdev.com/api/health` (env
   production, the new revision); `/api/session` shows `access: restricted`, `ai_beta_off: true`, `github: on`; sign in
   on the domain (the redirect's `redirect_uri` must be the domain callback); workers.dev still serves and signs in.
5. **Move the webhook.** App → General → Webhook URL → `https://cadence.quarterbackdev.com/api/github/webhook` → Save.
   Open or update a PR on an installed repo; App → Advanced → Recent Deliveries shows a 200 to the domain; the PR
   appears in Cadence on the domain. Then import a PR on the domain and open its review.
6. **Post on KAN-146:** SHA, deployed version id, delivery id, times.

**Rollback during the cutover:** move the webhook URL back to workers.dev (step 5 reversed), then remove the custom
domain (Domains & Routes → the domain → Remove). workers.dev keeps serving throughout. If the deploy itself is bad, use
B5 "Later releases" to roll back to the Go 1 version.

#### Retiring workers.dev (separate reviewed change, branch `kan146-retire-workersdev`)

**Precondition:** the webhook already points at `https://cadence.quarterbackdev.com/api/github/webhook` and App →
Advanced → Recent Deliveries shows a **200** to the domain; sign-in on the domain works.

1. Merge the reviewed PR (`workers_dev = false` under `[env.production]`; the route and `preview_urls = false` stay).
2. Deploy from the merge SHA: `npx wrangler deploy --env production --var REVISION:<short-sha>`. The output lists
   only `cadence.quarterbackdev.com (custom domain)`, no workers.dev URL.
3. Verify: `curl -s https://cadence.quarterbackdev.com/api/health` shows the new revision;
   `curl -s -o /dev/null -w '%{http_code}' https://cadence.velorallc.workers.dev/api/health` no longer returns 200
   (Cloudflare answers with an error page once the subdomain is disabled).
4. App (QB Cadence) → General → Callback URLs: remove `https://cadence.velorallc.workers.dev/auth/github/callback`;
   keep `https://cadence.quarterbackdev.com/auth/github/callback`. Save.
5. Sign in again on the domain and open a test PR (delivery 200). Post SHA, version id and times on KAN-146.

**Rollback:** re-add the workers.dev callback URL in the App, then either redeploy the previous version
(`npx wrangler rollback <previous-version-id> --env production`) or enable workers.dev in the dashboard
(Workers & Pages → cadence → Settings → Domains & Routes → workers.dev → Enable). Revert `workers_dev` in source before
the next deploy so it is not turned off again unintentionally.

### GO3-CHECKLIST — open signup (only after the owner's explicit go 3)

Open signup needs **no code change**: production access is open when `ALLOWED_GITHUB_LOGINS` is absent
(`accessPolicy`; tested in `test/go3-open.test.js` and the UI test "KAN-146 go 3"). With access open the session sends
`access: "open"` and `access_label: null`, so the login's "Private beta · Invited accounts only" line, the top-bar
access pill and the sidebar note disappear; the "Beta — AI review off" pill stays while `CADENCE_BETA_NO_AI = "yes"`.

1. **Before:** the domain cutover is complete (webhook on the domain, 200 delivery). Terms/Privacy no longer say the
   service is limited to invited accounts (see "Copy to change" below), merged and deployed.
2. **Open:** `npx wrangler secret delete ALLOWED_GITHUB_LOGINS --env production` (takes effect at once, no redeploy).
3. **Verify:** `curl -s https://cadence.quarterbackdev.com/api/session` shows `"access":"open"` and `"access_label":null`;
   the login shows no private-beta line.
4. **Unlisted account:** a GitHub account that was never on the list signs in on the domain, installs the App on one
   public repo and imports a PR. Post the time and result on KAN-146.
5. **Homepage (landing_page, separate change):** remove the note "Invited accounts only." under the Cadence section and
   make the public CTA **Try Cadence**.
6. **Rollback:** `npx wrangler secret put ALLOWED_GITHUB_LOGINS --env production` with the owner's (and invited)
   logins. Unlisted accounts are refused again on their next request; existing workspaces are kept.

**Copy to change at go 3** (not in this branch):
- Terms (PR #90): "The service is a **private beta** for invited GitHub accounts." → "The service is a **beta**."
- Login (`public/js/views/login.js`): optional — show a plain "Beta" line when access is open (today it shows nothing).

### B5. Rollback

**First launch (no previous version exists):** there is nothing to roll back to. Take the service off the internet
instead, keeping its data:
1. Remove the custom domain (dashboard: Workers & Pages → cadence → Settings → Domains & Routes → the domain → Remove).
2. Disable workers.dev (same page → workers.dev → Disable).
3. Confirm both addresses stop serving; post on Jira.

**Later releases.** Read the access gate first (KAN-146 11559): from the release that includes KAN-149 identity checks
(#129) and quarantine onward, the code before it (`bcac427f`, `bf75d74`) **ignores quarantined and superseded records and
finds public repositories by name**. Rolling back to it can re-expose blocked records, and its empty-allowlist behaviour
differs (open, not locked: #146). So roll back to `bcac427f` **only if all** hold at rollback time:
1. absence of quarantined, superseded and by-name legacy records is demonstrated across every signed-in workspace;
2. access is confirmed restricted (the production allowlist secret is non-empty; `/api/session` reports `access: "restricted"`);
3. concurrent changes are controlled (no testers active, no deploys in flight).

**Unknown means roll forward**: fix forward, or restrict access first (owner sets the allowlist secret to the owner's own
login only; after #146 is live, an empty value also locks everyone out). Then, if the conditions above are met:
```
npx wrangler deployments status --env production          # reconfirm the current and previous VERSION ids
npx wrangler rollback <previous-version-id> --env production
curl -s https://cadence.quarterbackdev.com/api/health     # revision is the previous one
```
Durable Object data is kept across rollbacks. Production starts at storage format 2, so rollbacks stay within
format 2; if a future format change ships, roll forward instead (CONTRACT.md "Storage" → Rollback).

**Unverified:** how `wrangler rollback` treats secrets (whether the older version runs with the current secrets or
those it was deployed with) and whether it restores plain vars has **not been tested** on this account. After any
rollback, check `npx wrangler secret list --env production` and `/api/ai` before declaring it done.
**Never run `wrangler delete` on production**: it removes the Worker and its Durable Object data.

#### B5a. Rollback addendum (KAN-146 11358, accepted in 11364 and 11389; refreshed per KAN-146 11398)

**Rollback target.** Always roll back to a **version id**, never a deployment id. Reconfirm the previous version id
with `npx wrangler deployments status --env production` right before rolling back.

*Dated baseline for the `51ad541` release only (KAN-146 11398: B5a is a dated baseline for the current release only):*
- Verified baseline for that release: version `ae57c8d1-b8d7-455d-9354-ca5e0a106377` (the signed webhook baseline, commit `4211b7d`).
- Never roll back to `ca544f35` (it has no webhook secret) or `4c52d36f`.
- Release live after it: version `09a80ac4-6b59-415a-9745-af120a31c95a` (commit `51ad541`).

*Every later release (starting with the release after `51ad541`):*
1. Before deploying, run `npx wrangler deployments status --env production` and record the version that is then
   active at **100%**. That version is the **first rollback target** for the new release. For the release after
   `51ad541` it is expected to be `09a80ac4-6b59-415a-9745-af120a31c95a` (commit `51ad541`); if the status shows any
   other version at 100%, stop and ask before deploying.
2. After the deploy, update this list: the new release is "live", the version reconfirmed in step 1 is the first
   rollback target, and older baselines move down. The never-targets above stay never-targets.

**Reset is incomplete on the old code.** On `4211b7d`, a workspace reset does **not** clear `job:*` records, `auto_ws`,
policies, the inbox or legacy blobs. During a rollback window:
- Tell beta users that reset is incomplete while the older version is live.
- Record deletion requests sent to beta@quarterbackdev.com, and carry them out after the roll-forward.
- If the window is long, or resets cannot be tracked, restrict the affected operations or put the service in maintenance.
- Never blindly reset a workspace that holds newly created data. No destructive repair.

**Automatic review alarms after a roll-forward.** The old `alarm()` (`4211b7d`, `51ad541`) returns without
rearming. Releases that include the KAN-146 auto rearm (PR #119) recover on their own after a roll-forward:
1. Any signed-in request, including a plain page load of Inbox, a request or a review, rearms stranded automatic
   re-review jobs: the Worker reads the workspace alarm and, only when a job is queued and no alarm is armed, arms it
   once (concurrent requests arm it once). The page load never runs the job and makes no model call. Guests never get
   a re-review alarm. Jobs left over from a workspace reset, or for an expired guest or a removed repository, are
   cancelled, not revived.
2. Ask each affected workspace's authorized user to sign in and open any page, then check that each job reaches
   `done` or `cancelled`, and that no review is duplicated or revived.
3. **Manual fallback:** if a job has not moved, have the user open **Inbox**. A GitHub-routed request runs
   `scheduleAuto` and rearms the alarm. This is the only recovery when rolling forward to a version without #119.
4. Do not rely on a homepage visit (signed out) or on a future webhook to rearm it.
5. If recovery cannot be confirmed, keep the incident open.

**Reverify after any rollback or roll-forward:**
- `/api/health` revision is the expected one.
- Bindings (`WORKSPACE`, `USAGE`, `ASSETS`) and secret names (`npx wrangler secret list --env production`).
- Routes and the custom domain `cadence.quarterbackdev.com`.
- `workers_dev` is still off. A rollback does not recreate workers.dev; check it is not serving.
- Logs and observability are still off.
- AI is still off (`/api/ai` lists `beta_off`).
- Webhook signing: the owner runs the signed-ping check in B5b (owner only; it needs the secret on the clipboard),
  or confirm with the next fresh delivery (not a redelivery).

#### B5b. Webhook secret rotation (owner only; portable procedure per KAN-146 11398)

This procedure uses only standard tools (`openssl`, `curl`, `tr`, `awk`, `npx wrangler`, and the clipboard: `pbcopy`
/ `pbpaste` on macOS; on Linux use `xclip -selection clipboard` / `xclip -selection clipboard -o`). Owner-local helper
scripts are optional conveniences and are **not** part of the approved procedure.

- One secret value per environment. Never reuse a value across staging and production.
- Never paste the value into the interactive `wrangler secret put` prompt. Never put it in chat, Jira, logs or a file.
- Environments:
  - staging: App `quarterback-cadence`, webhook URL `https://cadence-staging.velorallc.workers.dev/api/github/webhook`;
  - production: App `qb-cadence`, webhook URL `https://cadence.quarterbackdev.com/api/github/webhook`.

Steps (from `cadence/`, with `CLOUDFLARE_ACCOUNT_ID` set; replace `<env>` with `staging` or `production` and `<url>`
with that environment's webhook URL):

1. Generate one new value straight onto the clipboard (nothing is printed):
   ```
   openssl rand -hex 32 | tr -d '\n' | pbcopy
   ```
2. Store it in the Worker, piped (never typed):
   ```
   pbpaste | npx wrangler secret put GITHUB_WEBHOOK_SECRET --env <env>
   ```
3. Prove the Worker holds it with a locally signed ping. It prints only the HTTP status; `200` means the Worker
   accepted the signature (`401` means it did not; the new secret can take a few seconds to propagate, so retry a
   few times before concluding):
   ```
   URL='<url>'
   B='{"zen":"rotation check","hook_id":0}'
   # The secret goes to the signer on stdin only, never as a command-line argument (arguments are visible to other
   # processes, e.g. in `ps`). The body is not secret, so it is passed as the argument.
   SIG=$(pbpaste | node -e 'const c=require("crypto");let k="";process.stdin.setEncoding("utf8").on("data",d=>k+=d).on("end",()=>process.stdout.write(c.createHmac("sha256",k).update(process.argv[1]).digest("hex")))' "$B")
   curl -s -o /dev/null -w '%{http_code}\n' -X POST "$URL" \
     -H 'content-type: application/json' -H 'x-github-event: ping' \
     -H "x-github-delivery: rotation-check-$(date +%s)" \
     -H "x-hub-signature-256: sha256=$SIG" --data-binary "$B"
   ```
   Stop if it is not `200` after retries; the old value is gone from the Worker, so either repeat steps 1–3 or
   finish steps 4–5 quickly so GitHub and the Worker agree.
4. Paste the value into the matching GitHub App: `https://github.com/settings/apps/<app>` → **Webhook** →
   **Secret** (or **Change secret**) → paste → **Save changes**. Then reload the page and **verify the settings were
   saved**: the page shows "There is currently a secret configured", the **Webhook URL** is exactly the URL above
   for this environment, and **Active** is ticked.
5. Clear the clipboard: `pbcopy < /dev/null`.
6. **Verify a fresh delivery end to end.** Trigger a new event (e.g. a push or a pull request update on a repository
   the App is installed on, within the approved test environment). In the App → **Advanced** → **Recent
   Deliveries**, the **new** delivery shows **200**; in Cadence, the affected workspace shows the update.
   **Do not use Redeliver as proof:** GitHub redelivery reuses the original signature computed with the old secret,
   so a redelivered event fails after a rotation even when the new secret is correct (observed in the KAN-146
   incident). Only a fresh event proves the pairing.

### B6. Kill switches

| What | How | Effect |
|---|---|---|
| Stop AI (paid inference) | `npx wrangler secret delete AI_APPROVED --env production` (or delete any `AI_CAP_*` secret) | AI is off at once: `AI_APPROVED` is no longer `"yes"` / a cap is missing, so no model call is made. Optionally also `npx wrangler secret delete ANTHROPIC_API_KEY --env production` and disable the key in the Anthropic console. |
| Sign everyone out | Rotate `SESSION_SECRET`: `npx wrangler secret put SESSION_SECRET --env production` with a new value (≥ 32 chars) | Every existing `cad_session` cookie fails its signature and is treated as guest; users must sign in again |
| Turn sign-in off | Delete **any one** of the six: `npx wrangler secret delete GITHUB_CLIENT_SECRET --env production` (or another of the six) | Sign-in is off; `/auth/*` and `/api/github/*` answer 404 `auth_disabled`; everyone is a guest. Guests make **no GitHub calls**, so GitHub traffic stops |
| Cut GitHub access | Suspend the production App's installation(s) on GitHub (Settings → Applications → Installed GitHub Apps → Suspend), or suspend the App | Installation tokens stop working; connected repos read as suspended/revoked |
| Fixtures | `FIXTURES` stays `off` in production; never change it | `/api/fixtures/seed` and fixture PR links return 403 `fixtures_disabled` |
| Whole service | Remove the custom domain and disable workers.dev (B5, first-launch steps) | Public addresses stop serving; data is kept |

After any kill switch: confirm with B3, post what was done and when on Jira.

### B7. Monitoring & incident (owner decisions, KAN-146 11422)

Delegated owner decisions recorded in KAN-146 11422 (based on 11389 and 11391). People are named by role and Jira
identity only; no personal email address, phone number or secret belongs in this file
(`test/runbook-b7.test.js` fails if a placeholder or a personal address appears here).

| Role | Who | Notes |
|---|---|---|
| Support contact (public, for users) | `beta@quarterbackdev.com` | the service address already on the legal pages; also takes **deletion requests**. The owner checks it in Resend daily, and continuously during launches |
| Incident lead (first responder) | Owner (KAN-146 assignee) | decides on kill switches (B6) and rollback (B5) |
| Who can disable inference (B6 "Stop AI") | Owner (KAN-146 assignee) | inference kill-switch operator; needs Cloudflare access to `wrangler secret delete`, and the Anthropic console |
| Who monitors cost | Owner (KAN-146 assignee) | provider (Anthropic) and Cloudflare usage: **daily**, **before and after every release**, and **continuously during any paid evaluation** |
| Who rolls back (B5) | Owner (KAN-146 assignee) | rollback operator; needs Cloudflare account access for the `cadence` Worker |
| Cloudflare account admin | Owner (KAN-146 assignee) | |
| Production allowlist | Owner | owner-managed `ALLOWED_GITHUB_LOGINS` secret (`--env production`); logins are not listed in this repo |
| Senior reviewer | Senior, via KAN-146 | reviews releases and incident reports on Jira |
| Junior (agent) | Junior, via KAN-146 | records sanitized evidence on Jira and escalates to the owner and senior; does not operate kill switches, rollback or secrets without the owner's go |
| Backup / out-of-hours | **None confirmed** | no backup operator and no round-the-clock coverage are assumed. **Hold the launch (and any release) while the owner is unavailable** |

#### B7a. Rollback and containment triggers (11422)

- **Stop the rollout** on any failed B3 check.
- **Contain immediately** on any of: unauthorized access; data exposure; unexpected billing or any unexpected AI
  call; GitHub write activation; data loss; a repeatable critical workflow failure.
- Containment steps, in order:
  1. Disable the affected capability (B6 kill switch).
  2. Preserve sanitized evidence (no secrets, tokens or personal data) on KAN-146.
  3. If the release caused the regression and it is safe, roll back to the verified last good version (B5/B5a).
  4. Repeat the smoke checks (B3) and document the recovery on Jira.

#### B7b. Readiness verification before public signup (11422)

A role assignment above does **not** certify access. Public signup stays **not authorized** until the owner has
verified each item below and recorded the evidence (sanitized) on KAN-146, and the senior has reviewed it:

- [ ] **Mailbox delivery**: a test message to `beta@quarterbackdev.com` arrives and is visible in Resend.
- [ ] **Actual privileges and reachability**: the owner confirms working Cloudflare account access (deploy,
      rollback, `wrangler secret delete`) and Anthropic console access, and is reachable during the launch window.
- [ ] **Cost alerts**: Cloudflare usage notifications (and the Anthropic workspace spend limit, before any
      `ANTHROPIC_API_KEY` is set) are configured and their recipient is confirmed.
- [ ] **Rollback coverage**: the current 100% version and the B5a rollback target are rechecked with
      `npx wrangler deployments status --env production`, and the rollback command is ready.
- [ ] **Owner available** for the launch window; otherwise hold.

This section authorizes no public signup and no production change.

Monitoring available today: `npx wrangler tail --env production` (live logs), the Cloudflare dashboard metrics for
the `cadence` Worker, `/api/health`, and `/api/ai` (`usage.global` for signed-in users). No alerting is configured
in `wrangler.toml`; any alerting is an owner decision.

---

## B2. Optional: Publish to GitHub (KAN-150) — owner only, not enabled

Cadence's default App install is read-only. "Publish to GitHub" posts one neutral check run per review and head, only after
the reviewer previews it and presses Publish check. It stays off until the owner does all three steps below, in staging first.

1. **App permission.** In the QB Cadence GitHub App settings → Permissions & events → Repository permissions, set
   **Checks: Read and write**. GitHub then asks each installation owner to accept the new permission; until an owner
   accepts, publishing on their repositories answers `write_permission_missing` and everything else keeps working.
2. **Flag.** Add `CADENCE_GITHUB_WRITE = "on"` under the environment's `[vars]` in `cadence/wrangler.toml` through a
   reviewed PR (the test `KAN-150 no wrangler environment turns the write flag on` must be updated in the same PR, with
   the owner's approval recorded on KAN-150), then deploy that environment.
3. **Check.** On a connected public test repository: open a current review → More → Publish to GitHub… → check the
   preview → Publish check. The PR's Checks tab shows "Quarterback Cadence review" as Neutral on the reviewed head. A
   second publish returns the same check. Pushing a new commit and publishing the old review answers `head_moved`.
   Changing a decision while the preview is open and then pressing Publish check answers "needs a fresh preview" with
   nothing posted (senior 11323); reopening the preview shows the new decision.

Rollback: remove the variable and redeploy (the UI hides the action; published checks stay on GitHub as history). To
revoke entirely, set Checks back to "No access" in the App settings.

**Inline review comments (slice 2)** use the same flag. They need a second optional permission, **Pull requests: Read
and write**, accepted by each installation owner; without it, posting answers `write_permission_missing` and the check run
and reading keep working. Check on the same test repository: More → Post comments to GitHub… → pick a finding with a
line → Preview → Post review comments. The PR shows one review marked "commented" (never approved or changes requested)
with the comment on the cited line. Posting the same finding again on the same head makes no second comment. Editing a
suggestion after Preview and pressing Post answers "needs a fresh preview" with nothing posted (senior 11323); findings
that cite the old side of the diff are not offered. To revoke,
set Pull requests back to "Read-only" (the default install needs read access to pull requests).

## C. Webhook delivery failures (KAN-132 senior 11199; both environments)

**GitHub does not automatically redeliver failed webhook deliveries.** A delivery Cadence answered with a non-2xx
status stays failed until an operator redelivers it. Manual recovery is acceptable at this stage (no automatic replay).
Reference: https://docs.github.com/en/webhooks/testing-and-troubleshooting-webhooks/redelivering-webhooks

What Cadence does: each connected workspace must acknowledge the event explicitly (`applied` after a successful save,
`noop` when there is intentionally nothing to write, e.g. an unconnected or private repository, `duplicate` when it was
already applied there). Any other answer (4xx such as 413 `record_too_large`, 5xx, a missing or garbled
acknowledgement, an unreachable workspace) fails the delivery: Cadence answers **503 `delivery_failed`** with
`failed:<n>, delivered:<m>`, does **not** mark the delivery seen, and keeps index changes (e.g. the
`installation.deleted` cleanup) until every workspace succeeded. Workspaces dedupe per delivery id, so a redelivery
after a partial failure applies exactly once per workspace.

1. **Detect.**
   - GitHub App settings (staging or production App, see "GitHub App per environment") → **Advanced** →
     **Recent Deliveries**: failed deliveries show a non-2xx status (503) and the body
     `{"error":{"code":"delivery_failed","message":"Delivery failed; redeliver from the GitHub App's Advanced → Recent Deliveries after fixing the cause."},"failed":<n>,"delivered":<m>}`.
   - Cadence logs (`npx wrangler tail --env staging` or `--env production`): one line per failed delivery,
     ids only, no payload: `cadence webhook delivery_failed <delivery id> failed=<n>`. The line just before it,
     `cadence storage error <code>` (5xx) or the absence of one (4xx such as `record_too_large`), names the cause.
2. **Resolve the cause** before redelivering, or the redelivery fails again:
   - `record_too_large` (413) / `limit_reached` (409): a workspace record or collection is over the storage limit (CONTRACT.md "Storage");
     the owner of that workspace shortens or archives the oversized record, or the limit is raised in a release.
   - `storage_failed` (503) or a Worker exception: check Cloudflare status and the Worker's errors in the dashboard;
     roll back (B5) if a release caused it.
3. **Redeliver** the same delivery (same `X-GitHub-Delivery` id), within GitHub's redelivery window:
   - Recent Deliveries → select the delivery → **Redeliver**; or
   - REST, authenticated with a JWT for the App: `POST /app/hook/deliveries/{delivery_id}/attempts`
     (list ids with `GET /app/hook/deliveries`). See the GitHub doc above.
4. **Verify.**
   - Recent Deliveries shows the new attempt with **200** and a body with `applied` (workspaces that were missing
     the event) and/or `duplicates` (workspaces that already had it), `delivered` equal to the number of connected
     workspaces, and no `failed`.
   - In Cadence, the affected workspace's Inbox / repository state shows the update (e.g. the PR entry, a review
     marked stale, repositories `revoked` after an uninstall).
   - Redelivering once more answers 200 `{"duplicate":true}` and changes nothing.
