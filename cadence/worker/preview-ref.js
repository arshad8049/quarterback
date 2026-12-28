// Quarterback Cadence — preview references for opt-in GitHub writes (KAN-150, senior ruling KAN-150 comment 11323).
// "Require the server to verify a short-lived preview reference against the exact outbound payload, workspace, actor,
// repo, review and SHA. Recompute before posting. Missing, changed or expired previews require a fresh preview and
// zero GitHub writes."
// - A preview returns { ref, expires_at }. The server keeps, in the workspace Durable Object's memory only, the ref's
//   kind (check / comments), review id, expiry and a SHA-256 of the canonical binding below. Nothing about it is stored
//   or returned elsewhere; a DO restart forgets every ref (the reviewer previews again).
// - A confirm takes the ref synchronously (single use: a second confirm with the same ref finds nothing, so a double
//   click or a replay posts at most once), recomputes the payload from current state and compares hashes before any
//   GitHub call. No ref / unknown ref / other review -> preview_required; past expiry -> preview_expired; any change in
//   the payload (a human decision, a selected suggestion, ...) or the binding -> preview_changed.
// Pure helpers with an explicit store (a Map) and clock, so the UI mock server uses the same code.

import { canonicalJson, sha256Hex } from './domain.js';

export const PREVIEW_TTL_MS = 10 * 60 * 1000;
const MAX_REFS = 100; // per workspace; the oldest are dropped first
const REF_RE = /^pv_[0-9a-f]{32}$/;
export const FRESH_PREVIEW = 'Open the preview again and confirm what it shows. Nothing was posted to GitHub.';

// Everything a confirm is bound to. payload is the exact outbound GitHub body.
export function previewBinding({ kind, workspace, actor, repo, review_id, head_sha, payload }) {
  return {
    kind: String(kind), workspace: workspace ?? null, actor: actor ?? null,
    repo: repo ? { id: repo.id ?? null, full_name: repo.full_name ?? null, installation_id: repo.installation_id ?? null } : null,
    review_id: review_id ?? null, head_sha: head_sha ?? null, payload: payload ?? null,
  };
}
export const bindingHash = async b => sha256Hex(canonicalJson(b));

const randomRef = () => {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return 'pv_' + [...b].map(x => x.toString(16).padStart(2, '0')).join('');
};

function prune(store, now) {
  for (const [k, v] of store) if (v.expires_at <= now) store.delete(k);
  while (store.size >= MAX_REFS) store.delete(store.keys().next().value);
}

// -> { ref, expires_at (ISO) }
export async function issuePreview(store, now, binding) {
  prune(store, now);
  const ref = randomRef();
  const expires_at = now + PREVIEW_TTL_MS;
  store.set(ref, { kind: binding.kind, review_id: binding.review_id, expires_at, hash: await bindingHash(binding) });
  return { ref, expires_at: new Date(expires_at).toISOString() };
}

// Synchronous on purpose: no await between the lookup and the delete, so two confirms cannot both take one ref.
// -> { ok: true, rec } or { ok: false, code, message }
export function takePreview(store, now, ref, { kind, review_id }) {
  const rec = typeof ref === 'string' && REF_RE.test(ref) ? store.get(ref) : null;
  if (!rec || rec.kind !== kind || rec.review_id !== review_id) {
    return { ok: false, code: 'preview_required', message: 'This needs a fresh preview: the confirmation carries no current preview of this review. ' + FRESH_PREVIEW };
  }
  store.delete(ref);
  if (now >= rec.expires_at) return { ok: false, code: 'preview_expired', message: `The preview expired (previews are valid for ${PREVIEW_TTL_MS / 60000} minutes), so it needs a fresh preview. ` + FRESH_PREVIEW };
  return { ok: true, rec };
}

// -> null when the recomputed binding matches the preview, else { code, message }
export async function previewMismatch(rec, binding) {
  if ((await bindingHash(binding)) === rec.hash) return null;
  return { code: 'preview_changed', message: 'What would be posted changed since the preview (for example a decision, a selected finding or a suggestion), so it needs a fresh preview. ' + FRESH_PREVIEW };
}
