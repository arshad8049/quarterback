// KAN-146 senior 11409: load an OLD Cadence Worker straight from git history, so rollback / roll-forward drills
// run against the real baseline code without a sibling worktree. The Worker's own source (cadence/worker,
// cadence/public/js, cadence/fixtures, cadence/package.json) at the given commit is written into a fresh temp
// directory with `git show`, then imported. Nothing is fetched: when the commit is not in the local object store
// (a shallow CI clone, a tarball, no git) loadBaseline returns { skip: '<reason>' } and the drill skips with it.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const PATHS = ['cadence/worker', 'cadence/public/js', 'cadence/fixtures', 'cadence/package.json'];

// Senior 11474: exactly three read operations against local history, one frozen options object, no shell. The
// isolation test (kan143-d5-isolation-11457.test.js) pins this shape; changing it needs a deliberate review there.
const GIT_OPTS = Object.freeze({ cwd: HERE, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20 });
const gitRevParse = rev => execFileSync('git', ['rev-parse', '--verify', '--quiet', `${rev}^{commit}`], GIT_OPTS);
const gitLsTree = commit => execFileSync('git', ['ls-tree', '-r', '-z', '--full-tree', '--name-only', commit, '--', ...PATHS], GIT_OPTS);
const gitShow = (commit, f) => execFileSync('git', ['show', `${commit}:${f}`], GIT_OPTS);

export async function loadBaseline(rev) {
  let commit;
  try {
    commit = gitRevParse(rev).toString().trim();
  } catch {
    return { skip: `baseline ${rev} is not in the local git history (shallow clone or no git); fetch it (git fetch --unshallow) to run this drill` };
  }
  const files = gitLsTree(commit).toString().split('\0').filter(Boolean);
  if (!files.some(f => f === 'cadence/worker/index.js')) return { skip: `baseline ${rev} has no cadence/worker/index.js` };
  const root = mkdtempSync(join(tmpdir(), `cadence-${rev.slice(0, 12)}-`));
  process.on('exit', () => { try { rmSync(root, { recursive: true, force: true }); } catch {} });
  for (const f of files) {
    const out = join(root, f);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, gitShow(commit, f));
  }
  const mod = await import(pathToFileURL(join(root, 'cadence/worker/index.js')).href);
  return { skip: false, commit, root, worker: mod.default, Workspace: mod.Workspace };
}
