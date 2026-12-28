# Trusted runner (D3 / M4): architecture and slice 1

Status: **design + verification code only. Fakes only. Not wired. No infrastructure exists.**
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
| 10 | dispatch was assigned to this controller | `runner_unknown_identity` |
| 11 | freshness: lifetime ≤ 900 s, not in the future (60 s skew), not expired, not issued before the dispatch, dispatch window open | `runner_stale` |
| 12 | binding: each of request digest, repo, PR, base, head, patch digest equals the **dispatch** and equals what Cadence **observes now**; every check is in the plan with the same criterion | `runner_binding_mismatch` (with `mismatches[]`: field, against `dispatch`/`current`) |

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
- **Single use.** When the signature is valid for a run Cadence dispatched and has not consumed, the result carries
  `consume: run_id` whatever the later outcome (stale, mismatch, accepted). The caller marks it consumed with `commitRun`.
  A genuine-but-wrong result therefore cannot be followed by a "better" one for the same run. A forged or unsigned attempt
  never consumes the run, so an attacker cannot burn a legitimate run.
- Freshness bounds plus the dispatch window bound how long a captured attestation is useful; the consumed set must be kept
  at least until the dispatch expires (after that, an unknown dispatch is rejected anyway).
- Size limits are enforced on bytes before parsing and on counts and lengths after.

## What a verified result can and cannot say

`runnerEvidence(result, items)` maps checks to criteria:

- any planned check for a criterion **failed** → `failed`, source `executed-check`, label "Attested by a QB runner — executed check";
- **every** check for it passed → `passed` (it covers only what those checks test; it is not a judgment that the whole
  criterion is met);
- errored, skipped or not-run checks, or no planned check → `unknown`;
- a rejected result → every criterion `unknown`, label "Runner result rejected — unverified", no attested check carried.

Missing, mismatched or manual evidence stays unverified (11416). Model output can never be turned into an executed check.

## Slice 1 (this change)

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

## Deferred (not in this slice)

- Any route, Durable Object storage, alarm or UI for dispatch or ingest; the controller→Cadence authentication channel
  beyond the signature (e.g. mTLS or a pull model like the 11229 local worker).
- Persistent dispatch and consumed-run storage (format, retention, reset cleanup per 11324), and per-workspace caps.
- Key registry management: where public keys live (Worker config), rotation, revocation workflow, owner-only change process.
- The real controller and VM: image build and pinning, network isolation proof, resource limits, teardown evidence. **No
  provisioning, live execution or spend is authorized** (11416, 11418).
- Choosing and executing checks from criteria (the plan is a fixture here), supported languages and test runners.
- Exports and hand-off for attested results; how attested and imported evidence appear side by side.
- Starting scope is approved public demo repos only; private repos stay excluded (D2, 11418).
