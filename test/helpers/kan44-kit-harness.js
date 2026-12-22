/**
 * kan44-kit-harness.js: TEST ONLY. Runs the walkthrough kit's own functions (scripts/qb31-walkthrough.sh) in bash with
 * fakes only (KAN-44 ruling 11144 tests). Nothing here starts Docker, a model, the network or a real key.
 *   allFns(bin)   every top-level kit function definition, with each bare `docker` renamed to `bin` (default "dockr",
 *                 a name a harness may define as a shell function) so the offline guard has nothing to refuse
 *   bash(script, { env, input })  runs `set -uo pipefail` + script; fd 9 (the operator's terminal in the kit) is
 *                 the input; credential variables are removed from the environment unless given; GNU sed semantics
 *                 (the kit targets Ubuntu): a `sed` -> gsed shim is put first on PATH where sed is BSD and gsed exists
 *   vars(d)       the kit's variables for evidence dir d, with a default fake `dockr` that lists volume names from
 *                 logs/volumes-now.txt and an empty, valid step 6 baseline
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const KIT = path.join(__dirname, '..', '..', 'scripts', 'qb31-walkthrough.sh');
const SRC = fs.readFileSync(KIT, 'utf8');
const KIT_SHA = crypto.createHash('sha256').update(fs.readFileSync(KIT)).digest('hex');
const CAND = 'a9a221a3d34be482c2f5357c9a027535e120fabf';
const KEY = 'sk-ant-api03-FAKE-test-k2-0123456789abcdef';
const CRED_VARS = ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_AUTH_TOKEN'];
const has = (name) => SRC.includes(`\n${name}() {`);
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');

function allFns(bin = 'dockr') {
  const lines = SRC.split('\n'); const out = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^([a-z_][a-z0-9_]*)\(\) \{(.*)$/.exec(lines[i]);
    if (!m) continue;
    if (/\}\s*$/.test(m[2])) { out.push(lines[i]); continue; }
    let j = i; while (j < lines.length && lines[j] !== '}') j++;
    out.push(lines.slice(i, j + 1).join('\n')); i = j;
  }
  return out.join('\n').replace(/docker-in-docker/g, 'dind').replace(/\bdocker\b/g, bin);
}

let shim;
/** A directory with sed -> gsed when the system sed is not GNU and gsed exists; '' otherwise (Linux: GNU already). */
function gnuSedShim() {
  if (shim !== undefined) return shim;
  shim = '';
  if (spawnSync('sed', ['--version'], { encoding: 'utf8' }).status === 0) return shim;
  const g = spawnSync('bash', ['-c', 'command -v gsed'], { encoding: 'utf8' }).stdout.trim();
  if (!g) return shim;
  shim = fs.mkdtempSync(path.join(os.tmpdir(), 'kan44-gsed-'));
  fs.symlinkSync(g, path.join(shim, 'sed'));
  process.on('exit', () => fs.rmSync(shim, { recursive: true, force: true }));
  return shim;
}

function cleanEnv(extra = {}) {
  const e = { ...process.env }; for (const k of CRED_VARS) delete e[k];
  const s = gnuSedShim(); if (s) e.PATH = `${s}:${e.PATH}`;
  const out = { ...e, ...extra };
  if (s && extra.PATH) out.PATH = `${s}:${extra.PATH}`;
  return out;
}
/** Ruling 11147 §2: the kit holds the key in an unexported shell variable (QB31_KEY), never in its environment. A
 *  harness given env.ANTHROPIC_API_KEY ("the key is present in the kit") gets it that way: unexported, as QB31_KEY. */
function keyed(script, env) {
  if (!Object.prototype.hasOwnProperty.call(env, 'ANTHROPIC_API_KEY')) return { script, env };
  const { ANTHROPIC_API_KEY: k, ...rest } = env;
  return { script: `QB31_KEY='${String(k).replace(/'/g, "'\\''")}'\n${script}`, env: rest };
}
const bash = (script, { env = {}, input = '' } = {}) => {
  const k = keyed(script, env);
  return spawnSync('bash', ['-c', `set -uo pipefail\nexec 9<&0\n${k.script}`], { encoding: 'utf8', env: cleanEnv(k.env), input, timeout: 90_000 });
};

const vars = (d) => `EV='${d}'; LOGS='${d}/logs'; STEPS='${d}/steps.tsv'; RUNS='${d}/run-ids.txt'; WORK='${d}/work'; QBDIR='${d}/work/quarterback'; DEMO='${d}/work/qb-demo'
QB_RUNS='${d}/runs'; QB_MODEL=deepseek-r1:7b; REF=${CAND}; FROM=1; NO_AGENT=0; MODE_K=1; WITH_CHECKPOINT=0; NO_LLM_CONTEXT=1; HAVE_MODEL=1
AGENT_MODEL=claude-opus-5-5; KIT_SHA256=${KIT_SHA}; KIT_FILE='${KIT}'; MODEL_ARGS="--agent-model $AGENT_MODEL"; CONTEXT_ARGS=--no-llm-context
REPO_URL=x; CHECKPOINT_REF=0123456789abcdef; PROXY_HOSTS_JS=''; ATTEMPT_MARKER='${d}/home/.qb31-attempt'; LOCK_FILE='${d}/home/.qb31-attempt.lock'; PAUSE_TTY='${d}/no-tty'; CURRENT_STEP=''
mkdir -p "$LOGS" "$WORK" "$QBDIR" "$QB_RUNS" '${d}/home'; touch "$STEPS" "$RUNS"
[ -e "$LOGS/volumes-before.txt" ] || : > "$LOGS/volumes-before.txt"; [ -e "$LOGS/resources-before.status" ] || echo ok > "$LOGS/resources-before.status"
[ -e "$LOGS/volumes-now.txt" ] || : > "$LOGS/volumes-now.txt"
dockr() { case "$1 \${2:-}" in "volume ls") cat "$LOGS/volumes-now.txt" ;; esac; return 0; }
# guards: a harness never reaches a real installer, service or agent (a stray call fails loudly instead)
for c in sudo apt-get curl ollama npm script git nohup systemctl pkill dockerd node; do eval "$c() { echo \"harness guard: $c \$*\" >&2; return 97; }"; done`;

const rows = (list) => list.map(([n, res]) => `${n}\tstub\tx\ty\t${res}\t1s\n`).join('');
const CLEAN = (tag) => `${tag}: 2 captured volume(s): 2 gone, 0 remain (0 in the step 6 baseline, 0 new run-owned)\nRESULT complete; cleanup clean\n`;

module.exports = { keyed, KIT, SRC, KIT_SHA, CAND, KEY, CRED_VARS, has, tmp, read, allFns, cleanEnv, bash, vars, rows, CLEAN, gnuSedShim };
