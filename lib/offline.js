/**
 * lib/offline.js — offline mode: a mechanical separation between offline work (unit tests, agents checking code)
 * and the owner's real Docker, real Claude login and live model calls.
 * Incident: docs/review/incidents/2026-11-28-live-auth-call.md.
 *
 * QB_OFFLINE=1 is set for every `npm test` run by test/helpers/preload-offline.js and inherited by child processes.
 * In offline mode, before any process is started:
 *   - lib/proc.js refuses to spawn `docker` or `claude` (by name, or any path that resolves to one) unless the binary
 *     is a declared fake;
 *   - lib/sandbox/docker.js refuses its Docker binary unless it is a declared fake;
 *   - lib/sandbox/auth.js credentialsForRun refuses the Mode S live refresh outright.
 * Each refusal carries code OFFLINE_LIVE_CALL_BLOCKED.
 *
 * A declared fake is an absolute path (normally QB_DOCKER_BIN) that resolves inside the OS temp directory or this
 * repository's test/ directory: where every test stand-in is written. A real install (/usr/local/bin/docker,
 * /usr/bin/docker, Docker.app, ~/.local/bin/claude) is never there.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const OFFLINE_CODE = 'OFFLINE_LIVE_CALL_BLOCKED';
const LIVE_BINARIES = new Set(['docker', 'claude', 'com.docker.cli']);

const isOffline = (env = process.env) => env.QB_OFFLINE === '1';

function real(p) { try { return fs.realpathSync(p); } catch { return null; } }

/** Where test fakes live: the OS temp directory and this repository's test/ directory (both resolved). */
function fakeRoots() {
  return [os.tmpdir(), path.join(__dirname, '..', 'test')].flatMap((d) => [path.resolve(d), real(d)]).filter(Boolean);
}

const within = (p, root) => p === root || p.startsWith(root.endsWith(path.sep) ? root : root + path.sep);

/** True when `cmd` is an absolute path that (fully resolved) lies inside a fake root. A bare name never is. */
function isDeclaredFake(cmd) {
  if (typeof cmd !== 'string' || !path.isAbsolute(cmd)) return false;
  const roots = fakeRoots();
  const resolved = real(cmd);
  // a path that does not exist cannot start anything; it must still be lexically inside a fake root
  return [path.resolve(cmd), ...(resolved ? [resolved] : [])].every((p) => roots.some((r) => within(p, r)));
}

/** Does `cmd` name (or resolve to) docker or claude? */
function isLiveBinary(cmd) {
  if (typeof cmd !== 'string') return false;
  if (LIVE_BINARIES.has(path.basename(cmd))) return true;
  const r = path.isAbsolute(cmd) ? real(cmd) : null;
  return Boolean(r && LIVE_BINARIES.has(path.basename(r)));
}

function blockedError(what) {
  return Object.assign(new Error(`${OFFLINE_CODE}: ${what} refused in offline mode (QB_OFFLINE=1): offline runs cannot reach a real `
    + 'Docker, the QB login or a live model call (docs/review/incidents/2026-11-28-live-auth-call.md)'), { code: OFFLINE_CODE });
}

/** Throws OFFLINE_LIVE_CALL_BLOCKED when offline and `cmd` is docker/claude (or `alwaysGuard`) and not a declared fake. */
function assertSpawnAllowed(cmd, { alwaysGuard = false, env = process.env } = {}) {
  if (!isOffline(env)) return;
  if ((alwaysGuard || isLiveBinary(cmd)) && !isDeclaredFake(cmd)) throw blockedError(`starting ${JSON.stringify(String(cmd))}`);
}

module.exports = { OFFLINE_CODE, isOffline, isDeclaredFake, isLiveBinary, assertSpawnAllowed, blockedError };
