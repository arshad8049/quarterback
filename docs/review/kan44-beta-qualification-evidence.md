Private-beta qualification: NOT granted (senior KAN-44 10876, 10885, 10908).

EXACT BETA SHA: none approved (senior 10908).

# KAN-44 beta qualification: evidence against the exit criteria

KAN-44 is "Phase 5 - Qualify a supervised beta". This page maps the evidence that exists today against each exit criterion on the card. It was first written for senior decision 10876 (decision 3): "link remaining beta qualification evidence against the existing exit criteria." It applies senior ruling **10885** ("THE SEVEN BETA QUESTIONS" and "Next junior action"): the definitions, the re-evaluated criteria and the supported-scope gap map. It now also applies senior ruling **10894**: the owner's three approved pilot targets are recorded (cost ceiling still unset; no pilot evidence exists), the Velora demo is recorded as postponed to Monday 2026-11-30, not completed, the routes R1–R6 are distinctions, not qualifications (R4 defined below), and the senior's risk triage of G1–G7 is recorded. This supersedes the earlier threshold-status and demo-status wording of `9250103` and `d75fa5a`, as already started in `c99b735`. It also applies senior finding **10908** (scope rulings below).

- **Reference:** `main` at `824d41f` (merge of PR #40), 2026-11-28. CI on that head: `ci` run 46168360769 success; `qb31-rehearsal` run 46168360775 success (recorded in KAN-44 comment 10873). KAN-107 comment 10887 reports that the GitHub Actions run history was later wiped, so these run IDs may no longer resolve; the conclusions were read before that.
- **Sources read:** the KAN-44 description and comments 10483 to 10885; KAN-104, KAN-105, KAN-106, KAN-107; `docs/support.md`, `docs/onboarding.md`, `docs/security/agent-sandbox.md`, `docs/intent/grounding.md`, `docs/verify/scope-policy.md`, the KAN-104/105 tests, `lib/doctor.js`, `lib/sandbox/auth.js` on `main`.
- **This is a map, not a new test.** Nothing was rerun, no model was called and no Jira item was changed. GitHub was not accessed.
- **The rule used here** (10876, 10865, 10846, 10885): the merged safety controls (KAN-118 PR #35, KAN-44 PRs #38 and #39, KAN-96 PR #40) are evidence for the safety criterion only. A successful supervised demo or rehearsal is not fresh-user onboarding (10736, 10767, 10885 Q1). Accepted component cards are not beta readiness (10483). Untested safety boundaries do not count as passed (10885 Q4).

## Summary

| # | Exit criterion (verbatim) | Status | Next |
|---|---|---|---|
| 1 | Fresh users complete onboarding and recovery without the founder operating their machine. | **Not met** | Senior: nominate a release SHA after an integration candidate is tested (none approved, 10908). Owner: recruit at least two fresh users. Junior: session sheet, recovery mapping at the candidate. |
| 2 | No open critical safety/false-approval findings remain in supported scope. | **Not met** (G1–G7 triaged HIGH by the senior in 10894, based on the report, not on reproduced vulnerabilities; KAN-107 blocks its route) | Junior: reconcile the scope documents into one pinned-release scope description and recovery guide from actual code outcomes, linking existing fixes (10894); KAN-107. |
| 3 | Pilot evidence demonstrates useful review-effort reduction at the agreed quality and cost thresholds. | **Three pilot targets approved by the owner (2026-11-28; recording accepted in 10894); cost ceiling not set yet.** No pilot evidence exists (not failed). | Owner: set the per-task cost ceiling, before any pilot outcome. |
| 4 | Depends on earlier gates and an independently reviewed evaluation. […] beta readiness is still gated by the core verifier. (owner/dependency line on the card) | **Not met** (independent evaluation); core verifier **partly met** | As for 2 and 3. |

## Scope rulings (senior finding 10908)

Recorded from 10908. They narrow what this page may call validated; they do not qualify anything.

- **EXACT BETA SHA: none approved (senior 10908).** "NONE APPROVED TODAY": there is no automatic pin to `main` and no private-beta qualification. The senior nominates a release SHA only after an integration candidate has been tested.
- **Mode S (`qb auth login`, R3) is unqualified.** It is not a qualified sign-in route for the beta (G2 open).
- **macOS is unvalidated.** Limited successful runs, the Velora rehearsal on the owner's Mac included, do not validate it.
- **The validated profile is the narrow Linux one only:** Ubuntu 24.04 LTS on x86_64 with Docker Engine, validated per commit, and only after a walkthrough at that commit. "Linux x86_64" in general is not validated by this.
- **There is no qualified "Linux or macOS" path.** No document should present one.
- **Docker down:** the observed refusal code is to be documented as it is; the runtime is not changed merely for prettier wording (applied on the scope draft, `kan44-scope-recovery`).
- **These documents are not evidence that G3 (T-POLICY) or G4 (private-code preconditions) are resolved.** Both stay open and HIGH.
- **Coverage (#41):** a reviewer sign-off cannot waive a failed machine-checkable coverage requirement (`required_task_ids`, `min_distinct_repositories`); human review is for prose coverage only. Fixed on `kan44-primary-endpoint` (PR #41), not on `main`.

---

## Definitions (senior ruling 10885)

These are the senior's answers to the seven questions in 10881, recorded closely to the wording of 10885. They define how each criterion is judged below. They are protocol and criteria rulings; 10885 says they are "not source acceptance of c6d33a8 or 9250103".

### D1. Fresh users (10885 Q1)

- **At least TWO** people who have not developed QB and have not rehearsed its onboarding.
- Both install and complete the documented first run **without the founder or the junior operating their machine**.
- Ordinary prerequisites provisioned by IT are allowed and disclosed. A **junior-preinstalled QB, preconfigured QB authentication or a rehearsed demo does NOT** establish fresh end-to-end onboarding.
- Instructions may be read. **Any assistance is logged, not hidden.**
- A setup correction requires **a new clean attempt, with the first result preserved**.

### D2. L1 natural-language request (10885 Q2)

- **Required** for qualifying the advertised natural-language product. Each user submits a supported natural-language request, reviews the generated checklist and reaches a usable result.
- A supplied, human-reviewed contract is useful for a deliberately limited demonstration, but **cannot substitute for proving natural-language onboarding or close this exit criterion**.
- A genuine clarification is allowed. Silent substitution of a prewritten contract is not.

### D3. Recovery (10885 Q3)

- **Engineering evidence:** document and verify all five across the supported-scope engineering evidence: expired sign-in, L1 refusal, timeout, OOM, and Docker interruption/recovery. Existing pinned automated evidence can cover the destructive and resource scenarios.
- **Each fresh user** independently follows the guide through **one safe controlled recovery**: an expired/test sign-in or a fixture-driven L1 refusal, with no real credential exposure. Do not deliberately crash a customer's machine or force a tester through all five.
- A refusal must preserve data, explain the next step, and never bypass a safety hold.

### D4. Supported scope (10885 Q4)

- **`docs/support.md` at the RELEASE CANDIDATE SHA is the single scope authority.** `docs/onboarding.md` gives the steps; `docs/security/agent-sandbox.md` gives the boundaries.
- **Contradictions are reconciled before external qualification** (listed below).
- Mac, extra runners or new configurations are not promoted because a single run worked.
- **KAN-107's known false-approval gap blocks the affected supported route** until reviewed and merged.
- **KAN-106 blocks qualifying the automatic L1 route/default choice** until its agreed gates pass. It does not block unrelated fixture tests or a clearly limited approved-contract demonstration.
- The KAN-105, sandbox §5.5, T-POLICY, private-code and telemetry gaps remain **unresolved, not presumed critical or cleared**. The junior maps each to its actual failure, affected supported route and evidence; **the senior then assigns severity**.
- **Untested safety boundaries do not count as passed.**

### D5. Pilot (10885 Q5)

- **BOTH, for different questions.** Independently graded benchmark evidence establishes task-result quality under a stated setup. Real-user sessions establish onboarding and human effort.
- A benchmark that starts from approved checklists cannot establish end-to-end L1 quality or human time saved. Neither replaces the other.

### D6. Review effort (10885 Q6)

- **Primary user measure: ACTIVE HUMAN MINUTES per independently accepted task**, from understanding/clarifying the request through checklist review/editing, inspecting output, corrections and final acceptance.
- **Also reported, separately:** intervention count (one human instruction or decision, not each keystroke), elapsed waiting time, success/hold/abandonment counts, and setup time.
- Keep all assigned tasks and the time spent on unsuccessful tasks visible; never present successful-task averages alone.
- Compare Claude-only and QB on prespecified comparable tasks, counterbalance the order, and do not have a user solve the exact same known task twice.
- Use consented timers/event categories; no source or prompt recording by default.

### D7. Threshold ownership and location (10885 Q7)

- **Arshad (owner)** owns the commercial usefulness target and the acceptable cost ceiling. **The senior** owns safety/quality and measurement validity.
- Agreed values are recorded **BEFORE any pilot outcomes are collected**, on this page (the KAN-44 evidence map), linked to the versioned pilot protocol under KAN-63/64 as appropriate.
- No threshold is invented or inferred from results. Without an approved threshold, criterion 3 is not evaluable, never failed. **Superseded for three of the four values (10894):** the owner approved the time, completion and safety targets on 2026-11-28 (criterion 3 below); the cost ceiling is still unset.

### Completed-pairs guard and claim eligibility (10885, "COMPLETED PAIRS")

Recorded here because it governs how any pilot result under criterion 3 may be read. Implementation belongs to branch `kan44-primary-endpoint`, not this page.

- **2 DISTINCT TASKS**, each with at least one completed A/E pair, is a minimum reporting/degeneracy guard only. Two repetitions of one task do not meet it, and two tasks from one repository are not evidence across repositories.
- It is not a sample-size rule. Until an independently reviewed, prospectively frozen sample plan exists, `broad_claim_allowed` stays **false** even if both intervals exclude zero, with the reason `sample_plan_not_approved`. The same check applies to interpreting the primary operational result. No running more tasks until significance appears.
- **10894:** approval fields plus a timestamp alone cannot establish that results met the sample plan. Before `broad_claim_allowed=true`, the actual task/repository coverage must be verified against the frozen requirements, or an explicit reviewer sign-off must be tied to that exact immutable plan and report; until then it fails closed with `coverage_not_verified`. A bounded manual review is acceptable; no generic statistical framework. Independence remains a human assertion requiring review. (Implemented on `kan44-primary-endpoint`, PR #41.)

---

## 1. "Fresh users complete onboarding and recovery without the founder operating their machine."

**Status: Not met.** Under D1–D3, no existing record counts. Every recorded end-to-end run was operated by the owner, used a reviewed contract file rather than an L1 request, or both.

**Required by 10885 (with 10483's checklist):**

- at least two fresh users (D1), on the senior-nominated release SHA (none approved, 10908), on the narrow validated profile only: Ubuntu 24.04 LTS x86_64 with Docker Engine, validated at that SHA after a walkthrough (10908), per `docs/support.md` at that SHA (D4);
- install from the documented guide, safe authentication, `qb doctor`;
- a supported **natural-language request through L1**, review of the generated checklist, a usable result (D2). The automatic L1 route itself cannot qualify until KAN-106's gates pass and KAN-107 is merged (D4, gap map G6 and G7);
- one safe controlled recovery per user: expired/test sign-in or fixture-driven L1 refusal (D3);
- a session record: SHA, environment, durations, active human minutes, every intervention and assistance, failures, cost, redacted run IDs; first attempts preserved when a clean retry is needed (D1, D6).

**Evidence that exists, re-evaluated**

| Evidence | Where | What it shows | Counts under 10885? |
|---|---|---|---|
| QB-31 fresh-machine walkthrough, PASSED at attempt 4, 2026-10-12 | `docs/review/qb31-walkthrough.md`; raw record `docs/review/qb31-walkthrough/attempt-4-2026-10-12-codespaces/` (run IDs `03e4e16e…`, rerun after recovery `7d882ad9…`); KAN-31 Accepted | Install, sign-in, `qb doctor`, demo VERIFIED, Docker stop/start drill, replay, patch export and apply, on `54c2f24`, Codespaces Ubuntu 24.04 | **No.** Operated by the owner (D1). Reviewed contract, not L1 (D2). Qualifies `54c2f24` only, not a release candidate. Usable as engineering evidence for the Docker recovery at that SHA. |
| Onboarding guide and recovery table | `docs/onboarding.md` (§1–§11, "When something goes wrong", Docker stop/start drill) | The documented path | **No.** A document, not a user completing it. |
| `qb doctor` | `qb.js:47–50`, `lib/doctor.js` | Machine readiness, live-restore check | **No.** Tool exists; no fresh-user use recorded. |
| Automated rehearsal on a fresh VM | `.github/workflows/qb31-rehearsal.yml`; run 46168360775 on `824d41f` | Install, model, doctor, demo repository and Docker recovery drill on fresh Ubuntu 24.04 | **No** for D1 (no person, `--no-agent`). **Yes, partly** as automated engineering evidence for Docker recovery (D3), once pinned at the candidate. |
| Velora supervised-demo rehearsal, 2026-11-18, PASS in one attempt | KAN-44 10746, 10751, 10756, 10759; branch `kan44-demo-prep` @ `d30deb8`, not on `main` | QB `2f01d93`, frozen contract sha256 `7fcb8c91…c6a6`, run `0e9eede7…` VERIFIED in 136.3 s | **No.** Junior-preinstalled QB, owner's Mac (macOS unvalidated, 10908), rehearsed, reviewed contract file (D1, D2, D4). A limited approved-contract demonstration only. |

**Recovery engineering evidence (D3), as it stands on `main` `824d41f`.** None is pinned to a release candidate yet, because none exists.

| Recovery | Documented for users? | Engineering evidence found | Gap |
|---|---|---|---|
| Expired sign-in | Only generically: `docs/onboarding.md` "Outcome `ERROR`" row ("for sign-in problems, `qb auth status`, then `qb auth login`"). No row names `AUTH_REFRESH_FAILED` or the Mode S expiry behaviour. | `lib/sandbox/auth.js:164` (`AUTH_REFRESH_FAILED`); E1 watch result in `docs/security/agent-sandbox.md` §0.2 (Mode S usable for about one access-token lifetime); `test/unit/qb31-auth-credential.test.js`; `test/integration/qb02-sandbox-auth.test.js` (fake credential) | No user-facing recovery step; no verification with an expired test login at a candidate. Tied to gap G2 (§5.5). |
| L1 refusal | Yes: "QB couldn't build a reliable checklist. No code was changed." row | `test/unit/kan104-malformed-json.test.js`, `kan103-104-review.test.js`, `kan103-contract-repair.test.js` (fixture-driven) | Not pinned at a candidate. Suitable as the safe per-user recovery (D3). |
| Timeout | Yes: "FATAL: model call timed out after 180000ms" row; `--deadline` → `CANCELLED` | `lib/budget.js` (`QB_MODEL_CALL_TIMEOUT_MS`); `test/unit/qb21-deadlines.test.js` | Not pinned at a candidate. |
| OOM | Only generically, in the `ERROR` row ("running out of memory") | KAN-96 PR #40 → `824d41f`; `docs/design/kan96-oom-evidence.md`; `test/integration/qb02-sandbox-docker.test.js`; KAN-96 Accepted | No user-facing step naming the OOM outcome. |
| Docker interruption | Yes: the Docker stop/start drill | QB-31 attempt 4; `qb31-rehearsal` workflow; `test/daemon/qb02-docker-stop.test.js`; KAN-118 PR #35 | Not pinned at a candidate. |

**What is missing**

1. A release SHA nominated by the senior after an integration candidate is tested (10798 item 1, 10811: "none is pinned"; 10908: "EXACT BETA SHA: NONE APPROVED TODAY").
2. Two fresh users meeting D1, each with an L1 request (D2) and one safe controlled recovery (D3).
3. The recovery documentation gaps above (expired sign-in, OOM) closed and verified at the candidate.
4. The session record per D1/D6. 10798 proposes the session sheet; 10885 Q6 sets its primary measure.
5. **The Velora demo is postponed to Monday 2026-11-30; it has not been completed** (10894). It did not take place on Nov 23; the owner reported on 2026-11-28 that it was postponed because of Thanksgiving. Record the actual outcome only when the owner supplies it (10885, "Next junior action"). In any case it would be a supervised demonstration, not this criterion.

---

## 2. "No open critical safety/false-approval findings remain in supported scope."

**Status: Not met.** The safety controls the senior asked for are merged and green on `main`. But under D4, KAN-107's false-approval gap **blocks its affected supported route** until reviewed and merged, the other reported gaps are unresolved (all seven triaged **HIGH** by the senior in 10894, based on the report, not on reproduced vulnerabilities), untested boundaries (T-POLICY, §5.5) do not count as passed, and the three scope documents contradict each other. (The earlier "partly met" is withdrawn: it read merged controls as partial satisfaction, which 10885 Q4 does not allow while blocking and untested items remain.)

**Merged safety evidence (unchanged)**

| Evidence | Where | Notes |
|---|---|---|
| Original critical findings accepted | `docs/review/issue-register.md`: QB-01, QB-06, QB-07, QB-08 with their regression tests | Historical acceptance; tests still run in CI. |
| KAN-118 (G5c): no commit while Docker cannot confirm enforcement | PR #35 → `main` `bb56ff6`; KAN-118 Accepted | |
| Live-restore gate, credential scan and hold, hold never shown as PASS, admission counts unresolved workloads | PR #38 → `main` `3e31f2f`; `docs/security/patch-credential-check.md`; `test/unit/kan44-10846.test.js`, `kan44-10865.test.js`; 10837, 10846, 10865, 10876 | Defence in depth, **not** credential isolation or production safety (10837, 10846). |
| Ordinary dry runs not uploaded; legacy metric fields labelled unreliable | PR #39 → `main` `ff1c1b8` | |
| OOM classification (KAN-96) | PR #40 → `main` `824d41f` | |

The open items are in the gap map below.

---

## 3. "Pilot evidence demonstrates useful review-effort reduction at the agreed quality and cost thresholds."

**Status: Three pilot targets approved by the owner on 2026-11-28, before any pilot outcome was collected; the senior accepted recording them (10894). The per-task cost ceiling is still unset. No pilot evidence exists** (10885 Q7, 10894). This criterion is not failed. It cannot be evaluated until the cost ceiling is set and pilot evidence exists.

**Local-pilot thresholds: drafted by the senior (10885 Q7), APPROVED BY THE OWNER on 2026-11-28 (recorded in KAN-44 10891; recording accepted in 10894). The cost ceiling value is still to be chosen by the owner.** These are product decision thresholds, not a statistical research claim; with two users any result remains a small pilot.

| Measure | Approved value (owner, 2026-11-28) | Owner of the value |
|---|---|---|
| Active human time (D6) | at least **20% lower median** active human minutes per independently accepted task, QB vs Claude-only | Arshad (commercial usefulness) |
| Completion | **no reduction** in observed independently accepted task completion | senior (quality) |
| Safety | **zero** critical safety failures and **zero** false PASS against the agreed acceptance checks | senior (safety) |
| Cost | a stated **per-task cost ceiling chosen by the owner**: **not set** (not approved, because no value exists) | Arshad (cost ceiling); **no value set yet** |

10885: "This is a proposed product decision threshold, not a statistical research claim. With two users any result remains a small pilot, not market validation." The three approved values are recorded above with the approval date and comment (owner 2026-11-28, KAN-44 10891, accepted 10894); they are to be linked to the versioned pilot protocol under KAN-63/64 when it exists. The cost ceiling goes in the same row, with its approval, before any pilot outcome.

**What the pilot must contain (D5, D6):** both an independently graded benchmark (quality under a stated setup) and real-user sessions (onboarding and human effort), with the measures in D6. The completed-pairs guard, `sample_plan_not_approved` and `coverage_not_verified` (10894) apply to any benchmark claim.

**Evidence that exists (unchanged; none measures active human minutes)**

| Evidence | Where | What it shows |
|---|---|---|
| Evaluation protocol, DRAFT for independent review | `docs/bench/protocol.md` | Comparison method. Arms E/F start from a human-approved oracle, so they cannot establish end-to-end L1 quality or human time saved (D5). The 10876, 10885 and 10894 alignment is on branch `kan44-primary-endpoint` (PR #41), not on `main`. |
| Exploratory dev pilot, 2026-10-12 | `docs/engineering.md` "Evaluation status"; `bench/pilot/dev-pilot.json` | 30/30 vs 29/30, ceiling effect: "Not evidence". |
| Exploratory harder-task screen, 2026-10-13 | `docs/engineering.md`; `docs/bench/screen-review.md` | "Never headline evidence". |
| Holdout and official run | KAN-63, KAN-64 (To Do) | Not started. |
| Usage telemetry | `lib/telemetry.js`, `docs/privacy/data-flows.md` | Does NOT measure human time saved (10798). |

**What is missing:** the owner's per-task cost ceiling; a versioned real-user pilot protocol with the D6 measures and consented timers; an independently reviewed, frozen sample plan; KAN-63/64.

---

## 4. Card dependency line: "Depends on earlier gates and an independently reviewed evaluation. […] beta readiness is still gated by the core verifier."

**Status: Not met** for the independently reviewed evaluation (as criterion 3). **Partly met** for the core verifier: the Phase 2 verifier findings are accepted (QB-06/07/08), but the KAN-104 known gap (G6, KAN-107) is still a `todo` on `main`, and KAN-105 is still In Review (G1).

---

## Supported-scope gap map (10885 Q4)

"Junior: map each to its actual failure, affected supported route and evidence; senior then assigns severity." Routes are named from `docs/support.md` and `docs/onboarding.md` on `main` `824d41f`; there is no release candidate yet, so the route list must be re-checked at the candidate SHA. **Severity was assigned by the senior in 10894: all seven are HIGH, each with the scope stated below. The triage is based on the REPORT, not on reproduced vulnerabilities.**

**Routes referred to below: distinctions, not qualifications (10894).** R1–R6 are useful distinctions for saying which route a gap affects. Naming a route here does not qualify it, and does not mean it is supported for the beta.

- **R1, automatic L1 route:** natural-language request → QB drafts the contract → human approves at `Approve this contract as the test oracle? [y/N]` → `--agent claude-code` (`docs/onboarding.md` "What approving a contract means", "On your own repository").
- **R2, supplied-contract route:** `--contract-file` → `--agent claude-code` (onboarding steps 5–10, the "recommended evaluation path").
- **R3, Mode S sign-in:** `qb auth login` (onboarding step 7, first option; `agent-sandbox.md` §5.1 "default").
- **R4, API-key / token authentication (Mode K):** the user sets `ANTHROPIC_API_KEY` or `CLAUDE_CODE_OAUTH_TOKEN` (a long-lived token from the official `claude setup-token`) in the environment QB starts in (onboarding step 7, second option; `agent-sandbox.md` §5.3). What the code at `824d41f` actually accepts: exactly these two variable names (`lib/sandbox/auth.js:35` `MODE_K_VARS`); the first one set wins, `ANTHROPIC_API_KEY` before `CLAUDE_CODE_OAUTH_TOKEN`, and only that one is passed into the agent container, by name (`-e <VAR>`, `lib/sandbox/auth.js:153–155`); when either is set, Mode K is used and the stored `qb auth login` credential is not used for that run. Any other variable (for example `ANTHROPIC_AUTH_TOKEN`) is not Mode K: the run falls through to Mode S. `qb doctor` reports `agent-auth` as `warn` ("set; validity not verified", no API call) when either is set (`lib/doctor.js:106–107`), but its fail hint names only `ANTHROPIC_API_KEY` (`lib/doctor.js:113`; contradiction X6). QB does not prompt for, store or generate the value; Docker administrators can read it from the container configuration (§5.3).
- **R5, own repository:** any of the above on the user's own (possibly private) repository (onboarding "On your own repository").
- **R6, telemetry:** `--telemetry` (listed in `docs/support.md` "Options validated before a run").

| ID | Item | Actual failure or risk | Affected supported route | Evidence | Status | Severity |
|---|---|---|---|---|---|---|
| G1 | **KAN-105** impossible scope | **Original failure (fixed on `main`):** a contract whose `allowed_changes` are entirely covered by `protected_paths` (e.g. `src/greeting.js` with `**`, run `d9bcf7fe`) passed L1, went to approval and a paid Claude run that could only fail at L4 (`protected_touched`). **Remaining risk:** (a) undetected cases by design: coverage only by a union of protected globs, or a glob under a protected segment glob, still pass L1 and fail only at L4 after a paid run; (b) the protection-preservation guard, combined with KAN-107's base, makes three recorded KAN-106 drafts fail (real first drafts protected `lib/**/*` while the request edits inside it), so it may block legitimate drafts; (c) `docs/intent/grounding.md:139` still says the protected-everything scope is stopped only at L4, which contradicts `docs/verify/scope-policy.md:39` and the code. Not a false PASS: L4 protection still applies. | R1 (generated drafts: one correction, then block); R2 (a `--contract-file` with an impossible scope is refused as supplied, 0 model calls) | Card KAN-105 (In Review); PR #23, then PR #27 merged → `main` `7f938da` (10818); head `d1311be` approved for scoped merge (10806); merge-commit CI 45505323679: unit success, integration failed on the G5c test (10818; later addressed by KAN-118); interaction (b) in 10810; `test/unit/kan105-impossible-scope.test.js`, `test/unit/kan105-review.test.js`; `verify/policy.js` `policyErrors`; `intent/session.js:148` | Code on `main`; card In Review; no acceptance recorded; stale `grounding.md` sentence uncorrected (10806 asked for it); interaction (b) open in KAN-107 | **HIGH**: workflow/cost correctness (10894). Based on the report, not a reproduced vulnerability. |
| G2 | **Sandbox §5.5** Mode S authentication obligations | The Mode S lifecycle (per-run copy of the login between QB-managed volumes, the QB-orchestrated pre-run refresh, headless use of a subscription login) has **not been checked against Anthropic's then-current terms and Claude Code documentation**; the design calls this a beta blocker. Related observed behaviour (E1 watch, 2026-10-02/03): runs from copies failed shortly before token expiry, and the stored login ended up revoked, most likely by refresh-token reuse detection; Mode S as built needs `qb auth login` again after about one access-token lifetime (`AUTH_REFRESH_FAILED`). Mode K is unaffected. | R3 (and every R1/R2/R5 run signed in that way). Not R4. | `docs/security/agent-sandbox.md` §5.5 (lines 512–522), §0.2 "E1 watch result" and "Still open" (line 132), §13 (line 1209); `lib/sandbox/auth.js:164`; KAN-44 10814 ("Mode S authentication obligations, expiry behavior"), 10820 ("Still gating private-code beta"), 10811 | Open. No sourced conclusion recorded; the Mode S option (a)/(b)/(c) decision after E1 is still listed as open | **HIGH**: authentication readiness uncertainty (10894). Based on the report, not a reproduced vulnerability. |
| G3 | **T-POLICY** | The pinned real Claude binary has **never completed a fixture task under the INFERENCE egress policy in each auth mode with the proxy log checked**, and the managed-settings keys have not been validated. So the network boundary is tested only with test harnesses, not with the shipped agent. Under D4 this boundary is **not passed**. | Every `--agent claude-code` run: R1, R2, R5, under R3 and R4 | `docs/security/agent-sandbox.md` §0.2 "Still open" (line 130), §11.2 "T-POLICY" (lines 1168–1170); KAN-44 10814, 10820, 10811 | Never run as defined; needs a working login and owner approval of the live run | **HIGH**: security-validation gap (10894). Based on the report, not a reproduced vulnerability. |
| G4 | **Private-code preconditions** (10798) | Before a customer uses private code, these are required and **not done or not verified**: the customer's authorization for provider processing; a disposable repo copy with no production secrets; the exact auth route and credential exposure documented; no host/Docker socket access, mount/network policy, and cancellation/timeout/crash cleanup verified **with dummy secrets on the actual release candidate**. The research credential exception (KAN-112/113) failed isolation and must not become customer posture. The onboarding guide's "On your own repository" section asks for none of the first three. | R5 (with R1 or R2, under R3 or R4) | KAN-44 10798 "Existing controls and remaining gates"; 10814; 10820; 10837 ("not approval for private customer repositories"); `README.md:86` (code goes to Anthropic; read data flows before a confidential repository); `docs/security/agent-sandbox.md` §5.4 (credential readable inside ③; dedicated-account recommendation); `docs/onboarding.md` "On your own repository" | Open; no candidate pinned, checks not run | **HIGH**: privacy/security-validation gap; **blocks customer PRIVATE repositories** (10894). Based on the report, not a reproduced vulnerability. |
| G5 | **Telemetry** (10798) | Opt-in metrics are **linked to a token linked to the user's email: not anonymous**. The live pipeline is not verified: DB migration state, secrets/access configuration, production cron, and a full consent → upload → report → delete rehearsal. L1 invalid/repair-exhausted and approval-block returns happen before the metrics block, so those failures are absent from the remote denominator. The metrics do not measure human time, patch acceptance or correctness, so they cannot serve D6. | R6 | KAN-44 10798 "Beta data pipeline: built versus missing"; 10814 (telemetry design corrections; no live migration authorized); 10811; PR #39 → `main` `ff1c1b8` (dry runs no longer upload); `lib/telemetry.js`; `docs/privacy/data-flows.md`; proposal `docs/design/kan44-terminal-outcome-telemetry.md` on `kan44-sandbox-status`, not merged | Open; offline design approved with corrections, no staging rehearsal run | **HIGH**: privacy concern; **not to be called anonymous** (10894). Based on the report, not a reproduced vulnerability. |
| G6 | **KAN-107** false-approval gap (KAN-104 known gap) | L1 accepts a check that **contradicts a call example written in the request**. Examples: KAN-104 fixture, request `greeting("Arshad")` returns `"Hello, Arshad!"` but CHK-1 is `greeting("test")` expecting that string; a beta run where `parsePort("70000") throws a RangeError` became `call_returns` expecting `"Error"`, so a function that *returns* the string "Error" would pass. A quickly approving human sees the right string, and the agent is then held to a wrong check; no recorded run shows a wrong final patch reported as PASS because of it. Per the senior's triage (10894) this is L1 **incorrectly accepting a checklist**: a false-assurance path at the checklist stage, not proof that a final patch PASS was wrongly given. | R1. Also R2 for a contract file containing such a check (KAN-107's design refuses it as supplied; today it is accepted). **Blocks the affected supported route until reviewed and merged (10885 Q4).** | `test/unit/kan104-malformed-json.test.js:129` (`todo: 'KAN-104 gap: …'`) on `main`; `docs/intent/grounding.md:139`; card KAN-107 (In Progress); PR #36 `f8bdfbb` → PR #37 `d810add` (local unit at `d810add`: gap closed, 10883); 10879 (design rulings; merge not approved); 10887 (conclusion-level CI only: unit and integration success, reproduce cancelled, Workers Builds failing on both heads) | Open on `main`; fix unmerged and not source-approved | **HIGH**: correctness/false-assurance issue: L1 incorrectly accepting a checklist, not proof of a final patch PASS (10894). Based on the report, not a reproduced vulnerability. |
| G7 | **KAN-106** live L1 reliability | The live drafting model's reliability is not established: the latest pack (`4b50bbb`) gave 4/6 acceptable checklists and 1/2 intended refusals (10797), and the drafting prototype missed correctness/refusal gates (10765, 10767). The evaluation plan is not frozen: `qb_under_test.sha` null, `frozen=false`, `authorizes_model_runs=false` (10886). | R1 and the automatic L1 default model choice. **Blocks qualifying that route until its agreed gates pass; does not block fixture tests or a clearly limited approved-contract demonstration (10885 Q4).** | Card KAN-106 (In Progress); 10765, 10767, 10770, 10797, 10882 (local `b69c4dd`, `2c02e1b`, no CI), 10886 (design approval only, no model call authorized) | Open | **HIGH**: automatic-L1 functional-readiness uncertainty, not by itself a demonstrated security vulnerability (10894). Based on the report. |

### Senior risk triage (10894), recorded

"Risk triage based on the REPORT, not reproduced vulnerabilities." Every item is **HIGH**, each with the scope the senior stated (quoted in substance; "…" marks wording elided here, the full text is in KAN-44 10894):

| ID | Senior's triage (10894) |
|---|---|
| G1 | KAN-105: **HIGH** workflow/cost correctness … |
| G2 | Mode S: **HIGH** authentication readiness uncertainty … |
| G3 | T-POLICY: **HIGH** security-validation gap … |
| G4 | private code: **HIGH** privacy/security-validation gap; **blocks customer PRIVATE repositories** |
| G5 | telemetry: **HIGH** privacy concern … **do not call it anonymous** |
| G6 | KAN-107: **HIGH** correctness/false-assurance issue … describe it as **incorrectly accepting a checklist, not proof of a final patch PASS** |
| G7 | KAN-106: **HIGH** automatic-L1 functional-readiness uncertainty, **not by itself a demonstrated security vulnerability** |

None of these was reproduced for this page. Documentation changes, this page and the scope draft included, are **not evidence that G3 or G4 is resolved** (10908). "HIGH" here is the senior's classification of the reported gap, not a finding that a vulnerability was demonstrated. None is cleared.

### Contradictions between `docs/support.md`, `docs/onboarding.md` and `docs/security/agent-sandbox.md` (on `main` `824d41f`)

To be reconciled before external qualification (D4). Listed, not fixed, on this docs-only branch.

| # | Contradiction | Where |
|---|---|---|
| X1 | **Sandbox shipped or not.** `agent-sandbox.md` opens "EXPERIMENTAL; not final; the sandbox is not shipped", while `support.md` lists `claude-code` as **supported**, running "in the QB sandbox", and onboarding steps 7–10 depend on it. The same document's §0.2 records the implementation merged and QB-02 accepted. (10798 already flagged this; the consolidation on `kan44-sandbox-status` @ `e7a6a69` is not merged.) | `agent-sandbox.md:3` vs §0.2; `support.md` "Agents" |
| X2 | **Host-execution paths.** `agent-sandbox.md` "Still open from v2 (QB-03)" says `agent/capture.js` runs `git add` on the host and QB-03 cannot close, and §10's "Beta release gate" lists host paths "until they are replaced"; the next paragraph of §0.2 says they were removed in step 7 and `agent/capture.js` is deleted. | `agent-sandbox.md` §0.2 "Still open from v2", §10 |
| X3 | **Mode S status.** `support.md` and onboarding step 7 present `qb auth login` as a supported, first-listed sign-in with no caveat; `agent-sandbox.md` makes Mode S "conditional on E1 and §5.5", calls §5.5 a beta blocker, and records that a Mode S login needs re-login after about one token lifetime. Neither user document mentions that limit. **10908: Mode S is unqualified.** | `support.md` "Agents" (Needs); `onboarding.md` step 7; `agent-sandbox.md` §0.1 line 49, §0.2 E1, §5.5 |
| X4 | **Platform validation.** `support.md`: "Linux x86_64 + Docker Engine: **validated**". `agent-sandbox.md`: platform claims "limited to Linux x86_64 + Docker Engine **until §11 validation passes**", and §11.2 T-POLICY has not run. Onboarding narrows the validated profile to "Ubuntu 24.04 LTS on x86_64", which `support.md` does not. **10908: the validated profile is Ubuntu 24.04 x86_64 + Docker Engine only, per commit after a walkthrough; no qualified "Linux or macOS" path.** | `support.md` "Platform"; `agent-sandbox.md:5`; `onboarding.md` "What you need" |
| X5 | **macOS wording.** `agent-sandbox.md`: macOS "is **unsupported** until it is validated separately". `support.md` and onboarding: "limited successful runs; not a validated supported environment", and onboarding step 1 gives macOS install steps and a macOS Docker recovery. **10908: macOS is unvalidated.** | `agent-sandbox.md:5`; `support.md` "Platform"; `onboarding.md` step 1, "When something goes wrong" |
| X6 | **Mode K credentials.** Onboarding step 7 and `agent-sandbox.md` §5.3 accept `CLAUDE_CODE_OAUTH_TOKEN` as well as `ANTHROPIC_API_KEY`, and `lib/doctor.js:106` checks both; `support.md` ("Needs: `qb auth login` or `ANTHROPIC_API_KEY`") and onboarding's own doctor reference (`agent-auth` row) name only `ANTHROPIC_API_KEY`. | `support.md` "Agents"; `onboarding.md` step 7 vs "Reference" `agent-auth`; `agent-sandbox.md` §5.3 |
| X7 | **Live-restore requirement.** `agent-sandbox.md` §12 and `lib/doctor.js` require Docker live-restore disabled (doctor fails enabled or unreadable; runs are BLOCKED). `support.md` does not list it as a platform requirement, and onboarding's doctor reference table has no `live-restore` row and no recovery row for the BLOCKED reason. | `agent-sandbox.md` §12; `lib/doctor.js:8`, `:85`; `support.md` "Platform"; `onboarding.md` "Reference" |
| X8 | **Dedicated account.** `agent-sandbox.md` §5.4 recommends "a dedicated account or workspace for QB use, **stated in user docs**". Neither `support.md` nor `onboarding.md` states it. | `agent-sandbox.md` §5.4; `support.md`; `onboarding.md` |
| X9 | **Natural-language L1 in scope.** `support.md`, the designated scope authority, says nothing about whether natural-language drafting (R1) is supported. Onboarding says automatic drafting "is still in development and often fails Quarterback's own validation" and recommends a reviewed contract. 10885 Q2 requires L1 for qualification, so the scope authority must state R1's status. | `support.md` (absent); `onboarding.md` "What approving a contract means" |
| X10 | **Security hold.** `agent-sandbox.md` §5.4 documents the credential-scan hold (no judge, no further attempt, `qb patch` refuses export; overall result never PASS). Onboarding's verdict and recovery sections and `support.md` do not mention a held result or what the user does next (D3: "never bypass a safety hold"). | `agent-sandbox.md` §5.4; `onboarding.md` "Verdicts and run outcomes", "When something goes wrong" |
| X11 | **Which version.** `support.md` and onboarding tell evaluators to install "the latest `main`" and note its commit; 10885 Q4 makes `support.md` **at the release-candidate SHA** the authority, and `support.md` has no release-candidate entry. Not a contradiction between the three documents, but they must name the candidate before qualification. | `support.md` "Validated commits", "Release"; `onboarding.md` "Which version to install" |
| X12 | **Docker down outcome.** `agent-sandbox.md` §10 says Docker unavailable is recorded as `BLOCKED: sandbox_unavailable`; onboarding lists "Docker stopping" under Outcome `ERROR`, and its `BLOCKED` row does not mention Docker. Possibly before-run vs during-run; the documents do not say which. **10908: document the observed refusal code; no runtime change for wording** (see the scope draft on `kan44-scope-recovery`). | `agent-sandbox.md` §10; `onboarding.md` "When something goes wrong" |

Outside the three documents: `docs/intent/grounding.md:139` contradicts `docs/verify/scope-policy.md:39` on KAN-105 (G1).

---

## Who acts next

- **Senior:** done in 10894: G1–G7 triaged HIGH (from the report); routes R1–R6 accepted as distinctions, not qualifications; R4 defined above for review.
- **Senior:** 10908: no exact beta SHA approved; nominates one after an integration candidate is tested.
- **Owner:** set the per-task cost ceiling (thresholds approved 2026-11-28), before any pilot outcome; recruit at least two fresh users; supply the outcome of the Velora demo, postponed to Monday 2026-11-30 (not completed).
- **Junior:** reconcile X1–X12 into one pinned-release scope description and recovery guide, using actual code outcomes, not guesses, and linking existing fixes (KAN-105, KAN-106, KAN-107, `kan44-sandbox-status` `e7a6a69`) rather than duplicate cards (10894), as a draft for review (no new competing guide); prepare the session sheet with the D6 measures; close the recovery documentation gaps; continue KAN-107 and the `kan44-primary-endpoint` guard offline. When GitHub access returns, publish exact heads and CI for source review.

KAN-44 stays In Progress. Private-beta qualification is **not granted**. EXACT BETA SHA: none approved (senior 10908).
