/**
 * KAN-67 senior brief 10995 and round 6 (11002): the home "What we have tested" card, the home progress section and
 * the developers page's dated status, built on the existing designs, with every number taken from
 * landing_page/src/data/evidence-manifest.json.
 *
 *   - home-result.html: the two exact 10995 sentences; paired marks with their denominators (tasks evaluated) and one
 *     attempt each; the material limits visible outside <details> (11002 item 2); a separate calibration strip that
 *     says it is the same patch repeated, grader checks, not agent tasks (11002 item 3); planned measurements read
 *     "not measured" (never 0, no bars); the six-task expansion "paused, not run"; never "0/12" or "100%"; a table
 *     alternative; tap/focus details with task, outcome and evidence link; the October 15 run only as "History".
 *   - home-progress.html: dated December 8, 2026; no "Nothing on these three cards has shipped"; no November 24 status;
 *     public PR and commit links for #35 #36 #37 #38 #40 #46; "merged" is never "private-beta qualified".
 *   - developers: "Where it stands, December 8, 2026"; #24 and #25 moved from "In review, not merged" to merged.
 *   - no blue, indigo or violet; no em dashes in visible copy; no internal ticket labels.
 *   - KAN-164 owner direction 11494 (supersedes the 2026-12-09 summary tiles): "One task. Two accepted patches." as one
 *     full-width diagram, two equal lanes to the independent grader, the grader checks under a hairline, unmeasured work
 *     apart; the text edge matches the hero; lines draw once on entry, off under reduced motion; longer detail in <details>.
 * Pure file checks: no network, no browser.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const LP = path.join(ROOT, 'landing_page');
const read = (f) => fs.readFileSync(path.join(LP, f), 'utf8');
const M = JSON.parse(read('src/data/evidence-manifest.json'));
const E = Object.fromEntries(M.entries.map((e) => [e.id, e]));
const P = Object.fromEntries(M.engineering_progress.map((p) => [p.id, p]));

const noComments = (h) => h.replace(/<!--[\s\S]*?-->/g, '');
const text = (h) => noComments(h).replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#10;/g, ' ').replace(/\s+/g, ' ').trim();
const withoutDetails = (h) => { let s = noComments(h), prev; do { prev = s; s = s.replace(/<details\b[^>]*>(?:(?!<details\b)[\s\S])*?<\/details>/g, ''); } while (s !== prev); return s; };

// blue-violet check, same rule as kan67-v2.test.js (hue 180 to 300 with real saturation and chroma; review of 6ba2514)
function hue(hex) {
  let h = hex.slice(1); if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (!d) return { h: 0, s: 0, c: 0 };
  let x = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  x = (x * 60 + 360) % 360;
  const l = (mx + mn) / 2;
  return { h: x, s: d / (1 - Math.abs(2 * l - 1)), c: d };
}
const isBlueViolet = (hex) => { const { h, s, c } = hue(hex); return h >= 180 && h <= 300 && s > 0.2 && c > 0.06; };
function blueIn(src) {
  const out = [];
  for (const m of src.matchAll(/#(?:[0-9a-f]{6}|[0-9a-f]{3})\b/gi)) if (isBlueViolet(m[0].toLowerCase())) out.push(m[0]);
  for (const m of src.matchAll(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/g)) {
    const hex = '#' + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('');
    if (isBlueViolet(hex)) out.push(m[0]);
  }
  for (const w of src.matchAll(/\b(blue|indigo|violet|purple)\b/gi)) out.push(w[0]);
  return out;
}

const RESULT = read('src/home-result.html');
const RT = text(RESULT);
const RT_VISIBLE = text(withoutDetails(RESULT));
const CSS_FILE = 'src/styles/results.css';
const RCSS = fs.existsSync(path.join(LP, CSS_FILE)) ? read(CSS_FILE) : '';
const RCSS_NC = RCSS.replace(/\/\*[\s\S]*?\*\//g, '');
const words = (s) => s.split(/\s+/).filter(Boolean).length;

// KAN-164 owner direction 11494 supersedes the 2026-12-09 summary tiles: one full-width diagram (.qbr-play) with two equal
// lanes, the grader checks under one hairline (.qbr-calib), unmeasured work in its own block (.qbr-unmeasured)
const block = (cls) => { const h = noComments(RESULT); const i = h.indexOf(`<div class="${cls}">`); if (i < 0) return ''; let d = 0, j = i; const re = /<\/?div\b[^>]*>/g; re.lastIndex = i; let m; while ((m = re.exec(h))) { d += m[0][1] === '/' ? -1 : 1; if (!d) { j = m.index + m[0].length; break; } } return h.slice(i, j); };
const FIG = (noComments(RESULT).match(/<figure class="qbr-fig[\s\S]*?<\/figure>/) || [''])[0];
const LANES = [...FIG.matchAll(/<li class="qbr-lane">([\s\S]*?)<\/li>/g)].map((m) => m[1]);
const visible = (h) => text(withoutDetails(h));

describe('home: "Results so far" (replaces "Reading the result")', () => {
  test('the old headlines are gone; the section keeps its id and dark design; KAN-164 11494 heading and label', () => {
    assert.doesNotMatch(RT, /Reading the result/);
    assert.doesNotMatch(RT, /What it tells you/);
    assert.match(RESULT, /<section id="result" class="qbh-sec qbh-sec-ink qbr"/);
    assert.match(RESULT, /<h2 id="result-h" class="qbh-h2 qbr-h">One task\. Two accepted patches\.<\/h2>/);
    assert.match(RT_VISIBLE, /Previously seen task · One attempt per setup/);
  });

  test('the two 10995 sentences, word for word', () => {
    assert.ok(RT.includes('Observed: both setups solved one previously seen task; the independent grader accepted both patches.'), 'Observed sentence');
    assert.ok(RT.includes('Still unknown: whether Quarterback improves success, reduces review work or saves money on fresh tasks.'), 'Still unknown sentence');
  });

  test('paired marks: Claude Code alone and with Quarterback, each 1 of 1 tasks evaluated, one attempt each (manifest values, on the lanes)', () => {
    const lanes = LANES.map(text);
    for (const [i, id] of ['axios-5892-claude-only', 'axios-5892-claude-qb'].entries()) {
      const e = E[id];
      assert.equal(e.denominator_unit, 'tasks evaluated');
      assert.ok(lanes[i].includes(`${e.value} of ${e.denominator} ${e.denominator_unit}`), `${id}: "${e.value} of ${e.denominator} ${e.denominator_unit}" on its lane`);
      assert.match(lanes[i], /one attempt/i);
      assert.ok(RESULT.includes(e.public_source), `${id}: links its public source`);
    }
    assert.match(lanes[0], /^Claude Code alone /);
    assert.match(lanes[1], /^Claude Code with Quarterback /);
  });

  test('11002 item 2 and 11494: the limits are visible beside the comparison, not only behind a tap', () => {
    for (const must of [/previously seen task/i, /automatic checklist drafting (was )?skipped/i, /model-written/i, /AI-reviewed/i,
      /preparation time and cost (were )?not measured/i, /No advantage established\./, /fresh tasks/i]) {
      assert.match(RT_VISIBLE, must, `visible limit ${must}`);
    }
  });

  test('tap or focus reveals task, outcome and evidence link (native <details>)', () => {
    const det = [...RESULT.matchAll(/<details\b[\s\S]*?<\/details>/g)].map((m) => m[0]);
    const pair = det.find((d) => /axios-5892/.test(d) && /Outcome/.test(d));
    assert.ok(pair, 'a <details> with the task');
    assert.match(text(pair), /Task/);
    assert.ok(pair.includes(E['axios-5892-claude-only'].public_source), 'evidence link inside the reveal');
    assert.match(RESULT, /<a href="\.\/developers#example">How checks and outcomes work<\/a>/, 'methodology link');
  });

  test('11002 item 3 and 11494: "How we checked the grader", the same patch repeated, grader checks on one task, not agent tasks', () => {
    const empty = E['axios-5892-calibration-empty-rejected'], ref = E['axios-5892-calibration-reference-accepted'];
    const c = block('qbr-calib');
    assert.ok(c, 'a separate calibration block');
    assert.match(c, /<h3 class="qbr-h3">How we checked the grader<\/h3>/);
    const g = visible(c);
    assert.ok(g.includes(`Same empty patch ${empty.value_text}`), empty.value_text);
    assert.ok(g.includes(`Same reference patch ${ref.value_text}`), ref.value_text);
    assert.match(g, /Repeated checks on one task/);
    assert.match(g, /grader checks, not agent tasks/i);
    assert.doesNotMatch(RT, /six (distinct )?tasks? (were )?(checked|graded|calibrat)/i);
    assert.ok(c.includes(empty.public_source), 'calibration evidence link');
    // three marks per row, decorative: crosses for the empty patch, ticks for the reference patch
    const rows = [...c.matchAll(/<li class="qbr-row">([\s\S]*?)<\/li>/g)].map((m) => m[1]);
    assert.equal(rows.length, 2);
    for (const r of rows) assert.equal((r.match(/<svg class="qbr-mark"/g) || []).length, 3);
    assert.match(rows[0], /<span class="qbr-marks" aria-hidden="true">/);
  });

  test('planned measurements read "not measured" (never 0, no bars) and sit in a table; unmeasured work is its own block', () => {
    const planned = M.entries.filter((e) => e.status === 'planned_measurement');
    assert.equal(planned.length, 6);
    const tables = [...RESULT.matchAll(/<table\b[\s\S]*?<\/table>/g)].map((m) => m[0]);
    const tbl = tables.find((t) => /not measured/.test(t) && /False approvals/i.test(t));
    assert.ok(tbl, 'a table of planned measurements');
    const cells = [...tbl.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map((m) => text(m[1]));
    assert.ok(cells.filter((c) => c === 'not measured').length >= 6, 'six "not measured" cells');
    for (const c of cells) assert.doesNotMatch(c, /^\s*0\b/, `a cell reads as zero: ${c}`);
    assert.doesNotMatch(RESULT, /<progress\b|<meter\b|qbh-bar|role="meter"|role="progressbar"/);
    const u = block('qbr-unmeasured');
    assert.ok(u, 'its own block');
    assert.match(visible(u), /not measured/i);
    assert.doesNotMatch(block('qbr-calib') + FIG, /not measured|paused/i, 'kept apart from the measured results');
    assert.match(RT, /We will not convert subscription usage into dollar savings without comparable cost records\./);
  });

  test('the six-task expansion is "paused, not run" and the 12-item check is "not started"; never 0/12', () => {
    const u = visible(block('qbr-unmeasured'));
    assert.match(u, /six fresh tasks/i);
    assert.match(u, /paused, not run/i);
    assert.match(u, /not started/i);
    assert.doesNotMatch(RESULT, /\b0\s*(\/|of)\s*12\b/);
    assert.doesNotMatch(RESULT, /\b0\s*(\/|of)\s*6\b/);
  });

  test('no percentage or success rate, no em dash, no internal ticket labels, no illustration badges', () => {
    assert.doesNotMatch(RT, /100\s*%|\d\s*%|success rate|win rate/i);
    assert.doesNotMatch(RT, /—/);
    assert.doesNotMatch(RT, /KAN-\d+/);
    assert.doesNotMatch(noComments(RESULT), /workflow illustration|illustration/i);
  });

  test('an accessible table alternative carries every paired and calibration value', () => {
    const tables = [...RESULT.matchAll(/<table\b[\s\S]*?<\/table>/g)].map((m) => m[0]);
    const alt = tables.find((t) => /Claude Code alone/.test(t) && /reference patch/i.test(t));
    assert.ok(alt, 'a results table');
    assert.match(alt, /<caption\b/);
    assert.match(alt, /<th\b[^>]*scope="col"/);
    const t = text(alt);
    for (const id of ['axios-5892-claude-only', 'axios-5892-claude-qb', 'axios-5892-calibration-empty-rejected', 'axios-5892-calibration-reference-accepted']) {
      assert.ok(t.includes(`${E[id].value} of ${E[id].denominator}`), `${id} in the table`);
    }
  });

  test('the October 15 run is a labelled History line, not the headline', () => {
    const h2 = RESULT.match(/<h2[\s\S]*?<\/h2>/)[0];
    assert.doesNotMatch(h2, /October|e01b3273/);
    assert.doesNotMatch(RESULT, /qbh-verdict">Verified/);
    const hist = RESULT.match(/<p class="qbr-hist">[\s\S]*?<\/p>/);
    assert.ok(hist, 'a History line');
    assert.match(text(hist[0]), /^History: Earlier sample run, October 15, 2026/);
    assert.match(hist[0], /2026-10-15-hero-run/);
  });
});

describe('KAN-164 11494: the diagram explains the result', () => {
  test('retired: the summary tiles, Venn art, decorative grids, dashboard cards and checkmark banners', () => {
    const h = noComments(RESULT);
    assert.doesNotMatch(h, /qbh-tile|qbh-tiles|qbh-art-|qbh-result-card|<pattern\b|qbh-dots/);
    assert.doesNotMatch(RCSS_NC, /qbh-tile|qbh-art-|radial-gradient/);
  });
  test('one figure: the same starting point, two lanes, the independent grader', () => {
    assert.equal((noComments(RESULT).match(/<figure\b/g) || []).length, 1);
    assert.match(FIG, /<p class="qbr-start">[\s\S]*Same task[\s\S]*<\/p>\s*<ul class="qbr-lanes" role="list">/);
    assert.match(FIG, /<\/ul>\s*<p class="qbr-end">[\s\S]*Independent grader/);
    assert.match(FIG, /<figcaption class="qbr-cap" id="qbr-fig-cap">/);
    assert.match(FIG, /<figure class="qbr-fig qb-reveal" aria-labelledby="qbr-fig-cap">/);
  });
  test('equal weight, equal finish, no winner: identical lane markup apart from the setup name', () => {
    assert.equal(LANES.length, 2);
    const shape = (l) => l.replace(/<span class="qbr-lane-name">[^<]*<\/span>/, '');
    assert.equal(shape(LANES[0]), shape(LANES[1]));
    for (const l of LANES) assert.match(l, /<span class="qbr-acc"><span class="qbr-tick" aria-hidden="true"><\/span>Accepted<\/span>/);
    assert.doesNotMatch(FIG, /winner|better|faster|best|wins?\b|is-win|is-best/i);
    assert.doesNotMatch(RCSS_NC, /\.qbr-lane:(first|last|nth)-child/, 'no lane styled differently');
  });
  test('the lines are decorative; every label is real text', () => {
    for (const l of LANES) assert.match(l, /<span class="qbr-line" aria-hidden="true"><\/span>/);
    assert.match(RESULT, /<span class="qbr-in" aria-hidden="true"><\/span>/);
    for (const n of FIG.match(/<span class="qbr-node[^"]*"[^>]*>/g)) assert.match(n, /aria-hidden="true"/);
  });
  test('the default view stays short: no table outside <details>, at most 230 visible words', () => {
    assert.doesNotMatch(withoutDetails(RESULT), /<table\b/);
    assert.ok(words(RT_VISIBLE) <= 230, `${words(RT_VISIBLE)} visible words`);
  });
});

describe('results.css: left edge, the route in, entry drawing, motion off, phones', () => {
  test('index.html loads results.css after home.css', () => {
    const links = [...read('index.html').matchAll(/<link rel="stylesheet" href="\.\/([^"]+)">/g)].map((m) => m[1]);
    assert.ok(links.includes(CSS_FILE), 'results.css linked');
    assert.ok(links.indexOf('src/styles/home.css') < links.indexOf(CSS_FILE));
  });
  test('the text edge matches the hero: clamp(28px, 6vw, 96px) inside the gutter, 20px on phones; no centred max-width', () => {
    assert.match(RCSS_NC, /\.qbr \{ --qbr-pad: clamp\(28px, 6vw, 96px\);[^}]*padding-left: var\(--qbr-pad\);/);
    assert.match(read('src/styles/home.css'), /\.qbh-hero-copy \{[^}]*padding: clamp\(48px, 7vw, 112px\) clamp\(28px, 6vw, 96px\);/);
    assert.match(RCSS_NC, /\.qbr \.qbr-wrap \{ position: relative; max-width: none; \}/);
    assert.match(RCSS_NC, /@media \(max-width: 767px\) \{\s*\.qbr \{ --qbr-pad: 20px; \}/);
  });
  test('a thin route comes in from the section above on that edge and resumes into the diagram', () => {
    assert.match(RCSS_NC, /\.qbr-in \{ position: absolute; top: 0; left: calc\(var\(--qbr-pad\) - 0\.5px\); width: 1px;/);
    assert.match(RCSS_NC, /\.qbr-play::before \{[^}]*left: -0\.5px;/);
  });
  test('the paths draw once on entry (transitions only, 300 to 600 ms), and are drawn without JS (.qb-js scoped)', () => {
    assert.match(RCSS_NC, /\.qb-js \.qbr-fig:not\(\.qb-visible\) \.qbr-line/);
    assert.doesNotMatch(RCSS_NC, /@keyframes|animation\s*:/, 'no looping animation, no counters');
    const durs = [...RCSS_NC.matchAll(/transition(?:-duration)?\s*:\s*([^;}]+)/g)].map((m) => m[1]).filter((v) => !/^\s*none/.test(v));
    assert.ok(durs.length > 0);
    for (const v of durs) for (const part of v.split(',')) {
      const d = part.trim().match(/\b(\d*\.?\d+)(ms|s)\b/); if (!d) continue;
      const ms = d[2] === 's' ? parseFloat(d[1]) * 1000 : parseFloat(d[1]);
      assert.ok(ms >= 300 && ms <= 600, `${v}: ${ms}ms`);
    }
  });
  test('motion is fully off under prefers-reduced-motion and the in-page motion switch', () => {
    const i = RCSS_NC.indexOf('@media (prefers-reduced-motion: reduce)');
    assert.ok(i >= 0, 'a reduced-motion block');
    assert.match(RCSS_NC.slice(i, i + 600), /\.qbr-line[^{]*\{[^}]*transition: none !important; transform: none !important; opacity: 1 !important;/);
    assert.match(RCSS_NC, /\.qb-motion-off \.qbr-line[^{]*\{[^}]*transition: none !important; transform: none !important;/);
  });
  test('phones: stacked identical lanes on one trunk, two plain grader rows, 44px targets, no fixed widths over 240px', () => {
    assert.match(RCSS_NC, /@media \(max-width: 899px\) \{[\s\S]*?\.qbr-play \{ grid-template-columns: minmax\(0, 1fr\); \}[\s\S]*?\.qbr-lanes \{[^}]*border-left: 1px solid/);
    assert.match(RCSS_NC, /\.qbr summary \{[^}]*min-height: 44px/);
    assert.match(RCSS_NC, /\.qbr a \{[^}]*min-height: 44px/);
    for (const m of RCSS_NC.matchAll(/(?:^|[;{\s])(?:min-)?width:\s*(\d+)px/g)) assert.ok(Number(m[1]) <= 240, `fixed width ${m[1]}px`);
  });
  test('light ink on black: neutrals only, shape and dash tell states apart', () => {
    assert.doesNotMatch(RCSS_NC, /var\(--(mint|mint-text|orange|orange-text)\)/);
    assert.match(RCSS_NC, /\.qbr-open-ring \{[^}]*border: 1\.5px dashed/, 'not measured: a dashed open ring');
    assert.match(RCSS_NC, /\.qbr-open-v \{[^}]*font-style: italic/, 'not measured reads in italics, a result upright');
  });
});

const PROG = read('src/home-progress.html');
const PT = text(PROG);
// KAN-164 11494: the 2026-12-09 tile palette checks moved into 'results.css: left edge, the route in, ...' (neutrals only)

describe('home: progress section, current and dated', () => {
  test('dated December 8, 2026; the stale November 24 status and "nothing shipped" text are gone', () => {
    assert.match(PT, /Progress · December 8, 2026/);
    assert.doesNotMatch(PROG, /Nothing on these three cards has shipped/);
    assert.doesNotMatch(PT, /Progress · November 24/);
    assert.doesNotMatch(PROG, /<dt>Date<\/dt><dd><time datetime="2026-11-24">/);
    assert.doesNotMatch(PT, /Status: (In review|Diagnosed|In preparation)/);
    assert.doesNotMatch(PROG, /compare\/main\.\.\.kan107|e7a6a69|2150ab6/);
  });

  test('public PR and merge-commit links for every merged item, with the manifest dates', () => {
    for (const id of ['approval-safeguards', 'cleanup', 'memory-detection', 'diagnostics', 'safety']) {
      for (const m of P[id].merges) {
        assert.ok(PROG.includes(`https://github.com/arshad8049/quarterback/pull/${m.pr}"`), `PR #${m.pr}`);
        assert.ok(PROG.includes(`https://github.com/arshad8049/quarterback/commit/${m.sha}"`), `commit ${m.sha.slice(0, 7)}`);
      }
      assert.ok(PROG.includes(`datetime="${P[id].merged_on}"`), `${id}: dated ${P[id].merged_on}`);
    }
  });

  test('"merged" is not "private-beta qualified"; cleanup is bounded to the run\'s own containers', () => {
    assert.match(PT, /beta qualification (is )?still in progress/i);
    assert.match(PT, /not a packaged release/i);
    assert.doesNotMatch(PT.replace(/not (yet )?(private-beta )?qualified|not private-beta qualification|not qualified/gi, ''), /\bqualified\b/i);
    assert.doesNotMatch(PT, /nothing is still running/i);
    assert.match(PT, /run's own (managed )?containers/i);
  });

  test('the 4-of-50 diagnostic matches its manifest entry and keeps its limit', () => {
    const e = E['oom-diagnostic-unreported'];
    assert.ok(PT.includes(e.value_text), e.value_text);
    assert.match(PT, /not a customer failure rate/i);
    assert.ok(PROG.includes(e.public_source));
  });

  test('no internal ticket labels, no em dash, no blue', () => {
    assert.doesNotMatch(PT, /KAN-\d+/);
    assert.doesNotMatch(PT, /—/);
  });
});

describe('developers page: stale status text', () => {
  const HERO = text(read('src/hero.html'));
  const DP = read('src/progress.html');
  const DT = text(DP);
  test('"Where it stands" is dated December 8, 2026', () => {
    assert.match(HERO, /Where it stands, December 8, 2026\./);
    assert.doesNotMatch(HERO, /November 7/);
  });
  test('progress update is dated December 8, 2026; #24 and #25 are merged, nothing listed as "In review, not merged"', () => {
    assert.match(DT, /Progress update · December 8, 2026/);
    assert.doesNotMatch(DT, /In review, not merged/);
    assert.match(DP, /pull\/24"/);
    assert.match(DP, /pull\/25"/);
    assert.match(DT, /November 8/);
    for (const pr of [35, 36, 37, 38, 40, 46]) assert.match(DP, new RegExp(`pull/${pr}"`), `PR #${pr}`);
    assert.doesNotMatch(DT, /Contradictions can get through\./);
    assert.match(DT, /beta qualification (is )?still in progress/i);
    assert.doesNotMatch(DT, /—/);
  });
});

describe('no blue, indigo or violet in the files this change owns', () => {
  for (const f of ['src/home-result.html', 'src/home-progress.html', 'src/hero.html', 'src/progress.html', 'src/styles/home.css', 'src/styles/results.css']) {
    test(f, () => { assert.ok(fs.existsSync(path.join(LP, f)), `${f} exists`); assert.deepEqual(blueIn(read(f)), []); });
  }
});

describe('built pages carry the new copy', () => {
  test('index.html and developers.html', () => {
    const idx = text(read('index.html')), dev = text(read('developers.html'));
    assert.ok(idx.includes('Observed: both setups solved one previously seen task; the independent grader accepted both patches.'));
    assert.doesNotMatch(idx, /Nothing on these three cards has shipped/);
    assert.match(dev, /Where it stands, December 8, 2026\./);
  });
});
