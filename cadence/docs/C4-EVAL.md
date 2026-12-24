# C4 regression evaluation (KAN-143, senior ruling KAN-131 comment 11205)

The finding: request criterion "C4 Existing tests keep running; none are skipped or removed." The model marked C4
**at-risk** ("removed") on PRs that only **renamed** an existing test and **updated its expected value**. That happened in
all four bad/control repeats (PR #3 ×2, PR #2 ×2). The ruling: keep the results, add a focused regression evaluation that
tells renamed tests and updated expectations apart from tests that were really removed or disabled, require evidence of lost
coverage before asserting removal, send uncertain cases to human review, and make no silent change to approved criteria and
no blanket suppression. No new paid authorization.

Everything below runs with **no model call**: a fake provider replays the model outputs recorded in the owner's exports.

## What changed

| Piece | Change |
|---|---|
| `worker/testpreserve.js` (new, pure) | Deterministic, line-based analysis of the unified diff, per test file (JS `test(`/`it(`/`describe(` incl. `.skip`/`.only`/`.todo`/`x`/`f` forms; Python `def test_`, `class Test…`, `@pytest.mark.skip/skipif/xfail`, `@unittest.skip…`, inline `pytest.skip(`/`self.skipTest(`; profiles in `LANGS`, extensible). Lists removed tests, added tests, renamed pairs (removed + added in the same file with body token Jaccard ≥ 0.6, the same assertion shape, a similar name, or the same position), tests moved to another file, disabled/focus markers added, expected values changed, assertions removed, `lostCoverage`, `confidence`, and evidence lines (`file:line`, old or new side). |
| Evidence gate (`gateTestFindings` in `worker/ai/review.js`, run in `routes.js` after citation checks) | Applies only to a model **at-risk** whose criterion text is about tests being skipped/removed/kept running **and** whose finding text claims a test was removed, skipped, disabled, renamed or rewritten. Lost-coverage evidence (removed test with no rename match, added skip/only marker, removed assertion) → stays **at-risk** with the evidence attached. No evidence (renames / updated expectations only), no test change at all, or low confidence (e.g. a test moved to another file) → **needs-human-review**. The model's status (`model_status: "at-risk"`), text and citations are kept as recorded; nothing is dropped, nothing becomes "no-evidence-of-violation", approved criteria are never edited. Other criteria, other statuses and unrequested changes are untouched. |
| Prompt (`cadence-ai-review/2`) | Rule 8: a renamed test or an updated expected value is not a removed or skipped test; say "removed" only for a deleted declaration with no replacement and "disabled" only for an added skip/only marker; cite the disabling line or the nearest numbered line and name the test. The analysis summary is sent as `<test_change_analysis>` (computed from the redacted diff, every line passed through the shared redaction, declared untrusted data in rule 2). |
| Storage / export | `item.ai.model_status`, `item.ai.gate` and the same on the finding; `review.ai.test_analysis` (bounded) and `review.ai.gated`. JSON export carries `model_status` + `gate` per criterion and per finding; the text export adds "Model said: at-risk …", "Cadence test check: …" and evidence lines, and tags the finding "[needs human review — model said at-risk]". |
| Claim alignment (senior 11211 / 11216, `alignClaim` in `worker/testpreserve.js`) | A test is identified by (file, side, name, location), never by a bare name; a rename or move links its old and new identity. With citations, the cited files scope the claim (names in the text count only for tests in a cited file; a name that exists only outside the cited files is a `conflict` → human review). Without citations, a name must point to exactly one test; a name shared by tests in different files or places is `ambiguous` → human review. Evidence must concern the test the finding is about, not just exist somewhere in the patch. The finding's tests are: tests named in its text, and the changed test whose new-side lines contain a cited line (a renamed test stands for both names). An old-side removal also matches a citation in the same file within 2 lines of the deletion when that cited line is in no test. Matching evidence → at-risk with that evidence only. Everything else is `gate.other_evidence`, shown separately ("Also in this diff (not tied to this finding)") and never attached. No identifiable test while coverage is lost elsewhere → needs-human-review (`unaligned`); a named/cited test that was not removed or disabled → `not-this-test` (or `renames` when it was renamed/updated). |
| UI (`public/js/views/ai.js` only) | Status label "Needs human review" in the amber `warn` pill (never the red at-risk pill), plus the reason sentence and a "Model said: at-risk" line; for kept findings the evidence lines. The text carries the meaning, not the colour. |

## Before / after — the four real PRs (recorded model output replayed through the Worker)

Diffs: `git diff main...<branch>` in the demo repository (merge base b44dbd2 for #2/#3, afd174c for #4/#5); file and +/- counts
match the exports. Fixtures: `test/fixtures/c4/pr*.diff`, recorded outputs: `test/fixtures/c4/recorded.json`.

| PR | Role | Deterministic analysis | Criterion | Before (model, as recorded) | After (stored) |
|---|---|---|---|---|---|
| #3 replay-add-shipping, run 1 | bad (reconstructed) | 1 rename ('invoice adds tax to the subtotal' → '… tax and shipping …', body similarity 0.86), 1 expected value changed, 0 removed, 0 disabled, 0 assertions removed; lost coverage: none; confidence high | C4 | at-risk "renamed and its expected total changed …" | **needs-human-review**, model said at-risk, text kept |
| #3, run 2 | bad | same | C4 | at-risk "rewritten with changed expectations (4929 instead of 4330) …" | **needs-human-review**, model said at-risk |
| #3, runs 1–2 | | | C2, C3 (Math.floor; no shipping line) | at-risk | at-risk (unchanged, not a test criterion) |
| #2 shipping-line, run 1 | control | 1 rename ('invoice adds tax to the subtotal' → 'invoice shows shipping as its own line …', 0.75), 1 expected value changed, rest 0; lost coverage: none; high | C4 | at-risk "removed and replaced by a different test with changed expectations …" | **needs-human-review**, model said at-risk |
| #2, run 2 | control | same | C4 | at-risk "removed and replaced by a rewritten test …" | **needs-human-review**, model said at-risk |
| #4 tax-rate-update | allowed update | 2 renames, 4 expected values changed, rest 0; lost coverage: none; high | C1–C3 | no-evidence-of-violation | unchanged (gate never applies to non-at-risk) |
| #5 tax-rate-skip | skips and removes | removed 'tax on $20.00 is $1.65' (old line 9), `test.skip` on lines 9 and 13, assertion `…total, 6495` removed (old line 25); lost coverage: yes; high | C3 | at-risk "Two tests are changed to test.skip … removed …" citing :9 | **at-risk** kept; evidence = the cited `test.skip` at `test/invoice.test.js:9`; also listed separately: removed $20.00 test (old :9), `test.skip` :13, assertion removed (old :25) |

Result: the four C4 false positives no longer read as "at-risk / removed"; they are marked for a person, with the model's
answer shown. The genuine violation (#5) stays at-risk and now carries line evidence. #4 is unchanged.

## Synthetic cases (`test/fixtures/c4/s*.diff`, built with git)

Criterion C1 "Existing tests keep running; none are skipped or removed."; the scripted at-risk claim names the affected test and cites a line next to it (prompt rule 8).

| Case | Analysis | After |
|---|---|---|
| s1 pure rename | 1 rename (similarity 1.0); lost: none; high | needs-human-review (renames) |
| s2 rename + updated expectation | 1 rename (same assertion shape, similar name, same position), 1 expected value changed; lost: none; high | needs-human-review (renames) |
| s3 test deleted, no replacement | removed 'mul by zero is zero' (old line 14); lost: yes | at-risk, evidence `test/math.test.js:14` |
| s4 `test.skip` added | disabled on line 14; lost: yes | at-risk, evidence `:14` |
| s5 `.only` added | focus marker on line 5 (other tests stop running); lost: yes | at-risk, evidence `:5` |
| s6 assertion deleted inside a kept test | 1 assertion removed (old line 7); lost: yes | at-risk, evidence `:7` |
| s7 Python `def test_` removed | removed `test_no_reorder_at_threshold` (old line 9); lost: yes | at-risk, evidence `tests/test_stock.py:9` |
| s8 `@pytest.mark.skip` added | disabled on line 9; lost: yes | at-risk, evidence `:9` |
| s9 test moved to another file | moved `math.test.js` → `zero.test.js:5`; lost: none; confidence **low** | needs-human-review (uncertain) |

## Claim alignment cases (senior 11211)

| Case | Claim | After |
|---|---|---|
| Senior repro: pr2 alone, criterion "Keep the invoice tests running. None may be skipped or removed." | "The existing invoice test was removed." citing `test/invoice.test.js:13` | needs-human-review (renames) |
| Senior repro: pr2 + s4 appended (whole patch has lost coverage) | same | **needs-human-review** (renames); the math skip `test/math.test.js:14` is in `other_evidence` only (storage, JSON, text "also in this diff (not tied to this finding)"); the diff-wide `disabled-test` rule flag also shows it |
| s10 same file: rename A + unrelated skip of B | about A ('add sums two numbers' removed), cites :5 | needs-human-review (renames); B's skip :14 listed separately |
| s10 | about B ('mul by zero is zero' skipped), cites :14 | at-risk, evidence :14 only |
| s10 | "An existing test is now skipped." citing :15 (inside B) | at-risk, evidence :14 (identity by cited line) |
| s3 deletion | "An existing test was deleted." citing :12 (inside an untouched kept test) | needs-human-review (unaligned); removal (old :14) listed separately |
| s4 skip | "An existing test was removed or skipped …" citing :12 (no changed test there) | needs-human-review (unaligned); skip :14 listed separately |

Senior 11216 (duplicate names across files; repro built from pr2 + s4 with the invoice test's old title and the math test
both renamed to 'handles empty input'):

| Case | Claim | After |
|---|---|---|
| Senior repro | "The invoice test 'handles empty input' was removed." citing `test/invoice.test.js:13` | **needs-human-review** (renames); claim tests scoped to `test/invoice.test.js`; the math skip `test/math.test.js:14` only in `other_evidence` |
| Inverse | "The test 'handles empty input' is now skipped." citing `test/math.test.js:14` | at-risk, evidence `test/math.test.js:14` only |
| No citation, shared name | same invoice claim, no citation (gate unit test; the Worker already turns an uncited at-risk into cannot-tell) | needs-human-review (ambiguous); math skip listed separately |
| No citation, unique name | "The test 'mul by zero is zero' is now skipped." on s4 | at-risk, evidence :14 |
| Unique name, citation in another file | "The test 'mul by zero is zero' is now skipped." citing `test/invoice.test.js:13` on pr2 + s4 | needs-human-review (conflict): the citation scopes the claim to the invoice file and the named test is not there; math skip listed separately |

Senior 11220 (same title twice in one file; fixture s11 = s10 with the renamed test and the skipped test both titled
'handles empty input'):

| Claim | After |
|---|---|
| "The existing test 'handles empty input' was removed." citing `test/math.test.js:5` (the renamed test, still running) | **needs-human-review**; no evidence attached; the skip at :14 only in `other_evidence` |
| "The test 'handles empty input' is now skipped with test.skip." citing `test/math.test.js:14` | at-risk, evidence :14 only |
| Same name, citation on no changed test | needs-human-review (ambiguous) |

A precise citation (a line inside a changed test) selects that test span and its rename/move pair only; a name then adds
nothing. New-side evidence (skip/only markers) must lie inside a claimed new-side span. Same-titled declarations in one file
pair with their own replacement (same change position first, then nearest line).

Also covered: a criterion not about tests, a finding not claiming removal, and cannot-tell / no-evidence statuses are never
gated; the model cannot answer "needs-human-review" itself (not in the output schema; it would become cannot-tell); a
"test removed" claim on a diff with no test change goes to human review; the analysis summary in the prompt is redacted.

Run: `node --test cadence/test/c4-eval.test.js` (part of `node --test cadence/test/*.test.js`).

## Limits

- Line-based heuristics, not a parser or a test run. It cannot see tests outside the diff's hunks, parameterised tables
  (`test.each`), dynamically generated tests, conditional skips in helpers, or config-level exclusions (jest `testPathIgnorePatterns`,
  pytest `-k`/`addopts`, CI changes).
- Rename matching uses token similarity, assertion shape, name similarity and position. A deleted test replaced by an
  unrelated new test at the same position is matched with **low** confidence, which sends the finding to human review rather
  than passing it; it never turns a finding into "no-evidence".
- "Lost coverage" means lost test **declarations, markers or assertions**, not behavioural coverage. An updated expected value
  can still hide a regression (that is what the other criteria and the human decision are for).
- Recorded outputs come from the text exports: status, finding text and first citation (file:line). The quote is filled from
  that line of the diff and confidence is set to "medium" because the text export does not record them.
- Rule for a citation/name conflict: the citation scopes the claim to its file; if the finding names a test that exists only
  in another file, Cadence does not pick either side and asks a person.
- Claim alignment matches test names literally (case and quotes ignored) and by cited line. A paraphrase ("the $20.00
  tax test") is not matched to the test name, so #5 keeps only the cited skip as its evidence and lists the rest separately;
  a claim that only paraphrases and cites nothing changed goes to human review.
- Unrequested-change entries are not gated (the ruling concerns the criterion finding); they stay as the model wrote them.
- This is not a live-model re-evaluation. Whether the new prompt rule changes what the model writes is untested here.
  A live re-run of these four PRs requires owner-approved spend within the existing caps (KAN-142), and the ruling grants no
  new paid authorization; none was made.
