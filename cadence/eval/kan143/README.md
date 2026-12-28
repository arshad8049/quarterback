# KAN-143 isolated six-run evaluation (plan; do not run until D5)

This directory implements senior ruling 11399 on KAN-143. It is a **plan with a harness**. Nothing here has been run against a model.

## What it does

It runs six independent attempts of the Worker's review path on archived inputs:

| Attempt | Case | PR (arshad8049/cadence-demo-invoice) |
|---|---|---|
| A1, A2 | pr3 | #3 `replay-add-shipping` |
| A3, A4 | pr2 | #2 `shipping-line` |
| A5 | pr4 | #4 `tax-rate-update` |
| A6 | pr5 | #5 `tax-rate-skip` |

Each attempt runs the same code as the Worker: `buildPrompt` (redaction and test-change analysis), then the provider, then `parseModelJson` (with the one retry from `routes.js`), then `validateOutput` (citation check), then `gateTestFindings`.

Each attempt starts with no prior findings, no workspace, no Durable Object and no idempotency key. So a cached `ai_reused` answer cannot happen, and shared staging and production are never touched.

## Pinned inputs

`plan.json` pins the inputs. `verifyInputs()` recomputes every pin, and live mode refuses to start on any mismatch:

- the model, `max_tokens`, timeout and the number of calls per attempt;
- the prompt version, and the sha256 of the system prompt, output schema and each case's user prompt;
- the git blob SHAs of `review.js`, `testpreserve.js`, `public/js/redact.js`, `config.js` and `pricing.js`;
- the digests of the approved request versions;
- the sha256 of each archived diff.

Each archived diff is byte-identical to GitHub's `merge-base...head` diff. Invoice #2 has moved from 5ce418a to 76f18e4, but the commits in between change no files, so its diff is unchanged.

## Commands

```
node eval/kan143/run.mjs                       # stub dry run (replays the recorded 24 Dec outputs)
node eval/kan143/run.mjs --stub stub-error     # proves the stop rule
node eval/kan143/run.mjs --out <dir>           # result.json, sanitized.json, result.md
node eval/kan143/run.mjs --live                # refused (see below)
```

## Live mode is refused

Live mode needs all of the following from the owner (D5):

- `KAN143_EVAL_LIVE=yes`;
- `KAN143_EVAL_MAX_USD`, the maximum total spend: greater than 0 and at most the harness ceiling of $2;
- `KAN143_EVAL_WINDOW_START` and `KAN143_EVAL_WINDOW_END`, as ISO times;
- `KAN143_EVAL_STOP`, either `first-failure` or `cap-only`;
- `ANTHROPIC_API_KEY` set in the owner's own shell.

Even with all of these set, this PR stops before sending anything. The live provider is not wired, because `test/unit/qb36-legacy-proxy.test.js` lets only `worker/ai/routes.js` import the paid provider. Wiring it needs a senior-approved, narrow QB-36 exception at D5.

## Spend control

Before each attempt, the harness reserves the worst case for that attempt:

- each call's input is priced at one token per prompt character;
- each call's output is priced at the full 8000 `max_tokens`;
- that cost is multiplied by the 2 calls an attempt may make.

The harness stops before any attempt that would take spent plus reserve over `KAN143_EVAL_MAX_USD`.
