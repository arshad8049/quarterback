// Redacts secret-like strings from a diff before it is sent to a model (KAN-142).
// Token patterns are the ones the Review Desk bridge uses (review/bridge.cjs SECRET/PATHS), plus
// whole PEM private-key blocks and quoted values assigned to password/secret/token/api_key names.
// Works line by line and never adds or removes lines, so new-side line numbers stay valid.

const SECRET = [
  /sk-ant-[A-Za-z0-9_-]{8,}/g, /\bsk-[A-Za-z0-9]{20,}/g, /\bgh[pousr]_[A-Za-z0-9]{20,}/g, /github_pat_[A-Za-z0-9_]{20,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g, /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, /Bearer\s+[A-Za-z0-9._~+/=-]{12,}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/g,
];
const PATHS = [
  /(?:\/Users|\/home|\/root|\/workspaces|\/private\/var|\/tmp|\/var\/folders)\/[^\s"'`<>)\]]*/g,
  /~\/[^\s"'`<>)\]]*/g, /\b[A-Za-z]:\\[^\s"'`<>]*/g,
];
const ASSIGNED = /\b((?:[A-Za-z0-9_]*?)(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)[A-Za-z0-9_]*\s*[:=]\s*)(["'`])([^"'`\s]{6,})\2/gi;
const PEM_BEGIN = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;
const PEM_END = /-----END [A-Z ]*PRIVATE KEY-----/;
export const REDACTED = '<redacted>';

export function redactText(s) {
  let n = 0;
  let out = String(s);
  for (const re of SECRET) out = out.replace(re, () => { n++; return REDACTED; });
  out = out.replace(ASSIGNED, (m, pre, q) => { n++; return `${pre}${q}${REDACTED}${q}`; });
  for (const re of PATHS) out = out.replace(re, () => { n++; return '<path>'; });
  return { text: out, count: n };
}

export function redactDiff(diff) {
  let count = 0;
  let inKey = false;
  const lines = String(diff).split('\n').map(line => {
    const isBody = /^[+\- ]/.test(line) && !line.startsWith('+++ ') && !line.startsWith('--- ');
    const prefix = isBody ? line[0] : '';
    const rest = isBody ? line.slice(1) : line;
    if (inKey) {
      if (PEM_END.test(rest)) inKey = false;
      count++;
      return prefix + REDACTED;
    }
    if (PEM_BEGIN.test(rest) && !PEM_END.test(rest)) inKey = true;
    const r = redactText(rest);
    count += r.count;
    return prefix + r.text;
  });
  return { text: lines.join('\n'), count };
}
