/**
 * preload-offline.js — `node --require` hook loaded by `npm test` / `npm run test:ci` (package.json) for the WHOLE
 * unit run. It sets QB_OFFLINE=1 in the test runner process before any test file starts, so every test file and
 * every child process they start inherits it (lib/offline.js).
 *
 * In offline mode, docker/claude spawns that are not declared fakes and the Mode S live refresh fail closed with
 * OFFLINE_LIVE_CALL_BLOCKED, before any process starts. The test fakes (QB_DOCKER_BIN in a temp directory or under
 * test/) keep working. Incident and rationale: docs/review/incidents/2026-11-28-live-auth-call.md.
 * test/unit/offline-credential-guard.test.js (v) fails if this stops setting it or package.json stops loading it.
 */
process.env.QB_OFFLINE = '1';
