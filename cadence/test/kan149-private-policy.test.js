// KAN-149 11420: delegated owner decisions P1–P5 for private repositories, as pure policy functions with fixtures.
// Private access is NOT enabled: the worker only ever uses the disabled pilot, and no environment variable turns it
// on. The enabled-pilot fixtures below exercise what a later, separately approved activation would use.
// Pure functions only: no network, no model, no storage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PRIVATE_REPO_CODE, PRIVATE_DIFF_RETENTION_MAX_DAYS, DISABLED_PILOT, CLI_DIFF_UPLOAD,
  pilotConfig, isPrivate, privateAccess, privateRefused, privateRetention, stripExcerpts,
  privateDeletionPlan, deletionProof, modelEgressAllowed, modelInputLeaks, cliUploadPlan,
} from '../worker/private-policy.js';

const DAY = 86400000;
const T0 = Date.parse('2026-12-28T00:00:00Z');
const ME = { id: 9001, account_type: 'User', account_login: 'alice', suspended: false };
const ORG = { id: 9100, account_type: 'Organization', account_login: 'acme', suspended: false };
// KAN-149 11440: fixtures carry both fields, as GitHub's REST and webhook repository objects do.
const SECRET = { id: 12, full_name: 'alice/secret', private: true, visibility: 'private' };
const PUB = { id: 11, full_name: 'alice/app', private: false, visibility: 'public' };
// A fixture of an approved pilot (P1): invite-only, explicitly selected repositories. Never used by the worker.
const PILOT = Object.freeze({ enabled: true, invited: ['alice'], selected: { alice: [12] } });

test('pilot is disabled by default and no environment variable enables it', () => {
  assert.equal(DISABLED_PILOT.enabled, false);
  assert.ok(Object.isFrozen(DISABLED_PILOT));
  for (const env of [undefined, {}, { PRIVATE_REPOS: 'on' }, { PRIVATE_PILOT: '1' }, { CADENCE_PRIVATE_REPOS: 'true' },
    { PRIVATE_PILOT_LOGINS: 'alice' }, { PRIVATE_REPOS_ENABLED: 'yes', CADENCE_ENV: 'production' }]) {
    assert.equal(pilotConfig(env), DISABLED_PILOT, JSON.stringify(env));
  }
  assert.equal(PRIVATE_REPO_CODE, 'private_repo_unsupported');
});

test('isPrivate fails closed (senior 11440): only explicit public evidence (private === false AND visibility "public") is public', () => {
  for (const r of [{ private: true }, { private: 'true' }, { private: 1 }, { visibility: 'private' }, { visibility: 'internal' },
    { private: false, visibility: 'private' }, { private: false, visibility: 'Internal' },
    undefined, null, {}, { private: false }, { private: null }, { visibility: 'public' }, { visibility: 'unknown' }]) assert.equal(isPrivate(r), true, JSON.stringify(r));
  assert.equal(isPrivate({ private: false, visibility: 'public' }), false);
});

test('today (disabled pilot): every private repo is refused with the existing closed-set code; public repos are untouched', () => {
  const d = privateAccess({ repo: SECRET, installation: ME, login: 'alice' });
  assert.deepEqual([d.allowed, d.code, d.rule], [false, PRIVATE_REPO_CODE, 'pilot_disabled']);
  assert.equal(privateRefused(SECRET), true);
  assert.equal(privateRefused({ ...SECRET, private: false, visibility: 'internal' }), true);
  assert.equal(privateRefused(PUB), false);
  assert.equal(privateAccess({ repo: PUB, installation: ORG, login: 'bob' }).allowed, true, 'public repos are outside this policy');
  // Even the approved-pilot shape is ignored unless passed explicitly; the worker never passes one.
  assert.equal(privateRefused(SECRET, { installation: ME, login: 'alice' }), true);
});

test('P1 (fixture pilot): invite-only, explicitly selected repositories only', () => {
  const ok = privateAccess({ repo: SECRET, installation: ME, login: 'alice' }, PILOT);
  assert.deepEqual([ok.allowed, ok.rule], [true, 'pilot_selected']);
  assert.equal(privateAccess({ repo: SECRET, installation: ME, login: 'ALICE' }, PILOT).allowed, true, 'logins compare case-insensitively');
  assert.equal(privateAccess({ repo: { ...SECRET, id: 99 }, installation: ME, login: 'alice' }, PILOT).rule, 'repo_not_selected');
  assert.equal(privateAccess({ repo: SECRET, installation: { ...ME, account_login: 'bob' }, login: 'bob' }, { ...PILOT, selected: { bob: [12] } }).rule, 'not_invited');
  assert.equal(privateAccess({ repo: SECRET, installation: ME, login: '' }, PILOT).rule, 'not_invited');
  assert.equal(privateAccess({ repo: SECRET, installation: ME, login: 'alice' }, { ...PILOT, enabled: 'true' }).rule, 'pilot_disabled', 'only enabled === true counts');
  for (const d of [privateAccess({ repo: { ...SECRET, id: 99 }, installation: ME, login: 'alice' }, PILOT)]) assert.equal(d.code, PRIVATE_REPO_CODE);
});

test('P4 (fixture pilot): no org installations, no other account\'s installation, no suspended installation', () => {
  const org = privateAccess({ repo: { ...SECRET, full_name: 'acme/secret' }, installation: ORG, login: 'alice' }, { ...PILOT, selected: { alice: [12] } });
  assert.deepEqual([org.allowed, org.rule, org.code], [false, 'org_installation', PRIVATE_REPO_CODE]);
  assert.equal(privateAccess({ repo: SECRET, installation: { ...ME, account_login: 'mallory' }, login: 'alice' }, PILOT).rule, 'not_own_installation');
  assert.equal(privateAccess({ repo: SECRET, installation: { ...ME, suspended: true }, login: 'alice' }, PILOT).rule, 'installation_suspended');
  assert.equal(privateAccess({ repo: SECRET, installation: null, login: 'alice' }, PILOT).rule, 'no_installation', 'never via a user token alone');
});

test('P2 retention: at most seven days from ingestion; shorter on request; never longer; bad input means seven', () => {
  const r = privateRetention({ ingested_at: T0, now: T0 + DAY });
  assert.deepEqual([r.days, r.expires_at, r.expired], [7, T0 + 7 * DAY, false]);
  assert.equal(PRIVATE_DIFF_RETENTION_MAX_DAYS, 7);
  assert.equal(privateRetention({ ingested_at: T0, requested_days: 30, now: T0 }).days, 7);
  assert.equal(privateRetention({ ingested_at: T0, requested_days: 1, now: T0 }).days, 1);
  for (const bad of [0, -1, 2.5, '3', null, NaN, Infinity]) assert.equal(privateRetention({ ingested_at: T0, requested_days: bad, now: T0 }).days, 7, String(bad));
  assert.equal(privateRetention({ ingested_at: T0, now: T0 + 7 * DAY }).expired, true, 'expired at exactly seven days');
  assert.equal(privateRetention({ ingested_at: T0, now: T0 + 7 * DAY - 1 }).expired, false);
  // An unknown ingestion time is treated as already expired (fail closed), not as "keep forever".
  for (const bad of [undefined, null, 'yesterday', NaN]) assert.equal(privateRetention({ ingested_at: bad, now: T0 }).expired, true, String(bad));
  assert.equal(privateRetention({ ingested_at: '2026-12-28T00:00:00Z', now: T0 + 8 * DAY }).expired, true, 'ISO strings accepted');
});

test('P2 excerpts: quotes are stripped from review records, wherever they are nested; prose stays', () => {
  const rev = {
    id: 'rev_1', items: [{ criterion_id: 'c1', text: 'Totals include shipping', citations: [{ file: 'src/a.js', line: 3, quote: 'const SECRET_LINE = 1;' }] }],
    findings: [{ text: 'Missing test', prior_citations: [{ file: 'src/a.js', line: 3, quote: 'const SECRET_LINE = 1;', head_sha: 'a'.repeat(40) }] }],
  };
  const out = stripExcerpts(rev);
  assert.ok(!JSON.stringify(out).includes('SECRET_LINE'));
  assert.equal(out.items[0].text, 'Totals include shipping');
  assert.deepEqual(out.items[0].citations[0], { file: 'src/a.js', line: 3 });
  assert.equal(out.excerpts_removed, 2);
  assert.ok(JSON.stringify(rev).includes('SECRET_LINE'), 'input not mutated');
});

const KEYS = ['meta:schema_version', 'meta:ev_seq', 'meta:order:reviews', 'm:repos', 'm:usage', 'state', 'gh_auth',
  'req:req_1', 'rev:rev_1', 'rev:rev_2', 'diff:rev_1', 'diff:rev_2', 'job:job_1', 'job:job_2', 'ev:000000000001',
  'legacy_state_v1', 'rollback_state_v1:1700000000000', 'ledger', 'mystery:blob'];

test('P2 deletion plan: diffs, jobs, legacy and rollback copies of the private repo go; unknown keys block a deletion promise', () => {
  const plan = privateDeletionPlan(KEYS, { trigger: 'retention_expired', review_ids: ['rev_1'], job_ids: ['job_1'] });
  assert.deepEqual(plan.delete.sort(), ['diff:rev_1', 'job:job_1', 'legacy_state_v1', 'rollback_state_v1:1700000000000'].sort());
  assert.deepEqual(plan.rewrite, ['rev:rev_1'], 'the review record stays, with excerpts stripped');
  assert.deepEqual(plan.unclassified, ['mystery:blob']);
  assert.equal(plan.can_promise, false, 'an unclassified key means deletion cannot be promised');
  const del = privateDeletionPlan(KEYS.filter(k => k !== 'mystery:blob'), { trigger: 'review_deleted', review_ids: ['rev_1'], job_ids: [] });
  assert.ok(del.delete.includes('rev:rev_1') && del.delete.includes('diff:rev_1'));
  assert.ok(!del.delete.includes('rev:rev_2') && !del.delete.includes('diff:rev_2'), 'other reviews untouched');
  assert.equal(del.can_promise, true);
  assert.throws(() => privateDeletionPlan(KEYS, { trigger: 'whenever', review_ids: [] }), /trigger/);
  for (const t of ['workspace_reset', 'repo_disconnected', 'repo_access_revoked', 'request_deleted', 'account_deleted']) {
    const p = privateDeletionPlan(KEYS.filter(k => k !== 'mystery:blob'), { trigger: t, review_ids: ['rev_1', 'rev_2'], job_ids: ['job_1', 'job_2'] });
    for (const k of ['diff:rev_1', 'diff:rev_2', 'job:job_1', 'job:job_2', 'legacy_state_v1', 'rollback_state_v1:1700000000000']) assert.ok(p.delete.includes(k), `${t}: ${k}`);
  }
});

test('P2 proof: deletion is proven only when no planned key remains and no rewritten record still quotes code', () => {
  const plan = privateDeletionPlan(KEYS.filter(k => k !== 'mystery:blob'), { trigger: 'retention_expired', review_ids: ['rev_1'], job_ids: ['job_1'] });
  const after = new Map(KEYS.filter(k => !plan.delete.includes(k) && k !== 'mystery:blob').map(k => [k, { ok: 1 }]));
  after.set('rev:rev_1', { citations: [{ file: 'a', line: 1 }] });
  assert.deepEqual(deletionProof(after, plan), { proven: true, remaining: [], still_quoting: [] });
  after.set('diff:rev_1', 'diff text');
  after.set('rev:rev_1', { citations: [{ file: 'a', line: 1, quote: 'x' }] });
  const bad = deletionProof(after, plan);
  assert.equal(bad.proven, false);
  assert.deepEqual(bad.remaining, ['diff:rev_1']);
  assert.deepEqual(bad.still_quoting, ['rev:rev_1']);
  assert.equal(deletionProof(after, { ...plan, can_promise: false, delete: [], rewrite: [] }).proven, false);
});

test('P3: private code never goes to a model, even inside an approved pilot; leak check covers code, paths and metadata', () => {
  assert.equal(modelEgressAllowed(SECRET), false);
  assert.equal(modelEgressAllowed(SECRET, PILOT), false);
  assert.equal(modelEgressAllowed({ visibility: 'internal' }), false);
  assert.equal(modelEgressAllowed(PUB), true);
  const markers = { repo: 'alice/secret', paths: ['src/billing/ledger.js'], title: 'Rotate payroll keys', code: ['const SECRET_LINE = 1;'] };
  assert.deepEqual(modelInputLeaks('Review this public diff of alice/app', markers), []);
  assert.deepEqual(modelInputLeaks('see SRC/billing/ledger.js in Alice/Secret: Rotate payroll keys\nconst SECRET_LINE = 1;', markers).sort(),
    ['code', 'path', 'repo', 'title'].sort());
  assert.deepEqual(modelInputLeaks('x', { repo: '', paths: ['', null], title: undefined, code: [] }), [], 'empty markers never match');
});

test('P5: CLI diff upload is off; private repos upload nothing (local review stays local); public uploads digests and findings only', () => {
  assert.equal(CLI_DIFF_UPLOAD, false);
  const binding = { request_version_digest: 'sha256:' + '1'.repeat(64), repo: 'alice/app', pr: 7, head_sha: 'a'.repeat(40), base_sha: 'b'.repeat(40), diff_sha256: 'sha256:' + '2'.repeat(64) };
  const findings = [{ file: 'a.js', line: 2, kind: 'test_removed', criterion_id: 'c1', quote: 'SECRET_LINE', diff: 'diff --git', text: 'removed a test' }];
  const priv = cliUploadPlan({ repo: SECRET, binding, findings, diff: 'diff --git a/a.js' });
  assert.deepEqual(priv, { upload: false, payload: null, rule: 'private_local_only' });
  const pub = cliUploadPlan({ repo: PUB, binding, findings, diff: 'diff --git a/a.js' });
  assert.equal(pub.upload, true);
  assert.deepEqual(pub.payload.findings, [{ file: 'a.js', line: 2, kind: 'test_removed', criterion_id: 'c1' }]);
  assert.deepEqual(pub.payload.binding, binding);
  assert.ok(!JSON.stringify(pub).includes('diff --git') && !JSON.stringify(pub).includes('SECRET_LINE'));
  assert.equal(cliUploadPlan({ repo: SECRET, binding, findings }, PILOT).upload, false, 'the pilot does not change P5');
});
