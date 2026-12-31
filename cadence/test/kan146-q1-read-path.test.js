// KAN-146 senior 11598 (Q1 fails the release criterion): before serving protected stored content, Cadence enforces
// the repository's CURRENT public visibility and its stored GitHub repository identity, on both the GitHub App path
// (github-app) and the manual path (github-public, added by name). The first read after a repository turns private
// never serves its content, without an export or re-review first and after a reload. Confirmed loss quarantines;
// timeouts, rate limits, 5xx and ambiguous answers withhold the content without quarantining or deleting anything;
// unrelated repositories' content is still served; list work is bounded (deduped, short TTL, capped per request).
// Fake GitHub, fake storage and an injected clock only. No network, no model, dummy secrets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, sendWebhook, pull, HEAD2 } from './ghfakes.js';

const WS = 'gh:101';
const APP_REQ = 'APP_REQUEST_Q1_11598';
const APP_PR = 'APP_PR_TITLE_Q1_11598';
const NAMED_REQ = 'NAMED_REQUEST_Q1_11598';
const NAMED_PR = 'NAMED_PR_TITLE_Q1_11598';
const LIB_REQ = 'PUBLIC_LIB_REQUEST_Q1';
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
// alice/app (App, id 11, private-able), alice/lib (App, id 13, stays public), octo/pub (added by name, id 31).
async function world(t) {
  const a = t.jar();
  await t.signIn(a, 'code-alice');
  t.world.pulls['alice/app'][0].title = APP_PR;
  t.world.pulls['alice/lib'] = [pull(9, { html_url: 'https://github.com/alice/lib/pull/9', title: 'Public lib change' })];
  t.world.pulls['octo/pub'][0].title = NAMED_PR;
  const app = (await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 11 } })).json.repo;
  const lib = (await a.json('/api/github/repos', { method: 'POST', body: { installation_id: 9001, repo_id: 13 } })).json.repo;
  const pub = (await a.json('/api/repos', { method: 'POST', body: { full_name: 'octo/pub' } })).json.repo;
  assert.equal(pub.source, 'github-public');
  const appQ = await approved(a, { title: APP_REQ, repo_id: app.id });
  const appR = await linkAndReview(a, appQ, 'https://github.com/alice/app/pull/7');
  const namedQ = await approved(a, { title: NAMED_REQ, repo_id: pub.id });
  const namedR = await linkAndReview(a, namedQ, 'https://github.com/octo/pub/pull/3');
  const libQ = await approved(a, { title: LIB_REQ, repo_id: lib.id });
  const libR = await linkAndReview(a, libQ, 'https://github.com/alice/lib/pull/9');
  for (const r of [app, lib, pub]) await a.json('/api/inbox/refresh', { method: 'POST', body: { repo_id: r.id } });
  // Precondition: everything is served while public.
  const list = await a.json('/api/requests');
  for (const s of [APP_REQ, NAMED_REQ, LIB_REQ]) assert.ok(list.text.includes(s), `precondition: ${s} listed`);
  return { a, app, lib, pub, appQ, appR, namedQ, namedR, libQ, libR };
}
// Move the workspace clock past any short-lived positive visibility verdict (the warm GitHub App membership cache,
// MEMBERSHIP_CACHE_MS = 5 min, still says "public": that is the stale state Q1 found on staging).
const later = (t, ms = 60_000) => { const base = Date.now; ws(t).now = () => base() + ms; };
const goPrivateApp = t => { const d = t.world.installs[9001].repos.find(r => r.id === 11); delete d.private; delete d.visibility; Object.assign(d, PRIVATE); later(t); };
const goPrivateNamed = t => { t.world.repoMeta['octo/pub'] = { ...PRIVATE, _owner_readable: true }; later(t); };
const statusOf = (t, id) => (ws(t).state.repos.find(r => r.id === id) || {}).status || 'active';
const purges = t => (ws(t).state.github && ws(t).state.github.purge_queue) || [];
const noLeak = (label, text, secrets) => { for (const s of secrets) assert.ok(!String(text).includes(s), `${label} leaks ${s}`); };

const ROUTES = [
  ['request detail', w => `/api/requests/${w.q.id}`, 'detail'],
  ['review detail', w => `/api/reviews/${w.r.rev.id}`, 'detail'],
  ['review diff', w => `/api/reviews/${w.r.rev.id}/diff`, 'detail'],
  ['text export', w => `/api/reviews/${w.r.rev.id}/export`, 'detail'],
  ['JSON export', w => `/api/reviews/${w.r.rev.id}/export.json`, 'detail'],
  ['requests list (search source)', () => '/api/requests', 'list'],
  ['reviews list', () => '/api/reviews', 'list'],
  ['overview counts', () => '/api/overview', 'list'],
  ['activity', () => '/api/events', 'list'],
  ['Insights', () => '/api/insights', 'list'],
  ['inbox', () => '/api/inbox?state=all', 'list'],
];
const PATHS = {
  app: { go: goPrivateApp, pick: w => ({ q: w.appQ, r: w.appR, repo: w.app }), secrets: [APP_REQ, APP_PR, 'github.com/alice/app/'] },
  named: { go: goPrivateNamed, pick: w => ({ q: w.namedQ, r: w.namedR, repo: w.pub }), secrets: [NAMED_REQ, NAMED_PR, 'github.com/octo/pub/'] },
};

for (const [pathName, P] of Object.entries(PATHS)) {
  for (const [label, url, kind] of ROUTES) {
    test(`11598 Q1 ${pathName} path: the FIRST ${label} read after the repository turns private serves none of its content and quarantines it`, async () => {
      const t = await setup();
      try {
        const w = await world(t);
        const x = P.pick(w);
        P.go(t);
        const r = await w.a.json(url(x));
        if (kind === 'detail') assert.equal(r.status, 403, `${label}: ${r.status} ${r.text.slice(0, 200)}`);
        else assert.equal(r.status, 200, `${label}: ${r.text.slice(0, 200)}`);
        noLeak(`${pathName} ${label}`, r.text, P.secrets);
        assert.equal(statusOf(t, x.repo.id), 'quarantined', 'confirmed loss of public visibility quarantines the record');
        if (kind === 'list' && label !== 'inbox' && label !== 'Insights' && label !== 'activity' && label !== 'overview counts') {
          assert.ok(r.text.includes(label === 'reviews list' ? w.libR.rev.id : LIB_REQ), 'unrelated public repository content is still served');
        }
      } finally { t.restore(); }
    });
  }

  test(`11598 Q1 ${pathName} path: after a reload (fresh Durable Object instance) the first request read serves nothing`, async () => {
    const t = await setup();
    try {
      const w = await world(t);
      const x = P.pick(w);
      P.go(t);
      t.ns.restart(WS);
      const det = await w.a.json(`/api/requests/${x.q.id}`);
      assert.equal(det.status, 403, det.text.slice(0, 200));
      noLeak('reloaded request detail', det.text, P.secrets);
      const list = await w.a.json('/api/requests');
      noLeak('reloaded list', list.text, P.secrets);
      assert.ok(list.text.includes(LIB_REQ));
    } finally { t.restore(); }
  });
}

for (const [what, meta] of [['a 503', { status: 503 }], ['a 502', { status: 502 }], ['a rate limit (429)', { status: 429 }]]) {
  for (const repoName of ['octo/pub', 'alice/app']) {
    test(`11598 Q1 ${repoName}: ${what} on the visibility check withholds the content (not served, not quarantined, nothing queued) and it returns when GitHub answers`, async () => {
      const t = await setup();
      try {
        const w = await world(t);
        const isApp = repoName === 'alice/app';
        const x = isApp ? { q: w.appQ, repo: w.app, secrets: [APP_REQ, APP_PR] } : { q: w.namedQ, repo: w.pub, secrets: [NAMED_REQ, NAMED_PR] };
        t.world.repoMeta[repoName] = meta;
        later(t);
        const list = await w.a.json('/api/requests');
        assert.equal(list.status, 200);
        noLeak(`${what} list`, list.text, x.secrets);
        assert.ok(list.text.includes(LIB_REQ), 'unrelated content still served');
        const det = await w.a.json(`/api/requests/${x.q.id}`);
        assert.ok(det.status >= 400, `${what}: detail withheld, got ${det.status}`);
        noLeak(`${what} detail`, det.text, x.secrets);
        const inbox = await w.a.json('/api/inbox?state=all');
        noLeak(`${what} inbox`, inbox.text, x.secrets);
        assert.equal(statusOf(t, x.repo.id), 'active', 'a transient error never quarantines');
        assert.equal(purges(t).length, 0, 'nothing is queued for deletion');
        delete t.world.repoMeta[repoName];
        later(t, 120_000);
        const back = await w.a.json('/api/requests');
        assert.ok(back.text.includes(isApp ? APP_REQ : NAMED_REQ), 'served again once GitHub confirms public visibility');
        assert.equal((await w.a.json(`/api/requests/${x.q.id}`)).status, 200);
      } finally { t.restore(); }
    });
  }
}

test('11598 Q1: a timeout (network failure) on the visibility check withholds without quarantine', async () => {
  const t = await setup();
  try {
    const w = await world(t);
    const real = t.world.fetch;
    globalThis.fetch = async (input, init) => {
      const u = String(input instanceof Request ? input.url : input);
      if (/\/repos\/octo\/pub$/.test(u)) throw new Error('timed out');
      return real(input, init);
    };
    later(t);
    const list = await w.a.json('/api/requests');
    noLeak('timeout list', list.text, [NAMED_REQ, NAMED_PR]);
    const det = await w.a.json(`/api/requests/${w.namedQ.id}`);
    assert.ok(det.status >= 400);
    noLeak('timeout detail', det.text, [NAMED_REQ, NAMED_PR]);
    assert.equal(statusOf(t, w.pub.id), 'active');
    assert.equal(purges(t).length, 0);
  } finally { t.restore(); }
});

for (const [repoName, newId] of [['octo/pub', 999], ['alice/app', 777]]) {
  test(`11598 Q1 ${repoName}: an identity mismatch (same name, different GitHub id) is never served`, async () => {
    const t = await setup();
    try {
      const w = await world(t);
      const x = repoName === 'alice/app' ? { q: w.appQ, r: w.appR, secrets: [APP_REQ, APP_PR] } : { q: w.namedQ, r: w.namedR, secrets: [NAMED_REQ, NAMED_PR] };
      t.world.repoMeta[repoName] = { id: newId };
      later(t);
      for (const p of ['/api/requests', '/api/reviews', '/api/inbox?state=all', '/api/overview']) noLeak(`mismatch ${p}`, (await w.a.json(p)).text, x.secrets);
      for (const p of [`/api/requests/${x.q.id}`, `/api/reviews/${x.r.rev.id}`, `/api/reviews/${x.r.rev.id}/export`]) {
        const r = await w.a.json(p);
        assert.equal(r.status, 403, `${p}: ${r.status}`);
        noLeak(`mismatch ${p}`, r.text, x.secrets);
      }
    } finally { t.restore(); }
  });
}

test('11598 Q1: list visibility work is bounded: one lookup per repository per request, a capped number per request, a short-lived positive verdict, and repositories past the cap are withheld, not served unverified', async () => {
  const { VIS_CAP, VIS_TTL_MS } = await loadGh();
  assert.ok(Number.isInteger(VIS_CAP) && VIS_CAP >= 1 && VIS_CAP <= 20, 'VIS_CAP exported');
  assert.ok(Number.isInteger(VIS_TTL_MS) && VIS_TTL_MS > 0 && VIS_TTL_MS <= 5000, 'VIS_TTL_MS exported, at most 5 s');
  const t = await setup();
  try {
    const a = t.jar();
    await t.signIn(a, 'code-alice');
    const N = VIS_CAP + 3;
    const titles = [];
    for (let i = 0; i < N; i++) {
      const full = `octo/r${i}`;
      t.world.pulls[full] = [];
      t.world.repoIds[full] = 500 + i;
      const repo = (await a.json('/api/repos', { method: 'POST', body: { full_name: full } })).json.repo;
      titles.push(`BOUNDED_${i}_TITLE`);
      await a.json('/api/requests', { method: 'POST', body: { title: titles[i], description: '', criteria: ['works'], repo_id: repo.id } });
    }
    later(t);
    const lookups = () => t.world.calls.filter(c => c.method === 'GET' && /\/repos\/octo\/r\d+$/.test(c.url)).length;
    const n0 = lookups();
    const first = await a.json('/api/requests');
    assert.equal(lookups() - n0, VIS_CAP, 'exactly VIS_CAP lookups in one request, one per repository');
    const served = titles.filter(s => first.text.includes(s));
    assert.equal(served.length, VIS_CAP, 'only verified repositories are served; the rest are withheld');
    const n1 = lookups();
    const second = await a.json('/api/requests');
    assert.equal(lookups() - n1, N - VIS_CAP, 'verified repositories are not looked up again inside the TTL; the remaining ones are');
    assert.ok(titles.every(s => second.text.includes(s)), 'all served once verified');
    later(t, 60_000 + VIS_TTL_MS + 1);
    const n2 = lookups();
    await a.json('/api/requests');
    assert.equal(lookups() - n2, VIS_CAP, 'past the TTL every verdict is checked again (capped)');
  } finally { t.restore(); }
});

test('11598 Q1: the positive verdict is bounded by VIS_TTL_MS: past it, a private transition is enforced on the next read', async () => {
  const { VIS_TTL_MS } = await loadGh();
  const t = await setup();
  try {
    const w = await world(t);
    later(t);
    assert.ok((await w.a.json('/api/requests')).text.includes(NAMED_REQ), 'verified public now');
    t.world.repoMeta['octo/pub'] = { ...PRIVATE, _owner_readable: true };
    later(t, 60_000 + VIS_TTL_MS + 1);
    const r = await w.a.json('/api/requests');
    noLeak('past TTL', r.text, [NAMED_REQ, NAMED_PR]);
    assert.equal(statusOf(t, w.pub.id), 'quarantined');
  } finally { t.restore(); }
});

test('11598 Q1 background work: an automatic re-review queued while public does not run after the repository turns private (warm membership cache)', async () => {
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
    assert.equal(jobs().length, 1, 'precondition: one automatic re-review queued');
    const reviewsBefore = ws(t).state.reviews.length;
    goPrivateApp(t);
    await ws(t).alarm();
    assert.equal(ws(t).state.reviews.length, reviewsBefore, 'no new review was made from the now-private repository');
    assert.notEqual(jobs()[0].status, 'done');
    assert.equal(statusOf(t, w.app.id), 'quarantined');
  } finally { t.restore(); }
});

test('11598 Q1: a write on a request of a now-private App repository returns none of its content', async () => {
  const t = await setup();
  try {
    const w = await world(t);
    goPrivateApp(t);
    const r = await w.a.json(`/api/requests/${w.appQ.id}/versions`, { method: 'POST', body: { description: 'x', criteria: ['works'] } });
    assert.equal(r.status, 403, r.text.slice(0, 200));
    noLeak('write response', r.text, [APP_REQ, APP_PR]);
  } finally { t.restore(); }
});
