#!/usr/bin/env bash
# scripts/candidate-run-suite.sh — run one of the CANDIDATE's own node:test npm scripts with one extra, observing
# reporter (KAN-44 10969 correction 2), for .github/workflows/candidate-qualification.yml.
#
#   candidate-run-suite.sh <candidate-root> <npm-script-name> <events.jsonl>
#
# The script text is read from the candidate's package.json and run as written (its own reporters, files and
# environment assignments), with exactly one change: right after its first " --test " it adds
#   --test-reporter=<this dir>/candidate-test-reporter.mjs --test-reporter-destination=<events.jsonl>
# which records, per test, the file it came from (execution evidence for the named required regressions). The
# script text and the command actually run are printed first. It runs under bash -c from the candidate root with
# node_modules/.bin on PATH, as `npm run` would. Exit: the suite's own exit code; 3 if the script is missing or is
# not a `node … --test …` command (refused, never run some other way).
set -uo pipefail

cand="${1:?candidate root}"; name="${2:?npm script name}"; events="${3:?events.jsonl}"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
reporter="$here/candidate-test-reporter.mjs"
cand="$(cd "$cand" && pwd -P)"
mkdir -p "$(dirname "$events")"; events="$(cd "$(dirname "$events")" && pwd -P)/$(basename "$events")"
: > "$events"

script="$(node -e '
  const s = (require(require("path").join(process.argv[1], "package.json")).scripts || {})[process.argv[2]];
  if (typeof s !== "string") process.exit(3);
  process.stdout.write(s);' "$cand" "$name")" || { echo "candidate-run-suite: no npm script \"$name\" in the candidate" >&2; exit 3; }
case " $script " in
  *"node"*" --test "*) ;;
  *) echo "candidate-run-suite: \"$name\" is not a node --test command: $script" >&2; exit 3 ;;
esac
inj="--test --test-reporter=$(printf '%q' "$reporter") --test-reporter-destination=$(printf '%q' "$events")"
cmd="${script/ --test / $inj }"
[ "$cmd" != "$script" ] || { echo "candidate-run-suite: no \" --test \" to attach the reporter to in \"$name\": $script" >&2; exit 3; }
echo "candidate-run-suite: $name (candidate script): $script"
echo "candidate-run-suite: running: $cmd"
# NODE_TEST_CONTEXT is unset so the suite is always a top-level runner whose reporters write their files (nested
# under another node:test run it would stream to that parent instead and leave no evidence).
cd "$cand" && PATH="$cand/node_modules/.bin:$PATH" env -u NODE_TEST_CONTEXT bash -c "$cmd"
