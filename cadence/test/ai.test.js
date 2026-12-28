// KAN-139 bounded AI review + KAN-142 privacy, usage limits, failure recovery.
// Every test runs against a scripted fake provider. Zero real model calls, no real API key.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { harness, approvedLinked, fakeGitHub, ghPull, PR_URL, GH_DIFF, HEAD, BASE } from './helpers.js';
import { aiDeps, ENABLED_ENV, FAKE_KEY, GH_USER, GH_USER_2, FLOOR_LINE, memStorage, reply, failWith, invoiceAnswer, fakeProvider } from './ai-helpers.js';
import { readAiConfig, PROPOSED_CAPS } from '../worker/ai/config.js';
import { GlobalLedger, UsageLedger } from '../worker/ai/ledger.js';
import { anthropicProvider, ProviderError } from '../worker/ai/provider.js';
import { buildPrompt, validateOutput, OUTPUT_SCHEMA, AI_FINDING_LABEL } from '../worker/ai/review.js';
import { PRICING, costUsd, PRICING_SOURCE } from '../worker/ai/pricing.js';
import { redactDiff } from '../worker/ai/redact.js';
import { Workspace } from '../worker/index.js';
import { makeAiDeps, aiGate } from '../worker/ai/routes.js';

async function seeded(ai) {
  const h = harness({ user: GH_USER, ai });
  await h.call('POST', '/api/fixtures/seed');
  return { h, rv: h.state.reviews[0] };
}
const C2 = rv => rv.items.find(i => i.criterion_id === 'C2');

// ---------------------------------------------------------------- switch-on conditions
test('engine is disabled unless key, AI_APPROVED=yes and all four caps are set; reasons are precise', () => {
  const off = readAiConfig({});
  assert.equal(off.enabled, false);
  assert.deepEqual(off.reasons.map(r => r.code), ['no_api_key', 'not_approved', 'cap_missing', 'cap_missing', 'cap_missing', 'cap_missing']);
  assert.deepEqual(off.reasons.filter(r => r.code === 'cap_missing').map(r => r.env), ['AI_CAP_USER_DAILY_USD', 'AI_CAP_USER_DAILY_REVIEWS', 'AI_CAP_GLOBAL_DAILY_USD', 'AI_CAP_GLOBAL_MONTHLY_USD']);
  assert.equal(off.caps_status, 'proposed');
  assert.deepEqual(off.proposed_caps, { user_daily_usd: 1, user_daily_reviews: 5, global_daily_usd: 10, global_monthly_usd: 25 });
  assert.deepEqual(PROPOSED_CAPS, off.proposed_caps);
  for (const drop of Object.keys(ENABLED_ENV)) {
    const env = { ...ENABLED_ENV }; delete env[drop];
    const c = readAiConfig(env);
    assert.equal(c.enabled, false, `disabled without ${drop}`);
    assert.equal(c.reasons.length, 1, drop);
  }
  assert.equal(readAiConfig({ ...ENABLED_ENV, AI_APPROVED: 'YES' }).enabled, false, 'exactly "yes"');
  assert.equal(readAiConfig({ ...ENABLED_ENV, AI_APPROVED: 'true' }).enabled, false);
  assert.equal(readAiConfig({ ...ENABLED_ENV, AI_CAP_GLOBAL_DAILY_USD: '0' }).enabled, false, 'caps must be positive');
  assert.equal(readAiConfig({ ...ENABLED_ENV, AI_CAP_USER_DAILY_REVIEWS: 'lots' }).enabled, false);
  const on = readAiConfig(ENABLED_ENV);
  assert.equal(on.enabled, true);
  assert.deepEqual(on.reasons, []);
  assert.equal(on.caps_status, 'configured');
  assert.equal(on.model, 'claude-sonnet-5-5');
  assert.ok(!JSON.stringify(on).includes(FAKE_KEY), 'the key value never appears in config output');
});

test('POST /api/reviews/:id/ai -> 403 ai_disabled with the reason list; the provider is never called', async () => {
  const ai = aiDeps({ env: { ANTHROPIC_API_KEY: FAKE_KEY }, steps: [reply(invoiceAnswer())] });
  const { h, rv } = await seeded(ai);
  const r = await h.call('POST', `/api/reviews/${rv.id}/ai`);
  assert.equal(r.status, 403);
  assert.equal(r.json.error.code, 'ai_disabled');
  assert.deepEqual(r.json.error.reasons.map(x => x.code), ['not_approved', 'cap_missing', 'cap_missing', 'cap_missing', 'cap_missing']);
  assert.equal(ai.provider.calls.length, 0);
  const none = harness();
  await none.call('POST', '/api/fixtures/seed');
  const r2 = await none.call('POST', `/api/reviews/${none.state.reviews[0].id}/ai`);
  assert.equal(r2.status, 403, 'no ai deps at all -> disabled');
  assert.ok(r2.json.error.reasons.length >= 1);
});

test('GET /api/ai: status, proposed caps, free allowance placeholder, pricing source, usage', async () => {
  const h = harness();
  const s = (await h.call('GET', '/api/ai')).json.ai;
  assert.equal(s.enabled, false);
  assert.equal(s.caps_status, 'proposed');
  assert.equal(s.caps_label, 'proposed — awaiting owner approval');
  assert.deepEqual(s.caps, PROPOSED_CAPS);
  assert.deepEqual(s.free_allowance, { reviews_per_month: 5, status: 'proposed' });
  assert.equal(s.pricing.model, 'claude-sonnet-5-5');
  assert.equal(s.pricing.source, PRICING_SOURCE);
  assert.deepEqual(s.usage.user, { today_usd: 0, today_reviews: 0, month_usd: 0 });
  const { h: h2 } = await seeded(aiDeps());
  const s2 = (await h2.call('GET', '/api/ai')).json.ai;
  assert.equal(s2.enabled, true);
  assert.equal(s2.caps_status, 'configured');
  assert.deepEqual(s2.usage.global, { today_usd: 0, month_usd: 0, pending_usd: 0 });
});

// ---------------------------------------------------------------- pricing
test('pricing for claude-sonnet-5-5 comes from the documented table: $2 / MTok input, $10 / MTok output', () => {
  assert.deepEqual(PRICING['claude-sonnet-5-5'], { input_per_mtok: 2, output_per_mtok: 10, cache_write_per_mtok: 2.5, cache_read_per_mtok: 0.1 });
  assert.equal(PRICING_SOURCE, 'https://platform.claude.com/docs/en/about-claude/pricing');
  assert.equal(costUsd('claude-sonnet-5-5', { input_tokens: 1_000_000, output_tokens: 0 }), 2);
  assert.equal(costUsd('claude-sonnet-5-5', { input_tokens: 0, output_tokens: 1_000_000 }), 10);
  assert.equal(costUsd('claude-sonnet-5-5', { input_tokens: 1000, output_tokens: 200 }), 0.004);
});

// ---------------------------------------------------------------- KAN-139 bounded review
test('invoice fixture: scripted C2 finding at src/invoice.js:6 is verified; AI stays advisory, never automated', async () => {
  const ai = aiDeps({ steps: [reply(invoiceAnswer())] });
  const { h, rv } = await seeded(ai);
  const r = await h.call('POST', `/api/reviews/${rv.id}/ai`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(ai.provider.calls.length, 1);
  const rev = r.json.review;
  const c2 = C2(rev);
  assert.equal(c2.ai.status, 'at-risk');
  assert.equal(c2.ai.advisory, true);
  assert.equal(c2.ai.uncited, false);
  assert.deepEqual(c2.ai.citations, [{ file: 'src/invoice.js', line: 6, quote: FLOOR_LINE.trim(), verified: true }]);
  assert.equal(c2.ai.line_ref, 'src/invoice.js:6');
  assert.equal(c2.ai.confidence, 'high');
  for (const i of rev.items) assert.equal(i.automated, null, 'AI never sets automated evidence');
  const f = rev.findings.filter(x => x.kind === 'ai');
  const f2 = f.find(x => x.criterion_id === 'C2');
  assert.equal(f2.file, 'src/invoice.js');
  assert.equal(f2.line, 6);
  assert.equal(f2.label, AI_FINDING_LABEL);
  assert.match(AI_FINDING_LABEL, /advisory/i);
  assert.equal(f2.fixture, false);
  assert.ok(rev.findings.some(x => x.kind === 'fixture'), 'the labelled fixture example stays separate');
  assert.equal(rev.ai.status, 'done');
  assert.equal(rev.ai_status, 'done');
  assert.equal(rev.ai.model, 'claude-sonnet-5-5');
  assert.equal(rev.ai.unrequested.length, 1);
  assert.match(rev.ai.unrequested[0].description, /Math\.floor/);
  assert.equal(rev.ai.unrequested[0].citations[0].verified, true);
  assert.equal(rev.status, 'open', 'AI never completes a review or makes a human decision');
  assert.ok(rev.items.every(i => i.human.state === 'open'));
  const exp = (await h.call('GET', `/api/reviews/${rv.id}/export`)).text;
  assert.match(exp, /AI \(advisory\): at-risk/);
});

test('a citation to a line that is not in the diff is dropped: finding becomes uncited and cannot-tell', async () => {
  const bad = invoiceAnswer();
  bad.criteria[1].citations = [{ file: 'src/invoice.js', line: 42, quote: FLOOR_LINE.trim() }];
  bad.criteria[2].citations = [{ file: 'test/invoice.test.js', line: 5, quote: 'test("this text is not on that line")' }];
  bad.criteria[0].citations = [{ file: 'src/nope.js', line: 1, quote: 'x' }];
  const ai = aiDeps({ steps: [reply(bad)] });
  const { h, rv } = await seeded(ai);
  const rev = (await h.call('POST', `/api/reviews/${rv.id}/ai`)).json.review;
  const c2 = C2(rev);
  assert.equal(c2.ai.status, 'cannot-tell');
  assert.equal(c2.ai.uncited, true);
  assert.equal(c2.ai.downgraded_from, 'at-risk');
  assert.deepEqual(c2.ai.citations, []);
  assert.equal(c2.ai.dropped_citations, 1);
  const c3 = rev.items.find(i => i.criterion_id === 'C3');
  assert.equal(c3.ai.status, 'cannot-tell', 'quote mismatch is dropped too');
  assert.equal(c3.ai.uncited, true);
  assert.ok(!rev.findings.some(f => f.kind === 'ai' && f.status === 'at-risk'));
  const f2 = rev.findings.find(f => f.kind === 'ai' && f.criterion_id === 'C2');
  assert.equal(f2.line, null);
  assert.equal(f2.uncited, true);
});

test('validateOutput: unknown statuses and criteria, missing criteria and a "passed" claim never upgrade anything', () => {
  const version = { criteria: [{ id: 'C1', text: 'a' }, { id: 'C2', text: 'b' }], exclusions: [] };
  const index = new Map([['a.js', new Map([[1, 'const a = 1;']])]]);
  const out = validateOutput({
    criteria: [
      { criterion_id: 'C1', status: 'passed', finding: 'All good', confidence: 'high', citations: [{ file: 'a.js', line: 1, quote: 'const a = 1;' }] },
      { criterion_id: 'C9', status: 'at-risk', finding: 'ghost', confidence: 'high', citations: [] },
    ],
    unrequested_changes: [{ description: 'uncited change', citations: [{ file: 'a.js', line: 7, quote: 'x' }] }],
    prior_findings: [{ prior_id: 'fnd_unknown', outcome: 'resolved', note: '' }],
  }, { version, index, prior: [] });
  assert.equal(out.assessments.C1.status, 'cannot-tell');
  assert.equal(out.assessments.C1.citations[0].verified, true);
  assert.equal(out.assessments.C2.status, 'cannot-tell');
  assert.match(out.assessments.C2.finding, /no assessment/i);
  assert.ok(!('C9' in out.assessments));
  assert.equal(out.unrequested[0].uncited, true);
  assert.deepEqual(out.reassessment, []);
});

test('the prompt is bounded by the approved version; the PR description is never sent', async () => {
  const ai = aiDeps({ steps: [reply({ criteria: [], unrequested_changes: [], prior_findings: [] })] });
  const h = harness({ user: GH_USER, ai });
  const { id, linkId } = await approvedLinked(h);
  const rv = (await h.call('POST', '/api/reviews', { request_id: id, link_id: linkId })).json.review;
  await h.call('POST', `/api/reviews/${rv.id}/ai`);
  const req = ai.provider.calls[0];
  const all = JSON.stringify(req);
  assert.ok(!all.includes('Author says'), 'PR description is not intent and is not sent');
  assert.ok(!all.includes(ghPull().title), 'PR title is not sent either');
  assert.match(all, /Orders over \$50 ship free/);
  assert.match(all, /No change to currency formatting/);
  assert.match(req.system, /ground truth/i);
  assert.match(req.system, /untrusted/i);
  assert.deepEqual(req.schema, OUTPUT_SCHEMA);
  assert.equal(req.model, 'claude-sonnet-5-5');
  assert.equal(req.max_tokens, readAiConfig(ENABLED_ENV).max_output_tokens);
});

test('truncation: lockfiles and binaries are dropped, the rest fits the token budget, and the notice says what was dropped', () => {
  const block = (p, n) => [`diff --git a/${p} b/${p}`, 'index 1..2 100644', `--- a/${p}`, `+++ b/${p}`, `@@ -0,0 +1,${n} @@`, ...Array.from({ length: n }, (_, i) => `+line ${i} of ${p} ` + 'x'.repeat(60))].join('\n');
  const bin = ['diff --git a/logo.png b/logo.png', 'index 1..2 100644', 'Binary files a/logo.png and b/logo.png differ'].join('\n');
  const diff = [block('src/a.js', 20), block('package-lock.json', 400), bin, block('src/b.js', 20), block('src/huge.js', 3000), ''].join('\n');
  const version = { n: 1, description: 'd', criteria: [{ id: 'C1', text: 'c' }], exclusions: [] };
  const p = buildPrompt({ version, diff, prior: [], maxInputTokens: 6000 });
  const text = p.user;
  assert.ok(text.includes('src/a.js') && text.includes('src/b.js'));
  assert.ok(!text.includes('line 0 of package-lock.json'), 'lockfile content is not sent');
  const by = Object.fromEntries(p.truncation.dropped.map(d => [d.file, d.reason]));
  assert.equal(by['package-lock.json'], 'lockfile');
  assert.equal(by['logo.png'], 'binary');
  assert.ok(by['src/huge.js'] === 'budget' || by['src/huge.js'] === 'partial', JSON.stringify(by));
  assert.equal(p.truncation.truncated, true);
  assert.match(p.truncation.notice, /package-lock\.json \(lockfile\)/);
  assert.match(text, /package-lock\.json \(lockfile\)/, 'the model is told what it did not see');
  assert.ok(p.estimated_input_tokens <= 6000, String(p.estimated_input_tokens));
  const small = buildPrompt({ version, diff: block('src/a.js', 3) + '\n', prior: [], maxInputTokens: 60000 });
  assert.equal(small.truncation.truncated, false);
  assert.deepEqual(small.truncation.dropped, []);
});

test('truncation notice is stored on the review after a run', async () => {
  const ai = aiDeps({ env: { ...ENABLED_ENV, AI_MAX_INPUT_TOKENS: '3000' }, steps: [reply(invoiceAnswer())] });
  const { h, rv } = await seeded(ai);
  const rev = (await h.call('POST', `/api/reviews/${rv.id}/ai`)).json.review;
  assert.equal(typeof rev.ai.truncation.truncated, 'boolean');
  assert.ok(Array.isArray(rev.ai.truncation.dropped));
  assert.equal(rev.ai.truncation.budget_tokens, 3000);
});

test('secrets in the diff are redacted before sending; line numbers are preserved', async () => {
  const leak = 'sk-ant-api03-' + 'A'.repeat(40);
  const aws = 'AKIA' + 'B'.repeat(16);
  const raw = [
    'diff --git a/cfg.js b/cfg.js', 'index 1..2 100644', '--- a/cfg.js', '+++ b/cfg.js', '@@ -0,0 +1,7 @@',
    `+const key = "${leak}";`, `+const aws = '${aws}';`, '+-----BEGIN RSA PRIVATE KEY-----', '+MIIEowIBAAKCAQEAsecretbody', '+-----END RSA PRIVATE KEY-----',
    '+const password = "hunter2hunter2";', '+module.exports = { key };', '',
  ].join('\n');
  const red = redactDiff(raw);
  assert.equal(red.text.split('\n').length, raw.split('\n').length);
  for (const s of [leak, aws, 'MIIEowIBAAKCAQEAsecretbody', 'hunter2hunter2']) assert.ok(!red.text.includes(s), s);
  assert.ok(red.count >= 4);
  assert.match(red.text, /\+module\.exports = \{ key \};/);
  const ai = aiDeps({ steps: [reply({ criteria: [], unrequested_changes: [], prior_findings: [] })] });
  const h = harness({ user: GH_USER, ai, fetchGitHub: fakeGitHub({ 'https://api.github.com/repos/octo/demo/pulls/7|diff': () => ({ status: 200, body: raw }) }) });
  const { id, linkId } = await approvedLinked(h);
  const rv = (await h.call('POST', '/api/reviews', { request_id: id, link_id: linkId })).json.review;
  await h.call('POST', `/api/reviews/${rv.id}/ai`);
  const sent = JSON.stringify(ai.provider.calls[0]);
  assert.ok(!sent.includes(leak) && !sent.includes(aws) && !sent.includes('MIIEowIBAAKCAQEAsecretbody'));
  assert.match(sent, /<redacted>/);
});

// ---------------------------------------------------------------- failures and recovery
test('malformed JSON -> one retry -> ai_failed (502); the review is still usable and can be retried', async () => {
  const ai = aiDeps({ steps: [reply('{not json'), reply('still not json')] });
  const { h, rv } = await seeded(ai);
  const r = await h.call('POST', `/api/reviews/${rv.id}/ai`);
  assert.equal(r.status, 502);
  assert.equal(r.json.error.code, 'ai_failed');
  assert.equal(r.json.error.reason, 'malformed_output');
  assert.equal(r.json.error.retryable, true);
  assert.equal(r.persist, true, 'the failure state is persisted');
  assert.equal(ai.provider.calls.length, 2, 'exactly one retry');
  const got = (await h.call('GET', `/api/reviews/${rv.id}`)).json.review;
  assert.equal(got.ai.status, 'ai_failed');
  assert.equal(got.ai_status, 'ai_failed');
  assert.ok(got.items.every(i => i.ai === null));
  const d = await h.call('PUT', `/api/reviews/${rv.id}/items/C1`, { state: 'supported', note: 'checked by hand' });
  assert.equal(d.status, 200, 'decisions still work after an AI failure');
  ai.provider.calls.length = 0;
  h.deps.ai.provider = fakeProvider([reply(invoiceAnswer())]);
  const again = await h.call('POST', `/api/reviews/${rv.id}/ai`);
  assert.equal(again.status, 200);
  assert.equal(again.json.review.ai.status, 'done');
});

test('malformed once, then valid -> done after one retry', async () => {
  const ai = aiDeps({ steps: [reply('```json\n{oops'), reply(invoiceAnswer())] });
  const { h, rv } = await seeded(ai);
  const r = await h.call('POST', `/api/reviews/${rv.id}/ai`);
  assert.equal(r.status, 200);
  assert.equal(ai.provider.calls.length, 2);
  assert.equal(r.json.review.ai.attempts, 2);
});

test('provider 429 twice -> backoff once -> ai_failed; the reservations are released', async () => {
  const ai = aiDeps({ steps: [failWith('rate_limited', 429), failWith('rate_limited', 429)] });
  const { h, rv } = await seeded(ai);
  const r = await h.call('POST', `/api/reviews/${rv.id}/ai`);
  assert.equal(r.status, 502);
  assert.equal(r.json.error.reason, 'provider_rate_limited');
  assert.equal(ai.slept.length, 1, 'one backoff');
  assert.equal(ai.provider.calls.length, 2);
  const g = await ai.ledger.status({ at: h.deps.now() });
  assert.deepEqual(g, { today_usd: 0, month_usd: 0, pending_usd: 0 });
  const s = (await h.call('GET', '/api/ai')).json.ai;
  assert.deepEqual(s.usage.user, { today_usd: 0, today_reviews: 0, month_usd: 0 }, 'a released run does not count');
});

test('provider 5xx then success -> done; usage is settled at the actual tokens', async () => {
  const ai = aiDeps({ steps: [failWith('server', 529), reply(invoiceAnswer(), { input_tokens: 5000, output_tokens: 1000 })] });
  const { h, rv } = await seeded(ai);
  const r = await h.call('POST', `/api/reviews/${rv.id}/ai`);
  assert.equal(r.status, 200);
  assert.equal(ai.slept.length, 1);
  const g = await ai.ledger.status({ at: h.deps.now() });
  assert.equal(g.pending_usd, 0);
  assert.equal(g.today_usd, 0.02, '5000 in x $2/MTok + 1000 out x $10/MTok');
  const s = (await h.call('GET', '/api/ai')).json.ai;
  assert.deepEqual(s.usage.user, { today_usd: 0.02, today_reviews: 1, month_usd: 0.02 });
  assert.deepEqual(r.json.review.ai.usage, { input_tokens: 5000, output_tokens: 1000, cost_usd: 0.02, estimated: false });
});

test('timeout -> ai_failed (provider_timeout), not retried; the unknown cost is charged conservatively', async () => {
  const ai = aiDeps({ steps: [failWith('timeout')] });
  const { h, rv } = await seeded(ai);
  const r = await h.call('POST', `/api/reviews/${rv.id}/ai`);
  assert.equal(r.status, 502);
  assert.equal(r.json.error.reason, 'provider_timeout');
  assert.equal(ai.provider.calls.length, 1);
  const g = await ai.ledger.status({ at: h.deps.now() });
  assert.equal(g.pending_usd, 0);
  assert.ok(g.today_usd > 0, 'a timed-out call may have been billed; it is charged at the per-call maximum');
  const got = (await h.call('GET', `/api/reviews/${rv.id}`)).json.review;
  assert.equal(got.ai.usage.estimated, true);
});

test('refusal stop reason -> ai_failed (provider_refused), no retry', async () => {
  const ai = aiDeps({ steps: [{ text: '', usage: { input_tokens: 100, output_tokens: 0 }, stop_reason: 'refusal' }] });
  const { h, rv } = await seeded(ai);
  const r = await h.call('POST', `/api/reviews/${rv.id}/ai`);
  assert.equal(r.status, 502);
  assert.equal(r.json.error.reason, 'provider_refused');
  assert.equal(ai.provider.calls.length, 1);
});

test('stale reviews are refused (409) and a running review is not run twice (409 ai_running)', async () => {
  let release;
  const gate = new Promise(r => { release = r; });
  const ai = aiDeps({ steps: [async () => { await gate; return reply(invoiceAnswer()); }] });
  const { h, rv } = await seeded(ai);
  const p1 = h.call('POST', `/api/reviews/${rv.id}/ai`);
  await new Promise(r => setTimeout(r, 5));
  const p2 = await h.call('POST', `/api/reviews/${rv.id}/ai`);
  assert.equal(p2.status, 409);
  assert.equal(p2.json.error.code, 'ai_running');
  release();
  assert.equal((await p1).status, 200);
  const q = h.state.requests[0];
  await h.call('POST', `/api/requests/${q.id}/versions`, { description: 'changed', criteria: ['x'], exclusions: [] });
  const s = await h.call('POST', `/api/reviews/${rv.id}/ai`);
  assert.equal(s.status, 409);
  assert.equal(s.json.error.code, 'review_stale');
});

// ---------------------------------------------------------------- re-assessment
test('re-assess: a review of a new head passes the prior AI findings; resolved/still-present is stored with linkage', async () => {
  const NEW = 'c'.repeat(40);
  let head = HEAD;
  const gh = fakeGitHub({
    'https://api.github.com/repos/octo/demo/pulls/7|json': () => ({ status: 200, body: ghPull({ head: { sha: head } }) }),
  });
  const first = {
    criteria: [
      { criterion_id: 'C1', status: 'no-evidence-of-violation', finding: 'No shipping logic touched.', confidence: 'low', citations: [] },
      { criterion_id: 'C2', status: 'at-risk', finding: 'Export shape changed.', confidence: 'medium', citations: [{ file: 'lib/a.js', line: 2, quote: 'module.exports = { x };' }] },
    ],
    unrequested_changes: [], prior_findings: [],
  };
  const ai = aiDeps({ steps: [reply(first)] });
  const h = harness({ user: GH_USER, ai, fetchGitHub: gh });
  const { id, linkId } = await approvedLinked(h);
  const r1 = (await h.call('POST', '/api/reviews', { request_id: id, link_id: linkId })).json.review;
  const done1 = (await h.call('POST', `/api/reviews/${r1.id}/ai`)).json.review;
  const priorFinding = done1.findings.find(f => f.kind === 'ai' && f.criterion_id === 'C2');
  assert.ok(priorFinding);
  head = NEW;
  const l2 = (await h.call('POST', `/api/requests/${id}/links`, { pr_url: PR_URL })).json.link;
  assert.equal(l2.pr.head_sha, NEW);
  const r2 = (await h.call('POST', '/api/reviews', { request_id: id, link_id: l2.id })).json.review;
  h.deps.ai.provider = fakeProvider([req => {
    assert.ok(req.user.includes(priorFinding.id), 'prior finding id is in the prompt');
    assert.match(req.user, /Export shape changed/);
    return reply({
      criteria: [
        { criterion_id: 'C1', status: 'no-evidence-of-violation', finding: 'Still nothing.', confidence: 'low', citations: [] },
        { criterion_id: 'C2', status: 'no-evidence-of-violation', finding: 'Resolved.', confidence: 'medium', citations: [] },
      ],
      unrequested_changes: [],
      prior_findings: [{ prior_id: priorFinding.id, outcome: 'resolved', note: 'The export was restored.' }],
    });
  }]);
  const done2 = (await h.call('POST', `/api/reviews/${r2.id}/ai`)).json.review;
  assert.deepEqual(done2.ai.reassessment, [{
    prior_finding_id: priorFinding.id, prior_review_id: r1.id, prior_head_sha: HEAD, criterion_id: 'C2',
    outcome: 'resolved', note: 'The export was restored.',
  }]);
  assert.equal(done2.ai.prior_review_id, r1.id);
});

// ---------------------------------------------------------------- KAN-142 caps and ledger
test('caps: user daily reviews cap -> 402 cap_reached naming the cap; the provider is not called', async () => {
  // KAN-139 11350: a completed run is never re-run implicitly, so the cap is shown on an explicit retry of a billed failure.
  const env = { ...ENABLED_ENV, AI_CAP_USER_DAILY_REVIEWS: '1' };
  const ai = aiDeps({ env, steps: [reply('{not json'), reply('still not json'), reply(invoiceAnswer())] });
  const { h, rv } = await seeded(ai);
  assert.equal((await h.call('POST', `/api/reviews/${rv.id}/ai`)).status, 502, 'billed failure counts as today\'s review');
  const r = await h.call('POST', `/api/reviews/${rv.id}/ai`);
  assert.equal(r.status, 402);
  assert.equal(r.json.error.code, 'cap_reached');
  assert.equal(r.json.error.cap, 'user_daily_reviews');
  assert.equal(ai.provider.calls.length, 2);
});

test('caps: user daily USD and global daily USD are checked against the reserved maximum before calling', async () => {
  const tiny = { ...ENABLED_ENV, AI_CAP_USER_DAILY_USD: '0.0001' };
  const a1 = aiDeps({ env: tiny, steps: [reply(invoiceAnswer())] });
  const s1 = await seeded(a1);
  const r1 = await s1.h.call('POST', `/api/reviews/${s1.rv.id}/ai`);
  assert.equal(r1.status, 402);
  assert.equal(r1.json.error.cap, 'user_daily_usd');
  assert.equal(a1.provider.calls.length, 0);
  const g = { ...ENABLED_ENV, AI_CAP_GLOBAL_DAILY_USD: '0.0001' };
  const a2 = aiDeps({ env: g, steps: [reply(invoiceAnswer())] });
  const s2 = await seeded(a2);
  const r2 = await s2.h.call('POST', `/api/reviews/${s2.rv.id}/ai`);
  assert.equal(r2.status, 402);
  assert.equal(r2.json.error.cap, 'global_daily_usd');
  assert.equal(a2.provider.calls.length, 0);
  const s = (await s2.h.call('GET', '/api/ai')).json.ai;
  assert.equal(s.usage.user.today_reviews, 0, 'the user reservation was released when the global cap refused');
});

test('global ledger: two parallel reservations near the cap -> exactly one is refused', async () => {
  const caps = { user_daily_usd: 1, user_daily_reviews: 5, global_daily_usd: 1, global_monthly_usd: 25 };
  const L = new GlobalLedger(memStorage({ delay: 3 }), caps);
  const at = '2026-12-23T10:00:00.000Z';
  const [a, b] = await Promise.all([L.reserve({ id: 'run_a', usd: 0.6, at }), L.reserve({ id: 'run_b', usd: 0.6, at })]);
  assert.deepEqual([a.ok, b.ok].sort(), [false, true]);
  const refused = a.ok ? b : a;
  assert.equal(refused.cap, 'global_daily_usd');
  assert.equal((await L.status({ at })).pending_usd, 0.6);
  await L.commit({ id: a.ok ? 'run_a' : 'run_b', usd: 0.25, at });
  assert.deepEqual(await L.status({ at }), { today_usd: 0.25, month_usd: 0.25, pending_usd: 0 });
  assert.equal((await L.reserve({ id: 'run_c', usd: 0.7, at })).ok, true);
  await L.release({ id: 'run_c' });
  const M = new GlobalLedger(memStorage({ delay: 2 }), { ...caps, global_daily_usd: 100, global_monthly_usd: 1 });
  const rs = await Promise.all([1, 2, 3].map(i => M.reserve({ id: 'm' + i, usd: 0.4, at })));
  assert.equal(rs.filter(x => x.ok).length, 2);
  assert.equal(rs.find(x => !x.ok).cap, 'global_monthly_usd');
});

test('global ledger: an abandoned reservation expires as spent (conservative), never silently freed', async () => {
  const caps = { user_daily_usd: 1, user_daily_reviews: 5, global_daily_usd: 1, global_monthly_usd: 25 };
  const L = new GlobalLedger(memStorage(), caps);
  await L.reserve({ id: 'lost', usd: 0.5, at: '2026-12-23T10:00:00.000Z' });
  const s = await L.status({ at: '2026-12-23T11:00:00.000Z' });
  assert.deepEqual(s, { today_usd: 0.5, month_usd: 0.5, pending_usd: 0 });
});

test('UsageLedger Durable Object: reserve/commit/release/status over fetch; caps from its own env', async () => {
  const ctx = { storage: memStorage() };
  const d = new UsageLedger(ctx, ENABLED_ENV);
  const post = (p, b) => d.fetch(new Request('https://usage.internal' + p, { method: 'POST', body: JSON.stringify(b), headers: { 'content-type': 'application/json' } }));
  const at = '2026-12-23T10:00:00.000Z';
  assert.equal((await (await post('/reserve', { id: 'r1', usd: 9, at })).json()).ok, true);
  const no = await (await post('/reserve', { id: 'r2', usd: 2, at })).json();
  assert.equal(no.ok, false);
  assert.equal(no.cap, 'global_daily_usd');
  await post('/commit', { id: 'r1', usd: 1.5, at });
  const st = await (await post('/status', { at })).json();
  assert.deepEqual(st, { today_usd: 1.5, month_usd: 1.5, pending_usd: 0 });
  const bare = new UsageLedger({ storage: memStorage() }, {});
  const r = await (await bare.fetch(new Request('https://usage.internal/reserve', { method: 'POST', body: JSON.stringify({ id: 'x', usd: 0.01, at }) }))).json();
  assert.equal(r.ok, false);
  assert.equal(r.cap, 'caps_missing');
});

// ---------------------------------------------------------------- provider (fake fetch only)
test('anthropicProvider: Messages API request shape with structured JSON output; errors mapped; no SDK', async () => {
  const seen = [];
  const okFetch = async (url, init) => {
    seen.push({ url, init });
    return new Response(JSON.stringify({ content: [{ type: 'text', text: '{"criteria":[]}' }], usage: { input_tokens: 12, output_tokens: 3 }, stop_reason: 'end_turn' }), { status: 200 });
  };
  const p = anthropicProvider({ apiKey: FAKE_KEY, fetch: okFetch, timeoutMs: 1000 });
  const out = await p.complete({ model: 'claude-sonnet-5-5', max_tokens: 8000, system: 'sys', user: 'usr', schema: OUTPUT_SCHEMA });
  assert.deepEqual(out, { text: '{"criteria":[]}', usage: { input_tokens: 12, output_tokens: 3 }, stop_reason: 'end_turn' });
  const { url, init } = seen[0];
  assert.equal(url, 'https://api.anthropic.com/v1/messages');
  assert.equal(init.method, 'POST');
  assert.equal(init.headers['x-api-key'], FAKE_KEY);
  assert.equal(init.headers['anthropic-version'], '2026-10-21');
  assert.equal(init.headers['content-type'], 'application/json');
  const b = JSON.parse(init.body);
  assert.equal(b.model, 'claude-sonnet-5-5');
  assert.equal(b.max_tokens, 8000);
  assert.equal(b.system, 'sys');
  assert.deepEqual(b.messages, [{ role: 'user', content: 'usr' }]);
  assert.deepEqual(b.output_config.format, { type: 'json_schema', schema: OUTPUT_SCHEMA });
  assert.ok(!('temperature' in b));
  const err = status => anthropicProvider({ apiKey: FAKE_KEY, fetch: async () => new Response('{}', { status }) });
  for (const [s, kind] of [[429, 'rate_limited'], [500, 'server'], [529, 'server'], [400, 'bad_request'], [401, 'auth']]) {
    await assert.rejects(err(s).complete({ model: 'm', max_tokens: 1, system: '', user: '', schema: {} }), e => e instanceof ProviderError && e.kind === kind, String(s));
  }
  const slow = anthropicProvider({ apiKey: FAKE_KEY, timeoutMs: 5, fetch: (u, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(init.signal.reason))) });
  await assert.rejects(slow.complete({ model: 'm', max_tokens: 1, system: '', user: '', schema: {} }), e => e.kind === 'timeout');
  const net = anthropicProvider({ apiKey: FAKE_KEY, fetch: async () => { throw new TypeError('network'); } });
  await assert.rejects(net.complete({ model: 'm', max_tokens: 1, system: '', user: '', schema: {} }), e => e.kind === 'server');
  assert.throws(() => anthropicProvider({ apiKey: '' }), /key/i);
});

test('Workspace DO never builds a real provider while disabled, and refuses to run', async () => {
  const ctx = { storage: memStorage() };
  ctx.storage.list = async () => new Map();
  ctx.storage.delete = async () => true;
  let fetched = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { fetched++; throw new Error('no network in tests'); };
  try {
    const d = new Workspace(ctx, { FIXTURES: 'on', ANTHROPIC_API_KEY: FAKE_KEY });
    const H = { 'x-cadence-workspace': 'ws_0011223344556677' };
    await d.fetch(new Request('https://do/api/fixtures/seed', { method: 'POST', headers: H }));
    const id = (await (await d.fetch(new Request('https://do/api/reviews', { headers: H }))).json()).reviews[0].id;
    const r = await d.fetch(new Request(`https://do/api/reviews/${id}/ai`, { method: 'POST', headers: H }));
    assert.equal(r.status, 403);
    const j = await r.json();
    assert.equal(j.error.code, 'sign_in_required', 'a guest is refused first (KAN-139 sign-in rule)');
    assert.ok(j.error.reasons.some(x => x.code === 'not_approved'), 'the other reasons are still listed');
    assert.equal(fetched, 0);
  } finally { globalThis.fetch = realFetch; }
});

// ---------------------------------------------------------------- privacy
test('privacy: logs carry ids and error codes only; never diffs, prompts or keys', async () => {
  const logs = [];
  const orig = {};
  for (const k of ['log', 'info', 'warn', 'error', 'debug']) { orig[k] = console[k]; console[k] = (...a) => logs.push(a.map(x => (x instanceof Error ? x.stack : typeof x === 'string' ? x : JSON.stringify(x))).join(' ')); }
  try {
    for (const steps of [[reply('{bad'), reply('{bad')], [failWith('server', 500), failWith('server', 503)], [reply(invoiceAnswer())], [failWith('timeout')]]) {
      const ai = aiDeps({ steps });
      const { h, rv } = await seeded(ai);
      await h.call('POST', `/api/reviews/${rv.id}/ai`);
    }
  } finally { Object.assign(console, orig); }
  const all = logs.join('\n');
  assert.ok(logs.length >= 1, 'failures are logged');
  for (const bad of ['Math.floor', 'shippingCents', 'Orders over $50', FAKE_KEY, 'ground truth', 'diff --git']) assert.ok(!all.includes(bad), `log leaked: ${bad}\n${all}`);
  for (const l of logs) assert.match(l, /^cadence ai (failed|done|refused) rev_[a-z2-7]{12} run_[a-z2-7]{12}( [a-z_]+)?$/, l);
});

// ---------------------------------------------------------------- deletion
test('"Delete this review" removes the review, its stored diff and AI outputs; the usage ledger keeps only numbers', async () => {
  const ai = aiDeps({ steps: [reply(invoiceAnswer())] });
  const { h, rv } = await seeded(ai);
  await h.call('POST', `/api/reviews/${rv.id}/ai`);
  assert.ok(h.state.diffs[rv.id]);
  const del = await h.call('DELETE', `/api/reviews/${rv.id}`);
  assert.equal(del.status, 200);
  assert.deepEqual(del.json, { ok: true });
  assert.equal(h.state.diffs[rv.id], undefined);
  assert.equal((await h.call('GET', `/api/reviews/${rv.id}`)).status, 404);
  assert.equal((await h.call('GET', `/api/reviews/${rv.id}/diff`)).status, 404);
  const left = JSON.stringify(h.state);
  for (const s of ['Math.floor', 'Tax is now floored', 'Rounding changed']) assert.ok(!left.includes(s), s);
  assert.equal(h.state.usage.runs.length, 1, 'cap accounting survives deletion');
  assert.deepEqual(Object.keys(h.state.usage.runs[0]).sort(), ['at', 'cost_usd', 'day', 'estimated', 'input_tokens', 'month', 'output_tokens', 'reserved_usd', 'review_id', 'run_id', 'status', 'user_id']);
});

test('Workspace DO: delete review and workspace reset remove stored diffs and AI outputs from storage', async () => {
  const map = new Map();
  const ctx = {
    storage: {
      async get(k) { return map.has(k) ? structuredClone(map.get(k)) : undefined; },
      async put(k, v) { if (typeof k === 'object') { for (const [kk, vv] of Object.entries(k)) map.set(kk, structuredClone(vv)); } else map.set(k, structuredClone(v)); },
      async delete(k) { return map.delete(k); },
      async list({ prefix } = {}) { return new Map([...map].filter(([k]) => !prefix || k.startsWith(prefix))); },
    },
  };
  const H = { 'x-cadence-workspace': 'ws_0011223344556677' };
  const d = new Workspace(ctx, { FIXTURES: 'on' });
  d.aiDeps = aiDeps({ steps: [reply(invoiceAnswer()), reply(invoiceAnswer())] });
  d.deps = function () { return { ...Workspace.prototype.deps.call(this), user: GH_USER }; }; // signed in (KAN-135 deps.user)
  const call = (m, p) => d.fetch(new Request('https://do' + p, { method: m, headers: H }));
  await call('POST', '/api/fixtures/seed');
  await call('POST', '/api/fixtures/seed');
  const id1 = (await (await call('GET', '/api/reviews')).json()).reviews[0].id;
  assert.equal((await call('POST', `/api/reviews/${id1}/ai`)).status, 200);
  assert.ok(map.has('diff:' + id1));
  assert.match(JSON.stringify(map.get('rev:' + id1)), /Tax is now floored/);
  assert.equal((await call('DELETE', `/api/reviews/${id1}`)).status, 200);
  assert.ok(!map.has('diff:' + id1), 'stored diff deleted');
  assert.ok(!map.has('rev:' + id1) && !JSON.stringify([...map]).includes('Tax is now floored'), 'AI output deleted');
  // second review via a user request on the fixture PR, then reset
  const q = (await (await d.fetch(new Request('https://do/api/requests', { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ title: 'T', description: 'd', criteria: ['Tax rounded half-up'], exclusions: [] }) }))).json()).request;
  await d.fetch(new Request(`https://do/api/requests/${q.id}/approve`, { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: '{"version":1}' }));
  const link = (await (await d.fetch(new Request(`https://do/api/requests/${q.id}/links`, { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: '{"pr_url":"fixture:invoice-js#1"}' }))).json()).link;
  const rv2 = (await (await d.fetch(new Request('https://do/api/reviews', { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ request_id: q.id, link_id: link.id }) }))).json()).review;
  await call('POST', `/api/reviews/${rv2.id}/ai`);
  assert.ok(map.has('diff:' + rv2.id));
  assert.equal((await call('POST', '/api/workspace/reset')).status, 200);
  assert.equal([...map.keys()].filter(k => k.startsWith('diff:')).length, 0, 'reset removes every stored diff');
  const st = JSON.stringify([...map]);
  assert.ok(!st.includes('Tax is now floored') && !st.includes('Math.floor'), 'reset removes AI outputs');
  assert.equal(map.get('m:usage').runs.length, 2, 'usage ledger (numbers only) survives reset so caps cannot be bypassed');
});

test('re-assess follows the KAN-140 re-review chain: fixture fix push -> re-review -> prior AI findings of the superseded review', async () => {
  const ai = aiDeps({ steps: [reply(invoiceAnswer())] });
  const { h, rv } = await seeded(ai);
  const first = (await h.call('POST', `/api/reviews/${rv.id}/ai`)).json.review;
  const priorC2 = first.findings.find(f => f.kind === 'ai' && f.criterion_id === 'C2');
  const q = h.state.requests[0];
  const link = q.links[0];
  assert.equal((await h.call('POST', '/api/fixtures/push', { pr_url: 'fixture:invoice-js#1' })).status, 200);
  const rr = await h.call('POST', `/api/requests/${q.id}/links/${link.id}/rereview`);
  assert.equal(rr.status, 201, JSON.stringify(rr.json));
  const second = rr.json.review;
  assert.equal(second.previous_review_id, rv.id);
  assert.equal(h.state.reviews.find(x => x.id === rv.id).stale, true, 'old review superseded');
  h.deps.ai.provider = fakeProvider([req => {
    assert.ok(req.user.includes(priorC2.id), 'prior finding of the superseded review is in the prompt');
    assert.ok(!req.user.includes('Math.floor('), 'the fix head no longer floors');
    return reply({
      criteria: [
        { criterion_id: 'C1', status: 'cannot-tell', finding: 'No threshold shown.', confidence: 'low', citations: [] },
        { criterion_id: 'C2', status: 'no-evidence-of-violation', finding: 'Math.round is back.', confidence: 'medium', citations: [] },
        { criterion_id: 'C3', status: 'no-evidence-of-violation', finding: 'The test runs again.', confidence: 'medium', citations: [] },
      ],
      unrequested_changes: [],
      prior_findings: [{ prior_id: priorC2.id, outcome: 'resolved', note: 'Rounding restored to Math.round.' }],
    });
  }]);
  const done = await h.call('POST', `/api/reviews/${second.id}/ai`);
  assert.equal(done.status, 200, JSON.stringify(done.json));
  assert.equal(done.json.review.ai.prior_review_id, rv.id);
  const c2 = done.json.review.ai.reassessment.find(x => x.prior_finding_id === priorC2.id);
  assert.deepEqual(c2, { prior_finding_id: priorC2.id, prior_review_id: rv.id, prior_head_sha: rv.head_sha, criterion_id: 'C2', outcome: 'resolved', note: 'Rounding restored to Math.round.' });
  assert.ok(done.json.review.ai.reassessment.every(x => x.prior_review_id === rv.id));
  assert.equal((await h.call('POST', `/api/reviews/${rv.id}/ai`)).json.error.code, 'review_stale', 'the superseded review cannot be AI-reviewed');
});

// ---------------------------------------------------------------- sign-in required (KAN-139 guard, senior ruling F pending)
const fakeUsage = () => ({ idFromName: n => ({ n }), get: () => ({ fetch: async () => Response.json({ ok: true, today_usd: 0, month_usd: 0, pending_usd: 0 }) }) });
const ALL_ON = { ...ENABLED_ENV, USAGE: fakeUsage() };

test('guests never reach the model: all env switches on + guest -> 403 sign_in_required, listed among the reasons, provider untouched', async () => {
  const ai = aiDeps({ steps: [reply(invoiceAnswer())] });
  const h = harness({ ai }); // no deps.user: a guest workspace
  await h.call('POST', '/api/fixtures/seed');
  const rv = h.state.reviews[0];
  const r = await h.call('POST', `/api/reviews/${rv.id}/ai`);
  assert.equal(r.status, 403);
  assert.equal(r.json.error.code, 'sign_in_required');
  assert.deepEqual(r.json.error.reasons.map(x => x.code), ['sign_in_required']);
  assert.equal(ai.provider.calls.length, 0);
  const s = (await h.call('GET', '/api/ai')).json.ai;
  assert.equal(s.enabled, false);
  assert.ok(s.reasons.some(x => x.code === 'sign_in_required' && /Sign in with GitHub/.test(x.message)));
  for (const fake of [{ id: 'guest' }, { id: 'octocat' }, { id: 'octocat', github_id: 'x' }, { id: 'octocat', github_id: 0 }]) {
    const h2 = harness({ ai: aiDeps({ steps: [reply(invoiceAnswer())] }), user: fake });
    await h2.call('POST', '/api/fixtures/seed');
    const r2 = await h2.call('POST', `/api/reviews/${h2.state.reviews[0].id}/ai`);
    assert.equal(r2.json.error.code, 'sign_in_required', JSON.stringify(fake));
  }
});

test('makeAiDeps never constructs a provider for a guest, even with every env switch on; a signed-in user gets one', async () => {
  let fetched = 0;
  const spy = async () => { fetched++; throw new Error('no network in tests'); };
  for (const user of [undefined, null, { id: 'guest' }]) {
    const d = makeAiDeps(ALL_ON, user, { fetch: spy });
    assert.equal(d.provider, null);
    assert.deepEqual(d.reasons.map(x => x.code), ['sign_in_required']);
    assert.equal(aiGate(ALL_ON, user).enabled, false);
  }
  const ok = makeAiDeps(ALL_ON, GH_USER, { fetch: spy });
  assert.ok(ok.provider, 'signed in + all switches -> provider object exists');
  assert.deepEqual(ok.reasons, []);
  assert.equal(aiGate(ALL_ON, GH_USER).enabled, true);
  assert.equal(fetched, 0, 'constructing the provider makes no request');
  const off = makeAiDeps({ ...ALL_ON, AI_APPROVED: 'no' }, GH_USER, { fetch: spy });
  assert.equal(off.provider, null);
});

test('Workspace DO: all switches on, guest request -> sign_in_required and no fetch at all', async () => {
  const ctx = { storage: memStorage() };
  ctx.storage.list = async () => new Map();
  ctx.storage.delete = async () => true;
  let fetched = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { fetched++; throw new Error('no network in tests'); };
  try {
    const d = new Workspace(ctx, { FIXTURES: 'on', ...ALL_ON });
    const H = { 'x-cadence-workspace': 'ws_0011223344556677' };
    await d.fetch(new Request('https://do/api/fixtures/seed', { method: 'POST', headers: H }));
    const id = (await (await d.fetch(new Request('https://do/api/reviews', { headers: H }))).json()).reviews[0].id;
    const r = await d.fetch(new Request(`https://do/api/reviews/${id}/ai`, { method: 'POST', headers: H }));
    assert.equal(r.status, 403);
    assert.equal((await r.json()).error.code, 'sign_in_required');
    // a forged gh-user header without a signed-in GitHub workspace is still a guest
    const r2 = await d.fetch(new Request(`https://do/api/reviews/${id}/ai`, { method: 'POST', headers: { ...H, 'x-cadence-gh-user': '583231' } }));
    assert.equal((await r2.json()).error.code, 'sign_in_required');
    assert.equal(fetched, 0);
  } finally { globalThis.fetch = realFetch; }
});

test('per-user caps are keyed on the GitHub user id across workspaces (global ledger)', async () => {
  const env = { ...ENABLED_ENV, AI_CAP_USER_DAILY_REVIEWS: '1' };
  const caps = readAiConfig(env).caps;
  const ledger = new GlobalLedger(memStorage(), caps);
  const run = async (user) => {
    const ai = aiDeps({ env, ledger, steps: [reply(invoiceAnswer())] });
    const h = harness({ user, ai });
    await h.call('POST', '/api/fixtures/seed');
    return h.call('POST', `/api/reviews/${h.state.reviews[0].id}/ai`);
  };
  assert.equal((await run(GH_USER)).status, 200);
  const again = await run(GH_USER); // a fresh workspace, same GitHub user
  assert.equal(again.status, 402);
  assert.equal(again.json.error.cap, 'user_daily_reviews');
  assert.equal((await run(GH_USER_2)).status, 200, 'another GitHub user has their own cap');
  const at = '2026-12-23T10:00:00.000Z';
  const L = new GlobalLedger(memStorage({ delay: 2 }), { ...caps, user_daily_reviews: 5, user_daily_usd: 1 });
  const rs = await Promise.all([1, 2].map(i => L.reserve({ id: 'u' + i, usd: 0.6, at, user: 'gh:583231' })));
  assert.equal(rs.filter(x => x.ok).length, 1);
  assert.equal(rs.find(x => !x.ok).cap, 'user_daily_usd');
});

// ---------------------------------------------------------------- KAN-131 comment 11192 #2: every model-bound field is redacted
// Captures the ACTUAL serialized HTTP body that provider.js sends (a fake fetch; no network, no model call) and checks
// synthetic sentinels placed in the description, criteria, exclusions, prior findings and the diff never appear in it.
const S_PEM_BODY = ['MIIEvQIBADANBgkqhkiG9w0BAQEFAASC', 'DEMOPEMBODYLINEONLY0000000000000'];
const S_PEM = ['-----BEGIN PRIVATE KEY-----', ...S_PEM_BODY, '-----END PRIVATE KEY-----'];
const S_ANT = 'sk-ant-api03-' + 'DEMO'.repeat(8);
const S_BENIGN = 'tax rounding uses Math.round; keyboard monkey';
const S_ALL = ['DEMO_VALUE_ONLY', ...S_PEM_BODY, S_ANT, 'PRIVATE KEY'];
function captureFetch(answer) {
  const bodies = [];
  const fn = async (url, init) => {
    bodies.push(init.body);
    return new Response(JSON.stringify({ content: [{ type: 'text', text: JSON.stringify(answer) }], usage: { input_tokens: 10, output_tokens: 10 }, stop_reason: 'end_turn' }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  fn.bodies = bodies;
  return fn;
}
const sentinelDiff = [
  'diff --git a/cfg.js b/cfg.js', 'index 1..2 100644', '--- a/cfg.js', '+++ b/cfg.js', '@@ -0,0 +1,8 @@',
  '+API_KEY=DEMO_VALUE_ONLY', `+const k = "${S_ANT}";`, ...S_PEM.map(l => '+' + l), `+// ${S_BENIGN}`, '+module.exports = { k };', '',
].join('\n');
const sentinelVersion = {
  n: 1, description: `Rotate keys. api_key: "DEMO_VALUE_ONLY"\n${S_PEM.join('\n')}\n${S_BENIGN}`,
  criteria: [{ id: 'C1', text: `No secrets in code; API_KEY=DEMO_VALUE_ONLY must go. ${S_BENIGN}` }, { id: 'C2', text: `Token ${S_ANT} is revoked.` }],
  exclusions: ['export SECRET_TOKEN=DEMO_VALUE_ONLY', `-----BEGIN RSA PRIVATE KEY-----\n${S_PEM_BODY[0]}`],
};
const sentinelPrior = [{ id: 'fnd_p1', review_id: 'rev_0', head_sha: 'a'.repeat(40), criterion_id: 'C1', status: 'at-risk', text: `Leak: password="DEMO_VALUE_ONLY" and ${S_ANT}\n${S_PEM.join('\n')}`, file: 'cfg.js', line: 1 }];

test('11192 #2: the serialized provider request carries no sentinel from any field; benign text and diff line numbers survive', async () => {
  const p = buildPrompt({ version: sentinelVersion, diff: sentinelDiff, prior: sentinelPrior });
  const fetch = captureFetch({ criteria: [], unrequested_changes: [], prior_findings: [] });
  await anthropicProvider({ apiKey: FAKE_KEY, fetch }).complete({ model: 'claude-sonnet-5-5', max_tokens: 100, system: p.system, user: p.user, schema: p.schema });
  const body = fetch.bodies[0];
  assert.equal(typeof body, 'string');
  for (const s of S_ALL) assert.ok(!body.includes(s), `sentinel in the HTTP body: ${s}`);
  const user = JSON.parse(body).messages[0].content;
  assert.ok(user.includes(S_BENIGN), 'benign control survives unchanged');
  assert.match(user, /API_KEY=<redacted>/);
  // Diff line references: every new-side line keeps its number; the lines after the 4-line block are still 7 and 8.
  assert.match(user, /\+\s+1 \| API_KEY=<redacted>/);
  assert.match(user, /\+\s+3 \| <redacted>/);
  assert.match(user, /\+\s+7 \| \/\/ tax rounding uses Math\.round; keyboard monkey/);
  assert.match(user, /\+\s+8 \| module\.exports = \{ k \};/);
  assert.equal(p.index.get('cfg.js').size, 8);
});

test('11192 #2: citations to a redacted line validate against the redacted text that was sent; a quote of the original value is dropped', () => {
  const p = buildPrompt({ version: sentinelVersion, diff: sentinelDiff, prior: [] });
  const ok = validateOutput({ criteria: [{ criterion_id: 'C1', status: 'at-risk', finding: 'Key committed.', confidence: 'high', citations: [{ file: 'cfg.js', line: 1, quote: 'API_KEY=<redacted>' }, { file: 'cfg.js', line: 4, quote: '<redacted>' }] }], unrequested_changes: [], prior_findings: [] }, { version: sentinelVersion, index: p.index });
  assert.equal(ok.assessments.C1.status, 'at-risk');
  assert.deepEqual(ok.assessments.C1.citations.map(c => c.line), [1, 4]);
  const leak = validateOutput({ criteria: [{ criterion_id: 'C1', status: 'at-risk', finding: 'x', confidence: 'high', citations: [{ file: 'cfg.js', line: 1, quote: 'API_KEY=DEMO_VALUE_ONLY' }] }], unrequested_changes: [], prior_findings: [] }, { version: sentinelVersion, index: p.index });
  assert.equal(leak.assessments.C1.status, 'cannot-tell', 'a quote of the unredacted value does not match what was sent');
  assert.equal(leak.assessments.C1.citations.length, 0);
});

test('11192 #2: end to end through POST /api/reviews/:id/ai, the provider.js HTTP body has no sentinel from request or diff', async () => {
  const fetch = captureFetch({ criteria: [], unrequested_changes: [], prior_findings: [] });
  const base = aiDeps();
  const ai = { ...base, provider: anthropicProvider({ apiKey: FAKE_KEY, fetch }) };
  const h = harness({ user: GH_USER, ai, fetchGitHub: fakeGitHub({ 'https://api.github.com/repos/octo/demo/pulls/7|diff': () => ({ status: 200, body: sentinelDiff }) }) });
  const { id, linkId } = await approvedLinked(h, {
    title: 'Title API_KEY=DEMO_VALUE_ONLY', description: sentinelVersion.description,
    criteria: sentinelVersion.criteria.map(c => c.text), exclusions: ['export SECRET_TOKEN=DEMO_VALUE_ONLY'],
  });
  const rv = (await h.call('POST', '/api/reviews', { request_id: id, link_id: linkId })).json.review;
  const r = await h.call('POST', `/api/reviews/${rv.id}/ai`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(fetch.bodies.length, 1);
  for (const s of S_ALL) assert.ok(!fetch.bodies[0].includes(s), `sentinel in the HTTP body: ${s}`);
  assert.ok(fetch.bodies[0].includes('keyboard monkey'));
});
