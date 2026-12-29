// KAN-141: a complete, self-verifying review export (text with a SHA-256 footer line, and JSON
// "cadence-review-export/1" with export_sha256 over its canonical form). Tampering is detectable.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { harness, approvedLinked, REQ, HEAD, BASE, GH_DIFF } from './helpers.js';
import { canonicalJson } from '../worker/domain.js';
import { verifyExportText, verifyExportJson, EXPORT_SCHEMA } from '../worker/rereview.js';

const hex = s => createHash('sha256').update(s, 'utf8').digest('hex');
const FOOTER = /\nexport_sha256: sha256:([0-9a-f]{64})\n$/;

// Independent re-implementation of the footer check (does not trust the module under test).
function recomputeText(text) {
  const m = text.match(FOOTER);
  assert.ok(m, 'footer line present at the very end');
  const body = text.slice(0, text.length - m[0].length + 1); // up to and including the newline before the footer
  return { claimed: m[1], actual: hex(body) };
}
function recomputeJson(obj) {
  const { export_sha256, ...rest } = obj;
  return { claimed: export_sha256, actual: 'sha256:' + hex(canonicalJson(rest)) };
}

async function seededWithDecisions() {
  const h = harness();
  const s = (await h.call('POST', '/api/fixtures/seed')).json;
  await h.call('PUT', `/api/reviews/${s.review_id}/items/C1`, { state: 'supported', note: 'Shipping branch checked in src/invoice.js.' });
  await h.call('PUT', `/api/reviews/${s.review_id}/items/C2`, { state: 'gap', note: 'Math.floor breaks half-up rounding.' });
  return { h, ...s };
}

test('text export: every required section, and the footer digest matches the body', async () => {
  const { h, review_id: rid } = await seededWithDecisions();
  const q = h.state.requests[0];
  const v = q.versions[0];
  const link = q.links[0];
  const e = await h.call('GET', `/api/reviews/${rid}/export`);
  assert.equal(e.status, 200);
  assert.match(e.contentType, /^text\/plain/);
  const t = e.text;
  assert.match(t, new RegExp(`^Quarterback Cadence — review export \\(${EXPORT_SCHEMA}\\)`));
  assert.ok(t.includes('Request: Add shipping without changing tax rounding'));
  assert.ok(t.includes('Mode: Pre-coding — written before the change'));
  assert.ok(t.includes(`Approved version: v1  ${v.digest}  approved by guest at ${v.approved_at}`));
  assert.ok(t.includes(`Pull request: ${link.pr.url}`));
  assert.ok(t.includes(`Head: ${link.pr.head_sha}`));
  assert.ok(t.includes(`Base: ${link.pr.base_sha}`));
  const diff = (await h.call('GET', `/api/reviews/${rid}/diff`)).text;
  assert.ok(t.includes(`Diff sha256: sha256:${hex(diff)}`));
  // per criterion: automated (binding), AI (advisory), rule, human + note + who/when
  const c2 = t.slice(t.indexOf('\nC2 '), t.indexOf('\nC3 '));
  assert.match(c2, /Automated: no QB evidence attached \(binding: none\)/);
  assert.match(c2, /AI \(advisory\): disabled/);
  assert.match(c2, /Fixture — shows the AI finding format; no model was called/);
  assert.match(c2, /Human: gap — Math\.floor breaks half-up rounding\. \(guest, 2026-12-23T/);
  const c3 = t.slice(t.indexOf('\nC3 '));
  assert.match(c3, /Rule hint \(advisory; no credit, coverage or verdict change\): \[Rule \(heuristic\) — matched by keywords\] test\/invoice\.test\.js:5/);
  assert.match(c3, /Human: open/);
  // KAN-143 slice A: the fixture PR's test.skip is also a deterministic test-check finding (3 = fixture + rule + check).
  assert.match(t, /\nUnresolved findings \(3\)\n/);
  assert.match(c3, /Test check \(deterministic; reads the diff, does not run tests\): \[Test check \(deterministic\)\] test\/invoice\.test\.js:5 A skip marker was added to test 'adds shipping after tax'/);
  assert.match(t, /\nStale: no\n/);
  assert.match(t, /\nReview history\n/);
  assert.ok(t.includes(`${link.pr.head_sha.slice(0, 7)}`));
  assert.match(t, /FIXTURE DATA/);
  const { claimed, actual } = recomputeText(t);
  assert.equal(claimed, actual);
  assert.deepEqual(await verifyExportText(t), { ok: true, sha256: 'sha256:' + actual });
});

test('text export: tampering with any byte is detected by recomputing the digest', async () => {
  const { h, review_id: rid } = await seededWithDecisions();
  const t = (await h.call('GET', `/api/reviews/${rid}/export`)).text;
  const tampered = t.replace('Human: gap', 'Human: supported');
  assert.notEqual(tampered, t);
  const { claimed, actual } = recomputeText(tampered);
  assert.notEqual(claimed, actual);
  assert.equal((await verifyExportText(tampered)).ok, false);
  assert.equal((await verifyExportText(t.replace(/sha256:[0-9a-f]{64}\n$/, 'sha256:' + '0'.repeat(64) + '\n'))).ok, false);
  assert.equal((await verifyExportText('no footer')).ok, false);
});

test('JSON export: schema cadence-review-export/1, complete fields, export_sha256 over the canonical JSON; tampering detected', async () => {
  const { h, review_id: rid } = await seededWithDecisions();
  const r = await h.call('GET', `/api/reviews/${rid}/export.json`);
  assert.equal(r.status, 200);
  const x = r.json;
  assert.equal(x.schema, 'cadence-review-export/1');
  assert.equal(x.request.title, 'Add shipping without changing tax rounding');
  assert.equal(x.request.mode, 'pre-coding');
  assert.equal(x.request.mode_label, 'Pre-coding — written before the change');
  assert.equal(x.version.n, 1);
  assert.match(x.version.digest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(x.version.approved_by, 'guest');
  assert.ok(x.version.approved_at);
  assert.equal(x.pull_request.url, 'fixture:invoice-js#1');
  assert.match(x.pull_request.head_sha, /^[0-9a-f]{40}$/);
  assert.match(x.pull_request.base_sha, /^[0-9a-f]{40}$/);
  assert.match(x.diff.sha256, /^sha256:[0-9a-f]{64}$/);
  assert.equal(x.review.id, rid);
  assert.equal(x.review.stale, false);
  assert.equal(x.fixture, true);
  assert.equal(x.criteria.length, 3);
  const c2 = x.criteria.find(c => c.id === 'C2');
  assert.equal(c2.automated.binding, 'none');
  assert.equal(c2.ai.advisory, true);
  assert.equal(c2.ai.status, 'disabled');
  assert.equal(c2.ai.findings[0].kind, 'fixture');
  assert.equal(c2.human.state, 'gap');
  assert.equal(c2.human.by, 'guest');
  assert.ok(c2.human.at);
  assert.equal(x.criteria.find(c => c.id === 'C3').rule[0].file, 'test/invoice.test.js');
  assert.equal(x.unresolved.length, 3); // + the deterministic test check (KAN-143 slice A)
  assert.equal(x.unresolved.filter(f => f.kind === 'check').length, 1);
  assert.equal(x.history.length, 1);
  const { claimed, actual } = recomputeJson(x);
  assert.equal(claimed, actual);
  assert.equal((await verifyExportJson(x)).ok, true);
  const t = structuredClone(x);
  t.criteria.find(c => c.id === 'C2').human.state = 'supported';
  const rt = recomputeJson(t);
  assert.notEqual(rt.claimed, rt.actual);
  assert.equal((await verifyExportJson(t)).ok, false);
  assert.equal((await h.call('GET', '/api/reviews/rev_nope00000000/export.json')).status, 404);
});

test('export carries the identifier check of imported QB evidence: matching vs not with a plain reason', async () => {
  const h = harness();
  const { id, linkId } = await approvedLinked(h);
  const rid = (await h.call('POST', '/api/reviews', { request_id: id, link_id: linkId })).json.review.id;
  const ev = (binding) => ({ schema: 'qb-review-evidence/1', binding: { status: 'bound', base_sha: BASE, head_sha: HEAD, run_id: 'run-1', ...binding },
    criteria: [{ id: 'C1', title: REQ.criteria[0], automated: { status: 'passed', source: 'executed-check', evidence: 'CHK-1 passed' } }] });
  await h.call('POST', `/api/reviews/${rid}/evidence`, ev({}));
  let x = (await h.call('GET', `/api/reviews/${rid}/export.json`)).json;
  assert.equal(x.criteria[0].automated.status, 'unknown');
  assert.equal(x.criteria[0].automated.reported.status, 'passed');
  assert.equal(x.criteria[0].automated.binding, 'identifiers-match');
  assert.equal(x.qb_evidence.identifiers_match, true);
  let t = (await h.call('GET', `/api/reviews/${rid}/export`)).text;
  assert.match(t, /Automated: unknown — Imported — unverified; reported by the file: passed \(executed-check\) — CHK-1 passed \(identifiers match head aaaaaaa; mapping: mapped\)/);
  await h.call('POST', `/api/reviews/${rid}/evidence`, ev({ base_sha: 'f'.repeat(40) }));
  x = (await h.call('GET', `/api/reviews/${rid}/export.json`)).json;
  assert.equal(x.criteria[0].automated.binding, 'not-bound');
  assert.equal(x.qb_evidence.identifiers_match, false);
  assert.match(x.qb_evidence.problems[0], /base commit/);
  t = (await h.call('GET', `/api/reviews/${rid}/export`)).text;
  assert.match(t, /NOT bound — QB base commit fffffff does not match the PR base bbbbbbb/);
  assert.ok(t.includes(`Diff sha256: sha256:${hex(GH_DIFF)}`));
  assert.equal(x.request.mode_label, 'Pre-coding — written before the change');
  assert.equal(REQ.title, x.request.title);
});

test('export after re-review: old review shows STALE superseded; new one lists resolved findings and previous decisions', async () => {
  const { h, review_id: rid, request_id } = await seededWithDecisions();
  const linkId = h.state.requests[0].links[0].id;
  await h.call('POST', '/api/fixtures/push', { pr_url: 'fixture:invoice-js#1' });
  const nv = (await h.call('POST', `/api/requests/${request_id}/links/${linkId}/rereview`)).json.review;
  const oldT = (await h.call('GET', `/api/reviews/${rid}/export`)).text;
  assert.match(oldT, /\nStale: yes — superseded by head 3f9a1c2\n/);
  assert.match(oldT, /Superseded by: rev_/);
  assert.equal(recomputeText(oldT).claimed, recomputeText(oldT).actual);
  const t = (await h.call('GET', `/api/reviews/${nv.id}/export`)).text;
  assert.match(t, /\nUnresolved findings \(0\)\n  none\n/);
  assert.match(t, /\nResolved since the previous review \(3\)\n/); // fixture + rule + test check
  assert.match(t, /Previous decision \(on [0-9a-f]{7}\): gap — Math\.floor breaks half-up rounding\./);
  assert.match(t, /Review history\n(.*\n)*.*superseded.*\n(.*\n)*.*3f9a1c2/);
  const x = (await h.call('GET', `/api/reviews/${nv.id}/export.json`)).json;
  assert.equal(x.review.previous_review_id, rid);
  assert.equal(x.resolved.length, 3);
  assert.equal(x.history.length, 2);
  assert.equal(x.criteria.find(c => c.id === 'C2').previous_decision.state, 'gap');
  assert.equal((await verifyExportJson(x)).ok, true);
});

test('QB binding problems in plain language for the UI (public/js/text.js qbBindingSummary)', async () => {
  const { qbBindingSummary } = await import('../public/js/text.js');
  assert.equal(qbBindingSummary(null), null);
  const ok = qbBindingSummary({ matches_link: true, mismatch: [], binding: { status: 'bound', head_sha: HEAD, problems: [] } });
  assert.equal(ok.bound, true, 'identifiers match');
  assert.equal(ok.trust_label, 'Imported — unverified');
  assert.equal(ok.title, 'Identifiers match this PR head. Imported — unverified: Cadence has not run these checks, so they cannot pass or fail any criterion.');
  assert.deepEqual(ok.reasons, []);
  const bad = qbBindingSummary({ matches_link: false, mismatch: ['QB run evidence is unbound, not bound.', 'QB base commit fffffff does not match the PR base bbbbbbb.'], binding: { status: 'unbound', problems: ['Artifact report is missing.'] } });
  assert.equal(bad.bound, false);
  assert.equal(bad.title, "Not bound: this QB run was not checked against this PR's code, so it cannot pass or fail any criterion.");
  assert.deepEqual(bad.reasons, [
    'QB could not tie the run to a commit (binding status "unbound").',
    'The run started from a different base commit (fffffff) than this PR (bbbbbbb).',
    'QB reported: Artifact report is missing.',
  ]);
  const head = qbBindingSummary({ matches_link: false, mismatch: ['QB head commit 1234567 does not match the PR head aaaaaaa.'], binding: { status: 'bound', problems: [] } });
  assert.deepEqual(head.reasons, ['The run tested a different commit (1234567) than this PR head (aaaaaaa).']);
  const patch = qbBindingSummary({ matches_link: false, mismatch: ['QB patch digest does not match the reviewed PR diff, so the run is not bound to this head.'], binding: { status: 'bound', problems: [] } });
  assert.deepEqual(patch.reasons, ["The patch QB tested is not byte-for-byte this PR's diff."]);
  const neither = qbBindingSummary({ matches_link: false, mismatch: ['QB evidence names neither a head commit nor a patch digest, so it is not tied to this head.'], binding: { status: 'bound', problems: [] } });
  assert.deepEqual(neither.reasons, ['The file names neither the commit nor the patch it tested.']);
  assert.equal(neither.trust_label, 'Imported — unverified');
  const old = qbBindingSummary({ matches_link: true, mismatch: [], binding: { status: 'bound', head_sha: HEAD, problems: [] } }, { superseded: true, headSha: HEAD });
  assert.equal(old.title, 'Applies to old head aaaaaaa');
  assert.equal(old.old_head, true);
  // KAN-153 11415 ruling 2: binding is three-state; only a proven match is "match", unknown stays unknown, and the
  // card's binding sentence never repeats the old head (that is metadata by the head).
  assert.equal(ok.binding, 'match');
  assert.equal(bad.binding, 'mismatch');
  assert.equal(old.binding, 'match');
  assert.doesNotMatch(old.binding_title, /old head/);
  assert.match(old.binding_title, /Cadence has not run these checks/);
  assert.equal(ok.binding_title, ok.title);
  const unk = qbBindingSummary({ mismatch: [], binding: { status: 'bound', problems: [] } });
  assert.equal(unk.binding, 'unknown');
  assert.equal(unk.bound, false, 'unknown is never a match');
  assert.match(unk.binding_title, /^Binding unknown:/);
});

// KAN-141 closure audit: "Export identifies exact head, criteria version and gaps without local paths or secrets."
// User-entered text (request title, description, criteria, exclusions, reviewer notes) is exported redacted with the
// shared spec (public/js/redact.js): dummy secrets and local paths never appear in either export, while the head,
// version digest, gap decision and ordinary repo-relative paths and URLs survive, and both digests still verify.
test('export redaction: dummy secrets and local paths in user-entered text never reach the text or JSON export; head, digest and gaps stay', async () => {
  const TOK = 'ghp_' + 'D'.repeat(36);
  const ANT = 'sk-ant-' + 'd'.repeat(30);
  const LOCAL = '/Users/demo-user/work/secret-project/notes.txt';
  const h = harness();
  const { id, linkId } = await approvedLinked(h, {
    ...REQ,
    title: `Keep rounding (see ${LOCAL})`,
    description: `Rotate the token ${TOK}; notes in ${LOCAL}. Keep lib/a.js and https://github.com/octo/demo/pull/7 as is.`,
    criteria: [`No key like ${ANT} in code.`, 'Tax rounding unchanged.'],
    exclusions: [`Nothing under ~/private/demo.txt`],
  });
  const rv = (await h.call('POST', '/api/reviews', { request_id: id, link_id: linkId })).json.review;
  assert.equal((await h.call('PUT', `/api/reviews/${rv.id}/items/C1`, { state: 'gap', note: `Checked ${LOCAL}; API_KEY=DEMO_VALUE_ONLY still there, token ${TOK}.` })).status, 200);
  const text = (await h.call('GET', `/api/reviews/${rv.id}/export`)).text;
  const obj = (await h.call('GET', `/api/reviews/${rv.id}/export.json`)).json;
  const json = JSON.stringify(obj);
  for (const leak of [TOK, ANT, LOCAL, '/Users/demo-user', '~/private/demo.txt', 'DEMO_VALUE_ONLY']) {
    assert.ok(!text.includes(leak), `text export leaks ${leak}`);
    assert.ok(!json.includes(leak), `JSON export leaks ${leak}`);
  }
  // What the export must still identify: exact head, criteria version (digest) and the gap.
  assert.match(text, new RegExp(`Head: ${HEAD}`));
  assert.equal(obj.pull_request.head_sha, HEAD);
  assert.equal(obj.version.n, 1);
  assert.match(obj.version.digest, /^sha256:[0-9a-f]{64}$/);
  assert.ok(text.includes(obj.version.digest));
  assert.equal(obj.criteria.find(c => c.id === 'C1').human.state, 'gap');
  assert.match(text, /Human: gap — /);
  // Benign controls survive: repo-relative paths, the PR URL and ordinary words.
  assert.ok(obj.version.description.includes('lib/a.js') && obj.version.description.includes('https://github.com/octo/demo/pull/7'));
  assert.ok(obj.criteria.find(c => c.id === 'C2').text === 'Tax rounding unchanged.');
  assert.equal(obj.pull_request.url, 'https://github.com/octo/demo/pull/7');
  // Redaction happens before the digests: both still verify.
  assert.equal((await verifyExportText(text)).ok, true);
  assert.equal((await verifyExportJson(obj)).ok, true);
  // The stored records are unchanged (only the export is redacted).
  assert.ok(h.state.requests[0].versions[0].description.includes(TOK));
});

// KAN-141 closure audit: "Store provenance with reviewer notes and export a redacted report." The evidence summary
// already stores where the file came from (QB revision, agent, run start/finish); the upload also records who
// attached it, and both exports carry that provenance next to the reviewer's notes.
// Senior 11349: keep file-reported run details separate from the server-recorded receipt and uploader. A run ID from the
// uploaded file cannot authenticate itself, so it sits under reported_by_file (unverified), never beside what Cadence recorded.
test('QB evidence provenance: file-reported run details and the Cadence-recorded receipt and uploader are exported separately, with the reviewer notes', async () => {
  const h = harness();
  const { id, linkId } = await approvedLinked(h);
  const rid = (await h.call('POST', '/api/reviews', { request_id: id, link_id: linkId })).json.review.id;
  await h.call('PUT', `/api/reviews/${rid}/items/C1`, { state: 'gap', note: 'Shipping threshold not covered by the run.' });
  const up = await h.call('POST', `/api/reviews/${rid}/evidence`, {
    schema: 'qb-review-evidence/1', qb_revision: 'abc1234', agent: 'demo-agent 1.0', started_at: '2026-12-01T00:00:00Z', finished_at: '2026-12-01T00:10:00Z',
    // A file cannot claim who attached it or when Cadence received it.
    uploaded_by: 'file-claimed-uploader', received_at: '1999-01-01T00:00:00Z',
    binding: { status: 'bound', base_sha: BASE, head_sha: HEAD, run_id: 'run-prov-1' },
    criteria: [{ id: 'C1', title: REQ.criteria[0], automated: { status: 'passed', source: 'executed-check', evidence: 'CHK-1 passed' } }],
  });
  assert.equal(up.status, 200);
  const stored = h.state.reviews.find(r => r.id === rid).qb_evidence;
  assert.equal(stored.uploaded_by, 'guest', 'the uploader is recorded by Cadence, not taken from the file');
  assert.notEqual(stored.received_at, '1999-01-01T00:00:00Z', 'the receipt time is recorded by Cadence, not taken from the file');
  const x = (await h.call('GET', `/api/reviews/${rid}/export.json`)).json;
  assert.deepEqual(x.qb_evidence.provenance, {
    // Senior 11416: the #111 flat keys stay as deprecated aliases of the two blocks (cadence-review-export/1 is additive).
    run_id: 'run-prov-1', qb_revision: 'abc1234', agent: 'demo-agent 1.0', started_at: '2026-12-01T00:00:00Z', finished_at: '2026-12-01T00:10:00Z',
    received_at: stored.received_at, uploaded_by: 'guest',
    reported_by_file: {
      label: 'reported by the uploaded file (unverified)',
      run_id: 'run-prov-1', qb_revision: 'abc1234', agent: 'demo-agent 1.0', started_at: '2026-12-01T00:00:00Z', finished_at: '2026-12-01T00:10:00Z',
    },
    recorded_by_cadence: { label: 'recorded by Cadence', received_at: stored.received_at, uploaded_by: 'guest' },
  });
  assert.equal(x.qb_evidence.verified, 'unknown', 'a file-reported run ID does not verify the evidence');
  assert.equal(x.criteria.find(c => c.id === 'C1').human.note, 'Shipping threshold not covered by the run.');
  const t = (await h.call('GET', `/api/reviews/${rid}/export`)).text;
  assert.ok(t.includes('  Reported by the uploaded file (unverified): run run-prov-1, QB revision abc1234, agent demo-agent 1.0, run 2026-12-01T00:00:00Z → 2026-12-01T00:10:00Z\n'), t);
  assert.ok(t.includes(`  Recorded by Cadence: received at ${stored.received_at}, attached by guest\n`), t);
  assert.ok(t.includes(`  Provenance: run run-prov-1, QB revision abc1234, agent demo-agent 1.0, run 2026-12-01T00:00:00Z → 2026-12-01T00:10:00Z; attached by guest at ${stored.received_at}\n`), 'senior 11416: the legacy line is kept for #111 readers');
  assert.ok(!t.includes('file-claimed-uploader') && !t.includes('1999-01-01'), 'file-claimed receipt fields never reach the export');
  assert.equal((await verifyExportText(t)).ok, true);
  assert.equal((await verifyExportJson(x)).ok, true);
});

// Senior 11349 with older stored evidence (before uploaded_by existed): the Cadence block says unknown, the file block is unchanged.
test('QB evidence provenance: evidence stored before uploader recording exports uploaded_by null and "attached by unknown"', async () => {
  const h = harness();
  const { id, linkId } = await approvedLinked(h);
  const rid = (await h.call('POST', '/api/reviews', { request_id: id, link_id: linkId })).json.review.id;
  await h.call('POST', `/api/reviews/${rid}/evidence`, {
    schema: 'qb-review-evidence/1', qb_revision: 'abc1234',
    binding: { status: 'bound', base_sha: BASE, head_sha: HEAD, run_id: 'run-prov-2' },
    criteria: [{ id: 'C1', title: REQ.criteria[0], automated: { status: 'passed', source: 'executed-check', evidence: 'CHK-1 passed' } }],
  });
  delete h.state.reviews.find(r => r.id === rid).qb_evidence.uploaded_by;
  const x = (await h.call('GET', `/api/reviews/${rid}/export.json`)).json;
  assert.equal(x.qb_evidence.provenance.recorded_by_cadence.uploaded_by, null);
  assert.equal(x.qb_evidence.provenance.reported_by_file.run_id, 'run-prov-2');
  const t = (await h.call('GET', `/api/reviews/${rid}/export`)).text;
  assert.ok(/  Recorded by Cadence: received at \S+, attached by unknown\n/.test(t), t);
});
