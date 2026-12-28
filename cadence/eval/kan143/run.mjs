#!/usr/bin/env node
// KAN-143 six-run evaluation (senior 11399). Default: a stub dry run, no network, no key.
//
//   node eval/kan143/run.mjs                         # stub-recorded dry run, markdown on stdout
//   node eval/kan143/run.mjs --stub stub-error       # proves the stop rule
//   node eval/kan143/run.mjs --out <dir>             # also writes result.json, sanitized.json, result.md
//   node eval/kan143/run.mjs --live                  # REFUSED unless the owner's D5 env is set; then still not wired
//
// --live checks the owner's switches first (assertLiveAllowed) and the pinned inputs second. In this PR it then stops:
// wiring the paid provider into eval/ needs a senior-approved QB-36 exception at D5 (see README.md).
import fs from 'node:fs';
import path from 'node:path';
import { runPlan, assertLiveAllowed, verifyInputs, loadPlan, sanitize, renderMarkdown } from './harness.mjs';
import { STUBS } from './stubs.mjs';

const args = process.argv.slice(2);
const opt = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };

if (args.includes('--live')) {
  try {
    assertLiveAllowed(process.env);
    const { plan, requests } = loadPlan();
    const v = await verifyInputs({ plan, requests });
    if (!v.ok) throw new Error('pinned inputs do not match: ' + v.errors.join('; '));
    throw new Error('live provider is not wired in this harness (needs the D5 decision and a senior-approved QB-36 exception); nothing was sent');
  } catch (e) { console.error(e.message); process.exit(3); }
}

const name = opt('--stub') || 'stub-recorded';
if (!STUBS[name]) { console.error(`unknown stub "${name}". Available: ${Object.keys(STUBS).join(', ')}`); process.exit(2); }
const result = await runPlan({ provider: STUBS[name](), providerName: name, maxUsd: Number(opt('--max-usd') || 1), stop: opt('--stop') || 'first-failure' });
const md = renderMarkdown(result);
const out = opt('--out');
if (out) {
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify(result, null, 2) + '\n');
  fs.writeFileSync(path.join(out, 'sanitized.json'), JSON.stringify(sanitize(result), null, 2) + '\n');
  fs.writeFileSync(path.join(out, 'result.md'), md);
}
process.stdout.write(md);
