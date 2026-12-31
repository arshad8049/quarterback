# KAN-143 Python set: bounded cost proposal

**Status: proposal, needs separate approval (senior KAN-143 11577 item 4). No live call is authorized by this file.**

| Item | Proposed value |
|---|---|
| Model / billing | `claude-sonnet-5-5`, standard (non-batch): USD 2 / 10 per million input / output tokens (pricing.js) |
| Attempts | 8: py-defect ×2, py-omission ×2, py-defect-fixed ×2, py-omission-fixed ×2 (one provider call each, no retry) |
| Expected spend | USD 0.12 (0.1232): 8 × USD 0.0154 at the D5 measured mean of 3855 in / 769 out |
| Worst-case reserve per attempt | USD 0.095 (0.094608): the harness's own reserve (one token per prompt character plus full max output) |
| Batch cap | USD 0.50 total, no top-up. Expected plus one worst-case reserve is USD 0.22. |
| Stop rule | first-failure: any guard, drift, unknown usage, timeout, refusal, malformed output or provider error stops the batch |
| Window | one owner-confirmed 60-minute UTC window, set at approval |
| Workspace | the existing `kan143-eval` workspace and its USD 1 limit (USD 0.09 was spent by D5 in December 2026; the monthly limit resets 1 Jan 2027 UTC) |
| Ledger | a new single-use ledger identity for this set; the D5 ledger is never reused, reset or moved |

**Not built yet (needs approval first).** The live path (run.mjs, live-provider.mjs, the D5 guard and ledger) is pinned
to the D5 plan. A Python batch would need a reviewed, test-first change that adds this set as a separate plan with its
own window, ledger identity and cap. No such change is made here.

Prompt sizes (characters, system + schema + user): py-defect 7030, py-omission 6890, py-defect-fixed 7205, py-omission-fixed 7304.
