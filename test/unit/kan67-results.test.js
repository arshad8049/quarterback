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
 *   - KAN-164 owner revision 11496 (29 Dec 2026) supersedes the homepage results diagram and the Dec 8 progress feed:
 *     both moved, numbers and caveats intact, to research.html#homepage-record (checked here against the manifest). The
 *     homepage carries one dated product update: the staged Python demo (12 returned / 13 required), three dated lines,
 *     the goal; public evidence only; no "will", benchmark, accuracy, savings or customer claim.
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
  // KAN-164 11496: "PR #119" / "PR #129" are pull-request numbers, not colours
  for (const m of src.matchAll(/(?<!PR )#(?:[0-9a-f]{6}|[0-9a-f]{3})\b/gi)) if (isBlueViolet(m[0].toLowerCase())) out.push(m[0]);
  for (const m of src.matchAll(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/g)) {
    const hex = '#' + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('');
    if (isBlueViolet(hex)) out.push(m[0]);
  }
  for (const w of src.matchAll(/\b(blue|indigo|violet|purple)\b/gi)) out.push(w[0]);
  return out;
}

// KAN-164 owner revision 11496 (29 Dec 2026): the homepage's "Results so far" comparison, its caveats and tables, and the
// Dec 8 progress feed moved to research.html#homepage-record (ARCH). The homepage carries one dated product update (STORY).
const RESEARCH = read('research.html');
const ARCH = (RESEARCH.match(/<section id="homepage-record"[\s\S]*?<\/section>/) || [''])[0];
const AT = text(ARCH);
const ARES = (ARCH.match(/<div id="homepage-results">[\s\S]*?(?=<div id="homepage-progress">)/) || [''])[0];
const PROG = (ARCH.match(/<div id="homepage-progress">[\s\S]*$/) || [''])[0];
const PT = text(PROG);
const STORY = read('src/home-result.html');
const ST = text(STORY);
const ST_VISIBLE = text(withoutDetails(STORY));
const CSS_FILE = 'src/styles/results.css';
const RCSS = fs.existsSync(path.join(LP, CSS_FILE)) ? read(CSS_FILE) : '';
const RCSS_NC = RCSS.replace(/\/\*[\s\S]*?\*\//g, '');
const hrefs = (h) => [...noComments(h).matchAll(/href="([^"]+)"/g)].map((m) => m[1]);

describe('research.html: the homepage record, moved on 29 Dec 2026 (11496)', () => {
  test('one archive section with its own heading, linked from the homepage update', () => {
    assert.ok(ARCH, '#homepage-record exists');
    assert.match(ARCH, /<h2 id="hr-h">Earlier results and engineering log<\/h2>/);
    assert.match(AT, /moved from the homepage on 29 Dec 2026/i);
    assert.ok(hrefs(STORY).includes('./research.html#homepage-record'), 'the homepage links the record');
  });
  test('the two 10995 sentences, word for word', () => {
    assert.ok(AT.includes('Observed: both setups solved one previously seen task; the independent grader accepted both patches.'));
    assert.ok(AT.includes('Still unknown: whether Quarterback improves success, reduces review work or saves money on fresh tasks.'));
  });
  test('paired results: each setup 1 of 1 tasks evaluated, one attempt, with the manifest values and public source', () => {
    for (const [name, id] of [['Claude Code alone', 'axios-5892-claude-only'], ['Claude Code with Quarterback', 'axios-5892-claude-qb']]) {
      const e = E[id];
      assert.equal(e.denominator_unit, 'tasks evaluated');
      assert.ok(text(ARES).includes(`${name}: ${e.value} of ${e.denominator} ${e.denominator_unit}, one attempt`), `${id}`);
      assert.ok(ARES.includes(e.public_source), `${id}: links its public source`);
    }
  });
  test('the original caveats stay with the comparison', () => {
    for (const must of [/previously seen task/i, /no advantage for Quarterback/i, /automatic checklist drafting skipped/i, /model-written/i, /AI-reviewed/i,
      /preparation time and cost not measured/i, /fresh tasks/i]) assert.match(text(ARES), must, `${must}`);
    assert.ok(ARES.includes('./developers#example'), 'methodology link');
  });
  test('grader checks: the same patch repeated, grader checks on one task, not agent tasks; calibration link', () => {
    const empty = E['axios-5892-calibration-empty-rejected'], ref = E['axios-5892-calibration-reference-accepted'];
    const t = text(ARES);
    assert.match(t, /How we checked the grader/);
    assert.ok(t.includes(`The same empty patch: ${empty.value_text}`), empty.value_text);
    assert.ok(t.includes(`The same reference patch: ${ref.value_text}`), ref.value_text);
    assert.match(t, /Repeated checks on one task, grader checks, not agent tasks/);
    assert.ok(ARES.includes(empty.public_source));
  });
  test('planned measurements read "not measured" (never 0) in a table; six-task paused, not run; drafting check not started', () => {
    assert.equal(M.entries.filter((e) => e.status === 'planned_measurement').length, 6);
    const tables = [...ARES.matchAll(/<table\b[\s\S]*?<\/table>/g)].map((m) => m[0]);
    const tbl = tables.find((t) => /not measured/.test(t) && /False approvals/i.test(t));
    assert.ok(tbl);
    const cells = [...tbl.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map((m) => text(m[1]));
    assert.ok(cells.filter((c) => c === 'not measured').length >= 6);
    for (const c of cells) assert.doesNotMatch(c, /^\s*0\b/);
    assert.match(text(ARES), /paused, not run/i);
    assert.match(text(ARES), /not started/i);
    assert.doesNotMatch(ARES, /\b0\s*(\/|of)\s*(12|6)\b/);
    assert.match(text(ARES), /We do not convert subscription usage into dollar savings without comparable cost records\./);
  });
  test('the accessible results table carries every paired and calibration value', () => {
    const tables = [...ARES.matchAll(/<table\b[\s\S]*?<\/table>/g)].map((m) => m[0]);
    const alt = tables.find((t) => /Claude Code alone/.test(t) && /reference patch/i.test(t));
    assert.ok(alt);
    assert.match(alt, /<caption\b/);
    assert.match(alt, /<th\b[^>]*scope="col"/);
    for (const id of ['axios-5892-claude-only', 'axios-5892-claude-qb', 'axios-5892-calibration-empty-rejected', 'axios-5892-calibration-reference-accepted']) {
      assert.ok(text(alt).includes(`${E[id].value} of ${E[id].denominator}`), `${id} in the table`);
    }
  });
  test('the October 15 run stays a labelled History line', () => {
    assert.match(text(ARES), /History: Earlier sample run, October 15, 2026/);
    assert.match(ARES, /2026-10-15-hero-run/);
  });
  test('Dec 8 engineering log: public PR and merge-commit links for every merged item, with the manifest dates', () => {
    assert.match(PT, /Engineering progress, as of 8 Dec 2026/);
    for (const id of ['approval-safeguards', 'cleanup', 'memory-detection', 'diagnostics', 'safety']) {
      for (const m of P[id].merges) {
        assert.ok(PROG.includes(`https://github.com/arshad8049/quarterback/pull/${m.pr}"`), `PR #${m.pr}`);
        assert.ok(PROG.includes(`https://github.com/arshad8049/quarterback/commit/${m.sha}"`), `commit ${m.sha.slice(0, 7)}`);
      }
      assert.ok(PROG.includes(`datetime="${P[id].merged_on}"`), `${id}: dated ${P[id].merged_on}`);
    }
  });
  test('"merged" is not "private-beta qualified"; cleanup bounded to the run\'s own containers; the 4-of-50 diagnostic keeps its limit', () => {
    assert.match(PT, /beta qualification (is )?still in progress/i);
    assert.match(PT, /not a packaged release/i);
    assert.match(PT, /run's own (managed )?containers/i);
    const e = E['oom-diagnostic-unreported'];
    assert.ok(PT.includes(e.value_text), e.value_text);
    assert.match(PT, /not a customer failure rate/i);
    assert.ok(PROG.includes(e.public_source));
  });
  test('no percentage or success rate, no em dash, no internal ticket labels in the moved material', () => {
    assert.doesNotMatch(AT, /100\s*%|\d\s*%|success rate|win rate/i);
    assert.doesNotMatch(AT, /—/);
    assert.doesNotMatch(AT, /KAN-\d+/);
  });
});

describe('home: one current product update, 29 Dec 2026 (11496)', () => {
  test('#progress is the section; #result stays resolvable for older links; the Dec 8 feed partial is empty', () => {
    assert.match(STORY, /<section id="progress" class="qbh-sec qbp" aria-labelledby="progress-h">/);
    assert.match(STORY, /<span id="result" class="qbp-anchor" aria-hidden="true"><\/span>/);
    assert.equal(text(read('src/home-progress.html')), '', 'home-progress.html renders nothing');
    const idx = read('index.html');
    assert.equal((idx.match(/\sid="progress"/g) || []).length, 1);
    assert.equal((idx.match(/\sid="result"/g) || []).length, 1);
  });
  test('dated 29 Dec 2026 in the markup (never from the visitor\'s clock): no script in or for the section touches dates', () => {
    assert.match(STORY, /<p class="qbp-eyebrow"><span>Product update<\/span> · <time datetime="2026-12-29">29 Dec 2026<\/time><\/p>/);
    assert.doesNotMatch(STORY, /<script|new Date|Date\.now|toLocale/);
    for (const f of fs.readdirSync(path.join(LP, 'src/scripts'))) assert.doesNotMatch(read(`src/scripts/${f}`), /qbp-|#progress/, f);
  });
  test('lead copy, word for word', () => {
    assert.match(STORY, /<h2 id="progress-h" class="qbp-h">Tests passed\. The order was one unit short\.<\/h2>/);
    assert.ok(ST.includes('On a Python demo PR, 2.5 units a day for 5 days came to 12.5. The approved rule said round up to 13. The patch returned 12. In staging, Cadence’s AI flagged the rounding change and the missing safety stock field.'));
  });
  test('the illustration: 12 solid units and a 13th outlined in lime, then the 13th filled with safety_units still open; counts in real text', () => {
    const [a, b2] = [...STORY.matchAll(/<div class="qbp-state qbp-[ab]">([\s\S]*?)<\/div>/g)].map((m) => m[1]);
    assert.ok(a && b2);
    assert.equal((a.match(/class="qbp-u"/g) || []).length, 12);
    assert.equal((a.match(/class="qbp-u-miss"/g) || []).length, 1);
    assert.equal((b2.match(/class="qbp-u"/g) || []).length, 12);
    assert.equal((b2.match(/class="qbp-u-lime"/g) || []).length, 1);
    assert.match(a, /<svg class="qbp-units"[^>]*aria-hidden="true"/);
    assert.equal(text(a.match(/<p class="qbp-count">[\s\S]*?<\/p>/)[0]), '12 returned / 13 required');
    assert.equal(text(b2.match(/<p class="qbp-count">[\s\S]*?<\/p>/)[0]), '13 returned / 13 required');
    assert.match(text(b2), /Rounding fixed · safety_units still open/);
    assert.match(RCSS, /\.qbp-u-miss \{[^}]*stroke: var\(--qbp-lime\);[^}]*stroke-dasharray/);
  });
  test('"Staging demo · 24 Dec 2026" beside the result, kept apart from the illustrative 120/20 walkthrough', () => {
    assert.match(STORY, /<p class="qbp-tag">Staging demo · <time datetime="2026-12-24">24 Dec 2026<\/time><\/p>/);
    assert.match(ST, /separate from the illustrative example above/);
    assert.doesNotMatch(ST, /\b120\b|\b20 reserve/);
  });
  test('source disclosure: public demo PR, both commits and the approved rule; review output unpublished; known false flags', () => {
    const src = (STORY.match(/<details class="qbp-src">[\s\S]*?<\/details>/) || [''])[0];
    assert.ok(src);
    for (const u of ['https://github.com/arshad8049/cadence-demo-stock/pull/1',
      'https://github.com/arshad8049/cadence-demo-stock/commit/bf1ded4a98c79634a7309e5453dbcdb82be9cd7d',
      'https://github.com/arshad8049/cadence-demo-stock/commit/3fb611370205e22b4764a45a3b07ed6aae42048f',
      'https://github.com/arshad8049/cadence-demo-stock/blob/bf1ded4a98c79634a7309e5453dbcdb82be9cd7d/CADENCE-REQUEST.md']) assert.ok(src.includes(`href="${u}"`), u);
    assert.match(text(src), /the review output is not published/);
    assert.match(text(src), /flagged updated test expectations as removed tests 5 times/);
    assert.match(text(src), /one demo, not an accuracy rate/i);
  });
  test('dated lines: live private beta 28 Dec, the controlled recovery test, #129 merged 29 Dec pending release', () => {
    const lines = [...STORY.matchAll(/<li class="qbp-line">([\s\S]*?)<\/li>/g)].map((m) => text(m[1]));
    assert.equal(lines.length, 3);
    assert.equal(lines[0], 'Live · Private beta 28 Dec Invited developers can link a public GitHub PR, review it against approved requirements and get an automatic rules-based recheck on new commits. Hosted AI review and drafting are in development. PR #119');
    assert.match(lines[1], /^Recovery drill Controlled recovery test 10 simultaneous page loads\. One recovered review\./);
    assert.match(lines[1], /one re-review ran and no duplicate was created\. An automated test, with no users or real traffic\./);
    assert.equal(lines[2], 'Merged 29 Dec Pending release Cadence now checks repository identity before linking earlier history. When an old connection lacks a verified GitHub ID, reconnecting starts fresh. Earlier history stays blocked. PR #129');
  });
  test('goal and the ways on: See the AI review example (#ai-review), the beta invitation (#beta), the research record', () => {
    assert.match(ST, /The goal Every requirement traced from the original request to the code that changed, the checks that ran and the decision a reviewer made\./);
    assert.match(STORY, /<a class="qbp-cta" href="#ai-review">See the AI review example <span aria-hidden="true">↑<\/span><\/a>/);
    assert.ok(hrefs(STORY).includes('#beta'));
    assert.match(read('src/beta-cta.html'), /id="beta"/);
  });
  test('KAN-164 11503: the #beta link says what it opens: "Get the CLI setup guide", same destination, no invitation wording', () => {
    assert.match(STORY, /<a class="qbp-link" href="#beta">Get the CLI setup guide<\/a>/);
    assert.doesNotMatch(noComments(STORY), /Request an invitation/);
    assert.match(read('src/beta-cta.html'), /we email you the setup guide/);
  });
  test('public evidence only: GitHub pages of the public repositories, pinned; no private Jira, ticket ids or raw exports', () => {
    for (const h of hrefs(STORY)) {
      if (h.startsWith('#') || h.startsWith('./')) continue;
      assert.match(h, /^https:\/\/github\.com\/arshad8049\/(quarterback|cadence-demo-stock)\//, h);
    }
    assert.ok(hrefs(STORY).includes('https://github.com/arshad8049/quarterback/blob/bf75d74952c36c54dde3a55f65afe5397e9b94f1/cadence/test/auto-rearm-hardening.test.js#L49'));
    assert.doesNotMatch(noComments(STORY), /atlassian|KAN-\d+|\brev_[a-z0-9]+|\breq_[a-z0-9]+|export_sha256|cadence-review-export/i);
  });
  test('no "will", no benchmark win, no extrapolated accuracy, savings or customer claim; no D5 numbers or test counts', () => {
    assert.doesNotMatch(ST, /\bwill\b/i);
    assert.doesNotMatch(ST, /benchmark|outperform|beats?\b|better than|faster than|\bwins?\b/i);
    assert.doesNotMatch(ST, /\d\s*%|accuracy of|saves?\b|savings|customers?\b|\bteams? using/i);
    assert.doesNotMatch(ST, /D5|six attempts|\b\d+\/\d+ (tests|pass)|tests? passed on Node/i);
    assert.doesNotMatch(ST, /No advantage|One task\. Two accepted patches/);
  });
  test('private-repo access is not claimed; hosted AI review and drafting stay labelled in development', () => {
    assert.doesNotMatch(ST.replace(/lacks a verified GitHub ID/, ''), /private repo/i);
    assert.match(ST_VISIBLE, /Hosted AI review and drafting are in development\./);
  });
  test('layout: one broad canvas on the hero text edge; phones put the illustration right after the headline', () => {
    assert.match(RCSS_NC, /\.qbp \{ --qbp-pad: clamp\(28px, 6vw, 96px\); margin: 0 var\(--gutter\);/);
    assert.match(RCSS_NC, /@media \(max-width: 767px\) \{[\s\S]*\.qbp \{ padding: 56px 20px; \}[\s\S]*grid-template-areas: "head" "fig" "lead" "log" "goal";/);
    assert.doesNotMatch(RCSS_NC, /animation|@keyframes|transition/, 'nothing animates: no ticker, counters or carousel');
    assert.doesNotMatch(noComments(STORY), /qbh-card|qbh-cards|qbr-|ticker|carousel/);
  });
  test('targets: links and the source summary are at least 44px; the action 48px', () => {
    assert.match(RCSS_NC, /\.qbh \.qbp \.qbp-link, \.qbh \.qbp \.qbp-ev a \{ display: inline-flex; align-items: center; min-height: 44px; \}/);
    assert.match(RCSS_NC, /\.qbp-src summary \{[^}]*min-height: 44px;/);
    assert.match(RCSS_NC, /a\.qbp-cta[^{]*\{[^}]*min-height: 48px;/);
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
  for (const f of ['src/home-result.html', 'src/home-progress.html', 'src/hero.html', 'src/progress.html', 'src/styles/home.css', 'src/styles/results.css', 'research.html']) {
    test(f, () => { assert.ok(fs.existsSync(path.join(LP, f)), `${f} exists`); assert.deepEqual(blueIn(read(f)), []); });
  }
});

describe('built pages carry the new copy', () => {
  test('index.html carries the 29 Dec update; research.html carries the moved record; developers.html unchanged', () => {
    const idx = text(read('index.html')), dev = text(read('developers.html'));
    assert.ok(idx.includes('Tests passed. The order was one unit short.'));
    assert.doesNotMatch(idx, /Observed: both setups solved one previously seen task|No advantage established|One task\. Two accepted patches|Progress · December 8, 2026/);
    assert.ok(text(RESEARCH).includes('Observed: both setups solved one previously seen task; the independent grader accepted both patches.'));
    assert.match(dev, /Where it stands, December 8, 2026\./);
  });
});
