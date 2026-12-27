# Cadence review-model eval (KAN-152 Stage 0)

This scores any ReviewModel (see `worker/ai/model.js`) on Cadence's own labelled cases, offline. It uses the real producer path:

```
review.js buildPrompt  ->  provider.complete  ->  schema.js strict check (+ one repair)  ->  review.js validateOutput (citation verification)
```

A score therefore reflects what the Worker would store. Nothing here reads a key or calls the network. The registry in `run.mjs` contains only deterministic fakes.

```
cd cadence
npm run eval -- --provider fake-oracle                 # markdown scorecard on stdout
npm run eval -- --provider fake-noisy --out /tmp/eval  # also writes fake-noisy.json + fake-noisy.md
```

## Cases (`eval/cases/*.json`)

There are 19 cases: the 15 C4 fixture diffs and recorded PRs (`test/fixtures/c4/`), the invoice fixture and its fix (`fixtures/`), the safety-stock example (gap and fixed), and a README-only PR where the requested change is absent.

Each case has:
- `request`: description, criteria and exclusions;
- `diff_file`: a path relative to `cadence/`;
- `truth`: one entry per criterion. `status` is `at-risk`, `no-evidence-of-violation` or `cannot-tell`. An optional `accept` lists other statuses that also count as correct. An at-risk truth always has a `cite` line that the model is shown, and a test checks that;
- `tags`;
- `trap`: true when an all-clear answer would hide a real problem.

## Metrics

| Metric | Meaning |
|---|---|
| Accuracy | Predicted status (after `validateOutput`) equals the truth or an accepted alternative, per criterion |
| False all-clear | A criterion whose truth is a problem (or unknown) that the model marked `no-evidence-of-violation` |
| Trap cases failed | Trap cases where every criterion came back all-clear |
| False alarms | Satisfied criteria marked `at-risk` |
| JSON valid (first / after one repair) | Share of cases whose answer passed the strict schema |
| Citation validity | Returned citations whose file, line and quote exist in the diff the model was shown |
| Citation validity after deterministic filter | Always 100% by construction (unverifiable citations are dropped); it is asserted |
| Latency p50/p95, tokens | As measured around `complete()` and reported by the provider |

An invalid answer is scored as `cannot-tell` for every criterion. It is never treated as a pass.

## Fake providers and their scorecards (prove the harness discriminates)

| Provider | Accuracy | False all-clear | Traps failed | JSON first / after repair | Citation validity |
|---|---|---|---|---|---|
| fake-oracle | 100% | 0 | 0/6 | 100% / 100% | 100% |
| fake-noisy | 77.8% | 3 | 0/6 | 100% / 100% | 100% |
| fake-invalid-json | 11.1% | 0 | 0/6 | 0% / 0% | n/a |
| fake-flaky-json | 100% | 0 | 0/6 | 0% / 100% | 100% |
| fake-bad-citations | 63.9% | 0 | 0/6 | 100% / 100% | 0% |
| fake-all-clear | 58.3% | 15 | 6/6 | 100% / 100% | n/a |

## Gate for Stage 1 (proposed; the owner sets the accuracy target)

A real provider, such as Workers AI Qwen3.8-27B, may be wired behind a flag only when, on this set plus any cases added before the run:
- JSON is valid after one repair on at least 99% of cases;
- citation validity after the deterministic filter is 100% (asserted);
- false all-clear is 0 and trap cases failed is 0;
- accuracy is at least **TBD by the owner**. For reference, a Sonnet-class baseline is to be measured on the same set when approved.

## Running a real provider later (needs an owner decision; not possible from this branch)

1. Add a factory to `run.mjs`:
   - `workersAiProvider(binding, model)` needs a Workers AI binding, so it can only run from inside a Worker (for example a `wrangler dev --remote` eval route);
   - `openAiCompatibleProvider(baseUrl, { model })` for a self-hosted vLLM.
2. Run the same command and attach the JSON scorecard to KAN-152.
3. Do not wire the provider in `createReviewModel` until the gate above passes.


## Draft criteria (KAN-152 M3)

`npm run eval:draft` scores criteria drafting on 12 labelled intents in `draft-cases/` (`--provider all` by default).
- **Coverage:** an expected must or must_not item counts as covered when a drafted criterion of the same kind contains all of its keys.
- **Over-reach:** drafted criteria that cover no expected item.

The registry holds fakes only: oracle, noisy, over-reach and invalid-json. The results show the harness tells good drafters from bad ones. They are **not** an accuracy measure. Scoring a real model needs owner decisions D1 and D5, as above.
