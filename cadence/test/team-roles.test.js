// KAN-148 11419 slice 1: the team-roles permission model and its test matrix (docs/design/KAN-148-team-roles.md).
// Pure model only: worker/teams.js is NOT imported by any route, so no access changes in this slice ("No access
// change now"). Every repository-authorization answer is an injected fake; no network, no GitHub, no model calls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as T from '../worker/teams.js';
import { safeCode } from '../worker/log.js';

const AT = '2026-12-28T00:00:00.000Z';
const OWNER = { uid: '1001', login: 'olive-owner' };
const REVIEWER = { uid: '2002', login: 'rex-reviewer' };
const VIEWER = { uid: '3003', login: 'vera-viewer' };
const OUTSIDER = { uid: '9009', login: 'otto-outsider' };
const A = 'acme/api', B = 'acme/web', C = 'acme/infra';
// Fake current GitHub authorization: every listed (uid, repo) pair can read; anything else cannot.
const access = (pairs) => (uid, repo) => (pairs.some(([u, r]) => u === uid && r === repo) ? 'read' : 'none');
const ALL = access([OWNER, REVIEWER, VIEWER, OUTSIDER].flatMap(p => [A, B, C].map(r => [p.uid, r])));

function unwrap(r) { assert.equal(r.ok, true, `expected ok, got ${JSON.stringify(r)}`); return r.ws; }
function team() {
  let ws = unwrap(T.createTeam({ id: 'team_aaaaaaaaaaaa', name: 'Acme', creator: OWNER, repos: [A, B], at: AT }));
  ws = unwrap(T.addMember(ws, OWNER, { ...REVIEWER, role: 'reviewer', repos: [A] }, AT));
  ws = unwrap(T.addMember(ws, OWNER, { ...VIEWER, role: 'viewer', repos: [A] }, AT));
  return ws;
}
const can = (ws, who, action, repo, repoAccess = ALL) => T.authorize(ws, who, action, { workspace_id: ws.id, repo, repoAccess });

// ---------- 1. role x action matrix (11419: owner / reviewer / viewer) ----------
const MATRIX = {
  // action: [owner, reviewer, viewer]
  'workspace.read': [1, 1, 1],
  'insights.read': [1, 1, 1],
  'review.read_sanitized': [1, 1, 1],
  'ai.status': [1, 1, 1],
  'repos.read': [1, 1, 1],
  'review.read_full': [1, 1, 0],
  'request.read': [1, 1, 0],
  'request.write': [1, 1, 0],
  'request.approve': [1, 1, 0],
  'review.run': [1, 1, 0],
  'review.decide': [1, 1, 0],
  'export.raw': [1, 1, 0],
  'events.read': [1, 1, 0],
  'inbox.read': [1, 1, 0],
  'policy.read': [1, 1, 0],
  'policy.write': [1, 0, 0],
  'repos.manage': [1, 0, 0],
  'members.manage': [1, 0, 0],
  'data.delete': [1, 0, 0],
  'workspace.delete': [1, 0, 0],
  'github.publish': [1, 0, 0],
  'fixtures.use': [0, 0, 0],
};

test('11419 matrix: the closed action set is exactly the matrix (no action without a decided row)', () => {
  assert.deepEqual([...T.ACTIONS].sort(), Object.keys(MATRIX).sort());
  assert.deepEqual([...T.ROLES], ['owner', 'reviewer', 'viewer']);
});

for (const [action, row] of Object.entries(MATRIX)) {
  test(`11419 matrix: ${action} → owner ${row[0] ? 'allow' : 'deny'}, reviewer ${row[1] ? 'allow' : 'deny'}, viewer ${row[2] ? 'allow' : 'deny'}`, () => {
    const ws = team();
    const repo = T.repoScoped(action) ? A : undefined;
    [OWNER, REVIEWER, VIEWER].forEach((who, i) => {
      const r = can(ws, who, action, repo);
      assert.equal(r.ok, !!row[i], `${who.login} ${action}: ${JSON.stringify(r)}`);
      if (!r.ok) { assert.equal(r.status, 403); assert.equal(r.code, 'role_forbidden'); }
    });
  });
}

test('11419: viewer has no raw export and no mutation of any kind', () => {
  const ws = team();
  for (const action of T.ACTIONS) if (T.MUTATIONS.has(action) || action === 'export.raw' || action === 'review.read_full') {
    assert.equal(can(ws, VIEWER, action, T.repoScoped(action) ? A : undefined).ok, false, action);
  }
  assert.ok(T.MUTATIONS.has('review.decide') && T.MUTATIONS.has('request.write') && !T.MUTATIONS.has('insights.read'));
});

test('unknown action or role fails closed', () => {
  const ws = team();
  const r = can(ws, OWNER, 'everything');
  assert.deepEqual([r.ok, r.status, r.code], [false, 403, 'role_forbidden']);
  const bad = T.addMember(ws, OWNER, { uid: '4004', login: 'x', role: 'admin', repos: [A] }, AT);
  assert.deepEqual([bad.ok, bad.status, bad.code], [false, 400, 'invalid_input']);
});

// ---------- 2. repository scope and current underlying authorization ----------
test('11419: reviewer and viewer act only within assigned repos; owner covers every team repo', () => {
  const ws = team();
  assert.equal(can(ws, REVIEWER, 'review.decide', A).ok, true);
  const r = can(ws, REVIEWER, 'review.decide', B);
  assert.deepEqual([r.ok, r.status, r.code, r.reason], [false, 404, 'not_found', 'repo_not_assigned']);
  assert.equal(can(ws, VIEWER, 'review.read_sanitized', B).ok, false);
  assert.equal(can(ws, OWNER, 'review.decide', B).ok, true);
  const c = can(ws, OWNER, 'review.decide', C); // not a team repo, even for the owner
  assert.deepEqual([c.ok, c.status, c.reason], [false, 404, 'repo_not_assigned']);
});

test('11419: a repo-scoped action without a repo is refused (no "any repo" default)', () => {
  const r = can(team(), REVIEWER, 'review.decide', undefined);
  assert.deepEqual([r.ok, r.status, r.code], [false, 400, 'invalid_input']);
});

test('11419: every role requires current underlying repo authorization (owner included)', () => {
  const ws = team();
  const none = () => 'none';
  for (const [who, action] of [[OWNER, 'review.decide'], [REVIEWER, 'export.raw'], [VIEWER, 'review.read_sanitized']]) {
    const r = can(ws, who, action, A, none);
    assert.deepEqual([r.ok, r.status, r.code], [false, 403, 'repo_access_revoked'], who.login);
  }
});

test('repo authorization fails closed: unknown answer, a throw, or no checker at all', () => {
  const ws = team();
  assert.equal(can(ws, REVIEWER, 'review.decide', A, () => 'maybe').code, 'repo_access_revoked');
  assert.equal(can(ws, REVIEWER, 'review.decide', A, () => { throw new Error('down'); }).code, 'repo_access_revoked');
  assert.equal(T.authorize(ws, REVIEWER, 'review.decide', { workspace_id: ws.id, repo: A }).code, 'repo_access_revoked');
});

test('11419 analytics: Insights scope is the member\'s assigned repos that they can still read', () => {
  let ws = team();
  ws = unwrap(T.setAssignments(ws, OWNER, VIEWER.uid, [A, B], AT));
  assert.deepEqual(T.visibleRepos(ws, VIEWER, ALL), [A, B]);
  assert.deepEqual(T.visibleRepos(ws, VIEWER, access([[VIEWER.uid, B]])), [B]);
  assert.deepEqual(T.visibleRepos(ws, OWNER, ALL), [A, B]);
  assert.deepEqual(T.visibleRepos(ws, OUTSIDER, ALL), []);
  assert.deepEqual(T.visibleRepos(ws, REVIEWER, () => { throw new Error('down'); }), []);
});

// ---------- 3. revocation ----------
test('11419 revocation: removing a member denies their next request immediately', () => {
  let ws = team();
  assert.equal(can(ws, REVIEWER, 'review.decide', A).ok, true);
  ws = unwrap(T.removeMember(ws, OWNER, REVIEWER.uid, AT));
  const r = can(ws, REVIEWER, 'review.decide', A);
  assert.deepEqual([r.ok, r.status, r.reason], [false, 404, 'not_a_member']);
});

test('11419 revocation: a downgrade and an unassignment take effect on the next check', () => {
  let ws = team();
  ws = unwrap(T.setRole(ws, OWNER, REVIEWER.uid, 'viewer', AT));
  assert.equal(can(ws, REVIEWER, 'export.raw', A).code, 'role_forbidden');
  assert.equal(can(ws, REVIEWER, 'review.read_sanitized', A).ok, true);
  ws = unwrap(T.setAssignments(ws, OWNER, REVIEWER.uid, [B], AT));
  assert.equal(can(ws, REVIEWER, 'review.read_sanitized', A).reason, 'repo_not_assigned');
});

test('11419 revocation: removing a repo from the team drops it from every assignment', () => {
  let ws = team();
  ws = unwrap(T.removeRepo(ws, OWNER, A, AT));
  assert.equal(can(ws, REVIEWER, 'review.decide', A).reason, 'repo_not_assigned');
  assert.deepEqual(T.memberOf(ws, REVIEWER).repos, []);
});

test('11419 revocation: losing GitHub access revokes without any Cadence change', () => {
  const ws = team();
  const lost = access([[OWNER.uid, A], [VIEWER.uid, A]]);
  assert.equal(can(ws, REVIEWER, 'review.decide', A, lost).code, 'repo_access_revoked');
});

// ---------- 4. jobs are re-authorized when they run, not when they are queued ----------
test('11419 jobs: a queued job is re-checked at run time against the current team and repo access', () => {
  let ws = team();
  const job = { workspace_id: ws.id, uid: REVIEWER.uid, action: 'review.run', repo: A };
  assert.equal(T.authorizeJob(ws, job, ALL).ok, true);
  ws = unwrap(T.removeMember(ws, OWNER, REVIEWER.uid, AT));
  assert.equal(T.authorizeJob(ws, job, ALL).ok, false);
  const ws2 = team();
  assert.equal(T.authorizeJob(ws2, job, () => 'none').code, 'repo_access_revoked');
  assert.equal(T.authorizeJob(ws2, { ...job, workspace_id: 'team_bbbbbbbbbbbb' }, ALL).reason, 'wrong_workspace');
});

test('jobs: the system principal (signed webhooks) may only re-run reviews on team repos', () => {
  const ws = team();
  const sys = { workspace_id: ws.id, uid: T.SYSTEM, action: 'review.run', repo: A };
  assert.equal(T.authorizeJob(ws, sys, () => 'none').ok, true, 'the installation, not a person, authorizes system work');
  assert.equal(T.authorizeJob(ws, { ...sys, repo: C }, ALL).reason, 'repo_not_assigned');
  for (const action of ['export.raw', 'review.decide', 'members.manage', 'policy.write']) {
    assert.equal(T.authorizeJob(ws, { ...sys, action }, ALL).code, 'role_forbidden', action);
  }
  assert.equal(can(ws, { uid: T.SYSTEM, login: 'system' }, 'review.run', A).ok, false, 'system is never a request principal');
});

// ---------- 5. cross-workspace denial and no implicit membership ----------
test('11419 cross-workspace: a member of one team gets not_found on another team\'s resources', () => {
  const ws = team();
  const other = unwrap(T.createTeam({ id: 'team_bbbbbbbbbbbb', name: 'Other', creator: OUTSIDER, repos: [A], at: AT }));
  const r = T.authorize(other, REVIEWER, 'review.read_sanitized', { workspace_id: other.id, repo: A, repoAccess: ALL });
  assert.deepEqual([r.ok, r.status, r.code, r.reason], [false, 404, 'not_found', 'not_a_member']);
  const x = T.authorize(ws, REVIEWER, 'review.read_sanitized', { workspace_id: other.id, repo: A, repoAccess: ALL });
  assert.deepEqual([x.ok, x.status, x.reason], [false, 404, 'wrong_workspace']);
  const missing = T.authorize(ws, OWNER, 'review.read_sanitized', { repo: A, repoAccess: ALL });
  assert.equal(missing.reason, 'wrong_workspace', 'a resource without a workspace id is never assumed local');
});

test('11419 no implicit membership: repo visibility, same login, or same org/domain grant nothing', () => {
  const ws = team();
  assert.equal(can(ws, OUTSIDER, 'review.read_sanitized', A).reason, 'not_a_member', 'reads the repo on GitHub, still not a member');
  assert.equal(can(ws, { uid: '7777', login: REVIEWER.login }, 'review.decide', A).reason, 'not_a_member', 'identity is the GitHub uid');
  assert.equal(can(ws, { uid: '7777', login: 'acme-bot', email: 'bot@acme.example' }, 'workspace.read').reason, 'not_a_member');
  assert.equal(can(ws, { uid: REVIEWER.uid, login: 'renamed-rex' }, 'review.decide', A).ok, true, 'a login rename keeps the uid membership');
  assert.equal(can(ws, null, 'workspace.read').reason, 'not_a_member');
});

test('11419 personal workspaces stay isolated: only their owner, no members, no migration', () => {
  const p = T.personalWorkspace({ id: 'ws_personal1001', owner: OWNER });
  assert.equal(T.authorize(p, OWNER, 'export.raw', { workspace_id: p.id, repo: A, repoAccess: ALL }).ok, true);
  const r = T.authorize(p, REVIEWER, 'review.read_sanitized', { workspace_id: p.id, repo: A, repoAccess: ALL });
  assert.deepEqual([r.ok, r.status, r.reason], [false, 404, 'not_a_member']);
  const add = T.addMember(p, OWNER, { ...REVIEWER, role: 'viewer', repos: [A] }, AT);
  assert.deepEqual([add.ok, add.status, add.code], [false, 409, 'personal_workspace']);
  const ws = unwrap(T.createTeam({ id: 'team_cccccccccccc', name: 'New', creator: OWNER, repos: [A], at: AT }));
  assert.deepEqual(Object.keys(ws).sort(), ['audit', 'created_at', 'id', 'kind', 'members', 'name', 'repos'], 'a team copies nothing from a personal workspace');
  assert.equal(typeof T.migratePersonal, 'undefined');
});

// ---------- 6. last-owner protection ----------
test('11419 last owner: cannot be removed, demoted, or remove themselves', () => {
  const ws = team();
  for (const r of [T.removeMember(ws, OWNER, OWNER.uid, AT), T.setRole(ws, OWNER, OWNER.uid, 'reviewer', AT)]) {
    assert.deepEqual([r.ok, r.status, r.code], [false, 409, 'last_owner']);
  }
});

test('11419 last owner: with a second owner either may step down, then the remaining one is protected', () => {
  let ws = team();
  ws = unwrap(T.setRole(ws, OWNER, REVIEWER.uid, 'owner', AT));
  ws = unwrap(T.removeMember(ws, REVIEWER, OWNER.uid, AT));
  assert.equal(T.memberOf(ws, OWNER), null);
  assert.equal(T.removeMember(ws, REVIEWER, REVIEWER.uid, AT).code, 'last_owner');
});

// ---------- 7. membership management is owner-only and validated ----------
test('membership changes are owner-only', () => {
  const ws = team();
  for (const r of [
    T.addMember(ws, REVIEWER, { uid: '4004', login: 'new-one', role: 'viewer', repos: [A] }, AT),
    T.setRole(ws, REVIEWER, VIEWER.uid, 'reviewer', AT),
    T.removeMember(ws, VIEWER, REVIEWER.uid, AT),
    T.setAssignments(ws, REVIEWER, VIEWER.uid, [A, B], AT),
    T.removeRepo(ws, REVIEWER, A, AT),
    T.addMember(ws, OUTSIDER, { uid: '4004', login: 'new-one', role: 'viewer', repos: [A] }, AT),
  ]) assert.equal(r.ok, false);
  assert.equal(T.setRole(ws, REVIEWER, VIEWER.uid, 'reviewer', AT).code, 'role_forbidden');
  assert.equal(T.addMember(ws, OUTSIDER, { uid: '4004', login: 'x', role: 'viewer', repos: [] }, AT).reason, 'not_a_member');
});

test('membership input is validated: named GitHub identity, selected team repos, no duplicates, a cap', () => {
  const ws = team();
  const bad = [
    { uid: 'abc', login: 'ok-login', role: 'viewer', repos: [A] },
    { uid: '4004', login: '-bad-', role: 'viewer', repos: [A] },
    { uid: '4004', login: 'ok-login', role: 'viewer', repos: [C] },
    { uid: '4004', login: 'ok-login', role: 'viewer', repos: 'acme/api' },
  ];
  for (const m of bad) assert.equal(T.addMember(ws, OWNER, m, AT).code, 'invalid_input', JSON.stringify(m));
  assert.equal(T.addMember(ws, OWNER, { ...REVIEWER, role: 'viewer', repos: [A] }, AT).code, 'conflict');
  let big = ws;
  for (let i = 0; big.members.length < T.MEMBER_CAP; i++) big = unwrap(T.addMember(big, OWNER, { uid: String(5000 + i), login: `m${i}`, role: 'viewer', repos: [] }, AT));
  assert.equal(T.addMember(big, OWNER, { uid: '6000', login: 'one-more', role: 'viewer', repos: [] }, AT).code, 'limit_reached');
});

test('11419 selected repos: only the owner adds a repo; it is not assigned to anyone until the owner says so', () => {
  let ws = team();
  assert.equal(T.addRepo(ws, REVIEWER, C, AT).code, 'role_forbidden');
  assert.equal(T.addRepo(ws, OWNER, 'not a repo', AT).code, 'invalid_input');
  assert.equal(T.addRepo(ws, OWNER, A, AT).code, 'conflict');
  ws = unwrap(T.addRepo(ws, OWNER, C, AT));
  assert.equal(can(ws, OWNER, 'review.decide', C).ok, true);
  assert.equal(can(ws, REVIEWER, 'review.decide', C).reason, 'repo_not_assigned');
  assert.deepEqual(ws.audit.at(-1), { type: 'repo.added', at: AT, by_uid: OWNER.uid, by_login: OWNER.login, repo: C });
  assert.equal(T.removeRepo(ws, OWNER, 'acme/nope', AT).code, 'repo_not_found');
});

test('model functions never mutate their input workspace', () => {
  const ws = team();
  const before = JSON.stringify(ws);
  T.addMember(ws, OWNER, { uid: '4004', login: 'new-one', role: 'viewer', repos: [A] }, AT);
  T.setRole(ws, OWNER, REVIEWER.uid, 'viewer', AT);
  T.removeMember(ws, OWNER, VIEWER.uid, AT);
  T.removeRepo(ws, OWNER, A, AT);
  assert.equal(JSON.stringify(ws), before);
});

// ---------- 8. audit attribution ----------
test('11419 audit: every membership change records who did it (uid and login), to whom, and when', () => {
  let ws = team();
  ws = unwrap(T.setRole(ws, OWNER, VIEWER.uid, 'reviewer', '2026-12-28T01:00:00.000Z'));
  ws = unwrap(T.removeMember(ws, OWNER, VIEWER.uid, '2026-12-28T02:00:00.000Z'));
  const types = ws.audit.map(e => e.type);
  assert.deepEqual(types, ['team.created', 'member.added', 'member.added', 'member.role_changed', 'member.removed']);
  for (const e of ws.audit) {
    assert.equal(e.by_uid, OWNER.uid); assert.equal(e.by_login, OWNER.login); assert.match(e.at, /^2026-12-28T/);
  }
  assert.deepEqual(ws.audit[3], { type: 'member.role_changed', at: '2026-12-28T01:00:00.000Z', by_uid: OWNER.uid, by_login: OWNER.login, target_uid: VIEWER.uid, from: 'viewer', to: 'reviewer' });
  assert.equal(ws.audit[4].target_uid, VIEWER.uid);
});

test('audit: refused changes leave no entry, and the audit is capped (newest kept)', () => {
  const ws = team();
  const n = ws.audit.length;
  T.removeMember(ws, REVIEWER, VIEWER.uid, AT);
  assert.equal(ws.audit.length, n);
  let w = ws;
  for (let i = 0; i < T.AUDIT_CAP + 5; i++) w = unwrap(T.setRole(w, OWNER, VIEWER.uid, i % 2 ? 'viewer' : 'reviewer', `2026-12-28T00:00:${String(i % 60).padStart(2, '0')}.000Z`));
  assert.equal(w.audit.length, T.AUDIT_CAP);
  assert.equal(w.audit.at(-1).to, (T.AUDIT_CAP + 4) % 2 ? 'viewer' : 'reviewer');
});

// ---------- 9. every existing URL is mapped to an action (enforcement coverage for slice 2) ----------
function routeSamples() {
  const src = ['../worker/domain.js', '../worker/ai/routes.js'].map(f => readFileSync(new URL(f, import.meta.url), 'utf8')).join('\n');
  const out = [];
  for (const m of src.matchAll(/\[\s*'(GET|POST|PUT|DELETE)',\s*\/\^(.+?)\$\//g)) {
    const path = m[2].replace(/\(\[\^\/\]\+\)/g, 'x').replace(/\\\//g, '/').replace(/\\\./g, '.');
    out.push([m[1], path]);
  }
  // Routes dispatched outside the domain table (worker/github.js, worker/publish.js, worker/comments.js).
  out.push(['GET', '/api/github/installations'], ['POST', '/api/github/repos'], ['GET', '/api/inbox'], ['POST', '/api/inbox/refresh'],
    ['GET', '/api/reviews/x/github-check/preview'], ['POST', '/api/reviews/x/github-check'],
    ['GET', '/api/reviews/x/github-comments/preview'], ['POST', '/api/reviews/x/github-comments']);
  return out;
}

test('11419 enforcement coverage: every API route the worker serves maps to exactly one decided action', () => {
  const samples = routeSamples();
  assert.ok(samples.length >= 40, `found ${samples.length} routes`);
  for (const [method, path] of samples) {
    const a = T.actionFor(method, path);
    assert.ok(a && T.ACTIONS.has(a.action), `${method} ${path} has no action`);
  }
  assert.equal(T.actionFor('GET', '/api/not-a-route'), null, 'unknown routes are not silently allowed');
});

test('11419 enforcement coverage: exports, diffs and mutations map to the restricted actions', () => {
  const expect = [
    ['GET', '/api/reviews/x/export', 'export.raw'], ['GET', '/api/reviews/x/export.json', 'export.raw'], ['GET', '/api/reviews/x/diff', 'export.raw'],
    ['GET', '/api/reviews/x', 'review.read_sanitized'], ['GET', '/api/insights', 'insights.read'],
    ['PUT', '/api/reviews/x/items/c1', 'review.decide'], ['POST', '/api/reviews/x/evidence', 'review.decide'],
    ['POST', '/api/requests/x/approve', 'request.approve'], ['POST', '/api/requests', 'request.write'],
    ['PUT', '/api/policies/acme/api', 'policy.write'], ['PUT', '/api/policies/acme/api/severity', 'policy.write'],
    ['DELETE', '/api/reviews/x', 'data.delete'], ['POST', '/api/workspace/reset', 'workspace.delete'],
    ['POST', '/api/reviews/x/ai', 'review.run'], ['POST', '/api/requests/x/links/y/rereview', 'review.run'],
    ['POST', '/api/reviews/x/github-check', 'github.publish'], ['POST', '/api/fixtures/seed', 'fixtures.use'],
  ];
  for (const [m, p, action] of expect) assert.equal(T.actionFor(m, p)?.action, action, `${m} ${p}`);
});

test('every refusal code and reason the model returns is in the closed log-code set', () => {
  for (const c of ['role_forbidden', 'not_found', 'not_a_member', 'repo_not_assigned', 'wrong_workspace', 'repo_access_revoked',
    'last_owner', 'personal_workspace', 'invalid_input', 'conflict', 'limit_reached']) assert.equal(safeCode(c), c, c);
});
