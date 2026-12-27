// Deterministic fake drafters for the M3 offline eval. They read the labelled case from `meta` (the second complete()
// argument, which real providers ignore). No network.
const reply = (req, obj) => { const text = typeof obj === 'string' ? obj : JSON.stringify(obj); return { text, usage: { input_tokens: Math.ceil((req.system.length + req.user.length) / 3), output_tokens: Math.ceil(text.length / 3) }, stop_reason: 'end_turn' }; };
const hash = s => { let h = 2166136261; for (const ch of s) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; } return h; };
const draftOf = (c, items) => ({ criteria: items.map(e => ({ text: e.text, kind: e.kind })), exclusions: [], allowed_paths: [], notes: '' });

export const DRAFT_FAKES = {
  // Exactly the labelled expectations.
  'fake-oracle': () => ({ async complete(req, { case: c }) { return reply(req, draftOf(c, c.expected)); } }),
  // Drops roughly a third of the expected items, deterministically (never all of them).
  'fake-noisy': () => ({ async complete(req, { case: c }) {
    const kept = c.expected.filter((e, i) => i === 0 || hash(c.id + e.text) % 3 !== 0);
    return reply(req, draftOf(c, kept));
  } }),
  // Everything expected plus invented requirements the intent never asked for.
  'fake-over-reach': () => ({ async complete(req, { case: c }) {
    const extra = [{ kind: 'must', text: 'Add a full audit trail for every change in the system.' }, { kind: 'must', text: 'Rewrite the module in TypeScript.' }, { kind: 'must_not', text: 'Do not touch any other file in the repository.' }];
    return reply(req, draftOf(c, [...c.expected, ...extra]));
  } }),
  // Never answers JSON.
  'fake-invalid-json': () => ({ async complete(req) { return reply(req, 'Here are some criteria you could use: make it work and keep it fast.'); } }),
};
