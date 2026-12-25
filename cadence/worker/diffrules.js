// Deterministic diff heuristics ("rule" evidence), ported from the Review Desk
// (review/index.html: parsePatch + create()). Path and text heuristics only: a clean list
// proves nothing about correctness or coverage. Pure module, no I/O.

export const DIFF_LIMIT = 1048576; // 1 MiB, as in the Review Desk
const MAX_FILES = 100;
const MAX_LINES = 12000;

const TEST_PATH = /(^|\/)(__tests__|tests?|specs?)\/|(^|\/)(test_|spec_)|[._-](test|spec)\./i;
const SENSITIVE_PATH = /(^|\/)(\.github\/workflows\/|\.env($|\.)|package\.json$|Dockerfile|.*\.pem$)/i;
const DISABLED_TEST = /\b(?:it|test|describe)\.(?:skip|only|todo)\b|\b(?:xit|xdescribe)\s*\(|@(?:pytest\.mark\.(?:skip|xfail)|unittest\.skip|Disabled|Ignore)\b/;

function checkSize(raw) {
  if (typeof raw !== 'string' || !raw || new TextEncoder().encode(raw).length > DIFF_LIMIT || raw.includes('\0'))
    throw Error('Choose a nonempty Git text diff under 1 MiB.');
}

function splitBlocks(raw) {
  const blocks = raw.replace(/\r\n/g, '\n').split(/^diff --git /m);
  if (blocks.shift().trim() || !blocks.length) throw Error('Use a Git diff starting with diff --git.');
  return blocks;
}

// One "diff --git" block -> {path, body, plus, minus, deleted, added:[{line,text}]}. Same rules as the Review Desk.
export function parseBlock(block) {
  const lines = block.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  const start = lines.findIndex(l => l.startsWith('@@ '));
  const head = lines.slice(0, start);
  const old = head.find(l => l.startsWith('--- '))?.slice(4).replace(/\t$/, '');
  const next = head.find(l => l.startsWith('+++ '))?.slice(4).replace(/\t$/, '');
  const path = next === '/dev/null' ? old?.slice(2) : next?.slice(2);
  if (start < 0 || !path || ![old, next].every((p, i) => p === '/dev/null' || p === (i ? 'b/' : 'a/') + path) ||
    lines[0] !== 'a/' + path + ' b/' + path || /[\x00-\x1f\\‪-‮⁦-⁩]/.test(path) ||
    path.split('/').some(x => !x || x === '.' || x === '..') || head.some(l => /^(rename|copy|old mode|new mode|.* 1[26]0000)/.test(l)))
    throw Error('Unsupported patch. Use standard text hunks without renames, binary, quoted paths, mode changes, links or submodules.');
  let left = 0, right = 0, plus = 0, minus = 0, newLine = 0;
  const body = lines.slice(start);
  const added = [];
  for (const line of body) {
    const h = line.match(/^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (h && !left && !right) { left = Number(h[1] ?? 1); right = Number(h[3] ?? 1); newLine = Number(h[2]); }
    else if (line.startsWith('+')) { right--; plus++; added.push({ line: newLine, text: line.slice(1) }); newLine++; }
    else if (line.startsWith('-')) { left--; minus++; }
    else if (line.startsWith(' ')) { left--; right--; newLine++; }
    else if (line !== '\\ No newline at end of file') throw Error('Malformed or incomplete diff. Include full hunks.');
    if (left < 0 || right < 0) throw Error('Hunk length mismatch.');
  }
  if (left || right || !plus && !minus) throw Error('Incomplete diff. Include all lines in each hunk.');
  return { path, body, plus, minus, deleted: next === '/dev/null', added };
}

// Strict parser: any unsupported block rejects the whole diff (Review Desk behaviour).
export function parsePatch(raw) {
  checkSize(raw);
  const blocks = splitBlocks(raw);
  if (blocks.length > MAX_FILES) throw Error('Use a Git diff starting with diff --git, up to 100 files.');
  let total = 0;
  return blocks.map(block => {
    total += block.split('\n').length;
    if (total > MAX_LINES) throw Error('Use a smaller diff (12,000 lines maximum).');
    return parseBlock(block);
  });
}

export const isTestPath = p => TEST_PATH.test(p);
// Source code by extension (not docs, config, data, manifests or lockfiles).
const SOURCE_FILE = /\.(?:[cm]?[jt]sx?|py|go|rb|java|kt|kts|scala|rs|cs|fs|php|swift|m|mm|c|cc|cpp|cxx|h|hh|hpp|dart|ex|exs|erl|hs|clj|cljs|lua|pl|r|jl|sh|bash|zsh|ps1|sql|vue|svelte)$/i;

// Review Desk create(): flags as {kind, file, line?, text}.
// opts.scope: allowed paths ("dir/" prefix or exact file); empty = no scope check.
// opts.tests: true when test additions are expected.
export function ruleFlags(files, { scope = [], tests = false } = {}) {
  const flags = [];
  const outside = files.filter(f => scope.length && !scope.some(p => p.endsWith('/') ? f.path.startsWith(p) : p === f.path));
  const testFiles = files.filter(f => !f.deleted && f.plus && TEST_PATH.test(f.path));
  for (const f of outside) flags.push({ kind: 'outside-scope', file: f.path, text: 'Outside allowed paths · ' + f.path });
  // KAN-143 slice A: only when non-test SOURCE code changed (docs, config, manifests and lockfiles never ask for tests).
  const source = files.filter(f => !f.deleted && SOURCE_FILE.test(f.path) && !TEST_PATH.test(f.path));
  if (tests && !testFiles.length && source.length) flags.push({ kind: 'no-tests', file: null, text: `Source code changed (${source.length} file${source.length === 1 ? '' : 's'}) with no additions in recognized test paths. Check the test plan.` });
  for (const f of files) if (f.deleted) flags.push({ kind: 'deleted', file: f.path, text: 'File deleted · ' + f.path });
  for (const f of testFiles) {
    for (const a of (f.added || []).filter(a => DISABLED_TEST.test(a.text)).slice(0, 20))
      flags.push({ kind: 'disabled-test', file: f.path, line: a.line, text: 'Potential disabled or focused test · ' + f.path });
  }
  for (const f of files.filter(f => SENSITIVE_PATH.test(f.path)))
    flags.push({ kind: 'sensitive-path', file: f.path, text: 'Check configuration or sensitive path · ' + f.path });
  return flags;
}

// Tolerant analysis for hosted reviews of real PRs: blocks the strict parser cannot read
// (renames, binary, mode changes) become "unparsed-file" flags instead of failing the review.
export function analyzeDiff(raw, opts = {}) {
  checkSize(raw);
  const blocks = splitBlocks(raw);
  const files = [];
  const extra = [];
  let total = 0;
  blocks.forEach((block, i) => {
    const name = (block.split('\n', 1)[0].match(/ b\/(.+)$/) || [])[1] || '(unknown)';
    if (i >= MAX_FILES || total > MAX_LINES) {
      if (i === MAX_FILES || (total > MAX_LINES && !extra.some(f => f.kind === 'truncated')))
        extra.push({ kind: 'truncated', file: null, text: `Rule checks stopped after ${files.length} files (limit ${MAX_FILES} files / ${MAX_LINES} lines).` });
      return;
    }
    total += block.split('\n').length;
    try { files.push(parseBlock(block)); }
    catch (e) { extra.push({ kind: 'unparsed-file', file: name.slice(0, 300), text: 'Not checked by rules (' + e.message.replace(/\.$/, '') + ') · ' + name.slice(0, 300) }); }
  });
  const flags = [...ruleFlags(files, opts), ...extra];
  return {
    files: files.map(({ path, plus, minus, deleted }) => ({ path, plus, minus, deleted })),
    flags,
    plus: files.reduce((n, f) => n + f.plus, 0),
    minus: files.reduce((n, f) => n + f.minus, 0),
  };
}
