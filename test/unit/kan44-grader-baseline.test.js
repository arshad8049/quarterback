/**
 * KAN-44 B(i): versioned grader re-freeze. The frozen 30-task reproduction (scripts/qb30-reproduce-check.js) compares
 * each fresh qualification with the frozen spec. The October 8 freeze recorded grader 3116461e…; the grader files
 * (GRADER_FILES) changed after it, so the compare failed 30/30 on grader_sha256 alone (run 48238540281).
 *
 * The ruling: keep the October baseline untouched (v1), add a NEW versioned baseline (v2) re-frozen from current main,
 * record the old and new fingerprints, the exact four-file diff and the accepted changes, keep task definitions,
 * expected outcomes and negative controls byte-identical, and make the compare check the SELECTED baseline and say so.
 * GRADER_FILES is not narrowed and the comparison is not removed.
 *
 * Every draft here carries the grader hash the real producer computes (bench/grader.js graderHash, what
 * bench/qualify.js writes into a draft); no Docker, no model, no network.
 */
const { test, describe, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const S = require('../../bench/schemas');
const { graderHash, GRADER_FILES } = require('../../bench/grader');
// The script must be a module (run() exported) that only checks and exits when run as a CLI: requiring it must not
// compare the committed drafts and exit the test process (which would read as a pass).
const R = (() => {
  const exit = process.exit;
  process.exit = (c) => { throw new Error(`scripts/qb30-reproduce-check.js called process.exit(${c}) when required`); };
  try { return require('../../scripts/qb30-reproduce-check'); } finally { process.exit = exit; }
})();

const V1_FP = '3116461e6934079a16ed5af0ae2c35e701094b699f62feeea86fe2106d4ea886';
const FREEZE_COMMIT = '99682a6e83dc61ddcc4fbef99942b4ecde890970';
const ACCEPTED = ['65e0267', 'c6d33a8', '7d05ca3', 'ac0286f', 'eb3fec6'];
const BASELINES = path.join(ROOT, 'bench', 'grader-baselines');
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const lock = readJson(path.join(ROOT, 'bench', 'specs.lock.json'));
const IDS = Object.keys(lock.specs).sort();

/** A temporary specs dir: the 30 frozen specs, copied byte for byte, plus one fresh draft each made by `draftFor`. */
function specsWithDrafts(draftFor) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-refreeze-specs-'));
  for (const id of IDS) {
    const frozenBytes = fs.readFileSync(path.join(ROOT, 'bench', 'specs', `${id}.json`));
    fs.writeFileSync(path.join(dir, `${id}.json`), frozenBytes);
    const spec = JSON.parse(frozenBytes);
    const draft = { schema: 'qb-spec-draft/1', spec: draftFor(spec), oracle_draft: null, source: {} };
    fs.writeFileSync(path.join(dir, `${id}.draft.json`), JSON.stringify(draft, null, 2) + '\n');
  }
  return dir;
}
/** A fresh qualification that reproduces the frozen task exactly, graded by the grader whose hash is `gh`. */
const reproduced = (gh) => (spec) => ({ ...spec, qualification: { ...spec.qualification, grader_sha256: gh } });

/** A copy of the four grader files under a temp root, optionally with one byte appended to `changed`. */
function graderRoot(changed) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-refreeze-grader-'));
  for (const f of GRADER_FILES) {
    fs.mkdirSync(path.join(dir, path.dirname(f)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, f), path.join(dir, f));
  }
  if (changed) fs.appendFileSync(path.join(dir, changed), '\n');
  return dir;
}

const tmp = [];
after(() => { for (const d of tmp) fs.rmSync(d, { recursive: true, force: true }); });
const track = (d) => { tmp.push(d); return d; };

describe('KAN-44 B(i): the October 8 baseline (v1) is preserved', () => {
  test('GRADER_FILES is not narrowed', () => {
    assert.deepEqual(GRADER_FILES, ['bench/grader.js', 'bench/schemas.js', 'verify/tests.js', 'sandbox/agent/qb-test-reporter.mjs']);
  });

  test('v1 records the October fingerprint, which every frozen spec still carries', () => {
    const v1 = readJson(path.join(BASELINES, 'v1.json'));
    assert.equal(v1.schema, 'qb-grader-baseline/1');
    assert.equal(v1.version, 'v1');
    assert.equal(v1.grader.fingerprint, V1_FP);
    assert.equal(S.hashOf(v1.grader.files), V1_FP, 'the per-file hashes reproduce the October fingerprint');
    assert.deepEqual(Object.keys(v1.grader.files).sort(), [...GRADER_FILES].sort());
    assert.equal(v1.frozen_at.slice(0, 10), '2026-10-08');
    assert.equal(v1.frozen_commit, FREEZE_COMMIT);
    for (const id of IDS) assert.equal(readJson(path.join(ROOT, 'bench', 'specs', `${id}.json`)).qualification.grader_sha256, V1_FP, id);
  });

  test('task definitions, expected outcomes and negative controls are byte-identical to the October baseline', () => {
    const v1 = readJson(path.join(BASELINES, 'v1.json'));
    const v2 = readJson(path.join(BASELINES, 'v2.json'));
    assert.deepEqual(Object.keys(v1.tasks.specs).sort(), IDS);
    assert.equal(S.sha256(fs.readFileSync(path.join(ROOT, 'bench', 'specs.lock.json'))), v1.tasks.lock_sha256, 'bench/specs.lock.json');
    for (const id of IDS) {
      const spec = readJson(path.join(ROOT, 'bench', 'specs', `${id}.json`));
      const t = v1.tasks.specs[id];
      assert.equal(S.sha256(fs.readFileSync(path.join(ROOT, 'bench', 'specs', `${id}.json`))), t.spec_file_sha256, `${id} spec bytes`);
      assert.equal(lock.specs[id].sha256, S.specHash(spec), `${id} lock entry`);
      assert.equal(S.treeHash(path.join(ROOT, 'bench', 'suites', spec.suite.dir)), t.suite_tree_sha256, `${id} hidden suite`);
      assert.equal(S.treeHash(path.join(ROOT, 'bench', 'curation', id)), t.curation_tree_sha256, `${id} reference + incorrect trees`);
    }
    assert.deepEqual(v2.tasks, v1.tasks, 'v2 re-freezes the grader only: its task inventory IS the October one');
  });
});

describe('KAN-44 B(i): the v2 re-freeze record', () => {
  const v2 = () => readJson(path.join(BASELINES, 'v2.json'));

  test('v2 fingerprint is the current grader, computed the way graderHash does', () => {
    const r = v2();
    assert.equal(r.schema, 'qb-grader-baseline/1');
    assert.equal(r.version, 'v2');
    assert.equal(r.supersedes.version, 'v1');
    assert.equal(r.supersedes.fingerprint, V1_FP);
    assert.equal(r.grader.fingerprint, graderHash());
    assert.equal(S.hashOf(r.grader.files), r.grader.fingerprint);
    assert.deepEqual(r.grader.grader_files, GRADER_FILES);
    assert.match(r.refrozen_at, /^\d{4}-\d{2}-\d{2}$/);
  });

  test('v2 records the exact four-file diff from the freeze commit, with per-file blob SHAs', () => {
    const r = v2();
    assert.equal(r.diff.from_commit, FREEZE_COMMIT);
    assert.match(r.diff.to_commit, /^[0-9a-f]{40}$/);
    assert.deepEqual(Object.keys(r.diff.blobs).sort(), [...GRADER_FILES].sort());
    for (const f of GRADER_FILES) {
      assert.match(r.diff.blobs[f].before, /^[0-9a-f]{40}$/);
      assert.match(r.diff.blobs[f].after, /^[0-9a-f]{40}$/);
    }
    const stored = fs.readFileSync(path.join(ROOT, r.diff.file));
    assert.equal(S.sha256(stored), r.diff.sha256);
    const touched = [...stored.toString('utf8').matchAll(/^diff --git a\/(\S+) b\//gm)].map((m) => m[1]).sort();
    assert.deepEqual(touched, Object.keys(r.diff.blobs).filter((f) => r.diff.blobs[f].before !== r.diff.blobs[f].after).sort());
  });

  test('v2 lists exactly the five accepted commits, each with what changed and why grading is unaffected, and names any semantics change', () => {
    const r = v2();
    assert.deepEqual(r.accepted_changes.map((c) => c.commit.slice(0, 7)).sort(), [...ACCEPTED].sort());
    for (const c of r.accepted_changes) {
      assert.ok(c.files.length && c.files.every((f) => GRADER_FILES.includes(f)), c.commit);
      assert.ok(c.what_changed.length > 10 && c.why_grading_unaffected.length > 10, c.commit);
      assert.equal(typeof c.alters_grading_semantics, 'boolean', c.commit);
    }
    assert.ok(Array.isArray(r.semantics_affecting));
    assert.deepEqual(r.semantics_affecting.sort(), r.accepted_changes.filter((c) => c.alters_grading_semantics).map((c) => c.commit).sort());
  });
});

describe('KAN-44 B(i): the compare checks the selected baseline', () => {
  test('v2 on the current grader files: 30/30 reproduced, labelled as an updated grader baseline', () => {
    const specsDir = track(specsWithDrafts(reproduced(graderHash())));
    const r = R.run({ baseline: 'v2', specsDir });
    assert.equal(r.ok, true, r.lines.join('\n'));
    assert.equal(r.reproduced, 30);
    const v2 = readJson(path.join(BASELINES, 'v2.json'));
    assert.ok(r.summary.includes(`reproduction against an updated grader baseline (v2, re-frozen ${v2.refrozen_at})`), r.summary);
    assert.ok(!/unchanged October reproduction/i.test(r.lines.join('\n') + r.summary));
  });

  test('the default baseline is v2', () => {
    assert.equal(R.DEFAULT_BASELINE, 'v2');
    assert.equal(R.parseArgs([]).baseline, 'v2');
    assert.equal(R.parseArgs(['--baseline', 'v1']).baseline, 'v1');
    assert.equal(R.parseArgs(['--baseline=v1']).baseline, 'v1');
  });

  for (const f of ['bench/grader.js', 'bench/schemas.js', 'verify/tests.js', 'sandbox/agent/qb-test-reporter.mjs']) {
    test(`v2 still fails when ${f} changes`, () => {
      const gRoot = track(graderRoot(f));
      const changedFp = R.graderFingerprint(gRoot);
      assert.notEqual(changedFp, graderHash());
      const specsDir = track(specsWithDrafts(reproduced(changedFp)));
      const r = R.run({ baseline: 'v2', specsDir, graderRoot: gRoot });
      assert.equal(r.ok, false);
      assert.equal(r.reproduced, 0);
      assert.ok(r.lines.some((l) => l.includes(f) && /differs from baseline v2/.test(l)), r.lines.join('\n'));
      assert.ok(r.lines.filter((l) => /MISMATCH.*grader_sha256/.test(l)).length === 30);
    });
  }

  test('v2 still fails when one task changes its outcome (the comparison is not removed)', () => {
    const specsDir = track(specsWithDrafts((spec) => {
      const d = reproduced(graderHash())(spec);
      if (spec.id !== IDS[0]) return d;
      return { ...d, qualification: { ...d.qualification, incorrect: d.qualification.incorrect.map((i, k) => (k ? i : { ...i, outcome: 'pass' })) } };
    }));
    const r = R.run({ baseline: 'v2', specsDir });
    assert.equal(r.ok, false);
    assert.equal(r.reproduced, 29);
    assert.ok(r.lines.some((l) => l.startsWith(IDS[0]) && /MISMATCH.*incorrect/.test(l)));
  });

  test('v1 selected: reports the October mismatch honestly on the current grader', () => {
    const specsDir = track(specsWithDrafts(reproduced(graderHash())));
    const r = R.run({ baseline: 'v1', specsDir });
    assert.equal(r.ok, false);
    assert.equal(r.reproduced, 0);
    const mism = r.lines.filter((l) => /MISMATCH/.test(l));
    assert.equal(mism.length, 30);
    for (const l of mism) assert.ok(l.includes(`frozen "${V1_FP}" vs now "${graderHash()}"`), l);
    assert.ok(r.lines.some((l) => l.includes('bench/schemas.js') && /differs from baseline v1/.test(l)));
    assert.ok(r.lines.some((l) => l.includes('verify/tests.js') && /differs from baseline v1/.test(l)));
    assert.ok(/October 8 grader baseline \(v1\)/.test(r.summary), r.summary);
    assert.ok(!/updated grader baseline/.test(r.summary));
  });

  test('v1 selected on the October grader files: reproduces', () => {
    const v1 = readJson(path.join(BASELINES, 'v1.json'));
    // rebuild the October grader tree from the recorded diff: the current files with the v2 diff reversed
    const dir = track(graderRoot(null));
    const v2 = readJson(path.join(BASELINES, 'v2.json'));
    const p = spawnSync('git', ['apply', '-R', path.join(ROOT, v2.diff.file)], { cwd: dir, encoding: 'utf8' });
    assert.equal(p.status, 0, p.stderr);
    assert.equal(R.graderFingerprint(dir), v1.grader.fingerprint, 'reversing the recorded diff restores the October grader exactly');
    const specsDir = track(specsWithDrafts(reproduced(V1_FP)));
    const r = R.run({ baseline: 'v1', specsDir, graderRoot: dir });
    assert.equal(r.ok, true, r.lines.join('\n'));
    assert.ok(/October 8 grader baseline \(v1\)/.test(r.summary));
  });

  test('a frozen spec edited after October fails the task-inventory check under v2', () => {
    const specsDir = track(specsWithDrafts(reproduced(graderHash())));
    fs.appendFileSync(path.join(specsDir, `${IDS[0]}.json`), '\n');
    const r = R.run({ baseline: 'v2', specsDir });
    assert.equal(r.ok, false);
    assert.ok(r.lines.some((l) => l.includes(IDS[0]) && /not byte-identical to the October baseline/.test(l)), r.lines.join('\n'));
  });

  test('an unknown baseline is refused (CLI exit 2)', () => {
    assert.throws(() => R.loadBaseline('v9'), /unknown grader baseline/);
    const p = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'qb30-reproduce-check.js'), '--baseline', 'v9'], { encoding: 'utf8' });
    assert.equal(p.status, 2);
    assert.match(p.stderr, /unknown grader baseline/);
  });
});
