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
curl https://cadence-staging.velorallc.workers.dev/api/health     # health: {ok, env, revision, schema_version}
```
Rollback: `npx wrangler deployments list --env staging` then `npx wrangler rollback <version-id> --env staging`
(Durable Object data is kept across rollbacks; schema_version guards future migrations).

## GitHub sign-in (KAN-135/138) — off until the owner adds secrets
GitHub App settings: callback `https://cadence-staging.velorallc.workers.dev/auth/github/callback`, webhook
`https://cadence-staging.velorallc.workers.dev/api/github/webhook`, permissions Metadata / Contents / Pull requests read-only,
"Request user authorization (OAuth) during installation" on, event `pull_request` (installation events arrive automatically).
```
cd cadence
for s in GITHUB_APP_ID GITHUB_CLIENT_ID GITHUB_CLIENT_SECRET GITHUB_PRIVATE_KEY GITHUB_WEBHOOK_SECRET SESSION_SECRET; do npx wrangler secret put $s --env staging; done
openssl pkcs8 -topk8 -nocrypt -in app.private-key.pem   # GitHub downloads PKCS#1; paste this PKCS#8 output as GITHUB_PRIVATE_KEY
```
Optional: `GITHUB_APP_SLUG` var for the "Install the GitHub App" button. With any secret missing the app stays in guest mode and
shows "Sign in with GitHub — coming soon". Details: CONTRACT.md "Identity — GitHub sign-in".

## Production
Not configured. `cadence.quarterbackdev.com` needs owner approval (KAN-146), the senior's bulk
review, `FIXTURES = "off"`, GitHub sign-in (KAN-135) and spending caps (KAN-132).
