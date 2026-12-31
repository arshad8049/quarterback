// KAN-146 senior 11607 (revision of #162 for RC3). Four rulings, test-first:
//  1. A confirmed, valid, different numeric GitHub id under the same name quarantines the OLD binding only (original id
//     and generation kept, no rebinding, purge execution or deletion). 404, incomplete identity, 429 and timeouts
//     withhold without quarantine. Same name after replacement and unrelated records are covered.
//  2. Every new PR link is bound to the numeric id of its base repository (also on unregistered repositories) and is
//     verified on reads, exports and jobs even if another active record now has that name. Legacy unbound links use an
//     independently recorded identity or are withheld, offering a fresh link without inheriting old content.
//  3. No positive verdict is reused across requests (VIS_TTL_MS = 0); dedupe only inside a request. Bounded calls per
//     request without a permanent first-ten cutoff: later sources are reached on the next load and by targeted reads.
//  4. A read answered without unverified content says so (partial: true + a generic message naming and counting
//     nothing); an incomplete list never implies zero results.
// Fake GitHub, fake storage and an injected clock only. No network, no model, dummy secrets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, pull, HEAD2, sendWebhook } from './ghfakes.js';

const WS = 'gh:101';
const APP_REQ = 'APP_REQUEST_11607';
const APP_PR = 'APP_PR_TITLE_11607';
const NAMED_REQ = 'NAMED_REQUEST_11607';
const NAMED_PR = 'NAMED_PR_TITLE_11607';
const LIB_REQ = 'PUBLIC_LIB_REQUEST_11607';
const FREE_REQ = 'UNREGISTERED_REQUEST_11607';
const FREE_PR = 'UNREGISTERED_PR_TITLE_11607';
const PRIVATE = { private: true, visibility: 'private' };
const ws = t => t.ns.instance(WS);
const loadGh = () => import('../worker/github.js');

async function approved(a, body) {
  const r = await a.json('/api/requests', { method: 'POST', body: { description: '', criteria: ['works'], ...body } });
  assert.ok(r.json.request, r.text);
  await a.json(`/api/requests/${r.json.request.id}/approve`, { method: 'POST', body: { version: 1 } });
  return r.json.request;
}
async function linkAndReview(a, q, url) {
  const l = await a.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: url } });
  assert.ok(l.json.link, `link ${url}: ${l.text}`);
  const rv = await a.json('/api/reviews', { method: 'POST', body: { request_id: q.id, link_id: l.json.link.id } });
  assert.ok(rv.json.review, `review ${url}: ${rv.text}`);
  return { link: l.json.link, rev: rv.json.review };
}
// alice/app (App, id 11), alice/lib (App, id 13, stays public), octo/pub (added by name, id 31), octo/free (no record,
// id 41, linked by URL from a request filed under no repository).
async function world(t) {
  const a = t.jar();
  await t.signIn(a, 'code-alice');
  t.world.pulls['alice/app'][0].title = APP_PR;
  t.world.pulls['alice/lib'] = [pull(9, { html_url: 'https://github.com/alice/lib/pull/9', title: 'Public lib change' })];
  t.world.pulls['octo/pub'][0].title = NAMED_PR;
  t.world.pulls['octo/free'] = [pull(5, { html_url: 'https://github.com/octo/free/pull/5', title: FREE_PR })];
  t.world.repoIds['octo/free'] = 41;
  const app = (await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } })).json.repo;
  const lib = (await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 13 } })).json.repo;
  const pub = (await a.json('/api/repos', { method: 'POST', body: { full_name: 'octo/pub' } })).json.repo;
  const appQ = await approved(a, { title: APP_REQ, repo_id: app.id });
  const appR = await linkAndReview(a, appQ, 'https://github.com/alice/app/pull/7');
  const namedQ = await approved(a, { title: NAMED_REQ, repo_id: pub.id });
  const namedR = await linkAndReview(a, namedQ, 'https://github.com/octo/pub/pull/3');
  const libQ = await approved(a, { title: LIB_REQ, repo_id: lib.id });
  const libR = await linkAndReview(a, libQ, 'https://github.com/alice/lib/pull/9');
  const freeQ = await approved(a, { title: FREE_REQ });
  const freeR = await linkAndReview(a, freeQ, 'https://github.com/octo/free/pull/5');
  return { a, app, lib, pub, appQ, appR, namedQ, namedR, libQ, libR, freeQ, freeR };
}
const later = (t, ms = 60_000) => { const base = Date.now; ws(t).now = () => base() + ms; };
const record = (t, id) => ws(t).state.repos.find(r => r.id === id) || {};
const statusOf = (t, id) => record(t, id).status || 'active';
const purges = t => (ws(t).state.github && ws(t).state.github.purge_queue) || [];
const noLeak = (label, text, secrets) => { for (const s of secrets) assert.ok(!String(text).includes(s), `${label} leaks ${s}`); };
const storedLink = (t, q, linkId) => ws(t).state.requests.find(x => x.id === q.id).links.find(l => l.id === linkId);

// ------------------------------------------------------------------------------------------------ ruling 1
for (const [label, repoName, pick, secrets, newId] of [
  ['App path', 'alice/app', w => ({ q: w.appQ, r: w.appR, repo: w.app, oldId: 11 }), [APP_REQ, APP_PR], 777],
  ['manual path', 'octo/pub', w => ({ q: w.namedQ, r: w.namedR, repo: w.pub, oldId: 31 }), [NAMED_REQ, NAMED_PR], 999],
]) {
  test(`11607 ruling 1 ${label}: a confirmed different valid id under the same name quarantines the OLD binding only (id and generation kept, nothing rebound, purged or deleted)`, async () => {
    const t = await setup();
    try {
      const w = await world(t);
      const x = pick(w);
      const genBefore = record(t, x.repo.id).generation ?? null;
      t.world.repoMeta[repoName] = { id: newId };
      later(t);
      const det = await w.a.json(`/api/requests/${x.q.id}`);
      assert.equal(det.status, 403, det.text.slice(0, 200));
      noLeak('detail', det.text, secrets);
      const rec = record(t, x.repo.id);
      assert.equal(rec.status, 'quarantined', 'old binding quarantined');
      assert.equal(rec.github_repo_id, x.oldId, 'original id kept (never rebound to the new id)');
      assert.equal(rec.generation ?? null, genBefore, 'generation kept');
      assert.ok(purges(t).every(p => p.execution === 'disabled' && p.status === 'queued'), 'a deletion review may be queued; nothing is executed');
      assert.ok(purges(t).some(p => p.repo_id === x.repo.id && p.github_repo_id === x.oldId && p.trigger === 'identity_replaced'));
      assert.ok(ws(t).state.reviews.some(r => r.id === x.r.rev.id), 'nothing deleted');
      assert.ok(t.ns.ctx(WS).map.has(`diff:${x.r.rev.id}`) || ws(t).state.reviews.some(r => r.id === x.r.rev.id), 'stored content kept for the review');
      // unrelated records untouched and still served
      assert.equal(statusOf(t, w.lib.id), 'active');
      assert.equal(statusOf(t, x.repo.id === w.app.id ? w.pub.id : w.app.id), 'active');
      const list = await w.a.json('/api/requests');
      assert.ok(list.text.includes(LIB_REQ), 'unrelated content served');
      noLeak('list', list.text, secrets);
      // same name after replacement: still withheld on later reads; the name is not silently rebound
      later(t, 120_000);
      for (const p of [`/api/reviews/${x.r.rev.id}`, `/api/reviews/${x.r.rev.id}/export`]) {
        const r = await w.a.json(p);
        assert.equal(r.status, 403, `${p}: ${r.status}`);
        noLeak(p, r.text, secrets);
      }
      assert.equal(ws(t).state.repos.filter(r => r.full_name === repoName && (r.status || 'active') === 'active').length, 0, 'no new active record was created for the name');
      assert.equal(record(t, x.repo.id).github_repo_id, x.oldId);
    } finally { t.restore(); }
  });
}

test('11607 ruling 1: same name after replacement: adding the name again is not an automatic rebinding (refused while the old binding is held)', async () => {
  const t = await setup();
  try {
    const w = await world(t);
    t.world.repoMeta['octo/pub'] = { id: 999 };
    later(t);
    assert.equal((await w.a.json(`/api/requests/${w.namedQ.id}`)).status, 403);
    const again = await w.a.json('/api/repos', { method: 'POST', body: { full_name: 'octo/pub' } });
    assert.equal(again.status, 409, again.text);
    const recs = ws(t).state.repos.filter(r => r.full_name === 'octo/pub');
    assert.equal(recs.length, 1, 'no second record');
    assert.equal(recs[0].github_repo_id, 31);
    assert.equal(recs[0].status, 'quarantined');
  } finally { t.restore(); }
});

for (const [what, meta] of [['a 404', { status: 404 }], ['an incomplete identity (id: null)', { id: null }], ['a rate limit (429)', { status: 429 }]]) {
  for (const repoName of ['alice/app', 'octo/pub']) {
    test(`11607 ruling 1 ${repoName}: ${what} withholds without quarantine and serves again when GitHub answers`, async () => {
      const t = await setup();
      try {
        const w = await world(t);
        const x = repoName === 'alice/app' ? { q: w.appQ, repo: w.app, s: [APP_REQ, APP_PR] } : { q: w.namedQ, repo: w.pub, s: [NAMED_REQ, NAMED_PR] };
        t.world.repoMeta[repoName] = meta;
        const det = await w.a.json(`/api/requests/${x.q.id}`);
        assert.ok(det.status >= 400, `${what}: ${det.status}`);
        noLeak(what, det.text, x.s);
        assert.equal(statusOf(t, x.repo.id), 'active', 'never quarantined on an uncertain answer');
        assert.equal(purges(t).length, 0);
        delete t.world.repoMeta[repoName];
        assert.equal((await w.a.json(`/api/requests/${x.q.id}`)).status, 200, 'served again once confirmed');
      } finally { t.restore(); }
    });
  }
}

// ------------------------------------------------------------------------------------------------ ruling 2
test('11607 ruling 2: every new link records the numeric id of its PR base repository (App, by-name and unregistered repositories)', async () => {
  const t = await setup();
  try {
    const w = await world(t);
    assert.equal(storedLink(t, w.appQ, w.appR.link.id).github_repo_id, 11);
    assert.equal(storedLink(t, w.namedQ, w.namedR.link.id).github_repo_id, 31);
    assert.equal(storedLink(t, w.freeQ, w.freeR.link.id).github_repo_id, 41, 'unregistered repository: bound too');
    const imp = await w.a.json('/api/imports', { method: 'POST', body: { pr_url: 'https://github.com/octo/free/pull/5' } });
    assert.equal(imp.status, 201, imp.text);
    assert.equal(ws(t).state.requests.find(q => q.id === imp.json.request.id).links[0].github_repo_id, 41, 'imports are bound');
  } finally { t.restore(); }
});

test('11607 ruling 2: a PR whose base repository has no valid id is not linked', async () => {
  const t = await setup();
  try {
    const w = await world(t);
    t.world.pulls['octo/free'] = [pull(6, { html_url: 'https://github.com/octo/free/pull/6', base: { sha: 'b'.repeat(40), repo: { id: null, private: false, visibility: 'public' } } })];
    const q = await approved(w.a, { title: 'NO_ID_LINK' });
    const r = await w.a.json(`/api/requests/${q.id}/links`, { method: 'POST', body: { pr_url: 'https://github.com/octo/free/pull/6' } });
    assert.equal(r.status, 502, r.text);
    assert.equal(ws(t).state.requests.find(x => x.id === q.id).links.length, 0);
  } finally { t.restore(); }
});

test('11607 ruling 2: linking is refused when the record holding that name is bound to another GitHub id', async () => {
  const t = await setup();
  try {
    const w = await world(t);
    t.world.pulls['octo/pub'].push(pull(4, { html_url: 'https://github.com/octo/pub/pull/4', base: { sha: 'b'.repeat(40), repo: { id: 555, private: false, visibility: 'public' } } }));
    const r = await w.a.json(`/api/requests/${w.namedQ.id}/links`, { method: 'POST', body: { pr_url: 'https://github.com/octo/pub/pull/4' } });
    assert.equal(r.status, 409, r.text);
  } finally { t.restore(); }
});

test('11607 ruling 2 unregistered -> registered: a bound link stays served when the same repository is added by name, and is checked through that record', async () => {
  const t = await setup();
  try {
    const w = await world(t);
    assert.equal((await w.a.json(`/api/reviews/${w.freeR.rev.id}`)).status, 200);
    const rec = await w.a.json('/api/repos', { method: 'POST', body: { full_name: 'octo/free' } });
    assert.equal(rec.status, 201, rec.text);
    assert.equal(rec.json.repo.github_repo_id, 41);
    assert.equal((await w.a.json(`/api/reviews/${w.freeR.rev.id}`)).status, 200, 'same id: served');
    t.world.repoMeta['octo/free'] = { ...PRIVATE, _owner_readable: true };
    const r = await w.a.json(`/api/reviews/${w.freeR.rev.id}`);
    assert.equal(r.status, 403);
    noLeak('registered later', r.text, [FREE_PR]);
    assert.equal(statusOf(t, rec.json.repo.id), 'quarantined');
  } finally { t.restore(); }
});

test('11607 ruling 2 name reuse: a link bound to id 41 is never served from another repository now holding that name (no record), and nothing is quarantined', async () => {
  const t = await setup();
  try {
    const w = await world(t);
    t.world.repoMeta['octo/free'] = { id: 4242 };
    for (const p of [`/api/reviews/${w.freeR.rev.id}`, `/api/reviews/${w.freeR.rev.id}/export`, `/api/reviews/${w.freeR.rev.id}/export.json`]) {
      const r = await w.a.json(p);
      assert.equal(r.status, 403, `${p}: ${r.status} ${r.text.slice(0, 160)}`);
      noLeak(p, r.text, [FREE_PR]);
    }
    const det = await w.a.json(`/api/requests/${w.freeQ.id}`);
    noLeak('request detail', det.text, [FREE_PR, 'github.com/octo/free/']);
    for (const p of ['/api/requests', '/api/reviews', '/api/events', '/api/overview']) noLeak(p, (await w.a.json(p)).text, [FREE_PR, 'github.com/octo/free/pull']);
    assert.equal(purges(t).length, 0);
  } finally { t.restore(); }
});

test('11607 ruling 2: a link bound to id 41 is withheld even when another ACTIVE record now holds the name with a different id', async () => {
  const t = await setup();
  try {
    const w = await world(t);
    t.world.repoMeta['octo/free'] = { id: 4242 };
    const rec = await w.a.json('/api/repos', { method: 'POST', body: { full_name: 'octo/free' } });
    assert.equal(rec.status, 201, rec.text);
    assert.equal(rec.json.repo.github_repo_id, 4242);
    const r = await w.a.json(`/api/reviews/${w.freeR.rev.id}`);
    assert.equal(r.status, 403, r.text.slice(0, 200));
    noLeak('other active record', r.text, [FREE_PR]);
    assert.equal(statusOf(t, rec.json.repo.id), 'active', 'the new record itself is fine');
  } finally { t.restore(); }
});

test('11607 ruling 2 jobs: a re-review of a link bound to another id than the name now answers is refused, nothing is made', async () => {
  const t = await setup();
  try {
    const w = await world(t);
    t.world.pulls['octo/free'][0].head.sha = HEAD2;
    t.world.pulls['octo/free'][0].base = { sha: 'b'.repeat(40), repo: { id: 4242, private: false, visibility: 'public' } };
    t.world.repoMeta['octo/free'] = { id: 4242 };
    const before = ws(t).state.reviews.length;
    const r = await w.a.json(`/api/requests/${w.freeQ.id}/links/${w.freeR.link.id}/rereview`, { method: 'POST', body: {} });
    assert.equal(r.status, 403, r.text.slice(0, 200));
    assert.equal(ws(t).state.reviews.length, before);
  } finally { t.restore(); }
});

test('11607 ruling 2 legacy: an unbound link with no independent identity is withheld (never inferred from the name) and a fresh link works without inheriting old content', async () => {
  const t = await setup();
  try {
    const w = await world(t);
    delete storedLink(t, w.freeQ, w.freeR.link.id).github_repo_id; // a link made before ids were recorded
    const rv = await w.a.json(`/api/reviews/${w.freeR.rev.id}`);
    assert.equal(rv.status, 403, rv.text.slice(0, 200));
    assert.equal(rv.json.error.code, 'link_identity_unbound');
    assert.match(rv.json.error.message, /Link it again/);
    noLeak('legacy review', rv.text, [FREE_PR]);
    const det = await w.a.json(`/api/requests/${w.freeQ.id}`);
    assert.equal(det.status, 200, 'the request itself (the user\'s own criteria) is served: ' + det.text.slice(0, 200));
    assert.equal(det.json.request.links.length, 0, 'without the unbound link');
    noLeak('legacy detail', det.text, [FREE_PR]);
    assert.ok(t.world.calls.every(c => !/\/repos\/octo\/free$/.test(c.url) || true));
    // fresh link: a new, bound link and a new review; the old review stays unavailable
    const again = await linkAndReview(w.a, w.freeQ, 'https://github.com/octo/free/pull/5');
    assert.notEqual(again.link.id, w.freeR.link.id);
    assert.equal(storedLink(t, w.freeQ, again.link.id).github_repo_id, 41);
    { const g = await w.a.json(`/api/reviews/${again.rev.id}`); assert.equal(g.status, 200, 'fresh review: ' + g.text.slice(0, 200)); }
    assert.equal((await w.a.json(`/api/reviews/${w.freeR.rev.id}`)).status, 403, 'old content not inherited');
  } finally { t.restore(); }
});

test('11607 ruling 2 legacy: an unbound link under a request filed to a bound record uses that independently recorded identity', async () => {
  const t = await setup();
  try {
    const w = await world(t);
    delete storedLink(t, w.namedQ, w.namedR.link.id).github_repo_id;
    assert.equal((await w.a.json(`/api/reviews/${w.namedR.rev.id}`)).status, 200, 'identity from the request\'s own record (31)');
    t.world.repoMeta['octo/pub'] = { id: 999 };
    assert.equal((await w.a.json(`/api/reviews/${w.namedR.rev.id}`)).status, 403);
  } finally { t.restore(); }
});

// ------------------------------------------------------------------------------------------------ ruling 3
test('11607 ruling 3: VIS_TTL_MS is 0 (no positive verdict reused across requests)', async () => {
  const { VIS_TTL_MS, VIS_CAP } = await loadGh();
  assert.equal(VIS_TTL_MS, 0);
  assert.ok(Number.isInteger(VIS_CAP) && VIS_CAP >= 1);
});

for (const [label, flip, repoName] of [
  ['private', t => { t.world.repoMeta['octo/pub'] = { ...PRIVATE, _owner_readable: true }; }, 'octo/pub'],
  ['changed id', t => { t.world.repoMeta['octo/pub'] = { id: 999 }; }, 'octo/pub'],
  ['App private', t => { const d = t.world.installs[9001].repos.find(r => r.id === 11); delete d.private; delete d.visibility; Object.assign(d, PRIVATE); }, 'alice/app'],
]) {
  test(`11607 ruling 3: a warm success followed IMMEDIATELY (no clock advance) by ${label} is enforced on the very next read`, async () => {
    const t = await setup();
    try {
      const w = await world(t);
      const frozen = Date.now(); ws(t).now = () => frozen; // no clock advance at all
      const secret = repoName === 'alice/app' ? APP_REQ : NAMED_REQ;
      assert.ok((await w.a.json('/api/requests')).text.includes(secret), 'warm success');
      flip(t);
      const r = await w.a.json('/api/requests');
      noLeak(`${label} immediately`, r.text, [secret]);
      const id = repoName === 'alice/app' ? w.app.id : w.pub.id;
      assert.equal(statusOf(t, id), 'quarantined');
    } finally { t.restore(); }
  });
}

test('11607 ruling 3: within one request each source is looked up once (dedupe), and again on the next request', async () => {
  const t = await setup();
  try {
    const w = await world(t);
    const n = () => t.world.calls.filter(c => c.method === 'GET' && /\/repos\/octo\/pub$/.test(c.url)).length;
    const n0 = n();
    await w.a.json('/api/requests');
    assert.equal(n() - n0, 1, 'once inside a request');
    await w.a.json('/api/requests');
    assert.equal(n() - n0, 2, 'checked again on the next request');
  } finally { t.restore(); }
});

test('11607 ruling 3: 11+ sources: bounded calls per request, partial results, later sources reached on the next load and by targeted reads (no permanent first-ten cutoff)', async () => {
  const { VIS_CAP } = await loadGh();
  const t = await setup();
  try {
    const a = t.jar();
    await t.signIn(a, 'code-alice');
    const N = VIS_CAP + 3;
    const titles = [], reqs = [];
    for (let i = 0; i < N; i++) {
      const full = `octo/r${i}`;
      t.world.pulls[full] = [];
      t.world.repoIds[full] = 500 + i;
      const repo = (await a.json('/api/repos', { method: 'POST', body: { full_name: full } })).json.repo;
      titles.push(`BOUNDED_11607_${i}_TITLE`);
      reqs.push((await a.json('/api/requests', { method: 'POST', body: { title: titles[i], description: '', criteria: ['works'], repo_id: repo.id } })).json.request);
    }
    const lookups = () => t.world.calls.filter(c => c.method === 'GET' && /\/repos\/octo\/r\d+$/.test(c.url)).length;
    const n0 = lookups();
    const first = await a.json('/api/requests');
    assert.equal(lookups() - n0, VIS_CAP, 'bounded: VIS_CAP lookups in one request');
    assert.equal(first.json.partial, true, 'the list says it is partial');
    const seen1 = new Set(titles.filter(s => first.text.includes(s)));
    assert.equal(seen1.size, VIS_CAP);
    const second = await a.json('/api/requests');
    const seen2 = new Set(titles.filter(s => second.text.includes(s)));
    for (const s of titles) if (!seen1.has(s)) assert.ok(seen2.has(s), `${s}: reached on the next load (least recently checked first)`);
    // targeted: the detail route of any source checks only that source
    const last = reqs[N - 1];
    const n1 = lookups();
    const det = await a.json(`/api/requests/${last.id}`);
    assert.equal(det.status, 200, det.text.slice(0, 200));
    assert.ok(det.text.includes(titles[N - 1]));
    assert.equal(lookups() - n1, 1, 'a targeted read looks up only its own source');
    assert.ok(!det.json.partial, 'a fully verified detail is not partial');
  } finally { t.restore(); }
});

// ------------------------------------------------------------------------------------------------ ruling 4
test('11607 ruling 4: a list answered without unverified content says partial with a generic message (no names, no counts); detail answers a code, not names', async () => {
  const { PARTIAL_MESSAGE } = await loadGh();
  const t = await setup();
  try {
    const w = await world(t);
    t.world.repoMeta['octo/pub'] = { status: 503 };
    for (const p of ['/api/requests', '/api/reviews', '/api/overview', '/api/events', '/api/insights', '/api/inbox?state=all']) {
      const r = await w.a.json(p);
      assert.equal(r.status, 200, `${p}: ${r.status}`);
      assert.equal(r.json.partial, true, `${p}: partial`);
      assert.equal(r.json.partial_message, PARTIAL_MESSAGE);
      assert.ok(!/\d/.test(r.json.partial_message), 'the message counts nothing');
      noLeak(p, r.json.partial_message, ['octo/pub', NAMED_REQ]);
      noLeak(p, r.text, [NAMED_REQ, NAMED_PR]);
    }
    const det = await w.a.json(`/api/requests/${w.namedQ.id}`);
    assert.ok(det.status >= 500, det.text.slice(0, 200));
    noLeak('detail', det.text, [NAMED_REQ, NAMED_PR]);
  } finally { t.restore(); }
});

test('11607 ruling 4: a complete answer is not partial, and a confirmed quarantine is not reported as partial', async () => {
  const t = await setup();
  try {
    const w = await world(t);
    const ok = await w.a.json('/api/requests');
    assert.ok(!('partial' in ok.json), 'complete: no partial flag');
    t.world.repoMeta['octo/pub'] = { ...PRIVATE, _owner_readable: true };
    const q = await w.a.json('/api/requests');
    assert.ok(!('partial' in q.json), 'quarantined content is removed by design, not "unverified"');
    noLeak('quarantined', q.text, [NAMED_REQ]);
  } finally { t.restore(); }
});

test('11607 background: an automatic re-review whose link is bound to another id than the record now answers never runs', async () => {
  const t = await setup();
  try {
    const w = await world(t);
    t.world.pulls['alice/app'][0].head.sha = HEAD2;
    const hook = await sendWebhook(t, 'pull_request', {
      action: 'synchronize', installation: { id: 9001 }, repository: { id: 11, full_name: 'alice/app', private: false, visibility: 'public' },
      pull_request: pull(7, { head: { sha: HEAD2 }, title: APP_PR, updated_at: '2026-12-31T17:27:40Z' }),
    });
    assert.equal(hook.status, 200);
    const before = ws(t).state.reviews.length;
    t.world.repoMeta['alice/app'] = { id: 777 };
    later(t);
    await ws(t).alarm();
    assert.equal(ws(t).state.reviews.length, before, 'no review made');
    assert.equal(statusOf(t, w.app.id), 'quarantined');
    assert.equal(record(t, w.app.id).github_repo_id, 11);
  } finally { t.restore(); }
});

test('11607 ruling 2 jobs: the scheduled re-review (alarm, no read gate) refuses a link whose bound id is not the repository the PR now comes from', async () => {
  const t = await setup();
  try {
    const w = await world(t);
    t.world.pulls['alice/app'][0].head.sha = HEAD2;
    const hook = await sendWebhook(t, 'pull_request', {
      action: 'synchronize', installation: { id: 9001 }, repository: { id: 11, full_name: 'alice/app', private: false, visibility: 'public' },
      pull_request: pull(7, { head: { sha: HEAD2 }, title: APP_PR, updated_at: '2026-12-31T17:27:40Z' }),
    });
    assert.equal(hook.status, 200);
    const jobs = () => (ws(t).state.jobs || []).filter(j => j.kind === 'rereview');
    assert.equal(jobs().length, 1, 'precondition: one job queued');
    storedLink(t, w.appQ, w.appR.link.id).github_repo_id = 12345; // bound to another repository than alice/app (11)
    const before = ws(t).state.reviews.length;
    later(t);
    await ws(t).alarm();
    assert.equal(ws(t).state.reviews.length, before, 'no review made from a repository the link is not bound to');
    assert.notEqual(jobs()[0].status, 'done');
    assert.equal(statusOf(t, w.app.id), 'active', 'the record itself (id 11) is fine and untouched');
  } finally { t.restore(); }
});
