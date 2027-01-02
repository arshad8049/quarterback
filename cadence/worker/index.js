// Quarterback Cadence Worker (KAN-134). /api/* -> one Durable Object per workspace (cookie cad_ws);
// everything else -> static assets. Domain logic lives in ./domain.js (pure, unit-tested).
// NOTE: the entry module may export only handlers and the Durable Object class (workerd rejects other exports).
import { route, newState, errorBody, sha256Hex, SCHEMA_VERSION } from './domain.js';
import { safeName, safeCode } from './log.js';
// KAN-135/138: GitHub sign-in, App installations, webhooks and the PR inbox (off unless all secrets are set).
import { handleAuth, sessionFromRequest, githubWorkspaceName, clearSessionCookie } from './auth.js';
import { handleWorkspaceGithub, decorateSession, githubDeps, handleIndex, handleWebhook, publicWorkspaceId, runAutoJobs, partialFields, newVisOp } from './github.js';
import { restrictedSets, visibleState, redactResponse } from './quarantine.js'; // KAN-149 11459 b
import { nextAutoAt } from './autoreview.js'; // KAN-152 automatic re-review jobs
import { makeAiDeps } from './ai/routes.js';
import { draftEnabled } from './ai/draft.js';
import { GUEST_TTL_MS, GUEST_TTL_KEY } from './guest.js'; // ruling E: guest demo workspaces are disposable
import { WorkspaceStore, StoreError, STORAGE_SCHEMA_VERSION, KEYS } from './store.js'; // ruling D: bounded records
import { RunnerStore } from './runner/store.js'; // KAN-152 11460: runner records are cleared by reset and pruned by the alarm only
export { UsageLedger } from './ai/ledger.js'; // KAN-142 global usage ledger DO (USAGE.idFromName("usage-global"))

const BODY_LIMIT = 512 * 1024;
const COOKIE = 'cad_ws';
const COOKIE_RE = /^[0-9a-f]{32}$/;
const WS_RE = /^ws_[0-9a-f]{16}$/;
const AUTO_WS_KEY = 'auto_ws'; // KAN-152: workspace id for alarm-driven automatic re-reviews
const RUNNER_PRUNE_RETRY_MS = 10 * 60 * 1000; // KAN-152 11460: a failed runner prune is retried this much later
const B32 = 'abcdefghijklmnopqrstuvwxyz234567';

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'X-Frame-Options': 'DENY',
};

function json(status, obj, extra = {}) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...SECURITY_HEADERS, ...extra } });
}
const apiError = (status, code, message) => json(status, errorBody(code, message));

function hex(bytes) { return [...bytes].map(b => b.toString(16).padStart(2, '0')).join(''); }
function mintWorkspaceId() { return hex(crypto.getRandomValues(new Uint8Array(16))); }
function randomId() {
  const b = crypto.getRandomValues(new Uint8Array(12));
  return [...b].map(x => B32[x & 31]).join('');
}

function readCookie(header, name) {
  for (const part of (header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}
const cookieHeader = id => `${COOKIE}=${id}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=31536000`;

// Reads at most BODY_LIMIT bytes; returns null when over the limit.
async function readLimited(request) {
  const len = Number(request.headers.get('content-length'));
  if (Number.isFinite(len) && len > BODY_LIMIT) return null;
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > BODY_LIMIT) { try { await reader.cancel(); } catch {} return null; }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let o = 0;
  for (const c of chunks) { all.set(c, o); o += c.byteLength; }
  return new TextDecoder().decode(all);
}

async function handleApi(request, env, url) {
  if (url.pathname === '/api/health') {
    if (request.method !== 'GET' && request.method !== 'HEAD') return apiError(405, 'method_not_allowed', 'Use GET.');
    return json(200, { ok: true, service: 'quarterback-cadence', env: env.CADENCE_ENV || 'dev', revision: env.REVISION || 'dev', schema_version: SCHEMA_VERSION, storage_schema_version: STORAGE_SCHEMA_VERSION });
  }
  const method = request.method;
  if (!['GET', 'POST', 'PUT', 'DELETE'].includes(method)) return apiError(405, 'method_not_allowed', `${method} is not supported.`);
  const origin = request.headers.get('origin');
  if (method !== 'GET' && origin && origin !== url.origin) return apiError(403, 'bad_origin', 'Cross-origin requests are not allowed.');

  let text = '';
  if (method !== 'GET') {
    text = await readLimited(request);
    if (text === null) return apiError(413, 'body_too_large', 'Request body is larger than 512 KB.');
    if (text.trim()) {
      const ct = (request.headers.get('content-type') || '').toLowerCase();
      if (!/^application\/json\s*(;|$)/.test(ct)) return apiError(415, 'unsupported_media_type', 'Send the body as application/json.');
      try { JSON.parse(text); } catch { return apiError(400, 'bad_json', 'The body is not valid JSON.'); }
    } else text = '';
  }

  // Signed in with GitHub (KAN-135): workspace = the GitHub user id. Guest cookie mode otherwise, unchanged.
  const { session, present: sessionSent } = await sessionFromRequest(request, env);
  let id = readCookie(request.headers.get('cookie'), COOKIE);
  let minted = false;
  if (!session && (!id || !COOKIE_RE.test(id))) { id = mintWorkspaceId(); minted = true; }
  const doName = session ? githubWorkspaceName(session.uid) : id;
  const ws = session ? await publicWorkspaceId(doName) : 'ws_' + (await sha256Hex(id)).slice(0, 16); // public id: a hash, never the cookie itself

  const stub = env.WORKSPACE.get(env.WORKSPACE.idFromName(doName));
  const fwd = new Request('https://workspace.internal' + url.pathname + url.search, {
    method,
    headers: { 'x-cadence-workspace': ws, 'x-cadence-origin': url.origin, ...(session ? { 'x-cadence-gh-user': session.uid } : {}), ...(text ? { 'content-type': 'application/json' } : {}) },
    body: text || undefined,
  });
  const res = await stub.fetch(fwd);
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) headers.set(k, v);
  if (!session && (minted || url.pathname === '/api/session')) headers.set('Set-Cookie', cookieHeader(id));
  if (!session && sessionSent) headers.append('Set-Cookie', clearSessionCookie()); // tampered or expired: drop it
  return new Response(res.body, { status: res.status, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/auth/')) {
      try { return await handleAuth(request, env, url, { deliverAuth }); }
      catch (e) { console.error('cadence auth error', safeName(e), safeCode(e && e.code)); return apiError(500, 'internal', 'Unexpected server error.'); }
    }
    if (url.pathname === '/api/github/webhook') {
      try { return await handleWebhook(request, env, readLimited, (s, o) => json(s, o)); }
      catch (e) { console.error('cadence webhook error', safeName(e), safeCode(e && e.code)); return apiError(500, 'internal', 'Unexpected server error.'); }
    }
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      try { return await handleApi(request, env, url); }
      catch (e) { console.error('cadence worker error', safeName(e)); return apiError(500, 'internal', 'Unexpected server error.'); }
    }
    return env.ASSETS.fetch(request);
  },
};

// Sign-in callback hand-off: GitHub user tokens go to the user's own Durable Object, never to the browser.
async function deliverAuth(env, user, tokens) {
  const name = githubWorkspaceName(user.id);
  const res = await env.WORKSPACE.get(env.WORKSPACE.idFromName(name)).fetch(new Request('https://workspace.internal/internal/auth/store', {
    method: 'POST',
    headers: { 'x-cadence-workspace': await publicWorkspaceId(name), 'x-cadence-gh-user': user.id, 'content-type': 'application/json' },
    body: JSON.stringify({ user, tokens }),
  }));
  if (res.status >= 400) throw Object.assign(new Error('token hand-off failed'), { code: 'sign_in_failed' });
}

// Unauthenticated GitHub REST: the default for guest workspaces only (ruling E keeps them off real GitHub).
// Signed-in workspaces override it with githubDeps().fetchGitHub (installation or user token, KAN-143).
async function fetchGitHub(url, accept) {
  if (!url.startsWith('https://api.github.com/repos/')) throw new Error('refused non-GitHub URL');
  return fetch(url, {
    method: 'GET',
    headers: { 'User-Agent': 'quarterback-cadence', Accept: accept, 'X-GitHub-Api-Version': '2022-11-28' },
    redirect: 'follow',
    signal: AbortSignal.timeout(15000),
  });
}

// One Durable Object per workspace, stored as bounded records (worker/store.js, storage format 2, ruling D):
// one key per request/review/job/event, diffs under "diff:<review id>" loaded only by the routes that need them,
// and each save writes only what changed, in one transaction.
// Guest workspaces (no GitHub user) also keep GUEST_TTL_KEY and a DO alarm 24 h after their last write;
// the alarm deletes the whole workspace (ruling E). Signed-in workspaces never get either.
const DIFF_ROUTE = /^\/api\/reviews\/([^/]+)\/(?:diff|export|export\.json|ai|evidence|github-comments(?:\/preview)?)$/;
export class Workspace {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.state = null;
    this.loading = null;
    this.store = new WorkspaceStore(ctx.storage);
    this.runner = new RunnerStore(ctx.storage); // KAN-152 11460: reset() and prune() only; no dispatch or ingest here
    this.saving = Promise.resolve(); // saves run one at a time
    this.inflight = 0;
    this.ghUser = null; // GitHub user id for gh:<id> workspaces (header from the Worker), else null
    this.now = () => Date.now();
  }

  async load(ws) {
    if (this.state) return;
    this.loading ||= this.store.load(ws, new Date().toISOString()).then(s => { this.state = s; }, e => { this.loading = null; throw e; });
    await this.loading;
  }

  // Forget the in-memory workspace; the next request loads it from storage again.
  discard() { this.state = null; this.loading = null; this.store.reset(); }

  // Saves `state` (the object a request worked on). A failed save stores nothing and discards memory, so the
  // in-memory workspace always equals what is stored; a request whose state was discarded meanwhile fails too.
  async persist(state = this.state) {
    const run = async () => {
      if (!state || state !== this.state) throw new StoreError(503, 'storage_failed', 'The workspace was reloaded after a failed save; nothing was changed. Try again.');
      // KAN-152 11460: a workspace reset (purge_retained) also deletes every runner record, in the same transaction,
      // so a storage failure leaves neither half reset (503 storage_failed, nothing changed; a retry starts over).
      const save = () => this.store.persist(state, state.purge_retained ? { inTxn: (t) => this.runner.resetIn(t) } : undefined);
      try { await (state.purge_retained ? this.runner.exclusive(save) : save()); }
      catch (e) { this.discard(); throw e instanceof StoreError ? e : new StoreError(503, 'storage_failed', 'Saving to workspace storage failed; nothing was changed. Try again.'); }
      this.wrote = true;
    };
    const p = this.saving.then(run);
    this.saving = p.catch(() => {});
    return p;
  }

  // Lazy diffs: only the review routes that read the stored diff load it (one key).
  async prepare(state, method, path) {
    const m = DIFF_ROUTE.exec(path);
    if (!m) return;
    let id;
    try { id = decodeURIComponent(m[1]); } catch { return; }
    await this.store.loadDiff(state, id);
  }
  finish(state) { if (this.inflight === 0 && state && state === this.state) this.store.trimDiffs(state); }

  deps() {
    const gh = githubDeps(this);
    return {
      now: () => new Date().toISOString(),
      randomId,
      fetchGitHub,
      fixtures: this.env.FIXTURES === 'on',
      draft: draftEnabled(this.env), // KAN-152 M3: CADENCE_DRAFT_MODEL === "on" (no environment sets it)
      env: this.env.CADENCE_ENV || 'dev',
      ...gh,
      // KAN-139: the provider exists only for a signed-in GitHub user with every switch on (guests: never)
      ai: this.aiDeps || makeAiDeps(this.env, gh.user),
    };
  }

  async fetch(request) {
    if (request.headers.get('x-cadence-index') === '1') return handleIndex(this, request);
    this.wrote = false;
    const res = await this.handle(request);
    if (!this.ghUser) await this.touchGuest(this.wrote);
    return res;
  }

  // Guest demo retention: each write moves the deletion time to now + 24 h; a visit to an older guest
  // workspace that has stored data but no alarm yet schedules one.
  async touchGuest(wrote) {
    const st = this.ctx.storage;
    if (typeof st.setAlarm !== 'function') return;
    if (!wrote && ((await st.getAlarm()) != null || (await st.get('state')) === undefined)) return;
    const at = this.now() + GUEST_TTL_MS;
    await st.put(GUEST_TTL_KEY, at);
    await st.setAlarm(at);
  }

  // KAN-152: the alarm also runs automatic re-review jobs. AUTO_WS_KEY holds the workspace id so a restarted
  // object can load its state; it is removed when no job is queued.
  async scheduleAuto(ws) {
    const st = this.ctx.storage;
    if (!this.state || typeof st.setAlarm !== 'function') return;
    const at = this.state.github && this.state.github.user ? nextAutoAt(this.state) : null; // guests never get jobs or rereview alarms
    if (at == null) { if ((await st.get(AUTO_WS_KEY)) !== undefined) await st.delete(AUTO_WS_KEY); return; } // 11324: e.g. after a reset
    await st.put(AUTO_WS_KEY, ws);
    const cur = await st.getAlarm();
    const when = Math.max(at, this.now());
    if (cur == null || cur > when) await st.setAlarm(when);
  }

  // KAN-146 11364 item 5: recovery for a lost alarm (e.g. consumed by the previous Worker during a rollback). A
  // signed-in request that is not GitHub-routed and is a GET (writes already run scheduleAuto) rearms queued jobs
  // when no alarm is armed. It never runs a job (jobs run only from the alarm) and writes nothing when nothing is
  // queued or an alarm is already armed. 11400: single-flight, so concurrent requests arm it once.
  async ensureAutoAlarm(ws) {
    const st = this.ctx.storage;
    if (!this.ghUser || !this.state || typeof st.getAlarm !== 'function' || nextAutoAt(this.state) == null) return;
    if (this.autoArming) return this.autoArming;
    this.autoArming = (async () => { if ((await st.getAlarm()) == null) await this.scheduleAuto(ws); })();
    try { await this.autoArming; } finally { this.autoArming = null; }
  }

  async runAuto(ws) {
    this.inflight++;
    try {
      await this.load(ws);
      const state = this.state;
      const u = state.github && state.github.user;
      this.ghUser = u && /^[1-9]\d{0,15}$/.test(String(u.id)) ? String(u.id) : null;
      if (!this.ghUser) { await this.ctx.storage.delete(AUTO_WS_KEY); return; } // guests never run jobs
      if (await runAutoJobs(this)) await this.persist(state);
      const at = nextAutoAt(state);
      if (at != null) await this.ctx.storage.setAlarm(Math.max(at, this.now()));
      else await this.ctx.storage.delete(AUTO_WS_KEY);
    } catch (e) {
      if (!(e instanceof StoreError)) throw e;
      console.error('cadence storage error', e.code);
    } finally {
      this.inflight--;
      this.finish(this.state);
    }
  }

  async alarm() {
    const st = this.ctx.storage;
    const autoWs = await st.get(AUTO_WS_KEY);
    if (typeof autoWs === 'string' && WS_RE.test(autoWs)) await this.runAuto(autoWs);
    const at = await st.get(GUEST_TTL_KEY);
    if (typeof at !== 'number') { await this.pruneRunner(); return; } // signed-in (and index) workspaces never auto-delete
    const s = await st.get('state'); // format 1 blob (or the format 2 stub)
    const g = await st.get(KEYS.field('github')); // format 2
    if ((s && s.github && s.github.user) || (g && g.user) || (await st.get('gh_auth'))) { await st.delete(GUEST_TTL_KEY); await this.pruneRunner(); return; }
    if (this.now() < at) { await st.setAlarm(at); return; }
    await st.deleteAll();
    if (typeof st.deleteAlarm === 'function') await st.deleteAlarm();
    this.discard(); this.ghAuth = undefined; this.instCache = null;
  }

  // KAN-152 11460: drop runner records whose retention has passed, then arm the alarm for the next one, never later
  // than an alarm already armed (automatic re-review keeps its time) and never when no runner record exists (no empty
  // wakeups). Runner times are seconds, alarms milliseconds. A failed prune deletes nothing (replay protection stays)
  // and is retried later; it never throws out of the alarm. Guests never get here (the guest branch deletes everything).
  async pruneRunner() {
    const st = this.ctx.storage;
    if (typeof st.setAlarm !== 'function') return;
    const now = this.now();
    let when = null;
    try {
      const r = await this.runner.prune(Math.floor(now / 1000));
      if (r.next_at != null) when = r.next_at * 1000;
    } catch (e) {
      console.error('cadence storage error', safeCode(e && e.code));
      when = now + RUNNER_PRUNE_RETRY_MS;
    }
    if (when == null) return;
    const cur = await st.getAlarm();
    if (cur == null || cur > when) await st.setAlarm(Math.max(when, now));
  }

  async handle(request) {
    const ws = request.headers.get('x-cadence-workspace') || '';
    if (!WS_RE.test(ws)) return apiError(400, 'bad_workspace', 'Missing workspace.');
    this.inflight++;
    try { return await this.handleLoaded(request, ws); }
    catch (e) {
      if (!(e instanceof StoreError)) throw e;
      if (e.status >= 500) console.error('cadence storage error', safeCode(e.code));
      return apiError(e.status, e.code, e.message);
    } finally {
      this.inflight--;
      this.finish(this.state);
    }
  }

  async handleLoaded(request, ws) {
    await this.load(ws);
    const state = this.state;
    const url = new URL(request.url);
    const text = request.method === 'GET' ? '' : await request.text();
    let body;
    try { body = text ? JSON.parse(text) : undefined; } catch { return apiError(400, 'bad_json', 'The body is not valid JSON.'); }
    const gh = request.headers.get('x-cadence-gh-user');
    this.ghUser = gh && /^[1-9]\d{0,15}$/.test(gh) ? gh : null;
    const og = request.headers.get('x-cadence-origin'); // KAN-150: links back to Cadence in a published check
    this.origin = og && /^https?:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?$/.test(og) ? og : null;
    const op = newVisOp(); // KAN-146 RC4.1 (11652): this request's visibility checks, budget and withheld result
    const pre = await handleWorkspaceGithub(this, { method: request.method, path: url.pathname, query: url.searchParams, body }, op);
    if (pre) {
      if (pre.persist || this.ghDirty) { await this.persist(state); this.ghDirty = false; }
      await this.scheduleAuto(ws);
      return json(pre.status, pre.json);
    }
    await this.prepare(state, request.method, url.pathname);
    // KAN-149 11459 b: reads answer from a view without quarantined content (lists, request detail, activity,
    // Insights, policies, exports); write responses carry the request without restricted links. Repositories still
    // list the quarantined record with its status. The stored state is not changed.
    const held = restrictedSets(state, op.withheld); // KAN-146 11598: plus repositories withheld for this request (11652: its own)
    const view = request.method === 'GET' && url.pathname !== '/api/repos' ? visibleState(state, held) : state;
    const out = await route(view, { method: request.method, path: url.pathname, body, query: url.searchParams }, this.deps());
    if (request.method !== 'GET' && out.json) out.json = redactResponse(held, out.json);
    if (url.pathname === '/api/session' && out.status === 200) decorateSession(this, out.json);
    // KAN-146 11607 ruling 4: a read answered without content withheld for this request says so (generic notice).
    if (request.method === 'GET' && out.status === 200 && out.json && typeof out.json === 'object' && !Array.isArray(out.json)) Object.assign(out.json, partialFields(op.withheld));
    if ((request.method !== 'GET' && (out.status < 400 || out.persist)) || this.ghDirty) { await this.persist(state); this.ghDirty = false; } // persist: ai_failed state
    if (request.method !== 'GET') await this.scheduleAuto(ws);
    else await this.ensureAutoAlarm(ws);
    if (out.text !== undefined) {
      return new Response(out.text, { status: out.status, headers: { 'Content-Type': out.contentType || 'text/plain; charset=utf-8', ...SECURITY_HEADERS } });
    }
    return json(out.status, out.json);
  }
}
