# KAN-107 10920: seed infra_error with an empty reason

Diagnostic proposal. It does not claim a cause for the CI failure and does not call it a flake.

## The preserved failure

| | |
|---|---|
| Commit | `main` 9326980 |
| CI run | 46203986107, job `integration` (Ubuntu 24.04, Node v22.23.5, Docker 28.0.4) |
| Test | `test/integration/qb02-sandbox-pipeline.test.js:311` "QB-16: executed checks fail a regression the judge would have approved" |
| Finished | 2026-11-29T00:01:46Z, after 32.4 s (32402.9 ms) |
| Assertion | `r.status` `'setup_failed'` !== `'completed'`, message `{"reason":"seed infra_error: "}` |
| Rest of the job | 90 of 91 integration tests passed. The tests before and after it (QB-22 review, KAN-16 review) passed in 12.9 s and 15.0 s |

The log has nothing else about this test. The assertion message prints only `r.reason`, not
`r.sandbox.stages.seed`. That object held the stage's own reason, but it was not printed and the job kept no
artifact of it.

## Why the reason was empty (code path, confirmed)

`lib/sandbox/pipeline.js` (before the fix):

```js
return finish('setup_failed', `seed ${seeded.stage.state}: ${seeded.error || seeded.stage.stderr.slice(-300)}`);
```

For an `infra_error`, the run reason dropped `seeded.stage.reason` (`create failed: …`, `container state
unavailable`, `container not exited (…)`, `start gate: …`) and kept only the container's stderr. An infrastructure
failure usually leaves that empty. `runStage` kept no exit code or signal for the Docker CLI command that failed.
The red test reproduces exactly `seed infra_error: ` through the real `runStage` and `ws.seed` code.

Two more defects were found on the same path:

- `create failed: ${stderr || 'timeout'}`: when `docker create` printed nothing, the reason said "timeout"
  even if nothing had timed out. That is an invented cause.
- When stderr was not empty, it went into the reason unfiltered: home paths, token-like strings and env lines
  (red case `create-leaky`).

## Hypotheses for run 46203986107 (unconfirmed)

The stage's own reason is lost, so none of these can be confirmed or ruled out from the log. In `runStage`, the
`infra_error` paths whose run reason is empty when the container's stderr is empty are:

1. **The start gate failed.** On Linux CI the OOM observer gates the stage. `waitRunning` gives up after
   `GATE_READY_MS` = 30 s, giving "the container did not start within the gate limit". The container may also have
   ended before reaching the gate. `docker start -a` then usually has no stderr.
2. **`docker create` timed out**, at the 30 s `DEFAULT_OP_TIMEOUT_MS`. The stderr is empty, so the old reason was
   "create failed: timeout", but the run reason shows stderr only, which was empty.
3. **`docker create` failed fast with empty stderr**, or the Docker CLI was killed by a signal.
4. **The container state could not be read.** `docker inspect` failed or timed out (30 s) after `start -a`,
   giving "container state unavailable".
5. **The container had not exited** after kill and wait, giving "container not exited (status …)".

Any of these could have come from either seed container (`-seed-read` or `-seed`), and the old reason did not say
which one.

The timing is only a hint. The test took 32.4 s, while its neighbours took 13 to 15 s and a seed failure ends the run
early. That fits one of the 30 s bounds (H1, H2 or H4) being reached. It does not tell them apart, and it does not
rule out H3 or H5 combined with slow setup.

Not a candidate: a thrown error (a non-Error value, an empty message, a Docker API object). A throw from `ws.seed`
reaches the outer catch and reads `error: …` or `<code>: …`, not `seed infra_error: …`. The fix covers that path
too, because it could also be empty (`EPIPE: `, `error: undefined`).

## What the fix records

- `runStage` attaches `infra` to every `infra_error` result. It holds `category` (`create_failed`,
  `create_timeout`, `start_gate`, `state_unavailable`, `not_exited`, or `unknown`), `exit_code`, `signal`,
  `timed_out` and `spawn_error` for the Docker CLI command involved (`create`, or `start -a`), plus `stage` (the
  container name, which shows `seed-read` or `seed`) and a sanitized `detail`. For `state_unavailable` it runs one
  more `docker inspect` to keep Docker's own answer.
- `sandbox.stages.seed.infra` keeps that record in the run result.
- The seed run reason (`seedFailureReason`) is never empty. Example:
  `seed infra_error: category=create_failed exit=125 signal=none stage=<run>-seed-read: create failed: no output (exit 125, signal none)`.
  With no evidence it reads `category=unknown exit=unknown signal=none`.
- `create failed:` no longer says "timeout" unless the command timed out.
- `thrownReason` builds the outer-catch and supervisor-start reasons. An empty-message Error, a non-Error value,
  `undefined` and a Docker API object (`statusCode` + `json.message`) each get a category, plus exit, signal and
  HTTP status where present.
- Sanitizing (`lib/sandbox/failure-reason.js` `sanitizeDetail`) removes this host's home directory and any
  `/home/<u>`, `/Users/<u>`, `/root` or `C:\Users\<u>` path. It redacts token-shaped strings (`sk-…`, `ghp_…`, AWS
  keys, JWTs, long mixed opaque strings), named credentials (`token=`, `Authorization: Bearer …`) and whole
  `KEY=value` env lines. Hex ids and digests are kept. Text is capped at 300 characters, keeping the tail.

There are no retries, and no path's outcome or status changed. A seed infra_error is still `setup_failed`, and a
throw is still `infra_error`.

## What this does not prove

- It does not say why run 46203986107 failed. The original red result stands. The next occurrence will carry the
  category, exit code or signal, and sub-stage, which should tell H1 to H5 apart.
- The tests use a stand-in Docker CLI (`test/helpers/fake-docker-gate.js`). They show that the evidence is recorded
  and sanitized for these failure shapes. They do not show that real Docker 28 produces these shapes.
- The sanitizer works by pattern. It catches the shapes listed above, not every possible secret format.
- The integration assertion still prints only `r.reason`. That is now enough to classify the failure, but the
  full `sandbox.stages.seed` record is still not printed.
