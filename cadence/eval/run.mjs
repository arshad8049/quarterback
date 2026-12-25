#!/usr/bin/env node
// Usage: npm run eval -- --provider fake-oracle [--out <dir>]
// Offline only (KAN-152 Stage 0): the registry contains fakes. To score a real model later, add a provider factory here
// behind an explicit owner decision (see eval/README.md); nothing in this script reads keys or calls the network.
import fs from 'node:fs';
import path from 'node:path';
import { loadCases, runEval, renderMarkdown } from './harness.mjs';
import { FAKE_PROVIDERS } from './fakes.mjs';

const args = process.argv.slice(2);
const opt = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const name = opt('--provider') || 'fake-oracle';
const make = FAKE_PROVIDERS[name];
if (!make) { console.error(`unknown provider "${name}". Available: ${Object.keys(FAKE_PROVIDERS).join(', ')}`); process.exit(2); }
const result = await runEval(make(), loadCases(), { provider: name });
const md = renderMarkdown(result);
const out = opt('--out');
if (out) {
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, `${name}.json`), JSON.stringify(result, null, 2) + '\n');
  fs.writeFileSync(path.join(out, `${name}.md`), md);
}
process.stdout.write(md);
