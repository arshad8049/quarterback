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
const F = read('src/scripts/cadence-finding.js');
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
  test('the finding, exactly as specified (11488: "missing a field", C3 introduced with its meaning, Checks not run)', () => {
    for (const s of ['AI review · C3 · At risk', 'Checks · not run', 'The total is right. The report is missing a field.',
      'Show the reserve separately C3, the third requirement you approved: return the reserve as safety_units .',
      'The calculation includes 20 reserve units, but the return value only contains total. A caller can’t display the reserve separately.',
      'stock.py · L17–19', '{"total":120,"safety_units":20}', '{"total":120}', 'Reviewer decision · Open', 'Hand off to your agent']) {
      assert.ok(T.includes(s), s);
    }
    assert.match(S, /<dt>Expected<\/dt><dd><code>\{"total":120,"safety_units":20\}<\/code><\/dd>/);
    assert.match(S, /<dt>Actual<\/dt><dd><code>\{"total":120\}<\/code><\/dd>/);
    assert.doesNotMatch(T, /report is incomplete/, 'KAN-164 11488 supersedes "The report is incomplete."');
  });
  test('11488 payoff: the open amber circle beside "Show the reserve separately", two numbers and the empty field slot', () => {
    const art = S.match(/<article class="cbp-finding" id="ai-review"[\s\S]*?<\/article>/)[0];
    assert.match(art, /<p class="cbp-fc3"><span class="cbp-ring" aria-hidden="true"><\/span><span class="cbp-fc3-t"><b class="cbp-fc3-k">Show the reserve separately<\/b>/);
    const nums = text(art.match(/<div class="cbp-nums"[\s\S]*?<\/div>/)[0]);
    assert.equal(nums, '120 Total · correct 20 Reserve · already in the 120 safety_units · not in the report');
    assert.match(art, /<p class="cbp-num cbp-slot"><span class="cbp-num-v cbp-slot-v" aria-hidden="true"><\/span>/, 'an empty, dashed slot');
    // the ring is the hero's dashed amber circle; it turns solid mint (no check, no pass) once revision B returns the field
    assert.match(CSS, /\.cbp-ring \{[^}]*border: 1\.5px dashed var\(--cbp-amber\)/);
    assert.match(CSS, /\.cbp-ring\.is-solid \{ border-style: solid; border-color: var\(--cbp-mint\); \}/);
    const h = S.match(/<ul class="cbp-hstat">[\s\S]*?<\/ul>/)[0];
    assert.match(h, /<li class="cbp-chip cbp-mint cbp-done"><span class="cbp-ring is-solid" aria-hidden="true"><\/span>AI review · Missing field addressed<\/li>/);
    assert.doesNotMatch(S, /[✓✔]/, 'no check marks in the story');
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
    assert.equal(count(T, 'Reviewer decision · Open'), 3, 'open on the finding, on revision B and on the phone Fix panel');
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
    for (const s of ['The total is right. The report is missing a field.', '{"total":120,"safety_units":20}', 'Supported · L13', 'Supported · L14', 'At risk · L17–19', 'Approved by developer · v1']) {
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
    assert.doesNotMatch(S.match(/<ol class="cbp-captions">[\s\S]*?<\/ol>/)[0], /aria-live|role="status"|role="alert"/);
    assert.equal(count(S, 'aria-live'), 1, 'only the Send to myself status line is live');
    assert.match(S, /<p class="cbp-send-st" data-cbp-send-st aria-live="polite"><\/p>/);
    assert.equal((S.match(/<li class="cbp-cap/g) || []).length, 6);
  });
  test('no network or third-party code in the story', () => {
    for (const src of [J, F]) assert.doesNotMatch(src, /fetch\(|XMLHttpRequest|WebSocket|sendBeacon|import\(|eval\(|new Function/);
    assert.doesNotMatch(F, /localStorage|sessionStorage|setInterval|setTimeout|document\.cookie/);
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

/* ───────────────────────── KAN-164 11488: phones ───────────────────────── */
const vm = require('node:vm');
function loadFinding() {
  const win = {};
  vm.runInNewContext(F, { window: win, document: { querySelector: () => null }, navigator: {}, location: {} });
  return win.qbCadenceFinding;
}
describe('KAN-164 11488 story on phones: the finding first, Request / Patch / Fix, Send to myself', () => {
  const MOB = S.match(/<div class="cbp-mob" data-cbp-mob>[\s\S]*?<button type="button" class="cbp-more"[^>]*>[^<]*<\/button>\s*<\/div>/)[0];
  test('the phone view sits with the finding, after it, and is hidden at 768px and up and in 3D', () => {
    const find = S.slice(S.indexOf('data-cbp-key="find"'), S.indexOf('data-cbp-key="hunk"'));
    assert.ok(find.indexOf('id="ai-review"') < find.indexOf('data-cbp-mob'));
    assert.match(CSS, /^\.cbp-mob \{ display: none; \}$/m);
    const phone = CSS.slice(CSS.indexOf('@media (max-width: 767px)'), CSS.indexOf('@media (max-width: 560px)'));
    assert.match(phone, /\.cbp-story:not\(\.is-3d\) \.cbp-p-find \{ order: -1; \}/, 'finding first without JavaScript too');
    assert.match(phone, /\.cbp-story:not\(\.is-3d\) \.cbp-mob \{ display: block;/);
    assert.match(phone, /\.cbp-story\.is-short:not\(\.is-3d\) \.cbp-plane:not\(\.cbp-p-find\) \{ display: none; \}/);
    assert.match(F, /\(max-width: 767px\)/);
    assert.match(F, /stack\.insertBefore\(find, stack\.firstElementChild\)/, 'reading order matches the visual order');
  });
  test('Request / Patch / Fix: three tabs (static markup is plain sections; roles, arrows and roving tabindex added by script)', () => {
    assert.match(MOB, /<div class="cbp-tabs" data-cbp-tabs hidden>/, 'no dead controls without JavaScript');
    const tabs = [...MOB.matchAll(/<button type="button" class="cbp-tab" id="cbp-tab-(\w+)" data-cbp-tab="\1">([^<]+)<\/button>/g)].map((m) => [m[1], m[2]]);
    assert.deepEqual(tabs, [['req', 'Request'], ['patch', 'Patch'], ['fix', 'Fix']]);
    for (const k of ['req', 'patch', 'fix']) assert.match(MOB, new RegExp(`<section class="cbp-pan" id="cbp-pan-${k}" data-cbp-pan="${k}" aria-labelledby="cbp-pan-${k}-h">\\s*<h4 class="cbp-pan-h" id="cbp-pan-${k}-h">`));
    for (const s of ["setAttribute('role', 'tablist')", "setAttribute('role', 'tab')", "setAttribute('role', 'tabpanel')", "'aria-selected'", 'ArrowRight', 'ArrowLeft', 'Home', 'End', 't.tabIndex = on ? 0 : -1', 'pans[i].hidden = !on']) assert.ok(F.includes(s), s);
    assert.match(CSS, /\.cbp-tab \{ min-height: 44px;/);
  });
  test('each panel shows only the relevant lines, with the same sample data', () => {
    const pan = (k) => MOB.match(new RegExp(`<section class="cbp-pan" id="cbp-pan-${k}"[\\s\\S]*?</section>`))[0];
    assert.ok(text(pan('req')).includes('show the reserve separately on the report.'));
    assert.ok(text(pan('req')).includes('C3 Return the reserve as safety_units . Approved in contract v1.'));
    const rows = (k) => [...pan(k).matchAll(/<span class="cbp-ln([^"]*)"(?: data-line="(\d+)")?>[\s\S]*?<span class="cbp-src">([\s\S]*?)<\/span><\/span>\n/g)].map((m) => [m[2] ? +m[2] : null, text(m[3])]);
    assert.deepEqual(rows('patch'), [[17, 'return {'], [18, '"total": reorder_units,'], [null, 'missing: "safety_units"'], [19, '}']]);
    assert.ok(byLine(before, 17).src.trim() === 'return {' && byLine(before, 19).src.trim() === '}');
    assert.deepEqual(rows('fix').map((r) => r[0]), [17, 18, 19, 20]);
    assert.match(pan('fix'), /<span class="cbp-ln cbp-ins" data-line="19"><span class="cbp-sign">\+<\/span><span class="cbp-src">        "safety_units": safety_units,<\/span><\/span>/);
    for (const s of ['Tests · Not run', 'Reviewer decision · Open']) assert.ok(text(pan('fix')).includes(s), s);
    assert.ok(text(pan('patch')).includes('Checks · not run'));
    assert.doesNotMatch(text(MOB), /passed|approved the fix|merged|applied/i);
  });
  test('Send to myself: helper copy, Copy link and a selectable field; no email, no delivery claim', () => {
    assert.match(MOB, /<button type="button" class="cbp-send-btn" data-cbp-share hidden aria-describedby="cbp-send-help">Send to myself<\/button>/);
    assert.match(MOB, /<p class="cbp-send-help" id="cbp-send-help">Open this example on your computer later\.<\/p>/);
    assert.match(MOB, /<input class="cbp-send-url" id="cbp-send-url" type="text" readonly value="https:\/\/quarterbackdev\.com\/#ai-review" data-cbp-url>/, 'a selectable fallback, public URL without JavaScript');
    assert.match(MOB, /<label class="cbp-sr" for="cbp-send-url">/);
    assert.match(MOB, /data-cbp-copy hidden>Copy link<\/button>/);
    const Fcode = F.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(S, /type="email"|<form|mailto:/i);
    assert.doesNotMatch(T + ' ' + Fcode, /Sent!|delivered|was sent|on its way|email/i);
    assert.match(F, /if \(typeof navigator\.share === 'function'\) \{ shareBtn\.hidden = false;/, 'the share button only where the native sheet exists');
  });
  test('share URL: this page at #ai-review (preview shares the preview, production the public homepage)', () => {
    const api = loadFinding();
    assert.equal(api.shareUrl({ origin: 'https://quarterbackdev.com', pathname: '/' }), 'https://quarterbackdev.com/#ai-review');
    assert.equal(api.shareUrl({ origin: 'https://arshad8049.github.io', pathname: '/quarterback/' }), 'https://arshad8049.github.io/quarterback/#ai-review');
    assert.equal(api.shareUrl({ origin: 'https://quarterbackdev.com', pathname: '/', hash: '#cbp-s3', search: '?x=1' }), 'https://quarterbackdev.com/#ai-review', 'no query or other fragment carried along');
  });
  test('share and copy outcomes: cancel says nothing, nothing claims delivery, failures point at the field', async () => {
    const api = loadFinding();
    const calls = [];
    assert.equal(await api.share({ share: async (d) => { calls.push(d); } }, 'https://x/#ai-review'), 'shared');
    assert.deepEqual(JSON.parse(JSON.stringify(calls)), [{ title: 'Cadence · AI review example', url: 'https://x/#ai-review' }]);
    assert.equal(await api.share({ share: async () => { throw Object.assign(new Error('c'), { name: 'AbortError' }); } }, 'u'), 'cancelled');
    assert.equal(await api.share({ share: async () => { throw new Error('nope'); } }, 'u'), 'failed');
    assert.equal(await api.share({}, 'u'), 'unavailable');
    assert.equal(await api.copy({ clipboard: { writeText: async () => {} } }, 'u'), 'copied');
    assert.equal(await api.copy({ clipboard: { writeText: async () => { throw new Error('denied'); } } }, 'u'), 'failed');
    assert.equal(await api.copy({}, 'u'), 'failed');
    assert.equal(api.message('shared'), '');
    assert.equal(api.message('cancelled'), '');
    assert.equal(api.message('copied'), 'Link copied.');
    assert.equal(api.message('failed'), 'Select the link above and copy it.');
    assert.match(F, /if \(r === 'failed' \|\| r === 'unavailable'\) say\('failed'\);/, 'only failures change the page');
  });
  test('the rest of the example is one toggle away, and links to a collapsed step open it', () => {
    assert.match(MOB, /<button type="button" class="cbp-more" data-cbp-more hidden aria-expanded="false" aria-controls="cbp-stack">Show the full example<\/button>/);
    assert.match(S, /<div class="cbp-stack" id="cbp-stack">/);
    assert.match(F, /function reveal\(\)/);
    assert.match(F, /window\.addEventListener\('hashchange', reveal\)/);
    for (const id of ['cadence', 'cbp-s1', 'cbp-s2', 'cbp-s3', 'cbp-s4', 'ai-review', 'cbp-s6']) assert.equal(count(S, `id="${id}"`), 1, id);
  });
  test('11488: the 3D view keeps the numbers; the sentence and Expected / Actual stay in the flow read', () => {
    assert.match(CSS, /\.cbp-story\.is-3d \.cbp-fbody, \.cbp-story\.is-3d \.cbp-ea \{ display: none; \}/);
    assert.match(CSS, /\.cbp-story\.is-3d \.cbp-nums \{/);
  });
  test('the built homepage loads the phone script once', () => {
    assert.equal(count(INDEX, 'src/scripts/cadence-finding.js'), 1);
    assert.equal(count(INDEX, 'id="ai-review"'), 1);
  });
});
