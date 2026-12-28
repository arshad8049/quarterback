// KAN-152 D3 slice 1 (owner 11418, senior KAN-141 11416/11349): Cadence's verification side of the trusted runner.
// Design: cadence/docs/TRUSTED-RUNNER.md. Pure: no I/O, no network, no storage. Randomness only in newRunId.
// NOT WIRED: no route, Durable Object or alarm imports this module (test/trusted-runner.test.js enforces it). No
// live infrastructure, key or runner exists; 11418 authorizes none.
//
// Trust model in one paragraph. Cadence issues the run ID and records what it dispatched (request digest, repo, PR,
// base, head, patch digest, check plan). A separate trusted controller (QB-operated) runs the job in a disposable
// Linux x86_64 VM that holds no signing key, GitHub credential or outbound access, observes the checks, and signs an
// attestation with its Ed25519 key. Cadence holds only public keys. On receipt Cadence verifies, in order: size,
// envelope shape, algorithm, key identity, signature, payload shape, controller identity, run ID (Cadence-issued and
// not yet consumed), freshness, and binding — every identifier compared both to the dispatch record and to what
// Cadence itself observes now (head/base from GitHub, patch digest from the diff Cadence fetched). The attestation's
// own values never authenticate themselves (11349).
export const ATTESTATION_SCHEMA = 'cadence-runner-attestation/1';
export const ALG = 'Ed25519';
export const TRUST_ATTESTED = 'runner-attested';
export const ATTESTED_LABEL = 'Attested by a QB runner — executed check';
export const TRUST_REJECTED = 'unverified';
export const REJECTED_LABEL = 'Runner result rejected — unverified';
export const LIMITS = Object.freeze({ maxBytes: 64 * 1024, maxChecks: 50, maxDetail: 500, maxTtlSec: 900, skewSec: 60, dispatchTtlSec: 1800 });
export const RUNNER_PROFILE = Object.freeze({ kind: 'ephemeral-vm', os: 'linux', arch: 'x86_64' });
export const CHECK_STATUSES = Object.freeze(['passed', 'failed', 'error', 'skipped', 'not-run']);
// Closed set (also in worker/log.js CODES).
export const CODES = Object.freeze(['runner_too_large', 'runner_malformed', 'runner_unsigned', 'runner_unknown_identity', 'runner_bad_signature',
  'runner_run_unknown', 'runner_replay', 'runner_stale', 'runner_binding_mismatch']);

const enc = new TextEncoder();
const HEX40 = /^[0-9a-f]{40}$/;
const SHA256 = /^sha256:[0-9a-f]{64}$/;
const RUN_ID = /^run_[a-z2-7]{26}$/;
const IDENT = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const B64U = /^[A-Za-z0-9_-]+$/;
const BINDING = ['request_digest', 'repo', 'pr', 'base_sha', 'head_sha', 'patch_sha256'];

const rejectWith = (code, problem, extra = {}) => ({ ok: false, code, problem, consume: null, ...extra });
const isInt = (v, min = 0) => Number.isSafeInteger(v) && v >= min;
const isStr = (v, re) => typeof v === 'string' && re.test(v);

// Own keys only, exact set: a JSON-parsed "__proto__", "constructor" or "toString" is an own key and is refused, and
// an inherited property can never satisfy a required field (lesson from senior 11283 on #97).
function exactShape(o, required, optional = []) {
  if (o === null || typeof o !== 'object' || Array.isArray(o)) return false;
  const proto = Object.getPrototypeOf(o);
  if (proto !== Object.prototype && proto !== null) return false;
  const keys = Object.keys(o);
  const allowed = new Set([...required, ...optional]);
  if (keys.some((k) => !allowed.has(k))) return false;
  return required.every((k) => Object.prototype.hasOwnProperty.call(o, k));
}

function unb64u(s) {
  if (typeof s !== 'string' || !B64U.test(s)) return null;
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch { return null; }
}

// ---------- dispatch side (Cadence issues the run ID and records the binding it computed itself) ----------
const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
export function newRunId(rand = (n) => crypto.getRandomValues(new Uint8Array(n))) {
  const bytes = rand(26);
  return 'run_' + Array.from(bytes, (b) => B32[b & 31]).join('');
}

// All binding values come from Cadence: request digest of the approved version, repo/PR/base/head from its own
// GitHub read, patch digest from the diff Cadence fetched. plan: [{id, criterion_id}] — the only checks a result may
// report, and (senior 11439 Q5) the complete set a result must report, each exactly once, before a criterion can pass.
export function newDispatch({ runId, requestDigest, repo, pr, baseSha, headSha, patchSha256, controllerId, plan, now, ttlSec = LIMITS.dispatchTtlSec }) {
  const checks = (plan || []).map(({ id, criterion_id }) => ({ id, criterion_id: criterion_id ?? null }));
  if (new Set(checks.map((c) => c.id)).size !== checks.length) throw new Error('A dispatch plan lists a check more than once.');
  return {
    run_id: runId, request_digest: requestDigest, repo, pr, base_sha: baseSha, head_sha: headSha, patch_sha256: patchSha256,
    controller_id: controllerId, plan: checks, dispatched_at: now, expires_at: now + ttlSec,
  };
}

// ---------- payload shape ----------
const PAYLOAD_KEYS = ['run_id', 'controller_id', 'runner', 'request_digest', 'repo', 'pr', 'base_sha', 'head_sha', 'patch_sha256', 'tool', 'issued_at', 'expires_at', 'checks'];
const CHECK_KEYS = ['id', 'criterion_id', 'status', 'exit_code', 'duration_ms', 'detail'];

function payloadProblem(p) {
  if (!exactShape(p, PAYLOAD_KEYS)) return ['runner_malformed', 'The attestation payload has missing or unexpected fields.'];
  if (!isStr(p.run_id, RUN_ID)) return ['runner_malformed', 'The run ID is not a Cadence run ID.'];
  if (!isStr(p.controller_id, IDENT)) return ['runner_malformed', 'The controller ID is not valid.'];
  if (!exactShape(p.runner, ['kind', 'os', 'arch', 'image_digest', 'vm_id'])) return ['runner_malformed', 'The runner description has missing or unexpected fields.'];
  if (p.runner.kind !== RUNNER_PROFILE.kind || p.runner.os !== RUNNER_PROFILE.os || p.runner.arch !== RUNNER_PROFILE.arch) return ['runner_malformed', 'Only a disposable Linux x86_64 VM is an accepted runner.'];
  if (!isStr(p.runner.image_digest, SHA256) || !isStr(p.runner.vm_id, IDENT)) return ['runner_malformed', 'The runner image digest or VM ID is not valid.'];
  if (!isStr(p.request_digest, SHA256) || !isStr(p.patch_sha256, SHA256)) return ['runner_malformed', 'The request or patch digest is not a sha256 digest.'];
  if (!isStr(p.repo, REPO) || !isInt(p.pr, 1)) return ['runner_malformed', 'The repository or pull request number is not valid.'];
  if (!isStr(p.base_sha, HEX40) || !isStr(p.head_sha, HEX40)) return ['runner_malformed', 'The base or head is not a full commit SHA.'];
  if (!exactShape(p.tool, ['name', 'version']) || !isStr(p.tool.name, IDENT) || typeof p.tool.version !== 'string' || p.tool.version.length < 1 || p.tool.version.length > 64) return ['runner_malformed', 'The tool name or version is not valid.'];
  if (!isInt(p.issued_at, 1) || !isInt(p.expires_at, 1)) return ['runner_malformed', 'The issue or expiry time is not a whole number of seconds.'];
  if (!Array.isArray(p.checks)) return ['runner_malformed', 'The checks are not a list.'];
  if (p.checks.length > LIMITS.maxChecks) return ['runner_too_large', `The attestation lists more than ${LIMITS.maxChecks} checks.`];
  const ids = new Set();
  for (const c of p.checks) {
    if (!exactShape(c, CHECK_KEYS)) return ['runner_malformed', 'A check has missing or unexpected fields.'];
    if (!isStr(c.id, IDENT) || (c.criterion_id !== null && !isStr(c.criterion_id, IDENT))) return ['runner_malformed', 'A check or criterion ID is not valid.'];
    if (!CHECK_STATUSES.includes(c.status)) return ['runner_malformed', 'A check has an unknown status.'];
    if (!(c.exit_code === null || Number.isSafeInteger(c.exit_code)) || !isInt(c.duration_ms, 0)) return ['runner_malformed', 'A check exit code or duration is not valid.'];
    if (typeof c.detail !== 'string') return ['runner_malformed', 'A check detail is not text.'];
    if (c.detail.length > LIMITS.maxDetail) return ['runner_too_large', `A check detail is longer than ${LIMITS.maxDetail} characters.`];
    if (ids.has(c.id)) return ['runner_malformed', 'A check ID appears more than once.'];
    ids.add(c.id);
  }
  return null;
}

// ---------- verification ----------
// raw: the request body exactly as received (string). ctx:
//   now           seconds
//   registry      [{kid, controller_id, public_key (base64url raw Ed25519), status 'active'|'revoked', not_before, not_after}]
//   dispatchFor   (run_id) => dispatch record from newDispatch, or null
//   replay        { has(run_id) } — run IDs already consumed (accepted or rejected after a valid signature)
//   current       { request_digest, repo, pr, base_sha, head_sha, patch_sha256 } as Cadence observes them NOW
// Returns { ok:true, code:null, consume, kid, attestation, plan, coverage } or { ok:false, code, problem, consume, mismatches? }.
// plan is the dispatched plan; coverage is { complete, missing: [planned check IDs the result did not report] }.
// consume is the run ID the caller must mark consumed (commitRun): set once the result is authenticated AND attributable
// to the issued dispatch and its expected controller (senior 11439 Q2), whatever the later outcome, so a genuine-but-wrong
// result cannot be retried. A result from any other controller never consumes, so it cannot burn someone else's run.
export async function verifyAttestation(raw, ctx) {
  if (typeof raw !== 'string' || raw.length === 0) return rejectWith('runner_malformed', 'The attestation is not text.');
  if (raw.length > LIMITS.maxBytes || enc.encode(raw).byteLength > LIMITS.maxBytes) return rejectWith('runner_too_large', `The attestation is larger than ${LIMITS.maxBytes} bytes.`);
  let env;
  try { env = JSON.parse(raw); } catch { return rejectWith('runner_malformed', 'The attestation is not JSON.'); }
  if (!exactShape(env, ['schema', 'kid', 'payload'], ['alg', 'sig'])) return rejectWith('runner_malformed', 'The attestation envelope has missing or unexpected fields.');
  if (env.schema !== ATTESTATION_SCHEMA) return rejectWith('runner_malformed', `The attestation schema is not ${ATTESTATION_SCHEMA}.`);
  if (!isStr(env.kid, IDENT) || !isStr(env.payload, B64U)) return rejectWith('runner_malformed', 'The key ID or payload encoding is not valid.');
  const sig = unb64u(env.sig);
  if (env.alg !== ALG || !sig || sig.byteLength !== 64) return rejectWith('runner_unsigned', `The attestation is not signed with ${ALG}.`);

  const now = ctx.now;
  const entry = (Array.isArray(ctx.registry) ? ctx.registry : []).find((k) => k && k.kid === env.kid) || null;
  if (!entry || entry.status !== 'active') return rejectWith('runner_unknown_identity', 'The signing key is not a trusted, active runner controller key.');
  if (!(isInt(entry.not_before) && isInt(entry.not_after) && entry.not_before <= now && now <= entry.not_after)) return rejectWith('runner_unknown_identity', 'The signing key is outside its validity window.');
  const pub = unb64u(entry.public_key);
  if (!pub || pub.byteLength !== 32) return rejectWith('runner_unknown_identity', 'The trusted key for this controller is not a valid Ed25519 public key.');
  let valid = false;
  try {
    const key = await crypto.subtle.importKey('raw', pub, { name: ALG }, false, ['verify']);
    valid = await crypto.subtle.verify({ name: ALG }, key, sig, enc.encode(`${env.schema}.${env.kid}.${env.payload}`));
  } catch { valid = false; }
  if (!valid) return rejectWith('runner_bad_signature', 'The signature does not verify for this key, so the result may have been forged or altered.');

  // Signed by a trusted key from here on, but every field is still checked: a signature proves origin, not correctness.
  let p;
  try { p = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(unb64u(env.payload))); } catch { return rejectWith('runner_malformed', 'The signed payload is not UTF-8 JSON.'); }
  const shape = payloadProblem(p);
  if (shape) return rejectWith(shape[0], shape[1]);
  if (p.controller_id !== entry.controller_id) return rejectWith('runner_unknown_identity', 'The payload names a different controller than the key belongs to.');

  if (ctx.replay && ctx.replay.has(p.run_id)) return rejectWith('runner_replay', 'This run ID already had a result; a run is attested once.');
  const d = typeof ctx.dispatchFor === 'function' ? ctx.dispatchFor(p.run_id) : null;
  if (!d) return rejectWith('runner_run_unknown', 'Cadence did not dispatch this run ID.');
  if (d.controller_id !== p.controller_id) return rejectWith('runner_unknown_identity', 'This run was dispatched to a different controller.');
  const consume = p.run_id;

  const skew = LIMITS.skewSec;
  if (p.expires_at <= p.issued_at || p.expires_at - p.issued_at > LIMITS.maxTtlSec) return rejectWith('runner_stale', `The attestation lifetime must be between 1 and ${LIMITS.maxTtlSec} seconds.`, { consume });
  if (p.issued_at > now + skew) return rejectWith('runner_stale', 'The attestation is dated in the future.', { consume });
  if (p.expires_at <= now) return rejectWith('runner_stale', 'The attestation has expired.', { consume });
  if (p.issued_at < d.dispatched_at - skew) return rejectWith('runner_stale', 'The attestation was issued before Cadence dispatched the run.', { consume });
  if (now > d.expires_at) return rejectWith('runner_stale', 'The dispatch window for this run has closed.', { consume });

  const mismatches = [];
  for (const field of BINDING) {
    if (p[field] !== d[field]) mismatches.push({ field, against: 'dispatch', expected: d[field], asserted: p[field] });
    else if (!ctx.current || p[field] !== ctx.current[field]) mismatches.push({ field, against: 'current', expected: ctx.current ? ctx.current[field] ?? null : null, asserted: p[field] });
  }
  const plan = new Map((d.plan || []).map((c) => [c.id, c.criterion_id ?? null]));
  for (const c of p.checks) {
    if (!plan.has(c.id)) mismatches.push({ field: 'checks', against: 'dispatch', expected: null, asserted: c.id });
    else if (plan.get(c.id) !== c.criterion_id) mismatches.push({ field: 'checks', against: 'dispatch', expected: plan.get(c.id), asserted: `${c.id}:${c.criterion_id}` });
  }
  if (mismatches.length) {
    const fields = [...new Set(mismatches.map((m) => m.field))].join(', ');
    return rejectWith('runner_binding_mismatch', `The attestation is not bound to this run and PR state (${fields}).`, { consume, mismatches });
  }
  // Q5: compare the complete expected set. Extras and wrong criteria were rejected above and duplicates are malformed,
  // so what remains is omission: a planned check the result did not report. It is not a rejection (an explicit failure
  // the controller did report stays meaningful), but the criterion it belongs to can never pass (runnerEvidence).
  const reported = new Set(p.checks.map((c) => c.id));
  const missing = [...plan.keys()].filter((id) => !reported.has(id));
  return {
    ok: true, code: null, problem: null, consume, kid: env.kid, attestation: p,
    plan: [...plan].map(([id, criterion_id]) => ({ id, criterion_id })), coverage: { complete: missing.length === 0, missing },
  };
}

// Senior 11439 Q2/Q3: consumption and its disposition are ONE record written in ONE store call, so a run can never be
// consumed without a disposition or vice versa. A rejection keeps minimal metadata only: the code and the names of
// mismatched fields — never SHAs, digests, checks, details or the attestation itself.
export function dispositionRecord(result, now) {
  return {
    run_id: result.consume, disposition: result.ok ? 'accepted' : 'rejected', code: result.ok ? null : result.code,
    fields: result.ok ? [] : [...new Set((result.mismatches || []).map((m) => m.field))], at: now ?? null,
  };
}

export function commitRun(replay, result, now) {
  if (result && typeof result.consume === 'string') replay.add(result.consume, dispositionRecord(result, now));
}

// ---------- review items ----------
// Per criterion, from a verified result only, against the DISPATCHED plan (senior 11439 Q5). A failed executed check is
// "failed" (an explicit failure is preserved even when a sibling check is missing). "passed" only when the criterion has
// at least one planned check and every planned check for it was reported exactly once and passed (no empty pass; the
// claim covers only what those executed checks test). A missing planned check, an errored, skipped or not-run check, or
// no planned check at all is "unknown". A rejected result, or one without its plan, never passes anything.
export function runnerEvidence(result, items) {
  const out = {};
  for (const it of items || []) {
    const id = it.criterion_id;
    if (!result || !result.ok) {
      out[id] = { status: 'unknown', source: 'none', trust: TRUST_REJECTED, trust_label: REJECTED_LABEL, run_id: null, head_sha: null, checks: [], missing: [],
        problems: [result ? result.problem : 'No runner result.'], evidence: `${REJECTED_LABEL}: ${result ? result.problem : 'no runner result.'}` };
      continue;
    }
    const a = result.attestation;
    const hasPlan = Array.isArray(result.plan);
    const planned = hasPlan ? result.plan.filter((c) => c.criterion_id === id).map((c) => c.id) : [];
    const checks = a.checks.filter((c) => c.criterion_id === id).map((c) => ({ id: c.id, status: c.status, exit_code: c.exit_code, detail: c.detail }));
    const reported = checks.map((c) => c.id);
    const missing = planned.filter((cid) => !reported.includes(cid));
    const complete = hasPlan && planned.length > 0 && missing.length === 0 && reported.length === planned.length && reported.every((cid) => planned.includes(cid));
    const gap = missing.length ? ` Planned check(s) ${missing.join(', ')} did not report, so coverage for ${id} is incomplete.` : '';
    let status = 'unknown';
    let evidence;
    if (checks.some((c) => c.status === 'failed')) { status = 'failed'; evidence = `${ATTESTED_LABEL}: ${checks.find((c) => c.status === 'failed').detail}${gap}`; }
    else if (!hasPlan) evidence = `The dispatched plan is not available, so no runner result for ${id} can pass.`;
    else if (!planned.length) evidence = `No runner check was planned for ${id}.`;
    else if (missing.length) evidence = `The runner result for ${id} is incomplete.${gap}`;
    else if (complete && checks.every((c) => c.status === 'passed')) { status = 'passed'; evidence = `${ATTESTED_LABEL}: ${checks.length} of ${planned.length} planned checks passed. This covers only what those checks test.`; }
    else evidence = `The runner did not complete a check for ${id} (${checks.map((c) => c.status).join(', ')}): ${checks.find((c) => c.status !== 'passed').detail}`;
    out[id] = { status, source: checks.length ? 'executed-check' : 'none', trust: TRUST_ATTESTED, trust_label: ATTESTED_LABEL, run_id: a.run_id, head_sha: a.head_sha, checks, missing, problems: [], evidence };
  }
  return out;
}
