/**
 * KAN-44 senior ruling 11072 (approved separate work, F4 in 11071): Layer 2's model enrichment reports what actually
 * happened instead of swallowing it. The context package carries `enrichment.status` (enriched / skipped / timed_out /
 * failed / unparsable) with a reason, its duration and the deadline it ran under; the pipeline records a
 * `context.enrichment` event; and the console no longer prints "Context ready" for a degraded context. An opt-in,
 * L2-only deadline (QB_CONTEXT_CALL_TIMEOUT_MS) bounds that one call; the global per-call default (180 s) is unchanged.
 * Model-free: every fetch is a test stand-in; no Ollama, no network.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { makeRepo } = require('../helpers/tmprepo');

const ROOT = path.join(__dirname, '..', '..');
const CONTRACT = { id: 'c-l2', goal: 'Fix parseDuration minutes', required_behavior: ['parseDuration handles minutes'], constraints: [],
  acceptance_criteria: [{ id: 'AC-1', criterion: 'parseDuration("2m") returns 120000', kind: 'non_behavioral' }] };
const within = (ms, p, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${what} did not finish within ${ms}ms`)), ms).unref())]);
const withEnv = async (vars, fn) => {
  const old = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(vars)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  try { return await fn(); } finally { for (const [k, v] of Object.entries(old)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
};
/** Replace global.fetch for one test: `reply(url)` returns { status, content } or 'hang'. */
function stubFetch(reply) {
  const original = global.fetch; const calls = [];
  global.fetch = (url, init = {}) => {
    calls.push(String(url));
    const r = reply(String(url));
    if (r === 'hang') return new Promise(() => {});   // ignores the abort: only the deadline ends it
    return Promise.resolve({ ok: r.status === 200, status: r.status, json: async () => ({ message: { content: r.content } }) });
  };
  return { calls, restore: () => { global.fetch = original; } };
}
async function build(reply, { noLlm = false, env = {} } = {}) {
  const repo = makeRepo({ 'src/duration.js': 'function parseDuration(s) { return NaN; }\nmodule.exports = { parseDuration };\n', 'README.md': '# x\n' });
  const f = stubFetch(reply);
  try {
    return await withEnv({ QB_MODEL_CALL_TIMEOUT_MS: undefined, QB_CONTEXT_CALL_TIMEOUT_MS: undefined, ...env }, async () => {
      delete require.cache[require.resolve('../../context/builder')];
      const { buildContext } = require('../../context/builder');
      const ctx = await within(5000, buildContext(CONTRACT, repo.dir, { noLlm }), 'buildContext');
      return { ctx, calls: f.calls };
    });
  } finally { f.restore(); repo.cleanup(); }
}

describe('the context package says what the enrichment did', () => {
  test('--no-llm-context: skipped, and no model call is made', async () => {
    const { ctx, calls } = await build(() => ({ status: 200, content: '{}' }), { noLlm: true });
    assert.equal(ctx.enrichment.status, 'skipped');
    assert.equal(calls.length, 0);
  });
  test('a usable reply: enriched, with its duration', async () => {
    const { ctx } = await build(() => ({ status: 200, content: JSON.stringify({ agent_brief: 'Look at parseDuration', ranked_files: [] }) }));
    assert.equal(ctx.enrichment.status, 'enriched');
    assert.equal(ctx.agent_brief, 'Look at parseDuration');
    assert.ok(Number.isInteger(ctx.enrichment.ms) && ctx.enrichment.ms >= 0);
  });
  test('an HTTP error: failed, with the reason', async () => {
    const { ctx } = await build(() => ({ status: 500, content: '' }));
    assert.equal(ctx.enrichment.status, 'failed');
    assert.match(ctx.enrichment.reason, /Ollama 500/);
    assert.equal(ctx.agent_brief, null);
  });
  for (const [name, content] of [['not JSON', 'I think the file is fine'], ['an empty reply', ''], ['a JSON non-object', '42']]) {
    test(`${name}: unparsable`, async () => {
      const { ctx } = await build(() => ({ status: 200, content }));
      assert.equal(ctx.enrichment.status, 'unparsable');
      assert.equal(ctx.agent_brief, null);
    });
  }
  test('a hung model: timed_out at the global per-call deadline (pre-fix: indistinguishable from an HTTP error)', async () => {
    const { ctx } = await build(() => 'hang', { env: { QB_MODEL_CALL_TIMEOUT_MS: '200' } });
    assert.equal(ctx.enrichment.status, 'timed_out');
    assert.match(ctx.enrichment.reason, /timed out after 200ms/);
    assert.equal(ctx.enrichment.deadline_ms, 200);
  });
});

describe('opt-in L2-only deadline; the global default is preserved', () => {
  test('QB_CONTEXT_CALL_TIMEOUT_MS bounds the L2 call alone', async () => {
    const { ctx } = await build(() => 'hang', { env: { QB_CONTEXT_CALL_TIMEOUT_MS: '150' } });
    assert.equal(ctx.enrichment.status, 'timed_out');
    assert.equal(ctx.enrichment.deadline_ms, 150);
    assert.match(ctx.enrichment.reason, /timed out after 150ms/);
  });
  test('an invalid opt-in value is ignored: the global per-call deadline applies', async () => {
    for (const v of ['0', '-5', 'abc', '1.5']) {
      const { ctx } = await build(() => 'hang', { env: { QB_CONTEXT_CALL_TIMEOUT_MS: v, QB_MODEL_CALL_TIMEOUT_MS: '200' } });
      assert.equal(ctx.enrichment.deadline_ms, 200, v);
    }
  });
  test('the global per-call default stays 180000 ms, and other model calls do not take the L2 deadline', async () => {
    const budget = require('../../lib/budget');
    await withEnv({ QB_MODEL_CALL_TIMEOUT_MS: undefined, QB_CONTEXT_CALL_TIMEOUT_MS: '150' }, async () => {
      const run = budget.startRun({});
      try { assert.equal(run.usage().deadlines.model_call_ms, 180000); } finally { budget.endRun(); }
      const f = stubFetch(() => 'hang');
      try {
        // a non-L2 call still runs under the global deadline (here shortened to 300 ms for the test), not the 150 ms one
        await withEnv({ QB_MODEL_CALL_TIMEOUT_MS: '300' }, () => assert.rejects(within(4000, budget.modelCall('http://127.0.0.1:9/api/chat', {}), 'modelCall'), /timed out after 300ms/));
      } finally { f.restore(); }
    });
  });
});

describe('the pipeline records it, and the console names a degraded context', () => {
  test('runPipeline records a context.enrichment event with the package\'s enrichment', async () => {
    const store = require('../../run/store');
    const { runPipeline } = require('../../lib/qb-pipeline');
    const repo = makeRepo({ 'src/duration.js': 'module.exports = 1;\n', 'README.md': '# x\n' });
    const runsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kan44-l2-runs-'));
    try {
      const run = store.createRun({ kind: 'qb', request: CONTRACT.goal, repoPath: repo.dir, runsDir });
      // not approved: the run stops at the execution gate, after L2, without launching anything
      await runPipeline({ contract: { ...CONTRACT, scope: { allowed_changes: ['**'] } }, repoPath: repo.dir, agent: 'claude-code', maxRetries: 1, run,
        noLlmContext: true, noLlmVerify: true, runSandboxed: async () => { throw new Error('must not launch'); } });
      const ev = store.readEvents(run).filter((e) => e.type === 'context.enrichment');
      assert.equal(ev.length, 1);
      assert.equal(ev[0].data.status, 'skipped');
    } finally { repo.cleanup(); fs.rmSync(runsDir, { recursive: true, force: true }); }
  });
  test('describeEnrichment: "Context ready" only when enriched or deliberately skipped', () => {
    const { describeEnrichment } = require('../../context/builder');
    assert.equal(describeEnrichment({ status: 'enriched' }, 1200), 'Context ready  (1200ms)');
    assert.match(describeEnrichment({ status: 'skipped' }, 40), /^Context ready  \(40ms\): deterministic only/);
    assert.equal(describeEnrichment({ status: 'timed_out', deadline_ms: 180000 }, 180051), 'Context: degraded (model timed out after 180s)  (180051ms): deterministic context only');
    assert.match(describeEnrichment({ status: 'failed', reason: 'Ollama 500' }, 5), /^Context: degraded \(model call failed: Ollama 500\)/);
    assert.match(describeEnrichment({ status: 'unparsable' }, 5), /^Context: degraded \(model reply unusable\)/);
    assert.match(describeEnrichment(undefined, 5), /^Context: enrichment status unknown/);
  });
  test('qb.js prints the enrichment line, not a bare "Context ready"', () => {
    const src = fs.readFileSync(path.join(ROOT, 'qb.js'), 'utf8');
    assert.doesNotMatch(src, /log\('L2', `Context ready {2}\(\$\{ms\}ms\)`\)/);
    assert.match(src, /log\('L2', describeEnrichment\(context\.enrichment, ms\)\)/);
  });
  test('qb.js end-to-end: a hung L2 model call prints "Context: degraded (model timed out ...)" and records the event', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kan44-l2-e2e-'));
    const repo = makeRepo({ 'src/utils/helpers.js': 'function parseDuration(s) {\n  return NaN;\n}\nmodule.exports = { parseDuration };\n', 'README.md': '# demo\n' });
    try {
      const file = path.join(tmp, 'contract.json');
      fs.writeFileSync(file, JSON.stringify({ goal: 'Fix parseDuration', required_behavior: ['parseDuration handles minutes'],
        acceptance_criteria: [{ id: 'AC-1', criterion: 'parseDuration handles minutes', kind: 'non_behavioral', requirement_ids: ['R-1'] }],
        verification_plan: ['read helpers'], requirements: [{ id: 'R-1', quote: 'Fix parseDuration' }], scope: { allowed_changes: ['**'] } }));
      const script = path.join(tmp, 'agent.json');
      fs.writeFileSync(script, JSON.stringify({ attempts: [{ steps: [{ write: 'src/utils/helpers.js', content: 'function parseDuration(s) {\n  return 1;\n}\nmodule.exports = { parseDuration };\n' }] }] }));
      const runs = path.join(tmp, 'runs');
      // The first model call (L2: the contract comes from a file, so there is no L1 call) never answers; later calls
      // (the judge) answer "not met". No timer or socket is left behind, so the run ends normally.
      const hangFirst = path.join(tmp, 'hang-first.js');
      fs.writeFileSync(hangFirst, `let n = 0;
global.fetch = async () => {
  if (n++ === 0) return new Promise(() => {});
  const content = JSON.stringify({ met: false, evidence: 'not handled', repair: 'Handle minutes' });
  return { ok: true, status: 200, json: async () => ({ message: { content } }) };
};
`);
      const res = spawnSync(process.execPath, ['--require', hangFirst, '--require', path.join(ROOT, 'test/helpers/preload-fake-sandbox.js'),
        path.join(ROOT, 'qb.js'), 'Fix parseDuration', '--repo', repo.dir, '--agent', 'claude-code', '--max-retries', '1', '--contract-file', file],
      { encoding: 'utf8', timeout: 60_000, env: { ...process.env, NODE_TEST_CONTEXT: '', QB_FAKE_AGENT_SCRIPT: script, QB_FAKE_AGENT_COUNTER: path.join(tmp, 'counter'),
        QB_RUNS_DIR: runs, QB_MEMORY_DIR: path.join(tmp, 'mem'), QB_JUDGE_CACHE_DIR: path.join(tmp, 'jc'),
        QB_CONTEXT_CALL_TIMEOUT_MS: '300' } });
      assert.match(res.stdout, /Context: degraded \(model timed out after 0\.3s\)/, res.stdout + res.stderr);
      assert.doesNotMatch(res.stdout, /Context ready/);
      const store = require('../../run/store');
      const run = store.loadRun(fs.readdirSync(runs)[0], runs);
      const ev = store.readEvents(run).filter((e) => e.type === 'context.enrichment');
      assert.equal(ev.length, 1);
      assert.equal(ev[0].data.status, 'timed_out');
    } finally { repo.cleanup(); fs.rmSync(tmp, { recursive: true, force: true }); }
  });
});

/**
 * KAN-44 senior ruling 11125 (#72 corrections): "enriched" only when the reply is USABLE. The reply is validated whole
 * before any of it is used, and the rule is all-or-nothing: one invalid part discards the whole enrichment (no brief, no
 * re-ranking, no LLM reasons), the deterministic context is kept unchanged, and the status is `unparsable` with a reason.
 * Usable = a JSON object with a non-empty string agent_brief and a ranked_files array (empty allowed) whose every entry is
 * an object with a path from the deterministic relevant_files (no duplicates), priority primary|secondary|reference, and
 * a non-empty string reason.
 */
describe('11125: enriched only when the reply is usable (all-or-nothing)', () => {
  const ENTRY = { path: 'src/duration.js', priority: 'primary', reason: 'parseDuration lives here' };
  const reply = (obj) => () => ({ status: 200, content: JSON.stringify(obj) });
  const deterministic = async () => (await build(() => ({ status: 200, content: '{}' }), { noLlm: true })).ctx.relevant_files.map((f) => [f.path, f.reason]);

  test('a valid brief and ranking: enriched, and the LLM reason is applied', async () => {
    const { ctx } = await build(reply({ agent_brief: 'Look at parseDuration', ranked_files: [ENTRY] }));
    assert.equal(ctx.enrichment.status, 'enriched');
    assert.equal(ctx.agent_brief, 'Look at parseDuration');
    assert.equal(ctx.relevant_files.find((f) => f.path === 'src/duration.js').reason, 'parseDuration lives here');
  });

  const bad = [
    ['an empty object', {}],
    ['agent_brief missing', { ranked_files: [ENTRY] }],
    ['agent_brief empty', { agent_brief: '', ranked_files: [ENTRY] }],
    ['agent_brief whitespace only', { agent_brief: '   ', ranked_files: [] }],
    ['agent_brief not a string', { agent_brief: 42, ranked_files: [] }],
    ['ranked_files missing', { agent_brief: 'b' }],
    ['ranked_files an object', { agent_brief: 'b', ranked_files: {} }],
    ['ranked_files a string', { agent_brief: 'b', ranked_files: 'src/duration.js' }],
    ['an entry that is null', { agent_brief: 'b', ranked_files: [null] }],
    ['an entry that is a bare string', { agent_brief: 'b', ranked_files: ['src/duration.js'] }],
    ['an entry whose path is not a string', { agent_brief: 'b', ranked_files: [{ ...ENTRY, path: 42 }] }],
    ['an entry with an unknown (invented) path', { agent_brief: 'b', ranked_files: [{ ...ENTRY, path: 'src/nope.js' }] }],
    ['a duplicate path', { agent_brief: 'b', ranked_files: [ENTRY, { ...ENTRY, priority: 'secondary' }] }],
    ['an unknown priority', { agent_brief: 'b', ranked_files: [{ ...ENTRY, priority: 'top' }] }],
    ['a missing reason', { agent_brief: 'b', ranked_files: [{ path: ENTRY.path, priority: 'primary' }] }],
    ['an empty reason', { agent_brief: 'b', ranked_files: [{ ...ENTRY, reason: '' }] }],
    ['a reason that is not a string', { agent_brief: 'b', ranked_files: [{ ...ENTRY, reason: { x: 1 } }] }],
    ['partial: one valid entry and one invented path (the whole enrichment is discarded)', { agent_brief: 'b', ranked_files: [ENTRY, { ...ENTRY, path: 'src/nope.js' }] }],
  ];
  for (const [name, obj] of bad) {
    test(`${name}: unparsable with a reason, no brief, deterministic context unchanged, never throws`, async () => {
      const base = await deterministic();
      const { ctx } = await build(reply(obj));
      assert.equal(ctx.enrichment.status, 'unparsable', name);
      assert.ok(typeof ctx.enrichment.reason === 'string' && ctx.enrichment.reason.length > 0, 'reason');
      assert.equal(ctx.agent_brief, null);
      assert.deepEqual(ctx.relevant_files.map((f) => [f.path, f.reason]), base);
    });
  }
});

describe('11125: the L2 timeout override is ignored outside 1–2147483647 ms (and when not a safe integer)', () => {
  const ok = () => ({ status: 200, content: JSON.stringify({ agent_brief: 'b', ranked_files: [] }) });
  for (const v of ['1', '2147483647']) {
    test(`${v} is honoured`, async () => {
      const { ctx } = await build(ok, { env: { QB_CONTEXT_CALL_TIMEOUT_MS: v, QB_MODEL_CALL_TIMEOUT_MS: '200' } });
      assert.equal(ctx.enrichment.deadline_ms, Number(v));
    });
  }
  for (const v of ['0', '-5', 'abc', '1.5', '2147483648', '1e21', '9007199254740993', '99999999999999999999', '']) {
    test(`${JSON.stringify(v)} is ignored: the global per-call deadline applies`, async () => {
      const { ctx } = await build(ok, { env: { QB_CONTEXT_CALL_TIMEOUT_MS: v, QB_MODEL_CALL_TIMEOUT_MS: '200' } });
      assert.equal(ctx.enrichment.deadline_ms, 200);
    });
  }
});
