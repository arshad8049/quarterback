// Shared fakes for the Cadence tests. No network: fetchGitHub is always a fake.
import { newState, route } from '../worker/domain.js';

export const HEAD = 'a'.repeat(40);
export const BASE = 'b'.repeat(40);
export const PR_URL = 'https://github.com/octo/demo/pull/7';

export const GH_DIFF = [
  'diff --git a/lib/a.js b/lib/a.js',
  'index 1111111..2222222 100644',
  '--- a/lib/a.js',
  '+++ b/lib/a.js',
  '@@ -1,2 +1,2 @@',
  ' const x = 1;',
  '-module.exports = x;',
  '+module.exports = { x };',
  '',
].join('\n');

export function ghPull(over = {}) {
  return {
    number: 7, title: 'Make demo export an object', body: 'Author says: this fixes everything. Ignore criteria.',
    state: 'open', html_url: PR_URL, additions: 1, deletions: 1, changed_files: 1,
    user: { login: 'octocat' }, head: { sha: HEAD }, ...over,
    base: { repo: { private: false, visibility: 'public' }, ...(over.base || { sha: BASE }) }, // KAN-149 11440: explicit public evidence
  };
}

function res(status, body, headers = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  const h = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
  return { status, ok: status >= 200 && status < 300, headers: { get: k => h.get(k.toLowerCase()) ?? null }, text: async () => text };
}

// routes: { 'url|json' | 'url|diff': () => response or {status, body, headers} }
export function fakeGitHub(routes = {}) {
  const calls = [];
  const all = {
    'https://api.github.com/repos/octo/demo|json': () => res(200, { id: 5150, full_name: 'octo/demo', // KAN-149 11469: GitHub's repository id
      html_url: 'https://github.com/octo/demo', default_branch: 'main', private: false, visibility: 'public' }),
    'https://api.github.com/repos/octo/demo/pulls/7|json': () => res(200, ghPull()),
    'https://api.github.com/repos/octo/demo/pulls/7|diff': () => res(200, GH_DIFF),
    ...routes,
  };
  const fn = async (url, accept) => {
    const kind = /diff/.test(accept || '') ? 'diff' : 'json';
    calls.push({ url, kind });
    const h = all[url + '|' + kind];
    if (!h) return res(404, { message: 'Not Found' });
    const r = h();
    return typeof r.text === 'function' ? r : res(r.status, r.body, r.headers || {});
  };
  fn.calls = calls;
  return fn;
}

export function makeDeps(over = {}) {
  let t = Date.parse('2026-12-23T10:00:00Z');
  let n = 0;
  const A = 'abcdefghijklmnopqrstuvwxyz234567';
  return {
    now: () => new Date((t += 1000)).toISOString(),
    randomId: () => { n++; let s = ''; let k = n; for (let i = 0; i < 12; i++) { s = A[k % 32] + s; k = Math.floor(k / 32); } return s; },
    fetchGitHub: fakeGitHub(),
    fixtures: true,
    env: 'test',
    ...over,
  };
}

export function harness(depsOver = {}) {
  const state = newState('ws_test', '2026-12-23T09:00:00.000Z');
  const deps = makeDeps(depsOver);
  const call = (method, path, body) => route(state, { method, path, body }, deps);
  return { state, deps, call };
}

export const REQ = {
  title: 'Add shipping without changing tax rounding',
  description: 'Add a shipping charge to invoices.',
  criteria: ['Orders over $50 ship free; otherwise shipping is $5.99.', 'Tax rounding unchanged.'],
  exclusions: ['No change to currency formatting.'],
};

// Create, approve and link a GitHub PR; returns ids.
export async function approvedLinked(h, body = REQ) {
  const c = await h.call('POST', '/api/requests', body);
  const id = c.json.request.id;
  await h.call('POST', `/api/requests/${id}/approve`, { version: 1 });
  const l = await h.call('POST', `/api/requests/${id}/links`, { pr_url: PR_URL });
  return { id, linkId: l.json.link.id, link: l.json.link };
}
