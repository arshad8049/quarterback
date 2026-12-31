// Quarterback Cadence — GitHub sign-in (KAN-135). Switched OFF unless every secret in
// REQUIRED_SECRETS is set; when off, /auth/* answers 404 and the Worker keeps guest-cookie mode.
// Tokens: signed with HMAC-SHA256 (SESSION_SECRET), purpose-tagged so a state token can never be
// used as a session and vice versa. GitHub user tokens never reach the browser: the callback hands
// them to the user's Durable Object and only a signed session cookie goes back.

import { safeCode } from './log.js';
export const REQUIRED_SECRETS = Object.freeze(['GITHUB_APP_ID', 'GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET', 'GITHUB_PRIVATE_KEY', 'GITHUB_WEBHOOK_SECRET', 'SESSION_SECRET']);
export const SESSION_COOKIE = 'cad_session';
export const OAUTH_COOKIE = 'cad_oauth';
export const SESSION_TTL = 12 * 3600;
export const STATE_TTL = 600;
const PURPOSE = { session: 's', state: 'st', oauth: 'oc' };
const GH_AUTHORIZE = 'https://github.com/login/oauth/authorize';
export const GH_TOKEN_URL = 'https://github.com/login/oauth/access_token';
const SECURITY = {
  'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", 'X-Frame-Options': 'DENY',
};

// ---------- configuration ----------
// enabled only when every secret is present and usable. problems carry codes, never values.
export function authStatus(env) {
  const missing = REQUIRED_SECRETS.filter(k => typeof env?.[k] !== 'string' || !env[k].trim());
  if (missing.length) return { enabled: false, state: 'off', problems: [] };
  const problems = [];
  if (env.SESSION_SECRET.length < 32) problems.push('session_secret_too_short');
  if (/BEGIN RSA PRIVATE KEY/.test(env.GITHUB_PRIVATE_KEY)) problems.push('private_key_pkcs1_convert_to_pkcs8');
  else if (!/BEGIN PRIVATE KEY/.test(env.GITHUB_PRIVATE_KEY)) problems.push('private_key_not_pkcs8_pem');
  if (problems.length) return { enabled: false, state: 'misconfigured', problems };
  return { enabled: true, state: 'on', problems: [] };
}
export const authEnabled = env => authStatus(env).enabled;

// ---------- access policy (KAN-132 senior 11176) ----------
// ALLOWED_GITHUB_LOGINS: comma-separated GitHub logins, case-insensitive. Set (non-empty) -> only those logins
// may sign in. Unset/empty -> CADENCE_ENV "staging" and "production" fail closed (nobody signs in; KAN-132 11534:
// production is a private beta and public signup is not authorized, so a missing or wiped secret locks everyone out).
// Any other environment (local, dev, test) stays open.
// Checked in the OAuth callback (before any token is stored) and again on every request carrying a session.
export const NOT_ALLOWED_MESSAGE = 'This staging environment is restricted to invited testers.';
export const RESTRICTED_LABEL = 'Restricted staging — invited testers only';
// KAN-146 C2: production (the public domain during the invited-accounts test) never says "staging" or "testers".
export const BETA_NOT_ALLOWED_MESSAGE = 'Quarterback Cadence is in a private beta. Only invited GitHub accounts can sign in right now.';
export const BETA_RESTRICTED_LABEL = 'Private beta — invited accounts only';
export const accessCopy = env => (env?.CADENCE_ENV === 'production'
  ? { message: BETA_NOT_ALLOWED_MESSAGE, label: BETA_RESTRICTED_LABEL }
  : { message: NOT_ALLOWED_MESSAGE, label: RESTRICTED_LABEL });
export function accessPolicy(env) {
  const raw = typeof env?.ALLOWED_GITHUB_LOGINS === 'string' ? env.ALLOWED_GITHUB_LOGINS : '';
  const list = new Set(raw.split(',').map(s => s.trim().toLowerCase()).filter(Boolean));
  const gated = env?.CADENCE_ENV === 'staging' || env?.CADENCE_ENV === 'production';
  return { list, restricted: list.size > 0 || gated, closed: gated && list.size === 0 };
}
export function loginAllowed(env, login) {
  const p = accessPolicy(env);
  if (p.closed) return false;
  if (!p.list.size) return true;
  return typeof login === 'string' && login.length > 0 && p.list.has(login.trim().toLowerCase());
}

// ---------- encoding / crypto ----------
const enc = new TextEncoder();
export function b64u(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function unb64u(s) {
  if (typeof s !== 'string' || !/^[A-Za-z0-9_-]*$/.test(s)) return null;
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
    return Uint8Array.from(bin, c => c.charCodeAt(0));
  } catch { return null; }
}
const keyCache = new Map();
async function hmacKey(secret) {
  if (!keyCache.has(secret)) keyCache.set(secret, crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']));
  return keyCache.get(secret);
}
export async function hmacHex(secret, text) {
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(text));
  return [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, '0')).join('');
}
// Constant-time for equal lengths; length itself is not secret (fixed-size digests).
export function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
export const nowSec = () => Math.floor(Date.now() / 1000);
const randomHex = n => [...crypto.getRandomValues(new Uint8Array(n))].map(b => b.toString(16).padStart(2, '0')).join('');

// token = b64u(JSON payload) + "." + b64u(HMAC-SHA256(payload part)). payload.p = purpose, payload.exp = seconds.
export async function signToken(secret, purpose, payload) {
  const body = b64u(enc.encode(JSON.stringify({ ...payload, p: PURPOSE[purpose] || purpose })));
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(body));
  return body + '.' + b64u(sig);
}
export async function verifyToken(secret, purpose, token, now = nowSec()) {
  if (typeof token !== 'string' || token.length > 4096) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const sig = unb64u(parts[1]);
  if (!sig || sig.length !== 32) return null;
  const valid = await crypto.subtle.verify('HMAC', await hmacKey(secret), sig, enc.encode(parts[0])); // constant-time
  if (!valid) return null;
  let p;
  try { p = JSON.parse(new TextDecoder().decode(unb64u(parts[0]))); } catch { return null; }
  if (!p || typeof p !== 'object' || p.p !== (PURPOSE[purpose] || purpose)) return null;
  if (!Number.isFinite(p.exp) || p.exp <= now) return null;
  return p;
}

// GitHub webhook: X-Hub-Signature-256 = "sha256=" + hex HMAC of the raw body.
export async function verifyWebhookSignature(secret, rawText, header) {
  if (typeof header !== 'string' || !header.startsWith('sha256=')) return false;
  const want = await hmacHex(secret, rawText);
  return timingSafeEqual(header.slice(7).toLowerCase(), want);
}

// GitHub App JWT (RS256 via WebCrypto). iat backdated 60 s for clock drift; exp 9 min after now (GitHub max 10).
const pemCache = new Map();
function pemToDer(pem) {
  const m = String(pem).replace(/\\n/g, '\n').match(/-----BEGIN PRIVATE KEY-----([\s\S]+?)-----END PRIVATE KEY-----/);
  if (!m) throw new Error('GITHUB_PRIVATE_KEY must be a PKCS#8 PEM (BEGIN PRIVATE KEY).');
  return Uint8Array.from(atob(m[1].replace(/\s+/g, '')), c => c.charCodeAt(0));
}
export async function appJwt(env, now = nowSec()) {
  if (!pemCache.has(env.GITHUB_PRIVATE_KEY)) {
    pemCache.set(env.GITHUB_PRIVATE_KEY, crypto.subtle.importKey('pkcs8', pemToDer(env.GITHUB_PRIVATE_KEY), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']));
  }
  const key = await pemCache.get(env.GITHUB_PRIVATE_KEY);
  const head = b64u(enc.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const body = b64u(enc.encode(JSON.stringify({ iat: now - 60, exp: now + 540, iss: String(env.GITHUB_APP_ID) })));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(head + '.' + body));
  return head + '.' + body + '.' + b64u(sig);
}

// ---------- cookies ----------
export function readCookie(header, name) {
  for (const part of (header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}
export const sessionCookie = token => `${SESSION_COOKIE}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL}`;
export const clearSessionCookie = () => `${SESSION_COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`;
const oauthCookie = token => `${OAUTH_COOKIE}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/auth/github; Max-Age=${STATE_TTL}`;
const clearOauthCookie = () => `${OAUTH_COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/auth/github; Max-Age=0`;

// Signed-in session from the request, or null (no cookie, bad signature, expired, wrong purpose, auth off).
// `present` tells the Worker a cad_session cookie was sent, so a bad one can be cleared.
export async function sessionFromRequest(request, env, now = nowSec()) {
  if (!authEnabled(env)) return { session: null, present: false };
  const raw = readCookie(request.headers.get('cookie'), SESSION_COOKIE);
  if (!raw) return { session: null, present: false };
  const p = await verifyToken(env.SESSION_SECRET, 'session', raw, now);
  if (!p || !/^[1-9]\d{0,15}$/.test(String(p.uid))) return { session: null, present: true };
  if (!loginAllowed(env, String(p.login || ''))) return { session: null, present: true }; // removed from the allowlist: guest
  return { session: { uid: String(p.uid), login: String(p.login || '').slice(0, 100), name: String(p.name || p.login || '').slice(0, 200), exp: p.exp }, present: true };
}
export const githubWorkspaceName = uid => 'gh:' + uid;

// ---------- token exchange (also used by the DO for refresh) ----------
// Returns {access_token, expires_at|null, refresh_token|null, refresh_expires_at|null}; throws {code} on failure.
export async function exchangeToken(env, params, nowMs = Date.now()) {
  let r;
  try {
    r = await fetch(GH_TOKEN_URL, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'quarterback-cadence' },
      body: JSON.stringify({ client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET, ...params }),
      signal: AbortSignal.timeout(15000),
    });
  } catch { throw Object.assign(new Error('GitHub sign-in is unreachable.'), { code: 'github_unreachable' }); }
  let j = null;
  try { j = JSON.parse(await r.text()); } catch { /* handled below */ }
  if (!r.ok || !j || j.error || typeof j.access_token !== 'string' || !j.access_token) {
    throw Object.assign(new Error('GitHub did not issue a token.'), { code: 'oauth_exchange_failed', detail: j && typeof j.error === 'string' ? j.error.slice(0, 60) : String(r.status) });
  }
  const at = s => (Number.isFinite(s) && s > 0 ? new Date(nowMs + s * 1000).toISOString() : null);
  return {
    access_token: j.access_token,
    expires_at: at(j.expires_in),
    refresh_token: typeof j.refresh_token === 'string' && j.refresh_token ? j.refresh_token : null,
    refresh_expires_at: at(j.refresh_token_expires_in),
  };
}

export async function fetchGitHubUser(token) {
  let r;
  try {
    r = await fetch('https://api.github.com/user', {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'quarterback-cadence', 'X-GitHub-Api-Version': '2022-11-28' },
      signal: AbortSignal.timeout(15000),
    });
  } catch { throw Object.assign(new Error('GitHub is unreachable.'), { code: 'github_unreachable' }); }
  if (!r.ok) throw Object.assign(new Error('GitHub refused the user lookup.'), { code: 'github_user_failed' });
  const u = JSON.parse(await r.text());
  if (!Number.isSafeInteger(u?.id) || u.id <= 0 || typeof u.login !== 'string') throw Object.assign(new Error('GitHub returned no user.'), { code: 'github_user_failed' });
  return { id: String(u.id), login: u.login.slice(0, 100), name: typeof u.name === 'string' && u.name.trim() ? u.name.slice(0, 200) : u.login.slice(0, 100) };
}

// ---------- /auth/* routes ----------
function redirect(location, cookies = []) {
  const h = new Headers({ Location: location, ...SECURITY });
  for (const c of cookies) h.append('Set-Cookie', c);
  return new Response(null, { status: 302, headers: h });
}
function jsonRes(status, obj, cookies = []) {
  const h = new Headers({ 'Content-Type': 'application/json; charset=utf-8', ...SECURITY });
  for (const c of cookies) h.append('Set-Cookie', c);
  return new Response(JSON.stringify(obj), { status, headers: h });
}
const err = (status, code, message) => jsonRes(status, { error: { code, message } });
const authFail = code => redirect('/?auth_error=' + encodeURIComponent(code), [clearOauthCookie()]);
// Only same-site absolute paths survive as a post-sign-in destination.
export function safeNext(next) {
  if (typeof next !== 'string' || next.length > 200 || !/^\/(?![/\\])[A-Za-z0-9/_\-?=&.%]*$/.test(next)) return '/';
  return next;
}
const callbackUrl = url => url.origin + '/auth/github/callback';

async function startFlow(env, url, target) {
  const now = nowSec();
  const nonce = randomHex(16);
  const verifier = b64u(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64u(await crypto.subtle.digest('SHA-256', enc.encode(verifier)));
  const state = await signToken(env.SESSION_SECRET, 'state', { n: nonce, exp: now + STATE_TTL, next: safeNext(url.searchParams.get('next')) });
  const oc = await signToken(env.SESSION_SECRET, 'oauth', { n: nonce, v: verifier, exp: now + STATE_TTL });
  let loc;
  if (target === 'install') {
    loc = `https://github.com/apps/${encodeURIComponent(env.GITHUB_APP_SLUG)}/installations/new?state=${encodeURIComponent(state)}`;
  } else {
    const q = new URLSearchParams({ client_id: env.GITHUB_CLIENT_ID, redirect_uri: callbackUrl(url), state, code_challenge: challenge, code_challenge_method: 'S256', allow_signup: 'true' });
    loc = `${GH_AUTHORIZE}?${q}`;
  }
  return redirect(loc, [oauthCookie(oc)]);
}

// deliverAuth(env, user, tokens) stores tokens in the user's DO (supplied by the Worker).
export async function handleAuth(request, env, url, { deliverAuth }) {
  const path = url.pathname.replace(/\/+$/, '');
  const known = ['/auth/github/login', '/auth/github/install', '/auth/github/callback', '/auth/logout'];
  if (!known.includes(path)) return err(404, 'not_found', 'No such sign-in endpoint.');
  if (!authEnabled(env)) return err(404, 'auth_disabled', 'Sign in with GitHub is coming soon. This environment uses a guest workspace.');

  if (path === '/auth/logout') {
    if (request.method !== 'POST') return err(405, 'method_not_allowed', 'Use POST to sign out.');
    const origin = request.headers.get('origin');
    if (origin && origin !== url.origin) return err(403, 'bad_origin', 'Cross-origin requests are not allowed.');
    return jsonRes(200, { ok: true }, [clearSessionCookie()]);
  }
  if (request.method !== 'GET') return err(405, 'method_not_allowed', 'Use GET.');
  if (accessPolicy(env).closed) return authFail('not_allowed'); // staging or production without a list: nobody signs in
  if (path === '/auth/github/login') return startFlow(env, url, 'login');
  if (path === '/auth/github/install') {
    if (!env.GITHUB_APP_SLUG) return err(404, 'install_unavailable', 'The GitHub App install link is not configured (GITHUB_APP_SLUG).');
    return startFlow(env, url, 'install');
  }

  // callback
  const q = url.searchParams;
  if (q.get('error')) return authFail(q.get('error') === 'access_denied' ? 'access_denied' : 'github_error');
  const stateParam = q.get('state');
  const setup = q.get('setup_action');
  // An install started on github.com carries no state of ours: restart a proper sign-in instead of trusting it.
  if (!stateParam && (setup === 'install' || setup === 'update')) return redirect('/auth/github/login?next=%2Frepositories');
  const now = nowSec();
  const st = await verifyToken(env.SESSION_SECRET, 'state', stateParam, now);
  const oc = await verifyToken(env.SESSION_SECRET, 'oauth', readCookie(request.headers.get('cookie'), OAUTH_COOKIE), now);
  if (!st || !oc || !timingSafeEqual(String(st.n), String(oc.n))) return authFail('bad_state');
  const code = q.get('code');
  if (!code || code.length > 200) return authFail('bad_state');
  let tokens, user;
  try {
    tokens = await exchangeToken(env, { code, redirect_uri: callbackUrl(url), code_verifier: oc.v });
    user = await fetchGitHubUser(tokens.access_token);
    if (!loginAllowed(env, user.login)) {
      console.warn('cadence sign-in refused: login not on ALLOWED_GITHUB_LOGINS');
      return authFail('not_allowed'); // no session, no token stored, no workspace touched
    }
    await deliverAuth(env, user, tokens);
  } catch (e) {
    console.error('cadence sign-in failed', safeCode(e && e.code)); // 11257: OAuth detail never logged
    return authFail(e && e.code === 'github_unreachable' ? 'github_unreachable' : 'sign_in_failed');
  }
  const session = await signToken(env.SESSION_SECRET, 'session', { uid: user.id, login: user.login, name: user.name, iat: now, exp: now + SESSION_TTL });
  const dest = setup === 'install' || setup === 'update' ? '/repositories?installed=1' : safeNext(st.next);
  return redirect(dest, [sessionCookie(session), clearOauthCookie()]);
}
