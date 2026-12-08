/**
 * fake-registry.js — TEST ONLY. Explicit registration of test stand-ins for offline mode (lib/offline.js,
 * KAN-44 10908 finding 1). A stand-in for `docker` (QB_DOCKER_BIN) runs offline only if a test registered its EXACT
 * resolved path together with the SHA-256 of its content; a file that changed after registration, or any file that
 * was never registered (wherever it lives, the OS temp directory and test/ included), is refused.
 *
 *   registerFake(file[, reg]) record { path: realpath(file), sha256(content) }; returns `file`
 *   registerFakeServer(port)  record a loopback test server port that may be reached even where offline mode refuses
 *                             a live local service port (Ollama's 11434)
 *
 * The registry is a JSON-lines file named by QB_FAKE_REGISTRY (created by test/helpers/preload-offline.js, or here if
 * a test file runs without it) and inherited by child processes.
 *
 * NOT a security boundary: any code in the test process can register a file. It stops accidents (a stale or
 * misnamed path, a real install picked up by location). A registered wrapper that itself execs the real binary is
 * stopped only by the sandboxed runner (scripts/test-offline.sh), not by this registry.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

function ensureRegistry() {
  const cur = process.env.QB_FAKE_REGISTRY;
  if (cur && fs.existsSync(cur)) return cur;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-fake-registry-'));
  const file = path.join(dir, 'registry.jsonl');
  fs.writeFileSync(file, '', { mode: 0o600 });
  process.env.QB_FAKE_REGISTRY = file;
  return file;
}

const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

/** Register `file` (exact resolved path + content hash) in `registry` (default: this process's). Register AFTER the
 *  file is written in its final form. */
function registerFake(file, registry) {
  if (!path.isAbsolute(file)) throw new Error(`registerFake: an absolute path is required (got ${file})`);
  const reg = registry || ensureRegistry();
  fs.appendFileSync(reg, `${JSON.stringify({ kind: 'bin', path: fs.realpathSync(file), sha256: sha256(file) })}\n`);
  return file;
}

/** Register a loopback test server port. */
function registerFakeServer(port, registry) {
  const reg = registry || ensureRegistry();
  fs.appendFileSync(reg, `${JSON.stringify({ kind: 'server', port: Number(port) })}\n`);
  return port;
}

/** A fresh, empty registry file (for a test that must not see other tests' registrations). */
function freshRegistry() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-fake-registry-'));
  const file = path.join(dir, 'registry.jsonl');
  fs.writeFileSync(file, '', { mode: 0o600 });
  process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
  return file;
}

module.exports = { ensureRegistry, freshRegistry, registerFake, registerFakeServer };
