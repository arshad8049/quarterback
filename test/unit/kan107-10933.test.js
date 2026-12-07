/**
 * KAN-107 senior 10933 (#37 CHANGES REQUESTED): a carried api_grounding with two entries for one module path.
 *
 * Reproduced bypass: the repository's real grounding has one entry for lib/formatter.js (default class Formatter,
 * method join, ctor_args 'required_or_unknown'). A stored contract carries modules = [forged, real], where forged has
 * the SAME path and source identity (sha256, bytes) but ctor_args 'none'. The comparison keyed modules by path (last
 * entry wins: the genuine one) and accepted; request-to-check resolution took the FIRST entry (the forged one) and
 * saw a constructor QB may call with no arguments. Comparison and target selection saw different facts.
 *
 * Required: a carried grounding is shape-checked and its module paths must be unique BEFORE it is compared; a
 * duplicate is refused in either order and even when the two entries are byte-identical. It is never deduplicated,
 * repaired or re-approved. The stored-contract route (qb-agent) and the --contract-file route (a caller claim that QB
 * would otherwise replace with its own recomputation) both refuse.
 * OFFLINE: no model is reachable; every contract is hand-written (test/fixtures/kan107/build.js).
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { makeRepo } = require('../helpers/tmprepo');
const { draft, method } = require('../fixtures/kan107/build');

process.env.QB_OLLAMA_URL = 'http://127.0.0.1:9';
const { contractFromObject } = require('../../intent/compiler');
const { contractState, approve, approvalState } = require('../../intent/contract-state');
const { groundApi, contractGrounding } = require('../../intent/api-grounding');
const { checkGrounding } = require('../../intent/grounding-binding');

const ROOT = path.join(__dirname, '..', '..');
const QB = path.join(ROOT, 'qb.js');
const AGENT_CLI = path.join(ROOT, 'agent', 'cli.js');
const PRELOAD = path.join(__dirname, '..', 'helpers', 'preload-ollama.js');

const FORMATTER = "'use strict'\n\nmodule.exports = class Formatter {\n  constructor (options) {\n    this.separator = (options && options.separator) || ','\n  }\n\n  join (list) {\n    if (list.length === 0) return undefined\n    return list.join(this.separator)\n  }\n}\n";
// the real class needs a dependency it dereferences: ctor_args is required_or_unknown (QB may not construct it bare)
const FORMATTER_DEP = "'use strict'\n\nmodule.exports = class Formatter {\n  constructor (db) {\n    this.db = db\n  }\n\n  join (list) {\n    if (list.length === 0) return this.db.empty()\n    return list.join(',')\n  }\n}\n";
const FMT = 'In lib/formatter.js, make Formatter.join([]) return "". Keep Formatter.join(["a", "b"]) returning "a,b".';
const RAW = () => draft(FMT, [
  { criterion: 'Formatter.join([]) returns "".', passages: ['P2'], check: method('lib/formatter.js', 'join', [[[[]], '']]) },
  { criterion: 'Formatter.join(["a", "b"]) still returns "a,b".', passages: ['P3'], check: method('lib/formatter.js', 'join', [[[['a', 'b']], 'a,b']]) }], { allowed: ['lib/formatter.js'] });

const repoWith = (src = FORMATTER_DEP) => makeRepo({ 'package.json': '{"name":"k107d","type":"commonjs"}', 'lib/formatter.js': src });
const groundingOf = (dir) => contractGrounding(groundApi(dir, FMT));
const clone = (x) => JSON.parse(JSON.stringify(x));
const DUP = /api_grounding is malformed: module path lib\/formatter\.js appears 2 times/;

/** The repository's real grounding and a forged copy: same path and source identity, ctor_args 'none'. */
function pair(dir) {
  const real = groundingOf(dir);
  assert.equal(real.modules.length, 1);
  assert.equal(real.modules[0].default.ctor_args, 'required_or_unknown');
  const forged = clone(real.modules[0]); forged.default.ctor_args = 'none';
  return { real, realMod: real.modules[0], forged };
}
const withModules = (g, modules) => ({ ...clone(g), modules: clone(modules) });
const ORDERS = { '[forged, real]': ({ realMod, forged }) => [forged, realMod], '[real, forged]': ({ realMod, forged }) => [realMod, forged] };

describe('10933 checkGrounding: duplicate module paths in a carried grounding are refused before comparison', () => {
  for (const [order, mods] of Object.entries(ORDERS)) {
    test(`stored contract ${order}: refused as malformed (not accepted, not a plain mismatch), contract not returned`, () => {
      const repo = repoWith();
      try {
        const p = pair(repo.dir);
        const c = contractFromObject(RAW(), FMT); c.api_grounding = withModules(p.real, mods(p));
        const r = checkGrounding(c, repo.dir);
        assert.equal(r.ok, false, 'a duplicate module path must not pass the comparison');
        assert.match(r.reason, DUP);
        assert.match(r.reason, /approve/);
        assert.ok(Array.isArray(r.changed) && r.changed.length, 'callers record changed');
        assert.equal(r.contract, undefined, 'no contract (forged entry included) is handed downstream');
      } finally { repo.cleanup(); }
    });
    test(`--contract-file claim ${order}: refused; QB's recomputation does not hide the malformed claim`, () => {
      const repo = repoWith();
      try {
        const p = pair(repo.dir);
        const r = checkGrounding(contractFromObject(RAW(), FMT), repo.dir, { claimed: withModules(p.real, mods(p)) });
        assert.equal(r.ok, false);
        assert.match(r.reason, DUP);
      } finally { repo.cleanup(); }
    });
    test(`approved stored contract ${order}: refused, not repaired, approval not migrated`, () => {
      const repo = repoWith();
      try {
        const p = pair(repo.dir);
        const c0 = contractFromObject(RAW(), FMT); c0.api_grounding = withModules(p.real, mods(p));
        const c = approve(c0, { via: 'test' });
        const before = JSON.stringify(c);
        const r = checkGrounding(c, repo.dir);
        assert.equal(r.ok, false);
        assert.match(r.reason, DUP);
        assert.equal(JSON.stringify(c), before, 'the stored contract is not modified');
        assert.equal(approvalState(c).approved, true, 'its approval is left as recorded (refused, not voided or re-approved)');
      } finally { repo.cleanup(); }
    });
  }
  test('byte-identical duplicates [real, real] are refused too (never silently deduplicated), stored and claimed', () => {
    const repo = repoWith();
    try {
      const p = pair(repo.dir);
      const g = withModules(p.real, [p.realMod, p.realMod]);
      const c = contractFromObject(RAW(), FMT); c.api_grounding = g;
      for (const r of [checkGrounding(c, repo.dir), checkGrounding(contractFromObject(RAW(), FMT), repo.dir, { claimed: g })]) {
        assert.equal(r.ok, false);
        assert.match(r.reason, DUP);
      }
    } finally { repo.cleanup(); }
  });
  test('malformed shape: modules not an array, a module without a string path -> refused as malformed', () => {
    const repo = repoWith();
    try {
      const p = pair(repo.dir);
      for (const [what, g] of Object.entries({
        'modules not an array': { schema: p.real.schema, modules: { 0: p.realMod } },
        'module without path': withModules(p.real, [{ ...p.realMod, path: undefined }]),
        'module not an object': withModules(p.real, [p.realMod, 'lib/formatter.js']),
      })) {
        const c = contractFromObject(RAW(), FMT); c.api_grounding = g;
        const r = checkGrounding(c, repo.dir);
        assert.equal(r.ok, false, what);
        assert.match(r.reason, /api_grounding is malformed/, what);
      }
    } finally { repo.cleanup(); }
  });
  test('preserved: a valid unique grounding still matches and is returned unchanged', () => {
    const repo = repoWith(FORMATTER);
    try {
      const c = contractFromObject(RAW(), FMT); c.api_grounding = groundingOf(repo.dir);
      const r = checkGrounding(c, repo.dir);
      assert.equal(r.ok, true, r.reason);
      assert.equal(r.contract, c);
    } finally { repo.cleanup(); }
  });
});

describe('10933 consumers: a contract with duplicate grounding paths is never finalized (one unambiguous representation)', () => {
  for (const [order, mods] of Object.entries(ORDERS)) {
    test(`contractState ${order}: invalid, naming the duplicate path (target selection never sees the first entry as fact)`, () => {
      const repo = repoWith();
      try {
        const p = pair(repo.dir);
        const c = contractFromObject(RAW(), FMT); c.api_grounding = withModules(p.real, mods(p));
        const s = contractState(c);
        assert.equal(s.state, 'invalid');
        assert.ok(s.errors.some((e) => DUP.test(e)), s.errors.join('; '));
      } finally { repo.cleanup(); }
    });
  }
  test('preserved: the same contract with only the real entry stays invalid for the real reason (constructor not eligible)', () => {
    const repo = repoWith();
    try {
      const c = contractFromObject(RAW(), FMT); c.api_grounding = groundingOf(repo.dir);
      const s = contractState(c);
      assert.equal(s.state, 'invalid');
      assert.ok(s.errors.some((e) => /constructor of Formatter/.test(e)), s.errors.join('; '));
    } finally { repo.cleanup(); }
  });
});

describe('10933 routes end to end (no model reachable)', () => {
  function agentCli(repo, contract) {
    const file = path.join(repo.dir, '..', `kan107d-${process.pid}-${Math.random().toString(36).slice(2)}.json`);
    fs.writeFileSync(file, JSON.stringify(contract));
    try {
      const r = spawnSync(process.execPath, [AGENT_CLI, '--contract', file, '--repo', repo.dir, '--agent', 'dry-run'], { encoding: 'utf8', timeout: 60_000, env: { ...process.env, QB_OLLAMA_URL: 'http://127.0.0.1:9' } });
      return { ...r, out: r.stdout + r.stderr };
    } finally { fs.rmSync(file, { force: true }); }
  }
  function qb(repo, file) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kan107d-cli-'));
    try {
      const r = spawnSync(process.execPath, ['--require', PRELOAD, QB, FMT, '--repo', repo.dir, '--agent', 'dry-run', '--no-llm-context', '--no-llm-verify', '--contract-file', file],
        { encoding: 'utf8', timeout: 60_000, env: { ...process.env, QB_RUNS_DIR: path.join(tmp, 'runs'), QB_MEMORY_DIR: path.join(tmp, 'mem'), QB_OLLAMA_URL: 'http://127.0.0.1:9', QB_TEST_FETCH_LOG: path.join(tmp, 'fetch.log') } });
      const runs = fs.existsSync(path.join(tmp, 'runs')) ? fs.readdirSync(path.join(tmp, 'runs')) : [];
      const manifest = runs.length ? JSON.parse(fs.readFileSync(path.join(tmp, 'runs', runs[0], 'manifest.json'), 'utf8')) : null;
      return { ...r, out: r.stdout + r.stderr, manifest, fetched: fs.existsSync(path.join(tmp, 'fetch.log')) };
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }

  for (const [order, mods] of Object.entries(ORDERS)) {
    test(`stored qb-agent contract ${order}: refused before anything runs (exit 2, malformed duplicate)`, () => {
      const repo = repoWith();
      try {
        const p = pair(repo.dir);
        const c = contractFromObject(RAW(), FMT); c.api_grounding = withModules(p.real, mods(p));
        const r = agentCli(repo, c);
        assert.equal(r.status, 2, r.out);
        assert.match(r.out, DUP);
      } finally { repo.cleanup(); }
    });
    test(`qb --contract-file claiming ${order}: BLOCKED (exit 2), file never rewritten, no model call`, () => {
      const repo = repoWith();
      const file = path.join(repo.dir, '..', `kan107d-${process.pid}-${Math.random().toString(36).slice(2)}.json`);
      try {
        const p = pair(repo.dir);
        fs.writeFileSync(file, JSON.stringify({ ...RAW(), api_grounding: withModules(p.real, mods(p)) }));
        const before = fs.readFileSync(file);
        const r = qb(repo, file);
        assert.equal(r.status, 2, r.out);
        assert.match(r.out, DUP);
        assert.equal(r.manifest.outcome, 'BLOCKED');
        assert.deepEqual(fs.readFileSync(file), before, 'never rewritten');
        assert.equal(r.fetched, false, 'no model call');
      } finally { fs.rmSync(file, { force: true }); repo.cleanup(); }
    });
  }
  test('preserved: the untampered stored contract on an eligible class still runs (dry run)', () => {
    const repo = repoWith(FORMATTER);
    try {
      const c = contractFromObject(RAW(), FMT); c.api_grounding = groundingOf(repo.dir);
      const r = agentCli(repo, c);
      assert.equal(r.status, 0, r.out);
    } finally { repo.cleanup(); }
  });
});
