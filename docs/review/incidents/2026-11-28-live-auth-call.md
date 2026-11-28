# Incident 2026-11-28: an offline check made one live call on the owner's subscription

**Status:** fixed on branch `qb-offline-credential-guard` (tests first, then the fix). Disclosed in Jira KAN-44, comment 10899.
**Severity:** a safety failure. One unintended live model call on the owner's own Claude subscription. No credential was disclosed, copied out or changed, and nothing was left running.

## Owner's requirement (verbatim)

> "A reminder in agent instructions is not enough. Offline tests must be unable to reach my real credentials or make live calls. Add a regression test proving that separation, and preserve the incident details."

## Timeline (2026-11-28)

1. A junior agent was asked to confirm, **offline**, how QB routes authentication.
2. It ran a `node -e` one-off that called `credentialsForRun` (lib/sandbox/auth.js) directly. The only credential-like variable it set was a dummy `ANTHROPIC_AUTH_TOKEN`.
3. `ANTHROPIC_AUTH_TOKEN` is not a Mode K variable (Mode K is `ANTHROPIC_API_KEY` or `CLAUDE_CODE_OAUTH_TOKEN`), so the call fell through to Mode S.
4. The owner's Mac has the real Docker volume `qb-claude-auth`, which holds the owner's subscription login. The "logged in?" check passed.
5. The default pre-run refresh started a clean auth container and made **one real** `claude -p "Reply with exactly OK." --max-turns 1` call using that login.
6. The call ended in `AUTH_REFRESH_REQUIRED`, because the stored login expires before the stage deadline plus margin. So no credential was copied into a run volume.
7. The agent reported the call itself. It confirmed that no containers were left and disclosed it in KAN-44 10899.

## Cause (code path at the base, origin/main a0d77cd)

- `lib/sandbox/auth.js:150-151`: the `refresh` parameter of `credentialsForRun` defaulted to the **live** call, `authContainer(..., '-p "Reply with exactly OK." --max-turns 1')`. Every caller that did not inject `refresh` got it: a library import, a script, a test or an agent's `node -e`.
- `lib/sandbox/auth.js:153-155`: only `ANTHROPIC_API_KEY` and `CLAUDE_CODE_OAUTH_TOKEN` select Mode K. Anything else, including a dummy `ANTHROPIC_AUTH_TOKEN`, falls through to Mode S.
- `lib/sandbox/auth.js:157` → `:68`: `authVolumeExists()` ran `docker volume inspect qb-claude-auth` against the **real** daemon.
- `lib/sandbox/auth.js:162` → `:71-89`: the refresh ran `docker run ... -v qb-claude-auth:/auth ... exec claude -p ...` (`:79`, `:84`).
- `lib/sandbox/docker.js:16`: the Docker binary is `QB_DOCKER_BIN || 'docker'`. With no fake set, that is the real Docker.
- Nothing mechanical told an offline check apart from a real CLI run. The only protection was a written instruction to agents.

## Impact

- One live single-turn `claude -p` call on the owner's subscription, made without the owner's consent for that call.
- The stored login in `qb-claude-auth` was used by the official binary inside QB's clean auth container. QB's Node process never read it, and it was not printed or copied out. The run stopped at `AUTH_REFRESH_REQUIRED`, before the per-run copy.
- No containers, networks or volumes were left behind.

## Detection

The agent that made the call reported it itself, and it was disclosed in Jira KAN-44 10899. No automated control detected or prevented it. That is the gap this fix closes.

## Fix: a mechanical guard, not an instruction

There are two independent layers. Either one alone would have stopped the incident.

1. **Offline mode (`QB_OFFLINE=1`).**
   - `test/helpers/preload-offline.js` sets it. `npm test` and `npm run test:ci` load that preload into the test runner (package.json), so every test file and every child process inherits it.
   - In offline mode, `lib/offline.js` refuses each of the following **before any process starts**, with code `OFFLINE_LIVE_CALL_BLOCKED`:
     - in lib/proc.js (`run`, `runBounded`, `spawnDetached`), any `docker` or `claude` binary, by name or by a path that resolves to one;
     - in lib/sandbox/docker.js (`rawOp`, `runStage`) and in the interactive login (`authContainer`), the configured Docker binary itself, whatever its name;
     - in lib/sandbox/auth.js, the Mode S live refresh, even when a CLI opted in.
   - Declared fakes keep working. A declared fake is an absolute path that resolves inside the OS temp directory or this repository's `test/` directory. Every existing stand-in (`QB_DOCKER_BIN`) is written there, and no real install is.
   - Two direct spawns that bypass lib/proc.js are guarded too: `scripts/kan65-replay.js` and the probes in `bench/experiment.js`.
2. **An explicit opt-in for live credentials.**
   - The default (live) Mode S refresh in `credentialsForRun` now runs only if the process called `allowLiveCredentials(entry)`.
   - The grant lives in the process only. It is never read from the environment, a file or a flag, so nothing inherits it.
   - Only `qb.js` calls it, and only when it is the main program (`require.main === module`), just before a `qb "<request>"` run.
   - Without the grant, `credentialsForRun` throws `LIVE_CREDENTIALS_NOT_ALLOWED` before it looks at the volume, even outside offline mode. This covers a library import, a script, an agent's `node -e` and a test.
   - An injected `refresh` (the test seam) is not live, so it needs no grant. In offline mode its Docker calls still reach only a declared fake.

**Unchanged:**
- Mode K (`ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN`) is checked first and needs no opt-in.
- A user's normal `qb "<request>" --agent claude-code` run holds the grant and behaves exactly as before.

## Regression tests

`test/unit/offline-credential-guard.test.js`. Every case runs in a child process that can reach only recording fakes (`test/helpers/recording-fakes.js`): a fake `docker` and `claude` first on PATH, a fake `QB_DOCKER_BIN` and a dummy volume name. All values are dummies.

- **(i) Offline mode under the test preload.**
  - `QB_OFFLINE=1` is set.
  - The incident call throws `OFFLINE_LIVE_CALL_BLOCKED`. That call has no Mode K variable, only a dummy `ANTHROPIC_AUTH_TOKEN`, and uses the default refresh.
  - The fakes record **zero** invocations.
  - Offline mode also blocks `docker` and `claude` through `run`, `runBounded` and `spawnDetached`, and blocks a `QB_DOCKER_BIN` outside the fake roots.
  - A declared fake still runs.
- **(ii) A library caller outside test mode.** With `QB_OFFLINE` unset, a `node -e` caller without the opt-in gets `LIVE_CREDENTIALS_NOT_ALLOWED`, with zero Docker calls.
- **(iii) The opt-in path.**
  - With the opt-in and outside offline mode, Mode S behaves as before through the fakes only: volume check, the `claude -p "Reply with exactly OK."` refresh in the auth container, expiry, copy.
  - In offline mode the opt-in is still refused.
  - `qb.js --agent claude-code` holds the opt-in when it launches the sandbox (spied by `test/helpers/preload-sandbox-spy.js`). A library import does not.
- **(iv) Mode K.** With a dummy `ANTHROPIC_API_KEY` or a dummy `CLAUDE_CODE_OAUTH_TOKEN`, Mode K still works offline and without the opt-in, and touches no Docker.
- **(v) Meta-test.**
  - The `test` and `test:ci` scripts in package.json load the offline preload.
  - The preload sets `QB_OFFLINE=1`, and a grandchild process inherits it.
  - The `npm test` process itself runs offline.

When it was first run, the guard also stopped two existing unit tests from starting the real `docker` CLI on the developer's machine. Both made read-only `docker version` probes: `qb doctor --agent dry-run` in qb31-doctor, and scripts/ci-evidence.js in qb26-ci-evidence. Both now record Docker as unavailable.

## Not guarded (residual)

- **Running a unit test file directly** (`node --test test/unit/x.test.js`) does not load the preload, so offline mode is off. Layer 2 still refuses the incident's call.
- **A child process started with a fresh environment** that drops `QB_OFFLINE` loses offline mode. Layer 2 still applies.
- **A wrapper.** A "fake" inside a fake root that itself execs the real `docker` or `claude` (for example a shell wrapper) is not seen by Node.
- **The integration and daemon suites** use a real Docker by design and are not offline. `test/integration/qb02-sandbox-auth.test.js` opts in explicitly for its one live-refresh case, which uses a fake credential in its own per-test volume.
- **Other network calls.** Ollama (a local `fetch`) and the opt-in telemetry POST, which needs a token, are not blocked by offline mode. QB host code has no direct caller of the Anthropic API (enforced by `test/unit/qb36-legacy-proxy.test.js`).
- **Read-only expiry reads.** Outside offline mode, `qb doctor` and `qb auth status` still read the stored credential's expiry from the real volume, read-only through `jq`. That is their shipped job, and it makes no model call.
- **Login and logout.** `qb auth login` and `qb auth logout` are not gated by the opt-in. They are interactive, user-started commands. Offline mode blocks them.
- **Benchmark entry points.** `bench/run.js` and `bench/experiment-run.js` do not hold the opt-in. A Mode S benchmark run is now refused with `LIVE_CREDENTIALS_NOT_ALLOWED`. Mode K is unchanged.
