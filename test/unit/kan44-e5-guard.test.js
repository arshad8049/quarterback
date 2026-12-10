/**
 * KAN-44 (senior ruling after 11048/11049): qualification run 48623284730 failed E5 because three Node 20 skips were
 * not allowlisted. Approved fixes, both required before the next dispatch:
 *   A  a NEW allowlist version (unit-skips.v2.json) adding exactly those three tests: exact name and file, Node 20
 *      only, the documented `node:sqlite unavailable` reason, and required to execute and pass on Node 22 and 24.
 *      No broad name matching, no blanket SQLite exception. v1 stays byte-identical (the preserved run's policy).
 *   B  ordinary PR CI enforces the same E5 rules as qualification, through the SAME checker (e5Messages, shared by
 *      assembleReport and the new e5Gate), rejecting an unknown skip, a wrong reason, a required test missing or
 *      skipped on Node 22/24, and missing / unreadable / incomplete TAP. The unit jobs' own test status is untouched.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const E = require('../../scripts/candidate-evidence');

const ROOT = path.join(__dirname, '..', '..');
const DIR = path.join(ROOT, 'scripts', 'candidate-allowlists');
const read = (f) => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
const SQLITE = '^node:sqlite unavailable on node v20\\.\\d+\\.\\d+ \\(CI runs Node 22/24\\)$';
const REASON = 'node:sqlite unavailable on node v20.20.2 (CI runs Node 22/24)';
const NEW = [
  ['the real worker with production vars takes the Resend path (fetch faked, dummy key; Gmail secrets present but unused)', 'test/unit/qb37-deployment.test.js'],
  ['the real worker with staging vars sends nothing (simulated), even with a key present', 'test/unit/qb37-deployment.test.js'],
  ['welcome email scope copy', 'test/unit/site-scope-copy.test.js'],
];
const CTX = ['unit-node20/unit', 'unit-node22/unit', 'unit-node24/unit', 'offline-container/unit-offline'];

// A minimal node:test TAP: `ok` lines (optionally # SKIP reason) and complete totals.
function tap(rows) {
  const lines = ['TAP version 13'];
  rows.forEach(([name, skip], i) => lines.push(`ok ${i + 1} - ${name}${skip ? ` # SKIP ${skip}` : ''}`));
  const skipped = rows.filter((r) => r[1]).length;
  lines.push(`1..${rows.length}`, `# tests ${rows.length}`, '# suites 0', `# pass ${rows.length - skipped}`, '# fail 0', '# cancelled 0', `# skipped ${skipped}`, '# todo 0', '# duration_ms 1');
  return lines.join('\n') + '\n';
}
const BASE = [['some ordinary test']];
const node20 = (extra = []) => tap([...BASE, ...NEW.map(([n]) => [n, REASON]), ...extra]);
const ran = (extra = []) => tap([...BASE, ...NEW.map(([n]) => [n]), ...extra]);
const goodTaps = () => ({ 'unit-node20/unit': node20(), 'unit-node22/unit': ran(), 'unit-node24/unit': ran(), 'offline-container/unit-offline': ran() });

describe('A: allowlist v2 adds exactly the three named Node 20 SQLite skips', () => {
  const v1 = read('unit-skips.v1.json');
  const v2 = read('unit-skips.v2.json');
  test('v1 is unchanged (the preserved run was judged by it) and v2 is a valid new version', () => {
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(DIR, 'unit-skips.v1.json'))).digest('hex'),
      '4c160bf078c68ab7674d71971e890a7b9f96fd4c44892a499eb4e351d55efbf9');
    assert.equal(v2.version, 2);
    assert.equal(v2.schema, v1.schema);
    assert.deepEqual(E.validateSkipAllowlist(v2), []);
  });
  test('v2 = every v1 entry unchanged + exactly three new entries', () => {
    assert.deepEqual(v2.entries.slice(0, v1.entries.length), v1.entries);
    assert.equal(v2.entries.length, v1.entries.length + 3);
  });
  test('each new entry: exact name and file, Node 20 only, the documented reason, required on Node 22 and 24', () => {
    const added = v2.entries.slice(v1.entries.length);
    assert.deepEqual(added.map((e) => [e.name, e.file]), NEW);
    for (const e of added) {
      assert.equal(e.kind, 'skip');
      assert.equal(e.reason_match, SQLITE);
      assert.deepEqual(e.suites, ['unit-node20/unit']);
      assert.deepEqual(e.required_in, ['unit-node22/unit', 'unit-node24/unit']);
      assert.match(e.why, /KAN-44/);
      assert.ok(!/[*+?[\]]/.test(e.name), 'exact name, no pattern');
    }
  });
  test('qualification now loads v2 by default', () => {
    assert.equal(E.SKIP_ALLOWLIST_FILE, 'unit-skips.v2.json');
  });
});

describe('B: e5Gate (PR CI) uses the qualification checker', () => {
  test("run D's case: the three Node 20 skips fail under v1 and pass under v2 when Node 22/24 ran them", () => {
    const parsed = (t) => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, E.parseTap(v)]));
    const withV1 = E.e5Gate(parsed(goodTaps()), read('unit-skips.v1.json'));
    assert.equal(withV1.ok, false);
    assert.equal(withV1.failures.filter((f) => /not on the allowlist \(E5\)/.test(f)).length, 3);
    const withV2 = E.e5Gate(parsed(goodTaps()), read('unit-skips.v2.json'));
    assert.deepEqual(withV2.failures, []);
    assert.equal(withV2.ok, true);
  });
  const gate = (taps) => E.e5Gate(Object.fromEntries(Object.entries(taps).map(([k, v]) => [k, v == null ? null : E.parseTap(v)])), read('unit-skips.v2.json'));
  test('rejects an unknown skip', () => {
    const r = gate({ ...goodTaps(), 'unit-node22/unit': ran([['brand new test', 'flaky']]) });
    assert.equal(r.ok, false);
    assert.ok(r.failures.some((f) => /unit-node22\/unit: skip not on the allowlist \(E5\): brand new test/.test(f)), r.failures.join('\n'));
  });
  test('rejects a listed test skipped for a different reason', () => {
    const t = tap([...BASE, [NEW[0][0], 'needs Docker'], ...NEW.slice(1).map(([n]) => [n, REASON])]);
    const r = gate({ ...goodTaps(), 'unit-node20/unit': t });
    assert.equal(r.ok, false);
    assert.ok(r.failures.some((f) => f.includes(NEW[0][0]) && /not on the allowlist/.test(f)));
  });
  test('rejects a required test that is missing on Node 22', () => {
    const r = gate({ ...goodTaps(), 'unit-node22/unit': tap([...BASE, ...NEW.slice(1).map(([n]) => [n])]) });
    assert.equal(r.ok, false);
    assert.ok(r.failures.some((f) => f.includes(NEW[0][0]) && /must run and pass in unit-node22\/unit/.test(f)));
  });
  test('rejects a required test that is skipped on Node 24', () => {
    const r = gate({ ...goodTaps(), 'unit-node24/unit': tap([...BASE, [NEW[2][0], REASON], ...NEW.slice(0, 2).map(([n]) => [n])]) });
    assert.equal(r.ok, false);
    assert.ok(r.failures.some((f) => /unit-node24\/unit: skip not on the allowlist/.test(f)));
    assert.ok(r.failures.some((f) => /must run and pass in unit-node24\/unit/.test(f)));
  });
  test('missing, unreadable or incomplete TAP fails (never a pass)', () => {
    for (const ctx of CTX) {
      const missing = gate({ ...goodTaps(), [ctx]: null });
      assert.equal(missing.ok, false, ctx);
      assert.ok(missing.failures.some((f) => f.includes(ctx) && /no test results/.test(f)), ctx);
    }
    const trunc = gate({ ...goodTaps(), 'unit-node22/unit': ran().replace(/# tests[\s\S]*$/, '') });
    assert.ok(trunc.failures.some((f) => /unit-node22\/unit: TAP incomplete/.test(f)));
    assert.equal(gate({ ...goodTaps(), 'unit-node24/unit': '' }).ok, false);
  });
  test('an invalid allowlist fails the gate', () => {
    const r = E.e5Gate({}, { version: 2, entries: [{ kind: 'skip', name: 'x' }] });
    assert.equal(r.ok, false);
  });
  test('the same E5 messages as qualification: both call e5Messages', () => {
    const src = fs.readFileSync(path.join(ROOT, 'scripts', 'candidate-evidence.js'), 'utf8');
    const body = (fn) => src.slice(src.indexOf(`function ${fn}(`), src.indexOf('\n}\n', src.indexOf(`function ${fn}(`)));
    assert.match(body('assembleReport'), /e5Messages\(/);
    assert.match(body('e5Gate'), /e5Messages\(/);
    assert.doesNotMatch(body('assembleReport'), /skipPolicy\(/, 'no second copy of the E5 rules');
  });
  test('CLI: `e5 ctx=file.tap ...` exits 1 on a failure and 0 on a pass; a missing file is a failure', () => {
    const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'kan44-e5-'));
    const files = {};
    for (const [ctx, t] of Object.entries(goodTaps())) { const f = path.join(tmp, ctx.replace(/\W/g, '_') + '.tap'); fs.writeFileSync(f, t); files[ctx] = f; }
    const run = (m) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'candidate-evidence.js'), 'e5', ...Object.entries(m).map(([k, v]) => `${k}=${v}`), '--out', path.join(tmp, 'e5.json')], { encoding: 'utf8' });
    assert.equal(run(files).status, 0);
    assert.equal(run({ ...files, 'unit-node24/unit': path.join(tmp, 'nope.tap') }).status, 1);
    const { [CTX[3]]: _, ...three } = files;
    assert.equal(run(three).status, 1, 'all four contexts are required');
    fs.rmSync(tmp, { recursive: true, force: true });
  });
});

describe('B: ci.yml runs the gate after the unit jobs without masking their status', () => {
  const yml = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  const job = (name) => { const m = new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [a-z][\\w-]*:\\n|$)`).exec(yml); return m ? m[1] : ''; };
  test('an e5-skips job needs both unit jobs, runs even when they fail, and calls the shared checker on all four TAPs', () => {
    const j = job('e5-skips');
    assert.ok(j, 'e5-skips job');
    assert.match(j, /needs: \[unit, unit-offline-container\]/);
    assert.match(j, /if: always\(\)/);
    for (const a of ['evidence-unit-node20', 'evidence-unit-node22', 'evidence-unit-node24', 'evidence-unit-offline-container']) assert.match(j, new RegExp(a));
    assert.match(j, /node scripts\/candidate-evidence\.js e5 /);
    for (const c of CTX) assert.match(j, new RegExp(c.replace('/', '\\/') + '='));
    assert.doesNotMatch(j, /^\s*continue-on-error:|\|\| true/m);
  });
  test('the unit jobs keep their own failure status: the test step is unchanged and nothing is masked', () => {
    assert.match(job('unit'), /- name: Unit tests\n        run: npm run test:ci\n/);
    for (const n of ['unit', 'unit-offline-container']) assert.doesNotMatch(job(n), /^\s*continue-on-error:|\|\| true/m);
  });
});
