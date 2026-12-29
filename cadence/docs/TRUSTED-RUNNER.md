# Trusted runner (D3 / M4): architecture and slice 1

Status: **design + verification code only. Fakes only. Only cleanup is wired (reset and alarm prune, 11460); no dispatch, ingest or runner execution. No infrastructure exists.**
Decisions: owner D3 in KAN-152 11418, senior KAN-141 11416 (and 11349, 11175). Card KAN-141 stays open through M4.

## What this is for

Today QB evidence reaches Cadence as a file someone uploads (`qb-review-evidence/1`, `worker/evidence.js`). It is labelled
"Imported — unverified" forever, because a run ID inside an uploaded file cannot authenticate itself (11349). M4 replaces
that with evidence Cadence can trust: a QB-operated runner executes approved checks against the exact PR head, and Cadence
**independently** matches run ID, base, head and patch digest before it shows any executed result.

11418 asks first for a fake end-to-end review showing a real catch, an unknown, and a rejection on binding mismatch. Slice 1
delivers that through the real verification code with a fake controller and a fake VM
(`test/trusted-runner.test.js`, "11418 fake end-to-end review").

## Components and trust boundaries

```
 GitHub (public demo repos only, read-only)                    Inference host (D1, separate; not involved here)
        ^  pinned fetch of base/head/patch                         (no link to the runner)
        |
 +------+----------------------+    signed attestation    +-------------------------------------------+
 |  Trusted controller (QB)    | -----------------------> |  Cadence (Cloudflare Worker + DO)          |
 |  - holds the Ed25519 key    |   (outbound HTTPS only)  |  - issues run IDs, records dispatches       |
 |  - fetches pinned inputs    | <----------------------- |  - holds controller PUBLIC keys only        |
 |  - starts/destroys the VM   |    job: run ID + binding |  - verifies, then labels results           |
 |  - records what it observed |      + check plan        +-------------------------------------------+
 +------+----------------------+
        |  input: pinned tree + check plan, nothing else
        v
 +-----------------------------+
 |  Disposable Linux x86_64 VM |   UNTRUSTED. One per job, destroyed after.
 |  - no signing key           |   No GitHub credentials. No outbound network.
 |  - no GitHub credentials    |   Returns exit codes / output to the controller only.
 |  - no outbound access       |
 +-----------------------------+
```

| Boundary | Trusted for | Never trusted for |
|---|---|---|
| Cadence | run IDs, dispatch records, its own GitHub read of base/head, its own diff digest, the key registry | — |
| Controller | observing and reporting what the VM did; fetching the pinned input | criteria judgments; anything about a run Cadence did not dispatch |
| VM | nothing | everything it says is data the controller observes, never a signed claim |
| Uploaded files | nothing (stay "Imported — unverified") | — |
| Model output | nothing (stays advisory) | never becomes an executed check |

The VM is the only place PR code runs. It is isolated from the Cloudflare control plane and from the inference host (11416).

## Flow

1. **Dispatch (Cadence).** For an approved request version and a linked PR, Cadence calls `newRunId()` and `newDispatch()`.
   Every binding value comes from Cadence: `request_digest` (the approved version digest, `versionDigest`), `repo`, `pr`,
   `base_sha`/`head_sha` from its own GitHub read, `patch_sha256` from the diff it fetched, the assigned `controller_id`,
   and a check `plan` (`[{id, criterion_id}]`). The dispatch window is 30 minutes (`LIMITS.dispatchTtlSec`).
2. **Run (controller + VM).** The controller fetches the pinned base/head, verifies the patch digest itself, boots a fresh VM,
   runs only the planned checks, collects exit codes, destroys the VM and builds the payload.
3. **Attest (controller).** It signs the payload and posts the envelope to Cadence.
4. **Verify (Cadence).** `verifyAttestation(raw, ctx)` (below). On a verified result the caller calls `commitRun()` and maps
   checks to criteria with `runnerEvidence()`.

## Wire format: `cadence-runner-attestation/1`

Envelope (exact keys, nothing else):

```json
{ "schema": "cadence-runner-attestation/1", "alg": "Ed25519", "kid": "<controller key id>",
  "payload": "<base64url of the UTF-8 JSON payload>", "sig": "<base64url, 64 bytes>" }
```

Signing input: the UTF-8 bytes of `schema + "." + kid + "." + payload` (payload exactly as sent, base64url). Signing the
transmitted bytes avoids any JSON canonicalization ambiguity, and including `kid` and `schema` stops a signature being
moved to another key or format.

Payload (exact keys, own properties only):

| Field | Rule |
|---|---|
| `run_id` | `run_` + 26 base32 characters, issued by Cadence |
| `controller_id` | must equal the key's registered controller and the dispatch's controller |
| `runner` | `{kind:"ephemeral-vm", os:"linux", arch:"x86_64", image_digest:"sha256:…", vm_id}` |
| `request_digest`, `repo`, `pr`, `base_sha`, `head_sha`, `patch_sha256` | the binding; full 40-hex SHAs, `sha256:` + 64 hex |
| `tool` | `{name, version}` |
| `issued_at`, `expires_at` | integer seconds; lifetime 1–900 s |
| `checks` | at most 50 of `{id, criterion_id, status, exit_code, duration_ms, detail}`; `status` ∈ passed, failed, error, skipped, not-run; `detail` ≤ 500 chars |

There is deliberately no `verified`, `source`, verdict or criterion-pass field: the controller attests **observed checks only**
(11416). Any extra field (including JSON-parsed `__proto__`, `constructor`, `toString`) is rejected.

## Verification order and rejection codes

All codes are in the closed log set (`worker/log.js`). Order matters: cheap and unauthenticated checks first, nothing in
the payload is believed before the signature verifies.

| # | Check | Code |
|---|---|---|
| 1 | body is a non-empty string, ≤ 64 KiB **in bytes** (before parsing) | `runner_malformed` / `runner_too_large` |
| 2 | JSON envelope with exactly the allowed own keys and the known schema | `runner_malformed` |
| 3 | `alg` is exactly `Ed25519` and `sig` decodes to 64 bytes (`none`, HS256, empty, missing are refused) | `runner_unsigned` |
| 4 | `kid` is in the registry, `active`, inside `not_before`..`not_after`, with a valid 32-byte public key | `runner_unknown_identity` |
| 5 | Ed25519 signature over the signing input | `runner_bad_signature` |
| 6 | payload is UTF-8 JSON with the exact shape above; check count and detail length limits | `runner_malformed` / `runner_too_large` |
| 7 | payload `controller_id` equals the key's controller | `runner_unknown_identity` |
| 8 | run ID not already consumed | `runner_replay` |
| 9 | run ID matches a dispatch Cadence issued | `runner_run_unknown` |
| 10 | dispatch was assigned to this controller (no consume: 11439 Q2) | `runner_unknown_identity` |
| 11 | freshness: lifetime ≤ 900 s, not in the future (60 s skew), not expired, not issued before the dispatch, dispatch window open | `runner_stale` |
| 12 | binding: each of request digest, repo, PR, base, head, patch digest equals the **dispatch** and equals what Cadence **observes now**; every check is in the plan with the same criterion (an extra or re-mapped check is rejected; a duplicate ID is `runner_malformed` at step 6) | `runner_binding_mismatch` (with `mismatches[]`: field, against `dispatch`/`current`) |

### Independent matching

- **Run ID.** Cadence generates it and stores the dispatch. A result for a run ID Cadence never issued is rejected, so the
  run ID is a Cadence-side capability, not a self-asserted label (11349).
- **Base and head.** Compared with the dispatch (what Cadence asked for) and with `current` (Cadence's own GitHub read at
  ingest). If the PR moved after dispatch, the result is rejected with `against: "current"`: evidence for an old head is
  never shown as evidence for the new head.
- **Patch digest.** Compared with the dispatch and with the sha256 of the diff Cadence itself fetched now, so a different
  diff at the same head (for example after the base branch moved) is caught.
- **Approved version.** `request_digest` binds the result to the exact approved criteria.

### Replay and forgery defences

- Signatures are asymmetric. Cadence holds public keys only; a Cadence compromise cannot mint attestations. The VM never
  holds the key.
- `kid` and `schema` are inside the signing input (no key or format substitution). The algorithm is fixed (no `none`, no
  downgrade).
- **Single use (senior 11439 Q2).** When the result is authenticated and attributable to the issued dispatch **and** its
  expected controller, it carries `consume: run_id` whatever the later outcome (stale, mismatch, accepted). A forged or
  unsigned attempt, or a validly signed result from a controller the run was not dispatched to, never consumes the run,
  so nobody can burn a legitimate run. A genuine-but-wrong result cannot be followed by a "better" one for the same run.
- **Atomic disposition.** `commitRun(store, result, now)` writes one record per run in one store call:
  `{run_id, disposition: accepted|rejected, code, fields, at}`. Consumption and disposition cannot be persisted apart.
- **Minimal rejection metadata (Q3).** A rejected record keeps only the code and the names of mismatched fields, never
  SHAs, digests, checks, details or the attestation. A PR that moved after dispatch is rejected, not stored as evidence
  for the old head.
- Freshness bounds plus the dispatch window bound how long a captured attestation is useful; the consumed set must be kept
  at least until the dispatch expires (after that, an unknown dispatch is rejected anyway).
- Size limits are enforced on bytes before parsing and on counts and lengths after.

## What a verified result can and cannot say

`runnerEvidence(result, items)` maps checks to criteria:

Coverage is measured against the **dispatched plan**, not against what the result chose to report (senior 11439 Q5).
A verified result carries `plan` and `coverage: {complete, missing[]}`; every planned check must be reported exactly once.

- any reported check for a criterion **failed** → `failed`, source `executed-check`, label "Attested by a QB runner —
  executed check". An explicit failure is preserved even when a sibling check is missing; the gap is named in the evidence;
- the criterion has at least one planned check and **every** planned check for it was reported once and passed →
  `passed`, "N of N planned checks passed" (it covers only what those executed checks test; it is not a judgment that
  the whole criterion is met);
- a planned check that did not report (`missing[]`), an errored, skipped or not-run check, or no planned check → `unknown`.
  There is no empty pass: an empty plan or an empty result passes nothing;
- extra checks, swapped or wrong criterion bindings and duplicate check IDs reject the whole result;
- a rejected result, or a result without its dispatched plan → nothing passes; a rejected result is `unknown` everywhere,
  label "Runner result rejected — unverified", no attested check carried.

Pilot limits accepted by the senior (11439 Q4): 64 KiB, 50 checks, 500 characters per detail, 900 s attestation
lifetime, 60 s skew, 30 min dispatch window. Ed25519 with public verification keys only in Cadence is accepted (Q1).

Missing, mismatched or manual evidence stays unverified (11416). Model output can never be turned into an executed check.

## Slice 1

- `worker/runner/attest.js`: `newRunId`, `newDispatch`, `verifyAttestation`, `commitRun`, `runnerEvidence`. Pure, no I/O.
- `test/runner-fakes.js`: fake controller (per-run Ed25519 key via WebCrypto, never written to disk) and fake VM (evaluates the
  repository's own invoice fixture with `node:vm`, no require/process/timers; no outside PR code).
- `test/fixtures/runner/`: the check plan for `fixture:invoice-js#1`, and a frozen attestation (public key only; private key
  discarded by `make-frozen.mjs`) that proves the wire format is stable across Node 20/22/24.
- `test/trusted-runner.test.js`: positive cases, every rejection class above, and the 11418 fake end-to-end review:
  - **real catch:** at head 1, `total([{cents:105,qty:1}],{taxPct:10})` returns 115 (`Math.floor`), the plan expects 116, so
    C2 ("tax … rounded half-up") is `failed` with the attested detail;
  - **unknown:** C1's shipping test is `test.skip` at head 1, so it is `skipped` → `unknown`, never passed; C3 has no runner
    check → `unknown` (the deterministic test check flags the skip separately, with its own label);
  - **rejection on binding mismatch:** the head-1 attestation offered while Cadence sees head 2 → `runner_binding_mismatch`,
    every criterion unknown;
  - head 2 (the fix push) under a new dispatch attests both planned checks passed.
- A guard test: nothing outside `worker/runner/` imports the verifier, `index.js` has no runner route, `wrangler.toml` sets no
  runner switch or key.

## Slice 2: dispatch and consumed-run storage (senior 11439; fakes only, not wired)

`worker/runner/store.js` (`RunnerStore`) is the Durable-Object-side storage. It is tested only against the in-memory DO
storage fake (`test/runner-store.test.js`). Only its reset and prune are wired (see Cleanup integration below).

- **Keys** (one workspace = one DO): `runner:dispatch:<run_id>` holds the dispatch record exactly as `newDispatch` built
  it; `runner:consumed:<run_id>` holds `{run_id, disposition, code, fields, at, retain_until}` — minimal metadata only
  (Q3), never SHAs, digests, checks, details or the attestation. The prefix does not overlap the record store's keys.
- **Dispatch once.** `putDispatch` refuses a malformed record (`runner_malformed`) and a run ID that already has a
  dispatch or consumed record (`runner_replay`).
- **Verify then consume.** `check` loads only that run's two records and calls `verifyAttestation`; `commit` consumes in
  **one transaction**: it re-checks that the run is not consumed (else `runner_replay`) and still dispatched (else
  `runner_run_unknown`), writes the consumed record with its disposition and deletes the dispatch. A stale snapshot,
  a reload, or a reset between verify and commit therefore cannot double-consume or revive a run. `verify` = check +
  commit and reports `committed`.
- **Retention.** `prune(now)` deletes a dispatch once `expires_at + 60 s` has passed and a consumed record once
  `retain_until` (= dispatch `expires_at + 60 s`) has passed. Inside that window a replay is `runner_replay`; after it,
  the run is unknown, so an old attestation is still rejected.
- **Reset.** `reset()` deletes every `runner:` key (paged list, 128-key delete chunks) in one transaction, all or
  nothing, and leaves other workspace keys alone. After a reset an old attestation is `runner_run_unknown` and nothing
  is written.
- **Storage errors** (get, put, delete, list) fail closed as `storage_failed` (HTTP 503) and leave storage unchanged.

## Cleanup integration (senior 11460; cleanup only)

`worker/index.js` uses the store for exactly two things. Nothing dispatches, ingests or verifies through a route; there
is no runner route, no runner UI and no runner execution (`test/runner-cleanup.test.js` enforces it).

- **Reset.** `POST /api/workspace/reset` (authenticated; `workspace.delete` permission) already sets `purge_retained`.
  When the workspace saves that state, `RunnerStore.resetIn(txn)` deletes every `runner:` key **inside the same storage
  transaction** as the workspace reset. If listing or deleting fails, the whole transaction rolls back: the request
  returns 503 `storage_failed`, the in-memory workspace is discarded, storage is unchanged (neither half reset) and a
  retry starts over. Usage counters, other prefixes and the guest retention key are untouched as before.
- **Reset vs commit.** Runner state changes (dispatch, commit, prune, reset) run one at a time per Durable Object
  instance (`RunnerStore.exclusive`). A commit that finishes first is deleted by the reset; a commit after the reset
  finds no dispatch (`runner_run_unknown`) and writes nothing. Nothing is revived after a reload or an alarm.
- **Alarm prune.** For signed-in workspaces the existing alarm, after automatic re-review jobs, calls
  `prune(floor(now_ms / 1000))` — runner times are seconds, alarms milliseconds. `prune` returns `next_at`, the first
  second at which a surviving record can go; the alarm is armed for `next_at * 1000` only if that is earlier than the
  alarm already armed (an automatic re-review keeps its time and an earlier prune wakeup does not run a job early, it
  rearms for the job). No runner record → no runner alarm (no empty wakeups). Replay protection is kept through
  `retain_until` and removed one second later. A failed prune deletes nothing, is logged as `storage_failed` and is
  retried 10 minutes later; it never throws out of the alarm, so other alarm work is not starved. Duplicate alarms are
  idempotent. Guest workspaces never prune (their alarm deletes the whole workspace at expiry, unchanged).

## Deferred

- Any route, Durable Object storage, alarm or UI for dispatch or ingest; the controller→Cadence authentication channel
  beyond the signature (e.g. mTLS or a pull model like the 11229 local worker).
- Per-workspace caps on open dispatches.
- Key registry management: where public keys live (Worker config), rotation, revocation workflow, owner-only change process.
- The real controller and VM: image build and pinning, network isolation proof, resource limits, teardown evidence. **No
  provisioning, live execution or spend is authorized** (11416, 11418).
- Choosing and executing checks from criteria (the plan is a fixture here), supported languages and test runners.
- Exports and hand-off for attested results; how attested and imported evidence appear side by side.
- Starting scope is approved public demo repos only; private repos stay excluded (D2, 11418).
