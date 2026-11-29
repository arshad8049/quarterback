/**
 * lib/sandbox/cli.js — `qb auth …` and `qb patch …` (agent-sandbox.md §5, §9.3).
 *
 *   qb auth login | logout | status
 *   qb patch <run_id> [--attempt N] [--out FILE | --stdout]
 *
 * `qb patch` exports the run's exact patch for MANUAL application; QB never
 * writes to the checkout. It refuses unsafe patches, never overwrites a file or
 * follows a destination symlink, never writes inside the checkout, keeps stdout
 * for patch bytes only, labels the patch with its real verification status, and
 * reports drift between the checkout now and the base the agent started from.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { defaultStateDir } = require('./pipeline');

const err = (...a) => process.stderr.write(a.join(' ') + '\n');

/** `liveCredentials`: the qb CLI's capability (lib/sandbox/auth.js, KAN-44 10908), passed down by qb.js only. */
async function main(argv, { liveCredentials } = {}) {
  const [cmd, sub, ...rest] = argv;
  if (cmd === 'auth') return auth(sub, { liveCredentials });
  if (cmd === 'patch') return patch([sub, ...rest].filter((x) => x !== undefined), { liveCredentials });
  err('usage: qb auth login|logout|status  |  qb patch <run_id> [--attempt N] [--out FILE | --stdout]');
  return 2;
}

const signedIn = (exp) => `signed in; access token expires ${new Date(exp).toISOString()} (refreshed before each run; validity is proven by the first authenticated call)`;

/** `qb auth …`. `deps.A` replaces lib/sandbox/auth in tests. */
async function auth(sub, { A = require('./auth'), LR = require('./live-restore'), liveCredentials } = {}) {
  const stateDir = defaultStateDir();
  if (sub === 'login') {
    // KAN-44 10846 (1): the login container writes the credential; refuse on live-restore enabled/unknown before it is
    // created. status and logout stay available (a safety gate must not prevent cleanup). Read only.
    const why = LR.blockedReason(await LR.liveRestore());
    if (why) { err(`refusing to sign in: ${why}`); return 1; }
    err('Signing in with the official Claude Code binary (subscription) into the QB-scoped login.');
    err('Your own ~/.claude login is not used or changed. Open the printed URL, sign in, paste the code back.');
    const r = await A.login(stateDir, { liveCredentials });
    if (r.status !== 0) return 1;
    // QB-31: the binary can exit 0 without storing anything (attempt 2 of the walkthrough).
    const exp = await A.storedCredentialExpiry(liveCredentials);
    if (!exp) {
      err('sign-in did not complete: no credential was stored in the QB login.');
      err('Run `qb auth login` again: open the URL, sign in, then paste the code the page shows into this terminal and press Enter.');
      return 1;
    }
    err(signedIn(exp));
    return 0;
  }
  if (sub === 'logout') { const r = await A.logout(stateDir, { liveCredentials }); err(r.note || (r.ok ? 'logged out' : 'logout failed')); return r.ok ? 0 : 1; }
  if (sub === 'status') {
    if (!(await A.authVolumeExists(liveCredentials))) { err('not signed in (run `qb auth login`)'); return 1; }
    const exp = await A.storedCredentialExpiry(liveCredentials);
    if (!exp) { err('not signed in: the QB login holds no stored credential (run `qb auth login`)'); return 1; }
    err(signedIn(exp));
    return 0;
  }
  err('usage: qb auth login | logout | status');
  return 2;
}

// ── qb patch ─────────────────────────────────────────────────────────────────

function gitBlobId(buf) {
  return crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');
}

/** `git ls-tree -z` → Map(path → { mode, id }). */
function parseListing(buf) {
  const m = new Map();
  for (const rec of buf.toString('utf8').split('\0').filter(Boolean)) {
    const tab = rec.indexOf('\t');
    const [mode, , id] = rec.slice(0, tab).split(' ');
    m.set(rec.slice(tab + 1), { mode, id });
  }
  return m;
}

/** What is at `rel` in the checkout now, without following symlinks: { mode, id } | null. */
function current(repo, rel) {
  const abs = path.join(repo, rel);
  let st;
  try { st = fs.lstatSync(abs); } catch { return null; }
  if (st.isSymbolicLink()) return { mode: '120000', id: gitBlobId(Buffer.from(fs.readlinkSync(abs))) };
  if (st.isFile()) return { mode: st.mode & 0o111 ? '100755' : '100644', id: gitBlobId(fs.readFileSync(abs)) };
  return { mode: 'other', id: null };
}

function readBinArtifact(run, name) {
  const ref = run.manifest.artifacts[name];
  if (!ref) return null;
  const buf = fs.readFileSync(path.join(run.dir, ref.path));
  if (crypto.createHash('sha256').update(buf).digest('hex') !== ref.sha256) throw new Error(`artifact ${name} failed checksum`);
  return buf;
}

/**
 * KAN-44 10814, 10837 B: may these exact bytes be exported? Rescans them, and uses the run's evidence for the run's own
 * credential. Prints kinds and file numbers, never a value or a file name. Fails closed. @returns {Promise<boolean>}
 */
async function credentialGate(raw, execution, { env, recheck }) {
  const { scanPatch, describeFindings } = require('../credential-scan');
  const { MODE_K_VARS } = require('./auth');
  const ev = execution.sandbox && execution.sandbox.credential_scan;
  const scan = scanPatch(raw, { exact: MODE_K_VARS.map((v) => env[v]).filter(Boolean) });
  if (ev && ev.patch_sha256 !== scan.patch_sha256) { err('refusing to export: the stored credential scan evidence belongs to a different patch'); return false; }
  let exact = ev ? ev.exact : null;
  if (exact && exact.status === 'error') exact = await recheck(raw, exact);
  const findings = [...scan.findings];
  const same = (a, b) => a.kind === b.kind && (a.file_index ?? null) === (b.file_index ?? null) && (a.where ?? null) === (b.where ?? null);
  for (const f of (ev && ev.status === 'finding' && ev.findings) || []) if (!findings.some((x) => same(x, f))) findings.push(f);
  if (exact && exact.status === 'found' && !findings.some((f) => f.kind === 'run_credential')) findings.push({ kind: 'run_credential', count: 1, file_index: null, where: null });
  if (findings.length) {
    err('refusing to export: the patch appears to contain a credential. The value and the file names are not shown, and the stored patch is unchanged.');
    for (const d of new Set(describeFindings(findings))) err(`  - ${d}`);
    err('If it is real, revoke or rotate it now: the local run record still holds it, and is sensitive. Then run the task again.');
    return false;
  }
  if (exact && exact.status === 'blocked') {
    err(`refusing to export: QB will not start the container that repeats this run's own-credential check: ${exact.reason}`);
    err('The stored patch is unchanged and has not been sanitised.');
    return false;
  }
  if (exact && exact.status === 'unbound') {
    err('refusing to export: this run\'s own-credential check did not finish during the run, and the credential QB can compare now is not the one this run used');
    err('  (it was refreshed, replaced or signed out, or the run did not record which credential it had). QB cannot show that the patch is free of it.');
    err('The stored patch is unchanged and has not been sanitised; it stays in the local run record, which is sensitive.');
    err('Run the task again for a patch QB can check.');
    return false;
  }
  if (exact && exact.status === 'error') { err('refusing to export: QB could not check whether the patch contains this run\'s own credential (is Docker running, and are you still signed in?). Try again.'); return false; }
  // 10837 B2: stored evidence that is not clean is never overruled by a later clean result (except the bound recheck above).
  if (ev && ev.status !== 'clean' && !(ev.status === 'incomplete' && exact && exact.status === 'absent' && ev.exact && ev.exact.status === 'error')) {
    err(`refusing to export: the run's credential scan is ${ev.status === 'incomplete' ? 'incomplete' : `'${String(ev.status).slice(0, 20)}'`}, not clean.`);
    return false;
  }
  err(`credential scan: nothing found (not proof: encoded or transformed values are not detected)${exact ? '' : '; this run\'s own credential was not checked (the run predates the scan)'}${scan.unscanned.binary_files ? `; ${scan.unscanned.binary_files} binary file(s) not scanned` : ''}`);
  return true;
}

/**
 * Repeat a failed own-credential check at export (10837 B3). It may clear the failure only against the SAME credential
 * the run had: the run recorded a salted fingerprint of it. No binding, or a different credential now → 'unbound'.
 * The run's copy is gone; for Mode S only the stored login is compared.
 */
async function recheckExact(raw, exact, { env = process.env, op, image, liveCredentials } = {}) {
  const CC = require('./credential-check');
  const b = exact && exact.binding;
  if (exact.mode === 'K') {
    if (!CC.validBinding(b, 'K')) return { mode: 'K', status: 'unbound' };
    const v = env[b.variable];
    if (!v) return { mode: 'K', status: 'unbound' };   // the run's variable is not set now: nothing to compare with
    if (CC.fingerprint(b.salt, v) !== b.fingerprints[0]) return { mode: 'K', status: 'unbound' };
    return { mode: 'K', status: raw.includes(Buffer.from(v)) ? 'found' : 'absent' };
  }
  if (!CC.validBinding(b, 'S')) return { mode: 'S', status: 'unbound' };
  // KAN-44 10846 (1): this container reads the stored login; refuse on live-restore enabled/unknown before creating it.
  const LR = require('./live-restore');
  const why = LR.blockedReason(await LR.liveRestore(op ? { op } : {}));
  if (why) return { mode: 'S', status: 'blocked', reason: why };
  try {
    const A = require('./auth');
    const img = image || await require('./workspace').ensureToolsImage();
    return { mode: 'S', status: await CC.exactModeS(raw, { image: img, authVolume: A.AUTH_VOLUME, expect: b, liveCredentials, ...(op ? { op } : {}) }) };
  } catch { return { mode: 'S', status: 'error' }; }
}

async function patch(args, { loadRun = require('../../run/store').loadRun, env = process.env, recheck = recheckExact, liveCredentials } = {}) {
  const runId = args[0];
  if (!runId) { err('usage: qb patch <run_id> [--attempt N] [--out FILE | --stdout]'); return 2; }
  const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
  const toStdout = args.includes('--stdout');
  const run = loadRun(runId);
  const m = run.manifest;
  const attempts = m.attempts.filter((a) => run.manifest.artifacts[`a${a.attempt}-patch-raw`]);
  const attempt = opt('--attempt') ? m.attempts.find((a) => a.attempt === Number(opt('--attempt'))) : attempts[attempts.length - 1];
  if (!attempt || !run.manifest.artifacts[`a${attempt.attempt}-patch-raw`]) { err(`run ${runId} has no exportable patch`); return 1; }
  const n = attempt.attempt;
  const raw = readBinArtifact(run, `a${n}-patch-raw`);
  const listing = parseListing(readBinArtifact(run, `a${n}-base-ls`) || Buffer.alloc(0));
  const execution = run.readArtifact(`a${n}-execution`) || {};
  const repo = m.repo.path;

  // 1. Refuse unsafe patches.
  const touched = [];
  const ns = execution.changes || [];
  for (const c of ns) touched.push(c.file);
  const bad = touched.filter((p) => path.isAbsolute(p) || p.split('/').some((c) => c === '..' || c.toLowerCase() === '.git'));
  const unresolved = execution.sandbox?.capture?.unresolved;
  if (bad.length || unresolved === 'unsafe_symlink' || unresolved === 'git_metadata_path') {
    err(`refusing to export: ${bad.length ? `unsafe paths ${JSON.stringify(bad)}` : `capture ${unresolved}`}`);
    return 1;
  }

  // 1b. KAN-44 10814: refuse a patch that appears to carry a credential. Fails closed; there is no override.
  if (!(await credentialGate(raw, execution, { env, recheck: (r, x, o = {}) => recheck(r, x, { liveCredentials, ...o }) }))) return 1;

  // 2. Drift: each touched path must still be exactly what the agent started from.
  const drift = [];
  const parentLinks = [];
  for (const rel of touched) {
    const base = listing.get(rel) || null;
    const now = current(repo, rel);
    if (base ? !(now && now.mode === base.mode && now.id === base.id) : now !== null) drift.push(rel);
    const parts = rel.split('/');
    for (let i = 1; i < parts.length; i++) {
      try { if (fs.lstatSync(path.join(repo, ...parts.slice(0, i))).isSymbolicLink()) { parentLinks.push(rel); break; } } catch { break; }
    }
  }

  // 3. Status label: never "verified" in Phase 1 (tests were agent-editable).
  const v = execution.sandbox?.verification;
  const verification = !v ? 'not run'
    : v.status === 'ran' ? (v.state === 'completed' ? 'tests passed in sandbox (Phase 1: tests were agent-editable; protected tests restored from base)' : `tests ${v.state} in sandbox`)
      : `not run: ${v.reason}`;
  const header = Buffer.from([
    `# qb patch — run ${runId}, attempt ${n}`,
    `# execution: ${attempt.execution_status || execution.status}; verdict: ${attempt.verdict || 'unknown'}; verification: ${verification}`,
    `# base tree: ${execution.base_tree}; candidate tree: ${execution.candidate_tree}`,
    drift.length ? `# DRIFT: ${drift.length} touched path(s) changed in the checkout since the run started` : '# drift: none',
    '', ''].join('\n'));

  // 4. Write: stdout (patch bytes only) or a new file outside the checkout.
  if (toStdout) {
    process.stdout.write(Buffer.concat([header, raw]));
  } else {
    const out = path.resolve(opt('--out') || path.join(defaultStateDir(), 'patches', `${runId}-a${n}.patch`));
    const parent = path.dirname(out);
    fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
    const realParent = fs.realpathSync(parent);
    const realRepo = fs.realpathSync(repo);
    if (realParent === realRepo || realParent.startsWith(realRepo + path.sep)) { err(`refusing to write inside the checkout: ${out}`); return 1; }
    const dfd = fs.openSync(realParent, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
    fs.closeSync(dfd);
    let fd;
    try {
      fd = fs.openSync(path.join(realParent, path.basename(out)), fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o600);
    } catch (e) {
      err(e.code === 'EEXIST' ? `refusing to overwrite ${out}` : e.code === 'ELOOP' ? `refusing to follow a symlink at ${out}` : e.message);
      return 1;
    }
    fs.writeSync(fd, Buffer.concat([header, raw])); fs.closeSync(fd);
    err(`patch written to ${out}`);
  }

  // 5. Diagnostics (stderr only).
  err(`status: ${header.toString().split('\n')[1].replace(/^# /, '')}`);
  if (drift.length) err(`drift: ${drift.length} path(s) changed since the run started:\n  ${drift.join('\n  ')}`);
  if (parentLinks.length) err(`warning: these paths go through a symlinked directory in your checkout:\n  ${parentLinks.join('\n  ')}`);
  err('Before applying, preserve your current state (commit, or `git stash push --include-untracked`).');
  err(`Then: git apply --check <file> && git apply <file>    (in ${repo})`);
  err('If an apply fails part-way, inspect with `git status` / `git diff` and restore from the state you preserved.');
  return 0;
}

module.exports = { main, auth, patch, recheckExact, gitBlobId, parseListing };
