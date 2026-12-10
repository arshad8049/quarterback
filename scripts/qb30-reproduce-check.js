#!/usr/bin/env node
/**
 * scripts/qb30-reproduce-check.js — does a fresh machine reproduce the frozen dev set? (QB-30)
 *
 * Run after `node bench/repos.js build all` and `node bench/curate.js qualify all` on that
 * machine. For every frozen spec (bench/specs.lock.json), compares the fresh qualification
 * draft (bench/specs/<ID>.draft.json) with the frozen spec: the repository base commit, the
 * grader and suite hashes, the reference patch and its outcome, and every incorrect
 * implementation's patch and outcome. Prints one line per task and a summary; exit 1 on any
 * mismatch or missing draft. Read-only.
 *
 * Grader baselines (KAN-44 B(i), docs/bench/grader-baselines.md). The grader fingerprint is checked
 * against a SELECTED versioned baseline in bench/grader-baselines/:
 *   v1  the October 8 freeze (3116461e…): the grader_sha256 every frozen spec records. Preserved.
 *   v2  re-frozen from main (default): the same tasks, expected outcomes and negative controls,
 *       with the grader fingerprint of the current four GRADER_FILES; the accepted changes are
 *       recorded in bench/grader-baselines/v2.json.
 * Whatever the baseline, it also checks that the four grader files on this machine hash to the
 * baseline's per-file hashes and that the frozen specs, lock, hidden suites and reference/incorrect
 * trees are byte-identical to the October baseline. Everything else is compared with the frozen
 * spec exactly as before.
 *
 *   node scripts/qb30-reproduce-check.js [--baseline v1|v2]     (or QB30_GRADER_BASELINE=v1)
 */

const fs = require('fs');
const path = require('path');
const S = require('../bench/schemas');
const { GRADER_FILES } = require('../bench/grader');

const ROOT = path.join(__dirname, '..');
const BENCH = path.join(ROOT, 'bench');
const BASELINES_DIR = path.join(BENCH, 'grader-baselines');
const DEFAULT_BASELINE = 'v2';

function loadBaseline(version) {
  if (!/^v\d+$/.test(String(version)) || !fs.existsSync(path.join(BASELINES_DIR, `${version}.json`))) {
    throw new Error(`unknown grader baseline ${JSON.stringify(version)} (bench/grader-baselines/: ${fs.readdirSync(BASELINES_DIR).filter((f) => /^v\d+\.json$/.test(f)).map((f) => f.slice(0, -5)).join(', ')})`);
  }
  const b = JSON.parse(fs.readFileSync(path.join(BASELINES_DIR, `${version}.json`), 'utf8'));
  if (b.schema !== 'qb-grader-baseline/1' || b.version !== version) throw new Error(`bench/grader-baselines/${version}.json is not a qb-grader-baseline/1 record for ${version}`);
  if (S.hashOf(b.grader.files) !== b.grader.fingerprint) throw new Error(`bench/grader-baselines/${version}.json: per-file hashes do not give its fingerprint`);
  if (JSON.stringify(b.grader.grader_files) !== JSON.stringify(GRADER_FILES)) throw new Error(`bench/grader-baselines/${version}.json covers ${b.grader.grader_files.join(', ')}, not GRADER_FILES`);
  return b;
}

/** Per-file sha256 of the four grader files under `root` — what bench/grader.js graderHash() hashes. */
const graderFileHashes = (root = ROOT) => Object.fromEntries(GRADER_FILES.map((f) => [f, S.sha256File(path.join(root, f))]));
const graderFingerprint = (root = ROOT) => S.hashOf(graderFileHashes(root));

const baselineLabel = (b) => (b.version === 'v1'
  ? `against the October 8 grader baseline (v1): frozen ${b.frozen_at.slice(0, 10)}, grader ${b.grader.fingerprint.slice(0, 8)}…`
  : `reproduction against an updated grader baseline (${b.version}, re-frozen ${b.refrozen_at}): grader ${b.grader.fingerprint.slice(0, 8)}… replaces ${b.supersedes.version} ${b.supersedes.fingerprint.slice(0, 8)}… for this compare; task definitions, expected outcomes and negative controls unchanged`);

function compare(frozen, draft, expectedGrader, graderLabel = 'frozen') {
  const diffs = [];
  const eq = (label, a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) diffs.push(`${label}: frozen ${JSON.stringify(a)} vs now ${JSON.stringify(b)}`); };
  const fq = frozen.qualification || {}; const dq = draft.qualification || {};
  eq('repo.base_rev', frozen.repo.base_rev, draft.repo && draft.repo.base_rev);
  if (JSON.stringify(expectedGrader) !== JSON.stringify(dq.grader_sha256)) diffs.push(`grader_sha256: ${graderLabel} ${JSON.stringify(expectedGrader)} vs now ${JSON.stringify(dq.grader_sha256)}`);
  eq('suite_sha256', fq.suite_sha256, dq.suite_sha256);
  const ref = (q) => q.reference ? { patch: q.reference.patch_sha256, outcome: q.reference.outcome } : null;
  eq('reference', ref(fq), ref(dq));
  const inc = (q) => (q.incorrect || []).map((i) => ({ label: i.label, patch: i.patch_sha256, outcome: i.outcome })).sort((a, b) => a.label.localeCompare(b.label));
  eq('incorrect', inc(fq), inc(dq));
  return diffs;
}

/**
 * @param {object} [o]
 * @param {string} [o.baseline]    'v1' | 'v2' (default DEFAULT_BASELINE)
 * @param {string} [o.specsDir]    frozen specs + fresh drafts (default bench/specs)
 * @param {string} [o.lockFile]    default bench/specs.lock.json
 * @param {string} [o.graderRoot]  where the four grader files are read (default the repository)
 * @returns {{ ok: boolean, baseline: string, reproduced: number, total: number, lines: string[], summary: string }}
 */
function run(o = {}) {
  const b = loadBaseline(o.baseline || DEFAULT_BASELINE);
  const specsDir = o.specsDir || path.join(BENCH, 'specs');
  const lockFile = o.lockFile || path.join(BENCH, 'specs.lock.json');
  const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
  const head = []; const lines = []; let fatal = 0;

  // 1. the grader files on this machine are the baseline's (a change to any one of them fails)
  const now = graderFileHashes(o.graderRoot || ROOT);
  for (const f of GRADER_FILES) {
    if (now[f] !== b.grader.files[f]) { fatal++; head.push(`GRADER  ${f} differs from baseline ${b.version}: baseline ${b.grader.files[f].slice(0, 12)}… vs now ${now[f].slice(0, 12)}…`); }
  }
  // 2. the tasks are the October ones, byte for byte (the baseline's inventory; v2 carries v1's)
  if (S.sha256(fs.readFileSync(lockFile)) !== b.tasks.lock_sha256) { fatal++; head.push(`TASKS  bench/specs.lock.json is not byte-identical to the October baseline`); }
  const ids = Object.keys(lock.specs).sort();
  if (JSON.stringify(ids) !== JSON.stringify(Object.keys(b.tasks.specs).sort())) { fatal++; head.push(`TASKS  the lock's task ids differ from the October baseline`); }

  let bad = 0;
  for (const id of ids) {
    const frozenFile = path.join(specsDir, `${id}.json`);
    const frozenBytes = fs.readFileSync(frozenFile);
    const frozen = JSON.parse(frozenBytes);
    const t = b.tasks.specs[id] || {};
    const taskDiffs = [];
    if (S.sha256(frozenBytes) !== t.spec_file_sha256) taskDiffs.push(`bench/specs/${id}.json is not byte-identical to the October baseline`);
    if (frozen.suite && S.treeHash(path.join(BENCH, 'suites', frozen.suite.dir)) !== t.suite_tree_sha256) taskDiffs.push(`hidden suite is not byte-identical to the October baseline`);
    if (S.treeHash(path.join(BENCH, 'curation', id)) !== t.curation_tree_sha256) taskDiffs.push(`reference/incorrect trees are not byte-identical to the October baseline`);
    // the frozen spec must carry the fingerprint this baseline replaces (v2) or is (v1)
    const recorded = (frozen.qualification || {}).grader_sha256;
    const frozenGrader = b.version === 'v1' ? b.grader.fingerprint : b.supersedes.fingerprint;
    if (recorded !== frozenGrader) taskDiffs.push(`frozen grader_sha256 ${String(recorded).slice(0, 12)}… is not the October fingerprint ${frozenGrader.slice(0, 12)}…`);

    const draftFile = path.join(specsDir, `${id}.draft.json`);
    if (!fs.existsSync(draftFile)) { bad++; lines.push(`${id}  MISSING  no fresh qualification draft (qualify failed?)${taskDiffs.length ? `; ${taskDiffs.join('; ')}` : ''}`); continue; }
    const draft = JSON.parse(fs.readFileSync(draftFile, 'utf8'));   // { schema, spec, oracle_draft, source }
    const d = [...taskDiffs, ...compare(frozen, draft.spec || {}, b.grader.fingerprint, b.version === 'v1' ? 'frozen' : `re-frozen ${b.version}`)];
    if (d.length) { bad++; lines.push(`${id}  MISMATCH  ${d.join('; ')}`); }
    else lines.push(`${id}  identical  base ${frozen.repo.base_rev.slice(0, 10)}; reference ${frozen.qualification.reference ? frozen.qualification.reference.outcome : 'none (already satisfied)'}; ${frozen.qualification.incorrect.length} incorrect → ${[...new Set(frozen.qualification.incorrect.map((i) => i.outcome))].join('/')}`);
  }
  const reproduced = ids.length - bad;
  const ok = !bad && !fatal;
  const summary = `${reproduced}/${ids.length} frozen dev tasks reproduced identically on this machine${bad ? `; ${bad} did not` : ''}${fatal ? `; ${fatal} baseline check(s) failed` : ''}: ${baselineLabel(b)}.`;
  return { ok, baseline: b.version, reproduced, total: ids.length, lines: [`Grader baseline ${b.version}: ${b.label}`, ...head, ...lines], summary };
}

function parseArgs(argv) {
  let baseline = process.env.QB30_GRADER_BASELINE || DEFAULT_BASELINE;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--baseline') baseline = argv[++i];
    else if (argv[i].startsWith('--baseline=')) baseline = argv[i].slice('--baseline='.length);
    else throw new Error(`unknown argument ${JSON.stringify(argv[i])} (usage: qb30-reproduce-check.js [--baseline v1|v2])`);
  }
  return { baseline };
}

module.exports = { run, compare, loadBaseline, parseArgs, graderFileHashes, graderFingerprint, BASELINES_DIR, DEFAULT_BASELINE };

if (require.main === module) {
  let r;
  try { r = run(parseArgs(process.argv.slice(2))); } catch (e) { console.error(`qb30-reproduce-check: ${e.message}`); process.exit(2); }
  console.log(r.lines.join('\n'));
  console.log(`\n${r.summary}`);
  process.exit(r.ok ? 0 : 1);
}
