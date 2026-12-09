/**
 * KAN-44 (scope draft 417f16d, row R4 and correction #6; senior 10908): `qb doctor`'s user-facing fix text must not
 * overstate the accepted scope. macOS is unvalidated; the only validated profile is Ubuntu 24.04 x86_64 + Docker
 * Engine, and validated is not qualified; both sign-in modes are unqualified.
 *
 * Message text only, no behaviour change: statuses and exit codes are asserted unchanged. Every probe is an injected
 * fake (no docker binary, no `qb auth`, no credential read, no model server).
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { doctor, formatDoctor } = require('../../lib/doctor');

const GiB = 1024 ** 3;
const fakes = (over = {}) => ({
  nodeVersion: 'v24.1.0',
  gitVersion: async () => 'git version 2.45.0',
  dockerVersion: async () => '28.1.1',
  authVolumeExists: async () => false,
  modelTags: async () => ['deepseek-r1:7b'],
  memAvailable: async () => 14 * GiB,
  liveRestore: async () => 'disabled',
  ...over,
});
const get = (r, id) => r.checks.find((c) => c.id === id);
const OVERSTATES = /qualif(y|ied)(?! yet)|supported|Docker Desktop on macOS/i;

describe('KAN-44: doctor fix text matches the accepted scope', () => {
  test('docker down: the fix names the validated profile narrowly and says macOS is unvalidated', async () => {
    const r = await doctor({ agent: 'claude-code', env: {} }, fakes({ dockerVersion: async () => null }));
    const c = get(r, 'docker');
    assert.equal(c.status, 'fail');
    assert.equal(r.exitCode, 1);
    assert.match(c.fix, /^start Docker/);
    assert.match(c.fix, /Ubuntu 24\.04 x86_64 with Docker Engine/);
    assert.match(c.fix, /macOS with Docker Desktop is unvalidated/);
    assert.doesNotMatch(c.fix, /Docker Desktop on macOS\)/, 'no longer offered as an equal option');
    assert.doesNotMatch(c.fix, OVERSTATES);
  });

  test('live-restore enabled: the fix does not say that fixing it qualifies the host', async () => {
    const r = await doctor({ agent: 'claude-code', env: {} }, fakes({ liveRestore: async () => 'enabled' }));
    const c = get(r, 'live-restore');
    assert.equal(c.status, 'fail');
    assert.equal(r.exitCode, 1);
    assert.match(c.fix, /set "live-restore": false in Docker's daemon\.json yourself and restart Docker/);
    assert.match(c.fix, /QB will not run while it is enabled/);
    assert.doesNotMatch(c.fix, /qualify/i);
  });

  test('not signed in: the fix names both routes, the subscription sign-in and both key variables, all unqualified', async () => {
    const r = await doctor({ agent: 'claude-code', env: {} }, fakes());
    const c = get(r, 'agent-auth');
    assert.equal(c.status, 'fail');
    assert.equal(r.exitCode, 1);
    assert.match(c.fix, /qb auth login/);
    assert.match(c.fix, /subscription/);
    assert.match(c.fix, /ANTHROPIC_API_KEY/);
    assert.match(c.fix, /CLAUDE_CODE_OAUTH_TOKEN/);
    assert.match(c.fix, /claude setup-token/);
    assert.match(c.fix, /no sign-in mode is qualified yet/);
    assert.match(c.fix, /docs\/support\.md/);
  });

  test('either key variable set: still only a warn, unchanged behaviour (no API call)', async () => {
    for (const v of ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN']) {
      const r = await doctor({ agent: 'claude-code', env: { [v]: 'fake-not-a-key' } }, fakes({ authVolumeExists: async () => { throw new Error('must not be read'); } }));
      assert.equal(get(r, 'agent-auth').status, 'warn');
      assert.match(get(r, 'agent-auth').detail, new RegExp(`${v} is set; validity not verified`));
    }
  });

  test('memory not measured (KAN-44 10970 F3): the fix names the profile and docs/support.md, not a 16 GB "validated profile"', async () => {
    const r = await doctor({ agent: 'claude-code', env: {} }, fakes({ memAvailable: async () => null, authVolumeExists: async () => true }));
    const c = get(r, 'memory');
    assert.equal(c.status, 'warn');
    assert.match(c.fix, /Ubuntu 24\.04 x86_64 with Docker Engine; see docs\/support\.md for the historically tested profile and current limits\./);
    assert.doesNotMatch(c.fix, /16 GB RAM \(the validated profile\)/);
    assert.doesNotMatch(c.fix, OVERSTATES);
  });

  test('the formatted report carries the new wording and none of the old', async () => {
    const r = await doctor({ agent: 'claude-code', env: {} }, fakes({ dockerVersion: async () => null }));
    const r2 = await doctor({ agent: 'claude-code', env: {} }, fakes({ liveRestore: async () => 'enabled' }));
    const out = `${formatDoctor(r)}\n${formatDoctor(r2)}`;
    assert.doesNotMatch(out, /to qualify this host/);
    assert.doesNotMatch(out, /Docker Desktop on macOS\)/);
    assert.match(out, /macOS with Docker Desktop is unvalidated/);
  });

  test('docker down (senior ruling): the fix says "historically tested profile", never "validated profile"', async () => {
    const r = await doctor({ agent: 'claude-code', env: {} }, fakes({ dockerVersion: async () => null }));
    const c = get(r, 'docker');
    assert.equal(c.status, 'fail');
    assert.equal(r.exitCode, 1);
    assert.equal(c.fix, 'start Docker (the historically tested profile is Ubuntu 24.04 x86_64 with Docker Engine; macOS with Docker Desktop is unvalidated; see docs/support.md)');
    assert.doesNotMatch(formatDoctor(r), /validated profile/);
  });

  test('success summary (senior ruling): "Prerequisites met." / "Prerequisites met with warnings (N).", never "Ready"; exit codes unchanged', async () => {
    const clean = await doctor({ agent: 'dry-run', env: {} }, fakes());
    assert.equal(clean.exitCode, 0);
    assert.equal(clean.checks.filter((c) => c.status === 'warn' || c.status === 'fail').length, 0);
    const cleanOut = formatDoctor(clean);
    assert.match(cleanOut, /\nPrerequisites met\.\nThis is not beta-readiness or security approval\.\n$/);
    assert.doesNotMatch(cleanOut, /Ready/);

    const one = await doctor({ agent: 'claude-code', env: {} }, fakes({ authVolumeExists: async () => true }));
    assert.equal(one.exitCode, 0);
    assert.equal(one.checks.filter((c) => c.status === 'warn').length, 1);
    const oneOut = formatDoctor(one);
    assert.match(oneOut, /\nPrerequisites met with warnings \(1\)\.\nThis is not beta-readiness or security approval\.\n$/);
    assert.doesNotMatch(oneOut, /Ready/);

    const two = await doctor({ agent: 'claude-code', env: { ANTHROPIC_API_KEY: 'fake-not-a-key' } }, fakes({ memAvailable: async () => null, authVolumeExists: async () => { throw new Error('must not be read'); } }));
    assert.equal(two.exitCode, 0);
    assert.equal(two.checks.filter((c) => c.status === 'warn').length, 2);
    assert.match(formatDoctor(two), /\nPrerequisites met with warnings \(2\)\.\nThis is not beta-readiness or security approval\.\n$/);

    const failing = await doctor({ agent: 'claude-code', env: {} }, fakes({ dockerVersion: async () => null }));
    assert.equal(failing.exitCode, 1);
    const failOut = formatDoctor(failing);
    assert.match(failOut, /problems? to fix before running QB/);
    assert.doesNotMatch(failOut, /Prerequisites met|Ready/);
    // 10980 item 3: the disclaimer appears once, on the no-failure path only, never per check
    assert.equal((cleanOut.match(/not beta-readiness/g) || []).length, 1);
    assert.equal((oneOut.match(/not beta-readiness/g) || []).length, 1);
    assert.doesNotMatch(failOut, /not beta-readiness/);
  });
});

// The onboarding guide must describe the summary line doctor actually prints (10980 item 3 changed "Ready.").
const { test: docTest } = require('node:test');
docTest('onboarding describes the real doctor summary line ("Prerequisites met"), never "Ready"', () => {
  const doc = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'docs', 'onboarding.md'), 'utf8');
  assert.doesNotMatch(doc, /last line that starts with `Ready`/);
  assert.match(doc, /Prerequisites met/);
});
