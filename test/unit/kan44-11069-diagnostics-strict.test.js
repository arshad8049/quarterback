/**
 * KAN-44 senior review 11069 of PR #69.
 *
 * Item 3 (blocking): the first agentDiagnostics matched auth phrases ANYWHERE in stdout/stderr of ANY non-completed
 * stage, so agent prose or quoted repository text ("I updated the test for invalid api key; now ENOENT"), or a
 * timed-out stage carrying the phrase, was called a rejected credential. Now agent_auth needs:
 *   - the execution_error state (timeout, OOM, cancellation and infra causes are kept as they are), and
 *   - a recognizable terminal error form: the LAST non-empty line of stdout or stderr is, from its first character,
 *     Claude Code's own message ("Invalid API key · Please run /login", "OAuth token has expired. …") or the API's
 *     error line (`API Error: 401 {…"type":"authentication_error"…}`); and stdout, when it is the source, is short
 *     (a terminal error, not the agent's prose).
 * Item 4: npm_config_update_notifier=false is a fixed literal in AGENT_ENV and reaches the actual agent docker
 * arguments; the proxy policy is unchanged.
 * Fixtures and DUMMY values only.
 */
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { agentDiagnostics } = require('../../lib/sandbox/agent-diagnostics');
const CLI = 'Invalid API key · Please run /login';
const API = 'API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}';
const OAUTH = 'OAuth token has expired. Please obtain a new token or refresh your existing token.';
const cls = (state, stdout, stderr = '') => agentDiagnostics({ state, exit_code: 1, stdout, stderr }).failure_class;

describe('11069 #3: positives stay positive', () => {
  test('Claude Code\'s own message, the API error line, an expired OAuth token (execution_error)', () => {
    assert.equal(cls('execution_error', `${CLI}\n`), 'agent_auth');
    assert.equal(cls('execution_error', '', `${API}\n`), 'agent_auth');
    assert.equal(cls('execution_error', `${OAUTH}\n`), 'agent_auth');
  });
});

describe('11069 #3: negatives', () => {
  test('an unrelated failure whose prose mentions the phrase', () => {
    assert.equal(cls('execution_error', 'I updated the test for invalid api key; now ENOENT\n'), null);
    assert.equal(cls('execution_error', 'Error: ENOENT\n', 'test "rejects an invalid api key" failed\n'), null);
  });
  test('quoted or negated text', () => {
    assert.equal(cls('execution_error', `> ${CLI}\n`), null);
    assert.equal(cls('execution_error', `"${CLI}"\n`), null);
    assert.equal(cls('execution_error', 'This is not an Invalid API key · Please run /login problem\n'), null);
    assert.equal(cls('execution_error', '', `  ${API} (from a fixture)\n`), null);
  });
  test('the phrase not on the last line, or after long agent prose', () => {
    assert.equal(cls('execution_error', `${CLI}\nthen I fixed the tests and the build failed\n`), null);
    assert.equal(cls('execution_error', `${Array.from({ length: 12 }, (_, i) => `step ${i}`).join('\n')}\n${CLI}\n`), null);
  });
  test('timeout, OOM, cancellation and infra keep their own cause even with the exact message', () => {
    for (const s of ['timeout', 'oom', 'cancelled', 'infra_error', 'setup_failed']) {
      assert.equal(cls(s, `${CLI}\n`), null, s);
      assert.equal(cls(s, '', `${API}\n`), null, s);
    }
  });
});

describe('11069 #4: npm update check off in the agent stage', () => {
  const D = require('../../lib/sandbox/docker');
  let seen, real;
  before(() => { real = { runStage: D.runStage, ensureImage: D.ensureImage }; D.ensureImage = async () => {}; D.runStage = async (n, args) => { seen = args; return { state: 'completed' }; }; });
  after(() => Object.assign(D, real));
  test('a literal AGENT_ENV entry that reaches the agent container\'s docker arguments', async () => {
    const { AGENT_ENV, runAgent } = require('../../lib/sandbox/agent');
    assert.ok(AGENT_ENV.includes('npm_config_update_notifier=false'));
    await runAgent({ runId: 'qb-t', mount: () => [] }, { mount: () => [] }, { briefing: 'b' });
    const i = seen.indexOf('npm_config_update_notifier=false');
    assert.ok(i > 0 && seen[i - 1] === '-e', 'passed as -e npm_config_update_notifier=false');
  });
  test('the proxy policy is unchanged: INFERENCE still allows only api.anthropic.com', () => {
    const src = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'lib', 'sandbox', 'egress.js'), 'utf8');
    assert.doesNotMatch(src, /registry\.npmjs\.org[^\n]*INFERENCE|INFERENCE[^\n]*registry\.npmjs\.org/);
  });
});
