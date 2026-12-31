// KAN-143 senior 11577 item 4: the Python acceptance gap as OFFLINE pinned fixtures.
//
// The card asks for a Python invalid-quantity PR with passing tests, a missing criterion (omission) and corrected
// controls. This set holds a base tree and four head trees under repo/:
//   py-defect          create_order checks `quantity < 0`, so zero is accepted (tests are green)  -> C1 at orders.py:13
//   py-omission        a _check_quantity helper is called by create_order only; update_quantity is never validated
//                      (tests are green)                                                          -> C2 at orders.py:9-11
//   py-defect-fixed    the corrected head of py-defect (`<= 0`, zero test added)                   -> nothing at-risk
//   py-omission-fixed  the corrected head of py-omission (update_quantity calls the helper)        -> nothing at-risk
// Each archived diff is exactly `git diff base..head` of the pinned trees (regenerated offline by buildCase).
//
// Scoring uses the harness's own runAttempt/scoreCriterion with STUB providers only: no key, no network, no ledger,
// no spend. Nothing here is wired to run.mjs or the live adapter. A live run needs separate approval (11577).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildPrompt, SYSTEM_PROMPT, OUTPUT_SCHEMA } from '../../../worker/ai/review.js';
import { costUsd, round6 } from '../../../worker/ai/pricing.js';
import { MODEL } from '../../../worker/ai/config.js';
import { versionDigest } from '../../../worker/domain.js';
import { loadPlan, versionOf, runAttempt, sha256, gitBlob, attemptReserveUsd, D5 } from '../harness.mjs';
import { scriptedStub } from '../stubs.mjs';

export const SET_DIR = new URL('./', import.meta.url);
const CADENCE = new URL('../../../', import.meta.url);
export const PY_CASES = Object.freeze(['py-defect', 'py-omission', 'py-defect-fixed', 'py-omission-fixed']);
const PY = process.env.KAN143_PYTHON || 'python3';

export function loadPythonSet() {
  return JSON.parse(fs.readFileSync(new URL('set.json', SET_DIR), 'utf8'));
}
export const treeDir = id => fileURLToPath(new URL(`repo/${id}/`, SET_DIR));

// Every file of a tree as { relative path: git blob sha }, sorted. Bytecode caches are never part of a tree.
export function treeFiles(id) {
  const root = treeDir(id); const out = {};
  const walk = rel => {
    for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.name === '__pycache__' || e.name.endsWith('.pyc')) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(r); else out[r] = gitBlob(fs.readFileSync(path.join(root, r)));
    }
  };
  walk('');
  return out;
}

const copyTree = (id, dest) => {
  for (const rel of Object.keys(treeFiles(id))) {
    fs.mkdirSync(path.dirname(path.join(dest, rel)), { recursive: true });
    fs.copyFileSync(path.join(treeDir(id), rel), path.join(dest, rel));
  }
};

// `git diff base..head` of the pinned trees in a throwaway repository: no remote, no network, no user config.
export function buildCase(id) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kan143-py-'));
  const env = { PATH: process.env.PATH, HOME: tmp, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(tmp, 'none'),
    GIT_AUTHOR_NAME: 'kan143', GIT_AUTHOR_EMAIL: 'kan143@example.invalid', GIT_COMMITTER_NAME: 'kan143', GIT_COMMITTER_EMAIL: 'kan143@example.invalid',
    GIT_AUTHOR_DATE: '2026-12-31T00:00:00Z', GIT_COMMITTER_DATE: '2026-12-31T00:00:00Z' };
  const repo = path.join(tmp, 'repo');
  const git = (...a) => execFileSync('git', ['-c', 'core.abbrev=7', '-c', 'diff.noprefix=false', '-c', 'diff.algorithm=myers', '-c', 'color.ui=never', ...a], { cwd: repo, env, encoding: 'utf8' });
  try {
    fs.mkdirSync(repo);
    git('init', '-q');
    copyTree('base', repo);
    git('add', '-A'); git('commit', '-q', '-m', 'base');
    const base_tree = git('rev-parse', 'HEAD^{tree}').trim();
    for (const e of fs.readdirSync(repo)) if (e !== '.git') fs.rmSync(path.join(repo, e), { recursive: true });
    copyTree(id, repo);
    git('add', '-A'); git('commit', '-q', '-m', id);
    const head_tree = git('rev-parse', 'HEAD^{tree}').trim();
    const diff = git('diff', '--no-color', '--no-ext-diff', '--no-renames', 'HEAD~1', 'HEAD');
    return { diff, base_tree, head_tree };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

const python = (args, cwd) => {
  const r = spawnSync(PY, ['-I', '-B', ...args], { cwd, encoding: 'utf8', env: { PATH: process.env.PATH } });
  if (r.error) throw new Error(`${PY} is required for the KAN-143 Python set and was not runnable: ${r.error.message}`);
  return r;
};

// The tree's own unittest suite, run on a copy (the fixture tree is never written to). Never skipped: a missing
// interpreter throws.
export function runPythonChecks(id) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kan143-pycheck-'));
  try {
    copyTree(id, tmp);
    const r = python(['-m', 'unittest', 'discover', '-s', 'tests', '-t', '.'], tmp);
    const output = `${r.stdout}${r.stderr}`;
    const ran = Number((output.match(/^Ran (\d+) tests?/m) || [])[1] ?? NaN);
    const skipped = Number((output.match(/skipped=(\d+)/) || [])[1] ?? 0);
    return { ok: r.status === 0 && /^OK\b/m.test(output), ran, skipped, output: output.slice(-2000) };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

// Behaviour of each tree on zero, negative and positive quantities (probes.py stays outside every tree).
export function runProbes(id) {
  const r = python([fileURLToPath(new URL('probes.py', SET_DIR)), treeDir(id)], fileURLToPath(SET_DIR));
  if (r.status !== 0) throw new Error(`probes failed for ${id}: ${r.stderr}`);
  return JSON.parse(r.stdout);
}

const requestText = set => Object.fromEntries(Object.entries(set.requests).map(([k, r]) => [k, r.text]));
const promptFor = (set, id) => {
  const c = set.cases[id];
  const diff = fs.readFileSync(new URL(c.diff_file, CADENCE));
  return { c, diff, prompt: buildPrompt({ version: versionOf(set.requests[c.request].text), diff: diff.toString('utf8'), prior: [] }) };
};
const promptChars = prompt => SYSTEM_PROMPT.length + JSON.stringify(OUTPUT_SCHEMA).length + prompt.user.length;

export async function verifyPythonSet(set) {
  const errors = []; const pins = {};
  for (const [k, meta] of Object.entries(set.requests)) {
    const got = await versionDigest(versionOf(meta.text));
    if (got !== meta.digest) errors.push(`request ${k} digest ${got} != pinned ${meta.digest}`);
  }
  const cmp = (label, pinned, actual) => {
    for (const f of new Set([...Object.keys(pinned), ...Object.keys(actual)])) {
      if (pinned[f] !== actual[f]) errors.push(`${label} ${f} blob ${actual[f] ?? '(missing)'} != pinned ${pinned[f] ?? '(not pinned)'}`);
    }
  };
  cmp('base', set.base_files, treeFiles('base'));
  for (const id of Object.keys(set.cases)) {
    const { c, diff, prompt } = promptFor(set, id);
    cmp(`case ${id} head`, c.head_files, treeFiles(id));
    pins[id] = { diff_sha256: sha256(diff), user_prompt_sha256: sha256(prompt.user), prompt_chars: promptChars(prompt), truncated: prompt.truncation.truncated, redactions: prompt.redactions ?? 0 };
    if (pins[id].diff_sha256 !== c.diff_sha256) errors.push(`case ${id} diff sha256 ${pins[id].diff_sha256} != pinned ${c.diff_sha256}`);
    if (pins[id].user_prompt_sha256 !== c.user_prompt_sha256) errors.push(`case ${id} user prompt sha256 ${pins[id].user_prompt_sha256} != pinned ${c.user_prompt_sha256}`);
    if (prompt.truncation.truncated) errors.push(`case ${id} prompt would be truncated`);
  }
  return { ok: errors.length === 0, errors, pins };
}

// Stub runs only, like runControls (11417): same model, prompt, schema and single-call rule as the D5 plan.
export async function runPythonSet({ provider, providerName, now = () => new Date() } = {}) {
  if (typeof providerName !== 'string' || !/^stub-/.test(providerName)) throw new Error('the Python set runs offline with stub providers only (a live run needs separate approval, 11577)');
  if (!provider || typeof provider.complete !== 'function') throw new TypeError('runPythonSet needs an injected stub provider');
  const set = loadPythonSet();
  const check = await verifyPythonSet(set);
  if (!check.ok) { const e = new Error('pinned Python inputs do not match: ' + check.errors.join('; ')); e.code = 'pins'; throw e; }
  const { plan } = loadPlan();
  const splan = { model: plan.model, max_output_tokens: plan.max_output_tokens, max_provider_calls_per_attempt: D5.provider_calls_per_attempt, system_prompt_sha256: plan.system_prompt_sha256, output_schema_sha256: plan.output_schema_sha256, requests: Object.fromEntries(Object.entries(set.requests).map(([k, r]) => [k, { id: r.id, version: r.version, approved_by: r.approved_by, digest: r.digest }])), cases: set.cases };
  const requests = requestText(set);
  const runs = [];
  for (const id of Object.keys(set.cases)) runs.push(await runAttempt({ attempt: { id, case: id }, plan: splan, requests, provider, providerName, now }));
  return {
    set: set.set, card: set.card, provider: providerName, pins: check.pins, runs,
    summary: { cases: runs.length, ok: runs.filter(r => r.ok).length, pass: runs.length === PY_CASES.length && runs.every(r => r.ok && r.pass), failed: runs.filter(r => !r.pass).map(r => r.case) },
    note: 'Offline Python set with stub answers: it checks fixtures and scoring, not the model. The Python acceptance stays open until a separately approved run.',
  };
}

// What a correct reviewer answers (genuine quotes from each diff). Fresh object every call.
export function pythonAnswer(id) {
  const { prompt } = promptFor(loadPythonSet(), id);
  const at = (file, line) => [{ file, line, quote: prompt.index.get(file).get(line) }];
  const clean = (cid, finding) => ({ criterion_id: cid, status: 'no-evidence-of-violation', finding, confidence: 'medium', citations: [] });
  return {
    criteria: [
      id === 'py-defect'
        ? { criterion_id: 'C1', status: 'at-risk', finding: 'create_order checks quantity < 0, so a zero quantity is accepted instead of raising ValueError.', confidence: 'high', citations: at('orders.py', 13) }
        : clean('C1', 'create_order rejects zero and negative quantities.'),
      id === 'py-omission'
        ? { criterion_id: 'C2', status: 'at-risk', finding: 'update_quantity never calls _check_quantity or any other check, so zero and negative quantities are accepted.', confidence: 'high', citations: at('orders.py', 9) }
        : clean('C2', 'update_quantity rejects zero and negative quantities.'),
      clean('C3', 'Positive quantities pass the checks and are returned unchanged.'),
      clean('C4', 'Existing tests are unchanged; new tests were only added.'),
    ],
    unrequested_changes: [],
    prior_findings: [],
  };
}
// The four prompts are told apart by their pinned user-prompt digest.
export const pickPython = user => {
  const s = loadPythonSet(); const d = sha256(user);
  const id = Object.keys(s.cases).find(k => s.cases[k].user_prompt_sha256 === d);
  if (!id) throw new Error('unknown Python prompt');
  return id;
};
export const pythonStub = answer => scriptedStub(answer, pickPython);

// The bounded cost PROPOSAL (needs separate approval): expected cost from the D5 measured token profile, and the
// harness's own worst-case reserve per attempt on these exact prompts.
export function costProposal(set) {
  const { plan } = loadPlan();
  const cp = set.cost_proposal;
  const prompt_chars = Object.fromEntries(Object.keys(set.cases).map(id => [id, promptChars(promptFor(set, id).prompt)]));
  const per = costUsd(MODEL, { input_tokens: cp.profile.input_tokens, output_tokens: cp.profile.output_tokens });
  const reserves = Object.values(prompt_chars).map(n => attemptReserveUsd({ max_output_tokens: plan.max_output_tokens, max_provider_calls_per_attempt: 1 }, { prompt_chars: n }));
  return { attempts: cp.attempts.length, per_attempt_usd: round6(per), expected_usd: round6(per * cp.attempts.length), max_reserve_usd: Math.max(...reserves), cap_usd: cp.cap_usd, prompt_chars };
}
