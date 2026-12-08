/**
 * recording-fakes.js — TEST ONLY. Recording stand-ins for `docker` and `claude`, written into a fresh temp
 * directory, for the offline credential guard tests (docs/review/incidents/2026-11-28-live-auth-call.md).
 *
 *   dir/docker, dir/claude   put FIRST on PATH: any bare `docker` / `claude` spawn lands here and is logged to
 *                            dir/path.log, then fails. They must record nothing.
 *   dir/fake-docker-bin      used as QB_DOCKER_BIN; logs to dir/bin.log. FAKE_DOCKER_MODE=answer makes it answer
 *                            like a daemon with a stored login (refresh OK, a far-future expiry, copy OK);
 *                            otherwise every command fails (exit 1).
 *
 * dir/fake-docker-bin is registered as an explicit fake (KAN-44 10908); dir/docker and dir/claude never are.
 * Every value these fakes see or print is a dummy. Nothing here talks to a real Docker or a real Claude.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { registerFake } = require('./fake-registry');

const FAKE_BIN = `#!${process.execPath}
const fs = require('fs');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.FAKE_BIN_LOG, JSON.stringify(args) + '\\n');
if (process.env.FAKE_DOCKER_MODE !== 'answer') process.exit(1);
const all = args.join(' ');
if (args[0] === 'logs') { process.stdout.write('squid up\\n'); process.exit(0); }
if (args[0] === 'image' && args[1] === 'inspect') { process.stdout.write('sha256:' + '0'.repeat(64) + '\\n'); process.exit(0); }
if (args[0] === 'run' && args.includes('jq')) { process.stdout.write(String(Date.now() + 365 * 24 * 3600 * 1000) + '\\n'); process.exit(0); }
if (args[0] === 'run' && /exec claude -p/.test(all)) { process.stdout.write('OK\\n'); process.exit(0); }
process.exit(0);
`;

const PATH_FAKE = (name) => `#!/bin/sh
echo "${name} $*" >> "$(dirname "$0")/path.log"
exit 1
`;

/** `register` (default true): register dir/fake-docker-bin as an explicit fake (test/helpers/fake-registry.js). The PATH
 *  stand-ins (dir/docker, dir/claude) are NEVER registered: anything reaching them is a live call that slipped through. */
function makeFakes({ register = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-offline-fakes-'));
  fs.writeFileSync(path.join(dir, 'docker'), PATH_FAKE('docker'), { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'claude'), PATH_FAKE('claude'), { mode: 0o755 });
  const bin = path.join(dir, 'fake-docker-bin');
  fs.writeFileSync(bin, FAKE_BIN, { mode: 0o755 });
  if (register) registerFake(bin);
  const read = (f) => (fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean) : []);
  return {
    dir, bin,
    pathCalls: () => read('path.log'),
    binCalls: () => read('bin.log').map((l) => JSON.parse(l)),
    /** An environment with no Mode K variable, the fakes first on PATH, the fake QB_DOCKER_BIN and a dummy volume name. */
    env: (extra = {}) => {
      const env = { ...process.env };
      for (const k of ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'QB_OFFLINE', 'NODE_OPTIONS']) delete env[k];
      return { ...env, PATH: `${dir}:/usr/bin:/bin`, QB_DOCKER_BIN: bin, FAKE_BIN_LOG: path.join(dir, 'bin.log'),
        QB_AUTH_VOLUME: 'qb-test-dummy-auth-volume', ...extra };
    },
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

module.exports = { makeFakes };
