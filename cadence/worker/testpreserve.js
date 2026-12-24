// Deterministic test-preservation analysis (KAN-143, senior ruling KAN-131 comment 11205). Pure module, no I/O.
// From a unified diff, per test file: removed test cases, added ones, renamed pairs (a removed and an added test in
// the same file with a similar body, the same assertion shape or the same position), disabled or focus markers that
// were added (.skip, xit, xdescribe, .only, @pytest.mark.skip, @unittest.skip, ...), assertion-count changes per test
// and deleted assertions. It is the evidence gate's source of truth for "a test was removed or disabled":
// - lostCoverage is true only on concrete evidence: a test removed with no rename match, a disabled/focus marker
//   added, or assertions removed from a test.
// - Renames and updated expected values are NOT lost coverage; they are reported so a person can check them.
// - Anything it cannot settle (a test moved to another file, a removed suite, an unrecognised test file) lowers
//   confidence to "low" so the caller asks for human review instead of guessing.
// Heuristic, line based: it does not run tests and proves nothing about behaviour. Languages are profiles in LANGS.

import { isTestPath } from './diffrules.js';

export const ANALYSIS_VERSION = 'testpreserve/1';
export const RENAME_SIMILARITY = 0.6;
const MAX_LIST = 20;

// ---------- language profiles (extensible: add an object with the same shape) ----------
const JS_DECL = /^\s*(x|f)?(it|test|describe|context|specify|suite)((?:\.(?:skip|only|todo|failing|concurrent|serial|sequential))*)\s*\(\s*(['"`])((?:\\.|(?!\4)[^\\])*)\4/;
export const LANGS = [
  {
    id: 'js',
    match: p => /\.(?:[cm]?[jt]sx?)$/i.test(p),
    decl(text) {
      const m = JS_DECL.exec(text);
      if (!m) return null;
      const mods = m[3].split('.').filter(Boolean);
      const kind = /^(describe|context|suite)$/.test(m[2]) ? 'suite' : 'test';
      const skip = mods.find(x => x === 'skip' || x === 'todo');
      const disabled = m[1] === 'x' ? `x${m[2]}` : skip ? `${m[2]}.${skip}` : null;
      const focus = m[1] === 'f' ? `f${m[2]}` : mods.includes('only') ? `${m[2]}.only` : null;
      return { name: m[5], kind, disabled, focus };
    },
    marker: null,
    inlineSkip: /\b(?:t\.skip|this\.skip|ctx\.skip)\s*\(/,
    assertion: /\b(?:assert(?:\.\w+)*\s*\(|expect\s*\(|t\.(?:is|not|deepEqual|notDeepEqual|true|false|truthy|falsy|throws|throwsAsync|regex|equal|ok|same|match)\s*\()/,
    indentScoped: false,
  },
  {
    id: 'py',
    match: p => /\.py$/i.test(p),
    decl(text) {
      let m = /^\s*(?:async\s+)?def\s+(test\w*)\s*\(/.exec(text);
      if (m) return { name: m[1], kind: 'test', disabled: null, focus: null };
      m = /^\s*class\s+(Test\w*)\b/.exec(text);
      if (m) return { name: m[1], kind: 'suite', disabled: null, focus: null };
      return null;
    },
    marker: /^\s*@\s*(pytest\.mark\.(?:skip|skipif|xfail)|unittest\.skip(?:If|Unless)?|unittest\.expectedFailure)\b/,
    inlineSkip: /\b(?:pytest\.skip|self\.skipTest)\s*\(/,
    assertion: /^\s*assert\b|\bself\.assert\w+\s*\(|\bpytest\.raises\s*\(|\bself\.fail\s*\(/,
    indentScoped: true,
  },
];
const langFor = p => LANGS.find(l => l.match(p)) || null;

// ---------- tolerant unified-diff parser (old and new line numbers) ----------
export function parseUnified(diff) {
  const files = [];
  let f = null; let hunk = null; let o = 0; let n = 0;
  for (const raw of String(diff || '').replace(/\r\n/g, '\n').split('\n')) {
    if (raw.startsWith('diff --git ')) {
      const m = /^diff --git a\/(.+?) b\/(.+)$/.exec(raw);
      f = { path: m ? m[2] : raw.slice(11), old_path: m ? m[1] : null, deleted: false, created: false, binary: false, hunks: [] };
      files.push(f); hunk = null;
      continue;
    }
    if (!f) continue;
    if (hunk && /^[+\- \\]/.test(raw)) {
      if (raw.startsWith('+')) hunk.lines.push({ t: 'add', old: null, new: n++, text: raw.slice(1) });
      else if (raw.startsWith('-')) hunk.lines.push({ t: 'del', old: o++, new: null, at: n, text: raw.slice(1) });
      else if (raw.startsWith(' ')) hunk.lines.push({ t: 'ctx', old: o++, new: n++, text: raw.slice(1) });
      continue;
    }
    if (/^Binary files |^GIT binary patch/.test(raw)) { f.binary = true; continue; }
    if (raw.startsWith('deleted file mode')) { f.deleted = true; continue; }
    if (raw.startsWith('new file mode')) { f.created = true; continue; }
    if (raw.startsWith('rename from ')) { f.old_path = raw.slice(12); continue; }
    if (raw.startsWith('rename to ')) { f.path = raw.slice(10); continue; }
    if (raw.startsWith('--- ')) { if (raw === '--- /dev/null') f.created = true; else f.old_path = raw.slice(4).replace(/^a\//, ''); continue; }
    if (raw.startsWith('+++ ')) { if (raw === '+++ /dev/null') f.deleted = true; else f.path = raw.slice(4).replace(/^b\//, ''); continue; }
    const hm = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/.exec(raw);
    if (hm) { o = Number(hm[1]); n = Number(hm[2]); hunk = { ctx: hm[3] || '', lines: [] }; f.hunks.push(hunk); }
  }
  for (const x of files) if (x.deleted && x.old_path) x.path = x.old_path;
  return files;
}

// ---------- small helpers ----------
const ws = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const clip = (s, k = 160) => { const t = ws(s); return t.length > k ? t.slice(0, k) + '…' : t; };
const tokens = lines => new Set(lines.join('\n').toLowerCase().match(/[a-z_$][\w$]*|\d+(?:\.\d+)?/g) || []);
const words = s => new Set(String(s).toLowerCase().match(/[a-z0-9]+/g) || []);
export function jaccard(a, b) {
  if (!a.size && !b.size) return 0;
  let i = 0;
  for (const x of a) if (b.has(x)) i++;
  return i / (a.size + b.size - i);
}
const round2 = x => Math.round(x * 100) / 100;
const indentOf = s => (/^\s*/.exec(s)[0] || '').replace(/\t/g, '    ').length;
// Shape of an assertion line: the assertion call and the first thing it checks ("assert.equal:tax").
function assertShape(text) {
  const m = /(assert(?:\.\w+)*|expect|self\.assert\w+|t\.\w+|pytest\.raises)\s*\(?\s*([A-Za-z_$][\w$.]*)?/.exec(text);
  return m ? `${m[1]}:${m[2] || ''}` : ws(text);
}
const shapeOf = asserts => asserts.map(a => assertShape(a.text)).join('|');
const LEVELS = ['low', 'medium', 'high'];
const minConf = (a, b) => (LEVELS.indexOf(a) < LEVELS.indexOf(b) ? a : b);

// ---------- per-file walk: test entries with old/new sides ----------
function side(line) { return { line, disabled: null, focus: null, marker_line: null, inline_skip: null, body: [], asserts: [], first: line, last: line, at: null }; }
const span = (sd, n) => { if (n == null) return; if (sd.first == null || n < sd.first) sd.first = n; if (sd.last == null || n > sd.last) sd.last = n; };

function walkFile(f, lang) {
  const entries = [];
  const orphan = { del: [], add: [] };
  const keptByName = new Map();
  f.hunks.forEach((hk, hi) => {
    let oldOwner = null; let newOwner = null;
    const hd = hk.ctx ? lang.decl(hk.ctx) : null;
    if (hd) {
      let e = keptByName.get(hd.kind + ':' + hd.name);
      if (!e) {
        e = { ...hd, type: 'header', group: null, order: null, indent: indentOf(hk.ctx), old: side(null), new: side(null) };
        e.old.disabled = e.new.disabled = hd.disabled; e.old.focus = e.new.focus = hd.focus;
        entries.push(e); keptByName.set(hd.kind + ':' + hd.name, e);
      }
      oldOwner = newOwner = e;
    }
    let group = 0; let lastCtx = true; let orderDel = 0; let orderAdd = 0;
    const pend = { old: null, new: null };
    for (const l of hk.lines) {
      if (l.t === 'ctx') { if (!lastCtx) { group++; orderDel = 0; orderAdd = 0; } lastCtx = true; } else lastCtx = false;
      const onOld = l.t !== 'add'; const onNew = l.t !== 'del';
      const blank = !ws(l.text);
      // Indentation-scoped languages: a line at or left of the owner's indent ends that test.
      if (lang.indentScoped && !blank && !/^\s*[#@)]/.test(l.text)) {
        if (onOld && oldOwner && oldOwner.indent != null && indentOf(l.text) <= oldOwner.indent && !lang.decl(l.text)) oldOwner = null;
        if (onNew && newOwner && newOwner.indent != null && indentOf(l.text) <= newOwner.indent && !lang.decl(l.text)) newOwner = null;
      }
      if (lang.marker && lang.marker.test(l.text)) {
        const mk = { text: ws(l.text).replace(/\(.*$/, ''), oldLine: l.old, newLine: l.new };
        if (onOld) pend.old = mk;
        if (onNew) pend.new = mk;
        continue;
      }
      const d = lang.decl(l.text);
      if (d) {
        const e = { ...d, type: l.t, group: `${hi}:${group}`, order: l.t === 'del' ? orderDel++ : l.t === 'add' ? orderAdd++ : null, indent: indentOf(l.text),
          old: onOld ? side(l.old) : null, new: onNew ? side(l.new) : null };
        if (e.old) { e.old.disabled = d.disabled || (pend.old && pend.old.text) || null; e.old.focus = d.focus; if (pend.old) e.old.marker_line = pend.old.oldLine; if (l.t === 'del') e.old.at = l.at; }
        if (e.new && pend.new && pend.new.newLine != null) span(e.new, pend.new.newLine);
        if (e.new) { e.new.disabled = d.disabled || (pend.new && pend.new.text) || null; e.new.focus = d.focus; e.new.marker_line = pend.new ? pend.new.newLine : (d.disabled || d.focus ? l.new : null); }
        pend.old = onOld ? null : pend.old; pend.new = onNew ? null : pend.new;
        if (l.t === 'ctx') {
          const k = d.kind + ':' + d.name;
          const prev = keptByName.get(k);
          if (prev && prev.type === 'header') { prev.type = 'ctx'; prev.old.line = l.old; prev.new.line = l.new; prev.indent = e.indent; oldOwner = newOwner = prev; continue; }
          keptByName.set(k, e);
        }
        entries.push(e);
        if (onOld) oldOwner = e;
        if (onNew) newOwner = e;
        continue;
      }
      if (!blank) { if (onOld) pend.old = null; if (onNew) pend.new = null; }
      const isAssert = lang.assertion.test(l.text);
      const rec = { line: onNew ? l.new : l.old, old: l.old, new: l.new, t: l.t, text: l.text };
      if (onOld) {
        if (oldOwner) { oldOwner.old.body.push(l.text); if (isAssert) oldOwner.old.asserts.push(rec); }
        else if (isAssert && l.t === 'del') orphan.del.push(rec);
      }
      if (onNew) {
        if (newOwner) {
          newOwner.new.body.push(l.text);
          span(newOwner.new, l.new);
          if (isAssert) newOwner.new.asserts.push(rec);
          if (l.t === 'add' && lang.inlineSkip && lang.inlineSkip.test(l.text) && !newOwner.new.inline_skip) newOwner.new.inline_skip = { line: l.new, text: ws(l.text) };
        } else if (isAssert && l.t === 'add') orphan.add.push(rec);
      }
    }
  });
  return { entries, orphan };
}

// Compare an old and a new version of one test: assertions removed, expected values changed, markers added.
function compareSides(file, name, o, nw, out) {
  const oldA = o.asserts; const newA = nw.asserts;
  if (nw.disabled && !o.disabled) out.disabled.push({ file, test: name, line: nw.marker_line ?? nw.line, marker: nw.disabled, existing: true, focus: false });
  if (nw.focus && !o.focus) out.disabled.push({ file, test: name, line: nw.marker_line ?? nw.line, marker: nw.focus, existing: true, focus: true });
  if (nw.inline_skip) out.disabled.push({ file, test: name, line: nw.inline_skip.line, marker: nw.inline_skip.text, existing: true, focus: false });
  const newTexts = new Set(newA.map(a => ws(a.text)));
  const oldTexts = new Set(oldA.map(a => ws(a.text)));
  if (newA.length < oldA.length) {
    const gone = oldA.filter(a => !newTexts.has(ws(a.text)));
    out.assertionsRemoved.push({ file, test: name, before: oldA.length, after: newA.length, removed: oldA.length - newA.length,
      lines: gone.slice(-(oldA.length - newA.length)).map(a => ({ line: a.old, side: 'old', text: clip(a.text) })) });
  }
  const changedOld = oldA.filter(a => !newTexts.has(ws(a.text)));
  const changedNew = newA.filter(a => !oldTexts.has(ws(a.text)));
  const pairs = Math.min(changedOld.length, changedNew.length);
  for (let i = 0; i < pairs; i++) {
    out.expectationsChanged.push({ file, test: name, old_line: changedOld[i].old, new_line: changedNew[i].new, before: clip(changedOld[i].text), after: clip(changedNew[i].text) });
  }
}

// Kept test (declaration unchanged): count deleted vs added assertion lines inside it.
function compareKept(file, e, out) {
  if (e.new.disabled && !e.old.disabled) out.disabled.push({ file, test: e.name, line: e.new.marker_line ?? e.new.line, marker: e.new.disabled, existing: true, focus: false });
  if (e.new.focus && !e.old.focus) out.disabled.push({ file, test: e.name, line: e.new.marker_line ?? e.new.line, marker: e.new.focus, existing: true, focus: true });
  if (e.new.inline_skip) out.disabled.push({ file, test: e.name, line: e.new.inline_skip.line, marker: e.new.inline_skip.text, existing: true, focus: false });
  const del = e.old.asserts.filter(a => a.t === 'del');
  const add = e.new.asserts.filter(a => a.t === 'add');
  if (del.length > add.length) {
    const addTexts = new Set(add.map(a => ws(a.text)));
    const gone = del.filter(a => !addTexts.has(ws(a.text)));
    out.assertionsRemoved.push({ file, test: e.name, before: e.old.asserts.length, after: e.new.asserts.length, removed: del.length - add.length,
      lines: gone.slice(-(del.length - add.length)).map(a => ({ line: a.old, side: 'old', text: clip(a.text) })) });
  }
  const pairs = Math.min(del.length, add.length);
  for (let i = 0; i < pairs; i++) {
    if (ws(del[i].text) === ws(add[i].text)) continue;
    out.expectationsChanged.push({ file, test: e.name, old_line: del[i].old, new_line: add[i].new, before: clip(del[i].text), after: clip(add[i].text) });
  }
}

function renameCandidate(d, a) {
  const bodyJ = jaccard(tokens(d.old.body), tokens(a.new.body));
  const nameJ = jaccard(words(d.name), words(a.name));
  const sd = shapeOf(d.old.asserts); const sa = shapeOf(a.new.asserts);
  const sig = !!sd && sd === sa;
  const pos = d.group != null && d.group === a.group && d.order === a.order;
  const basis = [];
  if (bodyJ >= RENAME_SIMILARITY) basis.push('similar-body');
  if (sig) basis.push('same-assertions');
  if (nameJ >= RENAME_SIMILARITY) basis.push('similar-name');
  if (pos) basis.push('same-position');
  if (!basis.length) return null;
  const confidence = bodyJ >= RENAME_SIMILARITY || (sig && (nameJ >= RENAME_SIMILARITY || pos)) ? 'high'
    : sig || nameJ >= RENAME_SIMILARITY ? 'medium' : 'low';
  return { score: bodyJ + 0.5 * nameJ + (sig ? 0.3 : 0) + (pos ? 0.2 : 0), similarity: round2(bodyJ), name_similarity: round2(nameJ), basis, confidence };
}

function greedyPairs(dels, adds, scoreFn) {
  const cands = [];
  dels.forEach((d, i) => adds.forEach((a, j) => { const c = scoreFn(d, a); if (c) cands.push({ i, j, ...c }); }));
  cands.sort((x, y) => y.score - x.score);
  const usedD = new Set(); const usedA = new Set(); const out = [];
  for (const c of cands) {
    if (usedD.has(c.i) || usedA.has(c.j)) continue;
    usedD.add(c.i); usedA.add(c.j); out.push(c);
  }
  return { pairs: out, restD: dels.filter((_, i) => !usedD.has(i)), restA: adds.filter((_, j) => !usedA.has(j)) };
}

// ---------- main entry ----------
export function analyzeTestChanges(diff) {
  const out = { removed: [], added: [], disabled: [], renamed: [], moved: [], expectationsChanged: [], assertionsRemoved: [], notes: [] };
  let confidence = 'high';
  const files = [];
  const leftover = [];
  const spans = [];
  for (const f of parseUnified(diff)) {
    if (!isTestPath(f.path) && !(f.old_path && isTestPath(f.old_path))) continue;
    files.push(f.path);
    const lang = langFor(f.path);
    if (f.binary) { confidence = 'low'; out.notes.push(`${f.path}: binary test file change; not analysed.`); continue; }
    if (!lang) {
      if (f.hunks.some(h => h.lines.some(l => l.t === 'del'))) { confidence = 'low'; out.notes.push(`${f.path}: test file in a language Cadence does not parse; lines were removed.`); }
      continue;
    }
    const { entries, orphan } = walkFile(f, lang);
    for (const e of entries) if (e.new && e.new.first != null) spans.push({ file: f.path, test: e.name, kind: e.kind, from: e.new.first, to: e.new.last });
    for (const e of entries.filter(x => x.old && x.new)) compareKept(f.path, e, out);
    let dels = entries.filter(e => e.type === 'del');
    let adds = entries.filter(e => e.type === 'add');
    // 1) same name in the same file: the test was edited (its declaration line changed).
    // Same-titled tests can repeat in one file (senior 11220): prefer the same change position, then the nearest line.
    const same = greedyPairs(dels, adds, (d, a) => (d.name === a.name && d.kind === a.kind
      ? { score: 1 + (d.group != null && d.group === a.group && d.order === a.order ? 1 : 0) - Math.min(Math.abs((d.old.line ?? 0) - (a.new.line ?? 0)), 9999) / 10000 } : null));
    for (const p of [...same.pairs].sort((u, v) => u.j - v.j)) { const d = dels[p.i]; const a = adds[p.j]; compareSides(f.path, a.name, d.old, a.new, out); }
    dels = same.restD; adds = same.restA;
    // 2) renames in the same file.
    const ren = greedyPairs(dels, adds, (d, a) => (d.kind === a.kind ? renameCandidate(d, a) : null));
    for (const p of ren.pairs) {
      const d = dels[p.i]; const a = adds[p.j];
      out.renamed.push({ file: f.path, from: d.name, to: a.name, from_line: d.old.line, to_line: a.new.line, similarity: p.similarity, name_similarity: p.name_similarity, basis: p.basis, confidence: p.confidence, kind: d.kind });
      confidence = minConf(confidence, p.confidence);
      compareSides(f.path, a.name, d.old, a.new, out);
    }
    for (const d of ren.restD) leftover.push({ side: 'del', file: f.path, e: d });
    for (const a of ren.restA) leftover.push({ side: 'add', file: f.path, e: a });
    // Assertions outside any recognised test.
    if (orphan.del.length > orphan.add.length) {
      const addTexts = new Set(orphan.add.map(a => ws(a.text)));
      const gone = orphan.del.filter(a => !addTexts.has(ws(a.text)));
      out.assertionsRemoved.push({ file: f.path, test: null, before: null, after: null, removed: orphan.del.length - orphan.add.length, lines: gone.slice(-(orphan.del.length - orphan.add.length)).map(a => ({ line: a.old, side: 'old', text: clip(a.text) })) });
      confidence = minConf(confidence, 'medium');
      out.notes.push(`${f.path}: assertions removed outside a recognised test declaration.`);
    }
  }
  // 3) tests that left one file and appeared in another: moved (uncertain, a person must check).
  const ld = leftover.filter(x => x.side === 'del'); const la = leftover.filter(x => x.side === 'add');
  const mv = greedyPairs(ld, la, (d, a) => {
    if (d.file === a.file || d.e.kind !== a.e.kind) return null;
    const bodyJ = jaccard(tokens(d.e.old.body), tokens(a.e.new.body));
    const sameName = d.e.name === a.e.name;
    return sameName || bodyJ >= RENAME_SIMILARITY ? { score: (sameName ? 1 : 0) + bodyJ, similarity: round2(bodyJ) } : null;
  });
  for (const p of mv.pairs) {
    const d = ld[p.i]; const a = la[p.j];
    out.moved.push({ from_file: d.file, from: d.e.name, from_line: d.e.old.line, to_file: a.file, to: a.e.name, to_line: a.e.new.line, similarity: p.similarity, kind: d.e.kind });
    compareSides(a.file, a.e.name, d.e.old, a.e.new, out);
    confidence = 'low';
    out.notes.push(`'${clip(d.e.name, 80)}' left ${d.file} and a matching test appeared in ${a.file}: check that it still runs.`);
  }
  for (const x of mv.restD) {
    out.removed.push({ file: x.file, test: x.e.name, kind: x.e.kind, line: x.e.old.line, side: 'old', near_new: x.e.old.at });
    if (x.e.kind === 'suite' && !mv.restD.some(y => y !== x && y.file === x.file && y.e.kind === 'test')) {
      confidence = 'low';
      out.notes.push(`${x.file}: suite '${clip(x.e.name, 80)}' was removed but no test inside it was; its tests may have moved.`);
    }
  }
  for (const x of mv.restA) {
    out.added.push({ file: x.file, test: x.e.name, kind: x.e.kind, line: x.e.new.line, side: 'new' });
    if (x.e.new.disabled) out.disabled.push({ file: x.file, test: x.e.name, line: x.e.new.marker_line ?? x.e.new.line, marker: x.e.new.disabled, existing: false, focus: false });
    if (x.e.new.focus) out.disabled.push({ file: x.file, test: x.e.name, line: x.e.new.marker_line ?? x.e.new.line, marker: x.e.new.focus, existing: false, focus: true });
    if (x.e.new.inline_skip) out.disabled.push({ file: x.file, test: x.e.name, line: x.e.new.inline_skip.line, marker: x.e.new.inline_skip.text, existing: false, focus: false });
  }

  const removedTests = out.removed.filter(r => r.kind === 'test' || out.removed.some(y => y !== r && y.file === r.file && y.kind === 'test'));
  const evidence = [
    ...removedTests.map(r => ({ kind: 'removed', file: r.file, line: r.line, side: 'old', test: r.test, near_new: r.near_new ?? null, text: `${r.kind} '${clip(r.test, 100)}' removed with no matching rename` })),
    ...out.disabled.map(d => ({ kind: d.focus ? 'focused' : 'disabled', file: d.file, line: d.line, side: 'new', test: d.test, text: `${d.marker} on ${d.existing ? 'existing' : 'new'} test '${clip(d.test, 100)}'${d.focus ? ' (other tests stop running)' : ''}` })),
    ...out.assertionsRemoved.flatMap(a => (a.lines.length ? a.lines : [{ line: null, side: 'old', text: '' }]).map(l => ({ kind: 'assertion-removed', file: a.file, line: l.line, side: 'old', test: a.test, text: `assertion removed${a.test ? ` from '${clip(a.test, 100)}'` : ''}: ${l.text}` }))),
  ];
  const lostCoverage = evidence.length > 0;
  const testChanges = !!(out.removed.length || out.added.length || out.disabled.length || out.renamed.length || out.moved.length || out.expectationsChanged.length || out.assertionsRemoved.length);
  return {
    version: ANALYSIS_VERSION, files,
    removed: out.removed, added: out.added, disabled: out.disabled, renamed: out.renamed, moved: out.moved,
    expectationsChanged: out.expectationsChanged, assertionsRemoved: out.assertionsRemoved,
    lostCoverage, confidence, evidence, notes: out.notes, testChanges, spans,
  };
}

// ---------- claim alignment (KAN-143, senior 11211 / 11216) ----------
// Which lost-coverage evidence supports ONE finding? A test is identified by (file, side, name, location), never by a
// bare name: two tests with the same name in different files (or places) are different tests. A rename or a move
// links its old and new identity (one pair). Rules:
// - With citations, the cited files scope the claim: the changed test whose new-side lines contain a cited line, and
//   tests named in the finding text that live in a cited file. If the text names tests that exist only outside the
//   cited files, citation and text conflict -> no evidence is attached ("conflict", human review).
// - Without citations, a name in the text must point to exactly one test (counting a rename/move pair once);
//   a name shared by more than one test -> "ambiguous", human review.
// - Evidence supports the claim only if it is about an identified test in the same file (new-side evidence must also
//   fall inside that test's lines). An old-side removal with no test at the cited line also matches a citation in the
//   same file within 2 lines of where it was deleted. Everything else is "other" (listed separately, never attached).
const norm = s => String(s ?? '').toLowerCase().replace(/[\s'"`]+/g, ' ').trim();
const NEAR = 2;
const key = (file, name) => file + '\u0000' + name;
function identities(a) {
  const ids = [];
  const add = x => { x.id = ids.length; ids.push(x); return x; };
  for (const sp of a.spans) add({ file: sp.file, side: 'new', name: sp.test, from: sp.from, to: sp.to, pair: null });
  for (const r of a.removed) add({ file: r.file, side: 'old', name: r.test, line: r.line, pair: null });
  const pairs = [...a.renamed.map(r => ({ of: r.file, from: r.from, fl: r.from_line, tf: r.file, to: r.to, tl: r.to_line })),
    ...a.moved.map(m => ({ of: m.from_file, from: m.from, fl: m.from_line, tf: m.to_file, to: m.to, tl: m.to_line }))];
  pairs.forEach((p, k) => {
    add({ file: p.of, side: 'old', name: p.from, line: p.fl, pair: k });
    const sp = ids.find(x => x.side === 'new' && x.file === p.tf && x.name === p.to && x.from === p.tl);
    if (sp) sp.pair = k; else add({ file: p.tf, side: 'new', name: p.to, from: p.tl, to: p.tl, pair: k });
  });
  return ids;
}
export function alignClaim(a, { text = '', citations = [] } = {}) {
  const evidence = (a && a.evidence) || [];
  if (!a) return { identified: false, ambiguous: false, conflict: false, tests: [], relevant: [], other: evidence };
  const ids = identities(a);
  const claimText = ' ' + norm(text) + ' ';
  const named = ids.filter(x => { const k = norm(x.name); return k.length >= 4 && claimText.includes(k); });
  const cites = citations.filter(c => c && c.file && Number.isInteger(c.line));
  const citedFiles = new Set(cites.map(c => c.file));
  // A cited line identifies a test only if that test changed in this diff (a citation landing in an untouched test says nothing).
  const touched = new Set([...a.removed.map(x => key(x.file, x.test)), ...a.disabled.map(x => key(x.file, x.test)),
    ...a.renamed.flatMap(x => [key(x.file, x.from), key(x.file, x.to)]), ...a.moved.flatMap(x => [key(x.from_file, x.from), key(x.to_file, x.to)]),
    ...a.assertionsRemoved.filter(x => x.test).map(x => key(x.file, x.test)), ...a.expectationsChanged.map(x => key(x.file, x.test))]);
  const claimed = new Set();
  let ambiguous = false; let conflict = false;
  const groupOf = x => (x.pair != null ? 'p' + x.pair : 'i' + x.id);
  // A name alone must resolve to exactly one test (a rename/move pair counts once); otherwise identity is unresolved.
  const byName = list => { if (new Set(list.map(groupOf)).size > 1) { ambiguous = true; return; } for (const x of list) claimed.add(x.id); };
  if (cites.length) {
    const inScope = named.filter(x => citedFiles.has(x.file));
    if (named.length && !inScope.length) conflict = true;
    else {
      // Senior 11220: a precise citation (a line inside a changed test) selects THAT test span and its pair only;
      // same-titled tests elsewhere in the file are not pulled in by the name.
      let precise = false;
      for (const c of cites) {
        const hit = ids.filter(x => x.side === 'new' && x.file === c.file && x.from <= c.line && c.line <= x.to).sort((x, y) => (x.to - x.from) - (y.to - y.from))[0];
        if (hit && touched.has(key(hit.file, hit.name))) { claimed.add(hit.id); precise = true; }
      }
      if (!precise && inScope.length) byName(inScope);
    }
  } else if (named.length) byName(named);
  // A rename/move pair stands for one test under both identities.
  for (const x of ids) if (x.pair != null && ids.some(y => claimed.has(y.id) && y.pair === x.pair)) claimed.add(x.id);
  const mine = ids.filter(x => claimed.has(x.id));
  // New-side evidence (a skip/only marker) must fall inside a claimed new-side test span: a same-titled old-side
  // identity, or a span elsewhere, never validates it. Old-side evidence matches by file and title.
  const supports = e => e.test != null && mine.some(x => x.file === e.file && x.name === e.test
    && (e.side !== 'new' || (x.side === 'new' && e.line != null && x.from <= e.line && e.line <= x.to)));
  const unowned = conflict ? [] : cites.filter(c => !a.spans.some(x => x.file === c.file && x.from <= c.line && c.line <= x.to));
  const relevant = []; const other = [];
  for (const e of evidence) {
    const byPlace = e.kind === 'removed' && e.near_new != null && unowned.some(c => c.file === e.file && Math.abs(c.line - e.near_new) <= NEAR);
    (supports(e) || byPlace ? relevant : other).push(e);
  }
  const tests = [];
  for (const x of mine) if (!tests.some(t => t.file === x.file && t.name === x.name)) tests.push({ file: x.file, name: x.name });
  return { identified: mine.length > 0 || relevant.length > 0, ambiguous, conflict, tests, relevant, other };
}

// Bounded copy for storage and export (lists cut to MAX_LIST, with counts).
export function compactAnalysis(a) {
  if (!a) return null;
  const cut = xs => xs.slice(0, MAX_LIST);
  return {
    version: a.version, files: cut(a.files), lost_coverage: a.lostCoverage, confidence: a.confidence,
    counts: { removed: a.removed.length, added: a.added.length, disabled: a.disabled.length, renamed: a.renamed.length, moved: a.moved.length, expectations_changed: a.expectationsChanged.length, assertions_removed: a.assertionsRemoved.reduce((n, x) => n + x.removed, 0) },
    removed: cut(a.removed), disabled: cut(a.disabled), renamed: cut(a.renamed), moved: cut(a.moved),
    expectations_changed: cut(a.expectationsChanged), assertions_removed: cut(a.assertionsRemoved), evidence: cut(a.evidence), notes: cut(a.notes),
  };
}

const at = (file, line, s) => `${file}:${line ?? '?'}${s === 'old' ? ' (old side)' : ''}`;
// Plain lines for the prompt and for people. Says what was found and what was not.
export function summarizeTestAnalysis(a) {
  if (!a || !a.files.length) return ['No test files changed in this diff.'];
  const L = [];
  const cut = (xs, f) => { xs.slice(0, MAX_LIST).forEach(x => L.push(f(x))); if (xs.length > MAX_LIST) L.push(`  … ${xs.length - MAX_LIST} more`); };
  L.push(`Test files changed: ${a.files.slice(0, MAX_LIST).join(', ')}`);
  L.push(a.removed.length ? 'Removed tests with no matching rename:' : 'Removed tests with no matching rename: none');
  cut(a.removed, r => `  - ${at(r.file, r.line, 'old')} '${clip(r.test, 100)}'`);
  L.push(a.disabled.length ? 'Disabled or focus markers added:' : 'Disabled or focus markers added: none');
  cut(a.disabled, d => `  - ${at(d.file, d.line, 'new')} ${d.marker} on ${d.existing ? 'existing' : 'new'} test '${clip(d.test, 100)}'`);
  L.push(a.assertionsRemoved.length ? 'Assertions removed:' : 'Assertions removed: none');
  cut(a.assertionsRemoved, x => `  - ${x.file} ${x.test ? `'${clip(x.test, 100)}'` : '(outside a recognised test)'}: ${x.removed} fewer${x.lines[0] ? `, e.g. line ${x.lines[0].line} (old side): ${x.lines[0].text}` : ''}`);
  L.push(a.renamed.length ? 'Renamed tests (same file; NOT a removal):' : 'Renamed tests: none');
  cut(a.renamed, r => `  - ${r.file}: '${clip(r.from, 100)}' -> '${clip(r.to, 100)}' (line ${r.to_line}; body similarity ${r.similarity}; ${r.basis.join(', ')})`);
  if (a.moved.length) { L.push('Tests that may have moved to another file (uncertain):'); cut(a.moved, m => `  - '${clip(m.from, 100)}' ${m.from_file} -> ${m.to_file}:${m.to_line}`); }
  L.push(a.expectationsChanged.length ? 'Expected values changed (assertion kept, value updated):' : 'Expected values changed: none');
  cut(a.expectationsChanged, x => `  - ${x.file}:${x.new_line} '${clip(x.test, 80)}': ${x.before} -> ${x.after}`);
  L.push(`Lost coverage evidence: ${a.lostCoverage ? 'yes' : 'none found'}; confidence ${a.confidence}.`);
  for (const n of a.notes.slice(0, 5)) L.push('Note: ' + n);
  return L;
}
