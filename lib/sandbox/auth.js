/**
 * lib/sandbox/auth.js — credentials for the agent stage (agent-sandbox.md §5).
 *
 * Mode S (subscription, default):
 *   login/logout    the official binary (`claude auth login --claudeai` / `logout`)
 *                   in a clean auth container: no repository, no work volume,
 *                   writing into the QB-scoped volume `qb-claude-auth`.
 *   per run         under the installation's auth lock:
 *                     1. pre-run refresh: the official binary uses the stored
 *                        credential once in a clean auth container;
 *                     2. the token must outlive the stage deadline + margin,
 *                        else BLOCKED auth_refresh_required;
 *                     3. only .credentials.json (sufficient per E1) is copied
 *                        into the run's tmpfs `cred` volume.
 *                   The agent mounts only that copy. It is discarded with the run;
 *                   nothing an agent run writes ever reaches the stored credential.
 * Mode K (API key / long-lived token, opt-in): the variable is passed by name
 *   (`-e ANTHROPIC_API_KEY`), so no env file is written. Docker holds it in the
 *   container configuration; this mode does not promise memory-only storage.
 *
 * QB's Node process never reads a Mode S credential: expiry is read by `jq` in
 * a trusted container, which prints only the expiry timestamp.
 *
 * Live-credential separation (incident 2026-11-28, docs/review/incidents/2026-11-28-live-auth-call.md; KAN-44 10908):
 * every path that inspects, reads, copies or mounts the stored login volume (credentialsForRun, with or without an
 * injected refresh; authVolumeExists, credentialExpiry, storedCredentialExpiry, prepareAuthVolume, login, logout; the
 * credential check in credential-check.js) asserts assertAuthVolumeAccess first, before any Docker call:
 *   - offline mode (lib/offline.js): only through a REGISTERED fake Docker binary, else OFFLINE_LIVE_CALL_BLOCKED;
 *     the live refresh is refused outright;
 *   - otherwise: only with the live-credential CAPABILITY, else LIVE_CREDENTIALS_NOT_ALLOWED. The capability is an
 *     unforgeable object minted once by issueLiveCredentials(module), which succeeds only for qb.js running as the
 *     main program, and is passed down explicitly (qb.js → runPipeline → orchestrate → runSandboxed →
 *     credentialsForRun / checkCaptured; qb.js → doctor and `qb auth` / `qb patch`). Nothing reads it from the
 *     environment, a file or a flag. A disposable test volume (QB_AUTH_VOLUME=qb-test-*, the integration suite on a
 *     disposable daemon) needs no capability: it never holds the owner's login.
 * An accident guard, not a sandbox against hostile code in this process (which could also just run qb.js).
 */

const fs = require('fs');
const path = require('path');
const D = require('./docker');
const P = require('./protocol');
const { hardened } = require('./workspace');
const { AGENT_IMAGE, AGENT_ENV, ensureAgentImage } = require('./agent');
const { startEgress, POLICIES } = require('./egress');
const OFF = require('../offline');
const { MODE_K_VARS } = require('../credential-mode');

const AUTH_VOLUME = process.env.QB_AUTH_VOLUME || 'qb-claude-auth';
const AUTH_HOSTS = POLICIES.AUTH;
// A disposable volume (integration tests on a disposable daemon): never the owner's login, needs no capability.
const DISPOSABLE_VOLUME = /^qb-test-/;
const LOCK_TIMEOUT_MS = 120_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The live-credential capability (KAN-44 10908 finding 4). Module-private: the WeakSet below is the only record of
// a valid capability, nothing exported can add to it except issueLiveCredentials, and that works once, for qb.js run
// as the main program. A string, a plain object or a copy is never a capability.
const QB_MAIN = path.join(__dirname, '..', '..', 'qb.js');
const CAPABILITIES = new WeakSet();
let issued = false;
const realpath = (p) => { try { return fs.realpathSync(p); } catch { return null; } };

function notAllowed(what) {
  return Object.assign(new Error(`LIVE_CREDENTIALS_NOT_ALLOWED: ${what} uses the stored subscription login (volume ${AUTH_VOLUME}) and runs only from the `
    + 'qb CLI, which passes its capability down explicitly. A library import, script, agent or test is refused; use Mode K (ANTHROPIC_API_KEY), '
    + 'or fakes with a disposable qb-test-* volume (docs/review/incidents/2026-11-28-live-auth-call.md, KAN-44 10908)'), { code: 'LIVE_CREDENTIALS_NOT_ALLOWED' });
}

/**
 * Mint the capability. Only for `mainModule` === the process's main module === the cached qb.js module, with process.argv[1]
 * resolving to qb.js too, and only once per process. qb.js calls it with its own `module` when run as the CLI.
 */
function issueLiveCredentials(mainModule) {
  const qb = realpath(QB_MAIN);
  // process.mainModule, not this module's require.main: that is fixed when THIS module loads, which may be before the
  // main program starts (a --require preload loading lib/sandbox first leaves it undefined)
  const main = process.mainModule;   // eslint-disable-line node/no-deprecated-api
  const ok = !issued && Boolean(qb) && mainModule !== null && typeof mainModule === 'object' && mainModule === main
    && require.cache[qb] === mainModule && typeof mainModule.filename === 'string' && realpath(mainModule.filename) === qb
    && typeof process.argv[1] === 'string' && realpath(process.argv[1]) === qb;
  if (!ok) throw notAllowed('issuing the live-credential capability');
  issued = true;
  const cap = Object.freeze(Object.create(null));
  CAPABILITIES.add(cap);
  return cap;
}
const isLiveCredentialToken = (t) => (t !== null && (typeof t === 'object' || typeof t === 'function')) && CAPABILITIES.has(t);

/** Every stored-volume path: offline only through a registered fake Docker; otherwise only with the capability. */
function assertAuthVolumeAccess(what, capability) {
  if (OFF.isOffline()) { OFF.assertSpawnAllowed(D.DOCKER, { alwaysGuard: true }); return; }
  if (DISPOSABLE_VOLUME.test(AUTH_VOLUME)) return;
  if (!isLiveCredentialToken(capability)) throw notAllowed(what);
}

/** The default Mode S refresh is a LIVE call: never offline; otherwise the capability (or a disposable volume). */
function assertLiveRefreshAllowed(capability, env) {
  if (OFF.isOffline(env)) throw OFF.blockedError('the Mode S live refresh (stored subscription login)');
  if (DISPOSABLE_VOLUME.test(AUTH_VOLUME)) return;
  if (!isLiveCredentialToken(capability)) throw notAllowed('the Mode S live refresh');
}

/**
 * The installation's auth lock (§5.2): login, logout and refresh+copy all take
 * it, so none of them can interleave. Owner identity is pid + start time; a lock
 * whose owner is gone is reclaimed. Throws AUTH_BUSY after `timeoutMs`.
 */
async function withAuthLock(stateDir, fn, { timeoutMs = LOCK_TIMEOUT_MS } = {}) {
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const lock = path.join(stateDir, 'auth.lock');
  const me = P.identity(process.pid);
  const by = Date.now() + timeoutMs;
  for (;;) {
    try {
      const fd = fs.openSync(lock, 'wx', 0o600);
      fs.writeSync(fd, JSON.stringify(me)); fs.closeSync(fd);
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const owner = P.readJson(lock);
      if (!owner || !P.alive(owner)) { fs.rmSync(lock, { force: true }); continue; }
      if (Date.now() >= by) throw Object.assign(new Error('auth is busy (another login, logout or run refresh)'), { code: 'AUTH_BUSY' });
      await sleep(250);
    }
  }
  try { return await fn(); } finally {
    const cur = P.readJson(lock);
    if (cur && cur.pid === me.pid && cur.start === me.start) fs.rmSync(lock, { force: true });
  }
}

async function authVolumeExists(capability) {
  assertAuthVolumeAccess('inspecting the QB login volume', capability);
  return (await D.op(['volume', 'inspect', AUTH_VOLUME])).ok;
}

/** A clean auth container: official binary, auth volume only, AUTH egress. */
async function authContainer(runId, args, { interactive = false } = {}) {
  await ensureAgentImage();
  const egress = await startEgress(runId, 'AUTH');
  try {
    const flags = [...hardened(runId, 'auth'), '--network', 'none',
      ...AGENT_ENV.filter((e) => !e.startsWith('CLAUDE_CONFIG_DIR=')).flatMap((e) => ['-e', e]),
      '-e', 'CLAUDE_CONFIG_DIR=/auth', '--tmpfs', '/tmp/home:rw,size=64m,uid=10001,gid=10001,mode=0700',
      '-v', `${AUTH_VOLUME}:/auth`, ...egress.mount(), '--entrypoint', 'sh', AGENT_IMAGE, '-c',
      `socat TCP-LISTEN:8888,bind=127.0.0.1,fork,reuseaddr UNIX-CONNECT:/sock/proxy.sock & sleep 0.3; exec claude ${args}`];
    if (interactive) {
      // The user completes the browser step; stdio is the user's terminal.
      OFF.assertSpawnAllowed(D.DOCKER, { alwaysGuard: true });
      return require('../proc').run(D.DOCKER, ['run', '--rm', '-it', ...flags], { stdio: 'inherit' });
    }
    return await D.op(['run', '--rm', ...flags], { timeoutMs: 180_000 });
  } finally {
    await egress.stop();
    await D.removeRun(runId);
  }
}

/** `qb auth login`: official subscription login into the QB-scoped volume. */
async function login(stateDir, { liveCredentials } = {}) {
  assertAuthVolumeAccess('`qb auth login`', liveCredentials);
  return withAuthLock(stateDir, async () => {
    await prepareAuthVolume(liveCredentials);
    return authContainer(`qbauth-${process.pid}-${Date.now()}`, 'auth login --claudeai', { interactive: true });
  });
}

/**
 * The login container runs as uid 10001 and must be able to write the volume (QB-31). The agent
 * image is built FIRST: on a fresh machine the chown used to run before the image existed, failed
 * unnoticed, and left the volume root-owned, so "Login successful" stored nothing. The chown runs
 * on every login (idempotent), which also repairs a volume left root-owned that way, and its
 * failure stops the login with the reason.
 */
async function prepareAuthVolume(capability) {
  assertAuthVolumeAccess('preparing the QB login volume', capability);
  await ensureAgentImage();
  if (!(await authVolumeExists(capability))) {
    const c = await D.op(['volume', 'create', '--label', 'qb.auth=1', AUTH_VOLUME]);
    if (!c.ok) throw Object.assign(new Error(`could not prepare the QB login volume: ${(c.stderr || '').trim()}`), { code: 'INFRA' });
  }
  const r = await D.op(['run', '--rm', '--user', '0', '-v', `${AUTH_VOLUME}:/v`, AGENT_IMAGE, 'chown', '10001:10001', '/v']);
  if (!r.ok) throw Object.assign(new Error(`could not prepare the QB login volume (chown for uid 10001): ${(r.stderr || '').trim()}`), { code: 'INFRA' });
}

/** `qb auth logout`: official logout, then remove the volume. */
async function logout(stateDir, { liveCredentials } = {}) {
  assertAuthVolumeAccess('`qb auth logout`', liveCredentials);
  return withAuthLock(stateDir, async () => {
    if (!(await authVolumeExists(liveCredentials))) return { ok: true, note: 'not logged in' };
    await authContainer(`qbauth-${process.pid}-${Date.now()}`, 'auth logout');
    const r = await D.op(['volume', 'rm', AUTH_VOLUME]);
    return { ok: r.ok };
  });
}

/** Expiry of the stored (or a copied) credential, read by jq in a trusted container. Epoch ms or null. */
async function credentialExpiry(volume, image, capability) {
  if (volume === AUTH_VOLUME) assertAuthVolumeAccess('reading the stored login\'s expiry', capability);
  const r = await D.op(['run', '--rm', '--network', 'none', '--user', '10001:10001', '--read-only', '-v', `${volume}:/c:ro`,
    '--entrypoint', 'jq', image, '-r', '.claudeAiOauth.expiresAt // empty', '/c/.credentials.json']);
  const n = Number(r.stdout.trim());
  return r.ok && Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Expiry of the credential stored in the QB login volume, or null when there is none (no volume,
 * or a volume the sign-in never wrote to). A stored credential is what "signed in" means (QB-31):
 * the volume alone is not, and validity is only proven by an authenticated call.
 */
async function storedCredentialExpiry(capability) {
  if (!(await authVolumeExists(capability))) return null;
  const { ensureToolsImage } = require('./workspace');
  return credentialExpiry(AUTH_VOLUME, await ensureToolsImage(), capability);
}

/**
 * Provide credentials for one run. Returns { mode, credentialArgs, expiresAt? }
 * or throws with code AUTH_NOT_LOGGED_IN | AUTH_REFRESH_FAILED | AUTH_REFRESH_REQUIRED | AUTH_BUSY.
 * Mode S state lives in the run's `cred` volume, removed with the run.
 */
async function credentialsForRun(ws, stateDir, { stageDeadlineMs, marginMs = 10 * 60_000, env = process.env, refresh: injected, liveCredentials } = {}) {
  const CC = require('./credential-check');
  const k = MODE_K_VARS.find((v) => env[v]);
  // KAN-44 10837 B3: a salted fingerprint of what this run is given, so a later recheck can prove it compares the same credential.
  if (k) return { mode: 'K', variable: k, credentialArgs: ['-e', k], binding: CC.bindingK(k, env[k]) };

  // Incident 2026-11-28 / KAN-44 10908 finding 3: the volume check, the expiry read and the copy below touch the stored
  // login whatever `refresh` is, so the volume guard runs FIRST and always: an injected refresh replaces one Docker call,
  // not the others. The default refresh is a LIVE call and needs more: never offline, and the capability.
  assertAuthVolumeAccess('the Mode S credentials for a run', liveCredentials);
  if (!injected) assertLiveRefreshAllowed(liveCredentials, env);
  const refresh = injected || (() => authContainer(`${ws.runId}-auth`, '-p "Reply with exactly OK." --max-turns 1'));

  if (!(await authVolumeExists(liveCredentials))) {
    throw Object.assign(new Error('not logged in: run `qb auth login`'), { code: 'AUTH_NOT_LOGGED_IN' });
  }
  return withAuthLock(stateDir, async () => {
    // `refresh` is injectable for tests only; no env var or flag selects it.
    const rr = await refresh();
    if (!rr.ok) {
      throw Object.assign(new Error(`pre-run refresh failed: ${(rr.stderr || rr.stdout || '').trim().slice(-300)}`), { code: 'AUTH_REFRESH_FAILED' });
    }
    const expiresAt = await credentialExpiry(AUTH_VOLUME, ws.image, liveCredentials);
    if (!expiresAt || expiresAt - Date.now() < stageDeadlineMs + marginMs) {
      throw Object.assign(new Error('the stored login expires before this stage could finish; try again shortly or run `qb auth login`'),
        { code: 'AUTH_REFRESH_REQUIRED', expiresAt });
    }
    // The run's tmpfs `cred` volume is created with the workspace and held by the keeper (E2).
    const cred = `${ws.runId}-cred`;
    // The same trusted container prints salted fingerprints of the copied values (KAN-44 10837 B3), never a value.
    const salt = CC.newSalt();
    const r = await D.op(['run', '--rm', ...hardened(ws.runId, 'cred-copy'), '--network', 'none', '-e', `QB_FP_SALT=${salt}`,
      '-v', `${AUTH_VOLUME}:/src:ro`, '-v', `${cred}:/dst`, '--entrypoint', 'sh', ws.image, '-c',
      `cp /src/.credentials.json /dst/.credentials.json || exit 1; { ${CC.FINGERPRINT_SCRIPT}; } || :`, 'sh', '/dst/.credentials.json']);
    if (!r.ok) throw Object.assign(new Error(`credential copy failed: ${r.stderr.trim()}`), { code: 'INFRA' });
    return { mode: 'S', credentialArgs: ['-v', `${cred}:/cfg`], expiresAt, binding: CC.parseBinding(r.stdout, salt) };
  });
}

module.exports = { login, logout, credentialsForRun, issueLiveCredentials, isLiveCredentialToken, assertAuthVolumeAccess, withAuthLock, credentialExpiry, authVolumeExists, storedCredentialExpiry, prepareAuthVolume,
  AUTH_VOLUME, AUTH_HOSTS, MODE_K_VARS };
