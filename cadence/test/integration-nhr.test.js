// KAN-131 senior 11213: integration of #81 (KAN-143 C4 gate, status needs-human-review) with #82 (KAN-153 redesign).
// "Test that needs-human-review stays distinct from both at-risk and passed through the redesigned UI, handoff and
// export on the integrated commit." This file covers export and hand-off through the REAL Worker path (fake GitHub
// serving the PR #3 replay diff, fake provider replaying the recorded model output); the UI side is in
// test-ui/ui.test.cjs. Zero real model calls, no real key, no spend.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { harness, fakeGitHub, approvedLinked } from './helpers.js';
import { aiDeps, GH_USER, reply } from './ai-helpers.js';
import { splitFiles, GATED_STATUS } from '../worker/ai/review.js';
import { canonicalJson } from '../worker/domain.js';
import { verifyExportText, verifyExportJson } from '../worker/rereview.js';
import { buildHandoff } from '../public/js/handoff.js';

const FX = new URL('./fixtures/c4/', import.meta.url);
const read = (n) => fs.readFileSync(new URL(n, FX), 'utf8');
const REC = JSON.parse(read('recorded.json'));
const hex = (s) => createHash('sha256').update(s, 'utf8').digest('hex');

const lineOf = (diff, file, line) => {
  const f = splitFiles(diff).find((x) => x.path === file);
  const l = f && f.hunks.flatMap((hk) => hk.lines).find((x) => x.new === line);
  if (!l) throw Error(`no new-side line ${file}:${line}`);
  return l.text.trim();
};
const cite = (diff, c) => (c ? [{ file: c.file, line: c.line, quote: lineOf(diff, c.file, c.line) }] : []);

// PR #3 replay, run 1: C1 no-evidence-of-violation, C2 + C3 at-risk (real tax/shipping regressions), C4 at-risk on a
// test that was only renamed -> gated to needs-human-review. All three statuses in one review. The synthetic s4 diff
// (an unrelated test.skip in test/math.test.js:14) is appended so that, per senior 11211, the gate lists lost coverage
// that is NOT tied to the C4 claim separately (gate.other_evidence), never as the finding's evidence.
async function mixedReview() {
  const c = REC.cases.find((x) => x.id === 'pr3');
  const run = c.runs[0];
  const diff = read(c.diff) + read('s4-skip-added.diff');
  const answer = {
    criteria: run.criteria.map((x) => ({ criterion_id: x.criterion_id, status: x.status, finding: x.finding, confidence: 'medium', citations: cite(diff, x.cite) })),
    unrequested_changes: [], prior_findings: [],
  };
  const gh = fakeGitHub({ 'https://api.github.com/repos/octo/demo/pulls/7|diff': () => ({ status: 200, body: diff }) });
  const ai = aiDeps({ steps: [reply(answer)] });
  const h = harness({ user: GH_USER, ai, fetchGitHub: gh });
  const request = REC.requests[c.request];
  const { id, linkId } = await approvedLinked(h, request);
  const rv = (await h.call('POST', '/api/reviews', { request_id: id, link_id: linkId })).json.review;
  const r = await h.call('POST', `/api/reviews/${rv.id}/ai`);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(ai.provider.calls.length, 1, 'one scripted call');
  const full = (await h.call('GET', `/api/reviews/${rv.id}`)).json;
  const json = (await h.call('GET', `/api/reviews/${rv.id}/export.json`)).json;
  const text = (await h.call('GET', `/api/reviews/${rv.id}/export`)).text;
  return { h, run, review: r.json.review, full, json, text, diff };
}

test('11213 export: at-risk, needs-human-review and no-evidence-of-violation stay three distinct statuses in the JSON export, and its digest verifies', async () => {
  const { review, json } = await mixedReview();
  const st = Object.fromEntries(review.items.map((i) => [i.criterion_id, i.ai.status]));
  assert.deepEqual(st, { C1: 'no-evidence-of-violation', C2: 'at-risk', C3: 'at-risk', C4: GATED_STATUS }, 'precondition: the gate produced all three');
  const ai = Object.fromEntries(json.criteria.map((k) => [k.id, k.ai]));
  assert.equal(ai.C1.status, 'no-evidence-of-violation');
  assert.equal(ai.C2.status, 'at-risk');
  assert.equal(ai.C4.status, 'needs-human-review');
  assert.equal(ai.C4.model_status, 'at-risk', 'what the model said is kept next to the gate decision');
  assert.equal(ai.C4.gate.decision, 'needs-human-review');
  assert.equal(ai.C4.gate.reason, 'renames');
  assert.deepEqual(ai.C4.gate.evidence, [], 'nothing attached to the gated finding');
  assert.deepEqual(ai.C4.gate.other_evidence.map((e) => [e.kind, `${e.file}:${e.line}`]), [['disabled', 'test/math.test.js:14']], '11211: unrelated skip listed separately');
  for (const k of ['C1', 'C2', 'C3']) assert.equal(ai[k].gate, undefined, `${k}: no gate fields on ungated criteria`);
  // Unresolved: both at-risk findings and the gated one; the gated one alone carries its status; no-evidence gives none.
  const un = json.unresolved.filter((f) => f.kind === 'ai');
  assert.deepEqual(un.map((f) => f.criterion_id).sort(), ['C2', 'C3', 'C4']);
  const c4 = un.find((f) => f.criterion_id === 'C4');
  assert.equal(c4.status, 'needs-human-review');
  assert.equal(c4.model_status, 'at-risk');
  for (const f of un.filter((x) => x.criterion_id !== 'C4')) assert.ok(!('gate' in f) && f.status !== 'needs-human-review');
  // Never a pass: no criterion's human state or coverage changes from AI output.
  assert.deepEqual(json.criteria.map((k) => k.human.state), ['open', 'open', 'open', 'open']);
  assert.equal(json.review.coverage.supported, 0);
  assert.equal(json.review.coverage.open, 4);
  // Digest: module check and an independent recompute.
  assert.equal((await verifyExportJson(json)).ok, true);
  const { export_sha256, ...rest } = json;
  assert.equal(export_sha256, 'sha256:' + hex(canonicalJson(rest)));
  const tampered = structuredClone(json);
  tampered.criteria.find((k) => k.id === 'C4').ai.status = 'at-risk';
  assert.equal((await verifyExportJson(tampered)).ok, false, 'relabelling needs-human-review as at-risk is detected');
});

test('11213 export: the text export labels each of the three statuses distinctly, "Model said: at-risk" only on the gated criterion, and its footer digest verifies', async () => {
  const { text, run } = await mixedReview();
  const block = (id) => { const s = text.indexOf(`\n${id}  `); const e = text.indexOf('\nC', s + 1); return text.slice(s, e === -1 ? undefined : e); };
  const f = (id) => run.criteria.find((x) => x.criterion_id === id).finding;
  assert.ok(block('C1').includes('  AI (advisory): no-evidence-of-violation'), block('C1'));
  assert.ok(block('C2').includes(`  AI (advisory): at-risk — ${f('C2')}`));
  assert.ok(block('C4').includes(`  AI (advisory): needs-human-review — ${f('C4')}`), block('C4'));
  assert.ok(block('C4').includes('    Model said: at-risk (model text kept as recorded above)'));
  assert.ok(block('C4').includes('    Cadence test check: needs human review — The model reported a removed test, but the diff shows renames/updated expectations only.'));
  assert.match(block('C4'), /\n {6}also in this diff \(not tied to this finding\): test\/math\.test\.js:14 /);
  assert.doesNotMatch(block('C4'), /\n {6}evidence: /, 'the other evidence is never printed as the finding\'s evidence');
  assert.ok(!block('C4').includes('AI (advisory): at-risk'), 'the gated criterion is never labelled at-risk');
  assert.equal(text.split('Model said:').length - 1, 1, 'only C4 carries "Model said"');
  for (const id of ['C1', 'C2', 'C3']) assert.ok(!block(id).includes('needs human review'), `${id} not tagged`);
  const unres = text.slice(text.indexOf('\nUnresolved findings ('));
  const rows = unres.split('\n').filter((l) => l.startsWith('  - [AI'));
  const c4rows = rows.filter((l) => / C4 /.test(l));
  assert.equal(c4rows.length, 1, unres);
  assert.match(c4rows[0], /\[needs human review — model said at-risk\]/);
  for (const l of rows.filter((x) => !/ C4 /.test(x))) assert.doesNotMatch(l, /needs human review/);
  assert.ok(!rows.some((l) => / C1 /.test(l)), 'no-evidence-of-violation leaves no unresolved finding');
  const v = await verifyExportText(text);
  assert.equal(v.ok, true, JSON.stringify(v));
  const m = text.match(/\nexport_sha256: sha256:([0-9a-f]{64})\n$/);
  assert.equal(m[1], hex(text.slice(0, text.length - m[0].length + 1)), 'independent footer recompute');
  assert.equal((await verifyExportText(text.replace('AI (advisory): needs-human-review', 'AI (advisory): at-risk'))).ok, false);
});

test('11213 hand-off through the producer: the stored needs-human-review finding from the Worker gives a brief with its status line; an at-risk one does not', async () => {
  const { full, diff } = await mixedReview();
  const { review, request, link } = full;
  const version = request.versions.find((v) => v.n === review.version);
  const crit = (id) => version.criteria.find((c) => c.id === id);
  const stored = (id) => review.findings.find((x) => x.kind === 'ai' && x.criterion_id === id);
  const brief = (id) => buildHandoff({ review, request, link, finding: stored(id), criterion: crit(id), version, diffText: diff });
  const b4 = brief('C4');
  assert.equal(b4.stale, false);
  assert.ok(b4.text.split('\n').includes('Status: needs human review (model said at-risk; the diff shows renames/updated expectations only)'), b4.text);
  assert.match(b4.text, /verify whether test coverage was actually lost/);
  for (const id of ['C2', 'C3']) assert.doesNotMatch(brief(id).text, /^Status: /m, `${id} at-risk: no status line`);
});
