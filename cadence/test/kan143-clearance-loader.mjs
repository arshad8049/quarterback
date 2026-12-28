// KAN-143 senior 11457: TEST-ONLY module hook that loads cadence/eval/kan143/live-provider.mjs as a deliberate fixture,
// independent of the shipping SENIOR_CODE_CLEARANCE constant:
//   uncleared  -> SENIOR_CODE_CLEARANCE = null           (the refusal case, whatever the shipping value is)
//   cleared    -> SENIOR_CODE_CLEARANCE = FIXTURE_VALUE  (the positive path; only ever used in the sandbox:
//                                                         temporary home, offline, simulated clock, fake transport)
// It rewrites exactly the one constant line (and fails loudly if that line is not found exactly once) and appends
// `export const QBTEST_FIXTURE = '<mode>'` so a test can prove it is running against the fixture. The shipping file is
// never modified, and nothing outside cadence/test registers this hook.
const MODES = ['uncleared', 'cleared'];
export const FIXTURE_VALUE = 'KAN143-TEST-FIXTURE-CLEARANCE (simulated in a sandboxed test; never shipped)';
const TARGET = /\/cadence\/eval\/kan143\/live-provider\.mjs$/;
const LINE = /^export const SENIOR_CODE_CLEARANCE = .*;$/m;
let mode = null;

export function initialize(data) {
  mode = data?.clearance;
  if (!MODES.includes(mode)) throw new Error(`kan143 clearance fixture: unknown mode ${JSON.stringify(mode)} (use ${MODES.join(' or ')})`);
}

export async function load(url, context, next) {
  const r = await next(url, context);
  if (!url.startsWith('file:') || !TARGET.test(new URL(url).pathname)) return r;
  // a fixture hook registered later (e.g. a test asking for `uncleared` inside a run simulating `cleared`) wins
  const src = String(r.source).replace(/\nexport const QBTEST_FIXTURE = .*;\n$/, '\n');
  const n = (src.match(new RegExp(LINE.source, 'gm')) || []).length;
  if (n !== 1) throw new Error(`kan143 clearance fixture: expected exactly one SENIOR_CODE_CLEARANCE line in ${url}, found ${n}`);
  const value = mode === 'uncleared' ? 'null' : JSON.stringify(FIXTURE_VALUE);
  const source = src.replace(LINE, `export const SENIOR_CODE_CLEARANCE = ${value};`) + `\nexport const QBTEST_FIXTURE = ${JSON.stringify(mode)};\n`;
  return { ...r, source, shortCircuit: true };
}
