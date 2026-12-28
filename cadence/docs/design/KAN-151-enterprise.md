# KAN-151 · Customer-hosted enterprise deployment (design)

Status: **design only.** The owner decisions E1–E5 were made by delegation in KAN-151 comment 11421 and are
recorded in section 0. 11421 accepts design and the reported fixture evidence only. It authorizes **no
deployment, no commercial commitment and no enterprise support claim**. The only executable artefacts are the
two acceptance fixtures in `test/kan151-egress.test.js`, which run against the current Worker. No enterprise
package, GHES adapter, SSO, audit log or enterprise config loader exists yet, and this revision adds none.

Card acceptance: *demonstrate with test fixtures that blocked external egress does not prevent review and
unavailable internal inference fails closed. Document upgrades and support boundaries.*

## 0. Owner decisions (KAN-151 11421, delegated)

| # | Decision | What it means for this design |
|---|---|---|
| **E1** | Offer a customer-hosted Cadence **dashboard, internal GitHub App and runner** to **one paid design partner first**. Annual per-organization license plus separately scoped onboarding. **The customer provides compute.** CLI optional. | One customer, one organization, the customer's hardware. There is no public availability, no published pricing and no promise of either. The QB CLI is an optional add-on, not part of the base install. |
| **E2** | **Single-tenant Linux Docker Compose first.** Helm deferred. | Section 3 packaging is one Compose project on one Linux host. Kubernetes and Helm are out of scope (section 12). |
| **E3** | Target **GHES 3.22 minimum**, on the latest patch of a vendor-supported release at onboarding. Qualify the **exact GHES build** and **Microsoft Entra ID OIDC** first. | Section 5 floor is 3.22. Section 6 first IdP is Entra ID over OIDC. **No compatibility claim** (for any GHES version or IdP) until it has been verified against the partner's real build. |
| **E4** | Proposed: weekdays 9–5 US Central excluding US holidays; critical acknowledgement within 4 business hours; routine within 2 business days; patch the current and the immediately prior supported Cadence minor. | Section 11. These are **planning targets pending staffing and contract**. There is no guaranteed resolution time. |
| **E5** | **AI off by default.** Optional customer-controlled internal endpoint only; **deny external egress and fallback.** | Section 8. An enterprise build never calls a hosted model. If the customer turns AI on, it can reach only their own endpoint, and it fails closed. |

## 1. Goals and non-goals

Goals
- A customer runs Cadence inside their own network: dashboard, workers and storage under their control, talking
  to their **GitHub Enterprise Server**, their **SSO** (Entra ID first), and, only if they choose, **their own
  model endpoint**.
- With no route to the public internet, the full review flow (request → approve → link → review → decision →
  export) works with deterministic evidence only. That is also the default product (E5).
- When the customer's model endpoint is down, AI review **fails closed**: a visible failure, never a clean
  result, and never a silent fallback to an external model.
- An audit log the customer owns.

Non-goals (full list in section 12)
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

11421 accepts these as **reported fixture evidence**. They prove the behaviour of today's hosted Worker with a
simulated firewall; they are not evidence that an enterprise build exists or works on a customer's network. In an
enterprise build, "GitHub hosts" becomes the configured GHES host and "model host" becomes the customer's
endpoint (section 8). Both fixtures must be repeated there before any claim (section 13).

## 3. Deployment topology (E1, E2)

```
 customer network · one Linux host · Docker Compose · single tenant
 ┌──────────────────────────────────────────────────────────────────────────┐
 │  browser ── Entra ID (OIDC) ──┐                                          │
 │                               ▼                                          │
 │  cadence-web (static UI) ─── cadence-api (Worker code on workerd) ──┐    │
 │                               │            │                        │    │
 │                     per-workspace store   audit log sink            │    │
 │                     (SQLite, one file      (append-only,            │    │
 │                      per workspace)         customer SIEM)          │    │
 │                               │                                     │    │
 │                     GHES adapter ── https://ghes.internal/api/v3    │    │
 │                       (customer's internal GitHub App)              │    │
 │                               │                                     │    │
 │                     model adapter ── https://llm.internal (opt-in,  │    │
 │                       AI off by default)                            │    │
 │                                                                     │    │
 │  runner (E1): credential-free containers (QB sandbox/), posting     │    │
 │  qb-review-evidence/1 bound to run_id + base_sha + patch_sha256     │    │
 │  CLI (optional)                                                     │    │
 └──────────────────────────────────────────────────────────────────────────┘
        no required egress to the public internet; external model egress denied
```

- **Tenancy.** Single tenant: one install serves one customer organization. No shared control plane with hosted
  Cadence and no connection back to us.
- **Runtime.** The Worker code targets the Workers runtime. Self-hosting uses `workerd` (the open-source
  runtime) with Durable Objects backed by local SQLite, so the same `worker/*.js` runs unchanged. The store layer
  (`worker/store.js`) already uses only the DO storage key-value API, which a local SQLite backend provides.
- **Packaging (E2).** One `compose.yaml` with pinned image digests: `cadence-api` (workerd + config + static
  assets) and `cadence-runner`. Images are built from a tagged release, with an SBOM and a published digest list.
  Helm and Kubernetes are deferred.
- **Host.** Linux x86_64 with Docker Engine and the Compose plugin, provided and operated by the customer (E1).
  The exact minimum CPU, memory and disk figures are to be measured during the design-partner qualification;
  none are claimed here.
- **Network.** Inbound: browser → `cadence-api` (TLS terminated by the customer's proxy or by the container with
  the customer's certificate), GHES → `cadence-api` webhooks. Outbound: GHES API, the IdP, and optionally the
  customer's model endpoint. Nothing else. The Compose network is expected to sit behind a customer egress
  policy that denies the public internet; the product must not depend on that policy for its own safety
  (section 8).

## 4. Data residency

- **Everything stays on the customer host.** Workspace stores, audit log, exports, runner output and
  diagnostics bundles are written only to customer volumes. There is no telemetry, phone-home, licence-check
  call or crash reporting to us.
- **What Cadence stores.** The same as hosted Cadence today: requests, criteria, links to PRs, review records,
  findings, decisions, the reviewed head SHA, and AI run metadata when AI is on. Diff text is fetched from GHES at
  review time.
- **AI data path (only if enabled).** Diff excerpts and request text go to the customer's own endpoint and
  nowhere else (E5). With AI off (the default) no code leaves the customer's network at all.
- **Backups.** The customer's responsibility; we document the files and a consistent-snapshot procedure
  (section 10).
- **Licence enforcement** (E1) must therefore be offline: a signed licence file checked locally. Its behaviour is
  an open question (section 14, Q1).

## 5. GitHub Enterprise Server adapter (E3)

Today `worker/github.js`, `worker/domain.js` and `worker/auth.js` hard-code `https://github.com` and
`https://api.github.com`. Design:

```js
// config, read once at start
github: {
  web_base:  'https://ghes.example.internal',          // OAuth authorize / access_token, install pages
  api_base:  'https://ghes.example.internal/api/v3',   // REST
  app_slug:  'cadence', app_id, client_id,             // the customer's own internal App on GHES
  ca_bundle: '/etc/cadence/ghes-ca.pem',               // private CA, optional
}
```

- Every GitHub URL in the code goes through one `gh.url(path)` helper. A test fails if a literal
  `api.github.com` or `github.com/login` appears outside that helper.
- **Internal GitHub App (E1).** The customer registers the App on their GHES; we supply the manifest. Permissions
  are identical to hosted Cadence (Metadata, Contents, Pull requests: read; event `pull_request`). No write scope
  (KAN-149 section 3 table applies).
- **Version floor (E3).** GHES **3.22** minimum, and at onboarding the latest patch of a release GitHub still
  supports. The adapter reads the version from `GET /meta` at start and refuses anything below 3.22 with a clear
  error. Meeting the floor is not a compatibility claim: the first qualification is against the design partner's
  **exact build**, and only that build is described as verified, after the section 13 qualification passes on it.
- Webhooks: GHES posts to `cadence-api` inside the network. Signature verification is unchanged
  (`verifyWebhookSignature`), and so are delivery idempotency and the explicit acknowledgement.

## 6. Identity, SSO and audit log (E3)

Sign-in moves from "GitHub OAuth identifies the user" to "the IdP identifies the user; GHES authorizes
repository access."
- **First IdP: Microsoft Entra ID over OIDC** (authorization code flow with PKCE; issuer pinned to the tenant;
  `id_token` signature checked against the tenant's JWKS; `aud`, `exp` and `nonce` checked). Other IdPs and SAML
  are not offered until Entra ID is qualified with the partner.
- Session cookie format unchanged (signed, purpose-tagged, 12 h).
- The workspace key becomes `idp:<issuer>:<subject>` (Entra `tid` + `oid`) instead of `gh:<github id>`; the GHES
  link is stored per user exactly as `gh_auth` is today.
- `ALLOWED_GITHUB_LOGINS` generalizes to an Entra group claim (for example `cadence-users`); no group, no session.
- Deprovisioning (design): a subject removed from the group is refused on next sign-in. SCIM-driven locking and
  retention-period deletion are a later step, not part of the first qualification.

**Audit log.** Append-only JSON lines, one per security-relevant action, written to a customer sink (file,
syslog or HTTP to their SIEM inside the network):
`{at, actor, action, workspace, target, result, code}`. Actions: sign-in/out, repo connect/disconnect, request
approve, link, review create/delete, decision, export, AI run (with model id and outcome), settings change,
deletion. **No code, diff text, notes or tokens** in the log. This reuses today's closed-set code discipline
(`worker/log.js` `safeCode`): unknown codes log as null.

## 7. Secrets ownership

All secrets are generated, held and rotated by the **customer**. We never receive, hold or escrow any of them.

| Secret | Created by | Where it lives | Rotation |
|---|---|---|---|
| GHES App private key, client secret | Customer, on their GHES | Docker secret (file mounted read-only into `cadence-api`) | Customer; restart picks it up |
| GHES webhook secret | Customer | Same | Customer, paired with the App setting (same shape as RUNBOOK B5b) |
| Entra ID client secret or certificate | Customer, in their tenant | Same | Customer |
| Session signing key | Customer, generated at install | Same | Customer; rotation signs everyone out |
| Model endpoint credential (only if AI on) | Customer | Same | Customer |
| Licence file (E1) | Us (signed); not a secret | Config volume | Annual |

Rules carried over from hosted Cadence: secrets never in environment dumps, logs, audit lines, diagnostics
bundles or exports; config files reference secret files by path, never inline values.

## 8. Model and provider choice (E5)

**Default: AI off.** The enterprise build ships with `ai.provider: 'none'`. The deterministic review flow is the
product; fixture 1 is that path.

The provider-agnostic `ReviewModel` (`worker/ai/model.js`, KAN-152 Stage 0, merged in #97) defines the
interface. `providers/openai-compatible.js` (vLLM and similar self-hosted servers) and `providers/workers-ai.js`
exist as adapters tested with fakes only; today `createReviewModel` deliberately refuses any kind other than
`anthropic`. For the enterprise build:

```js
ai: {
  provider: 'none',                            // default. Opt-in: 'openai-compatible'
  base_url: 'https://llm.example.internal/v1', // a customer-controlled internal endpoint
  model: '…',                                  // customer's choice of self-hosted model
  timeout_ms: 90000,
  allow_external_fallback: false,              // fixed false; not configurable
}
```

- **Allowed providers in an enterprise build:** `none`, and `openai-compatible` pointing at a customer-controlled
  internal endpoint (self-hosted, e.g. vLLM). **Not allowed:** `anthropic`, `workers-ai` or any other hosted API.
  Those code paths are excluded from the enterprise build, not merely switched off.
- **Deny external egress and fallback.** Besides the customer's network policy, the build itself allows only the
  configured `base_url` host for model traffic; any other model host is refused before a connection is made.
  There is no fallback provider.
- Fail-closed rules (fixture 2 proves the first two on today's provider):
  - Endpoint unreachable, timeout, 5xx or invalid output → `ai_failed` with a retry button. Never a clean result,
    never a passed criterion.
  - No other host is contacted.
  - Output is validated against the strict schema (`worker/ai/schema.js`), and citations must point at lines in
    the diff; one repair attempt, then failure.
  - AI output stays advisory (unchanged product rule).
- Wiring `openai-compatible` into the Worker is KAN-152 Stage 1 and needs its own owner decision and a passing
  eval; this design does not authorize it. We make no claim about the quality of a customer's model.

## 9. Runner (E1)

For executable evidence, the customer runs QB's runner (`verify/`, `sandbox/`) as the `cadence-runner` Compose
service, in credential-free containers on their own host. Results are posted as `qb-review-evidence/1` bound to
`run_id + base_sha + patch_sha256` (`review/bridge.cjs`). Until signed, trusted ingestion exists, Cadence keeps
such evidence labelled "Imported, unverified" (`worker/evidence.js`, ruling 11175). Trusted ingestion (signed
runner identity, the D3 trusted runner architecture) is milestone M4 and a separate design. The CLI is optional
and uses the same runner.

## 10. Upgrades and rollback

- **Versioning.** Semantic versions; each release states its storage format. Today's store has format 2 with an
  automatic, transactional migration from format 1 (`worker/store.js`), and an older Worker reading newer storage
  answers `503 storage_unsupported` without overwriting. Enterprise upgrades reuse exactly this.
- **Supported versions (E4).** Fixes are made for the current and the immediately prior supported Cadence minor.
  No release frequency is promised.
- **Upgrade procedure.** (1) Record the current image digests, `docker compose down`, then snapshot the data
  volumes. (2) Change the image digests in `compose.yaml` to the new release. (3) `docker compose up -d`;
  migrations run per workspace on first access, in one transaction each. (4) Check `/api/health` (`revision`,
  `schema_version`, `storage_schema_version`) and run the shipped smoke (sign in, list workspaces, open one
  review, export).
- **Rollback.** Roll back **only by restoring the pre-upgrade snapshot** together with the recorded previous
  digests; never point an older image at migrated storage (it answers `storage_unsupported`, by design). Then
  re-run the health check and smoke.
- The customer chooses when to upgrade. We do not push updates.

## 11. Support boundary (E4, proposed)

**Proposed terms: planning targets only, pending staffing and contract. No guaranteed resolution time. This is
not an enterprise support claim.**

- Hours: weekdays 9:00–17:00 US Central, excluding US holidays.
- Critical issue: acknowledgement within 4 business hours. Routine: within 2 business days.
- Patches: the current and the immediately prior supported Cadence minor.

| We support | Customer owns |
|---|---|
| The Cadence images, `compose.yaml`, configuration schema, migrations and upgrade procedure | The Linux host, Docker, networking, egress policy, TLS certificates, private CA |
| The GHES adapter on the qualified GHES build(s) | GHES itself, the internal App registration and its secrets |
| The Entra ID OIDC integration, once qualified | Entra tenant configuration, group claims, user lifecycle |
| The model adapter contract (OpenAI-compatible API, strict schema), if AI is enabled | The model server, its weights, capacity and accuracy |
| Fail-closed behaviour and the audit-log format | Log retention, SIEM, backups and restores |
| Fixes on the two supported minors | Applying upgrades |

Support access is never standing: no phone-home, no remote shell. Diagnostics are a customer-generated bundle
(config with secrets removed, health output, recent error codes), consistent with the no-content logging rule.

## 12. Out of scope (first design partner)

- Helm charts, Kubernetes, multi-node or HA deployments (E2).
- Multi-tenant installs, or one install serving several customer organizations.
- GitHub.com as the enterprise source; GHES below 3.22; any GHES build or IdP not yet qualified (E3).
- IdPs other than Entra ID; SAML; SCIM provisioning.
- Any hosted model provider, and any fallback to one (E5).
- Repository writes or drafts (KAN-150); executing PR code inside `cadence-api`.
- Trusted runner ingestion (M4 / D3); runner evidence stays "Imported, unverified".
- Public availability, published pricing, self-serve signup (E1).
- Any actual deployment, licence issuance, contract or support commitment (11421).

## 13. Test plan (before any compatibility claim)

- Built today: the two fixtures in section 2.
- With the GHES adapter: the full GitHub fake suite (`test/ghfakes.js`) re-run with `web_base`/`api_base` pointing
  at a GHES-style host, plus the literal-URL guard test and a `/meta` version-floor test (3.21 refused, 3.22
  accepted).
- With the model adapter: fixture 2 repeated against the OpenAI-compatible adapter; tests that
  `allow_external_fallback` cannot be true, that `anthropic`/`workers-ai` cannot be selected in an enterprise
  build, and that no request reaches a host other than `base_url`.
- SSO: fake Entra ID OIDC provider; wrong issuer or tenant, bad signature, expired token, nonce mismatch, missing
  group → no session.
- Audit log: every action in section 6 emits exactly one line; a corpus scan proves no diff text or token appears.
- Upgrade/rollback: format-1 → format-2 migration and `storage_unsupported` tests (exist today) run against the
  SQLite backend; a snapshot-restore drill.
- **Real qualification (E3):** the above, plus both section 2 fixtures, run on the design partner's exact GHES
  build and Entra tenant inside their network. Only after that may the build or IdP be described as verified.

## 14. Open questions and risks

Open questions for the senior/owner
- **Q1 Licence enforcement.** E1's annual per-organization licence must work offline (section 4). A signed
  licence file checked locally, but with what behaviour at expiry: warning only, read-only, or refusal to start?
- **Q2 Config validation code.** 11421 accepts design only, so no enterprise config validator is written here.
  When may a pure, runtime-unused validator for the section 3/5/8 config land (rejecting external model hosts,
  `allow_external_fallback: true`, hosted providers, GHES below 3.22)?
- **Q3 Host sizing.** Who measures and states the minimum host spec for the Compose install, and on what hardware,
  given no infrastructure purchases are authorized?
- **Q4 Runner in the first offer.** E1 includes the runner, but its evidence stays "unverified" until D3/M4. Is
  that acceptable for the design partner, or does the runner part of the offer wait for trusted ingestion?

Risks
- `workerd` Durable Object persistence for self-hosting must be validated under load and crash; this is the
  largest technical unknown.
- GHES API differences across versions (preview headers, App token endpoints) need a version matrix from 3.22 up.
- Customer model quality varies; the strict schema and citation check limit damage but cannot make a weak model
  useful. AI stays advisory and off by default.
- The E4 targets depend on staffing that does not exist yet; they must not appear in customer-facing material as
  commitments.
