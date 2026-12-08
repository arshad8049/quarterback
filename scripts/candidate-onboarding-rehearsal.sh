#!/usr/bin/env bash
# scripts/candidate-onboarding-rehearsal.sh — a dry-run ROUTE rehearsal on the SAME candidate checkout
# (KAN-44 10955 C4; scope per KAN-44 10969 E4), for .github/workflows/candidate-qualification.yml.
#
# Scope (written to <outdir>/scope.txt and repeated in the qualification report): this validates only that the
# scripted dry-run route and the inspect commands work. It is NOT fresh-user onboarding (same checkout, scripted
# input, no new machine or user), NOT real auth (no sign-in, no credentials), NOT model quality (no model is called),
# and NOT private-beta qualification.
#
#   candidate-onboarding-rehearsal.sh <candidate-root> <outdir>
#
# The scripted part of the docs/onboarding.md flow (QB-31 walkthrough steps 6, 10 and 11's inspection) with the
# dry-run agent and no model:
#   1. the demo repository of scripts/qb31-walkthrough.sh step 6 (one commit, node:test placeholder)
#   2. qb doctor --agent dry-run --repo qb-demo --json: repository ✓ and test-runner ✓ node-test (the agent-auth,
#      memory and live-restore checks do not apply to dry-run; the model check is expected to fail: no model server)
#   3. a dry-run of the demo request with the reviewed contract (docs/demo/clamp-contract.json)
#   4. qb runs / qb show (outcome DRY_RUN) / qb replay (reproduced)
#   5. the demo checkout is unchanged (git status --porcelain empty)
# Every qb process runs with test/helpers/preload-ollama.js, which replaces fetch: any URL other than a stubbed
# /api/chat throws, so nothing reaches the network or a model. Model credential variables are unset. No Docker, no
# sign-in, no claude binary (the dry-run agent starts nothing). Excluded on purpose (see the workflow header): the
# Ollama install and model pull, qb auth, the real Claude Code demo run, and the Phase 4 checkpoint at an older ref.
set -uo pipefail

CAND="$(cd "${1:?candidate root}" && pwd -P)"; OUT="${2:?outdir}"
mkdir -p "$OUT/logs"; OUT="$(cd "$OUT" && pwd -P)"
WORK="$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/qb-onboarding.XXXXXX")"
DEMO="$WORK/qb-demo"
STEPS="$OUT/steps.tsv"; : > "$STEPS"
PRELOAD="$CAND/test/helpers/preload-ollama.js"
CONTRACT_FILE="$CAND/docs/demo/clamp-contract.json"
export QB_RUNS_DIR="$WORK/runs" QB_MEMORY_DIR="$WORK/memory" QB_TEST_FETCH_LOG="$OUT/logs/fetch.log"
export QB_OLLAMA_URL="http://127.0.0.1:9/never-called"
: > "$QB_TEST_FETCH_LOG"
fail=0
cat > "$OUT/scope.txt" <<'SCOPE'
This dry-run rehearsal validates only the scripted route (demo repository, qb doctor --agent dry-run, a dry run with the reviewed contract) and the inspect commands (qb runs, qb show, qb replay). It is NOT fresh-user onboarding, NOT real auth (no sign-in, no credentials), NOT model quality, and NOT private-beta qualification.
SCOPE
step() { printf '%s\t%s\t%s\n' "$1" "$2" "$3" >> "$STEPS"; echo "onboarding: $1: $2 ($3)"; [ "$2" = PASS ] || fail=1; }
qb() { env -u ANTHROPIC_API_KEY -u ANTHROPIC_AUTH_TOKEN -u CLAUDE_CODE_OAUTH_TOKEN -u OPENAI_API_KEY node --require "$PRELOAD" "$CAND/qb.js" "$@"; }

for f in "$PRELOAD" "$CONTRACT_FILE" "$CAND/qb.js"; do [ -f "$f" ] || { step prerequisites FAIL "missing ${f#$CAND/}"; exit 1; }; done
echo "claude on PATH: $(command -v claude || echo absent)" > "$OUT/logs/environment.log"
node --version >> "$OUT/logs/environment.log"

# 1. demo repository (qb31-walkthrough.sh step 6)
mkdir -p "$DEMO/src" "$DEMO/test"
( cd "$DEMO" && git init -q && git config user.name "QB Demo" && git config user.email "demo@example.invalid" \
  && echo "module.exports = {};" > src/utils.js \
  && printf "const { test } = require('node:test');\ntest('placeholder', () => {});\n" > test/utils.test.js \
  && echo '{ "name": "qb-demo", "version": "1.0.0", "scripts": { "test": "node --test" } }' > package.json \
  && npm install --package-lock-only --no-audit --no-fund > /dev/null 2>&1 && git add -A && git commit -qm "demo base" ) > "$OUT/logs/01-demo.log" 2>&1
if [ -n "$(git -C "$DEMO" rev-parse -q --verify HEAD 2>/dev/null)" ]; then step 01-demo-repo PASS "$(git -C "$DEMO" rev-parse HEAD)"; else step 01-demo-repo FAIL "logs/01-demo.log"; exit 1; fi

# 2. doctor for the dry-run agent (no sign-in, no sandbox checks apply)
(cd "$WORK" && qb doctor --agent dry-run --repo qb-demo --json) > "$OUT/logs/02-doctor.json" 2> "$OUT/logs/02-doctor.err"
rc=$?
st=$(node -e '
  const s = require("fs").readFileSync(process.argv[1], "utf8"); let j; try { j = JSON.parse(s.slice(s.indexOf("{"))); } catch { console.log("unparsed"); process.exit(0); }
  const by = Object.fromEntries((j.checks || []).map((c) => [c.id, c]));
  const ok = by.repository && by.repository.status === "ok" && by["test-runner"] && by["test-runner"].status === "ok" && /node-test/.test(by["test-runner"].detail || "");
  console.log((ok ? "ok" : "bad") + " " + (j.checks || []).map((c) => c.id + "=" + c.status).join(","));' "$OUT/logs/02-doctor.json")
case "$st" in ok*) step 02-doctor-dry-run PASS "exit $rc; ${st#ok }" ;; *) step 02-doctor-dry-run FAIL "exit $rc; $st" ;; esac

# 3. dry-run of the demo request with the reviewed contract
(cd "$WORK" && QB_TEST_OLLAMA_REPLY="$(cat "$CONTRACT_FILE")" qb 'Add a clamp(n, min, max) function to src/utils.js that bounds n to [min, max]' \
  --repo qb-demo --agent dry-run --no-llm-context --no-llm-verify --contract-file "$CONTRACT_FILE") > "$OUT/logs/03-dry-run.log" 2>&1
rc=$?
id=$(ls -t "$QB_RUNS_DIR" 2>/dev/null | head -1)
# qb exits 1 for any verdict other than pass, and a dry run never passes; 2/3 are usage / interruption errors.
if [ -n "$id" ] && { [ $rc -eq 0 ] || [ $rc -eq 1 ]; }; then step 03-dry-run PASS "exit $rc (dry run: no pass verdict); run $id"
else step 03-dry-run FAIL "exit $rc; run ${id:-none} (logs/03-dry-run.log)"; fi

# 4. inspect: runs, show, replay
if [ -n "$id" ]; then
  (cd "$WORK" && qb runs) > "$OUT/logs/04-runs.log" 2>&1; r1=$?
  (cd "$WORK" && qb show "$id") > "$OUT/logs/04-show.log" 2>&1; r2=$?
  (cd "$WORK" && qb replay "$id") > "$OUT/logs/04-replay.log" 2>&1; r3=$?
  outcome=$(node -e 'const s=require("fs").readFileSync(process.argv[1],"utf8");try{console.log(JSON.parse(s.slice(s.indexOf("{"),s.lastIndexOf("}")+1)).outcome)}catch{console.log("unknown")}' "$OUT/logs/04-show.log")
  if [ $r1 -eq 0 ] && grep -q "$id" "$OUT/logs/04-runs.log"; then step 04-runs PASS "listed"; else step 04-runs FAIL "exit $r1"; fi
  if [ $r2 -eq 0 ] && [ "$outcome" = DRY_RUN ]; then step 04-show PASS "outcome $outcome"; else step 04-show FAIL "exit $r2; outcome $outcome"; fi
  if [ $r3 -eq 0 ] && grep -q 'reproduced' "$OUT/logs/04-replay.log" && ! grep -q 'NOT reproduced' "$OUT/logs/04-replay.log"; then step 04-replay PASS reproduced; else step 04-replay FAIL "exit $r3"; fi
else
  step 04-inspect FAIL "no run to inspect"
fi

# 5. the demo checkout is unchanged
st=$(git -C "$DEMO" status --porcelain)
if [ -z "$st" ]; then step 05-demo-unchanged PASS empty; else step 05-demo-unchanged FAIL "$(echo "$st" | wc -l) entries"; fi

# What QB tried to fetch: /api/chat answered by the stub, anything else (e.g. doctor's /api/tags) refused by the preload.
if [ -f "$QB_TEST_FETCH_LOG" ]; then
  step 06-fetch-record PASS "$(grep -c '/api/chat' "$QB_TEST_FETCH_LOG") stubbed /api/chat; refused by the preload: $(grep -v '/api/chat' "$QB_TEST_FETCH_LOG" | sort -u | tr '\n' ' ')"
else step 06-fetch-record FAIL "no fetch log: the preload did not run"; fi

cp -R "$QB_RUNS_DIR" "$OUT/runs" 2>/dev/null || true
rm -rf "$WORK"
exit $fail
