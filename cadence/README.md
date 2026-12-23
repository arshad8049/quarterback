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

## Production
Not configured. `cadence.quarterbackdev.com` needs owner approval (KAN-146), the senior's bulk
review, `FIXTURES = "off"`, GitHub sign-in (KAN-135) and spending caps (KAN-132).
