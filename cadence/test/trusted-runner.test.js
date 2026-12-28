// KAN-152 D3 slice 1 (owner 11418, senior KAN-141 11416/11349): Cadence's verification side of the trusted runner.
// Pure functions in worker/runner/attest.js, a fake controller + fake VM in test/runner-fakes.js. Fakes only: no
// network, no model, no GitHub, no VM. The verifier is NOT wired into any route (last describe block).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import {
  ATTESTATION_SCHEMA, CODES, LIMITS, TRUST_ATTESTED, ATTESTED_LABEL, REJECTED_LABEL,
  newRunId, newDispatch, verifyAttestation, commitRun, runnerEvidence,
} from '../worker/runner/attest.js';
import { makeController, fakeVmRun, controllerPayload, MemoryReplay } from './runner-fakes.js';
import { FIXTURE_REQUEST, versionDigest, sha256Hex } from '../worker/domain.js';
import { INVOICE_JS_DIFF } from '../fixtures/invoice-js.js';
import { INVOICE_JS_FIX_DIFF } from '../fixtures/invoice-js-fix.js';
import { runTestCheck, testCheckFindings } from '../worker/testcheck.js';
import { safeCode } from '../worker/log.js';

const PLAN = JSON.parse(readFileSync(new URL('./fixtures/runner/invoice-plan.json', import.meta.url), 'utf8'));
const FROZEN = JSON.parse(readFileSync(new URL('./fixtures/runner/frozen-attestation.json', import.meta.url), 'utf8'));
const NOW = 1_767_000_000;
const HEAD1 = '8c27db94e1f0a3b5c6d7e8f90a1b2c3d4e5f6a7b';
const HEAD2 = '3f9a1c2b7d4e6f8091a2b3c4d5e6f708192a3b4c';
const BASE = 'b0278a8d2c4e6f8a0b1c3d5e7f9a2b4c6d8e0f13';
const ITEMS = FIXTURE_REQUEST.criteria.map((text, i) => ({ criterion_id: 'C' + (i + 1), text }));

const requestDigest = () => versionDigest({ description: FIXTURE_REQUEST.description, criteria: ITEMS.map((c) => ({ id: c.criterion_id, text: c.text })), exclusions: FIXTURE_REQUEST.exclusions });
const patchDigest = async (diff) => 'sha256:' + await sha256Hex(diff);

// One scenario: a controller, a registry, a dispatch Cadence issued, what Cadence currently sees, and a replay store.
async function scenario({ diff = INVOICE_JS_DIFF, head = HEAD1, now = NOW } = {}) {
  const ctl = await makeController();
  const dispatch = newDispatch({
    runId: newRunId(), requestDigest: await requestDigest(), repo: PLAN.repo, pr: PLAN.pr, baseSha: BASE, headSha: head,
    patchSha256: await patchDigest(diff), controllerId: ctl.controllerId, plan: PLAN.plan.map(({ id, criterion_id }) => ({ id, criterion_id })), now: now - 120,
  });
  const dispatches = new Map([[dispatch.run_id, dispatch]]);
  const current = { repo: PLAN.repo, pr: PLAN.pr, base_sha: BASE, head_sha: head, patch_sha256: dispatch.patch_sha256, request_digest: dispatch.request_digest };
  const replay = new MemoryReplay();
  const ctx = (over = {}) => ({ now, registry: [ctl.registryEntry()], dispatchFor: (id) => dispatches.get(id) || null, replay, current, ...over });
  const payload = (over = {}, opts = {}) => controllerPayload(dispatch, fakeVmRun(diff, PLAN.plan), { controllerId: ctl.controllerId, issuedAt: now - 30, ...opts, over });
  return { ctl, dispatch, dispatches, current, replay, ctx, payload };
}

const rejects = (r, code) => { assert.equal(r.ok, false, `expected ${code}, got ok`); assert.equal(r.code, code, r.problem); assert.equal(typeof r.problem, 'string'); };

describe('accepted: a fresh, signed attestation bound to a run Cadence dispatched', () => {
  test('verifies, returns the attested checks and asks to consume the run ID once', async () => {
    const s = await scenario();
    const r = await verifyAttestation(await s.ctl.sign(s.payload()), s.ctx());
    assert.equal(r.ok, true, r.problem);
    assert.equal(r.code, null);
    assert.equal(r.consume, s.dispatch.run_id);
    assert.equal(r.attestation.run_id, s.dispatch.run_id);
    assert.equal(r.attestation.head_sha, HEAD1);
    assert.deepEqual(r.attestation.checks.map((c) => [c.id, c.status]), [['chk_tax_half_up', 'failed'], ['chk_shipping_after_tax', 'skipped']]);
  });

  test('the frozen fixture (public key + envelope committed, private key discarded) verifies byte-for-byte', async () => {
    const replay = new MemoryReplay();
    const r = await verifyAttestation(FROZEN.raw, { now: FROZEN.now, registry: FROZEN.registry, dispatchFor: (id) => (id === FROZEN.dispatch.run_id ? FROZEN.dispatch : null), replay, current: FROZEN.current });
    assert.equal(r.ok, true, r.problem);
    // One flipped character in the signed payload breaks it.
    const env = JSON.parse(FROZEN.raw);
    const i = 40;
    env.payload = env.payload.slice(0, i) + (env.payload[i] === 'A' ? 'B' : 'A') + env.payload.slice(i + 1);
    const bad = await verifyAttestation(JSON.stringify(env), { now: FROZEN.now, registry: FROZEN.registry, dispatchFor: () => FROZEN.dispatch, replay, current: FROZEN.current });
    assert.equal(bad.ok, false);
    assert.ok(['runner_bad_signature', 'runner_malformed'].includes(bad.code), bad.code);
  });

  test('newRunId is Cadence-issued, well formed and not repeated', () => {
    const ids = new Set(Array.from({ length: 200 }, () => newRunId()));
    assert.equal(ids.size, 200);
    for (const id of ids) assert.match(id, /^run_[a-z2-7]{26}$/);
  });

  test('a clock skew inside the allowance is accepted', async () => {
    const s = await scenario();
    const r = await verifyAttestation(await s.ctl.sign(s.payload({}, { issuedAt: NOW + LIMITS.skewSec - 1 })), s.ctx());
    assert.equal(r.ok, true, r.problem);
  });
});

describe('forged or unsigned results are rejected and never consume the run', () => {
  test('payload edited after signing (failed check flipped to passed)', async () => {
    const s = await scenario();
    const env = JSON.parse(await s.ctl.sign(s.payload()));
    const p = JSON.parse(Buffer.from(env.payload, 'base64url').toString('utf8'));
    p.checks[0].status = 'passed';
    env.payload = Buffer.from(JSON.stringify(p)).toString('base64url');
    const r = await verifyAttestation(JSON.stringify(env), s.ctx());
    rejects(r, 'runner_bad_signature');
    assert.equal(r.consume, null);
    // The real run can still be attested afterwards.
    assert.equal((await verifyAttestation(await s.ctl.sign(s.payload()), s.ctx())).ok, true);
  });

  test('signed by an unregistered key that claims a registered kid', async () => {
    const s = await scenario();
    const impostor = await makeController({ controllerId: s.ctl.controllerId, kid: s.ctl.kid });
    const r = await verifyAttestation(await impostor.sign(s.payload()), s.ctx());
    rejects(r, 'runner_bad_signature');
    assert.equal(r.consume, null);
  });

  test('kid swapped in the envelope after signing (the signing input binds the kid)', async () => {
    const s = await scenario();
    const other = await makeController({ controllerId: s.ctl.controllerId, kid: 'ctl-fake-1-k2' });
    const raw = await s.ctl.sign(s.payload(), { envelope: { kid: other.kid } });
    const r = await verifyAttestation(raw, s.ctx({ registry: [s.ctl.registryEntry(), other.registryEntry()] }));
    rejects(r, 'runner_bad_signature');
  });

  for (const [name, envelope] of [
    ['missing sig', { sig: undefined }], ['empty sig', { sig: '' }], ['alg none', { alg: 'none' }], ['alg HS256', { alg: 'HS256' }],
    ['missing alg', { alg: undefined }], ['sig of the wrong length', { sig: Buffer.alloc(32).toString('base64url') }], ['sig not base64url', { sig: '***' }],
  ]) {
    test(`unsigned: ${name}`, async () => {
      const s = await scenario();
      const r = await verifyAttestation(await s.ctl.sign(s.payload(), { envelope }), s.ctx());
      rejects(r, 'runner_unsigned');
      assert.equal(r.consume, null);
    });
  }

  test('a bare payload with no envelope at all', async () => {
    const s = await scenario();
    rejects(await verifyAttestation(JSON.stringify(s.payload()), s.ctx()), 'runner_malformed');
  });
});

describe('unknown or untrusted runner identity is rejected', () => {
  test('kid not in the registry', async () => {
    const s = await scenario();
    const stranger = await makeController({ controllerId: 'ctl-stranger', kid: 'ctl-stranger-k1' });
    const r = await verifyAttestation(await stranger.sign(s.payload({ controller_id: 'ctl-stranger' })), s.ctx());
    rejects(r, 'runner_unknown_identity');
    assert.equal(r.consume, null);
  });

  test('an empty registry trusts nobody', async () => {
    const s = await scenario();
    rejects(await verifyAttestation(await s.ctl.sign(s.payload()), s.ctx({ registry: [] })), 'runner_unknown_identity');
  });

  test('revoked key', async () => {
    const s = await scenario();
    rejects(await verifyAttestation(await s.ctl.sign(s.payload()), s.ctx({ registry: [s.ctl.registryEntry({ status: 'revoked' })] })), 'runner_unknown_identity');
  });

  test('key outside its validity window (not yet valid, and retired)', async () => {
    const s = await scenario();
    rejects(await verifyAttestation(await s.ctl.sign(s.payload()), s.ctx({ registry: [s.ctl.registryEntry({ not_before: NOW + 3600 })] })), 'runner_unknown_identity');
    rejects(await verifyAttestation(await s.ctl.sign(s.payload()), s.ctx({ registry: [s.ctl.registryEntry({ not_after: NOW - 1 })] })), 'runner_unknown_identity');
  });

  test('payload controller_id differs from the identity the key belongs to', async () => {
    const s = await scenario();
    rejects(await verifyAttestation(await s.ctl.sign(s.payload({ controller_id: 'ctl-other' })), s.ctx()), 'runner_unknown_identity');
  });

  test('the run was dispatched to a different controller', async () => {
    const s = await scenario();
    s.dispatches.set(s.dispatch.run_id, { ...s.dispatch, controller_id: 'ctl-other' });
    rejects(await verifyAttestation(await s.ctl.sign(s.payload()), s.ctx()), 'runner_unknown_identity');
  });

  test('a registry entry with a malformed public key trusts nobody (no throw)', async () => {
    const s = await scenario();
    rejects(await verifyAttestation(await s.ctl.sign(s.payload()), s.ctx({ registry: [s.ctl.registryEntry({ public_key: 'not-a-key' })] })), 'runner_unknown_identity');
  });
});

describe('Cadence independently matches run ID, base, head, patch digest and approved version', () => {
  const H = 'f'.repeat(40);
  for (const [field, value] of [
    ['base_sha', 'c'.repeat(40)], ['head_sha', H], ['patch_sha256', 'sha256:' + '0'.repeat(64)],
    ['request_digest', 'sha256:' + '1'.repeat(64)], ['repo', 'fixture/other-repo'], ['pr', 2],
  ]) {
    test(`attested ${field} that differs from the dispatch and from what Cadence observes`, async () => {
      const s = await scenario();
      const r = await verifyAttestation(await s.ctl.sign(s.payload({ [field]: value })), s.ctx());
      rejects(r, 'runner_binding_mismatch');
      assert.ok(r.mismatches.some((m) => m.field === field), JSON.stringify(r.mismatches));
      assert.equal(r.consume, s.dispatch.run_id, 'a genuine but mismatched result is terminal for the run');
    });
  }

  test('PR moved after dispatch: the attestation matches the dispatch but not the current head', async () => {
    const s = await scenario();
    const r = await verifyAttestation(await s.ctl.sign(s.payload()), s.ctx({ current: { ...s.current, head_sha: HEAD2 } }));
    rejects(r, 'runner_binding_mismatch');
    assert.deepEqual(r.mismatches.map((m) => [m.field, m.against]), [['head_sha', 'current']]);
  });

  test('Cadence-observed patch digest changed (same head, different diff)', async () => {
    const s = await scenario();
    const r = await verifyAttestation(await s.ctl.sign(s.payload()), s.ctx({ current: { ...s.current, patch_sha256: await patchDigest(INVOICE_JS_FIX_DIFF) } }));
    rejects(r, 'runner_binding_mismatch');
    assert.deepEqual(r.mismatches.map((m) => [m.field, m.against]), [['patch_sha256', 'current']]);
  });

  test('run ID Cadence never dispatched', async () => {
    const s = await scenario();
    const r = await verifyAttestation(await s.ctl.sign(s.payload({ run_id: newRunId() })), s.ctx());
    rejects(r, 'runner_run_unknown');
    assert.equal(r.consume, null);
  });

  test('a check that was not in the dispatched plan, or attached to another criterion', async () => {
    const s = await scenario();
    const checks = s.payload().checks;
    rejects(await verifyAttestation(await s.ctl.sign(s.payload({ checks: [...checks, { id: 'chk_extra', criterion_id: 'C3', status: 'passed', exit_code: 0, duration_ms: 1, detail: 'all good' }] })), s.ctx()), 'runner_binding_mismatch');
    const s2 = await scenario();
    const moved = s2.payload().checks.map((c) => (c.id === 'chk_tax_half_up' ? { ...c, criterion_id: 'C3' } : c));
    rejects(await verifyAttestation(await s2.ctl.sign(s2.payload({ checks: moved })), s2.ctx()), 'runner_binding_mismatch');
  });

  test('duplicate check ids are malformed', async () => {
    const s = await scenario();
    const c = s.payload().checks[0];
    rejects(await verifyAttestation(await s.ctl.sign(s.payload({ checks: [c, c] })), s.ctx()), 'runner_malformed');
  });
});

describe('replayed run IDs are rejected', () => {
  test('the same accepted attestation submitted twice', async () => {
    const s = await scenario();
    const raw = await s.ctl.sign(s.payload());
    const first = await verifyAttestation(raw, s.ctx());
    assert.equal(first.ok, true, first.problem);
    commitRun(s.replay, first);
    rejects(await verifyAttestation(raw, s.ctx()), 'runner_replay');
  });

  test('a second, differently signed attestation for an already accepted run', async () => {
    const s = await scenario();
    commitRun(s.replay, await verifyAttestation(await s.ctl.sign(s.payload()), s.ctx()));
    const passedClaim = s.payload().checks.map((c) => ({ ...c, status: 'passed', exit_code: 0 }));
    rejects(await verifyAttestation(await s.ctl.sign(s.payload({ checks: passedClaim }, { issuedAt: NOW - 10 })), s.ctx()), 'runner_replay');
  });

  test('a run whose genuine result was rejected for a mismatch cannot be retried with a different result', async () => {
    const s = await scenario();
    const bad = await verifyAttestation(await s.ctl.sign(s.payload({ head_sha: 'f'.repeat(40) })), s.ctx());
    commitRun(s.replay, bad);
    rejects(await verifyAttestation(await s.ctl.sign(s.payload()), s.ctx()), 'runner_replay');
  });

  test('a forged attempt does not burn the run (no consume before the signature verifies)', async () => {
    const s = await scenario();
    const impostor = await makeController({ controllerId: s.ctl.controllerId, kid: s.ctl.kid });
    commitRun(s.replay, await verifyAttestation(await impostor.sign(s.payload()), s.ctx()));
    assert.equal(s.replay.has(s.dispatch.run_id), false);
    assert.equal((await verifyAttestation(await s.ctl.sign(s.payload()), s.ctx())).ok, true);
  });

  test('an attestation replayed into another dispatch (run ID rewritten) fails the signature', async () => {
    const s = await scenario();
    const env = JSON.parse(await s.ctl.sign(s.payload()));
    const p = JSON.parse(Buffer.from(env.payload, 'base64url').toString('utf8'));
    const other = newDispatch({ ...s.dispatch, runId: newRunId(), requestDigest: s.dispatch.request_digest, baseSha: BASE, headSha: HEAD1, patchSha256: s.dispatch.patch_sha256, controllerId: s.ctl.controllerId, now: NOW - 60 });
    s.dispatches.set(other.run_id, other);
    p.run_id = other.run_id;
    env.payload = Buffer.from(JSON.stringify(p)).toString('base64url');
    rejects(await verifyAttestation(JSON.stringify(env), s.ctx()), 'runner_bad_signature');
  });
});

describe('stale or expired attestations are rejected', () => {
  test('expired', async () => {
    const s = await scenario();
    rejects(await verifyAttestation(await s.ctl.sign(s.payload({}, { issuedAt: NOW - 700, ttl: 600 })), s.ctx()), 'runner_stale');
  });
  test('issued in the future beyond the skew allowance', async () => {
    const s = await scenario();
    rejects(await verifyAttestation(await s.ctl.sign(s.payload({}, { issuedAt: NOW + LIMITS.skewSec + 5 })), s.ctx()), 'runner_stale');
  });
  test('lifetime longer than the maximum', async () => {
    const s = await scenario();
    rejects(await verifyAttestation(await s.ctl.sign(s.payload({}, { ttl: LIMITS.maxTtlSec + 1 })), s.ctx()), 'runner_stale');
  });
  test('expires_at not after issued_at', async () => {
    const s = await scenario();
    rejects(await verifyAttestation(await s.ctl.sign(s.payload({ expires_at: NOW - 30 })), s.ctx()), 'runner_stale');
  });
  test('issued before the run was dispatched (pre-made result)', async () => {
    const s = await scenario();
    rejects(await verifyAttestation(await s.ctl.sign(s.payload({}, { issuedAt: s.dispatch.dispatched_at - LIMITS.skewSec - 1 })), s.ctx()), 'runner_stale');
  });
  test('the dispatch window has closed', async () => {
    const s = await scenario();
    const later = s.dispatch.expires_at + 1;
    rejects(await verifyAttestation(await s.ctl.sign(s.payload({}, { issuedAt: later - 30 })), s.ctx({ now: later })), 'runner_stale');
  });
});

describe('oversized and malformed payloads are rejected before any crypto', () => {
  test('envelope over the byte limit (even when not valid JSON)', async () => {
    const s = await scenario();
    rejects(await verifyAttestation('{' + ' '.repeat(LIMITS.maxBytes) + '}', s.ctx()), 'runner_too_large');
    rejects(await verifyAttestation('x'.repeat(LIMITS.maxBytes + 1), s.ctx()), 'runner_too_large');
    // Multi-byte characters count by bytes, not string length.
    rejects(await verifyAttestation('"' + '\u00e9'.repeat(LIMITS.maxBytes / 2 + 1) + '"', s.ctx()), 'runner_too_large');
  });
  test('more checks than allowed', async () => {
    const s = await scenario();
    const many = Array.from({ length: LIMITS.maxChecks + 1 }, (_, i) => ({ id: 'chk_' + i, criterion_id: null, status: 'passed', exit_code: 0, duration_ms: 1, detail: '' }));
    rejects(await verifyAttestation(await s.ctl.sign(s.payload({ checks: many })), s.ctx()), 'runner_too_large');
  });
  test('a check detail longer than allowed', async () => {
    const s = await scenario();
    const checks = s.payload().checks.map((c) => ({ ...c, detail: 'x'.repeat(LIMITS.maxDetail + 1) }));
    rejects(await verifyAttestation(await s.ctl.sign(s.payload({ checks })), s.ctx()), 'runner_too_large');
  });
  for (const raw of [undefined, null, 42, {}, '', 'not json', '[]', 'null', '"str"']) {
    test(`not an envelope: ${JSON.stringify(raw)}`, async () => {
      const s = await scenario();
      rejects(await verifyAttestation(raw, s.ctx()), 'runner_malformed');
    });
  }
  test('extra envelope field, or wrong schema', async () => {
    const s = await scenario();
    rejects(await verifyAttestation(await s.ctl.sign(s.payload(), { envelope: { verified: true } }), s.ctx()), 'runner_malformed');
    rejects(await verifyAttestation(await s.ctl.sign(s.payload(), { envelope: { schema: 'cadence-runner-attestation/2' } }), s.ctx()), 'runner_malformed');
  });
  for (const [name, over] of [
    ['a self-declared verdict', { verified: true }], ['a model-judgment source', { source: 'model-judgment' }],
    ['a non-hex head', { head_sha: 'HEAD' }], ['a short base', { base_sha: 'abc123' }], ['a bare-hex patch digest', { patch_sha256: '0'.repeat(64) }],
    ['a non-integer pr', { pr: '1' }], ['a non-integer issued_at', { issued_at: 'now' }], ['checks not an array', { checks: {} }],
    ['an unknown runner kind', { runner: { kind: 'shared-ci', os: 'linux', arch: 'x86_64', image_digest: 'sha256:' + 'e'.repeat(64), vm_id: 'vm' } }],
    ['a non-Linux runner', { runner: { kind: 'ephemeral-vm', os: 'darwin', arch: 'x86_64', image_digest: 'sha256:' + 'e'.repeat(64), vm_id: 'vm' } }],
  ]) {
    test(`payload with ${name} is signed by a trusted key yet still malformed`, async () => {
      const s = await scenario();
      const r = await verifyAttestation(await s.ctl.sign(s.payload(over)), s.ctx());
      rejects(r, 'runner_malformed');
    });
  }
  test('a check with an unknown status or an extra field', async () => {
    const s = await scenario();
    const c = s.payload().checks;
    rejects(await verifyAttestation(await s.ctl.sign(s.payload({ checks: [{ ...c[0], status: 'ok' }] })), s.ctx()), 'runner_malformed');
    rejects(await verifyAttestation(await s.ctl.sign(s.payload({ checks: [{ ...c[0], source: 'executed-check' }] })), s.ctx()), 'runner_malformed');
  });
  for (const key of ['__proto__', 'constructor', 'toString']) {
    test(`own key ${key} injected at the root, in runner and in a check (JSON-parsed)`, async () => {
      const s = await scenario();
      const base = JSON.stringify(s.payload());
      const root = base.replace(/^\{/, `{"${key}":{"verified":true},`);
      const nested = base.replace('"runner":{', `"runner":{"${key}":1,`);
      const inCheck = base.replace('"checks":[{', `"checks":[{"${key}":"x",`);
      for (const p of [root, nested, inCheck]) rejects(await verifyAttestation(await s.ctl.sign(p), s.ctx()), 'runner_malformed');
      const env = JSON.parse(await s.ctl.sign(s.payload()));
      rejects(await verifyAttestation(JSON.stringify(env).replace(/^\{/, `{"${key}":"x",`), s.ctx()), 'runner_malformed');
    });
  }
  test('signed payload that is not valid UTF-8 JSON', async () => {
    const s = await scenario();
    rejects(await verifyAttestation(await s.ctl.sign('{"run_id":'), s.ctx()), 'runner_malformed');
  });
});

describe('11418 fake end-to-end review: a real catch, an unknown, and a rejection on binding mismatch', () => {
  test('head 1 (buggy): the runner catches the tax rounding change; shipping and test preservation stay unknown', async () => {
    const s = await scenario();
    const r = await verifyAttestation(await s.ctl.sign(s.payload()), s.ctx());
    assert.equal(r.ok, true, r.problem);
    commitRun(s.replay, r);
    const ev = runnerEvidence(r, ITEMS);
    // Real catch: total([{cents:105,qty:1}],{taxPct:10}) is 115 at head 1 (Math.floor), 116 required.
    assert.equal(ev.C2.status, 'failed');
    assert.equal(ev.C2.source, 'executed-check');
    assert.equal(ev.C2.trust, TRUST_ATTESTED);
    assert.equal(ev.C2.trust_label, ATTESTED_LABEL);
    assert.equal(ev.C2.run_id, s.dispatch.run_id);
    assert.equal(ev.C2.head_sha, HEAD1);
    assert.match(ev.C2.checks[0].detail, /returned 115; expected 116/);
    // Unknown: the shipping test is skipped at this head, so nothing ran; never "passed".
    assert.equal(ev.C1.status, 'unknown');
    assert.match(ev.C1.evidence, /skipped/);
    // Unknown: no runner check was planned for C3.
    assert.equal(ev.C3.status, 'unknown');
    assert.equal(ev.C3.checks.length, 0);
    // The deterministic test check on the same diff still flags the skip on its own (separate source, separate label).
    const tc = testCheckFindings(runTestCheck(INVOICE_JS_DIFF), ITEMS, (() => { let n = 0; return () => 'fnd_' + ++n; })());
    assert.ok(tc.findings.some((f) => f.check_kind === 'disabled' && f.criterion_id === 'C3'));
  });

  test('rejection on binding mismatch: the head-1 attestation offered while the PR is at head 2 leaves every criterion unverified', async () => {
    const s = await scenario();
    const raw = await s.ctl.sign(s.payload());
    const r = await verifyAttestation(raw, s.ctx({ current: { ...s.current, head_sha: HEAD2, patch_sha256: await patchDigest(INVOICE_JS_FIX_DIFF) } }));
    rejects(r, 'runner_binding_mismatch');
    const ev = runnerEvidence(r, ITEMS);
    for (const id of ['C1', 'C2', 'C3']) {
      assert.equal(ev[id].status, 'unknown', id);
      assert.equal(ev[id].source, 'none', id);
      assert.equal(ev[id].trust_label, REJECTED_LABEL, id);
      assert.ok(ev[id].problems.length >= 1, id);
      assert.deepEqual(ev[id].checks, [], 'no attested check leaks from a rejected result');
    }
  });

  test('head 2 (fixed): a new dispatch at the new head attests both planned checks passed; C3 stays unknown', async () => {
    const s = await scenario({ diff: INVOICE_JS_FIX_DIFF, head: HEAD2 });
    const r = await verifyAttestation(await s.ctl.sign(s.payload()), s.ctx());
    assert.equal(r.ok, true, r.problem);
    const ev = runnerEvidence(r, ITEMS);
    assert.equal(ev.C2.status, 'passed');
    assert.equal(ev.C1.status, 'passed');
    assert.equal(ev.C3.status, 'unknown');
  });

  test('a check that errored is unknown, never failed or passed', async () => {
    const s = await scenario();
    const checks = s.payload().checks.map((c) => (c.id === 'chk_tax_half_up' ? { ...c, status: 'error', exit_code: null } : c));
    const ev = runnerEvidence(await verifyAttestation(await s.ctl.sign(s.payload({ checks })), s.ctx()), ITEMS);
    assert.equal(ev.C2.status, 'unknown');
  });
});

// Senior KAN-152 11439 (11437). Q5: every planned check for a criterion must be present exactly once and pass; an
// incomplete set is unknown, explicit failures are preserved, there is no empty pass, and claims describe only executed
// coverage. Q2: a run is consumed only for an authenticated result attributable to the issued dispatch and the expected
// controller, and consumption is persisted in one write together with its disposition. Q3: a rejection keeps only
// minimal metadata. Q4: the pilot limits are fixed.
const EXTRA_C2 = { id: 'chk_extra', criterion_id: 'C2' };
async function planScenario(plan, opts = {}) {
  const s = await scenario(opts);
  s.dispatch.plan = plan.map(({ id, criterion_id }) => ({ id, criterion_id }));
  return s;
}
const basePlan = () => PLAN.plan.map(({ id, criterion_id }) => ({ id, criterion_id }));

describe('11439 Q5: every planned check must be present exactly once before a criterion can pass', () => {
  test('senior repro: fixed fixture, chk_extra planned for C2, the controller\'s normal result omits it → C2 is NOT passed', async () => {
    const s = await planScenario([...basePlan(), EXTRA_C2], { diff: INVOICE_JS_FIX_DIFF, head: HEAD2 });
    const r = await verifyAttestation(await s.ctl.sign(s.payload()), s.ctx());
    assert.equal(r.ok, true, r.problem);
    const ev = runnerEvidence(r, ITEMS);
    assert.equal(ev.C2.status, 'unknown', 'an incomplete planned set must never pass');
    assert.deepEqual(r.coverage, { complete: false, missing: ['chk_extra'] });
    assert.deepEqual(ev.C2.missing, ['chk_extra']);
    assert.match(ev.C2.evidence, /chk_extra/);
    assert.match(ev.C2.evidence, /did not report/);
    assert.deepEqual(ev.C2.checks.map((c) => c.id), ['chk_tax_half_up'], 'claims list only executed checks');
    assert.equal(ev.C1.status, 'passed', 'a complete sibling criterion is unaffected');
  });

  test('omitted sibling with an explicit failure: the failure is preserved and the gap is named', async () => {
    const s = await planScenario([...basePlan(), EXTRA_C2]);
    const ev = runnerEvidence(await verifyAttestation(await s.ctl.sign(s.payload()), s.ctx()), ITEMS);
    assert.equal(ev.C2.status, 'failed');
    assert.deepEqual(ev.C2.missing, ['chk_extra']);
    assert.match(ev.C2.evidence, /returned 115; expected 116/);
    assert.match(ev.C2.evidence, /chk_extra/);
  });

  test('the only planned check for a criterion omitted: that criterion is unknown, the others keep their result', async () => {
    const s = await scenario({ diff: INVOICE_JS_FIX_DIFF, head: HEAD2 });
    const checks = s.payload().checks.filter((c) => c.id !== 'chk_shipping_after_tax');
    const r = await verifyAttestation(await s.ctl.sign(s.payload({ checks })), s.ctx());
    assert.equal(r.ok, true, r.problem);
    assert.deepEqual(r.coverage, { complete: false, missing: ['chk_shipping_after_tax'] });
    const ev = runnerEvidence(r, ITEMS);
    assert.equal(ev.C1.status, 'unknown');
    assert.equal(ev.C1.source, 'none');
    assert.deepEqual(ev.C1.missing, ['chk_shipping_after_tax']);
    assert.equal(ev.C2.status, 'passed');
  });

  test('empty results: no check reported → every criterion unknown, nothing passes', async () => {
    const s = await scenario({ diff: INVOICE_JS_FIX_DIFF, head: HEAD2 });
    const r = await verifyAttestation(await s.ctl.sign(s.payload({ checks: [] })), s.ctx());
    assert.equal(r.ok, true, r.problem);
    assert.deepEqual(r.coverage, { complete: false, missing: ['chk_tax_half_up', 'chk_shipping_after_tax'] });
    const ev = runnerEvidence(r, ITEMS);
    for (const id of ['C1', 'C2', 'C3']) assert.equal(ev[id].status, 'unknown', id);
  });

  test('empty plan: no empty pass even when the result is empty too', async () => {
    const s = await planScenario([], { diff: INVOICE_JS_FIX_DIFF, head: HEAD2 });
    const r = await verifyAttestation(await s.ctl.sign(s.payload({ checks: [] })), s.ctx());
    assert.equal(r.ok, true, r.problem);
    assert.deepEqual(r.coverage, { complete: true, missing: [] });
    const ev = runnerEvidence(r, ITEMS);
    for (const id of ['C1', 'C2', 'C3']) assert.equal(ev[id].status, 'unknown', id);
  });

  test('a verified result without the dispatched plan attached cannot pass anything', async () => {
    const s = await scenario({ diff: INVOICE_JS_FIX_DIFF, head: HEAD2 });
    const r = await verifyAttestation(await s.ctl.sign(s.payload()), s.ctx());
    const { plan, ...noPlan } = r;
    const ev = runnerEvidence(noPlan, ITEMS);
    for (const id of ['C1', 'C2', 'C3']) assert.notEqual(ev[id].status, 'passed', id);
  });

  test('duplicate check (same id reported twice, passed and failed): rejected, every criterion unknown', async () => {
    const s = await scenario({ diff: INVOICE_JS_FIX_DIFF, head: HEAD2 });
    const [a, b] = s.payload().checks;
    const r = await verifyAttestation(await s.ctl.sign(s.payload({ checks: [a, b, { ...a, status: 'failed', exit_code: 1 }] })), s.ctx());
    rejects(r, 'runner_malformed');
    for (const id of ['C1', 'C2', 'C3']) assert.equal(runnerEvidence(r, ITEMS)[id].status, 'unknown', id);
  });

  test('unexpected check (not in the plan) next to a complete set: rejected as a binding mismatch', async () => {
    const s = await scenario({ diff: INVOICE_JS_FIX_DIFF, head: HEAD2 });
    const checks = [...s.payload().checks, { id: 'chk_extra', criterion_id: 'C2', status: 'passed', exit_code: 0, duration_ms: 1, detail: 'ok' }];
    const r = await verifyAttestation(await s.ctl.sign(s.payload({ checks })), s.ctx());
    rejects(r, 'runner_binding_mismatch');
    assert.ok(r.mismatches.some((m) => m.field === 'checks' && m.asserted === 'chk_extra'));
  });

  test('swapped criterion bindings (both checks report the other criterion): rejected, every criterion unknown', async () => {
    const s = await scenario({ diff: INVOICE_JS_FIX_DIFF, head: HEAD2 });
    const swap = { C1: 'C2', C2: 'C1' };
    const checks = s.payload().checks.map((c) => ({ ...c, criterion_id: swap[c.criterion_id] }));
    const r = await verifyAttestation(await s.ctl.sign(s.payload({ checks })), s.ctx());
    rejects(r, 'runner_binding_mismatch');
    assert.equal(r.mismatches.filter((m) => m.field === 'checks').length, 2);
    for (const id of ['C1', 'C2', 'C3']) assert.equal(runnerEvidence(r, ITEMS)[id].status, 'unknown', id);
  });

  test('explicit skipped sibling: one planned check passed, the other skipped → unknown, not passed', async () => {
    const s = await planScenario([...basePlan(), EXTRA_C2], { diff: INVOICE_JS_FIX_DIFF, head: HEAD2 });
    const checks = [...s.payload().checks, { id: 'chk_extra', criterion_id: 'C2', status: 'skipped', exit_code: 0, duration_ms: 0, detail: 'Marked skip.' }];
    const r = await verifyAttestation(await s.ctl.sign(s.payload({ checks })), s.ctx());
    assert.equal(r.ok, true, r.problem);
    assert.deepEqual(r.coverage, { complete: true, missing: [] });
    const ev = runnerEvidence(r, ITEMS);
    assert.equal(ev.C2.status, 'unknown');
    assert.match(ev.C2.evidence, /skipped/);
  });

  test('every planned check present and passed: passed, and the claim names executed coverage only', async () => {
    const s = await planScenario([...basePlan(), EXTRA_C2], { diff: INVOICE_JS_FIX_DIFF, head: HEAD2 });
    const checks = [...s.payload().checks, { id: 'chk_extra', criterion_id: 'C2', status: 'passed', exit_code: 0, duration_ms: 1, detail: 'ok' }];
    const r = await verifyAttestation(await s.ctl.sign(s.payload({ checks })), s.ctx());
    assert.deepEqual(r.coverage, { complete: true, missing: [] });
    const ev = runnerEvidence(r, ITEMS);
    assert.equal(ev.C2.status, 'passed');
    assert.match(ev.C2.evidence, /2 of 2 planned checks passed/);
    assert.match(ev.C2.evidence, /covers only what those checks test/);
    assert.deepEqual(ev.C2.missing, []);
  });

  test('a dispatch plan cannot list the same check twice', () => {
    assert.throws(() => newDispatch({ runId: newRunId(), plan: [EXTRA_C2, EXTRA_C2], now: NOW }), /more than once/);
  });
});

describe('11439 Q2/Q3: consumption is attributable, atomic with its disposition, and keeps minimal rejection metadata', () => {
  test('a result from a controller the run was NOT dispatched to does not consume the run', async () => {
    const s = await scenario();
    s.dispatches.set(s.dispatch.run_id, { ...s.dispatch, controller_id: 'ctl-other' });
    const r = await verifyAttestation(await s.ctl.sign(s.payload()), s.ctx());
    rejects(r, 'runner_unknown_identity');
    assert.equal(r.consume, null);
  });

  test('commitRun writes the consumption and its disposition in ONE store write', async () => {
    const s = await scenario();
    const r = await verifyAttestation(await s.ctl.sign(s.payload()), s.ctx());
    const writes = [];
    commitRun({ add: (...a) => writes.push(a) }, r, NOW);
    assert.equal(writes.length, 1);
    assert.deepEqual(writes[0], [s.dispatch.run_id, { run_id: s.dispatch.run_id, disposition: 'accepted', code: null, fields: [], at: NOW }]);
  });

  test('a rejected disposition keeps only the code and mismatched field names (no SHAs, digests, checks or details)', async () => {
    const s = await scenario();
    const r = await verifyAttestation(await s.ctl.sign(s.payload()), s.ctx({ current: { ...s.current, head_sha: HEAD2 } }));
    rejects(r, 'runner_binding_mismatch');
    commitRun(s.replay, r, NOW);
    const rec = s.replay.get(s.dispatch.run_id);
    assert.deepEqual(rec, { run_id: s.dispatch.run_id, disposition: 'rejected', code: 'runner_binding_mismatch', fields: ['head_sha'], at: NOW });
    assert.doesNotMatch(JSON.stringify(rec), new RegExp(HEAD1 + '|' + HEAD2 + '|sha256:'));
    rejects(await verifyAttestation(await s.ctl.sign(s.payload()), s.ctx()), 'runner_replay');
  });

  test('nothing is written for a result that does not consume', async () => {
    const writes = [];
    commitRun({ add: (...a) => writes.push(a) }, { ok: false, code: 'runner_bad_signature', consume: null }, NOW);
    assert.equal(writes.length, 0);
  });
});

describe('11439 Q4: pilot limits', () => {
  test('64 KiB, 50 checks, 500-character detail, 900 s lifetime, 60 s skew, 30 min dispatch window', () => {
    assert.deepEqual({ ...LIMITS }, { maxBytes: 65536, maxChecks: 50, maxDetail: 500, maxTtlSec: 900, skewSec: 60, dispatchTtlSec: 1800 });
  });
});

describe('not wired into any live route (11418 authorizes no live infrastructure)', () => {
  test('no worker module outside worker/runner/ imports the verifier, and index.js has no runner route', () => {
    const dir = new URL('../worker/', import.meta.url);
    for (const f of readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith('.js') && !f.startsWith('runner'))) {
      assert.doesNotMatch(readFileSync(new URL(f, dir), 'utf8'), /runner\/attest/, f);
    }
    assert.doesNotMatch(readFileSync(new URL('../worker/index.js', import.meta.url), 'utf8'), /\/api\/runner|attestation/i);
  });
  test('no environment sets a trusted-runner switch or a runner key', () => {
    const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
    assert.doesNotMatch(toml, /RUNNER/i);
  });
  test('every rejection code is in the closed log set', () => {
    for (const c of CODES) assert.equal(safeCode(c), c, c);
  });
  test('the attestation schema id is the documented one', () => {
    assert.equal(ATTESTATION_SCHEMA, 'cadence-runner-attestation/1');
    const doc = readFileSync(new URL('../docs/TRUSTED-RUNNER.md', import.meta.url), 'utf8');
    assert.match(doc, /cadence-runner-attestation\/1/);
  });
});
