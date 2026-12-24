// KAN-137 / KAN-142 (KAN-131 comment 11192): the ONE redaction spec for every text that leaves Cadence.
// Imported by the browser (public/js/handoff.js, the hand-off brief) and by the Worker (worker/ai/redact.js ->
// worker/ai/review.js, every model-bound field). Plain ES module: no DOM, no Node or Workers APIs.
//
// Rules, applied in this order (see CONTRACT.md "Redaction"):
//  (a) Whole blocks: a line containing "-----BEGIN <LABEL>-----" (PEM, OpenSSH, PGP, certificates, any label) and
//      every following line up to and including the line with the matching "-----END <LABEL>-----" become
//      REDACTED. Line count is kept. A block with no END is redacted to the end of the text (redactText) or of the
//      hunk (redactDiff): incomplete blocks fail closed.
//  (b) Known token shapes anywhere: sk-ant-…, sk-…, sk_live_/sk_test_/rk_live_…, gh[pousr]_…, github_pat_…, AKIA…,
//      AIza…, xox[abprs]-…, "Bearer …", "Basic …", JWT-like eyJ….….….
//  (c) URLs: user:password@ credentials and token-like query parameters (token, access_token, key, sig, …).
//  (d) Assignments to secret-like names: NAME=value, NAME: value, NAME := value, "name": "value", export NAME=…,
//      quoted or unquoted. The name is kept, the value becomes REDACTED. A name is secret-like when one of its
//      words (split on _ - . and camelCase) is a secret word (key, secret, token, password, auth, private, …),
//      so prose like "keyboard" or "monkey" is never matched. Booleans, null, type names and code references
//      (process.env.X, getToken(), …) are left alone.
//  (e) Local file paths (/Users/…, /home/…, ~/…, C:\…) become <path>.
//  (f) Links (redactText with {links:true} only — the hand-off brief): every http(s)/ftp/file URL and www. host
//      becomes "[link removed]".
// Redaction is best-effort pattern matching: it catches common shapes, not every secret.

export const REDACTED = '<redacted>';
export const PATH_MARK = '<path>';
export const LINK_REMOVED = '[link removed]';

// ---- (a) blocks
const BLOCK_BEGIN = /-----BEGIN ([A-Z0-9][A-Z0-9 ._-]*?)-----/i;
const blockEnd = (label) => new RegExp(`-----END ${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-----`, 'i');

// ---- (b) token shapes
const TOKENS = [
  /sk-ant-[A-Za-z0-9_-]{8,}/g, /\bsk-[A-Za-z0-9_-]{20,}/g, /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g, /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g, /\bAIza[0-9A-Za-z_-]{30,}/g, /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, /\bBasic\s+[A-Za-z0-9+/]{12,}={0,2}/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g,
];

// ---- (c) URLs with credentials or token query strings
const URL_USERINFO = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]+@/gi;
const URL_TOKEN = /([?&#;](?:access_token|refresh_token|id_token|token|auth|key|api_key|apikey|sig|signature|code|password|passwd|secret|session|client_secret|x-amz-signature|x-amz-credential)=)[^&#\s"'`<>]+/gi;

// ---- (d) assignments
const SECRET_WORDS = new Set([
  'key', 'secret', 'secrets', 'token', 'password', 'passwd', 'pwd', 'pass', 'passphrase', 'credential', 'credentials',
  'auth', 'authorization', 'private', 'bearer', 'cookie', 'session', 'sessionid', 'signature',
  'apikey', 'accesskey', 'secretkey', 'privatekey', 'clientsecret', 'authtoken', 'accesstoken', 'refreshtoken', 'sessiontoken',
]);
export function isSecretName(name) {
  const words = String(name).replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  return words.some((w) => SECRET_WORDS.has(w));
}
// name (optionally quoted) then = : := == ===, then a quoted or an unquoted value; one line only.
const ASSIGN = /(^|[^A-Za-z0-9_.$-])(["'`]?)([A-Za-z_$][A-Za-z0-9_.$-]*)\2([ \t]*(?::=|={1,3}(?!>)|:)[ \t]*)(?:(["'`])((?:\\.|(?!\5)[^\\\n])*)\5|([^\s,;'"`(){}[\]<>]+))/g;
const KEEP_VALUE = /^(?:true|false|null|nil|none|undefined|string|number|boolean|bigint|any|unknown|object|str|int|bool|bytes|optional|\*+|x+|\.\.\.|<[a-z_-]+>)$/i;
const CODE_REF = /^(?:process\.env|import\.meta|os\.environ|env|config|cfg|settings|secrets|this|self|req|request|res|ctx|context|opts|options|args|params|props|state|window|globalThis)(?:[.[]|$)/;
function redactAssignments(line, onHit) {
  // Manual exec loop: when a name is not secret-like, only the name is skipped, so "Leak: password=x" still
  // reaches "password=x" (a replace() would have consumed it as the value of "Leak").
  const re = new RegExp(ASSIGN.source, 'g');
  let out = '';
  let last = 0;
  let m;
  while ((m = re.exec(line))) {
    const [all, lead, nq, name, op, q, qv, uv] = m;
    const keep = () => { re.lastIndex = m.index + lead.length + nq.length + name.length; };
    if (!isSecretName(name)) { keep(); continue; }
    const v = q ? qv : uv;
    if (!v || v.startsWith(REDACTED) || v === PATH_MARK || KEEP_VALUE.test(v)) { keep(); continue; }
    if (!q) {
      if (CODE_REF.test(v) || /^\d{1,3}$/.test(v)) { keep(); continue; }
      if (line[m.index + all.length] === '(') { keep(); continue; } // a call: getToken(), z.string()
      if (op.trim() === ':' && /^[a-z]{1,15}$/.test(v)) { keep(); continue; } // prose ("auth: users must sign in")
    }
    onHit();
    out += line.slice(last, m.index) + `${lead}${nq}${name}${nq}${op}${q ? `${q}${REDACTED}${q}` : REDACTED}`;
    last = m.index + all.length;
  }
  return out + line.slice(last);
}

// ---- (e) paths, (f) links
const PATHS = [
  /(?<![\w.~/-])(?:\/Users|\/home|\/root|\/workspaces|\/private\/var|\/tmp|\/var\/folders)\/[^\s"'`<>)\]]*/g,
  /(?<![\w.~/-])~\/[^\s"'`<>)\]]*/g, /\b[A-Za-z]:\\[^\s"'`<>]*/g,
];
const LINKS = [/\b(?:https?|ftp|file):\/\/[^\s<>"'`)\]]*/gi, /\bwww\.[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+[^\s<>"'`)\]]*/gi];

// One line, no block state. Returns the redacted line; counts hits through onHit.
export function redactLine(line, { links = false, onHit = () => {} } = {}) {
  let out = String(line);
  if (links) for (const re of LINKS) out = out.replace(re, () => { onHit(); return LINK_REMOVED; });
  for (const re of TOKENS) out = out.replace(re, () => { onHit(); return REDACTED; });
  out = out.replace(URL_USERINFO, (m, scheme) => { onHit(); return `${scheme}${REDACTED}@`; });
  out = out.replace(URL_TOKEN, (m, pre) => { onHit(); return `${pre}${REDACTED}`; });
  out = redactAssignments(out, onHit);
  for (const re of PATHS) out = out.replace(re, () => { onHit(); return PATH_MARK; });
  return out;
}

// Block state machine shared by text and diffs. step(rest) -> {redact:boolean}.
function blockTracker() {
  let end = null;
  return {
    get open() { return end !== null; },
    reset() { end = null; },
    step(s) {
      if (end) {
        const m = end.exec(s);
        if (m) {
          end = null;
          // Another block may start later on the same line.
          const after = s.slice(m.index + m[0].length);
          const b = BLOCK_BEGIN.exec(after);
          if (b && !blockEnd(b[1]).test(after.slice(b.index + b[0].length))) end = blockEnd(b[1]);
        }
        return true;
      }
      const b = BLOCK_BEGIN.exec(s);
      if (!b) return false;
      // The whole line goes (the header, and any body on the same line, e.g. a JSON string with \n escapes).
      let tail = s.slice(b.index + b[0].length);
      let re = blockEnd(b[1]);
      for (;;) {
        const m = re.exec(tail);
        if (!m) { end = re; break; }
        tail = tail.slice(m.index + m[0].length);
        const nb = BLOCK_BEGIN.exec(tail);
        if (!nb) break;
        re = blockEnd(nb[1]);
        tail = tail.slice(nb.index + nb[0].length);
      }
      return true;
    },
  };
}

// Any multi-line text (titles, descriptions, criteria, findings, …). Line count is kept.
export function redactText(s, { links = false } = {}) {
  let count = 0;
  const onHit = () => { count++; };
  const blocks = blockTracker();
  const lines = String(s == null ? '' : s).replace(/\r\n?/g, '\n').split('\n').map((line) => {
    if (blocks.step(line)) { count++; return REDACTED; }
    return redactLine(line, { links, onHit });
  });
  return { text: lines.join('\n'), count };
}

// A unified diff. Every line keeps its +/-/space marker and the line count is unchanged, so new-side line
// numbers and hunk headers stay valid. Block state resets at each file and hunk header (an unclosed block is
// redacted to the end of its hunk).
export function redactDiff(diff, { links = false } = {}) {
  let count = 0;
  const onHit = () => { count++; };
  const blocks = blockTracker();
  let inHunk = false;
  const lines = String(diff == null ? '' : diff).replace(/\r\n/g, '\n').split('\n').map((line) => {
    if (line.startsWith('diff --git ')) { blocks.reset(); inHunk = false; return redactLine(line, { links, onHit }); }
    if (/^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/.test(line)) {
      blocks.reset(); inHunk = true;
      const m = /^(@@ [^@]* @@)(.*)$/.exec(line);
      return m ? m[1] + redactLine(m[2], { links, onHit }) : line;
    }
    const isBody = inHunk && /^[+\- ]/.test(line);
    if (!isBody) return redactLine(line, { links, onHit });
    const prefix = line[0];
    const rest = line.slice(1);
    if (blocks.step(rest)) { count++; return prefix + REDACTED; }
    return prefix + redactLine(rest, { links, onHit });
  });
  return { text: lines.join('\n'), count };
}
