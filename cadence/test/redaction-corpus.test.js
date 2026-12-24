// KAN-137 / KAN-142 red-team corpus (residuals after KAN-131 comment 11192). Every case in
// fixtures/redaction-corpus.mjs (synthetic values only) runs through:
//   1. the shared spec directly (redactText, redactText {links}, redactDiff),
//   2. the final hand-off text (buildHandoff(...).text, exactly what Copy writes) with the case as finding text,
//      criterion, exclusion, PR title and as the cited diff line,
//   3. the ACTUAL serialized HTTP body provider.js sends (fake fetch, no network) with the case as description,
//      criterion, exclusion, prior finding and in the diff.
// Secret substrings (leak) must be absent everywhere; benign controls (keep) must survive everywhere. Cases marked
// url:true only test the hand-off "no links" promise: model-bound text keeps ordinary links (informational only).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CASES } from './fixtures/redaction-corpus.mjs';
import { redactText, redactDiff } from '../public/js/redact.js';
import { buildHandoff } from '../public/js/handoff.js';
import { buildPrompt } from '../worker/ai/review.js';
import { anthropicProvider } from '../worker/ai/provider.js';

const HEAD = '8c27db94e1f0a3b5c6d7e8f90a1b2c3d4e5f6a7b';
const FILE = 'src/demo.js';
const bodyLines = (c) => (c.input != null ? c.input.split('\n') : c.diffBody.filter((l) => !/^@@|^diff --git|^--- |^\+\+\+ /.test(l)).map((l) => l.slice(1)));
const plain = (c) => (c.input != null ? c.input : bodyLines(c).join('\n'));
function diffFor(c) {
  const body = c.diffBody || [`@@ -1,0 +1,${bodyLines(c).length + 1} @@`, ' // context', ...bodyLines(c).map((l) => '+' + l)];
  return [`diff --git a/${FILE} b/${FILE}`, 'index 1111111..2222222 100644', `--- a/${FILE}`, `+++ b/${FILE}`, ...body, ''].join('\n');
}
// New-side line numbers in FILE of every line containing one of the needles.
function linesWith(diff, needles, allFiles = false) {
  const out = []; let n = 0; let cur = null; let inH = false;
  for (const raw of diff.split('\n')) {
    if (raw.startsWith('diff --git ')) { cur = null; inH = false; continue; }
    if (!inH && raw.startsWith('+++ ')) { cur = raw.slice(4).replace(/^b\//, ''); continue; }
    if (!inH && raw.startsWith('--- ')) continue;
    const m = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (m) { n = Number(m[1]); inH = true; continue; }
    if (!inH) continue;
    if (raw.startsWith('+') || raw.startsWith(' ')) { if ((allFiles || cur === FILE) && needles.some((s) => raw.includes(s))) out.push(n); n++; }
  }
  return out;
}
const has = (out, s) => out.includes(s) || out.includes(JSON.stringify(s).slice(1, -1));
function expectClean(c, where, out, { model = false } = {}) {
  if (!(model && c.url)) for (const s of c.leak || []) assert.ok(!has(out, s), `${c.id}: "${s}" leaks in ${where}`);
  for (const s of c.keep || []) assert.ok(has(out, s), `${c.id}: benign "${s}" mangled in ${where}`);
}

function handoff(over) {
  const version = { n: 1, digest: 'sha256:' + 'd'.repeat(64), approved_at: '2026-12-01T00:00:00Z', criteria: [{ id: 'C1', text: 'Neutral criterion.' }], exclusions: ['Neutral exclusion.'], allowed_paths: ['src/'], ...(over.version || {}) };
  const finding = { id: 'fnd_1', kind: 'ai', criterion_id: 'C1', file: FILE, line: 2, text: 'Neutral finding text.', ...(over.finding || {}) };
  const link = { id: 'lnk_1', version: 1, superseded_by: null, pr: { owner: 'fixture', repo: 'demo', number: 1, title: 'Neutral PR title', head_sha: HEAD, ...(over.pr || {}) } };
  return buildHandoff({ review: { id: 'rev_1', version: 1, head_sha: HEAD, stale: false, superseded_by: null }, request: { id: 'req_1', approved_version: 1 },
    link, finding, criterion: version.criteria[0], version, diffText: over.diffText || diffFor({ input: 'const neutral = 1;' }) }).text;
}
async function sentBody({ text, diff }) {
  const version = { n: 1, description: text, criteria: [{ id: 'C1', text }], exclusions: [text] };
  const prior = [{ id: 'fnd_p1', review_id: 'rev_0', head_sha: HEAD, criterion_id: 'C1', status: 'at-risk', text, file: FILE, line: 2 }];
  const p = buildPrompt({ version, diff, prior });
  let body = null;
  const fetch = async (_u, init) => { body = init.body; return new Response(JSON.stringify({ content: [{ type: 'text', text: '{}' }], usage: {} }), { status: 200 }); };
  await anthropicProvider({ apiKey: 'fake-key-for-tests-only', fetch }).complete({ model: 'demo-model', max_tokens: 10, system: p.system, user: p.user, schema: p.schema });
  return { body, prompt: p };
}

for (const c of CASES) {
  test(`corpus ${c.cat}/${c.id}`, async () => {
    const text = plain(c);
    const diff = diffFor(c);
    // 1. the shared spec
    if (!c.diffOnly) {
      expectClean(c, 'redactText', redactText(text).text, { model: true });
      expectClean(c, 'redactText {links}', redactText(text, { links: true }).text);
    }
    const rd = redactDiff(diff);
    expectClean(c, 'redactDiff', rd.text, { model: true });
    assert.equal(rd.text.split('\n').length, diff.split('\n').length, `${c.id}: redactDiff keeps the line count`);
    // 2. final hand-off text (what Copy writes)
    if (!c.diffOnly) {
      for (const [where, over] of [['finding text', { finding: { text } }], ['criterion', { version: { criteria: [{ id: 'C1', text }] } }],
        ['exclusion', { version: { exclusions: [text] } }], ['PR title', { pr: { title: text } }]]) {
        expectClean(c, `hand-off ${where}`, handoff(over));
      }
    }
    const needles = c.citeContains ? [c.citeContains] : [...(c.leak || []), ...(c.keep || [])];
    for (const line of linesWith(diff, needles)) {
      const out = handoff({ diffText: diff, finding: { line } });
      if (c.keep && !c.leak) continue; // a benign multi-token keep may span lines; checked through the fields above
      expectClean(c, `hand-off cited line ${line}`, out);
    }
    // 3. the serialized provider request
    const { body, prompt } = await sentBody({ text: c.diffOnly ? 'Neutral.' : text, diff });
    assert.equal(typeof body, 'string');
    expectClean(c, 'provider HTTP body', body, { model: true });
    // Diff line numbers survive: the index has every new-side line of the original diff.
    const want = linesWith(diff, [''], true).length;
    const got = [...prompt.index.values()].reduce((n, m) => n + m.size, 0);
    assert.equal(got, want, `${c.id}: every new-side line is indexed under its number`);
  });
}

test('corpus: hand-off link stripping leaves ordinary file paths alone', () => {
  for (const p of ['src/invoice.js', 'test/test_stock.py', 'src/lib/tokenizer/keyMap.js', 'docs/README.md', 'package.json']) {
    assert.equal(redactText(`see ${p} now`, { links: true }).text, `see ${p} now`);
  }
});

test('corpus: hand-off strips mailto:, vbscript:, javascript:, data: and any scheme:// link', () => {
  for (const s of ['mailto:demo@example.invalid', 'vbscript:msgbox(1)', 'javascript:void(0)', 'data:text/plain,DEMO', 'ssh://git@example.invalid/r.git', 'custom-app://open/DEMO']) {
    const out = redactText(`go ${s} now`, { links: true }).text;
    assert.ok(out.includes('[link removed]'), `${s} -> ${out}`);
    assert.ok(!out.includes('example.invalid') && !out.includes('DEMO') && !/msgbox|void\(0\)/.test(out), `${s} -> ${out}`);
  }
});

test('corpus: unicode is normalised before matching without changing the line count', () => {
  const t = 'a\n\u200B\u202Epassword = "DEMO_SECRET_9001"\u202C\nb';
  const r = redactText(t);
  assert.equal(r.text.split('\n').length, 3);
  assert.ok(!r.text.includes('DEMO_SECRET_9001'));
});
