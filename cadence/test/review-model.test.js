// KAN-152 Stage 0: provider-agnostic ReviewModel, strict output schema + repair retry, adapter stubs, offline eval.
// Fakes only: no real model, no network, no key. The Workers AI and OpenAI-compatible adapters are exercised with an
// injected fake binding / fake fetch; nothing here can reach a model host.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OUTPUT_SCHEMA, buildPrompt } from '../worker/ai/review.js';
import { anthropicProvider, MESSAGES_URL, ProviderError } from '../worker/ai/provider.js';
import { makeAiDeps } from '../worker/ai/routes.js';
import { createReviewModel, assertReviewModel, REVIEW_MODEL_KINDS } from '../worker/ai/model.js';
import { validateSchema, checkReviewOutput, completeWithRepair, REPAIR_NOTE } from '../worker/ai/schema.js';
import { workersAiProvider } from '../worker/ai/providers/workers-ai.js';
import { openAiCompatibleProvider } from '../worker/ai/providers/openai-compatible.js';
import { loadCases, caseVersion, runEval, renderMarkdown } from '../eval/harness.mjs';
import { FAKE_PROVIDERS } from '../eval/fakes.mjs';
import { ENABLED_ENV, GH_USER, FAKE_KEY } from './ai-helpers.js';

const VALID = { criteria: [{ criterion_id: 'C1', status: 'at-risk', finding: 'x', confidence: 'high', citations: [{ file: 'a.js', line: 3, quote: 'q' }] }], unrequested_changes: [], prior_findings: [] };
const REQ = { model: 'm', max_tokens: 100, system: 'sys', user: 'usr', schema: OUTPUT_SCHEMA };
const scripted = (texts) => { const calls = []; return { calls, async complete(req) { calls.push(req); const t = texts.shift(); if (t instanceof Error) throw t; return { text: t, usage: { input_tokens: 10, output_tokens: 5 }, stop_reason: 'end_turn' }; } }; };

// ---------------------------------------------------------------- strict schema
test('validateSchema accepts the documented output and rejects every structural violation', () => {
  assert.deepEqual(validateSchema(VALID, OUTPUT_SCHEMA), { ok: true, errors: [] });
  const bad = [
    [{ ...VALID, criteria: undefined }, /criteria.*required/],
    [{ ...VALID, extra: 1 }, /extra.*not allowed/],
    [{ ...VALID, criteria: [{ ...VALID.criteria[0], status: 'pass' }] }, /status.*one of/],
    [{ ...VALID, criteria: [{ ...VALID.criteria[0], citations: [{ file: 'a.js', line: 3.5, quote: 'q' }] }] }, /line.*integer/],
    [{ ...VALID, criteria: [{ ...VALID.criteria[0], confidence: 7 }] }, /confidence.*string/],
    [{ ...VALID, prior_findings: {} }, /prior_findings.*array/],
  ];
  for (const [v, re] of bad) {
    const r = validateSchema(v, OUTPUT_SCHEMA);
    assert.equal(r.ok, false);
    assert.match(r.errors.join('\n'), re);
  }
});

// KAN-152 senior 11283: lookups must be own-property only. An inherited name (constructor, toString, __proto__) is not a
// declared property, so with additionalProperties:false it is rejected at the root and in every nested object.
const PROTO_KEYS = ['constructor', 'toString', '__proto__'];
const VJ = JSON.stringify(VALID);
const withKey = (json, at, k) => {   // JSON text with "k": "extra" added at the root, in criteria[0] or in its first citation
  const o = JSON.parse(json);
  const target = at === 'root' ? o : at === 'criterion' ? o.criteria[0] : o.criteria[0].citations[0];
  const txt = JSON.stringify(target);
  const injected = txt.slice(0, -1) + `,${JSON.stringify(k)}:"extra"}`;
  return json.replace(txt, injected);
};
test('11283: validateSchema rejects inherited-name keys (constructor, toString, __proto__) at root and nested, from JSON.parse', () => {
  assert.equal(validateSchema(JSON.parse('{"criteria":[],"unrequested_changes":[],"prior_findings":[],"constructor":"extra"}'), OUTPUT_SCHEMA).ok, false);
  for (const at of ['root', 'criterion', 'citation']) for (const k of PROTO_KEYS) {
    const text = withKey(VJ, at, k);
    const parsed = JSON.parse(text);
    const r = validateSchema(parsed, OUTPUT_SCHEMA);
    assert.equal(r.ok, false, `${at} ${k} accepted`);
    assert.ok(r.errors.some(e => e.endsWith(`.${k}: not allowed`)), `${at} ${k}: ${r.errors.join('; ')}`);
    assert.equal(checkReviewOutput(text).ok, false, `checkReviewOutput ${at} ${k}`);
  }
});
test('11283: required fields must be own properties (an inherited value does not satisfy required)', () => {
  const inherited = Object.create({ criteria: [], unrequested_changes: [], prior_findings: [] });
  const r = validateSchema(inherited, OUTPUT_SCHEMA);
  assert.equal(r.ok, false);
  for (const k of ['criteria', 'unrequested_changes', 'prior_findings']) assert.ok(r.errors.includes(`$.${k}: required`), k);
  const crit = Object.assign(Object.create({ citations: [] }), { criterion_id: 'C1', status: 'at-risk', finding: 'x', confidence: 'high' });
  assert.equal(validateSchema({ criteria: [crit], unrequested_changes: [], prior_findings: [] }, OUTPUT_SCHEMA).ok, false);
});
test('11283: a constructor/__proto__ answer gets exactly one repair; a repeated invalid answer fails with no third call', async () => {
  const badRoot = withKey(VJ, 'root', 'constructor'), badNested = withKey(VJ, 'criterion', '__proto__');
  const fixed = scripted([badRoot, VJ]);
  const r1 = await completeWithRepair(fixed, REQ);
  assert.equal(fixed.calls.length, 2); assert.equal(r1.attempts, 2); assert.equal(r1.valid_first, false); assert.equal(r1.valid, true);
  assert.ok(fixed.calls[1].user.includes('$.constructor: not allowed'));
  const twice = scripted([badRoot, badNested, VJ]);
  const r2 = await completeWithRepair(twice, REQ);
  assert.equal(twice.calls.length, 2); assert.equal(r2.attempts, 2); assert.equal(r2.valid, false); assert.equal(r2.output, null);
  assert.ok(r2.errors.some(e => e.endsWith('.__proto__: not allowed')), r2.errors.join('; '));
});

test('checkReviewOutput: parses (fenced JSON allowed), then enforces the schema; prose is invalid', () => {
  assert.equal(checkReviewOutput(JSON.stringify(VALID)).ok, true);
  assert.equal(checkReviewOutput('```json\n' + JSON.stringify(VALID) + '\n```').ok, true);
  const prose = checkReviewOutput('Sure! Here is my review: everything looks fine.');
  assert.equal(prose.ok, false); assert.match(prose.errors[0], /not a JSON object/);
  assert.equal(checkReviewOutput(JSON.stringify({ criteria: [{ criterion_id: 'C1' }] })).ok, false);
});

// ---------------------------------------------------------------- repair retry policy
test('completeWithRepair: valid first answer -> one call', async () => {
  const p = scripted([JSON.stringify(VALID)]);
  const r = await completeWithRepair(p, REQ);
  assert.equal(r.attempts, 1); assert.equal(r.valid_first, true); assert.equal(r.valid, true);
  assert.deepEqual(r.output, VALID); assert.deepEqual(r.usage, { input_tokens: 10, output_tokens: 5 });
});

test('completeWithRepair: invalid then valid -> exactly one repair call that names the errors', async () => {
  const p = scripted(['not json', JSON.stringify(VALID)]);
  const r = await completeWithRepair(p, REQ);
  assert.equal(r.attempts, 2); assert.equal(r.valid_first, false); assert.equal(r.valid, true);
  assert.equal(p.calls.length, 2);
  assert.ok(p.calls[1].user.startsWith(REQ.user), 'the repair keeps the original request');
  assert.ok(p.calls[1].user.includes(REPAIR_NOTE));
  assert.match(p.calls[1].user, /not a JSON object/);
  assert.deepEqual(r.usage, { input_tokens: 20, output_tokens: 10 });
});

test('completeWithRepair: invalid twice -> invalid result, never a third call', async () => {
  const p = scripted(['nope', '{"criteria": 1}', JSON.stringify(VALID)]);
  const r = await completeWithRepair(p, REQ);
  assert.equal(r.attempts, 2); assert.equal(r.valid, false); assert.equal(r.output, null);
  assert.equal(p.calls.length, 2);
});

test('completeWithRepair: provider errors propagate (transport retries stay the caller\'s policy)', async () => {
  const p = scripted([new ProviderError('rate_limited', 429)]);
  await assert.rejects(completeWithRepair(p, REQ), e => e instanceof ProviderError && e.kind === 'rate_limited');
});

// ---------------------------------------------------------------- ReviewModel interface + Worker wiring unchanged
test('assertReviewModel accepts providers with complete() and rejects anything else', () => {
  assert.doesNotThrow(() => assertReviewModel({ complete() {} }));
  for (const bad of [null, {}, { complete: 1 }]) assert.throws(() => assertReviewModel(bad), /ReviewModel/);
  assert.deepEqual(REVIEW_MODEL_KINDS, ['anthropic', 'workers-ai', 'openai-compatible']);
});

test('createReviewModel defaults to the Anthropic provider; makeAiDeps sends byte-identical requests to before', async () => {
  const bodies = [];
  const spy = async (url, init) => { bodies.push({ url, headers: init.headers, body: init.body }); return new Response(JSON.stringify({ content: [{ type: 'text', text: JSON.stringify(VALID) }], usage: { input_tokens: 1, output_tokens: 1 }, stop_reason: 'end_turn' }), { status: 200 }); };
  const USAGE = { idFromName: n => ({ n }), get: () => ({ fetch: async () => Response.json({ ok: true }) }) }; // the gate also needs the ledger binding
  const deps = makeAiDeps({ ...ENABLED_ENV, USAGE }, GH_USER, { fetch: spy });
  assert.deepEqual(deps.reasons, []);
  const direct = anthropicProvider({ apiKey: FAKE_KEY, timeoutMs: deps.config.timeout_ms, fetch: spy });
  const viaFactory = createReviewModel(ENABLED_ENV, deps.config, { fetch: spy, anthropic: anthropicProvider });
  for (const p of [deps.provider, direct, viaFactory]) { assertReviewModel(p); await p.complete(REQ); }
  assert.equal(bodies.length, 3);
  for (const b of bodies) { assert.equal(b.url, MESSAGES_URL); assert.equal(b.body, bodies[1].body); assert.deepEqual(b.headers, bodies[1].headers); }
});

test('createReviewModel builds no provider for kinds the Worker does not wire yet', () => {
  assert.throws(() => createReviewModel({ ...ENABLED_ENV, CADENCE_REVIEW_MODEL: 'workers-ai' }, { timeout_ms: 1000 }, { anthropic: anthropicProvider }), /not wired/);
  assert.throws(() => createReviewModel(ENABLED_ENV, { timeout_ms: 1000 }), /constructor/);
});

// ---------------------------------------------------------------- adapter stubs (fake binding / fake fetch only)
test('workersAiProvider: Workers AI binding call shape, text + usage mapping, JSON-mode failure is bad_response', async () => {
  const calls = [];
  const binding = { async run(model, input) { calls.push({ model, input }); return calls.length === 1 ? { response: JSON.stringify(VALID), usage: { prompt_tokens: 120, completion_tokens: 30 } } : { response: VALID, usage: { prompt_tokens: 1, completion_tokens: 2 } }; } };
  const p = workersAiProvider(binding, '@cf/qwen/qwen3.8-27b');
  assertReviewModel(p);
  const r = await p.complete(REQ);
  assert.equal(calls[0].model, '@cf/qwen/qwen3.8-27b');
  assert.deepEqual(calls[0].input.messages, [{ role: 'system', content: 'sys' }, { role: 'user', content: 'usr' }]);
  assert.equal(calls[0].input.max_tokens, 100);
  assert.deepEqual(calls[0].input.response_format, { type: 'json_schema', json_schema: OUTPUT_SCHEMA });
  assert.deepEqual(JSON.parse(r.text), VALID);
  assert.deepEqual(r.usage, { input_tokens: 120, output_tokens: 30 });
  const r2 = await p.complete(REQ); // object responses are serialised
  assert.deepEqual(JSON.parse(r2.text), VALID);
  const failing = workersAiProvider({ async run() { throw new Error("5025: JSON Mode couldn't be met"); } }, 'm');
  await assert.rejects(failing.complete(REQ), e => e instanceof ProviderError && e.kind === 'bad_response');
  const down = workersAiProvider({ async run() { throw new Error('3040: capacity exceeded'); } }, 'm');
  await assert.rejects(down.complete(REQ), e => e instanceof ProviderError && e.kind === 'server');
  assert.throws(() => workersAiProvider(null, 'm'), /binding/);
});

test('openAiCompatibleProvider (vLLM): POST /v1/chat/completions with a strict json_schema; status mapping', async () => {
  const seen = [];
  const ok = async (url, init) => { seen.push({ url, init }); return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(VALID) }, finish_reason: 'stop' }], usage: { prompt_tokens: 50, completion_tokens: 7 } }), { status: 200 }); };
  const p = openAiCompatibleProvider('http://vllm.internal:8000/', { model: 'Qwen/Qwen3.8-27B-FP8', fetch: ok });
  assertReviewModel(p);
  const r = await p.complete(REQ);
  assert.equal(seen[0].url, 'http://vllm.internal:8000/v1/chat/completions');
  const body = JSON.parse(seen[0].init.body);
  assert.equal(body.model, 'Qwen/Qwen3.8-27B-FP8');
  assert.equal(body.max_tokens, 100);
  assert.deepEqual(body.messages, [{ role: 'system', content: 'sys' }, { role: 'user', content: 'usr' }]);
  assert.deepEqual(body.response_format, { type: 'json_schema', json_schema: { name: 'cadence_review', schema: OUTPUT_SCHEMA, strict: true } });
  assert.equal(seen[0].init.headers.authorization, undefined, 'no auth header unless a key is given');
  assert.deepEqual(r.usage, { input_tokens: 50, output_tokens: 7 });
  assert.equal(r.stop_reason, 'end_turn');
  for (const [status, kind] of [[429, 'rate_limited'], [503, 'server'], [401, 'auth'], [400, 'bad_request']]) {
    const q = openAiCompatibleProvider('http://x', { model: 'm', fetch: async () => new Response('{}', { status }) });
    await assert.rejects(q.complete(REQ), e => e instanceof ProviderError && e.kind === kind);
  }
  const len = openAiCompatibleProvider('http://x', { model: 'm', fetch: async () => new Response(JSON.stringify({ choices: [{ message: { content: '{' }, finish_reason: 'length' }] }), { status: 200 }) });
  assert.equal((await len.complete(REQ)).stop_reason, 'max_tokens');
  assert.throws(() => openAiCompatibleProvider('', { model: 'm' }), /base URL/);
});

// ---------------------------------------------------------------- eval cases
const CASES = loadCases();

test('eval cases: at least 12, covering gaps, satisfied criteria, unrelated changes and all-clear traps', () => {
  assert.ok(CASES.length >= 12, `${CASES.length} cases`);
  const tags = new Set(CASES.flatMap(c => c.tags));
  for (const t of ['gap', 'satisfied', 'unrelated']) assert.ok(tags.has(t), `tag ${t}`);
  assert.ok(CASES.filter(c => c.trap).length >= 3, 'trap cases');
  assert.ok(CASES.some(c => c.diff_file.startsWith('test/fixtures/c4/')), 'uses the C4 fixture diffs');
  assert.ok(CASES.some(c => c.id.startsWith('safety-stock')), 'uses the safety-stock example');
});

test('eval cases: every truth label is complete and every cited line exists in what the model is shown', () => {
  for (const c of CASES) {
    const version = caseVersion(c);
    const { index } = buildPrompt({ version, diff: c.diff });
    assert.deepEqual(Object.keys(c.truth).sort(), version.criteria.map(x => x.id).sort(), c.id);
    for (const [cid, t] of Object.entries(c.truth)) {
      assert.ok(['at-risk', 'no-evidence-of-violation', 'cannot-tell'].includes(t.status), `${c.id} ${cid}`);
      if (t.status === 'at-risk') {
        assert.ok(t.cite, `${c.id} ${cid}: an at-risk truth needs a citation`);
        assert.ok(index.get(t.cite.file)?.has(t.cite.line), `${c.id} ${cid}: ${t.cite.file}:${t.cite.line} not shown to the model`);
      }
    }
  }
});

// ---------------------------------------------------------------- the harness discriminates between providers
const score = async name => runEval(FAKE_PROVIDERS[name](), CASES, { provider: name, now: (() => { let t = 0; return () => (t += 7); })() });

test('fake-oracle: perfect on every metric', async () => {
  const s = (await score('fake-oracle')).summary;
  assert.equal(s.accuracy, 1); assert.equal(s.json_valid_first, 1); assert.equal(s.json_valid_after_retry, 1);
  assert.equal(s.citation_validity, 1); assert.equal(s.citation_validity_after_filter, 1);
  assert.equal(s.false_all_clear, 0); assert.equal(s.trap_cases_failed, 0);
  assert.equal(s.cases, CASES.length); assert.ok(s.latency_ms.p50 > 0); assert.ok(s.tokens.input > 0);
});

test('fake-noisy: lower accuracy and at least one false all-clear', async () => {
  const s = (await score('fake-noisy')).summary;
  assert.ok(s.accuracy < 1 && s.accuracy > 0.3, String(s.accuracy));
  assert.ok(s.false_all_clear > 0); assert.ok(s.false_alarm > 0);
  assert.equal(s.json_valid_first, 1);
});

test('fake-invalid-json: JSON validity 0 before and after the repair; nothing scored as a pass', async () => {
  const s = (await score('fake-invalid-json')).summary;
  assert.equal(s.json_valid_first, 0); assert.equal(s.json_valid_after_retry, 0);
  assert.equal(s.false_all_clear, 0, 'an invalid answer is cannot-tell, never an all-clear');
  assert.ok(s.accuracy < 0.5, String(s.accuracy));
});

test('fake-flaky-json: invalid first, valid after one repair', async () => {
  const s = (await score('fake-flaky-json')).summary;
  assert.equal(s.json_valid_first, 0); assert.equal(s.json_valid_after_retry, 1); assert.equal(s.accuracy, 1);
  assert.equal(s.calls, CASES.length * 2);
});

test('fake-bad-citations: citation validity 0; uncited at-risk downgraded to cannot-tell; filter leaves only real lines', async () => {
  const s = (await score('fake-bad-citations')).summary;
  assert.equal(s.citation_validity, 0); assert.equal(s.citation_validity_after_filter, 1);
  assert.ok(s.accuracy < 1); assert.equal(s.false_all_clear, 0);
});

test('fake-all-clear: fails every trap case', async () => {
  const s = (await score('fake-all-clear')).summary;
  assert.equal(s.trap_cases_failed, CASES.filter(c => c.trap).length);
  assert.ok(s.false_all_clear >= s.trap_cases_failed);
});

test('scorecard: JSON + markdown, deterministic for a fixed clock', async () => {
  const a = await score('fake-noisy'); const b = await score('fake-noisy');
  assert.deepEqual(a, b);
  const md = renderMarkdown(a);
  assert.match(md, /^# Cadence review-model scorecard — fake-noisy/m);
  for (const k of ['Accuracy', 'JSON valid (first answer)', 'JSON valid (after one repair)', 'Citation validity', 'False all-clear', 'Trap cases failed']) assert.ok(md.includes(k), k);
  assert.ok(a.cases.every(c => typeof c.id === 'string' && Array.isArray(c.criteria)));
});
