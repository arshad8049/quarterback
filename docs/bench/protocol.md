# Evaluation protocol (QB-30) — DRAFT for independent review

**Status:** a draft. It has **not** been independently reviewed, and no holdout task has been run. The harness refuses holdout execution until a reviewer's approval names this document's exact sha256 and the exact holdout spec set (`bench/plan.js` `holdoutGate`). Any edit to this file after approval changes its hash, and holdout runs are then refused until it is approved again.

**Goal:** to find out whether Quarterback helps, does nothing, or makes coding-agent outcomes worse on the tested task distribution. A favourable score is not the goal. Every result is reported, including null and negative ones.

## 1. What is compared

The arms are defined in `docs/bench/arms.md` (`bench/arms.js` `ARMS`). Each one adds exactly one thing over the previous.

- **Primary comparison:** A (the native agent) vs E (QB's verifier and repair, after L1, from a human-approved oracle). This is fixed before any run.
- **Secondary comparisons:** B, C, D and F each against A. These are **exploratory ablations**: reported with intervals, never used for headline claims.
- **Scope:** E and F start from a human-approved oracle contract. They do not measure intent compilation (L1), its errors or its cost. Results are not evidence about end-to-end QB including L1 (`config.scope` in every manifest).
- **Budget:** **equal agent-time**. Every arm gets the same total agent-stage wall-clock. QB's other work (L1–L4 model calls, context, judging) is recorded but not equalized, so total compute is **not** controlled.

## 2. Tasks

- **Frozen specs (QB-27):** every task is a `qb-task-spec/1` spec.
  - It has a prompt (the only text agents see), a human semantic requirement, a hidden check suite (qualified against a correct reference and at least two incorrect implementations), adjudication rules, the base commit and lockfile hashes.
  - It is frozen in `bench/specs.lock.json` before any arm runs.
- **Strata:** every spec declares `stratum.type` (addition, bug_fix, integration, refactor, state, errors, already_satisfied) and `stratum.repository`.
- **Repositories:** pinned public repositories, built reproducibly (`qb-bench:<name>`, `bench/repos.js`; `docs/bench/curation.md`). Every machine gets the same base commit.
- **Development set:** 30–50 tasks from several repositories, used to debug the harness and choose the trial count. It is written on the QB side (`docs/bench/curation.md`: 30 tasks, 5 repositories) and is never used for headline claims.
  - **The six legacy tasks** in `bench/tasks.json` (the `cue` repository) stay **ungraded**. They were tuned during development (`split: dev`, `tuned_during_development: true`), their base is local to one machine and they have no frozen spec, so they cannot be reproduced. They are excluded from every scored denominator and from the holdout; an experiment is built from frozen specs only, so they cannot enter one. Their historical result rows are kept, labelled legacy, tuned and ungraded (`bench/report.js` legacy report), and are never removed silently. Grading them later would need a reproducible base plus a separate provenance and licence decision.
- **Holdout set:** a separate, untouched set across repositories, covering every stratum.
  - It is written by an author **outside QB development**, following `docs/bench/curation.md` (KAN-63).
  - Holdout specs are written and frozen before the protocol review, and the reviewer approves their exact set hash.
  - Nobody on the QB side runs, debugs or reads agent output on holdout tasks before the approved execution.

## 3. Execution

- **Pinned runtime (QB-29):** experiments are `official`, with a clean QB checkout, image digests, agent version, requested model and launch config, grader files and spec hashes, all pinned. Identity is re-checked before every arm-trial, and every container launches from the pinned image id.
- **Order:** randomized from a recorded seed (`bench/plan.js` `seededOrder`). (Task, repetition) blocks are shuffled, and within a block every arm runs back to back (paired) in a seeded order.
- **Isolation:**
  - each arm-trial runs in a fresh checkout of the pinned base, with its own run record and per-trial deadline (`trial_deadline_ms`, covering grading);
  - memory-on trials each start from a private copy of the frozen starting store;
  - memory-off reads and writes nothing.
- **Repetitions:** 3 trials per task per arm is the initial choice. The final count is set from dev-set variance and the smallest effect worth detecting, recorded **before** holdout execution, and approved with the protocol.
- **Sequence.** The dev pilot and the official holdout run are separate steps, because the trial count comes from dev-set variance before the independent approval:
  1. the dev-set specs are corrected and frozen, each oracle approved by a named person;
  2. a **capped, paid dev pilot** runs on the dev set only (its budget authorized separately). It is exploratory and never reported as evidence of effectiveness;
  3. the pilot's variance is used to propose the repetitions and the minimum detectable effect;
  4. the independent reviewer reviews this protocol and the exact frozen holdout hashes, and records the approval (§7);
  5. the official holdout run is authorized and executed. Until step 4, the holdout gate refuses it.

  Holdout authoring can proceed in parallel with steps 1–3.

## 4. Grading

- **Same grader for every arm (QB-27):** the external grader is identical for every arm. Its inputs are the frozen spec, the hidden suite and the patch, never the contract, internal verdict or arm. The untrusted patch is applied only inside the sandbox.
- **Scores and attrition:**
  - only `pass`/`fail` are scores;
  - `grader_error`, `infra_error`, `needs_adjudication` (only for checks a spec reserves), missing, incomplete, agent errors and timeouts are **attrition**;
  - attrition is reported per arm next to completion rates and is never counted as a win or a loss.
  - **`security_hold` (KAN-44 10865):** a patch on credential hold is not sent to the grader and gets no score. Only its SHA-256, size and reason go into the experiment directory; the exact patch stays in the local run record. It stays in the planned denominator as attrition and no success, never as a wrong-code grade or as evidence of success. The report shows hold counts by arm and how many planned pairs lack a usable pair. No replacement trial is run unless this protocol explicitly approves one.
- **Adjudication:** blinded (no arm, trial or internal verdict). Every adjudicator's verdict is kept, and disagreements are reported, not resolved by majority.

## 5. Analysis (predeclared; `bench/stats.js`)

- **Primary endpoint (KAN-44 10876): operational, planned denominator.** The question is whether an assigned trial produces a usable, independently passing result, not only whether surviving completed pairs look good. Success per **assigned** repetition: over the repetitions planned for both arms, anything but an external `pass` (fail, agent error, timeout, infra or grader error, security hold, missing) counts as no success. Task effect `o_t = (successes of E − successes of A) / assigned pairs` (`bench/stats.js` `operationalEffects`).
  - A security hold stays ungraded (`grade_outcome` null), contributes no success and stays in the assigned denominator. No replacement trial and no silent exclusion.
  - Hold counts, infrastructure and other attrition, and planned pairs without a usable pair are reported by arm.
- **Corroborating check: complete-case (completed pairs only).** This is secondary and selection-limited, not a second primary. Task effect `d_t = (passes of E − passes of A) / matched pairs` over that task's matched repetitions (both arms scored). A task with no matched pair has **no** effect and is listed, never set to 0.
  - Why it is not primary: it drops a pair when either arm has no score, so an arm that errors out on hard tasks could look better among its surviving runs.
- **Machine-readable endpoints:** a manifest created from now on records `analysis_plan` (`qb-analysis/2`: primary `operational_planned_denominator`, corroborating `complete_case_completed_pairs`). Its report is `qb-report/2`, with `analysis.analysis_version`, `analysis.endpoints`, `analysis.primary` (the operational result), `analysis.corroborating` (the completed-pairs result) and `analysis.claim`.
  - A manifest without `analysis_plan` was frozen before this decision. It is still reported as `qb-report/1`, unchanged: there `analysis.primary` holds the completed-pairs calculation and `analysis.operational` the planned-denominator one. A stored `qb-report/1` is read as that old schema and never reinterpreted (`bench/report.js` `endpointsOf`).
- **Unit of analysis: the task.** Repeated trials are nested within a task, and tasks are grouped by repository. Trials are never treated as independent observations.
- **Estimate:** for both endpoints, the mean of task effects. Every task weighs the same.
- **Uncertainty:** a two-stage **cluster bootstrap**. Resample repositories with replacement, then tasks within each sampled repository, B = 2000, percentile 95% CI, seeded from the experiment so reports are reproducible.
  - With fewer than two repositories, the interval is labelled as not generalizing across repositories.
- **Not used:** McNemar's test (or any test) over all trial rows. It treats repeated trials of one task as independent and overstates the evidence.
- **Strata:** mean effect and matched-task counts by task type and by repository.
- **Labelling (KAN-44 10865, 10876):** every analysis over completed pairs only (the corroborating check, the ablations and the strata) is reported labelled **secondary and selection-limited**. Only the operational result is called primary.
- **Reported alongside correctness:** completion rate and attrition per arm, agent-stage time, elapsed time, QB model calls, tokens and cost where reported (unknown stays unknown), human interventions, and every failed or missing run.
- **Claim rule (KAN-44 10876; `bench/stats.js` `claimFor`):**
  - a **broad improvement claim** requires **both** the primary operational 95% CI and the corroborating completed-pairs 95% CI to exclude 0 in the same (positive) direction, **and** an approved sample plan (KAN-44 10885, below). Wording: "Broad improvement claim supported: the primary operational result and the corroborating completed-pairs check both exclude 0 in the positive direction. Bounded to the tested task distribution and strata."
  - otherwise there is **no broad claim**, with the reason: discordant intervals, insufficient complete pairs (fewer than 2 distinct tasks with a completed pair), or either interval including 0 (a bound at exactly 0 counts as including it). Wording: "No broad improvement claim."
  - a positive operational interval without that support may only be reported as: "Scoped operational observation only, attrition disclosed: on the tested tasks, the second arm's assigned trials produced a usable, independently passing result more often than the first arm's. This is not proof of better code or of less human review." The report prints the attrition by arm next to it.
  - this wording is frozen before any new confirmatory trial. Changing it is a protocol change (§6).
- **Completed-pairs guard and claim eligibility (KAN-44 10885; `bench/stats.js` `completedPairsGuard`, `samplePlanStatus`):**
  - **Guard.** At least 2 distinct tasks, each with at least one completed A/E pair, counted by task id. Two repetitions of the same task do not meet it. This is a minimum reporting/degeneracy guard only. It is not a sample-size rule for a broad improvement claim, and it is not proof that the uncertainty estimates are reliable. No larger number is set here, and tasks are never added until significance appears.
  - **Repository clustering.** The report lists the distinct tasks and the distinct repositories among the completed pairs (`analysis.claim.completed_pairs_guard`). Two tasks from one repository are not evidence across repositories: `cross_repository_claim_allowed` is false with `single_repository`. A task whose manifest entry has no repository is shown as "repository unknown" (`repository_unknown`), never guessed.
  - **Eligibility is separate from the guard.** `broad_claim_allowed` is false with the reason `sample_plan_not_approved` until an independently reviewed, prospectively frozen sample plan specifies task/repository coverage and a sample-size justification. This holds even if both intervals exclude 0. The same check applies to interpreting the primary operational result: without the plan it is at most a scoped operational observation. Wording added to every claim without the plan: "Descriptive only (sample_plan_not_approved): no independently reviewed, prospectively frozen sample plan specifying task and repository coverage and a sample-size justification has been approved, so no result here, the primary operational result included, supports a broad claim."
  - **How a manifest declares the plan.** `analysis_plan.sample_plan`, set when the experiment is created: `frozen: true`, `frozen_at` (no later than the manifest's `created_at`), `independent_review: true`, `reviewed_by`, `review_ref`, `task_repository_coverage`, `sample_size_justification`. A missing, malformed or late plan is `sample_plan_not_approved`. No manifest has one yet, so every result so far, engineering-smoke runs included, is descriptive only.
  - With an approved plan, a broad claim from fewer than 2 known repositories adds: "No cross-repository claim: the completed pairs do not come from at least 2 known repositories."
- **Coverage must be verified, not just approved (KAN-44 10894; `bench/stats.js` `coverageStatus`, `analysisHash`):**
  - Approval fields plus a timestamp alone do not establish that the results met the sample plan. With an approved plan, `broad_claim_allowed` is still false with the reason `coverage_not_verified` until **one** of these holds:
    - **(i) machine-checked coverage.** The plan's `task_repository_coverage` is in the machine-checkable shape `{ "required_task_ids": [...], "min_distinct_repositories": n }` (at least one of the two; nothing else is accepted). The code checks it exactly against the completed pairs: every required task id has a completed pair, and the tasks with a completed pair come from at least `min_distinct_repositories` distinct known repositories ("repository unknown" never counts). Prose coverage (a string) is allowed in the plan but is not machine-checkable, so it needs route (ii). **A failed machine-checkable requirement is final (KAN-44 10908):** when the plan states `required_task_ids` or `min_distinct_repositories` (or an object that is not a valid requirement), it is evaluated first, and if it fails, coverage is `coverage_not_verified` with `requirement_failed: true` and `overridable: false`. No sign-off, however correctly hashed, waives an objectively unmet requirement after the results are seen.
    - **(ii) reviewer sign-off tied to the exact plan and analysis, for prose coverage only.** Human review is for coverage that is not machine-checkable. A file `coverage-signoff.json` in the experiment directory, schema `qb-coverage-signoff/1`: `experiment_id`, `sample_plan_sha256`, `analysis_sha256`, `attests: "actual_coverage_meets_frozen_sample_plan"`, `reviewed_by`, `review_ref`, `signed_at`. Both hashes are sha256 over canonical JSON (sorted keys): `sample_plan_sha256` of `analysis_plan.sample_plan`, `analysis_sha256` of the experiment id and the computed analysis before eligibility (`analysis_version`, `endpoints`, `primary`, `corroborating`, `secondary`, `strata`, `completion`). The report prints both hashes for the reviewer. A bounded manual review is enough; no statistical framework is involved.
  - **Fails closed:** no plan to check against, prose coverage without a sign-off, a required task without a completed pair, too few known repositories, a malformed or unreadable sign-off, a sign-off for another experiment, another sample plan (`sample_plan_sha256` mismatch) or another analysis (`analysis_sha256` mismatch), and a timestamp alone or approval fields alone. Any change to the results changes `analysis_sha256`, so an earlier sign-off no longer matches. A verified coverage never overrides the statistical rule or the completed-pairs guard.
  - Wording added to every claim with an approved plan but unverified coverage: "Descriptive only (coverage_not_verified): the actual task and repository coverage has not been verified against the frozen sample plan, and no reviewer sign-off is tied to this exact sample plan and analysis, so no result here supports a broad claim."
  - **Independence remains a human assertion.** `independent_review: true` in the plan, and the review behind a sign-off, are recorded human assertions; the code does not and cannot verify them (`analysis.sample_plan.independence`: `status: human_assertion`, `verified_by_code: false`), and they require review. Hashes detect a changed plan or analysis; they are not signatures.
  - No manifest has a sample plan and no sign-off exists, so every result so far stays descriptive.
  - Old `qb-report/1` outputs are unchanged; none of these fields is added to them.
- **Interpretation:**
  - a CI containing 0 is reported as "no detectable effect", not as a win;
  - a negative CI is reported as harm;
  - claims are bounded to the tested task distribution and strata.

## 6. Change control

- **After viewing holdout results:** any change to QB, a spec, the grader, the arms or this protocol is a **new experiment version**, with new pins, re-frozen specs (with `after_viewing_results: true` in their changelog) and a new approval. It is disclosed in the report.
- **Earlier results are kept:** holdout results that were already viewed are never discarded or re-run silently.

## 7. Approval record

The reviewer's approval goes in the manifest as `approval`. Not a name alone; it records:
- `approver`;
- `approved_at`;
- `protocol_sha256`: this document, from `sha256sum docs/bench/protocol.md`;
- `holdout_set_sha256`: `holdoutSetHash` over the exact holdout specs.

## Open items (outside the harness)

1. **Task curation:** the dev set (KAN-62, `docs/bench/curation.md`) and the independently written holdout (KAN-63), with qualified hidden suites.
2. **Independent protocol review**, and the approval record above (KAN-63).
3. **The evaluation run itself:** paid agent time, and a Claude Code login (`qb auth login`) (KAN-64): the capped dev pilot first, then the official holdout run (§3, Sequence).
4. **Resolved (KAN-44 senior decision 10876, 2026-11-28):** the operational planned-denominator result is the primary endpoint for the next prospectively frozen evaluation; the completed-pairs result is the corroborating check (secondary, selection-limited); the claim rule is in §5. This resolves the endpoint question only. It is not the independent protocol review (item 2), which is still required. Whether a further sensitivity analysis for attrition is needed remains for the independent reviewer.
