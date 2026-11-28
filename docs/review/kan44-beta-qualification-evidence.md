Private-beta qualification: NOT granted (senior KAN-44 10876).

# KAN-44 beta qualification: evidence against the exit criteria

KAN-44 is "Phase 5 - Qualify a supervised beta". This page maps the evidence that exists today against each exit criterion on the card. It is written for senior decision 10876 (decision 3): "link remaining beta qualification evidence against the existing exit criteria."

- **Reference:** `main` at `824d41f` (merge of PR #40), 2026-11-28. CI on that head: `ci` run 46168360769 success; `qb31-rehearsal` run 46168360775 success (recorded in KAN-44 comment 10873).
- **Sources read:** the KAN-44 description and all 29 comments (10483 to 10876); the cards it links; `docs/`, `qb.js`, `lib/doctor.js`, `.github/workflows/`, `test/` and `bench/` on `main`.
- **This is a map, not a new test.** Nothing was rerun, no model was called and no Jira item was changed.
- **The rule used here** (10876, 10865, 10846): the merged safety controls (KAN-118 PR #35, KAN-44 PRs #38 and #39, KAN-96 PR #40) are evidence for the safety criterion only. A successful supervised demo or rehearsal is not fresh-user onboarding (10736, 10767). Accepted component cards are not beta readiness (10483).

## Summary

| # | Exit criterion (verbatim) | Status | Next |
|---|---|---|---|
| 1 | Fresh users complete onboarding and recovery without the founder operating their machine. | **Not met** | Owner: recruit users, choose the candidate. Junior: prepare the pinned candidate and the session record. |
| 2 | No open critical safety/false-approval findings remain in supported scope. | **Partly met** | Senior: classify the open findings below. Junior: KAN-107, the sandbox status document, the §5.5 draft. |
| 3 | Pilot evidence demonstrates useful review-effort reduction at the agreed quality and cost thresholds. | **Not yet measurable** | Owner and senior: agree the thresholds and the reviewer. Junior: the 10876 protocol alignment. |
| 4 | Depends on earlier gates and an independently reviewed evaluation. […] beta readiness is still gated by the core verifier. (owner/dependency line on the card) | **Not met** (independent evaluation); core verifier **partly met** | As for 2 and 3. |

---

## 1. "Fresh users complete onboarding and recovery without the founder operating their machine."

**Status: Not met.** No record exists of a fresh, non-author user completing onboarding or recovery on their own machine. Every recorded end-to-end run was operated by the owner.

**Refinements in the comments.** 10483 lists the release evidence checklist:

- a fresh non-author user clones from the README without the founder operating their machine;
- installs prerequisites, authenticates safely, runs `qb doctor`;
- runs the pre-reviewed demo, then a separate natural-language request through L1 approval;
- real sandbox execution; inspects the verdict and evidence; exports, reviews and applies the patch; runs the target tests;
- documented failure recovery;
- records SHA, environment, durations, every intervention, failures, costs and redacted run IDs.

10483 also suggests, as a proposed operational check, that **two** fresh users independently complete the documented supported path. 10767 (item 4) and 10798 (item 3) ask for one specific pinned candidate on supported Linux x86_64, 16 GB+, Docker, JS/Node/node:test.

**Evidence that exists**

| Evidence | Where | What it shows | Why it does not meet the criterion |
|---|---|---|---|
| QB-31 fresh-machine walkthrough, PASSED at attempt 4, 2026-10-12 | `docs/review/qb31-walkthrough.md`; raw record `docs/review/qb31-walkthrough/attempt-4-2026-10-12-codespaces/` (run IDs `03e4e16e…`, rerun after recovery `7d882ad9…`); KAN-31 Accepted | Install, sign-in, `qb doctor`, demo run VERIFIED, Docker stop/start recovery drill, replay, patch export and apply, on `main` `54c2f24`, GitHub Codespaces Ubuntu 24.04 | Operated by the owner. It qualifies `54c2f24` only: `docs/support.md` ("Validated commits") says no later commit is qualified. It used the reviewed demo contract, not a natural-language request through L1. |
| Onboarding guide and recovery table | `docs/onboarding.md` (§1–§11, "When something goes wrong", Docker stop/start drill) | The documented path a fresh user would follow | A document, not a user completing it. |
| `qb doctor` | `qb.js:47–50`, `lib/doctor.js`; checks listed in `docs/onboarding.md` "Reference" | Machine readiness and live-restore checks | Tool exists; no fresh-user use is recorded. |
| Automated rehearsal on a fresh VM | `.github/workflows/qb31-rehearsal.yml`; run 46168360775 on `824d41f` (success) | Install, model, doctor, demo repository and the Docker recovery drill work on a fresh Ubuntu 24.04 runner | `--no-agent`: no person, no sign-in, no real agent task. The workflow says itself that it "is not the QB-31 acceptance walkthrough". |
| Velora supervised-demo rehearsal, 2026-11-18, PASS in one attempt | KAN-44 10746, 10751, 10756, 10759; evidence pack on branch `kan44-demo-prep` @ `d30deb8` (`docs/demo/evidence/2026-11-18-velora-rehearsal/`), **not on `main`** | QB `2f01d93`, frozen contract sha256 `7fcb8c91…c6a6`, run `0e9eede7…` VERIFIED in 136.3 s, patch applied, 4/4 target tests | The junior did the install and the owner ran it on the owner's Mac. macOS is not a validated environment (`docs/support.md`). 10746 says: "not a qualification of macOS or of a self-service beta." It used a reviewed contract file, not L1. |

**What is missing**

1. A pinned release candidate. None is pinned for the beta (10811: "none is pinned"). `main` has changed since `54c2f24`, including `lib/sandbox`.
2. At least one fresh, non-author user (10483 suggests two) completing the 10483 checklist on that candidate, on supported Linux x86_64, without the owner or the junior operating the machine.
3. A natural-language request through L1 approval as part of that path. KAN-106 is still In Progress, and 10765/10767 say the drafting prototype missed correctness/refusal gates.
4. Recorded failure recovery by that user, beyond the Docker stop/start drill.
5. A session record per user: SHA, environment, durations, every intervention, failures, cost, redacted run IDs. 10798 proposes a short session sheet: setup completed, checklist usable, patch accepted, minutes spent, main blocker, would use again.
6. README, `docs/support.md`, the demo instructions and the homepage aligned with that exact candidate (10798 item 4; KAN-37 and KAN-67 are In Review).
7. No record was found in KAN-44 of the outcome of the Velora demo planned for 2026-11-23. In any case it would be a supervised demo, not this criterion (10736).

**Who acts next**

- **Owner:** choose the candidate; recruit the fresh users (10798: "Arshad: recruit one supervised evaluation"); approve any live run and its cost.
- **Junior:** prepare the candidate checkout instructions and the session sheet from `docs/onboarding.md` and `docs/review/qb31-walkthrough.md` (no new competing guide, 10767). Record the sessions.
- **Senior:** confirm what counts as "complete" (how many users, whether L1 is required, which recoveries).

---

## 2. "No open critical safety/false-approval findings remain in supported scope."

**Status: Partly met.** The safety controls that the senior asked for are merged and green on `main`. Several open items remain, and no severity classification exists yet that says whether any of them is "critical" in supported scope.

**Evidence that exists**

| Evidence | Where | Notes |
|---|---|---|
| Original critical findings accepted | `docs/review/issue-register.md`: QB-01, QB-06, QB-07, QB-08 (Critical, Accepted) with their regression tests (`test/unit/qb01-shell-injection.test.js`, `qb06-test-evidence.test.js`, `qb07-judge-parsing.test.js`, `qb08-contract-gate.test.js`) | Historical acceptance; the tests still run in CI. |
| KAN-118 (G5c): no commit while Docker cannot confirm enforcement | PR #35, merged to `main` `bb56ff6`; KAN-118 Accepted; KAN-44 10832, 10858 | |
| Live-restore gate, credential scan and hold, hold never shown as PASS, admission counts unresolved workloads | PR #38 `kan44-safety-controls` `64fe352` → `main` `3e31f2f`; `docs/security/patch-credential-check.md`; `test/unit/kan44-10846.test.js`, `test/unit/kan44-10865.test.js`; senior rulings 10837, 10846, 10865, 10876 (decision 2) | 10837/10846: defence in depth, **not** credential isolation or production safety. The scan's encoded-value, log, binary and token-rotation limits stay disclosed. |
| Ordinary dry runs not uploaded; legacy metric fields labelled unreliable | PR #39 `kan44-dryrun-metrics` `dc56d2b` → `main` `ff1c1b8` | |
| OOM classification (KAN-96) | PR #40 `1d30d72` → `main` `824d41f`; `docs/design/kan96-oom-evidence.md`; KAN-96 Accepted | |
| CI on the merged head | `ci` 46168360769 on `824d41f`: unit Node 20 1141/1130/0/10, Node 22 and 24 1229/1228/0/0, integration 91/91 plus T-LIFE 1/1 (10873) | The single non-pass in each unit job is the KAN-104 known-gap todo (below). |

**Open findings that may count (senior to classify)**

| Item | Kind | Evidence | State |
|---|---|---|---|
| L1 can accept a check that contradicts a call example in the request (a fast but wrong checklist that the user approves) | false-approval risk | `test/unit/kan104-malformed-json.test.js:129` (`todo: 'KAN-104 gap: …'`); KAN-107 | KAN-107 In Progress |
| A contract whose allowed changes are all protected | L1 safety | KAN-105 | In Review; 10767 item 3 asks to reconcile it against `main` |
| Live drafting misses correctness/refusal gates | false-approval risk if L1 is in supported scope | KAN-106 (review 10765), 10767 | In Progress; not default-enabled |
| Authentication obligations for the Mode S lifecycle | "beta blocker" in the design | `docs/security/agent-sandbox.md` §5.5; 10811 | No sourced conclusion recorded |
| T-POLICY (real binary through the inference proxy; managed-settings keys) never run as defined | sandbox validation | `docs/security/agent-sandbox.md` line 130 and "T-POLICY"; 10811 | Open |
| Sandbox status document on `main` still opens "the sandbox is not shipped"; the consolidated "Current status" is not merged | documentation truth | `docs/security/agent-sandbox.md` line 3 on `main`; branch `kan44-sandbox-status` @ `e7a6a69` (10811), not merged | Open; needs rebasing onto `824d41f`, which now has the scan and the live-restore gate |
| Private-code preconditions: provider-processing consent, disposable repo copy, documented auth route and credential exposure, dummy-secret checks of cleanup on the release candidate | customer safety | 10798 "Existing controls and remaining gates" | Open; no candidate pinned |
| Telemetry pipeline not verified live (migration, secrets, cron, consent → upload → report → delete) | privacy | 10798 "Beta data pipeline"; `docs/privacy/data-flows.md`; proposal `docs/design/kan44-terminal-outcome-telemetry.md` on `kan44-sandbox-status` (not merged) | Open; metrics are not anonymous (10798) |
| Research credential exception (KAN-112/113) | must not become customer posture | 10798 | Stated as not customer posture; keep it so |

**What is missing**

1. A senior classification of each open item above: critical or not, and inside or outside the supported scope.
2. A definition of "supported scope" for the beta: only the reviewed `--contract-file` path, or also natural-language L1. The answer decides whether KAN-106/107 block this criterion.
3. KAN-107 merged and the KAN-104 todo turned into a passing test, if L1 is in scope.
4. The §5.5 conclusion with sources, or a decision to use Mode K only.
5. The consolidated sandbox status document on `main`.
6. The private-code checks run on the pinned candidate with dummy secrets.

**Who acts next**

- **Senior:** classify the open items; define supported scope; review KAN-105 and KAN-107.
- **Junior:** KAN-107 offline work; rebase and resubmit the sandbox status document; draft the §5.5 conclusion with sources for review.
- **Owner:** approve merges; approve any login or live run that T-POLICY or the private-code checks need.

---

## 3. "Pilot evidence demonstrates useful review-effort reduction at the agreed quality and cost thresholds."

**Status: Not yet measurable.** No quality, review-effort or cost threshold has been agreed. No independently reviewed evaluation has run. The pilot runs that exist are exploratory and are labelled "not evidence" in the repo.

**Refinement in the comments.** 10483: "Agree numerical reliability/review-effort/cost thresholds BEFORE evaluating a new candidate; do not select thresholds after results." 10876 (decision 1) makes the planned-denominator operational result primary for the next frozen evaluation, keeps the completed-pairs analysis secondary and selection-limited, and says a positive operational result alone is "not proof of better code or less human review".

**Evidence that exists**

| Evidence | Where | What it shows |
|---|---|---|
| Evaluation protocol, DRAFT for independent review | `docs/bench/protocol.md` (§5 analysis; "Open items" 1–4) | The comparison method. Open item 4 is decided by 10876 but the document is not yet updated (junior's next action). Arms E/F start from a human-approved oracle, so they do not measure L1 or end-to-end QB (§1). |
| Exploratory dev pilot, 2026-10-12 | `docs/engineering.md` "Evaluation status"; config `bench/pilot/dev-pilot.json`; `qb30-pilot` run 38307663205 | Claude Code alone 30/30, with QB 29/30, one run each. Ceiling effect: "Not evidence". |
| Exploratory harder-task screen, 2026-10-13 | `docs/engineering.md`; `docs/bench/screen-review.md`; runs 38409518314 and rerun 38459455639 | 28/28 in both arms after rerunning 8 agent failures. Chosen for difficulty, "never headline evidence". It found QB rejecting correct patches; fixed in KAN-65, no rerun since. |
| Dev-set approval | `docs/bench/dev-set-approval.md` | Owner-delegated AI approval for development use only; not holdout or protocol approval. |
| Holdout and official run | KAN-63 (To Do), KAN-64 (To Do) | Not started. |
| Opus 5.5 research comparison | KAN-109 In Progress; KAN-114 Pending (halted by the owner, 10738) | No results. |
| Usage telemetry | `lib/telemetry.js`, `docs/privacy/data-flows.md`; PR #39 | 10798: existing metrics "do NOT measure human time saved, corrections outside QB, patch acceptance, independent correctness or willingness to pay". 10811: the current success metric should not be used as a success rate. |

**What is missing**

1. Agreed numerical thresholds for quality (for example operational success), review effort (a defined measure, such as reviewer minutes per accepted patch) and cost, recorded before any new evaluation.
2. A definition of "review effort" that some instrument actually measures. Today nothing does: the benchmark reports "human interventions" and time, and the session sheet in 10798 is a proposal.
3. The protocol updated per 10876 decision 1 (section 5, open item 4, report labels, `analysis.primary`, tests), then independent review and approval (§7 approval record).
4. A task set without the ceiling effect, and the holdout (KAN-63).
5. A paid, owner-approved evaluation run (KAN-64), and any real-user pilot sessions under consent.

**Who acts next**

- **Junior:** the 10876 protocol/report alignment (already the first next action in 10876); then a proposal for how review effort is measured, for review.
- **Senior and owner:** agree the thresholds and name the independent reviewer before any run.
- **Owner:** approve paid runs and recruit pilot users.

---

## 4. Card dependency line: "Depends on earlier gates and an independently reviewed evaluation. […] beta readiness is still gated by the core verifier."

**Status: Not met** for the independently reviewed evaluation (same evidence as criterion 3). **Partly met** for the core verifier.

- **Evidence:** the Phase 2 verifier findings are accepted (QB-06, QB-07, QB-08 in `docs/review/issue-register.md`); `ci` 46168360769 on `824d41f` is green; KAN-65 fixed false regressions on Fastify.
- **Missing:** the KAN-104 known gap (KAN-107), and KAN-105 in review. KAN-37 and KAN-67 (public claims and instructions) are In Review.
- **Next:** as for criteria 2 and 3.

---

## Ambiguities for the senior

1. **"Fresh users":** how many (10483 suggests two, as a proposal), and whether a user counts as fresh if the junior prepared their install, as in the Velora rehearsal.
2. **"Onboarding":** whether the path must include a natural-language request through L1, or whether a reviewed contract file is enough for the first beta.
3. **"Recovery":** which failures. Only the documented Docker stop/start drill, or also expired sign-in, L1 refusal, model timeout and out-of-memory.
4. **"Critical" and "supported scope":** no severity classification exists for the open items in section 2, and "supported scope" is not tied to a document. `docs/support.md` is the closest.
5. **"Pilot evidence":** whether this means the QB-30 benchmark evaluation (KAN-64), real-user sessions (10798), or both.
6. **"Review-effort reduction":** no metric is defined, and the benchmark arms start from an approved oracle, so they do not include the review of the checklist itself.
7. **"Agreed thresholds":** who agrees them (owner, senior, independent reviewer) and where they are recorded (protocol §7 approval record or the card).
