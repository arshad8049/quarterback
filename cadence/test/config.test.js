// KAN-131 launch prep: wrangler.toml guard. Reads the file with a tiny TOML-subset reader
// (tables, arrays of tables, "key = value" with strings, numbers, booleans, arrays and inline tables).
// No dependencies, no network, nothing is deployed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const TOML_PATH = new URL('../wrangler.toml', import.meta.url);

// Splits on top-level commas (outside quotes, [] and {}).
function splitTop(inner) {
  const out = []; let depth = 0; let q = null; let cur = '';
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (q) { if (c === '\\' && q === '"') { cur += c + inner[++i]; continue; } if (c === q) q = null; }
    else if (c === '"' || c === "'") q = c;
    else if (c === '[' || c === '{') depth++;
    else if (c === ']' || c === '}') depth--;
    else if (c === ',' && depth === 0) { out.push(cur); cur = ''; continue; }
    cur += c;
  }
  if (cur.trim()) out.push(cur);
  return out.map(x => x.trim()).filter(Boolean);
}

function parseValue(raw, lineNo) {
  const v = raw.trim();
  if (/^"(?:[^"\\]|\\.)*"$/.test(v)) return JSON.parse(v);
  if (/^'[^']*'$/.test(v)) return v.slice(1, -1);
  if (v === 'true' || v === 'false') return v === 'true';
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  if (v.startsWith('[') && v.endsWith(']')) {
    const inner = v.slice(1, -1).trim();
    if (!inner) return [];
    return splitTop(inner).map(s => parseValue(s, lineNo));
  }
  if (v.startsWith('{') && v.endsWith('}')) {
    const o = {};
    for (const kv of splitTop(v.slice(1, -1))) {
      const m = kv.match(/^([A-Za-z0-9_-]+)\s*=\s*(.+)$/);
      if (!m) throw new Error(`wrangler.toml line ${lineNo}: bad inline table entry ${kv}`);
      o[m[1]] = parseValue(m[2], lineNo);
    }
    return o;
  }
  throw new Error(`wrangler.toml line ${lineNo}: unsupported value ${v}`);
}

function stripComment(line) {
  let inStr = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inStr) { if (c === '\\' && inStr === '"') i++; else if (c === inStr) inStr = null; }
    else if (c === '"' || c === "'") inStr = c;
    else if (c === '#') return line.slice(0, i);
  }
  return line;
}

export function parseTomlSubset(text) {
  const root = {};
  let cur = root;
  const walk = (parts, makeArrayLast) => {
    let o = root;
    parts.forEach((p, i) => {
      const last = i === parts.length - 1;
      if (last && makeArrayLast) {
        if (!Array.isArray(o[p])) o[p] = [];
        const t = {};
        o[p].push(t);
        o = t;
        return;
      }
      if (o[p] === undefined) o[p] = {};
      o = Array.isArray(o[p]) ? o[p][o[p].length - 1] : o[p];
    });
    return o;
  };
  text.split(/\r?\n/).forEach((rawLine, idx) => {
    const line = stripComment(rawLine).trim();
    if (!line) return;
    let m;
    if ((m = line.match(/^\[\[\s*([A-Za-z0-9_.-]+)\s*\]\]$/))) { cur = walk(m[1].split('.'), true); return; }
    if ((m = line.match(/^\[\s*([A-Za-z0-9_.-]+)\s*\]$/))) { cur = walk(m[1].split('.'), false); return; }
    if ((m = line.match(/^([A-Za-z0-9_-]+)\s*=\s*(.+)$/))) { cur[m[1]] = parseValue(m[2], idx + 1); return; }
    throw new Error(`wrangler.toml line ${idx + 1}: cannot parse "${rawLine}"`);
  });
  return root;
}

const text = readFileSync(TOML_PATH, 'utf8');
const cfg = parseTomlSubset(text);
const prod = cfg.env && cfg.env.production;
const staging = cfg.env && cfg.env.staging;

test('the subset reader understands tables, arrays of tables and comments', () => {
  const t = parseTomlSubset('a = "x" # c\n[b]\nk = 1\n[[b.list]]\nn = "p#q"\n[[b.list]]\nn = "r"\n[c.d]\ne = [ "1", "2" ]\nf = true\n');
  assert.deepEqual(t, { a: 'x', b: { k: 1, list: [{ n: 'p#q' }, { n: 'r' }] }, c: { d: { e: ['1', '2'], f: true } } });
  assert.deepEqual(parseTomlSubset('r = [ { pattern = "a.b, c", custom_domain = true }, { pattern = "d" } ]\n'),
    { r: [{ pattern: 'a.b, c', custom_domain: true }, { pattern: 'd' }] });
});

test('production env exists, is named "cadence" and differs from staging and dev', () => {
  assert.ok(prod, '[env.production] is missing');
  assert.equal(prod.name, 'cadence');
  assert.ok(staging, '[env.staging] is missing');
  assert.notEqual(prod.name, staging.name);
  assert.notEqual(prod.name, cfg.name);
  assert.notEqual(staging.name, cfg.name);
});

test('production vars: CADENCE_ENV production, FIXTURES off, no AI_APPROVED', () => {
  assert.ok(prod.vars, '[env.production.vars] is missing (vars are not inherited by envs)');
  assert.equal(prod.vars.CADENCE_ENV, 'production');
  assert.equal(prod.vars.FIXTURES, 'off');
  assert.ok(!('AI_APPROVED' in prod.vars), 'AI_APPROVED must not be committed for production; the owner sets it on launch day');
});

test('production has its own Durable Object binding for Workspace', () => {
  const b = prod.durable_objects && prod.durable_objects.bindings;
  assert.ok(Array.isArray(b) && b.length > 0, '[[env.production.durable_objects.bindings]] is missing');
  assert.ok(b.some(x => x.name === 'WORKSPACE' && x.class_name === 'Workspace'));
});

// KAN-146 D11 (launch day, branch kan146-launch-routes): merged only after the owner's go. Production serves exactly
// one custom domain; staging and dev never get a route.
test('launch day: production serves cadence.quarterbackdev.com as a custom domain, and nothing else has a route', () => {
  assert.deepEqual(prod.routes, [{ pattern: 'cadence.quarterbackdev.com', custom_domain: true }]);
  assert.equal(prod.route, undefined);
  // Senior 11249: the workers.dev host was kept during the domain overlap; after the cutover it is retired in this
  // separate reviewed change. Production serves only cadence.quarterbackdev.com.
  assert.equal(prod.workers_dev, false, 'workers.dev is retired after the domain cutover');
  assert.equal(prod.preview_urls, false, 'preview URLs stay off');
  for (const [where, e] of [['top', cfg], ['staging', staging]]) {
    assert.equal(e.routes, undefined, `${where} must not have routes`);
    assert.equal(e.route, undefined, `${where} must not have a route`);
  }
});

test('no secrets in any [vars] block', () => {
  const blocks = [['top', cfg.vars || {}]];
  for (const [envName, env] of Object.entries(cfg.env || {})) blocks.push([envName, env.vars || {}]);
  const secretName = /(SECRET|TOKEN|KEY|PASSWORD|PRIVATE|CLIENT_ID|CREDENTIAL)/i;
  const secretValue = /(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_|sk-ant-|-----BEGIN|AKIA[0-9A-Z]{16})/;
  for (const [where, vars] of blocks) {
    for (const [k, v] of Object.entries(vars)) {
      assert.doesNotMatch(k, secretName, `${where} var ${k} looks like a secret; use wrangler secret put`);
      assert.doesNotMatch(String(v), secretValue, `${where} var ${k} holds a secret-looking value`);
    }
  }
  assert.doesNotMatch(text, /(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_|sk-ant-|-----BEGIN)/);
});

test('fixtures stay on only outside production', () => {
  assert.equal(cfg.vars.FIXTURES, 'on');
  assert.equal(staging.vars.FIXTURES, 'on');
  assert.equal(staging.vars.CADENCE_ENV, 'staging');
});

// KAN-142: every env binds the global usage ledger; production still has no AI switch committed.
test('USAGE ledger Durable Object is bound in dev, staging and production; production commits no AI switch or caps', () => {
  const has = env => (env.durable_objects && env.durable_objects.bindings || []).some(x => x.name === 'USAGE' && x.class_name === 'UsageLedger');
  assert.ok(has(cfg), 'top-level USAGE binding');
  assert.ok(has(staging), 'staging USAGE binding');
  assert.ok(has(prod), 'production USAGE binding');
  assert.ok((cfg.migrations || []).some(m => (m.new_sqlite_classes || []).includes('UsageLedger')), 'UsageLedger migration');
  for (const [where, vars] of [['top', cfg.vars || {}], ['staging', staging.vars || {}], ['production', prod.vars || {}]]) {
    assert.ok(!('AI_APPROVED' in vars), `${where}: AI_APPROVED must not be committed`);
    for (const k of Object.keys(vars)) assert.doesNotMatch(k, /^AI_CAP_/, `${where}: caps are the owner's decision, not committed`);
  }
});

test('KAN-135: /auth/* and /api/* run the Worker first in every env (assets inherited, never overridden); no GitHub secrets committed', () => {
  assert.deepEqual([...cfg.assets.run_worker_first].sort(), ['/api/*', '/auth/*']);
  for (const [name, e] of Object.entries(cfg.env || {})) assert.equal(e.assets, undefined, `[env.${name}.assets] would drop run_worker_first /auth/*`);
  const secretNames = ['GITHUB_APP_ID', 'GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET', 'GITHUB_PRIVATE_KEY', 'GITHUB_WEBHOOK_SECRET', 'SESSION_SECRET'];
  for (const vars of [cfg.vars, staging.vars, prod.vars]) for (const k of secretNames) assert.ok(!(k in (vars || {})), `${k} must be a secret, not a var`);
  assert.ok(!/BEGIN (RSA )?PRIVATE KEY/.test(text));
});

// KAN-132 senior 11176: staging is restricted to invited testers before live sign-in, paid AI or real data.
test('KAN-132: staging defines a non-empty ALLOWED_GITHUB_LOGINS; production ships no allowlist var (owner decides)', () => {
  const list = staging.vars && staging.vars.ALLOWED_GITHUB_LOGINS;
  assert.equal(typeof list, 'string', '[env.staging.vars] ALLOWED_GITHUB_LOGINS is missing');
  const logins = list.split(',').map(s => s.trim()).filter(Boolean);
  assert.ok(logins.length > 0, 'staging allowlist must not be empty');
  for (const l of logins) assert.match(l, /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/, `not a GitHub login: ${l}`);
  assert.ok(logins.map(l => l.toLowerCase()).includes('arshad8049'), 'the owner is on the staging list');
  assert.ok(!('ALLOWED_GITHUB_LOGINS' in (prod.vars || {})), 'production allowlist is the owner\'s decision, not committed');
  assert.ok(!('ALLOWED_GITHUB_LOGINS' in (cfg.vars || {})), 'dev (top-level) vars carry no allowlist');
});

// KAN-146 D5: plain vars set on the dashboard are wiped by the next `wrangler deploy` (wrangler.toml wins), so the AI
// switch and caps must be set as secrets. The comments in wrangler.toml must say so and never point at the dashboard.
test('KAN-146 D5: wrangler.toml says AI_APPROVED and AI_CAP_* are set with `wrangler secret put`, never as dashboard vars', () => {
  const comments = text.split('\n').filter(l => l.trim().startsWith('#')).join('\n');
  assert.doesNotMatch(comments, /AI_APPROVED[^\n]*dashboard/i, 'a dashboard var would be wiped by the next deploy');
  assert.match(comments, /wrangler secret put AI_APPROVED --env production/);
  assert.match(comments, /AI_CAP_\*[^\n]*secret/i);
});

// KAN-146 D6/D7: production needs its own GitHub App; it never reuses the staging App's slug.
test('KAN-146 D7: production never uses the staging GitHub App slug', () => {
  const s = staging.vars.GITHUB_APP_SLUG;
  assert.ok(s, 'staging names its App slug');
  assert.notEqual((prod.vars || {}).GITHUB_APP_SLUG, s, 'production must have its own GitHub App (one webhook URL per App)');
});

// KAN-146 C4: production names its own GitHub App (owner-created "QB Cadence", github.com/apps/qb-cadence), so the
// "Install on repositories" link exists in production. A plain var (public slug, not a secret).
test('KAN-146 C4: production GITHUB_APP_SLUG is the production App qb-cadence', () => {
  assert.equal((prod.vars || {}).GITHUB_APP_SLUG, 'qb-cadence');
});

// KAN-146 go 1 follow-up: wrangler defaulted preview_urls on for production (per-version preview URLs). Production
// serves only its workers.dev / custom-domain route; previews stay off.
test('KAN-146: production disables preview URLs', () => {
  assert.equal(prod.preview_urls, false);
});

// KAN-146 senior 11257: the Privacy notice says Cadence does not store its logs. Newly created Workers can have Workers
// Logs on by default, so production turns observability off explicitly (wrangler.toml wins on every deploy) and
// exports logs nowhere.
test('KAN-146 11257: production stores no logs (observability off, no logpush, no tail consumers)', () => {
  const o = prod.observability;
  assert.ok(o, '[env.production.observability] must be explicit');
  assert.equal(o.enabled, false);
  assert.ok(o.logs, '[env.production.observability.logs] must be explicit');
  assert.equal(o.logs.enabled, false);
  assert.equal(o.logs.invocation_logs, false);
  assert.notEqual(prod.logpush, true);
  assert.equal(prod.tail_consumers, undefined);
  assert.notEqual(cfg.logpush, true);
  assert.equal(cfg.tail_consumers, undefined);
});

// KAN-146 senior 11364 (post-release follow-up 1): staging holds an Anthropic key and AI_APPROVED as secrets, so the
// beta AI-off switch is committed for staging too (no more `--var CADENCE_BETA_NO_AI:yes` on each deploy). Neither
// environment commits the AI switch, GitHub write-back or the draft model as plain vars.
test('KAN-146 11364: staging and production both commit CADENCE_BETA_NO_AI = "yes"; no AI/write/draft switches as vars', () => {
  assert.equal(staging.vars.CADENCE_BETA_NO_AI, 'yes', '[env.staging.vars] must set CADENCE_BETA_NO_AI = "yes"');
  assert.equal(prod.vars.CADENCE_BETA_NO_AI, 'yes', '[env.production.vars] must set CADENCE_BETA_NO_AI = "yes"');
  for (const [where, vars] of [['production', prod.vars], ['staging', staging.vars]]) {
    for (const k of ['AI_APPROVED', 'CADENCE_GITHUB_WRITE', 'CADENCE_DRAFT_MODEL']) {
      assert.ok(!(k in vars), `${where}: ${k} must not be committed as a var`);
    }
  }
  assert.match(text, /KAN-146 11364/, 'the staging line cites KAN-146 11364');
});
