/**
 * lib/sandbox/lease.js — the CLI's side of the supervisor protocol (agent-sandbox.md §8.3).
 *
 *   const s = await Supervision.start(runDir, runId);   // readiness handshake first
 *   await s.beginStage('agent', 600_000);               // immutable deadline; waits for the ack
 *   ...run the stage...
 *   s.endStage('agent');
 *   await s.propose('completed', 'exit 0');             // the supervisor commits it
 *
 * Nothing per-run may be created in Docker before start() resolves. While the
 * object lives it renews the lease and watches the supervisor's identity; if
 * the supervisor dies first, `onSupervisorLost` runs once (the caller kills
 * and cleans up, then commits infra_error / supervisor_lost).
 */

const fs = require('fs');
const path = require('path');
const P = require('./protocol');
const { spawnDetached } = require('../proc');
const OFF = require('../offline');

const SUPERVISOR = path.join(__dirname, 'supervisor.js');

/*
 * The supervisor's environment (KAN-44 senior ruling 11147 §1). The supervisor is detached and can outlive QB, so it
 * gets an explicit minimal environment, never QB's own: no API key, OAuth/auth token or unrelated secret. Allowlist
 * by construction; each name is something the supervisor or the Docker CLI it runs (kill / ps / rm) reads:
 *   PATH                       resolving `docker` and `ps` (protocol.js identity on non-Linux)
 *   HOME                       os.homedir(); the Docker CLI's default config (~/.docker)
 *   USER, LOGNAME              process identity for the Docker CLI and ps
 *   LANG, LC_*, TZ             locale and time zone of tool output (ps lstart, used as process identity)
 *   TMPDIR                     os.tmpdir()
 *   XDG_RUNTIME_DIR            rootless Docker's socket location
 *   DOCKER_HOST, DOCKER_CONTEXT, DOCKER_CONFIG, DOCKER_CERT_PATH, DOCKER_TLS_VERIFY, DOCKER_API_VERSION
 *                              which daemon the Docker CLI talks to, and how (paths and switches, not secrets)
 *   QB_SANDBOX_*_MS            protocol timings (protocol.js CONFIG): readiness, lease, deadlines, Docker recovery
 *   QB_DOCKER_BIN              the Docker binary (docker.js)
 *   QB_OFFLINE, QB_TEST_SANDBOX, QB_FAKE_REGISTRY, QB_OFFLINE_SHIMS
 *                              offline mode must hold in the supervisor too (lib/offline.js)
 * The defensive filter below drops any credential-looking name even if a future edit allowlists it.
 */
const SUPERVISOR_ENV_NAMES = new Set([
  'PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'TZ', 'TMPDIR', 'XDG_RUNTIME_DIR',
  'DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_CONFIG', 'DOCKER_CERT_PATH', 'DOCKER_TLS_VERIFY', 'DOCKER_API_VERSION',
  'QB_SANDBOX_RENEW_MS', 'QB_SANDBOX_LEASE_TIMEOUT_MS', 'QB_SANDBOX_KILL_GRACE_MS', 'QB_SANDBOX_DOCKER_OP_MS',
  'QB_SANDBOX_READY_MS', 'QB_SANDBOX_ACK_MS', 'QB_SANDBOX_DOCKER_DOWN_MAX_MS',
  'QB_DOCKER_BIN', 'QB_OFFLINE', 'QB_TEST_SANDBOX', 'QB_FAKE_REGISTRY', 'QB_OFFLINE_SHIMS',
]);
const SUPERVISOR_ENV_FAMILIES = [/^LC_[A-Z]+$/];
const CREDENTIAL_LIKE = /KEY|TOKEN|SECRET|PASSW|CREDENTIAL|AUTH|COOKIE|SESSION|^ANTHROPIC_|^CLAUDE_|^AWS_|^GH_|^GITHUB_|^OPENAI_/i;

/** A new object holding only the allowlisted names of `parentEnv` (never mutated); credential-looking names never. */
function supervisorEnv(parentEnv = process.env) {
  const env = {};
  for (const [k, v] of Object.entries(parentEnv || {})) {
    if (v === undefined || CREDENTIAL_LIKE.test(k)) continue;
    if (SUPERVISOR_ENV_NAMES.has(k) || SUPERVISOR_ENV_FAMILIES.some((re) => re.test(k))) env[k] = String(v);
  }
  // Offline mode holds in the supervisor whenever it holds for QB, including when it comes only from markers that are
  // not forwarded (NODE_TEST_CONTEXT) or from this process (review M1): say so explicitly rather than forward them.
  if (OFF.isOffline(parentEnv || {})) env.QB_OFFLINE = '1';
  return env;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Supervision {
  constructor(runDir, runId, supId) {
    this.runDir = runDir;
    this.runId = runId;
    this.supervisor = supId;
    this.seq = 0;
    this.lost = false;
    this.onSupervisorLost = null;
    this._renew = setInterval(() => this.renew(), P.CONFIG.renewMs);
    this._watch = setInterval(() => this._check(), 500);
    this.renew();
  }

  /**
   * Spawn the supervisor and wait for its readiness handshake.
   * `supervisorPath` is injectable for tests only (no env or flag selects it).
   * Throws (after killing the spawned process) if it is not ready in time.
   */
  static async start(runDir, runId, { supervisorPath = SUPERVISOR } = {}) {
    fs.mkdirSync(runDir, { recursive: true, mode: 0o700 });
    P.atomicWrite(path.join(runDir, 'run.json'), { run_id: runId, cli: P.identity(process.pid), created_at: new Date().toISOString() });
    const pid = spawnDetached(process.execPath, [supervisorPath, runDir, runId], { logFile: path.join(runDir, 'supervisor.log'), env: supervisorEnv(process.env) });
    const by = P.mono() + P.CONFIG.readyMs;
    while (P.mono() < by) {
      const s = P.readJson(path.join(runDir, 'supervisor.json'));
      if (s && s.ready && s.pid === pid) {
        const run = P.readJson(path.join(runDir, 'run.json'));
        P.atomicWrite(path.join(runDir, 'run.json'), { ...run, supervisor: { pid: s.pid, start: s.start } });
        P.event(runDir, 'cli', 'supervisor_ready', { pid });
        return new Supervision(runDir, runId, { pid: s.pid, start: s.start });
      }
      await sleep(100);
    }
    try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ }
    P.commitTerminal(runDir, 'infra_error', 'cli', 'supervisor_not_ready');
    P.event(runDir, 'cli', 'supervisor_not_ready', { pid });
    const err = new Error('sandbox supervisor did not become ready');
    err.code = 'SUPERVISOR_NOT_READY';
    throw err;
  }

  renew() {
    if (this.closed) return;
    P.atomicWrite(path.join(this.runDir, 'lease.json'), { seq: ++this.seq, at: new Date().toISOString() });
  }

  /** Hand a stage to the supervisor and wait for its ack before the stage may start. */
  async beginStage(id, deadlineMs) {
    P.atomicWrite(path.join(this.runDir, 'stage.json'), { id, deadline_ms: deadlineMs });
    const by = P.mono() + P.CONFIG.ackMs;
    while (P.mono() < by) {
      const ack = P.readJson(path.join(this.runDir, 'stage-ack.json'));
      if (ack && ack.id === id) { P.event(this.runDir, 'cli', 'stage_acked', { id }); return; }
      if (this.lost) break;
      await sleep(100);
    }
    const err = new Error(`supervisor did not acknowledge stage ${id}`);
    err.code = 'STAGE_NOT_ACKED';
    throw err;
  }

  endStage(id) { P.atomicWrite(path.join(this.runDir, 'stage-done.json'), { id }); }

  /** True once the supervisor killed the run for a deadline (or committed anything). */
  terminal() { return P.terminal(this.runDir); }

  /** The supervisor's enforcement record (enforcement.json), or null. */
  enforcement() { return P.readJson(path.join(this.runDir, 'enforcement.json')); }

  /**
   * Propose a normal outcome; resolves to the committed terminal (which may differ, e.g. timeout won),
   * or null when nothing was committed: the supervisor is still enforcing, or it recorded that
   * Docker cannot confirm enforcement (enforcement.json state "unresolved", G5c). Null is never
   * the proposed outcome: the caller must report it as infra_error.
   */
  async propose(state, reason) {
    P.atomicWrite(path.join(this.runDir, 'proposal.json'), { state, reason });
    const by = P.mono() + P.CONFIG.dockerOpMs * 3;
    while (P.mono() < by) {
      const t = this.terminal();
      if (t && !P.alive(this.supervisor)) { this.close(); return t; }
      const e = !t && this.enforcement();
      if (e && e.unresolved) break;
      await sleep(200);
    }
    this.close();
    return this.terminal();
  }

  _check() {
    if (this.lost || this.closed || this.terminal()) return;
    if (!P.alive(this.supervisor)) {
      this.lost = true;
      P.event(this.runDir, 'cli', 'supervisor_lost', this.supervisor);
      if (this.onSupervisorLost) Promise.resolve(this.onSupervisorLost()).catch(() => {});
    }
  }

  close() {
    this.closed = true;
    clearInterval(this._renew);
    clearInterval(this._watch);
  }
}

module.exports = { Supervision, SUPERVISOR, supervisorEnv };
