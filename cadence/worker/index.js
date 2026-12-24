// Quarterback Cadence Worker (KAN-134). /api/* -> one Durable Object per workspace (cookie cad_ws);
// everything else -> static assets. Domain logic lives in ./domain.js (pure, unit-tested).
// NOTE: the entry module may export only handlers and the Durable Object class (workerd rejects other exports).
import { route, newState, errorBody, sha256Hex, SCHEMA_VERSION } from './domain.js';
import { makeAiDeps } from './ai/routes.js';
export { UsageLedger } from './ai/ledger.js'; // KAN-142 global usage ledger DO (USAGE.idFromName("usage-global"))

const BODY_LIMIT = 512 * 1024;
const COOKIE = 'cad_ws';
const COOKIE_RE = /^[0-9a-f]{32}$/;
const WS_RE = /^ws_[0-9a-f]{16}$/;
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
    return json(200, { ok: true, service: 'quarterback-cadence', env: env.CADENCE_ENV || 'dev', revision: env.REVISION || 'dev', schema_version: SCHEMA_VERSION });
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

  let id = readCookie(request.headers.get('cookie'), COOKIE);
  let minted = false;
  if (!id || !COOKIE_RE.test(id)) { id = mintWorkspaceId(); minted = true; }
  const ws = 'ws_' + (await sha256Hex(id)).slice(0, 16); // public id: a hash, never the cookie itself

  const stub = env.WORKSPACE.get(env.WORKSPACE.idFromName(id));
  const fwd = new Request('https://workspace.internal' + url.pathname + url.search, {
    method,
    headers: { 'x-cadence-workspace': ws, ...(text ? { 'content-type': 'application/json' } : {}) },
    body: text || undefined,
  });
  const res = await stub.fetch(fwd);
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) headers.set(k, v);
  if (minted || url.pathname === '/api/session') headers.set('Set-Cookie', cookieHeader(id));
  return new Response(res.body, { status: res.status, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      try { return await handleApi(request, env, url); }
      catch (e) { console.error('cadence worker error', (e && e.name) || 'Error'); return apiError(500, 'internal', 'Unexpected server error.'); }
    }
    return env.ASSETS.fetch(request);
  },
};

// Public, unauthenticated GitHub REST only (KAN-132 adds auth later). No tokens, ever.
async function fetchGitHub(url, accept) {
  if (!url.startsWith('https://api.github.com/repos/')) throw new Error('refused non-GitHub URL');
  return fetch(url, {
    method: 'GET',
    headers: { 'User-Agent': 'quarterback-cadence', Accept: accept, 'X-GitHub-Api-Version': '2022-11-28' },
    redirect: 'follow',
    signal: AbortSignal.timeout(15000),
  });
}

// One Durable Object per workspace. State JSON under "state"; each review diff under "diff:<review id>".
export class Workspace {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.state = null;
    this.loading = null;
    this.savedDiffs = new Set();
  }

  async load(ws) {
    if (this.state) return;
    this.loading ||= (async () => {
      const s = await this.ctx.storage.get('state');
      if (s) {
        s.diffs = {};
        const diffs = await this.ctx.storage.list({ prefix: 'diff:' });
        for (const [k, v] of diffs) { s.diffs[k.slice(5)] = v; this.savedDiffs.add(k.slice(5)); }
        this.state = s;
      } else this.state = newState(ws, new Date().toISOString());
    })();
    await this.loading;
  }

  async persist() {
    const { diffs, ...rest } = this.state;
    const puts = { state: rest };
    for (const [id, text] of Object.entries(diffs)) if (!this.savedDiffs.has(id)) puts['diff:' + id] = text;
    const gone = [...this.savedDiffs].filter(id => !(id in diffs));
    await this.ctx.storage.put(puts);
    for (const id of gone) { await this.ctx.storage.delete('diff:' + id); this.savedDiffs.delete(id); }
    for (const k of Object.keys(puts)) if (k.startsWith('diff:')) this.savedDiffs.add(k.slice(5));
  }

  deps() {
    return {
      now: () => new Date().toISOString(),
      randomId,
      fetchGitHub,
      fixtures: this.env.FIXTURES === 'on',
      env: this.env.CADENCE_ENV || 'dev',
      ai: this.aiDeps || makeAiDeps(this.env), // KAN-139: provider exists only when every switch-on condition holds
    };
  }

  async fetch(request) {
    const ws = request.headers.get('x-cadence-workspace') || '';
    if (!WS_RE.test(ws)) return apiError(400, 'bad_workspace', 'Missing workspace.');
    await this.load(ws);
    const url = new URL(request.url);
    const text = request.method === 'GET' ? '' : await request.text();
    let body;
    try { body = text ? JSON.parse(text) : undefined; } catch { return apiError(400, 'bad_json', 'The body is not valid JSON.'); }
    const out = await route(this.state, { method: request.method, path: url.pathname, body }, this.deps());
    if (request.method !== 'GET' && (out.status < 400 || out.persist)) await this.persist(); // persist: ai_failed state
    if (out.text !== undefined) {
      return new Response(out.text, { status: out.status, headers: { 'Content-Type': out.contentType || 'text/plain; charset=utf-8', ...SECURITY_HEADERS } });
    }
    return json(out.status, out.json);
  }
}
