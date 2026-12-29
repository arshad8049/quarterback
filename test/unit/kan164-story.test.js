/**
 * KAN-164 homepage: the AI-review story (#cadence) — "Watch AI compare the contract with the patch."
 * One continuous illustrative scene: request → contract (AI draft, approved by the developer as v1) → PR #1 revision A
 * (unified diff of stock.py) → AI comparison (C1 → L13, C2 → L14, C3 → L17–19) → the AI finding on C3 → revision B
 * (one added line) reviewed against the same contract. Local deterministic sample data; no network, no model call,
 * no GitHub write, no test run. The reviewer decision stays Open.
 *
 * Code convention (documented in the section's comment): each code line is a span.cbp-ln at column 0; data-line is the
 * new-file line number; the sign column is span.cbp-sign and the code is span.cbp-src. The diff's hunk header and
 * removed line carry no data-line, so the "before" source is every data-line row's .cbp-src in order.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const LP = path.join(__dirname, '..', '..', 'landing_page');
const read = (f) => fs.readFileSync(path.join(LP, f), 'utf8');
const S = read('src/home-cadence-blueprint.html');
const J = read('src/scripts/cadence-blueprint.js');
const CSS = read('src/styles/cadence-blueprint.css');
const INDEX = read('index.html');
const dec = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const text = (h) => dec(h.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const T = text(S);
const count = (hay, needle) => hay.split(needle).length - 1;
// rows of a <pre data-py="…">: [{ line, sign, src, cls }]
function rowsOf(py) {
  const pre = S.match(new RegExp(`<pre class="[^"]*" data-py="${py}">([\\s\\S]*?)</pre>`));
  assert.ok(pre, `pre data-py=${py}`);
  // one row per source line (build.js only indents between rows)
  return pre[1].split('\n').filter((l) => l.includes('class="cbp-ln')).map((l) => {
    const m = l.match(/<span class="cbp-ln([^"]*)"([^>]*)>/);
    const line = (m[2].match(/ data-line="(\d+)"/) || [])[1];
    const sign = dec((l.match(/<span class="cbp-sign">([^<]*)<\/span>/) || [])[1] ?? '');
    const src = dec((l.match(/<span class="cbp-src">([^<]*)<\/span>/) || [])[1] ?? '');
    return { line: line ? +line : null, sign, src, cls: m[1].trim() };
  });
}
const before = rowsOf('before');
const after = rowsOf('after');
const byLine = (rows, n) => rows.find((r) => r.line === n);

describe('KAN-164 story: copy', () => {
  test('heading and the persistent label', () => {
    assert.match(S, /<h2 id="cbp-h" class="cbp-h">Watch AI compare the contract with the patch\.<\/h2>/);
    assert.equal(count(T, 'Illustrative AI review · Product preview'), 1);
    // the label lives in the head inside the sticky frame, so it is on screen for every beat
    const frame = S.slice(S.indexOf('class="cbp-frame"'), S.indexOf('class="cbp-stage"'));
    assert.ok(frame.includes('class="cbp-head"') && frame.includes('Illustrative AI review · Product preview'));
    assert.doesNotMatch(T, /How Cadence reviews a pull request|The reviewer records the gap/);
  });
  test('the request, with "separately" as the anchor word', () => {
    const p = S.match(/<p class="cbp-prompt-text">([\s\S]*?)<\/p>/)[1];
    assert.equal(dec(p.replace(/<sup[^>]*>\d<\/sup>/g, '').replace(/<[^>]+>/g, '')),
      'Keep two extra days of stock. Include them in the reorder quantity and show the reserve separately on the report.');
    assert.match(S, /<b class="cbp-sep">separately<\/b>/);
    assert.equal((S.match(/class="cbp-ob" data-ob="\d"/g) || []).length, 3);
  });
  test('the contract rows, AI draft → Approved by developer · v1', () => {
    assert.ok(T.includes('C1 Reserve two days of demand.'));
    assert.ok(T.includes('C2 Include that reserve in the reorder total.'));
    assert.ok(T.includes('C3 Return the reserve separately as safety_units .'));
    assert.match(S, /<code>safety_units<\/code>/);
    assert.ok(S.includes('>AI draft<') && S.includes('>Approved by developer · v1<'));
    assert.ok(S.includes('Approve v1'), 'an explicit, illustrated approval beat');
  });
  test('the finding, exactly as specified', () => {
    for (const s of ['AI review · C3 · At risk', 'The total is right. The report is incomplete.',
      'The calculation includes 20 reserve units, but the return value only contains total. A caller can’t display the reserve separately.',
      'stock.py · L17–19', '{"total":120,"safety_units":20}', '{"total":120}', 'Reviewer decision · Open', 'Hand off to your agent']) {
      assert.ok(T.includes(s), s);
    }
    assert.match(S, /<dt>Expected<\/dt><dd><code>\{"total":120,"safety_units":20\}<\/code><\/dd>/);
    assert.match(S, /<dt>Actual<\/dt><dd><code>\{"total":120\}<\/code><\/dd>/);
  });
  test('the hand-off brief is a local example (native disclosure): return safety_units, keep the total, add a regression test', () => {
    const d = S.match(/<details class="cbp-hand">([\s\S]*?)<\/details>/)[1];
    assert.match(d, /<summary>Hand off to your agent<\/summary>/);
    const t = text(d);
    assert.ok(/Return the existing safety_units value/.test(t));
    assert.ok(/Keep the total as it is: 120/.test(t));
    assert.ok(/Add a regression test/.test(t));
    assert.ok(/Nothing is sent to GitHub or to an agent/.test(t));
  });
  test('revision B: one added line, statuses, the final caption', () => {
    for (const s of ['AI review · Missing field addressed', 'Tests · Not run', 'Checks · not run']) assert.ok(T.includes(s), s);
    assert.equal(count(T, 'Reviewer decision · Open'), 2, 'open on the finding and on revision B');
    assert.equal(count(S, 'Same contract. New commit. See what changed.'), 2, 'the 3D caption and the flow heading, identical');
    assert.ok(T.includes('Original finding ↑'), 'the original finding stays reachable');
  });
  test('the beta line and Open Cadence after the story', () => {
    assert.ok(T.includes('Private beta · Invited GitHub accounts. AI drafting and review are in development.'));
    assert.match(S, /<a class="cbp-cta" href="https:\/\/cadence\.quarterbackdev\.com\/login">Open Cadence ↗<\/a>/);
  });
});

describe('KAN-164 story: sample data agrees everywhere', () => {
  test('the diff: hunk header, line numbers 9–19 in order, additions on 13 and 14, one removed line', () => {
    assert.equal(before[0].src, '@@ -9,10 +9,11 @@');
    const nums = before.filter((r) => r.line != null).map((r) => r.line);
    assert.deepEqual(nums, [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
    const removed = before.filter((r) => r.cls.includes('is-del'));
    assert.equal(removed.length, 1);
    // the header's counts match the rows: new = context + added, old = context + removed
    const ctx = before.filter((r) => r.line != null && !r.cls.includes('is-add')).length;
    const add = before.filter((r) => r.cls.includes('is-add')).length;
    assert.equal(ctx + add, 11); assert.equal(ctx + removed.length, 10);
    assert.deepEqual(before.filter((r) => r.cls.includes('is-add')).map((r) => r.line), [13, 14]);
    assert.equal(byLine(before, 9).src, 'SAFETY_DAYS = 2');
  });
  test('citations derive from the rendered lines: C1 → L13, C2 → L14, C3 → L17–19', () => {
    assert.match(byLine(before, 13).src, /^\s+safety_units = daily_units \* SAFETY_DAYS$/);
    assert.match(byLine(before, 14).src, /^\s+reorder_units = base_units \+ safety_units - on_hand$/);
    assert.equal(byLine(before, 17).src.trim(), 'return {');
    assert.equal(byLine(before, 18).src.trim(), '"total": reorder_units,');
    assert.equal(byLine(before, 19).src.trim(), '}');
    const ret = [17, 18, 19].map((n) => byLine(before, n).src).join('\n');
    assert.ok(!ret.includes('safety_units'), 'revision A returns only the total');
    assert.ok(S.includes('Supported · L13') && S.includes('Supported · L14') && S.includes('At risk · L17–19'));
    assert.ok(S.includes('rev A · L17–19 · return object'));
  });
  test('revision B: the single added row is `+        "safety_units": safety_units,` at line 19; the brace moves to 20', () => {
    assert.deepEqual(after.map((r) => r.line), [17, 18, 19, 20]);
    const add = byLine(after, 19);
    assert.equal(add.sign + add.src, '+        "safety_units": safety_units,');
    assert.equal(after.filter((r) => r.sign === '+').length, 1);
    assert.equal(byLine(after, 17).src, byLine(before, 17).src);
    assert.equal(byLine(after, 18).src, byLine(before, 18).src);
    assert.equal(byLine(after, 20).src, byLine(before, 19).src);
    assert.match(S, /class="cbp-ln cbp-close" data-line="20" data-line-a="19"/, 'the closing brace is line 19 in revision A');
    assert.ok(S.includes('Addressed · rev B L19') && S.includes('PR #1 · revision B · stock.py · L17–20'));
  });
  test('arithmetic: 10/day × 10 days = 100, reserve 20, on hand 0, total 120 — and both output objects agree', () => {
    const calc = text(S.match(/<dl class="cbp-calc">([\s\S]*?)<\/dl>/)[1]);
    assert.ok(calc.includes('Base 10/day × 10 days = 100'));
    assert.ok(calc.includes('Reserve 10/day × 2 days = 20'));
    assert.ok(calc.includes('On hand 0'));
    assert.ok(calc.includes('Total 100 + 20 − 0 = 120'));
    const daily = 10, lead = 10, safetyDays = +byLine(before, 9).src.split('=')[1], onHand = 0;
    assert.equal(safetyDays, 2);
    const base = daily * lead, safety = daily * safetyDays, total = base + safety - onHand;
    assert.deepEqual([base, safety, total], [100, 20, 120]);
    assert.deepEqual(JSON.parse('{"total":120,"safety_units":20}'), { total, safety_units: safety });
    assert.deepEqual(JSON.parse('{"total":120}'), { total });
    assert.ok(T.includes('20 reserve units'), 'the finding cites the same reserve');
    assert.ok(/two extra days/i.test(T) && /Reserve two days of demand/.test(T), 'two days everywhere');
  });
  test('one source of truth: the 3D view and the flow read are the same DOM, so each fact appears once', () => {
    const noBrief = S.replace(/<div class="cbp-brief">[\s\S]*?<\/div>/, '');   // the brief quotes the expected object on purpose
    for (const s of ['The total is right. The report is incomplete.', '{"total":120,"safety_units":20}', 'Supported · L13', 'Supported · L14', 'At risk · L17–19', 'Approved by developer · v1']) {
      assert.equal(count(noBrief, s), 1, s);
    }
  });
  test('both code blocks are valid Python', () => {
    const src = before.filter((r) => r.line != null).map((r) => r.src).join('\n') + '\n';
    const fix = 'def f(reorder_units, safety_units):\n' + after.map((r) => '    ' + r.src.replace(/^ {4}/, '')).join('\n') + '\n';
    let py = null;
    try { execFileSync('python3', ['--version'], { stdio: 'ignore' }); py = 'python3'; } catch { /* no python: brackets only */ }
    for (const code of [src, fix]) {
      if (py) execFileSync(py, ['-c', 'import ast,sys; ast.parse(sys.stdin.read())'], { input: code });
      const bal = (o, c) => count(code, o) === count(code, c);
      assert.ok(bal('{', '}') && bal('(', ')') && bal('[', ']'));
    }
  });
});

describe('KAN-164 story: no unsupported claims', () => {
  test('no passed tests, merge, automatic fix, GitHub write, live agent or invented SHA', () => {
    assert.doesNotMatch(T, /\b(passed|passing|tests? pass|green|merged|merge(d)? it|applied|auto-?fix(ed)?|fixed automatically|pushed|committed to GitHub|live agent|running now)\b/i);
    assert.doesNotMatch(T, /\b[0-9a-f]{7,40}\b/, 'no commit SHA');
    assert.ok(/Example patch/.test(T) && /not a real repository/.test(T));
    assert.doesNotMatch(T, /approved (the )?(fix|revision B|merge)/i, 'the developer approved the contract, not the fix');
  });
});

describe('KAN-164 story: depth, interaction and fallbacks', () => {
  test('six planes at grid −90, request −45, patch 0, hunk +30, slip +55, finding +90', () => {
    const planes = [...S.matchAll(/data-cbp-plane="(-?\d+)" data-cbp-key="(\w+)"/g)].map((m) => [m[2], +m[1]]);
    assert.deepEqual(Object.fromEntries(planes), { grid: -90, req: -45, patch: 0, slip: 55, find: 90, hunk: 30 });
    assert.match(J, /const Z = \{ grid: -90, req: -45, patch: 0, hunk: 30, slip: 55, find: 90 \};/);
  });
  test('960 × 500 space, perspective 1400px, preserve-3d, sticky frame, camera ~11° settling to ~2°', () => {
    assert.match(CSS, /perspective: 1400px/);
    assert.match(J, /const D = 1400;/);
    assert.match(CSS, /aspect-ratio: 960 \/ 500/);
    assert.match(CSS, /transform-style: preserve-3d/);
    assert.match(CSS, /\.cbp-frame \{ position: sticky;/);
    assert.match(J, /const yaw = 11 - 9 \* settle/);
  });
  test('paint is a pure function of scroll progress; native scrolling only', () => {
    assert.match(J, /addEventListener\('scroll', onScroll, \{ passive: true \}\)/);
    assert.doesNotMatch(J, /addEventListener\('(wheel|touchmove|touchstart|keydown)'/);
    assert.doesNotMatch(J, /setInterval|Math\.random|Date\.now/);
  });
  test('gates: 900 × 620, reduced motion, qb-motion-off and a fit check that keeps the finding off lines 17–19', () => {
    assert.match(J, /\(min-width: 900px\)/); assert.match(J, /\(min-height: 620px\)/);
    assert.match(J, /prefers-reduced-motion: reduce/); assert.match(J, /qb-motion-off/);
    assert.match(J, /function fitIssue\(\)/);
    assert.match(J, /'finding\/code /, 'the finding never covers the cited lines');
  });
  test('#ai-review: one target on the built page, focusable, jumped to in 3D (capture phase, instant scroll), native in flow', () => {
    assert.equal(count(INDEX, 'id="ai-review"'), 1);
    assert.match(S, /<article class="cbp-finding" id="ai-review" tabindex="-1"/);
    assert.match(J, /href === '#ai-review'/);
    assert.match(J, /behavior: 'instant'/);
    assert.match(J, /\}, true\);/, 'click handled in the capture phase');
    assert.match(J, /finding\.removeAttribute\('id'\)/, 'direct entry holds the browser fragment scroll back in 3D');
  });
  test('a six-step rail with aria-current, Skip example and a way back to the start', () => {
    assert.equal((S.match(/data-cbp-step="\d"/g) || []).length, 6);
    assert.match(J, /setAttribute\('aria-current', 'step'\)/);
    assert.match(S, /<a class="cbp-skip" href="#cadence-workflow">Skip example<\/a>/);
    assert.match(S, /<a class="cbp-restart" href="#cadence">Replay from the request ↑<\/a>/);
  });
  test('hidden interactive elements are inert while not shown, and never inert in the flow read', () => {
    assert.match(J, /plane\.find\.el\.inert = fo < 0\.6;/);
    assert.match(J, /hstat\.inert = hs < 0\.6;/);
    assert.match(J, /plane\.find\.el\.inert = false; hstat\.inert = false;/);
    const find = S.slice(S.indexOf('data-cbp-key="find"'), S.indexOf('data-cbp-key="hunk"'));
    assert.ok(find.includes('<summary>'), 'the hand-off control lives in the inert-managed plane');
    const stat = S.match(/<ul class="cbp-hstat">([\s\S]*?)<\/ul>/)[1];
    assert.ok(stat.includes('class="cbp-back"'));
  });
  test('decorative layers are aria-hidden with nothing focusable inside', () => {
    const grid = S.match(/<div class="cbp-plane cbp-deco"[^>]*>([\s\S]*?)<\/div>/);
    assert.match(grid[0], /aria-hidden="true"/);
    assert.doesNotMatch(grid[1], /<a |<button|tabindex/);
    assert.match(S, /<svg class="cbp-overlay" aria-hidden="true" focusable="false">/);
    for (const cls of ['cbp-draft', 'cbp-approve', 'cbp-gap', 'cbp-v-b', 'cbp-h-a', 'cbp-revtab']) assert.match(S, new RegExp(`class="[^"]*${cls}[^"]*"[^>]*aria-hidden="true"`), cls);
  });
  test('without JavaScript the flow read has every part, in story order', () => {
    const order = ['id="cbp-s1"', 'id="cbp-s2"', 'id="cbp-s3"', 'id="cbp-s4"', 'id="ai-review"', 'id="cbp-s6"', 'class="cbp-after"'];
    const at = order.map((o) => S.indexOf(o));
    assert.ok(at.every((v) => v > 0)); assert.deepEqual([...at].sort((a, b) => a - b), at);
    assert.match(CSS, /\.cbp-story:not\(\.is-3d\) \.cbp-deco, \.cbp-story:not\(\.is-3d\) \.cbp-overlay \{ display: none; \}/);
  });
  test('captions are not a live region; the caption list has six beats', () => {
    assert.doesNotMatch(S, /aria-live/);
    assert.equal((S.match(/<li class="cbp-cap/g) || []).length, 6);
  });
  test('no network or third-party code in the story', () => {
    assert.doesNotMatch(J, /fetch\(|XMLHttpRequest|WebSocket|sendBeacon|import\(|eval\(|new Function/);
    assert.doesNotMatch(S, /<script|<iframe|<img|src="https?:/);
    const urls = [...S.matchAll(/href="(https?:[^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(urls, ['https://cadence.quarterbackdev.com/login']);
  });
  test('scoped: every class in the section is cbp- or is-', () => {
    for (const [, cls] of S.matchAll(/\sclass="([^"]+)"/g)) for (const c of cls.split(/\s+/)) assert.ok(/^(cbp-|is-)/.test(c), `class ${c}`);
  });
  test('the built homepage carries the new story', () => {
    assert.ok(INDEX.includes('Watch AI compare the contract with the patch.'));
    assert.ok(INDEX.includes('src/scripts/cadence-blueprint.js'));
  });
});
