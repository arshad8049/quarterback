'use strict';
// Read-only bridge: one archived QB run folder -> Review Desk evidence JSON (qb-review-evidence/1).
// Reads files only. Runs nothing, contacts nothing, writes only where --out says.
// Usage: node review/bridge.cjs <run-folder> [--out file.json]
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const SCHEMA = 'qb-review-evidence/1';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SECRET = [
  /sk-ant-[A-Za-z0-9_-]{8,}/g, /\bsk-[A-Za-z0-9]{20,}/g, /\bgh[pousr]_[A-Za-z0-9]{20,}/g, /github_pat_[A-Za-z0-9_]{20,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g, /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, /Bearer\s+[A-Za-z0-9._~+/=-]{12,}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/g,
];
const PATHS = [
  /(?:\/Users|\/home|\/root|\/workspaces|\/private\/var|\/tmp|\/var\/folders)\/[^\s"'`<>)\]]*/g,
  /~\/[^\s"'`<>)\]]*/g, /\b[A-Za-z]:\\[^\s"'`<>]*/g,
];
const EXECUTED = { check: 'executed-check', 'test-runner': 'test-suite', deterministic: 'rule' };

const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');
const hasSecret = s => SECRET.some(re => { re.lastIndex = 0; return re.test(s); });
function scrub(value) {
  if (value == null) return value;
  let s = String(value);
  for (const re of SECRET) s = s.replace(re, '<secret>');
  for (const re of PATHS) s = s.replace(re, '<path>');
  return s;
}

function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }

function buildEvidence(runDir) {
  const mf = path.join(runDir, 'manifest.json');
  if (!fs.existsSync(mf)) throw new Error(`Not a QB run folder: no manifest.json in ${path.basename(runDir)}`);
  const m = readJson(mf);
  const problems = [];
  const attempt = (m.attempts || []).at(-1) || null;

  // Event log: the record written as the run happened. It is required evidence (senior 11175): a missing, empty,
  // truncated, incomplete or inconsistent log leaves the run unbound. This checks internal consistency only.
  let events = [];
  let text = null;
  try { text = fs.readFileSync(path.join(runDir, 'events.jsonl'), 'utf8'); } catch { problems.push('Event log events.jsonl is missing or unreadable.'); }
  if (text !== null) {
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].trim()) continue;
      let e = null;
      try { e = JSON.parse(lines[i]); } catch { /* reported below */ }
      if (!e || typeof e !== 'object' || typeof e.type !== 'string') { problems.push(`Event log line ${i + 1} is not a readable record (truncated or corrupt).`); events = null; break; }
      events.push(e);
    }
    if (events && !events.length) problems.push('Event log is empty.');
    if (events && events.some((e, i) => e.seq !== i + 1)) problems.push('Event log record sequence has a gap or is out of order.');
    events = events || [];
  }
  const ofType = t => events.filter(e => e.type === t);
  const stored = new Map(ofType('artifact.stored').map(e => [e.data && e.data.name, e.data && e.data.sha256]));
  const runFinished = ofType('run.finished');
  const finished = runFinished.length === 1 ? runFinished[0] : null;
  if (events.length) {
    if (!runFinished.length) problems.push('Event log has no run.finished record.');
    else if (runFinished.length > 1) problems.push(`Event log has ${runFinished.length} run.finished records.`);
    else if (events.at(-1) !== finished) problems.push('Event log run.finished is not the last record.');
  }
  const attemptEvents = attempt ? ofType('attempt.finished').filter(e => e.data && e.data.attempt === attempt.attempt) : [];
  const attemptEvent = attemptEvents.length === 1 ? attemptEvents[0] : null;
  if (attempt && events.length) {
    if (!attemptEvents.length) problems.push(`Event log has no attempt.finished record for the final attempt ${attempt.attempt}.`);
    else if (attemptEvents.length > 1) problems.push(`Event log has ${attemptEvents.length} attempt.finished records for the final attempt ${attempt.attempt}.`);
    else {
      if ((attemptEvent.data.patch_sha256 || null) !== (attempt.patch_sha256 || null)) problems.push('Patch digest in the manifest disagrees with the event log.');
      if (attemptEvent.data.verdict !== attempt.verdict) problems.push(`Attempt verdict ${attempt.verdict} disagrees with the event log (${attemptEvent.data.verdict}).`);
    }
  }

  // Run ID.
  if (!UUID.test(m.run_id || '')) problems.push('Run ID is missing or malformed.');
  const folder = path.basename(path.resolve(runDir));
  if (UUID.test(folder) && folder !== m.run_id) problems.push(`Run ID ${m.run_id} does not match its folder ${folder}.`);
  if (finished && finished.data.outcome !== m.outcome) problems.push(`Manifest outcome ${m.outcome} disagrees with the event log (${finished.data.outcome}).`);

  // Base commit.
  const base = m.repo && m.repo.base_sha;
  if (!attempt) problems.push('Run has no attempts.');
  else if (!base || attempt.base_sha !== base) problems.push('Base commit of the final attempt does not match the run base commit.');

  // Artifacts: bytes on disk, manifest record and event log must agree.
  function artifact(name) {
    const a = m.artifacts && m.artifacts[name];
    if (!a) { problems.push(`Artifact ${name} is not listed in the manifest.`); return null; }
    const file = path.join(runDir, a.path || '');
    if (!a.path || path.relative(runDir, file).startsWith('..') || !fs.existsSync(file)) { problems.push(`Artifact ${name} is missing.`); return null; }
    const bytes = fs.readFileSync(file);
    const digest = sha256(bytes);
    if (digest !== a.sha256 || path.basename(a.path).split('.')[0] !== a.sha256) problems.push(`Artifact ${name} bytes do not match its recorded digest.`);
    if (!stored.has(name)) problems.push(`Artifact ${name} has no artifact.stored record in the event log.`);
    else if (stored.get(name) !== a.sha256) problems.push(`Artifact ${name} digest is not the one in the event log.`);
    return bytes;
  }

  const patchSha = attempt ? attempt.patch_sha256 : null;
  let patchBytes = null;
  if (attempt && patchSha) {
    if (!attempt.artifacts || !attempt.artifacts.patch) problems.push('Final attempt records a patch digest but no patch artifact.');
    else {
      patchBytes = artifact(attempt.artifacts.patch);
      if (m.artifacts[attempt.artifacts.patch] && m.artifacts[attempt.artifacts.patch].sha256 !== patchSha) problems.push('Patch artifact is not the patch the final attempt recorded.');
    }
  }

  let report = null;
  if (attempt && attempt.artifacts && attempt.artifacts.report) {
    const bytes = artifact(attempt.artifacts.report);
    if (bytes) { try { report = JSON.parse(bytes.toString('utf8')); } catch { problems.push('Report artifact is not valid JSON.'); } }
  } else if (attempt) problems.push('Final attempt has no report artifact.');
  if (report && attempt && report.verdict !== attempt.verdict) problems.push(`Report verdict ${report.verdict} disagrees with the attempt verdict ${attempt.verdict}.`);

  const bound = problems.length === 0;

  // Criteria: what QB actually established for each one.
  const criteria = [];
  for (const c of (report && report.criteria_results) || []) {
    let automated;
    const source = EXECUTED[c.method] || (/^llm/.test(c.method || '') ? 'model-judgment' : 'none');
    if (!bound) automated = { status: 'unknown', source: 'none', evidence: 'Run evidence is not bound; see binding problems.' };
    else if (c.method === 'security-hold') automated = { status: 'failed', source: 'rule', evidence: scrub(c.evidence) };
    else if (EXECUTED[c.method] && c.met === true) automated = { status: 'passed', source, evidence: scrub(c.evidence) };
    else if (EXECUTED[c.method] && c.met === false) automated = { status: 'failed', source, evidence: scrub(c.evidence) };
    else automated = { status: 'not-verified', source, evidence: scrub(c.evidence || 'No executed check for this criterion.') };
    if (automated.checks === undefined && bound && Array.isArray(c.checks)) automated.checks = c.checks.map(k => ({ id: scrub(k.id), status: k.status, detail: scrub(k.detail) }));
    criteria.push({ id: scrub(c.id), title: scrub(c.criterion), automated });
  }
  // Advisory constraints QB did not machine-check become open review questions.
  for (const k of (report && report.policy && report.policy.constraints) || []) {
    if (k.status !== 'advisory') continue;
    criteria.push({ id: 'CONSTRAINT-' + (k.index + 1), title: scrub(k.text),
      automated: bound ? { status: 'not-verified', source: 'none', evidence: 'Advisory constraint: not machine-checked by QB.' }
        : { status: 'unknown', source: 'none', evidence: 'Run evidence is not bound; see binding problems.' } });
  }

  // Negative results, stated plainly.
  const negatives = [];
  if (m.outcome !== 'VERIFIED') negatives.push(`Run outcome ${m.outcome}${m.outcome_reason ? ': ' + scrub(m.outcome_reason) : ''}.`);
  (m.attempts || []).forEach(a => {
    if (a.verdict !== 'pass') negatives.push(`Attempt ${a.attempt}: verdict ${a.verdict}, execution ${a.execution_status}.`);
  });
  if (attempt && !patchSha) negatives.push('QB produced no patch in the final attempt.');
  if (report) {
    const t = report.test_outcome;
    if (t && t.outcome !== 'passed') negatives.push(`Repository tests not passed: ${t.outcome}${t.reason ? ' (' + t.reason + ')' : ''}.`);
    const p = report.policy || {};
    if ((p.out_of_scope || []).length) negatives.push('Changes outside allowed paths: ' + p.out_of_scope.map(scrub).join(', ') + '.');
    if ((p.protected_touched || []).length) negatives.push('Protected paths touched: ' + p.protected_touched.map(scrub).join(', ') + '.');
  }
  for (const c of criteria) if (c.automated.status === 'failed') negatives.push(`${c.id} failed: ${c.automated.evidence || 'no detail'}`);

  // Patch: shown only when bound and free of secret-like strings. The digest always names it.
  let patch = null, patch_withheld = null;
  if (patchBytes && bound) {
    const text = patchBytes.toString('utf8');
    if (hasSecret(text)) patch_withheld = 'Patch withheld: it contains a secret-like string.';
    else patch = text;
  } else if (patchSha) patch_withheld = 'Patch withheld: run evidence is not bound.';

  return {
    schema: SCHEMA,
    // head_sha omitted: QB runs establish base + patch, not a head commit (ruling A, KAN-131 11175). The manifest
    // records repo.base_sha, per-attempt base_tree/candidate_tree (tree objects) and the patch digest; nothing
    // records a commit for the result, and a target PR's head alone is never used.
    binding: { status: bound ? 'bound' : 'unbound', run_id: m.run_id || null, base_sha: base || null, patch_sha256: patchSha || null, problems },
    qb_revision: m.qb_revision || null,
    agent: m.agent ? scrub(m.agent.version) : null,
    started_at: m.started_at || null,
    finished_at: m.finished_at || null,
    outcome: m.outcome || null,
    request: scrub(m.request),
    allowed_paths: report && report.policy ? (report.policy.allowed_changes || []).map(scrub) : [],
    patch,
    patch_withheld,
    criteria,
    negatives,
  };
}

module.exports = { buildEvidence, scrub, SCHEMA };

if (require.main === module) {
  const args = process.argv.slice(2);
  const outAt = args.indexOf('--out');
  const out = outAt >= 0 ? args.splice(outAt, 2)[1] : null;
  if (args.length !== 1) { console.error('Usage: node review/bridge.cjs <run-folder> [--out file.json]'); process.exit(2); }
  try {
    const json = JSON.stringify(buildEvidence(args[0]), null, 2) + '\n';
    if (out) fs.writeFileSync(out, json, { flag: 'wx' }); else process.stdout.write(json);
  } catch (e) { console.error(e.message); process.exit(1); }
}
