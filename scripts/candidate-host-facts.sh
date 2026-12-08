#!/usr/bin/env bash
# scripts/candidate-host-facts.sh — raw host evidence for .github/workflows/candidate-qualification.yml (KAN-44 10955 C2).
# Collects only; scripts/candidate-evidence.js `host` / `cleanup` parse and decide (fail closed).
#
#   facts   <outdir> <candidate-root> [--oom-probe]   kernel, OS, CPU/RAM, MemAvailable, lsmem, disk, cgroup fs,
#           docker info/version, live-restore (as Docker reports it and as the candidate's lib/sandbox/live-restore.js
#           reads it), Node/npm/git, the candidate's own admission memoryCheck(), AppArmor + security sysctls (read only),
#           the NAMES of any model credential variables present (never values), images present.
#           --oom-probe: one throwaway container (label qb.qualification=oom-probe, --network none, 64 MiB, no swap)
#           that exhausts its memory; Docker must report OOMKilled. The probe container is removed by its own name.
#   cleanup <outdir>                                  docker ps -a / volume ls / network ls as JSON lines (read only)
#
# Read only otherwise: no sysctl, AppArmor, daemon.json or Docker setting is changed; nothing is pruned or stopped.
set -uo pipefail

mode="${1:-}"; out="${2:-}"
[ -n "$mode" ] && [ -n "$out" ] || { echo "usage: $0 facts <outdir> <candidate-root> [--oom-probe] | cleanup <outdir>" >&2; exit 2; }
mkdir -p "$out"
err="$out/stderr.log"
# A failed command leaves no output file (renamed *.failed), so the parser sees "missing" and fails closed.
cap() { local f="$1" rc; shift; "$@" > "$out/$f" 2>> "$err"; rc=$?; [ $rc -eq 0 ] && return 0
  echo "candidate-host-facts: '$*' exited $rc" >> "$err"; mv -f "$out/$f" "$out/$f.failed"; }

if [ "$mode" = cleanup ]; then
  cap docker-ps.jsonl docker ps -a --no-trunc --format '{{json .}}'
  cap docker-volumes.jsonl docker volume ls --format '{{json .}}'
  cap docker-networks.jsonl docker network ls --no-trunc --format '{{json .}}'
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
cap lsmem.txt lsmem --summary=only
cap nproc.txt nproc
cap cpu-model.txt sh -c "grep -m1 'model name' /proc/cpuinfo | cut -d: -f2- | sed 's/^ *//'"
cap df.txt df -B1 --output=source,size,used,avail,target / "$cand"
cap cgroup-fs.txt stat -fc %T /sys/fs/cgroup
cap docker-info.json docker info --format '{{json .}}'
cap docker-version.json docker version --format '{{json .}}'
cap docker-live-restore.txt docker info --format '{{json .LiveRestoreEnabled}}'
cap buildx-version.txt docker buildx version
cap node-version.txt node --version
cap npm-version.txt npm --version
cap git-version.txt git --version
echo "${ImageOS:-unknown} ${ImageVersion:-unknown}" > "$out/runner-image.txt"   # GitHub runner image (env set by the runner)
cap images.jsonl docker image ls --digests --no-trunc --format '{{json .}}'
# The candidate's own reading of live-restore and its own admission calculation (read only; no lock is taken).
(cd "$cand" && node -e "require('./lib/sandbox/live-restore').liveRestore().then((s) => console.log(s), () => console.log('unknown'))") > "$out/qb-live-restore.txt" 2>> "$err"
(cd "$cand" && node -e "const a = require('./lib/sandbox/admission'); const r = a.memoryCheck(); delete r.release; console.log(JSON.stringify({ ...r, peak: a.perRunPeak(), reserve: 2 * 1024 ** 3 }))") > "$out/admission.json" 2>> "$err"
# Security posture, read only (compared before vs after each job).
cap apparmor-enabled.txt cat /sys/module/apparmor/parameters/enabled
cap sysctl.txt sysctl -e kernel.apparmor_restrict_unprivileged_userns kernel.apparmor_restrict_unprivileged_unconfined \
  kernel.unprivileged_userns_clone user.max_user_namespaces kernel.yama.ptrace_scope kernel.kptr_restrict kernel.dmesg_restrict \
  kernel.unprivileged_bpf_disabled kernel.perf_event_paranoid fs.protected_symlinks fs.protected_hardlinks
# Names only, never values.
: > "$out/model-credentials.txt"
for k in ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN CLAUDE_CODE_OAUTH_TOKEN OPENAI_API_KEY; do
  [ -n "${!k:-}" ] && echo "$k" >> "$out/model-credentials.txt"
done

if [ "$oom" = --oom-probe ]; then
  name="qb-qual-oom-probe-${GITHUB_RUN_ID:-local}-${GITHUB_JOB:-job}-$$"
  docker run --name "$name" --label qb.qualification=oom-probe --network none --memory 64m --memory-swap 64m busybox:1.36.1 \
    sh -c 'echo "memory.max=$(cat /sys/fs/cgroup/memory.max)"; echo "cgroup=$(cat /proc/self/cgroup)"; x=a; while :; do x="$x$x"; done' \
    > "$out/oom-probe.log" 2>&1
  echo "exit=$?" >> "$out/oom-probe.log"
  docker inspect --format '{{json .State}}' "$name" > "$out/oom-probe.json" 2>> "$err"
  docker rm "$name" > /dev/null 2>> "$err"
fi
exit 0
