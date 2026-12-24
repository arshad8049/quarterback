# Quarterback Cadence

Hosted review dashboard (KAN-131). Save the original request and acceptance criteria **before**
coding, approve a version, code with any agent, link the PR, then review the implementation
against that approved version. "Import a PR" covers existing work and is always labelled
Retrospective.

- `worker/` — Cloudflare Worker + one SQLite Durable Object per workspace (`domain.js` is pure logic).
- `public/` — static dashboard (no build step, strict CSP).
- `CONTRACT.md` — API and data contract, schema v1.
- `fixtures/` — the labelled invoice-js demo diff. Fixtures are refused when `FIXTURES != "on"`.

## Test
```
node --test test/*.test.js                         # API/domain (CI: .github/workflows/cadence.yml)
node test-ui/mock-server.cjs & node test-ui/ui.test.cjs   # browser tests (local Chrome for Testing)
CADENCE_URL=https://cadence-staging.velorallc.workers.dev node test-ui/ui.test.cjs
```

## Staging
Build is reproducible: no bundler or npm dependencies; wrangler uploads `worker/` and `public/` as committed.
```
cd cadence
CLOUDFLARE_ACCOUNT_ID=<owner account> npx wrangler deploy --env staging --var REVISION:$(git rev-parse --short HEAD)
curl https://cadence-staging.velorallc.workers.dev/api/health     # {ok, service, env, revision, schema_version:1, storage_schema_version:2}
```
Rollback: `npx wrangler deployments list --env staging` then `npx wrangler rollback <version-id> --env staging`
(Durable Object data is kept across rollbacks; schema_version guards future migrations).

## Staging access — invited testers only (KAN-132 senior 11176)
Staging is publicly reachable but sign-in is restricted: only GitHub logins in `ALLOWED_GITHUB_LOGINS`
(`[env.staging.vars]` in wrangler.toml, comma-separated, case-insensitive; currently `arshad8049`) can sign in and use live
GitHub integrations and AI review. Anyone else is sent back with "This staging environment is restricted to invited testers."
and stays a guest (demo-only, sample data). An empty or missing list on staging lets nobody sign in (fails closed). Sessions
are re-checked on every request, so removing a login takes effect on that user's next request after the redeploy. Guests see
"Restricted staging — invited testers only". To add a tester, see docs/RUNBOOK.md "A0. Staging access". Production has no
allowlist committed (the owner decides).

## Guest demo workspaces (senior ruling E, KAN-131 comment 11175)
Without a GitHub sign-in a visitor gets a **demo workspace**: isolated per browser (cookie `cad_ws`), sample data only, and
deleted after 24 hours without a write (Durable Object alarm). Guests can write, edit and approve requests and review the
labelled fixture PR (`fixture:invoice-js#1`, "Load sample demo"); anything that would read real GitHub data (importing or
linking a github.com PR, adding a repository, refreshing or re-reviewing a real repo) answers 401 `sign_in_required`
"Sign in with GitHub to review real repositories. Guest demos use sample data only." without calling GitHub. Signing in opens
a separate workspace; nothing is copied from the guest one. Staging (sign-in off) therefore runs on synthetic examples only.

## GitHub sign-in (KAN-135/138) — live on staging for invited testers
Each environment has its **own** GitHub App (an App has one webhook URL); the table per environment is in
`docs/RUNBOOK.md` "GitHub App per environment". Staging App (`quarterback-cadence`) settings: callback `https://cadence-staging.velorallc.workers.dev/auth/github/callback`, webhook
`https://cadence-staging.velorallc.workers.dev/api/github/webhook`, permissions Metadata / Contents / Pull requests read-only,
"Request user authorization (OAuth) during installation" on, event `pull_request` (installation events arrive automatically).
```
cd cadence
for s in GITHUB_APP_ID GITHUB_CLIENT_ID GITHUB_CLIENT_SECRET GITHUB_PRIVATE_KEY GITHUB_WEBHOOK_SECRET SESSION_SECRET; do npx wrangler secret put $s --env staging; done
openssl pkcs8 -topk8 -nocrypt -in app.private-key.pem   # GitHub downloads PKCS#1; paste this PKCS#8 output as GITHUB_PRIVATE_KEY
```
`GITHUB_APP_SLUG` (var) is the environment's own App slug and the only source of the install link: without it there is no
install link (never another environment's App). Staging sign-in is restricted to invited testers (`ALLOWED_GITHUB_LOGINS`). With any secret missing the app stays in guest (demo) mode and
shows "Sign in with GitHub — coming soon". Details: CONTRACT.md "Identity — GitHub sign-in".

## Production
On hold (KAN-146). `cadence.quarterbackdev.com` needs the senior's approval of the release head, the owner's go naming the SHA,
a **separate production GitHub App** and its six secrets (set by the owner), `FIXTURES = "off"`, the monitoring and incident
owners (RUNBOOK B7), and — only if the owner approves paid AI for production — `AI_APPROVED` and the four `AI_CAP_*` as
secrets (never dashboard vars). Full procedure, env-var list and kill switches: `docs/RUNBOOK.md`. With fixtures off a guest has no sample
data either, so production is useful only after sign-in (ruling E).
