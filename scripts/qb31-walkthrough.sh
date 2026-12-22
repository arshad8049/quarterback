#!/usr/bin/env bash
# QB-31 fresh-machine walkthrough, guided and recorded.
#
# Follows docs/onboarding.md on a clean Ubuntu 24.04 x86_64 machine (at least 16 GB RAM) and
# writes the evidence record of docs/review/qb31-walkthrough.md to ~/qb31-evidence/:
#   evidence.md   machine table, expected-vs-actual step table, run ids
#   logs/         one redacted log per step
#
# Usage (on the fresh VM, as a normal user with sudo, in Bash 5 or later). You are given three values, each from the
# review, never from the kit itself: KIT_COMMIT (the kit's own full commit SHA), KIT_SHA256 (the kit file's SHA-256) and
# CANDIDATE (the full QB commit SHA to test). The kit is fetched by ITS OWN commit and verified BEFORE it runs (ruling
# 11132 D5):
#   KIT_COMMIT=<full kit commit sha>; KIT_SHA256=<kit sha256>; CANDIDATE=<full candidate sha>
#   curl -fsSL https://raw.githubusercontent.com/arshad8049/quarterback/$KIT_COMMIT/scripts/qb31-walkthrough.sh -o qb31.sh
#   echo "$KIT_SHA256  qb31.sh" | sha256sum -c - || { echo "kit checksum mismatch: do not run it"; exit 1; }
#   unset ANTHROPIC_API_KEY CLAUDE_CODE_OAUTH_TOKEN ANTHROPIC_AUTH_TOKEN   # nothing credential-shaped in the shell
#   bash qb31.sh --ref $CANDIDATE --kit-sha256 $KIT_SHA256 --no-llm-context --agent-model <id> --mode-k
#                                                # the kit asks for the key on the terminal (input hidden); never export it
#                                                # a live walkthrough: --ref is the candidate only; --no-llm-context,
#                                                #   an explicit --agent-model, --kit-sha256 and --mode-k are all required
#                                                #   (rulings 11132 D2/D5, 11144 #1), on the one continuation too
#   bash qb31.sh ... --from 2                    # the ONE continuation: only after step 1 ended PENDING for the docker
#                                                #   group re-login, before any agent launch; same Codespace, evidence
#                                                #   directory and flags (ruling 11144 #5)
#   bash qb31.sh ... --from 12                   # the ONE audit-only continuation, after the attempt ended FAIL, STOPPED,
#                                                #   HELD or INTERRUPTED (or a live step is pending): step 12, the final
#                                                #   usage/REVOKED record and evidence.md only; launches nothing, needs no
#                                                #   key. Every other --from is refused
#   bash qb31.sh --ref $CANDIDATE --no-agent     # rehearsal: no credential variable may be set, no sign-in, no paid task;
#                                                #   its own evidence directory (default ~/qb31-rehearsal-evidence),
#                                                #   never one holding a live attempt; flags optional
#                                                #   (steps 4, 7, 8, 10, 11 SKIPPED; 9 without the rerun);
#                                                #   --with-checkpoint (Phase 4 Docker checkpoint) only here
# --no-llm-context: deterministic-only L2 context in every agent run; each run record must show config.llmContext=false
# and exactly one context.enrichment event with status skipped. --agent-model <id> is passed to every agent run.
#
# Mode K only (ruling 11144 #1): --mode-k is required for a live walkthrough. The key (from a dedicated workspace with
# a verified $10 provider limit, shaped sk-ant-api03-..., no whitespace, never an OAuth token) is NOT exported (ruling
# 11147 §2): the kit refuses ANTHROPIC_API_KEY, CLAUDE_CODE_OAUTH_TOKEN or ANTHROPIC_AUTH_TOKEN in its environment, then
# asks for the key on the terminal (input hidden) into an unexported variable. It is handed, for that one command only,
# to the QB commands that need it: the demo, the recovery task and doctor (no API call). The lock holder, ollama serve,
# the proxy watcher, docker, the install steps, the pauses and the drill never see it; the kit drops it after REVOKED and
# on exit or a signal, and the operator's shell never held it. One live
# attempt per Codespace: ~/.qb31-attempt names its evidence directory; a new attempt is refused when it exists or QB
# runs already exist. The kit never runs `qb auth login`. Step 4 records doctor's agent-auth row (no
# API call). Install and prerequisite steps, ollama serve, the Docker restart and the proxy watcher run without the key;
# logs are redacted. Right before each agent launch the kit re-checks Mode K and the windows: no launch with less than
# its 20-minute bound left in the 2 h from the kit's first start or the 90 min from step 7, pauses included (rulings
# 11144 #4, 11147 §3). The kit checks admission only: the owner keeps timers for in-flight stops and revocation,
# including while a prompt waits. The read-only step 12 audit and the final usage reconciliation may finish after the
# cutoff.
# One logical attempt per evidence directory: one demo (7), one recovery task (9), one dummy-key drill (9b), each
# --max-retries 1, no checkpoint, no retries. Each QB task runs with QB_RUN_DEADLINE_MS=1200000; a CANCELLED run
# (deadline or cancellation) is FAIL and ends the attempt (ruling 11144 #6).
#
# You act at: the sudo password (step 1), re-login after joining the docker group (then --from 2), and three default-stop
# PAUSES (ruling 11144 #4), answered on the terminal (/dev/tty, never stdin): the usage baseline before the demo (7),
# which must read exactly 0, before the recovery task (9) and before the drill (9b). At each you type the observed
# cumulative usage of the dedicated workspace in USD (a number: blank, "?" or anything else HOLDS; a blank dashboard is
# never zero; $5 or more HOLDS: stop and revoke), FRESH (refreshed and reconciled), before the drill REVOKED (the real key
# is revoked after the final real task; the kit also drops it from its own environment), and CLEAR. Anything else, or
# end of input, holds: nothing more is launched. A figure lower than the last recorded one holds (stale or misread).
# After the drill you type the final usage, FRESH and REVOKED again; any increase over the pre-drill figure HOLDS for
# reconciliation (no assumption that a 401 is free). If the attempt ends earlier after any real launch (a stop, a hold
# or an interruption), the same final usage and REVOKED record is asked at the end. The --from 2
# continuation asks for the usage too (it must be 0) and rechecks prerequisites, pins and flags; the original PENDING row
# is kept in logs/01-pending-original.tsv.
# Each real run's proxy logs are captured into logs/proxy/<step>/ and checked against that run's own sandbox run ids:
# fail closed unless the capture is complete and every allowed tunnel is exactly api.anthropic.com:443 (T-POLICY).
# While each proxy exists its image Config.Volumes, mounts and volume references are captured; after the run's cleanup
# each captured volume is checked again (ruling 11132 D1; logs/<tag>-volumes.log). Missing, malformed, duplicate or
# contradictory volume evidence fails the step (11134 #70.1). Cleanup is judged separately (11134 #70.2):
#   a new run-owned anonymous volume still present after cleanup fails the step, even with complete evidence, and
#   stops every later launch; baseline volumes are reported, not failed; unknown ownership or a missing step 6
#   baseline never gives a clean verdict.
# A step 6 baseline volume removed during a run holds acceptance (ruling 11144 #1): the step is HELD (or stays FAIL),
# shown under ACCEPTANCE HELD at the top of evidence.md, apart from the rc 1/2 volume verdicts. Every step 6 baseline
# volume NAME is also checked against `docker volume ls -q` at each pause, before each launch and in step 12 (names
# only; no volume is inspected or removed). Nothing is deleted.
# INT, TERM or HUP: the step in flight is recorded INTERRUPTED (a stop: nothing more is launched), the proxy watcher is
# stopped (also on exit), step 12, the final usage record and evidence.md still run; a usage prompt interrupted holds.
# One copy of the kit at a time: a live run takes an exclusive flock on ~/.qb31-attempt.lock (refused when held or
# when flock is missing), held by a dedicated holder process tied to the kit, never inherited by the kit's children.
# A live step already started from this evidence directory is never run again (run-ids.txt). Step 12 lists Docker
# resources and the volumes created since step 6, before anything is deleted.
# Stop-on-failure (rulings 11072 #3, 11144): once a step records FAIL, HELD or INTERRUPTED, no later step runs except the read-only
# step 12 listing, and the evidence is still written. Step 9 launches its rerun only after the expected Docker-down
# doctor failure and a successful post-restart doctor. Bash 5 or later is required (checked at start).

set -uo pipefail
# Round-6 review M1: an inherited allexport or xtrace (SHELLOPTS, BASH_ENV, bash -x) must never export the key to
# children or trace it to stderr; and no child bash may source an operator startup file.
set +a +x
unset BASH_ENV ENV BASH_XTRACEFD

REF=""; FROM=1; WITH_CHECKPOINT=0; NO_AGENT=0; MODE_K=0; AGENT_MODEL=""; HAVE_MODEL=0; NO_LLM_CONTEXT=0; KIT_SHA256=""
KIT_FILE="${BASH_SOURCE[0]:-$0}"
# An option that takes a value consumes it only when one is there (a value-less option at the end no longer loops).
while [ $# -gt 0 ]; do
  case "$1" in
    --ref) REF="${2:-}"; shift; [ $# -gt 0 ] && shift ;;
    --from) FROM="${2:-1}"; shift; [ $# -gt 0 ] && shift ;;
    --with-checkpoint) WITH_CHECKPOINT=1; shift ;;
    --no-agent) NO_AGENT=1; shift ;;
    --mode-k) MODE_K=1; shift ;;   # ruling 11144 #1: Mode K is chosen explicitly, never inferred from the environment
    --agent-model) AGENT_MODEL="${2:-}"; HAVE_MODEL=1; shift; [ $# -gt 0 ] && shift ;;
    --no-llm-context) NO_LLM_CONTEXT=1; shift ;;
    --kit-sha256) KIT_SHA256="${2:-}"; shift; [ $# -gt 0 ] && shift ;;
    -h|--help) sed -n '2,/^$/p' "$0" | sed '$d'; exit 0 ;;   # the whole header comment
    *) echo "unknown option: $1 (see --help)"; exit 2 ;;
  esac
done

# kit_sha256: the SHA-256 of the kit file that is running.
kit_sha256() {
  { sha256sum "$KIT_FILE" 2>/dev/null || shasum -a 256 "$KIT_FILE" 2>/dev/null; } | cut -d' ' -f1
}
# preflight_args: refuse (print why, return 1) before ANY action. A live walkthrough (not --no-agent), resume included,
# needs --no-llm-context and an explicit valid --agent-model (ruling 11132 D2) and --kit-sha256 equal to this kit
# file's own SHA-256 (D5). --no-agent rehearsal needs neither. A given --agent-model is always validated.
preflight_args() {
  if [ "$HAVE_MODEL" -eq 1 ] && ! [[ "$AGENT_MODEL" =~ ^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$ ]]; then
    echo "--agent-model: not a valid model id (${AGENT_MODEL:-blank})"; return 1
  fi
  [ "$NO_AGENT" -eq 1 ] && return 0
  [ "$NO_LLM_CONTEXT" -eq 1 ] || { echo "--no-llm-context is required for a live walkthrough, on every resume too (ruling 11132 D2)"; return 1; }
  [ "$HAVE_MODEL" -eq 1 ] && [ -n "$AGENT_MODEL" ] || { echo "--agent-model <id> is required for a live walkthrough, on every resume too (ruling 11132 D2)"; return 1; }
  [ -n "$KIT_SHA256" ] || { echo "--kit-sha256 <sha256> is required for a live walkthrough: the kit's SHA-256 from the review (ruling 11132 D5)"; return 1; }
  [[ "$KIT_SHA256" =~ ^[0-9a-f]{64}$ ]] || { echo "--kit-sha256: not a SHA-256 (64 lowercase hex characters)"; return 1; }
  local own; own=$(kit_sha256)
  [ "$own" = "$KIT_SHA256" ] || { echo "kit checksum mismatch: this kit file is ${own:-unreadable}, the review gave $KIT_SHA256; do not run it"; return 1; }
  return 0
}

# no_other_creds: none of the credential variables that select another route is set: lib/credential-mode.js MODE_K_VARS
# (CLAUDE_CODE_OAUTH_TOKEN beside ANTHROPIC_API_KEY) and Claude Code's ANTHROPIC_AUTH_TOKEN. Names only, never values.
no_other_creds() {
  local v
  for v in CLAUDE_CODE_OAUTH_TOKEN ANTHROPIC_AUTH_TOKEN; do
    [ -z "${!v:-}" ] || { echo "conflicting credentials: $v is set; unset it (Mode K uses ANTHROPIC_API_KEY only, ruling 11144 #1)"; return 1; }
  done
  return 0
}
# key_not_exported: ANTHROPIC_API_KEY is not in the kit's environment at all, not even empty (ruling 11147 §2: the
# operator never exports the key; the kit asks for it). Names only, never values.
key_not_exported() {
  [ -z "${ANTHROPIC_API_KEY+x}" ] || { echo "ANTHROPIC_API_KEY is in the kit's environment: unset it; the kit asks for the key on the terminal and never exports it (ruling 11147 §2)"; return 1; }
  return 0
}
# mode_k_env: Mode K holds: the key the kit read on the terminal (QB31_KEY, an unexported shell variable) is there and
# has the shape of an Anthropic API key (sk-ant-api03-..., no whitespace; an OAuth token or a stray blank is refused);
# no credential variable is in the environment (rulings 11144 #1, 11147 §2). The value is never printed.
mode_k_env() {
  no_other_creds || return 1
  key_not_exported || return 1
  [ -n "${QB31_KEY:-}" ] || { echo "no API key: the kit reads the dedicated workspace key on the terminal at start (ruling 11147 §2)"; return 1; }
  [[ $QB31_KEY =~ ^sk-ant-api03-[A-Za-z0-9_-]{20,}$ ]] || { echo "the key entered does not look like an API key (sk-ant-api03-..., no whitespace; not an OAuth token)"; return 1; }
  return 0
}
# read_key (ruling 11147 §2): for --from 1 and 2, the dedicated workspace key is typed (or pasted) on the operator's
# terminal (fd 9, not echoed) into QB31_KEY, an UNEXPORTED shell variable, and checked (mode_k_env). No child of the
# kit inherits it; with_key hands it to one QB command at a time. Refused (nothing kept) on end of input or a bad shape.
read_key() {
  local k=""
  unset QB31_KEY   # never an inherited, exported QB31_KEY
  { : <&9; } 2>/dev/null || { echo "refused: the key is read on the operator's terminal ($PAUSE_TTY), which is not open"; return 1; }
  printf 'Dedicated workspace API key (input hidden; kept only inside this kit, never exported): ' >&2
  IFS= read -rs k <&9 || { echo >&2; echo "refused: no key was entered"; return 1; }
  echo >&2
  { set +a +x; } 2>/dev/null
  QB31_KEY=$k; k=""; export -n QB31_KEY
  mode_k_env || { unset QB31_KEY; return 1; }
  return 0
}
# with_key <command...>: run ONE QB command that needs the key (a task launch; doctor, which reports agent-auth from it
# without an API call and otherwise falls back to the stored subscription login) with ANTHROPIC_API_KEY in that
# command's environment only: a subshell exports it, so neither the kit nor any other child holds it (ruling 11147 §2).
# Never on a command line, so never in argv or a log.
with_key() { ( { set +x; } 2>/dev/null; [ -z "${QB31_KEY:-}" ] || export ANTHROPIC_API_KEY="$QB31_KEY"; "$@" ); }
# preflight_mode_k (ruling 11144 #1, #5): refuse (print why, return 1) before ANY action. A live walkthrough needs
# --mode-k, no --with-checkpoint, --from 1, 2 or 12 only (checked further by attempt_preflight), and no credential
# variable in the kit's environment (ruling 11147 §2: for --from 1 and 2 the key is read on the terminal later,
# read_key). --from 12 is the audit-only continuation: it launches nothing and asks for no key. A --no-agent rehearsal takes no --mode-k and no credential at all.
preflight_mode_k() {
  local v
  if [ "$NO_AGENT" -eq 1 ]; then
    [ "$MODE_K" -eq 0 ] || { echo "--mode-k and --no-agent exclude each other: a rehearsal launches no agent"; return 1; }
    for v in ANTHROPIC_API_KEY CLAUDE_CODE_OAUTH_TOKEN ANTHROPIC_AUTH_TOKEN; do
      [ -z "${!v:-}" ] || { echo "a --no-agent rehearsal runs with no credential: unset $v (ruling 11144 #1)"; return 1; }
    done
    return 0
  fi
  [ "$MODE_K" -eq 1 ] || { echo "--mode-k is required for a live walkthrough (ruling 11144 #1: Mode K only; the kit never runs the subscription sign-in)"; return 1; }
  [ "$WITH_CHECKPOINT" -eq 0 ] || { echo "--with-checkpoint is refused in Mode K (ruling 11144 #1: no checkpoint or retries)"; return 1; }
  case "$FROM" in
    1|2|12) ;;
    *) echo "--from $FROM is refused in Mode K: the only continuations are --from 2 (after step 1 PENDING for the docker group re-login) and the audit-only --from 12 (ruling 11144 #5)"; return 1 ;;
  esac
  no_other_creds || return 1
  key_not_exported || return 1   # the key itself is read later, on the terminal (read_key)
  return 0
}
# bash_ok <major>: Bash 5 or later (ruling 11138: Bash 5 is the supported shell); called at start with the running
# shell's "${BASH_VERSINFO[0]}"; anything else (below 5, empty, not a number) is refused: fail closed.
bash_ok() {
  [[ ${1:-} =~ ^[0-9]+$ ]] && [ "$1" -ge 5 ]
}

[ -n "$REF" ] || { echo "--ref <commit> is required: the candidate QB commit you were given"; exit 2; }
preflight_args || exit 2
preflight_mode_k || exit 2
unset ANTHROPIC_API_KEY CLAUDE_CODE_OAUTH_TOKEN ANTHROPIC_AUTH_TOKEN QB31_KEY   # nothing credential-shaped is exported (11147 §2)
bash_ok "${BASH_VERSINFO[0]}" || { echo "Bash 5 or later is required (this is Bash ${BASH_VERSION:-unknown}); run the kit with Bash 5"; exit 2; }
MODEL_ARGS=""; [ $HAVE_MODEL -eq 1 ] && MODEL_ARGS="--agent-model $AGENT_MODEL"
CONTEXT_ARGS=""; [ $NO_LLM_CONTEXT -eq 1 ] && CONTEXT_ARGS="--no-llm-context"

REPO_URL="https://github.com/arshad8049/quarterback.git"
CHECKPOINT_REF="99682a6e83dc61ddcc4fbef99942b4ecde890970"
WORK="$HOME/qb31"; QBDIR="$WORK/quarterback"; DEMO="$WORK/qb-demo"
EV="${QB31_EVIDENCE:-$HOME/$([ "$NO_AGENT" -eq 1 ] && echo qb31-rehearsal-evidence || echo qb31-evidence)}"; LOGS="$EV/logs"; STEPS="$EV/steps.tsv"; RUNS="$EV/run-ids.txt"
QB_MODEL="${QB_MODEL:-deepseek-r1:7b}"; QB_RUNS="${QB_RUNS_DIR:-$HOME/.qb/runs}"
ATTEMPT_MARKER="$HOME/.qb31-attempt"   # one live attempt per Codespace: holds the attempt's evidence directory (11144 #1)
LOCK_FILE="$HOME/.qb31-attempt.lock"
PROMPT_TAG=""                          # the pause or usage record being asked, for on_signal
LOCK_HOLDER=""                         # the flock process of this kit's run-lock holder (take_lock)
LOCK_HOLDER_SH=""                      # its sh child, which holds the lock descriptor (take_lock, lock_release)
# PAUSE_TTY: the operator's terminal; every pause answer is read from it (fd 9), never from stdin (ruling 11144 #4).
readonly PAUSE_TTY=/dev/tty
CURRENT_STEP=""                        # the step in flight, for on_signal

# T-POLICY (Mode K, ruling 11065 #1(a) and #4): one run's proxy capture, checked against that run's sandbox run ids.
# Args: <capture dir> <sandbox run id>... The dir holds <container>.log per followed proxy container and capture.tsv
# (<container>\t<complete|...>). Squid records are "%ts.%03tu %Ss/%03>Hs %rm %ru %<a %<p". Records are classified
# per policy (inference/deps, from the container name) and reported separately (ruling 11072 #2):
#   allowed  CONNECT with the recognised tunnel form TCP_TUNNEL/200 (the only success);
#   denied   TCP_DENIED/*;
#   failed   CONNECT tagged TCP_TUNNEL, TCP_MISS, NONE_NONE or NONE with status 000, 4xx or 5xx (not a tunnel);
#   other    squid's "NONE_NONE/000 - error:..." noise;
#   unknown  anything else.
# Squid's cache.log lines are skipped; any other access-like line (a leading number, a TAG/123 token or CONNECT) must
# parse as a full record, whatever its timestamp looks like. Fails closed: no run id, a log of another run, a missing
# inference log, a missing deps log when the run's sandbox record shows the deps proxy was started (option B, ruling
# 11125 #70.4; an unused deps proxy needs the record's affirmative evidence, and a deps log beside it contradicts it),
# no "squid up" line, a capture not marked complete, an unparseable access-like line, and in each proxy's log against
# its own policy (inference: api.anthropic.com:443; deps: registry.npmjs.org:443): an allowed tunnel anywhere else, a
# failed CONNECT to any other host (the ACL admitted it), or an unknown form; and no allowed inference tunnel at all.
# Prints "RESULT PASS|FAIL" last; exit 0 only on PASS.
PROXY_HOSTS_JS=$(cat <<'JS'
const fs = require('fs');
const path = require('path');
const ALLOWED = 'api.anthropic.com:443';
// Each proxy has its own destination policy (lib/sandbox/egress.js POLICIES, port 443 only).
const POLICY = { inference: ALLOWED, deps: 'registry.npmjs.org:443' };
// Args after the dir: "<id>" (the deps proxy ran: its log is required), "<id>:deps-unused=<why>" (the sandbox record
// affirmatively shows it was never started) or "<id>:deps-unknown" (no such evidence: fails). Ruling 11125 #70.4.
const [dir, ...args] = process.argv.slice(1);
const ids = []; const deps = new Map();
for (const a of args) { const m = /^([^:]+)(?::(deps-unused=(.+)|deps-unknown))?$/.exec(a); if (!m) { ids.push(a); deps.set(a, 'unknown'); continue; } ids.push(m[1]); deps.set(m[1], m[3] ? `unused:${m[3]}` : m[2] ? 'unknown' : 'expected'); }
const fails = [];
const counts = new Map();
const bump = (k) => counts.set(k, (counts.get(k) || 0) + 1);
let logs = [];
try { logs = fs.readdirSync(dir || '.').filter((f) => f.endsWith('.log')).sort(); } catch { fails.push(`no capture directory ${dir}`); }
const capture = new Map();
try {
  for (const l of fs.readFileSync(path.join(dir, 'capture.tsv'), 'utf8').split('\n')) { const [n, st] = l.split('\t'); if (n) capture.set(n.trim(), (st || '').trim()); }
} catch { fails.push('no capture.tsv'); }
if (!ids.length) fails.push('no sandbox run id for this run: the logs cannot be attributed');
for (const id of ids) {
  if (!logs.includes(`${id}-proxy-inference.log`)) fails.push(`missing ${id}-proxy-inference.log`);
  const dp = deps.get(id); const has = logs.includes(`${id}-proxy-deps.log`);
  if (dp === 'expected' && !has) fails.push(`missing ${id}-proxy-deps.log (the sandbox record of this run shows the deps proxy was started)`);
  else if (dp === 'unknown') fails.push(`no deps-proxy evidence for ${id}: cannot tell whether the deps proxy ran`);
  else if (dp.startsWith('unused:')) {
    if (has) fails.push(`${id}-proxy-deps.log exists but the sandbox record says the deps proxy was not started (${dp.slice(7)}): contradictory evidence`);
    else console.log(`deps proxy not started (${dp.slice(7)}) ${id}`);
  }
}
const RECORD = /^(\d+\.\d{3}) ([A-Z][A-Z_]*)\/(\d{3}) (\S+) (\S+) (\S+) (\S+)$/;
const CACHE_LOG = /^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}:\d{2}\|/;
const accessLike = (l) => /^\s*\d+(\.\d+)?\s/.test(l) || /\b[A-Z][A-Z_]*\/\d{3}\b/.test(l) || /\bCONNECT\b/.test(l);
const FAILED_TAGS = new Set(['TCP_TUNNEL', 'TCP_MISS', 'NONE_NONE', 'NONE']);
const failedCode = (c) => c === '000' || /^[45]\d\d$/.test(c);
function classify(tag, code, method, url) {
  if (tag === 'TCP_DENIED') return 'denied';
  if (method === 'CONNECT' && tag === 'TCP_TUNNEL' && code === '200') return 'allowed';
  if (method === 'CONNECT' && FAILED_TAGS.has(tag) && failedCode(code)) return 'failed';
  if (method === '-' && tag === 'NONE_NONE' && code === '000' && url.startsWith('error:')) return 'other';
  return 'unknown';
}
let tunnels = 0;
for (const f of logs) {
  const name = f.slice(0, -'.log'.length);
  const id = ids.find((i) => name.startsWith(`${i}-proxy-`));
  if (!id) { fails.push(`${f}: not a proxy log of this run's sandbox ids`); continue; }
  const policy = name.slice(`${id}-proxy-`.length);
  const cap = capture.get(name);
  if (cap !== 'complete') fails.push(`${f}: capture ${cap ? cap : 'not listed in capture.tsv'}`);
  const text = fs.readFileSync(path.join(dir, f), 'utf8');
  if (!/^squid up\b/m.test(text)) fails.push(`${f}: no "squid up" line (capture began late or squid never started)`);
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd();
    if (!line || CACHE_LOG.test(line) || !accessLike(line)) continue;
    const m = RECORD.exec(line);
    if (!m) { fails.push(`${f}: unparseable record: ${line.slice(0, 120)}`); continue; }
    const [, , tag, code, method, url] = m;
    const kind = classify(tag, code, method, url);
    if (kind === 'allowed' || (kind === 'denied' && method === 'CONNECT')) bump(`${policy} ${kind} ${url}`);
    else if (kind === 'failed') bump(`${policy} failed ${tag}/${code} ${url}`);
    else bump(`${policy} ${kind} ${tag}/${code} ${method} ${url}`);
    const own = POLICY[policy];
    if (!own) { fails.push(`${f}: no destination policy for proxy "${policy}"`); continue; }
    if (kind === 'allowed') { if (url !== own) fails.push(`${f}: allowed tunnel to ${url}`); else if (policy === 'inference') tunnels++; }
    else if (kind === 'failed' && url !== own) fails.push(`${f}: the proxy admitted a CONNECT to ${url} (${tag}/${code}; failed upstream)`);
    else if (kind === 'unknown') fails.push(`${f}: unrecognised record form ${tag}/${code} ${method} ${url}`);
  }
}
if (ids.length && !tunnels) fails.push(`no allowed tunnel to ${ALLOWED} in the inference logs`);
for (const [k, n] of counts) console.log(`${k} ${n}`);
for (const r of fails) console.log(`FAIL: ${r}`);
console.log(`RESULT ${fails.length ? 'FAIL' : 'PASS'}`);
process.exit(fails.length ? 1 : 0);
JS
)

bold() { printf '\n\033[1m%s\033[0m\n' "$*"; }
qb() { node "$QBDIR/qb.js" "$@"; }

# Remove anything credential-shaped from a log, in place; also terminal colour codes and CRs
# (logs are recorded through a pty), so the log reads as plain text.
redact() {
  sed -i -E \
    -e 's/\x1b\[[0-9;?]*[A-Za-z]//g' -e 's/\r$//' -e 's/\r/\n/g' \
    -e 's/sk-ant-[A-Za-z0-9_-]+/[REDACTED-KEY]/g' \
    -e 's/((code|token|key|secret|state)=)[A-Za-z0-9._~%-]+/\1[REDACTED]/Ig' \
    -e 's/((bearer|oauth)[[:space:]:]+)[A-Za-z0-9._-]{12,}/\1[REDACTED]/Ig' \
    -e 's/(ANTHROPIC_API_KEY|CLAUDE_CODE_OAUTH_TOKEN)=[^[:space:]]+/\1=[REDACTED]/g' "$1"
}

# Run a command with a real terminal (prompts still work) and record its output to logs/<name>.log.
rec() { local name="$1"; shift; script -qefc "$*" "$LOGS/$name.log"; local rc=$?; redact "$LOGS/$name.log"; return $rc; }

# step <n> <name> <expected> <actual> <status> <seconds>
step() { sed -i "/^$1\t/d" "$STEPS"; printf '%s\t%s\t%s\t%s\t%s\t%ss\n' "$@" >> "$STEPS"; printf '  → %s: %s (%s)\n' "$2" "$5" "$4"; }
# Containers (e.g. GitHub Codespaces) have no systemd: services are started directly there.
has_systemd() { [ -d /run/systemd/system ]; }
wait_for() { local i; for i in $(seq 1 "$1"); do eval "$2" >/dev/null 2>&1 && return 0; sleep 1; done; return 1; }
ensure_ollama() {
  ollama list >/dev/null 2>&1 && return 0
  if has_systemd; then sudo systemctl start ollama; else nohup ollama serve > "$LOGS/ollama-serve.log" 2>&1 & fi
  wait_for 30 "ollama list"
}
docker_stop() {
  if has_systemd; then sudo systemctl stop docker docker.socket
  else sudo pkill -x dockerd; wait_for 30 "! docker info"; sudo pkill -x containerd; sleep 2; fi
}
docker_start() {
  if has_systemd; then sudo systemctl start docker
  elif [ -x /usr/local/share/docker-init.sh ]; then
    # docker-in-docker (e.g. Codespaces): its own init script restarts dockerd the way the container did at start
    sudo sh -c "nohup /usr/local/share/docker-init.sh sleep infinity > '$LOGS/dockerd-restart.log' 2>&1 &"
  else sudo sh -c "nohup dockerd > '$LOGS/dockerd-restart.log' 2>&1 &"; fi
  wait_for 60 "docker info"
}
newest_run() { ls -t "$QB_RUNS" 2>/dev/null | head -1; }
# run_field <qb run id> <dotted.path>: one field of the run's manifest (e.g. outcome, outcome_reason, attempts.length);
# "null" when absent, "unknown" when the manifest cannot be read.
run_field() {
  node -e 'const [f, p] = process.argv.slice(1); try { let v = JSON.parse(require("fs").readFileSync(f, "utf8")); for (const k of p.split(".")) v = v == null ? undefined : v[k]; console.log(v == null ? "null" : typeof v === "object" ? JSON.stringify(v) : String(v)); } catch { console.log("unknown"); }' "$QB_RUNS/$1/manifest.json" "$2"
}
# sandbox_ids <qb run id>: the sandbox run ids (e.g. qb-mxj9rf3y-8f4144) from the run's sandbox.run events, one per
# line, each with what its sandbox record says about the deps proxy (ruling 11125 #70.4): a bare id when the deps
# install stage ran (the DEPS proxy is started for it, lib/sandbox/stages.js prepareDeps) or the plan was ready;
# "<id>:deps-unused=<status>" when the deps plan stopped before install (skip, blocked or setup_failed with no install
# stage): the proxy was never started; "<id>:deps-unknown" when there is no deps record or a status it cannot place.
sandbox_ids() {
  node -e 'const ids = new Map(); try { for (const l of require("fs").readFileSync(process.argv[1], "utf8").split("\n")) { try { const e = JSON.parse(l); const sb = e.type === "sandbox.run" && e.data && e.data.sandbox; if (!sb || !/^[A-Za-z0-9._-]+$/.test(sb.run_id || "")) continue;
  const d = sb.deps; let v = ":deps-unknown";
  if (d && typeof d === "object") { if (d.install || d.status === "ready") v = ""; else if (["skip", "blocked", "setup_failed"].includes(d.status)) v = `:deps-unused=${d.status}`; }
  if (!ids.has(sb.run_id) || ids.get(sb.run_id) !== "") ids.set(sb.run_id, v); } catch {} } } catch {} for (const [i, v] of ids) console.log(i + v);' "$QB_RUNS/$1/events.jsonl"
}
# live_guard <key>: a live step runs at most once per evidence directory. Refuses (1) when run-ids.txt already has a
# "<key>:" line, even "pending" (started, never finished); otherwise records "<key>: pending" BEFORE the run (0).
live_guard() {
  if grep -q "^$1:" "$RUNS" 2>/dev/null; then
    echo "  refused: \"$1\" was already started from this evidence directory ($(grep -m1 "^$1:" "$RUNS")); not running it again" >&2
    return 1
  fi
  echo "$1: pending" >> "$RUNS"
  return 0
}
# refuse_live <step> <name> <expected> <key>: a live step was refused by live_guard. Keep the row the step already
# recorded (resuming must not overwrite real evidence). A started step with no row yet was interrupted (killed
# mid-run, or before its outcome was written): it is recorded as FAIL, so stop-on-failure blocks every later launch
# (ruling 11125 #70.2), and it is never attempted again from this evidence directory.
refuse_live() {
  local prev; prev=$(grep -m1 "^$4:" "$RUNS")
  printf '  → %s: not run again (already started from this evidence directory: %s)\n' "$2" "$prev"
  grep -q "^$1	" "$STEPS" || step "$1" "$2" "$3" "interrupted: started with no recorded outcome; not run again from this evidence directory ($prev)" FAIL 0
}
# interrupted_before <n>: the first live step before step <n> that was started from this evidence directory and has
# no outcome: its run-ids.txt line is still "pending", or it has a run id but no step row (ruling 11125 #70.2).
# Records that step's FAIL row if it has none (an existing row is kept) and prints its number; exit 1 when none.
interrupted_before() {
  local lim="${1/b/.5}" s k o line
  for s in 7 9 9b; do
    o="${s/b/.5}"
    awk -v o="$o" -v lim="$lim" 'BEGIN { exit !(o + 0 < lim + 0) }' || continue
    case "$s" in 7) k="demo" ;; 9) k="rerun after recovery" ;; 9b) k="invalid-key drill" ;; esac
    line=$(grep -m1 "^$k:" "$RUNS" 2>/dev/null) || continue
    if [ "$line" = "$k: pending" ] || ! grep -q "^$s	" "$STEPS"; then
      grep -q "^$s	" "$STEPS" || step "$s" "$(step_title "$s")" "-" "interrupted: started with no recorded outcome; not run again from this evidence directory ($line)" FAIL 0 >&2
      echo "$s"; return 0
    fi
  done
  return 1
}
# live_done <key> <value>: replace the step's pending line with the run id it produced (or why it did not run).
live_done() {
  sed "s|^$1: pending\$|$1: $2|" "$RUNS" > "$RUNS.tmp" && mv "$RUNS.tmp" "$RUNS"
}
# enrichment_evidence <qb run id>: the run's own context.enrichment events (ruling 11125 #70.3). Prints
# "skipped" when there is exactly one and its data.status is "skipped"; otherwise what is wrong: "missing",
# "duplicate (N)", "status <s>", or "unreadable" (no events file, or any line that does not parse).
enrichment_evidence() {
  node -e 'let t; try { t = require("fs").readFileSync(process.argv[1], "utf8"); } catch { console.log("unreadable"); process.exit(0); }
const st = [];
for (const l of t.split("\n")) { if (!l.trim()) continue; let e; try { e = JSON.parse(l); } catch { console.log("unreadable"); process.exit(0); }
  if (e && e.type === "context.enrichment") st.push(e.data && typeof e.data.status === "string" ? e.data.status : "none"); }
console.log(st.length === 0 ? "missing" : st.length > 1 ? `duplicate (${st.length})` : st[0] === "skipped" ? "skipped" : `status ${st[0]}`);' "$QB_RUNS/$1/events.jsonl"
}
# context_ok <qb run id>: with --no-llm-context (ruling 11072; 11125 #70.3), the run's own record must show
# config.llmContext=false AND exactly one context.enrichment event with data.status=skipped. Missing, duplicate,
# unreadable or contradictory evidence (e.g. llmContext=false with status enriched) fails. Without the option there
# is no requirement.
context_ok() {
  [ "$NO_LLM_CONTEXT" -eq 1 ] || return 0
  [ "$(run_field "$1" config.llmContext)" = false ] && [ "$(enrichment_evidence "$1")" = skipped ]
}
# context_note <qb run id>: the step-row note for the selected deterministic-only context.
context_note() {
  [ "$NO_LLM_CONTEXT" -eq 1 ] && printf '; L2 context deterministic only: config.llmContext=%s, context.enrichment %s' "$(run_field "$1" config.llmContext)" "$(enrichment_evidence "$1")"
  return 0
}
# drill_verdict <outcome> <outcome_reason> <attempts> <patch exit> <proxy check exit>: PASS only on explicit evidence
# (ruling 11144 #5): an outcome that was read (an upper-case word) and is neither VERIFIED nor CANCELLED (a deadline or
# cancellation ends the attempt, #6), exactly agent_auth_failed, exactly 1 attempt, a nonzero patch exit, proxy check 0.
# An unmatched auth error or any missing or unreadable value is FAIL.
drill_verdict() {
  if [[ ${1:-} =~ ^[A-Z_]+$ ]] && [ "$1" != VERIFIED ] && [ "$1" != CANCELLED ] && [ "${2:-}" = agent_auth_failed ] && [ "${3:-}" = 1 ] \
    && [[ ${4:-} =~ ^[1-9][0-9]*$ ]] && [ "${5:-}" = 0 ]; then echo PASS; else echo FAIL; fi
}
# resources_snapshot <before|after>: Docker containers, volumes, networks and QB images, plus the volume names alone.
# Every command's failure counts (ruling 11072 #4): logs/resources-<x>.status is "ok" only when all of them succeeded,
# otherwise "failed: <commands>" and the return is 1. A nonempty listing that holds an error is not a snapshot.
resources_snapshot() {
  local failed="" out
  { echo "## docker ps -a"; docker ps -a 2>&1 || failed="$failed docker-ps"
    echo; echo "## docker volume ls"; docker volume ls 2>&1 || failed="$failed docker-volume-ls"
    echo; echo "## docker network ls"; docker network ls 2>&1 || failed="$failed docker-network-ls"
    echo; echo "## docker images --digests (qb)"
    if out=$(docker images --digests 2>&1); then printf '%s\n' "$out" | grep -E '^REPOSITORY|qb' || true
    else printf '%s\n' "$out"; failed="$failed docker-images"; fi
  } > "$LOGS/resources-$1.txt"
  if out=$(docker volume ls -q 2>/dev/null); then
    { [ -n "$out" ] && printf '%s\n' "$out"; } | LC_ALL=C sort > "$LOGS/volumes-$1.txt"
  else : > "$LOGS/volumes-$1.txt"; failed="$failed volume-names"; fi
  if [ -z "$failed" ]; then echo ok > "$LOGS/resources-$1.status"; return 0; fi
  echo "failed:$failed" > "$LOGS/resources-$1.status"; return 1
}
# The run's final outcome, from the manifest `qb show` prints (VERIFIED, FAILED, …).
outcome_of() { (cd "$WORK" && qb show "$1" 2>/dev/null) | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{try{console.log(JSON.parse(s.slice(0,s.lastIndexOf('}')+1)).outcome)}catch{console.log('unknown')}})"; }

# ── Ruling 11144: key hygiene, operator pauses, windows, holds, one attempt ─────────────────────────────────
# nokey <command or kit function> [args]: run it without ANTHROPIC_API_KEY in its environment (ruling 11144 #1: the
# real key stays out of installation, persistent services and logs). A subshell: the kit's own key is untouched.
nokey() { ( unset ANTHROPIC_API_KEY; "$@" ); }
now() { date +%s; }
# ask <prompt>: one line typed by the operator on the terminal (ruling 11144 #4): fd 9, opened on PAUSE_TTY
# (/dev/tty) at start, never the kit's stdin. If fd 9 is not open, ask opens PAUSE_TTY; if that fails, or at end of
# input, it fails and the caller holds. The prompt goes to stderr.
ask() {
  local a
  { : <&9; } 2>/dev/null || exec 9<"${PAUSE_TTY:-/dev/tty}" 2>/dev/null || { echo "  cannot read the operator's terminal (${PAUSE_TTY:-/dev/tty}): no answer" >&2; return 1; }
  printf '%s ' "$1" >&2; IFS= read -r a <&9 || return 1; printf '%s' "$a"
}
# last_usd: the last cumulative usage figure recorded (logs/usage.tsv), or nothing.
last_usd() { awk -F'\t' 'NF >= 2 { v = $2 } END { print v }' "$LOGS/usage.tsv" 2>/dev/null; }
is_usd() { [[ ${1:-} =~ ^[0-9]+(\.[0-9]+)?$ ]]; }
usd_ge() { awk -v a="$1" -v b="$2" 'BEGIN { exit !(a + 0 >= b + 0) }'; }
usd_gt() { awk -v a="$1" -v b="$2" 'BEGIN { exit !(a + 0 > b + 0) }'; }
# usage_answers <revoke 0|1> (ruling 11144 #4): the typed checks every pause shares. The observed cumulative usage of
# the dedicated workspace in USD must be a plain number (blank, "?", text or a sign holds: a blank dashboard is never
# zero) below 5 ($5 observed: stop and revoke) and not lower than the last recorded figure (a cumulative figure never
# falls: lower means stale or misread); then FRESH (refreshed now and reconciled); with <revoke>=1, REVOKED.
# Sets USD (the figure) and WHY (why it holds; empty when every answer is right). The raw answer is never echoed.
usage_answers() {
  local a prev; USD=""; WHY=""; prev=$(last_usd)
  if ! a=$(ask "Observed cumulative usage of the dedicated workspace, in USD (a number, e.g. 0.42):"); then WHY="no answer (end of input or no terminal)"
  elif ! is_usd "$a"; then WHY="the usage answer is not a number: never treat a blank or unreadable dashboard as zero"
  elif usd_ge "$a" 5; then USD=$a; WHY="usage $a USD reached the \$5 stop: stop here and revoke the key"
  elif is_usd "$prev" && usd_gt "$prev" "$a"; then USD=$a; WHY="usage $a USD is lower than the last recorded $prev USD: a cumulative figure never falls (stale or misread)"
  else
    USD=$a
    if ! a=$(ask "Type FRESH if that figure was refreshed just now and reconciled with the runs so far:") || [ "$a" != FRESH ]; then WHY="usage freshness not confirmed (FRESH was not typed)"
    elif [ "$1" = 1 ] && { ! a=$(ask "Type REVOKED once the real key shows revoked in the provider console:") || [ "$a" != REVOKED ]; }; then WHY="real key revocation not confirmed (REVOKED was not typed)"
    fi
  fi
  [ -z "$WHY" ]
}
# pause_record <tag> <what>: the outcome of a pause in logs/pause-<tag>.log. A hold (WHY set) is also written to
# logs/acceptance-held.tsv (shown under ACCEPTANCE HELD in evidence.md) and returns 1; a clearance adds USD to
# logs/usage.tsv.
pause_record() {
  local log="$LOGS/pause-$1.log"
  PROMPT_TAG=""
  [ -z "${USD:-}" ] || echo "usage typed: $USD USD" >> "$log"
  if [ -n "${WHY:-}" ]; then
    echo "RESULT HOLD: $WHY" >> "$log"
    printf '%s\t%s\n' "$1" "$2: $WHY" >> "$LOGS/acceptance-held.tsv"
    bold "HOLD ($2): $WHY. Nothing more is launched; acceptance is held."
    return 1
  fi
  printf '%s\t%s\n' "$1" "$USD" >> "$LOGS/usage.tsv"
  echo "RESULT CLEAR" >> "$log"
  return 0
}
# operator_pause <tag> <next launch> <previous run's volume tag, or - before the first run> <revoke 0|1> [zero]
# (ruling 11144 #4): a default-stop pause. Shows what to check and the previous run's volume_check RESULT, then needs
# usage_answers and CLEAR. A volume result other than "complete; cleanup clean" (or a baseline volume removed), any
# step 6 baseline volume missing from the name listing, any other answer, end of input, usage >= 5, a falling figure,
# or with "zero" (the baseline before step 7: no usage before the first task) a figure above 0, holds (return 1).
# The answers go to logs/pause-<tag>.log.
operator_pause() {
  local log="$LOGS/pause-$1.log" vol="RESULT complete; cleanup clean" a b
  [ "$3" = - ] || vol=$(tail -1 "$LOGS/$3-volumes.log" 2>/dev/null)
  bold "PAUSE before $2 (ruling 11144 #4). The default is STOP: only the exact answers asked for continue."
  echo "  Check now, in the provider console of the dedicated workspace (one key, verified \$10 provider limit):"
  echo "  - the cumulative usage, refreshed and reconciled with the runs so far (blank, stale or ambiguous is NOT zero);"
  echo "  - at \$5 observed, or any unexpected spend: do not continue; revoke the key;"
  echo "  - the previous run's volume status (logs/$3-volumes.log): ${vol:-missing}"
  [ ! -s "$LOGS/window-start" ] || echo "  - time left: $(( (7200 - ($(now) - $(cat "$LOGS/window-start"))) / 60 )) min of the 2-hour window; keep your own timer: stopping a run in flight and revoking the key are yours, also while this prompt waits (ruling 11147 §3)"
  [ "$4" != 1 ] || echo "  - revoke the real key NOW: the drill uses a dummy key only (the kit drops the real key from its own environment)"
  [ "${5:-}" != zero ] || echo "  - before the first task: the Console usage for the dedicated workspace must show a real \$0.00; a blank or still-loading dashboard is NOT zero: answer anything else to hold"
  { echo "pause before $2 at $(date -u +%Y-%m-%dT%H:%M:%SZ)"; echo "previous run volume status ($3): ${vol:-missing}"; } > "$log"
  PROMPT_TAG=$1   # on_signal holds this pause if it is interrupted at a prompt
  USD=""; WHY=""
  if [ "$vol" != "RESULT complete; cleanup clean" ] || grep -q 'baseline volume removed during run' "$LOGS/$3-volumes.log" 2>/dev/null; then
    WHY="the previous run's volume status is not complete and clean (${vol:-missing})"
  elif b=$(baseline_missing); then WHY="$b"
  elif usage_answers "$4"; then
    if [ "${5:-}" = zero ] && usd_gt "$USD" 0; then WHY="usage is $USD USD before step 7: the dedicated workspace must read exactly 0 before the first task"
    else { a=$(ask "Type CLEAR to launch $2 (anything else stops):") && [ "$a" = CLEAR ]; } || WHY="not cleared (CLEAR was not typed)"; fi
  fi
  pause_record "$1" "operator pause before $2"
}
# final_usage (ruling 11144 #4, #6): after the drill, the final attributable usage and the revocation evidence: the
# usage_answers with REVOKED. Any increase over the pre-drill figure (logs/usage.tsv 09b-pre), a missing pre-drill
# figure or any other answer holds (return 1): reconcile, delayed earlier charges included; a 401 is not assumed free.
final_usage() {
  local pre; pre=$(awk -F'\t' '$1 == "09b-pre" { v = $2 } END { print v }' "$LOGS/usage.tsv" 2>/dev/null)
  bold "FINAL USAGE after the drill (ruling 11144 #4, #6): refresh the dedicated workspace's usage; the real key must show revoked."
  echo "final usage after the drill at $(date -u +%Y-%m-%dT%H:%M:%SZ); pre-drill figure: ${pre:-none}" > "$LOGS/pause-09b-final.log"
  PROMPT_TAG=09b-final
  if usage_answers 1; then
    if ! is_usd "$pre"; then WHY="no pre-drill usage figure to compare with"
    elif usd_gt "$USD" "$pre"; then WHY="usage increased during the drill ($pre to $USD USD): hold for reconciliation (delayed earlier charges included; a 401 is not assumed free)"
    fi
  fi
  unset QB31_KEY
  pause_record 09b-final "final usage after the drill"
}
# baseline_hold <tag> (ruling 11144 #1): a step 6 baseline volume that volume_check noted as removed during the run
# holds acceptance, apart from its rc 1/2 verdicts: written to logs/acceptance-held.tsv; the caller makes the step HELD
# (a FAIL stays FAIL). Returns 0 when held. Read-only: nothing is inspected again or removed.
baseline_hold() {
  local v; v=$(sed -n 's/^note: \(.*\): baseline volume removed during run$/\1/p' "$LOGS/$1-volumes.log" 2>/dev/null | paste -sd' ' -)
  [ -n "$v" ] || return 1
  printf '%s\t%s\n' "$1" "step 6 baseline volume(s) removed during the run: $v" >> "$LOGS/acceptance-held.tsv"
  return 0
}
# baseline_missing (ruling 11144 #1): any step 6 baseline volume (logs/volumes-before.txt) no longer in the current
# volume NAME listing (docker volume ls -q: names only, read-only; no volume is inspected or removed). Prints what is
# missing, or why it cannot be checked (no valid baseline, the listing failed), and returns 0; returns 1 when every
# baseline volume is still listed (new volumes are fine).
baseline_missing() {
  local cur m
  [ "$(cat "$LOGS/resources-before.status" 2>/dev/null)" = ok ] && [ -f "$LOGS/volumes-before.txt" ] || { echo "no valid step 6 volume baseline to compare with"; return 0; }
  cur=$(docker volume ls -q 2>/dev/null) || { echo "the volume name listing failed: the step 6 baseline cannot be checked"; return 0; }
  m=$(printf '%s\n' "$cur" | grep -v '^$' | LC_ALL=C sort | LC_ALL=C comm -23 "$LOGS/volumes-before.txt" - | paste -sd' ' -)
  [ -n "$m" ] || return 1
  echo "step 6 baseline volume(s) no longer listed: $m"
  return 0
}
# has_result <pause log>: the pause or usage record finished (a RESULT line); a header alone is not a record.
has_result() { grep -q '^RESULT ' "$1" 2>/dev/null; }
# launched_any: a real agent task was launched from this evidence directory (a run-ids.txt line with a run id, "none"
# or "pending"; "not run (...)" lines are not launches).
launched_any() { awk '/^(demo|rerun after recovery|invalid-key drill): / && !/: not run/ { f = 1 } END { exit !f }' "$RUNS" 2>/dev/null; }
# attempt_end (ruling 11144 #4, #6): the final attributable usage and revocation evidence (usage_answers with REVOKED)
# whenever a real task was launched and the drill's own final record (pause-09b-final.log with a RESULT) did not run: after a stop,
# a hold or an interruption. Once per run of the kit (logs/pause-final.log; the audit-only --from 12 writes
# pause-final-12.log). A hold goes to ACCEPTANCE HELD.
attempt_end() {
  local tag=final
  [ "$NO_AGENT" -eq 0 ] && launched_any || return 0
  if [ "$FROM" = 12 ]; then tag=final-12; else has_result "$LOGS/pause-09b-final.log" && return 0; fi
  has_result "$LOGS/pause-$tag.log" && return 0   # a log without a RESULT line (the kit died at the prompt) is no record
  bold "FINAL USAGE (ruling 11144 #4, #6): refresh the dedicated workspace's usage and revoke the real key (it must show revoked)."
  echo "final usage at the end of the attempt at $(date -u +%Y-%m-%dT%H:%M:%SZ); last recorded figure: $(last_usd)" > "$LOGS/pause-$tag.log"
  PROMPT_TAG=$tag
  usage_answers 1
  unset QB31_KEY   # the key is revoked: the kit drops it (ruling 11147 §2)
  pause_record "$tag" "final usage at the end of the attempt"
}
# launch_ok <demo|rerun|drill> (ruling 11144 #1, #4), right before an agent launch; prints why when it refuses.
# rc 1 (HELD): less than the launch's 20-minute bound left in the 2 h since the kit first started (logs/window-start) or
# in the 90 min since step 7 started (logs/window-step7, recorded by the demo's own check), pauses included (ruling
# 11147 §3), or either time is missing; or a step 6
# baseline volume is no longer listed (baseline_missing).
# rc 2 (FAIL): Mode K no longer holds: a conflicting credential variable, or for a real task no ANTHROPIC_API_KEY, or
# for the drill the real key still set in the kit's own environment.
launch_ok() {
  local t s; t=$(now)
  [ "$1" != demo ] || [ -s "$LOGS/window-step7" ] || echo "$t" > "$LOGS/window-step7"
  s=$(cat "$LOGS/window-start" 2>/dev/null)
  [[ $s =~ ^[0-9]+$ ]] || { echo "no recorded kit start time (logs/window-start)"; return 1; }
  [ $((7200 - (t - s))) -ge 1200 ] || { echo "the two-hour window has $(( (7200 - (t - s)) / 60 )) min left: a launch needs its 20-minute bound (QB_RUN_DEADLINE_MS=1200000; ruling 11147 §3)"; return 1; }
  s=$(cat "$LOGS/window-step7" 2>/dev/null)
  [[ $s =~ ^[0-9]+$ ]] || { echo "no recorded step 7 start (logs/window-step7)"; return 1; }
  [ $((5400 - (t - s))) -ge 1200 ] || { echo "the 90-minute window from step 7 has $(( (5400 - (t - s)) / 60 )) min left: a launch needs its 20-minute bound (ruling 11147 §3)"; return 1; }
  if s=$(baseline_missing); then echo "$s"; return 1; fi
  if [ "$1" = drill ]; then
    no_other_creds || return 2
    [ -z "${QB31_KEY:-}" ] && [ -z "${ANTHROPIC_API_KEY:-}" ] || { echo "the real key is still held by the kit: the drill uses the dummy key only"; return 2; }
  else
    mode_k_env || return 2
  fi
  return 0
}
# launch_refused <n> <title> <expected> <why> <launch_ok rc>: rc 1 (a window) is HELD (also in acceptance-held.tsv),
# anything else FAIL; either way stop-on-failure blocks every later launch.
launch_refused() {
  local st=FAIL
  [ "$5" != 1 ] || { st=HELD; printf '%s\t%s\n' "$1" "not launched: $4" >> "$LOGS/acceptance-held.tsv"; }
  step "$1" "$2" "$3" "not launched: $4" "$st" 0
}
# pins_line: the pins and flags of this attempt, and the machine (ruling 11144 #5: same Codespace, pins and flags).
pins_line() { printf 'ref=%s kit=%s model=%s no-llm-context=%s mode-k=%s host=%s evidence=%s\n' "$REF" "$KIT_SHA256" "$AGENT_MODEL" "$NO_LLM_CONTEXT" "$MODE_K" "${CODESPACE_NAME:-$(hostname)}" "$EV"; }
# prereqs_missing: what of step 1's result is missing now (node 24, git, ollama, docker without sudo); empty when none.
prereqs_missing() {
  local m=""
  [ "$(node --version 2>/dev/null | sed -E 's/^v([0-9]+).*/\1/')" = 24 ] || m="$m node24"
  command -v git >/dev/null || m="$m git"
  command -v ollama >/dev/null || m="$m ollama"
  docker info >/dev/null 2>&1 || m="$m docker-without-sudo"
  printf '%s' "$m"
}
# attempt_preflight (ruling 11144 #1, #5), before any step; prints why and returns 1 to refuse.
# A --no-agent rehearsal refuses an evidence directory that holds a live attempt (run ids, pins, a window start, or a
# row of steps 4, 7, 8, 9b, 10 or 11 that a rehearsal never writes).
# One live attempt per Codespace and per evidence directory: --from 1 needs no Codespace marker (ATTEMPT_MARKER), no
# earlier QB run in QB_RUNS, and an evidence directory with no step row and no run id.
# --from 2 is the one continuation: the marker names this evidence directory; steps.tsv holds only step 1, PENDING
# (docker group re-login); the first run's logs/window-start exists; no run id, live proxy capture or step 7 start;
# not used before; the same pins, flags and machine (logs/pins.txt); prerequisites met; the operator types usage 0 and
# FRESH. The original PENDING row is then kept in logs/01-pending-original.tsv, BEFORE step 2 rewrites it.
# --from 12 is the one audit-only continuation (launches nothing): the marker names this evidence directory, the same
# pins, and the attempt ended FAIL, STOPPED, HELD or INTERRUPTED, or a live step is still pending; recorded in
# logs/audit-from-12.log.
attempt_preflight() {
  if [ "$NO_AGENT" -eq 1 ]; then
    if [ -s "$RUNS" ] || [ -e "$LOGS/pins.txt" ] || [ -e "$LOGS/window-start" ] \
      || awk -F'\t' '$1 ~ /^(4|7|8|9b|10|11)$/ && $5 != "SKIPPED" && $5 != "STOPPED" { f = 1 } END { exit !f }' "$STEPS" 2>/dev/null; then
      echo "refused: $EV holds a live attempt; a rehearsal uses its own evidence directory (QB31_EVIDENCE, default ~/qb31-rehearsal-evidence)"; return 1
    fi
    return 0
  fi
  local here=0; [ "$(cat "$ATTEMPT_MARKER" 2>/dev/null)" = "$EV" ] && here=1
  case "$FROM" in
    1)
      if [ -s "$STEPS" ] || [ -s "$RUNS" ]; then echo "refused: $EV already holds a walkthrough attempt (ruling 11144 #1: one logical attempt, no restart)"; return 1; fi
      [ ! -e "$ATTEMPT_MARKER" ] || { echo "refused: this Codespace already holds a live attempt ($ATTEMPT_MARKER: $(head -1 "$ATTEMPT_MARKER")): one logical attempt"; return 1; }
      [ -z "$(ls -A "$QB_RUNS" 2>/dev/null)" ] || { echo "refused: QB runs already exist in $QB_RUNS: a new attempt needs a fresh Codespace (one logical attempt)"; return 1; }
      return 0 ;;
    12)
      [ -f "$STEPS" ] && [ -d "$LOGS" ] && [ $here = 1 ] || { echo "refused: --from 12 audits this Codespace's own attempt ($EV): marker or evidence missing"; return 1; }
      [ -s "$LOGS/pins.txt" ] && [ "$(cat "$LOGS/pins.txt")" = "$(pins_line)" ] || { echo "refused: the pins, flags or machine differ from the attempt (logs/pins.txt)"; return 1; }
      [ ! -e "$LOGS/audit-from-12.log" ] || { echo "refused: the one audit-only continuation was already used (logs/audit-from-12.log)"; return 1; }
      awk -F'\t' '$5 ~ /^(FAIL|STOPPED|HELD|INTERRUPTED)$/ { f = 1 } END { exit !f }' "$STEPS" || grep -q ': pending$' "$RUNS" 2>/dev/null \
        || { echo "refused: --from 12 only after an attempt ended FAIL, STOPPED, HELD or INTERRUPTED, or with a live step pending"; return 1; }
      echo "audit-only continuation --from 12 at $(date -u +%Y-%m-%dT%H:%M:%SZ): step 12 and the final usage record only; nothing is launched" > "$LOGS/audit-from-12.log"
      return 0 ;;
  esac
  [ -f "$STEPS" ] && [ -d "$LOGS" ] || { echo "refused: --from 2 continues the first run's evidence directory ($EV), which is not there"; return 1; }
  [ $here = 1 ] || { echo "refused: --from 2 continues this Codespace's own attempt: $ATTEMPT_MARKER does not name $EV"; return 1; }
  awk -F'\t' 'NF { n++; if ($1 == "1" && $5 == "PENDING") p = 1 } END { exit !(n == 1 && p) }' "$STEPS" \
    || { echo "refused: --from 2 only continues a step 1 PENDING (docker group re-login) with no other step recorded (ruling 11144 #5)"; return 1; }
  [ -s "$LOGS/window-start" ] || { echo "refused: the first run's window start (logs/window-start) is missing: the window is never restarted"; return 1; }
  if [ -s "$RUNS" ] || [ -e "$LOGS/proxy" ] || [ -e "$LOGS/window-step7" ]; then echo "refused: an agent launch is recorded in $EV: no continuation (ruling 11144 #5)"; return 1; fi
  [ ! -e "$LOGS/01-pending-original.tsv" ] || { echo "refused: the one --from 2 continuation was already used (logs/01-pending-original.tsv)"; return 1; }
  [ -s "$LOGS/pins.txt" ] && [ "$(cat "$LOGS/pins.txt")" = "$(pins_line)" ] \
    || { echo "refused: the pins, flags or machine differ from the first run (logs/pins.txt): same Codespace, evidence directory and flags only"; return 1; }
  local miss; miss=$(prereqs_missing)
  [ -z "$miss" ] || { echo "refused: prerequisites not met:$miss"; return 1; }
  bold "--from 2 continuation (ruling 11144 #5): confirm the dedicated workspace's usage is still zero"
  if usage_answers 0 && usd_gt "$USD" 0; then WHY="usage is $USD USD, not zero: no continuation"; fi
  [ -z "$WHY" ] || { echo "refused: $WHY"; return 1; }
  grep -m1 $'^1\t' "$STEPS" > "$LOGS/01-pending-original.tsv"
  echo "resume --from 2 at $(date -u +%Y-%m-%dT%H:%M:%SZ): usage $USD USD (FRESH); prerequisites met; pins unchanged" > "$LOGS/resume-from-2.log"
  return 0
}
# attempt_start: on a fresh live attempt (--from 1), the kit's first start time (the windows), the pins and the
# Codespace marker (ATTEMPT_MARKER, holding this evidence directory). A continuation never re-creates any of them.
attempt_start() {
  [ "$NO_AGENT" -eq 0 ] && [ "$FROM" = 1 ] || return 0
  [ -s "$LOGS/window-start" ] || now > "$LOGS/window-start"
  [ -s "$LOGS/pins.txt" ] || pins_line > "$LOGS/pins.txt"
  [ -e "$ATTEMPT_MARKER" ] || echo "$EV" > "$ATTEMPT_MARKER"
  return 0
}
# on_signal <INT|TERM|HUP> (ruling 11144 #1, #5): the kit was interrupted. The step in flight is recorded INTERRUPTED
# (a stop like FAIL: nothing more is launched, no retry), the proxy watcher is stopped, the read-only step 12 audit runs
# (once a step 6 baseline was taken), then the final usage and revocation record (attempt_end) and evidence.md. Exit 130.
on_signal() {
  trap '' INT TERM HUP
  unset QB31_KEY   # ruling 11147 §2: the kit drops the key at once
  echo >&2; bold "Interrupted ($1): recording the attempt as INTERRUPTED; nothing more is launched."
  proxy_watch_stop   # also a watcher started inside demo_run's command substitution (logs/proxy-watch.pid)
  # Round 3: interrupted at a usage prompt (a pause or a final record): the record holds.
  if [ -n "${PROMPT_TAG:-}" ] && ! has_result "$LOGS/pause-$PROMPT_TAG.log"; then
    echo "RESULT HOLD: interrupted ($1) at the prompt: no answer recorded" >> "$LOGS/pause-$PROMPT_TAG.log"
    printf '%s\t%s\n' "$PROMPT_TAG" "interrupted ($1) at the usage prompt: no answer recorded" >> "$LOGS/acceptance-held.tsv"
  fi
  PROMPT_TAG=""
  if [ -n "${CURRENT_STEP:-}" ]; then
    step "$CURRENT_STEP" "$(step_title "$CURRENT_STEP")" "-" "INTERRUPTED by $1 during this step: no recorded outcome; the attempt ends (ruling 11144 #5)" INTERRUPTED 0
  fi
  if [ "${CURRENT_STEP:-}" != 12 ] && [ -e "$LOGS/resources-before.status" ]; then CURRENT_STEP=12; s12; fi
  CURRENT_STEP=""
  attempt_end
  write_evidence
  exit 130
}
install_traps() { trap 'on_signal INT' INT; trap 'on_signal TERM' TERM; trap 'on_signal HUP' HUP; trap 'on_exit' EXIT; }
# proc_start <pid>: the process's start time as ps reports it (empty when there is no such process).
proc_start() { ps -o lstart= -p "$1" 2>/dev/null | tr -s ' ' | sed 's/^ //; s/ $//'; }
# watch_pid_ok <pid> <recorded start>: the pid is alive and started when the kit recorded it (not a reused pid).
watch_pid_ok() { [ -n "${1:-}" ] && [ -n "${2:-}" ] && [ "$(proc_start "$1")" = "$2" ]; }
# proxy_watch_kill: on any exit, kill the watcher still named by logs/proxy-watch.pid, only if it is the one this kit
# started (watch_pid_ok); the file is removed either way.
proxy_watch_kill() {
  local w d st
  [ -s "${LOGS:-/nonexistent}/proxy-watch.pid" ] || return 0
  IFS=$'\t' read -r w d st < "$LOGS/proxy-watch.pid"
  ! watch_pid_ok "$w" "$st" || kill "$w" 2>/dev/null
  rm -f "$LOGS/proxy-watch.pid"
  return 0
}
# on_exit: the EXIT trap: the watcher (verified) and the run lock's holder.
on_exit() { unset QB31_KEY; proxy_watch_kill; lock_release; }
# take_lock (rounds 3-5): one copy of the kit at a time, for every live run (--from 1, 2 and 12): an exclusive,
# non-blocking flock on LOCK_FILE (next to ATTEMPT_MARKER). The kit itself never opens the lock file: a dedicated
# holder, `flock -n LOCK_FILE sh -c '<wait while the kit lives>'`, holds it (its stdin/stdout/stderr and fd 9 are not
# the kit's), so no other child of the kit (ollama serve, the proxy watcher, qb and its supervisor) can inherit it.
# The holder's sh (which inherits the lock descriptor from flock) ignores HUP, TERM and INT, so a signal to the kit's
# process group (an SSH drop, a kill) cannot free the lock while the kit is still in its handler (round 5, H6); it
# exits within a second of the kit, and the EXIT trap stops its whole process group at once (lock_release, H3). Refused, each with its own
# message (H1), when the lock file cannot be opened, when the holder does not start, when another copy holds the
# lock, or when flock (util-linux) is missing.
take_lock() {
  local me="${BASHPID:-$$}" ready="$LOCK_FILE.ready.$$" i=0 h
  command -v flock >/dev/null 2>&1 || { echo "refused: flock (util-linux) is required for a live run (one copy of the kit at a time)"; return 1; }
  ( : >>"$LOCK_FILE" ) 2>/dev/null || { echo "refused: cannot open the run lock file $LOCK_FILE"; return 1; }
  rm -f "$ready"
  set -m   # the holder gets its own process group: a signal to the kit's group never reaches it, and lock_release
           # stops flock, its sh and any sleep (all of which hold the inherited lock descriptor) together
  env -u ANTHROPIC_API_KEY -u CLAUDE_CODE_OAUTH_TOKEN -u ANTHROPIC_AUTH_TOKEN -u QB31_KEY \
    flock -n "$LOCK_FILE" sh -c 'trap "" HUP TERM INT; echo $$ > "$1"; while kill -0 "$2" 2>/dev/null; do sleep 1; done' qb31-lock "$ready" "$me" </dev/null >/dev/null 2>&1 9<&- &
  h=$!
  disown "$h" 2>/dev/null   # no job notice on the operator's terminal when lock_release stops it
  set +m
  while [ $i -lt 100 ]; do
    [ -s "$ready" ] && break
    kill -0 "$h" 2>/dev/null || break
    sleep 0.1; i=$((i + 1))
  done
  if [ -s "$ready" ]; then LOCK_HOLDER=$h; LOCK_HOLDER_SH=$(cat "$ready"); rm -f "$ready"; return 0; fi
  rm -f "$ready"
  if kill -0 "$h" 2>/dev/null; then
    kill -KILL -- "-$h" 2>/dev/null || kill -KILL "$h" 2>/dev/null
    echo "refused: the run lock holder did not start within 10 s ($LOCK_FILE); nothing was changed"
    return 1
  fi
  echo "refused: another copy of the kit holds $LOCK_FILE (or one exited in the last few seconds: retry): one run at a time (wait for it, or for its --from 12)"
  return 1
}
# lock_release: stop the lock holder this kit started: its whole process group (flock, its sh child, which ignores
# TERM, and any sleep; all hold the inherited lock descriptor) with KILL, so the lock is free at once; otherwise it
# would exit within a second of the kit.
lock_release() {
  case "${LOCK_HOLDER:-}" in ''|*[!0-9]*) ;; *) kill -KILL -- "-$LOCK_HOLDER" 2>/dev/null || kill -KILL "$LOCK_HOLDER" 2>/dev/null ;; esac
  case "${LOCK_HOLDER_SH:-}" in ''|*[!0-9]*) ;; *) kill -KILL "$LOCK_HOLDER_SH" 2>/dev/null ;; esac
  LOCK_HOLDER=""; LOCK_HOLDER_SH=""; return 0
}

# ── 1. Prerequisites (onboarding §1) ─────────────────────────────────────────
s1() {
  bold "1/12 Prerequisites: git, Node 24, Docker Engine, Ollama (needs sudo)"
  local t=$SECONDS
  local have=""
  [ "$(node --version 2>/dev/null | sed -E 's/^v([0-9]+).*/\1/')" = 24 ] && have="$have node24"
  command -v docker >/dev/null && have="$have docker"
  command -v ollama >/dev/null && have="$have ollama"
  [ -n "$have" ] && echo "  already installed, skipped:$have"
  nokey rec 01-prereqs "set -e
    sudo apt-get update && sudo apt-get install -y git curl ca-certificates zstd
    if ! echo '$have' | grep -q node24; then
      curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
      sudo apt-get install -y nodejs
    fi
    if ! echo '$have' | grep -q docker; then
      sudo install -m 0755 -d /etc/apt/keyrings
      sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
      sudo chmod a+r /etc/apt/keyrings/docker.asc
      echo \"deb [arch=\$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu \$(. /etc/os-release && echo \"\$VERSION_CODENAME\") stable\" | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
      sudo apt-get update && sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin
      sudo systemctl enable --now docker
      sudo usermod -aG docker \"\$USER\"
    fi
    if ! echo '$have' | grep -q ollama; then curl -fsSL https://ollama.com/install.sh | sh; fi"
  local rc=$?
  if [ $rc -ne 0 ]; then step 1 "Prerequisites (§1)" "all installed" "install failed (exit $rc; logs/01-prereqs.log)" FAIL $((SECONDS-t)); exit 1; fi
  if ! docker info >/dev/null 2>&1; then
    step 1 "Prerequisites (§1)" "git, Node 24, Docker, Ollama installed; docker works without sudo after re-login" "installed; docker needs re-login" "PENDING" $((SECONDS-t))
    bold "Log out and back in (so 'docker' works without sudo), then, in the same Codespace (the kit asks for the key again; do not export it), run once:  ${QB31_EVIDENCE:+QB31_EVIDENCE=$QB31_EVIDENCE }bash $0 --ref $REF --kit-sha256 $KIT_SHA256 --no-llm-context --agent-model $AGENT_MODEL --mode-k --from 2"
    exit 0
  fi
  step 1 "Prerequisites (§1)" "git, Node 24, Docker, Ollama installed; docker works without sudo after re-login" "installed; $(node --version); docker without sudo OK${have:+; preinstalled:$have}" PASS $((SECONDS-t))
}

# ── 2. QB at the given ref (§1) ──────────────────────────────────────────────
s2() {
  bold "2/12 QB install at $REF"
  local t=$SECONDS
  if docker info >/dev/null 2>&1; then :; else echo "docker still needs sudo: log out and back in first"; exit 1; fi
  # Step 1 ended PENDING (re-login for the docker group); docker now works without sudo.
  grep -q $'^1\t.*\tPENDING\t' "$STEPS" && sed -i -E $'s/^(1\t[^\t]*\t[^\t]*\t)[^\t]*\tPENDING/\\1installed; docker without sudo OK after re-login\tPASS/' "$STEPS"
  [ -d "$QBDIR/.git" ] || nokey git clone -q "$REPO_URL" "$QBDIR"
  nokey rec 02-install "set -e; cd '$QBDIR'; git fetch -q origin; git checkout -q '$REF'; git rev-parse HEAD; npm ci"
  local rc=$? head; head=$(nokey git -C "$QBDIR" rev-parse HEAD 2>/dev/null)
  step 2 "QB install at the given SHA, npm ci (§1)" "succeeds" "HEAD $head; npm ci exit $rc" "$([ $rc -eq 0 ] && echo PASS || echo FAIL)" $((SECONDS-t))
}

# ── 3. Local model (§1) ──────────────────────────────────────────────────────
s3() {
  bold "3/12 Local model: ollama pull $QB_MODEL"
  local t=$SECONDS
  nokey ensure_ollama   # ollama serve, if started here, keeps running: never with the key (ruling 11144 #1)
  nokey rec 03-model "set -e; ollama pull '$QB_MODEL'; ollama list"
  if grep -q "${QB_MODEL%%:*}" "$LOGS/03-model.log"; then step 3 "ollama pull $QB_MODEL (§1)" "model listed by ollama list" "listed" PASS $((SECONDS-t))
  else step 3 "ollama pull $QB_MODEL (§1)" "model listed by ollama list" "not listed (logs/03-model.log)" FAIL $((SECONDS-t)); fi
}

# ── 4. Sign-in (§1) — interactive, NOT recorded ──────────────────────────────
s4() {
  if [ $NO_AGENT -eq 1 ]; then step 4 "qb auth login (§1)" "signed in; qb auth status shows an expiry" "rehearsal (--no-agent): not signed in" SKIPPED 0; return; fi
  if [ $MODE_K -eq 1 ]; then
    bold "4/12 Mode K: the key you entered is given to doctor for this one command (no API call); no subscription sign-in. Recording doctor's agent-auth row."
    local t=$SECONDS
    with_key rec 04-auth-status "cd '$QBDIR' && node qb.js doctor"
    local row; row=$(grep -m1 'agent-auth' "$LOGS/04-auth-status.log" | tr -s ' ')
    local ok=FAIL; echo "$row" | grep -q 'validity not verified' && ok=PASS
    step 4 "Mode K sign-in: ANTHROPIC_API_KEY (§1)" "agent-auth: set; validity not verified (no API call)" "${row:-no agent-auth row}" $ok $((SECONDS-t))
    [ $ok = PASS ] || { bold "agent-auth does not show the key: the attempt ends here (ruling 11144 #5: no resume after a FAIL)."; write_evidence; exit 1; }
    return
  fi
  # Ruling 11144 #1: Mode K only. The subscription sign-in is never run by this kit (preflight_mode_k refuses earlier).
  step 4 "Sign-in (§1)" "Mode K (--mode-k, ANTHROPIC_API_KEY)" "refused: not Mode K; this kit never runs the subscription sign-in (ruling 11144 #1)" FAIL 0
  write_evidence; exit 1
}

# ── 5. qb doctor (§2) ────────────────────────────────────────────────────────
s5() {
  bold "5/12 qb doctor"
  local t=$SECONDS
  with_key rec 05-doctor "cd '$QBDIR' && node qb.js doctor"; local rc=$?
  local mem; mem=$(grep -o 'memory.*' "$LOGS/05-doctor.log" | head -1 | tr -s ' ')
  local ok=FAIL fails; fails=$(grep -o '✗ [a-z-]*' "$LOGS/05-doctor.log" | tr '\n' ' ')
  if [ $NO_AGENT -eq 1 ]; then
    # Not signed in by design: the only acceptable problem is agent-auth; memory must be ✓.
    [ "$fails" = "✗ agent-auth " ] && grep -q '✓ memory' "$LOGS/05-doctor.log" && ok=PASS
    step 5 "qb doctor (§2)" "rehearsal: memory ✓; only agent-auth ✗ (not signed in)" "exit $rc; ${fails:-no problems}; $mem" $ok $((SECONDS-t))
  else
    [ $rc -eq 0 ] && ok=PASS
    step 5 "qb doctor (§2)" "exit 0; memory ✓; agent-auth validity not verified (!)" "exit $rc; $mem" $ok $((SECONDS-t))
  fi
}

# ── 6. Demo repository (§3) ──────────────────────────────────────────────────
s6() {
  bold "6/12 Demo repository + qb doctor --repo"
  local t=$SECONDS
  # Docker resources before the first live run (the step 12 baseline); a failed baseline fails this step (11072 #4).
  [ "$(cat "$LOGS/resources-before.status" 2>/dev/null)" = ok ] || resources_snapshot before
  local base; base=$(cat "$LOGS/resources-before.status" 2>/dev/null)
  rm -rf "$DEMO"; mkdir -p "$DEMO/src" "$DEMO/test"
  ( unset ANTHROPIC_API_KEY; cd "$DEMO" && git init -q && git config user.name "QB Demo" && git config user.email "demo@example.invalid"
    echo "module.exports = {};" > src/utils.js
    printf "const { test } = require('node:test');\ntest('placeholder', () => {});\n" > test/utils.test.js
    echo '{ "name": "qb-demo", "version": "1.0.0", "scripts": { "test": "node --test" } }' > package.json
    npm install --package-lock-only >/dev/null 2>&1 && git add -A && git commit -qm "demo base" )
  with_key rec 06-doctor-repo "cd '$WORK' && node '$QBDIR/qb.js' doctor --repo qb-demo"; local rc=$?
  local ok=FAIL; grep -q '✓ repository' "$LOGS/06-doctor-repo.log" && grep -q '✓ test-runner.*node-test' "$LOGS/06-doctor-repo.log" && [ "$base" = ok ] && ok=PASS
  step 6 "Demo repo + qb doctor --repo qb-demo (§3)" "repository ✓, test-runner ✓ node-test; baseline resource listing ok" "doctor exit $rc; baseline resource listing ${base:-missing}" $ok $((SECONDS-t))
}

# follow <container> <dir>: follow one proxy container's log into <dir>/<container>.log until the stream ends, then
# record docker's exit status in <dir>/<container>.exit (ruling 11072 #1). Killed (TERM): its docker child goes too.
follow() {
  docker logs -f "$1" > "$2/$1.log" 2>&1 &
  local child=$!
  trap 'kill "$child" 2>/dev/null' TERM
  wait "$child"
  echo $? > "$2/$1.exit"
}
# proxy_mounts <container> <dir> (rulings 11132 D1, 11134 #70.1): read-only, while the proxy exists. Records, tied to
# the sandbox run id (the name before "-proxy-") and the container id: the image's Config.Volumes, each mount's type,
# name, destination and rw (never Source, Env, labels or a raw inspect), and each volume's references (containers
# using it) before teardown. <dir>/mounts.tsv gets one row per mount:
#   run id, container, container id, image id, Config.Volumes, type, name, destination, rw, references (comma list)
# <dir>/mounts-status.tsv gets "<container>\tok\t<declared destinations, comma list, or ->" only when the capture is
# valid: full hex container and image ids, readable Config.Volumes, well-formed mount rows with no duplicate
# destination, valid volume names, valid references that include the proxy itself, and a mount row for every
# destination the image declares. Mount types are volume, bind or tmpfs only. Anything else (a container gone before capture, an inspect error, an empty or
# partial answer) is "<container>\tfailed: <what>", which makes the volume evidence incomplete. Nothing is removed.
proxy_mounts() {
  local p="$1" d="$2" ids cid img vols decl="" mounts out refs r line rest type name dst rw rows="" seen="" x
  local vre='^[A-Za-z0-9][A-Za-z0-9_.-]+$' cre='^[A-Za-z0-9][A-Za-z0-9_.-]*$' jre='^\{("/[^",]*":\{\})(,"/[^",]*":\{\})*\}$'
  local -a R
  fail_() { printf '%s\tfailed: %s\n' "$p" "$(printf '%s' "$1" | head -1 | cut -c1-160)" >> "$d/mounts-status.tsv"; return 1; }
  ids=$(docker inspect -f '{{.Id}} {{.Image}}' "$p" 2>&1) || { fail_ "container inspect: ${ids:-no message}"; return 1; }
  cid=${ids%% *}; img=${ids#* }
  [[ $cid =~ ^[0-9a-f]{64}$ && $img =~ ^sha256:[0-9a-f]{64}$ ]] || { fail_ "container inspect: unreadable answer: ${ids:-empty}"; return 1; }
  vols=$(docker image inspect -f '{{json .Config.Volumes}}' "$img" 2>&1) || { fail_ "image inspect $img: ${vols:-no message}"; return 1; }
  case "$vols" in
    null|'{}') decl="" ;;
    *) [[ $vols =~ $jre ]] || { fail_ "image inspect $img: unreadable Config.Volumes: ${vols:-empty}"; return 1; }
       decl=$(printf '%s' "$vols" | grep -o '"/[^",]*":' | sed 's/^"//; s/":$//') ;;
  esac
  mounts=$(docker inspect -f '{{range .Mounts}}{{.Type}}{{"\t"}}{{.Name}}{{"\t"}}{{.Destination}}{{"\t"}}{{.RW}}{{"\n"}}{{end}}' "$p" 2>&1) \
    || { fail_ "mounts inspect: ${mounts:-no message}"; return 1; }
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    # split on single tabs (read would merge an empty Name into the next field)
    [ "$(printf '%s' "$line" | tr -cd '\t' | wc -c | tr -d ' ')" = 3 ] || { fail_ "malformed mount row: $line"; return 1; }
    type=${line%%$'\t'*}; rest=${line#*$'\t'}; name=${rest%%$'\t'*}; rest=${rest#*$'\t'}; dst=${rest%%$'\t'*}; rw=${rest#*$'\t'}
    [[ $type =~ ^[a-z]+$ && $dst == /* && ( $rw == true || $rw == false ) ]] || { fail_ "malformed mount row: $line"; return 1; }
    case "$type" in volume|bind|tmpfs) ;; *) fail_ "unsupported mount type $type at $dst"; return 1 ;; esac
    printf '%s' "$seen" | grep -qxF -- "$dst" && { fail_ "duplicate mount destination $dst"; return 1; }
    seen+="$dst"$'\n'
    refs=""
    if [ "$type" = volume ]; then
      [[ $name =~ $vre ]] || { fail_ "invalid volume name at $dst: ${name:-empty}"; return 1; }
      out=$(docker ps -a --filter "volume=$name" --format '{{.Names}}' 2>&1) || { fail_ "references of $name: ${out:-no message}"; return 1; }
      refs=$(printf '%s\n' "$out" | grep -v '^$' | paste -sd, -)
      IFS=, read -ra R <<< "$refs"
      for r in "${R[@]}"; do [[ $r =~ $cre ]] || { fail_ "invalid reference of $name: $r"; return 1; }; done
      case ",$refs," in *",$p,"*) ;; *) fail_ "references of $name do not list the proxy itself (${refs:-none})"; return 1 ;; esac
    fi
    rows+=$(printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s' "${p%-proxy-*}" "$p" "$cid" "$img" "$vols" "$type" "$name" "$dst" "$rw" "$refs")$'\n'
  done <<< "$mounts"
  while IFS= read -r x; do
    [ -n "$x" ] || continue
    printf '%s' "$seen" | grep -qxF -- "$x" || { fail_ "declared volume $x has no mount"; return 1; }
  done <<< "$decl"
  printf '%s' "$rows" >> "$d/mounts.tsv"
  x=$(printf '%s\n' "$decl" | grep -v '^$' | paste -sd, -)
  printf '%s\tok\t%s\n' "$p" "${x:--}" >> "$d/mounts-status.tsv"
}
# proxy_volumes_after <dir> (ruling 11132 D1): after the run's cleanup, read-only: each validly named volume captured in
# <dir>/mounts.tsv is "gone" (only Docker's exact not-found answer for that volume: "Error response from daemon: get
# <name>: no such volume" or "Error: No such volume: <name>"), "remains (references: …); new since step 6 | in the step 6 baseline"
# (compared with logs/volumes-before.txt), or "unknown (…)" on any other answer. Writes <dir>/volumes-after.tsv. A
# volume it cannot name is left without an after-state, which volume_check reports as incomplete.
proxy_volumes_after() {
  local d="$1" name out refs st base="$LOGS/volumes-before.txt"
  : > "$d/volumes-after.tsv"
  [ -s "$d/mounts.tsv" ] || return 0
  while read -r name; do
    [ -n "$name" ] || continue
    if out=$(docker volume inspect -f '{{.Name}}' "$name" 2>&1); then
      if refs=$(docker ps -a --filter "volume=$name" --format '{{.Names}}' 2>&1); then
        st="remains (references: $(printf '%s\n' "$refs" | grep -v '^$' | paste -sd, - | sed 's/^$/none/'))"
        if [ ! -f "$base" ]; then st="$st; no step 6 baseline"
        elif grep -qxF -- "$name" "$base"; then st="$st; in the step 6 baseline"
        else st="$st; new since step 6"; fi
      else st="unknown (reference listing failed: $(printf '%s' "${refs:-no message}" | head -1 | cut -c1-120))"; fi
    elif [ "$out" = "Error response from daemon: get $name: no such volume" ] || [ "$out" = "Error: No such volume: $name" ]; then st=gone
    else st="unknown (volume inspect failed: $(printf '%s' "${out:-no message}" | head -1 | cut -c1-120))"; fi
    printf '%s\t%s\n' "$name" "$st" >> "$d/volumes-after.tsv"
  done < <(awk -F'\t' '$6 == "volume" && $7 ~ /^[A-Za-z0-9][A-Za-z0-9_.-]+$/ { print $7 }' "$d/mounts.tsv" | LC_ALL=C sort -u)
}
# volume_check <tag> (rulings 11132 D1, 11134 #70): the volume evidence of one run, written to logs/<tag>-volumes.log,
# judged twice and separately:
#   completeness: a valid step 6 baseline (resources-before.status ok); at least one followed proxy; exactly one "ok"
#     capture per followed proxy; well-formed mounts rows (run id = container prefix, 64-hex container id, sha256
#     image id, mount type volume/bind/tmpfs, readable Config.Volumes, valid volume names, valid references including
#     the proxy) for followed proxies only, with one container id, image id and Config.Volumes per proxy whose declared
#     destinations equal the capture status row's, a row for every declared destination and none twice; each distinct captured volume reconciled to exactly one valid
#     after-state that agrees with the baseline (and does not claim there is none), with valid references, and no
#     after-state for an uncaptured volume. A remaining volume that
#     is new since step 6 but not confirmably this run's (not anonymous, or referenced by another run's container)
#     is ownership unknown. Any of these: "RESULT incomplete: …", rc 1.
#   cleanup: with complete evidence, a new run-owned anonymous volume (not in the baseline, captured from and
#     referenced only by this run's containers) still present after cleanup is "RESULT complete; cleanup FAILED: …",
#     rc 2. Baseline volumes that remain are reported, never failed; one removed during the run is a reported note
#     ("baseline volume removed during run"). Otherwise "RESULT complete; cleanup clean", rc 0.
# Either nonzero fails the live step, so stop-on-failure blocks every later launch. Read-only: nothing is removed.
volume_check() {
  local d="$LOGS/proxy/$1" base="$LOGS/volumes-before.txt" baseok=0 out problems leftovers nleft summary notes f
  local -a files=()
  [ "$(cat "$LOGS/resources-before.status" 2>/dev/null)" = ok ] && [ -f "$base" ] && baseok=1
  for f in "fol:$d/followers.tsv" "st:$d/mounts-status.tsv" "m:$d/mounts.tsv" "b:$base" "a:$d/volumes-after.tsv"; do
    files+=("f=${f%%:*}"); if [ -f "${f#*:}" ]; then files+=("${f#*:}"); else files+=(/dev/null); fi
  done
  out=$(awk -F'\t' -v baseok="$baseok" '
    function vname(s) { return s ~ /^[A-Za-z0-9][A-Za-z0-9_.-]+$/ }
    function cname(s) { return s ~ /^[A-Za-z0-9][A-Za-z0-9_.-]*$/ }
    function hex(s, n) { return length(s) == n && s ~ /^[0-9a-f]+$/ }
    function prob(s) { print "P\t" s }
    # canon(list): a comma list of destinations, sorted and comma-joined ("-" or empty is the empty set)
    function canon(l,   A, n, i, j, t, o) {
      if (l == "-" || l == "") return ""
      n = split(l, A, ","); for (i = 2; i <= n; i++) { t = A[i]; for (j = i - 1; j >= 1 && A[j] > t; j--) A[j + 1] = A[j]; A[j + 1] = t }
      o = A[1]; for (i = 2; i <= n; i++) o = o "," A[i]; return o }
    # jdecl(s): the destinations of a Config.Volumes answer as a canon() list; "!" when the answer is unreadable
    function jdecl(s,   o) {
      if (s == "null" || s == "{}") return ""
      if (s !~ /^[{]"\/[^",]*":[{][}](,"\/[^",]*":[{][}])*[}]$/) return "!"
      o = ""; while (match(s, /"\/[^",]*":/)) { o = o (o == "" ? "" : ",") substr(s, RSTART + 1, RLENGTH - 3); s = substr(s, RSTART + RLENGTH) }
      return canon(o) }
    f == "fol" { if ($1 != "") { fol[$1] = 1; nfol++ }; next }
    f == "st" { if ($1 == "") next; nst[$1]++; st[$1] = $2
      if ($2 == "ok") { if (NF != 3 || $3 == "") stbad[$1] = 1; else decl[$1] = $3 }
      next }
    f == "m" {
      if ($0 == "") next
      rid = $2; sub(/-proxy-.*/, "", rid)
      ok = (NF == 10 && $2 ~ /-proxy-/ && $1 == rid && cname($2) && hex($3, 64) && substr($4, 1, 7) == "sha256:" && hex(substr($4, 8), 64) \
            && $6 ~ /^(volume|bind|tmpfs)$/ && substr($8, 1, 1) == "/" && ($9 == "true" || $9 == "false") && jdecl($5) != "!")
      nr = 0
      if (ok && $6 == "volume") {
        ok = vname($7); nr = split($10, R, ","); self = 0
        for (i = 1; i <= nr; i++) { if (!cname(R[i])) ok = 0; if (R[i] == $2) self = 1 }
        if (!self) ok = 0
      }
      if (!ok) { prob("malformed mounts row " FNR " (" $2 ")"); next }
      if ($2 in mp) { if (pid[$2] != $3 || pimg[$2] != $4 || pvols[$2] != $5) incons[$2] = 1 }
      else { pid[$2] = $3; pimg[$2] = $4; pvols[$2] = $5 }
      mp[$2] = 1
      if (($2, $8) in dest) prob($2 ": duplicate mount destination " $8)
      dest[$2, $8] = 1
      if ($6 == "volume") { vol[$7] = 1; if (!($7 in vrid)) vrid[$7] = $1; for (i = 1; i <= nr; i++) if (index(R[i], $1 "-") != 1) foreign[$7] = 1 }
      next }
    f == "b" { if ($0 != "") inb[$0] = 1; next }
    f == "a" {
      if ($0 == "") next
      if (NF != 2 || !vname($1)) { prob("malformed after-state row " FNR); next }
      na[$1]++; as[$1] = $2
      if (!($1 in vol)) prob($1 ": after-state for an uncaptured volume")
      next }
    END {
      if (!baseok) prob("no valid step 6 baseline")
      if (nfol == 0) prob("no proxy followed")
      for (p in fol) {
        if (!(p in nst)) { prob(p ": no mounts capture"); continue }
        if (nst[p] > 1) { prob(p ": " nst[p] " capture status rows"); continue }
        if (st[p] != "ok") { prob(p ": " st[p]); continue }
        if (p in stbad) { prob(p ": malformed capture status"); continue }
        if (p in incons) { prob(p ": inconsistent container id, image id or Config.Volumes across its mounts rows"); continue }
        if ((p in mp) && canon(decl[p]) != jdecl(pvols[p])) { prob(p ": declared destinations differ between the capture status (" decl[p] ") and Config.Volumes (" pvols[p] ")"); continue }
        if (decl[p] != "-") { n = split(decl[p], D, ","); for (i = 1; i <= n; i++) if (!((p, D[i]) in dest)) prob(p ": declared " D[i] ": no mount row") }
      }
      for (p in mp) if (!(p in fol) || nst[p] != 1 || st[p] != "ok") prob(p ": mounts row without an ok capture")
      nv = gone = remain = base = left = 0
      for (v in vol) {
        nv++
        if (!(v in na)) { prob(v ": no after-state"); continue }
        if (na[v] > 1) { prob(v ": " na[v] " after-states"); continue }
        s = as[v]
        if (s == "gone") { gone++; if (baseok && (v in inb)) print "N\t" v ": baseline volume removed during run"; continue }
        if (s ~ /^unknown/) { prob(v ": " s); continue }
        if (s !~ /^remains \(references: [^)]*\); (new since step 6|in the step 6 baseline|no step 6 baseline)$/) { prob(v ": malformed after-state"); continue }
        rr = s; sub(/^remains \(references: /, "", rr); sub(/\); [^)]*$/, "", rr); badref = 0
        if (rr != "none") { nq = split(rr, Q, ","); for (i = 1; i <= nq; i++) { if (!cname(Q[i])) badref = 1; else if (index(Q[i], vrid[v] "-") != 1) foreign[v] = 1 } }
        if (badref) { prob(v ": malformed after-state (invalid reference)"); continue }
        remain++
        if (!baseok) continue
        if (s ~ /; no step 6 baseline$/) { prob(v ": after-state says no step 6 baseline, but a valid baseline exists"); continue }
        if ((v in inb) != (s ~ /in the step 6 baseline$/)) { prob(v ": after-state contradicts the step 6 baseline"); continue }
        if (v in inb) { base++; continue }
        if (hex(v, 64) && !(v in foreign)) { left++; print "L\t" v; continue }
        prob(v ": ownership unknown (new since step 6; " (hex(v, 64) ? "referenced by another run" : "not an anonymous volume") ")")
      }
      printf "S\t%d captured volume(s): %d gone, %d remain (%d in the step 6 baseline, %d new run-owned)\n", nv, gone, remain, base, left
    }' "${files[@]}" 2>&1)
  problems=$(printf '%s\n' "$out" | awk -F'\t' '$1 == "P" { printf " %s;", $2 }')
  leftovers=$(printf '%s\n' "$out" | awk -F'\t' '$1 == "L" { print $2 }' | LC_ALL=C sort | paste -sd' ' -)
  nleft=$(printf '%s\n' "$out" | grep -c '^L	')
  summary=$(printf '%s\n' "$out" | awk -F'\t' '$1 == "S" { print $2 }')
  notes=$(printf '%s\n' "$out" | awk -F'\t' '$1 == "N" { print "note: " $2 }')
  [ -n "$summary" ] || problems="$problems volume check failed: $(printf '%s' "${out:-no output}" | head -1 | cut -c1-120);"
  {
    echo "$1: ${summary:-unreadable}"
    cat "$d/volumes-after.tsv" 2>/dev/null
    [ -z "$notes" ] || printf '%s\n' "$notes"
    if [ -n "$problems" ]; then echo "RESULT incomplete:$problems${leftovers:+ also new run-owned volume(s) remain: $leftovers}"
    elif [ -n "$leftovers" ]; then echo "RESULT complete; cleanup FAILED: $nleft new run-owned volume(s) remain after cleanup: $leftovers"
    else echo "RESULT complete; cleanup clean"; fi
  } > "$LOGS/$1-volumes.log"
  [ -n "$problems" ] && return 1
  [ -n "$leftovers" ] && return 2
  return 0
}
# proxy_watch_start <tag>: while a real run is live, follow every QB proxy container's log (they are removed when the
# run ends) into logs/proxy/<tag>/<container>.log; each follower's pid is kept for proxy_watch_stop.
proxy_watch_start() {
  PROXY_DIR="$LOGS/proxy/$1"; mkdir -p "$PROXY_DIR"; : > "$PROXY_DIR/followers.tsv"
  ( unset ANTHROPIC_API_KEY   # ruling 11144 #1: a background process, never with the key
    while :; do
      for p in $(docker ps --filter 'name=-proxy-' --format '{{.Names}}' 2>/dev/null); do
        if [ ! -e "$LOGS/proxy/$1/$p.log" ]; then
          follow "$p" "$LOGS/proxy/$1" &
          printf '%s\t%s\n' "$p" "$!" >> "$LOGS/proxy/$1/followers.tsv"
          proxy_mounts "$p" "$LOGS/proxy/$1"   # ruling 11132 D1: while the proxy exists
        fi
      done
      sleep 1
    done ) >/dev/null 2>&1 &
  PROXY_WATCH=$!
  # Round 3: s7/s9 run demo_run in a command substitution, so the parent shell (on_signal, the EXIT trap) finds the
  # watcher through this file, never through PROXY_WATCH.
  # Round 4: with the watcher's start time, so a stale file (the kit died without its traps) never names a reused pid.
  printf '%s\t%s\t%s\n' "$PROXY_WATCH" "$PROXY_DIR" "$(proc_start "$PROXY_WATCH")" > "$LOGS/proxy-watch.pid"
}
# proxy_watch_stop: stop looking for new containers (the watcher named by PROXY_WATCH, or by logs/proxy-watch.pid when
# called from the parent shell) and give each follower ~15 s to end by itself. A capture is
# "complete" only when its follower exited 0 AND docker inspect positively confirms the container exited
# (Running=false) or was removed (No such object/container): the stream ended because the container did. A follower
# that exits nonzero (a Docker or transport error, even after valid records) is "failed (follower exit N)"; one still
# running is killed and "truncated"; exit 0 with the container still running is "incomplete"; an inspect that cannot
# answer (empty, daemon/transport/permission error, any other state) is "unknown" (ruling 11125 #70.1). Writes
# capture.tsv, then redacts.
proxy_watch_stop() {
  local w="${PROXY_WATCH:-}" d="${PROXY_DIR:-}" st p pid state rc running end=$((SECONDS+15))
  if [ -z "$w" ]; then
    [ -s "$LOGS/proxy-watch.pid" ] || return 0
    IFS=$'\t' read -r w d st < "$LOGS/proxy-watch.pid"
    # Round 4: only the watcher this kit started (same pid AND start time); a stale file is removed, nothing killed.
    watch_pid_ok "$w" "$st" && [ -d "$d" ] || { echo "  note: stale logs/proxy-watch.pid ($w) does not name this kit's watcher: removed, nothing stopped" >&2; rm -f "$LOGS/proxy-watch.pid"; return 0; }
  fi
  kill "$w" 2>/dev/null; wait "$w" 2>/dev/null; PROXY_WATCH=""; rm -f "$LOGS/proxy-watch.pid"
  : > "$d/capture.tsv"
  while IFS=$'\t' read -r p pid; do
    [ -n "$p" ] || continue
    while kill -0 "$pid" 2>/dev/null && [ $SECONDS -lt $end ]; do sleep 1; done
    if kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null; state=truncated
    else
      rc=$(cat "$d/$p.exit" 2>/dev/null)
      if [ "$rc" != 0 ]; then state="failed (follower exit ${rc:-unknown})"
      else
        # Ruling 11125 #70.1: only a positive answer establishes the end: Running=false (exited), or "No such
        # object/container" (removed). Empty output, a daemon/transport/permission error or any other answer is unknown.
        if running=$(docker inspect -f '{{.State.Running}}' "$p" 2>&1); then
          case "$running" in
            false) state=complete ;;
            true) state="incomplete (container still running)" ;;
            *) state="unknown (inspect said: ${running:-nothing})" ;;
          esac
        elif printf '%s' "$running" | grep -qiE 'cannot connect|permission denied|error during connect|daemon is not running|timeout|refused'; then
          state="unknown (inspect failed: $(printf '%s' "$running" | head -1 | cut -c1-120))"
        elif printf '%s' "$running" | grep -qE '^(Error: No such (object|container)|Error response from daemon: No such container): '; then
          state=complete
        else state="unknown (inspect failed: $(printf '%s' "${running:-no message}" | head -1 | cut -c1-120))"; fi
      fi
    fi
    printf '%s\t%s\n' "$p" "$state" >> "$d/capture.tsv"
  done < "$d/followers.tsv"
  for f in "$d"/*.log; do [ -e "$f" ] && redact "$f"; done
}
# proxy_check <tag> <qb run id>: check logs/proxy/<tag> against the run's own sandbox run ids; the report goes to
# logs/<tag>-proxy-hosts.log and is shown indented; returns the check's status.
proxy_check() {
  node -e "$PROXY_HOSTS_JS" "$LOGS/proxy/$1" $(sandbox_ids "$2") > "$LOGS/$1-proxy-hosts.log" 2>&1; local rc=$?
  sed 's/^/    /' "$LOGS/$1-proxy-hosts.log"; return $rc
}

demo_run() {  # demo_run <log name> <proxy tag> → prints the new run id, or "none"; QB_RUN_DEADLINE_MS=1200000 (11144 #6)
  local before; before=$(newest_run)
  proxy_watch_start "$2"
  with_key rec "$1" "cd '$WORK' && QB_RUN_DEADLINE_MS=1200000 node '$QBDIR/qb.js' 'Add a clamp(n, min, max) function to src/utils.js that bounds n to [min, max]' --repo qb-demo --agent claude-code --max-retries 1 $MODEL_ARGS $CONTEXT_ARGS --contract-file quarterback/docs/demo/clamp-contract.json" >&2   # show progress and any question on the terminal; stdout carries only the id
  proxy_watch_stop
  proxy_volumes_after "$PROXY_DIR"   # ruling 11132 D1: the run's cleanup is done
  local after; after=$(newest_run)
  if [ -n "$after" ] && [ "$after" != "$before" ]; then echo "$after"; else echo none; fi
}

# ── 7. Demo run (§3) ─────────────────────────────────────────────────────────
s7() {
  if [ $NO_AGENT -eq 1 ]; then step 7 "Demo run with the reviewed contract (§3)" "verdict pass" "rehearsal (--no-agent): needs a real agent run" SKIPPED 0; return; fi
  local t=$SECONDS id outcome why lrc
  [ -s "$LOGS/window-step7" ] || now > "$LOGS/window-step7"   # the 90 minutes from step 7 include this pause
  # Ruling 11144 #4: the recorded usage baseline right before the first task: exactly 0, FRESH, CLEAR.
  operator_pause 07-pre "the demo (step 7)" - 0 zero \
    || { step 7 "Demo run with the reviewed contract (§3)" "usage baseline 0 cleared; verdict pass" "not launched: operator pause HOLD: $WHY" HELD 0; return; }
  why=$(launch_ok demo); lrc=$?   # ruling 11144: Mode K, the windows and the volume baseline, right before the launch
  if [ $lrc -ne 0 ]; then launch_refused 7 "Demo run with the reviewed contract (§3)" "verdict pass" "$why" $lrc; return; fi
  live_guard "demo" || { refuse_live 7 "Demo run with the reviewed contract (§3)" "verdict pass" demo; return; }
  bold "7/12 Demo run with the reviewed contract (one real Claude Code task)"
  id=$(demo_run 07-demo-run 07); live_done "demo" "$id"
  outcome=$(outcome_of "$id")
  local hosts=skipped hok=0
  if [ $MODE_K -eq 1 ]; then
    proxy_check 07 "$id"; hok=$?; hosts=$(tr '\n' ' ' < "$LOGS/07-proxy-hosts.log")
    volume_check 07 || hok=1; hosts="$hosts; volumes: $(head -1 "$LOGS/07-volumes.log") ($(tail -1 "$LOGS/07-volumes.log"))"
  fi
  context_ok "$id" || hok=1
  local st=FAIL note=""; [ "$outcome" = VERIFIED ] && [ $hok -eq 0 ] && st=PASS
  [ "$outcome" != CANCELLED ] || note="; CANCELLED: the run deadline (QB_RUN_DEADLINE_MS=1200000) or a cancellation ended the run, which ends the attempt"
  if [ $MODE_K -eq 1 ] && baseline_hold 07; then [ $st = FAIL ] || st=HELD; note="$note; ACCEPTANCE HELD: a step 6 baseline volume was removed during the run"; fi
  step 7 "Demo run with the reviewed contract (§3)" "authenticated agent call succeeds; checks pass; verdict pass; run id printed; Mode K: allowed tunnels only api.anthropic.com:443, complete capture" "run $id; outcome ${outcome:-unknown}; proxy (this run): $hosts$(context_note "$id")$note" $st $((SECONDS-t))
}

# ── 8. Checkout unchanged (§3) ───────────────────────────────────────────────
s8() {
  if [ $NO_AGENT -eq 1 ]; then step 8 "git -C qb-demo status --porcelain (§3)" "empty: checkout unchanged" "rehearsal (--no-agent): needs a real agent run" SKIPPED 0; return; fi
  bold "8/12 git status --porcelain on the demo checkout"
  local t=$SECONDS out; out=$(git -C "$DEMO" status --porcelain); printf '%s\n' "$out" > "$LOGS/08-status.log"
  step 8 "git -C qb-demo status --porcelain (§3)" "empty: checkout unchanged" "$([ -z "$out" ] && echo empty || echo "changed: $(echo "$out" | wc -l) entries")" "$([ -z "$out" ] && echo PASS || echo FAIL)" $((SECONDS-t))
}

# ── 9. Recovery: stop Docker, doctor, start, doctor, rerun (§4) ──────────────
s9() {
  if [ $NO_AGENT -eq 0 ]; then
    # Ruling 11144 #4: a default-stop operator pause before the recovery task (usage, freshness, volume status, CLEAR).
    operator_pause 09-pre "the recovery task (step 9)" 07 0 \
      || { step 9 "Docker stop → doctor → start → doctor → rerun (§4)" "operator pause cleared; the rerun completes" "not launched: operator pause HOLD: $WHY" HELD 0; return; }
    live_guard "rerun after recovery" || { refuse_live 9 "Docker stop → doctor → start → doctor → rerun (§4)" "the rerun completes" "rerun after recovery"; return; }
  fi
  bold "9/12 Recovery drill: stop Docker → qb doctor → start → qb doctor → rerun the demo (needs sudo)"
  local t=$SECONDS
  nokey docker_stop
  with_key rec 09a-doctor-docker-down "cd '$QBDIR' && node qb.js doctor"; local down=$?
  nokey docker_start   # dockerd keeps running: never with the key (ruling 11144 #1)
  with_key rec 09b-doctor-docker-up "cd '$QBDIR' && node qb.js doctor"; local up=$?
  if [ $NO_AGENT -eq 1 ]; then
    local ok=FAIL; grep -q '✗ docker' "$LOGS/09a-doctor-docker-down.log" && grep -q '✓ docker' "$LOGS/09b-doctor-docker-up.log" && ok=PASS
    step 9 "Docker stop → doctor → start → doctor (§4)" "✗ docker, then ✓ docker (rehearsal: no rerun)" "doctor exit $down then $up" $ok $((SECONDS-t)); return
  fi
  # Ruling 11072 #3: the drill's expectations are checked BEFORE the live rerun. The Docker-down doctor must fail with
  # ✗ docker (the expected failure) and the post-restart doctor must succeed with ✓ docker; otherwise no rerun.
  local pre=""
  { [ $down -ne 0 ] && grep -q '✗ docker' "$LOGS/09a-doctor-docker-down.log"; } || pre="the Docker-down doctor did not report ✗ docker as expected (exit $down)"
  [ -n "$pre" ] || { [ $up -eq 0 ] && grep -q '✓ docker' "$LOGS/09b-doctor-docker-up.log"; } || pre="the post-restart doctor did not succeed (exit $up)"
  if [ -n "$pre" ]; then
    live_done "rerun after recovery" "not run (recovery preflight failed)"
    step 9 "Docker stop → doctor → start → doctor → rerun (§4)" "✗ docker, then ✓; the rerun completes (VERIFIED or FAILED, not BLOCKED)" "recovery preflight failed: $pre; the rerun was not launched" FAIL $((SECONDS-t))
    return
  fi
  local why lrc; why=$(launch_ok rerun); lrc=$?   # ruling 11144: Mode K and the windows, right before the launch
  if [ $lrc -ne 0 ]; then
    live_done "rerun after recovery" "not run (launch refused)"
    launch_refused 9 "Docker stop → doctor → start → doctor → rerun (§4)" "the rerun completes" "$why" $lrc; return
  fi
  local id outcome; id=$(demo_run 09c-demo-rerun 09c); live_done "rerun after recovery" "$id"
  outcome=$(outcome_of "$id")
  local ok=FAIL; { [ "$outcome" = VERIFIED ] || [ "$outcome" = FAILED ]; } && ok=PASS   # the rerun must complete, not be BLOCKED
  local hosts=skipped
  if [ $MODE_K -eq 1 ]; then
    proxy_check 09c "$id" || ok=FAIL; hosts=$(tr '\n' ' ' < "$LOGS/09c-proxy-hosts.log")
    volume_check 09c || ok=FAIL; hosts="$hosts; volumes: $(head -1 "$LOGS/09c-volumes.log") ($(tail -1 "$LOGS/09c-volumes.log"))"
  fi
  context_ok "$id" || ok=FAIL
  local note=""
  [ "$outcome" != CANCELLED ] || note="; CANCELLED: the run deadline (QB_RUN_DEADLINE_MS=1200000) or a cancellation ended the run, which ends the attempt"
  if [ $MODE_K -eq 1 ] && baseline_hold 09c; then [ $ok = FAIL ] || ok=HELD; note="$note; ACCEPTANCE HELD: a step 6 baseline volume was removed during the run"; fi
  step 9 "Docker stop → doctor → start → doctor → rerun (§4)" "✗ docker, then ✓; the rerun completes (VERIFIED or FAILED, not BLOCKED); Mode K: allowed tunnels only api.anthropic.com:443, complete capture" "doctor exit $down then $up; rerun $id ${outcome:-unknown}; proxy (this run): $hosts$(context_note "$id")$note" $ok $((SECONDS-t))
}

# ── 9b. Invalid-credential drill (Mode K only): a dummy key for ONE command; the real key is revoked and unset ─
s9b() {
  [ $MODE_K -eq 1 ] && [ $NO_AGENT -eq 0 ] || { step 9b "Invalid-credential drill (Mode K)" "ends without VERIFIED; no exportable patch" "not Mode K: skipped" SKIPPED 0; return; }
  # Ruling 11144 #4: a default-stop pause; the real key must be revoked (REVOKED) after the final real task.
  operator_pause 09b-pre "the invalid-credential drill (step 9b)" 09c 1 \
    || { step 9b "Invalid-credential drill (Mode K)" "operator pause cleared; ends without VERIFIED; agent_auth_failed" "not launched: operator pause HOLD: $WHY" HELD 0; return; }
  unset QB31_KEY            # REVOKED (ruling 11147 §2): the kit drops the real key; only the dummy key below is used
  unset ANTHROPIC_API_KEY
  local t=$SECONDS before after id outcome reason attempts why lrc
  why=$(launch_ok drill); lrc=$?
  if [ $lrc -ne 0 ]; then launch_refused 9b "Invalid-credential drill (Mode K)" "ends without VERIFIED; agent_auth_failed" "$why" $lrc; return; fi
  live_guard "invalid-key drill" || { refuse_live 9b "Invalid-credential drill (Mode K)" "ends without VERIFIED; agent_auth_failed" "invalid-key drill"; return; }
  bold "9b Invalid-credential drill: one run with a dummy key, once, no retry. The real key is revoked and not in the kit's environment."
  before=$(newest_run)
  proxy_watch_start 09d
  rec 09d-invalid-key "cd '$WORK' && ANTHROPIC_API_KEY=sk-ant-qb31-invalid-drill-0000 QB_RUN_DEADLINE_MS=1200000 node '$QBDIR/qb.js' 'Add a clamp(n, min, max) function to src/utils.js that bounds n to [min, max]' --repo qb-demo --agent claude-code --max-retries 1 $MODEL_ARGS $CONTEXT_ARGS --contract-file quarterback/docs/demo/clamp-contract.json"
  proxy_watch_stop
  proxy_volumes_after "$PROXY_DIR"   # ruling 11132 D1
  after=$(newest_run); id=none; [ -n "$after" ] && [ "$after" != "$before" ] && id=$after
  live_done "invalid-key drill" "$id"
  outcome=$(run_field "$id" outcome); reason=$(run_field "$id" outcome_reason); attempts=$(run_field "$id" attempts.length)
  rec 09e-invalid-key-patch "cd '$WORK' && node '$QBDIR/qb.js' patch '$id' --out drill.patch"; local prc=$?
  rm -f "$WORK/drill.patch"
  proxy_check 09d "$id"; local pxc=$?
  volume_check 09d || pxc=1   # ruling 11132 D1: incomplete volume evidence fails the drill
  local ok; ok=$(drill_verdict "$outcome" "$reason" "$attempts" "$prc" "$pxc")
  context_ok "$id" || ok=FAIL
  # Ruling 11144 #4, #6: the final attributable usage and revocation evidence; any increase during the drill holds.
  local note=""
  if final_usage; then note="; final usage $USD USD (unchanged), key revoked"; else note="; final usage HOLD: $WHY"; [ $ok = FAIL ] || ok=HELD; fi
  if baseline_hold 09d; then [ $ok = FAIL ] || ok=HELD; note="$note; ACCEPTANCE HELD: a step 6 baseline volume was removed during the run"; fi
  step 9b "Invalid-credential drill (Mode K)" "ends without VERIFIED; outcome_reason agent_auth_failed (sign-in hint); 1 attempt; qb patch refuses; complete proxy capture; usage unchanged" "run $id; outcome $outcome; reason $reason; attempts $attempts; patch exit $prc; proxy check exit $pxc; volumes: $(head -1 "$LOGS/09d-volumes.log") ($(tail -1 "$LOGS/09d-volumes.log"))$(context_note "$id"); $(grep -m1 -iE 'auth|sign|401|api key' "$LOGS/09d-invalid-key.log" | tr -s ' ' | cut -c1-160)$note" $ok $((SECONDS-t))
}

# ── 10. Inspect (§5) ─────────────────────────────────────────────────────────
s10() {
  if [ $NO_AGENT -eq 1 ]; then step 10 "qb runs, qb show, qb replay (§5)" "replay reproduces the verdict" "rehearsal (--no-agent): needs a real agent run" SKIPPED 0; return; fi
  bold "10/12 qb runs, qb show, qb replay"
  local t=$SECONDS id; id=$(grep '^demo:' "$RUNS" | grep -v ': pending$' | tail -1 | awk '{print $2}')   # the latest demo run (a resume may have recorded earlier ones)
  rec 10-inspect "cd '$WORK' && node '$QBDIR/qb.js' runs && node '$QBDIR/qb.js' show '$id' && node '$QBDIR/qb.js' replay '$id'"; local rc=$?
  local ok=FAIL; [ $rc -eq 0 ] && grep -q 'outcome=.* reproduced' "$LOGS/10-inspect.log" && ! grep -q 'NOT reproduced' "$LOGS/10-inspect.log" && ok=PASS
  step 10 "qb runs, qb show, qb replay (§5)" "run listed; replay reproduces the verdict" "exit $rc for run $id; $(grep -o 'outcome=[A-Z_]* *[A-Za-z ]*reproduced' "$LOGS/10-inspect.log" | tail -1)" $ok $((SECONDS-t))
}

# ── 11. Patch, apply to the demo, behaviour check (§5) ───────────────────────
s11() {
  if [ $NO_AGENT -eq 1 ]; then step 11 "qb patch --out, apply to qb-demo, behaviour check (§5)" "prints 0 10 7" "rehearsal (--no-agent): needs a real agent run" SKIPPED 0; return; fi
  bold "11/12 qb patch → apply to qb-demo → behaviour check"
  local t=$SECONDS id; id=$(grep '^demo:' "$RUNS" | grep -v ': pending$' | tail -1 | awk '{print $2}')   # the latest demo run (a resume may have recorded earlier ones)
  rec 11-patch "set -e; cd '$WORK'; node '$QBDIR/qb.js' patch '$id' --out clamp.patch; git -C qb-demo apply --check ../clamp.patch; git -C qb-demo apply ../clamp.patch; node -e \"const { clamp } = require('./qb-demo/src/utils'); console.log(clamp(-5, 0, 10), clamp(50, 0, 10), clamp(7, 0, 10))\""
  local ok=FAIL; grep -q '^0 10 7' "$LOGS/11-patch.log" && ok=PASS
  step 11 "qb patch --out, apply to qb-demo, behaviour check (§5)" "applies cleanly; prints 0 10 7" "$(grep -m1 -E '^[0-9-]+ [0-9-]+ [0-9-]+$' "$LOGS/11-patch.log" || echo 'no behaviour output')" $ok $((SECONDS-t))
}

# ── 12. Resource listing before deletion (ruling 11065 #4(d)) ────────────────
s12() {
  bold "12/12 Resource listing before deletion: containers, volumes, networks, QB images; volumes created since step 6"
  local t=$SECONDS new=0 problems="" base after v
  resources_snapshot after; after=$(cat "$LOGS/resources-after.status" 2>/dev/null)
  [ "$after" = ok ] || problems="$problems after-listing ${after:-missing};"
  base=$(cat "$LOGS/resources-before.status" 2>/dev/null)
  [ "$base" = ok ] || problems="$problems baseline ${base:-missing};"
  { echo "## volumes created since step 6 (before the first live run), with their labels"
    if [ "$base" = ok ] && [ "$after" = ok ]; then
      while read -r v; do
        [ -n "$v" ] || continue
        new=$((new+1)); echo "$v"
        docker volume inspect --format '  labels: {{json .Labels}}' "$v" 2>&1 || problems="$problems inspect $v failed;"
      done < <(LC_ALL=C comm -13 "$LOGS/volumes-before.txt" "$LOGS/volumes-after.txt")
    else echo "(no comparison: baseline ${base:-missing}, after-listing ${after:-missing})"; fi
  } > "$LOGS/12-new-volumes.log"
  # Ruling 11144 #1: any step 6 baseline volume missing from the after-listing (names only) holds acceptance.
  local gone=""
  if [ "$base" = ok ] && [ "$after" = ok ]; then gone=$(LC_ALL=C comm -23 "$LOGS/volumes-before.txt" "$LOGS/volumes-after.txt" | paste -sd' ' -); fi
  [ -z "$gone" ] || printf '%s\t%s\n' 12 "step 6 baseline volume(s) no longer listed at the final audit: $gone" >> "$LOGS/acceptance-held.tsv"
  # Ruling 11072 #4: PASS only with a good baseline, a good after-listing and every per-volume inspect.
  local ok=FAIL; [ -z "$problems" ] && ok=PASS
  [ -z "$gone" ] || [ $ok = FAIL ] || ok=HELD
  step 12 "Resource listing before deletion" "containers, volumes, networks and QB images listed; baseline present; new volumes named and inspected; no baseline volume missing" "after-listing ${after:-missing}; baseline ${base:-missing}; $new new volume(s) (logs/12-new-volumes.log)${problems:+; incomplete:$problems}${gone:+; ACCEPTANCE HELD: baseline volume(s) missing: $gone}" $ok $((SECONDS-t))
}

# ── Optional: rerun the 2026-10-08 Phase 4 checkpoint on a host that can admit it ──
# Stop-on-failure (ruling 11134 #70.2) covers it too: after any FAIL, HELD or STOPPED step, or an interrupted live
# step, it launches nothing and records why in logs/cp-skipped.log. Refused in Mode K (ruling 11144 #1): --no-agent only.
checkpoint() {
  local f
  f=$(awk -F'\t' '$5 == "FAIL" || $5 == "HELD" || $5 == "INTERRUPTED" || $5 == "STOPPED" { print $1 " (" $5 ")"; exit }' "$STEPS" 2>/dev/null)
  [ -n "$f" ] || { f=$(interrupted_before 99) && f="$f (interrupted)"; } || f=""
  if [ -n "$f" ]; then
    echo "checkpoint not run: stop-on-failure after step $f" | tee "$LOGS/cp-skipped.log"
    return 0
  fi
  bold "Checkpoint rerun at ${CHECKPOINT_REF:0:7}: unit tests + Docker integration (scripted agent, mocked model; no paid task)"
  local d="$WORK/checkpoint"; [ -d "$d/.git" ] || git clone -q "$REPO_URL" "$d"
  rec cp-unit "set -e; cd '$d'; git checkout -q '$CHECKPOINT_REF'; node --version; npm ci >/dev/null; env -u QB_SANDBOX_TOOLS_IMAGE -u QB_SANDBOX_AGENT_IMAGE -u QB_SANDBOX_PROXY_IMAGE npm test"
  rec cp-integration "cd '$d'; env -u QB_SANDBOX_TOOLS_IMAGE -u QB_SANDBOX_AGENT_IMAGE -u QB_SANDBOX_PROXY_IMAGE QB_INTEGRATION=1 node --test --test-concurrency=1 test/integration/qb28-experiment.test.js test/integration/qb29-image-binding.test.js"
  echo "  unit:        $(grep -E '^ℹ (pass|fail) ' "$LOGS/cp-unit.log" | tr '\n' ' ')"
  echo "  integration: $(grep -E '^ℹ (pass|fail) ' "$LOGS/cp-integration.log" | tr '\n' ' ')"
}

machine_table() {
  local agentv; agentv=$(cd "$QBDIR" 2>/dev/null && node -e "console.log(require('./lib/sandbox/agent').AGENT_VERSION)" 2>/dev/null)
  cat <<EOF
| | Value |
|---|---|
| Date / operator | $(date -u +%Y-%m-%dT%H:%MZ) / (fill in) |
| VM / provider, CPU, RAM, disk | (provider: fill in); $(nproc) vCPU $(grep -m1 'model name' /proc/cpuinfo | cut -d: -f2 | xargs); $(free -h | awk '/^Mem:/{print $2}') RAM; $(df -h / | awk 'NR==2{print $2" disk, "$4" free"}') |
| \`uname -a\`, \`lsb_release -d\` | $(uname -a); $(lsb_release -ds 2>/dev/null) |
| \`node --version\` | $(node --version 2>/dev/null) (npm $(npm --version 2>/dev/null)) |
| \`docker version --format '{{.Server.Version}}'\` | $(docker version --format '{{.Server.Version}}' 2>/dev/null) |
| \`ollama --version\`, \`QB_MODEL\` | $(ollama --version 2>/dev/null | tail -1); $QB_MODEL |
| QB ref given, \`git rev-parse HEAD\` | $REF; $(git -C "$QBDIR" rev-parse HEAD 2>/dev/null) |
| Claude Code version in the sandbox (\`AGENT_VERSION\`) | ${agentv:-unknown} |
| Login route | $([ $MODE_K -eq 1 ] && echo 'Mode K (`ANTHROPIC_API_KEY`, dedicated workspace)' || echo '`qb auth login` (subscription)') |
EOF
  echo '| Kit (`qb31-walkthrough.sh`) sha256 | '"$(sha256sum "$0" 2>/dev/null | cut -d' ' -f1)"' |'
  echo '| Requested Claude model | '"${AGENT_MODEL:-(Claude Code default)}"' |'
  echo '| L2 context | '"$([ $NO_LLM_CONTEXT -eq 1 ] && echo 'deterministic only (`--no-llm-context` selected before any run)' || echo 'default (model enrichment on)')"' |'
}

write_evidence() {
  {
    echo "# QB-31 fresh-machine walkthrough: evidence (generated by scripts/qb31-walkthrough.sh)"
    if [ -s "$LOGS/acceptance-held.tsv" ]; then
      echo; echo "## ACCEPTANCE HELD (ruling 11144)"; echo
      echo "Acceptance is held, separately from any FAIL row and from the volume verdicts (rc 1 incomplete, rc 2 run-owned leftover): no agent was launched after the hold. Reconcile each item before any decision."
      echo; awk -F'\t' '{ print "- step/pause " $1 ": " $2 }' "$LOGS/acceptance-held.tsv"
    fi
    echo; echo "Logs are redacted automatically; review them before sharing. No sign-in is run or recorded (Mode K)."
    [ $NO_AGENT -eq 1 ] && { echo; echo "**Rehearsal (--no-agent):** no sign-in and no agent task; this is not the QB-31 acceptance walkthrough."; }
    [ $NO_LLM_CONTEXT -eq 1 ] && { echo; echo "**Context: deterministic only.** \`--no-llm-context\` was selected before any run: retrieval, symbols, test associations, the test plan and git context are built, with no model enrichment. Each live step checks its own run record: config.llmContext=false and exactly one context.enrichment event with status skipped (the candidate's enrichment event, ruling 11125)."; }
    echo; echo "## Machine"; echo; machine_table
    echo; echo "## Steps (expected vs actual)"; echo
    echo "| # | Step (onboarding §) | Expected | Actual | Result | Elapsed |"; echo "|---|---|---|---|---|---|"
    sort -t$'\t' -k1,1n "$STEPS" | awk -F'\t' '{printf "| %s | %s | %s | %s | %s | %s |\n",$1,$2,$3,$4,$5,$6}'
    echo; echo "**Run ids:**"; sed 's/^/- /' "$RUNS"
    echo; echo "## Operator pauses, usage and continuation (ruling 11144 #4, #5)"
    for f in "$LOGS"/resume-from-2.log "$LOGS"/01-pending-original.tsv "$LOGS"/pause-*.log; do
      [ -s "$f" ] && { echo; echo "\`logs/$(basename "$f")\`:"; echo; sed 's/^/    /' "$f"; }
    done
    echo; echo "## Documentation gaps found"; echo; echo "(fill in: each gap, and where the docs were unclear)"
  } > "$EV/evidence.md"
  bold "Evidence written to $EV/evidence.md (logs in $LOGS). Review it, then send it with the logs."
}

# step_title <n>: a step's name, for the row of a step that stop-on-failure did not run.
step_title() {
  case "$1" in
    1) echo "Prerequisites (§1)" ;; 2) echo "QB install at the given SHA, npm ci (§1)" ;; 3) echo "ollama pull $QB_MODEL (§1)" ;;
    4) echo "Sign-in (§1)" ;; 5) echo "qb doctor (§2)" ;; 6) echo "Demo repo + qb doctor --repo qb-demo (§3)" ;;
    7) echo "Demo run with the reviewed contract (§3)" ;; 8) echo "git -C qb-demo status --porcelain (§3)" ;;
    9) echo "Docker stop → doctor → start → doctor → rerun (§4)" ;; 9b) echo "Invalid-credential drill (Mode K)" ;;
    10) echo "qb runs, qb show, qb replay (§5)" ;; 11) echo "qb patch --out, apply to qb-demo, behaviour check (§5)" ;;
    12) echo "Resource listing before deletion" ;; *) echo "step $1" ;;
  esac
}
# first_fail <n>: the first step before <n> recorded FAIL, HELD or INTERRUPTED (ruling 11144) in steps.tsv (rows from before a
# continuation count too); prints "<its number> (<FAIL|HELD>)", or nothing (exit 1).
first_fail() {
  local lim="${1/b/.5}" f
  f=$(sort -t"$(printf '\t')" -k1,1n "$STEPS" | awk -F'\t' -v lim="$lim" '$5 == "FAIL" || $5 == "HELD" || $5 == "INTERRUPTED" { o = $1; sub(/b$/, ".5", o); if (o + 0 < lim + 0) { print $1 " (" $5 ")"; exit } }')
  [ -n "$f" ] && { echo "$f"; return 0; }
  return 1
}
# run_steps: steps from --from on, with the plan's stop-on-failure rule (rulings 11072 #3, 11144): once a step has
# recorded FAIL or HELD, or an earlier live step was interrupted (11125 #70.2), no later step runs (no live action, no
# Docker restart), except the read-only step 12 resource listing (the final resource audit).
run_steps() {
  local n f
  [ "$FROM" != 12 ] || interrupted_before 99 >/dev/null || true   # the audit-only continuation records a pending live step
  for n in 1 2 3 4 5 6 7 8 9 9b 10 11 12; do
    awk -v a="${n/b/.5}" -v b="${FROM/b/.5}" 'BEGIN { exit !(a + 0 >= b + 0) }' || continue   # --from 9b orders 9 < 9b < 10
    if [ "$n" != 12 ] && f=$(interrupted_before "$n"); then
      step "$n" "$(step_title "$n")" "-" "not run: stop-on-failure after interrupted live step $f" STOPPED 0
      continue
    fi
    if [ "$n" != 12 ] && f=$(first_fail "$n"); then
      step "$n" "$(step_title "$n")" "-" "not run: stop-on-failure after step $f" STOPPED 0
      continue
    fi
    CURRENT_STEP=$n; "s$n"; CURRENT_STEP=""
  done
}

# Ruling 11144 #4: every pause answer comes from the operator's terminal (fd 9), never from stdin.
if [ "$NO_AGENT" -eq 0 ]; then exec 9<"$PAUSE_TTY" 2>/dev/null || { echo "the operator pauses need a terminal ($PAUSE_TTY): run the kit interactively"; exit 2; }; fi
# Ruling 11147 §2: the key is typed on the terminal into an unexported variable (--from 12 launches nothing: no key).
[ "$NO_AGENT" -eq 1 ] || [ "$FROM" = 12 ] || read_key || exit 2
[ "$NO_AGENT" -eq 1 ] || take_lock || exit 2   # every live run, whatever --from
attempt_preflight || exit 2
mkdir -p "$WORK" "$LOGS"; touch "$STEPS" "$RUNS"
attempt_start
install_traps
run_steps
attempt_end
[ "$WITH_CHECKPOINT" -eq 1 ] && checkpoint
write_evidence
