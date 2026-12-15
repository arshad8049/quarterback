/**
 * lib/sandbox/pipeline.js — one sandboxed agent run, end to end (agent-sandbox.md).
 *
 *   docker available? → reap leftovers → release the local model → admission → supervisor (readiness)
 *   → workspace + keeper → ① seed → ② deps → credentials (§5) → ③ agent
 *   → ④ capture → ⑤ verification → proposal (the supervisor commits and removes)
 *
 * Nothing from the repository runs on the host. The CLI enforces each stage's
 * deadline itself, so a timed-out agent's partial edits are still captured
 * (QB-22); the supervisor holds a backstop deadline (stage + grace + capture
 * allowance) and the CLI lease, and acts only if the CLI hangs or dies.
 *
 * Returns an object shaped like agent/schema.js ExecutionResult fields, plus
 * `sandbox` evidence (stage states, capture verdict, deps, verification).
 */

const crypto = require('crypto');
const os = require('os');
const path = require('path');
const D = require('./docker');
const { Supervision } = require('./lease');
const { reap } = require('./reaper');
const { admit, memoryCheck, stageMemoryLimit, unresolvedWorkloads } = require('./admission');
const { createWorkspace, hardened } = require('./workspace');
const { prepareDeps, runVerification, runBaseTests, runChecks, depsMount } = require('./stages');
const { testPlan } = require('../../context/test-plan');
const { checkSetHash } = require('../../verify/checks/registry');
const { relativeImports, importCandidates } = require('../../verify/evidence');
const { credentialsForRun, AUTH_VOLUME } = require('./auth');
const { checkCaptured } = require('./credential-check');
const { liveRestore, blockedReason } = require('./live-restore');
const { startEgress } = require('./egress');
const { releaseLocalModel } = require('../model-release');
const { runAgent, AGENT_IMAGE } = require('./agent');
const { agentDiagnostics } = require('./agent-diagnostics');
const { CONFIG } = require('./protocol');
const { sanitizeDetail, formatInfra, thrownReason } = require('./failure-reason');

const DEFAULT_DEADLINES = Object.freeze({
  seed: 10 * 60_000, deps: 20 * 60_000, agent: 30 * 60_000, capture: 10 * 60_000, verify: 30 * 60_000,
  // Every stage name passed to stage() needs an entry: a missing one reached the supervisor
  // as deadline_ms null, i.e. already due, so the stage was killed after the grace period.
  'verify-base': 30 * 60_000, checks: 30 * 60_000, snapshot: 5 * 60_000,
});
const BACKSTOP_SLACK_MS = 5 * 60_000;

function defaultStateDir() {
  return process.env.QB_SANDBOX_STATE_DIR || path.join(os.homedir(), '.qb', 'sandbox');
}

/**
 * KAN-96: a stage's OOM evidence as kept in the run record (sandbox evidence). `oom_signal` is
 * inspect+cgroup | cgroup | inspect | none | unavailable; unavailable is never "no OOM" (docker.js runStage).
 */
function stageOom(st) {
  if (!st || !st.oom_signal) return { oom_signal: 'unavailable', oom_unavailable: 'no stage evidence', oom_evidence: null };
  return { oom_signal: st.oom_signal, ...(st.oom_unavailable ? { oom_unavailable: st.oom_unavailable } : {}), oom_evidence: st.oom_evidence || null };
}

const STATUS_FROM_STAGE = { completed: 'completed', execution_error: 'execution_error', timeout: 'timeout',
  oom: 'oom', cancelled: 'cancelled', infra_error: 'infra_error' };

/**
 * @param {object} o
 * @param {string} o.repoPath    the user's checkout (read, never written)
 * @param {string} o.briefing    prompt for the agent (stdin)
 * @param {object} [o.deadlines] per-stage ms
 * @param {string} [o.stateDir]
 * @param {Function} [o.agentStage] tests only: (ws, egress) => stage result, replacing the Claude stage
 * @param {boolean} [o.noAgent] QB-27 grading: no agent stage at all — no credentials, no egress;
 *   the seeded tree (patch + hidden suite, prepared by bench/grader.js) is verified as-is
 * @param {boolean} [o.baseTests=true] QB-27 grading: false skips the QB-10 base-tree rerun
 * @param {string} [o.applyPatch] QB-27 grading: instead of an agent, a trusted stage applies this
 *   untrusted patch to the work tree INSIDE the sandbox (network none, no credentials); a patch
 *   that does not apply ends the stage with exit code 42. The host never writes the patch.
 * @param {string[]} [o.testCommand] QB-27 grading: the verification argv (the grader's own test
 *   plan), instead of reading one from the checkout
 * @param {boolean} [o.verify=true]
 * @param {AbortSignal} [o.signal] QB-21: cancels the run — its containers are removed and
 *   the result is `cancelled` with the reason (e.g. the total-run deadline and its stage)
 */
async function runSandboxed(o) {
  const t0 = Date.now();
  const deadlines = { ...DEFAULT_DEADLINES, ...(o.deadlines || {}) };
  const stateDir = o.stateDir || defaultStateDir();
  const runsRoot = path.join(stateDir, 'runs');
  const sandbox = { stages: {} };
  let cancelledReason = null;   // QB-21: set when o.signal aborts; overrides the outcome
  const done = (status, reason, extra = {}) => ({
    status, reason, diff: null, changes: [], unsupported_changes: [], base_tree: null, candidate_tree: null,
    exit_code: null, signal: null, stderr_tail: null, stdout_tail: null, failure_class: null, error: reason, duration_ms: Date.now() - t0, sandbox, ...extra,
    ...(cancelledReason ? { status: 'cancelled', reason: cancelledReason, error: cancelledReason } : {}),
  });

  const docker = await D.available();
  if (!docker) return done('blocked', 'sandbox_unavailable: Docker is not running or not installed (start Docker; `qb doctor` for details)');
  sandbox.docker = docker;
  // KAN-44 10837 A: every caller comes through here. Enabled or unreadable: BLOCKED before anything is created
  // (no reaping, no model release, no volume, credential or container). Read only; checked once, at the start.
  sandbox.live_restore = await liveRestore();
  const lrBlocked = blockedReason(sandbox.live_restore);
  if (lrBlocked) return done('blocked', lrBlocked);
  sandbox.reaped = await reap(runsRoot);

  const runId = `qb-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  sandbox.run_id = runId;
  // QB-31: the local model (kept resident by Ollama after L1/L2) can hold ~5.6 GiB, which a
  // 16 GB host needs for the sandbox. Nothing calls it while the sandbox runs; unload it first.
  sandbox.model_release = await releaseLocalModel();
  const adm = admit(stateDir, { runId, checkMemory: false });   // the lock; memory is checked after open earlier runs
  if (!adm.ok) return done('blocked', adm.reason, { sandbox: { ...sandbox, admission: adm } });
  // KAN-44 10846: do not admit new work past an earlier run whose workload may still be running (Docker returned but
  // its supervisor has not finished, or Docker cannot say). Under the admission lock; read only. Retrying later works.
  const open = await unresolvedWorkloads(runsRoot, { exclude: runId });
  if (open.running.length || open.unknown.length) {
    adm.release();
    sandbox.unresolved_workloads = open;
    return open.running.length
      ? done('blocked', `unresolved_workload: an earlier sandbox run (${open.running.join(', ')}) still has a running container; its supervisor stops it once Docker answers. Try again shortly.`)
      : done('blocked', `unresolved_workload_unknown: Docker could not say whether an earlier sandbox run (${open.unknown.join(', ')}) is still running. Try again when Docker answers.`);
  }
  const mem = memoryCheck({}, adm.release);
  if (!mem.ok) return done('blocked', mem.reason, { sandbox: { ...sandbox, admission: mem } });
  Object.assign(adm, mem, { release: adm.release });
  sandbox.admission = { memory_checked: adm.memory_checked, peak: adm.peak, mem_available: adm.mem_available };

  let sup = null;
  let lost = false;
  try {
    try {
      sup = await Supervision.start(path.join(runsRoot, runId), runId);
    } catch (e) {
      return done('infra_error', `supervisor: ${thrownReason(e)}`);
    }
    sup.onSupervisorLost = async () => { lost = true; await D.removeRun(runId); };
    // QB-21: cancellation (e.g. the total-run deadline) removes the run's containers now;
    // the running stage fails, no new stage starts, and the result is `cancelled`.
    const onCancel = async () => {
      cancelledReason = `cancelled: ${(o.signal.reason && o.signal.reason.message) || 'run cancelled'}`;
      await D.removeRun(runId);
    };
    if (o.signal) { if (o.signal.aborted) await onCancel(); else o.signal.addEventListener('abort', onCancel, { once: true }); }
    const stage = async (name, fn) => {
      if (lost) throw Object.assign(new Error('supervisor lost'), { code: 'SUPERVISOR_LOST' });
      if (cancelledReason) throw Object.assign(new Error(cancelledReason), { code: 'CANCELLED' });
      await sup.beginStage(name, deadlines[name] + CONFIG.killGraceMs + BACKSTOP_SLACK_MS);
      try { return await fn(); } finally { sup.endStage(name); }
    };
    const finish = async (status, reason, extra) => {
      if (cancelledReason) { status = 'cancelled'; reason = cancelledReason; }
      const proposed = ['completed', 'no_change'].includes(status) ? 'completed' : status;
      const t = sup ? await sup.propose(proposed, reason) : null;
      sandbox.terminal = t;
      const enforcement = sup ? sup.enforcement() : null;
      if (!t && enforcement) sandbox.enforcement = enforcement;
      const settled = settleProposal(proposed, t, enforcement);
      return settled ? done(settled.state, settled.reason, extra) : done(status, reason, extra);
    };

    const ws = await createWorkspace(runId);
    sandbox.images = { tools: ws.image };

    // ① seed
    const seeded = await stage('seed', () => ws.seed(o.repoPath, { memoryBytes: stageMemoryLimit('seed') }));
    sandbox.stages.seed = { state: seeded.stage.state, reason: seeded.stage.reason, ...(seeded.stage.infra ? { infra: seeded.stage.infra } : {}),
      ...stageOom(seeded.stage) };
    if (seeded.stage.state !== 'completed' || !seeded.report) return finish('setup_failed', seedFailureReason(seeded));
    if (seeded.report.changed_during_read.length) return finish('setup_failed', 'checkout_changed_during_read');
    sandbox.seed = { base_tree: seeded.baseTree, user_head: seeded.userHead, rejected: seeded.report.rejected };

    // ② dependencies
    const deps = await stage('deps', () => prepareDeps(ws, { memoryBytes: stageMemoryLimit('deps') }));
    sandbox.deps = { status: deps.status, reason: deps.reason, detail: deps.detail, manifest_fp: deps.manifest_fp,
      ...(deps.stages && deps.stages.install ? { install: { state: deps.stages.install.state, ...stageOom(deps.stages.install) } } : {}) };
    if (deps.status === 'blocked') return finish('blocked', `${deps.reason}${deps.detail ? `: ${deps.detail}` : ''}`);
    if (deps.status === 'setup_failed') return finish('setup_failed', deps.reason);

    // credentials (§5) — not needed when a test replaces the agent stage
    let cred = null;
    if (!o.agentStage && !o.noAgent && !(typeof o.applyPatch === 'string' && o.applyPatch.length)) {
      try { cred = await credentialsForRun(ws, stateDir, { stageDeadlineMs: deadlines.agent, liveCredentials: o.liveCredentials }); }
      catch (e) { return finish(e.code === 'INFRA' ? 'infra_error' : 'blocked', `${(e.code || 'auth').toLowerCase()}: ${e.message}`); }
      sandbox.credential_mode = cred.mode;
    }

    // ③ agent
    if (!(await ws.keeperAlive())) return finish('infra_error', 'keeper not running (Docker restarted?)');
    let agent;
    if (typeof o.applyPatch === 'string' && o.applyPatch.length) {
      agent = await stage('agent', () => D.runStage(`${runId}-agent`, [
        ...hardened(runId, 'workload'), '--network', 'none', ...ws.mount('work'),
        '-e', 'HOME=/tmp/home', '--tmpfs', '/tmp/home:rw,size=16m,uid=10001,gid=10001',
        '-w', '/work', '--entrypoint', 'sh', AGENT_IMAGE, '-c',
        'git apply --whitespace=nowarn - || exit 42',
      ], { input: Buffer.from(o.applyPatch), waitTimeoutMs: deadlines.agent }));
    } else if (o.noAgent) {
      agent = { state: 'completed', reason: 'no agent stage (grading)', exit_code: null, oom_killed: false };
    } else {
      const egress = await startEgress(runId, 'INFERENCE');
      try {
        agent = await stage('agent', () => (o.agentStage
          ? o.agentStage(ws, egress, { waitTimeoutMs: deadlines.agent })
          : runAgent(ws, egress, {
            briefing: o.briefing, credentialArgs: cred.credentialArgs, model: o.agentModel,
            depsMount: deps.status === 'ready' ? depsMount(ws, '/work') : [],
            memoryBytes: stageMemoryLimit('agent'), waitTimeoutMs: deadlines.agent,
          })));
      } finally {
        await egress.stop();
      }
    }
    // QB-28 re-review: the trusted agent-STAGE wall-clock (the container's run, not seed/deps/
    // capture/verification) — what an equal agent-time experiment debits.
    sandbox.stages.agent = { state: agent.state, reason: agent.reason, exit_code: agent.exit_code, oom_killed: agent.oom_killed,
      duration_ms: Number.isFinite(agent.duration_ms) ? agent.duration_ms : (o.noAgent ? 0 : null),
      ...(o.noAgent ? null : stageOom(agent)) };

    // ④ capture — on every agent outcome, so partial edits stay inspectable (QB-22)
    if (!(await ws.keeperAlive())) return finish('infra_error', 'keeper not running (Docker restarted?)');
    const cap = await stage('capture', () => ws.capture({ memoryBytes: stageMemoryLimit('capture') }));
    sandbox.capture = { verdict: cap.verdict, scan: cap.scan && { files: cap.scan.files, bytes: cap.scan.bytes }, ...stageOom(cap.stage) };
    const evidence = captureEvidence(cap, agent);
    // KAN-44 10814: before anything reads the patch. Evidence only; the bytes are never changed. A scan that cannot
    // finish is `incomplete`, which holds the patch like a finding (10837 B2); the scan container is removed on
    // cancellation too (signal), and by removeRun in any case.
    if (evidence.patch_raw) sandbox.credential_scan = await stage('capture', () => checkCaptured(evidence.patch_raw, { cred, ws, authVolume: AUTH_VOLUME, signal: o.signal, liveCredentials: o.liveCredentials }));

    let status = STATUS_FROM_STAGE[agent.state] || 'infra_error';
    if (status === 'completed' && cap.verdict.state === 'no_change') status = 'no_change';
    if (cap.verdict.state === 'error') return finish('infra_error', `capture: ${cap.verdict.reason}`, evidence);
    if (cap.verdict.state === 'unresolved') {
      evidence.unsupported_changes = unsupportedFrom(cap);
      sandbox.capture.unresolved = cap.verdict.reason;
    }
    // A path with a .git component (e.g. sub/.git/config) cannot be delivered safely.
    const gitPaths = evidence.changes.filter((c) => c.file.split('/').some((p) => p.toLowerCase() === '.git')).map((c) => c.file);
    if (gitPaths.length) {
      evidence.unsupported_changes.push(...gitPaths);
      sandbox.capture.unresolved = sandbox.capture.unresolved || 'git_metadata_path';
    }

    // ⑤ verification — for a cleanly completed agent with a faithful capture, and
    // for one that changed nothing (QB-22: a no-change success must be verified)
    if (o.verify !== false && ((status === 'completed' && cap.verdict.state === 'captured')
      || (status === 'no_change' && cap.verdict.state === 'no_change'))) {
      // QB-20: the test plan comes from the user's checkout (the agent cannot change it).
      // Only a validated runner (node:test) is run; any other is refused, never PASS.
      const plan = Array.isArray(o.testCommand) && o.testCommand.length
        ? { status: 'run', runner: 'node-test', command: o.testCommand, source: 'grader' }
        : testPlan(o.repoPath);
      const ver = plan.status !== 'run'
        ? { status: 'not_run', reason: plan.reason }
        : await stage('verify', () => runVerification(ws, deps, {
          memoryBytes: stageMemoryLimit('verify'), waitTimeoutMs: deadlines.verify, command: plan.command }));
      sandbox.verification = {
        test_plan: plan,
        detail: plan.status !== 'run' ? plan.detail : undefined,
        status: ver.status, reason: ver.reason, prep: ver.prep,
        state: ver.stage && ver.stage.state, exit_code: ver.stage && ver.stage.exit_code,
        oom_killed: ver.stage && ver.stage.oom_killed,
        ...(ver.stage ? stageOom(ver.stage) : {}),
        duration_ms: ver.stage ? ver.stage.duration_ms : null,
        report: ver.report ?? null, report_error: ver.report_error ?? null,   // QB-06 machine-readable report
        output: ver.stage ? `${ver.stage.stdout}${ver.stage.stderr}`.slice(-8000) : null,
        tree: (ver.prep && ver.prep.tree) || null,                             // QB-22: the tree the tests ran on
      };
      // QB-10: the candidate's tests failed — run the same suite on the base tree, so
      // pre-existing failures are told apart from regressions (verify/tests.js).
      if (o.baseTests !== false && ver.status === 'ran' && ver.stage && ver.stage.state === 'execution_error') {
        const base = await stage('verify-base', () => runBaseTests(ws, deps, { memoryBytes: stageMemoryLimit('verify'), waitTimeoutMs: deadlines.verify, command: plan.command }));
        sandbox.verification.base = base;
      }
      // QB-16: the contract's executable checks, on the same verification checkout.
      if (Array.isArray(o.checks) && o.checks.length) {
        const chk = await stage('checks', () => runChecks(ws, deps, o.checks, {
          memoryBytes: stageMemoryLimit('verify'), waitTimeoutMs: deadlines.verify }));
        // tree: the fresh, verified candidate checkout the checks actually ran on (⑥a);
        // check_set_hash: the exact check definitions sent (bound again by the runner).
        sandbox.checks = { requested: o.checks, check_set_hash: checkSetHash(o.checks), results_text: chk.results_text,
          error: chk.error, state: chk.stage && chk.stage.state, tree: chk.tree || null, ...(chk.stage ? stageOom(chk.stage) : {}) };
      }
      // QB-22: an already-satisfied claim is judged on the same tree the tests ran
      // on, exported by trusted code from the trusted repository.
      if (status === 'no_change' && Array.isArray(o.snapshotPaths) && o.snapshotPaths.length) {
        const snap = await stage('snapshot', () => ws.snapshot(o.snapshotPaths.slice(0, 8)));
        sandbox.snapshot = snap.error ? { error: snap.error } : { tree: snap.tree, files: snap.files, skipped: snap.skipped };
      }
      // QB-11: judge evidence for a change — the changed files and the files they
      // import, from the same tested tree, so unchanged helpers the change calls can
      // be shown with provenance (verify/evidence.js).
      if (status === 'completed') sandbox.snapshot = await stage('snapshot', () => evidenceSnapshot(ws, evidence.changes));
    }
    return finish(status, agent.reason, evidence);
  } catch (e) {
    return done('infra_error', thrownReason(e));
  } finally {
    if (sup) sup.close();
    await D.removeRun(runId);               // backstop; normally the supervisor already removed everything
    adm.release();
  }
}


/**
 * The run's outcome after the CLI's proposal, given what the supervisor committed (`t`) and its
 * enforcement record. Null: the proposal stands. With no terminal state committed, the run is
 * infra_error whatever was proposed: the supervisor is still enforcing, or it recorded that Docker
 * cannot confirm nothing is running (G5c "unresolved"). Never read as success or as cleaned up.
 * If the supervisor's backstop fired, its state wins (§8.4 precedence).
 */
function settleProposal(proposed, t, enforcement) {
  if (!t) {
    const why = enforcement && enforcement.unresolved ? enforcement.reason : 'no terminal state committed';
    return { state: 'infra_error', reason: `sandbox_enforcement_unconfirmed: ${why} (proposed ${proposed})` };
  }
  if (t.actor === 'supervisor' && t.state !== proposed) return { state: t.state, reason: `supervisor: ${t.reason}` };
  return null;
}

/**
 * QB-11: two trusted exports from the candidate tree — the changed files (not
 * deleted), then the relative modules they import. Both must come from one tree.
 */
async function evidenceSnapshot(ws, changes) {
  const changed = changes.filter((c) => c.status !== 'D' && !c.binary).map((c) => c.file);
  if (!changed.length) return { tree: null, files: [], skipped: [] };
  const first = await ws.snapshot(changed.slice(0, 8), { tag: 'snapshot' });
  if (first.error) return { error: first.error };
  const skipped = [...first.skipped, ...changed.slice(8).map((p) => ({ path: p, reason: 'not_requested' }))];
  const have = new Set(first.files.map((f) => f.path));
  const wanted = [];
  for (const f of first.files.filter((x) => /\.(c|m)?jsx?$/.test(x.path))) {
    for (const { spec } of relativeImports(f.text).values()) for (const p of importCandidates(f.path, spec)) if (!have.has(p) && !wanted.includes(p)) wanted.push(p);
  }
  if (!wanted.length) return { tree: first.tree, files: first.files, skipped };
  const second = await ws.snapshot(wanted.slice(0, 8), { tag: 'snapshot-imports' });
  if (second.error) return { error: second.error };
  if (second.tree !== first.tree) return { error: 'snapshot_tree_mismatch' };
  return { tree: first.tree, files: [...first.files, ...second.files],
    skipped: [...skipped, ...second.skipped, ...wanted.slice(8).map((p) => ({ path: p, reason: 'not_requested' }))] };
}

/** Map capture output to ExecutionResult fields. */
function captureEvidence(cap, agent) {
  const changes = [];
  const ns = cap.nameStatus || [];
  for (let i = 0; i + 1 < ns.length; i += 2) {
    const file = ns[i + 1];
    const n = (cap.numstat || {})[file] || { additions: 0, deletions: 0, binary: false };
    changes.push({ file, status: ns[i][0], additions: n.additions, deletions: n.deletions, binary: n.binary });
  }
  const diff = cap.patch && cap.patch.length ? cap.patch.toString('utf8') : null;
  return {
    diff, changes, unsupported_changes: [],
    // Exact bytes for `qb patch` (the text `diff` is for display and judging).
    patch_raw: cap.patch && cap.patch.length ? cap.patch : null,
    base_listing: cap.baseListing || null,
    base_tree: cap.baseTree || null, candidate_tree: cap.candidateTree || null,
    exit_code: agent.exit_code, signal: null,
    // KAN-44 11065 3(ii): bounded tails, redacted before they reach the run record; auth class on explicit evidence only
    ...agentDiagnostics(agent),
  };
}

function unsupportedFrom(cap) {
  const d = cap.verdict.detail;
  if (Array.isArray(d)) return d.map((x) => x.path || String(x));
  return [`capture: ${cap.verdict.reason}${d ? ` (${d})` : ''}`];
}

/**
 * KAN-107 10920: the run reason for a seed that did not complete. An infra_error says why — the failure category,
 * the Docker CLI's exit code / signal, which seed sub-stage — sanitized and never empty (CI run 46203986107 recorded
 * "seed infra_error: " because only the container's empty stderr was kept). Other states keep the old shape (the
 * files error or the stderr tail), sanitized, falling back to the stage's own reason instead of nothing.
 */
function seedFailureReason(seeded) {
  const st = (seeded && seeded.stage) || {};
  const state = st.state || 'unknown';
  if (state === 'infra_error') {
    const ev = st.infra || { category: 'unknown', detail: st.reason, stage: st.name };
    const lead = sanitizeDetail(seeded.error);
    return `seed infra_error: ${lead ? `${lead}; ` : ''}${formatInfra({ ...ev, detail: ev.detail || st.reason })}`;
  }
  const text = sanitizeDetail(seeded && seeded.error) || sanitizeDetail(String(st.stderr || '').slice(-300))
    || sanitizeDetail(st.reason) || `category=unknown exit=${Number.isInteger(st.exit_code) ? st.exit_code : 'unknown'}`;
  return `seed ${state}: ${text}`;
}

module.exports = { runSandboxed, defaultStateDir, DEFAULT_DEADLINES, stageOom, settleProposal, seedFailureReason, thrownReason, captureEvidence };
