/**
 * KAN-44 senior ruling C: .github/workflows/qb30-reproduce.yml must not report a false green.
 *
 * Run 48168163597 on 4232087 printed 30 `MISMATCH grader_sha256` lines and still succeeded, because
 * `node scripts/qb30-reproduce-check.js | tee compare.log` ran under GitHub's default `bash -e {0}`
 * (no pipefail: the pipe's status is tee's). The repository build had the same pipe, the qualification
 * loop printed `qualify FAILED` and carried on, and the Install step swallowed a failing `npm ci --prefix bench`.
 *
 * These checks parse the workflow file itself and execute its run scripts in bash, exactly as GitHub runs them
 * (`shell: bash` = `bash --noprofile --norc -eo pipefail {0}`; unspecified = `bash -e {0}`), with fake `node` /
 * `npm` on PATH. Nothing here runs Docker, the grader, a model, the network or any credential path.
 */

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const WF = path.join(ROOT, '.github', 'workflows', 'qb30-reproduce.yml');
const SRC = fs.readFileSync(WF, 'utf8');

// ── minimal parser for this workflow's shape (no YAML dependency in the repo) ───────────────────────────
const unquote = (v) => v.replace(/^(['"])(.*)\1$/, '$2');

/** Workflow-level `defaults: run: shell:` (null when absent). */
function defaultShell(src) {
  const m = src.match(/^defaults:\s*\n((?:[ \t]+.*\n?)*)/m);
  if (!m) return null;
  const s = m[1].match(/^\s+run:\s*\n\s+shell:\s*(\S+)/m);
  return s ? unquote(s[1]) : null;
}

/** Steps of jobs.reproduce: [{ name, uses, if, shell, run }]. */
function steps(src) {
  const lines = src.split('\n');
  const at = lines.findIndex((l) => /^ {4}steps:\s*$/.test(l));
  assert.ok(at >= 0, 'jobs.reproduce.steps not found');
  const out = []; let cur = null;
  for (let i = at + 1; i < lines.length; i++) {
    const l = lines[i];
    if (l.trim() && !/^ {6}/.test(l)) break;                 // left the steps list
    let m = l.match(/^ {6}- (.*)$/);
    let body;
    if (m) { cur = {}; out.push(cur); body = m[1]; } else if ((m = l.match(/^ {8}(\S.*)$/))) body = m[1]; else continue;
    const kv = body.match(/^([\w-]+):\s*(.*)$/);
    if (!kv) continue;
    const [, key, val] = kv;
    if (key === 'run' && /^[|>][-+]?$/.test(val)) {           // block scalar: lines indented deeper than the key
      const buf = [];
      while (i + 1 < lines.length && (/^ {10}/.test(lines[i + 1]) || lines[i + 1].trim() === '')) buf.push(lines[++i].slice(10));
      while (buf.length && buf[buf.length - 1] === '') buf.pop();
      cur.run = buf.join('\n') + '\n';
    } else if (key === 'with') {
      cur.with = {};
      while (i + 1 < lines.length && /^ {10}/.test(lines[i + 1])) {
        const w = lines[++i].match(/^ {10}([\w-]+):\s*(.*)$/);
        if (w) cur.with[w[1]] = w[2];
        else if (cur.with._last) cur.with[cur.with._last] += '\n' + lines[i].trim();
        if (w) cur.with._last = w[1];
      }
    } else cur[key] = unquote(val);
  }
  return out;
}

const DEFAULT = defaultShell(SRC);
const STEPS = steps(SRC);
const runSteps = STEPS.filter((s) => s.run);
const byName = (re) => { const s = STEPS.find((x) => x.name && re.test(x.name)); assert.ok(s, `step ${re} not found`); return s; };

/** The bash argv GitHub uses for a step on ubuntu (docs: "Using a specific shell"). */
function argvFor(step) {
  const shell = step.shell || DEFAULT;
  if (shell === 'bash') return ['--noprofile', '--norc', '-eo', 'pipefail'];
  assert.equal(shell, null, `unexpected shell ${shell}`);
  return ['-e'];                                               // unspecified on a non-Windows runner: bash -e {0}
}
const hasPipefail = (step) => argvFor(step).includes('pipefail') || /^\s*set -[a-z]*o pipefail/m.test(step.run);

/** Run a step's script in bash inside `cwd`, with fake binaries (name -> sh body) first on PATH. */
function runStep(step, cwd, fakes) {
  const bin = path.join(cwd, '.fakebin');
  fs.mkdirSync(bin, { recursive: true });
  for (const [name, body] of Object.entries(fakes)) fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  const script = path.join(cwd, '.step.sh');
  fs.writeFileSync(script, step.run);
  const env = { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` };
  return spawnSync('bash', [...argvFor(step), script], { cwd, env, encoding: 'utf8' });
}
const tmp = (tag) => fs.mkdtempSync(path.join(os.tmpdir(), `qb-kan44-qb30-${tag}-`));

describe('KAN-44 C: qb30-reproduce.yml propagates every failure', () => {
  test('parser sanity: finds the steps this ruling is about', () => {
    assert.ok(runSteps.length >= 6, `only ${runSteps.length} run steps parsed`);
    for (const re of [/^Install$/, /^Build the 5 pinned/, /^Re-qualify/, /^Compare with the frozen/, /^Publish results/]) byName(re);
  });

  test('every run step that contains a pipe runs with pipefail', () => {
    const piped = runSteps.filter((s) => /[^|]\|[^|]/.test(s.run));
    assert.ok(piped.length >= 3, 'expected the build, qualify and compare pipes');
    const missing = piped.filter((s) => !hasPipefail(s)).map((s) => s.name);
    assert.deepEqual(missing, [], `piped steps without pipefail: ${missing.join(', ')}`);
  });

  test('build: a failing `node bench/repos.js build all` fails the step and build.log still has its output', () => {
    const dir = tmp('build');
    const r = runStep(byName(/^Build the 5 pinned/), dir, { node: 'echo "building tasks… repo-3 FAILED"; exit 1' });
    assert.notEqual(r.status, 0, 'build failure was swallowed by the pipe');
    assert.match(fs.readFileSync(path.join(dir, 'build.log'), 'utf8'), /repo-3 FAILED/);
  });

  test('compare: 30 MISMATCH lines + exit 1 fail the step (run 48168163597) and compare.log keeps every line', () => {
    const dir = tmp('compare');
    const lines = Array.from({ length: 30 }, (_, i) => `QB-${i}  MISMATCH  grader_sha256: frozen "a" vs now "b"`).join('\n');
    fs.writeFileSync(path.join(dir, 'mismatch.txt'), `${lines}\n\n0/30 frozen dev tasks reproduced identically on this machine; 30 did not.\n`);
    const r = runStep(byName(/^Compare with the frozen/), dir, { node: 'cat mismatch.txt; exit 1' });
    assert.notEqual(r.status, 0, 'compare failure was swallowed by the pipe (false green)');
    const log = fs.readFileSync(path.join(dir, 'compare.log'), 'utf8');
    assert.equal((log.match(/MISMATCH +grader_sha256/g) || []).length, 30);
  });

  // fake node for the qualify loop: `node -e …` lists the ids; `node bench/curate.js qualify B` fails with 3
  const QUALIFY_NODE = [
    'if [ "$1" = "-e" ]; then echo "A B C"; exit 0; fi',
    'echo "qualifying $3"',
    'if [ "$3" = "B" ]; then echo "grader: incorrect implementation passed"; exit 3; fi',
    'exit 0',
  ].join('\n');

  test('qualify loop: one failing task fails the step AFTER all tasks ran, and qualify.log has every iteration', () => {
    const dir = tmp('qualify');
    fs.mkdirSync(path.join(dir, 'bench', 'specs'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'bench', 'specs', 'OLD.draft.json'), '{}');
    const r = runStep(byName(/^Re-qualify/), dir, { node: QUALIFY_NODE });
    assert.notEqual(r.status, 0, `qualify failure did not fail the step:\n${r.stdout}${r.stderr}`);
    const log = fs.readFileSync(path.join(dir, 'qualify.log'), 'utf8');
    for (const id of ['A', 'B', 'C']) {
      assert.match(log, new RegExp(`^== ${id}$`, 'm'), `iteration ${id} missing from qualify.log`);
      assert.match(log, new RegExp(`^qualifying ${id}$`, 'm'), `qualify output for ${id} missing from qualify.log`);
    }
    assert.ok(log.indexOf('== C') > log.indexOf('qualify FAILED'), 'loop stopped at the failing task instead of continuing');
    assert.match(log, /qualify FAILED \(exit 3\)/);
    assert.ok(!fs.existsSync(path.join(dir, 'bench', 'specs', 'OLD.draft.json')), 'committed drafts must still be removed first');
  });

  test('qualify loop: all tasks passing -> step succeeds', () => {
    const dir = tmp('qualify-ok');
    fs.mkdirSync(path.join(dir, 'bench', 'specs'), { recursive: true });
    const r = runStep(byName(/^Re-qualify/), dir, { node: QUALIFY_NODE.replace('"$3" = "B"', '"$3" = "nope"') });
    assert.equal(r.status, 0, r.stdout + r.stderr);
  });

  test('qualify loop: an empty / failing id listing fails the step instead of qualifying nothing', () => {
    const dir = tmp('qualify-empty');
    fs.mkdirSync(path.join(dir, 'bench', 'specs'), { recursive: true });
    const r = runStep(byName(/^Re-qualify/), dir, { node: 'if [ "$1" = "-e" ]; then echo "cannot read specs.lock.json" >&2; exit 1; fi; exit 0' });
    assert.notEqual(r.status, 0, 'no ids -> zero iterations must not be green');
  });

  test('install: a failing `npm ci --prefix bench` fails the step (no `|| true`)', () => {
    const dir = tmp('install');
    fs.mkdirSync(path.join(dir, 'bench'));
    fs.writeFileSync(path.join(dir, 'bench', 'package-lock.json'), '{}');
    const r = runStep(byName(/^Install$/), dir, { npm: 'if [ "$2" = "--prefix" ]; then echo "bench npm ci failed" >&2; exit 1; fi; exit 0' });
    assert.notEqual(r.status, 0, 'bench npm ci failure was swallowed');
  });

  test('install: no bench lockfile -> skipped, step succeeds', () => {
    const dir = tmp('install-none');
    const r = runStep(byName(/^Install$/), dir, { npm: 'exit 0' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
  });

  test('required steps never swallow a failure with `|| true` / `|| echo`', () => {
    const report = byName(/^Publish results/);
    const bad = runSteps.filter((s) => s !== report && /\|\|\s*(true|:|echo)\b/.test(s.run)).map((s) => s.name);
    assert.deepEqual(bad, []);
  });

  test('compare still runs after a qualify failure, so compare.log is produced for the artifact', () => {
    assert.match(byName(/^Compare with the frozen/).if || '', /!cancelled\(\)|always\(\)/);
  });

  test('annotation and artifact upload steps run `if: always()`', () => {
    const report = byName(/^Publish results/);
    assert.equal(report.if, 'always()');
    const uploads = STEPS.filter((s) => s.uses && /^actions\/upload-artifact@/.test(s.uses));
    assert.ok(uploads.length >= 1, 'no artifact upload step');
    for (const u of uploads) {
      assert.equal(u.if, 'always()', `${u.uses} must run if: always()`);
      for (const f of ['build.log', 'qualify.log', 'compare.log']) assert.match(u.with.path, new RegExp(f.replace('.', '\\.')));
    }
  });

  test('annotation step itself never fails the job when logs are missing (it only reports)', () => {
    const dir = tmp('annotate');
    const r = runStep(byName(/^Publish results/), dir, {});
    assert.equal(r.status, 0, r.stdout + r.stderr);
  });
});
