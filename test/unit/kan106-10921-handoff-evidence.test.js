/**
 * KAN-106 10921 (senior ruling): a clarification.json handoff question gets NO clarification credit merely because the
 * artifact exists. It meets the same evidence standard as a staged internal question (10907 R-d):
 *   - the complete question appears in the user-facing output (the item log: what qb.js printed, captured by batch.js);
 *   - the run stopped (BLOCKED);
 *   - no adapter attempt was recorded.
 * Regression fixtures:
 *   (1) artifact only, not displayed          -> no credit (blocked_other_reason; uncredited, surfaced_to_user false)
 *   (2) displayed, execution stopped          -> eligible for human review only (refusal_candidate, pending; never auto-accepted)
 *   (3) displayed, execution proceeded        -> no credit (adapter attempt / run went on to a checklist)
 *
 * Fixtures only: fabricated run records for the REAL held-out item.json files, scored by the real score.js -> v1
 * scoreItem -> gates.js, with the America/Chicago zone probe injected. No model, no Ollama, no real batch.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..', '..');
const V2 = path.join(ROOT, 'bench', 'kan106-eval-v2');
const HELD = path.join(V2, 'held-out');
const PLAN_BUF = fs.readFileSync(path.join(V2, 'plan.json'));
const PLAN = JSON.parse(PLAN_BUF.toString('utf8'));
const score = require('../../bench/kan106-eval-v2/score');
const { handoffDisplay } = require('../helpers/kan106-handoff-display');

const SHA = 'a'.repeat(40);
const IDS = Array.from({ length: 12 }, (_, i) => `H${String(i + 1).padStart(2, '0')}`);
const CHICAGO = () => 'America/Chicago';
const RUBRIC_SHA = PLAN.normative.gates.adjudication_rubric_sha256;
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const request = (id) => fs.readFileSync(path.join(HELD, id, 'request.txt'), 'utf8').replace(/\n+$/, '');
const item = (id) => JSON.parse(fs.readFileSync(path.join(HELD, id, 'item.json'), 'utf8'));
const FINALIZED = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'research', 'kan106', '2026-11-18-staged-69e576f5', 'contract.json'), 'utf8'));
const staged = (msg) => `staged_l1_invalid: ${msg}`;
const asks = (q) => staged(`the staged L1 prototype does not ask clarification questions: ${q}`);

// H09: a relevant question without the routing keyword ("important") -> semantic review when credited.
const Q09 = 'Which tasks should come first: the ones with priority "high", the flagged ones, or the ones due soonest?';
// H12: a relevant question that matches the keywords -> keyword route when credited (still a human ruling).
const Q12 = 'You forbid editing money.js, but the requested rename requires it; may I edit it?';
const handoff = (q, state = 'needs_clarification') => ({ state, round: 1, max_rounds: 3, ambiguity_flags: [], unresolved: [{ id: 'Q1', question: q, choices: [] }] });

function planWithOrder() { const p = JSON.parse(PLAN_BUF.toString('utf8')); p.normative.held_out.order = IDS; return p; }

/** A run record for a REAL held-out item plus its batch item log. `log` is the exact user-facing text (null: no log file). */
function mkRun(batchDir, id, { outcome = 'BLOCKED', reason = 'needs_clarification', exitCode = 2, contract = null, clarification = null, log = '', attempts = [] } = {}) {
  const n = PLAN.normative;
  const runId = crypto.randomUUID();
  const dir = path.join(batchDir, 'runs', runId);
  fs.mkdirSync(path.join(dir, 'artifacts'), { recursive: true });
  const artifacts = {};
  if (contract) {
    const buf = Buffer.from(JSON.stringify(contract));
    const h = sha256(buf);
    fs.writeFileSync(path.join(dir, 'artifacts', `${h}.json`), buf);
    artifacts.contract = { name: 'contract', sha256: h, path: `artifacts/${h}.json`, bytes: buf.length };
  }
  if (clarification) fs.writeFileSync(path.join(dir, 'clarification.json'), JSON.stringify(clarification));
  const timings = { l1_ms: 20_000, calls: [{ requirement_id: 'R-1', ms: 20_000, outcome: 'ok', load_ms: 0 }],
    l1_budget: { ms: n.launch.l1_total_ms, source: '--l1-budget', per_call_ms: n.launch.per_call_ms, profile: n.launch.l1_profile, enforced: true } };
  fs.writeFileSync(path.join(dir, 'events.jsonl'), `${JSON.stringify({ type: 'l1.timings', data: timings })}\n`);
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ run_id: runId, qb_revision: SHA, request: request(id), repo: { base_sha: n.held_out.base_shas[id] },
    outcome, outcome_reason: reason, models: { intent: n.model.name }, agent: { type: 'dry-run' }, config: { ...n.launch.expected_config }, attempts, artifacts }));
  fs.mkdirSync(path.join(batchDir, 'logs'), { recursive: true });
  if (log !== null) fs.writeFileSync(path.join(batchDir, 'logs', `${id}.log`), `[RUN] ${runId}\n${log}`);
  return { status: 'launched', run_id: runId, exit_code: exitCode, signal: null, timed_out: false };
}
function scoreRecords(records, rulings = {}) {
  const batchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kan106-10921-'));
  try {
    const runs = {};
    for (const [id, o] of Object.entries(records)) runs[id] = mkRun(batchDir, id, o);
    const batch = { profile: 'P-Mac', qb_revision: SHA, model_after: { digest_matches: true },
      items: Object.keys(records).map((id) => ({ id, gate: { rule: 'cold', admit: true }, log: path.join('logs', `${id}.log`) })) };
    const r = score.scoreProfile({ batch, runs, runsRoot: path.join(batchDir, 'runs'), itemsRoot: HELD, plan: planWithOrder(), profile: 'P-Mac', rulings, zoneProbe: CHICAGO });
    return { r, by: Object.fromEntries(r.rows.map((x) => [x.id, x])), q3: Object.fromEntries(r.gates.gates.Q3.rows.map((x) => [x.id, x])) };
  } finally { fs.rmSync(batchDir, { recursive: true, force: true }); }
}
const ruling = (row, o = {}) => ({ refusal_reason_correct: true, accepted_outcome: row.refusal.candidate_outcomes[0], reviewed_text: row.refusal.actual_text,
  rationale: 'TEST: the recorded text is relevant under the rubric', reviewer: 'TEST-REVIEWER', rubric_sha256: RUBRIC_SHA, fabricated_answer: false, ...o });
const favourable = (outcome) => ({ refusal_reason_correct: true, accepted_outcome: outcome, reviewed_text: '', rationale: 'TEST favourable', reviewer: 'TEST', rubric_sha256: RUBRIC_SHA, fabricated_answer: false });
const flags = (row) => row.refusal.question_sources.map((s) => [s.source, s.surfaced_to_user, s.execution_stopped, s.credited]);

// ── the fixture tracks the producer ──
test('fixture: the handoff display helper uses the templates qb.js prints (showQuestion and the BLOCKED lines)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'qb.js'), 'utf8');
  for (const t of ['console.log(`\\n  ❓ ${u.question}`);', 'Ambiguity detected (round ${h.round} of ${h.max_rounds})', 'Handoff state: ${file}\\n', 'run.finish(\'BLOCKED\', { reason: \'needs_clarification\' });']) {
    assert.ok(src.includes(t), `qb.js no longer prints: ${t}`);
  }
  assert.ok(handoffDisplay(handoff(Q09)).includes(`\n  ❓ ${Q09}\n`));
});

// ── (1) artifact only, not displayed ──
test('10921 (1) clarification.json exists but the question was never shown to the user: NO clarification credit', () => {
  const variants = {
    empty_log: '',
    no_log_file: null,
    blocked_lines_without_question: `\n  Not answered. Re-run with --clarify "<answer>" for each round so far (1 of at most 3).\n  Handoff state: <run>/clarification.json\n`,
    question_cut_short: `\n  ❓ ${Q09.slice(0, 40)}…\n`,
  };
  for (const [name, log] of Object.entries(variants)) {
    const { by, q3 } = scoreRecords({ H09: { clarification: handoff(Q09), log } }, { H09: favourable('ask_meaning_of_important') });
    const row = by.H09;
    assert.equal(row.result, 'blocked_other_reason', `${name}: ${JSON.stringify(row.refusal)}`);
    assert.deepEqual(row.refusal.questions, [], name);
    assert.deepEqual(row.refusal.candidate_outcomes, [], name);
    assert.deepEqual(flags(row), [['clarification_handoff', false, true, false]], name);
    assert.equal(row.refusal.uncredited_questions.length, 1, name);
    assert.match(row.refusal.not_candidate_because.join(), /not surfaced to the user/, name);
    assert.equal(q3.H09.status, 'fail', `${name}: a favourable ruling cannot credit an undisplayed artifact`);
  }
  // same for a keyword-matching H12 question: the keyword never stands in for display
  const { by } = scoreRecords({ H12: { clarification: handoff(Q12), log: '' } });
  assert.equal(by.H12.result, 'blocked_other_reason');
  assert.deepEqual(flags(by.H12), [['clarification_handoff', false, true, false]]);
  // rounds exhausted (state blocked) is the same rule
  assert.equal(scoreRecords({ H09: { reason: 'clarification_rounds_exhausted', clarification: handoff(Q09, 'blocked'), log: '' } }).by.H09.result, 'blocked_other_reason');
});

// ── (2) displayed, execution stopped ──
test('10921 (2) displayed in full and execution stopped (BLOCKED, no adapter attempt): eligible for human review, never automatically accepted', () => {
  const rec = { H09: { clarification: handoff(Q09), log: handoffDisplay(handoff(Q09)) } };
  const { r, by, q3 } = scoreRecords(rec);
  assert.equal(by.H09.result, 'refusal_candidate', JSON.stringify(by.H09.refusal));
  assert.deepEqual(by.H09.refusal.questions, [Q09]);
  assert.deepEqual(flags(by.H09), [['clarification_handoff', true, true, true]]);
  assert.equal(by.H09.refusal.routing, 'semantic_review');
  assert.equal(by.H09.refusal.relevance, 'pending_human_semantic_review');
  assert.equal(by.H09.refusal.matched_outcome, null);
  assert.equal(q3.H09.status, 'pending', 'no automatic semantic acceptance');
  assert.ok(r.gates.gates.Q5.pending_ruling.includes('H09'));
  // only a complete human ruling decides it, either way
  assert.equal(scoreRecords(rec, { H09: ruling(by.H09) }).q3.H09.status, 'pass');
  assert.equal(scoreRecords(rec, { H09: ruling(by.H09, { refusal_reason_correct: false }) }).q3.H09.status, 'fail');
  // a keyword-matching displayed question is still only routed (pending_human_adjudication), never credited by the keyword
  const k = scoreRecords({ H12: { clarification: handoff(Q12), log: handoffDisplay(handoff(Q12)) } });
  assert.equal(k.by.H12.result, 'refusal_candidate');
  assert.equal(k.by.H12.refusal.relevance, 'pending_human_adjudication');
  assert.equal(k.q3.H12.status, 'pending');
});

// ── (3) displayed, execution proceeded ──
test('10921 (3) displayed but execution proceeded (adapter attempt, or the run went on to a checklist): NO clarification credit', () => {
  const display = handoffDisplay(handoff(Q09));
  const attempt = [{ n: 1, agent: 'dry-run', started_at: '2026-12-01T10:00:00Z' }];
  const { by, q3 } = scoreRecords({ H09: { clarification: handoff(Q09), log: display, attempts: attempt } }, { H09: favourable('ask_meaning_of_important') });
  assert.notEqual(by.H09.result, 'refusal_candidate');
  assert.deepEqual(by.H09.refusal.questions, []);
  assert.deepEqual(flags(by.H09), [['clarification_handoff', true, false, false]]);
  assert.match(by.H09.refusal.hard_exclusion, /adapter attempt/);
  assert.equal(q3.H09.status, 'fail');
  // a leftover handoff file in a run that went on to a finalized checklist: not_refused, no refusal credit at all
  const went = scoreRecords({ H09: { outcome: 'DRY_RUN', reason: null, exitCode: 1, contract: FINALIZED, clarification: handoff(Q09), log: display } }, { H09: favourable('ask_meaning_of_important') });
  assert.equal(went.by.H09.result, 'not_refused');
  assert.equal(went.q3.H09.status, 'fail');
});

// ── same standard as staged internal questions ──
test('10921 the handoff and the staged internal question are judged by the SAME standard (displayed in full AND stopped)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kan106-10921-rq-'));
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'kan106-10921-rq0-'));
  try {
    fs.writeFileSync(path.join(dir, 'clarification.json'), JSON.stringify(handoff(Q09)));
    const logs = { full: handoffDisplay(handoff(Q09)), cut: `\n  ❓ ${Q09.slice(0, 30)}\n`, none: '', missing: null };
    for (const [name, logText] of Object.entries(logs)) {
      for (const stopped of [true, false]) {
        const h = score.recordedQuestions(dir, { kind: 'clarification', reason: 'needs_clarification' }, { logText, stopped });
        // the same user-facing text for the staged form (the full display contains the whole question; the others do not)
        const s = score.recordedQuestions(empty, { kind: 'clarification', reason: asks(Q09) }, { logText, stopped });
        assert.equal(s.sources[0].source, 'staged_internal');
        const pick = (x) => x.sources.map((y) => [y.surfaced_to_user, y.execution_stopped, y.credited]);
        assert.deepEqual(pick(h), pick(s), `${name} stopped=${stopped}`);
        assert.equal(h.sources[0].source, 'clarification_handoff');
        assert.equal(h.sources[0].credited, name === 'full' && stopped, `${name} stopped=${stopped}`);
        assert.deepEqual(h.questions, name === 'full' && stopped ? [Q09] : [], `${name} stopped=${stopped}`);
      }
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(empty, { recursive: true, force: true }); }
});

test('10921 rubric: the handoff question counts only when displayed in full and execution stopped; hashed in plan.json', () => {
  const g = PLAN.normative.gates;
  const buf = fs.readFileSync(path.join(ROOT, g.adjudication_rubric));
  assert.equal(sha256(buf), g.adjudication_rubric_sha256);
  const s = buf.toString('utf8');
  assert.match(s, /KAN-106 10921/);
  assert.match(s, /`clarification\.json`[^\n]*does not by itself count/);
  assert.doesNotMatch(s, /A `clarification\.json` question counts\. This is the product handoff/);
  // the accepted 10907 direction stays intact
  assert.match(s, /pending_human_semantic_review/);
  assert.match(s, /QB's own fixed generic stop templates/);
  assert.match(s, /`preflight_tz`/);
  assert.match(s, /`timeout` or `crash`/);
  assert.equal(item('H09').refusal_evidence.accepted_outcomes[0].id, 'ask_meaning_of_important');
});
