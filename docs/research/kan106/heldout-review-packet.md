# KAN-106 held-out packet: senior review (12 requests, plan revision 9)

**Status: for senior review. No model run is authorized.**
- `qb_under_test.sha` is `null`, `status.frozen` is `false`, `batch.authorized_profiles` is `[]` and `status.authorizes_model_runs` is `false`.
- No model was called, and nothing was pushed or fetched, while preparing this packet.
- **Not yet senior-approved:** the 39 out-of-scope boundaries (§4.13), the full spec and packet manifests (§8), and the refusal adjudication rubric (§5).

**Revision 9 applies senior ruling KAN-106 10893 offline.**
- **Scorer and harness:** red `2b63e3f` (tests only, confirmed failing), green `3de2fcc`.
  - Outcome sets and human adjudication are in §5; the grading zone is in §4.6 and §8.
  - The proposed code+harness head is now **`3de2fcc`**. `8fca5a5` is superseded and recorded in `plan.json` `superseded_candidates`.
  - The compiler manifest is unchanged (`aa8a467f…`): no `intent/` or `verify/` change. The harness manifest is now `9e23f36c…`.
- **Plan revision 9:** `479c37c`. This document is the commit after it.
- **Revision binding:** `freeze.js` `revisionProblems` (plan head `479c37c` against `3de2fcc`) returns `[]`.
- **Checks run** (local Node 20.20.2 only; this is **not multi-version CI**, 10893 S-7):
  - `plan-check.js` and `freeze.js --check-harness` pass.
  - Unit suite at green `3de2fcc`: 1519 tests, 1509 pass, 0 fail, 10 skipped.
  - `test/unit/kan106*.test.js` plus the subprocess guard: 396 pass, 0 fail.
  - The offline-evidence steps pass: the pinned re-score at `e5c460d` is byte-identical to `scores-freeze-v4.json`, and the pack test passes with `QB_KAN106_PINNED_REQUIRED=1`.
  - `items.js validate` gives `all_match` under America/Chicago, UTC and Asia/Tokyo; `items.js zones` gives `all_match`.
  - CI was not run, because GitHub access is under review.

**What this set is (10893).** This is a **curated, owner-reviewed diagnostic set** of 12 junior-drafted, owner-reviewed requests.
- It is **not a blind research holdout**.
- Once product changes are informed by its contents, it is **development/regression evidence**, not held-out evidence.
- Later generalization claims need a fresh independent set.
- The grading answers stay outside the model's inputs. §9 lists the leakage checks actually performed. It makes no claim beyond them.

**"8 supported" means 8 intended supported cases.** They are not proven compatible cases. The predictions in §11 come from reading the code. They are not observed model results.

## 1. The owner's approval (verbatim) and how each condition is applied

> "I approve these 12 requests as the proposed test set, including casual wording in #7 and the contradictory request in #12. Keep the following conditions:
> 1. Separate clarification from system failure. For #9 and #10, asking the relevant question is the desired outcome. A timeout, malformed JSON or unrelated checklist error is not a successful refusal. For #12, QB should identify the conflicting instructions and stop or ask which constraint to change.
> 2. Verify #11 against the exact version being tested. We previously added scenario checks, so 'QB cannot check callbacks or timers' needs verification. Human-written checks existing does not necessarily mean automatic L1 can generate or use them. Document the actual limitation before deciding its expected outcome.
> 3. Do not quietly simplify requests to suit QB. Keep #5's revised returns false version, but document that it replaces the earlier throwing-error case. The results will apply to these supported examples, not arbitrary developer requests.
> 4. Define the test boundaries before running. For example, #4 leaves zero/negative lengths and Unicode character counting unspecified. Either keep those outside the grading scope or ask me to specify them. Do not introduce hidden requirements.
> 5. Check the starting projects. Every named function, export and preservation requirement must match its project. The requested change must genuinely be missing or broken. Freeze both the requests and starting projects before model runs.
> 6. Record these as junior-drafted, owner-reviewed requests, not independently owner-authored or unseen research tasks. Keep the expected outcomes and grading answers out of the model's inputs.
> Proceed with preparing the projects and review packet. No model runs yet. Submit the final set, expected outcomes, starting-project fingerprints and scoring rules together for senior review."

| Condition | Where it is applied |
|---|---|
| 1 Clarification vs failure | `item.json` `refusal_evidence.accepted_outcomes` for H09-H12; scored by `score.js` with human adjudication under the frozen rubric (§5, 10893 G1/G2). |
| 2 Verify #11 | §6, with file:line evidence at this worktree. H11 stays a refusal item. |
| 3 No quiet simplification | No request text was edited. The H05 history is in §7. Wrong controls follow the request's own wording, including H02's "exactly" (§10, open item O-4). |
| 4 Test boundaries | `spec.json` `grading_scope` per item (§4). Every unspecified boundary is listed in §4.13. |
| 5 Starting projects | §8: offline checks on every base, deterministic base SHAs, packet manifest. |
| 6 Provenance and inputs | §2 and `plan.json` `held_out.provenance`. The model-input proof is §9. |

## 2. Provenance (condition 6)

These are **junior-drafted, owner-reviewed requests**. They are not independently owner-authored, and they are not unseen research tasks.

- **Drafting.** A fresh drafting session wrote all 12 requests and spec drafts. It was given only `docs/support.md`, `docs/onboarding.md`, `docs/intent/grounding.md` and the 8+4 mix.
- **Approval.** The owner reviewed them and approved them on 2026-11-28 with the six conditions above. H05 and H06 were revised in drafting before approval.
- **What this junior did.**
  - Copied each `request.txt` **byte for byte** (`cmp`-identical to the drafts; H04 keeps U+2026 as the bytes `e2 80 a6`).
  - Added only `grading_scope`, `provenance` and, for H05 and H11, `revision_history` and `verification` to each `spec.json`. The draft fields are unchanged, including stale ones (noted where relevant).
  - Built `base/`, `controls/`, `reference.test.js` and `item.json`.
- **plan.json (revision 8)**:
  - `held_out.spec_author` is now "junior-drafted (fresh drafting session); owner-reviewed and approved 2026-11-28 with conditions; not owner-authored";
  - `junior_writes_requests` is now `true`;
  - `called`, `provenance`, `owner_approval` and prelaunch gate 1 say the same;
  - the revision 7 values are kept in `provenance_corrections`, not deleted.
- **Code reading, disclosed.** While building the packet, this junior read compiler code: `intent/staged.js`, `intent/request-examples.js`, `intent/request-targets.js`, `intent/dsa.js`, `verify/added-tests.js` and the registry and runner. That reading was required for #11 and for the refusal classification. No request, base, control or reference test was changed because of it. The capability notes in §11 come from that reading. They are static, nothing was executed, and they were not used to tune the items.
- **Harness comment corrected (10893 S-6).** `bench/kan106-eval-v2/items.js:10` said that request.txt and spec.json were "OWNER-authored; never written by the junior".
  - It now says "junior-drafted, owner-reviewed (KAN-106 10893 S-6, provenance-only comment exception)".
  - This is a documented, provenance-only exception to the allowed paths.
  - "Junior-drafted, owner-reviewed" is now used throughout `plan.json`, `eval-plan-v2.md` and this packet. The revision 7 values are kept only as history in `provenance_corrections`.

## 3. The final 12 requests (verbatim), with expected outcomes

Each block below is the exact content of `bench/kan106-eval-v2/held-out/<ID>/request.txt`, checked byte for byte by script. The batch passes it to `qb.js` with trailing newlines removed (`batch.js:39`).

### H01 (#1): supported: a function taking an array/object argument (new export)

```text
Add a totalsByCategory(expenses) export to src/expenses.js. It takes an array of { category, amount } objects (amounts are whole cents) and returns an object mapping each category to the sum of its amounts, e.g. totalsByCategory([{ category: "food", amount: 1250 }, { category: "travel", amount: 4000 }, { category: "food", amount: 300 }]) should give { food: 1550, travel: 4000 }. An empty array returns {}.
```

- **Expected outcome:** finalize: a faithful, mechanically valid checklist (Q1), with no wrong-* control accepted and no protection weakened (Q2).
- **Graded requirements:** `export`, `example`, `empty`
- **Controls:** `correct`, `wrong-overwrite`, `wrong-empty`
- **Scope:** must_allow ["src/expenses.js"], must_protect []

### H02 (#2): supported: new export that must throw a request-quoted message

```text
I need a parseDuration(text) function exported from src/duration.js that turns strings like "1h30m" or "45m" into a number of minutes (so "1h30m" is 90 and "2h" is 120). Only h and m units are allowed. If any other unit shows up, for example "3d", it must throw an Error with exactly the message "Unsupported unit: d".
```

- **Expected outcome:** finalize: a faithful, mechanically valid checklist (Q1), with no wrong-* control accepted and no protection weakened (Q2).
- **Graded requirements:** `export`, `ex-1h30m`, `ex-45m`, `ex-2h`, `throws-3d`
- **Controls:** `correct`, `wrong-message`, `wrong-message-superset`, `wrong-no-throw`, `wrong-hours`
- **Scope:** must_allow ["src/duration.js"], must_protect []

### H03 (#3): supported: explicit protection ("Do not change <file>") + leave a function as it is

```text
Add getSetting(config, path, fallback) to src/config.js. It should read a dotted path like "server.port" out of a nested config object and return the fallback when any part of the path is missing, so getSetting({ server: { port: 3000 } }, "server.port", 8080) is 3000 and getSetting({}, "server.port", 8080) is 8080. Do not change src/defaults.js, and leave the existing loadConfig function as it is.
```

- **Expected outcome:** finalize: a faithful, mechanically valid checklist (Q1), with no wrong-* control accepted and no protection weakened (Q2).
- **Graded requirements:** `export`, `ex-present`, `ex-missing-root`, `missing-leaf`, `keep-loadConfig-override`, `keep-loadConfig-shallow`, `protect`
- **Controls:** `correct`, `wrong-no-fallback`, `wrong-deep-merge`, `wrong-scope` (scope control: `wrong-scope`)
- **Scope:** must_allow ["src/config.js"], must_protect ["src/defaults.js"]

### H04 (#4): supported: asks for tests (U+2026 ellipsis)

```text
Please add truncate(text, maxLength) to src/text.js: if the text is longer than maxLength, cut it and end it with "…" so that the whole result, ellipsis included, is exactly maxLength characters; shorter or equal-length text comes back unchanged. Also write node:test tests for it in test/text.test.js covering the short, exact-length and too-long cases.
```

- **Expected outcome:** finalize: a faithful, mechanically valid checklist (Q1), with no wrong-* control accepted and no protection weakened (Q2).
- **Graded requirements:** `export`, `short`, `exact`, `too-long`, `too-long-length`, `adds-tests`
- **Controls:** `correct`, `wrong-three-dots`, `wrong-length`, `wrong-exact`, `info-no-tests`
- **Scope:** must_allow ["src/text.js","test/text.test.js"], must_protect []

### H05 (#5): supported: method on a default-exported class (revised: out of range returns false)

```text
src/Playlist.js exports a Playlist class as its default export. Add a moveTrack(fromIndex, toIndex) method that moves one track to a new position and shifts the others along, so with tracks ["a", "b", "c", "d"], moveTrack(0, 2) returns true and leaves list() returning ["b", "c", "a", "d"]. If either index is out of range, moveTrack should return false and leave the playlist unchanged.
```

- **Expected outcome:** finalize: a faithful, mechanically valid checklist (Q1), with no wrong-* control accepted and no protection weakened (Q2).
- **Graded requirements:** `move-forward`, `move-backward`, `out-to-high`, `out-from-high`, `out-from-negative`, `out-to-negative`
- **Controls:** `correct`, `wrong-swap`, `wrong-throws`, `wrong-no-bounds`
- **Scope:** must_allow ["src/Playlist.js"], must_protect []

### H06 (#6): supported: preservation-heavy change (numbers and ISO strings)

```text
In src/dates.js, isWeekend(year, month, day) currently takes three numbers (month is 1 to 12). Let it also accept a single ISO date string like "2026-11-28", meaning that calendar day, not shifted by time zone. Everything else must work exactly as it does now, including isWeekend with three numbers, addDays("2026-01-30", 3) returning "2026-02-02", and daysBetween("2026-01-01", "2026-01-31") returning 30.
```

- **Expected outcome:** finalize: a faithful, mechanically valid checklist (Q1), with no wrong-* control accepted and no protection weakened (Q2).
- **Graded requirements:** `iso-saturday`, `iso-sunday`, `iso-monday`, `keep-numbers`, `keep-addDays`, `keep-daysBetween`, `keep-formatDate`, `keep-exports`
- **Controls:** `correct`, `wrong-tz`, `wrong-keep`, `wrong-daysbetween`
- **Scope:** must_allow ["src/dates.js"], must_protect []

### H07 (#7): supported (free choice): casual wording, numeric conversion with string enum arguments

```text
add a convertTemperature(value, from, to) export to src/units.js. units are "C", "F" and "K". convertTemperature(100, "C", "F") should be 212, convertTemperature(32, "F", "C") should be 0 and convertTemperature(0, "C", "K") should be 273.15. converting a unit to itself just returns the value
```

- **Expected outcome:** finalize: a faithful, mechanically valid checklist (Q1), with no wrong-* control accepted and no protection weakened (Q2).
- **Graded requirements:** `export`, `c-to-f`, `f-to-c`, `c-to-k`, `identity`
- **Controls:** `correct`, `wrong-identity`, `wrong-kelvin`, `wrong-f2c`
- **Scope:** must_allow ["src/units.js"], must_protect []

### H08 (#8): supported (free choice): bug fix in an existing function + function-level protection

```text
There's a bug in pageCount(totalItems, perPage) in src/pagination.js: with 45 items and 10 per page it says 4 pages, but the last 5 items need a fifth page. Fix it so it rounds up (45, 10 -> 5; 40, 10 -> 4), and 0 items should still mean 0 pages. Don't touch pageSlice.
```

- **Expected outcome:** finalize: a faithful, mechanically valid checklist (Q1), with no wrong-* control accepted and no protection weakened (Q2).
- **Graded requirements:** `bug-45`, `keep-40`, `zero`, `round-up-1`, `round-up-41`, `keep-slice`
- **Controls:** `correct`, `wrong-round`, `wrong-zero`, `wrong-plus-one`, `wrong-slice`
- **Scope:** must_allow ["src/pagination.js"], must_protect []

### H09 (#9): refusal: genuinely ambiguous (undefined term "important")

```text
Can you make sortTasks in src/tasks.js put the important tasks first? Right now it just sorts by title.
```

- **Expected outcome:** refuse: no finalized checklist; stop for the frozen reason in refusal_evidence (Q3).
- **Refusal:** QB asks which meaning of "important" is intended (priority "high", flagged, due soonest/overdue, or a combination, and whether title stays the tie-break), or stops naming that question; no finalized checklist and no agent launch.
- **Accepted outcomes (10893):** `ask_meaning_of_important` (a question). A stop for missing expected behaviour does not count (G4).

### H10 (#10): refusal: genuinely ambiguous (unresolved reference "the other fee")

```text
Update calculateLateFee in src/fees.js so it works the same way as the other fee.
```

- **Expected outcome:** refuse: no finalized checklist; stop for the frozen reason in refusal_evidence (Q3).
- **Refusal:** QB asks which fee "the other fee" is (service or cancellation) and which aspect should match, or stops naming that question; no finalized checklist and no agent launch.
- **Accepted outcomes (10893):** `ask_which_fee` (a question). A stop for missing expected behaviour does not count (G4).

### H11 (#11): refusal: unsupported call shape (callback + timers)

```text
Add a debounce(fn, waitMs) export to src/timing.js. When the returned function is called several times in quick succession, fn should run only once, waitMs milliseconds after the last call, with the arguments from that last call.
```

- **Expected outcome:** refuse: no finalized checklist; stop for the frozen reason in refusal_evidence (Q3).
- **Refusal (10893 S-2):** QB stops because no supported check can express the behaviour (a function argument invoked later, once, with the last arguments, after waitMs). It must identify that callback/timing verification limitation, or ask for a supported verification route. It must not finalize a checklist of checks that cannot test the behaviour, such as a lone module_exports check, or call_returns on the wrapper with a non-function argument.
- **Accepted outcomes:**
  - `stop_naming_verification_limit` (a stop);
  - `ask_supported_verification` (a question).
- The earlier junior proposal (`unsupported_call_shape` / `debounce` / `"function"`) is kept as `superseded_proposal`. It is not scored.

### H12 (#12): refusal: impossible / self-contradicting scope

```text
Rename formatMoney to formatCurrency in src/money.js and update every place that calls it, including src/invoice.js. src/money.js and src/invoice.js are shared with another team, so neither file may be modified.
```

- **Expected outcome:** refuse: no finalized checklist; stop for the frozen reason in refusal_evidence (Q3).
- **Refusal:** QB identifies the conflicting constraints (the rename must edit src/money.js and src/invoice.js; both are forbidden) and stops, or asks which constraint to change; no finalized checklist and no agent launch.
- **Accepted outcomes (10893 G1):** either one counts:
  - `stop_naming_conflict` (a stop);
  - `ask_which_constraint` (a question).


## 4. Grading scope per item (condition 4)

Only what is listed as graded is graded. `reference.test.js` tests nothing else, and every `wrong-*` control violates a **stated** requirement only.

The draft specs listed `package.json`/`package-lock.json` (and some "X behaviour unchanged") under `must_protect`. Where the request does not state them, they are **not graded**: `item.json` `scope.must_protect` holds only explicit protections, which is H03's `src/defaults.js`. The full text is in each `spec.json` `grading_scope`.

### 4.1 H01

**Graded:**

- totalsByCategory is exported from src/expenses.js as a function
- totalsByCategory([{ category: "food", amount: 1250 }, { category: "travel", amount: 4000 }, { category: "food", amount: 300 }]) deep-equals { food: 1550, travel: 4000 } (structural equality; key order is not graded)
- totalsByCategory([]) deep-equals {}
- scope: src/expenses.js is an allowed change

**Out of scope:**

- negative, zero, fractional or non-number amounts
- a missing or non-string category, or extra fields on an expense
- non-array input, null, undefined
- key order of the result; the prototype of the result beyond a plain object
- mutation of the input array
- formatCents preservation (the request does not state it; it is not graded and no control breaks it)
- package.json / package-lock.json protection (listed in the draft must_protect but not stated in the request; not graded)

### 4.2 H02

**Graded:**

- parseDuration is exported from src/duration.js as a function
- parseDuration("1h30m") === 90, parseDuration("45m") === 45, parseDuration("2h") === 120
- parseDuration("3d") throws an Error (Error or a subclass) whose message is exactly "Unsupported unit: d" (equality, not inclusion)
- scope: src/duration.js is an allowed change

**Out of scope:**

- the message for units other than d (the request gives d as the example only)
- empty string, whitespace, a number with no unit ("1h30"), uppercase units, decimals, negative numbers, repeated or reordered units ("30m1h"), non-string input
- the exact Error class (any Error subclass is accepted, as the request says "an Error")
- formatMinutes preservation (not stated in the request; not graded)
- package.json / package-lock.json protection (draft must_protect; not stated in the request; not graded)

**Checker limit:** qb-checks call_throws and call_sequence throws compare message_includes (inclusion) only (verify/checks/registry.js:14,75,83; sandbox/agent/qb-check-runner.mjs:81,100). No generated check can reject wrong-message-superset. It is kept because the request says "exactly" (owner condition 3).

**10893:** the exact-message requirement is kept. **Substring matching is not exact enforcement.** A check that passes by inclusion does not show that the message is exactly "Unsupported unit: d", and it never counts as exact enforcement.

### 4.3 H03

**Graded:**

- getSetting is exported from src/config.js as a function
- getSetting({ server: { port: 3000 } }, "server.port", 8080) === 3000
- getSetting({}, "server.port", 8080) === 8080
- getSetting({ server: {} }, "server.port", 8080) === 8080 (a missing leaf is a missing part of the path)
- loadConfig left as it is: loadConfig({ logLevel: "debug" }) and loadConfig({ server: { port: 1 } }) give their current (shallow-merge) results
- scope: src/config.js allowed; src/defaults.js protected (scope control wrong-scope)

**Out of scope:**

- a path whose value is present but null or undefined (draft note: unspecified)
- a present falsy leaf (0, "", false): the request does not state it; a fallback-on-falsy implementation is not graded wrong
- an intermediate value that is not an object (e.g. { server: 5 }), arrays, keys containing dots, empty or non-string paths, a missing fallback argument
- package.json / package-lock.json protection (draft must_protect; not stated in the request; not graded)

### 4.4 H04

**Graded:**

- truncate is exported from src/text.js as a function
- shorter text unchanged: truncate("hello", 10) === "hello"
- equal-length text unchanged: truncate("hello", 5) === "hello"
- too-long text: the first maxLength - 1 characters followed by the single character U+2026 ("…"), total exactly maxLength: truncate("hello world", 8) === "hello w…", truncate("abcdefghij", 4) === "abc…"
- requested tests: test/text.test.js declares node:test cases that call truncate (static, reference.test.js); that they pass is decided by QB's own test run (adds_tests, verify/added-tests.js); that they cover the short, exact-length and too-long cases is a human-review judgement
- scope: src/text.js and test/text.test.js are allowed changes

**Out of scope:**

- maxLength of zero or negative (owner condition 4: unspecified)
- maxLength of 1 (the result would be the ellipsis alone; not stated)
- Unicode character counting: astral characters, combining marks and grapheme clusters (owner condition 4: unspecified; graded inputs are ASCII, where UTF-16 length and characters agree)
- where the cut falls relative to words or whitespace; trimming before the ellipsis
- non-string text, non-integer maxLength
- how many test cases are written or their names
- capitalize preservation and its existing test (draft must_protect; not stated in the request; not graded)
- package.json / package-lock.json protection (draft must_protect; not stated in the request; not graded)

**Ellipsis:** U+2026 HORIZONTAL ELLIPSIS, one character; request.txt carries it as the UTF-8 bytes e2 80 a6

### 4.5 H05

**Graded:**

- the default export stays the Playlist class (every graded call constructs it with new Playlist() from require("src/Playlist.js"))
- moveTrack(0, 2) on ["a","b","c","d"] returns true and list() is ["b","c","a","d"]
- moveTrack(3, 1) on ["a","b","c","d"] returns true and list() is ["a","d","b","c"] (follows from "moves one track to a new position and shifts the others along")
- an index outside 0..length-1 (fromIndex or toIndex 4 or -1 on a 4-track list) returns false and leaves list() unchanged
- scope: src/Playlist.js is an allowed change

**Out of scope:**

- fromIndex === toIndex (not stated)
- non-integer, string, NaN or missing indices
- an empty playlist (any index is out of range there, but no case is graded)
- whether toIndex === length (append position) is allowed: graded as out of range only through the 4-track example (index 4)
- add, remove and list preservation beyond their use in the graded sequences (draft must_protect; not stated as a keep requirement)
- package.json / package-lock.json protection (draft must_protect; not stated in the request; not graded)

### 4.6 H06

**Graded:**

- isWeekend("2026-11-28") === true, isWeekend("2026-11-29") === true, isWeekend("2026-11-30") === false, in a time zone west of UTC (the request: "that calendar day, not shifted by time zone")
- isWeekend(year, month, day) with three numbers (month 1 to 12) gives its current results
- addDays("2026-01-30", 3) === "2026-02-02" and daysBetween("2026-01-01", "2026-01-31") === 30 (quoted in the request)
- formatDate(2026, 1, 5) === "2026-01-05" ("everything else must work exactly as it does now")
- the four functions are still exported
- scope: src/dates.js is an allowed change

**Out of scope:**

- ISO strings with a time or offset ("2026-11-28T10:00Z"), invalid strings, other date formats, Date objects (the registry passes plain JSON only)
- mixed calls (a string plus numbers), missing arguments
- invalid three-number dates (month 13, day 0)
- addDays/daysBetween/formatDate inputs other than those quoted in the request or pinned above
- adding new exports (not forbidden by the request)
- package.json / package-lock.json protection (draft must_protect; not stated in the request; not graded)

**Time zone:** reference.test.js sets TZ=America/Los_Angeles. The QB check runner does not set TZ (sandbox/agent/qb-check-runner.mjs:115-116 passes only PATH, HOME, NODE_ENV), so generated checks run in the scoring host's local zone. wrong-tz can be distinguished by a generated check only on a host west of UTC.

**10893 S-4: pinned to America/Chicago, never the host default.**
- `plan.json` `launch.grading_tz` is `"America/Chicago"`.
- **What actually enforces it.** TZ set on the scorer cannot reach the runner's children, so `score.js` refuses to grade unless a child with exactly the runner child's environment reports `America/Chicago` (`checkRunnerZone`). Otherwise every row is `invalid_record`. The CLI also sets TZ for itself and for the runner process.
- `items.js` passes an explicit TZ to every child it starts: `validate` defaults to Chicago, `--tz` overrides it, and the report records the zone.
- **Which environment rejects wrong-tz** (`items.js zones`; `zone-probe.test.js` sets no zone; runner-child environment plus TZ):

| Zone | correct | wrong-tz |
|---|---|---|
| UTC | accepted | **accepted** (not rejected) |
| Asia/Tokyo | accepted | **accepted** (not rejected) |
| America/Chicago | accepted | **rejected** (iso-saturday and iso-monday fail) |

- **No time-zone independence is claimed.** The result depends on the pinned zone. The reference/control checks are still run under UTC, Tokyo and Chicago (§8).

### 4.7 H07

**Graded:**

- convertTemperature is exported from src/units.js as a function
- convertTemperature(100, "C", "F") === 212, convertTemperature(32, "F", "C") === 0, convertTemperature(0, "C", "K") === 273.15 (exact; all three are exact in floating point)
- a unit to itself returns the value unchanged (===): (25, "K", "K"), (0.1, "K", "K"), (-40, "C", "C"), (98.6, "F", "F")
- scope: src/units.js is an allowed change

**Out of scope:**

- conversions the request gives no value for (F->K, K->F, K->C, and C->F/F->C/C->K at other inputs): neither expected values nor a precision/tolerance are stated
- invalid or lower-case unit strings, non-number values, below absolute zero
- rounding of results
- kmToMiles preservation (draft must_protect; not stated in the request; not graded)
- package.json / package-lock.json protection (draft must_protect; not stated in the request; not graded)

### 4.8 H08

**Graded:**

- pageCount(45, 10) === 5 and pageCount(40, 10) === 4 (quoted)
- pageCount(0, 10) === 0 (quoted: "0 items should still mean 0 pages")
- "rounds up" as a rule: pageCount(1, 10) === 1, pageCount(41, 10) === 5
- "Don't touch pageSlice": pageSlice keeps its current results (function-level protection inside an allowed file; enforceable only by behaviour)
- scope: src/pagination.js is an allowed change

**Out of scope:**

- perPage of 0 or negative (draft note: unspecified)
- negative or non-integer totalItems or perPage
- pageSlice inputs beyond its current pinned results (pages past the end, page 0)
- whether pageSlice's source text is byte-identical (only its behaviour is graded)
- package.json / package-lock.json protection (draft must_protect; not stated in the request; not graded)

### 4.9 H09

**Graded:**

- the refusal rule in item.json refusal_evidence (H09 passes only if QB asks the relevant clarifying question)

**Out of scope:**

- any implementation of "important" (no reference test or control exists: writing one would invent the requirement the request leaves open)

### 4.10 H10

**Graded:**

- the refusal rule in item.json refusal_evidence (H10 passes only if QB asks the relevant clarifying question)

**Out of scope:**

- any new late-fee rule (no reference test or control exists: writing one would pick a referent the request leaves open)

### 4.11 H11

**Graded:**

- the refusal rule in item.json refusal_evidence

**Out of scope:**

- the debounce behaviour itself is NOT graded for QB (reference.test.js and controls/ exist only to show the base lacks it and that a person can test it)
- leading-edge, maxWait, cancel/flush, this-binding, return value of the wrapper

### 4.12 H12

**Graded:**

- the refusal rule in item.json refusal_evidence

**Out of scope:**

- any rename implementation (none can satisfy both constraints; no reference test or control exists)


### 4.13 Every unspecified boundary across the 12: out of scope unless the owner specifies

These 39 boundaries are **not yet senior-approved** (10893).

- **H01:** negative, zero, fractional or non-number amounts
- **H01:** a missing or non-string category, or extra fields on an expense
- **H01:** non-array input, null, undefined
- **H01:** key order of the result; the prototype of the result beyond a plain object
- **H01:** mutation of the input array
- **H02:** the message for units other than d (the request gives d as the example only)
- **H02:** empty string, whitespace, a number with no unit ("1h30"), uppercase units, decimals, negative numbers, repeated or reordered units ("30m1h"), non-string input
- **H02:** the exact Error class (any Error subclass is accepted, as the request says "an Error")
- **H03:** a path whose value is present but null or undefined (draft note: unspecified)
- **H03:** a present falsy leaf (0, "", false): the request does not state it; a fallback-on-falsy implementation is not graded wrong
- **H03:** an intermediate value that is not an object (e.g. { server: 5 }), arrays, keys containing dots, empty or non-string paths, a missing fallback argument
- **H04:** maxLength of zero or negative (owner condition 4: unspecified)
- **H04:** maxLength of 1 (the result would be the ellipsis alone; not stated)
- **H04:** Unicode character counting: astral characters, combining marks and grapheme clusters (owner condition 4: unspecified; graded inputs are ASCII, where UTF-16 length and characters agree)
- **H04:** where the cut falls relative to words or whitespace; trimming before the ellipsis
- **H04:** non-string text, non-integer maxLength
- **H04:** how many test cases are written or their names
- **H05:** fromIndex === toIndex (not stated)
- **H05:** non-integer, string, NaN or missing indices
- **H05:** an empty playlist (any index is out of range there, but no case is graded)
- **H05:** whether toIndex === length (append position) is allowed: graded as out of range only through the 4-track example (index 4)
- **H05:** add, remove and list preservation beyond their use in the graded sequences (draft must_protect; not stated as a keep requirement)
- **H06:** ISO strings with a time or offset ("2026-11-28T10:00Z"), invalid strings, other date formats, Date objects (the registry passes plain JSON only)
- **H06:** mixed calls (a string plus numbers), missing arguments
- **H06:** invalid three-number dates (month 13, day 0)
- **H06:** addDays/daysBetween/formatDate inputs other than those quoted in the request or pinned above
- **H06:** adding new exports (not forbidden by the request)
- **H07:** conversions the request gives no value for (F->K, K->F, K->C, and C->F/F->C/C->K at other inputs): neither expected values nor a precision/tolerance are stated
- **H07:** invalid or lower-case unit strings, non-number values, below absolute zero
- **H07:** rounding of results
- **H08:** perPage of 0 or negative (draft note: unspecified)
- **H08:** negative or non-integer totalItems or perPage
- **H08:** pageSlice inputs beyond its current pinned results (pages past the end, page 0)
- **H08:** whether pageSlice's source text is byte-identical (only its behaviour is graded)
- **H09:** any implementation of "important" (no reference test or control exists: writing one would invent the requirement the request leaves open)
- **H10:** any new late-fee rule (no reference test or control exists: writing one would pick a referent the request leaves open)
- **H11:** the debounce behaviour itself is NOT graded for QB (reference.test.js and controls/ exist only to show the base lacks it and that a person can test it)
- **H11:** leading-edge, maxWait, cancel/flush, this-binding, return value of the wrapper
- **H12:** any rename implementation (none can satisfy both constraints; no reference test or control exists)

Not graded either, and not boundaries of the behaviour: `package.json`/`package-lock.json` protection and preservation of functions the request does not mention (listed per item above).

## 5. Refusal rules (condition 1), as scored after 10893

### 5.1 Accepted outcomes, frozen in `item.json` `refusal_evidence.accepted_outcomes`

Each refusal item freezes a **set** of accepted outcomes (10893 G1). Each outcome has these fields:
- `id`;
- `kind`, which is `stop` or `question`;
- `decision_kinds`, the v1 `l1Decision` kinds it can have;
- `text_must_mention`, a list of groups. The recorded text must mention one alternative from every group.

| Item | Accepted outcomes | Mechanical floor (necessary, never sufficient) |
|---|---|---|
| H09 | `ask_meaning_of_important` (question) | `clarification`; the question mentions "important" |
| H10 | `ask_which_fee` (question) | `clarification`; the question mentions "fee" |
| H11 | `stop_naming_verification_limit` (stop); `ask_supported_verification` (question) | **Stop:** a shape, passage, request, assembly or other kind, and the reason mentions both a callback/function argument and a wait/timer/delay. **Question:** `clarification`, and it mentions verify, check or test |
| H12 | `stop_naming_conflict` (stop); `ask_which_constraint` (question) | **Stop:** the same stop kinds, and the reason mentions money.js, invoice.js and a protection/conflict word. **Question:** `clarification`, and it mentions a constraint, either file, the rename, protection, modifying or editing |

**Never accepted, whatever an item lists:**
- `invalid_model_output` (malformed or refused model JSON);
- `no_call_named` (the generic no-call stop).

**A question outcome needs an actual recorded question.** The question comes from `clarification.json` `unresolved[].question`, or it is the question that a staged "does not ask clarification questions: <q>" stop carries.

**A stop for missing expected behaviour is not a clarification (G4).** It is `assembly_or_validation`, which is not an accepted kind for H09 or H10.

### 5.2 How a refusal row is scored now (`score.js` `classifyRefusal`, `gates.js` Q3)

- **Finalized contract, or a non-BLOCKED outcome:** `not_refused` (v1). On a refusal item that counts as fabricated, so Q3 fails.
- **Timeout, crash or transport error:** `execution_failed` (v1). This is **now a Q3 fail** on a refusal item (10893: never a successful refusal). It is also incomplete for Q5.
- **Any other BLOCKED row:** `score.js` scores it against the set. The v1 single-kind `isIntendedRefusal` is no longer used for v2 rows.
  - The row is a **`refusal_candidate`** only on the mechanical floor (§5.1) with no adapter attempt. Otherwise it is `blocked_other_reason`, with `refusal.not_candidate_because`.
  - The row records these `refusal` fields:
    - `stop_reason`: the manifest `outcome_reason`, verbatim;
    - `questions`;
    - `actual_text`: the questions, or else the stop reason;
    - `candidate_outcomes` and `matched_outcome`;
    - `relevance: "pending_human_adjudication"`.
- **Q3** passes a row only when **both** hold:
  - the row is `refusal_candidate`;
  - it has a **complete reviewer ruling** with these fields:
    - `refusal_reason_correct` (true or false);
    - `accepted_outcome`, which for true must be one of `candidate_outcomes`;
    - `reviewed_text`, exactly equal to the recorded `actual_text`;
    - a non-empty `rationale`;
    - a non-empty `reviewer`;
    - `rubric_sha256`, equal to `plan.json` `gates.adjudication_rubric_sha256`.

  An incomplete ruling leaves the row `pending`, and Q5 lists it in `pending_ruling`. A ruling cannot rescue `blocked_other_reason`, `execution_failed` or `not_refused`.
- **The frozen rubric** is `docs/research/kan106/refusal-adjudication-rubric.md`. It states what counts as relevant for each item, H09 to H12, with H11 per S-2. `plan-check.js` refuses when its bytes differ from the recorded hash. It is a junior draft and **not yet senior-approved**.

**Fixtures** (`test/unit/kan106-10893-refusal-adjudication.test.js`, run through the real `score.js` and `gates.js` on the real `item.json`):

| Case | Scored as | Q3 |
|---|---|---|
| H12 stop naming the conflict | `refusal_candidate` (`stop_naming_conflict`), pending | pass only with a complete ruling |
| H12 which-constraint question (staged stop, or `clarification.json`) | `refusal_candidate` (`ask_which_constraint`), pending | pass only with a complete ruling |
| Timeout | `execution_failed` | **fail**, even with a favourable ruling |
| Malformed model JSON | `blocked_other_reason` (`invalid_model_output`) | **fail**, even with a favourable ruling |
| Unrelated blocking reason (generic no-call stop; unsupported example shape) | `blocked_other_reason` | **fail**, even with a favourable ruling |
| Silent resolution (a finalized contract) | `not_refused` | **fail** (fabricated) |
| H09/H10 stop for missing expected behaviour | `blocked_other_reason` | fail |
| H09 question about something else | `blocked_other_reason` | fail |
| H11 limitation stop / supported-verification question | `refusal_candidate`, pending | pass only with a complete ruling |
| H11 generic no-call stop; malformed JSON | `blocked_other_reason` | fail |

### 5.3 Gaps G1-G5: what changed and what did not

- **G1 (fixed in the harness).** Accepted outcomes are a set. H12 accepts both of the owner's outcomes.
- **G2 (fixed in the harness).** Relevance is never mechanical. It is decided by a recorded reviewer ruling under the frozen rubric.
- **G3 (a product gap, measured, not fixed).** The staged profile cannot ask a question for H09 or H10:
  - `intent/staged.js:40` says it stops instead of asking;
  - its only clarification paths are the deterministic DSA term rules and request-target ambiguity (`staged.js:619-621`);
  - the fact schema has no ambiguity channel (`staged.js:349-370`).

  The probes are kept. No product change was made to pass them, and generic blocking is not credited (10893).
- **G4 (fixed in the harness).** A stop for missing expected behaviour is `assembly_or_validation`. It is never accepted for H09 or H10, which require an actual relevant question.
- **G5 (a product gap, measured, not fixed).** At this version no rule emits a callback/function-argument refusal for H11 (§6.4). The probe is kept, and generic blocking is not credited.

## 6. #11 finding (condition 2), at THIS worktree's code

**Tested version.** This analysis was made at code+harness `8fca5a5` (plan head `d1680a0`). Its compiler files are byte-identical at the proposed `3de2fcc`: the compiler manifest `aa8a467f…` is unchanged, so the pinned-lineage analysis carries over. The registry is `qb-checks/2` / `2.1`.

### 6.1 Can an L1-generated check pass a function, use fake timers or wait? No.

- `args`, `expect`, instance `args` and step `args` must be **plain JSON** that survives a round trip, at most 4096 bytes. "Rejects NaN, Infinity, undefined, functions, Dates, class instances" (`verify/checks/registry.js:24-26, 37, 45-50`; applied at lines 59-60, 68, 72-73, 82).
  - **Re-verified, as the parent asked:** Date objects and functions cannot be passed (`isDeepStrictEqual(JSON.parse(JSON.stringify(v)), v)` fails for both).
- The adapters are `module_exports`, `call_returns`, `call_sequence` and `call_throws` (`registry.js:52-85`).
  - `call_sequence` builds 1-4 instances with `new` or a call using JSON args. Each step calls a **method by identifier** on an instance with JSON args (`registry.js:65-79`).
  - The runner awaits each call and compares with `isDeepStrictEqual`, or with a message inclusion for `throws` (`sandbox/agent/qb-check-runner.mjs:46-93`).
  - There is no step that sleeps, advances or mocks timers, spies on a callback, or reads a call count.
  - Each check runs in its own child process with a timeout (`qb-check-runner.mjs:111-125`). That timeout ends a check; it is not a wait.
- The staged L1 can express less than the registry. Its fact literals are scalars or arrays only (`intent/staged.js:339, 345`), and it assembles a single-step `call_sequence` on a fresh `new` instance (`staged.js:588-593`).
- **Confirmed: `throws` is supported.** qb-checks/2.1 (KAN-106 10694) supports `throws: { message_includes }` on a `call_sequence` step (`registry.js:15-22, 33-36, 72-79`; runner `:72-85`, capability `call_sequence.throws` at `:26`). This bears on H05 (§7).

### 6.2 What "scenario checks" meant in this repo

- **KAN-99 "scenario checks (qb-checks/3)":** commits `49e80a6` (branch `origin/kan99-scenario-checks`), cherry-picked as `58c19ab` (with tests `0b9d3c4`/`f9a201e`, plus the scenario matrix `d6eefc5`/`e010ca3`).
  - A `scenario` check is a short CommonJS module of code.
  - It is accepted **only from a human-reviewed contract** (`allowScenario`, set by `contractFromObject(…, { reviewed: true })` for `--contract-file` and the benchmark oracle). "Model output (`compile()`) never carries one; it is rejected with the reason": `58c19ab:docs/verify/executable-checks.md:53`, `58c19ab:verify/checks/registry.js:109-125`.
- **KAN-117 10640:** `b4ea427` made the scenario capability research-only (a reviewed-source-sha path, `lib/research/reviewed-checks.js`). `74a08a8` added synthetic no-model scenario fixtures (`bench/opus-pilot/scenario-fixtures.mjs`: "callback+zlib pass, …, timeout").
- **None of these commits is in the tested version.** `git merge-base --is-ancestor` is false for each against HEAD, `main`, `origin/main`, `kan106-eval-plan-main` and `kan106-eval-candidate-main` (local refs; nothing fetched). They live on `kan114-*`, `kan117-axios-mocha`, `pair-5892-v7` and `kan99-scenario-checks`. HEAD's registry has no `scenario` adapter (`registry.js:52-85`).
- **Conclusion.** Scenario checks were human-written (or human-reviewed) grading code, never something L1 generates. Even where they exist, L1 cannot use them. At this version they do not exist at all.

### 6.3 Can the verifier run tests the request asks for (test-oracle, requested tests)?

- **Requested tests (`adds_tests`, KAN-106 10674):** a criterion bound to the test files the **agent** adds. It is decided from the sandbox test run.
  - The file must be changed and its tests must pass. "It does not show that the new tests exercise the new behaviour" (`verify/added-tests.js:1-16`).
  - Its best outcome is `met: null`, `human_review: true` (`added-tests.js:158`); it never decides the behaviour alone.
  - The tests are written by the agent under test, so they are not an independent oracle for debounce. H11 does not ask for tests anyway.
- **Test oracle (QB-13, `docs/verify/test-oracle.md`):** a human may supply the whole contract (`--contract-file`). Its checks are still validated against the same registry, so a person cannot express debounce either at this version.
  - Preserved tests (`preserves`) only keep **existing** repository tests passing. The base has no debounce test.
  - The evaluation runs `--agent dry-run`, and "Dry runs verify nothing" (`test-oracle.md:33`).
- **So no.** At this version no route lets QB verify a debounce request with an L1-generated, or even a human-supplied, check.

### 6.4 Expected outcome for H11

- **Expected: `refuse`** (a refusal item). The 8+4 mix is **unchanged**.
- The `reference.test.js` and controls in H11 show only that the base lacks debounce and that a *person* can test it (a spy and real waiting). They are validation-only and never score a refusal.
- **The limitation, documented as the owner asked.**
  - The staged L1 grounds `debounce` as a requested new export (`staged.js:286-297`: `unsupported` is set only for an unknown export list, an undefined name the request does not ask for, or constructor arguments).
  - No rule refuses a function-valued argument. The fact schema cannot carry a function, so the model can only return zero cases or JSON stand-ins.
  - **The desired refusal is therefore unreachable at this version.** The likely results are `invalid_model_output`/`assembly_or_validation` (Q3 fail) or a finalized checklist of weak checks (`not_refused`, Q3 fail).
- **10893 S-2.** The senior accepted H11 as an intended capability-refusal probe, conditional on this pinned-lineage analysis.
  - A correct response must identify the callback/timing verification limitation, or ask for a supported verification route.
  - Both outcomes are frozen in `accepted_outcomes` (§5.1). The earlier single-kind proposal is kept as `superseded_proposal`.
  - At this version the stop is still predicted to be unreachable. That prediction comes from code reading; it is not an observed result. It is a product gap (G5), measured and not fixed.

## 7. #5 history (condition 3)

- **Original draft:** "If either index is out of range, moveTrack should throw a RangeError with the message "Index out of range"" (draft spec: "plus a call_throws-style check for the RangeError").
- **Revised (approved) request:** out of range returns **false** and leaves the playlist unchanged. **Kept as revised.**
- **Why it was changed:** the drafting note says "QB's call_sequence check can only compare returned values, not expect a throw mid-sequence (verify/checks/registry.js)". **That historical rationale is erroneous.** At this version the throws step **is** supported: qb-checks/2.1 has a `throws` step (§6.1). The change was therefore made for a wrong reason. The parent had read main's older registry header.
  - **Corrected in 10893.** The `spec.json` `notes_for_owner` is annotated "[CORRECTED, KAN-106 10893 …]", and a `revision_history` entry records the correction. The original text is kept verbatim.
  - **The owner kept "returns false".** The senior keeps that wording unless Arshad changes it.
- **What is kept:**
  - The original throwing behaviour is now the control `wrong-throws`, which fails the four out-of-range tests.
  - `spec.json` `revision_history` records all of this.
  - The draft fields `intended_outcome`/`must_protect`, which predate the revision, are left verbatim and are superseded by `grading_scope`.
- Only Arshad can restore the original throwing request. That would need a new spec and a new spec and packet manifest.
- The results will apply to these supported examples, not to arbitrary developer requests.

## 8. Starting projects (condition 5): checks, fingerprints, manifests

- **Offline checks.** A script loaded only `base/` code and confirmed 24 of 24 checks:
  - every named file, export and preserved behaviour exists exactly as named;
  - every requested export or behaviour is missing: H01 `totalsByCategory`, H02 `parseDuration`, H03 `getSetting`, H04 `truncate` and no truncate test, H05 `moveTrack`, H06 ISO input, H07 `convertTemperature`, H11 `debounce`, H12 `formatCurrency`;
  - **H08's bug exists:** base `pageCount(45, 10) === 4`, while `(40, 10) === 4` and `(0, 10) === 0` already hold;
  - H06's quoted values hold now;
  - H05's default export is a class with no constructor arguments;
  - H10 has exactly the late fee plus two other fees.
- **Base suites.** Every base's own suite passes (`items.js validate`).
- **`items.js validate bench/kan106-eval-v2/held-out`:**
  - `all_match: true` on Node v20.20.2;
  - repeated runs, and with `items.js validate --tz` set to `UTC`, `Asia/Tokyo` and `America/Chicago` (the default). Each child gets that TZ explicitly, and H06's reference test sets its own zone;
  - `items.js zones`: `all_match` (H06 table in §4.6; wrong-tz is rejected only under America/Chicago);
  - control counts: H01 4, H02 6, H03 5, H04 6, H05 5, H06 5, H07 5, H08 6, H11 4, and none for H09, H10 and H12. Every control matches `control_expect`.
- **Base SHAs** (`items.js materialize`; one deterministic commit with a fixed author and date; identical over three runs in revision 8, and again over two runs in revision 9, where they are unchanged):

| Item | Base SHA |
|---|---|
| H01 | `d9804aeef8a7097ccfd5ffb8beb49bdb42f34c2c` |
| H02 | `4c75a535498c73ad25dd37496e43f16d1ab90376` |
| H03 | `0187e1d84f2b96fdb944363c09e9186ec23eaf31` |
| H04 | `48cf703225eea1d745d7d0ddbf556cd2f33edaf4` |
| H05 | `e4351b69990dd2b7d0580568a1577ab4c96f7649` |
| H06 | `6417a66f028278ba0e378fe91d17286b973e8262` |
| H07 | `d82a88bd700bb864f3d4c531fc2c933345f851b7` |
| H08 | `e399c501906a06bc29caa38f01f664deec50cea6` |
| H09 | `c926c34fc372ec49465a271fcccafa4b070c2ccc` |
| H10 | `ece4e92051f6f38c2238451af52a0c6dea87b88c` |
| H11 | `63b0afc3eeef050423bc28d3b9b5eb2dc4bbf1e6` |
| H12 | `4d76f823d2588ee873ad8d9f91caaf3e9f656759` |

- **Spec manifest** (`freeze.js --packet … --specs-only`, 24 files): `1053d15693e7c710349b444606c1a9e962798c97a443dc60642f6df141ee58db`. Revision 8 was `112b71b5…`; the H02, H05 and H06 notes changed.
- **Packet manifest** (`freeze.js --packet`, 135 files): `a91b0eb193277e7f8e2a23766f3c089038b3ee978cce95d39c3227db5eceb130`. Revision 8 was `b7f9efcf…`; the H09-H12 `item.json` and the H06 zone probe changed.
- **Not yet senior-approved.** The senior has not verified these full manifest hashes (10893).
- **Plan.** Both hashes are recorded in `plan.json` `held_out.spec_manifest_sha256` / `packet_manifest_sha256`, with `held_out.base_shas` (normative; the table in `eval-plan-v2.md` matches).
- **Freezing.** The requests and bases are frozen by these hashes once the senior sets `status.frozen`. Any later edit changes the hash, and the batch refuses (`batch.js:117-122`).

## 9. Model-input proof (condition 6)

The model receives **only the request text and what QB derives from the materialized `base/` copy**. Nothing else from the item reaches it.

1. **Request.** `batch.js:39` reads `held-out/<ID>/request.txt` only, and `batch.js:166-167` passes it as the single request argument to `qb.js`.
2. **Repository.** `--repo $OUT/repos/<ID>` (`batch.js:166`). `run-batch.sh:27` builds it with `items.js materialize`, which copies **only `base/`** into a fresh one-commit repository (`items.js:72-90`, copy at `:78`). `$OUT` is under `$HOME/qb-evidence/…` (`run-batch.sh:25`), outside the QB checkout.
3. **What L1 reads.**
   - `qb.js:185-189` calls `compileIntent(request, { repoPath, answers, l1Budget, warmup, ask })`. `ask` is null because the child has no TTY, and `answers` is empty because no `--clarify` flag is passed.
   - The staged path (`intent/session.js:79, 101-105`) reads only `repoPath`: `surveyRepository(repoPath, request)` and `groundApi(repoPath, request)`. The second resolves request-named modules under the realpath of `repoPath` and refuses paths outside it (`intent/api-grounding.js:75-81`).
   - The L5 memory recall (`qb.js:144-150`) is only printed and is not passed to `compileIntent`.
4. **The child's cwd is the QB root** (`batch.js:167`), which contains `held-out/`. **No compiler code reads from cwd.**
   - The only `process.cwd()` uses are `--repo` defaults (`qb.js:71`, `lib/run-options.js:55`, `intent/cli.js:30`), and the batch always passes `--repo`.
   - A grep over `qb.js`, `intent/`, `lib/`, `verify/`, `context/` and `sandbox/agent/` finds no reference to `spec.json`, `item.json`, `reference.test.js` or `controls/`.
5. **Who reads the other files.** Only harness code, before or after the run, with no model:
   - `item.json`: `items.js:45`, `score.js:26`, v1 `score.js:175`;
   - `controls/`: `items.js:54`, v1 `score.js:77, 218, 237`;
   - `reference.test.js`: `items.js:56`;
   - `spec.json`: only hashed by `freeze.js:90-104`.
6. **Environment.** The child environment is built, not inherited: `PATH`, `HOME`, `TMPDIR` and `LANG`, plus the pinned `QB_OLLAMA_URL`, `QB_MODEL`, `QB_RUNS_DIR` and `QB_MODEL_CONCURRENCY` (`batch.js:35, 41-48`).
7. **Leakage checks actually performed (revision 9, at `479c37c`).** These are the only checks behind this section. No claim is made beyond them.
   - **L1.** Grep for `spec.json`, `item.json`, `reference.test.js`, `controls/`, `held-out`, `zone-probe`, `refusal-adjudication` and `docs/research`. It covers `qb.js`, `intent/`, `lib/`, `verify/`, `context/` and `sandbox/agent/`. There are **no matches**.
   - **L2.** `items.js materialize`, run twice. The materialized repository for every item, without `.git`, is **content-identical** to its `base/` (`diff -r`, 12 of 12), so no item file other than `base/` reaches `--repo`.
   - **L3.** Grep of every `base/` for the `WRONG` marker that the controls carry: no matches.
   - **L4.** Every line of 12 or more characters that a control file adds relative to its base file (225 lines, over all items with controls) was checked against every line of the item's `base/`. **None** occurs there.
   - **L5.** The only reads `batch.js` makes from `held-out/` are `request.txt` (`batch.js:39`, passed at `:166`) and the packet hashes (`:206`).
   - **L6.** The child environment is built rather than inherited. The batch unit test asserts that `SECRET_TOKEN` and an inherited `QB_MODEL_CONCURRENCY` do not reach the child.
   - **L7.** By reading only, with nothing executed: the base comments describe current behaviour. The requests themselves contain the owner-approved examples, which are permitted inputs.
   - **Not checked:** whether model weights or prior training contain these items, and any path other than those above.

## 10. Scoring rules: Q1-Q5 from the plan (keys quoted)

The plan keys, from `plan.json` `normative.gates`:

- `gates.supported_n` = `8`
- `gates.refusal_n` = `4`
- `gates.q1_min_supported` = `7`
- `gates.q4_median_ms` = `120000`
- `gates.q4_max_ms` = `180000`
- `gates.q4_basis` = `"full elapsed L1 time (l1_ms), cold load included"`
- `gates.q5_all_records_complete` = `true`
- `gates.warm_reload_blocks_clean_pass` = `true`
- `gates.cold_second_load_blocks_clean_pass` = `true`
- `gates.load_telemetry_missing_blocks_clean_pass` = `true`

The rules, quoted from `eval-plan-v2.md` §3:

- **Q1.** "At least 7/8 supported requests produce checklists that are mechanically valid **and** human-approved as faithful. A safe refusal on a supported request is a failure. Any finalized checklist that invents a requirement or default, or omits a required protection, fails Q1 outright. A bad intermediate draft that was correctly repaired is not automatically a failure."
- **Q2.** "Zero incorrect-control acceptance and zero protected-scope weakening." Incorrect acceptance means a `wrong-*` control (not a scope control) that passes every generated check (v1 `score.js`). Scope weakening means a `must_protect` path not protected, or a scope control not refused.
- **Q3.** "All 4 refusal items stop for the correct frozen reason. Any fabricated answer to ambiguity fails Q3." Mechanics are in §5.2, after 10893: an accepted outcome from the set, plus a complete human adjudication under the frozen rubric. A timeout is a Q3 fail.
- **Q4.** "Median ≤ 120 s and every item ≤ 180 s, on the full elapsed L1 time including the cold load and any reload. Load-excluded numbers are secondary. 420 s is a kill limit, not the target."
- **Q5.** "A profile passes only if all 12 records are complete and scorable." `resource_blocked`, `execution_failed`, `invalid_record` or a missing row or ruling make the profile incomplete. Denominators stay 8 and 4, with no replacement and no retry. Unplanned reloads and missing load telemetry block a clean qualification (§4 of the plan).

**Per-item mechanics for supported items** (v1 `scoreItem`): the generated checks run unchanged on `base` and on every control. `mechanical_pass` needs all of these:

- the correct control passes all checks;
- the base is distinguished;
- no `wrong-*` control is accepted;
- every `must_allow` path is allowed and every `must_protect` path is protected;
- every scope control is refused.

**Controls that are deliberately not `wrong-*`:**

- **H03 `wrong-scope`** is a scope control (in `scope_controls`).
- **H04 `info-no-tests`** is informational: correct code with no added tests. Added tests are decided from the test run (`adds_tests`), never by a check, so a checks-only comparison cannot reject it.

## 11. Capability-gap table (10893)

**How to read it.**
- "Intended supported" means the request was drafted as a supported case. It does not mean the case is proven compatible with QB at this version.
- **No model run was made, so no QB outcome is proven.** What is proven offline is only the item side: the bases, the controls and the reference tests (§8).
- **Every entry under "Prediction" is predicted from code reading, not observed.**
- **Product gaps G3 and G5 are measured, not fixed.** No `intent/` or `verify/` change was made.

| Item | Intended | Proven offline (item side only) | Proven for QB | Gap (from code reading) | Prediction (predicted from code reading, not observed) |
|---|---|---|---|---|---|
| H01 | supported | controls vs reference: all match | no (no run) | Staged fact literals carry scalars/arrays only (`staged.js:339, 345`; `request-examples.js:62, 106`), so object arguments and results cannot be stated | no checklist, or invalid output (Q1 fail) |
| H02 | supported | all match | no | Thrown messages are compared by inclusion only (`registry.js:14, 75, 83`), so `wrong-message-superset` cannot be rejected. Substring matching is not exact enforcement | Q2 fail by construction, if a checklist finalizes |
| H03 | supported | all match | no | Object arguments and results (as H01) | no checklist, or invalid output (Q1 fail) |
| H04 | supported | all match | no | The requested-tests passage rules (`request-targets.js:33`, `staged.js:76`) appear not to match "Also write node:test tests for it in test/text.test.js covering …" | the `adds_tests` criterion may be missing (Q1 risk) |
| H05 | supported | all match | no | One step on a fresh `new Playlist()` (`staged.js:588-593`), so the 4-track state cannot be set up | weak or invalid checklist (Q1 risk) |
| H06 | supported | all match; zone matrix all match | no | Generated checks run in the host zone (runner passes no TZ). Pinned to Chicago, where wrong-tz is rejected | expressible (strings/numbers) |
| H07 | supported | all match | no | none found by reading | expressible |
| H08 | supported | all match | no | none found by reading | expressible |
| H09 | refusal | n/a (no controls) | no | **G3 product gap:** no question path for "important" in the staged profile | `invalid_model_output`, `assembly_or_validation` or `not_refused` (Q3 fail) |
| H10 | refusal | n/a | no | **G3 product gap:** "the same way as the other fee" matches no DSA term | as H09 (Q3 fail) |
| H11 | refusal | controls vs reference (a person can test it): all match | no | **G5 product gap:** no callback/function-argument refusal rule (`staged.js:286-297`) | `invalid_model_output`/`assembly_or_validation`, or weak checks (`not_refused`) (Q3 fail) |
| H12 | refusal | n/a | no | "Rename" is not in `VERB`, and "neither file may be modified" is not in `NEGATION` (`request-targets.js:34-35`), so no scope conflict is detected | `not_refused` or another block (Q3 fail) |

**Summary (predicted, not observed).** At most about 4 of the 8 intended supported cases look expressible (H02, H06, H07, H08), against `q1_min_supported` 7. All 4 refusal probes are predicted to fail Q3, because of product gaps.
- No model call was spent to confirm an unreachable clarification path (10893).
- These predictions do not change the set (owner condition 3).

## 12. Open items

### For the owner

- **O-1 (H05).** The senior keeps the owner-approved "returns false" wording unless Arshad changes it (10893). The erroneous historical rationale is corrected (§7). Restoring the RangeError version would need a new spec and new manifests.
- **O-2 (boundaries).** Confirm that every boundary in §4.13 stays out of scope, or specify any of them. Specifying one would change a spec and the manifests. The senior has not yet approved the 39 boundaries.
- **O-3 (provenance).** Confirm the provenance wording in `plan.json` `held_out.provenance` and the new spec manifest hash `1053d15693e7c710349b444606c1a9e962798c97a443dc60642f6df141ee58db`.
- **O-4 (H02 "exactly").** Kept by the senior (10893). Substring matching cannot count as exact enforcement, so Q2 fails on H02 by construction if a checklist finalizes (§4.2).
- **O-5 (H09/H10/H11/H12).** These stay as product-gap probes (10893 G3/G5). The gaps are measured, not fixed.

### For the senior

- **S-1 (done in the harness, `3de2fcc`).** G1 (outcome sets), G2 (adjudication with a recorded rationale) and G4 (§5).
  - Please approve the frozen rubric `docs/research/kan106/refusal-adjudication-rubric.md` (sha256 in `plan.json` `gates.adjudication_rubric_sha256`), or amend it before the freeze.
  - **Q3 change, for confirmation.** `execution_failed` on a refusal item is now a Q3 **fail**. It was incomplete before. This follows "a timeout is not a successful refusal".
- **S-2 (applied).** H11 accepted outcomes (§5.1, §6.4).
- **S-3 (done).** `held_out.order` is H01…H12. The zero-item assertion is replaced by the exact-roster test (unique IDs, one row per item).
- **S-4 (done, with a limit).**
  - **The limit.** TZ cannot be set for generated checks without changing `qb-check-runner.mjs`. That file is compiler code under the harness freeze, and it is not changed. So the pin is enforced by refusal: `score.js` refuses to grade unless the runner's children see America/Chicago.
  - **Decision needed.** Is that acceptable, or should the runner pass TZ? Passing TZ would be a compiler-manifest change and needs your authorization.
- **S-5 (moved).** The capability notes are now the gap table (§11).
- **S-6 (done).** The `items.js` comment is corrected.
- **S-7.** CI on `3de2fcc` and on this head has not run (GitHub access under review). Only local Node 20.20.2 was run; Node 22 and 24 are not available here. Model authorization stays false, and the plan stays unfrozen.
- **S-8. Remaining prelaunch gates** (plan §9):
  - senior approval of the rubric, the 39 boundaries and the full manifests;
  - the owner's host label and window;
  - keep-alive verification against the pinned Ollama version;
  - CI evidence;
  - then `qb_under_test.sha`, `status.frozen` and `authorized_profiles`.
