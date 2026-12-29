// KAN-148 11419 slice 1: team-roles permission model (docs/design/KAN-148-team-roles.md). Pure and storage-agnostic.
// NOT imported by any route, job, export or analytics path yet: "No access change now". Every function returns
// { ok: true, ... } or { ok: false, status, code, reason? } and never mutates its input. Identity is the GitHub uid.

export const ROLES = Object.freeze(['owner', 'reviewer', 'viewer']);
export const SYSTEM = 'system'; // signed-webhook work; never a member (member uids are digits)
export const MEMBER_CAP = 25;
export const REPO_CAP = 50;
export const AUDIT_CAP = 200;

const O = 'owner', R = 'reviewer', V = 'viewer';
// action -> [roles allowed, repo-scoped?]. The closed set; an action missing here is refused.
const TABLE = {
  'workspace.read': [[O, R, V], false],
  'repos.read': [[O, R, V], false],
  'ai.status': [[O, R, V], false],
  'insights.read': [[O, R, V], false],
  'review.read_sanitized': [[O, R, V], true],
  'review.read_full': [[O, R], true],
  'request.read': [[O, R], true],
  'request.write': [[O, R], true],
  'request.approve': [[O, R], true],
  'review.run': [[O, R], true],
  'review.decide': [[O, R], true],
  'export.raw': [[O, R], true],
  'events.read': [[O, R], false],
  'inbox.read': [[O, R], false],
  'policy.read': [[O, R], false],
  'policy.write': [[O], true],
  'repos.manage': [[O], false],
  'members.manage': [[O], false],
  'data.delete': [[O], true],
  'workspace.delete': [[O], false],
  'github.publish': [[O], true],
  'fixtures.use': [[], false],
};
export const ACTIONS = new Set(Object.keys(TABLE));
export const MUTATIONS = new Set(['request.write', 'request.approve', 'review.run', 'review.decide', 'policy.write', 'repos.manage',
  'members.manage', 'data.delete', 'workspace.delete', 'github.publish', 'fixtures.use']);
export const repoScoped = action => !!(Object.prototype.hasOwnProperty.call(TABLE, action) && TABLE[action][1]);

const UID_RE = /^[1-9]\d{0,19}$/;
const LOGIN_RE = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
const REPO_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9._-]{1,100}$/;
const TEAM_ID_RE = /^team_[a-z2-7]{12}$/;
const READ_LEVELS = new Set(['read', 'write', 'admin']);

const deny = (status, code, reason) => (reason ? { ok: false, status, code, reason } : { ok: false, status, code });
const notFound = reason => deny(404, 'not_found', reason);
const invalid = () => deny(400, 'invalid_input');
const okWs = ws => ({ ok: true, ws });
const uidOf = p => (p && typeof p.uid === 'string' ? p.uid : null);
const isTeam = ws => !!(ws && ws.kind === 'team' && Array.isArray(ws.members));
const isPersonal = ws => !!(ws && ws.kind === 'personal');

export function memberOf(ws, principal) {
  const uid = uidOf(principal);
  if (!isTeam(ws) || !uid || uid === SYSTEM) return null;
  return ws.members.find(m => m.uid === uid) || null;
}
const scopeOf = (ws, m) => (m.role === O ? [...ws.repos] : m.repos.filter(r => ws.repos.includes(r)));
function canRead(repoAccess, uid, repo) {
  if (typeof repoAccess !== 'function') return false;
  try { return READ_LEVELS.has(repoAccess(uid, repo)); } catch { return false; }
}

export function authorize(ws, principal, action, ctx = {}) {
  const uid = uidOf(principal);
  if (isPersonal(ws)) {
    if (!uid || uid !== ws.owner_uid) return notFound('not_a_member');
    if (ctx.workspace_id !== ws.id) return notFound('wrong_workspace');
    return { ok: true, role: O };
  }
  const m = memberOf(ws, principal);
  if (!m) return notFound('not_a_member');
  if (ctx.workspace_id !== ws.id) return notFound('wrong_workspace');
  const row = Object.prototype.hasOwnProperty.call(TABLE, action) ? TABLE[action] : null;
  if (!row || !row[0].includes(m.role)) return deny(403, 'role_forbidden');
  if (!row[1]) return { ok: true, role: m.role };
  const repo = ctx.repo;
  if (typeof repo !== 'string' || !repo) return invalid();
  if (!scopeOf(ws, m).includes(repo)) return notFound('repo_not_assigned');
  if (!canRead(ctx.repoAccess, m.uid, repo)) return deny(403, 'repo_access_revoked');
  return { ok: true, role: m.role, repo };
}

// Jobs are authorized when they run. The system principal (signed webhooks, authorized by the App installation)
// may only re-run reviews on current team repos.
export function authorizeJob(ws, job, repoAccess) {
  if (!job || typeof job !== 'object') return invalid();
  if (job.uid === SYSTEM) {
    if (!isTeam(ws)) return notFound('not_a_member');
    if (job.workspace_id !== ws.id) return notFound('wrong_workspace');
    if (job.action !== 'review.run') return deny(403, 'role_forbidden');
    if (typeof job.repo !== 'string' || !ws.repos.includes(job.repo)) return notFound('repo_not_assigned');
    return { ok: true, role: SYSTEM, repo: job.repo };
  }
  return authorize(ws, { uid: job.uid }, job.action, { workspace_id: job.workspace_id, repo: job.repo, repoAccess });
}

// Analytics scope: the member's repos they can still read on GitHub right now.
export function visibleRepos(ws, principal, repoAccess) {
  const m = memberOf(ws, principal);
  if (!m) return [];
  return scopeOf(ws, m).filter(r => canRead(repoAccess, m.uid, r));
}

// ---------- workspaces ----------
export function personalWorkspace({ id, owner }) {
  return { id, kind: 'personal', owner_uid: owner.uid, owner_login: owner.login };
}

const validIdentity = p => !!(p && typeof p.uid === 'string' && UID_RE.test(p.uid) && typeof p.login === 'string' && LOGIN_RE.test(p.login));
const entry = (actor, type, at, extra) => ({ type, at, by_uid: actor.uid, by_login: String(actor.login || '').slice(0, 39), ...extra });
const withAudit = (ws, e) => { const audit = [...ws.audit, e]; return audit.length > AUDIT_CAP ? audit.slice(audit.length - AUDIT_CAP) : audit; };

export function createTeam({ id, name, creator, repos, at }) {
  if (typeof id !== 'string' || !TEAM_ID_RE.test(id)) return invalid();
  if (typeof name !== 'string' || !name.trim() || name.length > 100) return invalid();
  if (!validIdentity(creator)) return invalid();
  if (!Array.isArray(repos) || repos.length > REPO_CAP || !repos.every(r => typeof r === 'string' && REPO_RE.test(r)) || new Set(repos).size !== repos.length) return invalid();
  const owner = { uid: creator.uid, login: creator.login, role: O, repos: [], added_at: at, added_by: creator.uid };
  const ws = { id, kind: 'team', name: name.trim(), created_at: at, repos: [...repos], members: [owner], audit: [] };
  return okWs({ ...ws, audit: [entry(creator, 'team.created', at, { name: ws.name, repos: [...repos] })] });
}

// Owner-only gate for every membership/repo change.
function manage(ws, actor, action) {
  if (isPersonal(ws)) return deny(409, 'personal_workspace');
  if (!isTeam(ws)) return invalid();
  return authorize(ws, actor, action, { workspace_id: ws.id });
}
const validAssignment = (ws, repos) => Array.isArray(repos) && repos.every(r => typeof r === 'string' && ws.repos.includes(r));
const owners = ws => ws.members.filter(m => m.role === O).length;

export function addMember(ws, actor, member, at) {
  const g = manage(ws, actor, 'members.manage'); if (!g.ok) return g;
  if (!validIdentity(member) || !ROLES.includes(member.role) || !validAssignment(ws, member.repos)) return invalid();
  if (ws.members.some(m => m.uid === member.uid)) return deny(409, 'conflict');
  if (ws.members.length >= MEMBER_CAP) return deny(409, 'limit_reached');
  const repos = [...new Set(member.repos)];
  const m = { uid: member.uid, login: member.login, role: member.role, repos, added_at: at, added_by: actor.uid };
  return okWs({ ...ws, members: [...ws.members, m], audit: withAudit(ws, entry(actor, 'member.added', at, { target_uid: m.uid, role: m.role, repos })) });
}

export function setRole(ws, actor, uid, role, at) {
  const g = manage(ws, actor, 'members.manage'); if (!g.ok) return g;
  if (!ROLES.includes(role)) return invalid();
  const t = ws.members.find(m => m.uid === uid);
  if (!t) return notFound('not_a_member');
  if (t.role === role) return okWs(ws);
  if (t.role === O && owners(ws) === 1) return deny(409, 'last_owner');
  return okWs({ ...ws, members: ws.members.map(m => (m === t ? { ...m, role } : m)),
    audit: withAudit(ws, entry(actor, 'member.role_changed', at, { target_uid: uid, from: t.role, to: role })) });
}

export function removeMember(ws, actor, uid, at) {
  const g = manage(ws, actor, 'members.manage'); if (!g.ok) return g;
  const t = ws.members.find(m => m.uid === uid);
  if (!t) return notFound('not_a_member');
  if (t.role === O && owners(ws) === 1) return deny(409, 'last_owner');
  return okWs({ ...ws, members: ws.members.filter(m => m !== t), audit: withAudit(ws, entry(actor, 'member.removed', at, { target_uid: uid, role: t.role })) });
}

export function setAssignments(ws, actor, uid, repos, at) {
  const g = manage(ws, actor, 'members.manage'); if (!g.ok) return g;
  if (!validAssignment(ws, repos)) return invalid();
  const t = ws.members.find(m => m.uid === uid);
  if (!t) return notFound('not_a_member');
  const next = [...new Set(repos)];
  return okWs({ ...ws, members: ws.members.map(m => (m === t ? { ...m, repos: next } : m)),
    audit: withAudit(ws, entry(actor, 'member.repos_changed', at, { target_uid: uid, repos: next })) });
}

export function addRepo(ws, actor, repo, at) {
  const g = manage(ws, actor, 'repos.manage'); if (!g.ok) return g;
  if (typeof repo !== 'string' || !REPO_RE.test(repo)) return invalid();
  if (ws.repos.includes(repo)) return deny(409, 'conflict');
  if (ws.repos.length >= REPO_CAP) return deny(409, 'limit_reached');
  return okWs({ ...ws, repos: [...ws.repos, repo], audit: withAudit(ws, entry(actor, 'repo.added', at, { repo })) });
}

export function removeRepo(ws, actor, repo, at) {
  const g = manage(ws, actor, 'repos.manage'); if (!g.ok) return g;
  if (!ws.repos.includes(repo)) return deny(404, 'repo_not_found');
  return okWs({ ...ws, repos: ws.repos.filter(r => r !== repo), members: ws.members.map(m => ({ ...m, repos: m.repos.filter(r => r !== repo) })),
    audit: withAudit(ws, entry(actor, 'repo.removed', at, { repo })) });
}

// ---------- URL -> action (the enforcement slice calls authorize for each) ----------
// scope: 'repo' = one record's repo; 'list' = filter records to visibleRepos; 'workspace' = no repo.
const ROUTE_ACTIONS = [
  ['GET', /^\/api\/session$/, 'workspace.read', 'workspace'],
  ['GET', /^\/api\/overview$/, 'workspace.read', 'list'],
  ['GET', /^\/api\/repos$/, 'repos.read', 'list'],
  ['POST', /^\/api\/repos$/, 'repos.manage', 'workspace'],
  ['DELETE', /^\/api\/repos\/[^/]+$/, 'repos.manage', 'workspace'],
  ['GET', /^\/api\/requests$/, 'request.read', 'list'],
  ['POST', /^\/api\/requests$/, 'request.write', 'repo'],
  ['POST', /^\/api\/requests\/draft$/, 'request.write', 'repo'],
  ['GET', /^\/api\/requests\/[^/]+$/, 'request.read', 'repo'],
  ['POST', /^\/api\/requests\/[^/]+\/versions$/, 'request.write', 'repo'],
  ['POST', /^\/api\/requests\/[^/]+\/approve$/, 'request.approve', 'repo'],
  ['POST', /^\/api\/requests\/[^/]+\/retro-link$/, 'request.write', 'repo'],
  ['POST', /^\/api\/requests\/[^/]+\/links\/[^/]+\/rereview$/, 'review.run', 'repo'],
  ['POST', /^\/api\/requests\/[^/]+\/links$/, 'request.write', 'repo'],
  ['POST', /^\/api\/imports$/, 'request.write', 'repo'],
  ['GET', /^\/api\/reviews$/, 'review.read_sanitized', 'list'],
  ['GET', /^\/api\/events$/, 'events.read', 'list'],
  ['POST', /^\/api\/reviews$/, 'review.run', 'repo'],
  ['GET', /^\/api\/reviews\/[^/]+$/, 'review.read_sanitized', 'repo'],
  ['DELETE', /^\/api\/reviews\/[^/]+$/, 'data.delete', 'repo'],
  ['GET', /^\/api\/insights$/, 'insights.read', 'list'],
  ['GET', /^\/api\/policies$/, 'policy.read', 'list'],
  ['PUT', /^\/api\/policies\/[^/]+\/[^/]+(?:\/severity)?$/, 'policy.write', 'repo'],
  ['GET', /^\/api\/reviews\/[^/]+\/(?:diff|export|export\.json)$/, 'export.raw', 'repo'],
  ['PUT', /^\/api\/reviews\/[^/]+\/items\/[^/]+$/, 'review.decide', 'repo'],
  ['POST', /^\/api\/reviews\/[^/]+\/evidence$/, 'review.decide', 'repo'],
  ['POST', /^\/api\/reviews\/[^/]+\/ai$/, 'review.run', 'repo'],
  ['GET', /^\/api\/ai$/, 'ai.status', 'workspace'],
  ['POST', /^\/api\/fixtures\/(?:seed|push)$/, 'fixtures.use', 'workspace'],
  ['POST', /^\/api\/workspace\/reset$/, 'workspace.delete', 'workspace'],
  ['GET', /^\/api\/github\/installations$/, 'repos.manage', 'workspace'],
  ['POST', /^\/api\/github\/repos$/, 'repos.manage', 'workspace'],
  ['GET', /^\/api\/inbox$/, 'inbox.read', 'list'],
  ['POST', /^\/api\/inbox\/refresh$/, 'inbox.read', 'list'],
  [null, /^\/api\/reviews\/[^/]+\/github-(?:check|comments)(?:\/preview)?$/, 'github.publish', 'repo'],
];

export function actionFor(method, path) {
  for (const [m, re, action, scope] of ROUTE_ACTIONS) if ((m === null || m === method) && re.test(path)) return { action, scope };
  return null;
}
