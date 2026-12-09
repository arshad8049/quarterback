/**
 * KAN-44 10969 correction 3: scripts/check-doc-links.js, the recorded doc/link check of the candidate qualification
 * workflow (relative links and #anchors in README.md and docs/**\/*.md; no network).
 */

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const C = require('../../scripts/check-doc-links');

const ROOT = path.join(__dirname, '..', '..');

/** An in-memory tree for checkLinks. */
function tree(files) {
  const root = '/r';
  const abs = Object.fromEntries(Object.entries(files).map(([k, v]) => [path.join(root, k), v]));
  const dirs = new Set();
  for (const k of Object.keys(abs)) for (let d = path.dirname(k); d !== root && d !== '/'; d = path.dirname(d)) dirs.add(d);
  return {
    run: (list) => C.checkLinks(root, list || Object.keys(files).filter((f) => f.endsWith('.md')), (p) => abs[p], (p) => p in abs || dirs.has(p)),
  };
}

describe('slug: GitHub heading anchors', () => {
  test('lowercase, punctuation dropped, spaces to hyphens, code / links / emphasis reduced to text', () => {
    assert.equal(C.slug('Getting Started'), 'getting-started');
    assert.equal(C.slug('What `qb doctor` checks (and why)'), 'what-qb-doctor-checks-and-why');
    assert.equal(C.slug('C2: the **host** [rules](x.md)'), 'c2-the-host-rules');
    assert.equal(C.slug('snake_case stays'), 'snake_case-stays');
    assert.equal(C.slug('KAN-44 / 10969'), 'kan-44--10969');
  });
  test('anchorsOf: repeated headings get -1, -2; setext headings; explicit <a name> / id; headings in code fences ignored', () => {
    const a = C.anchorsOf('# Setup\n\n## Setup\n\n## Setup\n\nTitle\n=====\n\n<a name="custom"></a>\n<div id="box"></div>\n\n```\n# not a heading\n```\n');
    for (const x of ['setup', 'setup-1', 'setup-2', 'title', 'custom', 'box']) assert.ok(a.has(x), x);
    assert.ok(!a.has('not-a-heading'));
  });
});

describe('checkLinks', () => {
  test('good relative links and anchors pass; external links are counted, never fetched', () => {
    const r = tree({
      'README.md': '# QB\n\nSee [the guide](docs/guide.md#install-it), [here](#qb), [dir](docs/), ![img](docs/a.png "t"), [web](https://example.com), [mail](mailto:x@example.invalid).\n\n[ref]: docs/guide.md\n',
      'docs/guide.md': '# Guide\n\n## Install it\n\nBack to [top](../README.md).\n',
      'docs/a.png': 'x',
    }).run();
    assert.equal(r.status, 'pass', JSON.stringify(r.broken));
    assert.equal(r.external_skipped, 2);
    assert.equal(r.anchors_checked, 2);
    assert.ok(r.relative >= 5);
  });
  test('a missing target fails with file and line', () => {
    const r = tree({ 'README.md': '# x\n\nsee [gone](docs/gone.md)\n' }).run();
    assert.equal(r.status, 'fail');
    assert.deepEqual(r.broken.map((b) => [b.file, b.line, b.target]), [['README.md', 3, 'docs/gone.md']]);
  });
  test('a missing #anchor fails (in another file and in the same file)', () => {
    const r = tree({ 'README.md': '# Top\n\n[a](docs/g.md#nope) [b](#also-nope)\n', 'docs/g.md': '# G\n' }).run();
    assert.equal(r.status, 'fail');
    assert.equal(r.broken.length, 2);
    assert.match(r.broken[0].reason, /#nope|#also-nope/);
  });
  test('links inside code spans and fenced blocks are not checked', () => {
    const r = tree({ 'README.md': '# x\n\n`[a](missing.md)`\n\n```md\n[b](missing2.md)\n```\n' }).run();
    assert.equal(r.status, 'pass', JSON.stringify(r.broken));
  });
  test('a link escaping the repository fails', () => {
    assert.equal(tree({ 'README.md': '[x](../../etc/passwd)\n' }).run().status, 'fail');
  });
  test('excluded historical files are listed with their reason, not hidden; only justified prefixes are excluded', () => {
    const r = tree({ 'README.md': '# x\n', 'docs/history/readme-2026-10.md': '[x](docs/gone.md)\n' }).run();
    assert.equal(r.status, 'pass');
    assert.deepEqual(r.excluded.map((e) => e.path), ['docs/history/readme-2026-10.md']);
    assert.ok(r.excluded[0].reason.length > 20);
    for (const e of C.EXCLUDED) { assert.match(e.prefix, /^docs\/history\//); assert.ok(e.reason.length > 20); }
  });
});

describe('the CLI on this repository', () => {
  test('README.md and docs/**/*.md have no broken relative link or anchor; the JSON result is recorded', () => {
    const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'qb-doclinks-')), 'docs.json');
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'check-doc-links.js'), ROOT, '--json', out], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const j = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.equal(j.status, 'pass');
    assert.ok(j.files_checked >= 40);
    assert.ok(j.relative > 50);
  });
  test('a directory that is not a git checkout is an error (exit 2), never a pass', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-doclinks-nogit-'));
    const out = path.join(dir, 'docs.json');
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'check-doc-links.js'), dir, '--json', out], { encoding: 'utf8', env: { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(dir) } });
    assert.equal(r.status, 2);
    assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).status, 'error');
  });
});
