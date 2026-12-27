# KAN-151 · Customer-hosted enterprise deployment (design)

Status: **design only**, except the two acceptance fixtures in `test/kan151-egress.test.js`, which run today
against the current Worker. No enterprise package, GHES adapter, SSO or audit log exists yet. Pricing, support
terms and who may buy are owner decisions (section 11).

Card acceptance: *demonstrate with test fixtures that blocked external egress does not prevent review and
unavailable internal inference fails closed. Document upgrades and support boundaries.*

## 1. Goals and non-goals

Goals
- A customer runs Cadence inside their own network: dashboard, workers and storage under their control, talking
  to their **GitHub Enterprise Server** (or GitHub.com), their **SSO**, and optionally **their own model
  endpoint**.
- With no route to the public internet, the full review flow (request → approve → link → review → decision →
  export) works with deterministic evidence only.
- When the customer's model endpoint is down, AI review **fails closed**: a visible failure, never a clean
  result, and never a silent fallback to an external model.
- An audit log the customer owns.

Non-goals
- A managed multi-tenant enterprise cloud (that is today's hosted Cadence).
- Writing to repositories (KAN-150 stays opt-in and separate).
- Executing PR code inside Cadence (unchanged rule). Runner-based evidence (M4) is a separate, customer-run
  component.

## 2. Acceptance fixtures (built, run today)

`test/kan151-egress.test.js`, on the current Worker, no new features:

1. **Blocked egress does not prevent review.** `globalThis.fetch` refuses every host except the (fake) GitHub
   hosts, like a firewall drop. With AI off, a signed-in user connects a repo, writes and approves a request,
   links PR #7, creates a review, records a decision and downloads both exports (text and JSON, bound to the
   reviewed head). The test asserts that no host outside GitHub was attempted.
2. **Unavailable inference fails closed.** Every AI switch is on (placeholder key, owner approval flag, caps, a
   real `UsageLedger` instance), and the model host is unreachable. `POST /api/reviews/:id/ai` answers
   `502 ai_failed` (retryable). The stored review has `ai_status: "ai_failed"`, no AI findings, no criterion
   passed, and is not complete. The only non-GitHub host attempted is the configured model host. A human
   decision still records afterwards.

Both pass on main at `e333a4b`. In an enterprise build, "GitHub hosts" becomes the configured GHES host, and
"model host" becomes the customer's endpoint (section 6).

## 3. Deployment topology (design)

```
 customer network
 ┌──────────────────────────────────────────────────────────────────────────┐
 │  browser ── SSO (OIDC/SAML IdP) ──┐                                      │
 │                                   ▼                                      │
 │  cadence-web (static UI) ─── cadence-api (Worker code on workerd) ──┐    │
 │                                   │            │                    │    │
 │                         per-workspace store   audit log sink        │    │
 │                         (SQLite, one file      (append-only,        │    │
 │                          per workspace)         customer SIEM)      │    │
 │                                   │                                 │    │
 │                         GHES adapter ── https://ghes.internal/api/v3│    │
 │                                   │                                 │    │
 │                         model adapter ── https://llm.internal (opt.)│    │
 │                                                                     │    │
 │  local workers (optional, M4): runner pool executing checks in      │    │
 │  credential-free containers (QB sandbox/), posting                  │    │
 │  qb-review-evidence/1 bound to run_id + base_sha + patch_sha256     │    │
 └──────────────────────────────────────────────────────────────────────────┘
        no required egress to the public internet
```

- **Runtime.** The Worker code targets the Workers runtime. Self-hosting uses `workerd` (the open-source
  runtime) with Durable Objects backed by local SQLite, so the same `worker/*.js` runs unchanged. The store layer
  (`worker/store.js`) already uses only the DO storage key-value API, which a local SQLite backend provides.
- **Packaging.** One container image (workerd + config + static assets), pinned by digest, plus a Helm chart or
  compose file. The image is built from a tagged release, with an SBOM.
- **Storage.** One SQLite database per workspace on a customer volume; backups are the customer's (we document
  the files and a consistent-snapshot procedure).

## 4. GitHub Enterprise Server adapter

Today `worker/github.js`, `worker/domain.js` and `worker/auth.js` hard-code `https://github.com` and `https://api.github.com`. Design:

```js
// config, read once at start
github: {
  web_base:  'https://ghes.example.internal',          // OAuth authorize / access_token, install pages
  api_base:  'https://ghes.example.internal/api/v3',   // REST
  app_slug:  'cadence', app_id, client_id,             // the customer's own App on GHES
  ca_bundle: '/etc/cadence/ghes-ca.pem',               // private CA, optional
}
```

- Every GitHub URL in the code goes through one `gh.url(path)` helper. A test fails if a literal
  `api.github.com` or `github.com/login` appears outside that helper.
- Permissions are identical to hosted Cadence (Metadata, Contents, Pull requests: read; event `pull_request`).
  No write scope (KAN-149 section 3 table applies).
- GHES version floor: the oldest GHES release still supported by GitHub at release time; the adapter checks
  `GET /meta` at start and refuses older versions with a clear error.
- Webhooks: GHES posts to `cadence-api` inside the network. Signature verification is unchanged
  (`verifyWebhookSignature`), and so are delivery idempotency and the explicit acknowledgement.

## 5. SSO and audit log

**SSO.** Sign-in moves from "GitHub OAuth identifies the user" to "the IdP identifies the user; GitHub (GHES)
authorizes repository access."
- OIDC (preferred) or SAML via an OIDC bridge. Session cookie format unchanged (signed, purpose-tagged, 12 h).
- The workspace key becomes `idp:<issuer>:<subject>` instead of `gh:<github id>`; the GHES link is stored per
  user exactly as `gh_auth` is today.
- `ALLOWED_GITHUB_LOGINS` generalizes to an IdP group claim (for example `cadence-users`).
- SCIM deprovisioning (design): a deprovisioned subject's workspace is locked immediately and deleted after the
  customer's retention period.

**Audit log.** Append-only JSON lines, one per security-relevant action, written to a customer sink (file,
syslog or HTTP to their SIEM inside the network):
`{at, actor, action, workspace, target, result, code}`. Actions: sign-in/out, repo connect/disconnect, request
approve, link, review create/delete, decision, export, AI run (with model id and outcome), settings change,
deletion. **No code, diff text, notes or tokens** in the log. This reuses today's closed-set code discipline
(`worker/log.js` `safeCode`): unknown codes log as null.

## 6. Customer-controlled model endpoint

Today the only provider is Anthropic's Messages API (`worker/ai/provider.js`, `MESSAGES_URL`), behind the gate
in `worker/ai/config.js`. The provider-agnostic `ReviewModel`, with Workers AI and OpenAI-compatible (vLLM)
adapters and a strict output schema, is in PR #97 (Stage 0, fakes only), **not on main yet**. The design depends
on it:

```js
ai: {
  provider: 'openai-compatible',               // or 'none'
  base_url: 'https://llm.example.internal/v1',
  model: 'qwen3-…',                            // customer's choice
  timeout_ms: 90000,
  allow_external_fallback: false,              // fixed false in enterprise builds; not configurable
}
```

Fail-closed rules (fixture 2 proves the first two on today's provider):
- Endpoint unreachable, timeout, 5xx or invalid output → `ai_failed` with a retry button. Never a clean result,
  never a passed criterion.
- No other host is contacted: no fallback to a hosted model, ever, in enterprise mode.
- Output is validated against the strict schema, and citations must point at lines in the diff (#97); one repair
  attempt, then failure.
- AI output stays advisory (unchanged product rule).

## 7. Local workers (optional)

For executable evidence, the customer runs QB's runner (`verify/`, `sandbox/`) in credential-free containers on
their own hosts. Results are posted as `qb-review-evidence/1` bound to `run_id + base_sha + patch_sha256`
(`review/bridge.cjs`). Until signed, trusted ingestion exists, Cadence keeps such evidence labelled "Imported,
unverified" (`worker/evidence.js`, ruling 11175). Trusted ingestion (signed runner identity) is milestone M4 and a
separate design.

## 8. Upgrades

- **Versioning.** Semantic versions; each release states its storage format. Today's store has format 2 with an
  automatic, transactional migration from format 1 (`worker/store.js`), and an older Worker reading newer storage
  answers `503 storage_unsupported` without overwriting. Enterprise upgrades reuse exactly this: roll forward,
  and roll back only by restoring a snapshot taken before the upgrade.
- **Procedure.** (1) Snapshot the volumes. (2) Pull the new image by digest. (3) Start it; migrations run per
  workspace on first access, in one transaction each. (4) Check `/api/health` (`revision`, `schema_version`,
  `storage_schema_version`). (5) If anything fails, stop, restore the snapshot and start the previous image.
- **Cadence.** Monthly minor releases and security fixes as needed; the customer chooses when to apply them.

## 9. Support boundary

| We support | Customer owns |
|---|---|
| The Cadence image, its configuration schema, migrations and upgrade procedure | Hosts, Kubernetes or compose, networking, TLS certificates, private CA |
| The GHES adapter against supported GHES versions | GHES itself, the customer's GitHub App registration and its secrets |
| The OIDC integration against standard IdPs | IdP configuration, group claims, SCIM |
| The model adapter contract (OpenAI-compatible API, strict schema) | The model server, its weights, capacity and accuracy |
| Fail-closed behaviour and audit-log format | Log retention, SIEM, backups and restores |
| Security fixes for the two most recent minor releases | Applying upgrades |

Support access is never standing: no phone-home, no remote shell. Diagnostics are a customer-generated bundle
(config with secrets removed, health output, recent error codes), consistent with the no-content logging rule.

## 10. Test plan

- Built today: the two fixtures in section 2.
- With the GHES adapter: the full GitHub fake suite (`test/ghfakes.js`) re-run with `web_base`/`api_base` pointing
  at a GHES-style host, plus the literal-URL guard test.
- With the model adapter (#97): fixture 2 repeated against the OpenAI-compatible adapter; a test that
  `allow_external_fallback` cannot be set to true in an enterprise build.
- SSO: OIDC fake IdP; wrong issuer, expired token, missing group → no session.
- Audit log: every action in section 5 emits exactly one line; a corpus scan proves no diff text or token appears.
- Upgrade: format-1 → format-2 migration and `storage_unsupported` tests (exist today) run against the SQLite
  backend.

## 11. Owner decisions needed (not decided here)

- **E1** Whether to offer customer-hosted Cadence, to whom, and the commercial model.
- **E2** Supported runtimes for the first release (container + compose only, or also Helm and Kubernetes).
- **E3** Minimum GHES version and IdP list for the first customer.
- **E4** Support terms (hours, response times, how many releases back are patched).
- **E5** Whether the customer-hosted build ships with the model adapter enabled or AI off by default.

## 12. Open risks

- `workerd` Durable Object persistence for self-hosting must be validated under load and crash; this is the
  largest technical unknown.
- GHES API differences across versions (preview headers, App token endpoints) need a version matrix.
- Customer model quality varies; the strict schema and citation check limit damage but cannot make a weak model
  useful. AI stays advisory.
- Without trusted ingestion, runner evidence remains "unverified", which may disappoint buyers who expect
  executed checks to count.
