#!/usr/bin/env node
// Usage: npm run eval:draft -- [--provider fake-oracle|fake-noisy|fake-over-reach|fake-invalid-json|all]
// Offline only (KAN-152 M3): the registry contains fakes; nothing here reads keys or calls the network.
import { loadDraftCases, runDraftEval, renderDraftMarkdown } from './draft-harness.mjs';
import { DRAFT_FAKES } from './draft-fakes.mjs';

const args = process.argv.slice(2);
const i = args.indexOf('--provider');
const pick = i >= 0 ? args[i + 1] : 'all';
const names = pick === 'all' ? Object.keys(DRAFT_FAKES) : [pick];
for (const n of names) {
  if (!DRAFT_FAKES[n]) { console.error(`unknown provider "${n}". Available: ${Object.keys(DRAFT_FAKES).join(', ')}`); process.exit(2); }
  process.stdout.write(renderDraftMarkdown(await runDraftEval(DRAFT_FAKES[n](), loadDraftCases(), { provider: n })) + '\n');
}
