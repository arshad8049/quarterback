# Incident 2026-11-28: an offline check made one live call on the owner's subscription

**Status:**
- v1 guard on branch `qb-offline-credential-guard`, disclosed in Jira KAN-44, comment 10899.
- Senior review KAN-44 10908 requested changes: v1 overstated its scope.
- v2 on branch `qb-offline-credential-guard-v2` (tests first, then the fix): an OS-sandboxed runner for offline work, with the in-process guard kept as defense in depth.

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
- No code told an offline check apart from a real CLI run. The only protection was a written instruction to agents.

## Impact

- One live single-turn `claude -p` call on the owner's subscription, made without the owner's consent for that call.
- The stored login in `qb-claude-auth` was used by the official binary inside QB's clean auth container. QB's Node process never read it, and it was not printed or copied out. The run stopped at `AUTH_REFRESH_REQUIRED`, before the per-run copy.
- No containers, networks or volumes were left behind.

## Detection

The agent that made the call reported it itself, and it was disclosed in Jira KAN-44 10899. No automated control detected or prevented it. That is the gap this fix closes.

## Senior review KAN-44 10908 (verbatim findings)

1. "isDeclaredFake treats any absolute executable under OS temp or test/ as fake. Location is not proof it cannot wrap the real binary."
2. "assertSpawnAllowed checks selected binary names. Shell/node wrappers and direct child_process or fetch routes remain outside it; clean child environments lose QB_OFFLINE."
3. "credentialsForRun skips assertLiveCredentialsAllowed when any injected refresh is supplied; the remaining path can still inspect/copy the real auth volume. An injected callback does not prove the rest is fake."
4. "allowLiveCredentials is exported and accepts any nonempty string. It is an explicit opt-in, not proof only the trusted CLI can obtain permission."
5. "Ollama/telemetry fetches remain live-capable, contradicting a broad offline-no-live-calls claim."

The review's remedy:
- Run offline work in a dedicated credential-free environment, with network egress denied.
- Keep the in-process guard only as defense in depth.
- Do not delete or revoke the owner's credentials.
- Replace the broad "mechanical separation" claim with the scope that is actually enforced.

Bench Mode S decision: "DO NOT add grants to bench entry points in this patch. Refuse with a clear message; do NOT silently fall back to a potentially billed API key."

v1 claimed "a mechanical separation". That claim was wrong. What follows states what each layer enforces, and what it does not.

## What is enforced (v2)

### Layer A: the OS boundary, `npm run test:offline` (scripts/test-offline.sh)

This is the only layer that is a boundary rather than a check inside the same process.

1. **Prepare, network on:** `npm ci` in the root and in each layer package.
2. **Establish the sandbox and probe it from inside**, from a process without the in-process guard. The probe checks that:
   - a raw TCP connection to 192.0.2.1 is refused by the OS;
   - a canary file in a denied directory is unreadable;
   - loopback works.

   If the sandbox cannot be established, or the probe fails, the runner exits 3 ("refusing to run unsandboxed"). It never falls back to an unsandboxed run.
3. **Run the unit suite inside the sandbox.** There:
   - **Network egress is denied.** Loopback is allowed, because several unit tests start their own fake HTTP servers on 127.0.0.1 (qb21-deadlines, qb31-model-release, qb33-metrics-auth, qb37-deployment and the v2 canary). Port 11434, a live local Ollama, is denied even on loopback.
   - **`HOME` is a fresh temp directory** and the environment is reduced to an allowlist.
   - **No Docker:** `DOCKER_HOST=unix:///nonexistent/qb-offline/docker.sock`, and `DOCKER_CONFIG` points at an empty location.
   - **macOS (`sandbox-exec`)**, additionally:
     - nothing under the real home can be read or written, except this repository, its git directory and the Node install that runs the tests;
     - this covers `~/.docker`, `~/.claude` and `~/.local/bin/claude`;
     - `/var/run/docker.sock` and Docker.app are unreadable;
     - nothing named `docker`, `claude` or `com.docker.cli` may execute outside the sandbox's temp directory;
     - a "fake" that wraps the real binary is therefore stopped here, not by the registry.
   - **macOS cannot run setuid binaries inside `sandbox-exec`**, and `/bin/ps` is one. The runner provides a `ps` stand-in that answers only `ps -o lstart= -p PID`, which is what QB's process identity uses (lib/sandbox/protocol.js).
   - **Linux:** `unshare -rnm`, that is, user, network and mount namespaces. Inside:
     - the network namespace has only a loopback interface;
     - a tmpfs covers the real home, with the repository bound back;
     - `/var/run/docker.sock` and `/run/docker.sock` are covered.

     Otherwise, only with `QB_OFFLINE_DOCKER_FALLBACK=1`, the runner uses `docker run --network none`, which needs a disposable daemon. **The Linux path was written on macOS and has not been run on Linux.** It runs in the advisory CI job `unit-sandboxed`, which uses `continue-on-error` until it is seen green. The required CI gate is unchanged: `unit` still runs `npm run test:ci`.

**Measured on the owner's Mac, 2026-11-28 (Node 20.20.2):** the sandbox was established (canary EPERM, egress EPERM), and the whole unit suite passed inside it. The counts are in the v2 commit message.

**Integration and daemon suites.** These are `test:integration` and `test:daemon`, and they declare `QB_OFFLINE=0`. They stay outside the sandbox and need real Docker. They must run against a **separate, disposable Docker daemon or profile with dummy-only auth**, never the owner's daemon. CI's runners are such daemons. Locally, that daemon is a documented requirement, not yet provided.

### Layer B: the in-process guard (defense in depth)

This layer is lib/offline.js plus test/helpers/preload-offline.js. It catches accidents inside a Node process. It does not stop deliberate bypasses (see the limits below).

- **Offline is:**
  - `QB_OFFLINE=1`; or
  - inside a test runner (`NODE_TEST_CONTEXT`, which `node --test` sets in every test-file process) or inside the sandboxed runner (`QB_TEST_SANDBOX=1`), a *missing* `QB_OFFLINE`.

  Only an explicit `QB_OFFLINE=0` turns offline mode off there. The integration and daemon scripts declare it. The guard tests use it to exercise the non-offline path, and a meta-test fails if any other unit test file does.
- **Fakes by registration (finding 1).** A stand-in Docker binary runs offline only if a test registered it with `test/helpers/fake-registry.js` `registerFake`. The registration records the exact resolved path and the SHA-256 of its content. A file that changed after registration, or any file never registered, is refused, whether it lives in the temp directory, under `test/` or anywhere else.

  The registry is a file named by `QB_FAKE_REGISTRY`. It is **not** a security boundary: test code can register anything. A registered wrapper that execs the real binary is stopped only by Layer A.
- **Every child_process entry point (finding 2).** The preload wraps `spawn`, `spawnSync`, `exec`, `execSync`, `execFile`, `execFileSync` and `fork`. Before anything starts, it refuses:
  - `docker` or `claude`, by name or by a resolved path;
  - a shell's `-c` script, or a command run with the `shell` option, that names one;
  - a wrapper (`env`, `nohup`, `xargs`, ...) whose command words name one.

  It also puts offline shims for `docker`, `claude` and `com.docker.cli` first on `PATH`, which catches a bare name that a shell expands at run time (`sh -c "$X"`). Each shim refuses with exit 126.
- **Clean-env children (finding 2).** A child given its own environment, even `{}`, gets the following back: `QB_OFFLINE=1`, the preload in `NODE_OPTIONS`, the registry and the shims. The only exception is an environment that says `QB_OFFLINE=0` explicitly. This covers node wrappers and `fork()` too.
- **Network (finding 5).** `globalThis.fetch` and `net.Socket#connect` are wrapped. `net.Socket#connect` is the path that every http, https, tls and undici connection takes. Only loopback is allowed, never port 11434 unless a test registers it, and never a Docker unix socket.

  QB's own calls are checked before `fetch` is even called: the Ollama model call (lib/budget.js), the model release, the `qb doctor` model check and the telemetry POST. The telemetry POST returns `offline_blocked`. A test's stand-in fetch is not network-capable, so it is never refused.
- **Stored-volume paths (finding 3).** `credentialsForRun` asserts volume access first, whether or not a `refresh` is injected. An injected refresh replaces one Docker call, not the volume inspect, the expiry read or the copy. The same assertion runs first in these paths:
  - `authVolumeExists`, `credentialExpiry` (of the stored volume) and `storedCredentialExpiry`;
  - `prepareAuthVolume`, `login` and `logout`;
  - the credential check that mounts the stored login (credential-check.js `exactModeS`, with the real Docker `op`).

  The rule is:
  - **offline:** only through a registered fake Docker binary, and the live refresh is refused outright;
  - **otherwise:** only with the capability below;
  - **a disposable `qb-test-*` volume** needs no capability, because it never holds the owner's login.
- **The capability (finding 4).** `allowLiveCredentials(string)` is gone. `issueLiveCredentials(module)` mints an unforgeable frozen object, recorded in a module-private WeakSet. It mints only once per process, and only when all of the following hold:
  - the module passed in is the process's main module;
  - that module is the cached `qb.js`;
  - `process.argv[1]` resolves to `qb.js`.

  qb.js passes the object down explicitly: to `runPipeline` → `orchestrate` → `runSandboxed` → `credentialsForRun` / `checkCaptured`, and to `qb doctor`, `qb auth` and `qb patch`. A string, a plain object, a symbol or a copy is never a capability. `node -e`, a script run as main, a forged main module and a spoofed `require.main.filename` are all refused. Code in the same process that sets out to forge it (for example by editing `require.cache`) is not stopped. It could equally just run qb.js.
- **Bench Mode S decision.** `bench/run.js` and `bench/experiment-run.js` (except `--pin-only`, which runs no trial) hold no capability. Without a Mode K variable in the environment they were started with, they refuse first, before any module that reads a `.env` file is loaded:

  > Mode S (subscription) is not permitted for benchmark runs; set a Mode K variable only if you intend a billed API run, KAN-44 10908

  Once the `.env`-loading modules are loaded, any Mode K variable that the original environment did not have is removed. So a key found in a `.env` file is never used silently.

**Unchanged:**
- Mode K (`ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN`) is checked first and needs no capability.
- A user's `qb "<request>" --agent claude-code` run, `qb doctor`, `qb auth` and `qb patch` hold the capability and behave as before.
- The owner's credentials and the `qb-claude-auth` volume were not touched, read, deleted or revoked to achieve any of this.

## Regression tests

All values are dummies. The children reach only the following:
- recording stand-ins (`test/helpers/recording-fakes.js`); the PATH stand-ins are never registered, so any invocation of them is a live call that slipped through;
- a loopback HTTP canary that records every hit;
- a unix-socket canary named `docker.sock` in a temp directory.

The real Docker socket is never contacted. External attempts use only reserved names and addresses (`*.invalid`, 203.0.113.0/24).

- **test/unit/offline-credential-guard.test.js** (v1, updated):
  - (i) the incident call is refused offline with zero fake invocations, and so are `docker` and `claude` through lib/proc.js and an unregistered `QB_DOCKER_BIN`;
  - (ii) a library caller is refused on the default volume;
  - (iii) qb.js obtains the capability and passes it down: through the fakes, Mode S on the default volume behaves as before (refresh, expiry, copy), and it is still refused offline;
  - (iv) Mode K;
  - (v) meta.
- **test/unit/offline-credential-guard-v2.test.js:**
  - **F1, registration:** an unregistered stand-in in the temp directory or under `test/` is refused, as is one changed after registration; a registered one runs.
  - **F2, spawns:**
    - all six direct child_process routes are refused;
    - `sh -c docker`, `sh -ec claude`, the `shell` option, `env docker` and an absolute path to an unregistered `docker` are refused;
    - `sh -c "$X"` lands on the shim (exit 126);
    - a node child, a node child running a shell, `fork()` with a clean env, and children given `env: {}` or `{ PATH }` all stay offline;
    - the sentinel works.
  - **F5, network:**
    - fetch and http to the loopback canary are allowed: exactly two hits;
    - fetch, http, https, `http.get`, `net.connect` and `tls.connect` to external hosts are refused, as are the `docker.sock` canary (zero hits) and fetch to 127.0.0.1:11434;
    - QB's Ollama (local and remote), model-release, doctor and telemetry calls are refused before a recording fetch is called; a loopback test server stays reachable.
  - **F3, stored volume:**
    - an injected refresh, offline, with an unregistered stand-in is refused, with the refresh never called;
    - an injected refresh outside offline mode, on the default volume, without the capability is refused with zero Docker calls;
    - a `qb-test-*` volume still works;
    - inspect, expiry, prepare, login, logout and the credential check are all refused, both outside offline mode and offline.
  - **F4, capability:**
    - there is no string-accepting export;
    - `node -e`, a script run as main, a forged main module and a spoofed `filename` / `argv[1]` cannot mint it;
    - forged capabilities (`{}`, a string, a frozen object, a symbol, `true`) are rejected with zero Docker calls.
  - **C, bench:** both entry points refuse Mode S with the message, also when only a dummy `ANTHROPIC_AUTH_TOKEN` is set. No `.env` loader is required first, there are zero Docker calls, and nothing is pinned.
  - **A, runner:**
    - the package scripts;
    - the unit suite's only users of `QB_OFFLINE=0` are the two guard test files;
    - `--print-profile` shows the rules;
    - it fails closed (exit 3, no test run);
    - inside the sandbox: a fresh HOME, no Docker socket, an allowlisted environment, raw egress refused by the OS (EPERM) and the denied canary unreadable. This case is skipped outside the runner.

Red (the tests on the old code, run inside a sandbox-exec profile so nothing could leave the machine): 35 tests, 12 pass, 23 fail.

## Not enforced (residual)

- **Outside the sandboxed runner**, only Layer B applies. That covers `npm test`, `npm run test:ci`, `node --test <file>`, an agent's `node -e` and the integration suites. Layer B does not stop:
  - a native addon or a non-node binary that is not started through a command line the preload sees (for example a script file that a shell runs, which then calls `/usr/local/bin/docker`);
  - UDP or DNS;
  - a deliberate bypass of the guard;
  - a process started with `QB_OFFLINE=0`.

  Running a unit test file without the preload (`node --test test/unit/x.test.js`) keeps offline mode through the `NODE_TEST_CONTEXT` sentinel and the lib/ checks, but not the child_process and network wrappers.
- **Loopback inside the sandbox** is open apart from port 11434. A live local service on another port (for example an Ollama started with a non-default port) is reachable from the unit suite.
- **Linux sandbox:** unverified until the advisory CI job is seen green. A Linux developer machine without unprivileged user namespaces gets a refusal, unless it opts into the Docker fallback on a disposable daemon.
- **The capability** guards against accidents, not hostile code in the qb.js process.
- **Read-only expiry reads.** Outside offline mode, `qb doctor` and `qb auth status` read the stored credential's expiry from the real volume, with the capability. That is their shipped job, and it makes no model call.
- **A disposable `qb-test-*` volume** needs no capability, including for the live refresh. That refresh is a real `claude -p` with whatever credential such a volume holds: a fake one in the integration suite.
- **The local disposable daemon** for the integration and daemon suites is a requirement, not yet built.

## v1 (superseded, kept for the record)

v1 (branch `qb-offline-credential-guard`, red 34152fa, green bfdc014) did three things:
- set `QB_OFFLINE=1` through the test preload, and refused `docker` and `claude` in lib/proc.js and lib/sandbox/docker.js unless the path was a "declared fake": any absolute path inside the OS temp directory or `test/`;
- refused the default Mode S refresh unless the process had called `allowLiveCredentials(<any string>)`, which qb.js did as the main program;
- let an injected refresh skip that check.

Findings 1 to 5 above are the gaps in that design.
