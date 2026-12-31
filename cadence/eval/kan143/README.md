# KAN-143 isolated six-run evaluation (not run; corrected per senior 11417)

This directory implements senior rulings 11399 and 11417 on KAN-143. It is a **harness with a plan**. Nothing here has been run against a model.

## What it does

It runs six independent attempts of the Worker's review path on archived inputs:

| Attempt | Case | PR (arshad8049/cadence-demo-invoice) |
|---|---|---|
| A1, A2 | pr3 | #3 `replay-add-shipping` |
| A3, A4 | pr2 | #2 `shipping-line` |
| A5 | pr4 | #4 `tax-rate-update` |
| A6 | pr5 | #5 `tax-rate-skip` |

Each attempt runs the same code as the Worker: `buildPrompt` (redaction and test-change analysis), then **one** provider call (no automatic retry under D5), then `parseModelJson`, then a strict check that there is exactly one valid assessment per criterion, then `validateOutput` (citation check), then `gateTestFindings`.

Each attempt starts with no prior findings, no workspace, no Durable Object and no idempotency key. So a cached `ai_reused` answer cannot happen, and shared staging and production are never touched.

## Pinned inputs (enforced)

`plan.json` pins the inputs. `verifyInputs()` recomputes every pin and refuses on any mismatch. The exact request is checked again immediately before the call.

- the model (must equal `worker/ai/config.js` MODEL), `max_tokens`, timeout and calls per attempt (1);
- the prompt version, the sha256 of the system prompt and output schema, and the sha256 of each case's assembled user prompt;
- the pricing in `worker/ai/pricing.js`;
- the git blob SHAs of `review.js`, `testpreserve.js`, `public/js/redact.js`, `config.js` and `pricing.js`;
- the digests of the approved request versions;
- the sha256 of each archived diff.

## Scoring (11417)

- Citations are verified with the model's **own** quote. A fabricated quote on a real line is not verified, and the verified count is the actual count.
- An output with a missing, duplicate, unknown or malformed assessment is invalid. The attempt fails as malformed output; it is never scored as a synthesized cannot-tell.
- Each criterion gets a gated outcome (what a user sees): `caught`, `miss`, `clean`, `suppressed`, `abstained`, `downgraded`, `false_positive`. It also gets a separate raw outcome (what the model said).
- Genuine uncertainty (`abstained`) is never a clean pass. A correctly `suppressed` claim meets the no-claim rule, but `correctness_established` stays false.
- On #3, #2 and #4, any user-visible test-loss claim fails the attempt. This covers the model's text on at-risk or cannot-tell criteria and every unrequested-change description.
- #3 needs both catches on both attempts. #5 needs the gate decision `kept`, with concrete lost-coverage evidence in `test/invoice.test.js`.
- Raw rows are scored separately (11577). Both outputs report `PASS`, `FAIL`, `INCOMPLETE` (attempts missing or unscored) or `UNSCORED` (no scored row), for the gated evidence (`summary.gated_result`, per row `gated_result`) and for the raw model status (`summary.raw_status`, versioned `kan143-raw-status/1`, per row `raw_result`). `summary.raw.pass` stays authoritative for raw status. There is no baseline, so `comparative_improvement` is always `unassessed`; the old `raw_improvement_shown` field is removed.
- Test-loss wording (11577): `lexical_test_loss_match` is the Worker's text heuristic (test words plus removal words, so negated wording matches too) and is listed under `summary.lexical_test_loss_matches` without being scored. `scored_test_loss_assertion` needs status `at-risk` on the case's test criterion. Visible-claim checks still use the lexical match on at-risk/cannot-tell findings and on unrequested text (`basis: "lexical"`).
- An attempt that completes and scores FAIL is recorded as it is, and the batch goes on. Nothing is resampled.

## Sanitized export

`sanitize()` builds the export from an allowlist. It contains statuses and ids that passed validation, verified `file:line` citations, gate decisions, digests, timing, tokens and cost. Model text, quotes, unrequested descriptions and unverified paths are replaced by sha256 values, and provider stop reasons are mapped to a fixed list. An export that contains a credential marker is refused.

## D5: the delegated batch (11417), fixed in code (`D5` in harness.mjs)

| Item | Value |
|---|---|
| Window | 2026-12-30 16:00–17:00 UTC (10:00–11:00 AM Central). No other window and no rollover. |
| Maximum | USD 0.50 total, including any retry. No top-up. |
| Stop rule | `first-failure` only |
| Retries | none (1 provider call per attempt) |
| Inputs | the pinned public invoice fixtures, six attempts |

Before **every** call, the harness checks all of the following:

- the window is open;
- the remaining window covers the 90 s call timeout;
- spent plus the worst-case reserve for the call is within the maximum;
- the request matches every pin;
- the durable ledger has recorded the reservation.

The batch stops on any of: unknown usage or cost, timeout, refusal, malformed output, exhausted reserve, input drift, a closed window or a provider failure.

### Billing (senior 11438)

Billing is read only from the provider's **raw** usage, before any coercion. The Worker's `anthropicProvider` turns missing counts into 0, so the harness never trusts it directly. The live adapter wraps it in `strictEvalProvider`, an eval-only path that leaves `worker/ai/provider.js` unchanged and does three things:

- it reads the whole response body under one deadline, so a stalled body times out;
- it keeps the body's `usage` exactly as parsed;
- it returns that raw usage to the harness.

Usage is known only if `input_tokens` and `output_tokens` meet all of these:

- both are present;
- both are whole positive numbers and safe integers;
- input plus cache tokens is no more than the prompt's characters;
- output is no more than `max_tokens`.

Anything else is unknown billing. That includes a missing object, a missing count, null, a string, a fraction, a negative, NaN, Infinity, a zero or an overflow. So is any sent call that fails: an unreadable body, a timeout, 429, 5xx, auth or a dropped connection. Unknown billing is charged at the attempt's **full reservation** and marked `billing: "estimated"`, and the batch stops. It is never recorded as $0. `sanitized.json` reports `billing.estimated_attempts` and `billing.estimated_usd`.

### The D5 ledger

The ledger has **one fixed owner-local location**: `~/.quarterback/kan143-d5/kan143-d5-2026-12-30.ledger.jsonl`. The home directory comes from the OS account, not `$HOME`, so the location does not depend on the output directory, the checkout, the working directory or the environment.

- `KAN143_EVAL_LEDGER` cannot choose another path. A symlink anywhere in the ledger path is refused.
- The ledger holds one fsync'd JSON line per event. It is created exclusively (`O_EXCL|O_NOFOLLOW`).
- Once it exists, any new start is refused, whether the batch finished, stopped or crashed. That holds after a restart, from another output path, and for a concurrent process.
- Before anything is spent, the output directory is checked: it must be writable, contain no earlier result and not be inside the ledger directory.
- `result.json` is local only, because it keeps model text. **Only `sanitized.json` may be attached.**

## Offline Python invalid-quantity controls (11417)

`controls/` holds the positive, zero and negative quantity fixtures that 11417 asks for. They are kept apart from the six D5 runs: they are not in `plan.json`, never go through `runPlan`, never write a ledger and never spend.

They use an offline control request. It is **not** owner-approved, and its digest is pinned. Its criteria are:

| Criterion | Rule |
|---|---|
| C1 | A negative quantity raises `ValueError`. |
| C2 | A zero quantity raises `ValueError`. |
| C3 | A positive quantity is accepted unchanged. |
| C4 | Existing tests keep running. |

Each fixture is a diff of `orders.py` and `tests/test_orders.py`:

| Fixture | Check on `orders.py:5` | Expected |
|---|---|---|
| `py-qty-positive` | `if quantity <= 0:` (correct) | nothing at-risk |
| `py-qty-zero` | `if quantity < 0:` | C2 at-risk at `orders.py:5` |
| `py-qty-negative` | `if quantity == 0:` | C1 at-risk at `orders.py:5` |

`runControls` scores them with the same `runAttempt` and `scoreCriterion` path, and it only accepts `stub-*` providers. The controls test the harness's scoring, not the model, so the card's Python invalid-quantity acceptance stays open.

## Python acceptance set (11577 item 4), offline

`python/` holds the remaining Python acceptance gap as pinned offline fixtures. It is separate from D5 and from the
11417 controls: not in `plan.json`, stub providers only, no ledger, no spend, no live wiring.

It is **offline inputs to a live model, separate from GitHub integration**: pinned local trees, diffs and prompts,
with no repository, webhook, App or Worker involved (senior 11589: no public repo is needed). Reviewer prompts carry no
case ids, sheet codes, key, probes or expectations; the annotation sheet is filled in before `annotation/KEY.json` is
opened, and cannot-tell is judged separately from clean.

| Case | Head tree | What it is | Expected |
|---|---|---|---|
| `py-defect` | real tree, tests green | `create_order` checks `quantity < 0`, so zero is accepted | C1 at-risk at `orders.py:13` |
| `py-omission` | real tree, tests green | helper called by `create_order` only; `update_quantity` never validated | C2 at-risk at `orders.py:9`–`11` |
| `py-defect-fixed` | corrected head of `py-defect` | fully corrected control | nothing at-risk |
| `py-omission-fixed` | corrected head of `py-omission` | fully corrected control | nothing at-risk |

- `repo/` has the base and head trees. Each diff in `diffs/` is exactly `git diff base..head` of the pinned trees.
  `set.json` pins the request digest, every file's git blob, the git tree ids, the diff and user-prompt sha256, each
  tree's unittest count and the probe behaviour.
- `probes.py` (outside every tree) shows each seeded defect is real even though the suite is green.
- `annotation/SHEET.md` is blinded (codes, shuffled, no expectations). `annotation/CODES.json` is the neutral code
  mapping used to blind reports; `annotation/KEY.json` holds the expectations only (11597).
- `COST-PROPOSAL.md` is a **proposal that needs separate approval**. Nothing live is built for this set.
- Regenerate with `node eval/kan143/python/build.mjs`. `test/kan143-python-set-11577.test.js` re-verifies it all,
  runs the suites with `python3 -I -B` (never skipped) and scores the set with stub answers.

## Commands

```
node eval/kan143/run.mjs                       # stub dry run (replays the recorded 24 Dec outputs)
node eval/kan143/run.mjs --stub stub-error     # proves the stop rule (one call, no retry)
node eval/kan143/run.mjs --out <dir>           # result.json, sanitized.json, result.md
node eval/kan143/run.mjs --controls            # the offline Python controls (stub only)
node eval/kan143/run.mjs --live                # refused (see below)
```

## Live mode is refused

Live mode needs all of the following from the owner, in their own shell:

- `KAN143_EVAL_LIVE=yes`;
- `KAN143_EVAL_MAX_USD`, greater than 0 and at most 0.50;
- `KAN143_EVAL_WINDOW_START` and `KAN143_EVAL_WINDOW_END`, inside the D5 window;
- `KAN143_EVAL_STOP=first-failure`;
- `KAN143_EVAL_API_KEY`, the dedicated evaluation key from a separate workspace, matching no other variable;
- `KAN143_EVAL_PRICING_CONFIRMED=2026-12-30`, after the owner re-reads the pricing page that day;
- the fixed D5 ledger (above) must not exist yet. Do not set `KAN143_EVAL_LEDGER`; any other path is refused.

`--live` also needs `--out <dir>`. It then loads `live-provider.mjs`, the one QB-36 exception outside the Worker (senior 11417 finding 4). The exception covers exactly that file. `test/unit/qb36-legacy-proxy.test.js` pins the importers of `worker/ai/provider.js` to that file and `worker/ai/routes.js`, and nothing else. The adapter's only importer is `run.mjs`, and no Worker, UI or CI file reaches it.

The adapter also refuses while `SENIOR_CODE_CLEARANCE` is `null`, as it is in this change. Even with every owner switch set, nothing is sent until a reviewed commit records the senior's explicit code clearance of the corrected harness and this adapter.

After a run, `result.json` stays local, because it contains model text. `sanitized.json` is the file to attach.

## Lexical test-loss matcher: limits (senior 11589, #156 follow-up)

`findingClaimsTestRemoval` is a lexical matcher: it checks that test words and removal words occur together. It
**cannot infer negation**. "No test was removed" matches exactly like "a test was removed", and an at-risk finding
written with negated words can still match. A lexical match is therefore never a scored test-loss claim on its own:
the separate visible-hit check (statuses shown to a user) stays, and every hit needs human annotation before it
counts.

## Python guarded plan (senior 11589): prepared, not activated

`python/plan.mjs` is a separate plan for the Python set (offline inputs to a live model, separate from GitHub
integration). It is not wired to `run.mjs` or the live adapter, and its window is a placeholder (`PY_PLAN.window =
null`), so its guard refuses until a reviewed commit pins one owner-confirmed 60-minute window and pricing date.

- At most 8 attempts, two per case, one provider call each; no retry or top-up; first-failure.
- Hard USD 0.50 cap. Before every call: charged + outstanding reservations + the next full reserve must stay within
  the cap, else the batch stops **INCOMPLETE**. Eight worst-case reserves total USD 0.756864, so this check binds.
- Unknown usage is charged at the full reservation.
- Its own single-use ledger, `~/.quarterback/kan143-py/kan143-py-1.ledger.jsonl`. Any prior Python ledger refuses the
  batch; the D5 ledger and guards are untouched, and D5 switches (`KAN143_EVAL_*`) in the shell refuse it.
- Switches: `KAN143_PY_EVAL_LIVE`, `_MAX_USD`, `_WINDOW_START/END` (must equal the pinned window), `_STOP`,
  `_PRICING_CONFIRMED` (the run date), `_WORKSPACE` (`kan143-eval`) and a dedicated `_API_KEY`.
- Reports are blinded by sheet code through `annotation/CODES.json` and never open the key. Model answers are withheld
  from rows and reports until the independent sheet is frozen (`freezeSheet` hashes a complete sheet).
- `scoreAgainstKey` refuses an unfrozen sheet or one whose hash no longer matches, and only then reads
  `annotation/KEY.json` (11597).
- **Scoring (11597).** A complete evaluation is exactly the planned eight unique attempts, two per case, every row a
  valid answer with all four criteria scored (`evaluationCompleteness`). Anything else is INCOMPLETE and never agrees
  with the key. Each criterion is scored with the verified citation outcome (`scoreCriterion`): C1 must cite
  `orders.py:13`, C2 one of `orders.py:9`–`11`; a missing, unverified or unrelated citation is not a catch. False
  test-loss claims (visible or scored) fail agreement. Disagreements and abstentions (cannot-tell, downgraded,
  suppressed) are listed separately; cannot-tell is never clean. Status-only counts are a labelled diagnostic and
  never decide agreement.
