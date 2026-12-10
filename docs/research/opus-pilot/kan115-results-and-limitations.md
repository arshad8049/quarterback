# KAN-115: Opus 5.5 pilot, existing results, limitations and next research decision

**Status:** revised for senior review (second draft, after the senior's review of the first draft). No model runs, CI dispatch or new experiments were made to prepare it.
**Scope (senior rulings):** KAN-115 10787 ("report already completed runs, exact task counts, invalid/superseded results and limitations; no new model run needed") and KAN-109 11009 ("Keep KAN-115 To Do for a bounded offline report of EXISTING results and limitations. Label the fresh six-task experiment not run").
**Prepared:** 2026-12-08 (repo time); revised 2026-12-09 per senior review. Jira read: KAN-109, 110, 111, 112, 113, 114, 115, 117, and KAN-67 10995/11002 for the public wording. Evidence manifest, current: `landing_page/src/data/evidence-manifest.json` on branch `kan67-merged` @ `6ba2514b77cbaa953b39d1e68c317550424e8fe4` (manifest_version `2026-12-08.1`; includes the KAN-67 11002 corrections from `5eacc2d`). Evidence manifest, historical: the first draft of this report was checked against the older manifest on `kan67-evidence` @ `c3269678fdc29ff272ac8205ed0396b6d543aec1` (file last changed in `593a720`), before those corrections; it is cited below only where the history matters. Every GitHub run cited below was checked read-only with `gh run view` (see appendix).

**The fresh six-task experiment was not run.** This report covers the existing results only. It does not deliver the full report KAN-115's description planned: there is no four-outcome paired table across six tasks, no holdout, and no measured human preparation time.

---

## One-page summary (plain language)

**What we tried to learn.** Whether Claude Code does better on real coding tasks when Quarterback sits around it (a written checklist of what "done" means, checks against that checklist, and up to three attempts) than when Claude Code works alone.

**What actually happened.** We ran one fair side-by-side comparison, on one task (axios-5892), with one attempt per side. Both sides fixed the task, and an independent grader we did not write accepted both fixes. Before that, Claude Code alone also fixed two other tasks (axios-4738 and axios-4731) with no Quarterback side to compare against. A planned second round on six new tasks never started: no new tasks qualified, the browser-capable test image had an unexplained sandbox failure, and the owner stopped research on 2026-11-18 to focus on the beta.

**What this tells us.** Very little about whether Quarterback helps. One tie on one task that we had already worked on cannot show a gain or a loss in correctness. It does show the plumbing works: both setups can be run under the same rules, their usage can be recorded, and an outside grader can judge the result.

**What it does not tell us.** Whether Quarterback improves success on new tasks, catches wrong "done" claims, reduces human review time, or costs more or less in total. Usage (tokens) was recorded for the existing trials, but comparable total cost, checklist preparation effort and human time were not measured, so no efficiency or cost conclusion can be drawn either way.

**Recommendation.** Keep research **Pending** and give priority to the **supervised beta**. Before anyone proposes restarting the pilot, **reconcile the existing datasets offline** (no model runs): one bookkeeping table that agrees across KAN-110, KAN-111, KAN-114 and KAN-117 on what was imported (1,938), screened (26), qualified (3, now all seen), executed (3 tasks) and accepted as a comparison (1).

**Why this recommendation.**

1. *The beta is the faster route to real evidence.* Supervised beta users bring fresh, unseen work and real human review time, which is exactly what the pilot lacked (sections 3 and 4). Beta observations are a way to identify the right questions and to measure workflow effort (review time, setup, total cost); they are not a substitute for a controlled comparison, which remains the only way to test effectiveness.
2. *A restart now would be expensive and still small.* The six-task expansion depends on an unresolved Chromium sandbox problem, would come from a single repository (preact), and even if it worked, six tasks cannot support an efficacy claim (KAN-115 description).
3. *The bookkeeping must be right first.* Different cards count different sets (sections 5 Option C and 6 item 4). Reconciling them is cheap, needs no model or credentials, and any future restart proposal or public dataset funnel depends on it.
4. *Waiting has a retention cost.* The branches needed for a restart are kept, but GitHub Actions run artifacts expire (for example, run 44382782135's artifact is kept only until about 2027-02-16; appendix). Anything needed for a later restart must be copied out before it expires. The current result is already reported on the site in the agreed wording.

What would change this recommendation: the beta producing a concrete question that only a controlled comparison can answer, or the senior and owner deciding research should restart, in which case Option B in section 5 lists the preconditions already on record.

---

## 1. What was done, in plain language

| Date (UTC) | What happened | Evidence |
| --- | --- | --- |
| 2026-11-10 | Public task inventory. 1,938 JavaScript/TypeScript tasks inventoried from three pinned datasets (SWE-bench Pro V2: 149, SWE-bench Multilingual: 43, SWE-PolyBench: 1,746). **0 were compatible with Quarterback's existing rules.** Accepted for inventory/feasibility scope only. | KAN-110 10538, 10549, 10783; branch head `6de3039` |
| 2026-11-12 | Independent grader validated on two setup tasks (immutable-js 2005 and 2006): 20 of 20 expectations met (per task: 3 empty patches rejected, 3 reference patches accepted, plus tamper, conflict, zero-byte and timeout controls). These two tasks are exposed calibration examples only. | KAN-111 10575, 10576; run 43153039190 at `969f4e0` |
| 2026-11-12/13 | Protocol frozen: Claude Code 2.1.322 in both arms, `--model claude-opus-5-5`, CLI-default effort, 1,800 s coding budget per trial, Quarterback up to 3 attempts sharing that budget, no paid overage, stop on usage limit or auth failure, every assigned trial kept in the denominator. | KAN-112 10583, 10586 |
| 2026-11-15 | Subscription route confirmed by the owner with a disclosed residual risk (the token may be readable inside the agent container; not a security boundary). One-turn smoke: served `claude-opus-5-5`, `apiKeySource: none`, overage false. | KAN-113 10614; run 43735919809 |
| 2026-11-15 | Task screen: 26 Multilingual candidates drawn by a committed seed; 2 qualified (axios-4738, axios-4731); 24 excluded for setup or calibration reasons, not Claude failures. | KAN-117 10615; runs 43682268936, 43683856507 |
| 2026-11-15 | **Claude-only exploratory batch:** Claude Code alone solved axios-4738 and axios-4731 (one attempt each). No Quarterback arm: Quarterback's verification did not support the Mocha runner on these tasks. | KAN-114 10616; KAN-117 10617; runs 43737510500, 43739715148, collector 43741433276 |
| 2026-11-15 | axios-5892 qualified with a pinned rule removing its `prepare` script from the install copy; grader calibration on it: 3 of 3 empty rejected, 3 of 3 reference accepted. | KAN-111 10625; run 43750792626 at `128d195` |
| 2026-11-16/17 | Offline (no model) replay on axios-5892: buggy base FAILS, reference PASSES Quarterback's full verdict, every negative control loses PASS. Accepted for one task only. | KAN-117 10659, 10664; KAN-109 10660; run 43976444291 at `9a858c4` |
| 2026-11-17 | First paired run (freeze v6). Both arms' patches graded solved, but arm B's served-model and billing evidence was never recorded. **Ruled an invalid comparison.** | KAN-114 10686, 10688, 10689; run 44146278864 at `6d6c8b7` |
| 2026-11-17/18 | Evidence-retention fix (v7, then v8 record-integrity gates) built and tested offline. | KAN-114 10692 to 10697 |
| 2026-11-18 | **v8 engineering pair on axios-5892:** Claude Code alone and Claude Code with Quarterback both independently graded solved. Accepted by the senior as an engineering milestone. | KAN-114 10714, 10715, 10720; run 44211149405 at `20f176437ddc6d363fe588b060b0dd5ad6deb561` |
| 2026-11-18 | Six-task proposal prepared offline: **0 fresh tasks qualified**; six preact tasks named only provisionally, conditional on a browser-capable image (U2). | KAN-114 10718; branch `kan114-six-task-proposal` @ `a09648b` |
| 2026-11-18 | U2 image built; the sandbox-on Chromium probe reported no usable sandbox; cause unknown. Qualification not approved. | KAN-114 10732, 10735; run 44382782135 at `f33843a` |
| 2026-11-18 | **Research halted by the owner** to focus on beta and demo delivery. No qualification, no checklist authoring, no live trials of the six-task expansion. | KAN-114 10738, 10782 |

---

## 2. Results, with exact denominators

### 2.1 The one accepted comparison (axios-5892, v8, run 44211149405)

| | Claude Code alone (A) | Claude Code + Quarterback (B) |
| --- | --- | --- |
| Independent grade (SWE-bench @ 02e7a74, variant A0) | **solved, 1 of 1 task** | **solved, 1 of 1 task** |
| Attempts used | 1 of 1 allowed | 1 of up to 3 allowed |
| Served model / CLI | claude-opus-5-5 / 2.1.322 | claude-opus-5-5 / 2.1.322 |
| Billing evidence | firstParty, no API key, overage false | same |
| Coding time (agent stage) | 725,447 ms | 709,211 ms |
| Total trial elapsed | 746,808 ms | 815,349 ms |
| Tokens (input / output / cache read / cache write) | 29 / 2,905 / 288,851 / 14,103 | 30 / 4,800 / 488,584 / 23,397 |
| Patch | 1,678 B, 2 files | 3,141 B, the same 2 files |
| Quarterback internal verdict (advisory) | n/a | pass, AC-1 to AC-5 true |
| Cleanup (containers / volumes / networks / auth volume) | 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 |

What this is: **one** accepted engineering comparison, on **one previously seen task**, with **one attempt per arm**. Both solved it.

What this is not: a reliability figure, a success rate, or evidence of a Quarterback advantage. The senior's acceptance (10720) says: "Both solved, so no effectiveness advantage established." Conditions that limit it:

* L1 (automatic checklist drafting) was **bypassed**.
* The checklist was **model-authored and AI-reviewed**, not human-authored or human-signed-off (correction in 10720).
* Checklist **preparation cost and time were not measured**.
* Inside Quarterback's own test run, 151 tests ran: 145 passed, 6 failed (5 frozen exceptions, 1 isolation-qualified, 0 regressions). The independent grader, not this internal verdict, is authoritative.
* The differences in tokens (B used about 1.7x the cache-read tokens) and patch size (about 1.9x) are single observations, not a cost or efficiency finding.

Public wording already agreed for the site (KAN-67 10995): "Observed: both setups solved one previously seen task; the independent grader accepted both patches."

### 2.2 Grader calibration on axios-5892 (run 43750792626)

| Check | Result |
| --- | --- |
| Empty patch, repeated 3 times | 3 of 3 rejected (RESOLVED_NO) |
| Reference (gold) patch, repeated 3 times | 3 of 3 accepted (RESOLVED_FULL) |
| Isolation controls (test-file tamper, patch conflict, empty patch file, timeout fixture) | 4 of 4 ok |

These are **checks of the grader, not agent tasks**. No model ran. Per KAN-67 11002, they are three repetitions of the same empty patch and three of the same reference patch **on one task**, not six distinct tasks or six successes. Calibration staff have seen the reference patch.

### 2.3 Six-task fresh expansion: not run

* Planned in KAN-114's description; proposal posted in 10718.
* **0 fresh tasks were qualified** at the time (10718). The six named preact tasks were provisional only, conditional on the U2 unlock.
* U2 image built, but the Chromium sandbox-on probe failed (cause unknown) and qualification was never approved (10732, 10735).
* **Halted by the owner on 2026-11-18 UTC** "to focus on beta and demo delivery (KAN-67, KAN-106, KAN-44)" (10738). No qualification, no checklist authoring, no live trials.
* There are **no values** for this experiment. It must not be drawn as "0 of 6".

### 2.4 Other recorded results

| Result | Denominator | Status | Source |
| --- | --- | --- | --- |
| Claude Code alone, axios-4738 | solved, 1 attempt | exploratory, Claude-only, no Quarterback arm | KAN-114 10616; run 43737510500 |
| Claude Code alone, axios-4731 | solved, 1 attempt | exploratory, Claude-only, no Quarterback arm | KAN-114 10616; run 43739715148 |
| Together | 2 of 2 tasks solved, one attempt each | not a comparison; both tasks are now seen | KAN-109 10618, KAN-117 10617 |
| Task screen | 2 of 26 candidates qualified (24 exclusions for setup/calibration, not Claude failures) | later, 3 of 26 with axios-5892 under a pinned rule | KAN-117 10615; KAN-114 10718 |
| Grader calibration, immutable-js 2005/2006 | 20 of 20 expectations met | calibration only; exposed tasks | KAN-111 10575, 10576 |
| Grader calibration, axios-4738 / 4731 | all gates ok; axios-5085 and 5316 failed calibration and were excluded | calibration only | KAN-111 10612 |
| Inventory | 0 of 1,938 compatible with Quarterback's existing rules | accepted, inventory scope only | KAN-110 10538, 10549 |
| Offline replay, axios-5892 | reference PASS, buggy base FAIL, all negative controls lose PASS | no model; one task | KAN-117 10659; KAN-109 10660 |

The Claude-only times were 194.693 s and 752.320 s (10618). The comparison in 10616 against a public Opus 4.5 run is **not** a controlled model or cost comparison and must not be reused (senior, KAN-109 10618: "two observations cannot establish that a difference is within statistical noise"; list-price estimates are not subscription spend).

### 2.5 Invalid or superseded results (kept, not counted)

* **v6 pair, run 44146278864 (2026-11-17):** both captured patches graded solved, but arm B's served model and billing were never recorded (`model: null`, `billing_route: null`). Ruled **not a valid comparison** and permanently model/billing-unverified (10689). It must never be combined with v8.
* **Smoke attempt 3 on run 44029420496:** went beyond the one approved retry. Kept as extra operational evidence only (10678, 10686 deviation 1). Attempt 1 was a preflight refusal for a malformed token, with no model call (10671).
* **v6 verification-field mismatch:** arm B's raw sandbox verification read `failed` while Quarterback's report verdict was `pass` (10686 item 3). Addressed by the v7 mapping requirement in 10689; recorded here so it is not lost.

---

## 3. Limitations

1. **Previously seen task.** axios-5892 was used to tune Quarterback (environment record, scenario checks, AC-4 map, frozen exceptions), replayed offline with the reference patch, run in the invalid v6 pair, and its reference was seen by calibration staff (10718 section 2; 10689: "axios-5892 is now a seen development task, not fresh holdout").
2. **n = 1 for the comparison, one attempt per arm.** No variance estimate is possible; a single tie says nothing about rates.
3. **Ceiling effect.** Both arms solved, so this pair showed no correctness gain for Quarterback. That is a statement about correctness on this one task only. Other possible benefits (fewer wrong "done" claims, less human review, clearer evidence for the reviewer) were not measured, so the pair says nothing about them either way.
4. **L1 bypassed.** The checklist was model-authored and AI-reviewed; the part of Quarterback that drafts checklists automatically was not exercised.
5. **Preparation cost not measured.** Checklist authoring time, tokens and review rounds were not recorded, so "total work" cannot be compared.
6. **Human time not measured.** No active review minutes, interventions or owner minutes were recorded for either arm. No comparable humans participated, so no intervention-reduction claim is possible.
7. **Comparable total cost not measured.** Usage was recorded for the existing trials (token counts per arm for v8, section 2.1). A subscription has no per-trial meter, so no dollar figure or savings claim may be derived from those tokens, and checklist preparation and human effort were not recorded, so total cost cannot be compared.
8. **Training contamination risk.** All tasks are public; public data cannot guarantee absence from model training.
9. **Selection limits.** Only JavaScript npm tasks with no services or workspaces were eligible; 0 of 1,938 fit Quarterback's existing rules; the qualified tasks are all axios. The provisional six were all from one repository (preact).
10. **Reproducibility.** Provider backend behaviour is not guaranteed identical across runs.
11. **Credential route is a disclosed research exception, not a security boundary** (KAN-113 10614, 10785). It must not be extended to the customer beta by implication.
12. **Pre-approved contract scope.** The comparison only covers a checklist approved before the run, on one task.

---

## 4. What remains unknown

Still unknown: whether Quarterback improves success, reduces review work or saves money on fresh tasks.

(Wording from KAN-67 10995.) Usage **was** recorded for the existing trials (tokens per arm for the v8 pair, section 2.1). What has **not** been measured: fresh tasks independently solved per arm, false approvals, human interventions, active review minutes, total elapsed time including checklist preparation, and comparable total cost (subscription usage has no per-trial price, and preparation and human effort were not recorded). The existing result is consistent with either a benefit, no difference, or added overhead from Quarterback.

---

## 5. Next research decision: options for the senior

These are options for the senior. None of them is authorized by this report; each would need an explicit new research decision, and per KAN-109 11009 restarting the stopped pilot needs that decision. Current priority (10787, 10799, 11009) is the supervised beta first.

**Recommended: Option A now, with Option C done offline before any restart is proposed** (reasoning in the one-page summary). Options B, D and E stay on record for a later restart decision.

**Option A: keep the pilot Pending and report only (status quo).**
Publish this report and the site's existing-results section; no new runs. Cost: none. Leaves all questions in section 4 open.

**Option B: resume the six-task expansion when research restarts.** Preconditions already recorded on the cards:
1. Read `u2-image-provenance.json` from run 44382782135 (artifact kept until about 2027-02-16, per 10738), knowing 10735 says it does **not** contain Chromium stderr or kernel/security settings; the senior allowed only an offline, probe-only diagnostic patch, submitted for approval before execution.
2. Find the narrowest route for the Chromium sandbox (no security relaxation without disclosure), then a reviewed, bounded no-model qualification run (E1 is unapproved).
3. Freeze the first six environmentally eligible tasks by the committed order **before** authoring checklists; never replace tasks because Quarterback's checklist is poor (10720 item 4).
4. Clean-author checklist sessions from issue text only, with model/version, transcript, time, tokens, AI review rounds and owner minutes recorded; separately approved (10720 item 5).
5. Balanced A-first / B-first order, same budgets as v8, cleanup leftovers failing the workflow (10720 items 6 and 8).
6. A usage estimate presented as an estimate, not a bound, with no paid fallback (10720 item 7).
Known risks: U2 may not yield six tasks (10720: "No guarantee this yields six"); six preact tasks would be a single-repository exploratory pilot, not a benchmark; six tasks cannot support a publication-ready efficacy claim (KAN-115 description).

**Option C: reconcile the dataset first (offline, no model).** KAN-111 10793 and KAN-67 10995 ask that the admitted set and exclusions be reconciled across KAN-110, KAN-111, KAN-114 and KAN-117 before any dataset funnel is published. Imported (1,938), screened (26), qualified (3, all now seen), executed (3 tasks: 4738 and 4731 Claude-only, 5892 paired) and accepted comparisons (1) are different sets. This is bookkeeping and could be done without new runs, but it is not authorized by this report.

**Option D: change the question before spending more.** Because the only accepted pair hit the ceiling, the KAN-115 description suggests either a new predeclared development sample (for example, tasks a baseline previously failed, disclosed as a challenge set, per 10618) or an efficiency study that measures preparation and review time. Either needs a new protocol and approval.

**Option E: hold research until L1 is evaluated.** The comparison bypassed L1; KAN-106's 12-item diagnostic of the local drafting model is not started (manifest; KAN-106 10984/10988). A future comparison that includes L1 would depend on that work.

What would be needed to answer section 4 at all: fresh, unseen tasks; checklist preparation counted in total work; human review minutes recorded for both arms; recorded usage; enough tasks and repeats to see variance; and an independent grader kept authoritative.

---

## 6. Discrepancies and wording conflicts found while checking

1. **"Fresh" vs "previously seen" for axios-5892.** KAN-111 10625 calls it fresh in a narrow sense ("no live model outcome yet"); 10689 later rules it "a seen development task"; KAN-109 10712's heading says "the fresh controlled comparison has started". The report follows 10689/10995 ("previously seen"). The 10712 heading should not be quoted.
2. **U2 probe wording.** 10738 says "the sandbox-on probe was **not** started". The run annotation (run 44382782135) shows the probe ran and reported `sandbox_started=false`, `no_usable_sandbox_msg=true`. 10732 said "Chromium started without its sandbox", which 10735 corrected to "the sandbox-on launch failed, cause unknown". Recommended wording: the probe ran; the sandbox-on launch failed; cause unknown.
3. **U2 provenance file.** 10732 and 10738 imply `u2-image-provenance.json` will show the cause. 10735 says the provenance does not persist Chromium stderr, kernel or security settings, so the download cannot recover them. Resuming would need the probe-only diagnostic patch, not just reading the file.
4. **Task classification shifted between 10615 and 10718.** 10615: 2 of 26 qualified, with axios-5892 excluded for its root `prepare` script, preact-2757 under `prepare`, and preact-2896 under the leak rule. 10718: 3 qualified (axios-5892 added via the pinned `deps-root-scripts-v1` rule from 10625); preact-2757 and 2896 listed under "lockfile v1 plus karma". The totals reconcile (24 then 23 exclusions) but the blocker labels differ. Part of the Option C reconciliation.
5. **Manifest unit label (historical; fixed in the current manifest).** The older manifest on `kan67-evidence` @ `c326967` had `denominator_unit: "attempts"` on the two paired entries; KAN-67 11002 item 1 asked for "tasks evaluated" with one attempt per arm recorded separately. The current manifest on `kan67-merged` @ `6ba2514` (change `5eacc2d`) has `denominator_unit: "tasks evaluated"` and `attempts_per_arm: 1`, matching this report's "1 of 1 task, one attempt per arm". Recorded here only so the first draft's finding is traceable.
6. **Manifest omits the Claude-only batch.** The manifest (both the historical `c326967` and the current `6ba2514`) does not list axios-4738/4731 (2 of 2, Claude-only). That fits a site focused on the comparison, but a KAN-115 report must include them as recorded results (done in 2.4).
7. **v6 timing, minor.** 10686 gives arm B's whole QB invocation as 664.5 s; 10688 gives total 664,803 ms (664.8 s). Small difference, probably different measurement points; v6 is invalid anyway.
8. **Run conclusion vs validity.** GitHub shows run 44146278864 (v6) as `success`. A green workflow is not the review determination; 10689 rules the comparison invalid.
9. **Manifest date for 10995.** The manifest (unchanged between `c326967` and `6ba2514`) lists "KAN-67 10995 (2026-12-09 UTC)". Jira shows it created 2026-12-09T15:39+11:00, which is 2026-12-09 04:39 UTC. Consistent once converted; noted only because the manifest's `as_of` is 2026-12-08.

No numeric contradiction was found between the current manifest (`6ba2514`) values and the Jira text for the comparison (1 of 1 vs 1 of 1), calibration (3 of 3, 3 of 3) or the halt.

---

## Appendix: runs verified read-only (`gh run view`, repo arshad8049/quarterback)

| Run | Workflow | Branch @ commit | Conclusion | Created (UTC) | Used for |
| --- | --- | --- | --- | --- | --- |
| 44211149405 | pair-5892-live | kan117-axios-mocha @ 20f176437ddc | success (attempt 1) | 2026-11-18 00:50 | v8 accepted pair. Grade jobs 134523577820 (A) and 134523577802 (B): outcome `solved`, candidate sha256 `597071b9c487…` (1,678 B) and `7c65e60dcf06…` (3,141 B), grader rc 0, 87 s and 86 s |
| 43750792626 | kan117-axios-setup | kan117-axios-mocha @ 128d19510f50 | success | 2026-11-15 19:09 | axios-5892 calibration: annotation `calib_gates=true runs=empty1:ok,gold1:ok,empty2:ok,gold2:ok,empty3:ok,gold3:ok` plus 4 isolation checks ok; axios-6539 not qualified |
| 44146278864 | pair-5892-live | kan117-axios-mocha @ 6d6c8b7455a5 | success | 2026-11-17 18:17 | v6 pair (invalid comparison) |
| 44029420496 | pair-5892-live | kan117-axios-mocha @ d5ec7105e9e8 | success (attempt 3) | 2026-11-17 06:11 | smoke: attempt 1 refused, attempts 2 and 3 acceptable |
| 43737510500 | arm-a-live | opus-arm-a @ d9871f3b4073 | success | 2026-11-15 16:48 | axios-4738 Claude-only |
| 43739715148 | arm-a-live | opus-arm-a @ 2cd040f84873 | success | 2026-11-15 17:11 | axios-4731 Claude-only |
| 43741433276 | arm-a-collect | opus-arm-a @ 487705ff568d | success | 2026-11-15 17:30 | public collector for the two Claude-only trials |
| 43735919809 | arm-a-live | opus-arm-a @ 48ae10c54093 | success | 2026-11-15 16:31 | one-turn route smoke |
| 43682268936, 43683856507 | arm-a-qualify | opus-arm-a @ a3f4fc8b80e9, def6dffa4202 | success | 2026-11-15 | task qualification |
| 43153039190 | kan111-grade | kan111-grader-validation @ 969f4e04c17f | success | 2026-11-12 04:10 | grader validation, 2005/2006 |
| 43976444291 | kan117-replay-5892-v3 | kan117-axios-mocha @ 9a858c49cb1b | success | 2026-11-16 23:07 | offline replay v3 |
| 44382782135 | u2-image-build | kan114-u2 @ f33843a39059 | success | 2026-11-18 19:40 | U2 image; annotation `sandbox_started=false no_usable_sandbox_msg=true problems=[]` |

Branches kept unmerged for a future restart (checked with `git ls-remote`): `kan114-u2` @ `f33843a`, `kan114-six-task-proposal` @ `a09648b`, `kan117-axios-mocha` @ `20f1764`.
