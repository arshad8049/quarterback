# KAN-67 evidence manifest (schema version 1)

File: `landing_page/src/data/evidence-manifest.json`, manifest version `2026-12-08.1`.
Test: `test/unit/kan67-evidence-manifest.test.js`.

The senior brief (KAN-67 10995) requires a small, versioned manifest before the redesigned site shows any number.
The site may display only values that appear in the manifest, together with their denominator, date, revision,
status and limitation. Jira is private: each entry records its internal source in `jira_ref` and its public evidence
in `public_source`. A Jira URL is never a public source.

## Schema

Top level: `schema_version` (1), `manifest_version` (`YYYY-MM-DD.n`), `as_of`, `status_values`, `display_rules`,
`sources_read`, `out_of_scope`, `wording_notes`, `contradictions`, `entries`, `engineering_progress`.

Each entry in `entries`:

| Field | Meaning |
| --- | --- |
| `id` | Stable kebab-case id the page code refers to. |
| `label` | Plain-language name. No percentages or success-rate wording. |
| `value` | The measured number, or `null` when nothing was measured. |
| `value_text` | How the value is shown. Counts show their denominator ("1 of 1 solved"). A null value reads "not measured". |
| `unit`, `kind` | What is counted; `kind` is one of count, minutes, seconds, usage, state. |
| `denominator` | Required for a count with a value. Always `null` for not_started, halted and planned_measurement, so no "0 of N" can be drawn. |
| `date` | ISO day of the measurement or decision. Null only for planned measurements. |
| `sha` | Full commit, when the source states one. |
| `public_source` (+ optional `more_sources`) | https link to the public repository (runs, commits, PRs, docs), or `null` when none exists. |
| `jira_ref` | Internal record, "KAN-n comment ids". Never rendered as a link. |
| `status` | observed, calibration, halted, not_started, planned_measurement or engineering_test. |
| `limitation` | Plain-language limit, shown beside the value. |

Each item in `engineering_progress`: `id`, `label`, `summary`, `merged_on`, `merges` (PR, merge SHA, merged_at),
`merge_shas`, `public_sources` (PR and commit links), `jira_ref`, `status_text`.

## Rules the test enforces

- Required fields, unique ids, allowed status and kind values.
- `value: null` only for not_started, planned_measurement and halted; a null value reads "not measured".
- A count value is an integer with an integer denominator at least as large.
- No 0 stands in for a missing value (a real measured zero must carry `measured_zero: true`).
- Every public source is https, points at `github.com/arshad8049/quarterback`, and is not Jira or Atlassian.
- No "%" or success-rate, pass-rate, reliability-rate or accuracy wording in labels or `value_text`.
- The five summaries in 10995 are present with the senior's exact numbers, and the manifest never contains "0/12" or "0 of 12".
- Progress items are dated, link to their merged PR and merge commit, carry no ticket labels in visible text and never claim beta qualification.
- No dataset-funnel entries; the KAN-110/111/114 reconcile is recorded as out of scope.

## Contents (as of 2026-12-08)

| id | Value shown | Status | Date | SHA | Public source | Internal ref |
| --- | --- | --- | --- | --- | --- | --- |
| axios-5892-claude-only | 1 of 1 solved | observed | 2026-11-18 | 20f1764 | [run 44211149405](https://github.com/arshad8049/quarterback/actions/runs/44211149405) | KAN-114 10720 |
| axios-5892-claude-qb | 1 of 1 solved | observed | 2026-11-18 | 20f1764 | [run 44211149405](https://github.com/arshad8049/quarterback/actions/runs/44211149405) | KAN-114 10720 |
| axios-5892-calibration-empty-rejected | 3 of 3 rejected | calibration | 2026-11-15 | 128d195 | [run 43750792626](https://github.com/arshad8049/quarterback/actions/runs/43750792626) | KAN-111 10625 |
| axios-5892-calibration-reference-accepted | 3 of 3 accepted | calibration | 2026-11-15 | 128d195 | [run 43750792626](https://github.com/arshad8049/quarterback/actions/runs/43750792626) | KAN-111 10625 |
| six-task-expansion | not measured (halted) | halted | 2026-11-18 | none | none | KAN-114 10720 10738 |
| l1-12-item-evaluation | not measured (not started) | not_started | 2026-12-08 | bbd3ae4 | [plan at bbd3ae4](https://github.com/arshad8049/quarterback/blob/bbd3ae45d7f634b6999d2cfcc3d570356cd9b951/docs/research/kan106/eval-plan-v2.md) | KAN-106 10984 10988 |
| kan107-final-main-integration | 91 of 91 passed | engineering_test | 2026-12-08 | 86ddb82 | [ci 48158962075](https://github.com/arshad8049/quarterback/actions/runs/48158962075) | KAN-107 10985 10986 |
| kan107-final-main-unit-node20 | 1536 of 1548 passed, 0 failed, 12 skipped | engineering_test | 2026-12-08 | 86ddb82 | same run | KAN-107 10985 10986 |
| kan107-final-main-unit-node22 | 1641 of 1643 passed, 0 failed, 2 skipped | engineering_test | 2026-12-08 | 86ddb82 | same run | KAN-107 10985 10986 |
| kan107-final-main-unit-node24 | 1641 of 1643 passed, 0 failed, 2 skipped | engineering_test | 2026-12-08 | 86ddb82 | same run | KAN-107 10985 10986 |
| planned-independently-solved-tasks | not measured | planned_measurement | none | none | none | KAN-67 10995 |
| planned-false-approvals | not measured | planned_measurement | none | none | none | KAN-67 10995 |
| planned-human-interventions | not measured | planned_measurement | none | none | none | KAN-67 10995 |
| planned-active-review-minutes | not measured | planned_measurement | none | none | none | KAN-67 10995 |
| planned-total-elapsed-including-checklist-prep | not measured | planned_measurement | none | none | none | KAN-67 10995 |
| planned-recorded-usage-cost | not measured | planned_measurement | none | none | none | KAN-67 10995 |

Engineering progress (merge dates are UTC, read from GitHub with `gh pr list --state merged` and `git show` on 2026-12-08):

| id | Public label | Merged | PR, merge SHA | Status shown |
| --- | --- | --- | --- | --- |
| approval-safeguards | Approval safeguards | 2026-12-08 | #36 344218d, #37 86ddb82 | Merged and accepted after review; consistency checks only, not beta readiness |
| cleanup | Cleanup | 2026-11-28 | #35 bb56ff6 | Merged and accepted after review |
| memory-detection | Memory failure detection | 2026-11-28 | #40 824d41f | Merged and accepted after review; the 4 of 50 diagnostic is not a customer failure rate |
| diagnostics | Failure diagnostics | 2026-12-08 | #46 be2f07e | Merged and accepted after review |
| safety | Beta safety controls | 2026-11-28 | #38 3e31f2f | Merged; private-beta qualification still in progress |

Jira statuses checked on 2026-12-08: KAN-107, KAN-118, KAN-96 and KAN-119 are Accepted; KAN-44 is In Progress;
KAN-106 is In Progress (memory-blocked); KAN-114 is Pending (halted).

## Verification against the Jira text

Every number was read from the comment itself, not from the 10995 summary:

- **KAN-114 10720:** both live readbacks "verified, one attempt"; both independent graders "RESOLVED_FULL with matching candidate hashes"; "Both solved, so no effectiveness advantage established"; "checklists were model-authored and AI-reviewed, NOT human-authored or human-signed-off. L1 was bypassed; authoring cost was unmeasured." Matches 10995 (a).
- **KAN-111 10625:** "3× empty patch: RESOLVED_NO each"; "3× gold patch: RESOLVED_FULL each", run 43750792626 at 128d195, no model. Matches 10995 (b).
- **KAN-114 10738:** research halted by the owner; "no qualification, no checklist authoring, no live trials". Matches 10995 (c).
- **KAN-106 10984 / 10988:** "batch NOT STARTED, zero model items"; "accepted as NOT STARTED, zero evaluated items"; P-Mac eligibility "UNKNOWN, not a failed model evaluation". Matches 10995 (d).
- **KAN-107 10985 / 10986:** final main 86ddb82, ci 48158962075 success, integration 91/91, unit 20 1536/1548 (12 skipped), unit 22 and 24 1641/1643 (2 skipped), 0 failed; accepted in 10986. Matches 10995 (e). Run head SHA and conclusion confirmed with `gh run view`.

**Contradictions found: none in the numbers.** Wording differences are recorded in the manifest's `wording_notes`:

1. "Previously seen" (10995) vs "fresh" (10625, meaning only "no live model outcome yet"; calibration staff had seen the gold patch; 10720 mentions an earlier invalid v6 attempt). The site keeps "previously seen".
2. "Reference patches" (10995) = "gold patch" (10625).
3. The "planned 12-item evaluation" is a local drafting-model diagnostic (qwen2.5-coder:14b, KAN-106 10959), not a Claude Code vs Quarterback comparison.

## Out of scope

The dataset funnel (imported, environmentally qualified, executed tasks and accepted comparisons) is not in this
manifest. Those are different sets and must be reconciled across KAN-110, KAN-111 and KAN-114 before any funnel is
published. No count was guessed.

## Updating

Add or change an entry only from a source you have read, bump `manifest_version` (same day: `.n+1`), update
`as_of`, and run `node --test test/unit/kan67-evidence-manifest.test.js`. A new public number needs a public source
or an explicit `public_source: null` with the limitation saying the record is internal.
