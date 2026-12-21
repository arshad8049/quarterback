/**
 * KAN-44 senior ruling 11072 (volume and image decisions): the egress proxy base image is pinned to a verified
 * digest, with its source, platform and update rationale recorded beside the pin. No guessed digest: the value is the
 * manifest-list digest that registry-1.docker.io served for ubuntu/squid:latest and ubuntu/squid:6.6-24.04_beta on
 * 2026-12-13 (Docker-Content-Digest, read-only registry query; no image was pulled or run). Static check only.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const DOCKERFILE = fs.readFileSync(path.join(__dirname, '..', '..', 'sandbox', 'proxy', 'Dockerfile'), 'utf8');
const INDEX = 'sha256:6a097f68bae708cedbabd6188d68c7e2e7a38cedd05a176e1cc0ba29e3bbe029';

test('the proxy base is pinned by digest, never a floating tag alone', () => {
  const from = DOCKERFILE.split('\n').filter((l) => /^FROM /.test(l));
  assert.deepEqual(from, [`FROM ubuntu/squid:6.6-24.04_beta@${INDEX}`]);
  assert.doesNotMatch(DOCKERFILE, /ubuntu\/squid:latest\s*$/m);
});

test('the pin records its source, platform, verification date, declared volumes and update rationale', () => {
  for (const s of [/registry-1\.docker\.io/, /linux\/amd64 sha256:8fafd41d6ddceb295d26eea9938321d825ac5351c7e46cf6a8aa5d093b8ed1ce/,
    /2026-12-13/, /VOLUME \/var\/log\/squid \/var\/spool\/squid/, /To update:/]) {
    assert.match(DOCKERFILE, s);
  }
});
