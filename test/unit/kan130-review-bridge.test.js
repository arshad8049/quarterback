'use strict';
// KAN-130: read-only bridge from archived QB run evidence to Review Desk data.
// Fixtures are archived runs only. Nothing here executes QB, Docker, a model or the network.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

const ROOT = path.join(__dirname, '..', '..');
const HERO = path.join(ROOT, 'landing_page', 'evidence', '2026-10-15-hero-run', 'run');
const ERROR_RUN = path.join(ROOT, 'test', 'fixtures', 'review-bridge', 'fe3239df-ea50-4857-8a7c-1b5fd0cc634a');
const HERO_PATCH = '021328960d9d5b7c6fca0377ebbdeba04fbf1e14ee1bb98011ee05a78acf87ea';
const { buildEvidence } = require('../../review/bridge.cjs');

function copyRun(src, name = path.basename(src)) {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'qb-bridge-')), name);
  fs.cpSync(src, dir, { recursive: true });
  return dir;
}
const editJson = (file, fn) => { const j = JSON.parse(fs.readFileSync(file, 'utf8')); fn(j); fs.writeFileSync(file, JSON.stringify(j, null, 2)); };
const reportPath = dir => { const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')); return path.join(dir, m.artifacts[m.attempts.at(-1).artifacts.report].path); };
// Rewrites an artifact's bytes and keeps manifest, events and file name consistent, as a coherent (but different) run would.
function rewriteArtifact(dir, name, fn) {
  const mf = path.join(dir, 'manifest.json');
  const m = JSON.parse(fs.readFileSync(mf, 'utf8'));
  const a = m.artifacts[name];
  const oldSha = a.sha256;
  const bytes = Buffer.from(fn(fs.readFileSync(path.join(dir, a.path), 'utf8')));
  const sha = crypto.createHash('sha256').update(bytes).digest('hex');
  fs.rmSync(path.join(dir, a.path));
  a.path = a.path.replace(oldSha, sha); a.sha256 = sha; a.bytes = bytes.length;
  fs.writeFileSync(path.join(dir, a.path), bytes);
  fs.writeFileSync(mf, JSON.stringify(m, null, 2));
  const ev = path.join(dir, 'events.jsonl');
  fs.writeFileSync(ev, fs.readFileSync(ev, 'utf8').split(oldSha).join(sha));
  return sha;
}

test('hero run: bound to run ID, base commit and patch digest', () => {
  const e = buildEvidence(HERO);
  assert.equal(e.schema, 'qb-review-evidence/1');
  assert.equal(e.binding.status, 'bound');
  assert.deepEqual(e.binding.problems, []);
  assert.equal(e.binding.run_id, 'e01b3273-1737-4ca6-8f0a-5a172f4e74e6');
  assert.equal(e.binding.base_sha, '14fcfe4efa8f965ae2fb08b44fe0ef2a3869cf50');
  assert.equal(e.binding.patch_sha256, HERO_PATCH);
  assert.equal(crypto.createHash('sha256').update(e.patch).digest('hex'), HERO_PATCH);
  assert.equal(e.outcome, 'VERIFIED');
  assert.deepEqual(e.negatives, []);
});

test('hero run: executed checks are automated; the advisory constraint is not verified', () => {
  const e = buildEvidence(HERO);
  const [a1, a2, zero] = e.criteria;
  assert.equal(a1.id, 'AC-1');
  assert.deepEqual([a1.automated.status, a1.automated.source], ['passed', 'executed-check']);
  assert.match(a1.automated.evidence, /CHK-1/);
  assert.equal(a2.automated.status, 'passed');
  assert.match(zero.title, /0ms/);
  assert.deepEqual([zero.automated.status, zero.automated.source], ['not-verified', 'none']);
  for (const c of e.criteria) assert.equal('human' in c, false, 'the bridge never carries a human decision');
});

test('no local paths, process IDs or config leave the run folder', () => {
  for (const dir of [HERO, ERROR_RUN]) {
    const out = JSON.stringify(buildEvidence(dir));
    assert.doesNotMatch(out, /\/home\/|\/Users\/|~\/|\/workspaces\/|[A-Za-z]:\\\\/);
    assert.doesNotMatch(out, /"(pid|config|repo_path|contractFile|path)"/);
  }
});

test('archived ERROR run: negative result surfaced, nothing reads as verified', () => {
  const e = buildEvidence(ERROR_RUN);
  assert.equal(e.binding.status, 'bound');
  assert.equal(e.binding.patch_sha256, null);
  assert.equal(e.patch, null);
  assert.equal(e.outcome, 'ERROR');
  assert.ok(e.negatives.some(n => /ERROR/.test(n)));
  assert.ok(e.negatives.some(n => /no patch/i.test(n)));
  assert.ok(e.negatives.some(n => /tests? (were )?not run|not_run/i.test(n)));
  assert.equal(e.criteria.length, 4);
  for (const c of e.criteria) assert.equal(c.automated.status, 'not-verified');
  assert.match(e.request, /<path>|clamp/);
});

test('tampered patch bytes: unbound, every automated result unknown', () => {
  const dir = copyRun(HERO);
  const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  fs.appendFileSync(path.join(dir, m.artifacts['a1-patch'].path), '+// extra\n');
  const e = buildEvidence(dir);
  assert.equal(e.binding.status, 'unbound');
  assert.ok(e.binding.problems.some(p => /a1-patch/.test(p)));
  for (const c of e.criteria) assert.equal(c.automated.status, 'unknown');
  assert.equal(e.patch, null);
});

test('patch digest that disagrees with the attempt: unbound', () => {
  const dir = copyRun(HERO);
  rewriteArtifact(dir, 'a1-patch', s => s.replace('30s', '31s'));
  const e = buildEvidence(dir);
  assert.equal(e.binding.status, 'unbound');
  assert.ok(e.binding.problems.some(p => /patch/i.test(p)));
  for (const c of e.criteria) assert.equal(c.automated.status, 'unknown');
});

test('base commit mismatch between run and attempt: unbound', () => {
  const dir = copyRun(HERO);
  editJson(path.join(dir, 'manifest.json'), m => { m.attempts[0].base_sha = '0'.repeat(40); });
  const e = buildEvidence(dir);
  assert.equal(e.binding.status, 'unbound');
  assert.ok(e.binding.problems.some(p => /base/i.test(p)));
});

test('run ID mismatch with the folder name: unbound', () => {
  const dir = copyRun(ERROR_RUN, '11111111-2222-4333-8444-555555555555');
  const e = buildEvidence(dir);
  assert.equal(e.binding.status, 'unbound');
  assert.ok(e.binding.problems.some(p => /run ID/i.test(p)));
});

test('event log that disagrees with the manifest outcome: unbound', () => {
  const dir = copyRun(HERO);
  const ev = path.join(dir, 'events.jsonl');
  fs.writeFileSync(ev, fs.readFileSync(ev, 'utf8').replace('"type":"run.finished","data":{"outcome":"VERIFIED"', '"type":"run.finished","data":{"outcome":"FAILED"'));
  const e = buildEvidence(dir);
  assert.equal(e.binding.status, 'unbound');
  assert.ok(e.binding.problems.some(p => /outcome/i.test(p)));
});

test('missing report: unbound, criteria unknown, reason given', () => {
  const dir = copyRun(HERO);
  fs.rmSync(reportPath(dir));
  const e = buildEvidence(dir);
  assert.equal(e.binding.status, 'unbound');
  assert.ok(e.binding.problems.some(p => /a1-report/.test(p)));
  assert.ok(e.criteria.length === 0 || e.criteria.every(c => c.automated.status === 'unknown'));
});

test('failed check, model-only judgment and security hold keep their meaning', () => {
  const dir = copyRun(HERO);
  rewriteArtifact(dir, 'a1-report', s => {
    const r = JSON.parse(s);
    r.criteria_results[0] = { ...r.criteria_results[0], met: false, check_status: 'failed', checks: [{ id: 'CHK-1', status: 'fail', detail: 'returned "0m 30s"' }] };
    r.criteria_results[1] = { id: 'AC-2', criterion: r.criteria_results[1].criterion, met: true, method: 'llm-vote-3', evidence: 'model votes 3/3' };
    r.criteria_results.push({ id: 'AC-3', criterion: 'No secrets added', met: false, method: 'security-hold', evidence: 'held' });
    return JSON.stringify(r);
  });
  const e = buildEvidence(dir);
  assert.equal(e.binding.status, 'bound');
  const by = Object.fromEntries(e.criteria.map(c => [c.id, c.automated]));
  assert.deepEqual([by['AC-1'].status, by['AC-1'].source], ['failed', 'executed-check']);
  assert.deepEqual([by['AC-2'].status, by['AC-2'].source], ['not-verified', 'model-judgment']);
  assert.equal(by['AC-3'].status, 'failed');
  assert.ok(e.negatives.some(n => /AC-1/.test(n)));
});

test('secrets are redacted from text; a patch containing one is withheld', () => {
  const dir = copyRun(HERO);
  const key = 'sk-ant-api03-' + 'A'.repeat(40);
  editJson(path.join(dir, 'manifest.json'), m => { m.request = 'use ' + key + ' from /Users/someone/secret.txt'; });
  rewriteArtifact(dir, 'a1-patch', s => s.replace("'use strict';", "'use strict';\n+const t = 'ghp_" + 'B'.repeat(36) + "';").replace('@@ -1,9 +1,10 @@', '@@ -1,9 +1,11 @@'));
  editJson(path.join(dir, 'manifest.json'), m => { m.attempts[0].patch_sha256 = m.artifacts['a1-patch'].sha256; m.artifacts['a1-patch-raw'] = m.artifacts['a1-patch']; });
  const ev = path.join(dir, 'events.jsonl');
  const sha = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')).attempts[0].patch_sha256;
  fs.writeFileSync(ev, fs.readFileSync(ev, 'utf8').split(HERO_PATCH).join(sha));
  const e = buildEvidence(dir);
  const out = JSON.stringify(e);
  assert.doesNotMatch(out, /sk-ant-|ghp_|\/Users\//);
  assert.equal(e.patch, null);
  assert.match(e.patch_withheld, /secret/i);
  assert.equal(e.binding.patch_sha256, sha, 'the digest still names the withheld patch');
});

test('not a run folder: clear error', () => {
  assert.throws(() => buildEvidence(fs.mkdtempSync(path.join(os.tmpdir(), 'qb-empty-'))), /manifest\.json/);
});

// Review Desk integration: loading bridge output keeps automated, human and missing evidence apart.
function desk() {
  const html = fs.readFileSync(path.join(ROOT, 'review', 'index.html'), 'utf8');
  const script = html.split('<script>')[1].split('</script>')[0];
  const elements = new Map();
  const document = { getElementById(id) {
    if (!elements.has(id)) elements.set(id, { style: {}, querySelectorAll() { return []; }, setCustomValidity() {}, setAttribute() {}, value: '', close() { this.open = false; }, showModal() { this.open = true; } });
    return elements.get(id);
  } };
  return vm.runInNewContext(script + '\n;({$,create,summary,loadRun,getReview:()=>review})',
    { window: { scrollTo() {} }, document, TextEncoder, AbortSignal, fetch: null, confirm: () => true });
}

test('desk: bound run shows automated results, human decisions still open', () => {
  const d = desk();
  d.loadRun(JSON.parse(JSON.stringify(buildEvidence(HERO))));
  const html = d.$('view').innerHTML;
  assert.match(html, /Automated · passed/);
  assert.match(html, /Not verified/);
  assert.match(html, /e01b3273/);
  assert.equal(d.summary().open, 3, 'automated passes do not mark anything Supported');
  assert.ok(d.getReview().items.every(i => i.state === 'Open'));
});

test('desk: unbound run shows Unknown, never passed', () => {
  const dir = copyRun(HERO);
  const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  fs.appendFileSync(path.join(dir, m.artifacts['a1-patch'].path), '+x\n');
  const d = desk();
  d.loadRun(JSON.parse(JSON.stringify(buildEvidence(dir))));
  const html = d.$('view').innerHTML;
  assert.doesNotMatch(html, /Automated · passed/);
  assert.match(html, /Unknown/);
  assert.match(html, /not bound/i);
});

test('desk: ERROR run with no patch still loads and shows the negative result', () => {
  const d = desk();
  d.loadRun(JSON.parse(JSON.stringify(buildEvidence(ERROR_RUN))));
  const html = d.$('view').innerHTML;
  assert.match(html, /ERROR/);
  assert.match(html, /no patch/i);
  assert.doesNotMatch(html, /Automated · passed/);
});

test('desk: rejects files that are not bridge output', () => {
  const d = desk();
  assert.throws(() => d.loadRun({ schema: 'other' }), /qb-review-evidence/);
});

test('desk: unbound run labels its outcome untrusted and explains the empty patch', () => {
  const dir = copyRun(HERO);
  const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  fs.appendFileSync(path.join(dir, m.artifacts['a1-patch'].path), '+x\n');
  const d = desk();
  d.loadRun(JSON.parse(JSON.stringify(buildEvidence(dir))));
  const html = d.$('view').innerHTML;
  assert.match(html, /Recorded outcome, not trusted/);
  assert.match(html, /Patch withheld/);
  assert.match(html, /This page executes nothing/);
});

test('desk: a run with no executed checks says none ran, not "0 fail"', () => {
  const d = desk();
  d.loadRun(JSON.parse(JSON.stringify(buildEvidence(ERROR_RUN))));
  assert.match(d.$('view').innerHTML, /None ran/);
  assert.doesNotMatch(d.$('view').innerHTML, /0 pass · 0 fail/);
});

// KAN-133: the QB run input follows the desk's rules: a file is checked before the discard-notes prompt, a refused
// file replaces nothing, and an accepted run starts with empty notes and open decisions.
test('desk (KAN-133): a QB run file is validated before the discard-notes prompt; loading one resets notes', async () => {
  const html = fs.readFileSync(path.join(ROOT, 'review', 'index.html'), 'utf8');
  const script = html.split('<script>')[1].split('</script>')[0];
  const elements = new Map(), confirms = [];
  const document = { getElementById(id) {
    if (!elements.has(id)) elements.set(id, { style: {}, querySelectorAll() { return []; }, setCustomValidity() {}, setAttribute() {}, value: '', close() { this.open = false; }, showModal() { this.open = true; } });
    return elements.get(id);
  } };
  const d = vm.runInNewContext(script + '\n;({$,summary,getReview:()=>review})',
    { window: { scrollTo() {} }, document, TextEncoder, AbortSignal, fetch: null, confirm: (m) => { confirms.push(m); return true; } });
  const load = (text) => d.$('runFile').onchange({ target: { files: [{ size: text.length, text: async () => text }], value: '' } });
  d.$('note0').value = 'example note'; d.$('note0').oninput();
  const good = JSON.parse(JSON.stringify(buildEvidence(HERO)));
  for (const bad of ['{"schema":', JSON.stringify({ schema: 'other' }), JSON.stringify({ ...good, patch: 'diff --git a/x b/x\ngarbage\n' })]) {
    await load(bad);
    assert.match(d.$('err').textContent, /No review was replaced\.$/);
    assert.ok(d.getReview().example, 'the example review is still loaded');
    assert.equal(d.getReview().items[0].note, 'example note');
  }
  assert.equal(confirms.length, 0, 'no discard prompt for a file that is refused');
  await load(JSON.stringify(good));
  assert.equal(confirms.length, 1);
  assert.ok(d.getReview().run);
  assert.ok(d.getReview().items.every((c) => c.note === '' && c.state === 'Open'));
  assert.equal(d.$('note0').value, '');
});

// KAN-79 / senior 11175: the event log is required evidence. Missing, empty, truncated, incomplete or inconsistent
// logs must leave the run unbound with every automated result unknown and no patch. Internal consistency only.
function withEvents(fn, src = HERO) {
  const dir = copyRun(src);
  const ev = path.join(dir, 'events.jsonl');
  const lines = fs.readFileSync(ev, 'utf8').split('\n').filter(Boolean);
  const out = fn(lines);
  if (out === null) fs.rmSync(ev); else fs.writeFileSync(ev, out);
  return buildEvidence(dir);
}
const objs = lines => lines.map(l => JSON.parse(l));
const jsonl = list => list.map(e => JSON.stringify(e)).join('\n') + '\n';
function assertUnbound(e, why) {
  assert.equal(e.binding.status, 'unbound');
  assert.ok(e.binding.problems.some(p => why.test(p)), `problems ${JSON.stringify(e.binding.problems)} should match ${why}`);
  assert.ok(e.criteria.length > 0, 'criteria are still listed');
  for (const c of e.criteria) assert.equal(c.automated.status, 'unknown', c.id);
  assert.equal(e.patch, null);
}

test('events (11175): positive control, the hero run stays bound with two passing checks', () => {
  const e = buildEvidence(HERO);
  assert.equal(e.binding.status, 'bound');
  assert.deepEqual(e.criteria.filter(c => c.automated.status === 'passed').map(c => c.id), ['AC-1', 'AC-2']);
  assert.ok(e.patch);
});

test('events (11175): missing events.jsonl is unbound', () => {
  assertUnbound(withEvents(() => null), /events\.jsonl.*missing/i);
});

test('events (11175): empty events.jsonl is unbound', () => {
  assertUnbound(withEvents(() => ''), /event log is empty/i);
  assertUnbound(withEvents(() => '\n\n'), /event log is empty/i);
});

test('events (11175): truncated log (cut mid-file, run.finished lost) is unbound', () => {
  const whole = withEvents(lines => lines.join('\n') + '\n'), src = fs.readFileSync(path.join(HERO, 'events.jsonl'), 'utf8');
  assert.equal(whole.binding.status, 'bound', 'rewriting the same lines changes nothing');
  assertUnbound(withEvents(() => src.slice(0, Math.floor(src.length * 0.6))), /run\.finished|unreadable|line/i);
  assertUnbound(withEvents(lines => lines.slice(0, 12).join('\n') + '\n'), /no run\.finished/i);
  assertUnbound(withEvents(lines => lines.slice(0, -1).join('\n') + '\n' + lines.at(-1).slice(0, 30)), /line 14/i);
});

test('events (11175): log with a gap in its record sequence is unbound', () => {
  assertUnbound(withEvents(lines => lines.filter((_, i) => i !== 6).join('\n') + '\n'), /sequence/i);
});

test('events (11175): final attempt.finished missing is unbound', () => {
  assertUnbound(withEvents(lines => jsonl(objs(lines).filter(e => e.type !== 'attempt.finished').map((e, i) => ({ ...e, seq: i + 1 })))), /attempt\.finished/i);
});

test('events (11175): artifact.stored missing for the report or the patch is unbound', () => {
  for (const name of ['a1-report', 'a1-patch']) {
    const e = withEvents(lines => jsonl(objs(lines).filter(x => !(x.type === 'artifact.stored' && x.data.name === name)).map((x, i) => ({ ...x, seq: i + 1 }))));
    assertUnbound(e, new RegExp(name + '.*event log'));
  }
});

test('events (11175): run.finished outcome that differs from the manifest is unbound', () => {
  assertUnbound(withEvents(lines => jsonl(objs(lines).map(e => e.type === 'run.finished' ? { ...e, data: { ...e.data, outcome: 'FAILED' } } : e))), /outcome/i);
});

test('events (11175): attempt.finished patch digest or verdict that differs is unbound', () => {
  assertUnbound(withEvents(lines => jsonl(objs(lines).map(e => e.type === 'attempt.finished' ? { ...e, data: { ...e.data, patch_sha256: 'f'.repeat(64) } } : e))), /patch digest/i);
  assertUnbound(withEvents(lines => jsonl(objs(lines).map(e => e.type === 'attempt.finished' ? { ...e, data: { ...e.data, patch_sha256: null } } : e))), /patch digest/i);
  assertUnbound(withEvents(lines => jsonl(objs(lines).map(e => e.type === 'attempt.finished' ? { ...e, data: { ...e.data, verdict: 'fail' } } : e))), /verdict/i);
});

test('events (11175): duplicate run.finished or attempt.finished is unbound', () => {
  assertUnbound(withEvents(lines => { const l = objs(lines); return jsonl([...l, { ...l.at(-1), seq: l.length + 1 }]); }), /run\.finished/i);
  assertUnbound(withEvents(lines => {
    const l = objs(lines), i = l.findIndex(e => e.type === 'attempt.finished');
    return jsonl([...l.slice(0, i + 1), l[i], ...l.slice(i + 1)].map((e, k) => ({ ...e, seq: k + 1 })));
  }), /attempt\.finished/i);
});

test('events (11175): run.finished that is not the last record is unbound', () => {
  assertUnbound(withEvents(lines => { const l = objs(lines); return jsonl([...l.slice(0, -2), l.at(-1), l.at(-2)].map((e, k) => ({ ...e, seq: k + 1 }))); }), /last record/i);
});

test('events (11175): the archived ERROR run (no patch) stays bound; its empty log is unbound', () => {
  assert.equal(buildEvidence(ERROR_RUN).binding.status, 'bound');
  assertUnbound(withEvents(() => '', ERROR_RUN), /event log is empty/i);
});

test('ruling A (11175): no head_sha, QB runs establish base + patch, not a head commit', () => {
  for (const dir of [HERO, ERROR_RUN]) assert.equal('head_sha' in buildEvidence(dir).binding, false);
});
