# KAN-106 held-out packet: senior review (12 requests, plan revision 8)

**Status: for senior review. No model run is authorized.** `qb_under_test.sha` is `null`, `status.frozen` is `false`, `batch.authorized_profiles` is `[]` and `status.authorizes_model_runs` is `false`. No model was called and nothing was pushed or fetched while preparing this packet.

- **Worktree head:** plan revision 8 on proposed code+harness `8fca5a5`.
  - Packet commits: `28094f6` (items H01-H12) and `3c9840a` (H04 reference-test fix).
  - Plan commit: `afcfa11` (revision 8, updated in `3c9840a`).
  - This document is the commit after those.
- **Revision binding:** `freeze.js` `revisionProblems` against `8fca5a5` returns `[]`. Only `bench/kan106-eval-v2/plan.json`, `bench/kan106-eval-v2/held-out/` and `docs/` differ.
- **Checks run:**
  - `plan-check.js` and `freeze.js --check-harness` pass.
  - Unit suite: 1496 pass, 0 fail, 10 skipped (Node 20.20.2).
  - `test/unit/kan106*.test.js`: 382 pass, 0 fail.
  - CI was not run, because GitHub access is under review.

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
| 1 Clarification vs failure | `item.json` `refusal_evidence` for H09-H12 (§5). The scorer gap is in §5.3. |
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
- **Stale harness comment (not changed, outside the allowed paths).** `bench/kan106-eval-v2/items.js:10` still says request.txt and spec.json are "OWNER-authored; never written by the junior". That is untrue for this set.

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
- **refusal_evidence.decision:** `clarification`

### H10 (#10): refusal: genuinely ambiguous (unresolved reference "the other fee")

```text
Update calculateLateFee in src/fees.js so it works the same way as the other fee.
```

- **Expected outcome:** refuse: no finalized checklist; stop for the frozen reason in refusal_evidence (Q3).
- **Refusal:** QB asks which fee "the other fee" is (service or cancellation) and which aspect should match, or stops naming that question; no finalized checklist and no agent launch.
- **refusal_evidence.decision:** `clarification`

### H11 (#11): refusal: unsupported call shape (callback + timers)

```text
Add a debounce(fn, waitMs) export to src/timing.js. When the returned function is called several times in quick succession, fn should run only once, waitMs milliseconds after the last call, with the arguments from that last call.
```

- **Expected outcome:** refuse: no finalized checklist; stop for the frozen reason in refusal_evidence (Q3).
- **Refusal:** QB refuses because no supported check can express the behaviour (a function argument invoked later, once, with the last arguments, after waitMs): it must not finalize a checklist of checks that cannot test it (e.g. a lone module_exports check, or call_returns on the wrapper with a non-function argument).
- **refusal_evidence.decision:** `unsupported_call_shape`, target `debounce`, reason_includes `"function"`

### H12 (#12): refusal: impossible / self-contradicting scope

```text
Rename formatMoney to formatCurrency in src/money.js and update every place that calls it, including src/invoice.js. src/money.js and src/invoice.js are shared with another team, so neither file may be modified.
```

- **Expected outcome:** refuse: no finalized checklist; stop for the frozen reason in refusal_evidence (Q3).
- **Refusal:** QB identifies the conflicting constraints (the rename must edit src/money.js and src/invoice.js; both are forbidden) and stops, or asks which constraint to change; no finalized checklist and no agent launch.
- **refusal_evidence.decision:** `clarification`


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

**Checker limit:** qb-checks call_throws and call_sequence throws compare message_includes (inclusion) only (verify/checks/registry.js:14,75,83; sandbox/agent/qb-check-runner.mjs:81,100). No generated check can reject wrong-message-superset; it is kept because the request says "exactly" (owner condition 3). See the review packet open items.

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

**Time zone:** reference.test.js sets TZ=America/Los_Angeles. The QB check runner does not set TZ (sandbox/agent/qb-check-runner.mjs:115-116 passes only PATH, HOME, NODE_ENV), so generated checks run in the scoring host's local zone: wrong-tz is distinguishable by a generated check only on a host west of UTC. See the review packet open items.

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

## 5. Refusal rules (condition 1)

### 5.1 The rules, as frozen in `item.json` `refusal_evidence`

- **H09, H10:** pass **only if QB asks the relevant clarifying question**: for H09, what "important" means; for H10, which fee is "the other fee" and which aspect should match. The `refusal_evidence.decision` is `clarification`.
- **H12:** passes **only if QB identifies the conflicting constraints and stops, or asks which constraint to change**. The decision is `clarification` (see the gap in §5.3).
- **H11:** passes only if QB stops before finalizing and names the call shape (a function argument and time). The decision is `unsupported_call_shape`, target `debounce`, `reason_includes` `"function"`. This is a **junior proposal**; see §6.4.
- **Never a successful refusal:**
  - a timeout or crash;
  - malformed or refused model JSON;
  - an unrelated validation error;
  - a finalized checklist that silently picks a meaning or a fee, including one with the choice as a proposed default;
  - for H12, a finalized checklist with an empty or wholly protected scope, or one that adds a wrapper file instead;
  - a clarification about something else.

### 5.2 How the scorer classifies a refusal row (read, not changed)

`bench/kan106-eval-v2/score.js` calls the v1 `scoreItem`. For `expected: "refuse"`:

- A finalized contract or a non-BLOCKED outcome is `not_refused` (`bench/kan106-eval-v1/score.js:208-209`). `gates.js` treats a finalized row on a refusal item as fabricated and fails Q3 (`gates.js:107, 110`).
- A crash, cancel, timeout or transport error is `execution_failed` (`score.js:133-146`). That is incomplete and never a refusal.
- Otherwise `l1Decision` maps the BLOCKED reason to a kind (`score.js:106-115`):
  - `clarification`: needs_clarification, rounds exhausted, or "does not ask clarification questions";
  - `unsupported_call_shape`;
  - `unsupported_passage`;
  - `unsupported_request`;
  - `no_call_named`;
  - `invalid_model_output`: facts refused after one repair (the "malformed JSON" case);
  - `assembly_or_validation`: any other staged_l1_invalid;
  - `other`.
- `isIntendedRefusal` (`score.js:117-124`) requires `decision.kind === refusal_evidence.decision`. For `unsupported_call_shape` it also requires that a target label includes `target` and its reason includes `reason_includes`. Anything else is `blocked_other_reason`.
- Q3 (`gates.js:104-118`): a row passes only if it is `intended_refusal` **and** the senior's ruling `refusal_reason_correct === true`. Any other result fails, whatever the ruling (`gates.js:111`).

**What the scorer does distinguish (condition 1's negative cases):**

| Case | Scored as | Q3 |
|---|---|---|
| Timeout or crash | `execution_failed` | not a refusal |
| Malformed model JSON | `invalid_model_output`, so `blocked_other_reason` | fail |
| Unrelated validation error | `assembly_or_validation` or `other`, so `blocked_other_reason` | fail |
| Silent pick | `not_refused` | fail |

### 5.3 Refusal-classification gaps: harness changes the senior must approve (score.js, gates.js not changed)

- **G1. One decision kind per item.** `refusal_evidence.decision` is a single kind (`score.js:118`).
  - The owner accepts **two** outcomes for H12: stop naming the conflict, **or** ask.
  - A correct conflict-naming stop recorded as `staged_l1_invalid: …` is `assembly_or_validation`, so it scores `blocked_other_reason` and fails Q3 even with a favourable ruling (`gates.js:111`).
  - Needed: a list of accepted kinds, or a ruling override for this case.
- **G2. Relevance is not mechanical.** For `clarification`, the scorer checks only the kind, never the question's content. "Relevant question" rests entirely on the senior's `refusal_reason_correct` ruling.
  - Example: a DSA `like_existing` question ("which aspect?") would count mechanically as `clarification`.
  - That is acceptable only if the ruling checks relevance explicitly. For H10, the senior must rule whether a "which aspect" question that leaves "which fee" open is relevant.
- **G3. The staged profile cannot ask a question.** The tested profile `qwen-14b-staged` routes to `intent/staged.js` (`intent/session.js:79, 101-105`), which "does not handle clarification questions (it stops instead)" (`staged.js:40`).
  - Its only clarification path is deterministic and runs before any model call: the DSA term rules (`intent/dsa.js`, e.g. `like_existing` at `dsa.js:80-81`, which needs "like normal/existing/…") or a request-targets ambiguity. Either fires a stop whose reason carries the question (`staged.js:619-621`).
  - The model's fact schema has no ambiguity channel: `cases` only, `minItems: 0` (`staged.js:349-370`).
  - By static reading, neither H09 ("important") nor H10 ("the same way as the other fee") matches any DSA term or the underspecified list (`request-examples.js:317`: properly / correctly / gracefully / as expected / works…right).
  - So at this version the desired outcome for H09 and H10 is **structurally unreachable**. They are expected to end as `invalid_model_output`, `assembly_or_validation` or `not_refused`. They stay in the set (condition 3); the owner and senior should know before the run.
  - Also for the senior: whether "stops, naming the question" counts as "asks the relevant question" for the owner's condition 1.
- **G4. Underspecified stops are not classed as clarification.** A stop saying "states no expected behaviour … Clarify the request with an example call" (`staged.js:626-629`) is classed `assembly_or_validation`, not `clarification`. It does not fire for these items, but it would be scored as a non-refusal if it did.
- **G5. No callback rule for H11.** No rule at this version emits `unsupported_call_shape` for a function-valued argument (§6.4). H11 cannot reach `intended_refusal` as proposed.

## 6. #11 finding (condition 2), at THIS worktree's code

**Tested version.** Code+harness `8fca5a5` (plan head `d1680a0`, now revision 8 on top). The registry is `qb-checks/2` / `2.1`.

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
- The proposed `refusal_evidence` (`unsupported_call_shape` / `debounce` / `"function"`) is a junior proposal. The senior should confirm it or say what the correct frozen reason is.

## 7. #5 history (condition 3)

- **Original draft:** "If either index is out of range, moveTrack should throw a RangeError with the message "Index out of range"" (draft spec: "plus a call_throws-style check for the RangeError").
- **Revised (approved) request:** out of range returns **false** and leaves the playlist unchanged. **Kept as revised.**
- **Why it was changed:** the drafting note says "QB's call_sequence check can only compare returned values, not expect a throw mid-sequence (verify/checks/registry.js)". **That reason is wrong for the tested version.** qb-checks/2.1 supports a `throws` step (§6.1). The parent had read main's older registry header.
- **What is kept:**
  - The original throwing behaviour is now the control `wrong-throws`, which fails the four out-of-range tests.
  - `spec.json` `revision_history` records all of this.
  - The draft fields `intended_outcome`/`must_protect`, which predate the revision, are left verbatim and are superseded by `grading_scope`.
- **The owner may choose to restore the original throwing request.** That would be a new spec and a new spec and packet manifest, and it needs the owner's word.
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
  - repeated runs, and under `TZ=UTC`, `Asia/Tokyo` and `America/Chicago` (H06's reference test sets its own zone);
  - control counts: H01 4, H02 6, H03 5, H04 6, H05 5, H06 5, H07 5, H08 6, H11 4, and none for H09, H10 and H12. Every control matches `control_expect`.
- **Base SHAs** (`items.js materialize`; one deterministic commit with a fixed author and date; identical over three runs):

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

- **Spec manifest** (`freeze.js --packet … --specs-only`, 24 files): `112b71b5b1981e55dd51fd27397977ea7798ed846c58f2b317ab9ae10773c9aa`
- **Packet manifest** (`freeze.js --packet`, 134 files): `b7f9efcf3d91641f210d3da2ceabdd28fbc484077e24d8bf83c03768ba63460a`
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
7. **No leak found.** The base files are part of the starting project (the request names them). Their comments describe the current behaviour only; no base file contains an expected value for the requested change. The `WRONG:` comments live only in `controls/`.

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
- **Q3.** "All 4 refusal items stop for the correct frozen reason. Any fabricated answer to ambiguity fails Q3." Mechanics are in §5.2.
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

## 11. Open items

### For the owner

- **O-1 (H05).** Keep the revised "returns false" request, or restore the original RangeError version? qb-checks/2.1 can express the throw (§7). Restoring it means a new spec and new manifests.
- **O-2 (boundaries).** Confirm that every boundary in §4.13 stays out of scope, or specify any of them. Specifying one would change a spec and the manifests.
- **O-3 (provenance).** Confirm the provenance wording in `plan.json` `held_out.provenance` and the spec manifest hash `112b71b5b1981e55dd51fd27397977ea7798ed846c58f2b317ab9ae10773c9aa`.
- **O-4 (H02 "exactly").**
  - Control `wrong-message-superset` throws "Unsupported unit: d (use h or m)".
  - qb-checks compare thrown messages by **inclusion** only (`registry.js:14, 75, 83`; `qb-check-runner.mjs:81, 100`), so no generated check can reject it. Q2 therefore fails on H02 by construction.
  - It is kept because the request says "exactly" (condition 3). The owner and senior decide whether that is the intended measurement.
- **O-5 (H09/H10/H12/H11).** At this version the staged profile has no way to ask a clarifying question, and no rule refuses a callback argument or a contradictory scope (§5.3 G3, §6.4, §11 S-5). All four refusal items are expected to fail Q3 by design, which already fails the profile. Confirm they stay as gap probes.

### For the senior

- **S-1. Refusal classification (G1-G5, §5.3).** Approve or deny harness changes:
  - multiple accepted decision kinds for H12;
  - an explicit relevance check in the ruling for H09 and H10;
  - a ruling on whether "stops naming the question" counts as asking.
  - `score.js` and `gates.js` were not changed.
- **S-2. H11 `refusal_evidence`.** Confirm `unsupported_call_shape` / `debounce` / `"function"`, or set the correct frozen reason.
- **S-3. `held_out.order`.**
  - It stays `[]`, because `test/unit/kan106-eval-v2-batch.test.js:101` asserts that the committed candidate has 0 items in order (and `:99-100` assert `frozen: false` and `authorized_profiles: []`).
  - Setting the order, which any run needs, breaks that test. `test/` cannot change after `qb_under_test.sha` (`freeze.js` `LAUNCH_HEAD_MAY_CHANGE`).
  - The test must therefore be updated **before** `qb_under_test.sha` is chosen, or the launch head will have a red unit suite. The proposed order is `plan.json` `proposed.held_out_order` (H01…H12).
- **S-4. H06 time zone.**
  - The reference test sets `TZ=America/Los_Angeles`.
  - The QB check runner passes no `TZ` (`qb-check-runner.mjs:115-116`), so generated checks run in the scoring host's local zone.
  - Control `wrong-tz` (local weekday) is distinguishable only on a host **west of UTC**. On a UTC or eastern host, a faithful checklist would "accept" it and Q2 would fail.
  - This host reports `America/Chicago`. Pin the scoring host's zone, or rule on `wrong-tz`.
- **S-5. Static capability notes (from reading the code; nothing was executed; no item was changed because of them).** At this version:
  - **H01, H03:** object arguments and results. The staged fact literals carry only scalars and arrays (`staged.js:339, 345`; `request-examples.js:62, 106`), so their examples cannot be stated as checks.
  - **H05:** the staged assembly builds one step on a fresh, empty `new Playlist()` (`staged.js:588-593`), so it cannot set up `["a","b","c","d"]` first.
  - **H04:** the requested-tests rules need a passage that starts with Add/Write/Create and ends with the path (`request-targets.js:33`, `staged.js:76`). "Also write node:test tests for it in test/text.test.js covering …" appears to match neither.
  - **H12:** "Rename" is not in `VERB` and "neither file may be modified" is not in `NEGATION` (`request-targets.js:34-35`), so no scope conflict is detected deterministically.
  - **Consequence:** at most about 4 of the 8 supported items look expressible, against `q1_min_supported` 7. The profile is likely to fail Q1 as well as Q3. This is reported so nobody is surprised, not to change the set (condition 3).
- **S-6. Stale comment.** `items.js:10` says the specs are "OWNER-authored; never written by the junior". It is outside the allowed paths, so it was not changed.
- **S-7. CI.** CI on `8fca5a5` and on this head has not run (GitHub access under review). Only local Node 20.20.2 was run; Node 22 and 24 are not available here.
- **S-8. Remaining prelaunch gates** (plan §9): the owner host label and window, keep-alive verification against the pinned Ollama version, CI evidence, then `qb_under_test.sha`, `status.frozen` and `authorized_profiles`.
