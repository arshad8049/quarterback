#!/usr/bin/env bash
# scripts/candidate-host-facts.sh — raw host evidence for .github/workflows/candidate-qualification.yml (KAN-44 10955 C2;
# KAN-44 10969 E2 and corrections 1 and 4). Collects only; scripts/candidate-evidence.js `host` / `cleanup` parse and
# decide (fail closed; missing evidence is incomplete, never a pass).
#
#   facts   <outdir> <candidate-root> [--oom-probe]   kernel, OS, CPU, RAM (`lsmem --bytes`: exact bytes, never a rounded
#           total), MemAvailable, disk, cgroup fs, docker info/version, live-restore (as Docker reports it and as the
#           candidate's lib/sandbox/live-restore.js reads it), Node/npm/git, the candidate's own admission memoryCheck(),
#           the security reading (security.tsv: one line per key, "ok <value>", "unsupported" when the /proc/sys file does
#           not exist on this kernel, or "error <why>" when it exists but cannot be read), the NAMES of any model credential
#           variables present (never values), images present.
#           --oom-probe: one throwaway container (label qb.qualification=oom-probe, --network none, 64 MiB, no swap)
#           that exhausts its memory, run by scripts/candidate-oom-probe.js through the KAN-96 producer. Evidence:
#           Docker reports OOMKilled, or the container's own cgroup counts an oom_kill during its lifetime (KAN-44
#           decision A; exit 137 alone is not enough). Its exact name is written to oom-probe-name.txt and the
#           container is removed by that name; cleanup later checks that name is gone.
#   cleanup <outdir> [<probe-name-file>...]           docker ps -a / volume ls / network ls as JSON lines (read only),
#           plus probe-names.txt (the OOM probe names to check, from the facts run)
#
# Every Docker call is bounded by `timeout`, so a hung daemon cannot keep the job from uploading its evidence.
# Read only otherwise: no sysctl, AppArmor, daemon.json or Docker setting is changed; nothing is pruned or stopped.
set -uo pipefail

mode="${1:-}"; out="${2:-}"
[ -n "$mode" ] && [ -n "$out" ] || { echo "usage: $0 facts <outdir> <candidate-root> [--oom-probe] | cleanup <outdir> [<probe-name-file>...]" >&2; exit 2; }
mkdir -p "$out"
err="$out/stderr.log"
# A failed command leaves no output file (renamed *.failed), so the parser sees "missing" and fails closed.
cap() { local f="$1" rc; shift; "$@" > "$out/$f" 2>> "$err"; rc=$?; [ $rc -eq 0 ] && return 0
  echo "candidate-host-facts: '$*' exited $rc" >> "$err"; mv -f "$out/$f" "$out/$f.failed"; }

if [ "$mode" = cleanup ]; then
  cap docker-ps.jsonl timeout 60 docker ps -a --no-trunc --format '{{json .}}'
  cap docker-volumes.jsonl timeout 60 docker volume ls --format '{{json .}}'
  cap docker-networks.jsonl timeout 60 docker network ls --no-trunc --format '{{json .}}'
  : > "$out/probe-names.txt"
  shift 2
  for f in "$@"; do [ -f "$f" ] && cat "$f" >> "$out/probe-names.txt"; done
  exit 0
fi
[ "$mode" = facts ] || { echo "unknown mode: $mode" >&2; exit 2; }
cand="${3:-}"; oom="${4:-}"
[ -d "$cand" ] || { echo "candidate root not found: $cand" >&2; exit 2; }

cap uname-m.txt uname -m
cap uname-r.txt uname -r
cap uname-a.txt uname -a
cap os-release.txt cat /etc/os-release
cap meminfo.txt cat /proc/meminfo
cap lsmem.txt lsmem --bytes --summary=only
cap nproc.txt nproc
cap cpu-model.txt sh -c "grep -m1 'model name' /proc/cpuinfo | cut -d: -f2- | sed 's/^ *//'"
cap df.txt df -B1 --output=source,size,used,avail,target / "$cand"
cap cgroup-fs.txt stat -fc %T /sys/fs/cgroup
cap docker-info.json timeout 60 docker info --format '{{json .}}'
cap docker-version.json timeout 60 docker version --format '{{json .}}'
cap docker-live-restore.txt timeout 60 docker info --format '{{json .LiveRestoreEnabled}}'
cap buildx-version.txt timeout 60 docker buildx version
cap node-version.txt node --version
cap npm-version.txt npm --version
cap git-version.txt git --version
echo "${ImageOS:-unknown} ${ImageVersion:-unknown}" > "$out/runner-image.txt"   # GitHub runner image (env set by the runner)
cap images.jsonl timeout 60 docker image ls --digests --no-trunc --format '{{json .}}'
# The candidate's own reading of live-restore and its own admission calculation (read only; no lock is taken).
(cd "$cand" && timeout 60 node -e "require('./lib/sandbox/live-restore').liveRestore().then((s) => console.log(s), () => console.log('unknown'))") > "$out/qb-live-restore.txt" 2>> "$err"
(cd "$cand" && timeout 60 node -e "const a = require('./lib/sandbox/admission'); const r = a.memoryCheck(); delete r.release; console.log(JSON.stringify({ ...r, peak: a.perRunPeak(), reserve: 2 * 1024 ** 3 }))") > "$out/admission.json" 2>> "$err"
# Security reading, read only (compared before vs after each job; schema in candidate-evidence.js SECURITY_SCHEMA).
# One line per key: "<key>\tok\t<value>", "<key>\tunsupported\t" (the file does not exist on this kernel), or
# "<key>\terror\t<why>" (it exists but could not be read). docker_security_options comes from docker-info.json.
sec="$out/security.tsv"; : > "$sec"
readkey() { local key="$1" file="$2" v
  if [ ! -e "$file" ]; then printf '%s\tunsupported\t\n' "$key" >> "$sec"; return; fi
  if v="$(cat "$file" 2>&1)"; then printf '%s\tok\t%s\n' "$key" "$(printf '%s' "$v" | tr '\n\t' '  ')" >> "$sec"
  else printf '%s\terror\t%s\n' "$key" "$(printf '%s' "$v" | tr '\n\t' '  ')" >> "$sec"; fi; }
readkey apparmor_enabled /sys/module/apparmor/parameters/enabled
for k in kernel.apparmor_restrict_unprivileged_userns kernel.apparmor_restrict_unprivileged_unconfined \
  kernel.unprivileged_userns_clone user.max_user_namespaces kernel.yama.ptrace_scope kernel.kptr_restrict kernel.dmesg_restrict \
  kernel.unprivileged_bpf_disabled kernel.perf_event_paranoid fs.protected_symlinks fs.protected_hardlinks; do
  readkey "$k" "/proc/sys/${k//.//}"
done
# Names only, never values.
: > "$out/model-credentials.txt"
for k in ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN CLAUDE_CODE_OAUTH_TOKEN OPENAI_API_KEY; do
  [ -n "${!k:-}" ] && echo "$k" >> "$out/model-credentials.txt"
done

if [ "$oom" = --oom-probe ]; then
  name="qb-qual-oom-probe-${GITHUB_RUN_ID:-local}-${GITHUB_JOB:-job}-$$"
  echo "$name" > "$out/oom-probe-name.txt"
  # The probe image must be present: the KAN-96 producer reads its configuration before it gates the container.
  timeout 180 docker pull -q busybox:1.36.1 > /dev/null 2>> "$err" || echo "candidate-host-facts: docker pull busybox:1.36.1 failed" >> "$err"
  # Decision A: the probe runs through the KAN-96 producer (trusted start gate + an observer of this container's own
  # memory cgroup), from the workflow's own checkout. It writes oom-probe.json (Docker's State) and
  # oom-probe-stage.json (container id from Docker + the cgroup evidence); a missing file fails closed in the parser.
  script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  timeout 240 node "$script_dir/candidate-oom-probe.js" "$out" "$name" > "$out/oom-probe.log" 2>&1
  echo "exit=$?" >> "$out/oom-probe.log"
  timeout 60 docker rm -f "$name" > /dev/null 2>> "$err" || echo "candidate-host-facts: docker rm $name failed (cleanup will report it)" >> "$err"
fi
exit 0
