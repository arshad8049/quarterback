#!/usr/bin/env node
/**
 * scripts/check-doc-links.js — relative links and #anchors in README.md and docs/**\/*.md (KAN-44 10969, correction 3).
 *
 *   node scripts/check-doc-links.js [<root>] [--json <out.json>]
 *
 * Checks every RELATIVE link target (inline [t](x), images, reference definitions [id]: x, and HTML href / src) in the
 * tracked Markdown files: the path must exist, and a #anchor into a Markdown file (or into the same file) must name a
 * heading (GitHub slug rules, -1/-2 for repeats) or an explicit <a name> / id anchor. External links (any scheme, or
 * //host) are counted, never fetched: this check uses no network. Code spans and fenced code blocks are ignored.
 *
 * Exit 0 = pass, 1 = at least one broken link, 2 = the file list could not be read (never a pass).
 * Exclusions: EXCLUDED below, each with its justification; excluded files are listed in the result, not hidden.
 * No dependencies.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

// Historical records only, each justified; the result lists every excluded file. docs/history/ holds frozen copies of
// earlier documents (e.g. the README of 2026-10) whose relative links were written for their ORIGINAL location (the
// repository root), so they cannot resolve from docs/history/; rewriting them would change the historical record.
// Nothing current (README.md, docs/*.md, the living docs under docs/<area>/) may be added here.
const EXCLUDED = [
  { prefix: 'docs/history/', reason: 'frozen copies of earlier documents: their relative links were written for the original location (the repository root) and are kept verbatim as a historical record' },
];

function excludedBy(rel) { return EXCLUDED.find((e) => rel.startsWith(e.prefix)) || null; }

/** GitHub heading slug: lowercase, drop punctuation except - and _, spaces to -. */
function slug(text) {
  let t = String(text)
    .replace(/<[^>]+>/g, '')                                  // inline HTML
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')                 // links / images: their text
    .replace(/`([^`]*)`/g, '$1')                               // code spans: their text
    .replace(/(\*\*|__)(.+?)\1/g, '$2').replace(/(\*|_)(.+?)\1/g, '$2'); // emphasis markers
  t = t.trim().toLowerCase();
  return t.replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '').replace(/\s/g, '-');
}

/** Strip fenced code blocks and code spans so links inside code are not checked; keeps line numbers. */
function codeFree(text) {
  const lines = String(text).split('\n');
  let fence = null;
  return lines.map((l) => {
    const m = /^\s{0,3}(`{3,}|~{3,})/.exec(l);
    if (fence) { if (m && m[1][0] === fence[0] && m[1].length >= fence.length) fence = null; return ''; }
    if (m) { fence = m[1]; return ''; }
    return l.replace(/(`+)[\s\S]*?\1/g, (s) => ' '.repeat(s.length));
  });
}

function anchorsOf(text) {
  const out = new Set();
  const seen = new Map();
  const lines = codeFree(text);
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    let h = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(l);
    let heading = h ? h[1] : null;
    if (!heading && i + 1 < lines.length && l.trim() && /^\s{0,3}(=+|-+)\s*$/.test(lines[i + 1]) && !/^\s*([-*+]|\d+\.)\s/.test(l)) heading = l.trim();
    if (heading != null) {
      const raw = String(text).split('\n')[i];
      const hm = /^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$/.exec(raw);
      const s = slug(hm ? hm[1] : raw.trim());
      const n = seen.get(s) || 0;
      out.add(n ? `${s}-${n}` : s);
      seen.set(s, n + 1);
    }
    for (const m of l.matchAll(/<a\s[^>]*\b(?:name|id)\s*=\s*["']([^"']+)["']/gi)) out.add(m[1]);
    for (const m of l.matchAll(/<[a-z][^>]*\bid\s*=\s*["']([^"']+)["']/gi)) out.add(m[1]);
  }
  return out;
}

/** Every link in a Markdown text: { line, target }. */
function linksOf(text) {
  const out = [];
  const lines = codeFree(text);
  lines.forEach((l, i) => {
    const line = i + 1;
    for (const m of l.matchAll(/!?\[(?:[^\]\\]|\\.)*\]\(\s*(<[^>]*>|[^)\s]+(?:\([^)\s]*\)[^)\s]*)*)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/g)) out.push({ line, target: m[1].replace(/^<(.*)>$/, '$1') });
    const def = /^\s{0,3}\[[^\]]+\]:\s*(<[^>]*>|\S+)/.exec(l);
    if (def) out.push({ line, target: def[1].replace(/^<(.*)>$/, '$1') });
    for (const m of l.matchAll(/<(?:a|img)\s[^>]*\b(?:href|src)\s*=\s*["']([^"']+)["']/gi)) out.push({ line, target: m[1] });
  });
  return out;
}

const isExternal = (t) => /^[a-z][a-z0-9+.-]*:/i.test(t) || t.startsWith('//');

function checkLinks(root, files, read = (p) => fs.readFileSync(p, 'utf8'), exists = (p) => fs.existsSync(p)) {
  const res = { status: 'pass', files_checked: 0, links: 0, relative: 0, anchors_checked: 0, external_skipped: 0,
    broken: [], excluded: [], exclusions: EXCLUDED };
  const anchorCache = new Map();
  const anchorsFor = (abs) => { if (!anchorCache.has(abs)) anchorCache.set(abs, anchorsOf(read(abs))); return anchorCache.get(abs); };
  for (const rel of [...files].sort()) {
    const ex = excludedBy(rel);
    if (ex) { res.excluded.push({ path: rel, reason: ex.reason }); continue; }
    const abs = path.join(root, rel);
    const text = read(abs);
    res.files_checked++;
    for (const { line, target } of linksOf(text)) {
      res.links++;
      if (isExternal(target)) { res.external_skipped++; continue; }
      res.relative++;
      const hash = target.indexOf('#');
      let p = hash < 0 ? target : target.slice(0, hash);
      let anchor = hash < 0 ? null : target.slice(hash + 1);
      p = p.replace(/\?.*$/, '');
      try { p = decodeURIComponent(p); if (anchor != null) anchor = decodeURIComponent(anchor); } catch { /* keep raw */ }
      const dest = p === '' ? abs : (p.startsWith('/') ? path.join(root, p) : path.resolve(path.dirname(abs), p));
      const destRel = path.relative(root, dest);
      if (destRel.startsWith('..')) { res.broken.push({ file: rel, line, target, reason: 'points outside the repository' }); continue; }
      if (p !== '' && !exists(dest)) { res.broken.push({ file: rel, line, target, reason: `missing: ${destRel}` }); continue; }
      if (anchor && /\.md$/i.test(dest)) {
        res.anchors_checked++;
        const set = anchorsFor(dest);
        if (!set.has(anchor) && !set.has(anchor.toLowerCase())) res.broken.push({ file: rel, line, target, reason: `no heading or anchor "#${anchor}" in ${destRel}` });
      }
    }
  }
  res.broken.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
  res.status = res.broken.length ? 'fail' : 'pass';
  return res;
}

function docFiles(root) {
  const r = spawnSync('git', ['-C', root, 'ls-files', '-z', '--', 'README.md', 'docs/*.md', 'docs/**/*.md'], { maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(`git ls-files failed: ${String(r.stderr || '').trim().split('\n')[0]}`);
  return [...new Set(String(r.stdout).split('\0').filter(Boolean))];
}

function main(argv) {
  const a = [...argv];
  const i = a.indexOf('--json'); let out = null;
  if (i >= 0) { out = a[i + 1]; a.splice(i, 2); }
  const root = path.resolve(a[0] || '.');
  let res;
  try {
    const files = docFiles(root);
    if (!files.length) throw new Error('no README.md or docs/**/*.md tracked');
    res = checkLinks(root, files);
  } catch (e) {
    res = { status: 'error', error: e.message };
  }
  if (out) fs.writeFileSync(out, JSON.stringify(res, null, 2));
  if (res.status === 'error') { console.error(`doc links: ERROR ${res.error}`); process.exit(2); }
  for (const b of res.broken) console.log(`${b.file}:${b.line}: ${b.target}: ${b.reason}`);
  console.log(`doc links: ${res.status}; ${res.files_checked} files, ${res.relative} relative links, ${res.anchors_checked} anchors checked, ${res.external_skipped} external not fetched, ${res.broken.length} broken; excluded ${res.excluded.length} historical file(s)`);
  process.exit(res.status === 'pass' ? 0 : 1);
}

module.exports = { slug, anchorsOf, linksOf, checkLinks, codeFree, isExternal, EXCLUDED };

if (require.main === module) main(process.argv.slice(2));
