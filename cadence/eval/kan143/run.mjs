#!/usr/bin/env node
// KAN-143 six-run evaluation (senior 11399, corrected per 11417). Default: a stub dry run, no network, no key.
//
//   node eval/kan143/run.mjs                         # stub-recorded dry run, markdown on stdout
//   node eval/kan143/run.mjs --stub stub-error       # proves the stop rule (one call, no retry)
//   node eval/kan143/run.mjs --out <dir>             # also writes result.json, sanitized.json, result.md
//   node eval/kan143/run.mjs --controls              # offline Python invalid-quantity controls (stub only, 11417)
//   node eval/kan143/run.mjs --live --out <dir>      # REFUSED without senior code clearance AND every owner D5 switch
//
// --live checks the owner's switches (assertLiveAllowed, D5 fixed in code) and the pinned inputs, then loads the one
// QB-36 eval exception (live-provider.mjs), which also refuses until SENIOR_CODE_CLEARANCE is recorded. Only then does
// it run the single D5 batch on the fixed owner-local D5 ledger (11438) and write result.json (local only) and
// sanitized.json (the only file to attach). The output directory is verified writable before anything is spent.
// Stub dry runs use an in-memory ledger and a one-hour window starting now, under the same $0.50 D5 maximum.
import fs from 'node:fs';
import path from 'node:path';
import { runPlan, assertLiveAllowed, verifyInputs, loadPlan, sanitize, renderMarkdown, memoryLedger, prepareOutput, executeBatch, D5 } from './harness.mjs';
import { STUBS, controlStub, controlAnswer } from './stubs.mjs';
import { runControls } from './harness.mjs';

const args = process.argv.slice(2);
const opt = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };

if (args.includes('--live')) {
  try {
    const allowed = assertLiveAllowed(process.env);
    const { plan, requests } = loadPlan();
    const v = await verifyInputs({ plan, requests });
    if (!v.ok) throw new Error('pinned inputs do not match: ' + v.errors.join('; '));
    // 11438: the output directory is verified writable BEFORE the adapter is loaded or anything is spent.
    const out = prepareOutput(opt('--out'), { ledgerPath: allowed.ledger_path });
    const { createLiveProvider } = await import('./live-provider.mjs'); // refuses without code clearance + switches
    const live = createLiveProvider(process.env);
    // The fixed D5 ledger only (single use across restarts, output paths and processes); sanitized.json is the only
    // file to attach, result.json stays local (it keeps model text).
    const result = await executeBatch({ provider: live.provider, providerName: 'live', allowed: live.allowed, out });
    process.stdout.write(renderMarkdown(result));
    process.exit(result.stopped ? 4 : 0);
  } catch (e) { console.error(e.message); process.exit(3); }
}

if (args.includes('--controls')) {
  const r = await runControls({ provider: controlStub(id => controlAnswer(id)), providerName: 'stub-controls' });
  for (const x of r.runs) process.stdout.write(`${x.case}: ${x.pass ? 'PASS' : 'FAIL'} — ${Object.entries(x.score || {}).map(([k, v]) => `${k} ${v.outcome}`).join(', ') || x.failure}\n`);
  process.stdout.write(`Controls: ${r.summary.pass ? 'PASS' : 'FAIL'} (${r.note})\n`);
  process.exit(r.summary.pass ? 0 : 1);
}

const name = opt('--stub') || 'stub-recorded';
if (!STUBS[name]) { console.error(`unknown stub "${name}". Available: ${Object.keys(STUBS).join(', ')}`); process.exit(2); }
const t = Date.now();
const batch = { max_usd: Math.min(Number(opt('--max-usd') || D5.max_total_usd), D5.max_total_usd), window: { start: new Date(t - 1000).toISOString(), end: new Date(t + 3600e3).toISOString() }, stop: D5.stop };
const result = await runPlan({ provider: STUBS[name](), providerName: name, batch, ledger: memoryLedger() });
const md = renderMarkdown(result);
const out = opt('--out');
if (out) {
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify(result, null, 2) + '\n');
  fs.writeFileSync(path.join(out, 'sanitized.json'), JSON.stringify(sanitize(result), null, 2) + '\n');
  fs.writeFileSync(path.join(out, 'result.md'), md);
}
process.stdout.write(md);
