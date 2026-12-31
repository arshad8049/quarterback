// KAN-142 senior 11423: isolated usage-cap verification (SIMULATION, not live staging proof).
//
// What runs here: the real Worker entry (worker/index.js fetch), real Workspace Durable Objects (one per signed-in
// GitHub user), the real UsageLedger Durable Object class (the global ledger) and the real Anthropic provider
// adapter. What is fake: the Durable Object runtime (in-memory storage, no workerd input/output gates, so requests
// interleave at every await, which is stricter than workerd), GitHub (ghfakes.js), and the model host: every
// request to api.anthropic.com is answered by a COUNTING FAKE inside this process. The "API key" is a placeholder.
// No credentials, no provider network, no paid inference. Any host other than GitHub and the faked model host
// throws and is recorded.
//
// Reproduce: cd cadence && node --test test/kan142-caps-isolated.test.js
// Each test prints "# evidence ..." diagnostics (admitted, refused, provider calls, ledger totals).
// The plan for the separately authorized live check is cadence/docs/KAN-142-cap-verification.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, ghWorld, fakeCtx, pull } from './ghfakes.js';
import { UsageLedger } from '../worker/index.js';
import { ENABLED_ENV, FAKE_KEY, memStorage } from './ai-helpers.js';
import { MESSAGES_URL } from '../worker/ai/provider.js';
import { RESERVATION_TTL_MS } from '../worker/ai/ledger.js';
import { round6 } from '../worker/ai/pricing.js';

const MODEL_HOST = new URL(MESSAGES_URL).host;
const GITHUB_HOSTS = new Set(['github.com', 'api.github.com']);
const ALICE = 'gh:101';
const BOB = 'gh:202';
const TEXT = {
  user_daily_reviews: 'AI review blocked: your daily AI review cap is reached.',
  user_daily_usd: 'AI review blocked: your daily AI spending cap is reached.',
  global_daily_usd: 'AI review blocked: the service-wide daily AI spending cap is reached.',
  global_monthly_usd: 'AI review blocked: the service-wide monthly AI spending cap is reached.',
};
const USAGE_OK = { input_tokens: 1000, output_tokens: 200 }; // $0.004 at the documented Sonnet 5.5 rates
const ACTUAL_USD = 0.004;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- counting fake model host ----------
// script(call) -> 'ok' | 'timeout' | { status, retryAfter } ; default 'ok'. Every call is counted and attributed by
// the tag ("owner-alice"/"owner-bob") the test puts in the request description (it is part of the prompt).
function countingModel({ delay = 30 } = {}) {
  const m = { calls: [], inflight: 0, maxInflight: 0, script: () => 'ok', onCall: null };
  m.handle = async (req) => {
    const body = JSON.parse(await req.text());
    const prompt = body.messages[0].content;
    const call = { n: m.calls.length + 1, owner: /owner-(\w+)/.exec(prompt)?.[1] ?? null, key: req.headers.get('x-api-key'), model: body.model, max_tokens: body.max_tokens };
    m.calls.push(call);
    if (m.onCall) await m.onCall(call);
    m.inflight++; m.maxInflight = Math.max(m.maxInflight, m.inflight);
    try {
      await sleep(delay);
      const s = m.script(call);
      if (s === 'timeout') throw new DOMException('timeout', 'TimeoutError');
      if (s && s.status) return new Response(JSON.stringify({ type: 'error' }), { status: s.status, headers: s.retryAfter ? { 'retry-after': String(s.retryAfter) } : {} });
      const answer = { criteria: ['C1', 'C2'].map(id => ({ criterion_id: id, status: 'no-evidence-of-violation', finding: 'Nothing in the shown diff contradicts this.', confidence: 'low', citations: [] })), unrequested_changes: [], prior_findings: [] };
      return new Response(JSON.stringify({ content: [{ type: 'text', text: JSON.stringify(answer) }], usage: USAGE_OK, stop_reason: 'end_turn' }), { status: 200, headers: { 'content-type': 'application/json' } });
    } finally { m.inflight--; }
  };
  return m;
}

function capWorld(model) {
  const world = ghWorld();
  world.pulls['alice/app'] = [7, 8, 9, 10].map(n => pull(n));
  world.pulls['bob/tool'] = [pull(5, { html_url: 'https://github.com/bob/tool/pull/5' })];
  const inner = world.fetch;
  const hosts = [];
  world.fetch = async (input, init) => {
    const req = input instanceof Request ? input : new Request(input, init);
    const host = new URL(req.url).host;
    hosts.push(host);
    if (host === MODEL_HOST) return model.handle(req);
    if (!GITHUB_HOSTS.has(host)) throw new TypeError(`fetch failed: egress to ${host} blocked`);
    return inner(req);
  };
  return { world, hosts };
}

// ---------- the real global UsageLedger DO behind a namespace with a call log ----------
// The storage is kept across restart() (a DO eviction: memory gone, storage kept). After every write the ledger
// totals are checked, so an over-reservation at ANY instant (not only at the end) is recorded in log.peak.
function usageNamespace(getEnv) {
  const ctx = fakeCtx();
  let inst = null;
  const log = { reserve: [], commit: [], release: [], status: 0, failCommit: false, peak: { day: {}, month: {}, userReviews: {} } };
  const put = ctx.storage.put.bind(ctx.storage);
  ctx.storage.put = async (k, v) => {
    await put(k, v);
    if (k !== 'ledger') return;
    const pend = Object.values(v.pending || {});
    for (const d of new Set([...Object.keys(v.days), ...pend.map(p => p.day)])) log.peak.day[d] = Math.max(log.peak.day[d] || 0, round6((v.days[d] || 0) + pend.filter(p => p.day === d).reduce((n, p) => n + p.usd, 0)));
    for (const mo of new Set([...Object.keys(v.months), ...pend.map(p => p.month)])) log.peak.month[mo] = Math.max(log.peak.month[mo] || 0, round6((v.months[mo] || 0) + pend.filter(p => p.month === mo).reduce((n, p) => n + p.usd, 0)));
    for (const [u, days] of Object.entries(v.users || {})) for (const [d, x] of Object.entries(days)) {
      const k2 = u + '@' + d;
      log.peak.userReviews[k2] = Math.max(log.peak.userReviews[k2] || 0, x.reviews + pend.filter(p => p.user === u && p.day === d).length);
    }
    for (const p of pend) { const k2 = p.user + '@' + p.day; if (p.user && !(v.users?.[p.user]?.[p.day])) log.peak.userReviews[k2] = Math.max(log.peak.userReviews[k2] || 0, pend.filter(q => q.user === p.user && q.day === p.day).length); }
  };
  const ns = {
    log, ctx,
    restart() { inst = null; },
    ledger() { return (inst ||= new UsageLedger(ctx, getEnv())); },
    async raw() { return ctx.storage.get('ledger'); },
    idFromName: n => ({ name: n }),
    get: () => ({
      fetch: async (u, i) => {
        const req = new Request(u, i);
        const path = new URL(req.url).pathname.slice(1);
        const body = JSON.parse((await req.clone().text()) || '{}');
        if (Array.isArray(log[path])) log[path].push(body); else log.status++;
        if (path === 'commit' && log.failCommit) throw new Error('injected: commit lost in transit');
        return ns.ledger().fetch(req);
      },
    }),
  };
  return ns;
}

// ---------- a controllable clock (Date shim) for the reset-boundary test ----------
function clock() {
  const Real = Date;
  let offset = 0;
  class Shim extends Real {
    constructor(...a) { if (a.length) super(...a); else super(Real.now() + offset); }
    static now() { return Real.now() + offset; }
  }
  globalThis.Date = Shim;
  return { set(iso) { offset = Real.parse(iso) - Real.now(); }, restore() { globalThis.Date = Real; } };
}

// ---------- harness ----------
async function harness(caps = {}, { delay } = {}) {
  const model = countingModel({ delay });
  const { world, hosts } = capWorld(model);
  const envOver = { ...ENABLED_ENV, AI_MAX_OUTPUT_TOKENS: '1000', ...caps };
  const t = await setup({ world, envOver });
  t.env.USAGE = usageNamespace(() => t.env);
  return { t, model, hosts, usage: t.env.USAGE };
}

async function signedIn(t, who) {
  const a = t.jar();
  await t.signIn(a, who === 'alice' ? 'code-alice' : 'code-bob');
  return a;
}
async function connect(a, who) {
  const body = who === 'alice' ? { installation_id: 9001, repo_id: 11 } : { installation_id: 9002, repo_id: 21 };
  const repo = (await a.json('/api/github/repos', { method: 'POST', body })).json.repo;
  assert.ok(repo && repo.id, 'repo connected');
  return repo;
}
// One request per PR, so every review has its own identity (and its own AI admission).
async function review(a, repo, prUrl, who) {
  const q = (await a.json('/api/requests', { method: 'POST', body: { title: `Keep tax rounding (${prUrl.split('/').pop()})`, description: `Add shipping; keep tax rounding. owner-${who}`, criteria: ['Tax rounds half-up to the cent', 'Shipping is added after tax'], repo_id: repo.id } })).json.request;
  assert.equal((await a.json(`/api/requests/${q.id}/approve`, { method: 'POST', body: { version: 1 } })).status, 200, 'approved');
  const link = (await a.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: prUrl } })).json.link;
  assert.ok(link && link.id, 'linked ' + prUrl);
  const rev = (await a.json('/api/reviews', { method: 'POST', body: { request_id: q.id, link_id: link.id } })).json.review;
  assert.ok(rev && rev.id, 'review created for ' + prUrl);
  return rev;
}
const alicePr = n => `https://github.com/alice/app/pull/${n}`;
const BOB_PR = 'https://github.com/bob/tool/pull/5';
const runAi = (a, rev) => a.json(`/api/reviews/${rev.id}/ai`, { method: 'POST' });
const aiInfo = async a => (await a.json('/api/ai')).json.ai;

function assertRefused(res, cap, label) {
  assert.equal(res.status, 402, `${label}: ${JSON.stringify(res.json)}`);
  assert.equal(res.json.error.code, 'cap_reached', label);
  assert.equal(res.json.error.cap, cap, label);
  assert.equal(res.json.error.message, TEXT[cap], `${label}: exhausted-allowance text`);
  assert.doesNotMatch(res.json.error.message, /run_|gh:|fake-key|\$\d/, `${label}: the text carries no ids, keys or amounts`);
}
function assertNoEgress(hosts, model) {
  assert.deepEqual([...new Set(hosts)].filter(h => !GITHUB_HOSTS.has(h) && h !== MODEL_HOST), [], 'no host other than GitHub and the faked model host');
  for (const c of model.calls) assert.equal(c.key, FAKE_KEY, 'only the placeholder key ever reaches the (fake) model host');
}

// Measures each review's reservation without spending: with a global cap of $0.000001 every run is refused by the
// global ledger, which records the amount it was asked to reserve. Refusals leave nothing pending or counted.
async function probeReservations(h, pairs) {
  const keep = h.t.env.AI_CAP_GLOBAL_DAILY_USD;
  h.t.env.AI_CAP_GLOBAL_DAILY_USD = '0.000001';
  h.usage.restart();
  const out = [];
  for (const [a, rev] of pairs) {
    const n = h.usage.log.reserve.length;
    const r = await runAi(a, rev);
    assertRefused(r, 'global_daily_usd', 'probe');
    out.push(h.usage.log.reserve[n].usd);
  }
  assert.equal(h.model.calls.length, 0, 'probing called no model');
  h.t.env.AI_CAP_GLOBAL_DAILY_USD = keep;
  h.usage.restart(); // a new ledger instance reads the new cap from its env; storage (and counters) are kept
  h.usage.log.reserve.length = 0;
  return out;
}

// ---------------------------------------------------------------------------------------------------------------

test('11423 per-user: two concurrent requests from two sessions of one user race for the last daily review slot -> exactly one admitted, the other refused before inference; counters persist across restarts', async () => {
  const h = await harness({ AI_CAP_USER_DAILY_REVIEWS: '2' });
  try {
    const a1 = await signedIn(h.t, 'alice');
    const a2 = await signedIn(h.t, 'alice'); // a second browser session of the same GitHub user (same workspace DO)
    const repo = await connect(a1, 'alice');
    const revs = [];
    for (const n of [7, 8, 9, 10]) revs.push(await review(a1, repo, alicePr(n), 'alice'));
    assert.equal((await runAi(a1, revs[0])).status, 200, 'first of two daily slots used');
    assert.equal(h.model.calls.length, 1);

    let inflightAtRefusal = null;
    const race = await Promise.all([runAi(a1, revs[1]), runAi(a2, revs[2])].map(p => p.then(r => { if (r.status === 402) inflightAtRefusal = h.model.inflight; return r; })));
    const admitted = race.filter(r => r.status === 200);
    const refused = race.filter(r => r.status === 402);
    assert.equal(admitted.length, 1, 'exactly one admitted: ' + race.map(r => r.status));
    assert.equal(refused.length, 1, 'exactly one refused');
    assertRefused(refused[0], 'user_daily_reviews', 'race loser');
    assert.equal(refused[0].json.error.limit, 2);
    assert.equal(inflightAtRefusal, 1, 'the loser was refused while the winner\'s model call was in flight (a real race)');
    assert.equal(h.model.calls.length, 2, 'one model call per admitted run; none for the refused one');
    assert.equal(h.usage.log.reserve.length, 2, 'the refused request never reached the global ledger (refused in the workspace, synchronously)');

    const raw = await h.usage.raw();
    assert.deepEqual(raw.pending, {}, 'nothing left pending');
    const day = Object.keys(raw.days)[0];
    assert.equal(raw.users[ALICE][day].reviews, 2, 'global per-user count = 2');
    assert.ok(h.usage.log.peak.userReviews[ALICE + '@' + day] <= 2, 'per-user reviews never exceeded the cap at any instant');
    const info = await aiInfo(a1);
    assert.equal(info.usage.user.today_reviews, 2);
    assert.equal(info.usage.user.today_usd, round6(2 * ACTUAL_USD));

    // Counters persist: evict every Durable Object (memory gone, storage kept) and check again.
    for (const name of h.t.ns.objects.keys()) h.t.ns.restart(name);
    h.usage.restart();
    const info2 = await aiInfo(a2);
    assert.deepEqual(info2.usage.user, info.usage.user, 'workspace usage survives a restart');
    assert.equal(info2.usage.global.today_usd, round6(2 * ACTUAL_USD), 'global usage survives a restart');
    const after = await runAi(a2, revs[3]);
    assertRefused(after, 'user_daily_reviews', 'after restart');
    assert.equal(h.model.calls.length, 2, 'still no extra model call after the restart');
    assertNoEgress(h.hosts, h.model);
    console.log(`# evidence per-user race: admitted=${admitted.length} refused=${refused.length} provider_calls=${h.model.calls.length} global_reserves=${h.usage.log.reserve.length} user_reviews=${raw.users[ALICE][day].reviews}/2 restart_refused=${after.status}`);
  } finally { h.t.restore(); }
});

test('11423 global: two users race for the last global daily slot -> exactly one admitted, the other refused before inference with the service-wide text; the slot frees to the actual cost', async () => {
  const h = await harness({ AI_CAP_USER_DAILY_USD: '1', AI_CAP_USER_DAILY_REVIEWS: '5', AI_CAP_GLOBAL_DAILY_USD: '10' });
  try {
    const a = await signedIn(h.t, 'alice');
    const b = await signedIn(h.t, 'bob');
    const ra = await review(a, await connect(a, 'alice'), alicePr(7), 'alice');
    const rb = await review(b, await connect(b, 'bob'), BOB_PR, 'bob');
    const [Ra, Rb] = await probeReservations(h, [[a, ra], [b, rb]]);
    // One reservation fits, two never do; after a commit at the actual cost the second fits.
    const cap = round6(Math.max(Ra, Rb) + Math.min(Ra, Rb) / 2);
    assert.ok(cap >= Math.max(Ra, Rb) && cap < Ra + Rb && ACTUAL_USD + Math.max(Ra, Rb) <= cap, 'precondition on the chosen cap');
    h.t.env.AI_CAP_GLOBAL_DAILY_USD = String(cap);
    h.usage.restart();

    const race = await Promise.all([runAi(a, ra), runAi(b, rb)]);
    const admitted = race.filter(r => r.status === 200);
    const refused = race.filter(r => r.status === 402);
    assert.equal(admitted.length, 1, 'exactly one admitted: ' + race.map(r => r.status));
    assert.equal(refused.length, 1);
    assertRefused(refused[0], 'global_daily_usd', 'global race loser');
    assert.equal(refused[0].json.error.limit, cap);
    assert.equal(h.model.calls.length, 1, 'the refused user never reached the model');
    const winner = race[0].status === 200 ? 'alice' : 'bob';
    assert.equal(h.model.calls[0].owner, winner);
    const day = Object.keys((await h.usage.raw()).days)[0];
    assert.ok(h.usage.log.peak.day[day] <= cap, `global day total never exceeded the cap at any instant (${h.usage.log.peak.day[day]} <= ${cap})`);

    // The winner committed its actual cost (the unused reservation was released): the loser now fits.
    const [la, lr] = winner === 'alice' ? [b, rb] : [a, ra];
    const again = await runAi(la, lr);
    assert.equal(again.status, 200, JSON.stringify(again.json));
    assert.equal(h.model.calls.length, 2);
    const st = (await aiInfo(a)).usage.global;
    assert.equal(st.today_usd, round6(2 * ACTUAL_USD));
    assert.equal(st.pending_usd, 0);
    assert.ok(h.usage.log.peak.day[day] <= cap, 'still never over the cap');
    assertNoEgress(h.hosts, h.model);
    console.log(`# evidence global race: cap=$${cap} reservations=$${Ra}/$${Rb} admitted=${admitted.length} refused=${refused.length} provider_calls_in_race=1 peak_day=$${h.usage.log.peak.day[day]} after_retry_today=$${st.today_usd}`);
  } finally { h.t.restore(); }
});

test('11423 retries: a 429 then success is one admitted run, one reservation and two model calls; failed unbilled runs release everything; the fourth run of one review is refused before inference', async () => {
  const h = await harness({ AI_CAP_USER_DAILY_REVIEWS: '5' });
  try {
    const a = await signedIn(h.t, 'alice');
    const repo = await connect(a, 'alice');
    const r7 = await review(a, repo, alicePr(7), 'alice');
    const r8 = await review(a, repo, alicePr(8), 'alice');

    h.model.script = c => (c.n === 1 ? { status: 429, retryAfter: '0.01' } : 'ok');
    const ok = await runAi(a, r7);
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.equal(ok.json.review.ai.attempts, 2);
    assert.equal(h.model.calls.length, 2, 'the retry is a second model call inside the same admitted run');
    assert.equal(h.usage.log.reserve.length, 1, 'one reservation covers both attempts');
    assert.equal(h.usage.log.commit.length, 1);
    assert.equal(h.usage.log.commit[0].usd, ACTUAL_USD, 'charged the billed tokens (the 429 carried none)');
    assert.equal((await aiInfo(a)).usage.user.today_reviews, 1, 'counts as one review');

    // Every attempt fails with 500: nothing billed, both ledgers released, the review count is not consumed.
    h.model.script = () => ({ status: 500, retryAfter: '0.01' });
    for (let i = 1; i <= 3; i++) {
      const f = await runAi(a, r8);
      assert.equal(f.status, 502, `run ${i}: ${JSON.stringify(f.json)}`);
      assert.equal(f.json.error.code, 'ai_failed');
    }
    assert.equal(h.model.calls.length, 2 + 3 * 2, 'three admitted runs, two attempts each');
    assert.equal(h.usage.log.release.length, 3, 'each unbilled run released its reservation');
    const st = await aiInfo(a);
    assert.equal(st.usage.user.today_reviews, 1, 'unbilled failures do not consume the daily review allowance');
    assert.equal(st.usage.global.pending_usd, 0);
    const fourth = await runAi(a, r8);
    assert.equal(fourth.status, 409);
    assert.equal(fourth.json.error.code, 'ai_retry_limit');
    assert.equal(h.model.calls.length, 8, 'the fourth run never reached the model');
    assert.equal(h.usage.log.reserve.length, 4, 'and reserved nothing');
    assertNoEgress(h.hosts, h.model);
    console.log(`# evidence retries: provider_calls=${h.model.calls.length} reserves=${h.usage.log.reserve.length} commits=${h.usage.log.commit.length} releases=${h.usage.log.release.length} fourth=${fourth.json.error.code}`);
  } finally { h.t.restore(); }
});

test('11423 unknown billing: a timed-out call is charged at the per-call maximum (estimated) and counts; a retry at the boundary is refused before inference', async () => {
  const h = await harness({ AI_CAP_USER_DAILY_REVIEWS: '1' });
  try {
    const a = await signedIn(h.t, 'alice');
    const repo = await connect(a, 'alice');
    const r7 = await review(a, repo, alicePr(7), 'alice');
    h.model.script = () => 'timeout';
    const f = await runAi(a, r7);
    assert.equal(f.status, 502, JSON.stringify(f.json));
    assert.equal(f.json.error.reason, 'provider_timeout');
    assert.equal(h.model.calls.length, 1, 'a timeout is not retried (it may have been billed)');
    const reserved = h.usage.log.reserve[0].usd;
    const perCall = round6(reserved / 2);
    assert.equal(h.usage.log.commit.length, 1, 'committed, not released');
    assert.equal(h.usage.log.commit[0].usd, perCall, 'charged at the per-call maximum');
    const got = (await a.json(`/api/reviews/${r7.id}`)).json.review;
    assert.equal(got.ai.usage.estimated, true, 'marked as an estimate');
    const info = await aiInfo(a);
    assert.equal(info.usage.user.today_reviews, 1);
    assert.equal(info.usage.user.today_usd, perCall);
    assert.equal(info.usage.global.today_usd, perCall);
    h.model.script = () => 'ok';
    const retry = await runAi(a, r7);
    assertRefused(retry, 'user_daily_reviews', 'retry after an estimated charge');
    assert.equal(h.model.calls.length, 1, 'the retry never reached the model');
    assertNoEgress(h.hosts, h.model);
    console.log(`# evidence unknown billing (timeout): reserved=$${reserved} charged=$${perCall} estimated=true retry=${retry.json.error.cap}`);
  } finally { h.t.restore(); }
});

test('11423 unknown billing: a lost commit keeps the whole reservation counted (pending, then spent after the TTL), so another user is refused instead of overspending', async () => {
  const h = await harness({ AI_CAP_GLOBAL_DAILY_USD: '10' });
  try {
    const a = await signedIn(h.t, 'alice');
    const b = await signedIn(h.t, 'bob');
    const ra = await review(a, await connect(a, 'alice'), alicePr(7), 'alice');
    const rb = await review(b, await connect(b, 'bob'), BOB_PR, 'bob');
    const [Ra, Rb] = await probeReservations(h, [[a, ra], [b, rb]]);
    const cap = round6(Ra + Rb / 2); // Alice's reservation fits; Alice's reservation + Bob's does not
    h.t.env.AI_CAP_GLOBAL_DAILY_USD = String(cap);
    h.usage.restart();
    h.usage.log.failCommit = true;
    const ok = await runAi(a, ra);
    assert.equal(ok.status, 200, 'the run itself succeeds');
    assert.equal(ok.json.review.ai.usage.cost_usd, ACTUAL_USD);
    const st = await h.usage.ledger().ledger.status({ at: new Date().toISOString() });
    assert.equal(st.pending_usd, Ra, 'the unconfirmed reservation stays counted at its full amount');
    const refused = await runAi(b, rb);
    assertRefused(refused, 'global_daily_usd', 'other user while the charge is unknown');
    assert.equal(h.model.calls.length, 1);
    // KAN-142 11528: anchor every read to the reservation's OWN timestamp (as recorded by the ledger), never to a
    // second wall-clock read, and derive the expected values from UTC dates instead of branching on observed values.
    const resv = h.usage.log.reserve[0];
    assert.equal(typeof resv?.at, 'string', "Alice's reservation carries its timestamp");
    const resAt = resv.at;
    const laterAt = new Date(Date.parse(resAt) + RESERVATION_TTL_MS + 60000).toISOString();
    const sameUtcDay = laterAt.slice(0, 10) === resAt.slice(0, 10);
    const later = await h.usage.ledger().ledger.status({ at: laterAt });
    assert.equal(later.pending_usd, 0, 'after the TTL nothing is pending');
    assert.equal(later.today_usd, sameUtcDay ? Ra : 0, sameUtcDay
      ? 'same UTC day: the booked spend is visible at the later time'
      : 'next UTC day: the spend stays on the reservation day, so the new day starts at 0');
    const booked = await h.usage.ledger().ledger.status({ at: resAt });
    assert.equal(booked.pending_usd, 0, 'the expired reservation is no longer pending');
    assert.equal(booked.today_usd, Ra, 'after the TTL the reservation is booked as spent on its own day, never silently freed');
    assertNoEgress(h.hosts, h.model);
    console.log(`# evidence lost commit: reserved=$${Ra} pending_after_run=$${st.pending_usd} other_user=${refused.json.error.cap} spent_after_ttl=$${booked.today_usd}`);
  } finally { h.t.restore(); }
});

test('11423 reset boundary: a run admitted at 23:59:59 UTC holds the last slot until midnight and is charged to the day it was admitted; the per-user day resets at 00:00 UTC', async () => {
  const c = clock();
  c.set('2026-12-31T23:59:40.000Z');
  let h;
  try {
    h = await harness({ AI_CAP_USER_DAILY_REVIEWS: '1', AI_CAP_GLOBAL_DAILY_USD: '10', AI_CAP_GLOBAL_MONTHLY_USD: '25' });
    const a = await signedIn(h.t, 'alice');
    const repo = await connect(a, 'alice');
    const revs = [];
    for (const n of [7, 8, 9]) revs.push(await review(a, repo, alicePr(n), 'alice'));

    // Dec 31 23:59:59.9: revs[0] is admitted (the one daily slot). While its model call is in flight (still Dec 31) a
    // second run is refused; then the fake model answers after midnight.
    c.set('2026-12-31T23:59:59.900Z');
    let beforeMidnight = null;
    h.model.onCall = async () => { beforeMidnight = await runAi(a, revs[1]); c.set('2027-01-01T00:00:00.500Z'); };
    assert.equal((await runAi(a, revs[0])).status, 200);
    h.model.onCall = null;
    assertRefused(beforeMidnight, 'user_daily_reviews', 'Dec 31, slot held by the in-flight run');
    const raw = await h.usage.raw();
    assert.equal(raw.days['2026-12-31'], ACTUAL_USD, 'charged to Dec 31 (the admission day), though settled on Jan 1');
    assert.equal(raw.days['2027-01-01'] || 0, 0);
    assert.equal(raw.months['2026-12'], ACTUAL_USD);
    let info = await aiInfo(a);
    assert.equal(info.usage.user.today_reviews, 0, 'Jan 1: the Dec 31 run is not counted today');
    assert.equal(info.usage.global.today_usd, 0);
    assert.equal(info.usage.global.month_usd, 0, 'Jan: a new month');

    // Jan 1: the refused run is now admitted (allowance reset); the next is refused again.
    assert.equal((await runAi(a, revs[1])).status, 200, 'Jan 1: the allowance reset at midnight');
    assertRefused(await runAi(a, revs[2]), 'user_daily_reviews', 'Jan 1, slot used');
    assert.equal(h.model.calls.length, 2, 'one model call per admitted run; none for the two refusals');
    info = await aiInfo(a);
    assert.equal(info.usage.user.today_reviews, 1);
    assertNoEgress(h.hosts, h.model);
    console.log(`# evidence reset: dec31_refused_while_inflight=user_daily_reviews dec31=$${raw.days['2026-12-31']} jan1_count_after_cross_midnight_run=0 jan1_admitted=1 jan1_refused=user_daily_reviews provider_calls=${h.model.calls.length}`);
  } finally { if (h) h.t.restore(); c.restore(); }
});

test('11423 monthly cap + exhausted-allowance texts: the service-wide monthly cap refuses before inference and resets with the month; the per-user daily spending cap has its own text', async () => {
  const c = clock();
  c.set('2027-01-31T23:59:30.000Z');
  let h;
  try {
    h = await harness({ AI_CAP_USER_DAILY_REVIEWS: '5', AI_CAP_GLOBAL_DAILY_USD: '10', AI_CAP_GLOBAL_MONTHLY_USD: '25' });
    const a = await signedIn(h.t, 'alice');
    const repo = await connect(a, 'alice');
    const revs = [];
    for (const n of [7, 8, 9]) revs.push(await review(a, repo, alicePr(n), 'alice'));
    const [R] = await probeReservations(h, [[a, revs[0]]]);
    // Monthly cap: one estimated (timeout) charge of R/2 plus a new reservation R does not fit in 1.4 R.
    h.t.env.AI_CAP_GLOBAL_MONTHLY_USD = String(round6(1.4 * R));
    h.usage.restart();
    h.model.script = () => 'timeout';
    assert.equal((await runAi(a, revs[0])).status, 502);
    h.model.script = () => 'ok';
    const m = await runAi(a, revs[1]);
    assertRefused(m, 'global_monthly_usd', 'monthly');
    assert.equal(h.model.calls.length, 1);
    c.set('2027-02-01T00:00:01.000Z');
    assert.equal((await runAi(a, revs[1])).status, 200, 'February: the monthly cap reset');
    assert.ok(h.usage.log.peak.month['2027-01'] <= round6(1.4 * R), 'January never over the monthly cap');

    // Per-user daily USD cap below one reservation: refused in the workspace, never reaches the global ledger.
    h.t.env.AI_CAP_USER_DAILY_USD = String(round6(R / 2));
    const n = h.usage.log.reserve.length;
    const u = await runAi(a, revs[2]);
    assertRefused(u, 'user_daily_usd', 'user daily usd');
    assert.equal(h.usage.log.reserve.length, n);
    assert.equal(h.model.calls.length, 2);
    assertNoEgress(h.hosts, h.model);
    console.log(`# evidence monthly: reservation=$${R} monthly_cap=$${round6(1.4 * R)} jan_refused=global_monthly_usd feb_admitted=1 user_usd_refused=${u.json.error.cap}`);
  } finally { if (h) h.t.restore(); c.restore(); }
});

// The global ledger itself under a burst: ten concurrent reservations through the real UsageLedger DO (fetch API) on
// a storage whose every get/put yields, from ten different workspaces of one user (per-user cap across workspaces)
// and from ten different users (global cap). Then the DO is rebuilt on the same storage.
test('11423 ledger burst: ten concurrent reservations for one last slot (one user across workspaces / ten users globally) admit exactly one; totals persist across a DO rebuild', async () => {
  const env = { AI_CAP_USER_DAILY_USD: '1', AI_CAP_USER_DAILY_REVIEWS: '3', AI_CAP_GLOBAL_DAILY_USD: '1', AI_CAP_GLOBAL_MONTHLY_USD: '25' };
  const storage = memStorage({ delay: 2 });
  const call = (inst, path, body) => inst.fetch(new Request('https://usage.internal/' + path, { method: 'POST', body: JSON.stringify(body) })).then(r => r.json());
  const at = '2027-03-10T12:00:00.000Z';
  let inst = new UsageLedger({ storage }, env);
  for (const i of [1, 2]) { assert.equal((await call(inst, 'reserve', { id: 'run_pre' + i, usd: 0.01, at, user: ALICE })).ok, true); await call(inst, 'commit', { id: 'run_pre' + i, usd: 0.01, at }); }
  const sameUser = await Promise.all(Array.from({ length: 10 }, (_, i) => call(inst, 'reserve', { id: 'run_u' + i, usd: 0.01, at, user: ALICE })));
  assert.equal(sameUser.filter(r => r.ok).length, 1, 'one user, last daily review slot: one admitted');
  assert.ok(sameUser.filter(r => !r.ok).every(r => r.cap === 'user_daily_reviews'));
  // Global: $1 cap, $0.05 used so far; ten users each ask for $0.60 -> one fits.
  const users = await Promise.all(Array.from({ length: 10 }, (_, i) => call(inst, 'reserve', { id: 'run_g' + i, usd: 0.6, at, user: 'gh:' + (900 + i) })));
  assert.equal(users.filter(r => r.ok).length, 1, 'ten users, last global slot: one admitted');
  assert.ok(users.filter(r => !r.ok).every(r => r.cap === 'global_daily_usd'));
  const before = await call(inst, 'status', { at });
  assert.ok(round6(before.today_usd + before.pending_usd) <= 1, 'never over the global cap');
  inst = new UsageLedger({ storage }, env); // eviction: memory (and the in-memory lock) gone, storage kept
  const after = await call(inst, 'status', { at });
  assert.deepEqual(after, before, 'totals persist across a rebuild');
  const late = await call(inst, 'reserve', { id: 'run_late', usd: 0.01, at, user: ALICE });
  assert.equal(late.ok, false);
  assert.equal(late.cap, 'user_daily_reviews', 'the rebuilt DO still knows the user is at the cap');
  console.log(`# evidence ledger burst: same_user_admitted=1/10 global_admitted=1/10 status=${JSON.stringify(after)}`);
});
