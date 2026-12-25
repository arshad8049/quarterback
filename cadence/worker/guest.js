// Quarterback Cadence — guest (anonymous) workspaces under senior ruling E (KAN-131 comment 11175):
// "Require GitHub sign-in before saving customer data on the server. Verify account and repo access on each
// protected operation. Keep anonymous demos isolated, disposable and synthetic. No automatic adoption of
// anonymous records."
// A guest workspace is a demo: it works on fixture (sample) PRs only, never reads real GitHub data, and is
// deleted after 24 hours without a write. Signing in opens a different Durable Object and copies nothing.
import { errorBody, parsePrUrl } from './domain.js';

export const SIGN_IN_REQUIRED_MESSAGE = 'Sign in with GitHub to review real repositories. Guest demos use sample data only.';
export const DEMO_LABEL = 'Demo workspace — sample data, deleted after 24 hours of inactivity';
// KAN-146: production has no fixtures, so its guests are not a sample-data demo.
export const PROD_GUEST_LABEL = 'Guest workspace — sign in with GitHub to review your repositories. Deleted after 24 hours of inactivity.';
export const GUEST_TTL_HOURS = 24;
export const GUEST_TTL_MS = GUEST_TTL_HOURS * 3600 * 1000;
export const GUEST_TTL_KEY = 'guest_expires_at'; // DO storage: ms timestamp; present only in guest workspaces

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
export const signInRequired = () => ({ status: 401, json: errorBody('sign_in_required', SIGN_IN_REQUIRED_MESSAGE) });
export const signInRequiredError = () => ({ code: 'sign_in_required', message: SIGN_IN_REQUIRED_MESSAGE });

const isRealPrUrl = url => { const p = parsePrUrl(url); return !!p && p.kind === 'github'; };
function linkOf(state, reqId, linkId) {
  const q = state.requests.find(x => x.id === reqId);
  return (q && q.links.find(l => l.id === linkId)) || null;
}

// Pure: a 401 sign_in_required response description when a guest request would read real GitHub data
// (and so start a GitHub fetch), else null. Inbox refreshes without a repo_id skip real repos instead
// (see refreshInbox opts.guest). Everything else a guest does stays inside the demo workspace.
export function guestGate(state, { method, path, body }) {
  if (method !== 'POST') return null;
  if (path === '/api/repos') return signInRequired(); // every manual repo is validated on api.github.com
  if (path === '/api/imports' || /^\/api\/requests\/[^/]+\/links$/.test(path)) return isObj(body) && isRealPrUrl(body.pr_url) ? signInRequired() : null;
  if (path === '/api/reviews') {
    const l = isObj(body) ? linkOf(state, body.request_id, body.link_id) : null;
    return l && l.source !== 'fixture' ? signInRequired() : null;
  }
  let m = path.match(/^\/api\/requests\/([^/]+)\/links\/([^/]+)\/rereview$/);
  if (m) {
    const l = linkOf(state, m[1], m[2]);
    return l && l.source !== 'fixture' ? signInRequired() : null;
  }
  if (path === '/api/inbox/refresh' && isObj(body) && body.repo_id != null) {
    const r = state.repos.find(x => x.id === String(body.repo_id));
    return r && r.source !== 'fixture' ? signInRequired() : null;
  }
  return null;
}
