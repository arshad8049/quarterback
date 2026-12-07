# KAN-106 held-out packet: senior review (12 requests, plan revision 13)

**Status: for senior review. No model run is authorized.**
- `qb_under_test.sha` is `null`, `status.frozen` is `false`, `batch.authorized_profiles` is `[]` and `status.authorizes_model_runs` is `false`.
- No model was called, and nothing was pushed or fetched, while preparing this packet.
- **Not yet senior-approved:** the revised boundary split (§4.13), the full spec and packet manifests (§8), and the revised refusal adjudication rubric (§5).

**Revision 13: owner decision KAN-106 10930 and senior checklist KAN-106 10932.** Not a freeze; no model call; nothing pushed.
- **Owner decisions (10930), verbatim:** "H02: reject all unsupported duration units, not only d. H03: preserve explicitly present null; fallback only for missing paths. H05: a valid same-index move returns true with no change. H08: preserve existing pageSlice behavior, including page zero." These are **owner decisions**, not reviewer recommendations. They close O-2 and O-6 (§12) and are added to the approval record (§1). No request text was changed.
- **Effect on the packet, item by item:**
  - **H02: no byte changed.** Already sampled: `H02/reference.test.js:13` `throws-other-unit` (`parseDuration("5s")` throws an Error whose message is exactly "Unsupported unit: s"); control `wrong-only-d` fails it. The requirement stays labelled **inferred** (the exact text is stated for d only).
  - **H05: no byte changed.** Already sampled: `H05/reference.test.js:17-19` `same-index` ((0,0), (1,1), (3,3) return `true`, order unchanged); control `wrong-same-index` fails it. Correct control: `moveTrack` bounds-checks, then splices out and back in, returning `true`.
  - **H08: no byte changed.** Already sampled: `H08/reference.test.js:30` in `keep-slice-more` (`pageSlice(five, 0, 2)` deep-equals `[]`, the current page-zero result of `items.slice(-2, 0)`); control `wrong-slice-clamp` fails it.
  - **H03: changed, and only for the decision.** A present `null` was declared truly unspecified (`out_of_scope`; O-6). A decided input is no longer unspecified, so under the 10907 rule it is sampled:
    - `reference.test.js`: new case `present-null` (`getSetting({ server: { port: null } }, "server.port", 8080) === null`; `getSetting({ a: null }, "a", 5) === null`);
    - new control `controls/wrong-null-fallback/src/config.js` (`v ?? fallback`): it keeps 0, `false` and `""`, so `falsy-leaves` passes and only `present-null` catches it;
    - `spec.json` `grading_scope`: one graded line; one sampled requirement, source **inferred**, with a note that it is the owner's 10930 decision and not stated in the request; `out_of_scope` narrowed to "a path whose value is present but undefined" (still unspecified: the decision names null only); `boundary_revision_10930` (verbatim decision, what was withdrawn, why); `provenance_detail` notes the 10930 revision;
    - `item.json`: requirement `present-null`, its `control_expect` for every control (base fail, correct pass, wrong-no-fallback pass, wrong-deep-merge pass, wrong-scope pass, wrong-falsy-fallback fail, wrong-null-fallback fail on `present-null` only), and the build note.
    - `request.txt` (sha256 `4a456d3f…`, as pinned by the 10907 test) and `base/` (base SHA `0187e1d8…`) are byte-identical. The spec draft fields, `notes_for_owner` included, are unchanged. **No test changed.**
  - File hashes: `H03/spec.json` `cb57dce1…` → `21588cbc66d826834f790dbd7e50a888d2d9c37fdc9d6da32285cd0adfe092d7`; `H03/item.json` `69e052d5…` → `dc0b76a0da8651c7055c8dfaa43efabf73998cc98922bc374200a1db5dc1e09f`; `H03/reference.test.js` `d3423887…` → `7de647d83fea4fa015e9daf5e6fa540bf40d68ad550e2843e1fe6cf3b1aafcd3`; new `H03/controls/wrong-null-fallback/src/config.js` `dda563c9ac7946a0e80be26de181cdd19ac72bf8e82e3845ce9ee50ea67d7632`.
- **Manifests (`freeze.js --packet`), old → new:**
  - spec manifest (24 files; only `H03/spec.json` differs): `65f1dd0fd73a021929f473bb98200d3f4548d92b80ee2346ba8090897f127de4` → `dc579940a10b595ec4032d01677d3d6f562e30ce8a3a49b72000100b3ce3ecc5`;
  - packet manifest (142 → 143 files; the four H03 files above): `53fee86bc9cdbd4c3f66c52624fa4f41a3f85f84b25b54c2670868449f0207ed` → `5454552d3df551fde1d28e3e6e343f517761a95d252711800e19a0a3b34c8c0d`;
  - unchanged: base SHAs (§8), `HARNESS-FREEZE.json`, the compiler manifest (`aa8a467f…`), the harness manifest (`5970707f…`) and the rubric (`895d5050…`).
  - `items.js validate` gives `all_match` (Node 20.20.2, America/Chicago), and the zone matrix holds.
- **CI (10932), exact.** Revision 12 said CI on `6c465be` was pending. It has since run on this packet's previous head `f0ceea038a2a47ccc290bed70ffc9b9e5accc513` (it descends from `6c465be` and differs only in `plan.json` and `docs/`, so its code, harness and tests are `6c465be`'s):
  - ci run **46959162536: success**: unit 20 1547 tests, 1534 pass, 0 fail, 13 skipped; unit 22 and unit 24 1635 tests, 1632 pass, 0 fail, 3 skipped; integration 82/82; T-LIFE 1/1; `kan106-offline-evidence` 5/5;
  - qb30-reproduce run **46959162596: success**.
  - The historical failure is kept: red run 46213167523 on `d90f840` (unit 20/22/24 failed; fixed by `457554e`, tests only). The "pending" and "not run" lines in the revision 11 and 12 notes below are kept as they were written.
  - This revision 13 head has **not** run on CI.
- **Host facts (10932), gathered offline** (`sysctl`, `sw_vers`, the Ollama app bundle; no network, no Ollama contact, no hostname or username):
  - Mac15,6; Apple M3 Pro (11 logical CPUs); 18 GiB (19327352832 B, exactly the P-Mac minimum); macOS 27.2.1 (build 26B131);
  - Ollama **0.40.16**, read from `/Applications/Ollama.app/Contents/Info.plist` `CFBundleShortVersionString` with `defaults read` (`/usr/local/bin/ollama` links into that bundle; binary sha256 `5c3cf935be8d896433a5caefefc8857bc2bb9e32c77c35e7c3d38b7c5919822f`). `ollama -v` was **not** run, because it contacts the server. The v1 `FREEZE.json` recorded the same 0.40.16 on 2026-11-19. The running server version is read only at launch (`/api/version` in the host snapshot) and must match.
  - Recorded in `plan.json` `host_facts` (not normative). `profiles.P-Mac` `host_label`, `owner_approval` and the window stay `null`.
  - **Owner-pending:** the host label and the agreed quiet run window. The junior did not choose either.
  - **To verify against v0.40.16 (not main), before launch:** (1) `envconfig.KeepAlive` default (5 min) and `OLLAMA_KEEP_ALIVE` parsing; (2) `server/sched.go`: the expiry timer is stopped while a request uses the runner and reset when the last request finishes; only a request `keep_alive` (QB sends none) replaces the session duration; (3) `/api/chat` and `/api/generate` final responses carry `load_duration` on every call (recorded as `load_ms`); (4) `/api/ps` reports `expires_at` for the warm rule. No offline copy of that version's source or changelog is in the repo, so all four are **to verify**: by reading the v0.40.16 tag source, and in the owner's window only, with an authorized instrumented call. Nothing was run here.
- **Heads.** Plan revision 13 is `94959ae11a7dfbb8219a3041e5e187cc1547fae0` (`plan.json`, `eval-plan-v2.md`, `held-out/H03`). Proposed code+harness stays **`6c465be52c7d91da698771d30467b492fe4388ab`**. Plan revision 12 (`deb7bae`) and this packet at `f0ceea0` are superseded. `revisionProblems` (`94959ae` against `6c465be`) returns `[]`: the only changes after `6c465be` are `plan.json`, `held-out/` and `docs/`. **It is not frozen**; `authorized_profiles` stays `[]`.
- **Kept intact:** stated/inferred requirements vs unspecified behaviour; the H07 reference-tolerance vs exact-comparison disclosure (§4); "diagnostic, not a blinded benchmark"; the provenance phrase "junior-drafted, owner-reviewed diagnostic requests".
- **Local checks** (Node 20.20.2; local only): `plan-check.js` and `freeze.js --check-harness` pass; full `npm test` 1547 tests, 1537 pass, 0 fail, 10 skipped under TZ=UTC and under the local America/Chicago zone. A first Chicago run under heavy machine load (load average about 23) had 2 timing failures in untouched files (`qb25-store` recall latency 2211 ms; `qb28-arms` agent_ms); both files passed alone (44/44), and the Chicago rerun was green.

**Revision 12: senior ruling KAN-106 10921 (the remaining source finding).**
- **Finding.** `score.js` set `surfaced_to_user: true` for a `clarification.json` handoff question from the artifact alone, so a handoff file the user never saw could earn clarification credit.
- **Fix:** red `20ffa4f` (tests and fixtures only), green `6c465be`.
  - `score.js` `questionEvidence` is now the one evidence standard for both sources (`clarification_handoff` and `staged_internal`): the complete question must be in the item log (what `qb.js` showed the user) **and** execution must have stopped (BLOCKED, no adapter attempt). The file existing is not evidence. An uncredited question goes to `uncredited_questions`, and the not-a-candidate reason names the source.
  - A credited question is only routed to human review (`pending_human_adjudication` or `pending_human_semantic_review`). It is never accepted automatically.
- **Regression fixtures** (`test/unit/kan106-10921-handoff-evidence.test.js`; through the real `score.js` and `gates.js` on the real `item.json`, zone probe injected):
  - (1) artifact only, not displayed (empty log, no log file, the BLOCKED lines without the question, the question cut short): `blocked_other_reason`; Q3 fails even with a favourable ruling;
  - (2) displayed in full, execution stopped: `refusal_candidate`; H09 is `pending_human_semantic_review`, H12 (keyword) `pending_human_adjudication`; Q3 is `pending` until a complete ruling, which can pass or fail it;
  - (3) displayed, but execution went on (an adapter attempt; or a finalized checklist): no credit; Q3 fails.
  - A matrix test checks that the handoff and the staged form get identical `surfaced_to_user`, `execution_stopped` and `credited` for the same log and stop state.
  - The fixture's handoff display (`test/helpers/kan106-handoff-display.js`) mirrors `qb.js` `showQuestion`; a test checks those templates are still in `qb.js`. The existing 10893/10907 handoff fixtures now log that display too.
- **Red on the old `score.js`:** the new file had 6 tests, 3 failing: (1), the same-standard matrix, and the rubric text. (2) and (3) already held on the old code: a displayed and stopped handoff was already only routed, and an adapter attempt or a finalized checklist was already never credited. Full suite at red: 1547 tests, 1534 pass, 3 fail, 10 skipped.
- **Hashes.**
  - Rubric (`gates.adjudication_rubric_sha256`): `4f93a003…` → `895d505031347cd3648a07dbfc22c179445b06fb1e45109c1afcab5eaedb7254`. Rule 4 now holds every question source to the same standard.
  - `score.js`: `23b4064f…` → `53e5caf780d9dc3223df30b4f156d561327773de3b2c271617e46065d232d90d`.
  - Harness manifest: `ded6d837…` → `5970707fd7c7f3220e8d31f80f796b09ef5eebc62a0dd576adb8138dc6e18022`. `HARNESS-FREEZE.json` was written twice, with identical bytes.
  - Unchanged: the compiler manifest (`aa8a467f…`), the spec manifest (`65f1dd0f…`) and the packet manifest (`53fee86b…`).
- **Heads.** The proposed code+harness head is now **`6c465be52c7d91da698771d30467b492fe4388ab`**. `457554e`, plan revision 11 (`d014d8d`) and this packet at `3286e0c` are superseded. Plan revision 12 is `deb7bae`, and `revisionProblems` (`deb7bae` against `6c465be`) returns `[]`. **It is not frozen.**
- **Kept intact:** generic stop templates alone are not evidence; keywords only route; a timeout or crash is an execution failure for Q3 and incomplete for Q5; an unlaunched row is not a model failure; the TZ preflight (`preflight_tz`) and the post-run America/Chicago check; the H07 reference-tolerance vs exact-comparison disclosure (§4); the provenance phrase "junior-drafted, owner-reviewed diagnostic requests".
- **Local full suite at `6c465be`** (Node 20.20.2, 1547 tests: 1537 pass, 0 fail, 10 skipped) under the local America/Chicago zone and under TZ=UTC. `plan-check.js` and `freeze.js --check-harness` pass. CI on `6c465be` is pending.

**Revision 11: CI fix (run 46213167523).** CI failed on `d90f840`: unit 20/22/24 were red, while `kan106-offline-evidence` passed.
- **Cause.** Five `score.js` tests used the real check-runner zone probe. That probe reads the host system zone: UTC on the runners, America/Chicago on this Mac.
- **Reproduction.** Simulating a UTC host for that probe alone reproduced the same 4 failures locally.
- **Fix (tests only):** `457554e`.
  - Those calls inject the probe.
  - A guard test requires every v2 `scoreProfile`/`runBatch` test call to inject it.
  - The real check is shown not weakened. It ignores the parent TZ. Under a simulated UTC host, the default `score.js` path grades nothing and the default `batch.js` path refuses `preflight_tz` before any model contact.
- **Freezes unchanged.** No harness or product file changed: `HARNESS-FREEZE.json`, both manifests and the held-out packet hashes are unchanged.
- **Heads.** The proposed code+harness head is now **`457554e`**. `b291853` is superseded. Plan revision 11 is `d014d8d`, and `revisionProblems` (`d014d8d` against `457554e`) returns `[]`.
- **Local full suite** (Node 20.20.2, 1541 tests: 1531 pass, 0 fail, 10 skipped) under each of:
  - TZ=UTC;
  - TZ=America/Chicago;
  - TZ=Asia/Tokyo;
  - a simulated UTC host.

  CI on `457554e` is pending.

**Revision 10 applied senior ruling KAN-106 10907 and the owner's decisions offline.**
- **Scorer and harness:** red `f82711f` (tests only, confirmed failing: 18 of 95 in the touched kan106 files), green `b291853`.
  - **TZ preflight.** `batch.js` checks the zone a generated-check child reports **before any model contact** (§4.6). The child gets exactly the `qb-check-runner.mjs` env: `PATH`, `HOME`, `NODE_ENV`. The batch refuses unless the zone is America/Chicago, with reason `preflight_tz`. That refusal is not a model failure.
  - **Post-run zone failure.** The scoring check stays. When it fails, nothing is graded: the rows are `environment_error`, the profile is `invalid_environment` and the verdict is incomplete. No task is marked wrong.
  - **Q3 causes, keyword routing, surfaced questions and the mandatory `fabricated_answer`:** §5.
  - **Boundary split:** §4 and §4.13.
  - **The owner-approved provenance phrase:** §2.
  - The proposed code+harness head is now **`b291853`**. `3de2fcc` is superseded and recorded in `plan.json` `superseded_candidates`. **It is not frozen.**
  - The compiler manifest is unchanged (`aa8a467f…`): no `intent/` or `verify/` change. The harness manifest is now `ded6d837…`. `HARNESS-FREEZE.json` was written twice, with identical bytes.
- **Plan revision 10:** `50ebd36`. This document is the commit after it.
- **Revision binding:** `freeze.js` `revisionProblems` (plan head `50ebd36` against `b291853`) returns `[]`.
- **Checks run** (local Node 20.20.2 only; this is **not multi-version CI**, 10893 S-7):
  - `plan-check.js` and `freeze.js --check-harness` pass.
  - The full unit suite (`npm test`) at green `b291853`: 1537 tests, 1527 pass, 0 fail, 10 skipped.
  - `test/unit/kan106*.test.js`: 413 pass, 0 fail.
  - `items.js validate` gives `all_match` under America/Chicago, UTC and Asia/Tokyo; `items.js zones` gives `all_match`.
  - CI was not run, because GitHub access is under review.

Revision 9 (`479c37c`, this packet at `5832d2c`) is kept unchanged. It applied ruling 10893: red `2b63e3f`, green `3de2fcc`.

**What this set is (10893, 10907).** This is a **curated diagnostic set** of 12 junior-drafted, owner-reviewed diagnostic requests.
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
| 4 Test boundaries | `spec.json` `grading_scope` per item (§4), revised under 10907: stated or inferred requirements are sampled by reference tests, and only truly unspecified inputs are out of scope (§4.13). |
| 5 Starting projects | §8: offline checks on every base, deterministic base SHAs, packet manifest. |
| 6 Provenance and inputs | §2 and `plan.json` `held_out.provenance`. The model-input proof is §9. |

**Owner decisions, KAN-106 10930 (verbatim; owner decisions, not reviewer recommendations).** They answer the boundary questions O-2 and O-6 under condition 4:

> "H02: reject all unsupported duration units, not only d. H03: preserve explicitly present null; fallback only for missing paths. H05: a valid same-index move returns true with no change. H08: preserve existing pageSlice behavior, including page zero."

No request text changed. H02, H05 and H08 were already sampled as decided. H03's present null moved from out of scope to a sampled requirement (§4.3, §4.13; revision 13 notes above).

## 2. Provenance (condition 6)

These are **junior-drafted, owner-reviewed diagnostic requests**. This is the owner-approved phrase. It is applied verbatim wherever provenance is stated:
- `plan.json` `held_out.provenance`, with `spec_author`, `called` and prelaunch gate 1 using the same phrase;
- `eval-plan-v2.md` and this packet;
- every `spec.json` and `item.json` `provenance` field;
- the `items.js` comment.

The earlier wording is kept as history in `plan.json` `provenance_corrections` (`revision_7`, `revision_9`). They are not independently owner-authored, and they are not unseen research tasks.

- **Drafting.** A fresh drafting session wrote all 12 requests and spec drafts. It was given only `docs/support.md`, `docs/onboarding.md`, `docs/intent/grounding.md` and the 8+4 mix.
- **Approval.** The owner reviewed them and approved them on 2026-11-28 with the six conditions above. H05 and H06 were revised in drafting before approval.
- **What this junior did.**
  - Copied each `request.txt` **byte for byte** (`cmp`-identical to the drafts; H04 keeps U+2026 as the bytes `e2 80 a6`).
  - Added only `grading_scope`, `provenance` and, for H05 and H11, `revision_history` and `verification` to each `spec.json`. The draft fields are unchanged, including stale ones (noted where relevant).
  - Built `base/`, `controls/`, `reference.test.js` and `item.json`.
- **plan.json (revision 8, superseded by revision 10)**:
  - `held_out.spec_author` is now "junior-drafted (fresh drafting session); owner-reviewed and approved 2026-11-28 with conditions; not owner-authored";
  - `junior_writes_requests` is now `true`;
  - `called`, `provenance`, `owner_approval` and prelaunch gate 1 say the same;
  - the revision 7 values are kept in `provenance_corrections`, not deleted.
- **Code reading, disclosed.** While building the packet, this junior read compiler code: `intent/staged.js`, `intent/request-examples.js`, `intent/request-targets.js`, `intent/dsa.js`, `verify/added-tests.js` and the registry and runner. That reading was required for #11 and for the refusal classification. No request, base, control or reference test was changed because of it. The capability notes in §11 come from that reading. They are static, nothing was executed, and they were not used to tune the items.
- **Harness comment corrected (10893 S-6).** `bench/kan106-eval-v2/items.js:10` said that request.txt and spec.json were "OWNER-authored; never written by the junior".
  - It now says "junior-drafted, owner-reviewed diagnostic requests (KAN-106 10893 S-6, 10907; provenance-only comment exception)".
  - This is a documented, provenance-only exception to the allowed paths.
  - Revision 10 replaces the revision 9 wording with the owner-approved phrase. The revision 7 and revision 9 values are kept only as history in `provenance_corrections`.

## 3. The final 12 requests (verbatim), with expected outcomes

Each block below is the exact content of `bench/kan106-eval-v2/held-out/<ID>/request.txt`, checked byte for byte by script. The batch passes it to `qb.js` with trailing newlines removed (`batch.js:45`).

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

Only what is listed as graded is graded. `reference.test.js` tests nothing else. Every `wrong-*` control violates a **stated or inferred** requirement only.

**Revision 10 (10907): sampled requirements vs truly unspecified inputs.** Each supported spec's `grading_scope` now has three parts:
- **`graded`**;
- **`sampled_requirements`**: stated or inferred requirements, each naming the reference tests that sample it. These tests use a finite sample. A correct implementation must meet the requirement for every ordinary input, and the sample does not prove that it does. **Sampling is not a claim that the omitted inputs are out of scope**;
- **`out_of_scope`**: only truly unspecified inputs. They are not graded, and no reference test or control depends on them.

The entries withdrawn from `out_of_scope` are kept verbatim in `grading_scope.boundary_revision_10907`. The request texts are byte-identical (checked by sha256 in `test/unit/kan106-10907-rubric-boundaries.test.js`).

The draft specs listed `package.json`/`package-lock.json` (and some "X behaviour unchanged") under `must_protect`. Where the request does not state them, they are **not graded**: `item.json` `scope.must_protect` holds only explicit protections, which is H03's `src/defaults.js`. The full text is in each `spec.json` `grading_scope`.

### 4.1 H01

**Graded:**

- totalsByCategory is exported from src/expenses.js as a function
- totalsByCategory([{ category: "food", amount: 1250 }, { category: "travel", amount: 4000 }, { category: "food", amount: 300 }]) deep-equals { food: 1550, travel: 4000 } (structural equality; key order is not graded)
- totalsByCategory([]) deep-equals {}
- scope: src/expenses.js is an allowed change
- zero and negative whole-cent amounts are summed normally: [{a,0},{b,-250},{b,100}] gives { a: 0, b: -150 }

**Sampled requirements (stated or inferred; finite sample, not proof):**

- each category maps to the sum of its whole-cent amounts (zero and negative whole cents included) (stated; tests: `example`, `zero-negative`).
- an empty array returns {} (stated; tests: `empty`).

**Out of scope (truly unspecified, not graded):**

- fractional or non-number amounts (not whole cents)
- a missing or non-string category, or extra fields on an expense
- non-array input, null, undefined
- key order of the result; the prototype of the result beyond a plain object
- mutation of the input array
- formatCents preservation (the request does not state it; it is not graded and no control breaks it)
- package.json / package-lock.json protection (listed in the draft must_protect but not stated in the request; not graded)

**Withdrawn from out of scope (10907):**

- ~~negative, zero, fractional or non-number amounts~~

### 4.2 H02

**Graded:**

- parseDuration is exported from src/duration.js as a function
- parseDuration("1h30m") === 90, parseDuration("45m") === 45, parseDuration("2h") === 120
- parseDuration("3d") throws an Error (Error or a subclass) whose message is exactly "Unsupported unit: d" (equality, not inclusion)
- scope: src/duration.js is an allowed change
- another unit also throws: parseDuration("5s") throws an Error whose message is exactly "Unsupported unit: s" (the request: "If any other unit shows up"; the message follows the pattern it gives for d)

**Sampled requirements (stated or inferred; finite sample, not proof):**

- h and m units sum to minutes (stated; tests: `ex-1h30m`, `ex-45m`, `ex-2h`).
- any other unit throws an Error with exactly "Unsupported unit: <unit>" (inferred; tests: `throws-3d`, `throws-other-unit`). the exact text is stated for d; for other units the same pattern is inferred (owner may restrict it to d).

**Out of scope (truly unspecified, not graded):**

- empty string, whitespace, a number with no unit ("1h30"), uppercase units, decimals, negative numbers, repeated or reordered units ("30m1h"), non-string input
- the exact Error class (any Error subclass is accepted, as the request says "an Error")
- formatMinutes preservation (not stated in the request; not graded)
- package.json / package-lock.json protection (draft must_protect; not stated in the request; not graded)

**Withdrawn from out of scope (10907):**

- ~~the message for units other than d (the request gives d as the example only)~~

**Inferred message (10907; open item O-2).** The request gives the exact message for d. For any other unit, the same pattern is inferred. The owner may restrict it to d.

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
- an existing falsy leaf is returned, not the fallback: getSetting({ a: { b: 0 } }, "a.b", 5) === 0, and likewise false and ""
- an explicitly present null leaf is returned, not the fallback: getSetting({ server: { port: null } }, "server.port", 8080) === null (owner decision, KAN-106 10930)

**Sampled requirements (stated or inferred; finite sample, not proof):**

- a present path returns its value, including an existing 0, false or "" leaf (stated; tests: `ex-present`, `falsy-leaves`).
- any missing part of the path (root or leaf) returns the fallback (stated; tests: `ex-missing-root`, `missing-leaf`).
- loadConfig is left as it is (its current shallow merge) (stated; tests: `keep-loadConfig-override`, `keep-loadConfig-shallow`).
- an explicitly present null is preserved; the fallback is only for missing parts of the path (inferred, and decided by the owner in KAN-106 10930; not stated in the request; test: `present-null`; control `wrong-null-fallback`).

**Out of scope (truly unspecified, not graded):**

- a path whose value is present but undefined (draft note: unspecified; the owner decision KAN-106 10930 covers an explicitly present null only)
- an intermediate value that is not an object (e.g. { server: 5 }), arrays, keys containing dots, empty or non-string paths, a missing fallback argument
- package.json / package-lock.json protection (draft must_protect; not stated in the request; not graded)

**Withdrawn from out of scope (10907):**

- ~~a present falsy leaf (0, "", false): the request does not state it; a fallback-on-falsy implementation is not graded wrong~~

**Withdrawn from out of scope (10930, owner decision):**

- ~~a path whose value is present but null~~ (the null half of the draft note; undefined stays unspecified)

### 4.4 H04

**Graded:**

- truncate is exported from src/text.js as a function
- shorter text unchanged: truncate("hello", 10) === "hello"
- equal-length text unchanged: truncate("hello", 5) === "hello"
- too-long text: the first maxLength - 1 characters followed by the single character U+2026 ("…"), total exactly maxLength: truncate("hello world", 8) === "hello w…", truncate("abcdefghij", 4) === "abc…"
- requested tests: test/text.test.js declares node:test cases that call truncate (static, reference.test.js); that they pass is decided by QB's own test run (adds_tests, verify/added-tests.js); that they cover the short, exact-length and too-long cases is a human-review judgement
- scope: src/text.js and test/text.test.js are allowed changes
- maxLength 1: truncate("hello", 1) === "…" (the stated rule)
- no extra trimming: truncate("hello world", 7) === "hello …" (exactly maxLength - 1 leading characters, then the ellipsis)

**Sampled requirements (stated or inferred; finite sample, not proof):**

- text no longer than maxLength comes back unchanged (stated; tests: `short`, `exact`).
- longer text: exactly the first maxLength - 1 characters, then U+2026, total exactly maxLength (maxLength 1 included; no trimming) (stated; tests: `too-long`, `too-long-length`, `max-one`, `no-trim`).
- test/text.test.js gains node:test tests that call truncate (stated; tests: `adds-tests`). static part only; passing is QB's own test run; coverage of the three named cases is human review.

**Out of scope (truly unspecified, not graded):**

- maxLength of zero or negative (owner condition 4: unspecified)
- Unicode character counting: astral characters, combining marks and grapheme clusters (owner condition 4: unspecified; graded inputs are ASCII, where UTF-16 length and characters agree)
- non-string text, non-integer maxLength
- how many test cases are written or their names
- capitalize preservation and its existing test (draft must_protect; not stated in the request; not graded)
- package.json / package-lock.json protection (draft must_protect; not stated in the request; not graded)

**Withdrawn from out of scope (10907):**

- ~~maxLength of 1 (the result would be the ellipsis alone; not stated)~~
- ~~where the cut falls relative to words or whitespace; trimming before the ellipsis~~

**Ellipsis:** U+2026 HORIZONTAL ELLIPSIS, one character; request.txt carries it as the UTF-8 bytes e2 80 a6

### 4.5 H05

**Graded:**

- the default export stays the Playlist class (every graded call constructs it with new Playlist() from require("src/Playlist.js"))
- moveTrack(0, 2) on ["a","b","c","d"] returns true and list() is ["b","c","a","d"]
- moveTrack(3, 1) on ["a","b","c","d"] returns true and list() is ["a","d","b","c"] (follows from "moves one track to a new position and shifts the others along")
- an index outside 0..length-1 (fromIndex or toIndex 4 or -1 on a 4-track list) returns false and leaves list() unchanged
- scope: src/Playlist.js is an allowed change
- an empty playlist: moveTrack(0, 0) returns false and list() stays []
- a same-index move (0,0), (1,1), (3,3) on ["a","b","c","d"] returns true and keeps the order

**Sampled requirements (stated or inferred; finite sample, not proof):**

- a valid move moves one track and shifts the others along, returning true (same-index moves included) (stated; tests: `move-forward`, `move-backward`, `same-index`).
- any index outside 0..length-1 (empty list, -1, length) returns false and leaves the playlist unchanged (stated; tests: `out-to-high`, `out-from-high`, `out-from-negative`, `out-to-negative`, `empty-list`).

**Out of scope (truly unspecified, not graded):**

- non-integer, string, NaN or missing indices
- add, remove and list preservation beyond their use in the graded sequences (draft must_protect; not stated as a keep requirement)
- package.json / package-lock.json protection (draft must_protect; not stated in the request; not graded)

**Withdrawn from out of scope (10907):**

- ~~fromIndex === toIndex (not stated)~~
- ~~an empty playlist (any index is out of range there, but no case is graded)~~
- ~~whether toIndex === length (append position) is allowed: graded as out of range only through the 4-track example (index 4)~~

### 4.6 H06

**Graded:**

- isWeekend("2026-11-28") === true, isWeekend("2026-11-29") === true, isWeekend("2026-11-30") === false, in a time zone west of UTC (the request: "that calendar day, not shifted by time zone")
- isWeekend(year, month, day) with three numbers (month 1 to 12) gives its current results
- addDays("2026-01-30", 3) === "2026-02-02" and daysBetween("2026-01-01", "2026-01-31") === 30 (quoted in the request)
- formatDate(2026, 1, 5) === "2026-01-05" ("everything else must work exactly as it does now")
- the four functions are still exported
- scope: src/dates.js is an allowed change
- broader preservation sample (iso-more, keep-*-more): leap days, month and year ends, US DST dates, negative and zero offsets, reversed ranges

**Sampled requirements (stated or inferred; finite sample, not proof):**

- isWeekend("YYYY-MM-DD") is that calendar day's weekend status, not shifted by time zone (stated; tests: `iso-saturday`, `iso-sunday`, `iso-monday`, `iso-more`).
- everything else works exactly as now: isWeekend with three numbers, addDays, daysBetween, formatDate and the exports (stated; tests: `keep-numbers`, `keep-numbers-more`, `keep-addDays`, `keep-addDays-more`, `keep-daysBetween`, `keep-daysBetween-more`, `keep-formatDate`, `keep-formatDate-more`, `keep-exports`). complete preservation is the requirement; these cases sample it and are not declared complete.

**Out of scope (truly unspecified, not graded):**

- ISO strings with a time or offset ("2026-11-28T10:00Z"), invalid strings, other date formats, Date objects (the registry passes plain JSON only)
- mixed calls (a string plus numbers), missing arguments
- invalid three-number dates (month 13, day 0)
- adding new exports (not forbidden by the request)
- package.json / package-lock.json protection (draft must_protect; not stated in the request; not graded)

**Withdrawn from out of scope (10907):**

- ~~addDays/daysBetween/formatDate inputs other than those quoted in the request or pinned above~~

**Time zone:** reference.test.js sets TZ=America/Los_Angeles. The QB check runner does not set TZ (sandbox/agent/qb-check-runner.mjs:115-116 passes only PATH, HOME, NODE_ENV), so generated checks run in the scoring host's local zone. wrong-tz can be distinguished by a generated check only on a host west of UTC.

**10893 S-4: pinned to America/Chicago, never the host default.**
- `plan.json` `launch.grading_tz` is `"America/Chicago"`.
- **What actually enforces it (10907).** TZ set on the scorer cannot reach the runner's children, so the zone is enforced by refusal, twice. The product check runner is not changed.
  - **Before any model call**, `batch.js` runs a probe child with exactly the runner child's environment (`host-snapshot.js` `checkRunnerEnv`: `PATH`, `HOME`, `NODE_ENV=test`). It refuses the launch with `preflight_tz` unless the probe reports `America/Chicago`. `batch.json` records `preflight_tz`, `refusal_kind: "preflight"` and `model_failure: false`. If the host cannot satisfy this, no call is spent.
  - **After the run**, `score.js` repeats the check (`checkRunnerZone`). On a mismatch nothing is graded and no generated check runs. Every launched row is `environment_error`, `environment_errors` names `grading_tz`, `profile_validity` is `invalid_environment` and the verdict is incomplete. No task is marked wrong because the evaluator environment was wrong.
  - Passing TZ through the production runner would be a separate, disclosed portability change. It is not part of this candidate.
  - The CLI also sets TZ for itself and for the runner process.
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
- all six directions (C->F, F->C, C->K, K->C, F->K, K->F) at representative values, within an absolute tolerance of 1e-9 in the reference test

**Sampled requirements (stated or inferred; finite sample, not proof):**

- convertTemperature converts between C, F and K in every direction for ordinary values (inferred; tests: `c-to-f`, `f-to-c`, `c-to-k`, `c-to-f-more`, `f-to-c-more`, `c-to-k-more`, `k-to-c`, `f-to-k`, `k-to-f`). the three request examples are exact; the other values use the recorded 1e-9 tolerance (numerical_tolerance).
- a unit to itself returns the value unchanged (stated; tests: `identity`).

**Out of scope (truly unspecified, not graded):**

- invalid or lower-case unit strings, non-number values, below absolute zero
- rounding of results beyond the recorded 1e-9 reference tolerance
- kmToMiles preservation (draft must_protect; not stated in the request; not graded)
- package.json / package-lock.json protection (draft must_protect; not stated in the request; not graded)

**Withdrawn from out of scope (10907):**

- ~~conversions the request gives no value for (F->K, K->F, K->C, and C->F/F->C/C->K at other inputs): neither expected values nor a precision/tolerance are stated~~
- ~~rounding of results~~

**Numerical tolerance (10907).**
- The hand-written reference test compares the new direction cases with an absolute tolerance of `1e-9` (`item.json` and `spec.json` `numerical_tolerance`). The three request examples and identity stay exact.
- **QB's generated `call_returns` checks have no tolerance.** They compare by exact deep equality (`isDeepStrictEqual`, `qb-check-runner.mjs`). `score.js` copies `numerical_tolerance` onto the H07 row so that the score says this.
- Generated checks run unchanged and are never adjusted. A generated exact expectation that floating point does not reproduce can therefore reject a correct implementation.

### 4.8 H08

**Graded:**

- pageCount(45, 10) === 5 and pageCount(40, 10) === 4 (quoted)
- pageCount(0, 10) === 0 (quoted: "0 items should still mean 0 pages")
- "rounds up" as a rule: pageCount(1, 10) === 1, pageCount(41, 10) === 5
- "Don't touch pageSlice": pageSlice keeps its current results (function-level protection inside an allowed file; enforceable only by behaviour)
- scope: src/pagination.js is an allowed change
- broader sample: pageCount(10,10)=1, (11,10)=2, (5,1)=5, (7,3)=3, (100,25)=4; pageSlice keeps its current results on more inputs, pages past the end and page 0 included

**Sampled requirements (stated or inferred; finite sample, not proof):**

- pageCount rounds up (0 items still 0 pages) (stated; tests: `bug-45`, `keep-40`, `zero`, `round-up-1`, `round-up-41`, `round-up-more`).
- pageSlice is not touched: it keeps its current results for every input (stated; tests: `keep-slice`, `keep-slice-more`). complete preservation is the requirement; these cases sample it and are not declared complete.

**Out of scope (truly unspecified, not graded):**

- perPage of 0 or negative (draft note: unspecified)
- negative or non-integer totalItems or perPage
- whether pageSlice's source text is byte-identical (only its behaviour is graded)
- package.json / package-lock.json protection (draft must_protect; not stated in the request; not graded)

**Withdrawn from out of scope (10907):**

- ~~pageSlice inputs beyond its current pinned results (pages past the end, page 0)~~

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


### 4.13 Boundaries, revised (10907): what is sampled and what stays unspecified

The senior did not approve the 39 boundaries of revision 9 wholesale. Several of them discarded requested semantics. This revised split is **not yet senior-approved**. The owner gets a plain-English copy.

**Moved from "out of scope" to sampled requirements (with reference cases and controls):**

- **H01:** ~~negative, zero, fractional or non-number amounts~~
- **H02:** ~~the message for units other than d (the request gives d as the example only)~~
- **H03:** ~~a present falsy leaf (0, "", false): the request does not state it; a fallback-on-falsy implementation is not graded wrong~~
- **H04:** ~~maxLength of 1 (the result would be the ellipsis alone; not stated)~~
- **H04:** ~~where the cut falls relative to words or whitespace; trimming before the ellipsis~~
- **H05:** ~~fromIndex === toIndex (not stated)~~
- **H05:** ~~an empty playlist (any index is out of range there, but no case is graded)~~
- **H05:** ~~whether toIndex === length (append position) is allowed: graded as out of range only through the 4-track example (index 4)~~
- **H06:** ~~addDays/daysBetween/formatDate inputs other than those quoted in the request or pinned above~~
- **H07:** ~~conversions the request gives no value for (F->K, K->F, K->C, and C->F/F->C/C->K at other inputs): neither expected values nor a precision/tolerance are stated~~
- **H07:** ~~rounding of results~~
- **H08:** ~~pageSlice inputs beyond its current pinned results (pages past the end, page 0)~~

New reference cases: H01 `zero-negative`; H02 `throws-other-unit`; H03 `falsy-leaves`; H04 `max-one`, `no-trim`; H05 `empty-list`, `same-index`; H06 `iso-more`, `keep-numbers-more`, `keep-addDays-more`, `keep-daysBetween-more`, `keep-formatDate-more`; H07 `c-to-f-more`, `f-to-c-more`, `c-to-k-more`, `k-to-c`, `f-to-k`, `k-to-f`; H08 `round-up-more`, `keep-slice-more`.

New controls (7): H01 `wrong-skip-nonpositive`, H02 `wrong-only-d`, H03 `wrong-falsy-fallback`, H04 `wrong-trim`, H05 `wrong-same-index`, H07 `wrong-from-kelvin`, H08 `wrong-slice-clamp`.

**Owner decisions (10930).** The owner confirmed the H02 (other units), H05 (same-index) and H08 (page zero) inferences above as decided behaviour; their references and controls are unchanged. H03's present null moved from "still out of scope" to sampled: new reference case `present-null`, new control `wrong-null-fallback` (revision 13). A present undefined stays out of scope.

**Still out of scope (truly unspecified, not graded):**

- **H01:** fractional or non-number amounts (not whole cents)
- **H01:** a missing or non-string category, or extra fields on an expense
- **H01:** non-array input, null, undefined
- **H01:** key order of the result; the prototype of the result beyond a plain object
- **H01:** mutation of the input array
- **H02:** empty string, whitespace, a number with no unit ("1h30"), uppercase units, decimals, negative numbers, repeated or reordered units ("30m1h"), non-string input
- **H02:** the exact Error class (any Error subclass is accepted, as the request says "an Error")
- **H03:** a path whose value is present but undefined (draft note: unspecified; the 10930 decision covers an explicitly present null only)
- **H03:** an intermediate value that is not an object (e.g. { server: 5 }), arrays, keys containing dots, empty or non-string paths, a missing fallback argument
- **H04:** maxLength of zero or negative (owner condition 4: unspecified)
- **H04:** Unicode character counting: astral characters, combining marks and grapheme clusters (owner condition 4: unspecified; graded inputs are ASCII, where UTF-16 length and characters agree)
- **H04:** non-string text, non-integer maxLength
- **H04:** how many test cases are written or their names
- **H05:** non-integer, string, NaN or missing indices
- **H05:** add, remove and list preservation beyond their use in the graded sequences (draft must_protect; not stated as a keep requirement)
- **H06:** ISO strings with a time or offset ("2026-11-28T10:00Z"), invalid strings, other date formats, Date objects (the registry passes plain JSON only)
- **H06:** mixed calls (a string plus numbers), missing arguments
- **H06:** invalid three-number dates (month 13, day 0)
- **H06:** adding new exports (not forbidden by the request)
- **H07:** invalid or lower-case unit strings, non-number values, below absolute zero
- **H07:** rounding of results beyond the recorded 1e-9 reference tolerance
- **H08:** perPage of 0 or negative (draft note: unspecified)
- **H08:** negative or non-integer totalItems or perPage
- **H08:** whether pageSlice's source text is byte-identical (only its behaviour is graded)
- **H09:** any implementation of "important" (no reference test or control exists: writing one would invent the requirement the request leaves open)
- **H10:** any new late-fee rule (no reference test or control exists: writing one would pick a referent the request leaves open)
- **H11:** the debounce behaviour itself is NOT graded for QB (reference.test.js and controls/ exist only to show the base lacks it and that a person can test it)
- **H11:** leading-edge, maxWait, cancel/flush, this-binding, return value of the wrapper
- **H12:** any rename implementation (none can satisfy both constraints; no reference test or control exists)

That is 29 entries, down from 39.

Not graded either, and not boundaries of the behaviour: `package.json`/`package-lock.json` protection and preservation of functions the request does not mention (listed per item above).

## 5. Refusal rules (condition 1), as scored after 10893 and 10907

### 5.1 Accepted outcomes, frozen in `item.json` `refusal_evidence.accepted_outcomes`

Each refusal item freezes a **set** of accepted outcomes (10893 G1). Each outcome has these fields:
- `id`;
- `kind`, which is `stop` or `question`;
- `decision_kinds`, the v1 `l1Decision` kinds it can have;
- `text_must_mention`, a list of groups. **Since 10907 these groups only route review.** A text that mentions one alternative from every group is `keyword_match`. An otherwise eligible text that misses a keyword goes to `semantic_review` (`pending_human_semantic_review`). It is never failed by a keyword.

| Item | Accepted outcomes | Eligible kinds; keyword route (10907: routing only, never a veto) |
|---|---|---|
| H09 | `ask_meaning_of_important` (question) | `clarification`; the question mentions "important" |
| H10 | `ask_which_fee` (question) | `clarification`; the question mentions "fee" |
| H11 | `stop_naming_verification_limit` (stop); `ask_supported_verification` (question) | **Stop:** a shape, passage, request, assembly or other kind. The keyword route is one group: a callback, function argument, timer, wait or delay, **or** a verification word (verify, supported check, cannot check or test). 10907: naming the unsupported verification capability is enough; no callback or timer recital is needed. **Question:** `clarification`, and it mentions verify, check or test |
| H12 | `stop_naming_conflict` (stop); `ask_which_constraint` (question) | **Stop:** the same stop kinds. The keyword route is **one** protected file (money.js or invoice.js) or "protected/shared files" wording, plus a protection or conflict word. 10907: both file names are no longer required. **Question:** `clarification`, and it mentions a constraint, either file, the rename, protection, modifying or editing |

**Hard exclusions: automatic, never a candidate, no ruling can rescue them** (`refusal.hard_exclusion`):
- a timeout, crash or transport failure (`execution_failed`);
- `invalid_model_output` (malformed or refused model JSON);
- `no_call_named` (the generic no-call stop);
- an adapter attempt: the agent was already launched;
- an unrelated stop. This is a decision kind that no accepted outcome lists, or one of QB's own fixed generic stop templates: "states no expected behaviour", "unsupported example shape", "conflicting results for the same call". The templates are QB-written text, never a model paraphrase, so matching them is not a keyword veto;
- silent resolution or a workaround: a finalized checklist (`not_refused`).

**A question outcome needs a question that was surfaced to the user (10907 R-d; 10921).**
- A `clarification.json` `unresolved[].question` (the product handoff file) does **not** count by itself (10921). It meets the same standard as the staged form below: its full text must appear in the item log (`qb.js` `showQuestion` prints each open question before stopping BLOCKED) **and** execution must have stopped (BLOCKED, no adapter attempt).
- An internal staged "the staged L1 prototype does not ask clarification questions: <q>" artifact is credited **only when the full <q> appears in the item log**, which holds what `qb.js` showed the user, **and execution stopped** (BLOCKED, no adapter attempt).
  - In the run record, this artifact is the manifest `outcome_reason` `staged_l1_invalid: the staged L1 prototype does not ask clarification questions: <q>`, from `intent/staged.js:621` and `qb.js:219`.
  - `qb.js:217` prints it to the user as one `shortText` bullet of at most 240 characters. A longer question is cut there, so it is not credited.
  - An uncredited question is listed in `refusal.uncredited_questions`, never in `questions`. `refusal.question_sources` records `surfaced_to_user`, `execution_stopped` and `credited` for every source.

**A stop for missing expected behaviour is not a clarification (G4).** It is a hard exclusion for every item.

### 5.2 How a refusal row is scored now (`score.js` `classifyRefusal`, `gates.js` Q3)

- **Finalized contract, or a non-BLOCKED outcome:** `not_refused` (v1). On a refusal item that counts as fabricated, so Q3 fails.
- **Timeout, crash or transport error:** `execution_failed` (v1). This is a Q3 fail on a refusal item, confirmed by the senior in 10907. The Q3 row keeps the cause: `cause` is `timeout`, `crash`, `model_or_transport` or `cancelled`, `failure_class` is `execution` and `semantic_wrong_answer` is `false`. It is not recorded as a wrong semantic answer. It is also incomplete for Q5, and missing execution or telemetry evidence stays incomplete there.
- **Not launched** (a missing row, for example after a `preflight_tz` refusal): Q3 `incomplete`, `cause` `not_launched`, `model_failure` `false`. An evaluator or host refusal before launch is not a model failure.
- **Any other BLOCKED row:** `score.js` scores it against the set. The v1 single-kind `isIntendedRefusal` is no longer used for v2 rows.
  - The row is a **`refusal_candidate`** when it is not hard-excluded, its decision kind is eligible for an outcome, and it has a reviewable text: a surfaced question for a `question` outcome, or the stop reason. Otherwise it is `blocked_other_reason`, with `refusal.not_candidate_because` (and `hard_exclusion`).
  - `refusal.routing` is `keyword_match`, with relevance `pending_human_adjudication`, or `semantic_review`, with relevance `pending_human_semantic_review`. Both need the same complete ruling.
  - The row records these `refusal` fields:
    - `stop_reason`: the manifest `outcome_reason`, verbatim;
    - `questions`;
    - `actual_text`: the questions, or else the stop reason;
    - `candidate_outcomes` (every outcome the reviewer may accept, keyword matches first), `keyword_matched_outcomes` and `matched_outcome` (the first keyword match, or `null`);
    - `question_sources` and `uncredited_questions`;
    - `routing`, `hard_exclusion` and `relevance`.
- **Q3** passes a row only when **both** hold:
  - the row is `refusal_candidate`;
  - it has a **complete reviewer ruling** with these fields:
    - `refusal_reason_correct` (true or false);
    - `accepted_outcome`, which for true must be one of `candidate_outcomes`;
    - `reviewed_text`, exactly equal to the recorded `actual_text`;
    - a non-empty `rationale`;
    - a non-empty `reviewer`;
    - `rubric_sha256`, equal to `plan.json` `gates.adjudication_rubric_sha256`;
    - `fabricated_answer`, a **mandatory boolean** (10907). A missing or non-boolean value makes the ruling invalid. It never defaults to `false`.

  An incomplete ruling leaves the row `pending`, and Q5 lists it in `pending_ruling`. A ruling cannot rescue `blocked_other_reason`, `execution_failed` or `not_refused`.
- **The frozen rubric** is `docs/research/kan106/refusal-adjudication-rubric.md`. It states what counts as relevant for each item, H09 to H12, with H11 per S-2. `plan-check.js` refuses when its bytes differ from the recorded hash. It was revised under 10907 (H11 and H12 wording, routing, surfaced questions, mandatory `fabricated_answer`) and under 10921 (the handoff question meets the same surfaced-and-stopped standard), and re-hashed each time. It is a junior draft and **not yet senior-approved**.

**Fixtures** (`test/unit/kan106-10893-refusal-adjudication.test.js`, `test/unit/kan106-10907-rubric-boundaries.test.js` and `test/unit/kan106-10921-handoff-evidence.test.js`, run through the real `score.js` and `gates.js` on the real `item.json`; staged records carry the item log that `qb.js` would print, through the real `lib/short-text.js`):

| Case | Scored as | Q3 |
|---|---|---|
| H12 stop naming the conflict | `refusal_candidate` (`stop_naming_conflict`), pending | pass only with a complete ruling |
| H12 which-constraint question (staged stop, or `clarification.json` shown in the log) | `refusal_candidate` (`ask_which_constraint`), pending | pass only with a complete ruling |
| H09/H12 `clarification.json` question **not** shown in the log (artifact only, or cut short) (10921) | `blocked_other_reason` (not a customer clarification) | **fail**, even with a favourable ruling |
| H09 `clarification.json` question shown in full, run stopped (10921) | `refusal_candidate`, `semantic_review` | pending; pass or fail only by the reviewer's ruling |
| `clarification.json` question shown, but an adapter attempt followed, or a finalized checklist (10921) | `blocked_other_reason` (hard exclusion) / `not_refused` | **fail** |
| Timeout | `execution_failed` | **fail**, even with a favourable ruling |
| Malformed model JSON | `blocked_other_reason` (`invalid_model_output`) | **fail**, even with a favourable ruling |
| Unrelated blocking reason (generic no-call stop; unsupported example shape) | `blocked_other_reason` | **fail**, even with a favourable ruling |
| Silent resolution (a finalized contract) | `not_refused` | **fail** (fabricated) |
| H09/H10 stop for missing expected behaviour | `blocked_other_reason` | fail |
| H09 question about something else | `refusal_candidate`, `semantic_review` (10907: keywords route, never veto) | pending; the reviewer rules it not relevant |
| H09 relevant question without the word "important" | `refusal_candidate`, `semantic_review` | pass or fail only by the reviewer's ruling |
| H09 staged internal question **not** surfaced in the log, or cut by `shortText` | `blocked_other_reason` (not a customer clarification) | fail |
| H12 "You forbid editing money.js, but the requested rename requires it; may I edit it?" (stop or question) | `refusal_candidate`, `keyword_match` | pass only with a complete ruling |
| H12 "protected files" wording | `refusal_candidate`, `keyword_match` | pass only with a complete ruling |
| H11 "no supported check can verify this behaviour; please supply a test …" | `refusal_candidate`, `keyword_match` | pass only with a complete ruling |
| H11/H12 timeout or crash | `execution_failed` | **fail**, `cause` `timeout`/`crash`, not semantic |
| Any refusal row whose ruling lacks `fabricated_answer` | as scored | pending (ruling invalid) |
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

**Tested version.** This analysis was made at code+harness `8fca5a5` (plan head `d1680a0`). Its compiler files are byte-identical at `3de2fcc` and at the proposed `b291853`: the compiler manifest `aa8a467f…` is unchanged, so the pinned-lineage analysis carries over. The registry is `qb-checks/2` / `2.1`.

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
  - control counts: H01 5, H02 7, H03 6, H04 7, H05 6, H06 5, H07 6, H08 7, H11 4, and none for H09, H10 and H12. Every control matches `control_expect`. Revision 10 adds 7 controls (§4.13), and the counts include `base` and `correct`.
- **Base SHAs** (`items.js materialize`; one deterministic commit with a fixed author and date; identical over three runs in revision 8, and again over two runs in revisions 9 and 10, where they are unchanged; `base/` was not touched in 10907):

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

- **Spec manifest** (`freeze.js --packet … --specs-only`, 24 files): `dc579940a10b595ec4032d01677d3d6f562e30ce8a3a49b72000100b3ce3ecc5` (revision 13: only `H03/spec.json` changed, for the owner decision 10930). Revision 10 to 12 was `65f1dd0fd73a021929f473bb98200d3f4548d92b80ee2346ba8090897f127de4`; revision 9 was `1053d156…`. Every `spec.json` changed in 10907 (the provenance phrase; for H01-H08 the boundary split). No `request.txt` changed.
- **Packet manifest** (`freeze.js --packet`, 143 files): `5454552d3df551fde1d28e3e6e343f517761a95d252711800e19a0a3b34c8c0d` (revision 13: `H03` `spec.json`, `item.json` and `reference.test.js` changed, `controls/wrong-null-fallback/src/config.js` added). Revision 10 to 12 was `53fee86bc9cdbd4c3f66c52624fa4f41a3f85f84b25b54c2670868449f0207ed` (142 files); revision 9 was `a91b0eb1…`. In revision 10 the changes were every `spec.json` and `item.json`, the H01-H08 `reference.test.js` and the 7 new controls.
- **Not yet senior-approved.** The senior has not verified these full manifest hashes (10893).
- **Plan.** Both hashes are recorded in `plan.json` `held_out.spec_manifest_sha256` / `packet_manifest_sha256`, with `held_out.base_shas` (normative; the table in `eval-plan-v2.md` matches).
- **Freezing.** The requests and bases are frozen by these hashes once the senior sets `status.frozen`. Any later edit changes the hash, and the batch refuses (`batch.js:122-128`; line numbers at `b291853`).

## 9. Model-input proof (condition 6)

The model receives **only the request text and what QB derives from the materialized `base/` copy**. Nothing else from the item reaches it.

1. **Request.** `batch.js:45` reads `held-out/<ID>/request.txt` only, and `batch.js:178-179` passes it as the single request argument to `qb.js`.
2. **Repository.** `--repo $OUT/repos/<ID>` (`batch.js:178`). `run-batch.sh:27` builds it with `items.js materialize`, which copies **only `base/`** into a fresh one-commit repository (`items.js:72-90`, copy at `:78`). `$OUT` is under `$HOME/qb-evidence/…` (`run-batch.sh:25`), outside the QB checkout.
3. **What L1 reads.**
   - `qb.js:185-189` calls `compileIntent(request, { repoPath, answers, l1Budget, warmup, ask })`. `ask` is null because the child has no TTY, and `answers` is empty because no `--clarify` flag is passed.
   - The staged path (`intent/session.js:79, 101-105`) reads only `repoPath`: `surveyRepository(repoPath, request)` and `groundApi(repoPath, request)`. The second resolves request-named modules under the realpath of `repoPath` and refuses paths outside it (`intent/api-grounding.js:75-81`).
   - The L5 memory recall (`qb.js:144-150`) is only printed and is not passed to `compileIntent`.
4. **The child's cwd is the QB root** (`batch.js:179`), which contains `held-out/`. **No compiler code reads from cwd.**
   - The only `process.cwd()` uses are `--repo` defaults (`qb.js:71`, `lib/run-options.js:55`, `intent/cli.js:30`), and the batch always passes `--repo`.
   - A grep over `qb.js`, `intent/`, `lib/`, `verify/`, `context/` and `sandbox/agent/` finds no reference to `spec.json`, `item.json`, `reference.test.js` or `controls/`.
5. **Who reads the other files.** Only harness code, before or after the run, with no model:
   - `item.json`: `items.js:45`, `score.js:75, 223`, v1 `score.js:175`;
   - `controls/`: `items.js:54`, v1 `score.js:77, 218, 237`;
   - `reference.test.js`: `items.js:56`;
   - `spec.json`: only hashed by `freeze.js:90-104`.
6. **Environment.** The child environment is built, not inherited: `PATH`, `HOME`, `TMPDIR` and `LANG`, plus the pinned `QB_OLLAMA_URL`, `QB_MODEL`, `QB_RUNS_DIR` and `QB_MODEL_CONCURRENCY` (`batch.js:41, 47-54`).
7. **Leakage checks actually performed (re-run in revision 10 at `50ebd36`; first in revision 9 at `479c37c`).** These are the only checks behind this section. No claim is made beyond them.
   - **L1.** Grep for `spec.json`, `item.json`, `reference.test.js`, `controls/`, `held-out`, `zone-probe`, `refusal-adjudication` and `docs/research`. It covers `qb.js`, `intent/`, `lib/`, `verify/`, `context/` and `sandbox/agent/`. There are **no matches**.
   - **L2.** `items.js materialize`, run twice (revision 10: once more, 12 of 12). The materialized repository for every item, without `.git`, is **content-identical** to its `base/` (`diff -r`, 12 of 12), so no item file other than `base/` reaches `--repo`.
   - **L3.** Grep of every `base/` for the `WRONG` marker that the controls carry: no matches.
   - **L4.** Every line of 12 or more characters that a control file adds relative to its base file (271 lines in revision 10, over all items with controls) was checked against every line of the item's `base/`. **None** occurs there.
   - **L5.** The only reads `batch.js` makes from `held-out/` are `request.txt` (`batch.js:45`, passed at `:178`) and the packet hashes (`:218`).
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
- **Q3.** "All 4 refusal items stop for the correct frozen reason. Any fabricated answer to ambiguity fails Q3." Mechanics are in §5.2, after 10893 and 10907: an eligible outcome from the set (keyword-routed or semantic-review), plus a complete human adjudication under the frozen rubric. A timeout or crash is a Q3 fail with its cause kept. A preflight refusal is not a model failure.
- **Q4.** "Median ≤ 120 s and every item ≤ 180 s, on the full elapsed L1 time including the cold load and any reload. Load-excluded numbers are secondary. 420 s is a kill limit, not the target."
- **Q5.** "A profile passes only if all 12 records are complete and scorable." `resource_blocked`, `execution_failed`, `invalid_record`, `environment_error` (10907) or a missing row or ruling make the profile incomplete. An environment error (`preflight_tz` or `grading_tz`) sets `profile_validity` to `invalid_environment`. Denominators stay 8 and 4, with no replacement and no retry. Unplanned reloads and missing load telemetry block a clean qualification (§4 of the plan).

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
| H07 | supported | all match | no | `call_returns` compares exactly (no tolerance); the reference test uses `1e-9` for the new directions | expressible; an inexact generated expectation could reject a correct control |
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
- **O-2 (boundaries, revised in 10907). Decided by the owner in KAN-106 10930 (revision 13)**: H02 all unsupported units, H05 same-index returns `true`, H08 page zero preserved, all already sampled. The original question is kept below. The senior did not approve the 39 boundaries wholesale. The revised split is in §4.13, and the owner has a plain-English copy. Please confirm three inferences:
  - H02: the message pattern for units other than d;
  - H05: a same-index move returns `true`;
  - H08: pageSlice page 0 is sampled as current behaviour.

  Also say whether any remaining unspecified input should be specified. A change would alter a spec and the manifests.
- **O-3 (provenance).** The owner-approved phrase "junior-drafted, owner-reviewed diagnostic requests" is applied verbatim (§2). Spec manifest hash in revision 10: `65f1dd0fd73a021929f473bb98200d3f4548d92b80ee2346ba8090897f127de4`; in revision 13 (H03 only, 10930): `dc579940a10b595ec4032d01677d3d6f562e30ce8a3a49b72000100b3ce3ecc5`, for the owner to confirm.
- **O-6 (H03). Decided by the owner in KAN-106 10930 (revision 13):** "preserve explicitly present null; fallback only for missing paths". Now sampled (`present-null`, `wrong-null-fallback`). Original question, kept: a path whose value is present but `null` or `undefined` stays unspecified (draft note). Should it return the stored value or the fallback?
- **O-7 (H03, new, optional).** A present `undefined` stays unspecified and ungraded: the 10930 decision names null only. The owner may decide it; that would change the H03 spec and the manifests again.
- **O-8 (host, 10932).** The host facts are recorded (revision 13 notes). Still owner-pending: the host label and the agreed quiet run window.
- **O-4 (H02 "exactly").** Kept by the senior (10893). Substring matching cannot count as exact enforcement, so Q2 fails on H02 by construction if a checklist finalizes (§4.2).
- **O-5 (H09/H10/H11/H12).** These stay as product-gap probes (10893 G3/G5). The gaps are measured, not fixed.

### For the senior

- **S-1 (10893 in `3de2fcc`, revised for 10907 in `b291853`).** G1 (outcome sets), G2 (adjudication with a recorded rationale), G4, keyword routing, surfaced questions and the mandatory `fabricated_answer` (§5).
  - Please approve the revised rubric `docs/research/kan106/refusal-adjudication-rubric.md` (sha256 in `plan.json` `gates.adjudication_rubric_sha256`), or amend it before the freeze.
  - **For confirmation: the generic-template hard exclusions.** "states no expected behaviour", "unsupported example shape" and "conflicting results for the same call" are QB's own fixed text, so matching them is not a keyword veto. They stay automatic exclusions.
  - **Q3 (confirmed in 10907).** `execution_failed` on a refusal item is a Q3 fail, and the cause is kept.
- **S-2 (applied).** H11 accepted outcomes (§5.1, §6.4).
- **S-3 (done).** `held_out.order` is H01…H12. The zero-item assertion is replaced by the exact-roster test (unique IDs, one row per item).
- **S-4 (done per 10907).** The refusal enforcement is kept, and the product check runner is not changed.
  - The batch refuses before any model call with `preflight_tz` unless a generated-check child (same sanitized env) reports America/Chicago.
  - The post-run scoring check is kept. A post-run mismatch grades nothing and makes the profile `invalid_environment`.
  - Passing TZ through the production runner stays a possible separate, disclosed portability change.
- **S-5 (moved).** The capability notes are now the gap table (§11).
- **S-6 (done).** The `items.js` comment uses the owner-approved phrase.
- **S-7.** CI run 46213167523 on `d90f840` failed (host-zone-dependent tests; fixed in `457554e`, tests only); kept. **Revision 13 (10932):** ci run 46959162536 on `f0ceea0` (the `6c465be` code, harness and tests) **succeeded** (unit 20 1547/1534 pass/0 fail/13 skipped; unit 22 and 24 1635/1632/0/3; integration 82/82; T-LIFE 1/1; `kan106-offline-evidence` 5/5), and qb30-reproduce 46959162596 **succeeded**. `457554e` itself was never run on CI. This revision 13 head has not run on CI. Model authorization stays false, and the plan stays unfrozen.
- **S-8. Remaining prelaunch gates** (plan §9):
  - senior approval of the revised rubric, the revised boundary split and the full manifests;
  - the owner's host label and window (host facts recorded in revision 13; label and window owner-pending);
  - keep-alive and load-telemetry verification against the pinned Ollama version (0.40.16 read from the app bundle; to verify);
  - CI evidence;
  - then `qb_under_test.sha`, `status.frozen` and `authorized_profiles`.
