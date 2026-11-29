/**
 * preload-dotenv-spy.js — `node --require` hook (TEST ONLY). Every `require('dotenv')` is recorded in
 * $QB_TEST_DOTENV_LOG and answered with a stub whose config() loads NOTHING, so a test can prove a benchmark entry
 * point refuses Mode S before it would read any .env file (where an API key could be found and silently used:
 * KAN-44 10908, Bench Mode S decision). No .env file is ever read while this hook is loaded.
 */
const fs = require('fs');
const Module = require('module');

const load = Module._load;
Module._load = function patchedLoad(request, ...rest) {
  if (request === 'dotenv') {
    if (process.env.QB_TEST_DOTENV_LOG) fs.appendFileSync(process.env.QB_TEST_DOTENV_LOG, 'dotenv required\n');
    return { config: () => ({ parsed: {} }) };
  }
  return load.call(this, request, ...rest);
};
