// KAN-152 M3: offline evaluation of criteria drafting on 12 labelled intents. HARNESS WIRING ONLY: the providers are
// fakes, so the numbers show that the harness tells good and bad drafters apart, never how a real model would do.
// Uses the REAL producer (worker/ai/draft.js: prompt -> strict schema + task limits -> one repair).
// Coverage: an expected must/must_not item is covered when a drafted criterion of the same kind contains all its keys.
// Over-reach: drafted criteria that cover no expected item (invented requirements the user would have to delete).
import fs from 'node:fs';
import { draftCriteria } from '../worker/ai/draft.js';

export const LABEL = 'Harness wiring only: fake drafters, no real model. Not an accuracy claim.';

export function loadDraftCases(dir = new URL('./draft-cases/', import.meta.url)) {
  return fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort().map(f => JSON.parse(fs.readFileSync(new URL(f, dir), 'utf8')));
}

const covers = (crit, item) => crit.kind === item.kind && item.keys.every(k => crit.text.toLowerCase().includes(k.toLowerCase()));
const ratio = (n, d) => (d ? Math.round((n / d) * 10000) / 10000 : 0);

export async function runDraftEval(provider, cases, { provider: name = 'custom' } = {}) {
  let calls = 0;
  const counted = { complete: (req, meta) => { calls++; return provider.complete(req, meta); } };
  const t = { valid: 0, expected: 0, covered: 0, drafted: 0, over: 0 };
  const rows = [];
  for (const c of cases) {
    const r = await draftCriteria(counted, { intent: c.intent, context: c.context, meta: { case: c } });
    const crit = r.ok ? r.draft.criteria : [];
    if (r.ok) t.valid++;
    const covered = c.expected.filter(e => crit.some(x => covers(x, e))).length;
    const over = crit.filter(x => !c.expected.some(e => covers(x, e))).length;
    t.expected += c.expected.length; t.covered += covered; t.drafted += crit.length; t.over += over;
    rows.push({ id: c.id, valid: r.ok, attempts: r.attempts, expected: c.expected.length, covered, drafted: crit.length, over_reach: over, reason: r.ok ? null : r.reason });
  }
  return {
    provider: name, label: LABEL, rows,
    summary: { cases: cases.length, calls, valid: t.valid, expected_items: t.expected, covered: t.covered, coverage: ratio(t.covered, t.expected), drafted: t.drafted, over_reach_items: t.over, over_reach: ratio(t.over, t.drafted) },
  };
}

export function renderDraftMarkdown(res) {
  const s = res.summary;
  return [`# Draft eval: ${res.provider}`, '', `> ${res.label}`, '',
    '| cases | valid | calls | coverage | over-reach |', '|---|---|---|---|---|',
    `| ${s.cases} | ${s.valid} | ${s.calls} | ${s.covered}/${s.expected_items} (${s.coverage}) | ${s.over_reach_items}/${s.drafted} (${s.over_reach}) |`, ''].join('\n');
}
