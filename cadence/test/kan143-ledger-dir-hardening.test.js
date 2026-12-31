// KAN-143 senior 11526 follow-up (hardening for FUTURE runs; not the cleared 31 Dec pin ca654fd): only a MISSING
// ledger directory may count as "no prior ledger". Any other error reading it (unreadable, not a directory, ...) must
// refuse the batch in the live guard and in fileLedger.open. Temporary homes and placeholder keys only; no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assertLiveAllowed, d5LedgerPath, fileLedger, D5 } from '../eval/kan143/harness.mjs';

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kan143-dirh-')));
const IN = new Date(Date.parse(D5.window.start) + 10 * 60e3);
const ENV = Object.freeze({
  KAN143_EVAL_LIVE: 'yes', KAN143_EVAL_MAX_USD: '0.50', KAN143_EVAL_STOP: 'first-failure',
  KAN143_EVAL_WINDOW_START: D5.window.start, KAN143_EVAL_WINDOW_END: D5.window.end,
  KAN143_EVAL_API_KEY: 'placeholder-eval-key-not-real', KAN143_EVAL_PRICING_CONFIRMED: D5.date,
});
const reasons = home => { try { assertLiveAllowed(ENV, IN, { home }); return []; } catch (e) { return e.reasons || [e.message]; } };
const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;

test('hardening: a missing ledger directory is still allowed (the only "empty" case)', () => {
  const home = tmp();
  assert.deepEqual(reasons(home), []);
});

test('hardening: an unreadable ledger directory refuses the batch (guard and fileLedger.open)', { skip: isRoot && 'root can read any directory' }, () => {
  const home = tmp();
  const dir = path.dirname(d5LedgerPath({ home }));
  fs.mkdirSync(dir, { recursive: true });
  fs.chmodSync(dir, 0o000);
  try {
    assert.ok(reasons(home).some(r => /ledger directory .*cannot be read|could not be read/i.test(r)), JSON.stringify(reasons(home)));
    assert.throws(() => fileLedger(d5LedgerPath({ home })).open({}), /cannot be read|could not be read|EACCES/i);
  } finally { fs.chmodSync(dir, 0o700); }
  assert.ok(!fs.existsSync(d5LedgerPath({ home })), 'no ledger was created');
});

test('hardening: a file where the ledger directory should be refuses the batch', () => {
  const home = tmp();
  const dir = path.dirname(d5LedgerPath({ home }));
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  fs.writeFileSync(dir, 'not a directory');
  assert.ok(reasons(home).some(r => /ledger directory .*cannot be read|could not be read|not a directory/i.test(r)), JSON.stringify(reasons(home)));
  assert.throws(() => fileLedger(d5LedgerPath({ home })).open({}));
  assert.equal(fs.readFileSync(dir, 'utf8'), 'not a directory', 'the obstruction is left untouched');
});
