# Grader baselines for the frozen dev-set reproduction (KAN-44 B(i))

`scripts/qb30-reproduce-check.js` compares each fresh qualification of the 30 frozen dev tasks with the frozen spec. One of the
fields it compares is the grader fingerprint: `graderHash()` in `bench/grader.js`, a sha256 over the four `GRADER_FILES`
(`bench/grader.js`, `bench/schemas.js`, `verify/tests.js`, `sandbox/agent/qb-test-reporter.mjs`). The grader fingerprint is
now checked against a **selected, versioned baseline** in `bench/grader-baselines/`:

| Baseline | Fingerprint | Date | Source |
|---|---|---|---|
| `v1` (October 8 grader baseline) | `3116461e6934079a16ed5af0ae2c35e701094b699f62feeea86fe2106d4ea886` | frozen 2026-10-08 | freeze commit `99682a6`; the `qualification.grader_sha256` in every `bench/specs/<ID>.json` |
| `v2` (updated grader baseline, **default**) | `631c98f59f7b90ee43070f913c075c940cd0d726faaad2f1b42e47292a0aa2ea` | re-frozen 2026-12-09 | `main` at `ff1159c` |

```
node scripts/qb30-reproduce-check.js                 # v2 (default)
node scripts/qb30-reproduce-check.js --baseline v1   # or QB30_GRADER_BASELINE=v1
```

Under v2 the summary line says "reproduction against an updated grader baseline (v2, re-frozen 2026-12-09)". It is not an
unchanged October reproduction, and the output never calls it one.

## What is and is not re-frozen

- **Re-frozen:** only the grader fingerprint the drafts are compared with.
- **Unchanged and checked:** the 30 frozen specs, `bench/specs.lock.json`, the hidden suites and the reference/incorrect trees
  (the task definitions, expected outcomes and negative controls). Their October hashes are in both records (`tasks`). The
  compare fails if any of them changes, and so does `test/unit/kan44-grader-baseline.test.js`.
- **Preserved:** the October 8 baseline. The frozen specs and lock are not edited. `v1.json` only describes them, and selecting
  v1 on the current grader still reports the mismatch: 30/30 `grader_sha256` and the two changed grader files. The failed run
  48238540281 and its record are not altered.
- **Not narrowed:** `GRADER_FILES` still lists the same four files. Under either baseline, a change to any one of them fails the
  compare in two ways: the working-tree per-file check, and the drafts' `grader_sha256`.

## The four-file diff (`99682a6..ff1159c`)

The full diff is stored at `bench/grader-baselines/v2-grader-files.diff`. Its sha256 and the before/after blob SHAs are in `v2.json`.

| File | Blob at freeze | Blob at re-freeze |
|---|---|---|
| `bench/grader.js` | `d89a0d69` | `d89a0d69` (unchanged) |
| `bench/schemas.js` | `2b65f67e` | `7efc623b` |
| `verify/tests.js` | `b7ee764b` | `86bb4940` |
| `sandbox/agent/qb-test-reporter.mjs` | `7370bbe7` | `7370bbe7` (unchanged) |

## Accepted changes

| Commit | File | What changed | Why grading is unaffected |
|---|---|---|---|
| `eb3fec6` (KAN-65) | `verify/tests.js` | `sameFailure()` now strips the `/verify` or `/scratch` run root from failure messages before comparing them. | This code runs only when there is a base-tree run. The grader runs with `baseTests: false` and the default `block` policy, so every failure is still a regression and still grades `fail`. |
| `65e0267` (KAN-44 10846) | `bench/schemas.js` | `TRIAL_STATUSES` gains `security_hold`. | It is used only by `TrialResult`. `TaskSpec`, `Grade`, `GRADE_OUTCOMES`, `SCORED_OUTCOMES` and the hash helpers are unchanged. |
| `c6d33a8` (KAN-44 10876) | `bench/schemas.js` | Adds `ANALYSIS_PLAN` and an optional `analysis_plan` on the `Experiment` manifest. | This is experiment-report metadata, and the grader never reads it. |
| `7d05ca3` (KAN-44 10885) | `bench/schemas.js` | Adds the optional `sample_plan` to the analysis plan. | This is claim-eligibility metadata, and the grader never reads it. |
| `ac0286f` (KAN-44 10894) | `bench/schemas.js` | Adds `TaskRepositoryCoverage` and the `CoverageSignoff` (`qb-coverage-signoff/1`) schema. | This is report coverage verification, and the grader never reads it. |

None of these changes is judged to alter grading semantics (`semantics_affecting: []` in `v2.json`). Run 48238540281 supports
this: re-qualification with the current grader reproduced all 30 reference and incorrect-implementation outcomes, and only
the fingerprint differed.

## Known limitation

The frozen specs still record `qualification.grader_sha256 = v1`, because they are the October baseline and are not edited.
`bench/grader.js` `grade()` compares that field with the running grader. As a result, grading a frozen dev-set spec with the
current grader returns `grader_error grader_changed` until the specs are re-qualified, and that needs a separate decision.
This re-freeze covers the reproduction compare only.
