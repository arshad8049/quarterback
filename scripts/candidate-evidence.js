#!/usr/bin/env node
/**
 * scripts/candidate-evidence.js — evidence helper of .github/workflows/candidate-qualification.yml
 * (KAN-44 10955 C2-C4; rulings and corrections of KAN-44 10969).
 *
 * Runs from the WORKFLOW's checkout (qual/), kept apart from the candidate (cand/) for organizational separation only:
 * the candidate's code runs in the same job, user and VM and could reach qual/, so this is NOT a security boundary.
 * What makes the result trustworthy is that every judgement is recorded with its evidence and the report fails or
 * stays incomplete whenever evidence is missing.
 * No dependencies (the workflow runs it before or without `npm ci`); subprocesses by argv only (no shell).
 * It never calls a model, never reads a credential, never changes Docker state.
 *
 *   check-sha <sha>                                exit 1 unless a full lowercase 40-hex commit id
 *   checkout <root> <sha> <out.json> [--files <files.json>] [--list <source-sha256.txt>]
 *                                                  HEAD == sha, `git status --porcelain` empty, per-file sha256 content
 *                                                  digest of every tracked file, git archive sha256, lockfile sha256;
 *                                                  exit 1 on a mismatch or a dirty tree (after writing out.json)
 *   workflow <qual-root> <out.json>                the workflow commit this job judged with (recorded separately)
 *   host <rawdir> <out.json> [--require] [--initial <host-before.json>]
 *                                                  C2 decision from scripts/candidate-host-facts.sh output (fail closed);
 *                                                  --initial (the end-of-job re-check): the probe is "not rerun" and the
 *                                                  initial probe's verdict and evidence are kept (missing: fail)
 *   cleanup <rawdir> <out.json>                    QB run resources, the exact OOM probe, test auth volumes (unresolved
 *                                                  if a listing is missing)
 *   tree <root> <out.json> [--allow <allow.json>] [--require]
 *                                                  tracked cleanliness (git status); --require: exit 1 if unexplained
 *   tap <file.tap> <out.json>                      complete totals + named skips / TODOs / failures; Markdown to stdout
 *   e5 <ctx>=<file.tap>... [--out <out.json>]     KAN-44 B: the E5 skip policy over all four unit TAPs (PR CI); exit 1
 *                                                  unless every context is present, complete and passes
 *   events <events.jsonl> <out.json>               per-file execution evidence (scripts/candidate-test-reporter.mjs)
 *   offline <root> <manifest> <log> <out.json>     the offline snapshot's CONTENT hash over its archived paths + probe
 *   image-pairs <cand> <qb-images.json> <out.json> the sandbox images the candidate builds and their Dockerfile bases
 *   images <pairs.json> <after.json> <before.json> <out.json>
 *                                                  built + base image identity from `docker image inspect` output
 *   audit <dir> <out.json>                         npm audit --json per package → counts + high/critical advisories
 *   bench-pre <cand> <allow.json> <out.json> [--remove]
 *                                                  E7: record the tracked drafts (paths + sha256) and the frozen specs;
 *                                                  refuse (exit 1, nothing deleted) unless tracked == allowance == lock;
 *                                                  --remove deletes exactly the allowance's paths
 *   bench-post <cand> <pre.json> <out.json> [--diff <file>]
 *                                                  E7: generated draft hashes, frozen specs unchanged, git status/diff,
 *                                                  any mutation outside the allowance
 *   steps <out.json> name=<exit code|outcome>...   pass only if every step is 0 / success
 *   record <out.json> key=value...                 a small JSON record
 *   redact <dir>                                   in place: home paths, emails, token shapes (text files only)
 *   report <evdir> <out.json> <out.md>             one verdict over every job's evidence; exit 1 unless pass
 *
 * Verdicts: pass (all evidence present and green), fail (something failed), incomplete (no failure, but required
 * evidence is missing or unreadable). Only pass is a pass.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const PHYSICAL_RAM_MIN = 16_000_000_000;     // E2: "16 GB physical" = 16,000,000,000 bytes (decimal), NOT 16 GiB
const TESTED_NODE_MAJORS = [20, 22, 24];     // ci.yml unit matrix
const MODEL_CREDENTIALS = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'OPENAI_API_KEY'];
const ALLOWLIST_DIR = path.join(__dirname, 'candidate-allowlists');
// KAN-44 (ruling after run 48623284730): v2 = v1 + the three named Node 20 node:sqlite skips. v1 stays as the policy that run was judged by.
const SKIP_ALLOWLIST_FILE = 'unit-skips.v2.json';
const E5_CONTEXTS = ['unit-node20/unit', 'unit-node22/unit', 'unit-node24/unit', 'offline-container/unit-offline'];
const UNIT_CONTEXTS = ['unit-node20/unit', 'unit-node22/unit', 'unit-node24/unit'];
const UNIT_CONTEXT_RE = /^(unit-node\d+\/unit|offline-container\/unit-offline)$/;
const AUDIT_DIRS = ['root', 'intent', 'agent', 'context', 'verify', 'memory', 'bench'];

/** E4: what the onboarding job does and does NOT show. */
const ONBOARDING_SCOPE = {
  validates: ['the scripted dry-run route: demo repository, qb doctor --agent dry-run, a dry run with the reviewed contract',
    'the inspect commands: qb runs, qb show, qb replay'],
  not: ['fresh-user onboarding', 'real auth (no sign-in, no credentials)', 'model quality', 'private-beta qualification'],
  statement: 'This dry-run rehearsal validates only the scripted route (demo repository, qb doctor --agent dry-run, a dry run '
    + 'with the reviewed contract) and the inspect commands (qb runs, qb show, qb replay). It is NOT fresh-user onboarding, '
    + 'NOT real auth (no sign-in, no credentials), NOT model quality, and NOT private-beta qualification.',
};
const INTEGRATION_SCOPE = 'The integration and daemon suites are model-free (scripted agents, mocked model; no sign-in) but NOT '
  + 'network-free: sandbox image builds, base image pulls and the egress-policy tests use the network.';

// ── pure parts ─────────────────────────────────────────────────────────────────

function checkSha(v) {
  if (typeof v !== 'string') return { ok: false, reason: 'candidate_sha is missing' };
  if (!/^[0-9a-f]{40}$/.test(v)) return { ok: false, reason: `candidate_sha must be a full lowercase 40-hex commit id, got ${JSON.stringify(v.slice(0, 80))}` };
  return { ok: true };
}

/** node:test TAP → totals and named skips / TODOs / failures / passes. Missing totals = incomplete (never a pass). */
function parseTap(text) {
  const out = { complete: false, tests: null, suites: null, pass: null, fail: null, cancelled: null, skipped: null, todo: null,
    duration_ms: null, skipped_tests: [], todo_tests: [], failed_tests: [], passed_tests: [] };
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
    if (!m[1]) { out.passed_tests.push(m[2]); continue; }
    const block = [];
    for (let j = i + 1; j < lines.length && !/^\s*\.\.\.\s*$/.test(lines[j]); j++) block.push(lines[j]);
    const y = block.join('\n');
    if (/failureType: '?subtestsFailed/.test(y)) continue;             // a parent that failed only through a child
    const loc = /location: '(.+?)(?::\d+:\d+)?'/.exec(y);
    let file = loc ? loc[1] : null;
    const rel = file && /(?:^|\/)(test\/(?:unit|integration|daemon)\/[^/]+)$/.exec(file);
    if (rel) file = rel[1];
    const err = /^\s+error: (.*)$/m.exec(y);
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

/** `lsmem --bytes --summary=only` → exact bytes. A unit-suffixed total (lsmem without --bytes) is rounded: inexact. */
function parseLsmem(text) {
  const m = /Total online memory:[ \t]+([\d.]+)[ \t]*([BKMGTP])?[ \t]*$/m.exec(text || '');
  if (!m) return null;
  if (!m[2]) return { bytes: Number(m[1]), exact: /^\d+$/.test(m[1]) };
  const p = { B: 0, K: 1, M: 2, G: 3, T: 4, P: 5 }[m[2]];
  return { bytes: Math.round(Number(m[1]) * 1024 ** p), exact: false };
}

/** E2: exact bytes plus decimal GB and binary GiB, both TRUNCATED to two decimals (never rounded up). */
function ramReading(bytes) {
  if (!Number.isFinite(bytes)) return null;
  const floor2 = (x) => Math.floor(x * 100 + 1e-9) / 100;
  return { bytes, gb: floor2(bytes / 1e9), gib: floor2(bytes / 2 ** 30) };
}

function parseOsRelease(text) {
  const kv = {};
  for (const l of String(text || '').split('\n')) { const m = /^([A-Z_]+)=(.*)$/.exec(l); if (m) kv[m[1]] = m[2].replace(/^"(.*)"$/, '$1'); }
  return { id: kv.ID || null, version_id: kv.VERSION_ID || null, pretty_name: kv.PRETTY_NAME || null };
}

// ── KAN-44 senior ruling, decision A: the OOM probe ─────────────────────────────────────────────────────────────

// The KAN-96 rule product code uses for "is this OOM evidenced" (states.js oomEvidenced): Docker's own flag, or
// positive oom_kill evidence from the probe container's own memory cgroup (armed observer, that container's cgroup,
// baseline 0 before the workload, a larger value later). Loaded from the workflow's own checkout (qual/lib).
const { oomEvidenced } = require('../lib/sandbox/states');

const short = (id) => (typeof id === 'string' ? id.slice(0, 12) : String(id));

/**
 * The oom_evidence verdict over one probe record (factsFromRaw `oom_probe`). Pass on Docker's OOMKilled flag, or on
 * cgroup evidence tied to the probe: the stage record is for the probe's name, the container id is Docker's for that
 * name, and oomEvidenced accepts the observer's record for that id. Exit 137 alone, another container's or the
 * host's counters, a counter that was not 0 before the workload, or one that did not grow, never pass.
 * @returns {{ ok: boolean, value: string, evidence: object }}
 */
function oomProbeDecision(p) {
  if (!p || typeof p !== 'object') return { ok: false, value: 'no probe', evidence: { basis: null } };
  const cg = p.cgroup && typeof p.cgroup === 'object' ? p.cgroup : null;
  const flag = p.oom_killed === true;
  const sameProbe = !!p.name && p.stage_name === p.name;
  const cgroupOk = !!cg && sameProbe && oomEvidenced({ oom_killed: false, oom_signal: p.oom_signal, oom_evidence: cg }, p.container_id);
  const b = cg ? cg.baseline : null;
  const l = cg ? cg.last : null;
  const counted = Number.isSafeInteger(b) && Number.isSafeInteger(l);
  const evidence = {
    basis: flag ? 'docker_flag' : cgroupOk ? 'cgroup' : null,
    oom_killed: flag, exit_code: p.exit_code === undefined ? null : p.exit_code, status: p.status || null,
    name: p.name || null, container_id: p.container_id || null, oom_signal: p.oom_signal || null,
    observer: cg ? cg.observer || null : null, observed_container: cg ? cg.container || null : null,
    cgroup_path: cg ? cg.cgroup_path || null : null, baseline: counted ? b : null, post: counted ? l : null,
    increase: counted ? l - b : null, final: cg ? cg.final === true : null, why: cg ? cg.why || null : null,
  };
  let value = `OOMKilled=${p.oom_killed} exit=${p.exit_code}`;
  if (cg && counted) value += `; cgroup oom_kill ${b}→${l} (+${l - b}) in ${evidence.cgroup_path} for container ${short(evidence.observed_container)} (probe ${short(p.container_id)})`;
  else if (cg) value += `; cgroup evidence unavailable${evidence.why ? ` (${evidence.why})` : ''}`;
  if (!flag && !cgroupOk && cg && counted) value += ': not positive evidence for this probe container';
  return { ok: flag || cgroupOk, value, evidence };
}

/**
 * The end-of-job re-check does not rerun the probe: "not rerun", with the INITIAL probe's verdict and evidence
 * (recomputed from host-before.json's facts, and its recorded check must agree). A missing initial probe fails.
 */
function oomRecheck(initial) {
  const rec = initial && Array.isArray(initial.checks) ? initial.checks.find((c) => c && c.id === 'oom_evidence') : null;
  const ip = initial && initial.facts ? initial.facts.oom_probe : null;
  if (!rec || !ip) return { ok: false, value: 'not rerun; the required initial probe is missing', evidence: { rerun: false, initial: null } };
  const d = oomProbeDecision(ip);
  const ok = d.ok && rec.ok === true;
  return { ok, value: `not rerun; initial probe ${ok ? 'passed' : 'FAILED'}: ${d.value}`,
    evidence: { rerun: false, initial: { ok, recorded_ok: rec.ok === true, value: d.value, evidence: d.evidence } } };
}

/**
 * C2: every check must hold; a missing fact fails its check.
 * `opts.initial` (present only for the end-of-job re-check): the parsed host-before.json, or null when it is missing;
 * a re-check without its own probe then reports the initial probe's verdict as "not rerun".
 */
function hostDecision(f, opts = {}) {
  f = f || {};
  const oom = !f.oom_probe && opts && Object.prototype.hasOwnProperty.call(opts, 'initial') ? oomRecheck(opts.initial) : oomProbeDecision(f.oom_probe);
  const major = /^v(\d+)\./.exec(f.node_version || '');
  const a = f.admission;
  const ram = ramReading(f.physical_ram_bytes);
  const checks = [
    ['arch', f.arch === 'x86_64', f.arch, 'x86_64'],
    ['os', f.os_id === 'ubuntu' && f.os_version === '24.04', `${f.os_id} ${f.os_version}`, 'ubuntu 24.04'],
    ['docker_engine', !!f.docker_server_version && !!f.docker_operating_system && !/docker desktop/i.test(f.docker_operating_system),
      `${f.docker_server_version} on ${f.docker_operating_system}`, 'Docker Engine (not Docker Desktop)'],
    ['cgroup_v2', f.cgroup_fs === 'cgroup2fs' && String(f.docker_cgroup_version) === '2', `${f.cgroup_fs}; docker cgroup ${f.docker_cgroup_version}`, 'cgroup2fs; docker cgroup 2'],
    ['oom_evidence', oom.ok, oom.value, 'a memory-limited probe container is OOM-killed: Docker reports OOMKilled, or the probe container\'s own cgroup counts an oom_kill during its lifetime (KAN-96); exit 137 alone is not enough', oom.evidence],
    ['live_restore_off', f.live_restore === 'false' && f.qb_live_restore === 'disabled', `docker ${JSON.stringify(f.live_restore)}; qb ${f.qb_live_restore}`, 'docker false; qb disabled'],
    ['node', !!major && TESTED_NODE_MAJORS.includes(Number(major[1])), f.node_version, `Node ${TESTED_NODE_MAJORS.join('/')}`],
    ['git', !!f.git_version && /^git version /.test(f.git_version), f.git_version, 'git'],
    ['physical_ram', !!ram && ram.bytes >= PHYSICAL_RAM_MIN,
      ram ? `${ram.bytes} bytes (${ram.gb} GB, ${ram.gib} GiB; truncated)` : null,
      `>= ${PHYSICAL_RAM_MIN} bytes (16 GB decimal, not 16 GiB); installed RAM alone is not enough: admission must also pass`],
    ['admission', !!a && a.ok === true && a.memory_checked === true && Number.isFinite(f.mem_available_bytes),
      a ? `ok=${a.ok} memory_checked=${a.memory_checked} needed=${a.needed || (a.peak != null ? `${a.peak}+reserve` : '?')} available=${a.mem_available}` : 'not measured',
      'QB admission memoryCheck ok with a MemAvailable reading (the candidate\'s own gate, unchanged)'],
    ['no_model_credentials', Array.isArray(f.model_credentials_present) && f.model_credentials_present.length === 0,
      f.model_credentials_present, 'none of ' + MODEL_CREDENTIALS.join(', ')],
  ].map(([id, ok, value, expected, evidence]) => ({ id, ok: !!ok, value: value === undefined ? null : value, expected, ...(evidence ? { evidence } : {}) }));
  return { ok: checks.every((c) => c.ok), checks };
}

// ── correction 1: the security reading ────────────────────────────────────────────────────────────────────────

/**
 * The mandatory reading: every REQUIRED key must be read (status ok, a value) before AND after a job. An OPTIONAL key
 * may be explicitly "unsupported" (its /proc/sys file does not exist on this kernel) on both sides, but never simply
 * missing or a read error. Only valid before/after values are compared.
 */
const SECURITY_SCHEMA = {
  required: ['apparmor_enabled', 'docker_security_options', 'kernel.apparmor_restrict_unprivileged_userns', 'kernel.yama.ptrace_scope',
    'kernel.kptr_restrict', 'kernel.dmesg_restrict', 'kernel.unprivileged_bpf_disabled', 'kernel.perf_event_paranoid',
    'fs.protected_symlinks', 'fs.protected_hardlinks', 'user.max_user_namespaces'],
  optional: ['kernel.apparmor_restrict_unprivileged_unconfined', 'kernel.unprivileged_userns_clone'],
};

/** security.tsv lines "key<TAB>ok|unsupported|error<TAB>value" → { key: { status, value } }. */
function parseSecurityTsv(text) {
  const out = {};
  for (const l of String(text || '').split('\n')) {
    if (!l.trim()) continue;
    const [key, status, ...rest] = l.split('\t');
    const value = rest.join('\t');
    if (!key || !['ok', 'unsupported', 'error'].includes(status)) continue;
    out[key] = { status, value: status === 'unsupported' ? null : (value === '' ? null : value) };
  }
  return out;
}

const isSecurityReading = (s) => !!s && s.schema === 'qb-host-security/1' && !!s.readings && typeof s.readings === 'object';
const validValue = (r) => !!r && r.status === 'ok' && r.value != null && r.value !== '' && !(Array.isArray(r.value) && !r.value.length);

function securityUnchanged(before, after) {
  if (!isSecurityReading(before) || !isSecurityReading(after)) {
    return { ok: false, changed: [], incomplete: [`<${!isSecurityReading(before) ? 'before' : 'after'} reading missing or not in the qb-host-security/1 schema>`] };
  }
  const changed = [], incomplete = [];
  const B = before.readings, A = after.readings;
  for (const k of SECURITY_SCHEMA.required) {
    if (!validValue(B[k]) || !validValue(A[k])) { incomplete.push(k); continue; }
    if (JSON.stringify(B[k].value) !== JSON.stringify(A[k].value)) changed.push(k);
  }
  for (const k of SECURITY_SCHEMA.optional) {
    const okOrUnsupported = (r) => validValue(r) || (!!r && r.status === 'unsupported');
    if (!okOrUnsupported(B[k]) || !okOrUnsupported(A[k])) { incomplete.push(k); continue; }
    if (B[k].status !== A[k].status || JSON.stringify(B[k].value) !== JSON.stringify(A[k].value)) changed.push(k);
  }
  const known = new Set([...SECURITY_SCHEMA.required, ...SECURITY_SCHEMA.optional]);
  for (const k of [...new Set([...Object.keys(B), ...Object.keys(A)])].filter((x) => !known.has(x))) {
    if (validValue(B[k]) && validValue(A[k]) && JSON.stringify(B[k].value) !== JSON.stringify(A[k].value)) changed.push(k);
  }
  changed.sort(); incomplete.sort();
  return { ok: !changed.length && !incomplete.length, changed, incomplete };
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

// ── correction 3: npm audit ───────────────────────────────────────────────────────────────────────────────────

function auditSummary(text) {
  let j;
  try { j = JSON.parse(text); } catch (e) { return { error: `not JSON: ${String(e.message).slice(0, 120)}` }; }
  if (j && j.error) return { error: String(j.error.summary || j.error.code || 'npm audit error').slice(0, 300) };
  const v = (j && j.metadata && j.metadata.vulnerabilities) || null;
  if (!v) return { error: 'no metadata.vulnerabilities in the audit output' };
  const counts = {};
  for (const k of ['info', 'low', 'moderate', 'high', 'critical', 'total']) counts[k] = Number(v[k] || 0);
  const advisories = [], seen = new Set();
  for (const [key, vuln] of Object.entries(j.vulnerabilities || {})) {
    for (const via of (vuln && vuln.via) || []) {
      if (!via || typeof via !== 'object' || !['high', 'critical'].includes(via.severity)) continue;
      const ghsa = /GHSA-[0-9a-z]{4}-[0-9a-z]{4}-[0-9a-z]{4}/i.exec(String(via.url || ''));
      const id = ghsa ? ghsa[0] : (via.source != null ? String(via.source) : null);
      const pkg = via.name || vuln.name || key;
      if (seen.has(`${pkg} ${id}`)) continue;
      seen.add(`${pkg} ${id}`);
      advisories.push({ package: pkg, severity: via.severity, id, url: via.url || null, title: via.title || null });
    }
  }
  advisories.sort((a, b) => (`${a.package} ${a.id}` < `${b.package} ${b.id}` ? -1 : 1));
  return { counts, packages: Object.keys(j.vulnerabilities || {}).sort(), advisories };
}

function validateDispositions(doc) {
  const errs = [];
  if (!doc || !Number.isInteger(doc.version) || doc.version < 1) errs.push('dispositions: no integer version');
  if (!doc || !Array.isArray(doc.dispositions)) { errs.push('dispositions: no dispositions array'); return errs; }
  doc.dispositions.forEach((d, i) => {
    for (const k of ['package', 'advisory']) if (!d || typeof d[k] !== 'string' || !d[k]) errs.push(`dispositions[${i}]: no ${k}`);
    if (!d || !['high', 'critical'].includes(d.severity)) errs.push(`dispositions[${i}]: severity must be high or critical`);
    if (!d || typeof d.reason !== 'string' || d.reason.trim().length < 10) errs.push(`dispositions[${i}]: no reason`);
  });
  return errs;
}

/** Audit is required: an error is UNKNOWN (incomplete); a high/critical advisory without a disposition blocks. */
function auditDecision(audit, dispositions) {
  const failures = [], incomplete = [], attention = [];
  if (!audit) { incomplete.push('npm audit: not recorded'); return { failures, incomplete, attention }; }
  const disp = Array.isArray(dispositions) ? dispositions : [];
  for (const d of AUDIT_DIRS) {
    const a = audit[d];
    if (!a) { incomplete.push(`npm audit (${d}): not recorded`); continue; }
    if (a.error) { incomplete.push(`npm audit (${d}): unknown (audit error: ${a.error})`); continue; }
    const c = a.counts || {};
    const advisories = a.advisories || [];
    for (const adv of advisories) {
      const hit = disp.find((x) => x.package === adv.package && (x.advisory === adv.id || (adv.url && x.advisory === adv.url)));
      if (hit) attention.push(`npm audit (${d}): ${adv.severity} ${adv.id} in ${adv.package}: dispositioned: ${hit.reason}${hit.approved_by ? ` (approved by ${hit.approved_by})` : ''}`);
      else failures.push(`npm audit (${d}): ${adv.severity} ${adv.id} in ${adv.package} (${adv.title || adv.url || 'advisory'}) has no disposition in scripts/candidate-allowlists/npm-advisories.v1.json`);
    }
    if ((c.high || 0) + (c.critical || 0) > 0 && !advisories.length) failures.push(`npm audit (${d}): ${c.high || 0} high / ${c.critical || 0} critical without advisory ids (cannot be dispositioned)`);
    const lower = ['moderate', 'low', 'info'].filter((k) => c[k]);
    if (lower.length) attention.push(`npm audit (${d}): lower-severity findings recorded (${lower.map((k) => `${k} ${c[k]}`).join(', ')}): ${(a.packages || []).join(', ')}`);
  }
  return { failures, incomplete, attention };
}

// ── correction 4: cleanup ─────────────────────────────────────────────────────────────────────────────────────

function jsonLines(text) {
  return String(text || '').split('\n').filter((l) => l.trim()).map((l) => { try { return JSON.parse(l); } catch { return { unparsed: l }; } });
}
const labelsOf = (o) => Object.fromEntries(String(o.Labels || '').split(',').filter(Boolean).map((kv) => { const i = kv.indexOf('='); return i < 0 ? [kv, ''] : [kv.slice(0, i), kv.slice(i + 1)]; }));
const isRunResource = (o) => { const l = labelsOf(o); return 'qb.run' in l || 'qb.role' in l; };
const namesOf = (o) => String(o.Names || o.Name || '').split(',').map((n) => n.replace(/^\//, '')).filter(Boolean);

/**
 * What must be gone after a job: QB run containers / volumes / networks (labels qb.run, qb.role), the exact OOM probe
 * container (by the name the probe recorded, or any qb.qualification label), and every test auth volume
 * (qb-test-auth-*, label qb.auth, or the real qb-claude-auth, which a credential-free runner must never have).
 * Unrelated resources (default networks, buildx state, other images' containers) are not ours to delete.
 */
function cleanupState(psText, volText, netText, opts = {}) {
  const probeNames = (opts.probeNames || []).map((s) => String(s).trim()).filter(Boolean);
  const ps = jsonLines(psText), vols = jsonLines(volText), nets = jsonLines(netText);
  const unparsed = [...ps, ...vols, ...nets].filter((o) => o.unparsed);
  const isProbe = (o) => 'qb.qualification' in labelsOf(o) || namesOf(o).some((n) => probeNames.includes(n));
  const isAuth = (o) => 'qb.auth' in labelsOf(o) || /^qb-test-auth-/.test(o.Name || '') || o.Name === 'qb-claude-auth';
  const r = {
    run_containers: ps.filter((o) => !o.unparsed && isRunResource(o) && !isProbe(o)).map((o) => ({ ID: o.ID, Names: o.Names, State: o.State, Labels: o.Labels })),
    run_volumes: vols.filter((o) => !o.unparsed && isRunResource(o) && !isAuth(o)).map((o) => ({ Name: o.Name, Labels: o.Labels })),
    run_networks: nets.filter((o) => !o.unparsed && isRunResource(o)).map((o) => ({ Name: o.Name, Labels: o.Labels })),
    probe_containers: ps.filter((o) => !o.unparsed && isProbe(o)).map((o) => ({ ID: o.ID, Names: o.Names, State: o.State, Labels: o.Labels })),
    test_auth_volumes: vols.filter((o) => !o.unparsed && isAuth(o)).map((o) => o.Name),
    probe_names: probeNames, probe_checked: probeNames.length > 0,
    containers_total: ps.length, unparsed: unparsed.length,
  };
  r.ok = r.probe_checked && !r.run_containers.length && !r.run_volumes.length && !r.run_networks.length
    && !r.probe_containers.length && !r.test_auth_volumes.length && !r.unparsed;
  return r;
}

const CLEANUP_LISTINGS = ['docker-ps.jsonl', 'docker-volumes.jsonl', 'docker-networks.jsonl'];
function cleanupFromRaw(raw) {
  raw = raw || {};
  const probeNames = String(raw['probe-names.txt'] || '').split('\n').filter((l) => l.trim());
  const r = cleanupState(raw['docker-ps.jsonl'], raw['docker-volumes.jsonl'], raw['docker-networks.jsonl'], { probeNames });
  const missing = CLEANUP_LISTINGS.filter((f) => raw[f] == null);
  if (missing.length) { r.ok = false; r.error = `missing (Docker unreachable?): ${missing.join(', ')}`; }
  return r;
}

function stepResult(steps) {
  const entries = Object.entries(steps || {});
  const ok = (v) => v === 0 || v === 'success';
  return { status: entries.length && entries.every(([, v]) => ok(v)) ? 'pass' : 'fail', steps: Object.fromEntries(entries) };
}

// ── E5: skips / TODOs ─────────────────────────────────────────────────────────────────────────────────────────

function validateSkipAllowlist(doc) {
  const errs = [];
  if (!doc || !Number.isInteger(doc.version) || doc.version < 1) errs.push('allowlist: no integer version');
  if (!doc || !Array.isArray(doc.entries)) { errs.push('allowlist: no entries array'); return errs; }
  doc.entries.forEach((e, i) => {
    const at = `allowlist entries[${i}] (${e && e.name})`;
    if (!e || !['skip', 'todo'].includes(e.kind)) errs.push(`${at}: kind must be skip or todo`);
    if (!e || typeof e.name !== 'string' || !e.name) errs.push(`${at}: no name`);
    if (!e || typeof e.why !== 'string' || e.why.trim().length < 10) errs.push(`${at}: no reason (why)`);
    try { new RegExp(e && e.reason_match); if (typeof (e && e.reason_match) !== 'string') throw new Error('x'); } catch { errs.push(`${at}: reason_match is not a valid regular expression`); }
    if (!e || !Array.isArray(e.suites) || !e.suites.length) errs.push(`${at}: no suites`);
    for (const s of [...((e && e.suites) || []), ...((e && e.required_in) || [])]) if (!UNIT_CONTEXT_RE.test(s)) errs.push(`${at}: ${s} is not a unit suite (integration / daemon skips are never allowlisted)`);
  });
  return errs;
}

const reasonMatches = (e, reason) => { try { return new RegExp(e.reason_match).test(reason == null ? '' : String(reason)); } catch { return false; } };

/** One suite's skips / TODOs against the allowlist; allowlisted entries with required_in must have passed there. */
function skipPolicy(tap, context, allowlist, tapsByContext) {
  const entries = (allowlist && Array.isArray(allowlist.entries)) ? allowlist.entries : [];
  const unitSuite = UNIT_CONTEXT_RE.test(context);
  const res = { ok: false, allowed: [], unexpected: [], unmet: [], unnamed: [] };
  for (const kind of ['skip', 'todo']) {
    const list = (kind === 'skip' ? tap.skipped_tests : tap.todo_tests) || [];
    const count = Number(kind === 'skip' ? tap.skipped : tap.todo) || 0;
    if (count > list.length) res.unnamed.push(`${count - list.length} ${kind}(s) counted but not named`);
    for (const x of list) {
      const e = unitSuite && entries.find((y) => y.kind === kind && y.name === x.name && (y.suites || []).includes(context) && reasonMatches(y, x.reason));
      if (!e) { res.unexpected.push({ kind, name: x.name, reason: x.reason }); continue; }
      res.allowed.push({ kind, name: x.name, reason: x.reason, why: e.why, required_in: e.required_in || [] });
      for (const rc of e.required_in || []) {
        const t = (tapsByContext || {})[rc];
        if (!t || !(t.passed_tests || []).includes(x.name)) res.unmet.push({ kind, name: x.name, required_in: rc });
      }
    }
  }
  res.ok = !res.unexpected.length && !res.unmet.length && !res.unnamed.length;
  return res;
}

/** E5 for one suite's TAP, as messages: the ONE place both qualification (assembleReport) and PR CI (e5Gate) judge skips. */
function e5Messages(ctx, tap, allowlist, tapsByContext) {
  const failures = [], attention = [];
  const pol = skipPolicy(tap, ctx, allowlist, tapsByContext);
  for (const x of pol.unexpected) failures.push(`job ${ctx}: ${x.kind} not on the allowlist (E5): ${x.name}${x.reason ? ` (${x.reason})` : ''}`);
  for (const x of pol.unmet) failures.push(`job ${ctx}: allowlisted ${x.kind} "${x.name}" must run and pass in ${x.required_in}: it did not`);
  for (const x of pol.unnamed) failures.push(`job ${ctx}: ${x}`);
  for (const x of pol.allowed) attention.push(`job ${ctx}: allowlisted ${x.kind}: ${x.name}${x.reason ? ` (${x.reason})` : ''}: ${x.why}${x.required_in.length ? `; ran in ${x.required_in.join(', ')}` : ''}`);
  return { failures, attention };
}

/**
 * KAN-44 B: E5 in ordinary PR CI. `taps` maps each of E5_CONTEXTS to its parsed TAP (parseTap), or null when the file
 * was missing or unreadable. Every context is required; missing or incomplete TAP is a failure, never a pass.
 */
function e5Gate(taps, allowlist) {
  const failures = [], attention = [];
  for (const e of validateSkipAllowlist(allowlist)) failures.push(`skip allowlist: ${e}`);
  const present = {};
  for (const ctx of E5_CONTEXTS) {
    const t = (taps || {})[ctx];
    if (!t) { failures.push(`job ${ctx}: no test results (TAP missing or unreadable)`); continue; }
    if (!t.complete) { failures.push(`job ${ctx}: TAP incomplete (no totals: crashed, cancelled or truncated)`); continue; }
    present[ctx] = t;
  }
  for (const [ctx, t] of Object.entries(present)) {
    const m = e5Messages(ctx, t, allowlist, present);
    failures.push(...m.failures); attention.push(...m.attention);
  }
  return { ok: !failures.length, failures, attention };
}

// ── correction 2: execution evidence ──────────────────────────────────────────────────────────────────────────

/** JSON lines of scripts/candidate-test-reporter.mjs → per-file counts and named skips / TODOs / failures. */
function summarizeEvents(text) {
  const out = { complete: false, events: 0, unparsed: 0, files: {} };
  for (const line of String(text || '').split('\n')) {
    if (!line.trim()) continue;
    let o;
    try { o = JSON.parse(line); } catch { out.unparsed++; continue; }
    if (o.t === 'end') { out.complete = true; continue; }
    if (o.t !== 'test:pass' && o.t !== 'test:fail') continue;
    out.events++;
    const key = o.file || '<unknown>';
    const f = out.files[key] || (out.files[key] = { counts: { pass: 0, fail: 0, cancelled: 0, skip: 0, todo: 0 }, skipped: [], todos: [], failed: [] });
    if (o.skip !== undefined) { f.counts.skip++; f.skipped.push({ name: o.name, reason: o.skip }); }
    else if (o.todo !== undefined) { f.counts.todo++; f.todos.push({ name: o.name, reason: o.todo }); }
    else if (o.t === 'test:fail') {
      if (o.failureType === 'cancelledByParent') f.counts.cancelled++; else f.counts.fail++;
      f.failed.push({ name: o.name, failureType: o.failureType || null });
    } else if (o.type !== 'suite') f.counts.pass++;
  }
  if (out.unparsed) out.complete = false;
  return out;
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

/** The suite contexts in which a required file must have run and passed. */
function contextsFor(file) {
  if (file.startsWith('test/unit/')) return UNIT_CONTEXTS;
  if (file.startsWith('test/integration/')) return ['integration/integration'];
  if (file.startsWith('test/daemon/')) return ['integration/daemon'];
  return [];
}

/**
 * Every named regression file must be present AND have run with at least one passing test, no failure, no
 * cancellation, no TODO, and no skip, in every context that runs its suite. The one exception: a skip matching an
 * allowlist entry (same file, name, suite, reason) whose required_in suites show that test passing.
 */
function regressionCoverage(files, execution, taps, allowlist) {
  const set = new Set(files || []);
  const entries = (allowlist && Array.isArray(allowlist.entries)) ? allowlist.entries : [];
  const groups = {}, incomplete = new Set();
  for (const [name, g] of Object.entries(REGRESSION_GROUPS)) {
    const present = [...new Set([...g.required.filter((f) => set.has(f)), ...(g.pattern ? [...set].filter((f) => g.pattern.test(f)) : [])])].sort();
    const missing = g.required.filter((f) => !set.has(f));
    if (g.min && present.length < g.min) missing.push(`at least ${g.min} file matching ${g.pattern}`);
    const notRun = [], failed = [], skipped = [];
    let partial = false;
    for (const file of present) {
      for (const ctx of contextsFor(file)) {
        const s = (execution || {})[ctx];
        if (!s || !s.complete) { incomplete.add(`no complete execution evidence for ${ctx}`); partial = true; continue; }
        const f = s.files[file];
        if (!f || !f.counts.pass) { notRun.push({ file, context: ctx }); if (!f) continue; }
        for (const x of f.failed) failed.push({ file, context: ctx, name: x.name, failureType: x.failureType });
        for (const x of f.todos) skipped.push({ file, context: ctx, name: x.name, kind: 'todo', reason: x.reason });
        for (const x of f.skipped) {
          const e = entries.find((y) => y.kind === 'skip' && y.name === x.name && (!y.file || y.file === file) && (y.suites || []).includes(ctx)
            && reasonMatches(y, x.reason) && Array.isArray(y.required_in) && y.required_in.length);
          const unmet = e ? e.required_in.filter((rc) => !((taps || {})[rc] && (taps[rc].passed_tests || []).includes(x.name))) : null;
          if (!e || unmet.length) skipped.push({ file, context: ctx, name: x.name, kind: 'skip', reason: x.reason, ...(e ? { unmet_required_in: unmet } : {}) });
        }
      }
    }
    groups[name] = { present, missing, not_run: notRun, failed, skipped, ok: !missing.length && !notRun.length && !failed.length && !skipped.length && !partial };
  }
  return { ok: Object.values(groups).every((g) => g.ok) && !incomplete.size, groups, incomplete: [...incomplete] };
}

// ── correction 3: image identity ──────────────────────────────────────────────────────────────────────────────

/** The last FROM's image reference of a Dockerfile (the final stage's base); null if ARG-based or absent. */
function dockerfileBase(text) {
  const froms = String(text || '').split('\n').map((l) => /^\s*FROM\s+(.+?)\s*$/i.exec(l)).filter(Boolean);
  if (!froms.length) return null;
  const toks = froms[froms.length - 1][1].split(/\s+/).filter((t) => !t.startsWith('--'));
  const ref = toks[0];
  return !ref || ref.includes('$') ? null : ref;
}

/**
 * KAN-44 11132: parse an image reference into { repo, tag, digest }, repo canonical (Docker Hub equivalents only:
 * docker.io/, index.docker.io/, and library/ for a one-component name; any other registry host, with its port and
 * namespace, is kept as written). Only the tag on the final path component is stripped. null when malformed.
 */
const HUB_HOSTS = new Set(['docker.io', 'index.docker.io', 'registry-1.docker.io']);
const PATH_COMPONENT = /^[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*$/;
const HOST_COMPONENT = /^(?:localhost|[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+|[a-zA-Z0-9-]+)(?::[0-9]+)?$/;
function parseImageRef(ref) {
  if (typeof ref !== 'string' || !ref || /\s/.test(ref)) return null;
  const at = ref.split('@');
  if (at.length > 2) return null;
  const digest = at.length === 2 ? at[1] : null;
  if (digest !== null && !/^sha256:[0-9a-f]{64}$/.test(digest)) return null;
  const parts = at[0].split('/');
  const last = parts[parts.length - 1];
  const colon = last.indexOf(':');
  let tag = null;
  if (colon >= 0) {
    tag = last.slice(colon + 1);
    if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/.test(tag)) return null;
    parts[parts.length - 1] = last.slice(0, colon);
  }
  let host = null;
  if (parts.length > 1 && (parts[0] === 'localhost' || parts[0].includes('.') || parts[0].includes(':'))) {
    host = parts.shift();
    if (!HOST_COMPONENT.test(host)) return null;
  }
  if (!parts.length || !parts.every((c) => PATH_COMPONENT.test(c))) return null;
  if (host && HUB_HOSTS.has(host)) host = null;
  if (!host && parts.length === 1) parts.unshift('library');
  return { repo: `${host || 'docker.io'}/${parts.join('/')}`, tag, digest };
}

function findImage(list, ref) {
  if (typeof ref === 'string' && ref.includes('@')) {
    // KAN-44 11132: a digest reference matches only RepoDigests with the exact repository and the full digest.
    // No fallback to tags, no digest-only match across repositories.
    const want = parseImageRef(ref);
    if (!want || !want.digest) return null;
    return (Array.isArray(list) ? list : []).find((o) => o && Array.isArray(o.RepoDigests) && o.RepoDigests.some((d) => {
      const got = parseImageRef(d);
      return Boolean(got) && got.digest === want.digest && got.repo === want.repo;
    })) || null;
  }
  const want = new Set([ref, `${ref}:latest`, `docker.io/${ref}`, `docker.io/library/${ref}`]);
  return (Array.isArray(list) ? list : []).find((o) => o && (o.RepoTags || []).some((t) => want.has(t))) || null;
}

/**
 * KAN-44 11132 item 6: the node base as recorded from run 49632159513's artifacts (index digest, platform, image ID).
 * A later run that differs gets a non-failing drift note; the platform manifest digest stays unverified.
 */
const RECORDED_BASES = {
  'node:24-bookworm-slim': { index: 'node@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8', platform: 'linux/amd64',
    id: 'sha256:171871cd5a058e209fa2aa446dd48b41e2eeb0f86e81b9f5b2b1d22c65192670', source: 'KAN-44 11132' },
};
const platformOf = (o) => (o && o.Os && o.Architecture ? `${o.Os}/${o.Architecture}${o.Variant ? `/${o.Variant}` : ''}` : null);
function baseDrift(ref, base) {
  const rec = Object.prototype.hasOwnProperty.call(RECORDED_BASES, ref) ? RECORDED_BASES[ref] : null;
  if (!rec || !base) return [];
  const notes = [];
  const digests = Array.isArray(base.RepoDigests) ? base.RepoDigests : [];
  if (!digests.includes(rec.index)) notes.push(`${ref}: index digest drift from ${rec.source} (${rec.index} -> ${digests.join(', ') || 'none'})`);
  if (platformOf(base) !== rec.platform) notes.push(`${ref}: platform drift from ${rec.source} (${rec.platform} -> ${platformOf(base) || 'unknown'})`);
  if (base.Id !== rec.id) notes.push(`${ref}: image ID drift from ${rec.source} (${rec.id} -> ${base.Id || 'none'})`);
  return notes;
}

/**
 * KAN-44 11134: the inspect Descriptor, recorded as-is but scoped (mediaType, digest, size, platform), or null.
 * It may describe an index or manifest list, so it is never itself treated as the platform manifest.
 */
const IMAGE_MANIFEST_TYPES = new Set(['application/vnd.oci.image.manifest.v1+json', 'application/vnd.docker.distribution.manifest.v2+json']);
const DIGEST_RE = /^sha256:[a-f0-9]{64}$/;
const isObj = (o) => Boolean(o) && typeof o === 'object' && !Array.isArray(o);
function rawDescriptor(base) {
  const d = base && base.Descriptor;
  if (!isObj(d)) return null;
  const p = isObj(d.platform) ? d.platform : null;
  return { mediaType: typeof d.mediaType === 'string' ? d.mediaType : null, digest: typeof d.digest === 'string' ? d.digest : null,
    size: Number.isSafeInteger(d.size) ? d.size : null,
    platform: p ? Object.fromEntries(['os', 'architecture', 'variant'].filter((k) => typeof p[k] === 'string').map((k) => [k, p[k]])) : null };
}
/**
 * The platform manifest digest only when the Descriptor is a known image-manifest media type, the digest is a
 * valid sha256, its platform (os/architecture/variant) matches the inspected image, and it is not one of the
 * image's RepoDigests (which name the index). Otherwise null: index, list, unknown or insufficient evidence.
 */
function platformManifestDigest(base) {
  const d = rawDescriptor(base);
  if (!d || !IMAGE_MANIFEST_TYPES.has(d.mediaType) || !DIGEST_RE.test(d.digest || '') || !d.platform) return null;
  const p = d.platform;
  if (!p.os || !p.architecture) return null;
  const desc = `${p.os}/${p.architecture}${p.variant ? `/${p.variant}` : ''}`;
  if (!platformOf(base) || desc !== platformOf(base)) return null;
  if (!Array.isArray(base.RepoDigests) || base.RepoDigests.some((r) => typeof r === 'string' && r.endsWith(`@${d.digest}`))) return null;
  return d.digest;
}

/**
 * pairs [{ built, base }] against `docker image inspect` output after the job (and of the bases before any build):
 * the built image must exist (Id), the base must exist with a registry digest, the built image's layers must start
 * with the base's layers (it was built on that base), and the base must be the one pulled before the build.
 */
function imageIdentity(pairs, inspect, before) {
  const images = (Array.isArray(pairs) ? pairs : []).map((p) => {
    const built = findImage(inspect, p.built), base = findImage(inspect, p.base), pre = findImage(before, p.base);
    const problems = [];
    if (typeof p.base === 'string' && p.base.includes('@') && !parseImageRef(p.base)) problems.push(`base reference ${JSON.stringify(p.base)} is malformed`);
    else if (typeof p.base !== 'string' || !p.base) problems.push(`base reference ${JSON.stringify(p.base)} is malformed`);
    if (!built || !built.Id) problems.push(`built image ${p.built} not found`);
    if (!base || !base.Id) problems.push(`base image ${p.base} not found`);
    if (base && base.RepoDigests != null && !Array.isArray(base.RepoDigests)) problems.push(`base image ${p.base} has malformed RepoDigests`);
    else if (base && !(base.RepoDigests || []).length) problems.push(`base image ${p.base} has no registry digest`);
    if (built && base) {
      const bl = (base.RootFS && base.RootFS.Layers) || [], tl = (built.RootFS && built.RootFS.Layers) || [];
      if (!bl.length || bl.length > tl.length || bl.some((l, i) => tl[i] !== l)) problems.push(`${p.built} is not built on ${p.base} (base layers are not a prefix of its layers)`);
    }
    if (!pre) problems.push(`no record of ${p.base} before the build`);
    else if (base && pre.Id !== base.Id) problems.push(`${p.base} changed during the job (${pre.Id} -> ${base.Id})`);
    return { built: p.built, built_id: built ? built.Id : null, base: p.base, base_id: base ? base.Id : null,
      base_repo_digests: base && Array.isArray(base.RepoDigests) ? base.RepoDigests : [],
      // KAN-44 11132 item 6: platform and (only when inspect already carries it) the platform manifest digest.
      base_platform: platformOf(base), base_descriptor: rawDescriptor(base), base_manifest_digest: platformManifestDigest(base),
      notes: baseDrift(p.base, base), ok: !problems.length, problems };
  });
  return { ok: images.length > 0 && images.every((i) => i.ok), images };
}

// ── correction 5 / E7: tracked cleanliness, the benchmark output exception ────────────────────────────────────

/** `git status --porcelain=v1 -z` → [{ xy, path, orig }]. */
function parsePorcelainZ(text) {
  const toks = String(text || '').split('\0');
  const out = [];
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (!t || t.length < 4) continue;
    const xy = t.slice(0, 2), p = t.slice(3);
    let orig = null;
    if (xy[0] === 'R' || xy[0] === 'C') orig = toks[++i] || null;
    out.push({ xy, path: p, orig });
  }
  return out;
}

const PROTECTED_UNTRACKED = /(^|\/)(package\.json|package-lock\.json|npm-shrinkwrap\.json)$|^bench\/specs\//;

/** Any tracked change, or a new lockfile / package.json / spec, not in the allowance is unexplained. */
function treeState(entries, allow) {
  const allowSet = new Set(allow || []);
  const tracked = [], untracked = [];
  for (const e of entries || []) {
    if (e.xy === '??') untracked.push(e.path);
    else if (e.xy !== '!!') { tracked.push(e.path); if (e.orig) tracked.push(e.orig); }
  }
  const unexplained = [...tracked.filter((p) => !allowSet.has(p)), ...untracked.filter((p) => PROTECTED_UNTRACKED.test(p) && !allowSet.has(p))];
  return { ok: !unexplained.length, tracked_changes: tracked, untracked, unexplained: [...new Set(unexplained)], allowed: tracked.filter((p) => allowSet.has(p)) };
}

function benchPre({ tracked, lock_ids, expected }) {
  const problems = [];
  const t = new Set(tracked || []), x = new Set(expected || []), l = new Set((lock_ids || []).map((id) => `bench/specs/${id}.draft.json`));
  if (!x.size) problems.push('the allowance lists no drafts');
  for (const p of t) if (!x.has(p)) problems.push(`tracked draft not in the allowance: ${p}`);
  for (const p of x) if (!t.has(p)) problems.push(`allowed draft is not tracked: ${p}`);
  for (const p of x) if (!l.has(p)) problems.push(`allowed draft has no frozen task in bench/specs.lock.json: ${p}`);
  for (const p of l) if (!x.has(p)) problems.push(`frozen task has no allowed draft: ${p}`);
  return { ok: !problems.length, problems };
}

function benchPost({ pre, drafts_after, frozen_after, entries }) {
  const problems = [];
  if (!pre || pre.ok !== true) problems.push('the pre-removal check did not pass');
  const expected = (pre && pre.expected) || [];
  const frozenBefore = (pre && pre.frozen) || {};
  const frozenChanged = Object.keys(frozenBefore).filter((k) => !frozenBefore[k] || (frozen_after || {})[k] !== frozenBefore[k]);
  const missingDrafts = expected.filter((p) => !(drafts_after || {})[p]);
  const tree = treeState(entries, expected);
  const generated = Object.fromEntries(Object.entries(drafts_after || {}).filter(([, v]) => v));
  const changedVsCommitted = expected.filter((p) => generated[p] && ((pre && pre.drafts_before) || {})[p] !== generated[p]);
  return { ok: !problems.length && !frozenChanged.length && !missingDrafts.length && tree.ok, problems, frozen_changed: frozenChanged,
    missing_drafts: missingDrafts, unexplained: tree.unexplained, untracked: tree.untracked, generated, changed_vs_committed: changedVsCommitted };
}

// ── E6: action pins ───────────────────────────────────────────────────────────────────────────────────────────

function actionPins(text) {
  const actions = [];
  for (const l of String(text || '').split('\n')) {
    const m = /^\s*(?:-\s+)?uses:\s*(\S+)(.*)$/.exec(l);
    if (!m) continue;
    const [action, ref] = m[1].split('@');
    const v = /#\s*(v\d+\.\d+\.\d+)\s*$/.exec(m[2]);
    const full = /^[0-9a-f]{40}$/.test(ref || '');
    actions.push({ uses: m[1], action, sha: full ? ref : null, version: v ? v[1] : null, pinned: full && !!v });
  }
  return { ok: actions.length > 0 && actions.every((a) => a.pinned), actions };
}

// ── the report ────────────────────────────────────────────────────────────────────────────────────────────────

const EXPECTED_JOBS = [
  ['preflight', [], {}], ['unit-node20', ['unit'], { install: true }], ['unit-node22', ['unit'], { install: true }], ['unit-node24', ['unit'], { install: true }],
  ['offline-container', ['unit-offline'], {}], ['integration', ['integration', 'daemon'], { install: true }],
  ['bench', [], { install: true }], ['onboarding', [], { install: true }], ['audit-docs', [], {}],
];
const EXECUTION_LABELS = new Set(['unit', 'integration', 'daemon']);

function loadAllowlistFile(name) {
  try { return JSON.parse(fs.readFileSync(path.join(ALLOWLIST_DIR, name), 'utf8')); } catch { return null; }
}

/** One verdict over every job's evidence: failures → fail; missing evidence → incomplete; attention → recorded. */
function assembleReport(jobs, meta) {
  meta = meta || {};
  const failures = [], incomplete = [], attention = [];
  const totals = { tests: 0, pass: 0, fail: 0, cancelled: 0, skipped: 0, todo: 0 };
  const sha = meta.candidate_sha;
  const allow = meta.allowlist || loadAllowlistFile(SKIP_ALLOWLIST_FILE);
  for (const e of validateSkipAllowlist(allow)) failures.push(`skip allowlist: ${e}`);
  const dispDoc = meta.dispositions ? { version: 1, dispositions: meta.dispositions } : loadAllowlistFile('npm-advisories.v1.json');
  for (const e of validateDispositions(dispDoc)) failures.push(`advisory dispositions: ${e}`);
  if (!checkSha(sha).ok) failures.push(`candidate: ${checkSha(sha).reason}`);
  if (String(meta.run_attempt || '1') !== '1') failures.push(`run attempt ${meta.run_attempt}: a re-run is a retry and is not accepted. A new dispatch after a failure needs diagnosis and approval first, and this failed result stands.`);
  for (const [job, result] of Object.entries(meta.job_results || {})) if (result !== 'success') failures.push(`job ${job}: result ${result}`);
  if (!meta.actions) incomplete.push('action pins: not recorded (E6)');
  else for (const a of meta.actions.actions || []) if (!a.pinned) failures.push(`action not pinned to a full commit SHA with a # vX.Y.Z comment (E6): ${a.uses || a.action}`);
  if (meta.actions && !(meta.actions.actions || []).length) failures.push('action pins: no actions found in the workflow (E6)');

  const byName = Object.fromEntries((jobs || []).map((j) => [j.name, j]));
  const tapsByContext = {}, execution = {};
  for (const [name, labels] of EXPECTED_JOBS) {
    const j = byName[name];
    if (!j) continue;
    for (const l of labels) {
      if ((j.taps || {})[l]) tapsByContext[`${name}/${l}`] = j.taps[l];
      if ((j.tests || {})[l]) execution[`${name}/${l}`] = j.tests[l];
    }
  }
  const sources = new Map(), archives = new Set(), workflowHeads = new Set();
  const summary = [];
  for (const [name, labels, spec] of EXPECTED_JOBS) {
    const j = byName[name];
    if (!j) { failures.push(`job ${name}: no evidence (did not run, or did not upload)`); summary.push({ name, missing: true }); continue; }
    const co = j.checkout || {};
    if (co.head !== sha) failures.push(`job ${name}: tested HEAD ${co.head || 'unknown'}, not the candidate ${sha}`);
    if (co.clean !== true) failures.push(`job ${name}: the checkout was not clean before the run`);
    const src = co.source && co.source.sha256;
    if (!src) failures.push(`job ${name}: no source content digest`);
    else sources.set(src, [...(sources.get(src) || []), name]);
    if (co.git_archive_sha256) archives.add(co.git_archive_sha256);
    const wf = j.workflow && j.workflow.qual_head;
    if (!wf) incomplete.push(`job ${name}: no workflow commit recorded (E6)`);
    else {
      workflowHeads.add(wf);
      if (meta.workflow_sha && wf !== meta.workflow_sha) failures.push(`job ${name}: judged with workflow commit ${wf}, not the dispatched workflow commit ${meta.workflow_sha}`);
    }
    const hb = j.host_before || {};
    if (hb.ok !== true) failures.push(`job ${name}: host does not qualify (C2): ${(hb.checks || []).filter((c) => !c.ok).map((c) => `${c.id}=${JSON.stringify(c.value)}`).join(', ') || 'no host evidence'}`);
    const sec = securityUnchanged(hb.security, (j.host_after || {}).security);
    if (sec.changed.length) failures.push(`job ${name}: security settings changed during the job: ${sec.changed.join(', ')}`);
    if (sec.incomplete.length) incomplete.push(`job ${name}: security reading incomplete (required evidence unavailable before or after): ${sec.incomplete.join(', ')}`);
    const taps = {};
    for (const l of labels) {
      const ctx = `${name}/${l}`;
      const t = (j.taps || {})[l];
      if (EXECUTION_LABELS.has(l) && !(j.tests || {})[l]) incomplete.push(`job ${ctx}: no execution evidence (per-file test events)`);
      if (!t) { failures.push(`job ${ctx}: no test results (TAP missing)`); continue; }
      taps[l] = { tests: t.tests, pass: t.pass, fail: t.fail, cancelled: t.cancelled, skipped: t.skipped, todo: t.todo };
      if (!t.complete) { failures.push(`job ${ctx}: TAP incomplete (no totals: crashed, cancelled or truncated)`); continue; }
      for (const k of Object.keys(totals)) totals[k] += t[k] || 0;
      if (!(t.tests > 0)) failures.push(`job ${ctx}: ran no tests`);
      if (t.fail > 0) failures.push(`job ${ctx}: ${t.fail} failed: ${t.failed_tests.map((x) => x.name).slice(0, 10).join('; ')}`);
      if (t.cancelled > 0) failures.push(`job ${ctx}: ${t.cancelled} cancelled`);
      const e5 = e5Messages(ctx, t, allow, tapsByContext);
      failures.push(...e5.failures); attention.push(...e5.attention);
    }
    const cl = j.cleanup;
    if (!cl) incomplete.push(`job ${name}: no cleanup evidence (unresolved)`);
    else if (cl.error) incomplete.push(`job ${name}: cleanup unresolved: ${cl.error}`);
    else if (!cl.probe_checked) incomplete.push(`job ${name}: cleanup did not check the OOM probe container by name (unresolved)`);
    else if (!cl.ok) {
      failures.push(`job ${name}: cleanup: leftover state: ${(cl.run_containers || []).length} run container(s), ${(cl.run_volumes || []).length} run volume(s), `
        + `${(cl.run_networks || []).length} run network(s); OOM probe: ${(cl.probe_containers || []).map((c) => c.Names || c.ID).join(', ') || 'removed'}; `
        + `test auth volume(s): ${(cl.test_auth_volumes || []).join(', ') || 'none'}${cl.unparsed ? `; ${cl.unparsed} unparsed listing line(s)` : ''}`);
    }
    const tree = j.tree || {};
    if (!tree.final) incomplete.push(`job ${name}: no final tree check (tracked cleanliness at the end of the job)`);
    else {
      if (!tree.final.ok) failures.push(`job ${name}: tracked files changed during the job (unexplained): ${(tree.final.unexplained || []).join(', ')}`);
      if ((tree.final.untracked || []).length) attention.push(`job ${name}: untracked files at the end (recorded): ${tree.final.untracked.slice(0, 20).join(', ')}`);
    }
    if (spec.install) {
      if (!tree.install) incomplete.push(`job ${name}: no post-install tree check (install)`);
      else if (!tree.install.ok) failures.push(`job ${name}: npm ci changed tracked files: ${(tree.install.unexplained || []).join(', ')}`);
    }
    summary.push({ name, head: co.head, clean: co.clean, workflow_sha: wf || null, source_sha256: src || null, host_ok: hb.ok === true, host: hb.facts || null,
      security_unchanged: sec.ok, taps, cleanup_ok: !!cl && cl.ok === true, tree_ok: !!tree.final && tree.final.ok === true && (!spec.install || (!!tree.install && tree.install.ok === true)) });
  }
  if (sources.size > 1) failures.push(`source content digest differs between jobs: ${[...sources].map(([s, n]) => `${s.slice(0, 12)} (${n.join(', ')})`).join(' vs ')}`);
  if (archives.size > 1) attention.push(`git archive sha256 differs between runners (git version?): ${[...archives].map((s) => s.slice(0, 12)).join(', ')}`);
  if (workflowHeads.size > 1) failures.push(`jobs were judged with different workflow commits: ${[...workflowHeads].join(', ')}`);

  const ex = (n) => ((byName[n] || {}).extra || {});
  const imgCheck = (n) => {
    const im = ex(n).images;
    if (!im) incomplete.push(`${n}: no image identity recorded (built + base)`);
    else if (!im.ok) failures.push(`${n}: built/base image identity not usable: ${(im.images || []).flatMap((i) => i.problems || []).join('; ') || 'no images'}`);
    if (im) for (const i of im.images || []) for (const note of i.notes || []) attention.push(`${n}: ${note} (note only, KAN-44 11132)`);
  };
  const off = ex('offline-container').offline;
  if (byName['offline-container']) {
    if (!off || !off.probe || off.probe.established !== true) failures.push('offline-container: the offline sandbox was not established (probe missing or rejected)');
    if (!off || !off.snapshot || !off.snapshot.sha256) incomplete.push('offline-container: no content hash of the offline snapshot (snapshot identity)');
    if (!off || !off.manifest || !off.manifest.sha256) incomplete.push('offline-container: no offline snapshot manifest (snapshot identity)');
    else if (off.manifest.head !== sha) failures.push(`offline-container: the offline snapshot manifest is of HEAD ${off.manifest.head}, not the candidate`);
    imgCheck('offline-container');
  }
  if (byName.integration) imgCheck('integration');
  if (byName.bench) {
    const b = ex('bench');
    if ((b.bench || {}).status !== 'pass') failures.push('bench: the deterministic benchmark reproduction did not pass');
    if (!b.bench_pre) incomplete.push('bench: no record of the tracked drafts before removal (E7)');
    else if (!b.bench_pre.ok) failures.push(`bench: the tracked draft list differs from the allowance / lock (E7); nothing was removed: ${(b.bench_pre.problems || []).join('; ')}`);
    if (!b.bench_post) incomplete.push('bench: no post-run mutation record (E7)');
    else if (!b.bench_post.ok) failures.push(`bench: unexplained mutation after the reproduction (E7): ${[...(b.bench_post.problems || []), ...(b.bench_post.unexplained || []), ...(b.bench_post.frozen_changed || []).map((f) => `frozen ${f} changed`), ...(b.bench_post.missing_drafts || []).map((f) => `${f} not regenerated`)].join('; ')}`);
  }
  if (byName.onboarding && (ex('onboarding').onboarding || {}).status !== 'pass') failures.push('onboarding: the dry-run route rehearsal did not pass');
  let regressions = null;
  if (byName.preflight) {
    if (!Array.isArray(ex('preflight').files)) incomplete.push('regressions: no tracked file list from preflight');
    else {
      regressions = regressionCoverage(ex('preflight').files, execution, tapsByContext, allow);
      for (const [g, r] of Object.entries(regressions.groups)) {
        if (r.missing.length) failures.push(`regressions ${g}: missing ${r.missing.join(', ')}`);
        if (r.not_run.length) failures.push(`regressions ${g}: did not run (no passing test): ${r.not_run.map((x) => `${x.file} in ${x.context}`).join('; ')}`);
        if (r.failed.length) failures.push(`regressions ${g}: failed or cancelled: ${r.failed.map((x) => `${x.file} in ${x.context}: ${x.name}`).join('; ')}`);
        if (r.skipped.length) failures.push(`regressions ${g}: skipped / TODO (E5): ${r.skipped.map((x) => `${x.file} in ${x.context}: ${x.kind} ${x.name}`).join('; ')}`);
      }
      for (const x of regressions.incomplete) incomplete.push(`regressions: ${x}`);
    }
  }
  if (byName['audit-docs']) {
    const ad = auditDecision(ex('audit-docs').audit, dispDoc && dispDoc.dispositions);
    failures.push(...ad.failures); incomplete.push(...ad.incomplete); attention.push(...ad.attention);
    const docs = ex('audit-docs').docs;
    if (!docs) incomplete.push('doc/link check: not recorded');
    else if (docs.status === 'fail') failures.push(`doc/link check failed: ${(docs.broken || []).length} broken: ${(docs.broken || []).slice(0, 10).map((b) => `${b.file}:${b.line} ${b.target} (${b.reason})`).join('; ')}`);
    else if (docs.status !== 'pass') incomplete.push(`doc/link check: status ${docs.status || 'unrecorded'} (not a recorded check result)`);
    else if ((docs.excluded || []).length) attention.push(`doc/link check: excluded historical file(s): ${docs.excluded.map((e) => `${e.path} (${e.reason})`).join('; ')}`);
  }
  const verdict = failures.length ? 'fail' : incomplete.length ? 'incomplete' : 'pass';
  return {
    schema: 'qb-candidate-qualification/2', ticket: 'KAN-44 10955 C2-C4; rulings KAN-44 10969',
    candidate_sha: sha || null, verdict, failures, incomplete, attention, totals,
    run: { repository: meta.repository || null, run_id: meta.run_id || null, run_attempt: meta.run_attempt || null,
      run_url: meta.run_url || null, workflow_sha: meta.workflow_sha || null, workflow_ref: meta.workflow_ref || null, job_results: meta.job_results || null },
    workflow: { sha: meta.workflow_sha || null, ref: meta.workflow_ref || null, checkout_heads: [...workflowHeads],
      actions: meta.actions ? meta.actions.actions || [] : null, note: 'qual/ is organizational separation only, not a security boundary' },
    scope: { integration: INTEGRATION_SCOPE, onboarding: ONBOARDING_SCOPE },
    source_sha256: sources.size === 1 ? [...sources.keys()][0] : null,
    git_archive_sha256: archives.size === 1 ? [...archives][0] : null,
    offline: off || null, images: { 'offline-container': ex('offline-container').images || null, integration: ex('integration').images || null },
    bench: ex('bench').bench || null, bench_pre: ex('bench').bench_pre || null, bench_post: ex('bench').bench_post || null,
    onboarding: ex('onboarding').onboarding || null,
    audit: ex('audit-docs').audit || null, docs: ex('audit-docs').docs || null, regressions, jobs: summary,
    artifacts: meta.artifacts || [],
  };
}

/** Markdown. Never prints the word "pass" (or "accepted") except in the verdict line of a passing report. */
function renderMarkdown(r) {
  const L = [];
  const yes = (b) => (b ? 'yes' : 'NO');
  L.push('# Candidate qualification (KAN-44 10955 C2-C4; rulings KAN-44 10969)', '');
  L.push(`Candidate: \`${r.candidate_sha}\``, '');
  L.push(`Workflow commit (the judging code, checked out in qual/; organizational separation only, not a security boundary): \`${(r.workflow && r.workflow.sha) || 'n/a'}\`; jobs judged with: ${((r.workflow && r.workflow.checkout_heads) || []).map((h) => `\`${h}\``).join(', ') || 'n/a'}`, '');
  L.push(`Verdict: **${String(r.verdict).toUpperCase()}**`, '');
  if (r.run) L.push(`Run: ${r.run.run_url || r.run.run_id || 'n/a'} (attempt ${r.run.run_attempt || '?'})`, '');
  L.push(`Source content digest (sha256 over per-file sha256 of every tracked file): \`${r.source_sha256 || 'n/a'}\`; git archive sha256: \`${r.git_archive_sha256 || 'n/a'}\``, '');
  const t = r.totals || {};
  L.push(`Test totals: ${t.tests} tests, ${t.pass} passed, ${t.fail} failed, ${t.cancelled} cancelled, ${t.skipped} skipped, ${t.todo} todo`, '');
  L.push('| Job | HEAD = candidate | clean | workflow commit | host (C2) | security unchanged | tests (passed/failed/skipped/todo) | cleanup | tracked tree |', '|---|---|---|---|---|---|---|---|---|');
  for (const j of r.jobs || []) {
    if (j.missing) { L.push(`| ${j.name} | MISSING | | | | | | | |`); continue; }
    const tests = Object.entries(j.taps || {}).map(([l, x]) => `${l}: ${x.pass}/${x.fail}/${x.skipped}/${x.todo}`).join('<br>') || 'n/a';
    L.push(`| ${j.name} | ${yes(j.head === r.candidate_sha)} | ${yes(j.clean)} | ${j.workflow_sha ? `\`${j.workflow_sha.slice(0, 12)}\`` : 'MISSING'} | ${j.host_ok ? 'ok' : 'FAIL'} | ${yes(j.security_unchanged)} | ${tests} | ${j.cleanup_ok ? 'ok' : 'NOT OK'} | ${j.tree_ok ? 'ok' : 'NOT OK'} |`);
  }
  L.push('', '## Failures', '');
  L.push(...(r.failures.length ? r.failures.map((f) => `- ${f}`) : ['- none']));
  L.push('', '## Incomplete evidence (not qualified: required evidence missing or unreadable)', '');
  L.push(...((r.incomplete || []).length ? r.incomplete.map((f) => `- ${f}`) : ['- none']));
  L.push('', '## Attention (recorded, not hidden: allowlisted skips and TODOs, lower audit findings, exclusions)', '');
  L.push(...(r.attention.length ? r.attention.map((f) => `- ${f}`) : ['- none']));
  L.push('', '## Scope', '', `- Integration: ${INTEGRATION_SCOPE}`, `- Onboarding: ${ONBOARDING_SCOPE.statement}`);
  if (r.regressions) {
    L.push('', '## Regression coverage (execution evidence per suite)', '');
    for (const [g, x] of Object.entries(r.regressions.groups)) L.push(`- ${g}: ${x.ok ? 'ok' : 'NOT OK'}; files: ${x.present.join(', ') || 'none'}${x.missing.length ? `; missing: ${x.missing.join(', ')}` : ''}`);
  }
  if (r.offline) L.push('', '## Offline container', '', `- probe: ${r.offline.probe ? JSON.stringify(r.offline.probe) : 'n/a'}`, `- snapshot content sha256: \`${(r.offline.snapshot || {}).sha256 || 'n/a'}\` over ${(r.offline.snapshot || {}).files ?? '?'} archived files; manifest head \`${(r.offline.manifest || {}).head || 'n/a'}\`; excluded: ${((r.offline.manifest || {}).excluded || []).map((e) => `${e.path} (${e.rule})`).join(', ') || 'none'}`);
  const imgs = Object.entries(r.images || {}).filter(([, v]) => v);
  if (imgs.length) {
    L.push('', '## Image identity', '');
    for (const [job, v] of imgs) for (const i of v.images || []) L.push(`- ${job}: ${i.built} \`${i.built_id || 'n/a'}\` on ${i.base} \`${i.base_id || 'n/a'}\` (${(i.base_repo_digests || []).join(', ') || 'no digest'}${i.base_platform ? `, ${i.base_platform}` : ''}${i.base_manifest_digest ? `, manifest ${i.base_manifest_digest}` : ''})${i.ok ? '' : `: ${i.problems.join('; ')}`}`);
  }
  if (r.bench_post) L.push('', '## Benchmark output exception (E7)', '', `- regenerated drafts: ${Object.keys(r.bench_post.generated || {}).length}; differing from the committed drafts: ${(r.bench_post.changed_vs_committed || []).join(', ') || 'none'}; unexplained mutations: ${(r.bench_post.unexplained || []).join(', ') || 'none'}`);
  if (r.docs && r.docs.status) L.push('', '## Doc / link check', '', `- ${r.docs.status === 'pass' ? 'no broken link' : `status ${r.docs.status}`}; ${r.docs.files_checked ?? '?'} files, ${r.docs.relative ?? '?'} relative links, ${r.docs.anchors_checked ?? '?'} anchors`);
  if ((r.artifacts || []).length) { L.push('', '## Evidence files (sha256)', ''); for (const a of r.artifacts) L.push(`- \`${a.sha256}\` ${a.path}`); }
  return L.join('\n') + '\n';
}

// ── host facts (from scripts/candidate-host-facts.sh output) ───────────────────

const tryJson = (s) => { try { return JSON.parse(s); } catch { return null; } };

/** Decision A: Docker's State of the probe, plus the producer's stage record (scripts/candidate-oom-probe.js). */
function probeFacts(state, stage, name) {
  if (!state && !stage) return null;
  const st = state || {};
  const p = { oom_killed: st.OOMKilled === true, exit_code: st.ExitCode === undefined ? null : st.ExitCode, status: st.Status || null, name: name || null };
  if (!state && stage) { p.oom_killed = stage.oom_killed === true; p.exit_code = stage.exit_code === undefined ? null : stage.exit_code; }
  if (stage && typeof stage === 'object') {
    const e = stage.oom_evidence && typeof stage.oom_evidence === 'object' ? stage.oom_evidence : null;
    Object.assign(p, {
      stage_name: stage.name || null, container_id: stage.container_id || null, oom_signal: stage.oom_signal || null,
      cgroup: e ? { observer: e.observer || null, gate: e.gate || null, container: e.container || null, cgroup_path: e.cgroup_path || null,
        baseline: e.baseline ?? null, last: e.last ?? null, final: e.final === true, why: e.why || null } : null,
    });
  }
  return p;
}

/** raw: { filename: content } as written by candidate-host-facts.sh. */
function factsFromRaw(raw) {
  raw = raw || {};
  const r = (k) => (raw[k] == null ? null : String(raw[k]).trim());
  const info = tryJson(r('docker-info.json'));
  const mem = parseMeminfo(r('meminfo.txt'));
  const os = parseOsRelease(r('os-release.txt'));
  const lsmem = parseLsmem(r('lsmem.txt'));
  const state = tryJson(r('oom-probe.json'));
  const adm = tryJson(r('admission.json'));
  const exact = lsmem && lsmem.exact ? lsmem.bytes : null;
  const physical = exact != null ? exact : mem.mem_total_bytes;
  const i = info || {};
  const facts = {
    arch: r('uname-m.txt'), kernel: r('uname-r.txt'), os_id: os.id, os_version: os.version_id, os_pretty: os.pretty_name,
    cpu_count: Number(r('nproc.txt')) || null, cpu_model: r('cpu-model.txt'), runner_image: r('runner-image.txt'),
    mem_total_bytes: mem.mem_total_bytes, mem_available_bytes: mem.mem_available_bytes,
    lsmem_online_bytes: lsmem ? lsmem.bytes : null, lsmem_exact: lsmem ? lsmem.exact : null,
    physical_ram_bytes: physical, physical_ram_source: exact != null ? 'lsmem --bytes' : (mem.mem_total_bytes != null ? 'MemTotal' : null),
    physical_ram: ramReading(physical),
    disk: r('df.txt'), cgroup_fs: r('cgroup-fs.txt'),
    docker_server_version: i.ServerVersion || null, docker_operating_system: i.OperatingSystem || null,
    docker_cgroup_version: i.CgroupVersion || null, docker_cgroup_driver: i.CgroupDriver || null,
    docker_storage_driver: i.Driver || null, docker_kernel: i.KernelVersion || null,
    live_restore: r('docker-live-restore.txt'), qb_live_restore: r('qb-live-restore.txt'),
    node_version: r('node-version.txt'), npm_version: r('npm-version.txt'), git_version: r('git-version.txt'),
    docker_version: tryJson(r('docker-version.json')),
    admission: adm, oom_probe: probeFacts(state, tryJson(r('oom-probe-stage.json')), r('oom-probe-name.txt')),
    oom_probe_name: r('oom-probe-name.txt'),
    model_credentials_present: raw['model-credentials.txt'] == null ? null : r('model-credentials.txt').split('\n').filter(Boolean),
  };
  const readings = parseSecurityTsv(raw['security.tsv']);
  readings.docker_security_options = info && Array.isArray(info.SecurityOptions)
    ? { status: 'ok', value: [...info.SecurityOptions].sort() }
    : { status: 'error', value: info ? 'no SecurityOptions in docker info' : 'docker info unavailable' };
  return { facts, security: { schema: 'qb-host-security/1', readings } };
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
const digestOrNull = (root, rel) => { try { return fileDigest(root, rel); } catch { return null; } };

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

function cmdWorkflow(qualRoot, out) {
  const res = { qual_head: null, qual_clean: null, github_sha: process.env.GITHUB_SHA || null, workflow_ref: process.env.GITHUB_WORKFLOW_REF || null, errors: [] };
  try {
    res.qual_head = String(git(qualRoot, ['rev-parse', 'HEAD'])).trim();
    res.qual_clean = String(git(qualRoot, ['status', '--porcelain=v1'])) === '';
  } catch (e) { res.errors.push(e.message); }
  res.matches_dispatch = !!res.qual_head && res.qual_head === res.github_sha;
  fs.writeFileSync(out, JSON.stringify(res, null, 2));
  console.log(`workflow: judged with ${res.qual_head} (dispatched ${res.github_sha}); candidate recorded separately`);
}

function readDir(dir) {
  const raw = {};
  if (!fs.existsSync(dir)) return raw;
  for (const f of fs.readdirSync(dir)) { const p = path.join(dir, f); if (fs.statSync(p).isFile()) raw[f] = fs.readFileSync(p, 'utf8'); }
  return raw;
}

function cmdHost(rawdir, out, require, initialFile) {
  const { facts, security } = factsFromRaw(readDir(rawdir));
  const opts = {};
  if (initialFile !== undefined) { try { opts.initial = JSON.parse(fs.readFileSync(initialFile, 'utf8')); } catch { opts.initial = null; } }
  const d = hostDecision(facts, opts);
  fs.writeFileSync(out, JSON.stringify({ ok: d.ok, checks: d.checks, facts, security }, null, 2));
  for (const c of d.checks) console.log(`host ${c.ok ? 'ok  ' : 'FAIL'} ${c.id}: ${JSON.stringify(c.value)} (expected ${c.expected})`);
  const missing = [...SECURITY_SCHEMA.required, ...SECURITY_SCHEMA.optional].filter((k) => !security.readings[k] || security.readings[k].status === 'error');
  if (missing.length) console.log(`host security reading: unavailable: ${missing.join(', ')}`);
  if (require && !d.ok) { console.error('host: does NOT qualify (KAN-44 10955 C2); failing closed'); process.exit(1); }
}

function porcelainZ(root) {
  return parsePorcelainZ(String(git(root, ['status', '--porcelain=v1', '-z', '--untracked-files=all'])));
}

function cmdTree(root, out, allowFile, require) {
  let r;
  try {
    const allow = allowFile ? (JSON.parse(fs.readFileSync(allowFile, 'utf8')).paths || []) : [];
    r = treeState(porcelainZ(root), allow);
    r.allowance = allowFile ? path.basename(allowFile) : null;
  } catch (e) { r = { ok: false, error: e.message, tracked_changes: [], untracked: [], unexplained: [`<git status failed: ${e.message}>`] }; }
  fs.writeFileSync(out, JSON.stringify(r, null, 2));
  console.log(`tree: ${r.ok ? 'clean (tracked)' : `UNEXPLAINED changes: ${r.unexplained.join(', ')}`}; allowed changes ${(r.allowed || []).length}; untracked ${r.untracked.length}`);
  if (require && !r.ok) process.exit(1);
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

function cmdBenchPre(cand, allowFile, out, remove) {
  const res = { ok: false, problems: [], expected: [], tracked: [], lock_ids: [], drafts_before: {}, frozen: {}, removed: [], allowance_sha256: null };
  try {
    const allowText = fs.readFileSync(allowFile);
    res.allowance_sha256 = sha256(allowText);
    res.expected = [...(JSON.parse(allowText).paths || [])].sort();
    res.tracked = String(git(cand, ['ls-files', '-z', '--', 'bench/specs/*.draft.json'])).split('\0').filter(Boolean).sort();
    const lockPath = path.join(cand, 'bench', 'specs.lock.json');
    res.lock_ids = Object.keys(JSON.parse(fs.readFileSync(lockPath, 'utf8')).specs || {}).sort();
    for (const p of res.tracked) res.drafts_before[p] = digestOrNull(cand, p);
    res.frozen['bench/specs.lock.json'] = digestOrNull(cand, 'bench/specs.lock.json');
    for (const id of res.lock_ids) res.frozen[`bench/specs/${id}.json`] = digestOrNull(cand, `bench/specs/${id}.json`);
    const d = benchPre({ tracked: res.tracked, lock_ids: res.lock_ids, expected: res.expected });
    res.problems.push(...d.problems);
    for (const [k, v] of Object.entries(res.frozen)) if (!v) res.problems.push(`frozen file missing before the run: ${k}`);
  } catch (e) { res.problems.push(e.message); }
  res.ok = !res.problems.length;
  if (res.ok && remove) {
    for (const p of res.expected) {                 // exactly the allowance's paths; never a glob
      try { fs.unlinkSync(path.join(cand, p)); res.removed.push(p); } catch (e) { res.problems.push(`could not remove ${p}: ${e.code || e.message}`); res.ok = false; }
    }
  }
  fs.writeFileSync(out, JSON.stringify(res, null, 2));
  console.log(`bench-pre: ${res.ok ? `ok; ${res.expected.length} tracked drafts recorded${remove ? `, ${res.removed.length} removed` : ''}` : `REFUSED: ${res.problems.join('; ')}`}`);
  if (!res.ok) process.exit(1);
}

function cmdBenchPost(cand, preFile, out, diffFile) {
  let pre = null, entries = [], diffStat = null;
  const errors = [];
  try { pre = JSON.parse(fs.readFileSync(preFile, 'utf8')); } catch (e) { errors.push(`no pre record: ${e.message}`); }
  const drafts_after = {}, frozen_after = {};
  for (const p of (pre && pre.expected) || []) drafts_after[p] = digestOrNull(cand, p);
  for (const k of Object.keys((pre && pre.frozen) || {})) frozen_after[k] = digestOrNull(cand, k);
  try { entries = porcelainZ(cand); diffStat = String(git(cand, ['diff', '--stat'])); } catch (e) { errors.push(e.message); }
  if (diffFile) { try { fs.writeFileSync(diffFile, git(cand, ['diff', '--', 'bench/specs'])); } catch (e) { errors.push(`git diff: ${e.message}`); } }
  const r = benchPost({ pre, drafts_after, frozen_after, entries });
  r.problems.push(...errors);
  if (errors.length) r.ok = false;
  r.frozen_after = frozen_after; r.porcelain = entries; r.diff_stat = diffStat;
  fs.writeFileSync(out, JSON.stringify(r, null, 2));
  console.log(`bench-post: ${r.ok ? 'ok' : 'NOT OK'}; regenerated ${Object.keys(r.generated).length}; differing from committed ${r.changed_vs_committed.length}; unexplained ${r.unexplained.join(', ') || 'none'}; frozen changed ${r.frozen_changed.join(', ') || 'none'}; missing ${r.missing_drafts.join(', ') || 'none'}`);
}

function cmdImagePairs(cand, qbImagesFile, out) {
  const imgs = tryJson(fs.existsSync(qbImagesFile) ? fs.readFileSync(qbImagesFile, 'utf8') : '') || {};
  const pairs = [], problems = [];
  for (const [key, df] of [['AGENT_IMAGE', 'sandbox/agent/Dockerfile'], ['PROXY_IMAGE', 'sandbox/proxy/Dockerfile'], ['TOOLS_IMAGE', 'sandbox/Dockerfile.tools']]) {
    const base = fs.existsSync(path.join(cand, df)) ? dockerfileBase(fs.readFileSync(path.join(cand, df), 'utf8')) : null;
    if (typeof imgs[key] !== 'string' || !imgs[key]) problems.push(`${key}: no image tag from the candidate`);
    if (!base) problems.push(`${df}: no resolvable final FROM`);
    if (typeof imgs[key] === 'string' && base) pairs.push({ built: imgs[key], base, dockerfile: df });
  }
  fs.writeFileSync(out, JSON.stringify({ pairs, bases: [...new Set(pairs.map((p) => p.base))], problems }, null, 2));
  console.log(`image-pairs: ${pairs.map((p) => `${p.built} on ${p.base}`).join('; ')}${problems.length ? `; problems: ${problems.join('; ')}` : ''}`);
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
    const taps = {}, tests = {};
    for (const f of fs.readdirSync(dir)) {
      let m;
      if ((m = /^tap-(.+)\.json$/.exec(f))) taps[m[1]] = rd(f);
      if ((m = /^tests-(.+)\.json$/.exec(f))) tests[m[1]] = rd(f);
    }
    const extra = {};
    if (fs.existsSync(path.join(dir, 'extra'))) for (const f of fs.readdirSync(path.join(dir, 'extra'))) if (f.endsWith('.json')) extra[f.slice(0, -5)] = rd(path.join('extra', f));
    const tree = {};
    if (rd('tree-final.json')) tree.final = rd('tree-final.json');
    if (rd('tree-install.json')) tree.install = rd('tree-install.json');
    jobs.push({ name, checkout: rd('checkout.json'), workflow: rd('workflow.json'), host_before: rd('host-before.json'), host_after: rd('host-after.json'),
      taps, tests, cleanup: rd('cleanup.json'), tree, extra });
  }
  const env = process.env;
  const wfFile = path.join(__dirname, '..', '.github', 'workflows', 'candidate-qualification.yml');
  const meta = {
    candidate_sha: env.CANDIDATE_SHA, repository: env.GITHUB_REPOSITORY, run_id: env.GITHUB_RUN_ID, run_attempt: env.GITHUB_RUN_ATTEMPT,
    run_url: env.GITHUB_RUN_ID && env.GITHUB_SERVER_URL && env.GITHUB_REPOSITORY ? `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}` : null,
    workflow_sha: env.GITHUB_SHA, workflow_ref: env.GITHUB_WORKFLOW_REF,
    job_results: env.JOB_RESULTS ? Object.fromEntries(Object.entries(tryJson(env.JOB_RESULTS) || {}).map(([k, v]) => [k, v && v.result])) : undefined,
    actions: fs.existsSync(wfFile) ? actionPins(fs.readFileSync(wfFile, 'utf8')) : undefined,
    artifacts,
  };
  const r = assembleReport(jobs, meta);
  fs.writeFileSync(outJson, JSON.stringify(r, null, 2));
  fs.writeFileSync(outMd, redact(renderMarkdown(r)));
  console.log(`verdict: ${r.verdict}`);
  for (const f of r.failures) console.log(`FAIL ${f}`);
  for (const f of r.incomplete) console.log(`INCOMPLETE ${f}`);
  for (const a of r.attention) console.log(`note ${a}`);
  if (r.verdict !== 'pass') process.exit(1);
}

function main(argv) {
  const [cmd, ...a] = argv;
  const flag = (n) => { const i = a.indexOf(n); if (i < 0) return null; const v = a[i + 1]; a.splice(i, 2); return v; };
  const bool = (n) => { const i = a.indexOf(n); if (i < 0) return false; a.splice(i, 1); return true; };
  switch (cmd) {
    case 'check-sha': { const r = checkSha(a[0]); if (!r.ok) { console.error(r.reason); process.exit(1); } console.log('ok'); return; }
    case 'checkout': { const files = flag('--files'), list = flag('--list'); return cmdCheckout(a[0], a[1], a[2], { files, list }); }
    case 'workflow': return cmdWorkflow(a[0], a[1]);
    case 'host': { const init = a.includes('--initial') ? (flag('--initial') || '') : undefined; return cmdHost(a[0], a[1], a.includes('--require'), init); }
    case 'cleanup': {
      const r = cleanupFromRaw(readDir(a[0]));
      fs.writeFileSync(a[1], JSON.stringify(r, null, 2));
      console.log(`cleanup: ${r.ok ? 'ok' : (r.error ? `UNRESOLVED: ${r.error}` : 'LEFTOVER or unchecked')}; run containers ${r.run_containers.length}, volumes ${r.run_volumes.length}, networks ${r.run_networks.length}; OOM probe ${r.probe_checked ? (r.probe_containers.length ? 'LEFT BEHIND' : 'removed') : 'NOT CHECKED'}; test auth volumes ${r.test_auth_volumes.join(', ') || 'none'}`);
      return;
    }
    case 'tree': { const allow = flag('--allow'), req = bool('--require'); return cmdTree(a[0], a[1], allow, req); }
    case 'tap': return cmdTap(a[0], a[1]);
    case 'e5': return cmdE5(a.filter((x, i) => x.includes('=') && a[i - 1] !== '--out'), flag('--out'));
    case 'events': {
      const s = summarizeEvents(fs.existsSync(a[0]) ? fs.readFileSync(a[0], 'utf8') : '');
      fs.writeFileSync(a[1], JSON.stringify(s, null, 2));
      console.log(`events: ${s.complete ? 'complete' : 'INCOMPLETE'}; ${s.events} test events over ${Object.keys(s.files).length} files`);
      return;
    }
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
    case 'image-pairs': return cmdImagePairs(a[0], a[1], a[2]);
    case 'images': {
      const rj = (f) => { const v = tryJson(fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : ''); return Array.isArray(v) ? v : (v && Array.isArray(v.pairs) ? v.pairs : []); };
      const r = imageIdentity(rj(a[0]), rj(a[1]), rj(a[2]));
      fs.writeFileSync(a[3], JSON.stringify(r, null, 2));
      console.log(`images: ${r.ok ? 'identified' : 'NOT usable'}; ${r.images.map((i) => `${i.built} ${i.built_id || '-'} on ${i.base} ${i.base_id || '-'}${i.ok ? '' : ` (${i.problems.join('; ')})`}`).join('; ') || 'no images'}`);
      return;
    }
    case 'audit': {
      const r = {};
      for (const d of AUDIT_DIRS) {
        const f = path.join(a[0], `${d}.json`);
        r[d] = fs.existsSync(f) ? auditSummary(fs.readFileSync(f, 'utf8')) : { error: 'not recorded (no audit output)' };
      }
      fs.writeFileSync(a[1], JSON.stringify(r, null, 2));
      console.log(JSON.stringify(Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.error ? { error: v.error } : v.counts]))));
      return;
    }
    case 'bench-pre': { const rm = bool('--remove'); return cmdBenchPre(a[0], a[1], a[2], rm); }
    case 'bench-post': { const diff = flag('--diff'); return cmdBenchPost(a[0], a[1], a[2], diff); }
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
          else if (st.isFile() && /\.(log|txt|json|jsonl|tap|md|tsv|diff)$/.test(f)) fs.writeFileSync(p, redact(fs.readFileSync(p, 'utf8')));
        }
      };
      walk(a[0]);
      return;
    }
    case 'report': return cmdReport(a[0], a[1], a[2]);
    default:
      console.error('usage: candidate-evidence.js check-sha|checkout|workflow|host|cleanup|tree|tap|events|offline|image-pairs|images|audit|bench-pre|bench-post|steps|record|redact|report …');
      process.exit(2);
  }
}

/** KAN-44 B CLI: e5 <context>=<file.tap>... [--out out.json]; exit 1 unless every context's TAP passes E5. */
function cmdE5(pairs, out) {
  const taps = {};
  for (const p of pairs) {
    const i = p.indexOf('='); const ctx = p.slice(0, i), file = p.slice(i + 1);
    let text = null; try { text = fs.readFileSync(file, 'utf8'); } catch { text = null; }
    taps[ctx] = text ? parseTap(text) : null;
  }
  const r = e5Gate(taps, loadAllowlistFile(SKIP_ALLOWLIST_FILE));
  if (out) fs.writeFileSync(out, JSON.stringify({ allowlist: SKIP_ALLOWLIST_FILE, ...r }, null, 2) + '\n');
  for (const f of r.failures) console.log(`FAIL ${f}`);
  console.log(r.ok ? `E5 pass (${SKIP_ALLOWLIST_FILE}; ${r.attention.length} allowlisted skip(s)/TODO(s))` : `E5 FAILED (${r.failures.length})`);
  process.exitCode = r.ok ? 0 : 1;
}

module.exports = {
  SKIP_ALLOWLIST_FILE, E5_CONTEXTS, e5Messages, e5Gate,
  checkSha, parseTap, parseMeminfo, parseLsmem, ramReading, parseOsRelease, hostDecision, oomProbeDecision, oomRecheck, SECURITY_SCHEMA, parseSecurityTsv,
  securityUnchanged, snapshotDigest, parseOfflineManifest, parseOfflineProbe, redact, auditSummary, auditDecision, validateDispositions,
  cleanupState, cleanupFromRaw, stepResult, validateSkipAllowlist, skipPolicy, summarizeEvents, regressionCoverage, contextsFor,
  dockerfileBase, imageIdentity, parsePorcelainZ, treeState, benchPre, benchPost, actionPins, assembleReport, renderMarkdown,
  factsFromRaw, REGRESSION_GROUPS, EXPECTED_JOBS, PHYSICAL_RAM_MIN, AUDIT_DIRS, ONBOARDING_SCOPE, INTEGRATION_SCOPE,
};

if (require.main === module) main(process.argv.slice(2));
