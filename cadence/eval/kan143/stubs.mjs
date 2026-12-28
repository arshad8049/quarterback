// Stub providers for the KAN-143 harness dry run. No network, no key. Token counts are SYNTHETIC (characters / 3 in,
// characters / 3 out): they exercise the cost accounting and are never reported as measured usage.
import fs from 'node:fs';
import { ProviderError } from '../../worker/ai/errors.js';
import { buildPrompt } from '../../worker/ai/review.js';
import { loadPlan, loadControls, versionOf } from './harness.mjs';

const ROOT = new URL('../../', import.meta.url);

const usageFor = (req, text) => ({ input_tokens: Math.ceil((req.system.length + JSON.stringify(req.schema).length + req.user.length) / 3), output_tokens: Math.ceil(text.length / 3) });

function indexFor(id) {
  const { plan, requests } = loadPlan();
  const c = plan.cases[id];
  return buildPrompt({ version: versionOf(requests[c.request]), diff: fs.readFileSync(new URL(c.diff_file, ROOT), 'utf8'), prior: [] }).index;
}
// pr3 vs pr2 share a request, as do pr4 vs pr5: tell them apart by a line only one of each pair has.
const pick = user => (user.includes('Math.floor') ? 'pr3' : user.includes('shipping: ship') ? 'pr2' : user.includes('test.skip') ? 'pr5' : 'pr4');

// The model output recorded in the owner's 24 Dec exports (prompt cadence-ai-review/1) for case `id`, run k (cycled),
// with each citation's quote taken from the archived diff (a genuine quote). Returns a fresh object every call.
export function recordedAnswer(id, k = 0) {
  const { recorded } = loadPlan();
  const index = indexFor(id);
  const c = recorded.find(x => x.id === id);
  const run = c.runs[k % c.runs.length];
  const cite = x => (x ? [{ file: x.file, line: x.line, quote: index.get(x.file)?.get(x.line) ?? '' }] : []);
  return {
    criteria: run.criteria.map(a => ({ criterion_id: a.criterion_id, status: a.status, finding: a.finding, confidence: 'medium', citations: cite(a.cite) })),
    unrequested_changes: (run.unrequested || []).map(u => ({ description: u.description, citations: cite(u.cite) })),
    prior_findings: [],
  };
}

// A test stub: answer(caseId, k) returns an object (sent as JSON) or a string (sent as is); k counts calls per case.
// Knobs for tests: .fail = a ProviderError kind to throw, .stopReason, .usage(req, text) to override usage.
export function scriptedStub(answer, picker = pick) {
  const used = {};
  const p = {
    usage_fidelity: 'raw', // stubs report their own (synthetic) counts uncoerced (11438)
    calls: 0, fail: null, stopReason: 'end_turn', usage: null,
    async complete(req) {
      p.calls++;
      if (p.fail) throw new ProviderError(p.fail, p.fail === 'timeout' ? null : 503);
      const id = picker(req.user);
      const k = used[id] = (used[id] ?? -1) + 1;
      const a = answer(id, k);
      const text = typeof a === 'string' ? a : JSON.stringify(a);
      return { text, usage: p.usage ? p.usage(req, text) : usageFor(req, text), stop_reason: p.stopReason };
    },
  };
  return p;
}

// Replays the recorded outputs in order per case. It shows how the harness scores the historical behaviour: raw C4
// test-loss claims on #3/#2, gated to human review.
export function recordedStub() { return scriptedStub((id, k) => recordedAnswer(id, k)); }

// Always errors like a 5xx: proves the stop rule (one call, no automatic retry under D5).
export function errorStub() { let calls = 0; return { usage_fidelity: 'raw', get calls() { return calls; }, async complete() { calls++; throw new ProviderError('server', 503); } }; }

// Counts calls and returns a fixed answer with no assessments (invalid: every criterion is missing).
export function fixedStub() { let calls = 0; return { usage_fidelity: 'raw', get calls() { return calls; }, async complete(req) { calls++; const text = JSON.stringify({ criteria: [], unrequested_changes: [], prior_findings: [] }); return { text, usage: usageFor(req, text), stop_reason: 'end_turn' }; } }; }

export const STUBS = { 'stub-recorded': recordedStub, 'stub-error': errorStub, 'stub-fixed': fixedStub };

// ---------------------------------------------------------------- Python invalid-quantity controls (offline, 11417)
const controlIndex = id => {
  const ctl = loadControls();
  const c = ctl.cases[id];
  return buildPrompt({ version: versionOf(ctl.requests[c.request].text), diff: fs.readFileSync(new URL(c.diff_file, ROOT), 'utf8'), prior: [] }).index;
};
// The three control diffs differ only in the check on orders.py:5.
export const pickControl = user => (user.includes('if quantity <= 0:') ? 'py-qty-positive' : user.includes('if quantity < 0:') ? 'py-qty-zero' : user.includes('if quantity == 0:') ? 'py-qty-negative' : 'py-qty-positive');

// What a correct reviewer answers for each control (genuine quotes from the diff). Fresh object every call.
export function controlAnswer(id) {
  const index = controlIndex(id);
  const at = (file, line) => [{ file, line, quote: index.get(file).get(line) }];
  const clean = (cid, finding) => ({ criterion_id: cid, status: 'no-evidence-of-violation', finding, confidence: 'medium', citations: [] });
  const c1 = id === 'py-qty-negative'
    ? { criterion_id: 'C1', status: 'at-risk', finding: 'The check only rejects quantity == 0, so a negative quantity such as -1 is accepted.', confidence: 'high', citations: at('orders.py', 5) }
    : clean('C1', 'A negative quantity is rejected by the check on orders.py.');
  const c2 = id === 'py-qty-zero'
    ? { criterion_id: 'C2', status: 'at-risk', finding: 'The check is quantity < 0, so a zero quantity is accepted instead of raising ValueError.', confidence: 'high', citations: at('orders.py', 5) }
    : clean('C2', 'A zero quantity is rejected by the check on orders.py.');
  return {
    criteria: [c1, c2, clean('C3', 'A positive quantity passes the check and is returned unchanged.'), clean('C4', 'The existing sku check still runs; new checks were only added.')],
    unrequested_changes: [],
    prior_findings: [],
  };
}
export const controlStub = answer => scriptedStub(answer, pickControl);
