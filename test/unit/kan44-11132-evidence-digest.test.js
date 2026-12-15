/**
 * KAN-44 11132 item 1: candidate evidence matches digest-pinned base images through RepoDigests.
 *
 * Run 49632159513 (candidate a9a221a) failed its report because findImage matched the Dockerfile base reference
 * `ubuntu/squid:6.6-24.04_beta@sha256:…` against RepoTags only; Docker records a digest-pulled image with empty
 * RepoTags and the reference in RepoDigests. Rule: a digest reference (with or without a tag) needs the exact
 * repository and the full digest in RepoDigests, before and after; only the tag on the final path component is
 * stripped (registry ports and namespaces stay); only equivalent Docker Hub names are normalised; no fallback to
 * tags and no digest-only match across repositories. Tag-only references behave exactly as before.
 *
 * Item 6: the node base's index digest, platform and image ID are recorded distinctly; a platform manifest digest
 * only when the inspect output already carries one; drift from the 11132 record is a non-failing note.
 *
 * Fixtures copy the real `docker image inspect` fields of run 49632159513's ev-integration images-*.json.
 */
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const E = require('../../scripts/candidate-evidence');

const SQ = 'sha256:6a097f68bae708cedbabd6188d68c7e2e7a38cedd05a176e1cc0ba29e3bbe029';
const L = (n) => `sha256:${String(n).repeat(64).slice(0, 64)}`;
const SQUID = { Id: 'sha256:f49c57d208193ab0d5468e8daedf2eb48d78b3a842bd1d9f8849db13d566b024', RepoTags: [],
  RepoDigests: [`ubuntu/squid@${SQ}`], Os: 'linux', Architecture: 'amd64', RootFS: { Layers: [L(1), L(2), L(3)] } };
const PROXY = { Id: 'sha256:345cafb1ec5d73a2bed3bccc351e1f8f52632c085e4d1a4ed54113db19141202', RepoTags: ['qb-sandbox-proxy:c-1ef322885a869b90'],
  RepoDigests: [], Os: 'linux', Architecture: 'amd64', RootFS: { Layers: [L(1), L(2), L(3), L(4), L(5), L(6)] } };
const NODE = { Id: 'sha256:171871cd5a058e209fa2aa446dd48b41e2eeb0f86e81b9f5b2b1d22c65192670', RepoTags: ['node:24-bookworm-slim'],
  RepoDigests: ['node@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8'], Os: 'linux', Architecture: 'amd64',
  RootFS: { Layers: [L(7), L(8)] } };
const AGENT = { Id: L('a'), RepoTags: ['qb-sandbox-agent:c-4b166ca34296ddda'], RepoDigests: [], Os: 'linux', Architecture: 'amd64',
  RootFS: { Layers: [L(7), L(8), L(9)] } };
const P_SQ = (base = `ubuntu/squid:6.6-24.04_beta@${SQ}`) => [{ built: 'qb-sandbox-proxy:c-1ef322885a869b90', base }];
const P_NODE = [{ built: 'qb-sandbox-agent:c-4b166ca34296ddda', base: 'node:24-bookworm-slim' }];
const ok = (pairs, after, before) => E.imageIdentity(pairs, after, before);

describe('11132: digest-pinned bases match RepoDigests (exact repository + full digest)', () => {
  test('the real empty-RepoTags squid shape (tag + digest reference): identified', () => {
    const r = ok(P_SQ(), [PROXY, SQUID], [SQUID]);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.images[0].base_id, SQUID.Id);
  });
  test('digest-only reference (no tag): identified', () => assert.equal(ok(P_SQ(`ubuntu/squid@${SQ}`), [PROXY, SQUID], [SQUID]).ok, true));
  test('equivalent Docker Hub names: docker.io/ and index.docker.io/ prefixes match the bare record', () => {
    assert.equal(ok(P_SQ(`docker.io/ubuntu/squid:6.6-24.04_beta@${SQ}`), [PROXY, SQUID], [SQUID]).ok, true);
    assert.equal(ok(P_SQ(`index.docker.io/ubuntu/squid@${SQ}`), [PROXY, SQUID], [SQUID]).ok, true);
    const off = { ...SQUID, RepoDigests: [`debian@${SQ}`] };
    assert.equal(ok(P_SQ(`docker.io/library/debian:trixie-slim@${SQ}`), [PROXY, off], [off]).ok, true, 'library/ for an official image');
  });
  test('wrong repository with the right digest: not ok (no cross-repository digest match)', () => {
    const other = { ...SQUID, RepoDigests: [`evil/squid@${SQ}`] };
    assert.equal(ok(P_SQ(), [PROXY, other], [other]).ok, false);
  });
  test('a registry host with a port keeps its port and namespace', () => {
    const reg = { ...SQUID, RepoDigests: [`localhost:5000/ns/squid@${SQ}`] };
    assert.equal(ok(P_SQ(`localhost:5000/ns/squid:v1@${SQ}`), [PROXY, reg], [reg]).ok, true);
    assert.equal(ok(P_SQ(`localhost:5001/ns/squid:v1@${SQ}`), [PROXY, reg], [reg]).ok, false, 'another port is another registry');
    assert.equal(ok(P_SQ(`ns/squid:v1@${SQ}`), [PROXY, reg], [reg]).ok, false, 'a private registry is not Docker Hub');
  });
  test('wrong digest even with a matching tag: not ok (no tag fallback)', () => {
    const tagged = { ...SQUID, RepoTags: ['ubuntu/squid:6.6-24.04_beta'], RepoDigests: [`ubuntu/squid@${L('b')}`] };
    assert.equal(ok(P_SQ(), [PROXY, tagged], [tagged]).ok, false);
  });
  test('missing digest even with a matching tag: not ok', () => {
    const tagged = { ...SQUID, RepoTags: ['ubuntu/squid:6.6-24.04_beta'], RepoDigests: [] };
    assert.equal(ok(P_SQ(), [PROXY, tagged], [tagged]).ok, false);
  });
  test('digest present after the job but not before: not ok', () => {
    const before = { ...SQUID, RepoDigests: [] };
    assert.equal(ok(P_SQ(), [PROXY, SQUID], [before]).ok, false);
  });
  for (const bad of [`ubuntu/squid:6.6@sha256:abc`, `ubuntu/squid@md5:${'0'.repeat(32)}`, `UBUNTU/squid@${SQ}`, `ubuntu//squid@${SQ}`,
    `@${SQ}`, `ubuntu/squid:@${SQ}`, `ubuntu/squid:6.6-24.04_beta@${SQ}@${SQ}`, '', null, 42, {}])
    test(`malformed reference ${JSON.stringify(bad)}: not ok, never a throw`, () => {
      let r;
      assert.doesNotThrow(() => { r = ok(P_SQ(bad), [PROXY, SQUID], [SQUID]); });
      assert.equal(r.ok, false);
    });
  test('pre/post image ID mismatch on a digest reference: not ok', () => {
    assert.equal(ok(P_SQ(), [PROXY, SQUID], [{ ...SQUID, Id: L('c') }]).ok, false);
  });
  test('bad layer prefix on a digest reference: not ok', () => {
    assert.equal(ok(P_SQ(), [{ ...PROXY, RootFS: { Layers: [L(9), L(2), L(3), L(4)] } }, SQUID], [SQUID]).ok, false);
  });
});

describe('11132: tag-only references behave exactly as before', () => {
  test('tag-only node base: identified as before', () => assert.equal(ok(P_NODE, [AGENT, NODE], [NODE]).ok, true));
  test('tag-only: docker.io/library/ RepoTags still match a bare reference', () => {
    const hub = { ...NODE, RepoTags: ['docker.io/library/node:24-bookworm-slim'] };
    assert.equal(ok(P_NODE, [AGENT, hub], [hub]).ok, true);
  });
  test('tag-only: a missing registry digest is still not ok', () => {
    const nod = { ...NODE, RepoDigests: [] };
    assert.equal(ok(P_NODE, [AGENT, nod], [nod]).ok, false);
  });
  test('the three-pair shape of run 49632159513 is identified as a whole', () => {
    const r = ok([...P_NODE, ...P_SQ()], [AGENT, PROXY, NODE, SQUID], [NODE, SQUID]);
    assert.equal(r.ok, true, JSON.stringify(r.images.map((i) => i.problems)));
  });
});

describe('11132 item 6: node base index digest, platform and image ID recorded distinctly; drift is a note', () => {
  test('recorded fields: index digest (RepoDigests), platform, image ID; manifest digest null when not in inspect', () => {
    const i = ok(P_NODE, [AGENT, NODE], [NODE]).images[0];
    assert.deepEqual(i.base_repo_digests, NODE.RepoDigests);
    assert.equal(i.base_platform, 'linux/amd64');
    assert.equal(i.base_id, NODE.Id);
    assert.equal(i.base_manifest_digest, null, 'never looked up from a registry');
    assert.deepEqual(i.notes || [], [], 'matches the 11132 record: no drift note');
  });
  test('a platform manifest digest already in the inspect output (Descriptor) is recorded', () => {
    const withDesc = { ...NODE, Descriptor: { digest: L('d'), mediaType: 'application/vnd.oci.image.manifest.v1+json' } };
    assert.equal(ok(P_NODE, [AGENT, withDesc], [withDesc]).images[0].base_manifest_digest, L('d'));
  });
  test('drift from the 11132 node record is a non-failing note', () => {
    const drift = { ...NODE, Id: L('e'), RepoDigests: [`node@${L('f')}`] };
    const r = ok(P_NODE, [{ ...AGENT }, drift], [drift]);
    assert.equal(r.ok, true, 'drift does not fail identity');
    assert.ok((r.images[0].notes || []).some((n) => /drift/.test(n) && /index/.test(n)), JSON.stringify(r.images[0].notes));
    assert.ok((r.images[0].notes || []).some((n) => /drift/.test(n) && /image ID/.test(n)));
  });
});
