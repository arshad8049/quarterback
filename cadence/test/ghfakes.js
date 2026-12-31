// Fakes for the GitHub sign-in / App / inbox tests (KAN-135/138). No network: globalThis.fetch is
// replaced by a fake GitHub that throws on any unexpected URL. Secrets are throwaway values generated
// per run; the App key is a fresh RSA key made with WebCrypto, and the fake checks every App JWT with it.
import worker, { Workspace } from '../worker/index.js';
import { signToken } from '../worker/auth.js';

export const ORIGIN = 'https://cadence-staging.example';
export const HEAD = 'a'.repeat(40);
export const HEAD2 = 'c'.repeat(40);
export const BASE = 'b'.repeat(40);

const b64 = buf => Buffer.from(buf).toString('base64');
const fromB64u = s => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

export async function makeKeys() {
  const kp = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const der = await crypto.subtle.exportKey('pkcs8', kp.privateKey);
  const pem = '-----BEGIN PRIVATE KEY-----\n' + b64(der).match(/.{1,64}/g).join('\n') + '\n-----END PRIVATE KEY-----\n';
  return { pem, publicKey: kp.publicKey };
}
let KEYS;
export async function keys() { return (KEYS ||= await makeKeys()); }

export async function verifyJwt(publicKey, jwt) {
  const [h, p, s] = String(jwt).split('.');
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', publicKey, fromB64u(s), new TextEncoder().encode(h + '.' + p));
  return ok ? { header: JSON.parse(fromB64u(h)), payload: JSON.parse(fromB64u(p)) } : null;
}

const rnd = () => [...crypto.getRandomValues(new Uint8Array(24))].map(b => b.toString(16).padStart(2, '0')).join('');
export async function secrets(over = {}) {
  const k = await keys();
  return {
    GITHUB_APP_ID: '424242', GITHUB_CLIENT_ID: 'Iv1.testclient', GITHUB_CLIENT_SECRET: 'cs-' + rnd(),
    GITHUB_PRIVATE_KEY: k.pem, GITHUB_WEBHOOK_SECRET: 'wh-' + rnd(), SESSION_SECRET: 'ss-' + rnd() + rnd(), ...over,
  };
}

export function pull(n, over = {}) {
  return {
    number: n, title: `PR ${n}`, body: 'author text', state: 'open', html_url: `https://github.com/alice/app/pull/${n}`,
    additions: 1, deletions: 1, changed_files: 1, draft: false, updated_at: '2026-12-23T09:00:00Z',
    user: { login: 'alice' }, head: { sha: HEAD }, ...over,
    // KAN-149 11440: like GitHub's REST payload, the base repository says explicitly that it is public unless a test
    // sets base.repo itself (including repo: undefined for an absent field).
    base: { repo: PUBLIC_REPO(n), ...(over.base || { sha: BASE }) },
  };
}
export const PUBLIC_REPO = () => ({ private: false, visibility: 'public' });
const stableId = full => { let h = 7; for (const c of String(full).toLowerCase()) h = (h * 31 + c.charCodeAt(0)) % 900000; return 100000 + h; };
export const DIFF = 'diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -1 +1 @@\n-x\n+y\n';

// A small, mutable fake GitHub. Every call is recorded in world.calls.
export function ghWorld() {
  const w = {
    calls: [],
    codes: { 'code-alice': 'u-alice', 'code-bob': 'u-bob' },
    tokens: { 'u-alice': 101, 'u-bob': 202 },
    users: { 101: { id: 101, login: 'alice', name: 'Alice Example' }, 202: { id: 202, login: 'bob', name: null } },
    refresh: {},
    expiresIn: 28800,
    userInstalls: { 101: [9001], 202: [9002] },
    installs: {
      9001: { account: { login: 'alice', type: 'User' }, suspended_at: null, repos: [
        { id: 11, full_name: 'alice/app', private: false, visibility: 'public', default_branch: 'main' },
        { id: 12, full_name: 'alice/secret', private: true, visibility: 'private', default_branch: 'main' },
        { id: 13, full_name: 'alice/lib', private: false, visibility: 'public', default_branch: 'main' }] },
      9002: { account: { login: 'bob', type: 'User' }, suspended_at: null, repos: [{ id: 21, full_name: 'bob/tool', private: false, visibility: 'public', default_branch: 'main' }] },
    },
    pulls: { 'alice/app': [pull(7)], 'alice/lib': [], 'bob/tool': [], 'octo/pub': [pull(3, { html_url: 'https://github.com/octo/pub/pull/3' })] },
    instTokens: {},
    // KAN-150: POST /repos/:o/:r/check-runs. checkRunStatus 201 creates; 403/404 simulates the App lacking checks:write.
    checkRuns: [],
    checkRunStatus: 201,
    // KAN-150 slice 2: POST /repos/:o/:r/pulls/:n/reviews (one COMMENT review with inline comments) and
    // GET .../reviews/:id/comments. reviewStatus 200 creates; 403/404 simulates the App lacking pull_requests:write.
    prReviews: [],
    reviewStatus: 200,
    diffText: null, // overrides DIFF for every PR diff request
    // KAN-149 11459 c: GET /repos/:o/:r for a repository added by name. repoIds gives its immutable GitHub id;
    // repoMeta[full] overrides the answer: { status } answers that HTTP status, other fields replace the repository's
    // (e.g. { private: true, visibility: 'private', _owner_readable: true } = now private, still readable by its owner).
    repoIds: { 'octo/pub': 31 },
    repoMeta: {},
    jwts: [],
    publicKey: null,
  };
  let seq = 0;
  const res = (status, body, headers = {}) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
  w.fetch = async (input, init = {}) => {
    const req = input instanceof Request ? input : new Request(input, init);
    const url = new URL(req.url);
    const auth = req.headers.get('authorization');
    const bodyText = req.method === 'GET' ? '' : await req.text();
    w.calls.push({ method: req.method, url: req.url, auth, accept: req.headers.get('accept'), body: bodyText });
    const bearer = auth && auth.startsWith('Bearer ') ? auth.slice(7) : null;
    if (url.origin === 'https://github.com' && url.pathname === '/login/oauth/access_token' && req.method === 'POST') {
      const b = JSON.parse(bodyText);
      let uid;
      if (b.grant_type === 'refresh_token') { uid = w.refresh[b.refresh_token]; delete w.refresh[b.refresh_token]; }
      else uid = w.tokens[w.codes[b.code]];
      if (!uid) return res(200, { error: 'bad_verification_code' });
      const tok = `u-${uid}-${++seq}`;
      const rt = `r-${uid}-${seq}`;
      w.tokens[tok] = uid; w.refresh[rt] = uid;
      return res(200, { access_token: tok, token_type: 'bearer', expires_in: w.expiresIn, refresh_token: rt, refresh_token_expires_in: 15897600 });
    }
    if (url.origin !== 'https://api.github.com') throw new Error('unexpected network call ' + req.url);
    const p = url.pathname;
    if (p === '/user') { const uid = w.tokens[bearer]; return uid ? res(200, w.users[uid]) : res(401, { message: 'Bad credentials' }); }
    let m;
    if (p === '/user/installations') {
      const uid = w.tokens[bearer]; if (!uid) return res(401, { message: 'Bad credentials' });
      const ids = w.userInstalls[uid] || [];
      return res(200, { total_count: ids.length, installations: ids.map(id => ({ id, account: w.installs[id].account, suspended_at: w.installs[id].suspended_at })) });
    }
    if ((m = p.match(/^\/user\/installations\/(\d+)\/repositories$/))) {
      const uid = w.tokens[bearer]; if (!uid) return res(401, { message: 'Bad credentials' });
      const id = Number(m[1]);
      if (!(w.userInstalls[uid] || []).includes(id)) return res(404, { message: 'Not Found' });
      return res(200, { total_count: w.installs[id].repos.length, repositories: w.installs[id].repos });
    }
    if ((m = p.match(/^\/app\/installations\/(\d+)\/access_tokens$/)) && req.method === 'POST') {
      const v = await verifyJwt(w.publicKey, bearer);
      if (!v) return res(401, { message: 'A JSON web token could not be decoded' });
      w.jwts.push(v);
      const id = Number(m[1]);
      if (!w.installs[id]) return res(404, { message: 'Not Found' });
      const token = `inst-${id}-${++seq}`;
      w.instTokens[token] = id;
      return res(201, { token, expires_at: new Date(Date.now() + 3600e3).toISOString() });
    }
    if ((m = p.match(/^\/repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)\/reviews$/)) && req.method === 'POST') {
      const inst = bearer && w.instTokens[bearer];
      if (!inst || w.reviewStatus !== 200) return res(inst ? w.reviewStatus : 403, { message: 'Resource not accessible by integration' });
      const body = JSON.parse(bodyText);
      const id = 7000 + w.prReviews.length + 1;
      const comments = (body.comments || []).map((c, i) => ({ id: id * 10 + i + 1, path: c.path, line: c.line, side: c.side, body: c.body, html_url: `https://github.com/${m[1]}/${m[2]}/pull/${m[3]}#discussion_r${id * 10 + i + 1}` }));
      w.prReviews.push({ id, full_name: `${m[1]}/${m[2]}`, number: Number(m[3]), inst, body, comments });
      return res(200, { id, state: 'COMMENTED', commit_id: body.commit_id, html_url: `https://github.com/${m[1]}/${m[2]}/pull/${m[3]}#pullrequestreview-${id}` });
    }
    if ((m = p.match(/^\/repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)\/reviews\/(\d+)\/comments$/)) && req.method === 'GET') {
      const rv = w.prReviews.find(x => x.id === Number(m[4]));
      if (!rv) return res(404, { message: 'Not Found' });
      return res(200, rv.comments);
    }
    if ((m = p.match(/^\/repos\/([^/]+)\/([^/]+)\/check-runs$/)) && req.method === 'POST') {
      const inst = bearer && w.instTokens[bearer];
      if (!inst || w.checkRunStatus !== 201) return res(inst ? w.checkRunStatus : 403, { message: 'Resource not accessible by integration' });
      const body = JSON.parse(bodyText);
      const id = 5000 + w.checkRuns.length + 1;
      w.checkRuns.push({ id, full_name: `${m[1]}/${m[2]}`, inst, body });
      return res(201, { id, html_url: `https://github.com/${m[1]}/${m[2]}/runs/${id}`, head_sha: body.head_sha, status: body.status, conclusion: body.conclusion });
    }
    if ((m = p.match(/^\/repos\/([^/]+)\/([^/]+)(\/pulls(?:\/(\d+))?)?$/))) {
      const full = `${m[1]}/${m[2]}`;
      let repoDef = Object.values(w.installs).flatMap(i => i.repos).find(r => r.full_name === full) || (w.pulls[full] ? { ...(w.repoIds[full] ? { id: w.repoIds[full] } : {}), full_name: full, private: false, visibility: 'public', default_branch: 'main' } : null);
      const meta = !m[3] ? w.repoMeta[full] : null;
      if (meta && meta.status) return res(meta.status, { message: 'Fake status' });
      if (meta) repoDef = { ...(repoDef || { full_name: full }), ...meta };
      if (!repoDef) return res(404, { message: 'Not Found' });
      if (repoDef.private && !repoDef._owner_readable) {
        const inst = bearer && w.instTokens[bearer];
        if (!inst || !w.installs[inst].repos.includes(repoDef)) return res(404, { message: 'Not Found' });
      }
      if (!m[3]) return res(200, { ...Object.fromEntries(Object.entries(repoDef).filter(([k]) => !k.startsWith('_'))), html_url: `https://github.com/${full}` });
      const list = w.pulls[full] || [];
      if (!m[4]) return res(200, list.filter(x => x.state === 'open'));
      const pr = list.find(x => x.number === Number(m[4]));
      if (!pr) return res(404, { message: 'Not Found' });
      if (/diff/.test(req.headers.get('accept') || '')) return new Response(w.diffText || DIFF, { status: 200, headers: { 'content-type': 'text/plain' } });
      // KAN-146 11607 ruling 2: like GitHub, a PR's base repository carries its numeric id (the repository's own id,
      // else a stable id from the name) unless a test sets base.repo.id itself.
      if (pr.base && pr.base.repo && typeof pr.base.repo === 'object' && !('id' in pr.base.repo)) {
        const metaId = w.repoMeta[full] && Number.isSafeInteger(w.repoMeta[full].id) ? w.repoMeta[full].id : null;
        const rid = metaId ?? (Number.isSafeInteger(repoDef.id) ? repoDef.id : stableId(full));
        return res(200, { ...pr, base: { ...pr.base, repo: { ...pr.base.repo, id: rid } } });
      }
      return res(200, pr);
    }
    throw new Error('unexpected network call ' + req.url);
  };
  return w;
}

// Durable Object ctx fake with storage and a single alarm (like workerd: setAlarm replaces it).
export function fakeCtx() {
  const map = new Map();
  const ctx = {
    map,
    alarm: null,
    storage: {
      async get(k) { return map.has(k) ? structuredClone(map.get(k)) : undefined; },
      async put(k, v) { if (typeof k === 'object') { for (const [kk, vv] of Object.entries(k)) map.set(kk, structuredClone(vv)); } else map.set(k, structuredClone(v)); },
      async delete(k) { if (Array.isArray(k)) { let n = 0; for (const kk of k) if (map.delete(kk)) n++; return n; } return map.delete(k); }, // arrays like workerd (KAN-152 11460)
      async deleteAll() { map.clear(); ctx.alarm = null; },
      async list({ prefix } = {}) { return new Map([...map].filter(([kk]) => !prefix || kk.startsWith(prefix)).map(([kk, v]) => [kk, structuredClone(v)])); },
      async getAlarm() { return ctx.alarm; },
      async setAlarm(t) { ctx.alarm = typeof t === 'number' ? t : t.getTime(); },
      async deleteAlarm() { ctx.alarm = null; },
    },
  };
  return ctx;
}

// Durable Object namespace hosting real Workspace instances (one per name), like workerd does.
export function liveNamespace(getEnv) {
  const objects = new Map();
  const ns = {
    names: [], objects,
    idFromName(name) { ns.names.push(name); return { name }; },
    get(id) {
      if (!objects.has(id.name)) objects.set(id.name, { ctx: fakeCtx(), instance: null });
      const o = objects.get(id.name);
      o.instance ||= new Workspace(o.ctx, getEnv());
      return { fetch: req => o.instance.fetch(req) };
    },
    // Simulates a DO restart (memory caches gone, storage kept).
    restart(name) { const o = objects.get(name); if (o) o.instance = null; },
    instance(name) { return objects.get(name)?.instance; },
    ctx(name) { return objects.get(name)?.ctx; },
  };
  return ns;
}

export async function setup({ on = true, envOver = {}, world = ghWorld() } = {}) {
  const k = await keys();
  world.publicKey = k.publicKey;
  let env;
  const ns = liveNamespace(() => env);
  env = {
    WORKSPACE: ns,
    ASSETS: { fetch: async req => new Response('asset ' + new URL(req.url).pathname) },
    CADENCE_ENV: 'test', FIXTURES: 'on',
    ...(on ? await secrets() : {}), ...envOver,
  };
  const prevFetch = globalThis.fetch;
  globalThis.fetch = world.fetch;
  const jar = () => {
    const cookies = new Map();
    const store = r => {
      for (const sc of r.headers.getSetCookie()) {
        const [pair, ...attrs] = sc.split(';');
        const i = pair.indexOf('=');
        const name = pair.slice(0, i).trim(); const val = pair.slice(i + 1).trim();
        const maxAge = attrs.map(a => a.trim()).find(a => /^max-age=/i.test(a));
        if (maxAge && Number(maxAge.split('=')[1]) <= 0) cookies.delete(name); else cookies.set(name, val);
      }
    };
    return {
      cookies, store,
      header: () => [...cookies].map(([kk, v]) => `${kk}=${v}`).join('; '),
      async fetch(path, { method = 'GET', body, headers = {} } = {}) {
        const init = { method, headers: { ...(cookies.size ? { cookie: this.header() } : {}), ...headers }, redirect: 'manual' };
        if (body !== undefined) { init.body = typeof body === 'string' ? body : JSON.stringify(body); init.headers['content-type'] ||= 'application/json'; }
        const r = await worker.fetch(new Request(ORIGIN + path, init), env);
        store(r);
        return r;
      },
      async json(path, opts) { const r = await this.fetch(path, opts); const text = await r.text(); let j; try { j = JSON.parse(text); } catch { j = text; } return { status: r.status, json: j, text, res: r }; },
    };
  };
  // Full sign-in through /auth/github/login -> fake GitHub -> /auth/github/callback.
  async function signIn(browser, code) {
    const r = await browser.fetch('/auth/github/login');
    const loc = new URL(r.headers.get('location'));
    const state = loc.searchParams.get('state');
    const cb = await browser.fetch(`/auth/github/callback?code=${code}&state=${encodeURIComponent(state)}`);
    return { login: r, loc, callback: cb, state };
  }
  const restore = () => { globalThis.fetch = prevFetch; };
  return { env, ns, world, jar, signIn, restore, keys: k };
}

export async function forgeSession(env, payload) {
  const now = Math.floor(Date.now() / 1000);
  return signToken(env.SESSION_SECRET, 'session', { uid: '101', login: 'alice', name: 'Alice', iat: now, exp: now + 3600, ...payload });
}

export async function hubSignature(secret, body) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
  return 'sha256=' + Buffer.from(sig).toString('hex');
}
export async function sendWebhook(t, event, payload, { delivery = 'd-' + rnd().slice(0, 12), signature, secret } = {}) {
  const body = JSON.stringify(payload);
  const sig = signature ?? await hubSignature(secret ?? t.env.GITHUB_WEBHOOK_SECRET, body);
  const r = await worker.fetch(new Request(ORIGIN + '/api/github/webhook', {
    method: 'POST', body, headers: { 'content-type': 'application/json', 'x-github-event': event, 'x-github-delivery': delivery, ...(sig ? { 'x-hub-signature-256': sig } : {}) },
  }), t.env);
  return { status: r.status, json: await r.json(), delivery };
}
