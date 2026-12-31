// KAN-143 senior 11579 item 3 (hardening approved at 06a8464 for future runs; re-applied on main): only a MISSING
// ledger directory (ENOENT) may count as absent. Any other error reading it must refuse the batch in the live guard and
// in fileLedger.open, with no ledger created. The read failure is INJECTED (mock fs.readdirSync), so this coverage runs
// on every runner, including root in CI where chmod 000 is ignored. The chmod case is additive only.
// Temporary homes, placeholder keys and simulated time only; no network, never the owner's real ledger.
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
const UNREADABLE = /ledger directory .* could not be read/i;
const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;

// Make fs.readdirSync throw `code` for the ledger directory only; returns the number of injected failures.
function injectReadFailure(t, dir, code) {
  const real = fs.readdirSync;
  let hits = 0;
  t.mock.method(fs, 'readdirSync', (p, ...rest) => {
    if (path.resolve(String(p)) === dir) { hits++; const e = new Error(`${code}: injected read failure, scandir '${p}'`); e.code = code; throw e; }
    return real.call(fs, p, ...rest);
  });
  return () => hits;
}

test('hardening: a missing ledger directory is allowed (ENOENT is the only absence)', () => {
  const home = tmp();
  assert.deepEqual(reasons(home), []);
});

test('hardening: an injected ENOENT on the directory read still counts as absent', t => {
  const home = tmp();
  const dir = path.dirname(d5LedgerPath({ home }));
  const hits = injectReadFailure(t, dir, 'ENOENT');
  assert.deepEqual(reasons(home), []);
  assert.ok(hits() >= 1, 'the guard read the ledger directory');
});

for (const code of ['EACCES', 'EPERM', 'EIO', 'ENOTDIR']) {
  test(`hardening: an injected ${code} reading the ledger directory refuses the guard and fileLedger.open; no ledger created`, t => {
    const home = tmp();
    const file = d5LedgerPath({ home });
    const dir = path.dirname(file);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const hits = injectReadFailure(t, dir, code);
    const r = reasons(home);
    assert.ok(r.some(x => UNREADABLE.test(x) && x.includes(code)), JSON.stringify(r));
    const guardHits = hits();
    assert.ok(guardHits >= 1, 'the guard read the ledger directory (not skipped)');
    assert.throws(() => fileLedger(file).open({}), e => e.code === 'ledger_unreadable' && UNREADABLE.test(e.message));
    assert.ok(hits() > guardHits, 'fileLedger.open read the ledger directory');
    assert.ok(!fs.existsSync(file), 'no ledger was created');
  });
}

test('hardening: a file where the ledger directory should be refuses both and is left untouched', () => {
  const home = tmp();
  const file = d5LedgerPath({ home });
  const dir = path.dirname(file);
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  fs.writeFileSync(dir, 'not a directory');
  const r = reasons(home);
  assert.ok(r.some(x => UNREADABLE.test(x)), JSON.stringify(r));
  assert.throws(() => fileLedger(file).open({}), e => e.code === 'ledger_unreadable');
  assert.equal(fs.readFileSync(dir, 'utf8'), 'not a directory', 'the obstruction is left untouched');
});

// Additive real-permission case; the injected cases above always run, so CI cannot silently lose this coverage.
test('hardening: a real chmod 000 ledger directory refuses both (non-root only; additive)', { skip: isRoot && 'root ignores chmod 000; the injected EACCES case covers this' }, () => {
  const home = tmp();
  const file = d5LedgerPath({ home });
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  fs.chmodSync(dir, 0o000);
  try {
    assert.ok(reasons(home).some(x => UNREADABLE.test(x)), JSON.stringify(reasons(home)));
    assert.throws(() => fileLedger(file).open({}), e => e.code === 'ledger_unreadable');
  } finally { fs.chmodSync(dir, 0o700); }
  assert.ok(!fs.existsSync(file), 'no ledger was created');
});

test('hardening: a readable ledger directory without the ledger still opens (fresh temp home only)', () => {
  const home = tmp();
  const file = d5LedgerPath({ home });
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  assert.deepEqual(reasons(home), []);
  const l = fileLedger(file);
  l.open({ plan: 'test' });
  l.close({});
  assert.ok(fs.existsSync(file));
});
