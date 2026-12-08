# Incident 2026-11-28: an offline check made one live call on the owner's subscription

**Status:**
- v1 guard on branch `qb-offline-credential-guard`, disclosed in Jira KAN-44, comment 10899.
- Senior review KAN-44 10908 requested changes: v1 overstated its scope.
- v2 on branch `qb-offline-credential-guard-v2` (tests first, then the fix): an OS-sandboxed runner for offline work, with the in-process guard kept as defense in depth.
- Senior ruling KAN-44 10922 on v2's Linux path: option (b), a Docker-based credential-free offline CI environment; no host hardening change.
- v3 on branch `qb-offline-credential-guard-v3` (tests first, then the change): the Linux offline boundary is now a `--network none` container with no mounts (see "Senior ruling KAN-44 10922" below).
- **The guard is not accepted.** It stays unaccepted until the revised source and the Linux CI evidence have been reviewed.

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

## Senior ruling KAN-44 10922 (v2's Linux path)

v2 ran its Linux path in an advisory CI job, `unit-sandboxed`, that first ran `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0` so that `unshare -rnm` would work on Ubuntu 24.04. The ruling:

- Choose option (b): a Docker-based, credential-free offline CI environment. Do not disable `kernel.apparmor_restrict_unprivileged_userns` or any other host hardening.
- The offline container must not mount the owner's home, real credentials or the Docker socket. Prepare dependencies before the network-off phase, then run the tests with `docker run --network none`. Prove with dummy canaries: denied credential reads, denied external network access, no host-daemon access. Do not run the offline job privileged.
- Real-Docker integration stays a separate job on the disposable runner daemon with dummy-only auth. In-process wrappers, executable names and `qb-test-*` naming are not the security boundary.
- Until the revised source and Linux evidence are reviewed, the guard remains unaccepted.

What v3 changed:

- The `unit-sandboxed` job and its `sysctl` step are **removed**. CI changes no host setting.
- A new job, `unit-offline-container` (ubuntu-24.04), runs `npm run test:offline -- --container --ci`. It is **not** `continue-on-error`: a failure turns the run red. Whether it is a *required* status check is a branch-protection setting in the repository, which v3 does not change.
- `scripts/test-offline.sh --container` (Layer A, container mode, below) replaces v2's opt-in `QB_OFFLINE_DOCKER_FALLBACK` path, which bind-mounted the repository at its host path.
- The `integration` job is unchanged: real Docker on the runner's disposable daemon, `QB_OFFLINE=0`, dummy-only auth.

## What is enforced (v3)

### Layer A: the OS boundary, `npm run test:offline` (scripts/test-offline.sh)

This is the only layer that is a boundary rather than a check inside the same process. Two modes: macOS `sandbox-exec` (the owner's Mac) and `--container` (Linux CI; any OS with Docker).

The in-process wrappers (Layer B), executable names (`docker`, `claude`), the fake registry and the `qb-test-*` volume naming are **not the security boundary**. They catch accidents in a process that already runs inside, or outside, Layer A.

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
   - **Container mode (`--container`; CI's Linux path, KAN-44 10922).** Works on any OS with a Docker daemon.
     - **Prepare, network on, in the image build only.** The build context is a **tracked-only snapshot** of the repository sent on stdin (KAN-44 10931; v3 copied untracked-but-not-ignored files too and, if git failed, the whole directory tree including ignored `.env` files):
       - only `git ls-files` paths, with their working-tree content; untracked files (ignored or not, including `.claude/worktrees/`) are never enumerated;
       - exit 3 before any `docker build` if the snapshot cannot be enumerated (git fails, the root is not the top of its repository, nothing tracked); no fallback to copying the filesystem;
       - a reviewed denylist is excluded even when tracked by accident (env files, credentials files, package-manager / git / HTTP auth files, SSH keys, key and certificate stores, `.aws/`, `.ssh/`, `.gnupg/`, `.docker/`, `.claude/`, `.kube/`, `.azure/`, `.gcloud/`; the full list is in `docs/security/agent-sandbox.md` and `build_image`). Excluded rather than refused, with each exclusion printed, because a tracked template (`intent/.env.example`) would otherwise block every run;
       - a manifest: `snapshot: N tracked files archived, M excluded` on stderr; with `--ci`, `offline-snapshot-manifest.txt` (`+ path` / `- path<TAB>rule`), uploaded with the CI evidence;
       - the denylist is defense in depth, not proof that tracked source holds no secret.

       `scripts/offline-container.Dockerfile` installs the dependencies with `npm ci` (root and layer packages) as the `node` user. This build phase is networked. Nothing secret enters it: no host credential, no `--secret`, no token build arg, no `.npmrc`, no Docker config.
     - **Run, network off.** Every container (the probe, then the suite) runs as `docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges --user node`. Nothing is privileged: no `--privileged`, no `--cap-add`, no host namespaces, no `sysctl`.
     - **No mounts.** Not the home, not the repository, not `~/.docker`, not the Docker socket. With `--ci` only, the suite run gets one fresh, empty output directory (under the runner's temp dir) for `unit.tap`.
     - **Environment:** an allowlist, each value passed explicitly as `-e NAME=value` (never by name from the host, never an env file). `HOME` and `TMPDIR` are temp directories in the container. `DOCKER_HOST` points at a nonexistent socket.
     - **The probe (dummy canaries), checked by the runner before anything else runs:**
       - `canary`: `/qb-canary/credentials.json`, a dummy owned by root with mode 0600 in the image, read by the unprivileged, capability-less user: must be EACCES/EPERM;
       - `host_canary`: a dummy file on the host, in the runner's temp dir, outside every mount: must be absent (ENOENT);
       - `egress`: a raw TCP connect to 192.0.2.1: must be refused (ENETUNREACH/EPERM/EACCES), not connected and not timed out;
       - `docker_sock`: `/var/run/docker.sock` and `/run/docker.sock`, by `stat` only (the probe never connects to a socket): must be absent;
       - `home`: the host home path: must be absent;
       - `ifaces`: non-loopback network interfaces: must be none;
       - `loopback`: an HTTP round trip on 127.0.0.1: must work.

       Any other value, a missing field, a non-zero probe exit, a failed image build or no docker CLI: exit 3, and the suite never starts.
     - **Inside the suite**, test C of offline-credential-guard-v3 checks again: no Docker socket, the host home absent, only loopback, a non-root uid, `CapEff` 0 and `NoNewPrivs` 1.
     - **What the daemon still does:** the runner's own `docker` CLI talks to the daemon to build the image and start the containers. The containers cannot reach that daemon. Locally, this mode builds an image (`qb-offline-unit:node<major>`) on whatever daemon the CLI points at, and leaves it there; it starts only `--rm` containers.
   - **Linux without `--container`:** `unshare -rnm` (user, network and mount namespaces; only loopback; a tmpfs over the real home with the repository bound back; the Docker socket covered), and only where the host already allows unprivileged user namespaces. The runner never changes a host setting to get them. Ubuntu 24.04 restricts them through AppArmor, so there it refuses (exit 3); use `--container`. CI does not use this mode.

**Measured on the owner's Mac, 2026-11-28 (Node 20.20.2):** the sandbox was established (canary EPERM, egress EPERM), and the whole unit suite passed inside it. The counts are in the v2 commit message. The v3 measurements (macOS sandbox-exec and container mode on Docker Desktop) are in the v3 green commit message.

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

v3, `test/unit/offline-credential-guard-v3.test.js` (KAN-44 10922). Every Docker call goes to a recording stand-in in a temp dir, with scripted probe answers; no daemon is contacted:
- W: ci.yml has no `sysctl` or AppArmor user-namespace switch, nothing privileged and no `docker.sock`; `unit-sandboxed` is gone; `unit-offline-container` (ubuntu-24.04) runs `npm run test:offline -- --container` without `sudo`, mounts, a home path or secrets; `integration` stays separate.
- S: `--container`: a networked image build from a copied context, then every `docker run` has `--network none`, `--cap-drop ALL`, `--security-opt no-new-privileges`, `--rm` and a non-root user, and no host namespace or privileged flag; no mount (with `--ci`, one fresh empty output directory); an explicit `-e` allowlist without credential names. Exit 3, suite never started, for each wrong probe answer (canary or host canary readable, egress connected or timed out, a Docker socket, the host home visible, a non-loopback interface, no loopback, a missing field), a non-zero probe exit, a failed build or no docker CLI.
- D: the docs (this record, agent-sandbox.md) describe the layers as above.
- C: inside the container: no Docker socket, host home absent, only loopback, non-root, `CapEff` 0, `NoNewPrivs` 1, canaries denied. Skipped elsewhere.

Red, on the v2 code (f0a7acf), macOS: 28 tests, 2 pass, 25 fail, 1 skipped.

v4, `test/unit/offline-credential-guard-v4.test.js` (KAN-44 10931, senior review of v3: the build context was not guaranteed credential-free). Temp git repositories with dummy sentinels only; the recording Docker stand-in saves the build context it receives:
- T: an ignored `.env`, an untracked `credentials.json`, untracked `.claude/` content and `node_modules` never reach the archive; positive control: tracked source, dummy fixtures and near-miss names (`lib/key.js`, `docs/credentials.md`, `preload-credentials-probe.js`) stay.
- X: denylisted paths tracked by accident (`.env`, `.env.test-sentinel`, `credentials.json`, `*.pem`, `*.key`, `*.p12`, `id_rsa`, `.npmrc`, `.netrc`, `.git-credentials`, `.aws/`, `.ssh/`, `.docker/`, `.claude/`, ...) are excluded and each is reported.
- F: a forced git failure, a root that is not a git repository, a root that is not the repository top and an empty index: exit 3, no `docker build`, no `docker run`. A caller `GIT_DIR` / `GIT_INDEX_FILE` cannot redirect the snapshot.
- M: the count on stderr and, with `--ci`, `offline-snapshot-manifest.txt` listing exactly the archived and excluded paths.
- B: no `--secret`, no build arg but `NODE_IMAGE`, no `.npmrc`; the Dockerfile and these docs say tracked-only, networked build, and that the denylist is defense in depth.

Red, on the v3 code (b355a62), macOS: 19 tests, 3 pass, 16 fail.

## Not enforced (residual)

- **Outside the sandboxed runner**, only Layer B applies. That covers `npm test`, `npm run test:ci`, `node --test <file>`, an agent's `node -e` and the integration suites. Layer B does not stop:
  - a native addon or a non-node binary that is not started through a command line the preload sees (for example a script file that a shell runs, which then calls `/usr/local/bin/docker`);
  - UDP or DNS;
  - a deliberate bypass of the guard;
  - a process started with `QB_OFFLINE=0`.

  Running a unit test file without the preload (`node --test test/unit/x.test.js`) keeps offline mode through the `NODE_TEST_CONTEXT` sentinel and the lib/ checks, but not the child_process and network wrappers.
- **Loopback inside the macOS sandbox** is open apart from port 11434. A live local service on another port (for example an Ollama started with a non-default port) is reachable from the unit suite.
- **Linux container mode:** run locally on Docker Desktop (macOS, a Linux VM) with the counts in the v3 commit message. It has **not yet run on GitHub's ubuntu-24.04 runner**: that evidence comes from the first CI run of `unit-offline-container` and must be reviewed before the guard can be accepted.
- **The container's base image** is `node:<major>-bookworm`, by tag, not by digest. The runner prints the built image ID; the base is whatever the tag resolves to on that day.
- **Container mode leaves its image** (`qb-offline-unit:node<major>`) on the daemon it used. It never removes images, containers or volumes it did not create.
- **Loopback inside the container** is open (the unit tests' fake servers). Nothing else listens there: the container has its own network namespace.
- **The image build has network.** `npm ci` fetches packages pinned by the lockfiles; that phase runs no test.
- **The snapshot denylist is defense in depth, not proof** (KAN-44 10931). The container build copies every tracked path not on the denylist, with its working-tree content: a secret pasted into a tracked source file, or a credential file under a name the denylist does not know, would still be copied into a node-readable image. The manifest (`offline-snapshot-manifest.txt` with `--ci`) lists what was archived for review.
- **A Linux developer machine without unprivileged user namespaces** gets a refusal without `--container`.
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
