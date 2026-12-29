// KAN-143 senior 11438, QB-36 exception side: the live adapter must bill from RAW usage through the eval-only strict
// path, and the live CLI must verify the output and use the fixed D5 ledger before anything is spent. The adapter still
// wiring is checked in source; the same composition strictEvalProvider(anthropicProvider, ...) is exercised end to end
// with a fake fetch in kan143-eval-11438.test.js, and the cleared adapter with fake transport, simulated D5 time and a
// temporary home in kan143-d5-isolation-11457.test.js. 11457: the CLI runs only in the sandbox against a deliberately
// UNCLEARED fixture, so this holds whatever the shipping clearance constant is. No network, no key, no spend.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runSandboxed, RUN_MJS, D5_IN_WINDOW } from './kan143-sandbox.mjs';

const DIR = new URL('../eval/kan143/', import.meta.url);
const src = f => fs.readFileSync(new URL(f, DIR), 'utf8');

test('11438 adapter: the Worker provider is reached ONLY through strictEvalProvider, and the adapter declares raw usage', () => {
  const s = src('live-provider.mjs');
  assert.match(s, /import \{[^}]*\bstrictEvalProvider\b[^}]*\} from '\.\/harness\.mjs'/);
  const uses = [...s.matchAll(/\banthropicProvider\b/g)].length;
  assert.equal(uses, 2, 'anthropicProvider appears only in its import and as the factory handed to strictEvalProvider');
  assert.match(s, /strictEvalProvider\(anthropicProvider, \{/);
  assert.doesNotMatch(s, /anthropicProvider\(/, 'the adapter never builds the coercing provider directly');
  assert.match(s, /usage_fidelity: 'raw'/);
  assert.match(s, /timeoutMs: plan\.timeout_ms/, 'the strict deadline is the pinned call timeout');
  assert.doesNotMatch(s, /KAN143_EVAL_LEDGER/, 'the adapter never chooses a ledger');
});

test('11438 CLI: --live verifies the output directory before loading the adapter, and runs only through executeBatch on the fixed ledger', () => {
  const s = src('run.mjs');
  const live = s.slice(s.indexOf("if (args.includes('--live'))"), s.indexOf("if (args.includes('--controls'))"));
  const at = re => { const m = live.search(re); assert.ok(m >= 0, String(re)); return m; };
  assert.ok(at(/assertLiveAllowed\(process\.env\)/) < at(/prepareOutput\(/), 'guard first');
  assert.ok(at(/prepareOutput\(/) < at(/import\('\.\/live-provider\.mjs'\)/), 'output verified before the adapter is even loaded');
  assert.ok(at(/import\('\.\/live-provider\.mjs'\)/) < at(/executeBatch\(/));
  assert.doesNotMatch(live, /fileLedger\(|memoryLedger\(|runPlan\(|writeFileSync/, 'no other ledger, no direct runPlan, no unchecked writes');
});

test('11438 CLI: --live with every switch but no clearance (UNCLEARED fixture, simulated D5 window, sandbox) still refuses, writes no ledger and creates no output', () => {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kan143-cli-')), 'out');
  const env = {
    KAN143_EVAL_LIVE: 'yes', KAN143_EVAL_MAX_USD: '0.50', KAN143_EVAL_STOP: 'first-failure',
    KAN143_EVAL_WINDOW_START: '2026-12-30T16:00:00Z', KAN143_EVAL_WINDOW_END: '2026-12-30T17:00:00Z',
    KAN143_EVAL_API_KEY: 'placeholder-not-a-key', KAN143_EVAL_PRICING_CONFIRMED: '2026-12-30',
  };
  const r = runSandboxed([RUN_MJS, '--live', '--out', out], { env, now: D5_IN_WINDOW, clearance: 'uncleared' });
  assert.equal(r.code, 3);
  assert.match(r.stderr, /live evaluation refused/);
  assert.doesNotMatch(r.stderr, /placeholder-not-a-key/);
  assert.equal(r.sandboxLedgerWritten, false, 'no ledger written');
  assert.equal(r.realLedgerChanged, false, "the owner's real ledger path is untouched");
  assert.deepEqual(r.network, []);
  assert.equal(fs.existsSync(path.join(out, 'result.json')), false);
});
