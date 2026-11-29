# DRAFT for senior review: release scope and recovery guide (KAN-44 10894, corrected for 10908)

EXACT BETA SHA: none approved (senior 10908). Nothing in this draft is a qualification: no route, OS or auth mode is qualified for the private beta, and there is no automatic pin to `main`.

- **Status:** draft, docs only. Nothing here changes `docs/support.md`, `docs/onboarding.md` or `docs/security/agent-sandbox.md`. Part (c) proposes wording for them, to be applied only after review.
- **Code base read:** `main` 824d41f. Every "actual behaviour" statement cites a file and line at that commit. Where a command was run, it was offline, with a fake `docker` binary (`QB_DOCKER_BIN`), an unreachable model URL and dummy credential values. No real credential, no Docker workload, no network.
- **Release SHA:** none approved; the senior nominates after an integration candidate is tested (10908). Until a SHA is nominated and its walkthrough passes, no configuration is qualified; "validated" below means only the narrow walkthrough-per-commit rule in support.md "Validated commits".
- **Senior corrections applied (10908):** Mode S is unqualified; macOS is unvalidated; the validated profile is the narrow Linux one only (Ubuntu 24.04 x86_64 + Docker Engine, validated per commit only after a walkthrough); there is no qualified "Linux or macOS" path; the Docker-down refusal code is documented as observed, with no runtime change. **This draft is not evidence that G3 (T-POLICY) or G4 (private code) is resolved;** both stay open.
- **Authority (rulings 10885, 10894):** `docs/support.md` at the release SHA (once the senior nominates one) is the single scope authority, `docs/onboarding.md` gives the steps, and `docs/security/agent-sandbox.md` gives the boundaries. Where they disagree, support.md wins, and the other two must point to it, not restate it.
- **Terms.** *Documented route*: described in the user docs as the recommended path; **not** a qualification. *Not supported*: out of scope, whatever a single run showed. *Unqualified*: the code path exists, but a named gate (G1 to G7) is open or no release SHA is approved. *Unvalidated*: no walkthrough evidence; a single run does not change that. Routes R1 to R6 are distinctions, not qualifications.

---

## (a) Resolved scope statement

### Per route

| Route | Scope (no release SHA approved) | Code evidence (824d41f) | Gate |
|---|---|---|---|
| **R1: automatic L1** (QB drafts the contract from a natural-language request) | **Unqualified.** It runs and is guarded (one self-correction, then BLOCKED, never a run on a rejected draft), but it is not a supported way to produce the oracle. Recommend R2. | Drafting and the single correction: `qb.js:181-233`. A rejected correction ends `BLOCKED invalid_contract_after_repair` with "QB couldn't build a reliable checklist. No code was changed." (`qb.js:213-229`). Recorded eval for the default model `deepseek-r1:7b`: 3 of 30 finalized, 2 of 30 proxy pass (`bench/results/l1-eval/2026-11-04/summary.md`). The approval gate still applies to any draft (`qb.js:253-277`). | **G7** (KAN-106: automatic L1 readiness), **G6** (KAN-107: a checklist that passes validation can still be wrong; branch `kan107-consistency` 5e9d940 is **not merged** into 824d41f), **G1** (KAN-105, see below). |
| **R2: contract file** (`--contract-file`, a human-written or reviewed contract) | **Documented route, not qualified** (it is the onboarding demo path). Unqualified until a release SHA is nominated and walked through, and G3 applies to every `claude-code` run; subject to the OS and auth rows below. | Passing the file is the approval; hash recorded; never rewritten; invalid ends `BLOCKED invalid_contract_file` (`qb.js:155-165`, `qb.js:236-243`, `qb.js:254-255`). KAN-105 impossible-scope refusal applies to files too: `intent/contract-state.js:49` → `verify/policy.js:124-136`. Confirmed offline: allowed `src/utils.js` with protected `**` returns the error "entirely covered by scope.protected_paths "**": no change it allows could pass". | **G1** (KAN-105) is merged (`kan105-impossible-scope` is an ancestor of 824d41f) but L1 detection is deliberately partial (union of globs, segment globs: `docs/verify/scope-policy.md:47-50`); L4 still fails those. **G6** applies to the human review of the file. |
| **R3: subscription auth (Mode S)**, `qb auth login` | **Unqualified.** The code path works and is the default when no key variable is set, but the route is not offered as supported. | Mode S per run: pre-run refresh under the auth lock, then expiry must outlive the agent deadline plus 10 min, else `AUTH_REFRESH_REQUIRED` (`lib/sandbox/auth.js:150-180`). Login refuses when live-restore is enabled or unreadable (`lib/sandbox/cli.js:35-38`). | **G2** (Mode S auth readiness): the §5.5 authentication-obligations check has no recorded conclusion (`agent-sandbox.md:512-520`), and the E1 re-login limit (`agent-sandbox.md:122`) has no repeat watch. **Unqualified (10908).** **G3** (T-POLICY) also applies. |
| **R4: API-key or token auth (Mode K)**, `ANTHROPIC_API_KEY` or `CLAUDE_CODE_OAUTH_TOKEN` | **Unqualified.** T-POLICY (G3) is open. A passing T-POLICY would be evidence for the senior to review, not a qualification by itself. Both variables are accepted the same way. | `MODE_K_VARS = ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN']` (`lib/sandbox/auth.js:35`); either one, if set, takes precedence over a stored Mode S login (`auth.js:153-155`); passed by name, `-e VAR` (`auth.js:155`). Doctor accepts both (`lib/doctor.js:106`); confirmed offline: `! agent-auth CLAUDE_CODE_OAUTH_TOKEN is set; validity not verified`. Doctor's own fix text names only `ANTHROPIC_API_KEY` (`lib/doctor.js:113`). | **G3** (T-POLICY: the pinned binary through the INFERENCE proxy in each auth mode, `agent-sandbox.md` T-POLICY; still open, `agent-sandbox.md:129-132`). |
| **R5: private repositories** (a customer's confidential code) | **Not supported.** Use a disposable repository with no production secrets. | Nothing in code distinguishes a private repository, so this is a policy line, not a code gate: the agent container can read its credential (`agent-sandbox.md:502-510`); the patch credential scan is best effort and holds, never sanitises (`lib/sandbox/pipeline.js:219-223`, `lib/sandbox/cli.js:198`); code is sent to Anthropic (`README.md:86`). | **G4** (private code), with **G3**. |
| **R6: telemetry** | **Off by default; never described as anonymous.** Opt-in only, with a token tied to an email. | `--telemetry` without a token is refused before any run (`lib/run-options.js:59-60`); nothing is sent without a token (`lib/telemetry.js:15-16`); dry runs are not uploaded (`qb.js:419-421`); the payload has no task text or code (`qb.js:408-416`). `docs/privacy/data-flows.md:44` already says "Not anonymous". | **G5**: keep it off in all beta instructions. |

### Per OS

| OS | Scope (no release SHA approved) | Code evidence |
|---|---|---|
| **Ubuntu 24.04 LTS, x86_64, Docker Engine, 16 GB** | **The only validated profile, kept narrow (10908).** Validated per commit, and only after a walkthrough at that commit; today that is only `54c2f24` (2026-10-12), which predates later fixes. Validated does not mean qualified: a nominated release SHA needs its own walkthrough, and G3/G4 stay open. | CI integration and daemon tests run on `ubuntu-24.04` (`.github/workflows/ci.yml:48-61`). Memory admission measures `/proc/meminfo` (`lib/sandbox/admission.js:59-65`, `97-104`); the cgroup OOM observer works only on Linux with cgroup v2 (`lib/sandbox/oom-observer.js:160-168`). |
| **Other Linux x86_64 with Docker Engine** | **Unqualified.** The code has no distribution check, but nothing other than Ubuntu 24.04 is evidenced. | No distribution check exists in `lib/` (searched for `process.platform`). |
| **macOS with Docker Desktop** | **Unvalidated (10908)** (one term, replacing "unsupported" / "not validated" / "limited successful runs"). Not a validated or qualified path; successful runs, the Velora rehearsal included, do not promote it (10885). | Admission skips the memory check when `/proc/meminfo` is absent (`memory_checked: false`, `lib/sandbox/admission.js:100`); doctor can only warn (`lib/doctor.js:99`, confirmed offline: `! memory available memory not measured on this OS`); the OOM observer is unavailable off Linux (`lib/sandbox/oom-observer.js:163`), so OOM falls back to Docker's flag alone, the case KAN-96 found unreliable. |
| **Windows** | **Not supported.** | No change. |
| **Dry run (`--agent dry-run`) on any OS with Node 20+ and git** | Needs no Docker, Claude access or Ollama when `--contract-file` is used. **Resolved (10908): no "Linux or macOS" qualified path.** The code is OS-neutral here, but onboarding states the validated profile (Ubuntu 24.04 x86_64 + Docker Engine) and says macOS is unvalidated; it does not offer "Linux or macOS". | Doctor skips Docker, live-restore, memory and auth checks for non-claude-code agents (`lib/doctor.js:83-104`). |

### Per auth mode (summary)

| Mode | How | Doctor shows | Scope |
|---|---|---|---|
| S | `qb auth login` (QB-scoped volume `qb-claude-auth`) | `! agent-auth QB login credential stored; validity not verified` | Unqualified (G2, G3) |
| K | `ANTHROPIC_API_KEY` | `! agent-auth ANTHROPIC_API_KEY is set; validity not verified` | Unqualified until T-POLICY (G3) |
| K | `CLAUDE_CODE_OAUTH_TOKEN` from `claude setup-token` | `! agent-auth CLAUDE_CODE_OAUTH_TOKEN is set; validity not verified` | Same as the row above; it is the same code path |

### Host preconditions that are hard gates in code (must be in support.md)

- **Docker live-restore must be disabled.** Enabled or unreadable ends the run `BLOCKED` before the context stage (`qb.js:285-297`) and again at the sandbox entry (`lib/sandbox/pipeline.js:96-100`), and `qb auth login` refuses (`lib/sandbox/cli.js:35-38`). QB never changes the setting (`lib/sandbox/live-restore.js:21`). Doctor fails it (`lib/doctor.js:85-93`; confirmed offline with a fake daemon reporting `true`).
- **About 11.1 GiB free at admission** (Linux only; `lib/doctor.js:39`, `lib/sandbox/admission.js:97-104`).
- **A git work tree with node:test** (`lib/doctor.js:133-152`, `lib/run-options.js`).

### Advice the user docs must carry (sandbox §5.4 says they do; they don't)

- Use a dedicated Claude account or workspace for QB.
- Use a disposable repository with no production secrets, and review the patch before applying it.
- Code in the agent container can read the credential it runs with.

---

## (b) Recovery guide

Common to every case below:
- **Your checkout is never written by a run.** It is read through a read-only mount in the seed reader (`agent-sandbox.md` §0.2 design change 1); the only change to it is `git apply` by you. `git -C <repo> status --porcelain` stays empty.
- **The run record is kept** in `~/.qb/runs/<run_id>` (or `QB_RUNS_DIR`): contract, events, the outcome and reason, and any captured patch. `qb show <run_id>` shows it, and `qb replay <run_id>` re-checks the verdicts. A run that ends before verification claims no verdict (`run/store.js:419-433`).
- **Exit codes:** 0 only for PASS; 2 for BLOCKED; 1 for ERROR, FAILED, UNRESOLVED; 3 for CANCELLED by `--deadline` (`qb.js:296`, `qb.js:369-371`, `qb.js:429`, `qb.js:473-481`).
- **No recovery step bypasses a safety hold.** There is no flag, variable or config key that exports a held patch or starts a run with live-restore enabled (`lib/sandbox/cli.js:198`, `lib/sandbox/live-restore.js:30-37`).

### 1. Expired or missing sign-in

| You see | Code | What it means | Next safe step |
|---|---|---|---|
| `✗ Blocked: auth_not_logged_in: not logged in: run \`qb auth login\`` (outcome `BLOCKED`) | `lib/sandbox/auth.js:157-159` → `lib/sandbox/pipeline.js:177-180` → `qb.js:368-371` | Mode S, and the QB login volume does not exist. Checked after seed and dependencies, before the agent. | `qb auth login`, then run again. Or use Mode K. |
| `✗ Blocked: auth_refresh_failed: pre-run refresh failed: …` (`BLOCKED`) | `auth.js:162-165` | The stored subscription login could not be refreshed: expired or revoked (the E1 watch found this after about one token lifetime, `agent-sandbox.md:122`). | `qb auth status`, then `qb auth login`, then run again. |
| `✗ Blocked: auth_refresh_required: the stored login expires before this stage could finish; …` (`BLOCKED`) | `auth.js:166-170` | The token would expire within the agent deadline (30 min) plus 10 min. QB refuses rather than refresh inside the run. | Wait a few minutes and run again, or `qb auth login`. |
| `✗ Blocked: auth_busy: auth is busy (another login, logout or run refresh)` (`BLOCKED`) | `auth.js:58` | Another login, logout or run held the auth lock for 2 min. | Let the other command finish, then run again. |
| Mode K: the run ends `ERROR` with "agent execution failed (execution_error)" | `auth.js:155` (no validation), `verify/verdict.js:65`, `verify/routing.js:22` | A wrong or expired key is not detected before the run; Claude Code exits non-zero. Doctor cannot tell (`lib/doctor.js:107`). | Check or replace the key, then run again. **Unresolved: needs engineering** (there is no distinct code for a rejected key; the user cannot tell it from another agent failure without `qb show`). |
| Doctor: `✗ agent-auth not signed in to Claude Code for QB (no stored credential)` | `lib/doctor.js:113` | Neither a key variable nor a stored login. | `qb auth login`, or set `ANTHROPIC_API_KEY` or `CLAUDE_CODE_OAUTH_TOKEN`. |

Note: when a key variable is set, a stored Mode S login is ignored (`auth.js:153-155`). Data: nothing ran; the run record holds the reason.

### 2. L1 refusal (QB will not produce or accept a contract)

| You see | Code | Means | Next safe step |
|---|---|---|---|
| `✗ QB couldn't build a reliable checklist. No code was changed.` (`BLOCKED invalid_contract_after_repair: …`) | `qb.js:213-229` | QB's draft failed its validation, and its one correction did too. Nothing ran. | Run again, or write or review a contract and pass `--contract-file` (R2). The rejected drafts are kept as the `contract-repair` artifact in the run directory (`qb.js:208`). |
| `⚠ Ambiguity detected` then `Not answered. Re-run with --clarify …` (`BLOCKED needs_clarification`) | `qb.js:184-201` | The request needs a detail only you can give. | Re-run with `--clarify "<answer>"`. The handoff state is in `<run dir>/clarification.json`. |
| `Still ambiguous after N clarification rounds.` (`BLOCKED clarification_rounds_exhausted`) | `qb.js:193-196` | The clarification rounds are used up. | Rephrase the request with that detail. |
| `The test oracle needs a human's approval before anything runs.` (`BLOCKED needs_contract_approval`) | `qb.js:266-276` | No terminal to ask in. The draft is saved. | Review `<run dir>/proposed-contract.json`, then run with `--contract-file` on it. |
| `Not approved. Nothing was run.` (`BLOCKED contract_not_approved`) | `qb.js:258-263` | You declined the draft. | Edit and pass it as `--contract-file`, or rephrase. |
| `✗ Contract file rejected: …` (`BLOCKED invalid_contract_file: …`) or `The contract file … is not valid (it is never rewritten automatically)` | `qb.js:155-165`, `qb.js:236-243` | Your file failed validation, including the KAN-105 impossible-scope check (`verify/policy.js:130-136`). QB never edits it. | Fix the file (for an impossible scope, narrow `allowed_changes` or the protection) and run again. |

Data: no agent ran and the checkout is untouched; every draft, question or proposal is in the run directory.

### 3. Timeout

| You see | Code | Means | Next safe step |
|---|---|---|---|
| `FATAL: model call timed out after 180000ms` (`ERROR`, exit 1) | `lib/budget.js:24`, `lib/budget.js:169`, `qb.js:480-483` | A local-model call (L1, L2 or judge) didn't answer in time. Cause not determined by the message. | Check `ollama list`; run again. `QB_MODEL_CALL_TIMEOUT_MS=600000` once is a diagnostic, not a fix. With `--contract-file`, L1 makes no model call. |
| Agent stage deadline: `status=timeout`, outcome `ERROR`, "agent execution failed (timeout)" | `lib/sandbox/states.js:48`, `verify/verdict.js:27,65`, `verify/routing.js:22`, `run/store.js:388` | The agent stage hit its 30 min deadline. No repair attempt follows (routed to "environment"). | `qb show <run_id>`: partial edits are captured and kept (capture runs on every agent outcome, `lib/sandbox/pipeline.js:215-217`). Run again, or narrow the task. |
| Test stage timeout or OOM: verdict `unresolved` (or `fail` if a criterion already failed), "the test run is unusable (timeout); fix the environment, not the code" | `verify/tests.js:143`, `verify/verdict.js:100-105`, `verify/routing.js:24` | The tests could not finish, so they cannot approve the change. | Check host load, then run again. |
| `⏹ …` naming the stage (`CANCELLED`, exit 3) | `qb.js:473-478` | Your `--deadline` ended the run. | Run again with a longer `--deadline`. |

### 4. Out of memory

| You see | Code | Means | Next safe step |
|---|---|---|---|
| `✗ Blocked: insufficient_host_resources` (`BLOCKED`); doctor `✗ memory … would end BLOCKED insufficient_host_resources` | `lib/sandbox/admission.js:101-103`, `lib/doctor.js:100` | Less than about 11.1 GiB free at admission (Linux). Nothing started. | Close other workloads or use a 16 GB host; the gate is not configurable. |
| Agent stage `oom`: outcome `ERROR`, "agent execution failed (oom)" | `lib/sandbox/states.js:50-51`, `verify/verdict.js:65` | Docker reported OOMKilled, or (Linux only) the container's own cgroup counted an `oom_kill` (KAN-96, merged in PR #40). | `qb show <run_id>`; partial edits are kept. Free memory and run again. |
| Seed or dependency stage OOM: `setup_failed` → `ERROR` | `lib/sandbox/pipeline.js:164`, `:172-173` | Seed or install ran out of memory. | Same. |

Residual: on macOS the cgroup observer is unavailable (`lib/sandbox/oom-observer.js:163`), so a kill Docker does not report can be recorded as `completed`; verification still decides, and it is never recorded as a passed task by itself. This is one more reason macOS stays unvalidated.

### 5. Docker unavailable or interrupted

| You see | Code | Means | Next safe step |
|---|---|---|---|
| **Before the run** (Docker stopped or not installed): `✗ Blocked: live_restore_unknown: QB could not read Docker's live-restore setting. …` (`BLOCKED`, exit 2). **This is the documented behaviour (10908): the observed code at run start, not changed in the runtime for wording.** | `qb.js:285-297`; `lib/sandbox/live-restore.js:13-18,31-37` | Through `qb`, an unreachable Docker is first seen by the live-restore read, which fails closed. Confirmed offline: with no `docker` binary, `liveRestore()` returns `unknown` and this exact reason. `BLOCKED sandbox_unavailable` (`lib/sandbox/pipeline.js:94`) is reached only by callers that skip `qb.js`'s pre-check (the benchmark) or if Docker stops in between. | `qb doctor` shows `✗ docker`. Start Docker, run doctor again, then run again. |
| Doctor: `✗ docker Docker is not running or not reachable; …`, `– live-restore cannot be read while Docker is unavailable` | `lib/doctor.js:80-85` | Same, from doctor. | Start Docker. |
| **During the run** (Docker stopped or restarted): outcome `ERROR`; reason `keeper not running (Docker restarted?)`, `supervisor: …` or `sandbox_enforcement_unconfirmed: …` | `lib/sandbox/pipeline.js:184`, `:216`, `:126-128`, `:311` | An infrastructure failure, never an agent or verification result (`agent-sandbox.md` §8.4). | Start Docker; `qb doctor`; run again. |
| **The next run after an interruption:** `✗ Blocked: unresolved_workload: an earlier sandbox run (…) still has a running container; … Try again shortly.` or `unresolved_workload_unknown: …` | `lib/sandbox/pipeline.js:110-118` | An earlier run's workload may still be running; QB will not admit new work past it. Its supervisor or the reaper finishes it (`lib/sandbox/reaper.js`). | Wait until Docker answers, then run again. Do not delete `~/.qb/sandbox` by hand. |
| `✗ Blocked: live_restore_enabled: …` | `lib/sandbox/live-restore.js:31-37` | Live-restore is on; QB's cleanup bound does not hold. | Set `"live-restore": false` in Docker's `daemon.json` yourself and restart Docker. QB does not change it. |

### Security hold (any route; not one of the five, but every recovery must respect it)

| You see | Code | Means | Next safe step |
|---|---|---|---|
| `✗ The captured patch appears to contain a credential. \`qb patch\` will refuse to export it, and QB makes no further attempt.` then `RESULT is UNRESOLVED because of a security hold …: export denied.` (outcome `UNRESOLVED`, reason `security_hold: finding; export denied`) | `lib/credential-scan.js:98-115`, `lib/qb-pipeline.js:141-146,172`, `qb.js:376-379` | A known credential format, or the run's own credential, is in the patch. No model judge saw it; no retry. | If it is real, revoke or rotate it now. The run record is sensitive: keep it local, don't attach it to feedback. Run the task again. There is no override (`lib/sandbox/cli.js:198`). |
| `✗ QB could not finish the credential check of the captured patch, so the patch is treated as unsafe.` | `lib/credential-scan.js:111-114` | The scan could not finish; treated as a finding. | Check Docker and sign-in, then run again. |
| `qb patch`: `refusing to export: the patch appears to contain a credential. …` | `lib/sandbox/cli.js:115-120` | Same hold, at export. | Same. |

---

## (c) Contradictions: current text, actual behaviour, proposed wording, linked fix

Linked fixes: **`kan44-sandbox-status`** (b32d9f7, e7a6a69, fb6b621; **not merged** into 824d41f) adds a "Current status" section to agent-sandbox.md and relabels §0 and §13 as history. It resolves #1, #2, #5 and part of #8 in the sandbox doc, but its rows for the credential scan, live-restore and OOM say "Not in `main`" / "design in review"; since then those were merged (`kan44-safety-controls` and `kan96-oom-producer` are ancestors of 824d41f). **Re-base that branch and update those three rows; don't open a new card.**

| # | Current text | Actual code behaviour (824d41f) | Proposed wording | Linked card / fix |
|---|---|---|---|---|
| 1 | sandbox:3 "EXPERIMENTAL; not final; the sandbox is not shipped." vs support.md:11 claude-code **supported**, "Runs the Claude Code CLI in the QB sandbox". | The sandbox is the only execution path for `claude-code`: `agent/runner.js:41` → `runSandboxed`; no host path (`agent/capture.js` absent; no `QB_AGENT_COMMAND` in `agent/`, `lib/`, `qb.js`). | sandbox:3 → the `kan44-sandbox-status` status line ("implemented and is the only way QB runs a coding agent … not qualified for a general beta"). support.md:11 → "**unqualified**: runs only in the QB sandbox. No release SHA is approved (10908), and G3 (T-POLICY) is open." | `kan44-sandbox-status` b32d9f7 (re-base) |
| 2 | sandbox §0 decision 5 (line 19), "Still open from v2" (line 136: `agent/capture.js` runs `git add` on the host) and §10 beta gate (line 952) vs line 138 "removed (step 7)". | Removed: `agent/capture.js` does not exist; `test/unit/qb02-no-agent-override.test.js` guards it; capture is the sandbox stage ④ (`lib/sandbox/pipeline.js:216-217`). | Mark line 136 and §10's gate as history: "Met at step 7 (`8f797db`); guarded by `qb02-no-agent-override.test.js`." | `kan44-sandbox-status` (§0 relabelled as history) |
| 3 | support.md:11 "`qb auth login` or `ANTHROPIC_API_KEY`" and onboarding step 7 (lines 187-197): Mode S with no caveat; sandbox:49 "Mode S is still conditional on E1 and §5.5"; sandbox:122 re-login after about one token lifetime. | Mode S is the default without a key variable (`auth.js:153-160`); refuses near expiry `AUTH_REFRESH_REQUIRED` (`auth.js:166-170`); refresh failure `AUTH_REFRESH_FAILED` (`auth.js:162-165`). §5.5 has no recorded conclusion. | support.md: "Mode S (`qb auth login`): **unqualified** (G2: §5.5 not concluded; expect to sign in again about once per token lifetime). Mode K: see #6." Onboarding step 7: put Mode K first, and Mode S under "unqualified, for evaluation only", with the `auth_refresh_failed` recovery link. | G2. **Resolved for wording (10908): Mode S is reported as unqualified.** Still needs the **owner** §5.5 check; that check, not this wording, is what G2 needs. |
| 4 | support.md:28 "Linux x86_64 + Docker Engine: validated"; sandbox:5 "until §11 validation passes"; onboarding:34 "Ubuntu 24.04 LTS on x86_64 is the validated profile". | The only walkthrough evidence is `54c2f24`, Ubuntu 24.04 Codespace (support.md:53). CI integration runs on `ubuntu-24.04` (`ci.yml:53`). No distribution check in code. | support.md: "**Ubuntu 24.04 LTS x86_64 + Docker Engine, 16 GB**: the only validated profile. Validated for a commit only after its walkthrough passes (see Validated commits); validated is not qualified. Other Linux: unqualified. macOS: unvalidated. There is no qualified "Linux or macOS" path." Onboarding and sandbox:5 link to it. | KAN-44 (walkthrough on a nominated release SHA; none approved, 10908). |
| 5 | sandbox:5 "macOS (Docker Desktop) is unsupported"; support.md:28 and onboarding:34 "limited successful runs; not a validated supported environment"; onboarding:70 and :298 give macOS steps. | Off Linux: no memory admission (`admission.js:100`), no OOM observer (`oom-observer.js:163`), doctor can only warn (`doctor.js:99`). | Everywhere: "macOS with Docker Desktop: **unvalidated** (memory admission and OOM detection don't work there)." Remove the macOS install steps from step 1 and the macOS line at :298; do not present a "Linux or macOS" path. | Rulings 10885 (don't promote Mac) and 10908 (macOS unvalidated; no qualified "Linux or macOS" path). **Resolved.** |
| 6 | onboarding:199-206, sandbox:497 and `lib/doctor.js:106` accept `CLAUDE_CODE_OAUTH_TOKEN`; support.md:11 and onboarding doctor table (:342) name only `ANTHROPIC_API_KEY`. | Both are Mode K, same path (`auth.js:35`, `:153-155`); doctor detects either (`doctor.js:106`; confirmed offline). Doctor's fix text names only the API key (`doctor.js:113`). | support.md:11 and onboarding:342: "`ANTHROPIC_API_KEY` or `CLAUDE_CODE_OAUTH_TOKEN` (from `claude setup-token`); if either is set, a stored `qb auth login` is not used." Separate one-line code follow-up: `doctor.js:113` fix text names both. | Docs only, plus a small code follow-up under KAN-44 (not a new card). |
| 7 | sandbox §12 (:1189) and doctor require live-restore disabled; support.md and onboarding don't mention it. | Hard gate: `qb.js:285-297`, `pipeline.js:96-100`, `cli.js:35-38`, `doctor.js:85-93`. | support.md Platform table, new row: "Docker live-restore: **must be disabled** (`"live-restore": false`). Enabled or unreadable: QB refuses to run or sign in (`BLOCKED live_restore_enabled` / `live_restore_unknown`). QB never changes it." Onboarding: a check in step 1 (`docker info --format '{{.LiveRestoreEnabled}}'` prints `false`) and a doctor-table row. | KAN-44 10814/10837 (merged via `kan44-safety-controls`). |
| 8 | sandbox:510 "a dedicated account or workspace for QB use, stated in user docs". | Not in support.md, onboarding.md or README.md (searched for "dedicated"). | support.md new "Before you use it" list: dedicated Claude account or workspace; disposable repository with no production secrets; the agent container can read its credential. Onboarding "Before you start" links to it. sandbox:510 keeps "stated in support.md". | `kan44-sandbox-status` ("What a customer must be told" section) |
| 9 | support.md: nothing on natural-language L1; onboarding:64 "Automatic drafting is still in development". | Drafting runs, with one correction then BLOCKED (`qb.js:181-233`); recorded default-model reliability 2 of 30 proxy pass (KAN-106 eval). | support.md new row: "Contract from a natural-language request (automatic L1): **unqualified** (G7 KAN-106, G6 KAN-107). Nothing runs on a rejected draft, and every draft needs your approval. Documented route: `--contract-file` (not qualified)." | KAN-106, KAN-107 (`kan107-consistency` not merged), KAN-105 |
| 10 | The credential hold appears only in sandbox §5.4 (:508); neither user doc says what it means or what to do. | Hold → UNRESOLVED with reason `security_hold: …; export denied`; no retry; no judge; `qb patch` refuses, no override (`qb-pipeline.js:141-146,172`; `qb.js:376-379`; `cli.js:198`). | Onboarding "When something goes wrong", new row: the two hold messages, "If it is real, revoke or rotate it now. Keep the run record local. There is no override." support.md: one line under Agents stating the hold exists and that a clean scan is not proof. | KAN-44 10814/10837/10846 (merged) |
| 11 | support.md:49 and :59, onboarding:5 and :52 "install the latest `main`"; no release-candidate entry. | `QB_VERSION = '0.1.0'` (`qb.js:64`); no tags. | support.md "Release": "Release SHA: none approved; the senior nominates after an integration candidate is tested." When one is nominated: `git checkout <SHA>`, and a row in Validated commits (SHA, date, environment, walkthrough evidence). Onboarding step 2 follows it. | KAN-44 10885/10894/10908. **Open: the senior nominates** (none approved, 10908). |
| 12 | sandbox §10 (:938) "Docker unavailable … recorded as `BLOCKED: sandbox_unavailable`"; onboarding:285 lists "Docker stopping" under `ERROR`. | **Both partly right.** Unavailable before a `qb` run → `BLOCKED live_restore_unknown` (`qb.js:285-297`, confirmed offline); `sandbox_unavailable` (`pipeline.js:94`) only when `qb.js`'s pre-check is skipped (benchmark) or Docker stops between the two reads. Stopping **during** a run → `ERROR` (`infra_error`, `pipeline.js:184,216,311`). The next run may be `BLOCKED unresolved_workload` (`pipeline.js:110-118`). | sandbox §10: "Docker unavailable at the start of a `qb` run: `BLOCKED live_restore_unknown` (the observed code; `sandbox_unavailable` only at the sandbox entry when `qb`'s pre-check is skipped). Docker lost during a run: `ERROR` (`infra_error`)." Onboarding: split the `ERROR` row; add a `BLOCKED live_restore_unknown` row for "Docker not running" pointing to the `qb doctor` recovery at :289. | **Resolved (10908): document the observed code; no runtime change for wording.** |
| 13 | grounding.md:139 "A scope whose allowed changes are all protected (`protected_paths: ["**"]`) fails the L4 policy. Both are stopped only after the agent has run" vs scope-policy.md:39 "An impossible scope is refused at L1 (KAN-105)". | Refused at L1: `intent/contract-state.js:49` → `verify/policy.js:130-136`; confirmed offline for allowed `src/utils.js`, protected `**`. Tests: `test/unit/kan105-impossible-scope.test.js`, `kan105-review.test.js`. | grounding.md:139: drop the `**` sentence; keep the `call_returns` gap; add "An allowed change entirely covered by one protected glob is refused at L1 (KAN-105, [scope-policy](../verify/scope-policy.md)); coverage only by a union of globs is not detected and fails at L4." | KAN-105 (merged; grounding.md was not updated with it) |

---

## Unresolved items

1. **Release SHA:** none approved; the senior nominates after an integration candidate is tested (10908, #11). Every route stays unqualified until then, and a walkthrough at that SHA is still needed.
2. **§5.5 authentication-obligations check for Mode S:** needs owner (checked against Anthropic's then-current terms), then senior. Until then R3 stays unqualified (#3).
3. ~~Mode S in onboarding~~ **Resolved (10908):** Mode S is reported as unqualified (#3).
4. ~~Dry run on macOS~~ **Resolved (10908):** macOS is unvalidated; there is no qualified "Linux or macOS" path (part a, #5).
5. ~~Docker-down message from `qb`~~ **Resolved (10908):** `BLOCKED live_restore_unknown` at run start is the documented behaviour; no runtime change (#12, recovery 5).
6. **Mode K rejected key:** no distinct code (`ERROR` execution_error): needs engineering (recovery 1).
7. **T-POLICY (G3) and private code (G4):** no evidence yet; these keep R4 unqualified and R5 not supported. They need the gated run on a nominated release SHA (KAN-44 comment 10798). This draft and the evidence map are **not evidence that G3 or G4 is resolved** (10908).
8. **`kan44-sandbox-status`:** re-base on main and correct its three stale rows (credential scan, live-restore, OOM) before merging: needs the senior's go-ahead to merge.
