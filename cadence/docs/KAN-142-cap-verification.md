# KAN-142: usage-cap verification (senior ruling 11423)

This verification is separate from the KAN-143 D5 evaluation. D5 is an isolated evaluation of review quality and
cannot validate the Worker's caps. Nothing here enables AI on shared staging or production.

## 1. Isolated simulation (done, fakes only)

Suite: `cadence/test/kan142-caps-isolated.test.js`. To reproduce: `cd cadence && node --test test/kan142-caps-isolated.test.js`.
Each test prints `# evidence ...` lines that give the admitted and refused counts, model calls and ledger totals.

**Real code under test:** the Worker entry (`worker/index.js` fetch) and the per-user Workspace Durable Objects.
The global `UsageLedger` Durable Object class and the Anthropic provider adapter are also the real ones.

**Fakes:**
- The DO runtime is in-memory storage. It has no workerd input or output gates, so requests interleave at every
  await. That is stricter than workerd.
- GitHub is faked (`ghfakes.js`).
- The model host is a counting fake inside the test process. Every request to `api.anthropic.com` is answered
  there, counted and attributed to a user. It is never sent.
- The key is the placeholder `fake-key-for-tests-only`.
- Any other host throws, and each test asserts that none was attempted.

| 11423 item | Test | Result |
|---|---|---|
| Two requests race for the last per-user slot | per-user race (two browser sessions of one user, cap 2, one slot left) | 1 admitted, 1 refused with `user_daily_reviews`. The refusal comes in the workspace while the winner's model call is in flight, so the refused request never reaches the global ledger or the model. 2 model calls in total. |
| Two users race for the last global slot | global race. The cap is set between one and two measured reservations. | 1 admitted, 1 refused with `global_daily_usd` and 0 model calls. The global total is checked after every ledger write and never exceeded the cap. Once the winner commits its actual cost, the loser fits. |
| Admitted calls and calls rejected before inference | every test | Every refusal leaves the model call count and the reservation count unchanged. |
| Retries | retries | A 429 followed by a success is 1 admitted run with 1 reservation, 2 model calls and 1 commit of the billed tokens. If every attempt fails (no billing), the reservation is released and the daily review count is not used. The 4th run of one review is refused with `ai_retry_limit` before any reservation or model call. |
| Unknown billing | timeout; lost commit | A timeout is not retried. It is charged at the per-call maximum, marked `estimated: true`, and counts against the allowance. A retry at the cap is refused before inference. If a commit is lost in transit, the whole reservation stays counted as pending, so another user is refused. After the 15-minute TTL the reservation is booked as spent, never freed. |
| Reset boundary | reset; monthly | A run admitted at 23:59:59.9 UTC holds the last slot while it is in flight. It is charged to the day it was admitted even though it settles after midnight. The per-user day resets at 00:00 UTC, and the service-wide month resets on the 1st. |
| Exhausted-allowance text | all refusals | HTTP 402, `cap_reached`, plus `cap` and `limit`. The exact texts are listed below the table. They contain no ids, keys or amounts, and the UI shows `error.message` as the toast. |
| Counters persist | per-user race; ledger burst | The Workspace and UsageLedger DOs are evicted (memory gone, storage kept). After that, `GET /api/ai` reports the same usage and the next run is still refused. A rebuilt UsageLedger reports identical totals. |
| Burst | ledger burst | 10 concurrent reservations for one user's last slot admit 1. 10 users competing for the last global slot also admit 1. Storage yields on every get and put. |

The exact exhausted-allowance texts:
- "AI review blocked: your daily AI review cap is reached."
- "AI review blocked: your daily AI spending cap is reached."
- "AI review blocked: the service-wide daily AI spending cap is reached."
- "AI review blocked: the service-wide monthly AI spending cap is reached."

**Mutation check:** each of five single-line breaks was run against the suite and reverted. Each one fails at least
one test:
- removing the ledger mutex
- skipping the workspace review-count check
- not charging timeouts
- freeing expired reservations
- ignoring pending reservations in the global total

**No runtime change was needed.** No bug was found.

## 2. What the simulation does not prove (a live check is needed)

- **workerd itself:** real DO input and output gates, eviction timing, and that `USAGE` resolves to a single
  global instance in the deployed environment.
- **Deployed configuration:** that the deployed environment's caps are the approved values, that the UsageLedger
  DO reads the same caps, and that `CADENCE_BETA_NO_AI` and `AI_APPROVED` behave as expected there.
- **Real provider behaviour:** whether the usage it reports matches the invoice; whether a timed-out or aborted
  call is billed; how it actually behaves on 429 and 5xx.
- **Real end-to-end latency:** whether the reservation TTL (15 min) exceeds the real worst-case run time.

## 3. Plan for a live environment check (NOT authorized, needs separate approval)

This is to run only after an explicit owner and senior go for this exercise, in an environment chosen for it.
Shared staging and production stay AI-off unless that go says otherwise.

1. Use an isolated deploy with tiny caps, for example a user daily limit of 2 reviews and $0.10, a global daily
   limit of $0.15 and a global monthly limit of $0.30, with an owner-controlled key.
2. Cap the whole exercise's spend in advance, for example $0.50, on the provider side.
3. Run one AI review to confirm that the reservation and the commit appear in `GET /api/ai`.
4. Send two concurrent requests for the last per-user slot, then two users for the last global slot. Expect one
   admission each, and record the 402 texts.
5. Check the provider console: the number of billed calls must equal the number of admitted runs.
6. Restart (redeploy) the Worker, then run step 3's check again to confirm that the counters persisted.
7. Turn AI off again and confirm that `GET /api/ai` reports it disabled.

Record the evidence on KAN-142. Do not run paid concurrency or load tests beyond these few calls.
