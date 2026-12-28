// Stub providers for the KAN-143 harness dry run. No network, no key. Token counts are SYNTHETIC (characters / 3 in,
// characters / 3 out): they exercise the cost accounting and are never reported as measured usage.
import fs from 'node:fs';
import { ProviderError } from '../../worker/ai/errors.js';
import { buildPrompt } from '../../worker/ai/review.js';
import { loadPlan, versionOf } from './harness.mjs';

const ROOT = new URL('../../', import.meta.url);

const usageFor = (req, text) => ({ input_tokens: Math.ceil((req.system.length + JSON.stringify(req.schema).length + req.user.length) / 3), output_tokens: Math.ceil(text.length / 3) });
const reply = (req, obj) => { const text = JSON.stringify(obj); return { text, usage: usageFor(req, text), stop_reason: 'end_turn' }; };

function indexFor(id) {
  const { plan, requests } = loadPlan();
  const c = plan.cases[id];
  return buildPrompt({ version: versionOf(requests[c.request]), diff: fs.readFileSync(new URL(c.diff_file, ROOT), 'utf8'), prior: [] }).index;
}
// pr3 vs pr2 share a request, as do pr4 vs pr5: tell them apart by a line only one of each pair has.
const pick = user => (user.includes('Math.floor') ? 'pr3' : user.includes('shipping: ship') ? 'pr2' : user.includes('test.skip') ? 'pr5' : 'pr4');

// Replays the model outputs recorded in the owner's 24 Dec exports (prompt cadence-ai-review/1), in order per case.
// It shows how the harness scores the historical behaviour: raw C4 test-loss claims on #3/#2, gated to human review.
export function recordedStub() {
  const { recorded } = loadPlan();
  const used = {};
  return {
    async complete(req) {
      const id = pick(req.user);
      const index = indexFor(id);
      const c = recorded.find(x => x.id === id);
      const k = used[id] = (used[id] ?? -1) + 1;
      const run = c.runs[k % c.runs.length];
      const cite = x => (x ? [{ file: x.file, line: x.line, quote: index.get(x.file)?.get(x.line) ?? '' }] : []);
      return reply(req, {
        criteria: run.criteria.map(a => ({ criterion_id: a.criterion_id, status: a.status, finding: a.finding, confidence: 'medium', citations: cite(a.cite) })),
        unrequested_changes: (run.unrequested || []).map(u => ({ description: u.description, citations: cite(u.cite) })),
        prior_findings: [],
      });
    },
  };
}

// Always errors like a 5xx: proves the stop rule and the Worker-equivalent single retry.
export function errorStub() { let calls = 0; return { get calls() { return calls; }, async complete() { calls++; throw new ProviderError('server', 503); } }; }

// Counts calls and returns a fixed all-clear answer (for cap tests).
export function fixedStub() { let calls = 0; return { get calls() { return calls; }, async complete(req) { calls++; return reply(req, { criteria: [], unrequested_changes: [], prior_findings: [] }); } }; }

export const STUBS = { 'stub-recorded': recordedStub, 'stub-error': errorStub, 'stub-fixed': fixedStub };
