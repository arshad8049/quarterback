/**
 * lib/credential-mode.js — which credential mode a run uses, and the benchmark rule (KAN-44 10908, Bench Mode S
 * decision). Deliberately tiny and dependency-free: a benchmark entry point loads it FIRST, before any module that
 * reads a .env file.
 *
 *   Mode K: ANTHROPIC_API_KEY or CLAUDE_CODE_OAUTH_TOKEN set in the environment (a billed API run, or a long-lived token).
 *   Mode S: neither; the stored subscription login (lib/sandbox/auth.js), which only the qb CLI may use.
 *
 * Benchmarks never use Mode S: no capability is granted to bench entry points, and they refuse up front with
 * BENCH_MODE_S_MESSAGE. They also never fall back to an API key found in a .env file: benchModeK() returns a function
 * that, called after the modules that load .env files, removes every Mode K variable the original environment did
 * not have.
 */
const MODE_K_VARS = ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN'];
const BENCH_MODE_S_MESSAGE = 'Mode S (subscription) is not permitted for benchmark runs; set a Mode K variable only if you intend a billed API run, KAN-44 10908';

const modeKVariable = (env = process.env) => MODE_K_VARS.find((v) => env[v]) || null;

/** Throws BENCH_MODE_S_REFUSED unless the environment (as the user started the process) selects Mode K. */
function benchModeK(env = process.env) {
  const present = MODE_K_VARS.filter((v) => env[v]);
  if (!present.length) throw Object.assign(new Error(BENCH_MODE_S_MESSAGE), { code: 'BENCH_MODE_S_REFUSED' });
  return function dropFileSourcedKeys() { for (const v of MODE_K_VARS) if (!present.includes(v)) delete env[v]; };
}

module.exports = { MODE_K_VARS, BENCH_MODE_S_MESSAGE, modeKVariable, benchModeK };
