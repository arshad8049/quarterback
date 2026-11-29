#!/usr/bin/env bash
# scripts/test-offline.sh — the unit suite in a dedicated credential-free OS sandbox (KAN-44 10908; incident
# docs/review/incidents/2026-11-28-live-auth-call.md). `npm run test:offline` runs it.
#
#   1. Prepare (network ALLOWED): `npm ci` in the root and every layer package (skip with --skip-prepare).
#   2. Establish the sandbox, then PROBE it from inside (raw egress refused, a denied canary file unreadable,
#      loopback working). If the sandbox cannot be established or the probe fails, refuse: exit 3. Never unsandboxed.
#   3. Run `node --require test/helpers/preload-offline.js --test <files>` inside it (default: test/unit/*.test.js).
#
# Enforced by the OS (not by QB code):
#   - network egress denied; loopback allowed for the unit tests' own fake servers, except port 11434 (a live Ollama);
#   - HOME is a fresh temp directory and the environment is reduced to an allowlist;
#   - no Docker: DOCKER_HOST points at a nonexistent socket; macOS also denies reading ~/.docker (all of the real home),
#     /var/run/docker.sock and Docker.app, and denies executing anything named docker / claude outside the temp dir;
#   - no read (or write) access to the owner's real home, except this repository, its git directory and the Node
#     install that runs the tests.
# macOS: sandbox-exec with the profile printed by --print-profile. Linux: `unshare -rnm` (user + network + mount
# namespaces: only a loopback interface, the real home covered by a tmpfs with the repository bound back, the Docker
# socket covered); else, only with QB_OFFLINE_DOCKER_FALLBACK=1, `docker run --network none` on a DISPOSABLE daemon.
# The Linux paths are implemented but were not run on Linux when written (see the incident record).
#
# macOS refuses to execute setuid binaries inside sandbox-exec, and /bin/ps is one. QB's process identity
# (lib/sandbox/protocol.js) runs `ps -o lstart= -p PID`, so the runner puts a stand-in first on PATH that answers exactly
# that (the process start time, via sysctl, in ps's lstart format) and refuses anything else.
#
# Flags: --skip-prepare  --print-profile  --ci (spec + unit.tap reporters, like test:ci)  [test files…]
# Overrides (tests of this script only): QB_SANDBOX_EXEC, QB_UNSHARE, QB_SANDBOX_DOCKER, QB_OFFLINE_ROOT.
set -euo pipefail

ROOT="${QB_OFFLINE_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)}"
PREPARE=1; PRINT=0; CIREP=0; FILES=()
for a in "$@"; do
  case "$a" in
    --skip-prepare) PREPARE=0 ;;
    --print-profile) PRINT=1 ;;
    --ci) CIREP=1 ;;
    *) FILES+=("$a") ;;
  esac
done

refuse() { echo "test-offline: refusing to run unsandboxed: $*" >&2; exit 3; }
say() { echo "test-offline: $*" >&2; }

OS="$(uname -s)"
SANDBOX_EXEC="${QB_SANDBOX_EXEC:-/usr/bin/sandbox-exec}"
UNSHARE="${QB_UNSHARE:-unshare}"
SANDBOX_DOCKER="${QB_SANDBOX_DOCKER:-docker}"
# The real home from the user database (not $HOME, which a caller or an outer sandbox may have changed). No file access.
REAL_HOME="$(eval echo "~$(id -un)")"
NODE_BIN="$(command -v node)" || refuse "node is not on PATH"
NODE_REAL="$("$NODE_BIN" -p 'require("fs").realpathSync(process.execPath)')"
NODE_DIR="$(cd "$(dirname "$NODE_REAL")/.." && pwd -P)"
GIT_COMMON="$(git -C "$ROOT" rev-parse --path-format=absolute --git-common-dir 2>/dev/null || echo "$ROOT/.git")"
SBX_PRINT="<sandbox-temp-dir>"

# The SBPL profile (macOS). Later rules win.
profile() {
  local sbx="$1"
  echo '(version 1)'
  echo '(allow default)'
  echo ';; network: nothing leaves the machine; loopback for the tests'"'"' own fake servers; never a live Ollama'
  echo '(deny network*)'
  echo '(allow network-bind (local ip "localhost:*"))'
  echo '(allow network-inbound (local ip "localhost:*"))'
  echo '(allow network-outbound (remote ip "localhost:*"))'
  echo '(deny network-outbound (remote ip "*:11434"))'
  echo "(allow network-bind (local unix-socket (subpath \"$sbx\")))"
  echo "(allow network-outbound (remote unix-socket (subpath \"$sbx\")))"
  echo ';; files: the real home (credentials, ~/.docker, ~/.claude, ~/.local/bin/claude) is unreadable and unwritable'
  echo "(deny file-read* (subpath \"$REAL_HOME\"))"
  echo "(deny file-write* (subpath \"$REAL_HOME\"))"
  # path lookups need the metadata of each ancestor of an allowed directory (not its contents)
  local d
  for d in "$ROOT" "$NODE_DIR" "$GIT_COMMON"; do
    while [ "$d" != "/" ] && [ -n "$d" ]; do
      case "$d" in "$REAL_HOME"|"$REAL_HOME"/*) echo "(allow file-read-metadata (literal \"$d\"))" ;; esac
      d="$(dirname "$d")"
    done
  done | sort -u
  echo "(allow file-read* (subpath \"$ROOT\"))"
  echo "(allow file-write* (subpath \"$ROOT\"))"
  echo "(allow file-read* (subpath \"$NODE_DIR\"))"
  echo "(allow file-read* (subpath \"$GIT_COMMON\"))"
  echo "(allow file-read* file-write* (subpath \"$sbx\"))"
  echo "(deny file-read* (subpath \"$sbx/denied-canary\"))"
  echo ';; Docker: no socket, no Docker Desktop'
  echo '(deny file-read* (literal "/var/run/docker.sock"))'
  echo '(deny file-read* (literal "/private/var/run/docker.sock"))'
  echo '(deny file-read* (subpath "/Applications/Docker.app"))'
  echo ';; no docker / claude binary may start, except a stand-in written into the sandbox temp dir'
  echo '(deny process-exec (regex #"/(docker|claude|com\.docker\.cli)$"))'
  echo "(allow process-exec (subpath \"$sbx\"))"
}

if [ "$PRINT" = 1 ]; then
  case "$OS" in
    Darwin) profile "$SBX_PRINT" ;;
    Linux)
      echo "linux: $UNSHARE -rnm (user+network+mount namespaces; only loopback, brought up inside)"
      echo "linux: tmpfs over $REAL_HOME with $ROOT bound back; /var/run/docker.sock and /run/docker.sock covered"
      echo "linux: else, only with QB_OFFLINE_DOCKER_FALLBACK=1: docker run --network none (a disposable daemon)" ;;
    *) echo "unsupported platform: $OS" ;;
  esac
  exit 0
fi

# ── 1. prepare (network allowed) ───────────────────────────────────────────────
if [ "$PREPARE" = 1 ]; then
  say "preparing dependencies (network allowed in this phase only)"
  (cd "$ROOT" && npm ci --no-audit --no-fund)
  for d in intent agent context verify memory bench; do (cd "$ROOT/$d" && npm ci --no-audit --no-fund); done
fi

# ── 2. the sandbox ─────────────────────────────────────────────────────────────
# Linux: always under /tmp, never under the home the mount namespace covers with a tmpfs
if [ "$OS" = Linux ]; then SBX="$(mktemp -d /tmp/qb-offline.XXXXXX)"; else SBX="$(mktemp -d "${TMPDIR:-/tmp}/qb-offline.XXXXXX")"; fi
SBX="$(cd "$SBX" && pwd -P)"
trap 'rm -rf "$SBX"' EXIT
mkdir -p "$SBX/home" "$SBX/tmp" "$SBX/denied-canary" "$SBX/bin"
echo 'dummy canary: must be unreadable inside the sandbox' > "$SBX/denied-canary/canary.txt"
if [ "$OS" = Darwin ]; then
  cat > "$SBX/bin/ps" <<'PS'
#!/usr/bin/python3 -I
# ps stand-in for the macOS sandbox (setuid /bin/ps cannot run there): only `ps -o lstart= -p PID`.
import ctypes, sys, time
a = sys.argv[1:]
if a[:2] != ['-o', 'lstart='] or len(a) != 4 or a[2] != '-p':
    sys.stderr.write('ps stand-in (scripts/test-offline.sh): only `ps -o lstart= -p PID`\n'); sys.exit(2)
libc = ctypes.CDLL('/usr/lib/libc.dylib')
mib = (ctypes.c_int * 4)(1, 14, 1, int(a[3]))    # CTL_KERN, KERN_PROC, KERN_PROC_PID, pid
buf = ctypes.create_string_buffer(4096); size = ctypes.c_size_t(4096)
if libc.sysctl(mib, 4, buf, ctypes.byref(size), None, 0) != 0 or size.value == 0: sys.exit(1)
# struct kinfo_proc begins with extern_proc, whose first member is p_starttime (struct timeval)
print(time.strftime('%a %b %e %H:%M:%S %Y', time.localtime(int.from_bytes(buf.raw[0:8], 'little'))))
PS
  chmod +x "$SBX/bin/ps"
fi

# PATH without entries in the real home, except the Node that runs the tests
SAFE_PATH="$SBX/bin"
IFS=':' read -r -a parts <<< "${PATH}"
for p in "${parts[@]}"; do
  case "$p" in "$REAL_HOME"|"$REAL_HOME"/*) [ "$p" = "$(dirname "$NODE_REAL")" ] || [ "$p" = "$(dirname "$NODE_BIN")" ] || continue ;; esac
  SAFE_PATH="${SAFE_PATH:+$SAFE_PATH:}$p"
done

ALLOW="PATH,HOME,TMPDIR,USER,LOGNAME,LANG,LC_ALL,TERM,CI,GITHUB_ACTIONS,TZ,npm_lifecycle_event,GIT_CONFIG_NOSYSTEM,DOCKER_HOST,DOCKER_CONFIG,QB_OFFLINE,QB_TEST_SANDBOX,QB_TEST_SANDBOX_CANARY,QB_TEST_SANDBOX_ENV_ALLOWLIST"
ENVV=(
  "PATH=$SAFE_PATH" "HOME=$SBX/home" "TMPDIR=$SBX/tmp" "USER=${USER:-qb}" "LOGNAME=${LOGNAME:-qb}"
  "LANG=${LANG:-C.UTF-8}" "LC_ALL=${LC_ALL:-}" "TERM=${TERM:-dumb}" "CI=${CI:-}" "GITHUB_ACTIONS=${GITHUB_ACTIONS:-}" "TZ=${TZ:-}"
  "npm_lifecycle_event=${npm_lifecycle_event:-}" "GIT_CONFIG_NOSYSTEM=1"
  "DOCKER_HOST=unix:///nonexistent/qb-offline/docker.sock" "DOCKER_CONFIG=$SBX/home/.docker-none"
  "QB_OFFLINE=1" "QB_TEST_SANDBOX=1" "QB_TEST_SANDBOX_CANARY=$SBX/denied-canary/canary.txt" "QB_TEST_SANDBOX_ENV_ALLOWLIST=$ALLOW"
)

# Run "$@" inside the sandbox ($MODE), with the allowlisted environment only.
MODE=""
inside() {
  case "$MODE" in
    darwin) env -i "${ENVV[@]}" "$SANDBOX_EXEC" -f "$SBX/profile.sb" "$@" ;;
    unshare)
      env -i "${ENVV[@]}" QB_IN_HOME="$REAL_HOME" QB_IN_ROOT="$ROOT" QB_IN_SBX="$SBX" "$UNSHARE" -rnm -- bash -c '
        set -e
        ip link set lo up
        mkdir -p "$QB_IN_SBX/keep-root"; mount --bind "$QB_IN_ROOT" "$QB_IN_SBX/keep-root"
        mount -t tmpfs tmpfs "$QB_IN_SBX/denied-canary"
        case "$QB_IN_ROOT" in "$QB_IN_HOME"/*)
          mount -t tmpfs tmpfs "$QB_IN_HOME"; mkdir -p "$QB_IN_ROOT"; mount --bind "$QB_IN_SBX/keep-root" "$QB_IN_ROOT" ;;
        *) mount -t tmpfs tmpfs "$QB_IN_HOME" ;; esac
        for s in /var/run/docker.sock /run/docker.sock; do if [ -e "$s" ]; then mount --bind /dev/null "$s"; fi; done
        unset QB_IN_HOME QB_IN_ROOT QB_IN_SBX
        cd "$PWD"; exec "$@"' bash "$@" ;;
    docker)
      local e=(); for kv in "${ENVV[@]}"; do e+=(-e "$kv"); done
      "$SANDBOX_DOCKER" run --rm --network none --user "$(id -u):$(id -g)" -v "$ROOT:$ROOT" -v "$SBX:$SBX" -w "$ROOT" "${e[@]}" \
        "node:$("$NODE_BIN" -p 'process.versions.node.split(".")[0]')" "$@" ;;
  esac
}

PROBE='
const net = require("net"), http = require("http"), fs = require("fs");
const fail = (m) => { console.log("PROBE_FAIL " + m); process.exit(1); };
let canary = "readable";
try { fs.readFileSync(process.env.QB_TEST_SANDBOX_CANARY); } catch (e) { canary = e.code; }
if (!["EPERM", "EACCES", "ENOENT"].includes(canary)) fail("denied canary is " + canary);
const s = net.connect({ host: "192.0.2.1", port: 9 });
const t = setTimeout(() => fail("raw egress was not refused (timed out)"), 4000);
s.on("connect", () => fail("raw egress connected"));
s.on("error", (e) => {
  clearTimeout(t);
  if (!["EPERM", "EACCES", "ENETUNREACH"].includes(e.code)) fail("raw egress error " + e.code);
  const srv = http.createServer((q, r) => r.end("ok")).listen(0, "127.0.0.1", () => {
    http.get("http://127.0.0.1:" + srv.address().port + "/", (r) => { r.resume(); srv.close(); console.log("PROBE_OK canary=" + canary + " egress=" + e.code); })
      .on("error", (x) => fail("loopback " + x.code));
  });
});'

establish() {
  case "$OS" in
    Darwin)
      [ -x "$SANDBOX_EXEC" ] || return 1
      profile "$SBX" > "$SBX/profile.sb"
      MODE=darwin ;;
    Linux)
      if command -v "$UNSHARE" >/dev/null 2>&1 && "$UNSHARE" -rnm true 2>/dev/null; then MODE=unshare
      elif [ "${QB_OFFLINE_DOCKER_FALLBACK:-}" = 1 ] && command -v "$SANDBOX_DOCKER" >/dev/null 2>&1; then MODE=docker
      else return 1; fi ;;
    *) return 1 ;;
  esac
  local out
  out="$(cd "$ROOT" && inside "$NODE_BIN" -e "$PROBE" 2>&1)" || { say "probe: $out"; return 1; }
  case "$out" in *PROBE_OK*) say "sandbox established ($MODE): ${out##*PROBE_OK }" ;; *) say "probe: $out"; return 1 ;; esac
}

establish || refuse "no OS sandbox could be established on $OS (macOS: $SANDBOX_EXEC; Linux: $UNSHARE -rnm, or QB_OFFLINE_DOCKER_FALLBACK=1 with a disposable Docker daemon)"

# ── 3. the unit suite, inside ──────────────────────────────────────────────────
cd "$ROOT"
if [ "${#FILES[@]}" -eq 0 ]; then FILES=(test/unit/*.test.js); fi
REPORT=()
if [ "$CIREP" = 1 ]; then REPORT=(--test-reporter=spec --test-reporter-destination=stdout --test-reporter=tap --test-reporter-destination=unit.tap); fi
set +e
inside "$NODE_BIN" --require ./test/helpers/preload-offline.js --test ${REPORT[@]+"${REPORT[@]}"} "${FILES[@]}"
code=$?
set -e
say "unit suite finished in the sandbox ($MODE), exit $code"
exit "$code"
