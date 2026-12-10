#!/usr/bin/env node
/**
 * scripts/candidate-oom-probe.js — the host gate's OOM probe for .github/workflows/candidate-qualification.yml
 * (KAN-44 senior ruling, decision A). Called by scripts/candidate-host-facts.sh `facts ... --oom-probe`.
 *
 *   node candidate-oom-probe.js <outdir> <name>
 *
 * One throwaway container (label qb.qualification=oom-probe, --network none, 64 MiB, no swap) exhausts its memory.
 * It runs through the SAME producer product stages use (lib/sandbox/docker.js runStage, KAN-96): the trusted start
 * gate holds the workload until a host-side observer of exactly this container's memory cgroup has read its
 * baseline, so a later oom_kill increase is tied to this container and its lifetime. Docker's OOMKilled flag is
 * read as before; run 48238540281 showed it can be false (exit 137) when the kernel did kill the workload.
 *
 * Writes (collects only; scripts/candidate-evidence.js `host` decides, fail closed):
 *   oom-probe.json        Docker's .State of the probe container (OOMKilled, ExitCode, Status)
 *   oom-probe-stage.json  { name, container_id (from `docker inspect` of that name), the runStage classification and
 *                         its oom_evidence: observer, gate, container, cgroup_path, baseline, last, final, why }
 * The container is NOT removed here: candidate-host-facts.sh removes it by name and cleanup checks the name is gone.
 * Nothing here reads a credential or calls a model.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const IMAGE = 'busybox:1.36.1';
// The allocating shell is a CHILD, so the container (and its cgroup) is still alive when the kernel kills it and the
// observer can read the counter; the parent reports the child's status and exits shortly after.
const WORKLOAD = 'echo "memory.max=$(cat /sys/fs/cgroup/memory.max)"; echo "cgroup=$(cat /proc/self/cgroup)"; '
  + 'sh -c \'x=a; while :; do x="$x$x"; done\'; echo "child_exit=$?"; sleep 1';
const PROBE_ARGS = ['--label', 'qb.qualification=oom-probe', '--network', 'none', '--memory', '64m', '--memory-swap', '64m', IMAGE, 'sh', '-c', WORKLOAD];
const WAIT_MS = 150_000;

/**
 * Run the probe and write its evidence into `out`. `oomObserver` is a test seam only (fake cgroup roots); the
 * workflow passes nothing, as product callers do.
 */
async function runProbe(out, name, { oomObserver } = {}) {
  const D = require('../lib/sandbox/docker');
  const write = (f, v) => fs.writeFileSync(path.join(out, f), `${JSON.stringify(v, null, 2)}\n`);
  const r = await D.runStage(name, PROBE_ARGS, { waitTimeoutMs: WAIT_MS, ...(oomObserver ? { oomObserver } : {}) });
  const idr = await D.op(['inspect', '-f', '{{.Id}}', name]);
  const id = idr.ok ? idr.stdout.trim() : null;
  const state = await D.inspectState(name);
  if (state) write('oom-probe.json', state);
  const stage = {
    schema: 'qb-oom-probe/1', name, container_id: id && /^[0-9a-f]{64}$/.test(id) ? id : null,
    state: r.state, reason: r.reason, exit_code: r.exit_code, oom_killed: r.oom_killed, oom_signal: r.oom_signal,
    ...(r.oom_unavailable ? { oom_unavailable: r.oom_unavailable } : {}),
    oom_evidence: r.oom_evidence || null,
    stdout: String(r.stdout || '').slice(0, 2000), stderr: String(r.stderr || '').slice(0, 2000),
  };
  write('oom-probe-stage.json', stage);
  return stage;
}

if (require.main === module) {
  const [out, name] = process.argv.slice(2);
  if (!out || !name) { console.error('usage: candidate-oom-probe.js <outdir> <name>'); process.exit(2); }
  runProbe(out, name).then((s) => {
    console.log(`oom probe ${name}: state ${s.state}, OOMKilled=${s.oom_killed} exit=${s.exit_code}, signal ${s.oom_signal}`
      + `${s.oom_evidence ? `, observer ${s.oom_evidence.observer}, oom_kill ${s.oom_evidence.baseline}→${s.oom_evidence.last}` : ''}`);
  }, (e) => { console.error(`candidate-oom-probe: ${e.message}`); process.exit(1); });
}

module.exports = { runProbe, PROBE_ARGS, WORKLOAD, IMAGE };
