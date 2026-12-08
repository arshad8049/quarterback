/**
 * lib/sandbox/failure-reason.js — KAN-107 10920: an infrastructure failure must say WHY, safely.
 *
 * CI run 46203986107 recorded {"reason":"seed infra_error: "}: the seed stage's own reason was dropped and the only
 * text kept was the container's stderr, which was empty. These helpers turn whatever evidence exists — a failure
 * category, the Docker CLI's exit code / signal / timeout, a thrown value of any shape — into a reason that is never
 * empty and never carries home paths, token-like strings or environment dumps. Nothing here invents a cause: with no
 * evidence the category is "unknown" and the exit/signal fields say so.
 */
'use strict';
const os = require('os');

const MAX_DETAIL = 300;

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

/** Redact what must not reach a run record or a CI log; collapse whitespace; keep the tail (where errors are). */
function sanitizeDetail(text, max = MAX_DETAIL) {
  if (text === null || text === undefined) return '';
  let s = String(text);
  // environment dumps: whole KEY=value lines (upper-case keys, as env prints them)
  s = s.replace(/^[ \t]*(?:export[ \t]+)?[A-Z_][A-Z0-9_]*=.*$/gm, '[env line redacted]');
  // credentials named as such: "token=…", "Authorization: Bearer …", "password: …"
  s = s.replace(/\b(authorization|proxy-authorization|token|access[_-]?token|refresh[_-]?token|secret|password|passwd|api[_-]?key|access[_-]?key|credentials?)(["']?\s*[:=]\s*)(?:(?:bearer|basic)\s+)?["']?[^\s"',;]+/gi,
    '$1$2[redacted]');
  s = s.replace(/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 [redacted]');
  // token-shaped strings
  s = s.replace(/\bsk-[A-Za-z0-9_-]{8,}/g, '[redacted]')
    .replace(/\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]{10,}/g, '[redacted]')
    .replace(/\bAKIA[0-9A-Z]{16}\b/g, '[redacted]')
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[redacted]')
    // long opaque mixed strings (not plain hex ids / digests, which are useful evidence)
    .replace(/[A-Za-z0-9+/_-]{32,}={0,2}/g, (m) => (/^[0-9a-f]+$/i.test(m) || !/[0-9]/.test(m) || !/[A-Z]/.test(m) || !/[a-z]/.test(m) ? m : '[redacted]'));
  // home paths: this host's, then any /home/<user>, /Users/<user>, /root, C:\Users\<user>
  const home = os.homedir();
  if (home && home.length > 1) s = s.replace(new RegExp(escapeRe(home), 'g'), '~');
  s = s.replace(/\/(?:home|Users)\/[^/\s:'"),;]+/g, '~')
    .replace(/(^|[\s'"=:(])\/root(?=\/|\s|$|['"):,;])/g, '$1~')
    .replace(/[A-Za-z]:\\Users\\[^\\\s:'"),;]+/g, '~');
  s = s.replace(/\s+/g, ' ').trim();
  return s.length > max ? `…${s.slice(-(max - 1))}` : s;
}

const sig = (x) => (typeof x === 'string' && /^SIG[A-Z0-9]+$/.test(x) ? x : null);
const int = (x) => (Number.isInteger(x) ? x : null);

/**
 * The infra evidence of one Docker CLI command result (runBounded / op shape).
 * @returns {{ category, exit_code, signal, timed_out, spawn_error, detail }}
 */
function commandEvidence(category, r, detail) {
  const res = r || {};
  return {
    category: category || 'unknown',
    exit_code: int(res.status),
    signal: sig(res.signal),
    timed_out: Boolean(res.timedOut),
    spawn_error: res.error ? sanitizeDetail(res.error.code || res.error.message || 'spawn failed', 60) : null,
    detail: sanitizeDetail(detail !== undefined ? detail : res.stderr),
  };
}

/** One line from infra evidence: never empty, the category always present ("unknown" when nothing is known). */
function formatInfra(ev) {
  const e = ev || {};
  const parts = [`category=${e.category || 'unknown'}`,
    `exit=${Number.isInteger(e.exit_code) ? e.exit_code : 'unknown'}`, `signal=${e.signal || 'none'}`];
  if (e.timed_out) parts.push('timed_out');
  if (e.spawn_error) parts.push(`spawn_error=${e.spawn_error}`);
  if (Number.isInteger(e.http_status)) parts.push(`status=${e.http_status}`);
  if (e.stage) parts.push(`stage=${e.stage}`);
  const detail = sanitizeDetail(e.detail);
  return `${parts.join(' ')}${detail ? `: ${detail}` : ''}`;
}

/** Describe a thrown value of any shape (Error, empty-message Error, string, undefined, Docker API error object). */
function describeThrown(e) {
  if (e === undefined || e === null) return { category: 'unknown', exit_code: null, signal: null, detail: `nothing usable was thrown (${e})` };
  if (typeof e !== 'object') return { category: 'non_error_throw', exit_code: null, signal: null, detail: `${typeof e}: ${sanitizeDetail(e)}` };
  const docker = Number.isInteger(e.statusCode);
  const msg = sanitizeDetail(e.message) || (docker ? sanitizeDetail((e.json && e.json.message) || e.reason) : '');
  const code = typeof e.code === 'string' && e.code ? e.code.toLowerCase().replace(/[^a-z0-9_]+/g, '_') : null;
  const category = code || (docker ? 'docker_api' : e instanceof Error ? (e.name && e.name !== 'Error' ? e.name.toLowerCase() : 'error') : 'non_error_throw');
  return {
    category,
    exit_code: int(e.status) ?? int(e.exitCode) ?? int(e.code),
    signal: sig(e.signal),
    ...(docker ? { http_status: e.statusCode } : {}),
    detail: msg || (e instanceof Error ? '(empty message)' : '(object without a message)'),
  };
}

/**
 * The reason for a thrown failure. An Error with a message keeps the old "<code>: <message>" shape (sanitized);
 * anything else (empty message, non-Error, Docker API object) is described with a category and exit/signal evidence.
 */
function thrownReason(e) {
  if (e instanceof Error && sanitizeDetail(e.message) && !Number.isInteger(e.statusCode)) {
    const extra = [int(e.status) !== null ? `exit=${e.status}` : null, sig(e.signal) ? `signal=${e.signal}` : null].filter(Boolean);
    return `${e.code || 'error'}: ${sanitizeDetail(e.message)}${extra.length ? ` (${extra.join(' ')})` : ''}`;
  }
  return formatInfra(describeThrown(e));
}

module.exports = { sanitizeDetail, commandEvidence, formatInfra, describeThrown, thrownReason };
