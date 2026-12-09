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
 *   - owner feedback 2026-12-09: the section is a grid of 4 to 6 summary tiles (headline <= 6 words, one summary line
 *     <= 15 words, a key figure), each with decorative abstract SVG art that animates on hover, keyboard focus and tap
 *     (200 to 600 ms transitions in src/styles/results.css), off under reduced motion; longer detail behind <details>.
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

// owner feedback (2026-12-09): the section is a grid of short summary tiles, each with abstract art and a hover/focus/tap animation
const TILES = [...noComments(RESULT).matchAll(/<li\b[^>]*class="qbh-result-card qbh-tile[^"]*"[^>]*>[\s\S]*?<\/li>\s*(?=<li\b|<\/ul>)/g)].map((m) => m[0]);
const tile = (k) => TILES.find((t) => new RegExp(`data-tile="${k}"`).test(t)) || '';
const visible = (h) => text(withoutDetails(h));

describe('home: "What we have tested" (replaces "Reading the result")', () => {
  test('the old headline is gone and the section is "What we have tested", same section id and dark card design', () => {
    assert.doesNotMatch(RT, /Reading the result/);
    assert.doesNotMatch(RT, /What it tells you/);
    assert.match(RESULT, /<section id="result" class="qbh-sec qbh-sec-ink"/);
    assert.match(RESULT, /<h2 id="result-h" class="qbh-h2">What we have tested\.?<\/h2>/);
    assert.match(RESULT, /class="qbh-result-card/);
    assert.match(RESULT, /class="qbh-result-list"/);
  });

  test('the two 10995 sentences, word for word', () => {
    assert.ok(RT.includes('Observed: both setups solved one previously seen task; the independent grader accepted both patches.'), 'Observed sentence');
    assert.ok(RT.includes('Still unknown: whether Quarterback improves success, reduces review work or saves money on fresh tasks.'), 'Still unknown sentence');
  });

  test('paired marks: Claude Code alone and with Quarterback, each 1 of 1 tasks evaluated, one attempt each (manifest values, in the pair tile)', () => {
    const pair = visible(tile('pair'));
    for (const id of ['axios-5892-claude-only', 'axios-5892-claude-qb']) {
      const e = E[id];
      assert.equal(e.denominator_unit, 'tasks evaluated');
      assert.ok(pair.includes(`${e.value} of ${e.denominator} ${e.denominator_unit}`), `${id}: "${e.value} of ${e.denominator} ${e.denominator_unit}" visible in the pair tile`);
      assert.ok(RESULT.includes(e.public_source), `${id}: links its public source`);
    }
    assert.match(pair, /Claude Code alone/);
    assert.match(pair, /Claude Code with Quarterback/);
    assert.match(pair, /one previously seen task/i);
    assert.match(pair, /one attempt each/i);
  });

  test('11002 item 2: the material limits are visible beside the comparison, not only behind a tap', () => {
    for (const must of [/previously seen task/i, /automatic checklist drafting (was )?skipped/i, /model-written/i, /AI-reviewed/i,
      /preparation time and cost (were )?not measured/i, /no advantage/i]) {
      assert.match(RT_VISIBLE, must, `visible limit ${must}`);
    }
  });

  test('tap or focus reveals task, outcome and evidence link (native <details>)', () => {
    const det = [...RESULT.matchAll(/<details\b[\s\S]*?<\/details>/g)].map((m) => m[0]);
    const pair = det.find((d) => /axios-5892/.test(d));
    assert.ok(pair, 'a <details> with the task');
    assert.match(text(pair), /Task/);
    assert.match(text(pair), /Outcome/);
    assert.ok(pair.includes(E['axios-5892-claude-only'].public_source), 'evidence link inside the reveal');
  });

  test('11002 item 3: a separate calibration tile, the same patch repeated, grader checks not agent tasks', () => {
    const empty = E['axios-5892-calibration-empty-rejected'], ref = E['axios-5892-calibration-reference-accepted'];
    const g = visible(tile('grader'));
    assert.ok(g.includes(empty.value_text), empty.value_text);
    assert.ok(g.includes(ref.value_text), ref.value_text);
    assert.match(g, /same empty patch/i);
    assert.match(g, /same reference patch/i);
    assert.match(g, /grader checks/i);
    assert.match(g, /not agent tasks/i);
    assert.doesNotMatch(RT, /six (distinct )?tasks? (were )?(checked|graded|calibrat)/i);
    assert.ok(RESULT.includes(empty.public_source), 'calibration evidence link');
    assert.match(RESULT, /class="qbh-result-card[^"]*qbh-calib/, 'calibration is its own card');
  });

  test('planned measurements read "not measured" (never 0, no bars) and sit in a table', () => {
    const planned = M.entries.filter((e) => e.status === 'planned_measurement');
    assert.equal(planned.length, 6);
    const tables = [...RESULT.matchAll(/<table\b[\s\S]*?<\/table>/g)].map((m) => m[0]);
    const tbl = tables.find((t) => /not measured/.test(t) && /False approvals/i.test(t));
    assert.ok(tbl, 'a table of planned measurements');
    const cells = [...tbl.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map((m) => text(m[1]));
    assert.ok(cells.filter((c) => c === 'not measured').length >= 6, 'six "not measured" cells');
    for (const c of cells) assert.doesNotMatch(c, /^\s*0\b/, `a cell reads as zero: ${c}`);
    assert.doesNotMatch(RESULT, /<progress\b|<meter\b|qbh-bar|role="meter"|role="progressbar"/);
    assert.match(visible(tile('unmeasured')), /not measured/i, '"not measured" is its own visible tile');
    assert.match(RT, /We will not convert subscription usage into dollar savings without comparable cost records\./);
  });

  test('the six-task expansion is "paused, not run" and the 12-item check is "not started"; never 0/12', () => {
    const u = visible(tile('unmeasured'));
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
    assert.doesNotMatch(RESULT, /workflow illustration|illustration/i);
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

  test('the October 15 run is a labelled History tile, not the headline', () => {
    const h2 = RESULT.match(/<h2[\s\S]*?<\/h2>/)[0];
    assert.doesNotMatch(h2, /October|e01b3273/);
    assert.doesNotMatch(RESULT, /qbh-verdict">Verified/);
    const hist = tile('history').match(/<p\b[^>]*>[^<]*History[^]*?<\/p>/);
    assert.ok(hist, 'a History line in the history tile');
    assert.match(hist[0], /October 15, 2026/);
    assert.match(hist[0], /2026-10-15-hero-run/);
  });
});

describe('home: "What we have tested" is a grid of short summary tiles with abstract art', () => {
  test('4 to 6 tiles in one list: pair, grader, limits, unmeasured, history', () => {
    assert.match(RESULT, /<ul class="qbh-tiles"/);
    assert.ok(TILES.length >= 4 && TILES.length <= 6, `${TILES.length} tiles`);
    for (const k of ['pair', 'grader', 'limits', 'unmeasured', 'history']) assert.ok(tile(k), `a "${k}" tile`);
  });

  test('each tile: a headline of at most 6 words and one summary line of at most 15 words', () => {
    for (const t of TILES) {
      const hs = [...t.matchAll(/<h3 class="qbh-tile-h">([\s\S]*?)<\/h3>/g)];
      assert.equal(hs.length, 1, 'one headline');
      assert.ok(words(text(hs[0][1])) <= 6, `headline too long: ${text(hs[0][1])}`);
      const ps = [...t.matchAll(/<p class="qbh-tile-sum">([\s\S]*?)<\/p>/g)];
      assert.equal(ps.length, 1, 'one summary line');
      assert.ok(words(text(ps[0][1])) <= 15, `summary too long (${words(text(ps[0][1]))}): ${text(ps[0][1])}`);
    }
  });

  test('the default view is short: no table outside <details>, at most 200 visible words', () => {
    assert.doesNotMatch(withoutDetails(RESULT), /<table\b/);
    assert.ok(words(RT_VISIBLE) <= 200, `${words(RT_VISIBLE)} visible words`);
  });

  test('each tile has decorative abstract art: inline SVG, aria-hidden, no text or numbers inside', () => {
    for (const t of TILES) {
      const svgs = [...t.matchAll(/<svg\b[^>]*class="qbh-tile-art[^"]*"[^>]*>([\s\S]*?)<\/svg>/g)];
      assert.equal(svgs.length, 1, 'one art piece per tile');
      const open = svgs[0][0].match(/<svg\b[^>]*>/)[0];
      assert.match(open, /aria-hidden="true"/);
      assert.match(open, /focusable="false"/);
      assert.doesNotMatch(svgs[0][1], /<text\b|<title\b|<tspan\b|<foreignObject\b/);
      assert.equal(svgs[0][1].replace(/<[^>]*>/g, '').trim(), '', 'no text nodes in the art');
    }
  });

  test('the art matches what each tile is about', () => {
    const art = (k) => (tile(k).match(/<svg\b[^>]*class="qbh-tile-art[\s\S]*?<\/svg>/) || [''])[0];
    assert.ok((art('pair').match(/<circle\b/g) || []).length >= 2, 'pair: two matched rings');
    assert.ok((art('grader').match(/class="qbh-art-tick"/g) || []).length >= 3, 'grader: three ticks');
    assert.match(art('unmeasured'), /stroke-dasharray/, 'unmeasured: a dashed empty outline');
    assert.match(art('history'), /<path\b[^>]*d="M[^"]*[AQC]/, 'history: a timeline arc');
  });

  test('every tile can be focused by tap (tabindex="-1") and holds a keyboard-focusable control', () => {
    for (const t of TILES) {
      assert.match(t.match(/<li\b[^>]*>/)[0], /tabindex="-1"/);
      assert.match(t, /<summary\b|<a\b/);
    }
  });
});

describe('results.css: hover, focus and tap animation; reduced motion; mobile', () => {
  test('index.html loads results.css after home.css', () => {
    const links = [...read('index.html').matchAll(/<link rel="stylesheet" href="\.\/([^"]+)">/g)].map((m) => m[1]);
    assert.ok(links.includes(CSS_FILE), 'results.css linked');
    assert.ok(links.indexOf('src/styles/home.css') < links.indexOf(CSS_FILE));
  });

  test('the art animates on hover, keyboard focus and tap (focus-within / focus)', () => {
    for (const s of [':hover', ':focus-within', ':focus']) assert.ok(RCSS_NC.includes(`.qbh-tile${s}`), `.qbh-tile${s}`);
    assert.match(RCSS_NC, /stroke-dashoffset/);
    assert.match(RCSS_NC, /transform/);
  });

  test('every transition lasts 200 to 600 ms', () => {
    const durs = [...RCSS_NC.matchAll(/transition(?:-duration)?\s*:\s*([^;}]+)/g)].map((m) => m[1]).filter((v) => !/^\s*none/.test(v));
    assert.ok(durs.length > 0, 'transitions present');
    for (const v of durs) {
      for (const d of v.split(',').map((x) => x.trim().match(/\b(\d*\.?\d+)(ms|s)\b/)).filter(Boolean)) {
        const ms = d[2] === 's' ? parseFloat(d[1]) * 1000 : parseFloat(d[1]);
        assert.ok(ms >= 200 && ms <= 600, `${v}: ${ms}ms`);
      }
    }
  });

  test('motion is fully off under prefers-reduced-motion and the in-page motion switch', () => {
    const i = RCSS_NC.indexOf('@media (prefers-reduced-motion: reduce)');
    assert.ok(i >= 0, 'a reduced-motion block');
    const block = RCSS_NC.slice(i, i + 800);
    assert.match(block, /\.qbh-tile-art[^{]*\{[^}]*transition:\s*none/);
    assert.match(block, /transform:\s*none/);
    assert.match(RCSS_NC, /\.qb-motion-off [^{]*\.qbh-tile-art[^{]*\{[^}]*transition:\s*none/);
    assert.doesNotMatch(RCSS_NC, /@keyframes|animation\s*:/, 'transitions only, no looping animation');
  });

  test('mobile: one column, tap targets at least 44px, no fixed widths that overflow 320px', () => {
    assert.match(RCSS_NC, /@media \(max-width: 767px\)\s*\{[\s\S]*?\.qbh-tiles\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/);
    assert.match(RCSS_NC, /\.qbh-tile summary\s*\{[^}]*min-height:\s*(4[4-9]|[5-9]\d)px/);
    assert.match(RCSS_NC, /\.qbh-tile a\s*\{[^}]*min-height:\s*(4[4-9]|[5-9]\d)px/);
    for (const m of RCSS_NC.matchAll(/(?:^|[;{\s])(?:min-)?width:\s*(\d+)px/g)) assert.ok(Number(m[1]) <= 240, `fixed width ${m[1]}px`);
  });
});

const PROG = read('src/home-progress.html');
const PT = text(PROG);
describe('results.css: owner 2026-12-09, white and charcoal', () => {
  test('the tiles read no mint or orange token and carry no warm or green literal', () => {
    assert.doesNotMatch(RCSS_NC, /var\(--(mint|mint-text|orange|orange-text)\)/);
    assert.doesNotMatch(RCSS_NC, /rgba\(\s*(224|110|111)\s*,|#f0a77a|#6b7470|#3a4340|#333b38|#f5f5f2/i);
  });
  test('the art is drawn in white on near-black, and the limits figure is told apart by italics, not hue', () => {
    assert.match(RCSS_NC, /\.qbh-art-ring \{ stroke: var\(--hi\);/);
    assert.match(RCSS_NC, /\.qbh-tile\[data-tile="limits"\] \.qbh-tile-fig dd strong \{[^}]*font-style: italic/);
  });
});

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
