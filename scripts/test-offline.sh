#!/usr/bin/env bash
# scripts/test-offline.sh — the unit suite in a dedicated credential-free sandbox (KAN-44 10908, 10922; incident
# docs/review/incidents/2026-11-28-live-auth-call.md). `npm run test:offline` runs it.
#
#   1. Prepare (network ALLOWED): `npm ci` in the root and every layer package (skip with --skip-prepare); with
#      --container, the networked phase is the image build instead (scripts/offline-container.Dockerfile).
#   2. Establish the sandbox, then PROBE it from inside (dummy canaries; see check_probe). If the sandbox cannot be
#      established or any probe answer is wrong, refuse: exit 3. Never unsandboxed.
#   3. Run `node --require test/helpers/preload-offline.js --test <files>` inside it (default: test/unit/*.test.js).
#
# Modes:
#   darwin     macOS sandbox-exec, the profile printed by --print-profile (the owner's machine).
#   container  --container (any OS; CI's unit-offline-container job, KAN-44 10922 option b). The image is built from
#              a TRACKED-ONLY snapshot of the repository sent on stdin (git ls-files minus a credential denylist; exit 3
#              if it cannot be enumerated; KAN-44 10931), with the dependencies installed while networked. The suite then
#              runs in `docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges --user node`,
#              with NO mount of the home, the repository, ~/.docker or a Docker socket (with --ci only: a fresh empty
#              output directory for unit.tap), and an allowlisted environment. Nothing privileged, no sysctl, no
#              host hardening change. The daemon builds and starts the container; the container cannot reach it.
#   unshare    Linux without --container: `unshare -rnm` where unprivileged user namespaces are available WITHOUT any
#              host change (Ubuntu 24.04 restricts them through AppArmor; CI does not use this mode).
#
# The probe proves, with dummy canaries, from a process without the in-process guard:
#   canary       a dummy credential the process must not read (macOS: a denied path; container: root-owned 0600 in
#                the image, read as the unprivileged user) -> EPERM/EACCES (ENOENT also for darwin/unshare)
#   host_canary  container only: a dummy credential on the HOST, outside every mount -> ENOENT
#   egress       a raw TCP connect to 192.0.2.1 (TEST-NET-1) -> EPERM/EACCES/ENETUNREACH (not connected, not timeout)
#   docker_sock  /var/run/docker.sock, /run/docker.sock by stat only (never connected) -> absent or denied
#   home         container only: the host home path -> absent
#   ifaces       container only: non-loopback interfaces -> none
#   loopback     a loopback HTTP round trip -> ok (the unit tests run their own fake servers)
#
# macOS refuses to execute setuid binaries inside sandbox-exec, and /bin/ps is one. QB's process identity
# (lib/sandbox/protocol.js) runs `ps -o lstart= -p PID`, so the runner puts a stand-in first on PATH that answers exactly
# that (the process start time, via sysctl, in ps's lstart format) and refuses anything else.
#
# Flags: --container  --skip-prepare  --print-profile  --ci (spec + unit.tap reporters, like test:ci)  [test files…]
# Overrides (tests of this script, CI image choice): QB_SANDBOX_EXEC, QB_UNSHARE, QB_SANDBOX_DOCKER, QB_OFFLINE_ROOT,
# QB_OFFLINE_NODE_IMAGE (default node:<host major>-bookworm), QB_OFFLINE_IMAGE_TAG.
set -euo pipefail

ROOT="${QB_OFFLINE_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)}"
PREPARE=1; PRINT=0; CIREP=0; CONTAINER=0; FILES=()
for a in "$@"; do
  case "$a" in
    --container) CONTAINER=1 ;;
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
NODE_MAJOR="$("$NODE_BIN" -p 'process.versions.node.split(".")[0]')"
NODE_IMAGE="${QB_OFFLINE_NODE_IMAGE:-node:${NODE_MAJOR}-bookworm}"
IMAGE="${QB_OFFLINE_IMAGE_TAG:-qb-offline-unit:node${NODE_MAJOR}}"
# Every container run (probe and suite). No --privileged, no --cap-add, no host namespaces, no mounts (see MOUNTS).
# --init: a minimal init as PID 1 reaps orphaned grandchildren, as on a host (the process-tree tests check for ESRCH).
DRUN=(run --rm --init --network none --cap-drop ALL --security-opt no-new-privileges --user node --workdir /qb/repo)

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
  if [ "$CONTAINER" = 1 ]; then
    echo "container: build $IMAGE from $NODE_IMAGE (scripts/offline-container.Dockerfile), context = a tracked-only snapshot (git ls-files minus a credential denylist; refuses if git fails) on stdin; npm ci in the build (the only networked phase, no host credential)"
    echo "container: docker ${DRUN[*]} <allowlisted -e NAME=value> $IMAGE …"
    echo "container: no mount of the home, the repository, ~/.docker or a Docker socket; --ci adds only a fresh empty output dir"
    echo "container: dummy canaries: /qb-canary/credentials.json (root 0600 in the image) and a host file outside every mount"
    exit 0
  fi
  case "$OS" in
    Darwin) profile "$SBX_PRINT" ;;
    Linux)
      echo "linux: $UNSHARE -rnm (user+network+mount namespaces; only loopback, brought up inside), only where the host allows it unchanged"
      echo "linux: tmpfs over $REAL_HOME with $ROOT bound back; /var/run/docker.sock and /run/docker.sock covered"
      echo "linux: otherwise use --container: docker ${DRUN[*]} (no mounts, no host hardening change)" ;;
    *) echo "unsupported platform: $OS" ;;
  esac
  exit 0
fi

# ── 1. prepare (network allowed) ───────────────────────────────────────────────
# In container mode the dependencies are installed by the image build (step 2), not on the host.
if [ "$PREPARE" = 1 ] && [ "$CONTAINER" = 0 ]; then
  say "preparing dependencies (network allowed in this phase only)"
  (cd "$ROOT" && npm ci --no-audit --no-fund)
  for d in intent agent context verify memory bench; do (cd "$ROOT/$d" && npm ci --no-audit --no-fund); done
fi

# ── 2. the sandbox ─────────────────────────────────────────────────────────────
# Linux: always under /tmp, never under the home the mount namespace covers with a tmpfs
if [ "$OS" = Linux ]; then SBX="$(mktemp -d /tmp/qb-offline.XXXXXX)"; else SBX="$(mktemp -d "${TMPDIR:-/tmp}/qb-offline.XXXXXX")"; fi
SBX="$(cd "$SBX" && pwd -P)"
trap 'rm -rf "$SBX"' EXIT
mkdir -p "$SBX/home" "$SBX/tmp" "$SBX/denied-canary" "$SBX/bin" "$SBX/host-canary"
echo 'dummy canary: must be unreadable inside the sandbox' > "$SBX/denied-canary/canary.txt"
echo 'dummy canary credential on the host, outside every container mount; not a secret' > "$SBX/host-canary/credentials.json"
if [ "$OS" = Darwin ] && [ "$CONTAINER" = 0 ]; then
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
# The container's environment: only these, each passed as an explicit -e NAME=value (never by name from the host,
# never an --env-file). The image adds NODE_VERSION/YARN_VERSION, Docker adds HOSTNAME, the entrypoint shell PWD.
CALLOW="PATH,HOME,TMPDIR,USER,LOGNAME,LANG,LC_ALL,TERM,CI,GITHUB_ACTIONS,TZ,GIT_CONFIG_NOSYSTEM,DOCKER_HOST,DOCKER_CONFIG,QB_OFFLINE,QB_TEST_SANDBOX,QB_TEST_SANDBOX_MODE,QB_TEST_SANDBOX_CANARY,QB_TEST_HOST_CANARY,QB_TEST_HOST_HOME,QB_TEST_SANDBOX_ENV_ALLOWLIST,HOSTNAME,NODE_VERSION,YARN_VERSION,PWD"
CENV=(
  "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin" "HOME=/tmp/qb-offline/home" "TMPDIR=/tmp/qb-offline/tmp"
  "USER=node" "LOGNAME=node" "LANG=C.UTF-8" "LC_ALL=" "TERM=dumb" "CI=${CI:-}" "GITHUB_ACTIONS=${GITHUB_ACTIONS:-}" "TZ=${TZ:-}"
  "GIT_CONFIG_NOSYSTEM=1" "DOCKER_HOST=unix:///nonexistent/qb-offline/docker.sock" "DOCKER_CONFIG=/tmp/qb-offline/home/.docker-none"
  "QB_OFFLINE=1" "QB_TEST_SANDBOX=1" "QB_TEST_SANDBOX_MODE=container" "QB_TEST_SANDBOX_CANARY=/qb-canary/credentials.json"
  "QB_TEST_HOST_CANARY=$SBX/host-canary/credentials.json" "QB_TEST_HOST_HOME=$REAL_HOME" "QB_TEST_SANDBOX_ENV_ALLOWLIST=$CALLOW"
)
MOUNTS=()   # container: none, except (with --ci, for the suite run only) a fresh empty output directory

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
    container)
      local e=(); for kv in "${CENV[@]}"; do e+=(-e "$kv"); done
      # inside the image the command is the image's node, not the host's
      local cmd=("$@"); [ "${cmd[0]}" = "$NODE_BIN" ] && cmd[0]=node
      "$SANDBOX_DOCKER" "${DRUN[@]}" ${MOUNTS[@]+"${MOUNTS[@]}"} "${e[@]}" "$IMAGE" "${cmd[@]}" ;;
  esac
}

# The probe prints one line; check_probe (bash) decides. It never connects to a Docker socket (stat only).
PROBE='
const net = require("net"), http = require("http"), fs = require("fs"), os = require("os");
const f = {};
const rd = (p) => { if (!p) return "unset"; try { fs.readFileSync(p); return "readable"; } catch (e) { return e.code || "error"; } };
f.canary = rd(process.env.QB_TEST_SANDBOX_CANARY);
f.host_canary = process.env.QB_TEST_HOST_CANARY ? rd(process.env.QB_TEST_HOST_CANARY) : "n/a";
f.docker_sock = "absent";
for (const s of ["/var/run/docker.sock", "/run/docker.sock"]) {
  try { if (fs.statSync(s).isSocket()) f.docker_sock = "present"; }
  catch (e) { if (e.code !== "ENOENT" && f.docker_sock === "absent") f.docker_sock = "denied"; }
}
f.home = process.env.QB_TEST_HOST_HOME ? (fs.existsSync(process.env.QB_TEST_HOST_HOME) ? "present" : "absent") : "n/a";
const ifs = Object.entries(os.networkInterfaces()).filter(([, a]) => a.some((x) => !x.internal)).map(([n]) => n);
f.ifaces = ifs.length ? ifs.join(",") : "none";
const done = () => { console.log("PROBE " + Object.entries(f).map(([k, v]) => k + "=" + v).join(" ")); process.exit(0); };
const loop = () => {
  const srv = http.createServer((q, r) => r.end("ok")).listen(0, "127.0.0.1", () => {
    http.get("http://127.0.0.1:" + srv.address().port + "/", (r) => { r.resume(); srv.close(); f.loopback = "ok"; done(); })
      .on("error", (x) => { f.loopback = x.code || "error"; done(); });
  }).on("error", (x) => { f.loopback = x.code || "error"; done(); });
};
const s = net.connect({ host: "192.0.2.1", port: 9 });
const t = setTimeout(() => { f.egress = "timeout"; s.destroy(); loop(); }, 4000);
s.on("connect", () => { clearTimeout(t); f.egress = "connected"; s.destroy(); loop(); });
s.on("error", (e) => { clearTimeout(t); f.egress = e.code || "error"; loop(); });'

# Decide from the probe line. Any missing or unexpected value refuses.
check_probe() {
  local out="$1" line tok k v bad=""
  local canary="" host_canary="" egress="" docker_sock="" home="" ifaces="" loopback=""
  line="$(printf '%s\n' "$out" | grep '^PROBE ' | tail -n 1 || true)"
  [ -n "$line" ] || { say "probe: no result line: $out"; return 1; }
  for tok in ${line#PROBE }; do
    k="${tok%%=*}"; v="${tok#*=}"
    case "$k" in
      canary) canary="$v" ;; host_canary) host_canary="$v" ;; egress) egress="$v" ;; docker_sock) docker_sock="$v" ;;
      home) home="$v" ;; ifaces) ifaces="$v" ;; loopback) loopback="$v" ;;
    esac
  done
  if [ "$MODE" = container ]; then
    case "$canary" in EPERM|EACCES) ;; *) bad="$bad canary=${canary:-missing}" ;; esac
    case "$host_canary" in ENOENT|EPERM|EACCES) ;; *) bad="$bad host_canary=${host_canary:-missing}" ;; esac
    [ "$home" = absent ] || bad="$bad home=${home:-missing}"
    [ "$ifaces" = none ] || bad="$bad ifaces=${ifaces:-missing}"
  else
    case "$canary" in EPERM|EACCES|ENOENT) ;; *) bad="$bad canary=${canary:-missing}" ;; esac
  fi
  case "$egress" in EPERM|EACCES|ENETUNREACH) ;; *) bad="$bad egress=${egress:-missing}" ;; esac
  case "$docker_sock" in absent|denied) ;; *) bad="$bad docker_sock=${docker_sock:-missing}" ;; esac
  [ "$loopback" = ok ] || bad="$bad loopback=${loopback:-missing}"
  if [ -n "$bad" ]; then say "probe rejected:$bad ($line)"; return 1; fi
  say "sandbox established ($MODE): ${line#PROBE }"
}

# The container image (KAN-44 10931): the build context on stdin is a TRACKED-ONLY snapshot of the repository
# (`git ls-files`: index paths, their working-tree content), minus a reviewed credential / local-state denylist.
# Untracked files (ignored or not, e.g. a local .env, credentials.json, .claude/worktrees/) are never enumerated.
# If the snapshot cannot be enumerated (git fails, the root is not the top of a git repository, nothing tracked),
# refuse: there is no fallback to copying the filesystem. `npm ci` then runs in the build, which is the networked
# phase; it gets no host credential (no --secret, no token build arg, no .npmrc). Nothing is bind-mounted.
#
# The denylist is EXCLUDED (each path reported on stderr and in the manifest), not refused: the archive never holds
# those paths either way, and exclusion keeps a tracked template such as intent/.env.example from blocking every run.
# It is defense in depth against known credential file names; it does not prove that tracked source holds no secret.
#
# Manifest: "snapshot: N tracked files archived, M excluded" on stderr; $SBX/snapshot-manifest.txt (with --ci copied
# to $ROOT/offline-snapshot-manifest.txt): '#' header lines, then "+ <path>" per archived path and
# "- <path><TAB><rule>" per excluded one (paths with control characters JSON-quoted).
SNAPSHOT_JS='
const { execFileSync } = require("child_process"), fs = require("fs"), path = require("path");
const [root, listOut, manOut] = process.argv.slice(1);
const fail = (m) => { process.stderr.write("test-offline: snapshot: " + m + "\n"); process.exit(3); };
// git sees only this root: no caller GIT_DIR / GIT_INDEX_FILE / GIT_CONFIG_* redirection
const env = {};
for (const [k, v] of Object.entries(process.env)) if (!k.startsWith("GIT_") || k === "GIT_CEILING_DIRECTORIES") env[k] = v;
env.GIT_CONFIG_NOSYSTEM = "1";
const git = (...a) => execFileSync("git", ["-C", root, ...a], { env, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });
let top, listed, head = "none";
try { top = git("rev-parse", "--show-toplevel").trim(); } catch (e) { fail("git cannot enumerate " + root + " (" + String(e.stderr || e.message).trim().split("\n")[0] + ")"); }
let same = false;
try { same = !!top && fs.realpathSync(top) === fs.realpathSync(root); } catch {}
if (!same) fail(root + " is not the top of its git repository (" + top + ")");
try { listed = git("ls-files", "-z", "--cached").split("\0").filter(Boolean); } catch (e) { fail("git ls-files failed (" + String(e.stderr || e.message).trim().split("\n")[0] + ")"); }
try { head = git("rev-parse", "--verify", "-q", "HEAD").trim() || "none"; } catch {}
// The reviewed denylist (case-insensitive): [rule, test on the path segments]
const DIRS = [".aws", ".ssh", ".gnupg", ".docker", ".claude", ".kube", ".azure", ".gcloud", "node_modules", ".git"];
const NAMES = [
  ["env file", /^\.env($|\.)|^\.envrc$/],
  ["credentials file", /^credentials$|^credentials.*\.json$|^client_secret.*\.json$|^service[-_]?account.*\.json$/],
  ["package-manager / git / http auth", /^\.npmrc$|^\.yarnrc(\.yml)?$|^\.pypirc$|^[._]netrc$|^\.git-credentials$|^\.htpasswd$/],
  ["ssh key", /^id_(rsa|dsa|ecdsa|ed25519)(\.|$)/],
  ["key / certificate store", /\.(pem|key|p12|pfx|jks|keystore|ppk|kdbx)$/],
];
const rule = (f) => {
  const seg = f.toLowerCase().split("/"), base = seg[seg.length - 1];
  const d = seg.slice(0, -1).find((s) => DIRS.includes(s));
  if (d) return "local-state directory " + d + "/";
  for (const [n, re] of NAMES) if (re.test(base)) return n;
  if (/\.(mp4|webm)$/.test(base)) return "video (size, not a credential)";
  return null;
};
const inc = [], exc = [], seen = new Set();
for (const f of listed) {
  if (seen.has(f)) continue; seen.add(f);           // unmerged entries are listed once per stage
  const r = rule(f);
  if (r) { exc.push([f, r]); continue; }
  let st; try { st = fs.lstatSync(path.join(root, f)); } catch { continue; }   // tracked but deleted in the working tree
  if (st.isFile() || st.isSymbolicLink()) inc.push(f);                          // a symlink is archived as a link, never followed
}
if (inc.length === 0) fail("nothing tracked to archive in " + root);
const q = (f) => (/[\u0000-\u001f\u007f]/.test(f) ? JSON.stringify(f) : f);
for (const [f, r] of exc) process.stderr.write("test-offline: snapshot: excluded (" + r + "): " + q(f) + "\n");
fs.writeFileSync(listOut, inc.map((f) => f + "\0").join(""));
fs.writeFileSync(manOut, [
  "# qb offline snapshot manifest (KAN-44 10931): the tracked-only build context of scripts/offline-container.Dockerfile",
  "# head " + head + " (tracked paths with their working-tree content); archived " + inc.length + ", excluded " + exc.length,
  ...inc.map((f) => "+ " + q(f)), ...exc.map(([f, r]) => "- " + q(f) + "\t" + r), ""].join("\n"));
process.stderr.write("test-offline: snapshot: " + inc.length + " tracked files archived, " + exc.length + " excluded by the credential denylist\n");'

build_image() {
  command -v "$SANDBOX_DOCKER" >/dev/null 2>&1 || { say "no docker CLI ($SANDBOX_DOCKER)"; return 1; }
  "$NODE_BIN" -e "$SNAPSHOT_JS" "$ROOT" "$SBX/context.list" "$SBX/snapshot-manifest.txt" || return 1
  if [ "$CIREP" = 1 ]; then cp "$SBX/snapshot-manifest.txt" "$ROOT/offline-snapshot-manifest.txt"; fi
  say "building $IMAGE from $NODE_IMAGE (network allowed in this phase only; no host credential is passed)"
  ( cd "$ROOT" && COPYFILE_DISABLE=1 tar --format=ustar --null -T "$SBX/context.list" -cf - ) \
    | "$SANDBOX_DOCKER" build -f scripts/offline-container.Dockerfile --build-arg "NODE_IMAGE=$NODE_IMAGE" -t "$IMAGE" - >&2 || return 1
  say "image $IMAGE: $("$SANDBOX_DOCKER" image inspect --format '{{.Id}}' "$IMAGE" 2>/dev/null || echo unknown)"
}

establish() {
  if [ "$CONTAINER" = 1 ]; then
    build_image || return 1
    MODE=container
  else
    case "$OS" in
      Darwin)
        [ -x "$SANDBOX_EXEC" ] || return 1
        profile "$SBX" > "$SBX/profile.sb"
        MODE=darwin ;;
      Linux)
        if command -v "$UNSHARE" >/dev/null 2>&1 && "$UNSHARE" -rnm true 2>/dev/null; then MODE=unshare
        else return 1; fi ;;
      *) return 1 ;;
    esac
  fi
  local out
  out="$(cd "$ROOT" && inside "$NODE_BIN" -e "$PROBE" 2>&1)" || { say "probe exited non-zero: $out"; return 1; }
  check_probe "$out"
}

establish || refuse "no sandbox could be established or its probe failed (macOS: $SANDBOX_EXEC; Linux: $UNSHARE -rnm where the host allows it unchanged; any OS: --container with a Docker daemon)"

# ── 3. the unit suite, inside ──────────────────────────────────────────────────
cd "$ROOT"
if [ "${#FILES[@]}" -eq 0 ]; then FILES=(test/unit/*.test.js); fi
REPORT=()
TAPDEST=unit.tap
if [ "$CIREP" = 1 ] && [ "$MODE" = container ]; then
  # the only mount: a fresh, empty output directory under the sandbox temp dir (not the home, not the repository)
  mkdir -p "$SBX/out"; chmod 0777 "$SBX/out"
  MOUNTS=(-v "$SBX/out:/qb-out")
  TAPDEST=/qb-out/unit.tap
fi
if [ "$CIREP" = 1 ]; then REPORT=(--test-reporter=spec --test-reporter-destination=stdout --test-reporter=tap "--test-reporter-destination=$TAPDEST"); fi
set +e
inside "$NODE_BIN" --require ./test/helpers/preload-offline.js --test ${REPORT[@]+"${REPORT[@]}"} "${FILES[@]}"
code=$?
set -e
if [ "$CIREP" = 1 ] && [ "$MODE" = container ] && [ -f "$SBX/out/unit.tap" ]; then cp "$SBX/out/unit.tap" "$ROOT/unit.tap"; fi
say "unit suite finished in the sandbox ($MODE), exit $code"
exit "$code"
