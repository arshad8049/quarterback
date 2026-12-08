# KAN-106 evaluation v2: launch packet (plan revision 15: FROZEN, ONE P-Mac BATCH AUTHORIZED)

## Revision 15 status (current)

- **Frozen.** `status.frozen` is `true` and `qb_under_test.sha` is `ffa3cac5a98f655e84821d256e5f4db8ab2e7c56`. That commit is the test-only audit pin that supersedes `6c465be` (senior 10953 A1; Jira 10957). Its compiler, harness and `lib/` bytes are identical to `6c465be`.
- **Authorized:** `batch.authorized_profiles` is `["P-Mac"]` and `host_label` is "P-Mac / owner M3 Pro 18GB" (10952).
- **Owner consent:** KAN-106 10959, verbatim "I approve one 12-item local Qwen diagnostic batch on my Mac". This allows ONE batch only.
- **Window:** `2026-12-08T15:01:36Z` to `2026-12-09T15:01:36Z` (09:01:36 CST to 09:01:36 CST the next day). It bounds when an item may start, not how long the run lasts.
- **Model:** `qwen2.5-coder:14b`, installed with a full digest match (10958). No download.
- **Identities:** `plan.json` sha256 for revision 15 is `8aa08539e7e47452b7024324d6d0c3943fc536c978001fb8120e284f05279f4d`. The packet (`5454552d…`/143), specs (`dc579940…`/24), compiler (`aa8a467f…`/90), harness (`5970707f…`/10), rubric (`895d5050…`) and base SHAs are unchanged.
- **CI on the audit pin `ffa3cac`:** ci run **48087823482: success**. unit 20: 1548 tests, 1535 pass, 0 fail, 13 skipped. unit 22 and unit 24: 1636 tests, 1633 pass, 0 fail, 3 skipped. integration 82/82; T-LIFE 1/1; `kan106-offline-evidence` 5/5. The revision 15 head needs its own exact-head CI.
- **Cold label (10952 item 3):** COLD admission is the conservative budget rule, not proof of an observed physical cold start. The warm rule checks remaining residency, not that the model has already been loaded for 21 minutes. No classification code or threshold changed.
- **Stopping rules** follow 10953 A5. They are applied by the supervising operator, because `batch.js` does not implement every stop automatically. **Reporting** follows 10953 A6.
- **Before launch:**
  - exact-head CI on the revision 15 head;
  - a fresh host preflight (Ollama version 0.40.16, memory, no other Ollama clients, no loaded model);
  - an owner-supervised start inside the window.
- **Not authorized:** Claude or API calls, paid or cloud models, warm-up probes, downloads, reruns, replacements and global setting changes.

The rest of this page is the revision 14 packet, kept as history. Its "not authorized" status and its §5 gate list described revision 14.

# Revision 14 packet (history)

This is the one final launch packet the senior asked for in KAN-106 10940: "present one final launch packet referencing these approvals; no repeated semantic/fingerprint review unless those bytes change".

**Status.** No model run is authorized:
- `status.frozen` is `false` and `qb_under_test.sha` is `null`;
- `batch.authorized_profiles` is `[]` and `status.authorizes_model_runs` is `false`;
- `profiles.P-Mac.owner_approval` is `null`.

While preparing it, no model was called, the junior made no Ollama contact (not even TCP), nothing was pushed and no workflow was run.

**Why a separate document.** The review packet (`heldout-review-packet.md`) is the record the senior already reviewed byte by byte at `8eb2589`. This packet adds no semantic or fingerprint content. It only references that review and the approvals since, so it stands alone and the reviewed packet is left untouched. The machine-checked values stay in `eval-plan-v2.md` and `plan.json` (`plan-check.js`); the record behind this page is `plan.json` `launch_readiness_14` (not normative).

## 1. Exact identities

| what | identity |
|---|---|
| proposed code+harness (`qb_under_test.sha` once the senior sets it) | `6c465be52c7d91da698771d30467b492fe4388ab` |
| reviewed packet head (KAN-106 10940) | `8eb2589bbc1e07e5ba6ee8c060d7201bf35fd6af` |
| plan revision 14 (`plan.json`, `eval-plan-v2.md`) | `f958b1592b153946cf8ed92a726b3950049a89f9` |
| launch packet head (this document) | the commit that adds this file, a child of `f958b15`; it cannot name its own SHA, so it is reported on Jira |
| `plan.json` sha256 (revision 14) | `8b2eb7a278b239f5208449eb30b056ba70a870034a9a3b3dd3e93b9f18b00650` (revision 13: `6b2a6f70…`) |
| held-out packet manifest (143 files) | `5454552d3df551fde1d28e3e6e343f517761a95d252711800e19a0a3b34c8c0d` |
| spec manifest (24 files) | `dc579940a10b595ec4032d01677d3d6f562e30ce8a3a49b72000100b3ce3ecc5` |
| compiler manifest (90 files, `HARNESS-FREEZE.json`) | `aa8a467fdd77bd590aab0ea94b82ed9bc51593f652eea790859a1bc5d8837ada` |
| harness manifest (10 files, `HARNESS-FREEZE.json`) | `5970707fd7c7f3220e8d31f80f796b09ef5eebc62a0dd576adb8138dc6e18022` |
| refusal adjudication rubric | `895d505031347cd3648a07dbfc22c179445b06fb1e45109c1afcab5eaedb7254` |
| base commits | the 12 `held_out.base_shas` in `plan.json`, unchanged (all matched in 10940) |
| model | `qwen2.5-coder:14b`, digest `9ec8897f747e246e970bc5cfdda85d22f1123dc2e3d34978a010a75968716849`, Q4_K_M |
| Ollama server | v0.40.16 (`d63b702609c4300a2ca07be2bdb0adb9834725e5`) |

**The code identity and the packet identities stay separate.** `qb_under_test` is the code+harness revision `6c465be`. The launch head descends from it and may differ only in `plan.json`, `held-out/` and `docs/` (`freeze.js` `revisionProblems`; it returns `[]` for `f958b15` against `6c465be`).

**Unchanged since the reviewed `8eb2589`:** the packet, spec, compiler and harness manifests (recomputed here with `freeze.js --packet` and `--check-harness`), the rubric and the base SHAs. Under 10940, no repeated semantic or fingerprint review is needed. Only `plan.json` (revision 14) and `docs/` changed.

## 2. Approvals, by Jira ID

| Jira | who | what |
|---|---|---|
| KAN-106 10930 | owner | decisions H02/H03/H05/H08 (in revision 13; H03 present-null sampled) |
| KAN-106 10932 | senior | the refusal adjudication rubric accepted; the clarification (handoff question) fix closed |
| KAN-106 10940 | senior | packet/fingerprint review **passed** for `8eb2589`: packet 143 files `5454552d…`, specs 24 `dc579940…`, compiler 90 `aa8a467f…`, harness 10 `5970707f…`, rubric `895d5050…`, all 12 base commits matched. Ollama v0.40.16 source facts (§3). Asked for this launch packet |
| KAN-106 10943 | owner | quiet window, verbatim: "any time you have connection is a quite run window" |
| KAN-106 10944 | owner | host preflight (§3) |
| KAN-106 10947 | owner | host label "P-Mac / owner M3 Pro 18GB" |
| KAN-107 10942 | (record) | Cloudflare Workers Builds failures on branch heads are preview configuration, not code |
| KAN-107 10946 | owner | Cloudflare Workers Builds set to production-branch-only |

None of these is a model-run authorization or a freeze (§5).

## 3. Host profile and preflight (P-Mac)

- **Label (10947):** "P-Mac / owner M3 Pro 18GB".
- **Window (10943):** any time the owner's Mac is connected; zone America/Chicago, which is also the grading zone and the `preflight_tz` zone. During a run the owner keeps other Ollama clients idle (plan §5, unchanged).
- **Hardware:** Mac15,6; Apple M3 Pro, 11 logical CPUs; 18 GiB (19327352832 B, exactly `profiles.P-Mac.min_total_memory_bytes`); macOS 27.2.1 (26B131). Platform `darwin`, arch `arm64`.
- **Preflight (10944)**, run by the owner on 2026-12-07 at about 01:55 UTC:
  - `/api/version`: `{"version":"0.40.16"}`;
  - `/api/ps`: `{"models":[]}` (no model loaded);
  - `launchctl getenv OLLAMA_KEEP_ALIVE`: empty, so the source default 5m applies. Caveat: `launchctl` shows only the launchd environment.
- **Ollama v0.40.16 source facts (senior, 10940):**
  - keep-alive: the default is 5m; a negative value means infinite; 0 means none;
  - idle timers reset after requests, and memory pressure can expire a model earlier;
  - `load_duration` is on completed responses only and is `omitempty`: a missing value is **unknown, not zero**;
  - `/api/ps` `expires_at` is a snapshot.
- **What this means for the run.** The plan already applies these facts; no rule changes:
  - A missing or invalid `load_ms` is `load_telemetry_missing`, never a no-load, and it blocks a clean qualification.
  - At the default 5m, `/api/ps` can never show the 1260 s of remaining residency the warm rule needs, so every item is admitted under the cold rule. COLD admission is a conservative budget rule, not proof of an observed physical cold start (10952 item 3).
  - Setting `OLLAMA_KEEP_ALIVE=-1` (or ≥ 21m) for the run stays the owner's choice.
  - `batch.js` reads the host snapshot again at launch, and the running version must still be 0.40.16.

## 4. CI evidence

- **Exact head `8eb2589`** (descends from `6c465be`; differs only in `plan.json`, `held-out/H03` and `docs/`):
  - ci run **47727868709: success**: unit 20 1547 tests, 1534 pass, 0 fail, 13 skipped; unit 22 and unit 24 1635 tests, 1632 pass, 0 fail, 3 skipped; integration 82/82; T-LIFE 1/1; `kan106-offline-evidence` 5/5;
  - qb30-reproduce run **47727868652: success**.
- **Earlier, on `f0ceea0`:** ci 46959162536 and qb30-reproduce 46959162596, both success.
- **Historical red, kept:** run 46213167523 on `d90f840` (unit 20/22/24; host-zone tests; fixed by `457554e`, tests only).
- **Cloudflare:** the Workers Builds failures on branch heads are preview configuration, not code (KAN-107 10942). They no longer run on branch heads (KAN-107 10946).
- **Revision 14 heads** (`plan.json` and `docs/` only) have not run on CI. The head that will carry `qb_under_test.sha` needs its CI recorded (prelaunch gate 6).
- **Local checks on `f958b15`** (Node 20.20.2; local only, not multi-version CI):
  - `plan-check.js` agrees;
  - `freeze.js --check-harness` matches;
  - `revisionProblems` against `6c465be` returns `[]`;
  - `node --test test/unit/kan106*.test.js`: 423 tests, 423 pass, 0 fail.

## 5. What remains gated (senior + owner)

These are the normative `status.prelaunch_gates` still open. Nothing in this packet closes them.
1. **Senior:** set `qb_under_test.sha` (proposed `6c465be52c7d91da698771d30467b492fe4388ab`), `status.frozen=true` and `batch.authorized_profiles: ["P-Mac"]`, in a new plan revision (gate 7).
2. **Owner:** authorize model runs on P-Mac (gate 4).
   - `profiles.P-Mac.owner_approval` means the owner's approval of this host **and its local-model time**, which is model-run authorization, so it stays `null` until the owner gives it.
   - The same revision sets `host_label` to "P-Mac / owner M3 Pro 18GB".
   - It also sets `window_start_utc` and `window_end_utc`. `batch.js` needs finite UTC bounds. "Any time connected" sets no bound, and the junior does not choose one. Proposal: the start is the authorization time; the end is a bound the owner or senior names, which only limits how long the authorization is valid.
   - These four fields are `null` in revision 14 for a second reason too. The committed freeze candidate must refuse with "no owner-named host label" and "no approved time window" (`test/unit/kan106-eval-v2-batch.test.js`, frozen at `6c465be`), so they belong in the authorization revision.
3. **Telemetry (gate 5, the part still open):** show on the pinned server that QB records `load_ms` (`load_duration`) on every call. The v0.40.16 source part was checked by the senior in 10940. This can only be shown with an authorized model call.
4. **CI (gate 6):** record CI for the head that carries `qb_under_test.sha`.

## 6. Launch procedure (after authorization only)

1. **Freeze.** The senior commits the freeze revision with the fields in §5. The launch head descends from `6c465be` and changes only `plan.json`, `held-out/` and `docs/`.
2. **Check.** The owner, on P-Mac, in a connected window, with other Ollama clients idle, checks out the launch head. `plan-check.js` must agree and `freeze.js --check-harness` must match.
3. **Launch.** Run `sh bench/kan106-eval-v2/run-batch.sh P-Mac <launch head SHA>`. Before any model contact, `batch.js` refuses on any of these:
   - the plan is not frozen;
   - a revision, packet, spec or base hash mismatch;
   - the profile is not authorized;
   - no label, approval or current window;
   - a host mismatch;
   - `intent/.env` exists;
   - a digest mismatch;
   - **`preflight_tz`**: a generated-check child does not report America/Chicago. This is an evaluator/host refusal, not a model failure.
4. **The batch: 12 diagnostic items** (8 supported, 4 refusal; H01…H12 in order).
   - One run each: no retry, no replacement, no warm-up.
   - Model concurrency 1.
   - Flags: `--agent dry-run --no-llm-context --no-llm-verify --l1-profile qwen-14b-staged --l1-budget 420 --deadline 15`.
   - Time limits: per call 240 s; L1 total 420 s; child timeout 1200 s.
   - Grading zone America/Chicago.
5. **Score and report** with `score.js` and `gates.js` (Q1-Q5). Refusal relevance goes to human adjudication under the frozen rubric. P-Mac is never pooled with any other profile.

**What the run does not do or claim:**
- **No default-model change:** `model.customer_default` and `model.default_change` stay `false`.
- **No full coding-task claim:** the agent is dry-run, so the run says nothing about coding-task success.
- It also does not show population reliability, run-to-run stability, beta readiness, L2/L4 with Qwen, or any profile not run.

**Reload and deviation rules: unchanged** (plan §4, `gates.keep_alive`):
- A load is detected only from per-call `load_ms` ≥ 1000. It is never inferred from elapsed time.
- In a WARM-admitted item, a detected load on any call is a deviation.
- In a COLD-admitted item, only a load on the first call is exempt. A load on call 2 or later is a deviation, even if it is the only one.
- A deviation keeps the evidence and the scoring, charges all its time to Q4, and makes the profile incomplete.
- Missing telemetry is reported apart from a deviation and also blocks a clean result.
- There is never a retry or replacement on a deviation.
- A verdict is never pass or clean with a deviation or missing telemetry.

## 7. Labels and disclosures (unchanged)

- **A diagnostic, not a blinded benchmark.** The 12 items are "junior-drafted, owner-reviewed diagnostic requests". They are not a blind research holdout, not independently owner-authored and not unseen research tasks.
- **The packet is reviewer-exposed.** Once product changes are informed by it, it is development/regression evidence only. Later generalization claims need a fresh independent set.
- **H07:** the reference tolerance vs exact-comparison disclosure stands as written in the review packet (§4.7).
- **Requirements:** stated/inferred requirements are sampled by reference tests; only truly unspecified inputs are out of scope (10907, 10930).
