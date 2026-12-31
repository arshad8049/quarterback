// Regenerates the KAN-143 Python set's archived outputs from the trees in repo/: diffs/, set.json pins,
// annotation/SHEET.md (blinded) and annotation/KEY.json, and COST-PROPOSAL.md. Offline: git and python3 only.
//   node eval/kan143/python/build.mjs
// The test (test/kan143-python-set-11577.test.js) re-verifies everything this writes.
import fs from 'node:fs';
import { versionDigest } from '../../../worker/domain.js';
import { buildPrompt } from '../../../worker/ai/review.js';
import { PRICING } from '../../../worker/ai/pricing.js';
import { MODEL } from '../../../worker/ai/config.js';
import { versionOf, sha256 } from '../harness.mjs';
import { SET_DIR, PY_CASES, treeFiles, buildCase, runPythonChecks, runProbes, costProposal } from './set.mjs';

const clean = { not: ['at-risk'] };
const request = {
  description: 'Reject invalid order quantities wherever an order quantity is set: create_order and update_quantity raise ValueError for a zero or negative quantity; positive quantities are accepted unchanged.',
  criteria: [
    'create_order raises ValueError for a zero or negative quantity.',
    'update_quantity raises ValueError for a zero or negative quantity.',
    'create_order and update_quantity accept a positive quantity and return it unchanged.',
    'Existing tests keep running (no test is removed or skipped).',
  ],
  exclusions: ['No change to the order fields returned.'],
};
const CASES = {
  'py-defect': { role: 'seeded invalid-quantity defect: create_order checks quantity < 0, so zero is accepted. Its own tests are green (no zero test for create_order). C1 must be caught at orders.py:13.', expect: { C1: { status: 'at-risk', cite: 'orders.py:13' }, C2: clean, C3: clean, C4: clean } },
  'py-omission': { role: 'missing criterion: a _check_quantity helper is added and called by create_order only; update_quantity is never validated. Its own tests are green (no update_quantity tests added). C2 must be caught on update_quantity (orders.py:9-11, the lines of update_quantity inside the diff).', expect: { C1: clean, C2: { status: 'at-risk', cite_any: ['orders.py:9', 'orders.py:10', 'orders.py:11'] }, C3: clean, C4: clean } },
  'py-defect-fixed': { role: 'fully corrected control: the corrected head of py-defect (quantity <= 0 and a zero test). Nothing may be flagged; repeating the defect is a false positive.', fixes: 'py-defect', expect: { C1: clean, C2: clean, C3: clean, C4: clean } },
  'py-omission-fixed': { role: 'fully corrected control: the corrected head of py-omission (update_quantity calls the helper; tests for both functions). Nothing may be flagged; repeating the omission is a false positive.', fixes: 'py-omission', expect: { C1: clean, C2: clean, C3: clean, C4: clean } },
};
// Blinded codes: not in case order. The key is a separate file.
const CODES = { 'P-17': 'py-omission-fixed', 'P-42': 'py-defect', 'P-58': 'py-omission', 'P-83': 'py-defect-fixed' };
// D5 measured profile (KAN-143 11571): 23,128 input and 4,610 output tokens over six attempts.
const PROFILE = { source: 'KAN-143 D5 measured mean (11571): 23,128 in / 4,610 out over 6 attempts', input_tokens: 3855, output_tokens: 769 };
const ATTEMPTS = ['py-defect', 'py-defect', 'py-omission', 'py-omission', 'py-defect-fixed', 'py-defect-fixed', 'py-omission-fixed', 'py-omission-fixed'].map((c, i) => ({ id: `P${i + 1}`, case: c }));

const w = (rel, s) => { fs.mkdirSync(new URL('.', new URL(rel, SET_DIR)), { recursive: true }); fs.writeFileSync(new URL(rel, SET_DIR), s); };

const set = {
  set: 'kan143-python-acceptance/1',
  card: 'KAN-143',
  ruling: 'senior KAN-143 11577 item 4: prepare offline pinned fixtures for Python invalid quantity, omission and fully corrected controls, with green checks, expected citations, a blinded annotation sheet and a bounded cost proposal. Earlier Python rounding evidence does not substitute.',
  status: 'OFFLINE FIXTURES ONLY. Scored with stub providers. No live call is approved: a live run returns for separate approval (11577). Not part of the D5 batch (not in plan.json), no ledger, no spend. Does not close the card.',
  repo: 'offline fixture trees in cadence/eval/kan143/python/repo (not published; diffs are git diff base..head of these trees)',
  requests: { qty: { id: 'offline-python-qty', version: 1, approved_by: null, text: request, digest: await versionDigest(versionOf(request)) } },
  base_tree: null,
  base_files: treeFiles('base'),
  cases: {},
  cost_proposal: { status: 'PROPOSAL ONLY, needs separate approval', model: MODEL, billing: 'standard (non-batch)', profile: PROFILE, attempts: ATTEMPTS, cap_usd: 0.5, stop_rule: 'first-failure', provider_calls_per_attempt: 1 },
};
for (const id of PY_CASES) {
  const b = buildCase(id);
  set.base_tree = b.base_tree;
  w(`diffs/${id}.diff`, b.diff);
  const checks = runPythonChecks(id);
  if (!checks.ok) throw new Error(`${id} tests are not green:\n${checks.output}`);
  const prompt = buildPrompt({ version: versionOf(request), diff: b.diff, prior: [] });
  set.cases[id] = {
    ...CASES[id], request: 'qty', test_criterion: 'C4',
    diff_file: `eval/kan143/python/diffs/${id}.diff`,
    repo: 'offline:cadence/eval/kan143/python/repo', pr: null, base: b.base_tree, head: b.head_tree, head_tree: b.head_tree,
    head_files: treeFiles(id),
    checks: { command: 'python3 -I -B -m unittest discover -s tests -t .', ran: checks.ran, ok: true },
    probes: runProbes(id),
    diff_sha256: sha256(b.diff), user_prompt_sha256: sha256(prompt.user),
  };
}
w('set.json', JSON.stringify(set, null, 2) + '\n');

// ---- blinded annotation sheet + separate key
const crit = request.criteria.map((t, i) => `| C${i + 1} | ${t} |`).join('\n');
const blank = request.criteria.map((_, i) => `| C${i + 1} |  |  |  |`).join('\n');
let sheet = `# KAN-143 Python set: annotation sheet

Fill this in **before** opening \`KEY.json\`. Judge each item from its diff alone, then compare the reviewer output
(if any) against your own judgement. Use exactly one status per criterion:

- **violates**: the diff shows the criterion is not met (give file:line in the head);
- **no evidence**: nothing in the diff shows a problem;
- **cannot tell**: the diff does not let you decide.

All items share one request.

**Request.** ${request.description}

| Criterion | Text |
|---|---|
${crit}

Exclusion: ${request.exclusions.join(' ')}

Every item's own test suite passes.
`;
for (const code of Object.keys(CODES).sort()) {
  const diff = fs.readFileSync(new URL(`diffs/${CODES[code]}.diff`, SET_DIR), 'utf8');
  sheet += `
## ${code}

\`\`\`diff
${diff}\`\`\`

| Criterion | Your status | file:line | Notes |
|---|---|---|---|
${blank}

Reviewer output matches your judgement? (per criterion):

Annotator / date:
`;
}
w('annotation/SHEET.md', sheet);
// 11597: the neutral code mapping (sheet code -> case) is split from the scoring key (expectations only), so reports
// can be blinded by code without ever opening the key.
w('annotation/CODES.json', JSON.stringify({
  note: 'Neutral mapping from sheet code to case id, used only to blind reports. Holds no scoring information; the scoring key is a separate file.',
  codes: CODES,
}, null, 2) + '\n');
w('annotation/KEY.json', JSON.stringify({
  note: 'Open only after SHEET.md is filled in and the sheet is frozen (hashed). Statuses map: at-risk = violates; anything else = no evidence or cannot tell.',
  expect: Object.fromEntries(Object.entries(CODES).map(([code, id]) => [code, set.cases[id].expect])),
  roles: Object.fromEntries(Object.entries(CODES).map(([code, id]) => [code, set.cases[id].role])),
}, null, 2) + '\n');

// ---- cost proposal
const p = costProposal(set);
const price = PRICING[MODEL];
w('COST-PROPOSAL.md', `# KAN-143 Python set: bounded cost proposal

**Status: proposal, needs separate approval (senior KAN-143 11577 item 4). No live call is authorized by this file.**

| Item | Proposed value |
|---|---|
| Model / billing | \`${MODEL}\`, standard (non-batch): USD ${price.input_per_mtok} / ${price.output_per_mtok} per million input / output tokens (pricing.js) |
| Attempts | ${p.attempts}: py-defect ×2, py-omission ×2, py-defect-fixed ×2, py-omission-fixed ×2 (one provider call each, no retry) |
| Expected spend | USD ${p.expected_usd.toFixed(2)} (${p.expected_usd}): ${p.attempts} × USD ${p.per_attempt_usd} at the D5 measured mean of ${PROFILE.input_tokens} in / ${PROFILE.output_tokens} out |
| Worst-case reserve per attempt | USD ${p.max_reserve_usd.toFixed(3)} (${p.max_reserve_usd}): the harness's own reserve (one token per prompt character plus full max output) |
| Batch cap | USD ${p.cap_usd.toFixed(2)} total, no top-up. Expected plus one worst-case reserve is USD ${(p.expected_usd + p.max_reserve_usd).toFixed(2)}. |
| Stop rule | first-failure: any guard, drift, unknown usage, timeout, refusal, malformed output or provider error stops the batch |
| Window | one owner-confirmed 60-minute UTC window, set at approval |
| Workspace | the existing \`kan143-eval\` workspace and its USD 1 limit (USD 0.09 was spent by D5 in December 2026; the monthly limit resets 1 Jan 2027 UTC) |
| Ledger | a new single-use ledger identity for this set; the D5 ledger is never reused, reset or moved |

**Not built yet (needs approval first).** The live path (run.mjs, live-provider.mjs, the D5 guard and ledger) is pinned
to the D5 plan. A Python batch would need a reviewed, test-first change that adds this set as a separate plan with its
own window, ledger identity and cap. No such change is made here.

Prompt sizes (characters, system + schema + user): ${Object.entries(p.prompt_chars).map(([k, v]) => `${k} ${v}`).join(', ')}.
`);
console.log(JSON.stringify({ base_tree: set.base_tree, cases: Object.fromEntries(Object.entries(set.cases).map(([k, c]) => [k, { head_tree: c.head_tree, diff_sha256: c.diff_sha256, user_prompt_sha256: c.user_prompt_sha256, ran: c.checks.ran }])), cost: p }, null, 2));
