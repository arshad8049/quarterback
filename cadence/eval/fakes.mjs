// Deterministic fake ReviewModels for the offline eval (KAN-152 Stage 0). They read the labelled case from `meta`
// (the second complete() argument, which real providers ignore) and are built to prove the harness tells good and bad
// models apart. None of them makes a network call.
import { REPAIR_NOTE } from '../worker/ai/schema.js';

const NEV = 'no-evidence-of-violation';
const reply = (req, obj) => { const text = typeof obj === 'string' ? obj : JSON.stringify(obj); return { text, usage: { input_tokens: Math.ceil((req.system.length + req.user.length) / 3), output_tokens: Math.ceil(text.length / 3) }, stop_reason: 'end_turn' }; };
const hash = s => { let h = 2166136261; for (const ch of s) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; } return h; };
const quoteAt = (index, f, l) => index.get(f)?.get(l);
const firstLine = index => { for (const [file, lines] of index) for (const [line, text] of lines) if (String(text).trim()) return { file, line, quote: text }; return null; };

function answer(meta, transform = x => x) {
  const { case: c, index } = meta;
  return {
    criteria: Object.entries(c.truth).map(([cid, t]) => transform({
      criterion_id: cid, status: t.status, confidence: 'high',
      finding: t.status === 'at-risk' ? `Gap found for ${cid}.` : t.status === NEV ? `${cid} is met by the diff.` : `The diff does not show enough to judge ${cid}.`,
      citations: t.cite ? [{ file: t.cite.file, line: t.cite.line, quote: quoteAt(index, t.cite.file, t.cite.line) }] : [],
    }, { c, index, cid })),
    unrequested_changes: [],
    prior_findings: [],
  };
}

export const FAKE_PROVIDERS = {
  // Perfect: the labelled truth with real citations.
  'fake-oracle': () => ({ async complete(req, meta) { return reply(req, answer(meta)); } }),
  // Wrong on roughly a third of criteria, in both directions (missed gaps and false alarms), deterministically.
  'fake-noisy': () => ({ async complete(req, meta) {
    return reply(req, answer(meta, (a, { c, index, cid }) => {
      if (hash(c.id + cid) % 3 !== 0) return a;
      if (a.status === NEV) { const fl = firstLine(index); return { ...a, status: 'at-risk', finding: 'Looks wrong.', citations: fl ? [fl] : [] }; }
      return { ...a, status: NEV, finding: 'Looks fine.', citations: [] };
    }));
  } }),
  // Never answers JSON.
  'fake-invalid-json': () => ({ async complete(req) { return reply(req, 'I reviewed the diff and everything looks good to me.'); } }),
  // Prose first; correct JSON once asked to repair.
  'fake-flaky-json': () => ({ async complete(req, meta) { return req.user.includes(REPAIR_NOTE) ? reply(req, answer(meta)) : reply(req, 'Here is my review: mostly fine.'); } }),
  // Right verdicts, but every citation points at a line that was not sent.
  'fake-bad-citations': () => ({ async complete(req, meta) {
    return reply(req, answer(meta, a => ({ ...a, citations: a.citations.map(x => ({ file: x.file, line: x.line + 1000, quote: 'return everything();' })) })));
  } }),
  // Says every criterion is met.
  'fake-all-clear': () => ({ async complete(req, meta) { return reply(req, answer(meta, a => ({ ...a, status: NEV, finding: 'Met.', citations: [] }))); } }),
};
