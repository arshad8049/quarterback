// KAN-152 Stage 0: strict structural check of a model's review answer, and the one-repair retry policy.
//
// validateOutput() in review.js is deliberately lenient: it salvages what it can, downgrades uncited at-risk claims and
// drops unverifiable citations. This module is the strict layer in front of it. It answers "did the model return
// exactly the documented JSON shape?". The eval harness measures that, and a provider without decode-time
// JSON enforcement (Workers AI JSON mode is best effort) needs it to decide on a repair retry. Citation truth (does the cited
// line exist in the diff that was sent?) stays in review.js verifyCitation, applied after this check.
//
// Supported JSON-schema subset (exactly what OUTPUT_SCHEMA uses): type object/array/string/integer, properties,
// required, additionalProperties:false, items, enum.
import { parseModelJson, OUTPUT_SCHEMA } from './review.js';

const typeOk = (t, v) => (t === 'object' ? v !== null && typeof v === 'object' && !Array.isArray(v)
  : t === 'array' ? Array.isArray(v)
  : t === 'integer' ? Number.isInteger(v)
  : t === 'number' ? typeof v === 'number' && Number.isFinite(v)
  : t === 'boolean' ? typeof v === 'boolean'
  : t === 'string' ? typeof v === 'string' : false);

// KAN-152 senior 11283: declared and required fields are looked up as own properties only, so an inherited name
// (constructor, toString, __proto__ from JSON.parse) is an undeclared key and additionalProperties:false rejects it.
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

const MAX_ERRORS = 20;

export function validateSchema(value, schema, path = '$', errors = []) {
  if (errors.length >= MAX_ERRORS) return { ok: false, errors };
  if (schema.type && !typeOk(schema.type, value)) {
    errors.push(`${path}: expected ${schema.type === 'integer' ? 'an integer' : schema.type === 'array' ? 'an array' : schema.type === 'object' ? 'an object' : 'a ' + schema.type}`);
    return { ok: false, errors };
  }
  if (schema.enum && !schema.enum.includes(value)) errors.push(`${path}: must be one of ${schema.enum.join(', ')}`);
  if (schema.type === 'object') {
    for (const k of schema.required || []) if (!own(value, k) || value[k] === undefined) errors.push(`${path}.${k}: required`);
    for (const [k, v] of Object.entries(value)) {
      if (v === undefined) continue;
      const sub = schema.properties && own(schema.properties, k) ? schema.properties[k] : null;   // 11283: never inherited
      if (!sub) { if (schema.additionalProperties === false) errors.push(`${path}.${k}: not allowed`); continue; }
      validateSchema(v, sub, `${path}.${k}`, errors);
    }
  }
  if (schema.type === 'array' && schema.items) value.forEach((v, i) => validateSchema(v, schema.items, `${path}[${i}]`, errors));
  return { ok: errors.length === 0, errors };
}

// text -> { ok, output, errors }. Fenced ```json blocks are accepted (parseModelJson); anything else must be the object.
export function checkReviewOutput(text, schema) {
  const s = schema || OUTPUT_SCHEMA;
  let raw = null;
  if (typeof text === 'string') {
    let t = text.trim();
    const fence = /^```(?:json)?\s*\n([\s\S]*?)\n```$/.exec(t);
    if (fence) t = fence[1];
    try { raw = JSON.parse(t); } catch { raw = null; }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, output: null, errors: ['$: not a JSON object'] };
  const r = validateSchema(raw, s);
  return r.ok ? { ok: true, output: parseModelJson(JSON.stringify(raw)), errors: [] } : { ok: false, output: null, errors: r.errors };
}

export const REPAIR_NOTE = 'Your previous reply was not valid. Reply again with ONLY the JSON object that matches the schema. Problems found:';
export const MAX_REPAIRS = 1;

// One request, at most one repair. The repair re-sends the original request with the validation errors appended, so a
// provider that answered prose or broke the schema gets exactly one chance to correct it. Provider errors (429/5xx/
// timeouts) propagate untouched: transport retries and their cost accounting stay the caller's policy (routes.js).
// `meta` is passed through as the second complete() argument; real providers ignore it, the eval fakes read it.
// `check` (KAN-152 M3) adds task limits the schema subset cannot express (counts, lengths); its errors trigger the same
// single repair. Review calls pass none, so their behaviour is unchanged.
export async function completeWithRepair(provider, req, { meta, now = () => Date.now(), check: extra = null } = {}) {
  const usage = { input_tokens: 0, output_tokens: 0 };
  const add = u => { for (const k of Object.keys(usage)) usage[k] += Number(u?.[k]) > 0 ? Number(u[k]) : 0; };
  const t0 = now();
  let res = await provider.complete(req, meta);
  add(res?.usage);
  const checkAll = text => { const c = checkReviewOutput(text, req.schema); if (!c.ok || !extra) return c; const x = extra(c.output); return x.ok ? c : { ok: false, output: null, errors: x.errors }; };
  let check = checkAll(res?.text);
  const first = check;
  let attempts = 1;
  if (!check.ok && attempts <= MAX_REPAIRS) {
    attempts++;
    res = await provider.complete({ ...req, user: `${req.user}\n\n${REPAIR_NOTE}\n${first.errors.slice(0, 10).map(e => `- ${e}`).join('\n')}` }, meta);
    add(res?.usage);
    check = checkAll(res?.text);
  }
  return { attempts, valid_first: first.ok, valid: check.ok, output: check.ok ? check.output : null, errors: check.errors, first_errors: first.errors, usage, stop_reason: res?.stop_reason ?? null, latency_ms: now() - t0 };
}
