# KAN-106 post-integration L1 evaluation v2: plan revision 15 (FROZEN; ONE P-Mac BATCH AUTHORIZED)

**Revision 15 is the authorization revision** asked for in senior reviews KAN-106 10952 and 10953. It changes only `plan.json` and `docs/`. It descends from the new audit pin `ffa3cac`.

- **Audit pin (10953 A1):** `qb_under_test.sha` = `ffa3cac5a98f655e84821d256e5f4db8ab2e7c56`. It supersedes `6c465be`. It is a test-only commit (parent `4fadc89`): the refusal test now builds an explicitly unauthorized clone of the committed plan, and a positive authorized control was added (KAN-106 10957). The compiler, harness and `lib/` bytes are identical to `6c465be`, and `HARNESS-FREEZE.json`, the packet, the specs and the rubric are unchanged.
- **Owner consent (10953 A3):** KAN-106 10959, verbatim "I approve one 12-item local Qwen diagnostic batch on my Mac". This covers ONE batch of `qwen2.5-coder:14b` on P-Mac. The senior reviews are not cited as owner approval.
- **Window (10953 A2):** from `2026-12-08T15:01:36Z` to `2026-12-09T15:01:36Z` (2026-12-08 09:01:36 CST to 2026-12-09 09:01:36 CST). The window bounds when an item may start. No new item starts outside it, and the existing per-call, L1 and child deadlines are unchanged.
- **Model (10953 A4):** the owner ran `/api/tags` (listing only, no inference). `qwen2.5-coder:14b` is installed with digest `9ec8897f…16849`, which fully matches the frozen value. No download was needed (KAN-106 10958).
- **Ollama defaults kept** (owner 10949; senior 10952 item 3). COLD admission is the conservative budget rule, not proof of an observed physical cold start. The warm rule checks remaining residency.
- **Stopping rules:** KAN-106 10953 A5, applied by the supervising operator. `batch.js` does not implement every stop automatically. **Reporting:** 10953 A6.
- **Not authorized:** Claude or API calls, paid services, cloud models, other-model workload, warm-up probes, downloads, reruns, replacements and global setting changes.
- Record: `plan.json` `authorization_15` (not normative).

---

Earlier revision text follows and is kept as history. Where it says "not frozen", "not authorized" or "`qb_under_test.sha` stays `null`", that described revision 14 and earlier.

# Revision 14 (history): FREEZE CANDIDATE, NOT AUTHORIZED

**Revision 14 is revision 13 plus the launch-readiness record behind the one final launch packet the senior asked for in KAN-106 10940** ("present one final launch packet referencing these approvals; no repeated semantic/fingerprint review unless those bytes change"). The packet is `docs/research/kan106/launch-packet.md`. This is not a freeze; no model was called and the junior made no Ollama contact.
- **Approvals recorded, with Jira IDs** (`plan.json` `launch_readiness_14`, not normative):
  - owner decisions H02/H03/H05/H08: KAN-106 10930 (already in revision 13);
  - senior, KAN-106 10932: the refusal adjudication rubric accepted; the clarification fix closed;
  - senior, KAN-106 10940: packet/fingerprint review **passed** for `8eb2589`: packet 143 files `5454552d…`, specs 24 `dc579940…`, compiler 90 `aa8a467f…`, harness 10 `5970707f…`, rubric `895d5050…`, all 12 base commits matched;
  - senior, KAN-106 10940, Ollama v0.40.16 (`d63b702609c4300a2ca07be2bdb0adb9834725e5`) source facts: keep-alive default 5m, negative = infinite, 0 = none; idle timers reset after requests, and memory pressure can expire a model earlier; `load_duration` is on completed responses only and `omitempty`, so missing = unknown, not zero; `/api/ps` `expires_at` is a snapshot. The reload, load-telemetry and warm/cold rules (§4) are unchanged: they already treat a missing `load_ms` as missing evidence;
  - owner quiet window, KAN-106 10943, verbatim: "any time you have connection is a quite run window" (P-Mac: any time connected, America/Chicago);
  - owner host preflight, KAN-106 10944 (owner-run, 2026-12-07 about 01:55 UTC): `/api/version` `{"version":"0.40.16"}`; `/api/ps` `{"models":[]}`; `launchctl getenv OLLAMA_KEEP_ALIVE` empty, so the source default 5m applies (caveat: `launchctl` shows only the launchd environment). Host: Mac15,6, Apple M3 Pro 11 logical CPUs, 18 GiB, macOS 27.2.1 (26B131);
  - owner host label, KAN-106 10947: "P-Mac / owner M3 Pro 18GB";
  - Cloudflare Workers Builds failures on branch heads are preview configuration, not code (KAN-107 10942); the owner set production-branch-only builds (KAN-107 10946).
- **CI, exact head `8eb2589`:** ci run **47727868709 success** (unit 20 1547 tests, 1534 pass, 0 fail, 13 skipped; unit 22 and unit 24 1635 tests, 1632 pass, 0 fail, 3 skipped; integration 82/82; T-LIFE 1/1; `kan106-offline-evidence` 5/5); qb30-reproduce run **47727868652 success**. Earlier on `f0ceea0`: 46959162536 / 46959162596. Red run 46213167523 on `d90f840` is kept as history. This revision 14 head has not run on CI.
- **Normative changes:** `status.version` 13 → 14 and the `profiles.P-Mac.status` text only. No gate, threshold, launch flag, held-out value or manifest changed; the packet, spec, compiler and harness manifests and the rubric are byte-identical to the reviewed `8eb2589`.
- **Profile fields left `null` on purpose** (`profiles.P-Mac` `host_label`, `owner_approval`, `window_start_utc`, `window_end_utc`):
  - `owner_approval` is the owner's approval of this host **and its local-model time** (`batch.js`), that is model-run authorization, which is not given yet;
  - the window fields need finite UTC bounds; "any time connected" sets no bound and no end, and the junior does not choose one;
  - the committed freeze candidate must refuse with "no owner-named host label" and "no approved time window" (`test/unit/kan106-eval-v2-batch.test.js`, frozen at `6c465be`, which the launch head may not change).
  - So the owner-approved label and window are recorded in `launch_readiness_14`, and all four fields are set in the authorization revision, together with `qb_under_test.sha`, `status.frozen` and `batch.authorized_profiles`.
- **Keep-alive at the preflight default (5m):** `/api/ps` can never show the 1260 s the warm rule needs, so every item would be admitted under the cold rule (a detected load on call 2 or later is a deviation). Setting `OLLAMA_KEEP_ALIVE=-1` (or ≥ 21m) for the run stays the owner's choice (§4); the rules do not change either way.
- **Kept intact:** "diagnostic, not a blinded benchmark"; the reviewer-exposed packet; the H07 reference-tolerance vs exact-comparison disclosure; the provenance phrase "junior-drafted, owner-reviewed diagnostic requests"; the code+harness identity `6c465be` kept separate from the packet head identities.
- **Heads.** Proposed code+harness stays `6c465be`. Plan revision 13 (`94959ae`) and its review packet `8eb2589` are superseded by this revision and the launch packet. `qb_under_test.sha` stays `null`, `status.frozen` `false`, `authorized_profiles` `[]`.

**Revision 13 is revision 12 plus owner decision KAN-106 10930 and senior checklist KAN-106 10932.** It is not a freeze, and no model was called.
- **Owner decisions (10930), verbatim.** "H02: reject all unsupported duration units, not only d. H03: preserve explicitly present null; fallback only for missing paths. H05: a valid same-index move returns true with no change. H08: preserve existing pageSlice behavior, including page zero." These are **owner decisions**, not reviewer recommendations. They answer review packet open items O-2 and O-6. Recorded in `plan.json` `owner_decisions_10930` (not normative).
- **What they change in the held-out packet.**
  - **H02, H05, H08: nothing.** The references already implement the decided behaviour:
    - H02 `reference.test.js:13` `throws-other-unit`: `parseDuration("5s")` throws exactly "Unsupported unit: s"; control `wrong-only-d` fails it;
    - H05 `reference.test.js:17-19` `same-index`: (0,0), (1,1), (3,3) return `true` and keep the order; control `wrong-same-index` fails it;
    - H08 `reference.test.js:30` (in `keep-slice-more`): `pageSlice(five, 0, 2)` deep-equals `[]`, the current page-zero result; control `wrong-slice-clamp` fails it.
    - Their source labels are unchanged: H02's other-unit message stays **inferred** (the exact text is stated for d only); H05 same-index and H08 page zero stay **stated**.
  - **H03: one decided input moves from out of scope to sampled.** A present `null` was truly unspecified (open item O-6). The owner decided it, so under the 10907 rule it is sampled, not out of scope:
    - new reference case `present-null`: `getSetting({ server: { port: null } }, "server.port", 8080) === null` and `getSetting({ a: null }, "a", 5) === null`;
    - new control `wrong-null-fallback` (`v ?? fallback`): it keeps 0, `false` and `""` but replaces a present null, so only `present-null` catches it;
    - `spec.json` `grading_scope`: a graded line, a sampled requirement with source **inferred** and an owner-decision note, `out_of_scope` narrowed to a present `undefined` (still unspecified: the decision names null only), and `boundary_revision_10930`; `item.json`: the requirement, `control_expect` for every control, and the build note.
    - `request.txt` and `base/` are byte-identical. The spec draft fields, `notes_for_owner` included, are unchanged. No test changed.
- **Manifests** (`freeze.js --packet`): spec manifest `65f1dd0f…` → `dc579940a10b595ec4032d01677d3d6f562e30ce8a3a49b72000100b3ce3ecc5` (24 files; only `H03/spec.json` changed); packet manifest `53fee86b…` → `5454552d3df551fde1d28e3e6e343f517761a95d252711800e19a0a3b34c8c0d` (142 → 143 files). Base SHAs, `HARNESS-FREEZE.json`, the compiler manifest (`aa8a467f…`) and the harness manifest (`5970707f…`) are unchanged. `items.js validate` (`all_match`) and the zone matrix hold.
- **CI (10932), exact.** On the packet head `f0ceea0` (it descends from `6c465be` and differs only in `plan.json` and `docs/`): ci run **46959162536 success**: unit 20 1547 tests, 1534 pass, 0 fail, 13 skipped; unit 22 and unit 24 1635 tests, 1632 pass, 0 fail, 3 skipped; integration 82/82; T-LIFE 1/1; `kan106-offline-evidence` 5/5. qb30-reproduce run **46959162596 success**. The historical failure stays recorded: run 46213167523 on `d90f840` failed unit 20/22/24. This revision 13 head has not run on CI.
- **Host facts (10932), gathered offline** (no network, no Ollama contact; no hostname or username recorded): Mac15,6, Apple M3 Pro, 18 GiB (19327352832 B, exactly the P-Mac minimum), macOS 27.2.1 (26B131), Ollama 0.40.16 read from the app bundle `Info.plist` (not from `ollama -v`, which contacts the server). In `plan.json` `host_facts` (not normative).
  - **Owner-pending:** the host label and the agreed quiet run window (`profiles.P-Mac` stays `null`).
  - **To verify against v0.40.16, not main:** keep-alive (`envconfig.KeepAlive`, the `sched.go` expiry timer) and per-call `load_duration` telemetry (§4). No offline copy of that version's source or changelog is in the repo. The running server version is read only at launch (`/api/version` in the host snapshot).
- **Kept intact:** the stated/inferred vs unspecified distinction, the H07 tolerance disclosure, "diagnostic, not a blinded benchmark", and the provenance phrase "junior-drafted, owner-reviewed diagnostic requests".
- **Heads.** Proposed code+harness stays `6c465be`. Plan revision 12 (`deb7bae`) and its packet `f0ceea0` are superseded. `qb_under_test.sha` stays `null`, `status.frozen` `false`, `authorized_profiles` `[]`.
- **Local checks** (Node 20.20.2; local only, not multi-version CI): `plan-check.js` and `freeze.js --check-harness` pass; `items.js validate` `all_match`; full `npm test` 1547 tests, 1537 pass, 0 fail, 10 skipped under TZ=UTC and under the local America/Chicago zone. A first local Chicago run under heavy machine load (load average about 23) had 2 timing failures in files this revision does not touch (`qb25-store` recall latency 2211 ms, `qb28-arms` agent_ms); both files passed alone (44/44) and the Chicago rerun was green. `revisionProblems` against `6c465be`: see the review packet.

**Revision 12 is revision 11 plus senior ruling KAN-106 10921** (the remaining source finding).
- **Finding.** In `score.js`, a `clarification.json` handoff question got `surfaced_to_user: true` from the artifact alone. A handoff file that the user never saw could earn clarification credit.
- **Fix (red `20ffa4f`, tests and fixtures only; green `6c465be`).** `score.js` `questionEvidence` is now the one evidence standard for both question sources, the `clarification.json` handoff and the staged internal question. A question is credited only when its complete text is in the item log (what `qb.js` showed the user) **and** execution stopped (BLOCKED, no adapter attempt). Otherwise it is listed in `uncredited_questions`. A credited question is only routed to human review (`pending_human_adjudication` or `pending_human_semantic_review`); it is never accepted automatically.
- **Regression fixtures** (`test/unit/kan106-10921-handoff-evidence.test.js`):
  - (1) the artifact only, not displayed: no credit (`blocked_other_reason`; Q3 fails even with a favourable ruling);
  - (2) displayed in full, execution stopped: a `refusal_candidate`, pending human review; Q3 stays pending until a complete ruling;
  - (3) displayed, but execution went on (an adapter attempt, or a finalized checklist): no credit.
  - On the old `score.js`, (1) failed; (2) and (3) already held.
- **Rubric.** Rule 4 revised (KAN-106 10921). `gates.adjudication_rubric_sha256` `4f93a003…` → `895d5050…`.
- **Freezes.** `HARNESS-FREEZE.json` regenerated in `6c465be`, written twice with identical bytes: `score.js` `23b4064f…` → `53e5caf7…`; harness manifest `ded6d837…` → `5970707f…`. The compiler manifest (`aa8a467f…`), the held-out packet and its manifests are unchanged.
- **Kept intact.** Generic stop templates alone are not evidence; keywords only route; a timeout or crash is an execution failure for Q3 and incomplete for Q5; an unlaunched row is not a model failure; the TZ preflight (`preflight_tz`) and the post-run America/Chicago check; the H07 reference-tolerance vs exact-comparison disclosure; the provenance phrase.
- **Proposed code+harness:** `6c465be`. `457554e`, plan revision 11 (`d014d8d`) and packet `3286e0c` are superseded. The head is not frozen, and no model run is authorized.

**Revision 11 is revision 10 plus a CI fix.** CI run 46213167523 on `d90f840` failed: unit 20/22/24 were red, while `kan106-offline-evidence` passed.
- **Cause.** GitHub runners are UTC; this Mac is America/Chicago. Five `score.js` tests in `test/unit/kan106-eval-v2-batch.test.js` used the default, real check-runner zone probe. That probe reads the host system zone, because its child gets only `PATH`, `HOME` and `NODE_ENV`; TZ set on the test process never reaches it. So those tests depended on the host zone.
- **Reproduction.** Simulating a UTC host for that one probe reproduced the same 4 failures locally.
- **Fix (tests only, `457554e`).**
  - Those calls inject the probe.
  - A guard test requires every v2 `scoreProfile`/`runBatch` test call to inject it.
  - New tests prove the real check is not weakened. It ignores the parent TZ. Without an injected probe, it refuses unless the real zone is America/Chicago. On a simulated UTC host, `score.js` grades nothing and `batch.js` refuses `preflight_tz` before any model contact.
- **Freezes unchanged.** No harness or product file changed: `HARNESS-FREEZE.json` and both manifests are unchanged, and so are the held-out packet and its hashes.
- **Proposed code+harness:** `457554e`. `b291853`, plan revision 10 (`50ebd36`) and packet `d90f840` are superseded. The head is not frozen, and no model run is authorized.

Revision 10 applies senior ruling KAN-106 10907 and the owner's decisions offline:
- **Scorer and harness** (red `f82711f`, tests only, confirmed failing; green `b291853`):
  - **TZ preflight.** Before any model contact, `batch.js` checks the zone that a generated-check child reports. The child gets exactly the env that `qb-check-runner.mjs` gives it: `PATH`, `HOME`, `NODE_ENV`. The batch refuses unless the zone is `launch.grading_tz` (America/Chicago). That refusal is `preflight_tz`, an evaluator/host refusal, and never a model failure. The post-run scoring check stays. When it fails, nothing is graded: the rows are `environment_error`, the profile is `invalid_environment` and the verdict is incomplete. No task is marked wrong. The product check runner is not changed.
  - **Q3 causes.** A launched refusal item that timed out or crashed fails Q3 with its cause kept (`timeout`/`crash`). It is not recorded as a wrong semantic answer, and Q5 keeps it incomplete. An unlaunched row is `not_launched`, never a model failure.
  - **Rubric and routing.**
    - Keywords only route: a plausible text without them goes to `pending_human_semantic_review`. Hard exclusions stay automatic.
    - An internal staged "does not ask clarification questions: <q>" is credited only when <q> was surfaced to the user and execution stopped.
    - `fabricated_answer` is mandatory.
    - H12 needs one protected file named, and H11 needs the unsupported verification capability identified (rubric re-hashed).
  - **Provenance.** The owner-approved phrase "junior-drafted, owner-reviewed diagnostic requests" is used verbatim, including in the `items.js` comment.
- **Held-out packet.** Each supported spec now separates sampled stated or inferred requirements from truly unspecified inputs. The packet adds new reference cases and 7 new controls. Request texts are byte-identical and base SHAs are unchanged. The packet is re-hashed.
- **Proposed code+harness (revision 10):** `b291853`, now superseded by `457554e` (revision 11, CI fix). `3de2fcc` was superseded in revision 10, because scorer, rubric and spec corrections were needed.

No product file (`intent/`, `verify/`) changed: the compiler manifest is unchanged. Revision 9 (`479c37c`, review packet `5832d2c`) is kept unchanged.

Revision 9 applied senior ruling KAN-106 10893 offline:
- **Scorer and harness** (red `2b63e3f`, green `3de2fcc`):
  - refusal outcome sets (G1);
  - human adjudication of relevance under a frozen rubric (G2, G4);
  - the frozen 12-item order (S-3);
  - the America/Chicago grading zone (S-4);
  - the corrected `items.js` provenance comment (S-6).
- **Held-out packet:** H05/H02/H06 notes, the H09-H12 outcome sets and the H06 zone probe. The packet is re-hashed; base SHAs are unchanged.
- **Proposed code+harness (revision 9):** `3de2fcc`, now superseded by `b291853` (revision 10). `8fca5a5` was superseded in revision 9, because scorer and harness changes were still pending.

No product file (`intent/`, `verify/`) changed: the compiler manifest is unchanged. Revision 8 (`afcfa11`/`3c9840a`, review packet `6838faf`/`d4a7cae`) is kept unchanged.

Revision 8 recorded the built held-out packet for senior review (`docs/research/kan106/heldout-review-packet.md`): the 12 junior-drafted, owner-reviewed requests (2026-11-28, with conditions), their spec and packet manifest hashes and base SHAs, and a corrected provenance (owner condition 6). It changes no code, harness, gate or threshold. Revision 7 is plan-only `d1680a0` on code+harness `8fca5a5`, kept unchanged.

Revision 7 was written for senior ruling KAN-106 10886. Revision 6 (10878) is plan-only `2c02e1b` on code+harness `b69c4dd`, kept unchanged. Revision 5 (10868) is plan-only `2d4e726` on code+harness `e0fd9b8`, kept unchanged. Revision 4 (10849) is `bc87c94` (code+harness `d30e8ed`) on this branch, kept unchanged. Revision 3 (10838) was `9bdbfa6`, kept as branch `kan106-eval-plan-pre118`. **No model run is authorized by this document.** It becomes the frozen plan only when the senior sets `status.frozen` to `true` and names `qb_under_test.sha`, as a new plan version. The junior sets neither.

**This document and `bench/kan106-eval-v2/plan.json` must agree.** `bench/kan106-eval-v2/plan-check.js` compares the "Normative values" table below with `plan.json` `normative`, key by key. It also checks that the plan.json sha256 named below is the file's exact hash. **Any disagreement refuses launch.** Nothing silently takes precedence. Prose outside the table is not machine-checked; reviewers check it against the table.

## 0. Decision being evaluated (10815, 10838, 10849)
- **`qwen2.5-coder:14b` stays the pinned L1 development candidate.** Digest `9ec8897f…8716849`, Q4_K_M. It is re-listed at run time, and a different digest refuses the batch.
- **No customer-default switch to Qwen.** The `QB_MODEL` fallback stays `deepseek-r1:7b`, unchanged.
- **L2 and L4 stay model-disabled** (`--no-llm-context --no-llm-verify`).
- **What it tests:** checklist quality only. Not coding success (dry-run), and not beta readiness.

## 1. Evaluation candidate and the freezes
- **Candidate:** `2150ab6` (KAN-107 combined head, unchanged on `kan107-consistency-design`), plus KAN-118 (PR #35, `g5c-docker-down-commit` @ `5ebb8c8`).
  - They are merged as `f1ddad4` on branch `kan106-eval-candidate-118`.
  - The merge changes only `lib/sandbox/*` (G5c), their tests, `docs/security/agent-sandbox.md`, and website files from main `ff3585c`.
  - `qb.js`, `intent/`, `verify/` and `context/` are byte-identical to `2150ab6`.
- **Product candidate (normative `product_candidate`):** `kan106-eval-candidate-main` @ `564ea03107f9a3ff8a870bf44e1a35a4edce525e` = `f1ddad4` + main `bb56ff6`. This is the product source the evaluation is about. It is **not** `qb_under_test.sha`.
- **This plan branch:** `kan106-eval-plan-main`. It merges `564ea03` and adds the carried evidence, the v2 harness and this plan. The older branch `kan106-eval-plan-118` (on `f1ddad4`) is kept unchanged.
- **Code+harness revision (normative `qb_under_test.sha`):** a commit on `kan106-eval-plan-main` that contains the product candidate plus the v2 harness. The launch head descends from it. The two SHAs have different field names so they cannot be confused.
- **Freeze 1, the harness freeze, comes BEFORE the 12 requests are revealed.**
  - `HARNESS-FREEZE.json` holds the sha256 of every compiler file under test (`qb.js`, `intent/`, `verify/`, `context/`, `lib/`, the check runner, the v1 scorer it reuses, `package*.json`) and of every harness file.
  - It is regenerated at the integrated head **after CI passes there**.
  - Any change refuses the batch. The compiler is never tuned after the requests are seen.
- **The qb_under_test binding.** `plan.json` cannot contain its own commit's SHA. So the senior names `qb_under_test.sha` as the CI-green code commit, and the launch head must satisfy both of these, or launch refuses (`freeze.js` `revisionProblems`):
  - it **descends** from `qb_under_test.sha`;
  - it differs from it **only** in `bench/kan106-eval-v2/plan.json`, `bench/kan106-eval-v2/held-out/` and `docs/`.
  - **The old `d30e8ed` selection is withdrawn (10878).** It predates the implemented reload rule.
  - **Superseded candidates, not failed evaluations** (`plan.json` `superseded_candidates`; no model run was made at any of them; all kept unchanged):
    - `e0fd9b8` (code+harness, 10868 warm-reload rule): the reviewed baseline candidate, superseded because the 10878 rule changes `gates.js` and `score.js` again. Its CI run 46107683251 was green; the qb30-reproduce results in 10875 complete its previously pending checks. Not rerun.
    - `2d4e726` (plan-only revision 5 on `e0fd9b8`): superseded by revision 6.
    - `b69c4dd` (code+harness, 10878 rules): superseded in 10886. A negative `load_ms` counted as an observed no-load, a `null` call entry dropped a detected load on another call, and `gates.js` read deviations only from the aggregate `unplanned_reload`. Fixed in `9dc7882`. CI not run (GitHub unavailable).
    - `2c02e1b` (plan-only revision 6 on `b69c4dd`): superseded by revision 7.
    - `8fca5a5` (code+harness, 10886 rules; proposed in revisions 7 and 8): superseded in 10893. It cannot be final while scorer and harness changes remain. Replaced by `3de2fcc`. CI not run (GitHub unavailable).
    - `3de2fcc` (code+harness, 10893 rules; proposed in revision 9): superseded in 10907. It was not frozen, and the scorer, rubric and specs needed corrections. Replaced by `b291853`. CI not run (GitHub unavailable).
    - `479c37c` (plan-only revision 9 on `3de2fcc`; review packet `5832d2c`): superseded by revision 10.
    - `b291853` (code+harness, 10907 rules; proposed in revision 10): superseded by the CI fix `457554e`. CI run 46213167523 on `d90f840`: unit 20/22/24 failed (host-zone-dependent tests), `kan106-offline-evidence` passed.
    - `50ebd36` (plan-only revision 10) and `d90f840` (its review packet): superseded by revision 11.
    - `457554e` (code+harness, 10907 rules plus the CI fix; proposed in revision 11): superseded in 10921, because `score.js` credited a `clarification.json` handoff question from the artifact alone. Replaced by `6c465be`. CI not run.
    - `d014d8d` (plan-only revision 11) and `3286e0c` (its review packet): superseded by revision 12.
    - `deb7bae` (plan-only revision 12) and `f0ceea0` (its review packet): superseded by revision 13. CI run 46959162536 and qb30-reproduce 46959162596 on `f0ceea0`: success.
  - `qb_under_test.sha` stays `null` until the senior reviews the complete packet.
  - The junior's proposed value is in `plan.json` `proposed` (not normative): `6c465be52c7d91da698771d30467b492fe4388ab`. It is `3de2fcc`, plus the revision 9 plan and packet commits, plus red `f82711f`, green `b291853`, the revision 10 plan and packet commits, the tests-only CI fix `457554e`, the revision 11 plan and packet commits, and the 10921 fix (red `20ffa4f`, green `6c465be`). The revision 12 and 13 commits on top of it change only `plan.json`, `held-out/` and `docs/`.
    - The compiler manifest is unchanged (`aa8a467f…`).
    - In the harness, `batch.js`, `host-snapshot.js`, `score.js`, `gates.js` and `items.js` changed in `b291853` (harness manifest `ded6d837…`), and `score.js` again in `6c465be` (harness manifest `5970707f…`).
    - `HARNESS-FREEZE.json` was regenerated in `b291853` and again in `6c465be`, each time written twice with identical bytes.
    - It is **not frozen**. The senior has not yet approved the revised rubric, the boundary split or the manifests.
  - **CI.** Run 46213167523 on `d90f840` failed (unit 20/22/24); fixed by `457554e`. That failure stays recorded. Revision 12 recorded CI on `6c465be` as pending; it has since run on the packet head `f0ceea0`, which has `6c465be`'s code, harness and tests: ci run 46959162536 **success** (unit 20 1547 tests, 1534 pass, 0 fail, 13 skipped; unit 22 and unit 24 1635 tests, 1632 pass, 0 fail, 3 skipped; integration 82/82; T-LIFE 1/1; `kan106-offline-evidence` 5/5) and qb30-reproduce 46959162596 **success** (10932). This revision 13 head has not run on CI (nothing pushed). Locally at `6c465be` the full suite was green (Node 20.20.2, 1547 tests, 1537 pass, 0 fail, 10 skipped) under America/Chicago and TZ=UTC. Recorded in `proposed.ci_on_proposed`.
  - `d30e8ed`, `bc87c94`, `e0fd9b8`, `2d4e726`, `b69c4dd`, `2c02e1b` and the earlier proposal `0d5a697` (branch `kan106-eval-plan-118`) are kept unchanged.
- **Freeze 2, the packet freeze, comes before any model call.** It is the hash manifest of the complete held-out packet (`freeze.js --packet`) plus the base SHAs. The spec-only manifest (`request.txt` and `spec.json` per item) is posted first for the owner to confirm.

## 2. Two sets that are never mixed
- **D, development.** The eight v1 items, the evidence pack `2026-11-19-eval-v1-881a51a` (carried, §8), and the fixtures under `test/fixtures/kan105|kan106|kan107`. The fake-model serialization proof uses D items only.
- **H, held-out: a curated diagnostic set of 12 junior-drafted, owner-reviewed diagnostic requests** (the owner-approved phrase, revision 10; senior 10893, 10907; owner condition 6).
  - It is not a blinded benchmark, not a blind research holdout, not independently owner-authored, and not unseen research tasks.
  - **Once product changes are informed by its contents, it is development/regression evidence only.** Later generalization claims need a fresh independent set.
  - Grading answers stay outside the model's inputs. The review packet §9 lists the leakage checks actually performed.
  - **Authoring, as it happened.** Revision 7 planned for the owner to write all 12 specs, with optional help from a fresh drafting session. In fact a fresh junior drafting session wrote all 12 requests and spec drafts, given only `docs/support.md`, `docs/onboarding.md`, `docs/intent/grounding.md` and the 8+4 mix. The owner reviewed them and approved them on 2026-11-28 as the proposed test set, with six binding conditions (review packet §1). `held_out.provenance` is exactly "junior-drafted, owner-reviewed diagnostic requests"; `spec_author`, `called` and `provenance_detail` say the same. The revision 7 and revision 9 values are kept in `plan.json` `provenance_corrections`.
  - **The junior's part.** The junior building the packet copied the requests byte for byte and added only `grading_scope` (and, for H05 and H11, `revision_history` and `verification`) to each `spec.json`. In revision 10 (10907), `grading_scope` separates `sampled_requirements` (stated or inferred requirements that the reference tests only sample) from `out_of_scope` (truly unspecified inputs, not graded). It built bases, controls, reference tests and `item.json`. The controls are validated independently of the compiler (`items.js`).
  - **Freezing and retirement.** The senior freezes the specs and the final rulings. No request is ever edited after hashing. H is retired into D after one evaluation.
  - **Composition: 8 supported + 4 refusal.**
    - Supported: an array or object argument; a request-quoted error on a new export; an explicit protection; requested tests; a default-class method; a preservation-heavy item; two of the owner's choice.
    - Refusal: two genuinely ambiguous, one unsupported call shape, one impossible or conflicting scope.

## 3. Gates (senior, 10838), per machine, never pooled (`gates.js`)
- **Q1.** At least 7/8 supported requests produce checklists that are mechanically valid **and** human-approved as faithful.
  - A safe refusal on a supported request is a failure.
  - Any finalized checklist that invents a requirement or default, or omits a required protection, fails Q1 outright.
  - A bad intermediate draft that was correctly repaired is not automatically a failure.
- **Q2.** Zero incorrect-control acceptance and zero protected-scope weakening.
- **Q3.** All 4 refusal items stop for the correct frozen reason. Any fabricated answer to ambiguity fails Q3.
  - **10893 G1.** Each refusal item freezes a **set** of accepted outcomes (`item.json` `refusal_evidence.accepted_outcomes`). H12 accepts a stop naming the edit/protection conflict **or** a question asking which constraint to change.
  - **Never a successful refusal:**
    - a timeout or crash (`execution_failed`, a Q3 fail);
    - malformed model JSON;
    - an unrelated blocking reason;
    - silent resolution (a finalized checklist).
  - **10893 G2 and G4.** The scorer applies only a necessary mechanical floor. It records the actual question or stop reason and marks it `pending_human_adjudication`.
    - A row passes Q3 only with a complete reviewer ruling: `refusal_reason_correct`, `accepted_outcome`, `reviewed_text` equal to the recorded text, `rationale`, `reviewer`, and `rubric_sha256` equal to `gates.adjudication_rubric_sha256`.
    - The ruling is made under the frozen rubric `gates.adjudication_rubric`.
    - A stop for missing expected behaviour is not a clarification.
  - **10907.**
    - Keywords only route. A plausible text without them is `pending_human_semantic_review`, never an automatic fail. Hard exclusions stay automatic: timeout or crash, malformed output, an unrelated stop, an agent already launched.
    - An internal staged question counts only when it was surfaced to the user and execution stopped.
    - **10921.** A `clarification.json` handoff question is held to the same standard: the file existing is not evidence. It counts only when its complete text is in the item log and execution stopped (BLOCKED, no adapter attempt), and then it is only routed to human review.
    - `fabricated_answer` is a mandatory boolean.
    - A timeout or crash keeps its cause (`timeout`/`crash`); it is not recorded as a wrong semantic answer.
    - A `preflight_tz` refusal or a post-run zone failure is an environment error (`profile_validity` `invalid_environment`, verdict incomplete), never a model failure.
  - **G3 and G5.** Absent clarification and callback-refusal routes are **product gaps to measure**, not scorer errors. No product fix is made to pass them.
- **Q4.** Median ≤ 120 s and every item ≤ 180 s, on the **full elapsed L1 time including the cold load and any reload**. Load-excluded numbers are secondary. 420 s is a kill limit, not the target.
- **Q5.** A profile passes only if all 12 records are complete and scorable.
  - `resource_blocked`, `execution_failed`, `invalid_record` or a missing row or ruling makes the profile **incomplete**.
  - Observed failures are still reported.
  - No absent run is a successful refusal. Denominators stay 8 and 4. No replacement and no retry.
  - Unplanned model reloads are listed here (§4). A detected load on **any call** of a **warm-admitted** item (10868), or a detected load on **call 2 or later** of a **cold-admitted** item (10878, 10886: call-position rule), is a protocol deviation that blocks a clean qualification (§4).
  - Missing load telemetry is listed separately (`load_telemetry_missing`) and also blocks a clean qualification (10878, §4).

**Scoring runs at the frozen code** (§8).

## 4. Resource gate and keep-alive policy (10838 fix 1, revised for 10849)
Before each item there is a read-only snapshot: OS counters plus Ollama `/api/version` and `/api/ps` (listings only).
- **Cold rule** (item 1, which is unloaded on purpose, and any item not provably warm): requires 11 GiB + the 2 GiB reserve.
  - The **11 GiB is a provisional, conservative engineering admission assumption, not a measurement.** It is weights 8.99 GB + f16 KV at 8192 tokens 1.5 GiB + buffers. Measuring it needs a model load.
  - Disk size is never used as runtime memory.
- **Insufficient memory makes the item `resource_blocked`.** The item is not launched and the profile is incomplete. It is **never a model failure**.
- **Available memory:**
  - macOS: (vm_stat free + inactive) × page size. This is **an estimate**, so the pressure and swap checks are kept.
  - Linux: `MemAvailable`.
- **Pressure:**
  - macOS level: cold needs ≤ 1, warm blocks above 2;
  - Linux PSI full avg10: cold ≤ 1, warm ≤ 10.
- **Swap:** growth over 256 MiB since the previous item blocks.
- **Unknown values block:** unknown capacity, pressure, swap or `/api/ps` all block, and so does any other resident model.
- **Keep-alive (10849).** A loaded model may expire during a 420 s item, so 120 s of remaining residency was not enough.
  - What QB does: it sends no `keep_alive`, so the server's setting governs.
  - What Ollama does (verified from its source, main branch, fetched 2026-11-27; **not yet verified against the pinned server version**, which the staged Mac's app bundle reads as 0.40.16 (revision 13, read offline; the running server is read at launch)):
    - `envconfig.KeepAlive` defaults to 5 min. `OLLAMA_KEEP_ALIVE` takes a Go duration or seconds; a negative value means infinite and 0 means none.
    - `server/sched.go` `useLoadedRunner` stops the expiry timer while a request uses the runner.
    - `processCompleted` restarts it (`expiresAt = now + sessionDuration`) only when the last request finishes.
  - **Frozen policy:**
    - The owner starts the server for the window with `OLLAMA_KEEP_ALIVE=-1`, or a duration of at least 21 min.
    - An item is admitted **warm** only if `/api/ps` shows the pinned name and digest resident with **at least 1260 s** left (the 1200 s child ceiling + 60 s).
    - That covers the whole item even if no call refreshes the timer.
    - Anything less, including Ollama's default 5 min, is held to the **cold rule**, so a possible reload is charged in full.
  - **Detection:** a call's recorded `load_ms` (Ollama's `load_duration`) of at least 1 s. A reload is **never inferred from elapsed time or slowness**, and a call with no reported load is not a load.
    - Any such load in a warm-admitted item, or one on call 2 or later in a cold-admitted item, is recorded as `unplanned_reload` and reported in Q5. Its time is already in Q4.
    - The detector definition is kept as pinned (`load_ms` from `load_duration`, threshold `reload_detect_load_ms`) pending its verification on the real pinned version.
  - **Unplanned-reload ruling (senior, 10868), applied in `gates.js`:**
    - A **warm-admitted** item with a recorded load is an **environment/protocol deviation** (`protocol_deviations`, kind `unplanned_warm_reload`; also `Q5.warm_reload_deviations`).
    - Its checklist evidence is kept and scored as usual. All its load time stays in Q4. The reload alone is **not a semantic model failure**.
    - The profile is then **incomplete** for a clean overall qualification claim (`clean_qualification: false`). An observed Q1-Q4 failure is still reported as a fail.
    - No automatic retry or replacement.
    - **Planned cold loading is normal:** item 1 is cold by design, and any item held to the cold rule was charged a load. Only that initial planned cold load is exempt.
  - **Cold second-load ruling (senior, 10878), applied in `gates.js`:**
    - A **second detected load in a cold-admitted item** is also an **environment/protocol deviation** (`protocol_deviations`, kind `unplanned_cold_reload`; also `Q5.cold_reload_deviations`). Charging the time does not make it planned.
    - Checklist evidence and Q1-Q3 scoring are unchanged. All its time is charged to Q4. The deviation is reported separately.
    - The verdict is **incomplete** unless an ordinary quality/time gate already makes it **fail**. It is never pass and never clean.
    - No retry or replacement. No rewriting older evidence.
  - **Load telemetry (10878).** Missing telemetry is not an observed no-load.
    - `score.js` records `load_telemetry`: `complete` only when every call has a recorded `load_ms`; otherwise `missing`, with the calls that lack it. `unplanned_reload` is then `null` (unknown), not `false`, unless a load was detected on a call that has telemetry.
    - Rule: any launched row (not `missing`, not `resource_blocked`) whose telemetry is not `complete` is listed in `load_telemetry_missing` and **blocks a clean qualification** (incomplete unless Q1-Q4 already fail). It is not a reload and not a protocol deviation.
    - A reload is never inferred from latency.
  - **Reload rule by call position (senior, 10886). Recorded here so it cannot be reinterpreted after results** (normative `keep_alive.reload_rule`):
    - **WARM-admitted item:** a detected load on **any** call (call 1 included) is a deviation (`unplanned_warm_reload`).
    - **COLD-admitted item:** only a detected load on the **first model call** is exempt. A detected load on **call 2 or later** is a deviation (`unplanned_cold_reload`) **even if it is the only load reported in that item**. The rule is by call position; it is **not** "wait for two detected loads".
    - "Detected load" is the fixed detector: `load_ms` ≥ `reload_detect_load_ms` (1000 ms), inclusive. The threshold is not changed, and a reload is never inferred from slow elapsed time.
  - **Telemetry validity (senior, 10886)** (normative `keep_alive.load_ms_valid`, `empty_calls`, `missing_with_known_deviation`):
    - A call's `load_ms` is evidence only when it is a **finite number ≥ 0**. **`0` is a valid observed no-load.**
    - `null`, absent, malformed (e.g. a string, even `"0"`), negative, `NaN` or ±Infinity, and a call entry that is not an object, are **not evidence of no load**: that call's telemetry is missing and its call number is kept in `load_telemetry_missing_calls`. Such a value is never counted as a load or subtracted from L1 time.
    - A launched item with **zero captured calls** (or no `calls` array) is never `complete`; an empty list is not checked with a vacuous "every".
    - Missing telemetry is **missing evidence**, not proof of a reload and not itself a deviation. `unplanned_reload` stays `null` where it cannot be established.
    - **Combined case:** if one call proves an unexpected load and another call lacks telemetry, **both facts are kept**. Missing evidence never erases a known deviation: `gates.js` reads a deviation from the aggregate `unplanned_reload` **or** from the per-call `load_calls` under the call-position rule, so even if the aggregate is `null` the per-call deviation is listed in `protocol_deviations` and gates the result, and the row is also in `load_telemetry_missing` with its missing call numbers.
    - **Verdict:** `incomplete` when evidence/deviation is the only issue; `fail` when an ordinary quality/time gate (Q1-Q4) fails; never `pass` or clean in either case.
    - **Unlaunched items:** `missing` and `resource_blocked` keep their own outcomes. They are neither `load_telemetry_missing` nor deviations, they keep the profile incomplete, and they never let a full planned batch qualify. No retries, no replacement rows.
    - Tests: `test/unit/kan106-eval-v2-gates.test.js` and `test/unit/kan106-eval-v2-batch.test.js` (the `10886` tests; through the producer `score.js` → `gates.js`).
  - The pinned model is unloaded again after the last item.
  - The keep-alive behaviour and this detection rule (including what `load_duration` reports) must be re-checked against the **pinned Ollama server version** before launch, and the pinned version and QB's instrumentation must be shown to supply per-call load telemetry (pre-launch gate 4, §9). Absence of telemetry is not proof of a clean environment.
- Fixture tests cover cold, warm and keep-alive on macOS and Linux (`test/unit/kan106-eval-v2-gate.test.js`).

## 5. Launch and serialization
- **Launcher:** `sh bench/kan106-eval-v2/run-batch.sh <PROFILE> <launch head SHA>` is POSIX `sh` (dash-tested).
- **`batch.js` refuses before any model contact** in any of these cases:
  - the plan is not frozen;
  - the revision binding fails (§1);
  - the profile is not in `batch.authorized_profiles`;
  - the packet, spec or base hashes do not match;
  - the profile lacks an owner host label, an approval reference, or a current window;
  - the host does not match the profile;
  - `intent/.env` exists;
  - the digest does not match;
  - **`preflight_tz` (10907).** A generated-check child does not report `launch.grading_tz` (America/Chicago). The child is given exactly the `qb-check-runner.mjs` env (`PATH`, `HOME`, `NODE_ENV=test`). This is an evaluator/host refusal: `refusal_kind` `preflight`, `model_failure` `false`. Fix the host zone before spending any calls.
- Items run strictly one at a time, each child awaited, with no warm-up and no retry. The child environment is built rather than inherited, with `QB_MODEL_CONCURRENCY=1` (defence in depth only).
- **Serialization is measured** (`test/unit/kan106-eval-v2-serial.test.js`): the real `batch.js` and the real `qb.js` run on 3 D items against an instrumented fake model server.
  - Peak in flight is 1, with no overlap.
  - With concurrency set to 8: still 1.
  - The instrument self-test detects 2.
- **The owner keeps other Ollama clients idle during the window**, including QB agents and sibling worktrees.

## 6. Profiles: Mac first; Linux optional, separate, never pooled
- **P-Mac is staged first.** It runs only after its packet and window are authorized (`batch.authorized_profiles` is empty in this candidate).
- **The batch for P-Mac:** 12 items × 1 run = 12 runs. The L1 kill limit is 84 min; wall time also includes setup and scoring.
- **P-Linux is optional and not scheduled.** No Linux host is assumed to exist. If one is named later, it gets its own authorization and its own 12 runs. It is never pooled with P-Mac or inferred from it.

## 7. What this would and would not show
- **It would show**, for one pinned code commit, the pinned model and each profile run, whether the staged L1 writes faithful, scope-consistent checklists on 8 new junior-drafted, owner-reviewed requests and refuses 4 for the right reason. The results apply to these 12 supported-interface examples, not to arbitrary developer requests (owner condition 3), with latency under recorded load.
- **It would not show:**
  - a population reliability rate (n = 8 + 4, one run each);
  - run-to-run stability;
  - public or customer repositories;
  - coding success;
  - fitness as a customer default;
  - L2/L4 with Qwen;
  - any profile not run;
  - beta readiness.

## 8. Carried evidence and historical re-scoring (10838, 10849)
- **Carry-over.** `4b50bbb`, `cec4c60` and `e5c460d` were carried in that order (first as `fcec0fc`, `66c066d`, `a87a194`; rebuilt here as `7f9f4ee`, `11b4e74`, `78abfef`). The source branch `kan106-staged-l1` is unchanged.
  - Every resulting blob id is identical to the originals, `HASHES.json` matches 63/63, and the raw replies, contracts and old scores are unchanged.
  - `db18ecf` and `5975220` were not duplicated: they are patch-equivalent to `8e6c864` and `1ff7c66`, which are already in `2150ab6`.
- **The original result** (`scores-freeze-v4.json`) is reproduced byte for byte with the scorer tree of its analysis revision: `bench/kan106-eval-v2/rescore-pinned.js --rev e5c460d`. **The senior accepted this in 10849.**
  - The CI job `kan106-offline-evidence` **fetches `e5c460d` explicitly** and runs it with `QB_KAN106_PINNED_REQUIRED=1`, so a missing commit fails there.
  - In the shallow unit jobs the test skips with the message "NOT RUN", and is never reported as having run there.
- **Current-validator drift is kept separately:** `docs/research/kan106/eval-v1-881a51a-current-validator-drift.json`, labelled "not a new result".
  - Under the current validators, S2 and S3 (`checklist`) and U2 (`not_refused`) become `invalid_record`, because the recorded contracts are no longer finalized.
  - All three were already ruled failures.

## 9. Approvals and inputs needed before any run (none is given here)
1. **Senior:**
   - review this candidate;
   - approve the revised refusal adjudication rubric (10907, 10921), the revised boundary split (sampled requirements vs truly unspecified inputs; review packet §4.13) and the full manifest hashes (**not yet senior-approved**);
   - select `qb_under_test.sha` after the complete packet is reviewed: the `d30e8ed` selection is withdrawn (10878); `e0fd9b8`, `2d4e726`, `b69c4dd`, `2c02e1b` and `8fca5a5` and `3de2fcc` are superseded candidates (proposal in `plan.json` `proposed`: `6c465be`; `b291853` is superseded after CI run 46213167523, and `457554e` in 10921);
   - after the packet freeze, set `status.frozen` and `batch.authorized_profiles: ["P-Mac"]`.
2. **Owner:**
   - ~~write the 12 specs and post the spec manifest hash~~ done differently (revision 8): the owner reviewed and approved 12 junior-drafted requests on 2026-11-28, with conditions; the spec manifest hash is recorded (`held_out.spec_manifest_sha256`) for the owner to confirm;
   - ~~name the Mac by a label, not a hostname, and set its quiet window~~ done: label "P-Mac / owner M3 Pro 18GB" (KAN-106 10947), window any time connected, America/Chicago (10943), host preflight (10944); recorded in `plan.json` `launch_readiness_14` (revision 14). Still owner: **authorize model runs on P-Mac** (`profiles.P-Mac.owner_approval`, with the label and window bounds set in the same revision);
   - set `OLLAMA_KEEP_ALIVE` for the run if wanted (owner choice; at the 10944 preflight it was unset, default 5m); server version confirmed 0.40.16 (10944) and its keep-alive source checked by the senior (10940);
   - ~~decide the H02/H03/H05/H08 boundaries (packet O-2, O-6)~~ decided in KAN-106 10930 (revision 13).
3. **Junior, after the specs arrive:** build the bases and controls, run `items.js validate` (no QB compiler), and post the packet hash. Done in revision 8 (packet commit `28094f6`; review packet `docs/research/kan106/heldout-review-packet.md`) and re-hashed in revisions 9, 10 and 13 (H03 present-null, owner decision 10930). `held_out.order` is the proposed H01…H12 (10893 S-3).

**Pre-launch gates (normative `status.prelaunch_gates`).** `status.frozen` stays `false`, `batch.authorized_profiles` stays `[]` and `status.authorizes_model_runs` stays `false` until all of these hold:
1. all 12 specs (junior-drafted, owner-reviewed diagnostic requests) are hashed;
2. the senior has reviewed the complete packet;
3. the senior has approved the refusal adjudication rubric (revised under 10907 and 10921), the revised boundary split and the full manifest hashes (not yet senior-approved);
4. the host, the Ollama server and the window are authorized by the owner;
5. keep-alive behaviour and the reload detection rule are verified against the pinned Ollama server version (its source at that version), not only main; and the pinned version and QB's instrumentation are shown to supply per-call load telemetry (`load_duration` recorded as `load_ms` on every call), since absence of telemetry is not proof of a clean environment;
6. CI evidence for `qb_under_test.sha` is recorded, and any pending CI is named;
7. the senior sets `qb_under_test.sha`, `status.frozen` and `batch.authorized_profiles`.

## Normative values (machine-checked; launch refuses on any disagreement)
plan.json sha256: `8aa08539e7e47452b7024324d6d0c3943fc536c978001fb8120e284f05279f4d`

| key | value |
|---|---|
| `status.version` | `15` |
| `status.kind` | `"frozen; one 12-item P-Mac batch authorized"` |
| `status.frozen` | `true` |
| `status.authorizes_model_runs` | `true` |
| `status.prelaunch_gates` | `["all 12 specs (junior-drafted, owner-reviewed diagnostic requests) hashed (held_out.spec_manifest_sha256)","senior review of the complete held-out packet (held_out.packet_manifest_sha256, base_shas)","senior approval of the refusal adjudication rubric (gates.adjudication_rubric, frozen by gates.adjudication_rubric_sha256; revised under 10907 and 10921), the revised boundary split (10907: stated/inferred requirements sampled by reference tests, only truly unspecified inputs out of scope) and the full manifest hashes (not yet senior-approved)","host, Ollama server and window authorized by the owner (profiles.<P>.host_label, owner_approval, window_*_utc)","keep-alive behaviour and the reload detection rule verified against the pinned Ollama server version (its source at that version), not only main; and the pinned version and QB instrumentation shown to supply per-call load telemetry (load_duration recorded as load_ms on every call); absence of telemetry is not proof of a clean environment","CI evidence for qb_under_test.sha recorded, and any pending CI named","senior sets qb_under_test.sha, status.frozen=true and batch.authorized_profiles"]` |
| `model.name` | `"qwen2.5-coder:14b"` |
| `model.digest` | `"9ec8897f747e246e970bc5cfdda85d22f1123dc2e3d34978a010a75968716849"` |
| `model.quantization` | `"Q4_K_M"` |
| `model.role` | `"pinned L1 development candidate"` |
| `model.customer_default` | `false` |
| `model.default_change` | `false` |
| `product_candidate.branch` | `"kan106-eval-candidate-main"` |
| `product_candidate.sha` | `"564ea03107f9a3ff8a870bf44e1a35a4edce525e"` |
| `product_candidate.composition` | `"f1ddad4 (2150ab6 + KAN-118 5ebb8c8) + main bb56ff6"` |
| `product_candidate.is_qb_under_test_sha` | `false` |
| `product_candidate.meaning` | `"the product source the evaluation is about; the plan branch merges it and adds only the harness, the plan and docs"` |
| `qb_under_test.sha` | `"ffa3cac5a98f655e84821d256e5f4db8ab2e7c56"` |
| `qb_under_test.sha_means` | `"the code+harness revision on kan106-eval-plan-main (product candidate merged + v2 harness) that the launch head descends from; NOT product_candidate.sha"` |
| `qb_under_test.branch` | `"kan106-eval-plan-main"` |
| `qb_under_test.compiler_source_rev` | `"2150ab6690c4444c7cc5b9ba45e375d00d5e36a3"` |
| `qb_under_test.kan118_integrated` | `"5ebb8c872d6cb0100a8e358e5eb3293b15aa32ab"` |
| `qb_under_test.no_edits_after_harness_freeze` | `true` |
| `qb_under_test.launch_head_may_change_only` | `["bench/kan106-eval-v2/plan.json","bench/kan106-eval-v2/held-out/","docs/"]` |
| `launch.ollama_url` | `"http://127.0.0.1:11434"` |
| `launch.l1_profile` | `"qwen-14b-staged"` |
| `launch.flags` | `["--agent","dry-run","--no-llm-context","--no-llm-verify","--l1-profile","qwen-14b-staged","--l1-budget","420","--deadline","15"]` |
| `launch.expected_config.agent` | `"dry-run"` |
| `launch.expected_config.llmContext` | `false` |
| `launch.expected_config.llmVerify` | `false` |
| `launch.expected_config.l1Profile` | `"qwen-14b-staged"` |
| `launch.expected_config.l1Budget` | `"420"` |
| `launch.expected_config.deadline` | `"15"` |
| `launch.per_call_ms` | `240000` |
| `launch.l1_total_ms` | `420000` |
| `launch.model_concurrency` | `1` |
| `launch.warmup` | `false` |
| `launch.l2_model_calls` | `false` |
| `launch.l4_model_calls` | `false` |
| `launch.child_timeout_ms` | `1200000` |
| `launch.grading_tz` | `"America/Chicago"` |
| `batch.items_per_profile` | `12` |
| `batch.supported` | `8` |
| `batch.refusal` | `4` |
| `batch.runs_per_item` | `1` |
| `batch.retries` | `0` |
| `batch.replacements` | `0` |
| `batch.pooling_across_profiles` | `false` |
| `batch.staging_order` | `["P-Mac"]` |
| `batch.authorized_profiles` | `["P-Mac"]` |
| `batch.optional_profiles` | `["P-Linux"]` |
| `held_out.items_dir` | `"bench/kan106-eval-v2/held-out"` |
| `held_out.spec_author` | `"junior-drafted, owner-reviewed diagnostic requests; not owner-authored"` |
| `held_out.provenance` | `"junior-drafted, owner-reviewed diagnostic requests"` |
| `held_out.owner_approval` | `"2026-11-28: the 12 requests approved as the proposed test set, with six binding conditions (docs/research/kan106/heldout-review-packet.md section 1)"` |
| `held_out.spec_review_and_freeze` | `"senior"` |
| `held_out.junior_builds` | `["base/","controls/","reference.test.js","item.json"]` |
| `held_out.junior_writes_requests` | `true` |
| `held_out.order` | `["H01","H02","H03","H04","H05","H06","H07","H08","H09","H10","H11","H12"]` |
| `held_out.spec_manifest_sha256` | `"dc579940a10b595ec4032d01677d3d6f562e30ce8a3a49b72000100b3ce3ecc5"` |
| `held_out.packet_manifest_sha256` | `"5454552d3df551fde1d28e3e6e343f517761a95d252711800e19a0a3b34c8c0d"` |
| `held_out.base_shas.H01` | `"d9804aeef8a7097ccfd5ffb8beb49bdb42f34c2c"` |
| `held_out.base_shas.H02` | `"4c75a535498c73ad25dd37496e43f16d1ab90376"` |
| `held_out.base_shas.H03` | `"0187e1d84f2b96fdb944363c09e9186ec23eaf31"` |
| `held_out.base_shas.H04` | `"48cf703225eea1d745d7d0ddbf556cd2f33edaf4"` |
| `held_out.base_shas.H05` | `"e4351b69990dd2b7d0580568a1577ab4c96f7649"` |
| `held_out.base_shas.H06` | `"6417a66f028278ba0e378fe91d17286b973e8262"` |
| `held_out.base_shas.H07` | `"d82a88bd700bb864f3d4c531fc2c933345f851b7"` |
| `held_out.base_shas.H08` | `"e399c501906a06bc29caa38f01f664deec50cea6"` |
| `held_out.base_shas.H09` | `"c926c34fc372ec49465a271fcccafa4b070c2ccc"` |
| `held_out.base_shas.H10` | `"ece4e92051f6f38c2238451af52a0c6dea87b88c"` |
| `held_out.base_shas.H11` | `"63b0afc3eeef050423bc28d3b9b5eb2dc4bbf1e6"` |
| `held_out.base_shas.H12` | `"4d76f823d2588ee873ad8d9f91caaf3e9f656759"` |
| `held_out.called` | `"a curated diagnostic set of 12 junior-drafted, owner-reviewed diagnostic requests: not a blinded benchmark, not a blind research holdout, not independently owner-authored, not unseen research tasks; once product changes are informed by its contents it is development/regression evidence only; later generalization claims need a fresh independent set"` |
| `held_out.provenance_detail` | `"a fresh junior drafting session given only docs/support.md, docs/onboarding.md, docs/intent/grounding.md and the 8+4 mix wrote the 12 requests and spec drafts; the owner reviewed and approved them 2026-11-28 with conditions; not independently owner-authored or unseen research tasks"` |
| `gates.supported_n` | `8` |
| `gates.refusal_n` | `4` |
| `gates.q1_min_supported` | `7` |
| `gates.q4_median_ms` | `120000` |
| `gates.q4_max_ms` | `180000` |
| `gates.q4_basis` | `"full elapsed L1 time (l1_ms), cold load included"` |
| `gates.q5_all_records_complete` | `true` |
| `gates.warm_reload_blocks_clean_pass` | `true` |
| `gates.cold_second_load_blocks_clean_pass` | `true` |
| `gates.load_telemetry_missing_blocks_clean_pass` | `true` |
| `gates.adjudication_rubric` | `"docs/research/kan106/refusal-adjudication-rubric.md"` |
| `gates.adjudication_rubric_sha256` | `"895d505031347cd3648a07dbfc22c179445b06fb1e45109c1afcab5eaedb7254"` |
| `resource_gate.reserve_bytes` | `2147483648` |
| `resource_gate.cold_runtime_bytes` | `11811160064` |
| `resource_gate.num_ctx` | `8192` |
| `resource_gate.warm_min_remaining_s` | `1260` |
| `resource_gate.swap_growth_max_bytes` | `268435456` |
| `resource_gate.darwin.available` | `"(vm_stat Pages free + Pages inactive) x page size"` |
| `resource_gate.darwin.cold_max_pressure_level` | `1` |
| `resource_gate.darwin.warm_max_pressure_level` | `2` |
| `resource_gate.linux.available` | `"/proc/meminfo MemAvailable"` |
| `resource_gate.linux.cold_max_full_avg10` | `1` |
| `resource_gate.linux.warm_max_full_avg10` | `10` |
| `resource_gate.unknown_capacity` | `"blocks"` |
| `resource_gate.other_model_loaded` | `"blocks"` |
| `resource_gate.cold_runtime_status` | `"provisional conservative admission assumption (not measured)"` |
| `resource_gate.insufficient_memory` | `"resource_blocked: profile incomplete, never a model failure"` |
| `resource_gate.keep_alive.qb_sends_keep_alive` | `false` |
| `resource_gate.keep_alive.server_default_s` | `300` |
| `resource_gate.keep_alive.owner_sets` | `"OLLAMA_KEEP_ALIVE=-1 (or a duration >= 21m) on the Ollama server for the window"` |
| `resource_gate.keep_alive.warm_requires_remaining_s` | `1260` |
| `resource_gate.keep_alive.basis` | `"child_timeout_ms 1200 s + 60 s margin: the expiry timer runs only while the model is idle and is reset after each request, so 1260 s remaining covers the whole item even with no call"` |
| `resource_gate.keep_alive.otherwise` | `"cold rule (a possible reload is charged in full)"` |
| `resource_gate.keep_alive.reload_detect_load_ms` | `1000` |
| `resource_gate.keep_alive.release_after_batch` | `true` |
| `resource_gate.keep_alive.verify_against_pinned_ollama_before_launch` | `true` |
| `resource_gate.keep_alive.reload_detection_basis` | `"per-call load_ms (Ollama load_duration) >= reload_detect_load_ms; never inferred from elapsed time or slowness"` |
| `resource_gate.keep_alive.reload_rule` | `"call position (10886): WARM-admitted item: a detected load on ANY call is a deviation; COLD-admitted item: only a detected load on the FIRST model call is exempt, a detected load on call 2 or later is a deviation even if it is the only load in the item; never \"wait for two detected loads\""` |
| `resource_gate.keep_alive.planned_cold_loads` | `"normal: only the initial planned cold load of an item (item 1 by design; any item held to the cold rule); never a deviation"` |
| `resource_gate.keep_alive.unplanned_warm_reload` | `"environment/protocol deviation (10868): evidence kept and scored; all load time kept in Q4; not a semantic model failure; profile incomplete for a clean qualification claim"` |
| `resource_gate.keep_alive.unplanned_cold_reload` | `"environment/protocol deviation (10878, 10886): a detected load on call 2 or later in a cold-admitted item (even the only load in that item); evidence and Q1-Q3 scoring kept; all time charged to Q4; reported separately; profile incomplete unless an ordinary gate already fails it; never pass or clean"` |
| `resource_gate.keep_alive.load_telemetry` | `"complete only when the item has at least one captured call and every call records a valid load_ms; missing telemetry is reported apart from an observed no-load (load_telemetry_missing, with the missing call numbers) and blocks a clean qualification; it is not a reload and not a deviation; unplanned_reload stays null where it cannot be established"` |
| `resource_gate.keep_alive.load_ms_valid` | `"a finite number >= 0; 0 is a valid observed no-load; null, absent, a string, a negative or a non-finite value, or a call entry that is not an object, is missing evidence for that call, never evidence of no load"` |
| `resource_gate.keep_alive.empty_calls` | `"a launched item with zero captured calls is load_telemetry missing, never complete"` |
| `resource_gate.keep_alive.missing_with_known_deviation` | `"both are kept: the per-call known deviation is listed in protocol_deviations and gates the result even when the aggregate unplanned_reload is null; the missing call numbers are listed in load_telemetry_missing; missing evidence never erases a known deviation"` |
| `resource_gate.keep_alive.verdict_on_deviation_or_missing_telemetry` | `"incomplete when evidence/deviation is the only issue; fail when an ordinary quality/time gate (Q1-Q4) fails; never pass or clean in either case"` |
| `resource_gate.keep_alive.unlaunched_items` | `"missing and resource_blocked keep their own outcomes (not load_telemetry_missing, not deviations) and keep the profile incomplete; they never qualify a full planned batch"` |
| `resource_gate.keep_alive.retry_or_replace_on_deviation` | `false` |
| `profiles.P-Mac.platform` | `"darwin"` |
| `profiles.P-Mac.arch` | `"arm64"` |
| `profiles.P-Mac.min_total_memory_bytes` | `19327352832` |
| `profiles.P-Mac.host_label` | `"P-Mac / owner M3 Pro 18GB"` |
| `profiles.P-Mac.owner_approval` | `"KAN-106 10959: owner, 2026-12-08 about 15:01 UTC, verbatim \"I approve one 12-item local Qwen diagnostic batch on my Mac\""` |
| `profiles.P-Mac.window_start_utc` | `"2026-12-08T15:01:36Z"` |
| `profiles.P-Mac.window_end_utc` | `"2026-12-09T15:01:36Z"` |
| `profiles.P-Mac.status` | `"authorized for ONE 12-item local qwen2.5-coder:14b diagnostic batch (owner KAN-106 10959; senior 10952/10953); label approved in 10952; window = 24 h from the owner consent (10953 A2), bounds when an item may start, not run duration"` |
| `profiles.P-Linux.platform` | `"linux"` |
| `profiles.P-Linux.arch` | `"x64"` |
| `profiles.P-Linux.min_total_memory_bytes` | `16106127360` |
| `profiles.P-Linux.host_label` | `null` |
| `profiles.P-Linux.owner_approval` | `null` |
| `profiles.P-Linux.window_start_utc` | `null` |
| `profiles.P-Linux.window_end_utc` | `null` |
| `profiles.P-Linux.status` | `"optional; not scheduled; needs its own authorization; never pooled with P-Mac"` |
