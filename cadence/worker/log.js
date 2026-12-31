// KAN-146 senior 11257: service-log hygiene. Logs carry fixed event names plus these allowlisted values only —
// never exception messages, stacks, OAuth details, tokens, logins or request content.
const NAMES = new Set(['Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'GhError', 'AbortError', 'TimeoutError']);
export const safeName = e => (e && typeof e.name === 'string' && NAMES.has(e.name) ? e.name : 'Error');
// KAN-146 senior 11262: membership, not shape. Only these known internal codes are logged; anything else (a lowercase
// note slug, a repo name) becomes null. test/log-hygiene.test.js fails if the worker throws or returns a code missing here.
const CODES = new Set([
  'ai_failed', 'auth_disabled', 'auto_rereview_capped', 'bad_internal', 'bad_json', 'bad_origin', 'bad_pr_url', 'bad_webhook',
  'bad_workspace', 'beta_off', 'binary', 'body_too_large', 'budget', 'cap_missing', 'conflict', 'conflicting_delivery',
  'criterion_not_found', 'diff_too_large', 'draft_disabled', 'draft_failed', 'empty_diff', 'fixture_not_found', 'fixtures_disabled', 'generated',
  'github_error', 'github_forbidden', 'github_not_found', 'github_rate_limited', 'github_reauth_required',
  'github_too_large', 'github_unprocessable', 'github_unreachable', 'github_user_failed', 'head_changed',
  'head_moved', 'install_unavailable', 'installation_not_found', 'internal', 'invalid_cursor', 'invalid_input',
  'ledger_unbound', 'limit_reached', 'link_missing', 'link_not_found', 'lockfile', 'malformed_output',
  'method_not_allowed', 'no_api_key', 'no_change', 'no_criteria', 'no_more_revisions', 'no_provider', 'not_approved',
  'link_identity_unbound', 'not_found', 'not_latest', 'not_retrospective', 'not_signed_in', 'note_required', 'oauth_exchange_failed', 'older_delivery',
  'partial', 'private_repo_unsupported', 'provider_auth', 'provider_bad_request', 'provider_error',
  'provider_rate_limited', 'provider_refused', 'provider_timeout', 'provider_unavailable', 'record_too_large',
  'repo_access_revoked', 'repo_mismatch', 'repo_not_found', 'repo_not_in_installation', 'repo_visibility_unverified', 'review_stale', 'rule_not_mutable',
  'same_state_delivery', 'sign_in_failed', 'sign_in_required', 'storage_failed', 'storage_unsupported', 'too_many_policies',
  'unsupported_media_type',
  'version_not_found', 'version_superseded',
  // KAN-150 opt-in Publish to GitHub
  'confirmation_required', 'fixture_not_publishable', 'github_app_required', 'github_write_disabled', 'pr_not_found',
  'review_not_found', 'write_permission_missing',
  // KAN-150 slice 2 inline review comments
  'already_posted', 'finding_not_found', 'line_not_in_diff', 'old_side_citation',
  // KAN-150 senior 11323: confirms are bound to a fresh preview
  'preview_changed', 'preview_expired', 'preview_required',
  // KAN-139 senior 11350: idempotent reviews and atomic AI admission
  'ai_retry_limit', 'ai_running', 'duplicate_review',
  // KAN-140 senior 11375: a done AI record without provenance is reported, never reused
  'ai_incomplete',
  // KAN-148 11419 team roles (worker/teams.js; model only, not routed yet)
  'last_owner', 'not_a_member', 'personal_workspace', 'repo_not_assigned', 'role_forbidden', 'wrong_workspace',
  // KAN-152 D3 trusted runner verification (the CODES list of the runner attestation module; not wired to a route yet)
  'runner_bad_signature', 'runner_binding_mismatch', 'runner_malformed', 'runner_replay', 'runner_run_unknown', 'runner_stale',
  'runner_too_large', 'runner_unknown_identity', 'runner_unsigned',
]);
export const safeCode = c => (typeof c === 'string' && CODES.has(c) ? c : null);
