#!/usr/bin/env node
/**
 * scripts/candidate-evidence.js — evidence helper of .github/workflows/candidate-qualification.yml (KAN-44 10955, C2-C4).
 *
 * Runs from the WORKFLOW's checkout (qual/), never from the candidate, so the candidate cannot change how it is judged.
 * No dependencies (the workflow runs it before or without `npm ci`); subprocesses by argv only (no shell).
 * It never calls a model, never reads a credential, never changes Docker state.
 *
 *   check-sha <sha>                                exit 1 unless a full lowercase 40-hex commit id
 *   checkout <root> <sha> <out.json> [--files <files.json>] [--list <source-sha256.txt>]
 *                                                  HEAD == sha, `git status --porcelain` empty, per-file sha256 content
 *                                                  digest of every tracked file, git archive sha256, lockfile sha256;
 *                                                  exit 1 on a mismatch or a dirty tree (after writing out.json)
 *   host <rawdir> <out.json> [--require]           C2 decision from scripts/candidate-host-facts.sh output (fail closed)
 *   cleanup <rawdir> <out.json>                    leftover QB containers / volumes / networks (labels qb.run, qb.role)
 *   tap <file.tap> <out.json>                      complete totals + named skips / TODOs / failures; Markdown to stdout
 *   offline <root> <manifest> <log> <out.json>     the offline snapshot's CONTENT hash over its archived paths + probe
 *   audit <dir> <out.json>                         npm audit --json files → counts by severity (recorded, not judged)
 *   steps <out.json> name=<exit code|outcome>...   pass only if every step is 0 / success
 *   record <out.json> key=value...                 a small JSON record (e.g. the doc-check status)
 *   redact <dir>                                   in place: home paths, emails, token shapes (text files only)
 *   report <evdir> <out.json> <out.md>             one verdict over every job's evidence; exit 1 unless pass
 */

'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const PHYSICAL_RAM_MIN = 16e9;              // "≥16 GB physical RAM" (decimal GB, as written in KAN-44 10955)
const TESTED_NODE_MAJORS = [20, 22, 24];     // ci.yml unit matrix
const MODEL_CREDENTIALS = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'OPENAI_API_KEY'];

// ── pure parts ─────────────────────────────────────────────────────────────────

function checkSha(v) {
  if (typeof v !== 'string') return { ok: false, reason: 'candidate_sha is missing' };
  if (!/^[0-9a-f]{40}$/.test(v)) return { ok: false, reason: `candidate_sha must be a full lowercase 40-hex commit id, got ${JSON.stringify(v.slice(0, 80))}` };
  return { ok: true };
}

/** node:test TAP → totals and named skips / TODOs / failures. Missing totals = incomplete (never a pass). */
function parseTap(text) {
  const out = { complete: false, tests: null, suites: null, pass: null, fail: null, cancelled: null, skipped: null, todo: null,
    duration_ms: null, skipped_tests: [], todo_tests: [], failed_tests: [] };
  if (!text) return out;
  for (const k of ['tests', 'suites', 'pass', 'fail', 'cancelled', 'skipped', 'todo', 'duration_ms']) {
    const m = new RegExp(`^# ${k} ([\\d.]+)$`, 'm').exec(text);
    out[k] = m ? Number(m[1]) : null;
  }
  out.complete = ['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo'].every((k) => Number.isFinite(out[k]));
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*(not )?ok \d+ - (.*)$/.exec(lines[i]);
    if (!m) continue;
    const dir = /^(.*?) # (SKIP|TODO)(?: (.*))?$/.exec(m[2]);
    if (dir) { (dir[2] === 'SKIP' ? out.skipped_tests : out.todo_tests).push({ name: dir[1], reason: dir[3] || null }); continue; }
    if (!m[1]) continue;
    const block = [];
    for (let j = i + 1; j < lines.length && !/^\s*\.\.\.\s*$/.test(lines[j]); j++) block.push(lines[j]);
    const y = block.join('\n');
    if (/failureType: '?subtestsFailed/.test(y)) continue;             // a parent that failed only through a child
    const loc = /location: '(.+?)(?::\d+:\d+)?'/.exec(y);
    let file = loc ? loc[1] : null;
    const rel = file && /(?:^|\/)(test\/(?:unit|integration|daemon)\/[^/]+)$/.exec(file);
    if (rel) file = rel[1];
    let err = /^\s+error: (.*)$/m.exec(y);
    let error = err ? err[1].trim() : null;
    if (error === '|-' || error === '|' || error === '>-') { const n = /^\s+error: [|>]-?\n\s+(.*)$/m.exec(y); error = n ? n[1].trim() : null; }
    if (error) error = error.replace(/^'(.*)'$/, '$1').slice(0, 300);
    out.failed_tests.push({ name: m[2], file, error });
  }
  return out;
}

function parseMeminfo(text) {
  const kb = (k) => { const m = new RegExp(`^${k}:\\s+(\\d+)\\s+kB`, 'm').exec(text || ''); return m ? Number(m[1]) * 1024 : null; };
  return { mem_total_bytes: kb('MemTotal'), mem_available_bytes: kb('MemAvailable') };
}

function parseLsmem(text) {
  const m = /Total online memory:\s+([\d.]+)\s*([BKMGTP])?/.exec(text || '');
  if (!m) return null;
  const p = { B: 0, K: 1, M: 2, G: 3, T: 4, P: 5 }[m[2] || 'B'];
  return Math.round(Number(m[1]) * 1024 ** p);
}

function parseOsRelease(text) {
  const kv = {};
  for (const l of String(text || '').split('\n')) { const m = /^([A-Z_]+)=(.*)$/.exec(l); if (m) kv[m[1]] = m[2].replace(/^"(.*)"$/, '$1'); }
  return { id: kv.ID || null, version_id: kv.VERSION_ID || null, pretty_name: kv.PRETTY_NAME || null };
}

/** C2: every check must hold; a missing fact fails its check. */
function hostDecision(f) {
  f = f || {};
  const major = /^v(\d+)\./.exec(f.node_version || '');
  const a = f.admission;
  const checks = [
    ['arch', f.arch === 'x86_64', f.arch, 'x86_64'],
    ['os', f.os_id === 'ubuntu' && f.os_version === '24.04', `${f.os_id} ${f.os_version}`, 'ubuntu 24.04'],
    ['docker_engine', !!f.docker_server_version && !!f.docker_operating_system && !/docker desktop/i.test(f.docker_operating_system),
      `${f.docker_server_version} on ${f.docker_operating_system}`, 'Docker Engine (not Docker Desktop)'],
    ['cgroup_v2', f.cgroup_fs === 'cgroup2fs' && String(f.docker_cgroup_version) === '2', `${f.cgroup_fs}; docker cgroup ${f.docker_cgroup_version}`, 'cgroup2fs; docker cgroup 2'],
    ['oom_evidence', !!f.oom_probe && f.oom_probe.oom_killed === true, f.oom_probe ? `OOMKilled=${f.oom_probe.oom_killed} exit=${f.oom_probe.exit_code}` : 'no probe', 'a memory-limited container is OOM-killed and Docker reports it'],
    ['live_restore_off', f.live_restore === 'false' && f.qb_live_restore === 'disabled', `docker ${JSON.stringify(f.live_restore)}; qb ${f.qb_live_restore}`, 'docker false; qb disabled'],
    ['node', !!major && TESTED_NODE_MAJORS.includes(Number(major[1])), f.node_version, `Node ${TESTED_NODE_MAJORS.join('/')}`],
    ['git', !!f.git_version && /^git version /.test(f.git_version), f.git_version, 'git'],
    ['physical_ram', Number.isFinite(f.physical_ram_bytes) && f.physical_ram_bytes >= PHYSICAL_RAM_MIN, f.physical_ram_bytes, `>= ${PHYSICAL_RAM_MIN} bytes`],
    ['admission', !!a && a.ok === true && a.memory_checked === true && Number.isFinite(f.mem_available_bytes),
      a ? `ok=${a.ok} memory_checked=${a.memory_checked} needed=${a.needed || (a.peak != null ? `${a.peak}+reserve` : '?')} available=${a.mem_available}` : 'not measured',
      'QB admission memoryCheck ok with a MemAvailable reading'],
    ['no_model_credentials', Array.isArray(f.model_credentials_present) && f.model_credentials_present.length === 0,
      f.model_credentials_present, 'none of ' + MODEL_CREDENTIALS.join(', ')],
  ].map(([id, ok, value, expected]) => ({ id, ok: !!ok, value: value === undefined ? null : value, expected }));
  return { ok: checks.every((c) => c.ok), checks };
}

function securityUnchanged(before, after) {
  if (!before || !after) return { ok: false, changed: ['<missing before/after reading>'] };
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  const changed = keys.filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
  return { ok: changed.length === 0, changed };
}

const quotePath = (p) => (/[\u0000-\u001f\u007f]/.test(p) ? JSON.stringify(p) : p);

/** A content digest: sha256 over "sha256  path" lines in byte order of path. */
function snapshotDigest(entries) {
  const sorted = [...entries].sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0));
  const list = sorted.map((e) => `${e.sha256}  ${quotePath(e.path)}\n`).join('');
  return { files: sorted.length, list, sha256: sha256(list) };
}

function parseOfflineManifest(text) {
  const out = { head: null, included: [], excluded: [] };
  const unq = (s) => (s.startsWith('"') ? JSON.parse(s) : s);
  for (const l of String(text || '').split('\n')) {
    let m;
    if ((m = /^# head (\S+)/.exec(l))) out.head = m[1];
    else if (l.startsWith('+ ')) out.included.push(unq(l.slice(2)));
    else if ((m = /^- ("(?:[^"\\]|\\.)*"|[^\t]*)\t(.*)$/.exec(l))) out.excluded.push({ path: unq(m[1]), rule: m[2] });
  }
  return out;
}

function parseOfflineProbe(log) {
  const lines = String(log || '').split('\n');
  const est = lines.map((l) => /sandbox established \(([\w-]+)\): (.*)$/.exec(l)).filter(Boolean).pop();
  if (!est) {
    const why = lines.filter((l) => /probe rejected|refusing to run unsandboxed|probe exited/.test(l));
    return { established: false, mode: null, probe: null, refusal: why.join('\n') || 'no "sandbox established" line' };
  }
  const probe = {};
  for (const tok of est[2].trim().split(/\s+/)) { const i = tok.indexOf('='); if (i > 0) probe[tok.slice(0, i)] = tok.slice(i + 1); }
  return { established: true, mode: est[1], probe };
}

function redact(text) {
  return String(text)
    .replace(/\/home\/[^/\s'"`:]+/g, '~')
    .replace(/\/Users\/[^/\s'"`:]+/g, '~')
    .replace(/sk-ant-[A-Za-z0-9_-]+/g, '[REDACTED-KEY]')
    .replace(/\bgh[pousr]_[A-Za-z0-9]{20,}/g, '[REDACTED-TOKEN]')
    .replace(/\bgithub_pat_[A-Za-z0-9_]{20,}/g, '[REDACTED-TOKEN]')
    .replace(/\b(ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|CLAUDE_CODE_OAUTH_TOKEN|OPENAI_API_KEY|GITHUB_TOKEN|NPM_TOKEN)=\S+/g, '$1=[REDACTED]')
    .replace(/\b(bearer|token|secret|password)(["']?\s*[:=]?\s*["']?)([A-Za-z0-9._~+/-]{12,})/gi, (all, k, sep, v) => (/^[0-9a-f]{40}$/.test(v) ? all : `${k}${sep}[REDACTED]`))
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]');
}

function auditSummary(text) {
  let j;
  try { j = JSON.parse(text); } catch (e) { return { error: `not JSON: ${String(e.message).slice(0, 120)}` }; }
  if (j && j.error) return { error: String(j.error.summary || j.error.code || 'npm audit error').slice(0, 300) };
  const v = (j && j.metadata && j.metadata.vulnerabilities) || null;
  if (!v) return { error: 'no metadata.vulnerabilities in the audit output' };
  const counts = {};
  for (const k of ['info', 'low', 'moderate', 'high', 'critical', 'total']) counts[k] = Number(v[k] || 0);
  return { counts, packages: Object.keys(j.vulnerabilities || {}).sort() };
}

function jsonLines(text) {
  return String(text || '').split('\n').filter((l) => l.trim()).map((l) => { try { return JSON.parse(l); } catch { return { unparsed: l }; } });
}
const labelsOf = (o) => Object.fromEntries(String(o.Labels || '').split(',').filter(Boolean).map((kv) => { const i = kv.indexOf('='); return i < 0 ? [kv, ''] : [kv.slice(0, i), kv.slice(i + 1)]; }));
const isQb = (o) => { const l = labelsOf(o); return !('qb.qualification' in l) && ('qb.run' in l || 'qb.role' in l); };

function cleanupState(psText, volText, netText) {
  const ps = jsonLines(psText), vols = jsonLines(volText), nets = jsonLines(netText);
  const unparsed = [...ps, ...vols, ...nets].filter((o) => o.unparsed);
  const r = {
    qb_containers: ps.filter(isQb).map((o) => ({ ID: o.ID, Names: o.Names, State: o.State, Labels: o.Labels })),
    qb_volumes: vols.filter(isQb).map((o) => ({ Name: o.Name, Labels: o.Labels })),
    qb_networks: nets.filter(isQb).map((o) => ({ Name: o.Name, Labels: o.Labels })),
    auth_volumes: vols.filter((o) => 'qb.auth' in labelsOf(o) || o.Name === 'qb-claude-auth').map((o) => o.Name),
    containers_total: ps.length, unparsed: unparsed.length,
  };
  r.auth_volume_present = r.auth_volumes.length > 0;
  r.ok = !r.qb_containers.length && !r.qb_volumes.length && !r.qb_networks.length && !r.unparsed;
  return r;
}

function stepResult(steps) {
  const entries = Object.entries(steps || {});
  const ok = (v) => v === 0 || v === 'success';
  return { status: entries.length && entries.every(([, v]) => ok(v)) ? 'pass' : 'fail', steps: Object.fromEntries(entries) };
}

const REGRESSION_GROUPS = {
  'KAN-107': { required: ['test/unit/kan107-foundation.test.js', 'test/unit/kan107-consistency.test.js', 'test/unit/kan107-10933.test.js'],
    pattern: /^test\/unit\/kan107-(?!seed-infra-reason\.).*\.test\.js$/ },
  'KAN-119': { required: ['test/unit/kan107-seed-infra-reason.test.js'] },
  '#41': { required: ['test/unit/kan44-10876.test.js', 'test/unit/kan44-10885.test.js', 'test/unit/kan44-10894.test.js', 'test/unit/kan44-10908.test.js'] },
  'offline-guard': { required: [], pattern: /^test\/unit\/offline-credential-guard.*\.test\.js$/, min: 1 },
  'KAN-96 OOM': { required: ['test/unit/kan96-oom-producer.test.js'], pattern: /^test\/unit\/kan96-.*\.test\.js$/ },
  'live-restore': { required: ['test/unit/kan44-live-restore.test.js'], pattern: /^test\/unit\/kan44-live-restore.*\.test\.js$/ },
  'T-LIFE': { required: ['test/daemon/qb02-docker-stop.test.js', 'test/integration/qb02-sandbox-lifecycle.test.js'] },
};

function regressionCoverage(files, failedTests) {
  const set = new Set(files || []);
  const groups = {};
  for (const [name, g] of Object.entries(REGRESSION_GROUPS)) {
    const present = [...new Set([...g.required.filter((f) => set.has(f)), ...(g.pattern ? [...set].filter((f) => g.pattern.test(f)) : [])])].sort();
    const missing = g.required.filter((f) => !set.has(f));
    if (g.min && present.length < g.min) missing.push(`at least ${g.min} file matching ${g.pattern}`);
    const failed = (failedTests || []).filter((t) => t.file && present.includes(t.file));
    groups[name] = { present, missing, failed, ok: !missing.length && !failed.length };
  }
  return { ok: Object.values(groups).every((g) => g.ok), groups };
}

const EXPECTED_JOBS = [
  ['preflight', []], ['unit-node20', ['unit']], ['unit-node22', ['unit']], ['unit-node24', ['unit']],
  ['offline-container', ['unit-offline']], ['integration', ['integration', 'daemon']],
  ['bench', []], ['onboarding', []], ['audit-docs', []],
];

/** One verdict over every job's evidence. failures → fail; attention → recorded for the reviewer, not hidden. */
function assembleReport(jobs, meta) {
  meta = meta || {};
  const failures = [], attention = [];
  const totals = { tests: 0, pass: 0, fail: 0, cancelled: 0, skipped: 0, todo: 0 };
  const sha = meta.candidate_sha;
  if (!checkSha(sha).ok) failures.push(`candidate: ${checkSha(sha).reason}`);
  if (String(meta.run_attempt || '1') !== '1') failures.push(`run attempt ${meta.run_attempt}: a re-run is a retry; dispatch a new run instead`);
  for (const [job, result] of Object.entries(meta.job_results || {})) if (result !== 'success') failures.push(`job ${job}: result ${result}`);
  const byName = Object.fromEntries((jobs || []).map((j) => [j.name, j]));
  const sources = new Map(), archives = new Set(), failedTests = [];
  const summary = [];
  for (const [name, labels] of EXPECTED_JOBS) {
    const j = byName[name];
    if (!j) { failures.push(`job ${name}: no evidence (did not run, or did not upload)`); summary.push({ name, missing: true }); continue; }
    const co = j.checkout || {};
    if (co.head !== sha) failures.push(`job ${name}: tested HEAD ${co.head || 'unknown'}, not the candidate ${sha}`);
    if (co.clean !== true) failures.push(`job ${name}: the checkout was not clean before the run`);
    const src = co.source && co.source.sha256;
    if (!src) failures.push(`job ${name}: no source content digest`);
    else sources.set(src, [...(sources.get(src) || []), name]);
    if (co.git_archive_sha256) archives.add(co.git_archive_sha256);
    const hb = j.host_before || {};
    if (hb.ok !== true) failures.push(`job ${name}: host does not qualify (C2): ${(hb.checks || []).filter((c) => !c.ok).map((c) => `${c.id}=${JSON.stringify(c.value)}`).join(', ') || 'no host evidence'}`);
    const sec = securityUnchanged(hb.security, (j.host_after || {}).security);
    if (!sec.ok) failures.push(`job ${name}: security settings changed or unreadable during the job: ${sec.changed.join(', ')}`);
    const taps = {};
    for (const l of labels) {
      const t = (j.taps || {})[l];
      if (!t) { failures.push(`job ${name}/${l}: no test results (TAP missing)`); continue; }
      taps[l] = { tests: t.tests, pass: t.pass, fail: t.fail, cancelled: t.cancelled, skipped: t.skipped, todo: t.todo };
      if (!t.complete) { failures.push(`job ${name}/${l}: TAP incomplete (no totals: crashed, cancelled or truncated)`); continue; }
      for (const k of Object.keys(totals)) totals[k] += t[k] || 0;
      if (t.fail > 0) failures.push(`job ${name}/${l}: ${t.fail} failed: ${t.failed_tests.map((x) => x.name).slice(0, 10).join('; ')}`);
      if (t.cancelled > 0) failures.push(`job ${name}/${l}: ${t.cancelled} cancelled`);
      if (t.skipped > 0) attention.push(`job ${name}/${l}: ${t.skipped} skipped: ${t.skipped_tests.map((x) => `${x.name}${x.reason ? ` (${x.reason})` : ''}`).join('; ')}`);
      if (t.todo > 0) attention.push(`job ${name}/${l}: ${t.todo} todo: ${t.todo_tests.map((x) => `${x.name}${x.reason ? ` (${x.reason})` : ''}`).join('; ')}`);
      failedTests.push(...(t.failed_tests || []));
    }
    const cl = j.cleanup;
    if (!cl) failures.push(`job ${name}: no cleanup evidence`);
    else {
      if (!cl.ok) failures.push(`job ${name}: cleanup: leftover QB state: ${(cl.qb_containers || []).length} container(s), ${(cl.qb_volumes || []).length} volume(s), ${(cl.qb_networks || []).length} network(s)`);
      if (cl.auth_volume_present) attention.push(`job ${name}: an auth-labelled volume exists after the job: ${(cl.auth_volumes || []).join(', ')}`);
    }
    summary.push({ name, head: co.head, clean: co.clean, source_sha256: src || null, host_ok: hb.ok === true, host: hb.facts || null,
      security_unchanged: sec.ok, taps, cleanup_ok: !!cl && cl.ok === true });
  }
  if (sources.size > 1) failures.push(`source content digest differs between jobs: ${[...sources].map(([s, n]) => `${s.slice(0, 12)} (${n.join(', ')})`).join(' vs ')}`);
  if (archives.size > 1) attention.push(`git archive sha256 differs between runners (git version?): ${[...archives].map((s) => s.slice(0, 12)).join(', ')}`);

  const ex = (n) => ((byName[n] || {}).extra || {});
  const off = ex('offline-container').offline;
  if (byName['offline-container']) {
    if (!off || !off.probe || off.probe.established !== true) failures.push('offline-container: the offline sandbox was not established (probe missing or rejected)');
    if (!off || !off.snapshot || !off.snapshot.sha256) failures.push('offline-container: no content hash of the offline snapshot');
  }
  if (byName.bench && (ex('bench').bench || {}).status !== 'pass') failures.push('bench: the deterministic benchmark reproduction did not pass');
  if (byName.onboarding && (ex('onboarding').onboarding || {}).status !== 'pass') failures.push('onboarding: the model-free onboarding rehearsal did not pass');
  let regressions = null;
  if (byName.preflight) {
    regressions = regressionCoverage(ex('preflight').files, failedTests);
    for (const [g, r] of Object.entries(regressions.groups)) {
      if (r.missing.length) failures.push(`regressions ${g}: missing ${r.missing.join(', ')}`);
      if (r.failed.length) failures.push(`regressions ${g}: failed ${r.failed.map((t) => `${t.file}: ${t.name}`).join('; ')}`);
    }
  }
  if (byName['audit-docs']) {
    const audit = ex('audit-docs').audit;
    if (!audit) attention.push('npm audit: not recorded');
    else for (const [dir, a] of Object.entries(audit)) {
      if (a.error) attention.push(`npm audit (${dir}): ${a.error}`);
      else if (a.counts && a.counts.total > 0) attention.push(`npm audit (${dir}): ${a.counts.total} advisories (${['critical', 'high', 'moderate', 'low', 'info'].filter((k) => a.counts[k]).map((k) => `${k} ${a.counts[k]}`).join(', ')}): ${(a.packages || []).join(', ')}`);
    }
    const docs = ex('audit-docs').docs || {};
    if (docs.status === 'fail') failures.push(`doc/link check failed: ${docs.detail || ''}`);
    else if (docs.status !== 'pass') attention.push(`doc/link check: ${docs.status === 'not_available' ? 'no doc/link check script in the candidate (not run)' : `status ${docs.status || 'unrecorded'}`}`);
  }
  return {
    schema: 'qb-candidate-qualification/1', ticket: 'KAN-44 10955 C2-C4',
    candidate_sha: sha || null, verdict: failures.length ? 'fail' : 'pass', failures, attention, totals,
    run: { repository: meta.repository || null, run_id: meta.run_id || null, run_attempt: meta.run_attempt || null,
      run_url: meta.run_url || null, workflow_sha: meta.workflow_sha || null, workflow_ref: meta.workflow_ref || null, job_results: meta.job_results || null },
    source_sha256: sources.size === 1 ? [...sources.keys()][0] : null,
    git_archive_sha256: archives.size === 1 ? [...archives][0] : null,
    offline: off || null, bench: ex('bench').bench || null, onboarding: ex('onboarding').onboarding || null,
    audit: ex('audit-docs').audit || null, docs: ex('audit-docs').docs || null, regressions, jobs: summary,
    artifacts: meta.artifacts || [],
  };
}

function renderMarkdown(r) {
  const L = [];
  L.push('# Candidate qualification (KAN-44 10955, C2-C4)', '');
  L.push(`Candidate: \`${r.candidate_sha}\``, '', `Verdict: **${String(r.verdict).toUpperCase()}**`, '');
  if (r.run) L.push(`Run: ${r.run.run_url || r.run.run_id || 'n/a'} (attempt ${r.run.run_attempt || '?'}); workflow commit \`${r.run.workflow_sha || '?'}\``, '');
  L.push(`Source content digest (sha256 over per-file sha256 of every tracked file): \`${r.source_sha256 || 'n/a'}\`; git archive sha256: \`${r.git_archive_sha256 || 'n/a'}\``, '');
  const t = r.totals || {};
  L.push(`Test totals: ${t.tests} tests, ${t.pass} pass, ${t.fail} fail, ${t.cancelled} cancelled, ${t.skipped} skipped, ${t.todo} todo`, '');
  L.push('| Job | HEAD = candidate | clean | host (C2) | security unchanged | tests (pass/fail/skipped/todo) | cleanup |', '|---|---|---|---|---|---|---|');
  for (const j of r.jobs || []) {
    if (j.missing) { L.push(`| ${j.name} | MISSING | | | | | |`); continue; }
    const tests = Object.entries(j.taps || {}).map(([l, x]) => `${l}: ${x.pass}/${x.fail}/${x.skipped}/${x.todo}`).join('<br>') || 'n/a';
    L.push(`| ${j.name} | ${j.head === r.candidate_sha ? 'yes' : 'NO'} | ${j.clean ? 'yes' : 'NO'} | ${j.host_ok ? 'ok' : 'FAIL'} | ${j.security_unchanged ? 'yes' : 'NO'} | ${tests} | ${j.cleanup_ok ? 'ok' : 'FAIL'} |`);
  }
  L.push('', '## Failures', '');
  L.push(...(r.failures.length ? r.failures.map((f) => `- ${f}`) : ['- none']));
  L.push('', '## Attention (recorded, not hidden: skipped and todo tests, audit advisories, checks not available)', '');
  L.push(...(r.attention.length ? r.attention.map((f) => `- ${f}`) : ['- none']));
  if (r.regressions) {
    L.push('', '## Regression coverage', '');
    for (const [g, x] of Object.entries(r.regressions.groups)) L.push(`- ${g}: ${x.ok ? 'ok' : 'FAIL'}; files: ${x.present.join(', ') || 'none'}${x.missing.length ? `; missing: ${x.missing.join(', ')}` : ''}`);
  }
  if (r.offline) L.push('', '## Offline container', '', `- probe: ${r.offline.probe ? JSON.stringify(r.offline.probe) : 'n/a'}`, `- snapshot content sha256: \`${(r.offline.snapshot || {}).sha256 || 'n/a'}\` over ${(r.offline.snapshot || {}).files ?? '?'} archived files; excluded: ${((r.offline.manifest || {}).excluded || []).map((e) => `${e.path} (${e.rule})`).join(', ') || 'none'}`);
  if ((r.artifacts || []).length) { L.push('', '## Evidence files (sha256)', ''); for (const a of r.artifacts) L.push(`- \`${a.sha256}\` ${a.path}`); }
  return L.join('\n') + '\n';
}

// ── host facts (from scripts/candidate-host-facts.sh output) ───────────────────

function parseSysctl(text) {
  const o = {};
  for (const l of String(text || '').split('\n')) { const m = /^([\w.]+) = (.*)$/.exec(l.trim()); if (m) o[m[1]] = m[2]; }
  return o;
}
const tryJson = (s) => { try { return JSON.parse(s); } catch { return null; } };

/** raw: { filename: content } as written by candidate-host-facts.sh. */
function factsFromRaw(raw) {
  const r = (k) => (raw[k] == null ? null : String(raw[k]).trim());
  const info = tryJson(r('docker-info.json')) || {};
  const mem = parseMeminfo(r('meminfo.txt'));
  const os = parseOsRelease(r('os-release.txt'));
  const lsmem = parseLsmem(r('lsmem.txt'));
  const state = tryJson(r('oom-probe.json'));
  const adm = tryJson(r('admission.json'));
  const facts = {
    arch: r('uname-m.txt'), kernel: r('uname-r.txt'), os_id: os.id, os_version: os.version_id, os_pretty: os.pretty_name,
    cpu_count: Number(r('nproc.txt')) || null, cpu_model: r('cpu-model.txt'), runner_image: r('runner-image.txt'),
    mem_total_bytes: mem.mem_total_bytes, mem_available_bytes: mem.mem_available_bytes, lsmem_online_bytes: lsmem,
    physical_ram_bytes: lsmem != null ? lsmem : mem.mem_total_bytes,
    disk: r('df.txt'), cgroup_fs: r('cgroup-fs.txt'),
    docker_server_version: info.ServerVersion || null, docker_operating_system: info.OperatingSystem || null,
    docker_cgroup_version: info.CgroupVersion || null, docker_cgroup_driver: info.CgroupDriver || null,
    docker_storage_driver: info.Driver || null, docker_kernel: info.KernelVersion || null,
    live_restore: r('docker-live-restore.txt'), qb_live_restore: r('qb-live-restore.txt'),
    node_version: r('node-version.txt'), npm_version: r('npm-version.txt'), git_version: r('git-version.txt'),
    docker_version: tryJson(r('docker-version.json')),
    admission: adm, oom_probe: state ? { oom_killed: state.OOMKilled === true, exit_code: state.ExitCode, status: state.Status } : null,
    model_credentials_present: raw['model-credentials.txt'] == null ? null : r('model-credentials.txt').split('\n').filter(Boolean),
  };
  const security = {
    apparmor_enabled: r('apparmor-enabled.txt'),
    ...parseSysctl(r('sysctl.txt')),
    docker_security_options: info.SecurityOptions || null,
  };
  return { facts, security };
}

// ── impure CLI ─────────────────────────────────────────────────────────────────

function git(root, args, opts = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith('GIT_')) env[k] = v;
  env.GIT_CONFIG_NOSYSTEM = '1';
  const r = spawnSync('git', ['-C', root, ...args], { env, maxBuffer: 1 << 30, ...opts });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${String(r.stderr || '').trim().split('\n')[0]}`);
  return r.stdout;
}

function fileDigest(root, rel) {
  const p = path.join(root, rel);
  const st = fs.lstatSync(p);
  return st.isSymbolicLink() ? sha256(`symlink:${fs.readlinkSync(p)}`) : sha256(fs.readFileSync(p));
}

function cmdCheckout(root, sha, out, opts) {
  const res = { expected: sha, head: null, clean: false, porcelain: null, tree: null, git_version: null, source: null,
    git_archive_sha256: null, lockfiles: {}, errors: [] };
  try {
    res.head = String(git(root, ['rev-parse', 'HEAD'])).trim();
    res.tree = String(git(root, ['rev-parse', 'HEAD^{tree}'])).trim();
    res.porcelain = String(git(root, ['status', '--porcelain=v1', '--untracked-files=all']));
    res.clean = res.porcelain === '';
    res.git_version = String(spawnSync('git', ['--version']).stdout || '').trim();
    const files = String(git(root, ['ls-files', '-z', '--cached'])).split('\0').filter(Boolean);
    const entries = [...new Set(files)].map((f) => ({ path: f, sha256: fileDigest(root, f) }));
    const d = snapshotDigest(entries);
    res.source = { sha256: d.sha256, files: d.files, method: 'sha256 over "sha256  path" lines of every tracked file (git ls-files), working tree == HEAD when clean' };
    if (opts.list) fs.writeFileSync(opts.list, d.list);
    if (opts.files) fs.writeFileSync(opts.files, JSON.stringify(files.sort(), null, 1));
    for (const f of files.filter((x) => /(^|\/)package-lock\.json$/.test(x)).sort()) res.lockfiles[f] = fileDigest(root, f);
    res.git_archive_sha256 = sha256(git(root, ['archive', '--format=tar', res.head]));
  } catch (e) { res.errors.push(e.message); }
  fs.writeFileSync(out, JSON.stringify(res, null, 2));
  const ok = res.head === sha && res.clean && !res.errors.length;
  console.log(`checkout: HEAD ${res.head} ${res.head === sha ? '==' : '!='} ${sha}; clean ${res.clean}; source ${res.source && res.source.sha256}; git archive ${res.git_archive_sha256}`);
  if (!ok) { console.error(`checkout: NOT qualified: ${res.errors.join('; ') || (res.clean ? 'HEAD mismatch' : `dirty tree:\n${res.porcelain}`)}`); process.exit(1); }
}

function readDir(dir) {
  const raw = {};
  for (const f of fs.readdirSync(dir)) { const p = path.join(dir, f); if (fs.statSync(p).isFile()) raw[f] = fs.readFileSync(p, 'utf8'); }
  return raw;
}

function cmdHost(rawdir, out, require) {
  const { facts, security } = factsFromRaw(readDir(rawdir));
  const d = hostDecision(facts);
  fs.writeFileSync(out, JSON.stringify({ ok: d.ok, checks: d.checks, facts, security }, null, 2));
  for (const c of d.checks) console.log(`host ${c.ok ? 'ok  ' : 'FAIL'} ${c.id}: ${JSON.stringify(c.value)} (expected ${c.expected})`);
  if (require && !d.ok) { console.error('host: does NOT qualify (KAN-44 10955 C2); failing closed'); process.exit(1); }
}

function cmdTap(file, out) {
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const t = parseTap(text);
  t.file = path.basename(file); t.sha256 = text ? sha256(text) : null;
  fs.writeFileSync(out, JSON.stringify(t, null, 2));
  const L = [`### ${path.basename(file)}`, '', text ? '' : '**TAP missing**',
    `tests ${t.tests} | pass ${t.pass} | fail ${t.fail} | cancelled ${t.cancelled} | skipped ${t.skipped} | todo ${t.todo} | complete ${t.complete}`, ''];
  for (const [h, xs] of [['Skipped', t.skipped_tests], ['TODO', t.todo_tests], ['Failed', t.failed_tests]]) {
    L.push(`${h}: ${xs.length ? '' : 'none'}`);
    for (const x of xs) L.push(`- ${x.name}${x.reason ? ` (${x.reason})` : ''}${x.file ? ` [${x.file}]` : ''}${x.error ? `: ${x.error}` : ''}`);
    L.push('');
  }
  console.log(redact(L.join('\n')));
}

function cmdReport(evdir, outJson, outMd) {
  const jobs = [], artifacts = [];
  const walk = (d) => { for (const f of fs.readdirSync(d).sort()) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else artifacts.push({ path: path.relative(evdir, p), sha256: sha256(fs.readFileSync(p)) }); } };
  walk(evdir);
  for (const d of fs.readdirSync(evdir).sort()) {
    const dir = path.join(evdir, d);
    if (!fs.statSync(dir).isDirectory()) continue;
    const rd = (f) => (fs.existsSync(path.join(dir, f)) ? tryJson(fs.readFileSync(path.join(dir, f), 'utf8')) : null);
    const name = fs.existsSync(path.join(dir, 'job.txt')) ? fs.readFileSync(path.join(dir, 'job.txt'), 'utf8').trim() : d.replace(/^ev-/, '');
    const taps = {};
    for (const f of fs.readdirSync(dir)) { const m = /^tap-(.+)\.json$/.exec(f); if (m) taps[m[1]] = rd(f); }
    const extra = {};
    if (fs.existsSync(path.join(dir, 'extra'))) for (const f of fs.readdirSync(path.join(dir, 'extra'))) if (f.endsWith('.json')) extra[f.slice(0, -5)] = rd(path.join('extra', f));
    jobs.push({ name, checkout: rd('checkout.json'), host_before: rd('host-before.json'), host_after: rd('host-after.json'), taps, cleanup: rd('cleanup.json'), extra });
  }
  const env = process.env;
  const meta = {
    candidate_sha: env.CANDIDATE_SHA, repository: env.GITHUB_REPOSITORY, run_id: env.GITHUB_RUN_ID, run_attempt: env.GITHUB_RUN_ATTEMPT,
    run_url: env.GITHUB_RUN_ID && env.GITHUB_SERVER_URL && env.GITHUB_REPOSITORY ? `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}` : null,
    workflow_sha: env.GITHUB_SHA, workflow_ref: env.GITHUB_WORKFLOW_REF,
    job_results: env.JOB_RESULTS ? Object.fromEntries(Object.entries(tryJson(env.JOB_RESULTS) || {}).map(([k, v]) => [k, v && v.result])) : undefined,
    artifacts,
  };
  const r = assembleReport(jobs, meta);
  fs.writeFileSync(outJson, JSON.stringify(r, null, 2));
  fs.writeFileSync(outMd, redact(renderMarkdown(r)));
  console.log(`verdict: ${r.verdict}`); for (const f of r.failures) console.log(`FAIL ${f}`); for (const a of r.attention) console.log(`note ${a}`);
  if (r.verdict !== 'pass') process.exit(1);
}

function main(argv) {
  const [cmd, ...a] = argv;
  const flag = (n) => { const i = a.indexOf(n); if (i < 0) return null; const v = a[i + 1]; a.splice(i, 2); return v; };
  switch (cmd) {
    case 'check-sha': { const r = checkSha(a[0]); if (!r.ok) { console.error(r.reason); process.exit(1); } console.log('ok'); return; }
    case 'checkout': { const files = flag('--files'), list = flag('--list'); return cmdCheckout(a[0], a[1], a[2], { files, list }); }
    case 'host': return cmdHost(a[0], a[1], a.includes('--require'));
    case 'cleanup': {
      const raw = readDir(a[0]);
      const r = cleanupState(raw['docker-ps.jsonl'], raw['docker-volumes.jsonl'], raw['docker-networks.jsonl']);
      const missing = ['docker-ps.jsonl', 'docker-volumes.jsonl', 'docker-networks.jsonl'].filter((f) => raw[f] == null);
      if (missing.length) { r.ok = false; r.error = `missing (Docker unreachable?): ${missing.join(', ')}`; }
      fs.writeFileSync(a[1], JSON.stringify(r, null, 2));
      console.log(`cleanup: ${r.ok ? 'ok' : 'LEFTOVER'}; qb containers ${r.qb_containers.length}, volumes ${r.qb_volumes.length}, networks ${r.qb_networks.length}; auth volumes ${r.auth_volumes.join(', ') || 'none'}`);
      return;
    }
    case 'tap': return cmdTap(a[0], a[1]);
    case 'offline': {
      const [root, manifest, log, out] = a;
      const m = parseOfflineManifest(fs.existsSync(manifest) ? fs.readFileSync(manifest, 'utf8') : '');
      let snapshot = null;
      if (m.included.length) { const d = snapshotDigest(m.included.map((f) => ({ path: f, sha256: fileDigest(root, f) }))); snapshot = { sha256: d.sha256, files: d.files }; }
      const probe = parseOfflineProbe(fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '');
      const r = { probe, snapshot, manifest: { head: m.head, included: m.included.length, excluded: m.excluded, sha256: fs.existsSync(manifest) ? sha256(fs.readFileSync(manifest)) : null } };
      fs.writeFileSync(out, JSON.stringify(r, null, 2));
      console.log(`offline: probe ${probe.established ? `established (${probe.mode})` : 'NOT established'}; snapshot ${snapshot ? snapshot.sha256 : 'none'}`);
      return;
    }
    case 'audit': {
      const r = {};
      for (const f of fs.readdirSync(a[0]).filter((x) => x.endsWith('.json')).sort()) r[f.slice(0, -5)] = auditSummary(fs.readFileSync(path.join(a[0], f), 'utf8'));
      fs.writeFileSync(a[1], JSON.stringify(r, null, 2));
      console.log(JSON.stringify(r));
      return;
    }
    case 'steps': {
      const steps = Object.fromEntries(a.slice(1).map((kv) => { const i = kv.indexOf('='); const v = kv.slice(i + 1); return [kv.slice(0, i), /^-?\d+$/.test(v) ? Number(v) : v]; }));
      const r = stepResult(steps);
      fs.writeFileSync(a[0], JSON.stringify(r, null, 2));
      console.log(`${r.status}: ${JSON.stringify(r.steps)}`);
      return;
    }
    case 'record': {
      const r = Object.fromEntries(a.slice(1).map((kv) => { const i = kv.indexOf('='); return [kv.slice(0, i), kv.slice(i + 1)]; }));
      fs.writeFileSync(a[0], JSON.stringify(r, null, 2));
      return;
    }
    case 'redact': {
      const walk = (d) => {
        for (const f of fs.readdirSync(d)) {
          const p = path.join(d, f); const st = fs.lstatSync(p);
          if (st.isDirectory()) walk(p);
          else if (st.isFile() && /\.(log|txt|json|jsonl|tap|md|tsv)$/.test(f)) fs.writeFileSync(p, redact(fs.readFileSync(p, 'utf8')));
        }
      };
      walk(a[0]);
      return;
    }
    case 'report': return cmdReport(a[0], a[1], a[2]);
    default:
      console.error('usage: candidate-evidence.js check-sha|checkout|host|cleanup|tap|offline|audit|steps|record|redact|report …');
      process.exit(2);
  }
}

module.exports = {
  checkSha, parseTap, parseMeminfo, parseLsmem, parseOsRelease, hostDecision, securityUnchanged, snapshotDigest,
  parseOfflineManifest, parseOfflineProbe, redact, auditSummary, cleanupState, stepResult, regressionCoverage,
  assembleReport, renderMarkdown, factsFromRaw, parseSysctl, REGRESSION_GROUPS, EXPECTED_JOBS, PHYSICAL_RAM_MIN,
};

if (require.main === module) main(process.argv.slice(2));
