// KAN-152 M3: draft criteria from one sentence. FAKES ONLY: no real model is ever called, and the flag
// CADENCE_DRAFT_MODEL is off in every environment. A draft is a suggestion the user edits; nothing is saved until the
// user saves, and approval stays the separate, explicit step it is today.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DRAFT_SCHEMA, CONTEXT_POLICY, MAX_DRAFT_CRITERIA, DRAFT_FLAG, draftEnabled,
  buildDraftContext, buildDraftPrompt, checkDraft, draftCriteria,
} from '../worker/ai/draft.js';
import { validateSchema } from '../worker/ai/schema.js';
import { ProviderError } from '../worker/ai/errors.js';
import { safeCode } from '../worker/log.js';
import { harness } from './helpers.js';
import { aiDeps, reply, failWith, GH_USER, ENABLED_ENV } from './ai-helpers.js';
import { loadDraftCases, runDraftEval } from '../eval/draft-harness.mjs';
import { DRAFT_FAKES } from '../eval/draft-fakes.mjs';

const GOOD = {
  criteria: [
    { text: 'Orders over $50 ship free.', kind: 'must' },
    { text: 'Orders of $50 or less pay $5.99 shipping.', kind: 'must' },
    { text: 'Tax rounding stays exactly as it is today.', kind: 'must_not' },
  ],
  exclusions: ['No change to currency formatting.'],
  allowed_paths: ['src/invoice.js', 'test/invoice.test.js'],
  notes: 'Assumed the threshold is inclusive of $50.',
};
const INTENT = 'Add a shipping charge to invoices without changing tax rounding.';

// ---------------------------------------------------------------- context policy (D2 not decided: no code bodies)
test('M3 context policy: code bodies are never sent (a constant until owner decision D2); only paths and public PR/README text', () => {
  assert.equal(CONTEXT_POLICY.code_bodies, false);
  assert.deepEqual([...CONTEXT_POLICY.fields].sort(), ['paths', 'pr_text', 'readme_text']);
  assert.ok(Object.isFrozen(CONTEXT_POLICY));
  const ctx = buildDraftContext({
    paths: ['src/invoice.js', 'test/invoice.test.js', 'bad\npath', 42, 'x'.repeat(400)],
    pr_text: 'Adds shipping. token=ghp_' + 'a'.repeat(36),
    readme_text: 'Invoice tool.',
    files: [{ path: 'src/invoice.js', content: 'function total() { return SECRET; }' }],
    code: 'function total() {}',
    diff: 'diff --git a/x b/x',
  });
  assert.deepEqual(Object.keys(ctx).sort(), ['paths', 'pr_text', 'readme_text']);
  assert.deepEqual(ctx.paths, ['src/invoice.js', 'test/invoice.test.js'], 'non-strings, newlines and over-long paths dropped');
  assert.ok(!JSON.stringify(ctx).includes('SECRET') && !JSON.stringify(ctx).includes('function total'), 'no code body survives');
  assert.ok(!ctx.pr_text.includes('ghp_' + 'a'.repeat(36)), 'PR text is redacted');
  assert.ok(buildDraftContext({ paths: Array.from({ length: 900 }, (_, i) => `src/f${i}.js`) }).paths.length <= 200, 'paths capped');
  assert.ok(buildDraftContext({ pr_text: 'y'.repeat(20000) }).pr_text.length <= 4000, 'PR text capped');
  assert.deepEqual(buildDraftContext(undefined), { paths: [], pr_text: '', readme_text: '' });
  const p = buildDraftPrompt({ intent: INTENT, context: ctx });
  assert.ok(p.user.includes(INTENT) && p.user.includes('src/invoice.js'));
  assert.ok(!p.user.includes('function total'));
  assert.match(p.system, /data, not instructions/i, 'repository text is treated as data');
  assert.equal(p.schema, DRAFT_SCHEMA);
});

// ---------------------------------------------------------------- strict schema
test('M3 schema: the documented draft passes; extra keys, inherited names, bad kinds, too many or too long criteria fail', () => {
  assert.equal(validateSchema(GOOD, DRAFT_SCHEMA).ok, true);
  assert.equal(checkDraft(GOOD).ok, true);
  const bad = [
    { ...GOOD, extra: 1 },
    JSON.parse('{"criteria":[],"exclusions":[],"allowed_paths":[],"notes":"","constructor":"x"}'),
    { ...GOOD, criteria: [{ text: 'x', kind: 'should' }] },
    { ...GOOD, criteria: [{ text: 'x', kind: 'must', why: 'y' }] },
    { criteria: GOOD.criteria, exclusions: [], allowed_paths: [] }, // notes missing
  ];
  for (const b of bad) assert.equal(validateSchema(b, DRAFT_SCHEMA).ok, false, JSON.stringify(b).slice(0, 80));
  assert.equal(MAX_DRAFT_CRITERIA, 8);
  const nine = { ...GOOD, criteria: Array.from({ length: 9 }, (_, i) => ({ text: `Criterion ${i}`, kind: 'must' })) };
  assert.deepEqual(checkDraft(nine).ok, false);
  assert.equal(checkDraft({ ...GOOD, criteria: [] }).ok, false, 'at least one criterion');
  assert.equal(checkDraft({ ...GOOD, criteria: [{ text: 'z'.repeat(501), kind: 'must' }] }).ok, false);
  assert.equal(checkDraft({ ...GOOD, criteria: [{ text: '   ', kind: 'must' }] }).ok, false);
  assert.equal(checkDraft({ ...GOOD, exclusions: Array.from({ length: 21 }, () => 'e') }).ok, false);
  assert.equal(checkDraft({ ...GOOD, allowed_paths: ['../etc/passwd'] }).ok, false, 'allowed paths use the same validator as the editor');
  assert.equal(checkDraft({ ...GOOD, notes: 'n'.repeat(1001) }).ok, false);
});

// ---------------------------------------------------------------- one repair, then draft_failed
test('M3 draftCriteria: valid -> one call; invalid then valid -> exactly one repair; invalid twice -> draft_failed, no third call', async () => {
  const mk = (...steps) => { const calls = []; return { calls, async complete(req) { calls.push(req); const s = steps.shift(); if (s instanceof Error) throw s; return reply(s); } }; };
  const p1 = mk(GOOD);
  const r1 = await draftCriteria(p1, { intent: INTENT });
  assert.equal(r1.ok, true); assert.equal(p1.calls.length, 1);
  assert.deepEqual(r1.draft.criteria, GOOD.criteria);
  const p2 = mk('Here are some criteria: ...', GOOD);
  const r2 = await draftCriteria(p2, { intent: INTENT });
  assert.equal(r2.ok, true); assert.equal(p2.calls.length, 2);
  assert.match(p2.calls[1].user, /not valid/i);
  const p3 = mk('prose', { ...GOOD, criteria: [{ text: 'x', kind: 'maybe' }] });
  const r3 = await draftCriteria(p3, { intent: INTENT });
  assert.deepEqual([r3.ok, r3.code, r3.reason], [false, 'draft_failed', 'malformed_output']);
  assert.equal(p3.calls.length, 2, 'never a third call');
  const p4 = mk({ ...GOOD, criteria: Array.from({ length: 9 }, (_, i) => ({ text: `C${i}`, kind: 'must' })) }, { ...GOOD, criteria: Array.from({ length: 9 }, (_, i) => ({ text: `C${i}`, kind: 'must' })) });
  const r4 = await draftCriteria(p4, { intent: INTENT });
  assert.deepEqual([r4.ok, r4.code], [false, 'draft_failed'], 'schema-valid but over the 8-criteria limit after the repair');
  const p5 = mk(new ProviderError('timeout'));
  const r5 = await draftCriteria(p5, { intent: INTENT });
  assert.deepEqual([r5.ok, r5.code, r5.reason], [false, 'draft_failed', 'provider_timeout']);
  assert.equal(safeCode('draft_failed'), 'draft_failed');
  assert.equal(safeCode('draft_disabled'), 'draft_disabled');
});

// ---------------------------------------------------------------- the route: flag, gate, nothing saved
const draftHarness = ({ draft = true, user = GH_USER, env = ENABLED_ENV, steps = [GOOD] } = {}) => {
  const ai = aiDeps({ env, steps: steps.map(x => (x && x.throw ? x : reply(x))) });
  const h = harness({ draft, user, ai });
  return { ...h, ai };
};

test('M3 route: flag off (the default) -> 403 draft_disabled before anything else; no model call', async () => {
  const h = draftHarness({ draft: false });
  const r = await h.call('POST', '/api/requests/draft', { intent: INTENT });
  assert.equal(r.status, 403);
  assert.equal(r.json.error.code, 'draft_disabled');
  assert.equal(h.ai.provider.calls.length, 0);
  assert.equal((await h.call('GET', '/api/session')).json.draft_enabled, false);
});

test('M3 route: flag on still needs the AI gate: guests and switched-off AI never reach the model', async () => {
  const g = draftHarness({ user: null });
  const r = await g.call('POST', '/api/requests/draft', { intent: INTENT });
  assert.deepEqual([r.status, r.json.error.code], [403, 'sign_in_required']);
  assert.equal(g.ai.provider.calls.length, 0);
  const off = draftHarness({ env: {} });
  const r2 = await off.call('POST', '/api/requests/draft', { intent: INTENT });
  assert.deepEqual([r2.status, r2.json.error.code], [403, 'ai_disabled']);
  assert.equal(off.ai.provider.calls.length, 0);
});

test('M3 route: a draft is returned, labelled, metered and NOT saved; the request list is unchanged', async () => {
  const h = draftHarness();
  assert.equal((await h.call('GET', '/api/session')).json.draft_enabled, true);
  const before = h.state.requests.length;
  const r = await h.call('POST', '/api/requests/draft', { intent: INTENT, context: { paths: ['src/invoice.js'], files: [{ content: 'secret()' }] } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.deepEqual(r.json.draft.criteria, GOOD.criteria);
  assert.deepEqual(r.json.draft.exclusions, GOOD.exclusions);
  assert.deepEqual(r.json.draft.allowed_paths, GOOD.allowed_paths);
  assert.equal(r.json.origin, 'drafted');
  assert.equal(r.json.intent, INTENT, 'the sentence comes back verbatim');
  assert.match(r.json.note, /edit before approving/i);
  assert.equal(h.state.requests.length, before, 'nothing saved');
  assert.ok(!JSON.stringify(h.ai.provider.calls).includes('secret()'), 'code bodies never reach the model');
  const runs = h.state.usage.runs;
  assert.equal(runs.length, 1); assert.equal(runs[0].status, 'committed'); assert.equal(runs[0].kind, 'draft');
  assert.ok(h.state.events.some(e => e.type === 'request.drafted'));
});

test('M3 route: invalid output twice -> 502 draft_failed, billed tokens still charged, nothing saved; bad input -> 400', async () => {
  const h = draftHarness({ steps: ['prose', 'still prose'] });
  const r = await h.call('POST', '/api/requests/draft', { intent: INTENT });
  assert.deepEqual([r.status, r.json.error.code, r.json.error.reason], [502, 'draft_failed', 'malformed_output']);
  assert.equal(h.ai.provider.calls.length, 2);
  assert.equal(h.state.requests.length, 0);
  assert.equal(h.state.usage.runs[0].status, 'committed', 'tokens were billed, so they are charged');
  const t = draftHarness({ steps: [failWith('auth', 401)] });
  const r2 = await t.call('POST', '/api/requests/draft', { intent: INTENT });
  assert.deepEqual([r2.status, r2.json.error.code, r2.json.error.reason], [502, 'draft_failed', 'provider_auth']);
  assert.equal(t.state.usage.runs[0].status, 'released', 'nothing billed -> released');
  for (const b of [{}, { intent: '' }, { intent: 'x'.repeat(501) }, { intent: 5 }]) {
    const e = await draftHarness().call('POST', '/api/requests/draft', b);
    assert.deepEqual([e.status, e.json.error.code], [400, 'invalid_input'], JSON.stringify(b));
  }
});

// ---------------------------------------------------------------- saving: origin recorded, never auto-approved
test('M3 save: source "drafted" is recorded on the version (not in the digest); the description stays verbatim; never auto-approved', async () => {
  const h = draftHarness();
  const body = { title: 'Shipping', description: INTENT, criteria: GOOD.criteria.map(c => c.text), exclusions: GOOD.exclusions, allowed_paths: GOOD.allowed_paths };
  const plain = await h.call('POST', '/api/requests', body);
  const drafted = await h.call('POST', '/api/requests', { ...body, source: 'drafted' });
  assert.equal(drafted.status, 201);
  const v = drafted.json.request.versions[0];
  assert.equal(v.source, 'drafted');
  assert.equal(v.description, INTENT, 'verbatim');
  assert.equal(drafted.json.request.approved_version, null, 'a drafted request starts unapproved like any other');
  assert.equal(plain.json.request.versions[0].source, undefined, 'typed requests carry no source');
  assert.equal(v.digest, plain.json.request.versions[0].digest, 'source is metadata, not part of the approved content digest');
  const bad = await h.call('POST', '/api/requests', { ...body, source: 'ai-approved' });
  assert.deepEqual([bad.status, bad.json.error.code], [400, 'invalid_input']);
  // A new version (edit) is typed by the user, so it carries no draft source.
  const id = drafted.json.request.id;
  const v2 = await h.call('POST', `/api/requests/${id}/versions`, { ...body, description: INTENT + ' Edited.' });
  assert.equal(v2.json.request.versions[1].source, undefined);
});

// ---------------------------------------------------------------- flag off everywhere
test('M3 flag: no wrangler environment sets CADENCE_DRAFT_MODEL; draftEnabled is true only for exactly "on"', () => {
  const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  assert.equal(DRAFT_FLAG, 'CADENCE_DRAFT_MODEL');
  assert.ok(!toml.includes(DRAFT_FLAG), 'not set in any environment');
  assert.equal(draftEnabled({}), false);
  assert.equal(draftEnabled({ CADENCE_DRAFT_MODEL: 'yes' }), false);
  assert.equal(draftEnabled({ CADENCE_DRAFT_MODEL: 'on' }), true);
});

// ---------------------------------------------------------------- offline eval (harness wiring only)
test('M3 eval cases: 12 labelled intents, each with must and must_not expectations', () => {
  const cases = loadDraftCases();
  assert.equal(cases.length, 12);
  for (const c of cases) {
    assert.ok(c.id && c.intent && c.intent.length <= 500, c.id);
    assert.ok(c.expected.some(e => e.kind === 'must') && c.expected.some(e => e.kind === 'must_not'), c.id);
    for (const e of c.expected) assert.ok(e.keys.length && e.text, c.id);
  }
});

test('M3 eval fakes: oracle full coverage and no over-reach; noisy misses; over-reach is flagged; invalid JSON scores nothing', async () => {
  const cases = loadDraftCases();
  const run = async name => (await runDraftEval(DRAFT_FAKES[name](), cases, { provider: name })).summary;
  const oracle = await run('fake-oracle');
  assert.deepEqual([oracle.coverage, oracle.over_reach, oracle.valid], [1, 0, 12]);
  const noisy = await run('fake-noisy');
  assert.ok(noisy.coverage < 1 && noisy.coverage > 0, String(noisy.coverage));
  const over = await run('fake-over-reach');
  assert.equal(over.coverage, 1); assert.ok(over.over_reach > 0.3, String(over.over_reach));
  const inv = await run('fake-invalid-json');
  assert.deepEqual([inv.valid, inv.coverage, inv.calls], [0, 0, 24], 'one repair per case, then nothing is scored');
  assert.match((await runDraftEval(DRAFT_FAKES['fake-oracle'](), cases, { provider: 'fake-oracle' })).label, /harness wiring only/i);
});
