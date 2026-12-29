// KAN-152 D3 (owner 11418, senior KAN-141 11416): FAKE trusted controller and FAKE disposable VM for the
// trusted-runner verification tests. Test-only: nothing in worker/ imports this file. No network, no model,
// no GitHub, no real VM. Keys are generated per test run with WebCrypto and never written to disk.
//
// The fake controller signs independently of the verifier (its own encoder, its own signing input), so a bug
// in worker/runner/attest.js cannot be hidden by a shared helper.
//
// The fake VM is deliberately tiny: it rebuilds a head-side file from a unified diff whose hunk covers the
// whole file (true for the invoice-js fixture) and evaluates it in a node:vm context with no require, no
// process and no timers. It runs ONLY the repository's own fixture code, never a PR from the outside world.
import vm from 'node:vm';

const enc = new TextEncoder();
const b64u = (bytes) => Buffer.from(bytes).toString('base64url');

export const SCHEMA = 'cadence-runner-attestation/1';

// One fake controller: an Ed25519 key pair plus an identity. registryEntry() is what Cadence would hold:
// the PUBLIC key only.
export async function makeController({ controllerId = 'ctl-fake-1', kid = 'ctl-fake-1-k1' } = {}) {
  const pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  return {
    controllerId, kid,
    registryEntry: (over = {}) => ({ kid, controller_id: controllerId, public_key: b64u(pub), status: 'active', not_before: 1_000_000_000, not_after: 4_000_000_000, ...over }),
    // Signs payload (an object, or a ready JSON string) into the wire envelope. over lets a test forge
    // individual envelope fields AFTER signing.
    async sign(payload, over = {}) {
      const p = b64u(enc.encode(typeof payload === 'string' ? payload : JSON.stringify(payload)));
      const k = over.signKid ?? kid;
      const sig = new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, pair.privateKey, enc.encode(`${SCHEMA}.${k}.${p}`)));
      const env = { schema: SCHEMA, alg: 'Ed25519', kid, payload: p, sig: b64u(sig), ...over.envelope };
      for (const key of Object.keys(env)) if (env[key] === undefined) delete env[key];
      return JSON.stringify(env);
    },
  };
}

// ---------- fake disposable VM ----------
function headFiles(diff) {
  const files = new Map();
  let cur = null;
  for (const line of String(diff).split('\n')) {
    if (line.startsWith('diff --git ')) { cur = null; continue; }
    if (line.startsWith('+++ b/')) { cur = line.slice(6); files.set(cur, []); continue; }
    if (!cur || line.startsWith('--- ') || line.startsWith('@@') || line.startsWith('index ')) continue;
    if (line.startsWith('+') || line.startsWith(' ')) files.get(cur).push(line.slice(1));
  }
  return new Map([...files].map(([k, v]) => [k, v.join('\n')]));
}

function loadModule(source) {
  const module = { exports: {} };
  const ctx = vm.createContext({ module, exports: module.exports });
  new vm.Script(source, { filename: 'fixture.js' }).runInContext(ctx, { timeout: 200 });
  return module.exports;
}

// plan entry: {id, criterion_id, kind:'call'|'test', file, export, args, expect, test_file?, test_name?}
// Returns the observed checks only (what a controller attests), never a judgment about a criterion.
export function fakeVmRun(diff, plan) {
  const files = headFiles(diff);
  return plan.map((c) => {
    const t0 = 0;
    const base = { id: c.id, criterion_id: c.criterion_id ?? null };
    try {
      if (c.kind === 'test') {
        const testSrc = files.get(c.test_file) || '';
        if (testSrc.includes(`test.skip('${c.test_name}'`)) return { ...base, status: 'skipped', exit_code: 0, duration_ms: t0, detail: `Test '${c.test_name}' is marked skip at this head, so it did not run.` };
        if (!testSrc.includes(`test('${c.test_name}'`)) return { ...base, status: 'not-run', exit_code: null, duration_ms: t0, detail: `Test '${c.test_name}' was not found at this head.` };
      }
      const src = files.get(c.file);
      if (!src) return { ...base, status: 'error', exit_code: null, duration_ms: t0, detail: `${c.file} is not in the patch.` };
      const fn = loadModule(src)[c.export];
      const got = fn(...JSON.parse(JSON.stringify(c.args)));
      return got === c.expect
        ? { ...base, status: 'passed', exit_code: 0, duration_ms: t0, detail: `${c.export}(…) returned ${got}, as expected.` }
        : { ...base, status: 'failed', exit_code: 1, duration_ms: t0, detail: `${c.export}(…) returned ${got}; expected ${c.expect}.` };
    } catch (e) {
      return { ...base, status: 'error', exit_code: null, duration_ms: t0, detail: 'The check threw before finishing.' };
    }
  });
}

// What the trusted controller records for one dispatched job (11416): run ID, approved request digest, repo,
// base, head, patch digest, tool version and the observed checks.
export function controllerPayload(dispatch, checks, { controllerId, issuedAt, ttl = 600, over = {} }) {
  return {
    run_id: dispatch.run_id, controller_id: controllerId,
    runner: { kind: 'ephemeral-vm', os: 'linux', arch: 'x86_64', image_digest: 'sha256:' + 'e'.repeat(64), vm_id: 'vm-fake-0001' },
    request_digest: dispatch.request_digest, repo: dispatch.repo, pr: dispatch.pr,
    base_sha: dispatch.base_sha, head_sha: dispatch.head_sha, patch_sha256: dispatch.patch_sha256,
    tool: { name: 'qb-runner-fake', version: '0.0.1-fake' },
    issued_at: issuedAt, expires_at: issuedAt + ttl,
    checks: checks.map(({ id, criterion_id, status, exit_code, duration_ms, detail }) => ({ id, criterion_id, status, exit_code, duration_ms, detail })),
    ...over,
  };
}

// Consumed runs: one record per run ID, written once with its disposition (senior 11439 Q2).
export class MemoryReplay {
  constructor() { this.ids = new Map(); }
  has(id) { return this.ids.has(id); }
  get(id) { return this.ids.get(id); }
  add(id, record = null) { this.ids.set(id, record); }
}
