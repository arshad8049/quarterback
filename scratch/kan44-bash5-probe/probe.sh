#!/usr/bin/env bash
# probe.sh: KAN-44 senior ruling 11147 §3, ONE isolated Bash 5 `set -m` terminal probe of the K2 kit's run lock,
# for the intended Codespace, BEFORE any credential is entered.
#
# Self-contained: fetches nothing, starts no QB, Docker, Ollama or network/provider call, uses no credential. Temporary
# fixtures only (one mktemp -d, removed at the end). Needs: bash 5, util-linux flock and script(1), ps (procps),
# coreutils. No setsid or perl.
#
# The lock functions below are copied VERBATIM from the kit at commit 8a16e62
# (git show 8a16e62:scripts/qb31-walkthrough.sh, kit sha256 e83e208dba087dc295ab218e5391fc07877256fac05b9b62832b98a3f1b211e6):
#   lines 771-805: take_lock() and lock_release() (with the comment between them)
#   block sha256 5a0b6278898f17617342fd766b05b57340347c8bbc55a64ecb023ff1ff689a85 (rechecked at run time)
# plus the variables they read, as the kit sets them at lines 90, 93 and 223-226. LOCK_FILE is pointed at the
# temporary directory instead of $HOME.
#
# Run (interactive terminal in the Codespace; nothing else running the kit):
#   sha256sum probe.sh                 # record it
#   bash probe.sh                      # prints the PASS/FAIL table; exit 0 only when every row is PASS
# A FAIL row is a mismatch: stop and report it (do not go on to credentials).
#
# What it checks:
#   1  Bash major version >= 5
#   2  take_lock: the kit's process group and the terminal's foreground process group are unchanged
#   3  the holder runs in its own process group (pgid = holder pid)
#   4  no job-control notice on the kit's terminal
#   5  Ctrl-C (0x03 typed into the kit's pty) reaches the kit's INT trap and kills a foreground child it started later
#   6  exclusivity: a second take_lock is refused while the kit holds the lock, and refused while the kit is in its
#      INT / HUP / TERM handler (the signal sent to the kit's process group does not free the lock)
#   7  release is immediate: a second take_lock right after the kit exits succeeds (no retry)
#   8  cleanup: nothing the probe started is left running
set -uo pipefail
set +a +x
unset BASH_ENV ENV BASH_XTRACEFD

# ---- the kit's variables (lines 223-226), LOCK_FILE redirected to the temp dir by the caller ----
LOCK_FILE="${PROBE_LOCK_FILE:-/nonexistent/.qb31-attempt.lock}"
LOCK_HOLDER=""
LOCK_HOLDER_SH=""

# ---- BEGIN VERBATIM 8a16e62 scripts/qb31-walkthrough.sh lines 771-805 ----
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
# ---- END VERBATIM ----

PROBE_BLOCK_SHA=5a0b6278898f17617342fd766b05b57340347c8bbc55a64ecb023ff1ff689a85
sha() { if command -v sha256sum >/dev/null 2>&1; then sha256sum | cut -d' ' -f1; else shasum -a 256 | cut -d' ' -f1; fi; }
pg_of() { ps -o pgid= -p "$1" 2>/dev/null | tr -d ' '; }
tpg_of() { ps -o tpgid= -p "$1" 2>/dev/null | tr -d ' '; }

# ---- role: kit (the process that holds the lock, like the kit) ----
role_kit() {   # <scenario dir>
  local R="$1" t0
  echo "before pgid=$(pg_of $$) tpgid=$(tpg_of $$)" > "$R/pg"
  take_lock > "$R/take.out" 2>&1; echo $? > "$R/take.rc"
  echo "after pgid=$(pg_of $$) tpgid=$(tpg_of $$)" >> "$R/pg"
  echo "$LOCK_HOLDER $(pg_of "$LOCK_HOLDER") $LOCK_HOLDER_SH" > "$R/holder"
  echo $$ > "$R/kit.pid"
  handler() { echo "$1 at $((SECONDS - t0)) s" > "$R/trapped"; : > "$R/in-handler"; sleep 4; lock_release; : > "$R/handler-done"; exit 130; }
  trap 'handler INT' INT; trap 'handler HUP' HUP; trap 'handler TERM' TERM
  : > "$R/ready"
  t0=$SECONDS; sleep 20; echo "foreground child ended normally after $((SECONDS - t0)) s" > "$R/child"
  lock_release
}
# ---- role: second (another copy trying to take the lock) ----
role_second() { take_lock >/dev/null 2>&1; local rc=$?; lock_release; echo "$rc"; }

case "${1:-}" in
  --role-kit) PROBE_LOCK_FILE="$3"; LOCK_FILE="$3"; role_kit "$2"; exit 0 ;;
  --role-second) LOCK_FILE="$2"; role_second; exit 0 ;;
esac

# ---- driver ----
SELF="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"
T=$(mktemp -d "${TMPDIR:-/tmp}/qb31-bash5-probe.XXXXXX"); LK="$T/.qb31-attempt.lock"
STARTED=()
cleanup() {
  local p h
  for f in "$T"/*/holder; do [ -f "$f" ] || continue; read -r h _ sh < "$f"; for p in $h $sh; do case "$p" in ''|*[!0-9]*) ;; *) kill -KILL -- "-$p" 2>/dev/null; kill -KILL "$p" 2>/dev/null ;; esac; done; done
  for p in "${STARTED[@]}"; do kill -KILL -- "-$p" 2>/dev/null; kill -KILL "$p" 2>/dev/null; done
  rm -rf "$T"
}
trap cleanup EXIT
ROWS=(); FAILS=0
row() { local st=$1; shift; ROWS+=("$(printf '%-4s  %s' "$st" "$*")"); [ "$st" = PASS ] || FAILS=$((FAILS + 1)); }
second() { bash "$SELF" --role-second "$LK"; }
wait_for() { local i=0; while [ $i -lt "$2" ]; do eval "$1" && return 0; sleep 0.1; i=$((i + 1)); done; return 1; }
if script --version 2>/dev/null | grep -q util-linux; then
  pty() { script -q -e -c "$1" /dev/null; }                 # util-linux script (Ubuntu)
else
  pty() { script -q /dev/null bash -c "$1"; }               # BSD script (macOS dry run only)
fi

echo "== KAN-44 11147 §3 Bash 5 set -m terminal probe"
echo "probe sha256:      $(sha < "$SELF")"
echo "verbatim block:    $(sed -n '/^# ---- BEGIN VERBATIM/,/^# ---- END VERBATIM/p' "$SELF" | sed '1d;$d' | sha) (expected $PROBE_BLOCK_SHA)"
echo "bash:              $BASH_VERSION"
echo "flock:             $(flock --version 2>&1 | head -1)"
echo "script:            $(script --version 2>&1 | head -1)"
echo "system:            $(uname -srm); terminal: $(tty -s && tty || echo none); this shell pgid=$(pg_of $$) tpgid=$(tpg_of $$)"
echo "temp dir:          $T"
echo

# row 1
if [[ ${BASH_VERSINFO[0]} =~ ^[0-9]+$ ]] && [ "${BASH_VERSINFO[0]}" -ge 5 ]; then row PASS "1 Bash major version >= 5 ($BASH_VERSION)"; else row FAIL "1 Bash major version >= 5 (this is $BASH_VERSION)"; fi
[ "$(sed -n '/^# ---- BEGIN VERBATIM/,/^# ---- END VERBATIM/p' "$SELF" | sed '1d;$d' | sha)" = "$PROBE_BLOCK_SHA" ] \
  && row PASS "0 verbatim take_lock/lock_release block intact" || row FAIL "0 verbatim take_lock/lock_release block altered"
command -v flock >/dev/null 2>&1 || row FAIL "- util-linux flock not found (take_lock refuses without it)"

# ---- scenario C: the kit in a pty, Ctrl-C typed into it ----
R="$T/ctrlc"; mkdir -p "$R"
# set -m: a background job of a non-interactive bash would otherwise start with SIGINT ignored (and an ignored
# signal cannot be trapped); with job control it gets its own process group instead, as from an interactive shell.
set -m
( { wait_for "[ -e '$R/ready' ]" 150; sleep 1; printf '\003'; wait_for "[ -e '$R/pty-done' ]" 300; } \
  | pty "bash '$SELF' --role-kit '$R' '$LK'" > "$R/tty.out" 2>&1; : > "$R/pty-done" ) &
STARTED+=($!); disown "$!" 2>/dev/null
set +m
wait_for "[ -e '$R/ready' ]" 150 && exclusive_hold=$(second) || exclusive_hold=none
wait_for "[ -e '$R/in-handler' ]" 100 && handler_hold=$(second) || handler_hold=none
wait_for "[ -e '$R/pty-done' ]" 300; after_exit=$(second)
read -r h hpg hsh < "$R/holder" 2>/dev/null || { h=""; hpg=""; }
b=$(sed -n 's/^before //p' "$R/pg" 2>/dev/null); a=$(sed -n 's/^after //p' "$R/pg" 2>/dev/null)
[ "$(cat "$R/take.rc" 2>/dev/null)" = 0 ] && row PASS "- take_lock in the pty kit succeeded" || row FAIL "- take_lock in the pty kit: rc $(cat "$R/take.rc" 2>/dev/null) $(head -1 "$R/take.out" 2>/dev/null)"
[ -n "$b" ] && [ "$b" = "$a" ] && row PASS "2 kit pgid and terminal foreground pgid unchanged by take_lock ($a)" || row FAIL "2 kit/terminal process group changed by take_lock (before: $b; after: $a)"
[ -n "$h" ] && [ "$h" = "$hpg" ] && row PASS "3 holder in its own process group (pid $h, pgid $hpg)" || row FAIL "3 holder not in its own process group (pid ${h:-?}, pgid ${hpg:-?})"
tr -d '\r' < "$R/tty.out" > "$R/tty.txt" 2>/dev/null
grep -Eq '^\[[0-9]+\]|Killed|Stopped|Done' "$R/tty.txt" && row FAIL "4 job-control notice on the kit's terminal: $(grep -Em1 '^\[[0-9]+\]|Killed|Stopped|Done' "$R/tty.txt")" || row PASS "4 no job-control notice on the kit's terminal"
grep -q '^INT' "$R/trapped" 2>/dev/null && [ ! -e "$R/child" ] && row PASS "5 Ctrl-C reached the kit's INT trap ($(cat "$R/trapped")) and its later foreground child" \
  || row FAIL "5 Ctrl-C: trap: $(cat "$R/trapped" 2>/dev/null || echo none); child: $(cat "$R/child" 2>/dev/null || echo killed)"
[ "$exclusive_hold" = 1 ] && row PASS "6 second take_lock refused while the kit holds the lock" || row FAIL "6 second take_lock while held: rc $exclusive_hold"
[ "$handler_hold" = 1 ] && row PASS "6 second take_lock refused while the kit is in its Ctrl-C (INT) handler" || row FAIL "6 second take_lock during the INT handler: rc $handler_hold"
[ "$after_exit" = 0 ] && row PASS "7 release immediate: second take_lock right after the kit exited succeeded" || row FAIL "7 second take_lock right after the kit exited: rc $after_exit"

# ---- scenarios HUP and TERM: the signal to the kit's whole process group while it is in its handler ----
for sig in HUP TERM; do
  R="$T/$sig"; mkdir -p "$R"
  set -m; bash "$SELF" --role-kit "$R" "$LK" </dev/null >"$R/out" 2>&1 & k=$!; disown "$k" 2>/dev/null; set +m
  STARTED+=("$k")
  if wait_for "[ -e '$R/ready' ]" 150; then
    kill -"$sig" -- "-$k" 2>/dev/null
    wait_for "[ -e '$R/in-handler' ]" 50; sleep 0.5
    alive=no; kill -0 "$k" 2>/dev/null && alive=yes
    during=$(second)
    wait_for "! kill -0 $k 2>/dev/null" 150; after=$(second)
    [ "$alive" = yes ] && [ "$during" = 1 ] && row PASS "6 $sig to the kit's process group: lock still held while the kit is in its handler" \
      || row FAIL "6 $sig to the kit's process group: kit in handler: $alive; second take_lock rc $during"
    [ "$after" = 0 ] && row PASS "7 $sig: release immediate after the kit exited" || row FAIL "7 $sig: second take_lock right after exit: rc $after"
  else row FAIL "- $sig scenario: the kit did not start (take_lock: $(head -1 "$R/take.out" 2>/dev/null))"; fi
done

# ---- row 8: cleanup ----
sleep 1.5
left=$(ps -eo pid=,pgid=,args= 2>/dev/null | grep -F "$T" | grep -v grep | awk '{print $1}' | tr '\n' ' ')
for f in "$T"/*/holder; do read -r h _ sh < "$f" 2>/dev/null || continue; for p in $h $sh; do kill -0 "$p" 2>/dev/null && left="$left$p "; done; done
[ -z "${left// /}" ] && row PASS "8 nothing the probe started is still running" || row FAIL "8 still running: $left"

echo "== results"
printf '%s\n' "${ROWS[@]}"
echo
if [ "$FAILS" -eq 0 ]; then echo "PROBE PASS: every row PASS"; exit 0; fi
echo "PROBE MISMATCH: $FAILS row(s) FAIL: stop and report (do not enter credentials)"; exit 1
