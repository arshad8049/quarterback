/**
 * KAN-164 section 2 ("What happens between the prompt and the patch?"), the illustrative comparison and the hand-off to
 * the recorded Quarterback CLI rehearsal. Pure file checks: no network, no browser.
 *   - four steps with the exact copy, each with a miniature artifact; step 03 shows the real return hunk and C3;
 *   - planned integration stays labelled; nothing implies a GitHub write or automatic fix;
 *   - a two-view comparison "Illustrative comparison · same patch" (#compare): same prompt, patch, inputs and revision in
 *     both views; a narrow-screen toggle with aria-pressed (default "With Quarterback"); no staged failure, benchmark or
 *     competitor;
 *   - the numbers, line references and both output objects agree with the story (120, 20, L17–19);
 *   - the CLI hand-off links to #open-run, describes that rehearsal with its own scope, and #open-run is unchanged;
 *   - KAN-164 11488 phones (under 768px): one compact workflow rail; the comparison and the CLI detail expandable behind
 *     native aria-expanded buttons, with "Illustrative comparison · same patch", "Recorded Quarterback CLI run" and the
 *     CLI scope sentence visible before expansion; nothing collapses without JavaScript or above phone widths.
 */
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const LP = path.join(__dirname, '..', '..', 'landing_page');
const read = (f) => fs.readFileSync(path.join(LP, f), 'utf8');
const S = read('src/home-cadence.html');
const CSS = read('src/styles/cadence-pipeline.css');
const JS = read('src/scripts/cadence-compare.js');
const decode = (s) => s.replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const text = (h) => decode(h.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const T = text(S);
const between = (a, b) => S.slice(S.indexOf(a), b ? S.indexOf(b, S.indexOf(a) + 1) : undefined);

describe('KAN-164 section 2: the pipeline steps', () => {
  test('heading replaces "From the request to the next revision"; the section keeps #cadence-workflow', () => {
    assert.match(S, /<section [^>]*id="cadence-workflow"/);
    assert.match(S, /<h2 class="qbh-h2" id="flow-h">What happens between the prompt and the patch\?<\/h2>/);
    assert.ok(!T.includes('From the request to the next revision'));
  });
  test('four steps with the exact titles and copy, in order, keeping the tone tabs', () => {
    const steps = S.match(/<li class="qbh-flow-step[\s\S]*?(?=<li class="qbh-flow-step|<\/ol>)/g);
    assert.equal(steps.length, 4);
    const want = [
      ['01', 'lime', 'Draft the contract', 'AI turns the request into requirements you can edit and approve.'],
      ['02', 'lavender', 'Capture the patch', 'A coding agent works from the approved contract, or you link a GitHub PR.'],
      ['03', 'mint', 'Review with AI', 'Compare each requirement with the changed lines. See the missing field even when the total looks right.'],
      ['04', 'peach', 'Check the next revision', 'Copy the brief into your agent. Check the fix against the same contract.'],
    ];
    steps.forEach((s, i) => {
      const [n, tone, h, p] = want[i];
      assert.match(s, new RegExp(`data-tone="${tone}"`));
      assert.match(s, new RegExp(`qbh-flow-num">${n}`));
      assert.match(s, new RegExp(`<h3 class="qbh-h3">${h}</h3>`));
      assert.ok(s.includes(`<p>${p}</p>`), `step ${n} copy`);
      assert.match(s, /class="cpl-art/, `step ${n} has an artifact`);
    });
  });
  test('01: prompt → C1/C2/C3 → v1, "separately" as the anchor', () => {
    const s = text(between('Draft the contract', 'Capture the patch'));
    assert.match(s, /separately/);
    for (const c of ['C1', 'C2', 'C3']) assert.ok(s.includes(c));
    assert.match(s, /Approved · v1/);
  });
  test('02: two entry paths converge on revision A; the CLI path is labelled as planned', () => {
    const s = text(between('Capture the patch', 'Review with AI'));
    assert.match(s, /QB CLI sandbox Planned integration/);
    assert.match(s, /Linked GitHub PR/);
    assert.match(s, /revision A/);
  });
  test('03 has priority and shows the real return hunk (L17–19) and C3 instead of the 3/4 tile', () => {
    const s = between('qbh-flow-step cpl-step cpl-step-key', 'data-tone="peach"');
    assert.ok(!/<svg class="qbh-flow-tile"/.test(s), 'no decorative tile in step 03');
    assert.ok(!/<tspan[^>]*>3<\/tspan>/.test(s), 'the 3/4 icon is gone');
    const code = decode(s.match(/<pre class="cpl-code">([\s\S]*?)<\/pre>/)[1].replace(/<span class="cpl-missing">[\s\S]*?<\/span>/, '').replace(/<[^>]+>/g, ''));
    assert.deepEqual(code.split('\n').map((l) => l.trimEnd()).filter(Boolean), ['    return {', '        "total": reorder_units,', '    }']);
    assert.match(s, /data-line="17"[\s\S]*data-line="18"[\s\S]*data-line="19"/);
    assert.match(text(s), /C3 .*stock\.py · L17–19/);
    assert.match(text(s), /safety_units missing/);
    assert.match(text(s), /AI review · C3 · At risk/);
    assert.match(CSS, /cpl-step-key/);
  });
  test('04: the exact one-line fix and an open human decision', () => {
    const s = between('Check the next revision', '</ol>');
    assert.ok(decode(s).includes('<span class="cpl-ln cpl-add" data-line="19">+        "safety_units": safety_units,</span>'));
    assert.match(text(s), /Reviewer decision · Open/);
    assert.doesNotMatch(text(s), /merged|approved the fix|applied|passed/i);
  });
});

describe('KAN-164 section 2: the illustrative comparison', () => {
  const C = between('id="compare"', 'class="cpl-cli"');
  const qb = between('id="cmp-qb"', 'id="cmp-agent"');
  const ag = between('id="cmp-agent"', 'class="cpl-cli"');
  const row = (h, dt) => { const m = h.match(new RegExp(`<dt>${dt}</dt><dd>([\\s\\S]*?)</dd>`)); return m && text(m[1]); };
  test('labelled "Illustrative comparison · same patch", #compare, With Quarterback first', () => {
    assert.match(C, /<h3 class="cpl-compare-h" id="cmp-h">Illustrative comparison · same patch<\/h3>/);
    assert.ok(S.indexOf('id="cmp-qb"') < S.indexOf('id="cmp-agent"'));
    assert.match(qb, /<h4[^>]*>With Quarterback<\/h4>/);
    assert.match(ag, /<h4[^>]*>Agent only<\/h4>/);
  });
  test('keyboard-accessible toggle: native buttons, aria-pressed, default With Quarterback, hidden without JavaScript', () => {
    const bar = C.match(/<div class="cpl-toggle"[^>]*>[\s\S]*?<\/div>/)[0];
    assert.match(bar, /role="group"/);
    assert.match(bar, /\shidden[\s>]/, 'without JavaScript the toggle stays hidden and both views show');
    const b = [...bar.matchAll(/<button type="button"[^>]*aria-pressed="(true|false)"[^>]*aria-controls="([^"]+)"[^>]*>([^<]+)<\/button>/g)];
    assert.deepEqual(b.map((m) => [m[1], m[2], m[3]]), [['true', 'cmp-qb', 'With Quarterback'], ['false', 'cmp-agent', 'Agent only']]);
    assert.match(JS, /aria-pressed/);
    assert.match(JS, /show\('qb'\)/, 'default view');
    assert.match(JS, /min-width: 960px/);
    assert.match(CSS, /@media \(min-width: 960px\)[\s\S]*grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\)/, 'side by side on desktop');
    assert.match(CSS, /grid-area: v/, 'both views share one cell when toggled, so the height stays the same');
  });
  test('identical prompt, patch, inputs and revision in both views', () => {
    for (const dt of ['Prompt', 'Patch']) assert.equal(row(qb, dt), row(ag, dt), dt);
    assert.match(row(qb, 'Patch'), /PR #1 · revision A · stock\.py · 10 units a day, 10 days lead time, 0 on hand/);
    assert.equal(row(qb, 'Prompt'), '“Keep two extra days of stock. Include them in the reorder quantity and show the reserve separately on the report.”');
  });
  test('Agent only: the change, the example diff, total 120 and a neutral question, nothing staged', () => {
    const t = text(ag);
    assert.match(t, /total 120/);
    assert.ok(t.includes('Can the report show the reserve?'));
    assert.ok(t.includes('+ safety_units = daily_units * SAFETY_DAYS') && t.includes('+ reorder_units = base_units + safety_units - on_hand'));
    assert.doesNotMatch(t, /fail|bug|wrong|missed|broke|error/i);
  });
  test('With Quarterback: approved C3, the cited omission, the expected response and revision B', () => {
    const t = text(qb);
    assert.match(t, /C3 Return the reserve separately as safety_units ?\. Approved · v1/);
    assert.match(t, /C3 · At risk .*stock\.py · L17–19/);
    assert.ok(t.includes('{"total":120,"safety_units":20}'));
    assert.ok(t.includes('{"total":120}'));
    assert.match(t, /Revision B \+ "safety_units": safety_units, reviewed against the same C3\. Reviewer decision · Open\./);
  });
  test('no benchmark, competitor or "every agent misses" claim', () => {
    assert.doesNotMatch(T, /CodeRabbit|Copilot|Cursor|Devin|benchmark|\d+\s?%|\bevery (agent|run)\b|always miss|all (vanilla|agents?)/i);
  });
});

describe('KAN-164: numbers agree with the story', () => {
  test('120 total, 20 reserve, L17–19 and both output objects; arithmetic holds', () => {
    const daily = 10, lead = 10, onHand = 0, days = 2;
    const base = daily * lead, reserve = daily * days, total = base + reserve - onHand;
    assert.equal(total, 120); assert.equal(reserve, 20);
    assert.ok(T.includes(`{"total":${total},"safety_units":${reserve}}`) && T.includes(`{"total":${total}}`));
    assert.match(T, /10 units a day, 10 days lead time, 0 on hand/);
    assert.ok((T.match(/L17–19/g) || []).length >= 2);
    const story = text(read('src/home-cadence-blueprint.html'));
    for (const v of ['{"total":120,"safety_units":20}', '{"total":120}', 'L17–19']) assert.ok(story.includes(v), `the story agrees: ${v}`);
  });
});

describe('KAN-164: grounded in the recorded CLI run', () => {
  const cli = between('class="cpl-cli"', 'qbh-flow-actions');
  test('transition line and "Inspect a recorded CLI run ↓" to #open-run', () => {
    assert.ok(text(cli).includes('Here’s what the Quarterback CLI has already run.'));
    assert.match(cli, /<a class="cpl-cli-link" href="#open-run">Inspect a recorded CLI run ↓<\/a>/);
    assert.match(read('index.html'), /id="open-run"/);
  });
  test('its own task, date, pipeline and scope; no claims beyond that rehearsal', () => {
    const t = text(cli);
    assert.match(t, /November 18, 2026/);
    assert.match(t, /30,000 ms → 30s/); assert.match(t, /90,000 ms stays 1m 30s/);
    for (const s of ['Supplied contract and approval', 'Context', 'Sandboxed Claude Code', 'Captured patch', 'Project tests and executable checks', 'Verdict', 'Patch left for human application']) assert.ok(t.includes(s), s);
    assert.match(t, /Three criteria, seven checks and one attempt apply only to that rehearsal\./);
    assert.match(t, /does not show AI drafting, hosted AI review, automatic ingestion or the stock\.py example/);
    assert.ok(!/<pre/.test(cli), 'no terminal output here');
  });
  test('#open-run evidence is byte-for-byte unchanged', () => {
    const h = crypto.createHash('sha256').update(read('src/home-blueprint.html')).digest('hex');
    assert.equal(h, '9e31662d79ba38da49d64751fb5a822399b9a9a6ca3b5714eecfc6db724b4b3a');
  });
  test('the restricted beta and guest wording stay; Open Cadence goes to the login', () => {
    assert.ok(T.includes('Private beta · Invited GitHub accounts. AI drafting and review are in development.'));
    assert.ok(T.includes('Guest access is a choice on the Cadence login screen.'));
    assert.match(S, /<a class="qbh-btn qbh-btn-dark" href="https:\/\/cadence\.quarterbackdev\.com\/login">Open Cadence ↗<\/a>/);
  });
});

describe('KAN-164 section 2: scope and loading', () => {
  test('new classes are cpl- scoped (or the kept qbh-flow/qbh vocabulary)', () => {
    for (const [, cls] of S.matchAll(/\sclass="([^"]+)"/g)) for (const c of cls.split(/\s+/)) assert.ok(/^(cpl-|qbh-|is-)|^cpl$/.test(c), `class ${c}`);
    for (const sel of CSS.replace(/\/\*[\s\S]*?\*\//g, '').match(/[^{}]+(?=\{)/g)) {
      if (/^\s*@/.test(sel)) continue;
      for (const part of sel.split(',')) assert.match(part.trim(), /\.cpl|\.qbh \.cpl/, `scoped: ${part.trim()}`);
    }
  });
  test('CSS and the deferred script load on the homepage only; no network in the script', () => {
    const idx = read('index.html'), dev = read('developers.html');
    assert.ok(idx.includes('cadence-pipeline.css') || idx.includes('KAN-164 section 2: pipeline'));
    assert.ok(!dev.includes('cpl-'));
    assert.doesNotMatch(JS, /fetch\(|XMLHttpRequest|import\(|https?:\/\//);
  });
});

describe('KAN-164 11488: section 2 on phones', () => {
  const PH = CSS.slice(CSS.indexOf('KAN-164 11488: phones'));
  const phoneBlock = PH.slice(PH.indexOf('@media (max-width: 767px)'));
  test('one compact workflow: a numbered rail of title and one line; tiles and artifacts hidden except step 03\'s hunk', () => {
    assert.match(phoneBlock, /\.cpl-step[^{]*\{[^}]*display: grid; grid-template-columns: 40px minmax\(0, 1fr\)/);
    assert.match(phoneBlock, /\.cpl-step:not\(:last-child\)::before/, 'a rail joins the steps');
    assert.match(phoneBlock, /\.qbh-flow-tile, \.qbh \.cpl \.cpl-step:not\(\.cpl-step-key\) > \.cpl-art \{ display: none; \}/);
    assert.ok(!/cpl-step-key > \.cpl-art \{[^}]*display: none/.test(phoneBlock), 'step 03 keeps its hunk');
    assert.equal((S.match(/<h3 class="qbh-h3">/g) || []).length, 4, 'four titles in the source');
  });
  test('the comparison is expandable: label and inputs outside the collapsed body; native button with aria-expanded', () => {
    const head = between('class="cpl-compare-head"', 'class="cpl-compare-body"');
    assert.ok(text(head).includes('Illustrative comparison · same patch'), 'example label visible before expansion');
    assert.match(head, /<button type="button" class="cpl-more" aria-expanded="true" aria-controls="cmp-body" data-cpl-more hidden>/);
    const body = between('class="cpl-compare-body"', 'class="cpl-cli"');
    assert.match(body, /id="cmp-body" data-cpl-body/);
    assert.ok(body.includes('id="cmp-qb"') && body.includes('id="cmp-agent"') && body.includes('data-cpl-toggle'));
  });
  test('the CLI detail: "Recorded Quarterback CLI run" and its scope stay visible; the task and pipeline are expandable', () => {
    const cli = between('class="cpl-cli"', 'qbh-flow-actions');
    const pre = cli.slice(0, cli.indexOf('data-cpl-more'));
    assert.ok(text(pre).includes('Recorded Quarterback CLI run'));
    assert.match(text(pre), /Three criteria, seven checks and one attempt apply only to that rehearsal\. The recording does not show AI drafting/);
    assert.match(cli, /aria-controls="cli-body cli-steps" data-cpl-more hidden/);
    assert.match(cli, /id="cli-body" data-cpl-body[\s\S]*November 18, 2026/);
    assert.match(cli, /<ol class="cpl-cli-steps" id="cli-steps" data-cpl-body>/);
    assert.ok(cli.indexOf('cpl-cli-link') > cli.indexOf('id="cli-body"'), 'the #open-run link stays outside the collapsed body');
  });
  test('without JavaScript nothing collapses; the script collapses on phones only and opens on a direct link', () => {
    for (const m of S.matchAll(/<button[^>]*data-cpl-more[^>]*>/g)) { assert.match(m[0], /\shidden[\s>]/); assert.match(m[0], /aria-expanded="true"/); }
    for (const m of S.matchAll(/<[a-z]+[^>]*data-cpl-body[^>]*>/g)) assert.doesNotMatch(m[0], /\shidden/);
    assert.match(JS, /max-width: 767px/);
    assert.match(JS, /aria-expanded/);
    assert.match(JS, /hashchange/);
    assert.match(JS, /set\(b, !phone\.matches \|\| /, 'expanded above phone widths, or when the link targets it');
    assert.match(CSS, /\.cpl-more \{[^}]*min-height: 44px/);
    assert.match(CSS, /\.cpl-tbtn \{ min-height: 44px/);
  });
});
