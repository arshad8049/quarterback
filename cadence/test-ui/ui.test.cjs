'use strict';
// Browser tests for the Quarterback Cadence UI (cadence/public) against the local mock API.
//   node cadence/test-ui/ui.test.cjs            run all tests
//   SHOTS=1 node cadence/test-ui/ui.test.cjs     also save screenshots (see SHOT_DIR)
//   ONLY=<substring> node ...                    run matching tests only
//   CADENCE_URL=http://127.0.0.1:8788 node ...   run against a real Worker (wrangler dev) instead of the mock;
//                                                 GitHub-dependent steps (adding a public repo) are skipped there
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('/Users/Arshad_1/.vscode/extensions/vscjava.migrate-java-to-azure-1.25.0-darwin-arm64/node_modules/playwright-core');
const { createServer } = require('./mock-server.cjs');

const CHROME = '/Users/Arshad_1/Library/Caches/ms-playwright/chromium-1217/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
const SHOT_DIR = process.env.SHOT_DIR || '/private/tmp/claude-501/s/126874797491/scratchpad/rd/cad-shots';
const REAL = !!process.env.CADENCE_URL;
const AI_OFF = 'AI review off';
// QA round 4: tests follow the environment's sign-in state (GET /api/session auth.github), read once at start.
// Mock: MOCK_AUTH=on simulates staging with sign-in on; default off. Real Worker: whatever it reports.
let AUTH_ON = false;
// KAN-153 11212 scenario matrix: guest auth-off | guest auth-on | signed-in AI-disabled | signed-in AI-enabled.
let SIGNED_IN = false; let AI_ON = false; let MODE = 'guest-off';
const aiGuest = () => (AUTH_ON ? 'Sign in with GitHub to run AI review.' : 'Sign in with GitHub to use AI review (coming soon)');
const AI_LIMITS = 'AI review is off until usage limits are approved.';
const AI_NOT_RUN = 'Not run on this head yet';
const ENV_NAMES = /ANTHROPIC_API_KEY|AI_APPROVED|AI_CAP_|sign_in_required|cap_missing|no_api_key|not_approved/;
const RULE_LABEL = 'Rule (heuristic) — matched by keywords';
const FIXTURE_EXAMPLE = 'Example of the finding format (fixture — no model was called)';
const RATE_MSG = "GitHub's public API rate limit is exhausted for this server (unauthenticated access only). Try again after 12:00 UTC.";
const RATE_HELP = "GitHub's public API limit for this server was reached; try again in a few minutes";
const RETRO = 'Retrospective — written after the change';
const FIXTURE_TIP = 'Illustrates the finding format; no model was called';
// KAN-135 senior ruling E: guests are demo-only (sample data), real GitHub needs sign-in.
const SIGN_IN_MSG = 'Sign in with GitHub to review real repositories. Guest demos use sample data only.';
const DEMO_LABEL = 'Demo workspace — sample data, deleted after 24 hours of inactivity';

let BASE; let browser; let server;
const tests = [];
const test = (name, fn, viewport) => tests.push({ name, fn, viewport });

async function newPage(viewport = { width: 1440, height: 900 }) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  const problems = [];
  page.on('console', (m) => { if (m.type() === 'error' || /Content Security Policy/i.test(m.text())) problems.push(`console ${m.type()}: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('dialog', async (d) => { problems.push(`native dialog used: ${d.type()} ${d.message()}`); await d.dismiss(); });
  // KAN-153 Login V2: the full-screen login shows to signed-out visitors until they choose "Continue as guest".
  // Every existing test starts as a returning guest; the Login V2 tests opt out with freshVisitor(page).
  await page.addInitScript(() => { try { localStorage.setItem('cadence.guest', '1'); } catch {} });
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  page.problems = problems;
  page.assertClean = async () => {
    const csp = await page.evaluate(() => window.__csp || []).catch(() => []);
    assert.deepEqual(csp, [], 'CSP violations: ' + csp.join(', '));
    assert.deepEqual(problems, [], 'console/page problems:\n' + problems.join('\n'));
  };
  return page;
}
const h1 = (page) => page.locator('main h1').first();
async function go(page, p) {
  await page.goto(BASE + p);
  await page.waitForSelector('[data-ready="true"]', { timeout: 5000 });
}
async function shot(page, name) {
  if (!process.env.SHOTS) return;
  await page.waitForTimeout(150);
  const vp = page.viewportSize();
  await page.screenshot({ path: path.join(SHOT_DIR, `${name}-${vp.width}.png`), fullPage: false });
}
// Sign-in card on guest pages: a live link when sign-in is on, a disabled "coming soon" control when off.
async function expectGateSignIn(gate, next) {
  if (AUTH_ON) {
    const a = gate.getByRole('link', { name: 'Sign in with GitHub', exact: true });
    assert.equal(await a.getAttribute('href'), `/auth/github/login?next=${encodeURIComponent(next)}`);
    assert.equal(await gate.getByText(/coming soon/i).count(), 0, 'no "coming soon" while sign-in is on');
  } else {
    const btn = gate.getByRole('button', { name: 'Sign in with GitHub', exact: true });
    assert.equal(await btn.isDisabled(), true, 'disabled while sign-in is off');
    await gate.getByText(/coming soon/i).first().waitFor();
  }
}
// KAN-153: creation lives in the compact Create menu; the theme control is one item in the account menu.
async function openCreate(page) {
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  return page.getByRole('menu', { name: 'Create' });
}
async function toggleThemeViaMenu(page) {
  await page.locator('.side-foot').getByRole('button', { name: /Account menu|Guest workspace menu/ }).click();
  await page.getByRole('menuitem', { name: /theme/i }).click();
}
async function openLinkBox(page) {
  const box = page.getByTestId('link-pr');
  if (await box.evaluate((e) => e.tagName === 'DETAILS' && !e.open)) await box.locator('summary').click();
  return box;
}
async function seed(page) {
  await go(page, '/');
  // KAN-153 phase 3: the "Load sample demo" row is for demo (guest) workspaces; signed-in runs seed through the API.
  if (await page.getByRole('button', { name: 'Load sample demo' }).count()) await page.getByRole('button', { name: 'Load sample demo' }).click();
  else { await apiJson(page, 'POST', '/api/fixtures/seed'); await go(page, '/'); }
  await page.getByText('Add shipping without changing tax rounding').first().waitFor();
}
// Guest Import page: the sample (fixture) PR is the only thing a guest can import.
async function importSample(page) {
  await go(page, '/import');
  if (SIGNED_IN) { // signed-in users import through the URL form (here the labelled sample PR)
    await page.getByLabel('Pull request URL').fill('fixture:invoice-js#1');
    await page.getByRole('button', { name: 'Import as retrospective' }).click();
  } else await page.getByTestId('import-sample').getByRole('button', { name: 'Import sample as retrospective' }).click();
  await page.waitForURL(/\/requests\/req_/);
  await page.waitForSelector('[data-ready="true"]');
}
async function createRequest(page, title = 'Export invoices as CSV') {
  await go(page, '/requests/new');
  await page.getByLabel('Title').fill(title);
  await page.getByLabel('Description').fill('Finance needs a CSV export of invoices for reconciliation.');
  await page.getByLabel('Criterion C1', { exact: true }).fill('Export includes one row per invoice with id, date, total.');
  await page.getByRole('button', { name: 'Add criterion' }).click();
  await page.getByLabel('Criterion C2', { exact: true }).fill('Totals use the same rounding as the invoice screen.');
  await page.getByLabel('Exclusion 1', { exact: true }).fill('No PDF export in this change.');
  await page.getByRole('button', { name: 'Save version 1' }).click();
  await page.waitForURL(/\/requests\/req_[a-z2-7]{12}$/);
  await h1(page).filter({ hasText: title }).waitFor();
}

// ---------------------------------------------------------------- tests
test('shell: title, wordmark, staging badge, nav, primary actions', async (page) => {
  await go(page, '/');
  assert.match(await page.title(), /Quarterback Cadence/);
  assert.match(await page.title(), /^Overview · Quarterback Cadence$/);
  await page.getByTestId('wordmark').filter({ hasText: 'Quarterback Cadence' }).waitFor();
  await page.getByTestId('env-badge').filter({ hasText: 'Staging' }).waitFor();
  const demo = page.locator('.topbar').getByTestId('demo-pill');
  if (SIGNED_IN) { // signed-in pair: the account menu names the user; no demo marker
    await page.getByRole('button', { name: 'Account menu for octocat' }).waitFor();
    assert.equal(await demo.isVisible(), false, 'no Demo workspace marker when signed in');
    assert.equal(await page.getByText('Guest workspace').count(), 0);
  } else {
    await page.getByText('Guest workspace').first().waitFor();
    await demo.filter({ hasText: 'Demo workspace' }).waitFor();
    assert.equal(await demo.getAttribute('title'), DEMO_LABEL);
  }
  const nav = page.getByRole('navigation', { name: 'Main' });
  for (const n of ['Overview', 'Requests', 'Reviews', 'Repositories', 'Settings']) await nav.getByRole('link', { name: n }).waitFor();
  const create = await openCreate(page);
  await create.getByRole('menuitem', { name: /New request/ }).waitFor();
  await create.getByRole('menuitem', { name: /Import a PR/ }).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await page.getByRole('link', { name: /Start a review/ }).count(), 0, 'creating a request is not called starting a review');
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  for (const d of ["default-src 'self'", "img-src 'self' data:", "style-src 'self'", "script-src 'self'", "connect-src 'self'"]) assert.ok(csp.includes(d), 'CSP missing ' + d);
  const inline = await page.evaluate(() => [...document.querySelectorAll('script:not([src]), style, [style]')].length);
  assert.equal(inline, 0, 'no inline scripts/styles');
  await shot(page, 'overview-empty');
});

test('routes: nav clicks and deep-link reloads', async (page) => {
  await go(page, '/');
  const nav = page.getByRole('navigation', { name: 'Main' });
  const map = [['Requests', '/requests', 'Requests'], ['Reviews', '/reviews', 'Reviews'], ['Inbox', '/inbox', 'Inbox'], ['Repositories', '/repositories', 'Repositories'], ['Settings', '/settings', 'Settings'], ['Overview', '/', 'Overview']];
  for (const [label, url, title] of map) {
    await nav.getByRole('link', { name: label }).click();
    await page.waitForURL(BASE + url);
    await h1(page).filter({ hasText: title }).waitFor();
    assert.equal(await nav.getByRole('link', { name: label }).getAttribute('aria-current'), 'page');
  }
  const deep = [['/', 'Overview'], ['/requests', 'Requests'], ['/requests/new', 'New request'], ['/reviews', 'Reviews'], ['/repositories', 'Repositories'], ['/settings', 'Settings'], ['/import', 'Import a PR']];
  for (const [url, title] of deep) {
    await go(page, url);
    await page.reload();
    await page.waitForSelector('[data-ready="true"]');
    await h1(page).filter({ hasText: title }).waitFor();
    assert.equal(await page.title(), `${title} · Quarterback Cadence`);
  }
  await go(page, '/no/such/page');
  await h1(page).filter({ hasText: 'Page not found' }).waitFor();
  await go(page, '/requests/req_aaaaaaaaaaaa');
  await page.getByText('Request not found').first().waitFor();
  page.problems.length = 0; // the 404 fetch above is expected to log a resource error
});

test('request: create with no PR, persists across reload, approve, link refused then linked, review', async (page) => {
  await createRequest(page);
  const url = page.url();
  await page.reload();
  await page.waitForSelector('[data-ready="true"]');
  await h1(page).filter({ hasText: 'Export invoices as CSV' }).waitFor();
  assert.equal(page.url(), url);
  const timeline = page.getByTestId('version-timeline');
  await timeline.getByText('v1').first().waitFor();
  await page.getByTestId('request-details').getByText(/sha256:[0-9a-f]{8}/).first().waitFor(); // KAN-153 11204: the copyable digest lives in Details
  await page.getByText('Export includes one row per invoice').first().waitFor();
  // Link refused before approval
  const linkBox = await openLinkBox(page);
  await linkBox.getByText('Approve a version before linking a PR').waitFor();
  assert.equal(await linkBox.getByLabel('Pull request URL').isDisabled(), true);
  assert.equal(await linkBox.getByRole('button', { name: 'Link pull request' }).isDisabled(), true);
  await shot(page, 'request-draft');
  // Approve
  await page.getByRole('button', { name: 'Approve v1' }).click();
  await timeline.getByText('Approved').first().waitFor();
  assert.equal(await linkBox.getByLabel('Pull request URL').isDisabled(), false);
  // Link the fixture PR
  await linkBox.getByLabel('Pull request URL').fill('fixture:invoice-js#1');
  await linkBox.getByRole('button', { name: 'Link pull request' }).click();
  const linked = page.getByTestId('linked-pr').first();
  await linked.waitFor();
  await linked.getByText('Bound to v1').waitFor();
  const head7 = await page.evaluate(async (id) => (await (await fetch('/api/requests/' + id)).json()).request.links[0].pr.head_sha.slice(0, 7), url.split('/').pop());
  await linked.getByText(head7).waitFor();
  await linked.getByText('Fixture').first().waitFor();
  await shot(page, 'request-linked');
  // Start review
  await linked.getByRole('button', { name: 'Start review' }).click();
  await page.waitForURL(/\/reviews\/rev_[a-z2-7]{12}$/);
  await page.waitForSelector('[data-ready="true"]');
  const cards = page.getByTestId('criterion-card');
  await cards.first().waitFor();
  assert.equal(await cards.count(), 2);
  for (let i = 0; i < 2; i++) {
    const card = cards.nth(i);
    const kinds = await card.locator('[data-evidence]').evaluateAll((els) => els.map((e) => e.dataset.evidence));
    assert.deepEqual(kinds, ['automated', 'ai', 'rule', 'human'], 'four separate evidence rows in order');
    await card.locator('[data-evidence="automated"]').getByText('None attached').waitFor();
    if (AI_ON) await card.locator('[data-evidence="ai"]').getByText(AI_NOT_RUN).waitFor(); // signed in, AI on: not run yet, nothing claimed
    else assert.equal((await card.locator('[data-evidence="ai"] .ev-content').innerText()).trim(), AI_OFF, 'one muted line per criterion');
    await card.locator('[data-evidence="rule"]').getByText('Rules').first().waitFor();
    await card.locator('[data-evidence="human"]').getByText('Your decision').first().waitFor();
  }
  assert.equal(await page.locator('[data-verdict], .verdict').count(), 0, 'no merged verdict');
  assert.equal(await page.locator('.finding-fixture, .diff-note-fixture').count(), 0, 'fixture AI-format finding only on the seeded fixture request');
  // Diff viewer
  await page.getByTestId('diff-file').filter({ hasText: 'src/invoice.js' }).waitFor();
  // Decision with empty note is refused
  const first = cards.first().locator('[data-evidence="human"]');
  await first.getByRole('radio', { name: 'Supported' }).check();
  await first.getByRole('button', { name: 'Save decision' }).click();
  await first.getByText('A note is required for Supported or Gap').waitFor();
  await page.reload();
  await page.waitForSelector('[data-ready="true"]');
  const first2 = page.getByTestId('criterion-card').first().locator('[data-evidence="human"]');
  assert.equal(await first2.getByRole('radio', { name: 'Open' }).isChecked(), true, 'still open after refusal');
  await first2.getByRole('radio', { name: 'Gap' }).check();
  await first2.getByLabel('Note').fill('Export omits the date column.');
  await first2.getByRole('button', { name: 'Save decision' }).click();
  await first2.getByText('Saved').waitFor();
  await page.reload();
  await page.waitForSelector('[data-ready="true"]');
  assert.equal(await page.getByTestId('criterion-card').first().locator('[data-evidence="human"]').getByRole('radio', { name: 'Gap' }).isChecked(), true);
  await shot(page, 'review-own');
  // Edit creates v2 and stales the review
  const reviewUrl = page.url();
  await page.goto(url); await page.waitForSelector('[data-ready="true"]');
  await page.getByRole('link', { name: /Edit/ }).first().click();
  await page.getByText('Saving creates v2').waitFor();
  await page.getByText(/coverage .* stale/i).first().waitFor();
  await page.getByLabel('Criterion C2', { exact: true }).fill('Totals use banker’s rounding.');
  await page.getByRole('button', { name: 'Save version 2' }).click();
  await page.waitForURL(url);
  await page.getByTestId('version-timeline').getByText('v2').first().waitFor();
  await page.getByRole('button', { name: 'Approve v2' }).waitFor();
  await page.goto(reviewUrl); await page.waitForSelector('[data-ready="true"]');
  await page.getByTestId('stale-banner').getByText(/supersedes (v|version )1/).waitFor();
  await page.locator('.review-meta').getByText('coverage not counted (stale)').waitFor();
  await page.locator('.page-badges').getByText('Stale', { exact: true }).waitFor();
  assert.equal(await page.locator('.review-meta').getByText(/supported ·/).count(), 0, 'stale coverage is not counted');
  await shot(page, 'review-stale');
  await go(page, '/reviews');
  await page.getByTestId('review-row').filter({ hasText: 'Not counted (stale)' }).first().waitFor();
});

test('fixture demo: labelled seed, fixture finding pill, highlighted lines, export', async (page) => {
  await go(page, '/');
  if (SIGNED_IN) assert.equal(await page.getByRole('button', { name: 'Load sample demo' }).count(), 0, 'signed in: no demo loader (data comes through the API here)');
  else await page.getByText(/fixture data/i).first().waitFor();
  await seed(page);
  await page.getByTestId('attention-row').filter({ hasText: 'Add shipping without changing tax rounding' }).first().waitFor();
  await page.getByTestId('activity').getByText(/Fixture (demo loaded|scenario seeded)/).waitFor();
  await shot(page, 'overview');
  await go(page, '/requests');
  await page.getByTestId('request-row').first().getByText('Fixture', { exact: true }).waitFor();
  await shot(page, 'requests');
  await go(page, '/reviews');
  await shot(page, 'reviews');
  await page.getByTestId('review-row').first().click();
  await page.waitForURL(/\/reviews\/rev_/);
  await page.waitForSelector('[data-ready="true"]');
  const pill = page.getByTestId('finding').locator('.pill-fixture').first();
  await pill.waitFor();
  assert.equal(await pill.getAttribute('title'), FIXTURE_TIP);
  const floorLine = page.locator('[data-testid="diff-line"].is-flagged').filter({ hasText: 'Math.floor' });
  await floorLine.first().waitFor();
  await page.locator('[data-testid="diff-line"].is-flagged').filter({ hasText: 'test.skip' }).first().waitFor();
  const c3rules = page.getByTestId('criterion-card').nth(1).locator('[data-evidence="ai"]');
  await c3rules.getByText('Fixture').first().waitFor();
  const { txt: href } = await exportHrefs(page);
  assert.match(href, /^\/api\/reviews\/rev_[a-z2-7]{12}\/export$/);
  // QA round 4: Attach QB evidence moved into the More menu so the review title fits.
  await page.locator('.page-actions').getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menu', { name: 'More actions' }).getByRole('menuitem', { name: /Attach QB evidence/ }).waitFor();
  await page.keyboard.press('Escape');
  await shot(page, 'review');
});

test('retrospective import is labelled everywhere; PR description kept separate', async (page) => {
  await go(page, '/import');
  await page.getByText(RETRO).first().waitFor();
  await shot(page, 'import');
  if (SIGNED_IN) assert.equal(await page.getByTestId('import-sample').count(), 0, 'signed in: the URL form, no sample card');
  else await page.getByTestId('import-sample').getByText('Fixture', { exact: true }).first().waitFor();
  await importSample(page);
  await page.getByTestId('retro-label').getByText(RETRO).waitFor();
  const box = page.locator('details', { hasText: "PR description (author's, not pre-change intent)" });
  await box.waitFor();
  assert.equal(await box.evaluate((d) => d.open), false, 'collapsed by default');
  await shot(page, 'request-retro');
  await go(page, '/requests');
  await page.getByTestId('request-row').first().getByText(RETRO).waitFor();
});

test('retrospective loop: add criteria, approve (imported PR linked automatically), review; unbound QB evidence stays Unknown', async (page) => {
  await importSample(page);
  const reqUrl = page.url();
  assert.equal(await page.getByTestId('linked-pr').first().getByRole('button', { name: 'Start review' }).isDisabled(), true, 'no criteria yet');
  await page.getByRole('link', { name: /Edit/ }).first().click();
  await page.getByLabel('Criterion C1', { exact: true }).fill('Shipping is added after tax.');
  await page.getByRole('button', { name: 'Save version 2' }).click();
  await page.waitForURL(reqUrl);
  await page.getByRole('button', { name: 'Approve v2' }).click();
  // Ruling 11175 B: the unchanged imported PR is re-checked and linked to v2 without asking for its URL again.
  const v2link = page.getByTestId('linked-pr').filter({ hasText: 'Bound to v2' });
  await v2link.waitFor();
  await page.getByText(/linked to v2 automatically/).first().waitFor();
  assert.equal(await page.getByTestId('link-pr').locator('input').inputValue(), '', 'no URL re-entry needed');
  await page.getByTestId('request-origin').getByText(RETRO).waitFor();
  await v2link.getByRole('button', { name: 'Start review' }).click();
  await page.waitForURL(/\/reviews\/rev_/);
  await page.waitForSelector('[data-ready="true"]');
  await page.getByTestId('retro-label').first().waitFor();
  const card = page.getByTestId('criterion-card').first();
  await card.locator('[data-evidence="automated"]').getByText('None attached').waitFor();
  const ev = { schema: 'qb-review-evidence/1', binding: { status: 'bound', base_sha: '0'.repeat(40), head_sha: '1'.repeat(40), patch_sha256: '2'.repeat(64), run_id: 'r1', problems: [] }, outcome: 'VERIFIED', criteria: [{ id: 'C1', title: 'x', automated: { status: 'passed', source: 'executed-check', evidence: 'CHK-1 ok' } }] };
  await page.locator('#qb-evidence-file').setInputFiles({ name: 'evidence.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(ev)) });
  await page.getByTestId('criterion-card').first().locator('[data-evidence="automated"]').getByText('Unknown', { exact: true }).waitFor();
  assert.equal(await page.getByTestId('criterion-card').first().locator('[data-evidence="automated"]').getByText('Passed', { exact: true }).count(), 0, 'unbound evidence must not pass');
  await shot(page, 'review-retro');
});

test('repositories (guest): "Add repository" shows the sign-in requirement instead of a form; fixture repo can be removed', async (page) => {
  await go(page, '/repositories');
  await page.getByText(/No repositories yet/).waitFor();
  if (SIGNED_IN) { // signed-in pair: a working add form, no sign-in gate; a fixture repo can still be removed
    assert.equal(await page.getByTestId('repos-sign-in').count(), 0);
    await page.getByLabel('Repository', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Add repository' }).waitFor();
    await seed(page);
    await go(page, '/repositories');
    const fx = page.getByTestId('repo-row').filter({ hasText: 'fixture/invoice-js' });
    await fx.getByRole('button', { name: /Remove/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
    await fx.waitFor({ state: 'detached' });
    return;
  }
  const gate = page.getByTestId('repos-sign-in');
  await gate.getByText(SIGN_IN_MSG).waitFor();
  await expectGateSignIn(gate, '/repositories');
  assert.equal(await page.getByLabel('Repository').count(), 0, 'no working add form for guests');
  assert.equal(await page.getByRole('button', { name: 'Add repository' }).count(), 0);
  const add = await apiStatus(page, 'POST', '/api/repos', { full_name: 'octocat/hello-world' });
  assert.equal(add.status, 401);
  assert.equal(add.json.error.code, 'sign_in_required');
  assert.equal(add.json.error.message, SIGN_IN_MSG);
  await seed(page);
  await go(page, '/repositories');
  const fx = page.getByTestId('repo-row').filter({ hasText: 'fixture/invoice-js' });
  await fx.getByText('Fixture', { exact: true }).waitFor();
  await shot(page, 'repositories');
  await fx.getByRole('button', { name: /Remove/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await fx.waitFor({ state: 'detached' });
  await page.getByText(/No repositories yet/).waitFor();
  page.problems.length = 0; // the refused POST logs a resource error
});

test('settings: usage card, typed-confirmation reset in an in-page modal', async (page) => {
  await seed(page);
  await go(page, '/settings');
  await page.getByText(AI_ON ? 'AI review: enabled (advisory only)' : 'AI review: off — awaiting approved usage limits').waitFor();
  assert.ok(!(await page.locator('main').innerText()).includes('KAN-'), 'no internal ticket ids on Settings');
  await shot(page, 'settings');
  await page.getByRole('button', { name: 'Reset this workspace' }).click();
  const dlg = page.getByRole('dialog');
  await dlg.waitFor();
  const confirmBtn = dlg.getByRole('button', { name: 'Reset workspace' });
  assert.equal(await confirmBtn.isDisabled(), true);
  await dlg.getByLabel(/Type reset/).fill('reset');
  await confirmBtn.click();
  await dlg.waitFor({ state: 'detached' });
  await go(page, '/requests');
  await page.getByText(/No requests yet/).waitFor();
});

test('keyboard shortcuts, help overlay, search focus, theme persistence', async (page) => {
  await go(page, '/');
  await page.keyboard.press('c');
  await page.waitForURL(BASE + '/requests/new');
  await page.locator('body').click({ position: { x: 5, y: 5 } }).catch(() => {});
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  await page.keyboard.press('g'); await page.keyboard.press('r');
  await page.waitForURL(BASE + '/requests');
  await page.keyboard.press('Shift+?');
  const help = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await help.waitFor();
  await shot(page, 'shortcuts');
  await page.keyboard.press('Escape');
  await help.waitFor({ state: 'detached' });
  await page.keyboard.press('/');
  assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('type')), 'search');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
  await toggleThemeViaMenu(page);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
  await page.reload(); await page.waitForSelector('[data-ready="true"]');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
  await shot(page, 'requests-light');
});

test('390px: no horizontal overflow on every screen; sidebar collapses to a menu', async (page) => {
  await seed(page);
  const reqId = await page.evaluate(async () => (await (await fetch('/api/requests')).json()).requests[0].id);
  const revId = await page.evaluate(async () => (await (await fetch('/api/reviews')).json()).reviews[0].id);
  const routes = ['/', '/requests', '/requests/new', `/requests/${reqId}`, '/reviews', `/reviews/${revId}`, '/inbox', '/repositories', '/settings', '/import'];
  const names = ['overview', 'requests', 'request-new', 'request', 'reviews', 'review', 'repositories', 'settings', 'import'];
  for (let i = 0; i < routes.length; i++) {
    await go(page, routes[i]);
    const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    assert.ok(sw <= cw, `${routes[i]} overflows: scrollWidth ${sw} > ${cw}`);
    await shot(page, names[i]);
  }
  await go(page, '/');
  const cut = await page.$$eval('.stat-label, .stat-hint', (els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent));
  assert.deepEqual(cut, [], 'stat tile text truncated at 390px');
  const nav = page.getByRole('navigation', { name: 'Main' });
  assert.equal(await nav.isVisible(), false, 'sidebar hidden at 390px');
  await page.getByRole('button', { name: 'Open menu' }).click();
  await nav.waitFor({ state: 'visible' });
  await shot(page, 'menu-open');
  await nav.getByRole('link', { name: 'Requests' }).click();
  await page.waitForURL(BASE + '/requests');
  await nav.waitFor({ state: 'hidden' });
});

// ---------------------------------------------------------------- QA fixes (KAN-134)
const rateLimited = (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'github_rate_limited', message: RATE_MSG } }) });
async function apiJson(page, method, p, body) {
  return page.evaluate(async ([m, u, b]) => {
    const r = await fetch(u, { method: m, headers: b ? { 'content-type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined });
    return r.json();
  }, [method, p, body]);
}
async function apiStatus(page, method, p, body) {
  return page.evaluate(async ([m, u, b]) => {
    const r = await fetch(u, { method: m, headers: b ? { 'content-type': 'application/json' } : {}, body: b ? JSON.stringify(b) : undefined });
    return { status: r.status, json: await r.json() };
  }, [method, p, body]);
}
async function approvedRequest(page, criteria = ['Export includes one row per invoice.']) {
  await go(page, '/');
  const r = (await apiJson(page, 'POST', '/api/requests', { title: 'Export invoices as CSV', description: 'CSV export.', criteria, exclusions: [] })).request;
  await apiJson(page, 'POST', `/api/requests/${r.id}/approve`, { version: 1 });
  return r.id;
}
async function exportHrefs(page) {
  const btn = page.locator('.page-actions').getByRole('button', { name: 'Export' });
  assert.equal(await btn.getAttribute('aria-haspopup'), 'menu');
  await btn.click();
  const txt = await page.getByRole('menuitem', { name: 'Export text report' }).getAttribute('href');
  const json = await page.getByRole('menuitem', { name: 'Export JSON' }).getAttribute('href');
  await page.keyboard.press('Escape');
  return { txt, json };
}
async function openSeededReview(page) {
  await seed(page);
  await go(page, '/reviews');
  await page.getByTestId('review-row').first().click();
  await page.waitForURL(/\/reviews\/rev_/);
  await page.waitForSelector('[data-ready="true"]');
}

test('guest: the Import page shows the sign-in requirement (no URL form); real PR imports are refused with sign_in_required', async (page) => {
  await go(page, '/import');
  if (SIGNED_IN) { // signed-in pair: the URL form, no gate, no sample card
    await page.getByLabel('Pull request URL').waitFor();
    assert.equal(await page.getByTestId('import-sign-in').count(), 0);
    assert.equal(await page.getByTestId('import-sample').count(), 0);
    return;
  }
  const gate = page.getByTestId('import-sign-in');
  await gate.getByText(SIGN_IN_MSG).waitFor();
  await expectGateSignIn(gate, '/import');
  assert.equal(await page.getByLabel('Pull request URL').count(), 0, 'no working URL form for guests');
  await page.getByTestId('import-sample').waitFor();
  const r = await apiStatus(page, 'POST', '/api/imports', { pr_url: 'https://github.com/octo/demo/pull/7' });
  assert.equal(r.status, 401);
  assert.equal(r.json.error.code, 'sign_in_required');
  assert.equal(r.json.error.message, SIGN_IN_MSG);
  await shot(page, 'import-guest');
  page.problems.length = 0; // the refused POST logs a resource error
});

test('link errors stay inline next to the field with the API message; input kept (guest real PR: sign-in required; rate limit)', async (page) => {
  const url = 'https://github.com/octo/demo/pull/7';
  const id = await approvedRequest(page);
  await go(page, `/requests/${id}`);
  const box = page.getByTestId('link-pr');
  await box.getByLabel('Pull request URL').fill(url);
  await box.getByRole('button', { name: 'Link pull request' }).click();
  const serr = page.getByTestId('link-error');
  await serr.getByText(SIGN_IN_MSG).waitFor();
  assert.equal(await box.getByLabel('Pull request URL').inputValue(), url, 'input value kept');
  assert.equal(await box.getByLabel('Pull request URL').getAttribute('aria-invalid'), 'true');
  assert.equal(await page.locator('.toast').count(), 0, 'not a vanishing toast');

  await page.route('**/api/requests/*/links', rateLimited);
  await go(page, `/requests/${id}`);
  await box.getByLabel('Pull request URL').fill(url);
  await box.getByRole('button', { name: 'Link pull request' }).click();
  const lerr = page.getByTestId('link-error');
  await lerr.getByText(/rate limit is exhausted/).waitFor();
  await lerr.getByText(RATE_HELP).waitFor();
  assert.equal(await box.getByLabel('Pull request URL').inputValue(), url);
  assert.equal(await page.locator('.toast').count(), 0);
  page.problems.length = 0; // the refused and intercepted requests log resource errors
});

test('PR description renders as safe plain text in the collapsed box', async (page) => {
  const md = '<!-- template: describe -->\n## Summary\n\n\n\nAdds **shipping** to `total()`. See [the issue](https://github.com/o/r/issues/1).\n<img src=x onerror="window.__pwned=1"><b>bold</b>';
  await page.route('**/api/imports', async (route) => {
    const res = await route.fetch();
    const j = await res.json();
    j.pr_description = { label: "PR description (author's, not pre-change intent)", text: md };
    await route.fulfill({ response: res, json: j });
  });
  await importSample(page);
  const box = page.locator('details', { hasText: "PR description (author's, not pre-change intent)" });
  assert.equal(await box.evaluate((d) => d.open), false, 'still collapsed');
  await box.locator('summary').click();
  const text = await box.locator('.pr-desc-text').textContent();
  assert.equal(text, 'Summary\n\nAdds shipping to total(). See the issue.\nbold');
  assert.equal(await box.locator('.pr-desc-text *').count(), 0, 'text only, no injected elements');
  assert.equal(await page.evaluate(() => window.__pwned), undefined);
});

test('naming: "New request" creates a request; "Start review" opens a review', async (page) => {
  await go(page, '/');
  await (await openCreate(page)).getByRole('menuitem', { name: /New request/ }).click();
  await page.waitForURL(BASE + '/requests/new');
  await h1(page).filter({ hasText: 'New request' }).waitFor();
  await page.getByText('Write down what the change must do — before any code exists').first().waitFor();
  assert.equal(await page.title(), 'New request · Quarterback Cadence');
  for (const p of ['/', '/requests', '/reviews', '/import', '/requests/new']) {
    await go(page, p);
    assert.ok(!(await page.locator('body').innerText()).includes('Start a review'), `${p} still says "Start a review"`);
  }
  await go(page, '/');
  // Guest first run lists the steps; signed in with no repository, the connect steps lead (KAN-153 11212).
  if (SIGNED_IN) await page.getByTestId('connect-repo').getByRole('link', { name: 'New request' }).waitFor();
  else await page.locator('.steps').getByRole('link', { name: 'New request' }).waitFor();
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  await page.keyboard.press('Shift+?');
  const help = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await help.getByText('New request', { exact: true }).waitFor();
});

test('steps agree: "What happens next" matches the 5-step checklist; complete needs a decision that is not Open', async (page) => {
  await go(page, '/');
  await go(page, '/requests/new');
  const next = (await page.locator('.mini-steps li').allInnerTexts()).map((t) => t.replace(/^\d+\s*/, '').trim());
  assert.equal(next.length, 5);
  await go(page, '/');
  if (SIGNED_IN) await page.getByTestId('connect-repo').waitFor(); // signed-in pair: connecting a repository leads the first run
  const overviewSteps = (await page.getByTestId('getting-started').locator('.step-title').allInnerTexts()).map((t) => t.trim());
  assert.deepEqual(next, overviewSteps);
  await seed(page);
  await go(page, '/');
  assert.equal(await page.getByTestId('getting-started').count(), 1, 'a review with every decision Open is not complete');
  await page.locator('.progress-text').filter({ hasText: '4 of 5' }).waitFor();
  const revId = (await apiJson(page, 'GET', '/api/reviews')).reviews[0].id;
  await apiJson(page, 'PUT', `/api/reviews/${revId}/items/C1`, { state: 'not-applicable', note: '' });
  await go(page, '/');
  await page.getByTestId('getting-started').waitFor({ state: 'detached' });
});

test('fixture review: C3 gets the test.skip rule finding; AI row says not enabled, then a separate fixture example', async (page) => {
  await openSeededReview(page);
  const cards = page.getByTestId('criterion-card');
  const c3rule = cards.nth(2).locator('[data-evidence="rule"]');
  await c3rule.getByText(RULE_LABEL).waitFor();
  await c3rule.getByRole('button', { name: 'test/invoice.test.js:5' }).waitFor();
  await cards.nth(0).locator('[data-evidence="rule"]').getByText('No rule tied to this criterion').waitFor();
  const ai = cards.nth(1).locator('[data-evidence="ai"]');
  const txt = await ai.innerText();
  const a = txt.indexOf(AI_ON ? AI_NOT_RUN : AI_OFF); const b = txt.indexOf(FIXTURE_EXAMPLE);
  assert.ok(a >= 0 && b > a, 'disabled notice first, then the example sub-heading:\n' + txt);
  await ai.getByRole('heading', { name: FIXTURE_EXAMPLE }).waitFor();
  // KAN-153 11415 ruling 1: the breadcrumb ends with "Request vN" (full title in its accessible name); the H1 is the title
  const crumbs = page.locator('.crumbs .crumb');
  assert.match((await crumbs.last().innerText()).trim(), /^Request v\d+$/);
  assert.match(await crumbs.last().getAttribute('aria-label'), /^Request v\d+: Add shipping without changing tax rounding$/);
});

test('review page: lines wrap by default with a "Wrap lines" toggle; decision notes grow to fit', async (page) => {
  await openSeededReview(page);
  const wrap = page.getByRole('checkbox', { name: 'Wrap lines' });
  assert.equal(await wrap.isChecked(), true);
  const hidden = () => page.$$eval('.diff-scroll', (els) => els.map((e) => e.scrollWidth - e.clientWidth));
  for (const d of await hidden()) assert.ok(d <= 1, `diff content hidden sideways by ${d}px while wrapping`);
  const skip = page.locator('[data-testid="diff-line"]').filter({ hasText: 'test.skip' }).first();
  const [tb, sb] = await Promise.all([skip.locator('.code-text').boundingBox(), skip.locator('xpath=ancestor::div[contains(@class,"diff-scroll")]').boundingBox()]);
  assert.ok(tb.x + tb.width <= sb.x + sb.width + 1, 'flagged line fully readable');
  await wrap.uncheck();
  assert.ok((await hidden()).some((d) => d > 1), 'unwrapped long lines scroll sideways');
  assert.equal(await page.locator('.diff-scroll').first().evaluate((e) => getComputedStyle(e).overflowX), 'auto');

  const human = page.getByTestId('criterion-card').first().locator('[data-evidence="human"]');
  const note = human.getByLabel('Note');
  const fits = () => note.evaluate((t) => t.scrollHeight <= t.clientHeight + 2);
  await note.fill(['Checked the shipping branch:', 'over $50 free', 'under $50 is 5.99', 'tests cover both', 'and the boundary at exactly $50', 'see src/invoice.js:6'].join('\n'));
  assert.equal(await fits(), true, 'grows on input');
  await human.getByRole('radio', { name: 'Supported' }).check();
  await human.getByRole('button', { name: 'Save decision' }).click();
  await human.getByText('Saved').waitFor();
  await page.reload(); await page.waitForSelector('[data-ready="true"]');
  await page.waitForTimeout(100);
  assert.equal(await page.getByTestId('criterion-card').first().locator('[data-evidence="human"]').getByLabel('Note').evaluate((t) => t.scrollHeight <= t.clientHeight + 2), true, 'sized on load');
});

test('reviews list at 1440: columns align across rows; the outstanding text does not overlap the action', async (page) => {
  await seed(page);
  const id = await approvedRequest(page);
  const { link } = await apiJson(page, 'POST', `/api/requests/${id}/links`, { pr_url: 'fixture:invoice-js#1' });
  await apiJson(page, 'POST', '/api/reviews', { request_id: id, link_id: link.id });
  await go(page, '/reviews');
  const rows = page.getByTestId('review-row');
  assert.ok(await rows.count() >= 2);
  const xs = await rows.evaluateAll((els) => els.map((r) => [...r.children].slice(0, -1).map((c) => Math.round(c.getBoundingClientRect().left))));
  for (const x of xs.slice(1)) assert.deepEqual(x, xs[0], 'every row puts each column at the same x');
  for (let i = 0; i < await rows.count(); i++) {
    const cells = rows.nth(i).locator(':scope > *');
    const out = await cells.nth(3).boundingBox();
    const act = await rows.nth(i).locator('.t-end').boundingBox();
    assert.ok(out.x + out.width <= act.x, `row ${i}: outstanding (right ${out.x + out.width}) overlaps the action (left ${act.x})`);
  }
  await shot(page, 'reviews-fixed');
});

test('copy: singular criterion, Edit (creates v2), no toast carried onto the review page', async (page) => {
  const id = await approvedRequest(page);
  await go(page, '/requests');
  const row = page.getByTestId('request-row').first();
  await row.getByText('1 criterion', { exact: true }).waitFor();
  assert.equal(await page.getByText(/\b1 criteria\b/).count(), 0);
  await go(page, `/requests/${id}`);
  await page.getByRole('link', { name: 'Edit request' }).waitFor();
  assert.match(await page.getByRole('link', { name: 'Edit request' }).getAttribute('title'), /Editing creates a new version \(v2\)/);
  await page.getByTestId('version-timeline').getByText(/1 criterion\b/).waitFor();
  const box = page.getByTestId('link-pr');
  await box.getByLabel('Pull request URL').fill('fixture:invoice-js#1');
  await box.getByRole('button', { name: 'Link pull request' }).click();
  // KAN-153 follow-up 4: Start review right after the "Linked #1 to v1." toast (no wait): it must not carry over either.
  await page.locator('.toast').filter({ hasText: /^Linked #1 to v1\.$/ }).waitFor();
  await page.getByTestId('linked-pr').first().getByRole('button', { name: 'Start review' }).click();
  await page.waitForURL(/\/reviews\/rev_/);
  await page.waitForSelector('[data-ready="true"]');
  assert.equal(await page.locator('.toast:not(.is-leaving)').count(), 0, 'toast from the request page carried over');
  assert.equal(await page.getByText(/Linked #1 to v1/).count(), 0, 'no "Linked #1 to v1." on the review page');
  // A toast that reports the navigation itself still shows on the page it leads to.
  await page.locator('.page-actions').getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Delete this review' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete review' }).click();
  await page.waitForURL(BASE + '/reviews');
  await page.locator('.toast').filter({ hasText: 'Review deleted with its diff and AI output.' }).waitFor();
});

test('security headers on HTML and static responses', async (page) => {
  for (const p of ['/', '/requests/new', '/app.js', '/styles.css']) {
    const res = await page.request.get(BASE + p);
    const hd = res.headers();
    assert.equal(res.status(), 200, p);
    assert.ok((hd['content-security-policy'] || '').includes("default-src 'self'"), `${p} CSP: ${hd['content-security-policy']}`);
    assert.ok((hd['content-security-policy'] || '').includes("frame-ancestors 'none'"), `${p} frame-ancestors`);
    assert.equal(hd['x-frame-options'], 'DENY', p);
    assert.equal(hd['x-content-type-options'], 'nosniff', p);
    assert.equal(hd['referrer-policy'], 'no-referrer', p);
  }
  const hf = await page.request.get(BASE + '/_headers');
  assert.ok(!(await hf.text()).includes('X-Frame-Options:'), '_headers itself is not served');
});

// ---------------------------------------------------------------- KAN-135 / KAN-138
const COMING_SOON = 'Sign in with GitHub — coming soon';

test('sign-in: "Sign in with GitHub — coming soon" is shown disabled while sign-in is off (a live link when on); guest mode unchanged', async (page) => {
  await go(page, '/');
  if (SIGNED_IN) { // signed-in pair: no sign-in control anywhere; the account menu and a signed-in session
    assert.equal(await page.getByTestId('signin').count(), 0);
    assert.equal(await page.getByText(COMING_SOON).count(), 0);
    await page.getByRole('button', { name: 'Account menu for octocat' }).waitFor();
    const s = await apiJson(page, 'GET', '/api/session');
    assert.equal(s.auth.signed_in, true);
    await go(page, '/repositories');
    assert.equal(await page.getByTestId('repos-sign-in').count(), 0);
    await go(page, '/?auth_error=bad_state');
    await page.getByText('The sign-in link expired or was not started in this browser. Try signing in again.').waitFor();
    return;
  }
  if (AUTH_ON) {
    const a = page.locator('.sidebar').getByTestId('signin');
    assert.equal(await a.getAttribute('href'), '/auth/github/login');
    assert.equal(await page.getByText(COMING_SOON).count(), 0, 'no coming-soon control while on');
  } else {
    const btn = page.getByRole('button', { name: COMING_SOON });
    await btn.waitFor();
    assert.equal(await btn.isDisabled(), true, 'coming-soon control is disabled');
    assert.equal(await page.locator('a[href^="/auth/"]').count(), 0, 'no sign-in link while off');
  }
  await page.getByText('Guest workspace').first().waitFor();
  await page.getByText('Private to this browser').first().waitFor();
  const s = await apiJson(page, 'GET', '/api/session');
  assert.equal(s.auth.github, AUTH_ON ? 'on' : 'off');
  assert.equal(s.auth.signed_in, false);
  assert.equal(s.user.id, 'guest');
  await go(page, '/repositories');
  if (AUTH_ON) {
    assert.equal(await page.getByTestId('repos-coming-soon').count(), 0);
    await expectGateSignIn(page.getByTestId('repos-sign-in'), '/repositories');
  } else await page.getByTestId('repos-coming-soon').filter({ hasText: COMING_SOON }).waitFor();
  await go(page, '/inbox');
  if (AUTH_ON) {
    assert.equal(await page.getByTestId('inbox-coming-soon').count(), 0);
    assert.match(await page.getByTestId('inbox-signin').getAttribute('href'), /^\/auth\/github\/login/);
  } else await page.getByTestId('inbox-coming-soon').filter({ hasText: COMING_SOON }).waitFor();
  await shot(page, 'inbox-coming-soon');
  // A bounced sign-in shows a readable message once, then the URL is cleaned.
  await go(page, '/?auth_error=bad_state');
  await page.getByText('The sign-in link expired or was not started in this browser. Try signing in again.').waitFor();
  assert.equal(new URL(page.url()).search, '');
});

// KAN-153 phase 3: an inbox row has one action (Open request when linked at this head, else Link to request…);
// the rest live in its More menu.
async function inboxMenuItem(page, row, name) {
  await row.getByTestId('inbox-more').click();
  await page.getByRole('menuitem', { name }).click();
}
test('inbox: nav + empty state; fixture PR after Refresh shows head and link; throttled refresh; link and import from the inbox', async (page) => {
  await go(page, '/');
  await page.keyboard.press('g'); await page.keyboard.press('i');
  await page.waitForURL(BASE + '/inbox');
  await h1(page).filter({ hasText: 'Inbox' }).waitFor();
  assert.equal(await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Inbox' }).getAttribute('aria-current'), 'page');
  await page.getByText('No repositories to watch').waitFor();
  await seed(page);
  await go(page, '/inbox');
  await page.getByText('No open pull requests').waitFor();
  await page.getByTestId('inbox-source').filter({ hasText: 'fixture/invoice-js' }).waitFor();
  await page.getByRole('button', { name: 'Refresh' }).click();
  const row = page.getByTestId('inbox-row').filter({ hasText: 'fixture/invoice-js#1' });
  await row.waitFor();
  await row.getByText('Fixture', { exact: true }).waitFor();
  assert.match(await row.getByTestId('inbox-head').textContent(), /^head [0-9a-f]{7}$/);
  await row.getByTestId('inbox-linked').filter({ hasText: 'Linked: Add shipping without changing tax rounding' }).waitFor();
  await shot(page, 'inbox');
  // Second refresh inside a minute is throttled (queued), not another GitHub call.
  await page.getByRole('button', { name: 'Refresh' }).click();
  await page.getByText(/Checked less than a minute ago: fixture\/invoice-js/).waitFor();

  // Link to an approved request from the inbox.
  await createRequest(page, 'Inbox link target');
  await page.getByRole('button', { name: 'Approve v1' }).click();
  await page.getByText('Approved').first().waitFor();
  await go(page, '/inbox');
  await inboxMenuItem(page, row, 'Link to request…');
  const dlg = page.getByRole('dialog');
  await dlg.getByLabel('Approved request').selectOption({ label: 'Inbox link target (v1)' });
  await dlg.getByRole('button', { name: 'Link' }).click();
  await dlg.waitFor({ state: 'detached' });
  await row.getByTestId('inbox-linked').filter({ hasText: 'Linked: Inbox link target' }).waitFor();

  // Import as retrospective from the inbox.
  await inboxMenuItem(page, row, 'Import (retrospective)');
  await page.waitForURL(/\/requests\/req_[a-z2-7]{12}$/);
  await page.getByTestId('retro-label').first().waitFor();
  await go(page, '/inbox');
  assert.equal(await row.getByTestId('inbox-linked').count(), 3, 'seeded + linked + imported');
});

test('repositories: manually added repos are listed under the public list for guests (coming soon while sign-in is off)', async (page) => {
  await seed(page);
  await go(page, '/repositories');
  if (SIGNED_IN) { assert.equal(await page.getByTestId('repos-sign-in').count(), 0); assert.equal(await page.getByTestId('repos-coming-soon').count(), 0); } // signed-in pair
  else if (AUTH_ON) await page.getByTestId('repos-sign-in').waitFor(); else await page.getByTestId('repos-coming-soon').waitFor();
  const fxRow = page.getByTestId('repo-row').filter({ hasText: 'fixture/invoice-js' });
  await fxRow.waitFor();
  if (SIGNED_IN) assert.equal(await fxRow.getByTestId('repo-status').count(), 0, 'signed-in pair: the fixture repo is not shown as connected via GitHub');
  else assert.equal(await page.getByText('Connected via GitHub').count(), 0);
});

test('repositories (signed in, KAN-143): manual add of a repo without the App shows "Install Quarterback Cadence on this repository to connect it" with the install link next to the field', async (page) => {
  if (REAL) return;
  await mockAuth(page, 'signed_in');
  await go(page, '/repositories');
  const input = page.getByLabel('Repository', { exact: true });
  await input.fill('arshad8049/cadence-demo-stock');
  await page.getByRole('button', { name: 'Add repository' }).click();
  const hint = page.getByTestId('install-hint');
  await hint.waitFor();
  assert.match(await hint.textContent(), /arshad8049\/cadence-demo-stock: Install Quarterback Cadence on this repository to connect it\./);
  assert.equal(await hint.getByRole('link', { name: 'Install the GitHub App' }).getAttribute('href'), '/auth/github/install');
  await page.getByTestId('repo-row').filter({ hasText: 'arshad8049/cadence-demo-stock' }).waitFor();
  assert.equal(await page.getByText(/unauthenticated/).count(), 0);
  await shot(page, 'repos-install-hint');
});

// ---------------------------------------------------------------- AI review + usage (KAN-139/142)
// No model is ever called: the real Worker has no key and AI_APPROVED unset; the mock's "enabled"
// mode returns a scripted answer (test-only switch POST /api/__mock/ai, mock server only).
const ADVISORY = 'Advisory — never a pass';
async function mockAi(page, cfg) { await apiJson(page, 'POST', '/api/__mock/ai', cfg); }

test('AI while disabled: one plain notice per review, "AI review off" per criterion, no config names; details only in Settings', async (page) => {
  await openSeededReview(page);
  if (SIGNED_IN) { await mockAi(page, { enabled: false }); await page.reload(); } // signed-in runs check the signed-in, AI-disabled state
  await page.waitForSelector('[data-ready="true"]');
  const notice = page.getByTestId('ai-notice');
  if (SIGNED_IN) { // signed-in pair: the limits notice, never the sign-in text
    await notice.getByText(AI_LIMITS).waitFor();
    assert.equal(await page.getByText(/Sign in with GitHub to (run|use) AI review/).count(), 0);
  }
  assert.equal(await notice.count(), 1, 'exactly one AI notice on the review');
  if (!SIGNED_IN) {
    await notice.getByText(aiGuest()).waitFor();
    assert.equal(await notice.getByText(/coming soon/i).count(), AUTH_ON ? 0 : 1);
  }
  const cards = page.getByTestId('criterion-card');
  for (let i = 0; i < await cards.count(); i++) {
    const row = cards.nth(i).locator('[data-evidence="ai"] .ev-content');
    assert.ok((await row.innerText()).trim().startsWith(AI_OFF), 'criterion AI row starts with "AI review off"');
    assert.equal(await row.locator('.ev-disabled').getAttribute('class').then((c) => /muted|ev-off/.test(c)), true, 'muted line');
  }
  assert.equal(await page.getByTestId('ai-reasons').count(), 0, 'no reason list on the review page');
  assert.doesNotMatch(await page.locator('body').innerText(), ENV_NAMES, 'no config names on the review page');
  assert.equal(await page.getByRole('button', { name: /Run AI review/ }).count(), 0);
  // Not a guest: the notice talks about usage limits instead.
  await page.route('**/api/ai', async (route) => {
    const res = await route.fetch(); const j = await res.json();
    j.ai.reasons = j.ai.reasons.filter((r) => r.code !== 'sign_in_required');
    await route.fulfill({ response: res, json: j });
  });
  await page.reload(); await page.waitForSelector('[data-ready="true"]');
  await page.getByTestId('ai-notice').getByText(AI_LIMITS).waitFor();
  assert.equal(await page.getByText(aiGuest()).count(), 0);
  await page.unroute('**/api/ai');
  // Settings → Usage & limits: collapsed "Details for administrators", plain language, codes in small monospace.
  await go(page, '/settings');
  const det = page.getByTestId('ai-admin-details');
  await det.waitFor();
  assert.equal(await det.evaluate((d) => d.tagName === 'DETAILS' && !d.open), true, 'collapsed by default');
  await det.locator('summary').filter({ hasText: 'Details for administrators' }).click();
  const txt = await det.innerText();
  assert.match(txt, /The owner has not approved paid AI usage yet/);
  assert.match(txt, /No AI provider key is configured/);
  if (SIGNED_IN) assert.doesNotMatch(txt, /guest workspace/i); else assert.match(txt, /guest workspace/i);
  assert.match(txt, /per-user daily spend/);
  const codes = await det.locator('code').allInnerTexts();
  assert.ok(codes.some((c) => c.includes('not_approved')), 'codes kept, in code elements');
  assert.ok(codes.some((c) => c.includes('cap_missing')));
  const plain = await det.locator('li').first().evaluate((li) => { const c = li.cloneNode(true); c.querySelectorAll('code').forEach((x) => x.remove()); return c.textContent; });
  assert.doesNotMatch(plain, ENV_NAMES, 'plain text carries no codes or env names');
});

test('AI enabled (mock): Run AI review, advisory label, citation chip scrolls the diff to the cited line', async (page) => {
  if (REAL) return;
  await mockAuth(page, 'signed_in'); // KAN-153 11212: AI runs only for signed-in users (the mock now matches the Worker)
  await openSeededReview(page);
  await mockAi(page, { enabled: true });
  await page.reload(); await page.waitForSelector('[data-ready="true"]');
  const run = page.getByRole('button', { name: 'Run AI review' });
  await run.waitFor();
  await run.click();
  const c2 = page.getByTestId('criterion-card').nth(1).locator('[data-evidence="ai"]');
  await c2.getByText('at-risk').first().waitFor();
  await c2.getByText(ADVISORY).waitFor();
  const chip = c2.getByTestId('citation-chip').first();
  assert.equal((await chip.innerText()).trim(), 'src/invoice.js:6');
  await page.evaluate(() => window.scrollTo(0, 0));
  await chip.click();
  const line = page.locator('#L-src_invoice_js-6');
  await line.waitFor();
  await page.waitForFunction(() => { const r = document.getElementById('L-src_invoice_js-6').getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight; });
  await page.getByTestId('ai-unrequested').getByText(/Math\.floor/).first().waitFor();
  assert.equal(await page.getByTestId('criterion-card').nth(1).locator('[data-evidence="automated"]').getByText('None attached').count(), 1, 'AI never fills Automated');
  await shot(page, 'ai-enabled');
  await mockAi(page, { enabled: false });
});

test('KAN-143 (mock): a gated test-removal finding reads "Needs human review" in text (not colour alone), with the reason and "Model said: at-risk"', async (page) => {
  if (REAL) return;
  await mockAuth(page, 'signed_in'); // integration: AI runs only for signed-in users since KAN-153 11212
  await openSeededReview(page);
  await mockAi(page, { enabled: true, gate: true });
  await page.reload(); await page.waitForSelector('[data-ready="true"]');
  await page.getByRole('button', { name: 'Run AI review' }).click();
  const row = page.getByTestId('criterion-card').nth(2).locator('[data-evidence="ai"]');
  await row.getByText('Needs human review', { exact: true }).waitFor();
  const pillEl = row.locator('.pill').filter({ hasText: 'Needs human review' }).first();
  assert.match(await pillEl.getAttribute('class'), /pill-warn/, 'neutral/amber state, never the red at-risk pill');
  assert.equal(await row.locator('.pill-danger').count(), 0, 'no at-risk pill on a gated finding');
  assert.equal((await row.getByTestId('ai-gate').innerText()).trim(), 'The model reported a removed test, but the diff shows renames/updated expectations only. Check whether coverage was lost. Lost coverage elsewhere in this diff is listed separately.');
  // 11211: unrelated lost coverage is shown on its own line, never as evidence for this finding.
  assert.equal((await row.getByTestId('ai-gate-other').innerText()).trim(), "Also in this diff (not tied to this finding): test/invoice.test.js:5 test.skip on new test 'adds shipping after tax'.");
  assert.doesNotMatch(await row.getByTestId('ai-gate').innerText(), /Evidence:/);
  assert.equal((await row.getByTestId('ai-model-said').innerText()).trim(), 'Model said: at-risk');
  await row.getByText(/renamed and its expected total changed/).waitFor(); // the model's own text is kept
  await shot(page, 'ai-needs-human-review');
  await mockAi(page, { enabled: false });
});

test('AI failure (mock): ai_failed shows the reason and a Retry AI review button', async (page) => {
  if (REAL) return;
  await mockAuth(page, 'signed_in'); // KAN-153 11212: AI runs only for signed-in users (the mock now matches the Worker)
  await openSeededReview(page);
  await mockAi(page, { enabled: true, fail: 'malformed_output' });
  await page.reload(); await page.waitForSelector('[data-ready="true"]');
  await page.getByRole('button', { name: 'Run AI review' }).click();
  await page.getByTestId('ai-failed').waitFor();
  assert.match(await page.getByTestId('ai-failed').innerText(), /malformed/i);
  await page.getByRole('button', { name: 'Retry AI review' }).waitFor();
  await mockAi(page, { enabled: true });
  await page.getByRole('button', { name: 'Retry AI review' }).click();
  await page.getByTestId('criterion-card').nth(1).locator('[data-evidence="ai"]').getByTestId('citation-chip').first().waitFor();
  await mockAi(page, { enabled: false });
  // the one expected 502 (ai_failed) is logged by the browser as a failed resource; nothing else may be
  const i = page.problems.findIndex((x) => /status of 502/.test(x));
  if (i >= 0) page.problems.splice(i, 1);
});

test('settings: Usage & limits shows proposed caps, usage today/month and the free allowance placeholder', async (page) => {
  await go(page, '/settings');
  const u = page.getByTestId('usage-limits');
  await u.waitFor();
  const txt = await u.innerText();
  // KAN-153 follow-up 5: with AI on, the server reports the caps it enforces (caps_status "configured"), so they read
  // as in force; otherwise they stay proposed. The free allowance is never in force yet, in any mode; no pricing is invented.
  const ai = (await apiJson(page, 'GET', '/api/ai')).ai;
  if (AI_ON) {
    assert.equal(ai.enabled, true);
    assert.equal(ai.caps_status, 'configured', 'like the Worker: AI on means the owner set the caps');
    assert.match(txt, /Caps \(in force\)/);
    assert.doesNotMatch(txt, /proposed — awaiting owner approval/);
  } else {
    assert.equal(ai.caps_status, 'proposed');
    assert.match(txt, /proposed — awaiting owner approval/);
    assert.doesNotMatch(txt, /in force\)/);
  }
  assert.match(txt, /Free allowance\s+5 reviews \/ month — proposed, not in force/);
  assert.doesNotMatch(txt, /placeholder, proposed/);
  assert.match(txt, /\$1\.00 \/ day/);
  assert.match(txt, /5 reviews \/ day/);
  assert.match(txt, /\$10\.00 \/ day/);
  assert.match(txt, /\$25\.00 \/ month/);
  assert.match(txt, /Used today/);
  assert.match(txt, /Used this month/);
  assert.match(txt, /5 reviews \/ month/);
  assert.match(txt, /claude-sonnet-5-5/);
  await shot(page, 'settings-usage');
});

test('Delete this review: confirmation, then the review and its diff are gone', async (page) => {
  await openSeededReview(page);
  const id = page.url().split('/').pop();
  assert.equal(await page.getByRole('button', { name: 'Delete this review' }).count(), 0, 'delete is not a header button');
  const more = page.locator('.page-actions').getByRole('button', { name: 'More actions' });
  await more.click();
  const del = page.getByRole('menuitem', { name: 'Delete this review' });
  assert.match(await del.getAttribute('class'), /menu-item-danger/);
  await page.keyboard.press('Escape');
  await del.waitFor({ state: 'hidden' });
  assert.equal(await more.evaluate((b) => b === document.activeElement), true, 'Escape returns focus to the trigger');
  await more.click();
  await del.click();
  const dlg = page.getByRole('dialog');
  await dlg.getByRole('button', { name: 'Delete review' }).click();
  await page.waitForURL(/\/reviews$/);
  const r = await page.evaluate(async (u) => (await fetch(u)).status, `/api/reviews/${id}`);
  assert.equal(r, 404);
  const d = await page.evaluate(async (u) => (await fetch(u)).status, `/api/reviews/${id}/diff`);
  assert.equal(d, 404);
  page.problems.splice(0); // the two 404 probes above are expected
});

// ---------------------------------------------------------------- KAN-140 / KAN-141 re-review and export
const FIX_SHORT = '3f9a1c2';
test('re-review: fixture fix push, new review on the new head, findings resolved, decisions as hints; Unresolved + history on the request', async (page) => {
  await seed(page);
  const first = (await apiJson(page, 'GET', '/api/reviews')).reviews[0];
  await apiJson(page, 'PUT', `/api/reviews/${first.id}/items/C2`, { state: 'gap', note: 'Math.floor breaks half-up rounding.' });
  await go(page, `/requests/${first.request_id}`);
  const unresolved = page.getByTestId('unresolved');
  await unresolved.waitFor();
  assert.equal(await unresolved.getByTestId('unresolved-item').count(), 3); // fixture + rule + the deterministic test check (KAN-143 slice A)
  await unresolved.getByText(RULE_LABEL).first().waitFor();
  const hist = page.getByTestId('review-history');
  assert.equal(await hist.getByTestId('history-item').count(), 1);

  const pr = page.getByTestId('linked-pr').first();
  await pr.getByRole('link', { name: 'Open review' }).waitFor();
  assert.equal(await pr.getByRole('button', { name: 'Start another review' }).count(), 0, 'not a card button');
  assert.equal(await pr.getByRole('button', { name: 'Simulate fix push (fixture)' }).count(), 0, 'not a card button');
  await pr.getByRole('button', { name: 'More actions' }).click();
  await pr.getByRole('menuitem', { name: 'Start another review' }).waitFor();
  const push = pr.getByRole('menuitem', { name: /Simulate fix push \(fixture\)/ });
  await push.locator('.pill-fixture').waitFor();
  await push.click();
  await page.locator('.toast').filter({ hasText: `Fixture PR head moved to ${FIX_SHORT}` }).waitFor();
  await page.getByTestId('linked-pr').first().getByRole('button', { name: 'Re-review', exact: true }).click();
  await page.waitForURL((u) => /\/reviews\/rev_/.test(u.pathname) && !u.pathname.endsWith(first.id));
  await page.waitForSelector('[data-ready="true"]');
  await page.locator('.review-meta').getByText(FIX_SHORT).waitFor();
  const changes = page.getByTestId('finding-changes');
  await changes.getByText(`Since head ${first.head_sha.slice(0, 7)}`).waitFor();
  assert.equal(await changes.getByTestId('finding-change').filter({ hasText: 'Resolved' }).count(), 3);
  assert.equal(await page.locator('[data-testid="diff-line"].is-flagged').count(), 0, 'no flagged lines on the fix head');
  await page.locator('[data-testid="diff-line"]').filter({ hasText: 'Math.round(discounted * taxPct / 100) + shippingCents' }).first().waitFor();
  const c2 = page.getByTestId('criterion-card').nth(1);
  await c2.getByTestId('previous-decision').getByText(`Previous decision (on ${first.head_sha.slice(0, 7)}): Gap`).waitFor();
  await c2.getByTestId('previous-decision').getByText('Math.floor breaks half-up rounding.').waitFor();
  assert.equal(await c2.getByRole('radio', { name: 'Open' }).isChecked(), true, 'state reset to Open');
  await shot(page, 'rereview-new');

  await page.locator('.crumbs .crumb-title').click();
  await page.waitForURL(/\/requests\/req_/);
  await page.waitForSelector('[data-ready="true"]');
  await page.getByTestId('unresolved').getByText('No unresolved findings on the latest review.').waitFor();
  // KAN-153: review history lists the current review first; older reviews fold under "Earlier reviews (n)".
  const items = page.getByTestId('review-history').getByTestId('history-item');
  assert.equal(await items.count(), 2);
  await items.nth(0).getByText(FIX_SHORT).waitFor();
  await items.nth(0).getByText(/3 resolved/).waitFor(); // fixture + rule + test check (KAN-143 slice A)
  await page.getByTestId('review-history').locator('summary').filter({ hasText: 'Earlier reviews (1)' }).click();
  await items.nth(1).getByText(`superseded by head ${FIX_SHORT}`).waitFor();
  // Superseded heads fold under the live link: one card per PR, no primary Start review on the old head.
  assert.equal(await page.getByTestId('linked-pr').count(), 1, 'the same PR is one card');
  const earlier = page.getByTestId('earlier-heads');
  await earlier.locator('summary').filter({ hasText: 'Earlier heads (1)' }).waitFor();
  assert.equal(await earlier.evaluate((d) => d.open), false, 'collapsed by default');
  await earlier.locator('summary').click();
  const old = earlier.getByTestId('linked-pr-superseded');
  await old.getByText('Superseded', { exact: true }).waitFor();
  await old.getByText(first.head_sha.slice(0, 7)).waitFor();
  await old.getByRole('link', { name: 'Open old review' }).waitFor();
  assert.equal(await earlier.locator('.btn-primary').count(), 0, 'no primary action on an old head');
  assert.equal(await earlier.getByRole('button', { name: /Start review/ }).count(), 0);
  await page.getByTestId('linked-pr').first().getByRole('link', { name: 'Open review' }).waitFor();
  // Wording: the review history says Superseded for the replaced head.
  await page.getByTestId('review-history').getByText('Superseded', { exact: true }).waitFor();
  assert.equal(await page.getByTestId('review-history').getByText('Stale', { exact: true }).count(), 0);
  await shot(page, 'rereview-request');
  await items.nth(1).click();
  await page.waitForURL(new RegExp(`/reviews/${first.id}$`));
  await page.waitForSelector('[data-ready="true"]');
  await page.getByTestId('stale-banner').getByText(`superseded by head ${FIX_SHORT}`).waitFor();
  await page.getByTestId('stale-banner').getByRole('link', { name: 'Open latest review' }).waitFor();
  await page.getByTestId('criterion-card').nth(1).getByText('Applies to old head').first().waitFor();
  await page.locator('.page-badges').getByText('Superseded', { exact: true }).waitFor();
  assert.equal(await page.locator('.page-badges').getByText('Stale', { exact: true }).count(), 0, 'a replaced head is Superseded, not Stale');
  await page.locator('.review-meta').getByText('coverage not counted (superseded)').waitFor();
  await go(page, '/reviews?filter=superseded');
  await page.getByTestId('review-row').filter({ hasText: 'Superseded' }).first().waitFor();
  assert.equal(await page.getByTestId('review-row').count(), 1);
  await go(page, '/reviews?filter=stale');
  assert.equal(await page.getByTestId('review-row').count(), 0, 'Stale is only for requirement changes');
});

test('export: text and JSON links; the text footer digest verifies; tampering is detectable', async (page) => {
  await openSeededReview(page);
  const { txt: txtHref, json: jsonHref } = await exportHrefs(page);
  assert.match(jsonHref, /^\/api\/reviews\/rev_[a-z2-7]{12}\/export\.json$/);
  // fetched in the page so the workspace cookie (Secure on the real Worker) goes along
  const text = await page.evaluate((u) => fetch(u).then((r) => r.text()), txtHref);
  const m = text.match(/\nexport_sha256: sha256:([0-9a-f]{64})\n$/);
  assert.ok(m, 'footer line');
  const sha = (s) => require('node:crypto').createHash('sha256').update(s).digest('hex');
  assert.equal(sha(text.slice(0, m.index + 1)), m[1]);
  assert.notEqual(sha(text.slice(0, m.index + 1).replace('Human: open', 'Human: supported')), m[1]);
  for (const s of ['Mode: Pre-coding — written before the change', 'Approved version: v1', 'Diff sha256: sha256:', 'Unresolved findings (3)', 'Review history', 'AI (advisory)']) assert.ok(text.includes(s), s);
  const j = await page.evaluate((u) => fetch(u).then((r) => r.json()), jsonHref);
  assert.equal(j.schema, 'cadence-review-export/1');
  assert.match(j.export_sha256, /^sha256:[0-9a-f]{64}$/);
});

test('QB evidence binding problems are explained in plain language', async (page) => {
  await openSeededReview(page);
  const rv = (await apiJson(page, 'GET', '/api/reviews')).reviews[0];
  await apiJson(page, 'POST', `/api/reviews/${rv.id}/evidence`, { schema: 'qb-review-evidence/1', binding: { status: 'bound', base_sha: 'f'.repeat(40), head_sha: rv.head_sha, run_id: 'run-1', problems: [] }, criteria: [] });
  await page.reload(); await page.waitForSelector('[data-ready="true"]');
  const qb = page.getByTestId('qb-summary');
  await qb.getByText("Not bound: this QB run was not checked against this PR's code, so it cannot pass or fail any criterion.").waitFor();
  await qb.getByText(/The run started from a different base commit \(fffffff\) than this PR/).waitFor();
});

test('copy: "1 referenced line" is singular and file counts pluralise', async (page) => {
  const id = await approvedRequest(page, ['Existing tests keep running; none are skipped.']);
  const link = (await apiJson(page, 'POST', `/api/requests/${id}/links`, { pr_url: 'fixture:invoice-js#1' })).link;
  const rv = (await apiJson(page, 'POST', '/api/reviews', { request_id: id, link_id: link.id })).review;
  await go(page, `/reviews/${rv.id}`);
  const head = page.locator('.review-diff .panel-head');
  await head.getByText(/2 files · 1 referenced line$/).waitFor();
  assert.equal(await page.getByText(/\b1 referenced lines\b/).count(), 0);
  await openSeededReview(page);
  await page.locator('.review-diff .panel-head').getByText(/2 files · 2 referenced lines$/).waitFor();
  await go(page, `/requests/${id}`);
  await page.getByTestId('linked-pr').first().getByText('2 files', { exact: true }).waitFor();
});

test('wrapped diff lines hang under the code column, not under the +/− sign', async (page) => {
  await openSeededReview(page);
  const rows = page.locator('[data-testid="diff-line"]');
  const res = await rows.evaluateAll((els) => els.map((tr) => {
    const t = tr.querySelector('.code-text'); const s = tr.querySelector('.sign');
    const rects = [...t.getClientRects()];
    return { n: rects.length, lefts: rects.map((r) => r.left), signLeft: s.getBoundingClientRect().left, signRight: s.getBoundingClientRect().right, text: t.textContent.slice(0, 40) };
  }));
  const wrapped = res.filter((r) => r.n > 1);
  assert.ok(wrapped.length >= 1, 'at least one long line wraps at 1440');
  for (const r of wrapped) {
    for (const l of r.lefts.slice(1)) assert.ok(l >= r.signRight - 1, `continuation of "${r.text}" starts at ${l}, left of the code column (${r.signRight})`);
  }
  await shot(page, 'diff-hanging-indent');
});

// ---------------------------------------------------------------- QA round 3 (KAN-134)
const LONG_TITLE = 'Add shipping to invoice totals without changing tax rounding, currency formatting or the PDF layout';
// KAN-153 11446: the review H1 wraps in full at word breaks on every width (overflow-wrap:anywhere for long tokens);
// no ellipsis, no line clamp, no one-line rule. Replaces the earlier one-line assertion.
async function reviewWithTitle(page, title) {
  await go(page, '/');
  const req = (await apiJson(page, 'POST', '/api/requests', { title, description: 'd', criteria: ['Orders over $50 ship free.'], exclusions: [] })).request;
  await apiJson(page, 'POST', `/api/requests/${req.id}/approve`, { version: 1 });
  const link = (await apiJson(page, 'POST', `/api/requests/${req.id}/links`, { pr_url: 'fixture:invoice-js#1' })).link;
  return (await apiJson(page, 'POST', '/api/reviews', { request_id: req.id, link_id: link.id })).review;
}
async function assertH1Full(page, label) {
  const t = await h1(page).evaluate((e) => { const cs = getComputedStyle(e); return { ws: cs.whiteSpace, to: cs.textOverflow, ow: cs.overflowWrap, clamp: cs.webkitLineClamp, ox: e.scrollWidth - e.clientWidth, oy: e.scrollHeight - e.clientHeight, h: e.getBoundingClientRect().height, lh: parseFloat(cs.lineHeight) }; });
  assert.equal(t.ws, 'normal', `${label}: H1 white-space ${t.ws}`);
  assert.notEqual(t.to, 'ellipsis', `${label}: H1 is not ellipsised`);
  assert.equal(t.ow, 'anywhere', `${label}: H1 overflow-wrap ${t.ow}`);
  assert.equal(t.clamp, 'none', `${label}: H1 is not line-clamped`);
  assert.ok(t.ox <= 1 && t.oy <= 1, `${label}: H1 is cut off (${t.ox}px wide, ${t.oy}px tall hidden)`);
  return t;
}
test('review header at 1440: the long title wraps in full (no ellipsis, no clamp); Export menu; Delete in a separate More menu', async (page) => {
  const rv = await reviewWithTitle(page, LONG_TITLE);
  await go(page, `/reviews/${rv.id}`);
  const title = h1(page);
  assert.equal((await title.innerText()).trim(), LONG_TITLE);
  const t = await assertH1Full(page, '1440');
  assert.ok(t.h > t.lh * 1.5, `the long title wraps onto a second line at 1440 (${t.h}px for line-height ${t.lh})`);
  const actions = page.locator('.page-actions');
  assert.equal(await actions.getByRole('link', { name: 'Export JSON' }).count(), 0, 'Export JSON is inside the Export menu');
  const exp = actions.getByRole('button', { name: 'Export' });
  await exp.click();
  const menu = page.getByRole('menu', { name: 'Export' });
  await menu.getByRole('menuitem', { name: 'Export text report' }).waitFor();
  assert.equal(await menu.getByRole('menuitem', { name: 'Delete this review' }).count(), 0, 'delete not next to Export');
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), 'Export JSON', 'arrow keys move through the menu');
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'hidden' });
  await shot(page, 'review-header');
});

test('390px: request with a superseded head: card actions wrap inside the card; toasts sit at the bottom clear of the action row and auto-dismiss', async (page) => {
  await seed(page);
  const reqId = (await apiJson(page, 'GET', '/api/requests')).requests[0].id;
  const r = (await apiJson(page, 'GET', `/api/requests/${reqId}`)).request;
  await apiJson(page, 'POST', '/api/fixtures/push', { pr_url: 'fixture:invoice-js#1' });
  await apiJson(page, 'POST', `/api/requests/${reqId}/links/${r.links[0].id}/rereview`);
  await go(page, `/requests/${reqId}`);
  const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  assert.ok(sw <= cw, `request overflows: ${sw} > ${cw}`);
  const card = page.getByTestId('linked-pr').first();
  const cb = await card.boundingBox();
  for (const b of await card.locator('.pr-actions > *').all()) {
    const bb = await b.boundingBox();
    assert.ok(bb.x >= cb.x - 1 && bb.x + bb.width <= cb.x + cb.width + 1, `action clipped: ${await b.innerText()} (${bb.x}+${bb.width} vs card ${cb.x}+${cb.width})`);
  }
  assert.equal(await page.getByTestId('linked-pr').count(), 1);
  await page.getByTestId('earlier-heads').waitFor();
  await shot(page, 'request-superseded');
  // Toast: unchanged head → info toast; the action row is scrolled to the bottom edge first.
  const rowSel = '[data-testid="linked-pr"] .pr-actions';
  await page.evaluate((sel) => document.querySelector(sel).scrollIntoView({ block: 'end' }), rowSel);
  await card.getByRole('button', { name: 'Re-review', exact: true }).click();
  const t = page.locator('.toast').filter({ hasText: 'PR head unchanged' });
  await t.waitFor();
  await page.waitForTimeout(300);
  const tb = await t.boundingBox();
  const vp = page.viewportSize();
  assert.ok(tb.y + tb.height <= vp.height - 8 && tb.x >= 8 && tb.x + tb.width <= vp.width - 8, 'toast inside safe margins');
  const ab = await page.locator(rowSel).boundingBox();
  const overlap = !(tb.y + tb.height <= ab.y || ab.y + ab.height <= tb.y);
  assert.equal(overlap, false, `toast (${tb.y}-${tb.y + tb.height}) covers the action row (${ab.y}-${ab.y + ab.height})`);
  await t.waitFor({ state: 'detached', timeout: 6000 });
  await shot(page, 'request-superseded-after-toast');
});

test('toast on a plain page sits at the bottom at 390', async (page) => {
  await seed(page);
  await go(page, '/inbox');
  await page.getByRole('button', { name: 'Refresh' }).click();
  const t = page.locator('.toast').first();
  await t.waitFor();
  await page.waitForTimeout(300);
  const tb = await t.boundingBox();
  const vp = page.viewportSize();
  assert.ok(tb.y > vp.height / 2, 'toast at the bottom');
  assert.ok(tb.y + tb.height <= vp.height - 8, 'bottom safe margin');
}, { width: 390, height: 844 });

// ---------------------------------------------------------------- senior ruling 11175 (KAN-131/134)
async function seededReviewParts(page) {
  await openSeededReview(page);
  const id = page.url().split('/').pop();
  return { id, ...(await apiJson(page, 'GET', `/api/reviews/${id}`)) };
}
test('11175 A: uploaded QB evidence is "Imported — unverified"; status stays Unknown; the file result is shown as reported by the file; rejected mapping explained', async (page) => {
  const { id, review, link } = await seededReviewParts(page);
  const crit = review.items.map((i) => i.text);
  await apiJson(page, 'POST', `/api/reviews/${id}/evidence`, {
    schema: 'qb-review-evidence/1', outcome: 'VERIFIED',
    binding: { status: 'bound', base_sha: link.pr.base_sha, head_sha: review.head_sha, run_id: 'run-11175', problems: [] },
    criteria: [
      { id: 'C1', title: crit[0], automated: { status: 'passed', source: 'executed-check', evidence: 'CHK-1 passed' } },
      { id: 'C2', title: 'The logo is blue.', automated: { status: 'passed', source: 'executed-check', evidence: 'CHK-2 passed' } },
    ],
  });
  await page.reload(); await page.waitForSelector('[data-ready="true"]');
  const qb = page.getByTestId('qb-summary');
  await qb.getByText('Imported — unverified', { exact: true }).waitFor();
  await qb.getByText(/Identifiers match this PR head/).waitFor();
  assert.equal(await qb.getByText('Bound', { exact: true }).count(), 0, 'never a plain "Bound" badge');
  const c1 = page.getByTestId('criterion-card').nth(0).locator('[data-evidence="automated"]');
  await c1.getByText('Unknown', { exact: true }).waitFor();
  await c1.getByText('Imported — unverified', { exact: true }).waitFor();
  await c1.getByTestId('reported-by-file').getByText(/Reported by the file: Passed \(executed-check\)/).waitFor();
  assert.equal(await c1.getByText('Passed', { exact: true }).count(), 0, 'no Passed status pill');
  const c2 = page.getByTestId('criterion-card').nth(1).locator('[data-evidence="automated"]');
  await c2.getByText('Unknown', { exact: true }).waitFor();
  await c2.getByText(/Rejected: C2 in the file says "The logo is blue\."/).waitFor();
  await qb.getByTestId('qb-mapping').getByText(/C2 .*rejected/i).waitFor();
});

test('11175 A: a matching head with a conflicting patch digest is shown as not matching', async (page) => {
  const { id, review, link } = await seededReviewParts(page);
  await apiJson(page, 'POST', `/api/reviews/${id}/evidence`, {
    schema: 'qb-review-evidence/1', binding: { status: 'bound', base_sha: link.pr.base_sha, head_sha: review.head_sha, patch_sha256: 'e'.repeat(64), run_id: 'r', problems: [] },
    criteria: [{ id: 'C1', title: review.items[0].text, automated: { status: 'passed', source: 'executed-check', evidence: 'ok' } }],
  });
  await page.reload(); await page.waitForSelector('[data-ready="true"]');
  const qb = page.getByTestId('qb-summary');
  await qb.getByText(/^Not bound:/).waitFor();
  await qb.getByText("The patch QB tested is not byte-for-byte this PR's diff.").waitFor();
  await qb.getByText('Imported — unverified', { exact: true }).waitFor();
});

test('11175 allowed paths: editor field, per-file scope on the review (in/out of scope), and "Scope not declared — unknown" without it', async (page) => {
  await go(page, '/requests/new');
  await page.getByLabel('Title').fill('Shipping only in src');
  await page.getByLabel('Criterion C1', { exact: true }).fill('Orders over $50 ship free.');
  await page.getByLabel('Files this change may touch (optional)').fill('src/**\n');
  await page.getByRole('button', { name: 'Save version 1' }).click();
  await page.waitForURL(/\/requests\/req_[a-z2-7]{12}$/);
  await page.waitForSelector('[data-ready="true"]');
  await page.getByTestId('allowed-paths').getByText('src/**').waitFor();
  const id = page.url().split('/').pop();
  await apiJson(page, 'POST', `/api/requests/${id}/approve`, { version: 1 });
  const link = (await apiJson(page, 'POST', `/api/requests/${id}/links`, { pr_url: 'fixture:invoice-js#1' })).link;
  const rv = (await apiJson(page, 'POST', '/api/reviews', { request_id: id, link_id: link.id })).review;
  await go(page, `/reviews/${rv.id}`);
  const sc = page.getByTestId('scope-summary');
  await sc.getByText('1 in scope · 1 out of scope').waitFor();
  await sc.getByTestId('scope-file').filter({ hasText: 'src/invoice.js' }).getByText('In scope', { exact: true }).waitFor();
  await sc.getByTestId('scope-file').filter({ hasText: 'test/invoice.test.js' }).getByText('Out of scope', { exact: true }).waitFor();
  await shot(page, 'review-scope');
  await openSeededReview(page);
  const sc2 = page.getByTestId('scope-summary');
  await sc2.getByText('Scope not declared — unknown').waitFor();
  assert.equal(await sc2.getByTestId('scope-file').getByText('Unknown', { exact: true }).count(), 2);
});

test('11175 C: keyword rule links are labelled advisory hints; the diff-wide flag stays visible; coverage unchanged', async (page) => {
  await openSeededReview(page);
  const c3 = page.getByTestId('criterion-card').nth(2).locator('[data-evidence="rule"]');
  await c3.getByText('Advisory hint — no credit, coverage or verdict change.').waitFor();
  await page.locator('.flags').getByText('disabled-test', { exact: true }).waitFor();
  await page.locator('.flags').getByText(/→ C3 \(hint\)/).waitFor();
  await page.locator('.review-meta').getByText('0 supported · 0 gap · 3 open').waitFor();
});

// KAN-152 automatic re-review (mock mirrors the Worker: a webhook push queues a job, the DO alarm runs rereview()).
test('KAN-152 auto re-review (mock): the PR card says "Re-reviewed automatically on <head>" with a time; the new review is open', async (page) => {
  if (REAL) return;
  await seed(page);
  const reqId = (await apiJson(page, 'GET', '/api/requests')).requests[0].id;
  const r = (await apiJson(page, 'GET', `/api/requests/${reqId}`)).request;
  const ok = await apiJson(page, 'POST', '/api/__mock/auto-rereview', { request_id: reqId, link_id: r.links[0].id, outcome: 'ok' });
  await go(page, `/requests/${reqId}`);
  const card = page.getByTestId('linked-pr').first();
  const note = card.getByTestId('auto-rereview');
  await note.getByText(`Re-reviewed automatically on ${ok.head_sha.slice(0, 7)}`).waitFor();
  assert.ok(await note.locator('time').count() >= 1, 'shows when it ran');
  assert.equal(await card.getAttribute('data-state'), 'current', 'the automatic review is the current one');
  await card.getByRole('link', { name: 'Open review' }).click();
  await page.waitForURL(new RegExp(`/reviews/${ok.review_id}$`));
  await shot(page, 'auto-rereview-review');
});

test('KAN-152 auto re-review (mock): a failed automatic re-review shows the plain reason and the manual Re-review still works', async (page) => {
  if (REAL) return;
  await seed(page);
  const reqId = (await apiJson(page, 'GET', '/api/requests')).requests[0].id;
  const r = (await apiJson(page, 'GET', `/api/requests/${reqId}`)).request;
  await apiJson(page, 'POST', '/api/__mock/auto-rereview', { request_id: reqId, link_id: r.links[0].id, outcome: 'fail' });
  await go(page, `/requests/${reqId}`);
  const card = page.getByTestId('linked-pr').first();
  await card.getByTestId('auto-rereview').getByText('Automatic re-review failed: GitHub returned 502 for the pull request. Press Re-review to try again.').waitFor();
  assert.equal(await card.getAttribute('data-state'), 'changed');
  await shot(page, 'auto-rereview-failed');
  await card.getByRole('button', { name: 'Re-review', exact: true }).click();
  await page.waitForURL(/\/reviews\/rev_/);
});

test('11175 B: a retrospective import whose PR moved shows the new revision on approval and links it only after "Link new head"', async (page) => {
  await importSample(page);
  const id = page.url().split('/').pop();
  await apiJson(page, 'POST', `/api/requests/${id}/versions`, { description: '', criteria: ['Shipping is added after tax.'], exclusions: [] });
  const push = await apiJson(page, 'POST', '/api/fixtures/push', { pr_url: 'fixture:invoice-js#1' });
  await page.reload(); await page.waitForSelector('[data-ready="true"]');
  await page.getByRole('button', { name: 'Approve v2' }).click();
  const card = page.getByTestId('retro-relink');
  await card.getByText('The imported PR has a new revision').waitFor();
  await card.getByText(push.head_sha.slice(0, 7)).first().waitFor();
  await card.getByText(push.previous_head_sha.slice(0, 7)).first().waitFor();
  assert.equal(await page.getByTestId('linked-pr').filter({ hasText: 'Bound to v2' }).count(), 0, 'not linked before confirmation');
  await shot(page, 'retro-relink');
  await card.getByRole('button', { name: 'Link new head' }).click();
  await page.getByTestId('linked-pr').filter({ hasText: 'Bound to v2' }).waitFor();
  await page.getByTestId('retro-relink').waitFor({ state: 'detached' });
  await page.getByTestId('request-origin').getByText(RETRO).waitFor();
});

// ---------------------------------------------------------------- KAN-134 brand + UX (KAN-131 brand, KAN-135 sign-in)
const AVATAR_HOST = 'https://avatars.githubusercontent.com';
// Mock-only switch (see mock-server.cjs): "on" = sign-in available (guest), "signed_in" = a signed-in GitHub session.
async function mockAuth(page, mode) {
  await page.context().addCookies([{ name: 'mock_auth', value: mode, url: BASE }]);
  // Avatars come from GitHub's image host; serve a local PNG so tests never touch the network.
  await page.route(`${AVATAR_HOST}/**`, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: fs.readFileSync(path.join(__dirname, '..', 'public', 'assets', 'brand', 'cadence-favicon-32.png')) }));
}
const secs = (v) => Math.max(...String(v).split(',').map((x) => (x.trim().endsWith('ms') ? parseFloat(x) / 1000 : parseFloat(x))));

test('brand: Crescendo C mark in the wordmark, SVG + 32px PNG favicons, apple-touch icon; the mark never animates', async (page) => {
  await go(page, '/');
  const icons = await page.evaluate(() => [...document.querySelectorAll('link[rel~="icon"], link[rel="apple-touch-icon"]')].map((l) => ({ rel: l.rel, type: l.type, sizes: l.getAttribute('sizes'), href: l.getAttribute('href') })));
  const svg = icons.find((i) => i.type === 'image/svg+xml');
  const png32 = icons.find((i) => i.rel === 'icon' && i.sizes === '32x32');
  const touch = icons.find((i) => i.rel === 'apple-touch-icon' && i.sizes === '180x180');
  assert.ok(svg && /^\/assets\/brand\/.+\.svg$/.test(svg.href), 'SVG favicon under /assets/brand/: ' + JSON.stringify(icons));
  assert.ok(png32 && /^\/assets\/brand\/.+32\.png$/.test(png32.href), '32px PNG favicon');
  assert.ok(touch && /^\/assets\/brand\/.+180\.png$/.test(touch.href), 'apple-touch-icon 180');
  for (const [href, type] of [[svg.href, 'image/svg+xml'], [png32.href, 'image/png'], [touch.href, 'image/png']]) {
    const res = await page.request.get(BASE + href);
    assert.equal(res.status(), 200, href);
    assert.ok((res.headers()['content-type'] || '').startsWith(type), `${href} served as ${res.headers()['content-type']}`);
  }
  const mark = page.getByTestId('wordmark').locator('img.brand-mark');
  assert.match(await mark.getAttribute('src'), /^\/assets\/brand\/cadence-mark\.svg$/);
  assert.ok(await mark.evaluate((i) => i.complete && i.naturalWidth > 0), 'mark image loads');
  assert.equal(await mark.evaluate((i) => getComputedStyle(i).animationName), 'none', 'the mark never spins');
  // KAN-153 11204: the compact rail draws the mark + "Cadence"; the full name stays in the text and accessible name.
  assert.equal((await page.getByTestId('wordmark').textContent()).replace(/\s+/g, ' ').trim(), 'Quarterback Cadence');
  assert.equal(await page.getByTestId('wordmark').getAttribute('aria-label'), 'Quarterback Cadence home');
  // KAN-153: the authenticated app has no cartoons or decorative art; empty states are plain text.
  for (const p of ['/reviews', '/requests', '/no/such/page', '/inbox', '/repositories']) {
    await go(page, p);
    await page.locator('main .empty').first().waitFor();
    assert.equal(await page.locator('main img').count(), 0, `${p}: no images in the page body`);
  }
  await shot(page, 'not-found');
  // Legal pages share the brand.
  const legal = await (await page.request.get(BASE + '/legal/privacy.html')).text();
  assert.ok(legal.includes('/assets/brand/cadence-mark.svg'), 'legal pages use the brand mark');
  assert.ok(!legal.includes('logo-mark.svg'), 'old mark gone from legal pages');
});

test('guest Overview (KAN-153): no hero; one compact "Load sample demo" row in demo workspaces; it goes once sample data exists', async (page) => {
  await go(page, '/');
  assert.equal(await page.getByTestId('hero').count(), 0, 'no welcome hero');
  assert.equal(await page.locator('main img').count(), 0, 'no illustrations in the app');
  if (SIGNED_IN) { // signed-in pair: no demo row; connecting a repository leads
    assert.equal(await page.getByTestId('demo-row').count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Load sample demo' }).count(), 0);
    await page.getByTestId('connect-repo').waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await go(page, '/');
    const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    assert.ok(sw <= cw, `overview overflows at 390: ${sw} > ${cw}`);
    return;
  }
  const row = page.getByTestId('demo-row');
  await row.getByText(/No repository is contacted and no model is called/).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Load sample demo' }).count(), 1, 'one Load sample demo button');
  if (!AUTH_ON) assert.equal(await page.getByTestId('topbar-signin').count(), 0, 'no top-bar sign-in while off');
  await shot(page, 'overview-guest');
  await page.setViewportSize({ width: 390, height: 844 });
  await go(page, '/');
  const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  assert.ok(sw <= cw, `overview overflows at 390: ${sw} > ${cw}`);
  await shot(page, 'overview-guest');
  await page.setViewportSize({ width: 1440, height: 900 });
  await row.getByRole('button', { name: 'Load sample demo' }).click();
  await page.getByText('Add shipping without changing tax rounding').first().waitFor();
  assert.equal(await page.getByTestId('demo-row').count(), 0, 'the demo row goes once the sample is loaded');
});

test('sign-in (auth on, guest): a primary "Sign in with GitHub" in the sidebar and top bar; no coming-soon text', async (page) => {
  if (REAL) return; // wrangler dev has no GitHub secrets: auth stays off there
  await mockAuth(page, 'on');
  await go(page, '/');
  const side = page.locator('.sidebar').getByTestId('signin');
  assert.equal(await side.evaluate((e) => e.tagName), 'A');
  assert.equal(await side.getAttribute('href'), '/auth/github/login');
  assert.match(await side.getAttribute('class'), /btn-primary/);
  const top = page.getByTestId('topbar-signin');
  assert.equal(await top.getAttribute('href'), '/auth/github/login');
  assert.equal(await page.getByText(/coming soon/i).count(), 0, 'no "coming soon" while sign-in is on');
  await shot(page, 'overview-auth-on');
  await page.setViewportSize({ width: 390, height: 844 });
  await go(page, '/');
  await page.getByTestId('topbar-signin').waitFor();
  const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  assert.ok(sw <= cw, `overflow at 390 with sign-in: ${sw} > ${cw}`);
  await shot(page, 'overview-auth-on');
  await page.setViewportSize({ width: 1440, height: 900 });
  // The mock's /auth/github/login "signs in" without GitHub and redirects back.
  await page.locator('.sidebar').getByTestId('signin').click();
  await page.waitForURL(BASE + '/');
  await page.waitForSelector('[data-ready="true"]');
  await page.getByRole('button', { name: /Account menu/ }).waitFor();
});

test('signed in: avatar menu (login, Install on repositories, Sign out via POST /auth/logout) and the "Connect a repository" first run', async (page) => {
  if (REAL) return;
  await mockAuth(page, 'signed_in');
  await go(page, '/');
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  assert.ok(/img-src 'self' data: https:\/\/avatars\.githubusercontent\.com/.test(csp), 'meta CSP allows GitHub avatars: ' + csp);
  const hdr = (await page.request.get(BASE + '/')).headers()['content-security-policy'];
  assert.ok(hdr.includes(`img-src 'self' data: ${AVATAR_HOST}`), '_headers CSP allows GitHub avatars: ' + hdr);
  assert.equal(await page.getByTestId('hero').count(), 0, 'no guest hero when signed in');
  assert.equal(await page.getByTestId('signin').count(), 0, 'no sign-in control when signed in');
  const trigger = page.getByRole('button', { name: /Account menu/ });
  assert.equal(await trigger.getAttribute('aria-haspopup'), 'menu');
  const avatar = trigger.locator('img.avatar-img');
  assert.match(await avatar.getAttribute('src'), /^https:\/\/avatars\.githubusercontent\.com\/u\/583231\b/);
  await trigger.click();
  const menu = page.getByRole('menu');
  await menu.getByText('octocat').first().waitFor();
  assert.equal(await menu.getByRole('menuitem', { name: 'Install on repositories' }).getAttribute('href'), '/auth/github/install');
  await menu.getByRole('menuitem', { name: 'Sign out' }).waitFor();
  await shot(page, 'account-menu');
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'hidden' });
  // First run: signed in, zero repositories.
  const onb = page.getByTestId('connect-repo');
  await onb.getByText('Connect a repository').first().waitFor();
  assert.equal(await onb.getByRole('link', { name: /Install the GitHub App/ }).getAttribute('href'), '/auth/github/install');
  await onb.getByRole('link', { name: /Repositories/ }).waitFor();
  await shot(page, 'overview-signed-in');
  await page.setViewportSize({ width: 390, height: 844 });
  await go(page, '/');
  const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  assert.ok(sw <= cw, `overflow at 390 signed in: ${sw} > ${cw}`);
  await shot(page, 'overview-signed-in');
  await page.setViewportSize({ width: 1440, height: 900 });
  await go(page, '/');
  // Sign out posts to /auth/logout and comes back as a guest.
  await page.getByRole('button', { name: /Account menu/ }).click();
  const [req] = await Promise.all([
    page.waitForRequest((r) => r.url() === BASE + '/auth/logout'),
    page.getByRole('menu').getByRole('menuitem', { name: 'Sign out' }).click(),
  ]);
  assert.equal(req.method(), 'POST');
  await page.locator('.sidebar').getByTestId('signin').waitFor();
});

// KAN-146 D6: the install link comes only from this environment's GITHUB_APP_SLUG (auth.install_url). Without it there
// is no install link at all: never a hardcoded App page (that was the staging App and would mislead production users).
test('signed in without an install link (KAN-146 D6): no "Install on repositories" item and no install link to any GitHub App page', async (page) => {
  if (REAL) return;
  await mockAuth(page, 'signed_in');
  await page.route(BASE + '/api/session', async (r) => {
    const res = await r.fetch();
    const j = await res.json();
    j.auth.install_url = null;
    await r.fulfill({ response: res, body: JSON.stringify(j) });
  });
  await go(page, '/');
  await page.getByRole('button', { name: /Account menu/ }).click();
  await page.getByRole('menuitem', { name: 'Settings' }).waitFor();
  assert.equal(await page.getByRole('menuitem', { name: 'Install on repositories' }).count(), 0);
  const connect = page.getByTestId('connect-repo');
  await connect.waitFor();
  assert.equal(await connect.getByRole('link', { name: /Install the GitHub App/ }).count(), 0);
  await connect.getByTestId('install-unavailable').filter({ hasText: 'The GitHub App install link is not configured for this environment.' }).waitFor();
  assert.equal(await page.locator('a[href*="github.com/apps/"]').count(), 0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+k');
  const dlg = page.getByRole('dialog', { name: 'Command palette' });
  await dlg.waitFor();
  await dlg.getByRole('combobox').fill('install');
  assert.equal(await dlg.getByRole('option', { name: /Install on repositories/ }).count(), 0);
});

test('repositories (signed in, KAN-146 D6): an install hint without install_url shows the message and no link', async (page) => {
  if (REAL) return;
  await mockAuth(page, 'signed_in');
  await page.route(BASE + '/api/repos', async (r) => {
    if (r.request().method() !== 'POST') return r.continue();
    const res = await r.fetch();
    const j = await res.json();
    j.install_hint = { message: 'Install Quarterback Cadence on this repository to connect it', install_url: null, code: 'install_unavailable' };
    await r.fulfill({ response: res, body: JSON.stringify(j) });
  });
  await go(page, '/repositories');
  await page.getByLabel('Repository', { exact: true }).fill('arshad8049/cadence-demo-stock');
  await page.getByRole('button', { name: 'Add repository' }).click();
  const hint = page.getByTestId('install-hint');
  await hint.waitFor();
  assert.match(await hint.textContent(), /Install Quarterback Cadence on this repository to connect it\. The GitHub App install link is not configured for this environment\./);
  assert.equal(await hint.getByRole('link').count(), 0);
  assert.equal(await page.locator('a[href*="github.com/apps/"]').count(), 0);
});

// KAN-146 D15: the environment badge follows /api/health only. "Staging" only when health says staging; a failed
// health call shows no badge (it must not claim an environment it does not know).
test('env badge (KAN-146 D15): a failed health call shows no environment badge', async (page) => {
  await page.route(BASE + '/api/health', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":{"code":"unavailable","message":"down"}}' }));
  await go(page, '/');
  await page.waitForTimeout(300);
  assert.equal(await page.getByTestId('env-badge').isVisible(), false);
  assert.equal(await page.locator('.topbar').getByText('Staging', { exact: true }).count(), 0);
  // The only console error is the browser's own report of the forced 503.
  const rest = page.problems.filter((x) => !/status of 503/.test(x));
  assert.deepEqual(rest, []);
  page.problems.length = 0;
});

test('env badge (KAN-146 D15): health env production shows no badge; dev shows "Dev", never "Staging"', async (page) => {
  let env = 'production';
  await page.route(BASE + '/api/health', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, service: 'quarterback-cadence', env, revision: 'mock', schema_version: 1, storage_schema_version: 2 }) }));
  await go(page, '/');
  await page.waitForTimeout(300);
  assert.equal(await page.getByTestId('env-badge').isVisible(), false);
  env = 'dev';
  await go(page, '/');
  await page.getByTestId('env-badge').filter({ hasText: 'Dev' }).waitFor();
  assert.equal(await page.getByTestId('env-badge').textContent(), 'Dev');
});

test('command palette: Ctrl+K / Cmd+K opens an in-page dialog; searches requests and reviews; runs actions', async (page) => {
  await seed(page);
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  await page.keyboard.press('Control+k');
  const dlg = page.getByRole('dialog', { name: 'Command palette' });
  await dlg.waitFor();
  const input = dlg.getByRole('combobox');
  assert.equal(await input.evaluate((e) => e === document.activeElement), true, 'input focused');
  await shot(page, 'palette');
  await input.fill('shipping');
  const opts = dlg.getByRole('option');
  await opts.filter({ hasText: 'Request' }).filter({ hasText: 'Add shipping without changing tax rounding' }).first().waitFor();
  await opts.filter({ hasText: 'Review' }).first().waitFor();
  await shot(page, 'palette-search');
  await page.keyboard.press('Enter');
  await page.waitForURL(/\/requests\/req_/);
  await dlg.waitFor({ state: 'detached' });
  for (const [combo, q, url] of [['Meta+k', 'settings', '/settings'], ['Control+k', 'new request', '/requests/new'], ['Control+k', 'import', '/import'], ['Control+k', 'inbox', '/inbox']]) {
    await page.keyboard.press(combo);
    await dlg.waitFor();
    await dlg.getByRole('combobox').fill(q);
    await page.keyboard.press('Enter');
    await page.waitForURL(BASE + url);
    await dlg.waitFor({ state: 'detached' });
  }
  // Escape closes and returns focus; clicking an option runs it; no native dialogs (checked by assertClean).
  await page.keyboard.press('Control+k');
  await dlg.waitFor();
  await page.keyboard.press('ArrowDown');
  assert.ok(await dlg.getByRole('combobox').getAttribute('aria-activedescendant'), 'active option announced');
  await page.keyboard.press('Escape');
  await dlg.waitFor({ state: 'detached' });
  await page.keyboard.press('Control+k');
  await dlg.getByRole('combobox').fill('reviews');
  await dlg.getByRole('option', { name: /Go to Reviews/ }).click();
  await page.waitForURL(BASE + '/reviews');
  // Sign in is listed; while sign-in is off it is shown as coming soon and does nothing.
  await page.keyboard.press('Control+k');
  if (SIGNED_IN) { // signed-in pair: Sign out is offered, never Sign in
    await dlg.getByRole('combobox').fill('sign');
    await dlg.getByRole('option', { name: /Sign out/ }).waitFor();
    assert.equal(await dlg.getByRole('option', { name: /Sign in with GitHub/ }).count(), 0);
  } else {
    await dlg.getByRole('combobox').fill('sign in');
    const signIn = dlg.getByRole('option', { name: /Sign in with GitHub/ });
    assert.equal(await signIn.getAttribute('aria-disabled'), AUTH_ON ? null : 'true');
  }
  await page.keyboard.press('Escape');
  // A visible trigger opens it too (top bar at 390, where the search box is hidden).
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Open command palette' }).click();
  await dlg.waitFor();
  await shot(page, 'palette');
  await page.keyboard.press('Escape');
});

test('command palette (auth on): "Sign in with GitHub" runs the sign-in', async (page) => {
  if (REAL) return;
  await mockAuth(page, 'on');
  await go(page, '/');
  await page.keyboard.press('Control+k');
  const dlg = page.getByRole('dialog', { name: 'Command palette' });
  await dlg.getByRole('combobox').fill('sign in');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: /Account menu/ }).waitFor();
});

test('reduced motion: animations and transitions are effectively off; normal motion is restrained', async (page) => {
  await go(page, '/');
  await page.keyboard.press('Control+k');
  const panel = page.locator('.palette');
  await panel.waitFor();
  const normal = await panel.evaluate((e) => getComputedStyle(e).animationDuration);
  assert.ok(secs(normal) > 0 && secs(normal) <= 0.3, `palette motion is short but present: ${normal}`);
  await page.keyboard.press('Escape');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await go(page, '/');
  await page.keyboard.press('Control+k');
  await panel.waitFor();
  assert.ok(secs(await panel.evaluate((e) => getComputedStyle(e).animationDuration)) < 0.001, 'palette animation off');
  await page.keyboard.press('Escape');
  const btn = page.locator('.btn').first();
  assert.ok(secs(await btn.evaluate((e) => getComputedStyle(e).transitionDuration)) < 0.001, 'button transitions off');
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior), 'auto');
  assert.equal(await page.locator('img.brand-mark').first().evaluate((e) => getComputedStyle(e).animationName), 'none');
});

// ---------------------------------------------------------------- QA round 4 (KAN-134)
test('QA4 AI copy: guests see the sign-in notice; signed-in users with AI enabled get "Run AI review" and a caps summary', async (page) => {
  if (REAL) return;
  await mockAuth(page, 'signed_in');
  await openSeededReview(page);
  await mockAi(page, { enabled: true });
  await page.reload(); await page.waitForSelector('[data-ready="true"]');
  assert.equal(await page.getByTestId('ai-notice').count(), 0, 'no "sign in" notice for a signed-in user with AI on');
  await page.getByRole('button', { name: 'Run AI review' }).waitFor();
  const caps = page.getByTestId('ai-caps');
  assert.match(await caps.innerText(), /\$\d+\.\d{2} \/ day/);
  assert.match(await caps.innerText(), /reviews \/ day/);
  assert.match(await caps.innerText(), /used today/i);
  await shot(page, 'review-ai-signed-in');
  await mockAi(page, { enabled: false });
});

test('QA4 QB evidence card: the file outcome is not a bold lead; "Reported by the file: verified" sits muted under the badge', async (page) => {
  const { id, review, link } = await seededReviewParts(page);
  await apiJson(page, 'POST', `/api/reviews/${id}/evidence`, {
    schema: 'qb-review-evidence/1', outcome: 'VERIFIED',
    binding: { status: 'bound', base_sha: link.pr.base_sha, head_sha: review.head_sha, run_id: 'run-qa4', problems: [] },
    criteria: [{ id: 'C1', title: review.items[0].text, automated: { status: 'passed', source: 'executed-check', evidence: 'CHK-1 passed' } }],
  });
  await page.reload(); await page.waitForSelector('[data-ready="true"]');
  const qb = page.getByTestId('qb-summary');
  assert.equal(await qb.locator('.ev-line').getByText('VERIFIED', { exact: true }).count(), 0, 'outcome not in the badge row');
  const rep = qb.getByTestId('qb-outcome');
  assert.equal((await rep.innerText()).trim(), 'Reported by the file: verified');
  assert.match(await rep.getAttribute('class'), /muted/);
  const order = await qb.evaluate((el) => {
    const badge = [...el.querySelectorAll('.pill')].find((p) => p.textContent.trim() === 'Imported — unverified');
    const out = el.querySelector('[data-testid="qb-outcome"]');
    return !!(badge.compareDocumentPosition(out) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  assert.ok(order, 'outcome comes after the Imported — unverified badge');
  assert.ok(Number(await rep.evaluate((e) => getComputedStyle(e).fontWeight)) < 600, 'not bold');
});

test('QA4 review header at 1440: a typical title fits on one line; Attach QB evidence lives in More', async (page) => {
  await openSeededReview(page);
  const title = h1(page);
  assert.ok(await title.evaluate((e) => e.scrollWidth <= e.clientWidth), 'typical title is not truncated at 1440');
  const actions = page.locator('.page-actions');
  await actions.getByRole('button', { name: 'Export' }).waitFor();
  // KAN-153 follow-up 6: the head is current, so Re-review is not a header button; it is a secondary item in More.
  assert.equal(await actions.getByRole('button', { name: 'Re-review' }).count(), 0, 'no Re-review header button on a current head');
  assert.equal(await actions.getByRole('button', { name: 'Attach QB evidence' }).count(), 0, 'not a separate header button');
  await actions.getByRole('button', { name: 'More actions' }).click();
  const more = page.getByRole('menu', { name: 'More actions' });
  await more.getByRole('menuitem', { name: 'Check the PR for new commits' }).waitFor();
  await more.getByRole('menuitem', { name: /Attach QB evidence/ }).waitFor();
  await more.getByRole('menuitem', { name: 'Delete this review' }).waitFor();
  await page.keyboard.press('Escape');
  await shot(page, 'review-header-typical');
});

test('QA4 toasts on a wide review page stay clear of the criteria panel', async (page) => {
  const { id, review, link } = await seededReviewParts(page);
  await page.locator('#qb-evidence-file').setInputFiles({ name: 'e.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
    schema: 'qb-review-evidence/1', outcome: 'VERIFIED',
    binding: { status: 'bound', base_sha: link.pr.base_sha, head_sha: review.head_sha, run_id: 'run-t', problems: [] },
    criteria: [{ id: 'C1', title: review.items[0].text, automated: { status: 'passed', source: 'executed-check', evidence: 'ok' } }],
  })) });
  const t = page.locator('.toast').first();
  await t.waitFor();
  await page.waitForTimeout(400);
  const tb = await t.boundingBox();
  const pb = await page.locator('.review-criteria').boundingBox();
  assert.ok(tb.x + tb.width <= pb.x, `toast (${Math.round(tb.x)}..${Math.round(tb.x + tb.width)}) overlaps the criteria panel starting at ${Math.round(pb.x)}`);
  await shot(page, 'review-toast');
  void id;
});

test('QA4 versions: an older requirement version reads "Replaced by v2"; "Superseded" is kept for PR heads', async (page) => {
  await createRequest(page, 'Versioned request');
  const id = page.url().split('/').pop();
  const r = (await apiJson(page, 'GET', `/api/requests/${id}`)).request;
  const v1 = r.versions[0];
  await apiJson(page, 'POST', `/api/requests/${id}/versions`, { description: v1.description, criteria: v1.criteria.map((c) => c.text).concat('A third criterion.'), exclusions: v1.exclusions || [] });
  await go(page, `/requests/${id}`);
  const tl = page.getByTestId('version-timeline');
  await tl.locator('summary').filter({ hasText: 'Older versions (1)' }).click(); // KAN-153: current first, older collapsed
  await tl.getByText('Replaced by v2', { exact: true }).waitFor();
  assert.equal(await tl.getByText('Superseded', { exact: true }).count(), 0);
  await go(page, `/requests/${id}?v=1`);
  await page.locator('.version-card').getByText('Replaced by v2', { exact: true }).waitFor();
});

test('390px: the Demo workspace pill keeps a short "Demo" label', async (page) => {
  await go(page, '/');
  const demo = page.locator('.topbar').getByTestId('demo-pill');
  if (SIGNED_IN) { assert.equal(await demo.isVisible(), false, 'signed in: no demo marker'); await page.getByTestId('env-badge').filter({ hasText: 'Staging' }).waitFor(); return; } // signed-in pair
  await demo.waitFor();
  assert.equal((await demo.innerText()).trim(), 'Demo');
});

test('QA4 allowed paths use a neutral folder icon, not the red exclusion icon', async (page) => {
  await go(page, '/');
  const r = (await apiJson(page, 'POST', '/api/requests', { title: 'Scoped', description: 'd', criteria: ['One.'], exclusions: ['No PDFs.'], allowed_paths: ['src/**'] })).request;
  await go(page, `/requests/${r.id}`);
  const ic = page.getByTestId('allowed-paths').locator('svg.icon').first();
  assert.match(await ic.getAttribute('class'), /icon-folder/);
  const [pathColor, danger] = await page.evaluate(() => {
    const i = document.querySelector('[data-testid="allowed-paths"] svg.icon');
    const probe = document.createElement('span'); probe.style.color = 'var(--danger)'; document.body.append(probe);
    const d = getComputedStyle(probe).color; probe.remove();
    return [getComputedStyle(i).color, d];
  });
  assert.notEqual(pathColor, danger, 'allowed-path icon is not red');
});

// ---------------------------------------------------------------- KAN-137 ruling G: hand off to your agent
const HANDOFF = 'Hand off to your agent';
const HANDOFF_REMINDER = 'Pasting shares this text with the agent you choose; review it first.';
const HANDOFF_BLOCKED = 'Copy blocked by your browser — select the text above and copy manually (⌘C)';
const HANDOFF_AFTER = 'Copying does not resolve this finding. Push your fix, then Re-review to see it change.';
const HANDOFF_STALE = 'This review is out of date — Re-review first';
const HANDOFF_SUPERSEDED = 'This review is superseded — Open latest review';
const MISSING_CRIT = 'MISSING: this finding is not mapped to an approved criterion';
// Records every request the page makes (any URL, any method) from now on.
function requestSpy(page) {
  const seen = [];
  const on = (r) => seen.push(`${r.method()} ${r.url()}`);
  page.on('request', on);
  return { seen, stop: () => page.off('request', on) };
}
async function grantClipboard(page) {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
}
const c3Rule = (page) => page.getByTestId('criterion-card').nth(2).locator('[data-evidence="rule"] [data-testid="finding"]').first();

test('hand-off (G): a mapped rule finding opens an in-page advisory preview with head, version, criterion, location, cited line, exclusions and a regression test', async (page) => {
  await openSeededReview(page);
  const review = (await apiJson(page, 'GET', '/api/reviews')).reviews[0];
  const full = (await apiJson(page, 'GET', `/api/reviews/${review.id}`));
  const ver = full.request.versions.find((v) => v.n === full.review.version);
  const spy = requestSpy(page);
  await c3Rule(page).getByRole('button', { name: HANDOFF }).click();
  const dlg = page.getByRole('dialog', { name: HANDOFF });
  await dlg.waitFor();
  await dlg.getByTestId('handoff-advisory').filter({ hasText: /Advisory/ }).waitFor();
  await dlg.getByText(HANDOFF_REMINDER).waitFor();
  const ta = dlg.getByRole('textbox', { name: 'Hand-off text' });
  assert.equal(await ta.getAttribute('readonly'), '', 'preview is read-only');
  const text = await ta.inputValue();
  assert.ok(text.includes(full.review.head_sha), 'reviewed head');
  assert.ok(text.includes(`Approved version: v${ver.n}`) && text.includes(ver.digest), 'approved version + digest');
  assert.ok(text.includes('Criterion: C3') && text.includes('> Existing tests keep running; none are skipped.'), 'criterion text quoted');
  assert.ok(text.includes('> test/invoice.test.js:5'), 'location');
  assert.ok(text.includes("> test.skip('adds shipping after tax'"), 'only the cited line');
  assert.ok(!text.includes("test('sums items'"), 'no other diff lines');
  assert.ok(!text.includes('diff --git') && !text.includes('@@ '), 'no full diff');
  assert.ok(text.includes('EXCLUSIONS') && text.includes('> No change to currency formatting.'));
  assert.match(text, /focused regression test that fails before the fix and passes after/i);
  assert.match(text, /Verify the finding first/);
  assert.ok(text.includes('BEGIN QUOTED DATA') && text.includes('END QUOTED DATA'));
  assert.equal(await page.locator('.native-dialog, dialog[open]').count(), 0);
  await shot(page, 'handoff-modal');
  spy.stop();
  assert.deepEqual(spy.seen, [], 'opening the hand-off makes no request');
  await page.keyboard.press('Escape');
  await dlg.waitFor({ state: 'detached' });
});

test('hand-off (G): Copy writes exactly the preview to the clipboard, makes no request, and the finding stays unresolved', async (page) => {
  await grantClipboard(page);
  await openSeededReview(page);
  const review = (await apiJson(page, 'GET', '/api/reviews')).reviews[0];
  const before = (await apiJson(page, 'GET', `/api/reviews/${review.id}`)).review;
  const reqBefore = (await apiJson(page, 'GET', `/api/requests/${review.request_id}`)).unresolved;
  const spy = requestSpy(page);
  await c3Rule(page).getByRole('button', { name: HANDOFF }).click();
  const dlg = page.getByRole('dialog', { name: HANDOFF });
  const text = await dlg.getByRole('textbox', { name: 'Hand-off text' }).inputValue();
  await dlg.getByRole('button', { name: 'Copy', exact: true }).click();
  const status = dlg.getByTestId('handoff-status');
  await status.getByText(/Copied/).waitFor();
  await status.getByText(HANDOFF_AFTER).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), text, 'clipboard holds the preview text');
  await shot(page, 'handoff-copied');
  spy.stop();
  assert.deepEqual(spy.seen, [], 'opening and copying make no request (no network, no model call, no repo write)');
  await dlg.getByRole('button', { name: 'Close' }).first().click();
  await dlg.waitFor({ state: 'detached' });
  // Copying cannot resolve a finding: the same findings, the same unresolved list, still Open.
  const after = (await apiJson(page, 'GET', `/api/reviews/${review.id}`)).review;
  assert.deepEqual(after.findings.map((f) => f.id), before.findings.map((f) => f.id));
  assert.deepEqual(after.items.map((i) => i.human.state), before.items.map((i) => i.human.state));
  const reqAfter = (await apiJson(page, 'GET', `/api/requests/${review.request_id}`)).unresolved;
  assert.deepEqual(reqAfter.map((f) => f.id), reqBefore.map((f) => f.id));
  assert.ok(reqAfter.some((f) => f.criterion_id === 'C3' && f.kind === 'rule'), 'the C3 rule finding is still unresolved');
  await c3Rule(page).waitFor();
});

test('hand-off (G): clipboard denied (or unavailable) shows the manual-copy fallback and selects the preview', async (page) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new DOMException('Denied', 'NotAllowedError')) } });
  });
  await openSeededReview(page);
  const spy = requestSpy(page);
  await c3Rule(page).getByRole('button', { name: HANDOFF }).click();
  const dlg = page.getByRole('dialog', { name: HANDOFF });
  await dlg.getByRole('button', { name: 'Copy', exact: true }).click();
  await dlg.getByTestId('handoff-status').getByText(HANDOFF_BLOCKED).waitFor();
  const sel = await page.evaluate(() => { const t = document.querySelector('[data-testid="handoff-text"]'); return { active: document.activeElement === t, start: t.selectionStart, end: t.selectionEnd, len: t.value.length }; });
  assert.equal(sel.active, true, 'the preview has focus');
  assert.equal(sel.start, 0); assert.equal(sel.end, sel.len, 'all text selected for a manual copy');
  await dlg.getByTestId('handoff-status').getByText(HANDOFF_AFTER).waitFor();
  await shot(page, 'handoff-blocked');
  // No clipboard API at all: same fallback.
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined }));
  await page.evaluate(() => document.querySelector('[data-testid="handoff-text"]').setSelectionRange(0, 0));
  await dlg.getByRole('button', { name: 'Copy', exact: true }).click();
  await page.waitForFunction(() => { const t = document.querySelector('[data-testid="handoff-text"]'); return t.selectionEnd === t.value.length && document.activeElement === t; });
  await dlg.getByTestId('handoff-status').getByText(HANDOFF_BLOCKED).waitFor();
  spy.stop();
  assert.deepEqual(spy.seen, [], 'no request on a blocked copy either');
});

test('hand-off (G): the fixture AI-format finding carries C2; an AI unrequested change is marked MISSING (not mapped)', async (page) => {
  if (REAL) return;
  await mockAuth(page, 'signed_in'); // KAN-153 11212: AI runs only for signed-in users (the mock now matches the Worker)
  await openSeededReview(page);
  const c2 = page.getByTestId('criterion-card').nth(1).locator('[data-evidence="ai"]');
  await c2.locator('.finding-fixture').getByRole('button', { name: HANDOFF }).click();
  let dlg = page.getByRole('dialog', { name: HANDOFF });
  let text = await dlg.getByRole('textbox', { name: 'Hand-off text' }).inputValue();
  assert.ok(text.includes('Criterion: C2') && text.includes('Kind: Fixture example'));
  assert.ok(text.includes('> src/invoice.js:6') && text.includes('>   return Math.floor(discounted + discounted * taxPct / 100) + shippingCents;'));
  assert.ok(!text.includes('MISSING:'), 'nothing missing for a mapped finding with a diff line');
  await page.keyboard.press('Escape');
  await mockAi(page, { enabled: true });
  await page.reload(); await page.waitForSelector('[data-ready="true"]');
  await page.getByRole('button', { name: 'Run AI review' }).click();
  await c2.getByText('at-risk').first().waitFor();
  // The criterion AI row with a finding has its own hand-off.
  await c2.locator('.ai-result').getByRole('button', { name: HANDOFF }).click();
  dlg = page.getByRole('dialog', { name: HANDOFF });
  text = await dlg.getByRole('textbox', { name: 'Hand-off text' }).inputValue();
  assert.ok(text.includes('Kind: AI (advisory)') && text.includes('Criterion: C2'));
  await page.keyboard.press('Escape');
  const spy = requestSpy(page);
  await page.getByTestId('ai-unrequested').getByRole('button', { name: HANDOFF }).first().click();
  dlg = page.getByRole('dialog', { name: HANDOFF });
  text = await dlg.getByRole('textbox', { name: 'Hand-off text' }).inputValue();
  assert.ok(text.includes(MISSING_CRIT), 'unmapped finding is marked MISSING');
  assert.match(text, /EXPECTED BEHAVIOR\nMISSING:/);
  await dlg.getByTestId('handoff-missing').getByText(/not mapped to an approved criterion/).waitFor();
  spy.stop();
  assert.deepEqual(spy.seen, []);
  await shot(page, 'handoff-missing');
  await page.keyboard.press('Escape');
  await mockAi(page, { enabled: false });
});

test('hand-off (G): a superseded review (PR head moved, re-reviewed) disables every hand-off with the reason', async (page) => {
  await seed(page);
  const first = (await apiJson(page, 'GET', '/api/reviews')).reviews[0];
  const r = (await apiJson(page, 'GET', `/api/requests/${first.request_id}`)).request;
  await apiJson(page, 'POST', '/api/fixtures/push', { pr_url: 'fixture:invoice-js#1' });
  await apiJson(page, 'POST', `/api/requests/${r.id}/links/${r.links[0].id}/rereview`);
  await go(page, `/reviews/${first.id}`);
  await page.getByTestId('stale-banner').waitFor();
  const btns = page.getByRole('button', { name: HANDOFF });
  assert.ok(await btns.count() >= 2, 'the old findings still show a (disabled) hand-off');
  for (const b of await btns.all()) {
    assert.equal(await b.isDisabled(), true, 'disabled on a superseded review');
    assert.equal(await b.getAttribute('title'), HANDOFF_SUPERSEDED);
  }
  await c3Rule(page).getByText(HANDOFF_SUPERSEDED).waitFor();
  await c3Rule(page).getByRole('button', { name: HANDOFF }).click({ force: true });
  await page.waitForTimeout(150);
  assert.equal(await page.getByRole('dialog').count(), 0, 'no preview from a stale review');
  assert.equal(await page.getByText('Re-review first').count(), 0, 'no "Re-review first" where Re-review is not offered');
  await page.getByTestId('stale-banner').getByRole('link', { name: 'Open latest review' }).waitFor();
  await shot(page, 'handoff-stale');
});

test('hand-off (G): a review made stale by a new requirement version disables hand-off', async (page) => {
  await seed(page);
  const first = (await apiJson(page, 'GET', '/api/reviews')).reviews[0];
  const r = (await apiJson(page, 'GET', `/api/requests/${first.request_id}`)).request;
  const v1 = r.versions[0];
  await apiJson(page, 'POST', `/api/requests/${r.id}/versions`, { description: v1.description, criteria: [...v1.criteria.map((c) => c.text), 'A new criterion.'], exclusions: v1.exclusions });
  await go(page, `/reviews/${first.id}`);
  await page.getByTestId('stale-banner').waitFor();
  const b = c3Rule(page).getByRole('button', { name: HANDOFF });
  assert.equal(await b.isDisabled(), true);
  await c3Rule(page).getByText(HANDOFF_STALE).waitFor();
  // This view offers Re-review (the link is still on the approved version), so "Re-review first" is right here.
  await page.getByRole('button', { name: 'Re-review', exact: true }).waitFor();
});

test('hand-off (11192): the text Copy puts on the clipboard has no PEM body, API_KEY value or link; a benign control survives', async (page) => {
  await grantClipboard(page);
  await seed(page);
  const BODY = ['MIIEvQIBADANBgkqhkiG9w0BAQEFAASC', 'DEMOPEMBODYLINEONLY0000000000000'];
  const BENIGN = 'tax rounding uses Math.round; keyboard monkey';
  const crit = ['Existing tests keep running; none are skipped. API_KEY=DEMO_VALUE_ONLY and api_key: "DEMO_VALUE_ONLY"; docs https://example.invalid/demo',
    '-----BEGIN PRIVATE KEY-----', ...BODY, '-----END PRIVATE KEY-----', BENIGN].join('\n');
  const r = (await apiJson(page, 'POST', '/api/requests', { title: 'Redaction check', description: 'Synthetic sentinels only.', criteria: [crit], exclusions: ['export SECRET_TOKEN=DEMO_VALUE_ONLY'] })).request;
  await apiJson(page, 'POST', `/api/requests/${r.id}/approve`, { version: 1 });
  const link = (await apiJson(page, 'POST', `/api/requests/${r.id}/links`, { pr_url: 'fixture:invoice-js#1' })).link;
  const rv = (await apiJson(page, 'POST', '/api/reviews', { request_id: r.id, link_id: link.id })).review;
  await go(page, `/reviews/${rv.id}`);
  await page.getByTestId('criterion-card').first().locator('[data-evidence="rule"] [data-testid="finding"]').first().getByRole('button', { name: HANDOFF }).click();
  const dlg = page.getByRole('dialog', { name: HANDOFF });
  await dlg.getByRole('button', { name: 'Copy', exact: true }).click();
  await dlg.getByTestId('handoff-status').getByText(/Copied/).waitFor();
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  assert.ok(clip.length > 200, 'something was copied');
  for (const s of ['DEMO_VALUE_ONLY', ...BODY, 'PRIVATE KEY', 'example.invalid', 'https://']) assert.ok(!clip.includes(s), `copied text leaks ${s}`);
  assert.ok(clip.includes('[link removed]'));
  assert.ok(clip.includes('> ' + BENIGN), 'benign control survives unchanged');
});

test('390px hand-off (G): the preview modal fits the screen; Copy and Close stay reachable', async (page) => {
  await grantClipboard(page);
  await openSeededReview(page);
  await c3Rule(page).getByRole('button', { name: HANDOFF }).click();
  const dlg = page.getByRole('dialog', { name: HANDOFF });
  await dlg.waitFor();
  const box = await dlg.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 390, `modal fits horizontally: ${box.x}+${box.width}`);
  const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  assert.ok(sw <= cw, `no horizontal overflow: ${sw} > ${cw}`);
  const copy = dlg.getByRole('button', { name: 'Copy', exact: true });
  await copy.scrollIntoViewIfNeeded();
  const cb = await copy.boundingBox();
  assert.ok(cb.y + cb.height <= 844 && cb.x + cb.width <= 390, 'Copy is on screen');
  await shot(page, 'handoff-modal');
  await copy.click();
  await dlg.getByTestId('handoff-status').getByText(/Copied/).waitFor();
  await shot(page, 'handoff-copied');
});

// KAN-132 senior 11176: staging is restricted to invited testers (ALLOWED_GITHUB_LOGINS).
const RESTRICTED = 'Restricted staging — invited testers only';
const NOT_ALLOWED = 'This staging environment is restricted to invited testers.';
test('restricted staging (KAN-132): guests see the restricted notice in the top bar and on the sign-in tooltip; not_allowed bounce explains it', async (page) => {
  const s = await (await page.request.get(BASE + '/api/session')).json();
  if (s.access !== 'restricted') { // wrangler dev (CADENCE_ENV dev, no list) is open
    await go(page, '/');
    assert.equal(await page.locator('.topbar').getByTestId('access-pill').isVisible(), false);
    return;
  }
  if (!REAL) await mockAuth(page, 'on');
  await go(page, '/');
  const pill = page.locator('.topbar').getByTestId('access-pill');
  await pill.waitFor();
  assert.equal(await pill.getAttribute('title'), RESTRICTED);
  assert.match(await pill.innerText(), /Restricted staging|Restricted/);
  if (!REAL) {
    assert.match(await page.getByTestId('topbar-signin').getAttribute('title'), new RegExp(RESTRICTED));
    assert.match(await page.locator('.sidebar').getByTestId('signin').getAttribute('title'), new RegExp(RESTRICTED));
    await page.locator('.sidebar').getByTestId('access-note').filter({ hasText: RESTRICTED }).waitFor();
  }
  await shot(page, 'restricted-staging');
  await page.setViewportSize({ width: 390, height: 844 });
  await go(page, '/');
  const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  assert.ok(sw <= cw, `overflow at 390 with the restricted notice: ${sw} > ${cw}`);
  await page.setViewportSize({ width: 1440, height: 900 });
  await go(page, '/?auth_error=not_allowed');
  await page.getByText(NOT_ALLOWED).waitFor();
  assert.equal(new URL(page.url()).search, '');
  if (!REAL) {
    await mockAuth(page, 'signed_in');
    await go(page, '/');
    assert.equal(await page.locator('.topbar').getByTestId('access-pill').isVisible(), false, 'no notice once signed in');
  }
});

// KAN-146 C2: production wording for the invited-accounts test (mock: mock_env=production + mock_access=restricted cookies).
const PROD_RESTRICTED = 'Private beta — invited accounts only';
const PROD_NOT_ALLOWED = 'Quarterback Cadence is in a private beta. Only invited GitHub accounts can sign in right now.';
test('KAN-146 beta (mock): production restricted access says private beta, never staging or testers', async (page) => {
  if (REAL) return;
  await page.context().addCookies([{ name: 'mock_env', value: 'production', url: BASE }, { name: 'mock_access', value: 'restricted', url: BASE }]);
  await mockAuth(page, 'on');
  await go(page, '/');
  const pill = page.locator('.topbar').getByTestId('access-pill');
  await pill.waitFor();
  assert.equal(await pill.getAttribute('title'), PROD_RESTRICTED);
  assert.equal(await pill.getAttribute('aria-label'), PROD_RESTRICTED);
  assert.doesNotMatch(await pill.innerText(), /staging/i);
  assert.match(await page.getByTestId('topbar-signin').getAttribute('title'), new RegExp(PROD_RESTRICTED));
  await page.locator('.sidebar').getByTestId('access-note').filter({ hasText: PROD_RESTRICTED }).waitFor();
  await go(page, '/?auth_error=not_allowed');
  await page.getByText(PROD_NOT_ALLOWED).waitFor();
  assert.equal(await page.getByText(/staging environment|invited testers/i).count(), 0);
  await shot(page, 'beta-restricted');
});

// KAN-146 senior 11249: a production guest (GitHub sign-in on, fixtures off) has no sample data, so Overview, Inbox and
// Settings must not mention samples, demos or staging, and must point to GitHub sign-in instead (mock: mock_env=production,
// mock_access=restricted, mock_fixtures=off cookies; the Worker's decorateSession sends demo:false and the plain label).
const PROD_GUEST_LABEL = 'Guest workspace — sign in with GitHub to review your repositories. Deleted after 24 hours of inactivity.';
test('KAN-146 11249 production guest (mock, fixtures off): Overview, Inbox and Settings say nothing about samples, demos or staging; no Demo pill', async (page) => {
  if (REAL) return;
  await page.context().addCookies([{ name: 'mock_env', value: 'production', url: BASE }, { name: 'mock_access', value: 'restricted', url: BASE }, { name: 'mock_fixtures', value: 'off', url: BASE }]);
  await mockAuth(page, 'on');
  const banned = /sample|demo|staging|fixture example/i;
  for (const p of ['/', '/inbox', '/settings']) {
    await go(page, p);
    const main = await page.locator('main').innerText();
    assert.doesNotMatch(main, banned, `${p} mentions samples, demos or staging to a production guest`);
    assert.equal(await page.getByTestId('demo-pill').isVisible(), false, `${p}: no Demo pill for a production guest`);
    assert.equal(await page.getByRole('button', { name: 'Load sample demo' }).count(), 0, `${p}: no sample button`);
  }
  await go(page, '/inbox');
  await page.getByTestId('inbox-signin').waitFor();
  assert.match(await page.locator('main').innerText(), /Sign in with GitHub/);
  await go(page, '/settings');
  const access = page.getByTestId('github-access');
  assert.equal((await access.innerText()).trim(), 'Guest — not signed in');
  await page.locator('main').getByText(PROD_GUEST_LABEL).waitFor();
  await shot(page, 'prod-guest-settings');
});

test('KAN-146 11249 staging guest (mock, fixtures on): sample demo copy stays', async (page) => {
  if (REAL) return;
  await page.context().addCookies([{ name: 'mock_env', value: 'staging', url: BASE }, { name: 'mock_fixtures', value: 'on', url: BASE }]);
  await mockAuth(page, 'on');
  await go(page, '/settings');
  assert.equal((await page.getByTestId('github-access').innerText()).trim(), 'Guest demo — no GitHub access');
  await go(page, '/inbox');
  if (!(await page.getByTestId('inbox-coming-soon').count())) await page.getByText(/Load the sample demo from Overview/).first().waitFor().catch(() => {});
  await go(page, '/');
  assert.equal(await page.getByTestId('demo-pill').isVisible(), true, 'staging guests keep the Demo pill');
});

// KAN-146 C3 (pending owner approval of Terms/Privacy): retention text matches the code (no 30-day pruning exists).
const RETENTION = 'Kept until you delete the review or reset your workspace. Guest workspaces are deleted after 24 hours without a change.';
test('KAN-146 retention: Settings and the Privacy notice state the real retention, no 30-day promise', async (page) => {
  await go(page, '/settings');
  const privacy = page.getByTestId('settings-privacy');
  await privacy.getByText(RETENTION).waitFor();
  assert.doesNotMatch(await privacy.innerText(), /30 days/);
  const legal = await (await page.request.get(BASE + '/legal/privacy.html')).text();
  assert.ok(legal.includes(RETENTION));
  assert.ok(!/30 days/.test(legal));
});

// KAN-146 C1: the AI-off-for-beta state (Worker CADENCE_BETA_NO_AI = "yes"; mock: the mock_beta_no_ai cookie or MOCK_BETA_NO_AI=yes).
const BETA_NOTICE = 'AI review is off for this beta. No code or diff is sent to an AI model.';
const BETA_PILL = 'Beta — AI review off';
const BETA_SIGNIN_NOTE = 'Connect public repositories and review pull requests against approved criteria.';
const BETA_SETTINGS = 'AI review: off for the beta';
const BETA_SETTINGS_NOTE = 'No AI model is called. No code or diff leaves Cadence for an AI provider.';
async function mockBeta(page, on = true) { await page.context().addCookies([{ name: 'mock_beta_no_ai', value: on ? 'yes' : 'no', url: BASE }]); }
test('KAN-146 beta (mock): flag off keeps the current copy; no beta pill', async (page) => {
  if (REAL || process.env.MOCK_BETA_NO_AI === 'yes') return;
  if (!SIGNED_IN) await mockAuth(page, 'on');
  await go(page, '/');
  assert.equal(await page.getByTestId('ai-beta-pill').isVisible(), false, 'no beta pill while the flag is off');
  if (!SIGNED_IN) await page.locator('.sidebar').getByText('Connect real repositories and run AI review.').waitFor();
  assert.equal(await page.getByText(BETA_NOTICE).count(), 0);
});
test('KAN-146 beta (mock): AI off for the beta — plain notice, pill on home and review, sign-in note, Settings hides reasons, caps and Model', async (page) => {
  if (REAL) return;
  await mockBeta(page);
  if (!SIGNED_IN) await mockAuth(page, 'on');
  await go(page, '/');
  const pill = page.locator('.topbar').getByTestId('ai-beta-pill');
  await pill.waitFor();
  assert.match(await pill.innerText(), /Beta — AI review off|Beta/);
  assert.equal(await pill.getAttribute('title'), BETA_PILL);
  if (!SIGNED_IN) {
    await page.locator('.sidebar').getByText(BETA_SIGNIN_NOTE).waitFor();
    assert.equal(await page.getByText('Connect real repositories and run AI review.').count(), 0);
  }
  await shot(page, 'beta-home');
  await openSeededReview(page);
  if (SIGNED_IN) { await mockAi(page, { enabled: true }); await page.reload(); await page.waitForSelector('[data-ready="true"]'); } // the beta flag wins over AI on
  const notice = page.getByTestId('ai-notice');
  await notice.getByText(BETA_NOTICE).waitFor();
  const ntxt = await notice.innerText();
  assert.doesNotMatch(ntxt, /Sign in with GitHub|usage limits are approved/);
  await page.locator('.topbar').getByTestId('ai-beta-pill').waitFor();
  assert.equal(await page.getByRole('button', { name: /Run AI review/ }).count(), 0, 'no Run AI review button in the beta');
  await shot(page, 'beta-review');
  await go(page, '/settings');
  const usage = page.getByTestId('settings-usage');
  await usage.getByText(BETA_SETTINGS, { exact: true }).waitFor();
  await usage.getByText(BETA_SETTINGS_NOTE).waitFor();
  assert.equal(await page.getByTestId('ai-off-reasons').count(), 0, 'no "Why AI review is off" reasons');
  assert.equal(await page.getByTestId('usage-limits').count(), 0, 'no caps');
  assert.equal(await page.getByTestId('ai-admin-details').count(), 0);
  const utxt = await usage.innerText();
  assert.doesNotMatch(utxt, /awaiting|pending owner|proposed/i);
  assert.doesNotMatch(utxt, /claude-|\bModel\b/);
  assert.doesNotMatch(utxt, ENV_NAMES);
  await shot(page, 'beta-settings');
  await page.setViewportSize({ width: 390, height: 844 });
  await go(page, '/');
  const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  assert.ok(sw <= cw, `overflow at 390 with the beta pill: ${sw} > ${cw}`);
});

// ---------------------------------------------------------------- KAN-153 redesign
// Populated scenario: POST /api/__mock/seed-stock (mock only, signed in) recreates the owner's safety-stock request.
// KAN-150 opt-in "Publish to GitHub": a preview of the exact neutral check run, then an explicit confirm; once per head.
test('KAN-150 Publish to GitHub: preview of the neutral check run, explicit confirm, once per head; never on fixture reviews', async (page) => {
  if (REAL) return;
  await openSeededReview(page);
  await page.locator('.page-actions').getByRole('button', { name: 'More actions' }).click();
  const menu = page.getByRole('menu', { name: 'More actions' });
  await menu.getByRole('menuitem', { name: /Attach QB evidence/ }).waitFor();
  assert.equal(await menu.getByRole('menuitem', { name: /Publish to GitHub/ }).count(), 0, 'fixture reviews cannot be published');
  await page.keyboard.press('Escape');

  const ids = await seedStock(page);
  await go(page, `/reviews/${ids.reviews.current}`);
  await page.locator('.page-actions').getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menu', { name: 'More actions' }).getByRole('menuitem', { name: /Publish to GitHub/ }).click();
  const dlg = page.getByRole('dialog', { name: 'Publish to GitHub' });
  await dlg.waitFor();
  await dlg.getByTestId('publish-title').filter({ hasText: /criteria supported/ }).waitFor();
  await dlg.getByText(/Neutral/).first().waitFor();
  await dlg.getByText(/Nothing is posted until you press Publish check/).waitFor();
  assert.match(await dlg.getByTestId('publish-summary').innerText(), /\/reviews\//);
  await dlg.getByRole('button', { name: 'Publish check' }).click();
  await page.locator('.toast').filter({ hasText: 'Published to GitHub as a neutral check.' }).waitFor();
  // Reopening shows the existing check and no second Publish button.
  await page.locator('.page-actions').getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menu', { name: 'More actions' }).getByRole('menuitem', { name: /Publish to GitHub/ }).click();
  await dlg.getByText(/Already published on this head/).waitFor();
  assert.equal(await dlg.getByRole('button', { name: 'Publish check' }).count(), 0);
});

// KAN-150 slice 2: inline review comments. Pick findings with a file:line, optionally type a suggested replacement,
// preview the exact COMMENT review, then confirm. Posted findings show as posted and cannot be posted again.
test('KAN-150 Post comments to GitHub: pick findings, preview the COMMENT review, confirm; posted once; never on fixture reviews', async (page) => {
  if (REAL) return;
  await openSeededReview(page);
  await page.locator('.page-actions').getByRole('button', { name: 'More actions' }).click();
  const menu = page.getByRole('menu', { name: 'More actions' });
  await menu.getByRole('menuitem', { name: /Attach QB evidence/ }).waitFor();
  assert.equal(await menu.getByRole('menuitem', { name: /Post comments to GitHub/ }).count(), 0, 'fixture reviews cannot post comments');
  await page.keyboard.press('Escape');

  const ids = await seedStock(page);
  await go(page, `/reviews/${ids.reviews.current}`);
  const open = async () => {
    await page.locator('.page-actions').getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menu', { name: 'More actions' }).getByRole('menuitem', { name: /Post comments to GitHub/ }).click();
    const d = page.getByRole('dialog', { name: 'Post comments to GitHub' });
    await d.waitFor();
    return d;
  };
  let dlg = await open();
  await dlg.getByText(/Nothing is posted until you press Post review comments/).waitFor();
  const pick = dlg.getByTestId('comment-pick').first();
  const where = (await pick.getAttribute('data-where')) || '';
  assert.match(where, /^[^:]+:\d+$/, 'each pickable finding has a file:line');
  assert.equal(await dlg.getByRole('button', { name: 'Post review comments' }).count(), 0, 'confirm appears only after a preview');
  await pick.getByRole('checkbox').check();
  await pick.getByLabel('Suggested replacement (optional)').fill('safety_units = math.ceil(daily_units * SAFETY_DAYS)');
  await dlg.getByRole('button', { name: 'Preview' }).click();
  const prev = dlg.getByTestId('comments-preview');
  await prev.waitFor();
  const text = await prev.innerText();
  assert.match(text, /COMMENT/);
  assert.match(text, new RegExp(where.replace('.', '\\.')));
  assert.match(text, /```suggestion/);
  await dlg.getByRole('button', { name: 'Post review comments' }).click();
  await page.locator('.toast').filter({ hasText: /Posted 1 comment to GitHub/ }).waitFor();
  dlg = await open();
  const again = dlg.getByTestId('comment-pick').filter({ has: page.locator(`[data-where="${where}"]`) }).or(dlg.locator(`[data-testid="comment-pick"][data-where="${where}"]`)).first();
  await again.getByText(/Posted/).waitFor();
  assert.equal(await again.getByRole('checkbox').isDisabled(), true, 'a posted finding cannot be posted again on this head');
});

// KAN-150 senior 11323: the confirm carries the preview's reference; a decision changed after the preview (same head)
// is refused with nothing posted, and a fresh preview posts the new payload.
test('KAN-150 11323 Publish to GitHub: a decision changed after the preview needs a fresh preview; nothing is posted', async (page) => {
  if (REAL) return;
  const ids = await seedStock(page);
  const rid = ids.reviews.current;
  await go(page, `/reviews/${rid}`);
  const openDlg = async () => {
    await page.locator('.page-actions').getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menu', { name: 'More actions' }).getByRole('menuitem', { name: /Publish to GitHub/ }).click();
    const d = page.getByRole('dialog', { name: 'Publish to GitHub' });
    await d.getByTestId('publish-title').waitFor();
    return d;
  };
  const dlg = await openDlg();
  const before = await dlg.getByTestId('publish-title').innerText();
  const review = (await apiJson(page, 'GET', `/api/reviews/${rid}`)).review;
  const item = review.items.find((i) => i.human.state !== 'supported');
  await apiJson(page, 'PUT', `/api/reviews/${rid}/items/${item.criterion_id}`, { state: 'supported', note: 'Checked by hand' });
  await dlg.getByRole('button', { name: 'Publish check' }).click();
  await page.locator('.toast').filter({ hasText: /fresh preview/i }).waitFor();
  assert.equal((await apiJson(page, 'GET', `/api/reviews/${rid}`)).review.github_check ?? null, null, 'nothing was posted');
  // Without a reference the mock refuses too (the server, not the browser, decides).
  const raw = await apiJson(page, 'POST', `/api/reviews/${rid}/github-check`, { confirm: true });
  assert.equal(raw.error.code, 'preview_required');
  page.problems.length = 0; // the two refused confirms (409) log resource errors
  await page.keyboard.press('Escape');
  const dlg2 = await openDlg();
  assert.notEqual(await dlg2.getByTestId('publish-title').innerText(), before, 'the fresh preview shows the new decision');
  await dlg2.getByRole('button', { name: 'Publish check' }).click();
  await page.locator('.toast').filter({ hasText: 'Published to GitHub as a neutral check.' }).waitFor();
});

// KAN-150 senior 11323 (slice 2): old-side citations are not offered for inline comments (this slice posts on the RIGHT
// side only), and a suggestion edited after the preview needs a fresh preview, with nothing posted.
test('KAN-150 11323 Post comments: old-side citations are not offered; a suggestion changed after the preview needs a fresh preview', async (page) => {
  if (REAL) return;
  const ids = await seedStock(page);
  const rid = ids.reviews.current;
  await page.route(BASE + `/api/reviews/${rid}`, async (r) => {
    if (r.request().method() !== 'GET') return r.fallback();
    const res = await r.fetch();
    const j = await res.json();
    j.review.findings = [...(j.review.findings || []), { id: 'fnd_oldside1', kind: 'removed', side: 'old', file: 'tests/old_side_test.py', line: 1, text: "test 'adds' removed", fixture: false }];
    await r.fulfill({ response: res, body: JSON.stringify(j) });
  });
  await go(page, `/reviews/${rid}`);
  const open = async () => {
    await page.locator('.page-actions').getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menu', { name: 'More actions' }).getByRole('menuitem', { name: /Post comments to GitHub/ }).click();
    const d = page.getByRole('dialog', { name: 'Post comments to GitHub' });
    await d.waitFor();
    return d;
  };
  const dlg = await open();
  assert.equal(await dlg.locator('[data-testid="comment-pick"][data-where="tests/old_side_test.py:1"]').count(), 0, 'old-side finding not pickable');
  await dlg.getByTestId('comments-old-side').filter({ hasText: /old side/i }).waitFor();
  const pick = dlg.getByTestId('comment-pick').first();
  await pick.getByRole('checkbox').check();
  const sug = pick.getByLabel('Suggested replacement (optional)');
  await sug.fill('safety_units = math.ceil(daily_units * SAFETY_DAYS)');
  await dlg.getByRole('button', { name: 'Preview' }).click();
  await dlg.getByTestId('comments-preview').waitFor();
  await sug.fill('safety_units = 0');
  await dlg.getByRole('button', { name: 'Post review comments' }).click();
  await page.locator('.toast').filter({ hasText: /fresh preview/i }).waitFor();
  assert.deepEqual((await apiJson(page, 'GET', `/api/reviews/${rid}`)).review.github_comments ?? [], [], 'nothing was posted');
  page.problems.length = 0; // the refused confirm (409) logs a resource error
  assert.equal(await dlg.getByRole('button', { name: 'Post review comments' }).count(), 0, 'the spent preview is withdrawn');
  await dlg.getByRole('button', { name: 'Preview' }).click();
  assert.match(await dlg.getByTestId('comments-preview').innerText(), /safety_units = 0/);
  await dlg.getByRole('button', { name: 'Post review comments' }).click();
  await page.locator('.toast').filter({ hasText: /Posted 1 comment to GitHub/ }).waitFor();
});

// KAN-148: Insights shows counts as "n of N" from what reviewers recorded (never a bare percentage), reachable from the
// nav and G then N; a repository's rule policy mutes only the noisy rule kinds and persists.
test('KAN-148 Insights: n of N counts from what reviewers recorded; G N; per-repository rule muting persists; 390px fits', async (page) => {
  await seed(page);
  await go(page, '/');
  await page.keyboard.press('g'); await page.keyboard.press('n');
  await page.waitForURL(BASE + '/insights');
  await h1(page).filter({ hasText: 'Insights' }).waitFor();
  assert.equal(await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Insights' }).getAttribute('aria-current'), 'page');
  await page.getByText('What reviewers recorded').first().waitFor();
  await page.getByText(/not an accuracy measure/).first().waitFor();
  const total = page.getByTestId('insights-total');
  await total.getByTestId('ins-undecided').filter({ hasText: '3 of 3' }).waitFor(); // rule + test check + sample (#98)
  await total.getByTestId('ins-criteria-open').filter({ hasText: '3 of 3' }).waitFor();
  assert.ok(!/%/.test(await page.locator('main').innerText()), 'no percentages anywhere');
  await page.getByTestId('insights-repo').filter({ hasText: 'fixture/invoice-js' }).waitFor();
  await page.getByText(/Includes 1 sample review/).waitFor();
  const pol = page.getByTestId('policy-row').filter({ hasText: 'fixture/invoice-js' });
  // Slice 2 adds a separate "Show first" group (ordering only), which may list these kinds; muting never may.
  const muteGroup = pol.getByRole('group', { name: /Muted rule hints/ });
  assert.equal(await muteGroup.getByRole('checkbox', { name: /disabled|focused|scope/i }).count(), 0, 'safety rules are not offered for muting');
  const cb = muteGroup.getByRole('checkbox', { name: 'No test changes' });
  assert.equal(await cb.isChecked(), false);
  await cb.check();
  await page.getByText('Policy saved for fixture/invoice-js.').waitFor();
  await page.reload();
  await h1(page).filter({ hasText: 'Insights' }).waitFor();
  assert.equal(await page.getByTestId('policy-row').filter({ hasText: 'fixture/invoice-js' }).getByRole('group', { name: /Muted rule hints/ }).getByRole('checkbox', { name: 'No test changes' }).isChecked(), true);
  await shot(page, 'insights-1440');
  // The sample review's only rule hint is a disabled test: a policy never hides it.
  const revId = await page.evaluate(async () => (await (await fetch('/api/reviews')).json()).reviews[0].id);
  await go(page, `/reviews/${revId}`);
  await page.getByText('Review Desk flags').waitFor();
  await page.getByText(/Potential disabled or focused test/).first().waitFor();
  assert.equal(await page.getByTestId('policy-muted').count(), 0, 'nothing muted: disabled-test is not mutable');
  await page.setViewportSize({ width: 390, height: 844 });
  await go(page, '/insights');
  await page.getByTestId('insights-total').waitFor();
  const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  assert.ok(sw <= cw, `/insights overflows at 390: ${sw} > ${cw}`);
  await shot(page, 'insights-390');
});

// KAN-148 slice 2: weekly trends (a table is the source of truth; n of N per week; empty weeks say "No reviews") and a
// per-repository "Show first" severity preference (ordering only) that persists.
test('KAN-148 Insights trends and severity: 8 ISO weeks as a table with n of N, empty weeks say No reviews; Show first persists; 390px fits', async (page) => {
  await seed(page);
  await go(page, '/insights');
  const tbl = page.getByRole('table', { name: /Last 8 weeks/ });
  await tbl.waitFor();
  const rows = tbl.locator('tbody tr');
  assert.equal(await rows.count(), 8);
  assert.ok((await tbl.locator('tbody tr', { hasText: 'No reviews' }).count()) >= 1, 'empty weeks say No reviews');
  const cur = rows.last();
  assert.match(await cur.innerText(), /\b1\b/, 'the sample review is in the current week');
  await cur.getByText('0 of 3').first().waitFor(); // gap recorded 0 of 3 new findings (rule, test check, sample; #98)
  assert.ok(!/%/.test(await page.locator('main').innerText()), 'no percentages anywhere');
  for (const bar of await tbl.locator('.ins-bar').all()) assert.equal(await bar.getAttribute('aria-hidden'), 'true', 'bars are decorative');
  const pol = page.getByTestId('policy-row').filter({ hasText: 'fixture/invoice-js' });
  const first = pol.getByRole('group', { name: /Show first for fixture\/invoice-js/ });
  await first.waitFor();
  const cb = first.getByRole('checkbox', { name: 'Potential disabled or focused test' });
  assert.equal(await cb.isChecked(), false);
  await cb.check();
  await page.getByText('Severity saved for fixture/invoice-js.').waitFor();
  await page.reload();
  await page.getByRole('table', { name: /Last 8 weeks/ }).waitFor();
  assert.equal(await page.getByTestId('policy-row').filter({ hasText: 'fixture/invoice-js' }).getByRole('group', { name: /Show first/ }).getByRole('checkbox', { name: 'Potential disabled or focused test' }).isChecked(), true);
  await shot(page, 'insights-trends-1440');
  const revId = await page.evaluate(async () => (await (await fetch('/api/reviews')).json()).reviews[0].id);
  await go(page, `/reviews/${revId}`);
  await page.getByText(/Potential disabled or focused test/).first().waitFor(); // ordering never hides anything
  await page.setViewportSize({ width: 390, height: 844 });
  await go(page, '/insights');
  await page.getByRole('table', { name: /Last 8 weeks/ }).waitFor();
  const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  assert.ok(sw <= cw, `/insights overflows at 390: ${sw} > ${cw}`);
  await shot(page, 'insights-trends-390');
});

// KAN-148 11328: "Show first" only changes order on #109's final review view; Insights counts stay; A and ? still work.
test('KAN-148 11328 Show first: same findings, flags and criteria on the review (order only); Insights counts unchanged; A and ? still work', async (page) => {
  await seed(page);
  const revId = await page.evaluate(async () => (await (await fetch('/api/reviews')).json()).reviews[0].id);
  const snapshot = async () => {
    await go(page, `/reviews/${revId}`);
    await page.getByText('Review Desk flags').waitFor();
    const texts = async (loc) => (await loc.allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
    return {
      cards: await texts(page.getByTestId('criterion-card')),
      findings: await texts(page.getByTestId('finding')),
      flags: await texts(page.locator('.flags-list > li')),
      muted: await page.getByTestId('policy-muted').count(),
    };
  };
  const insightsCounts = async () => {
    await go(page, '/insights');
    const total = page.getByTestId('insights-total');
    await total.waitFor();
    await page.getByRole('table', { name: /Last 8 weeks/ }).waitFor();
    return { total: await total.innerText(), weeks: await page.getByRole('table', { name: /Last 8 weeks/ }).locator('tbody').innerText() };
  };
  const before = await snapshot();
  const insBefore = await insightsCounts();
  assert.ok(before.findings.length >= 2, JSON.stringify(before));
  assert.ok(before.flags.length >= 1, JSON.stringify(before));
  const put = await apiJson(page, 'PUT', '/api/policies/fixture/invoice-js/severity', { high_kinds: ['ai', 'disabled-test', 'deleted'] });
  assert.deepEqual(put.policy && put.policy.high_kinds, ['disabled-test', 'deleted', 'ai'], JSON.stringify(put));
  const after = await snapshot();
  assert.equal(after.cards.length, before.cards.length, 'same criteria');
  assert.deepEqual([...after.cards].sort(), [...before.cards].sort(), 'same criterion cards');
  assert.equal(after.findings.length, before.findings.length, 'same number of findings');
  assert.deepEqual([...after.findings].sort(), [...before.findings].sort(), 'same findings');
  assert.deepEqual([...after.flags].sort(), [...before.flags].sort(), 'same flags');
  assert.equal(after.muted, before.muted, 'Show first never mutes');
  const insAfter = await insightsCounts();
  assert.equal(insAfter.total, insBefore.total, 'Insights totals unchanged by Show first');
  assert.equal(insAfter.weeks, insBefore.weeks, 'weekly table unchanged by Show first');
  // #109's review keyboard on the reordered review: A opens the approved version; ? lists A and G then N.
  await go(page, `/reviews/${revId}`);
  const href = await page.getByTestId('approved-version-link').getAttribute('href');
  assert.match(href, /^\/requests\/[^?]+\?v=\d+$/);
  await page.keyboard.press('a');
  await page.waitForURL((u) => u.pathname + u.search === href);
  await page.waitForSelector('[data-ready="true"]');
  await go(page, `/reviews/${revId}`);
  await page.keyboard.press('?');
  const dlg = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await dlg.getByText('Open the approved request version').waitFor();
  await dlg.getByText('Insights').waitFor();
  assert.equal(await dlg.locator('kbd', { hasText: /^A$/ }).count(), 1);
});

// KAN-138 "Filter by repo and status": with pull requests from two or more repositories the inbox offers a
// repository filter next to the status filter; each keeps the other in its links.
test('KAN-138 inbox: filter by repository (with counts) and by status together; the selection survives a reload', async (page) => {
  if (REAL) return;
  await seedStock(page);
  await apiJson(page, 'POST', '/api/fixtures/seed');
  await go(page, '/inbox');
  await page.getByRole('button', { name: 'Refresh' }).click();
  await page.getByTestId('inbox-row').filter({ hasText: 'fixture/invoice-js#1' }).waitFor();
  const rows = page.getByTestId('inbox-row');
  const total = await rows.count();
  const stockRows = await rows.filter({ hasText: 'arshad8049/cadence-demo-stock#' }).count();
  assert.ok(stockRows >= 1 && total === stockRows + 1, `stock ${stockRows} + 1 fixture = ${total}`);
  const nav = page.getByRole('navigation', { name: 'Filter by repository' });
  await nav.waitFor();
  assert.equal(await nav.getByRole('link', { name: /All repositories/ }).getAttribute('aria-current'), 'page');
  const fx = nav.getByRole('link', { name: /fixture\/invoice-js/ });
  assert.match(await fx.innerText(), /1\s*$/, 'count per repository');
  await fx.click();
  await page.waitForURL(/\/inbox\?repo=/);
  await page.getByTestId('inbox-row').first().waitFor();
  assert.equal(await rows.count(), 1, 'only the selected repository');
  assert.equal(await rows.filter({ hasText: 'fixture/invoice-js#1' }).count(), 1);
  assert.equal(await fx.getAttribute('aria-current'), 'page');
  // The status filter keeps the repository selection, and its counts are for that repository.
  const status = page.getByRole('navigation', { name: 'Filter pull requests' });
  assert.match(await status.getByRole('link', { name: /^All/ }).innerText(), /1\s*$/);
  await status.getByRole('link', { name: /Not linked/ }).click();
  await page.waitForURL(/repo=.*filter=unlinked|filter=unlinked.*repo=/);
  await page.reload();
  await page.getByRole('navigation', { name: 'Filter by repository' }).waitFor();
  assert.equal(await page.getByRole('navigation', { name: 'Filter by repository' }).getByRole('link', { name: /fixture\/invoice-js/ }).getAttribute('aria-current'), 'page');
  // Back to all repositories keeps the status filter.
  await page.getByRole('navigation', { name: 'Filter by repository' }).getByRole('link', { name: /All repositories/ }).click();
  await page.waitForURL((u) => !u.search.includes('repo=') && u.search.includes('filter=unlinked'));
});

// KAN-152 M3: "Draft criteria from a sentence" (flag CADENCE_DRAFT_MODEL, off everywhere; mock_draft=on stands for it).
// The draft fills the editor, labelled; nothing is saved until Save; the saved v1 is unapproved and marked drafted.
test('KAN-152 M3 draft: hidden when the flag is off; with it on, a sentence fills editable rows, nothing saves until Save, never auto-approved', async (page) => {
  if (REAL) return;
  await go(page, '/requests/new');
  assert.equal(await page.getByRole('button', { name: 'Draft criteria' }).count(), 0, 'flag off: no draft action');
  await page.context().addCookies([{ name: 'mock_draft', value: 'on', url: BASE }]);
  await mockAuth(page, 'signed_in');
  await go(page, '/');
  await apiJson(page, 'POST', '/api/__mock/ai', { enabled: true });
  const before = (await apiJson(page, 'GET', '/api/requests')).requests.length;
  await go(page, '/requests/new');
  const sentence = 'Add a shipping charge to invoices without changing tax rounding.';
  await page.getByLabel('Describe the change in one sentence').fill(sentence);
  await page.getByRole('button', { name: 'Draft criteria' }).click();
  await page.getByText('Draft — edit before approving').waitFor();
  const c1 = page.getByLabel('Criterion C1', { exact: true });
  assert.match(await c1.inputValue(), /\S/, 'C1 filled from the draft');
  assert.ok(await page.getByLabel('Criterion C2', { exact: true }).count(), 'several rows');
  assert.equal(await page.getByLabel('Description', { exact: true }).inputValue(), sentence, 'the sentence is the description, verbatim');
  assert.equal((await apiJson(page, 'GET', '/api/requests')).requests.length, before, 'drafting saved nothing');
  await c1.fill('Orders over $50 ship free (edited by the reviewer).');
  await page.getByLabel('Title', { exact: true }).fill('Drafted shipping request');
  await page.getByRole('button', { name: 'Save version 1' }).click();
  await page.waitForURL(/\/requests\/req_/);
  await page.getByText('Drafted from a sentence').first().waitFor();
  await page.getByRole('button', { name: 'Review and approve v1' }).or(page.getByRole('button', { name: 'Approve v1' })).first().waitFor();
  const id = page.url().split('/requests/')[1];
  const q = (await apiJson(page, 'GET', `/api/requests/${id}`)).request;
  assert.equal(q.approved_version, null, 'never auto-approved');
  assert.equal(q.versions[0].source, 'drafted');
  assert.equal(q.versions[0].criteria[0].text, 'Orders over $50 ship free (edited by the reviewer).', 'the edit is what was saved');
});

// KAN-153 acceptance friction (11315): returning from a review to the approved version took 40 Tabs; A does it.
test('KAN-153 review: A opens the approved request version; ignored while typing; listed in the ? overlay', async (page) => {
  if (REAL) return;
  const ids = await seedStock(page);
  await go(page, `/reviews/${ids.reviews.current}`);
  const href = await page.getByTestId('approved-version-link').getAttribute('href');
  assert.match(href, /^\/requests\/[^?]+\?v=\d+$/);
  // Typing an "a" in a text field (the decision note) must not navigate.
  const note = page.locator('#crit-C3 textarea, #crit-C3 input[type="text"]').first();
  if (await note.count()) {
    await note.focus();
    await page.keyboard.type('a');
    assert.ok(page.url().includes('/reviews/'), 'still on the review while typing');
    await page.evaluate(() => document.activeElement.blur());
  }
  await page.keyboard.press('a');
  await page.waitForURL((u) => u.pathname + u.search === href);
  await page.waitForSelector('[data-ready="true"]');
  await go(page, `/reviews/${ids.reviews.current}`);
  await page.keyboard.press('?');
  const dlg = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await dlg.getByText('Open the approved request version').waitFor();
  assert.equal(await dlg.locator('kbd', { hasText: /^A$/ }).count(), 1);
});

// KAN-153 acceptance friction (11315): loading skeletons are aria-hidden with no text; announce one status instead.
test('KAN-153 loading: a polite status says "Loading" while a list loads, and is gone once it renders', async (page) => {
  if (REAL) return;
  await seedStock(page);
  await page.route('**/api/inbox**', async (r) => { await new Promise((res) => setTimeout(res, 900)); await r.continue(); });
  await page.goto(BASE + '/inbox');
  await page.locator('main .sk-rows').waitFor({ timeout: 2000 });
  const status = page.locator('main [role="status"]', { hasText: /Loading/ });
  assert.equal(await status.count(), 1, 'one status region while loading');
  assert.equal(await status.getAttribute('aria-live'), 'polite');
  assert.equal(await page.locator('main .sk-rows').getAttribute('aria-hidden'), 'true', 'skeleton stays hidden from assistive tech');
  assert.ok((await status.boundingBox()).width <= 1, 'visually hidden');
  await page.waitForSelector('[data-ready="true"]');
  assert.equal(await page.locator('main [role="status"]', { hasText: /Loading/ }).count(), 0, 'status removed once content renders');
});

async function seedStock(page) {
  await mockAuth(page, 'signed_in');
  await go(page, '/');
  return apiJson(page, 'POST', '/api/__mock/seed-stock');
}
const nextPrimary = (page) => page.getByTestId('next-action').locator('.btn-primary');

test('KAN-153 primary action per state: draft, approved without PR, linked without review, current review, changed head, superseded', async (page) => {
  if (REAL) return;
  const ids = await seedStock(page);
  // Draft -> Review and approve
  await go(page, `/requests/${ids.draft_request_id}`);
  assert.equal(await page.getByTestId('next-action').getAttribute('data-state'), 'draft');
  assert.equal(await nextPrimary(page).count(), 1, 'one primary action');
  assert.equal((await nextPrimary(page).innerText()).trim(), 'Review and approve v1');
  // Approved, no PR -> Link pull request (the form is the action)
  await go(page, `/requests/${ids.approved_request_id}`);
  assert.equal(await page.getByTestId('next-action').getAttribute('data-state'), 'approved_no_pr');
  assert.equal(await nextPrimary(page).count(), 1);
  assert.equal((await nextPrimary(page).innerText()).trim(), 'Link pull request');
  await page.getByTestId('link-pr').getByLabel('Pull request URL').waitFor();
  // Linked without review -> Start review; current review -> Open review (the primary one, it has an outstanding finding)
  await go(page, `/requests/${ids.request_id}`);
  const rows = page.getByTestId('linked-pr');
  const pr1 = rows.filter({ hasText: '#1' }); const pr2 = rows.filter({ hasText: '#2' });
  assert.equal(await pr2.getAttribute('data-state'), 'linked');
  await pr2.getByRole('button', { name: 'Start review' }).waitFor();
  assert.equal(await pr1.getAttribute('data-state'), 'current');
  const open = pr1.getByRole('link', { name: 'Open review' });
  assert.equal(await open.getAttribute('href'), `/reviews/${ids.reviews.current}`);
  assert.equal(await nextPrimary(page).count(), 1, 'one primary action across PR rows');
  assert.match(await open.getAttribute('class'), /btn-primary/);
  // Changed head -> Re-review (with the reason and no paid call)
  await go(page, `/requests/${ids.long_request_id}`);
  const moved = page.getByTestId('linked-pr').first();
  assert.equal(await moved.getAttribute('data-state'), 'changed');
  assert.equal((await nextPrimary(page).innerText()).trim(), 'Re-review');
  await moved.getByText(/no AI model is called/).waitFor();
  // Superseded -> Open latest review (review page, the newer head exists)
  await go(page, `/reviews/${ids.reviews.superseded}`);
  const latest = page.getByTestId('stale-banner').getByRole('link', { name: 'Open latest review' });
  assert.equal(await latest.getAttribute('href'), `/reviews/${ids.reviews.current}`);
  assert.match(await latest.getAttribute('class'), /btn-primary/);
});

test('KAN-153 multiple PRs: one compact row each with its own head and action; Link another PR once linked', async (page) => {
  if (REAL) return;
  const ids = await seedStock(page);
  await go(page, `/requests/${ids.request_id}`);
  const rows = page.getByTestId('linked-pr');
  assert.equal(await rows.count(), 2, 'one row per PR');
  await rows.filter({ hasText: '#1' }).locator('.pr-meta').getByText('3fb6113', { exact: true }).waitFor();
  await rows.filter({ hasText: '#2' }).locator('.pr-meta').getByText('9d4e2b7', { exact: true }).waitFor();
  const box = page.getByTestId('link-pr');
  assert.equal(await box.evaluate((e) => e.tagName === 'DETAILS' && !e.open), true, 'the URL form is collapsed once a PR is linked');
  await box.locator('summary').filter({ hasText: 'Link another PR' }).waitFor();
  assert.equal(await box.getByLabel('Pull request URL').isVisible(), false);
  await box.locator('summary').click();
  await box.getByLabel('Pull request URL').waitFor();
  assert.equal(await box.getByText('fixture:invoice-js#1').count(), 0, 'no fixture suggestion outside sample mode');
  // Reading order: action and outstanding findings before the document and the rail.
  const order = await page.evaluate(() => ['[data-testid="next-action"]', '[data-testid="unresolved"]', '#doc-request', '[data-testid="version-timeline"]'].map((q) => document.querySelector(q).getBoundingClientRect().top));
  assert.ok(order[0] < order[1] && order[1] < order[2], `reading order: ${order}`);
  await page.getByText('No file limits specified · Scope unknown').waitFor();
  const excl = page.locator('.excl-list').first();
  assert.equal(await excl.locator('svg').count(), 0, 'no red error icon on an ordinary exclusion');
  // C3 is followable to its line in the review.
  const c3 = page.locator('#req-C3 .line-ref');
  assert.equal((await c3.innerText()).trim(), 'stock.py:17');
  assert.match(await c3.getAttribute('href'), new RegExp(`/reviews/${ids.reviews.current}\\?c=C3&line=stock\\.py%3A17`));
});

test('KAN-153 desktop: the active PR, revision, next action and first outstanding finding are above the fold at 1440x900', async (page) => {
  if (REAL) return;
  const ids = await seedStock(page);
  await go(page, `/requests/${ids.request_id}`);
  for (const q of ['.req-state', '[data-testid="next-action"] .btn-primary', '[data-testid="unresolved-item"]']) {
    const b = await page.locator(q).first().boundingBox();
    assert.ok(b && b.y + b.height <= 900, `${q} below the fold (${b && b.y + b.height})`);
  }
});

test('KAN-153 brief: the context rail stays 260–300px wherever it sits beside the document (1081–1440 wide), with no sideways scroll', async (page) => {
  if (REAL) return;
  const ids = await seedStock(page);
  for (const width of [1081, 1160, 1240, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [p, q] of [[`/requests/${ids.request_id}`, '.req-rail'], ['/', '.ov-grid > .pg-rail']]) {
      await go(page, p);
      const r = await page.locator(q).first().evaluate((e) => {
        const b = e.getBoundingClientRect(); const main = e.parentElement.firstElementChild.getBoundingClientRect();
        return { w: b.width, side: b.left > main.right, sx: document.scrollingElement.scrollWidth - window.innerWidth };
      });
      assert.ok(r.side, `${q} sits beside the document at ${width}`);
      assert.ok(r.w >= 260 && r.w <= 300, `${q} is ${r.w}px at ${width}; the brief asks for 260–300px`);
      assert.ok(r.sx <= 0, `no sideways scroll at ${width} on ${p} (${r.sx}px)`);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.assertClean();
});

// KAN-153 11415 (#120 integration): the request editor (.grid-2.grid-editor) as well as the request and Overview rails:
// stacked at 1080, 260px at 1081/1160/1240, 284px at 1241/1440, stacked at 390; long titles never widen the page and
// the editor stays keyboard reachable with every focused control inside the viewport.
test('KAN-153 11415 rail widths: request, Overview and editor stack at 1080 and 390, 260px at 1081–1240, 284px at 1241 and 1440; long titles, no sideways scroll, keyboard reachable', async (page) => {
  if (REAL) return;
  await seedStock(page);
  const long = 'Keep unit rounding unchanged while adding safety stock across every warehouse, supplier and reorder path ' + 'src/inventory/reorder/'.repeat(6) + 'policy.js';
  const r = (await apiJson(page, 'POST', '/api/requests', { title: long, description: 'Long title check.', criteria: ['Safety stock is added per SKU.'], exclusions: [] })).request;
  const views = [[`/requests/${r.id}`, '.req-layout > .req-rail'], ['/', '.ov-grid > .pg-rail'], [`/requests/${r.id}/edit`, '.grid-editor > .col-side']];
  const expect = { 1080: 'stacked', 1081: 260, 1160: 260, 1240: 260, 1241: 284, 1440: 284, 390: 'stacked' };
  for (const [w, want] of Object.entries(expect)) {
    const width = Number(w);
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    for (const [p, q] of views) {
      await go(page, p);
      const m = await page.locator(q).first().evaluate((e) => {
        const b = e.getBoundingClientRect(); const main = e.parentElement.firstElementChild.getBoundingClientRect();
        return { w: Math.round(b.width), side: b.left >= main.right, below: b.top >= main.bottom - 1, sx: document.scrollingElement.scrollWidth - window.innerWidth };
      });
      if (want === 'stacked') assert.ok(!m.side && m.below, `${q} on ${p} stacks under the document at ${width} (${JSON.stringify(m)})`);
      else { assert.ok(m.side, `${q} on ${p} sits beside the document at ${width}`); assert.equal(m.w, want, `${q} on ${p} at ${width}`); }
      assert.ok(m.sx <= 0, `no sideways page scroll at ${width} on ${p} (${m.sx}px)`);
    }
    // The editor with the long title: the back link carries the full title and Tab reaches the form and Save with
    // every focused control inside the viewport horizontally.
    await go(page, `/requests/${r.id}/edit`);
    const back = page.locator('main .page-header a.crumb').first();
    assert.ok((await back.innerText()).includes('policy.js'), 'the editor back link names the full request');
    const seen = new Set(); let saveReached = false;
    await back.focus();
    for (let i = 0; i < 40 && !saveReached; i++) {
      await page.keyboard.press('Tab');
      const f = await page.evaluate(() => { const a = document.activeElement; const b = a.getBoundingClientRect(); return { tag: a.tagName, label: a.getAttribute('aria-label') || a.textContent.trim().slice(0, 40), l: b.left, r: b.right, vw: window.innerWidth }; });
      seen.add(f.tag);
      assert.ok(f.l >= -1 && f.r <= f.vw + 1, `focused ${f.tag} "${f.label}" is inside the viewport at ${width} (${f.l}–${f.r} of ${f.vw})`);
      if (f.tag === 'BUTTON' && /^Save v/.test(f.label)) saveReached = true;
    }
    assert.ok(saveReached, `Tab reaches the Save button in the editor at ${width}`);
    assert.ok(seen.has('TEXTAREA'), `Tab reaches the editor fields at ${width}`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
});

test('KAN-153 missing findings are shown as unavailable, never as zero', async (page) => {
  if (REAL) return;
  const ids = await seedStock(page);
  await page.route('**/api/requests/req_*', async (r) => { const res = await r.fetch(); const j = await res.json(); delete j.unresolved; delete j.history; await r.fulfill({ response: res, json: j }); });
  await go(page, `/requests/${ids.request_id}`);
  await page.getByTestId('unresolved-unavailable').waitFor();
  assert.equal(await page.getByText('No unresolved findings on the latest review.').count(), 0);
  await page.getByTestId('review-history').getByText('could not be loaded').waitFor();
});

test('KAN-153 no horizontal page scroll at 390, 1440 and 1904 on the populated request and review', async (page) => {
  if (REAL) return;
  const ids = await seedStock(page);
  for (const [w, hgt] of [[390, 844], [1440, 900], [1904, 954]]) {
    await page.setViewportSize({ width: w, height: hgt });
    for (const p of [`/requests/${ids.request_id}`, `/requests/${ids.long_request_id}`, `/reviews/${ids.reviews.current}`, '/', '/requests', '/reviews', '/inbox', '/repositories', '/settings']) {
      await go(page, p);
      const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
      assert.ok(sw <= cw, `${p} at ${w}: scrollWidth ${sw} > ${cw}`);
    }
  }
});

test('KAN-153 contrast tokens: text and accents meet WCAG AA in dark and light', async (page) => {
  await go(page, '/');
  for (const theme of ['dark', 'light']) {
    const res = await page.evaluate((t) => {
      document.documentElement.dataset.theme = t;
      const cs = getComputedStyle(document.documentElement);
      const v = (n) => cs.getPropertyValue(n).trim();
      const lum = (hex) => hex.replace('#', '').match(/../g).map((x) => parseInt(x, 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((a, c, i) => a + c * [0.2126, 0.7152, 0.0722][i], 0);
      const cr = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
      const out = [];
      for (const fg of ['--text', '--text-2', '--text-3', '--accent', '--ok', '--warn', '--danger', '--info', '--retro', '--fixture']) for (const bg of ['--bg', '--bg-side', '--raised', '--hover']) out.push([fg, bg, cr(v(fg), v(bg))]);
      out.push(['--accent-ink', '--accent', cr(v('--accent-ink'), v('--accent'))]);
      return out;
    }, theme);
    for (const [fg, bg, ratio] of res) assert.ok(ratio >= 4.5, `${theme}: ${fg} on ${bg} is ${ratio.toFixed(2)}:1`);
  }
});

test('KAN-153 one theme control: a single [data-theme-toggle] in the account menu on every page; T still toggles', async (page) => {
  await go(page, '/');
  for (const p of ['/', '/requests', '/reviews', '/inbox', '/repositories', '/settings', '/requests/new']) {
    await go(page, p);
    assert.equal(await page.locator('[data-theme-toggle]').count(), 1, `${p}: one theme control`);
    assert.equal(await page.getByRole('button', { name: /theme/i }).count(), 0, `${p}: no other visible theme button`);
  }
  await toggleThemeViaMenu(page);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
  await page.keyboard.press('t');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
});

test('KAN-153 returning developer: criterion C3 -> finding -> code line in the review -> back to the approved version', async (page) => {
  if (REAL) return;
  const ids = await seedStock(page);
  await go(page, `/requests/${ids.request_id}`);
  await page.locator('#req-C3 .line-ref').click();
  await page.waitForURL(new RegExp(`/reviews/${ids.reviews.current}\\?c=C3`));
  await page.waitForSelector('[data-ready="true"]');
  const c3 = page.locator('#crit-C3');
  await page.waitForFunction(() => document.querySelector('#crit-C3').classList.contains('is-current'));
  assert.equal(await page.locator('.crit-nav-btn[data-cid="C3"]').getAttribute('aria-current'), 'true');
  await c3.locator('[data-evidence="ai"]').getByText(/safety_units/).first().waitFor();
  const line = page.locator('#L-stock_py-17');
  await page.waitForFunction(() => { const el = document.getElementById('L-stock_py-17'); const r = el.getBoundingClientRect(); return el.classList.contains('is-target') && r.top >= 0 && r.bottom <= window.innerHeight; });
  await line.getByText('def reorder_report').waitFor();
  // The approved requirement is one click away, and the version link goes back to it.
  const back = page.getByTestId('approved-version-link');
  assert.equal(await back.getAttribute('href'), `/requests/${ids.request_id}?v=2`);
  await back.click();
  await page.waitForURL(new RegExp(`/requests/${ids.request_id}\\?v=2$`));
  await page.waitForSelector('[data-ready="true"]');
  await page.locator('#req-C3').getByText('The reorder report shows safety stock').waitFor();
});

test('KAN-153 review workspace: criterion navigation (J/K, chips), files list, four labelled evidence types, diff in its own pane', async (page) => {
  if (REAL) return;
  const ids = await seedStock(page);
  await go(page, `/reviews/${ids.reviews.current}`);
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  await page.keyboard.press('j');
  await page.waitForFunction(() => document.querySelector('#crit-C1').classList.contains('is-current'));
  await page.keyboard.press('j'); await page.keyboard.press('j');
  await page.waitForFunction(() => document.querySelector('#crit-C3').classList.contains('is-current'));
  await page.keyboard.press('k');
  await page.waitForFunction(() => document.querySelector('#crit-C2').classList.contains('is-current'));
  await page.locator('.crit-nav-btn[data-cid="C4"]').click();
  await page.waitForFunction(() => document.querySelector('#crit-C4').classList.contains('is-current'));
  const labels = await page.locator('#crit-C4 .ev-name').allInnerTexts();
  assert.deepEqual(labels, ['Automated QB evidence', 'AI findings', 'Heuristic rules', 'Human decision']);
  // Criteria are compact rows that expand: the head is a disclosure button.
  const head = page.locator('#crit-C4 .crit-head');
  assert.equal(await head.getAttribute('aria-expanded'), 'true');
  await head.click();
  assert.equal(await head.getAttribute('aria-expanded'), 'false');
  assert.equal(await page.locator('#crit-C4 .crit-body').isVisible(), false);
  // State is text + icon, never colour alone.
  const st = page.locator('#crit-C3 .crit-state .status');
  assert.equal((await st.innerText()).trim(), 'Open');
  assert.equal(await st.locator('svg').count(), 1);
  // Files list jumps to a file; the diff scrolls in its own pane, not the page.
  await page.locator('.file-nav-item').filter({ hasText: 'tests/test_stock.py' }).click();
  await page.waitForFunction(() => document.querySelector('.review-diff').scrollTop > 0);
  assert.equal(await page.evaluate(() => document.scrollingElement.scrollTop), 0, 'the page itself does not scroll');
  // The shortcut overlay documents the review keys.
  await page.keyboard.press('Shift+?');
  const help = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await help.getByText('Next criterion').waitFor();
  await help.getByText('Next changed file').waitFor();
  await page.keyboard.press('Escape');
});

test('KAN-153 review: outstanding comparison findings come before resolved; resolved never reads as a pass; unavailable diff is explained', async (page) => {
  if (REAL) return;
  const ids = await seedStock(page);
  await go(page, `/reviews/${ids.reviews.current}`);
  const fc = page.getByTestId('finding-changes');
  const first = fc.getByTestId('finding-change').first();
  await first.getByText('Still present').waitFor();
  assert.equal(await fc.getByTestId('finding-change').filter({ hasText: 'Resolved' }).first().isVisible(), false, 'resolved findings are folded');
  await fc.getByText('A resolved finding is not a verified pass.').waitFor();
  await page.route('**/api/reviews/*/diff', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":{"code":"unavailable","message":"The stored diff could not be read."}}' }));
  await go(page, `/reviews/${ids.reviews.current}`);
  await page.getByTestId('diff-unavailable').getByText('The diff could not be loaded.').waitFor();
  assert.equal(await page.getByText('No diff available for this pull request.').count(), 0, 'a failed load is not shown as an empty diff');
  page.problems.length = 0; // the forced 503 is logged by the browser
});

test('KAN-153 keyboard only: skip link first, shell then page in reading order, visible focus ring on every stop; 200% zoom does not scroll sideways', async (page) => {
  if (REAL) return;
  const ids = await seedStock(page);
  await go(page, `/requests/${ids.request_id}`);
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  const stops = [];
  for (let i = 0; i < 27; i++) { // KAN-148: 27 = 26 + the Insights nav link
    await page.keyboard.press('Tab');
    stops.push(await page.evaluate(() => { const e = document.activeElement; const cs = getComputedStyle(e); return { t: (e.getAttribute('aria-label') || e.textContent || '').trim().replace(/\s+/g, ' '), ring: cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 2 }; }));
  }
  assert.equal(stops[0].t, 'Skip to content');
  const at = (re) => stops.findIndex((x) => re.test(x.t));
  assert.ok(at(/^Account menu/) < at(/^Edit request$/) && at(/^Edit request$/) < at(/^Open review$/) && at(/^Open review$/) < at(/^stock\.py:17$/), `reading order: ${stops.map((x) => x.t).join(' | ')}`);
  assert.deepEqual(stops.filter((x) => !x.ring).map((x) => x.t), [], 'every focus stop shows a ring');
  await page.focus('.skip-link'); await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'main', 'skip link moves focus to the page');
  await page.setViewportSize({ width: 720, height: 450 }); // 1440x900 at 200% zoom
  for (const p of [`/requests/${ids.request_id}`, `/reviews/${ids.reviews.current}`]) {
    await go(page, p);
    const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    assert.ok(sw <= cw, `${p} at 200%: ${sw} > ${cw}`);
  }
});

test('KAN-153 senior 11204: compact rail wordmark, digest only in Details, PR numbers beside titles, aligned PR actions, direct C3 links, short help', async (page) => {
  if (REAL) return;
  const ids = await seedStock(page);
  await go(page, `/requests/${ids.request_id}`);
  // 1. Mark + "Cadence" visible, full accessible name, not clipped; environment still visible.
  const wm = page.getByTestId('wordmark');
  assert.equal(await wm.getAttribute('aria-label'), 'Quarterback Cadence home');
  assert.equal(await wm.locator('.wm-qb').evaluate((e) => e.getBoundingClientRect().width <= 1), true, '"Quarterback" is not drawn in the compact rail');
  assert.equal(await wm.locator('.wordmark-text').evaluate((e) => e.scrollWidth <= e.clientWidth + 1), true, 'wordmark not clipped');
  await page.getByTestId('env-badge').filter({ hasText: 'Staging' }).waitFor();
  // 2. Digest: copyable in Details only; no PR-number links in the breadcrumb; numbers beside each title.
  assert.equal(await page.getByTestId('version-timeline').getByText(/sha256:/).count(), 0, 'no digest in Versions');
  assert.equal(await page.locator('.req-state').getByText(/sha256:/).count(), 0, 'no digest in the header');
  const det = page.getByTestId('request-details');
  await det.getByText(/^sha256:[0-9a-f]{64}$/).waitFor();
  await det.getByRole('button', { name: /Copy the v2 digest/ }).waitFor();
  assert.equal(await page.locator('.req-context').getByText(/^#\d+$/).count(), 0, 'no #1 #2 links in the breadcrumb');
  for (const n of ['1', '2']) {
    const row = page.getByTestId('linked-pr').filter({ has: page.locator('.pr-num', { hasText: `#${n}` }) });
    const [t, num] = await Promise.all([row.locator('.pr-title-text').boundingBox(), row.locator('.pr-num').boundingBox()]);
    assert.ok(num.x >= t.x && Math.abs(num.y - t.y) < 40, `#${n} sits beside its title`);
  }
  // 3. Action groups share one right edge; Open review prominent, Re-review secondary; no repeated "Not reviewed" explanation.
  const edges = await page.locator('[data-testid="linked-pr"] .pr-actions').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().right)));
  assert.equal(new Set(edges).size, 1, `action groups end at ${edges}`);
  const pr1 = page.getByTestId('linked-pr').filter({ hasText: '#1' });
  assert.match(await pr1.getByRole('link', { name: 'Open review' }).getAttribute('class'), /btn-primary/);
  assert.doesNotMatch(await pr1.getByRole('button', { name: 'Re-review', exact: true }).getAttribute('class'), /btn-primary/);
  assert.equal(await page.getByText(/Not reviewed yet\./).count(), 0, 'no repeated "Not reviewed" explanation');
  // Long titles wrap without displacing the actions.
  await go(page, `/requests/${ids.long_request_id}`);
  const row = page.getByTestId('linked-pr').first();
  assert.equal(await row.locator('.pr-title-text').evaluate((e) => getComputedStyle(e).whiteSpace), 'normal');
  // 4. C3 (the ID) and stock.py:17 both open the review at C3 and the cited line; advisory status stays visible; help is accessible.
  await go(page, `/requests/${ids.request_id}`);
  const out = page.getByTestId('unresolved-item').first();
  const want = new RegExp(`/reviews/${ids.reviews.current}\\?c=C3&line=stock\\.py%3A17$`);
  assert.match(await out.getByRole('link', { name: /^C3/ }).getAttribute('href'), want);
  assert.match(await out.getByRole('link', { name: 'stock.py:17', exact: true }).getAttribute('href'), want);
  await out.getByText(/advisory/i).first().waitFor();
  const sub = page.getByTestId('unresolved').locator('.section-sub');
  assert.ok((await sub.innerText()).length <= 40, 'short trailing copy');
  const help = page.getByTestId('findings-help');
  await help.locator('summary').click();
  await help.getByText(/Human decisions are yours/).waitFor();
  await help.getByText(/never a pass/i).waitFor();
});

// ---------------------------------------------------------------- KAN-153 phase 3: Overview, lists, Repositories, Settings
const ENV_OR_CODE = /ANTHROPIC_API_KEY|AI_APPROVED|AI_CAP_|sign_in_required|cap_missing|no_api_key|not_approved/;
test('KAN-153 phase 3 overview: what needs attention (in urgency order), where you left off, what changed since the last visit', async (page) => {
  if (REAL) return;
  const ids = await seedStock(page);
  await go(page, '/');
  for (const sel of ['.stat', '.hero', '[data-testid="hero"]', 'canvas', 'main img']) assert.equal(await page.locator(sel).count(), 0, `no ${sel} on Overview`);
  assert.equal(await page.getByTestId('demo-row').count(), 0, 'no sample-demo row in a signed-in workspace');
  const rows = page.getByTestId('attention-row');
  const actions = (await rows.locator('.btn').allInnerTexts()).map((t) => t.trim());
  assert.deepEqual(actions, ['Re-review', 'Open review', 'Review and approve', 'Start review', 'Link pull request']);
  await rows.first().getByText(/New commits: the PR head moved/).waitFor();
  assert.equal(await rows.first().locator('.btn').getAttribute('href'), `/requests/${ids.long_request_id}`);
  assert.equal(await rows.nth(1).locator('.btn').getAttribute('href'), `/reviews/${ids.reviews.current}`, 'Open review goes to the current review');
  // Where you left off: the review opened last comes first; ids only are stored.
  await go(page, `/requests/${ids.request_id}`);
  await go(page, `/reviews/${ids.reviews.current}`);
  await go(page, '/');
  const resume = page.getByTestId('resume-row');
  await resume.first().getByText('Add safety stock without changing unit rounding').waitFor();
  assert.equal(await resume.first().locator('a.att-title').getAttribute('href'), `/reviews/${ids.reviews.current}`);
  const stored = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('cadence.recent.')).map((k) => localStorage.getItem(k)).join(''));
  assert.ok(!/safety|stock/i.test(stored), 'recent list stores paths and times only, never titles');
  // First visit: recent activity. A later session: only events after the previous visit.
  await page.getByTestId('activity').getByRole('heading', { name: 'Recent activity' }).waitFor();
  await page.evaluate(() => {
    const k = Object.keys(localStorage).find((x) => x.startsWith('cadence.lastSeen.'));
    localStorage.setItem(k, new Date(Date.now() - 10 * 3600e3).toISOString());
    sessionStorage.clear();
  });
  await go(page, '/');
  const act = page.getByTestId('activity');
  await act.getByRole('heading', { name: 'Since your last visit' }).waitFor();
  await act.getByText(/Requirements saved: "Warn when a reorder/).waitFor();
  assert.equal(await act.getByText(/Round safety stock up to whole supplier packs" v1 approved/).count(), 0, 'an 18-hour-old event is not "since the last visit" (10 hours ago)');
  await page.reload(); await page.waitForSelector('[data-ready="true"]');
  await act.getByRole('heading', { name: 'Since your last visit' }).waitFor();
  await act.getByText(/Requirements saved: "Warn when a reorder/).waitFor(); // same list for the whole session
  await shot(page, 'kan153-overview');
});

test('KAN-153 phase 3 lists: aligned columns, status as icon + text, one action per row, filters with a filtered-empty state, errors with retry', async (page) => {
  if (REAL) return;
  const ids = await seedStock(page);
  await go(page, '/requests');
  const req = page.getByTestId('request-row');
  assert.equal(await req.count(), 4);
  for (let i = 0; i < 4; i++) {
    assert.equal(await req.nth(i).locator('.t-end a, .t-end button').count(), 1, 'one action per row');
    const st = req.nth(i).getByTestId('request-status');
    assert.equal(await st.locator('svg').count(), 1, 'status has an icon');
    assert.ok((await st.innerText()).trim().length > 3, 'status has text');
  }
  const xs = await req.evaluateAll((els) => els.map((r) => [...r.children].slice(0, -1).map((c) => Math.round(c.getBoundingClientRect().left))));
  for (const x of xs.slice(1)) assert.deepEqual(x, xs[0], 'request columns align');
  await req.filter({ hasText: 'Add safety stock without changing unit rounding' }).getByText('4 of 4 undecided').waitFor();
  await req.filter({ hasText: 'Warn when a reorder' }).getByRole('link', { name: /^Review and approve/ }).waitFor();
  await req.filter({ hasText: 'Round safety stock' }).getByRole('link', { name: /^Link pull request/ }).waitFor();
  // Clicking a row (not on its action) opens the request.
  await req.filter({ hasText: 'Round safety stock' }).click({ position: { x: 640, y: 12 } });
  await page.waitForURL(new RegExp(`/requests/${ids.approved_request_id}$`));
  await go(page, '/requests?filter=retrospective');
  await page.getByTestId('filtered-empty').getByRole('link', { name: 'Show all requests' }).waitFor();
  assert.equal(await page.locator('.pg-filter[aria-current="page"]').innerText().then((t) => t.replace(/\s+/g, ' ').trim()), 'Retrospective 0');
  // Keyboard focus on a row title outlines the whole row.
  await go(page, '/requests');
  await page.keyboard.press('Tab');
  await req.first().locator('.pg-stretch').focus();
  assert.equal(await req.first().evaluate((r) => getComputedStyle(r).outlineStyle), 'solid', 'focused row shows an outline');
  // Error with retry: the header stays, the table area explains.
  let fail = true;
  await page.route('**/api/reviews?limit=200', (r) => (fail ? r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'boom', message: 'The server could not load reviews.' } }) }) : r.continue()));
  await go(page, '/reviews');
  await h1(page).filter({ hasText: 'Reviews' }).waitFor();
  const err = page.getByTestId('list-error');
  await err.getByText('The server could not load reviews.').waitFor();
  fail = false;
  await err.getByRole('button', { name: 'Try again' }).click();
  await page.getByTestId('review-row').first().waitFor();
  page.problems.length = 0; // the 500 above logs a resource error
  // Reviews: each state's next step.
  const rv = page.getByTestId('review-row');
  await rv.filter({ hasText: 'PR head moved' }).getByRole('link', { name: /^Re-review/ }).waitFor();
  assert.equal(await rv.filter({ hasText: 'Superseded' }).getByRole('link', { name: /^Open latest review/ }).getAttribute('href'), `/reviews/${ids.reviews.current}`);
  await rv.filter({ hasText: 'Stale' }).getByText('Not counted (stale)').waitFor();
  await go(page, '/reviews?filter=done');
  await page.getByTestId('filtered-empty').waitFor();
  // Inbox: one row per PR, Open request when linked at this head, filter for unlinked.
  await go(page, '/inbox');
  const ib = page.getByTestId('inbox-row');
  assert.equal(await ib.count(), 2);
  await ib.filter({ hasText: '#2' }).getByRole('link', { name: /^Open request/ }).waitFor();
  await go(page, '/inbox?filter=unlinked');
  await page.getByTestId('filtered-empty').waitFor();
  await shot(page, 'kan153-lists');
});

test('KAN-153 phase 3 repositories: Connected via GitHub (read-only permissions, install link from auth.install_url), Added manually, Removed or revoked', async (page) => {
  if (REAL) return;
  await seedStock(page);
  await page.route('**/api/repos', async (r) => {
    if (r.request().method() !== 'GET') return r.continue();
    const res = await r.fetch(); const j = await res.json();
    j.repos.push({ id: 'repo_revoked0001', full_name: 'octo/old-service', source: 'github-app', status: 'revoked', status_reason: 'The installation no longer grants access.', fixture: false, added_at: new Date().toISOString() });
    await r.fulfill({ response: res, json: j });
  });
  await go(page, '/repositories');
  const perms = await page.getByTestId('repo-permissions').innerText();
  assert.match(perms, /Contents, Metadata, Pull requests: read-only/);
  assert.equal(await page.getByTestId('repos-install').getAttribute('href'), '/auth/github/install');
  for (const t of ['Connected via GitHub', 'Added manually', 'Removed or revoked']) await page.getByRole('heading', { name: t, exact: true }).waitFor();
  const revoked = page.getByTestId('repo-row').filter({ hasText: 'octo/old-service' });
  await revoked.getByTestId('repo-status').filter({ hasText: 'Access revoked' }).waitFor();
  await revoked.getByText('The installation no longer grants access.').waitFor();
  await page.getByTestId('repo-row').filter({ hasText: 'arshad8049/cadence-demo-stock' }).getByTestId('repo-status').filter({ hasText: 'Connected' }).waitFor();
  assert.equal(await page.locator('a[href*="github.com/apps/"]').count(), 0, 'no hardcoded App link');
  await shot(page, 'kan153-repos');
});

// KAN-146 11590 / KAN-131 11591 item 4: a quarantined repository cannot be reconnected during the beta (the Worker
// refuses it, pinned by kan146-q2-reconnect-refusal-pin.test.js). The UI hides the dead-end Reconnect action on both
// paths (GitHub App installations list and records added by name), explains why and offers a working next step.
// Valid reconnects (removed/revoked App repos) and the legacy re-add of a superseded by-name record stay available.
const QUARANTINE_NOTE = 'This repository can’t be reconnected during the beta. Its earlier reviews remain unavailable. Choose another public repository.';
test('KAN-146 11590 reconnect UI: quarantined repos show no Reconnect, an explanation and a next step; valid reconnect and legacy re-add stay', async (page) => {
  if (REAL) return;
  await seedStock(page);
  const at = new Date().toISOString();
  await page.route('**/api/github/installations', (r) => r.fulfill({ json: { fetched_at: at, installations: [{ id: 77, account_login: 'octo', account_type: 'User', suspended: false, repos: [
    { id: 9001, full_name: 'octo/went-private', private: false, connectable: true, connected_repo_id: 'repo_q_app', connected_status: 'quarantined' },
    { id: 9002, full_name: 'octo/removed-one', private: false, connectable: true, connected_repo_id: 'repo_removed1', connected_status: 'removed' },
    { id: 9003, full_name: 'octo/fresh-one', private: false, connectable: true, connected_repo_id: null, connected_status: null },
  ] }] } }));
  await page.route('**/api/repos', async (r) => {
    if (r.request().method() === 'POST') return r.fulfill({ status: 201, json: { repo: { id: 'repo_readd', full_name: 'octo/legacy-tool', source: 'github-public', status: 'active', added_at: at }, notice: 'octo/legacy-tool was added again as a new connection. New reviews work; earlier history for octo/legacy-tool is unavailable because Cadence cannot confirm it belongs to this repository. Nothing was deleted.' } });
    const res = await r.fetch(); const j = await res.json();
    const reason = 'GitHub reports this repository is no longer public.';
    j.repos.push(
      { id: 'repo_q_app', full_name: 'octo/went-private', source: 'github-app', status: 'quarantined', status_reason: reason, fixture: false, added_at: at },
      { id: 'repo_removed1', full_name: 'octo/removed-one', source: 'github-app', status: 'removed', status_reason: 'Removed from the installation.', fixture: false, added_at: at },
      { id: 'repo_q_named', full_name: 'octo/named-private', source: 'github-public', status: 'quarantined', status_reason: reason, fixture: false, added_at: at },
      { id: 'repo_legacy', full_name: 'octo/legacy-tool', source: 'github-public', status: 'superseded', status_reason: null, fixture: false, added_at: at });
    await r.fulfill({ response: res, json: j });
  });
  await go(page, '/repositories');
  const inst = (name) => page.getByTestId('gh-repo-row').filter({ hasText: name });
  await inst('octo/fresh-one').waitFor();
  await shot(page, 'kan146-reconnect-ui');
  // GitHub App installations list: no Reconnect for the quarantined repo; Reconnect stays for a removed one, Connect for a new one.
  assert.equal(await inst('octo/went-private').getByRole('button', { name: 'Reconnect' }).count(), 0, 'installations: quarantined repo offers no Reconnect');
  await inst('octo/went-private').getByTestId('quarantine-note').filter({ hasText: QUARANTINE_NOTE }).waitFor();
  await inst('octo/removed-one').getByRole('button', { name: 'Reconnect' }).waitFor();
  await inst('octo/fresh-one').getByRole('button', { name: 'Connect' }).waitFor();
  // Records: the quarantined App record (Removed or revoked) and the quarantined by-name record both explain and offer the next step.
  for (const name of ['octo/went-private', 'octo/named-private']) {
    const row = page.getByTestId('repo-row').filter({ hasText: name });
    await row.getByTestId('quarantine-note').filter({ hasText: QUARANTINE_NOTE }).waitFor();
    assert.equal(await row.getByRole('button', { name: /Reconnect/ }).count(), 0, `${name}: no Reconnect`);
    await row.getByRole('button', { name: `Remove ${name}` }).waitFor(); // removal still works
    await row.getByRole('button', { name: 'Choose another repository' }).waitFor();
  }
  // The next step works: it moves focus to the add-a-repository field.
  await page.getByTestId('repo-row').filter({ hasText: 'octo/named-private' }).getByRole('button', { name: 'Choose another repository' }).click();
  assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('placeholder')), 'owner/name', 'next step focuses the repository field');
  // A removed App record keeps its own status and no quarantine note.
  assert.equal(await page.getByTestId('repo-row').filter({ hasText: 'octo/removed-one' }).getByTestId('quarantine-note').count(), 0, 'removed: no quarantine note');
  // Legacy re-add stays: the superseded record shows its status without the quarantine note, and adding it again by name shows the server notice.
  const legacy = page.getByTestId('repo-row').filter({ hasText: 'octo/legacy-tool' });
  await legacy.getByTestId('repo-status').filter({ hasText: 'Earlier history unavailable' }).waitFor();
  assert.equal(await legacy.getByTestId('quarantine-note').count(), 0, 'superseded: no quarantine note');
  await page.getByPlaceholder('owner/name').fill('octo/legacy-tool');
  await page.getByRole('button', { name: 'Add repository' }).click();
  await page.locator('.toast').filter({ hasText: 'was added again as a new connection' }).waitFor();
  await shot(page, 'kan146-reconnect-ui-after-readd');
});

// KAN-146 senior 11607 ruling 4: when the Worker answers a read without content it couldn't verify with GitHub
// (partial: true), the page shows one generic notice with a retry; it names and counts nothing, and an empty list
// under it never reads as "nothing here".
const PARTIAL_UI = "Some results can't be shown right now because Cadence couldn't confirm with GitHub that their repositories are still public. This list may be incomplete.";
test('KAN-146 11607 partial results: a generic notice with a retry, no names or counts, and an empty list never reads as zero', async (page) => {
  if (REAL) return;
  await page.context().addCookies([{ name: 'mock_partial', value: 'yes', url: BASE }]);
  await go(page, '/requests');
  const notice = page.locator('[data-partial-notice]');
  await notice.waitFor();
  assert.equal(await notice.getAttribute('role'), 'status');
  const text = (await notice.innerText()).replace(/\s+/g, ' ');
  assert.ok(text.includes(PARTIAL_UI), `generic notice: ${text}`);
  assert.ok(!/\d/.test(text), `the notice counts nothing: ${text}`);
  assert.equal(await page.getByText('No requests yet', { exact: true }).count(), 0, 'an incomplete empty list is not "No requests yet"');
  await page.getByText('Nothing to show right now').waitFor();
  await notice.getByRole('button', { name: 'Try again' }).waitFor();
  await shot(page, 'kan146-partial-notice');
  // Retry reloads the page from the API; once the answer is complete the notice goes away.
  await page.context().clearCookies({ name: 'mock_partial' });
  await notice.getByRole('button', { name: 'Try again' }).click();
  await page.getByText('No requests yet', { exact: true }).waitFor();
  assert.equal(await page.locator('[data-partial-notice]').count(), 0, 'complete answer: no notice');
  // A populated list keeps what was verified and still says it may be incomplete.
  await seedStock(page);
  await page.context().addCookies([{ name: 'mock_partial', value: 'yes', url: BASE }]);
  await go(page, '/requests');
  await page.locator('[data-partial-notice]').waitFor();
  assert.ok(await page.locator('main a[href^="/requests/req_"]').count() > 0, 'verified rows are still listed');
  await go(page, '/reviews');
  await page.locator('[data-partial-notice]').waitFor();
  await go(page, '/');
  await page.locator('[data-partial-notice]').waitFor();
  await page.context().clearCookies({ name: 'mock_partial' });
  await page.assertClean();
});

test('KAN-153 phase 3 settings: Account, Workspace, AI usage and limits, Appearance, Data and privacy; plain reasons, no second theme control', async (page) => {
  if (REAL) return;
  await seedStock(page);
  await go(page, '/settings');
  for (const t of ['Account', 'Workspace', 'AI usage and limits', 'Appearance', 'Data and privacy']) await page.getByRole('heading', { name: t, exact: true }).waitFor();
  await page.getByTestId('settings-account').getByText('octocat').first().waitFor();
  await page.getByTestId('settings-account').getByRole('button', { name: 'Sign out' }).waitFor();
  if (AI_ON) { // signed in with AI on: no reasons, no administrator details; the enabled row instead
    assert.equal(await page.getByTestId('ai-off-reasons').count(), 0);
    assert.equal(await page.getByTestId('ai-admin-details').count(), 0);
    await page.getByText('AI review: enabled (advisory only)').waitFor();
  } else {
    const reasons = await page.getByTestId('ai-off-reasons').innerText();
    assert.match(reasons, /The owner has not approved paid AI usage yet/);
    assert.match(reasons, /Usage limits are not set yet/);
    assert.doesNotMatch(reasons, ENV_OR_CODE, 'plain reasons carry no codes or env names');
    assert.doesNotMatch(reasons, /guest workspace/i, 'a signed-in user is not told to sign in');
    assert.equal(await page.getByTestId('ai-admin-details').evaluate((d) => d.open), false, 'administrator details collapsed');
  }
  assert.match(await page.getByTestId('theme-state').innerText(), /^Dark\. Change it from the account menu, or press T\.$/);
  assert.equal(await page.locator('[data-theme-toggle]').count(), 1, 'the only theme control is the account-menu item');
  const privacy = page.getByTestId('settings-privacy');
  await privacy.getByText('Kept in a signed-in workspace until you reset it.').first().waitFor(); // KAN-146 legal v1.0: no "Proposed"
  assert.doesNotMatch(await privacy.innerText(), /proposed|\(draft\)/i);
  assert.equal(await privacy.getByRole('link', { name: 'Privacy notice', exact: true }).getAttribute('href'), '/legal/privacy.html');
  assert.equal(await privacy.getByRole('link', { name: 'Terms', exact: true }).getAttribute('href'), '/legal/terms.html');
  await page.getByRole('button', { name: 'Reset this workspace' }).click();
  const dlg = page.getByRole('dialog');
  assert.equal(await dlg.getByRole('button', { name: 'Reset workspace' }).isDisabled(), true, 'typed confirmation required');
  await page.keyboard.press('Escape');
  await shot(page, 'kan153-settings');
});

test('KAN-153 phase 3 copy: no marketing words or uppercase micro-headings on the redesigned pages', async (page) => {
  if (REAL) return;
  await seedStock(page);
  const BANNED = /\b(unleash|empower|supercharge|elevate|seamless|game-changing|cutting-edge|revolutionary|intelligent insights|unlock your potential)\b/i;
  for (const p of ['/', '/requests', '/reviews', '/inbox', '/repositories', '/settings', '/import']) {
    await go(page, p);
    const txt = await page.locator('main').innerText();
    assert.doesNotMatch(txt, BANNED, `${p}: marketing copy`);
    const upper = await page.locator('main h2, main h3, main .t-head span').evaluateAll((els) => els.filter((e) => getComputedStyle(e).textTransform === 'uppercase' || (e.textContent.trim().length > 3 && e.textContent === e.textContent.toUpperCase() && /[A-Z]/.test(e.textContent))).map((e) => e.textContent));
    assert.deepEqual(upper, [], `${p}: uppercase headings`);
  }
});

// ---------------------------------------------------------------- KAN-153 senior 11212 polish
const reviewTarget = (ids) => new RegExp(`/reviews/${ids.reviews.current}\\?c=C3&line=stock\\.py%3A17$`);
async function c3AndLineShown(page) {
  await page.waitForFunction(() => document.querySelector('#crit-C3').classList.contains('is-current'));
  await page.waitForFunction(() => { const el = document.getElementById('L-stock_py-17'); if (!el) return false; const r = el.getBoundingClientRect(); return el.classList.contains('is-target') && r.top >= 0 && r.bottom <= window.innerHeight; });
}

test('KAN-153 senior 11212: each outstanding finding has an explicit "View finding" action to the review at the criterion and cited line; C3 and path links still work', async (page) => {
  if (REAL) return;
  const ids = await seedStock(page);
  await go(page, `/requests/${ids.request_id}`);
  const out = page.getByTestId('unresolved-item').filter({ has: page.locator('.crit-id', { hasText: 'C3' }) }).first();
  const view = out.getByRole('link', { name: /^View finding C3.*stock\.py:17/ });
  assert.equal((await view.innerText()).trim(), 'View finding');
  assert.match(await view.getAttribute('href'), reviewTarget(ids));
  assert.match(await out.getByRole('link', { name: /^C3:/ }).getAttribute('href'), reviewTarget(ids));
  assert.match(await out.getByRole('link', { name: 'stock.py:17', exact: true }).getAttribute('href'), reviewTarget(ids));
  // Keyboard: focus the action and press Enter.
  await view.focus();
  await page.keyboard.press('Enter');
  await page.waitForURL(reviewTarget(ids));
  await page.waitForSelector('[data-ready="true"]');
  await c3AndLineShown(page);
});

test('KAN-153 senior 11212: a review opened without a deep link shows "Next unresolved: C3 · stock.py:17"; Enter and U focus the criterion and show its line; Esc returns focus', async (page) => {
  if (REAL) return;
  const ids = await seedStock(page);
  await go(page, `/reviews/${ids.reviews.current}`);
  const jump = page.getByTestId('next-unresolved');
  await jump.waitFor();
  assert.match((await jump.innerText()).replace(/\s+/g, ' '), /Next unresolved: C3 · stock\.py:17/);
  const btn = jump.getByRole('button', { name: /Jump to C3/ });
  // Opening the page does not move the selection or focus by itself.
  await page.waitForTimeout(200);
  assert.equal(await page.locator('.crit-card.is-current').count(), 0, 'nothing selected until asked');
  assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.closest('.crit-card') ? 'card' : 'other'), 'other');
  // The jump sits next to the criteria header.
  const [head, jb] = await Promise.all([page.locator('.review-criteria .panel-head').boundingBox(), jump.boundingBox()]);
  assert.ok(jb.y < head.y + head.height + 60, 'jump near the criteria header');
  await btn.focus();
  await page.keyboard.press('Enter');
  await c3AndLineShown(page);
  assert.equal(await page.evaluate(() => document.activeElement === document.querySelector('#crit-C3 .crit-head')), true, 'focus on the C3 header');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => !!document.activeElement.closest('[data-testid="next-unresolved"]')), true, 'Esc returns focus to the jump');
  // U does the same from anywhere on the page.
  await page.evaluate(() => { document.querySelectorAll('.is-current').forEach((x) => x.classList.remove('is-current')); document.querySelectorAll('.is-target').forEach((x) => x.classList.remove('is-target')); document.activeElement.blur(); });
  await page.keyboard.press('u');
  await c3AndLineShown(page);
  assert.equal(await page.evaluate(() => document.activeElement === document.querySelector('#crit-C3 .crit-head')), true, 'U focuses C3');
  // Documented in the ? overlay.
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('?');
  const dlg = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await dlg.getByText('Next unresolved criterion').waitFor();
  assert.equal(await dlg.locator('kbd', { hasText: /^U$/ }).count(), 1);
});

test('KAN-153 senior 11212: no "Next unresolved" jump when nothing is unresolved; it hides once the last one is decided', async (page) => {
  if (REAL) return;
  const ids = await seedStock(page);
  await go(page, `/reviews/${ids.reviews.current}`);
  const jump = page.getByTestId('next-unresolved');
  await jump.waitFor();
  // Decide C3 in the page: the jump goes away without a reload.
  const c3 = page.locator('#crit-C3');
  await c3.getByRole('radio', { name: 'Supported' }).check();
  await c3.locator('textarea').fill('safety_units added in reorder_report().');
  await c3.getByRole('button', { name: 'Save decision' }).click();
  await c3.locator('.dec-status.is-saved').waitFor();
  const rv = await apiJson(page, 'GET', `/api/reviews/${ids.reviews.current}`);
  const left = await jump.isVisible() ? (await jump.innerText()) : '';
  // Decide whatever is still unresolved (if anything) through the API, then reload.
  for (const it of ((rv.review || rv).items || [])) {
    if (it.criterion_id !== 'C3') await apiJson(page, 'PUT', `/api/reviews/${ids.reviews.current}/items/${it.criterion_id}`, { state: 'supported', note: 'checked by hand' });
  }
  if (!/C\d/.test(left)) assert.equal(await jump.isVisible(), false, 'hidden once C3 is decided');
  await go(page, `/reviews/${ids.reviews.current}`);
  await page.locator('#crit-C1').waitFor();
  assert.equal(await page.getByTestId('next-unresolved').isVisible(), false, 'no jump when all criteria are resolved');
  assert.equal((await page.getByTestId('next-unresolved').innerText().catch(() => '')).trim(), '', 'nothing announced');
  await page.keyboard.press('u');
  assert.equal(await page.locator('.crit-card.is-current').count(), 0, 'U does nothing when nothing is unresolved');
});

test('KAN-153 senior 11212: an explicit deep link is honoured and never overridden by the unresolved jump', async (page) => {
  if (REAL) return;
  const ids = await seedStock(page);
  await go(page, `/reviews/${ids.reviews.current}?c=C2`);
  await page.waitForFunction(() => document.querySelector('#crit-C2').classList.contains('is-current'));
  await page.waitForTimeout(400);
  assert.equal(await page.locator('#crit-C3').evaluate((e) => e.classList.contains('is-current')), false, 'C3 not selected');
  assert.equal(await page.locator('#L-stock_py-17').evaluate((e) => e.classList.contains('is-target')), false);
  assert.equal(await page.getByTestId('next-unresolved').count(), 0, 'no jump control on a deep link');
  assert.equal(await page.evaluate(() => !!(document.activeElement && document.activeElement.closest('#crit-C3'))), false, 'focus not moved to C3');
});

test('KAN-153 senior 11212: Inbox loading shows skeleton rows, like the other lists', async (page) => {
  if (REAL) return;
  await seedStock(page);
  await page.route('**/api/inbox**', async (r) => { await new Promise((res) => setTimeout(res, 700)); await r.continue(); });
  await page.goto(BASE + '/inbox');
  await page.locator('main .sk-rows').waitFor({ timeout: 2000 });
  assert.equal(await page.locator('main .sk-page').count(), 0, 'not the page skeleton');
  await page.waitForSelector('[data-ready="true"]');
});

test('390px KAN-153 senior 11212: no empty band under the phone top bar on short pages', async (page) => {
  if (REAL) return;
  await seedStock(page);
  for (const p of ['/requests', '/reviews', '/inbox', '/settings', '/repositories', '/']) {
    await go(page, p);
    const gap = await page.evaluate(() => {
      const bar = document.querySelector('.topbar').getBoundingClientRect();
      const first = document.querySelector('main').firstElementChild;
      return Math.round(first.getBoundingClientRect().top - bar.bottom);
    });
    assert.ok(gap <= 24, `${p}: first content ${gap}px under the top bar`);
  }
});

test('KAN-153 senior 11212: Settings "GitHub access" states the truth per mode (guest: no GitHub access; signed in: login, connected public repos via the installation, no private repos)', async (page) => {
  if (REAL) return;
  const STALE = /Public REST API|shared rate limit|Private repos arrive with sign-in|Public, unauthenticated/;
  const row = () => page.locator('.limit-row').filter({ has: page.locator('.limit-title', { hasText: /^GitHub access$/ }) });
  if (SIGNED_IN) await mockAuth(page, 'on'); // 11212 matrix: the guest half pins a guest workspace in signed-in runs
  await go(page, '/settings');
  assert.equal((await row().getByTestId('github-access').innerText()).trim(), 'Guest demo — no GitHub access');
  assert.doesNotMatch(await page.locator('main').innerText(), STALE);
  await mockAuth(page, 'signed_in');
  await go(page, '/settings');
  const login = (await apiJson(page, 'GET', '/api/session')).user.login;
  assert.equal((await row().getByTestId('github-access').innerText()).trim(), `Signed in as ${login}`);
  await row().getByText('Reads connected public repos with your GitHub App installation; private repos not supported.').waitFor();
  assert.doesNotMatch(await page.locator('main').innerText(), STALE);
});

// ---------------------------------------------------------------- KAN-153 senior 11212
test('KAN-153 11212 AI states: guest sees the sign-in notice; signed-in with AI off sees the limits notice (no sign-in text); signed-in with AI on gets Run AI review and no notice', async (page) => {
  if (REAL) return;
  const ids = await seedStock(page); // signed-in workspace
  const rev = `/reviews/${ids.reviews.current}`;
  await mockAi(page, { enabled: false });
  await go(page, rev);
  await page.getByTestId('ai-notice').getByText(AI_LIMITS).waitFor();
  assert.equal(await page.getByText(/Sign in with GitHub to (run|use) AI review/).count(), 0, 'no sign-in text for a signed-in user');
  assert.equal(await page.getByRole('button', { name: /Run AI review/ }).count(), 0);
  const off = await apiJson(page, 'GET', '/api/ai');
  assert.equal(off.ai.reasons.some((r) => r.code === 'sign_in_required'), false);
  await mockAi(page, { enabled: true });
  await go(page, rev);
  assert.equal(await page.getByTestId('ai-notice').count(), 0);
  await page.getByTestId('ai-done-once').waitFor(); // KAN-139 11350: a completed run has no re-run button
  await page.getByTestId('ai-caps').waitFor();
  await mockAi(page, { enabled: false });
  // Guest: the switch never enables AI.
  await page.context().addCookies([{ name: 'mock_auth', value: 'on', url: BASE }]);
  await go(page, '/');
  await mockAi(page, { enabled: true });
  const g = await apiJson(page, 'GET', '/api/ai');
  assert.equal(g.ai.enabled, false);
  assert.ok(g.ai.reasons.some((r) => r.code === 'sign_in_required'));
  await mockAi(page, { enabled: false });
});

test('KAN-153 11212 onboarding (signed in): Overview leads to connecting or opening a repository, never to demo data', async (page) => {
  if (REAL) return;
  await mockAuth(page, 'signed_in');
  await go(page, '/');
  assert.equal(await page.getByRole('button', { name: 'Load sample demo' }).count(), 0, 'no demo loader for a signed-in user');
  const connect = page.getByTestId('connect-repo');
  await connect.getByRole('link', { name: /Install the GitHub App/ }).waitFor();
  await connect.getByRole('link', { name: /Repositories/ }).first().waitFor();
  await connect.getByRole('link', { name: /Repositories/ }).first().click();
  await page.waitForURL(BASE + '/repositories');
  const { requests = [] } = await apiJson(page, 'GET', '/api/requests');
  assert.equal(requests.length, 0, 'no demo data was loaded');
  assert.equal((await apiJson(page, 'GET', '/api/repos')).repos.some((r) => r.fixture), false, 'no fixture repository');
});

// ---------------------------------------------------------------- KAN-131 senior 11213: needs-human-review on the integrated redesign
// #81 (KAN-143 C4 gate) + #82 (KAN-153 redesign): needs-human-review stays distinct from at-risk AND from passed on the
// redesigned review page (compact criterion row + AI evidence row), the request page's outstanding findings, the
// Reviews list / Overview counts and the hand-off preview. Counting rule (documented in CONTRACT.md): Overview and list
// "outstanding" count human decisions only, so a needs-human-review criterion counts as undecided (needs attention),
// never as a gap, at-risk or passed; on the request page it is one of the outstanding findings, labelled
// "Needs human review". Mock {gate:true} only; no model is called.
const NHR = 'Needs human review';
const NHR_STATUS_LINE = 'Status: needs human review (model said at-risk; the diff shows renames/updated expectations only)';
async function gatedRun(page) {
  await mockAuth(page, 'signed_in'); // AI runs only for signed-in users (KAN-153 11212), in every mode
  await openSeededReview(page);
  const reviewId = page.url().match(/\/reviews\/(rev_[^?#/]+)/)[1];
  const before = { meta: await page.locator('.review-meta').innerText(), states: await page.getByTestId('criterion-card').evaluateAll((els) => els.map((e) => e.dataset.state)) };
  await mockAi(page, { enabled: true, gate: true });
  await page.reload(); await page.waitForSelector('[data-ready="true"]');
  await page.getByRole('button', { name: 'Run AI review' }).click();
  await page.getByTestId('criterion-card').nth(2).locator('[data-evidence="ai"]').getByText(NHR, { exact: true }).waitFor();
  return { reviewId, before };
}

test('11213 review page: the compact criterion row and the AI row read "Needs human review" (icon + text), with the reason, the separate other-evidence line and "Model said: at-risk"; never at-risk, never passed', async (page) => {
  if (REAL) return;
  const { before } = await gatedRun(page);
  const card = page.getByTestId('criterion-card').nth(2);
  // Compact row (card header summary): its own label with an icon, not "AI: at risk" and not "AI: no evidence of violation".
  const sum = card.locator('.crit-summary');
  const st = sum.locator('.status').filter({ hasText: 'AI: needs human review' });
  await st.waitFor();
  assert.match(await st.getAttribute('class'), /status-warn/);
  assert.equal(await st.locator('svg').count(), 1, 'icon + text, not colour alone');
  assert.equal(await sum.getByText('AI: at risk').count(), 0);
  assert.equal(await sum.getByText(/no evidence of violation/).count(), 0, 'never shown as a pass-like "no evidence"');
  // KAN-143 slice A: the fixture's test.skip is also a deterministic test check on C3 (its own label); the AI status is never danger.
  assert.equal(await sum.locator('.status-danger').filter({ hasText: /^AI/ }).count(), 0);
  await sum.getByText('1 test check').waitFor();
  // C2 (a real at-risk) keeps its own label, so the two stay distinguishable side by side.
  await page.getByTestId('criterion-card').nth(1).locator('.crit-summary').getByText('AI: at risk').waitFor();
  // AI evidence row.
  const row = card.locator('[data-evidence="ai"]');
  const pillEl = row.locator('.pill').filter({ hasText: NHR }).first();
  assert.match(await pillEl.getAttribute('class'), /pill-warn/);
  assert.equal(await pillEl.locator('svg').count(), 1, 'the pill carries an icon');
  assert.equal(await row.locator('.pill-danger').count(), 0);
  assert.match(await row.getByTestId('ai-gate').innerText(), /^The model reported a removed test, but the diff shows renames\/updated expectations only\./);
  assert.equal((await row.getByTestId('ai-model-said').innerText()).trim(), 'Model said: at-risk');
  // 11211: lost coverage elsewhere is its own line, a sibling of the gate reason — not inside it, not the finding's evidence.
  const other = row.getByTestId('ai-gate-other');
  assert.match(await other.innerText(), /^Also in this diff \(not tied to this finding\): test\/invoice\.test\.js:5 /);
  assert.equal(await row.getByTestId('ai-gate').locator('[data-testid="ai-gate-other"]').count(), 0);
  assert.doesNotMatch(await row.getByTestId('ai-gate').innerText(), /invoice\.test\.js:5|Evidence:/);
  // Never passed: decisions and coverage are exactly what they were before the AI run.
  assert.equal(await card.getAttribute('data-state'), 'open');
  assert.deepEqual(await page.getByTestId('criterion-card').evaluateAll((els) => els.map((e) => e.dataset.state)), before.states);
  assert.equal(await page.locator('.review-meta').innerText(), before.meta, 'coverage unchanged');
  assert.equal(await card.locator('.crit-state').getByText('Supported').count(), 0);
  await card.evaluate((c) => c.scrollIntoView({ block: 'start' }));
  await page.locator('.toast').first().waitFor({ state: 'detached', timeout: 10000 }).catch(() => {});
  await shot(page, 'integ-nhr');
  await mockAi(page, { enabled: false });
});

test('11213 hand-off preview from the needs-human-review AI row states its status and asks to verify coverage first', async (page) => {
  if (REAL) return;
  await gatedRun(page);
  const row = page.getByTestId('criterion-card').nth(2).locator('[data-evidence="ai"]');
  await row.locator('.ai-result > .finding-foot').getByRole('button', { name: HANDOFF }).click();
  const dlg = page.getByRole('dialog', { name: HANDOFF });
  await dlg.waitFor();
  const text = await dlg.getByRole('textbox', { name: 'Hand-off text' }).inputValue();
  const lines = text.split('\n');
  assert.ok(lines.includes(NHR_STATUS_LINE), text);
  assert.ok(lines.includes('Before changing anything, verify whether test coverage was actually lost. If it was not, stop and say so; change nothing.'));
  assert.ok(text.includes('Criterion: C3'));
  assert.ok(!text.includes('invoice.test.js:5') && !text.includes('adds shipping after tax'), 'other evidence is not part of this finding');
  // The at-risk C2 brief has no status line.
  await page.keyboard.press('Escape'); await dlg.waitFor({ state: 'detached' });
  await page.getByTestId('criterion-card').nth(1).locator('[data-evidence="ai"] .ai-result > .finding-foot').getByRole('button', { name: HANDOFF }).click();
  await dlg.waitFor();
  assert.doesNotMatch(await dlg.getByRole('textbox', { name: 'Hand-off text' }).inputValue(), /^Status: /m);
  await page.keyboard.press('Escape');
  await mockAi(page, { enabled: false });
});

test('11213 request page: the outstanding list labels the gated finding "Needs human review" with "Model said: at-risk" and a "View finding" link; at-risk rows stay unlabelled; lists and Overview count it as undecided only', async (page) => {
  if (REAL) return;
  const { reviewId } = await gatedRun(page);
  const full = await apiJson(page, 'GET', `/api/reviews/${reviewId}`);
  const reqId = full.request.id;
  // Counts on the lists before we look: what the Reviews list and Overview show for this review/request.
  await go(page, `/requests/${reqId}`);
  const items = page.getByTestId('unresolved').getByTestId('unresolved-item');
  const nhr = items.filter({ hasText: NHR });
  assert.equal(await nhr.count(), 1, 'exactly the gated finding');
  const label = nhr.locator('.status').filter({ hasText: NHR });
  assert.match(await label.getAttribute('class'), /status-warn/);
  assert.equal(await label.locator('svg').count(), 1);
  await nhr.getByText('Model said: at-risk').waitFor();
  const view = nhr.getByTestId('view-finding');
  assert.equal((await view.innerText()).trim(), 'View finding');
  assert.match(await view.getAttribute('href'), new RegExp(`^/reviews/${reviewId}\\?c=C3$`));
  assert.match(await nhr.getByRole('link', { name: /^C3/ }).getAttribute('href'), new RegExp(`/reviews/${reviewId}\\?c=C3`));
  // The at-risk AI finding (C2) has no such label; nothing anywhere says this finding passed.
  const c2 = items.filter({ has: page.locator('.crit-id', { hasText: 'C2' }) }).filter({ hasText: 'AI finding (advisory)' });
  assert.ok(await c2.count() >= 1);
  assert.equal(await c2.filter({ hasText: NHR }).count(), 0);
  assert.doesNotMatch(await page.getByTestId('unresolved').innerText(), /\bpassed\b|Supported/);
  await nhr.evaluate((li) => li.scrollIntoView({ block: 'center' }));
  await shot(page, 'integ-nhr-request');
  // It counts among the outstanding findings on the criterion note.
  const total = await items.count();
  assert.ok(total >= 2);
  // View finding opens the review at C3.
  await view.click();
  await page.waitForURL(new RegExp(`/reviews/${reviewId}\\?c=C3`));
  await page.waitForSelector('[data-ready="true"]');
  // Reviews list: outstanding = human decisions; the gated criterion is undecided, never a gap and never decided.
  const counts = full.review.items.reduce((a, i) => { const s = (i.human && i.human.state) || 'open'; a[s] = (a[s] || 0) + 1; return a; }, {});
  await go(page, '/reviews');
  const rrow = page.getByTestId('review-row').filter({ has: page.locator(`a[href="/reviews/${reviewId}"]`) });
  const cell = await rrow.locator('.t-cell').nth(2).innerText();
  assert.match(cell, new RegExp(`${counts.open} of ${full.review.items.length} undecided|${counts.open} undecided`));
  assert.doesNotMatch(cell, /All criteria decided/);
  // Overview: the request needs attention (undecided criteria), with no at-risk wording from the gated finding.
  await go(page, '/');
  const att = page.getByTestId('attention-row').filter({ hasText: full.request.title }).first();
  await att.waitFor();
  assert.doesNotMatch(await att.innerText(), /at-risk|at risk|needs human review/i);
  await mockAi(page, { enabled: false });
});


test('11213 + 11212: "Next unresolved" counts an open criterion whose only outstanding finding is needs-human-review (needs attention), and drops it once a person decides it', async (page) => {
  if (REAL) return;
  const { reviewId } = await gatedRun(page);
  // Isolate C3: no rule hint on it, C1/C2 decided, so the gated AI finding is the only thing that can make C3 unresolved.
  const shape = (variant) => async (route) => {
    const res = await route.fetch(); const j = await res.json();
    // KAN-143 slice A: the deterministic test check on C3 is removed too, so only the gated AI finding can make C3 unresolved.
    j.review.findings = (j.review.findings || []).filter((f) => !(f.kind === 'rule' && f.criterion_id === 'C3') && !(f.kind === 'check') && !(f.kind === 'ai' && f.criterion_id !== 'C3'));
    if (variant === 'no-nhr') j.review.findings = j.review.findings.filter((f) => !(f.criterion_id === 'C3' && f.status === 'needs-human-review'));
    for (const it of j.review.items) {
      if (it.criterion_id !== 'C3') it.human = { ...(it.human || {}), state: 'supported', note: 'checked' };
      else if (variant === 'decided') it.human = { ...(it.human || {}), state: 'not-applicable', note: 'coverage checked by hand' };
    }
    await route.fulfill({ response: res, json: j });
  };
  const url = `**/api/reviews/${reviewId}`;
  const jump = page.getByTestId('next-unresolved');
  await page.route(url, shape('nhr'));
  await go(page, `/reviews/${reviewId}`);
  assert.equal(await page.getByTestId('criterion-card').nth(2).locator('.crit-summary').getByText('AI: needs human review').count(), 1);
  await jump.waitFor();
  assert.match((await jump.innerText()).replace(/\s+/g, ' '), /^Next unresolved: C3\b/);
  await page.unroute(url);
  // Control: the same review without the gated finding has nothing unresolved, so it was the gated finding that counted.
  await page.route(url, shape('no-nhr'));
  await go(page, `/reviews/${reviewId}`);
  assert.equal(await jump.isVisible(), false, 'no jump without the needs-human-review finding');
  await page.unroute(url);
  // A human decision settles it: needs-human-review never blocks or overrides the person's call.
  await page.route(url, shape('decided'));
  await go(page, `/reviews/${reviewId}`);
  assert.equal(await jump.isVisible(), false, 'decided criterion is not unresolved');
  await page.unroute(url);
  await mockAi(page, { enabled: false });
});


// ---------------------------------------------------------------- KAN-131 senior 11217 prep: duplicate test names through the UI
// Senior 11216 repro ('handles empty input' renamed in invoice, skipped in math), gated by the Worker's real modules inside the mock
// ({gate:'dup', claim}). Review page, request page, hand-off preview and both exports, per claim.
const DUPN = 'handles empty input';
async function dupRun(page, claim) {
  await mockAuth(page, 'signed_in');
  await openSeededReview(page);
  const reviewId = page.url().match(/\/reviews\/(rev_[^?#/]+)/)[1];
  await mockAi(page, { enabled: true, gate: 'dup', claim });
  await page.reload(); await page.waitForSelector('[data-ready="true"]');
  await page.getByRole('button', { name: 'Run AI review' }).click();
  await page.getByTestId('criterion-card').nth(1).locator('[data-evidence="ai"]').getByText('at-risk').first().waitFor();
  const card = page.getByTestId('criterion-card').nth(2);
  return { reviewId, card, row: card.locator('[data-evidence="ai"]') };
}
async function exportsOf(page, reviewId) {
  const text = await page.evaluate(async (id) => (await fetch(`/api/reviews/${id}/export`)).text(), reviewId);
  const json = await apiJson(page, 'GET', `/api/reviews/${reviewId}/export.json`);
  const RR = await import(require('node:url').pathToFileURL(path.join(__dirname, '..', 'worker', 'rereview.js')).href);
  assert.equal((await RR.verifyExportText(text)).ok, true, 'text export digest verifies');
  assert.equal((await RR.verifyExportJson(json)).ok, true, 'JSON export digest verifies');
  return { text, c3: json.criteria.find((k) => k.id === 'C3').ai };
}
async function briefFrom(page, row) {
  await row.locator('.ai-result > .finding-foot').getByRole('button', { name: HANDOFF }).click();
  const dlg = page.getByRole('dialog', { name: HANDOFF });
  await dlg.waitFor();
  const t = await dlg.getByRole('textbox', { name: 'Hand-off text' }).inputValue();
  await page.keyboard.press('Escape'); await dlg.waitFor({ state: 'detached' });
  return t;
}

test('11216 dup (UI): invoice claim citing test/invoice.test.js:13 -> needs human review; the math skip shows only as separate other evidence on the review page, request page, hand-off (status line, no math) and both exports', async (page) => {
  if (REAL) return;
  const { reviewId, card, row } = await dupRun(page, 'invoice');
  await card.locator('.crit-summary').getByText('AI: needs human review').waitFor();
  assert.equal(await card.locator('.crit-summary').getByText('AI: at risk').count(), 0);
  await row.locator('.pill').filter({ hasText: 'Needs human review' }).first().waitFor();
  assert.match(await row.getByTestId('ai-gate').innerText(), /renames\/updated expectations only/);
  assert.doesNotMatch(await row.getByTestId('ai-gate').innerText(), /math\.test\.js|Evidence:/);
  assert.match(await row.getByTestId('ai-gate-other').innerText(), new RegExp(`^Also in this diff \\(not tied to this finding\\): test/math\\.test\\.js:14 test\\.skip on existing test '${DUPN}'`));
  assert.equal((await row.getByTestId('ai-model-said').innerText()).trim(), 'Model said: at-risk');
  await shot(page, 'integ-dup-invoice');
  const brief = await briefFrom(page, row);
  assert.ok(brief.split('\n').includes('Status: needs human review (model said at-risk; the diff shows renames/updated expectations only)'), brief);
  assert.doesNotMatch(brief, /math\.test\.js/);
  const { text, c3 } = await exportsOf(page, reviewId);
  assert.equal(c3.status, 'needs-human-review');
  assert.deepEqual(c3.gate.evidence, []);
  assert.deepEqual(c3.gate.other_evidence.map((e) => `${e.file}:${e.line}`), ['test/math.test.js:14']);
  assert.ok(text.includes('      also in this diff (not tied to this finding): test/math.test.js:14 '));
  assert.ok(!text.includes('      evidence: test/math.test.js:14'));
  // Request page: labelled distinctly, with View finding; math stays out of this row's location.
  const full = await apiJson(page, 'GET', `/api/reviews/${reviewId}`);
  await go(page, `/requests/${full.request.id}`);
  const nhr = page.getByTestId('unresolved-item').filter({ hasText: 'Needs human review' });
  assert.equal(await nhr.count(), 1);
  await nhr.getByText('Model said: at-risk').waitFor();
  assert.match(await nhr.getByTestId('view-finding').getAttribute('href'), new RegExp(`/reviews/${reviewId}\\?c=C3&line=test%2Finvoice\\.test\\.js%3A13$`));
  assert.doesNotMatch(await nhr.innerText(), /math\.test\.js/);
  await mockAi(page, { enabled: false });
});

test('11216 dup (UI): the same name citing test/math.test.js:14 -> at-risk with the math evidence (no other-evidence line, no needs-human-review anywhere, no hand-off status line); exports say kept at-risk', async (page) => {
  if (REAL) return;
  const { reviewId, card, row } = await dupRun(page, 'math');
  await card.locator('.crit-summary').getByText('AI: at risk').waitFor();
  assert.equal(await card.locator('.crit-summary').getByText('AI: needs human review').count(), 0);
  assert.equal(await row.locator('.pill').filter({ hasText: 'Needs human review' }).count(), 0);
  assert.match(await row.getByTestId('ai-gate').innerText(), new RegExp(`Evidence: test/math\\.test\\.js:14 test\\.skip on existing test '${DUPN}'`));
  assert.equal(await row.getByTestId('ai-gate-other').count(), 0);
  assert.doesNotMatch(await briefFrom(page, row), /^Status: /m);
  const { text, c3 } = await exportsOf(page, reviewId);
  assert.equal(c3.status, 'at-risk');
  assert.deepEqual(c3.gate.evidence.map((e) => `${e.file}:${e.line}`), ['test/math.test.js:14']);
  assert.ok(text.includes('    Cadence test check: kept at-risk — '));
  assert.ok(!/needs-human-review|\[needs human review/.test(text));
  const full = await apiJson(page, 'GET', `/api/reviews/${reviewId}`);
  await go(page, `/requests/${full.request.id}`);
  assert.equal(await page.getByTestId('unresolved-item').filter({ hasText: 'Needs human review' }).count(), 0);
  await mockAi(page, { enabled: false });
});

test('11216 dup (UI): no citation -> needs human review (ambiguous name); math listed separately; hand-off names the ambiguity; exports keep it distinct', async (page) => {
  if (REAL) return;
  const { reviewId, card, row } = await dupRun(page, 'none');
  await card.locator('.crit-summary').getByText('AI: needs human review').waitFor();
  assert.match(await row.getByTestId('ai-gate').innerText(), /more than one test in this diff has, and cited no line inside a changed test/);
  assert.match(await row.getByTestId('ai-gate-other').innerText(), /test\/math\.test\.js:14/);
  const brief = await briefFrom(page, row);
  assert.ok(brief.split('\n').includes('Status: needs human review (model said at-risk; the diff shows a name shared by more than one test, and no cited line inside a changed test)'), brief);
  assert.doesNotMatch(brief, /math\.test\.js/);
  const { text, c3 } = await exportsOf(page, reviewId);
  assert.equal(c3.status, 'needs-human-review');
  assert.equal(c3.gate.reason, 'ambiguous');
  assert.ok(text.includes('      also in this diff (not tied to this finding): test/math.test.js:14 '));
  await mockAi(page, { enabled: false });
});

// KAN-139 senior 11350 (mock): POST /api/reviews is idempotent for the same current review, and a completed AI run
// is never re-run. Same assertions in all four modes (signed in through the mock cookie).
test('KAN-139 11350: Start another review on an unchanged head opens the same review with decisions kept; after one AI run there is no re-run and a repeat returns the same run', async (page) => {
  if (REAL) return;
  await mockAuth(page, 'signed_in');
  await openSeededReview(page);
  const reviewId = page.url().match(/\/reviews\/(rev_[^?#/]+)/)[1];
  const rv = (await apiJson(page, 'GET', `/api/reviews/${reviewId}`)).review;
  await apiJson(page, 'PUT', `/api/reviews/${reviewId}/items/C1`, { state: 'supported', note: 'Checked the shipping rule by hand.' });
  await go(page, `/requests/${rv.request_id}`);
  const pr = page.getByTestId('linked-pr').first();
  await pr.getByRole('button', { name: 'More actions' }).click();
  await pr.getByRole('menuitem', { name: 'Start another review' }).click();
  await page.locator('.toast').filter({ hasText: 'This PR head already has a review' }).waitFor();
  await page.waitForURL((u) => u.pathname.endsWith(`/reviews/${reviewId}`));
  await page.waitForSelector('[data-ready="true"]');
  assert.equal(await page.getByTestId('criterion-card').first().getAttribute('data-state'), 'supported', 'the decision is kept');
  const repeat = await apiStatus(page, 'POST', '/api/reviews', { request_id: rv.request_id, link_id: rv.link_id });
  assert.equal(repeat.status, 200);
  assert.equal(repeat.json.created, false);
  assert.equal(repeat.json.review.id, reviewId);
  assert.equal((await apiJson(page, 'GET', '/api/reviews')).reviews.filter((x) => x.link_id === rv.link_id).length, 1, 'no second review');
  await mockAi(page, { enabled: true });
  await page.reload(); await page.waitForSelector('[data-ready="true"]');
  await page.getByRole('button', { name: 'Run AI review' }).click();
  await page.getByTestId('ai-done-once').waitFor();
  assert.equal(await page.getByRole('button', { name: /(Re-run|Run|Retry) AI review/ }).count(), 0, 'no re-run of a completed AI review');
  const runId = (await apiJson(page, 'GET', `/api/reviews/${reviewId}`)).review.ai.run_id;
  const again = await apiStatus(page, 'POST', `/api/reviews/${reviewId}/ai`);
  assert.equal(again.status, 200);
  assert.equal(again.json.ai_reused, true);
  assert.equal(again.json.review.ai.run_id, runId, 'the same run, no new one');
  await mockAi(page, { enabled: false });
});

// KAN-140 senior 11375 (mock): a done AI record without a run id is incomplete: no "done once" note, never reused, and an
// explicit Rerun AI review button sends rerun_incomplete (normal caps). Same assertions in all four modes.
test('KAN-140 11375: an AI result without a run id reads as incomplete; Rerun AI review runs it explicitly and then it is done once', async (page) => {
  if (REAL) return;
  await mockAuth(page, 'signed_in');
  await openSeededReview(page);
  const reviewId = page.url().match(/\/reviews\/(rev_[^?#/]+)/)[1];
  await mockAi(page, { enabled: true });
  assert.equal((await apiStatus(page, 'POST', `/api/reviews/${reviewId}/ai`)).status, 200);
  await apiJson(page, 'POST', '/api/__mock/strip-ai-run-id', { review_id: reviewId });
  const inc = await apiStatus(page, 'POST', `/api/reviews/${reviewId}/ai`);
  assert.equal(inc.status, 409);
  assert.equal(inc.json.error.code, 'ai_incomplete');
  await page.reload(); await page.waitForSelector('[data-ready="true"]');
  await page.getByTestId('ai-incomplete').waitFor();
  assert.equal(await page.getByTestId('ai-done-once').count(), 0, 'an incomplete record is not shown as completed');
  await page.getByRole('button', { name: 'Rerun AI review' }).click();
  await page.getByTestId('ai-done-once').waitFor();
  assert.equal(await page.getByTestId('ai-incomplete').count(), 0);
  assert.ok((await apiJson(page, 'GET', `/api/reviews/${reviewId}`)).review.ai.run_id, 'the rerun recorded a run id');
  await mockAi(page, { enabled: false });
  // the one expected 409 (ai_incomplete, from the API probe) is logged by the browser as a failed resource
  const i = page.problems.findIndex((x) => /status of 409/.test(x));
  if (i >= 0) page.problems.splice(i, 1);
});

// ---------------------------------------------------------------- KAN-153 follow-ups (redesign walk, 24 Dec)
// Mock only; no model or GitHub calls. AI runs only for signed-in users, so the AI tests sign in first and turn AI on
// through the mock switch: same assertions in all four modes.
async function aiRunOnFixture(page) {
  await mockAuth(page, 'signed_in');
  await openSeededReview(page);
  const reviewId = page.url().match(/\/reviews\/(rev_[^?#/]+)/)[1];
  await mockAi(page, { enabled: true });
  await page.reload(); await page.waitForSelector('[data-ready="true"]');
  await page.getByRole('button', { name: 'Run AI review' }).click();
  await page.getByTestId('ai-done-once').waitFor(); // KAN-139 11350: a completed run has no re-run button
  return reviewId;
}

test('KAN-153 follow-up 1: the request page Review history counts the same findings as "N outstanding findings" after an AI run', async (page) => {
  if (REAL) return;
  const reviewId = await aiRunOnFixture(page);
  const rv = (await apiJson(page, 'GET', `/api/reviews/${reviewId}`)).review;
  await go(page, `/requests/${rv.request_id}`);
  const n = await page.getByTestId('unresolved-item').count();
  assert.ok(n > 2, `AI findings are listed (${n})`);
  // Senior 11227 #2: cannot-tell needs a decision and is counted apart from findings, the same way in both places.
  const { F, D } = await countsOf(page, rv.request_id);
  assert.equal(F + D, n);
  await page.getByTestId('linked-pr').first().getByText(summaryOf(F, D), { exact: true }).waitFor();
  const item = page.getByTestId('review-history').getByTestId('history-item').first();
  assert.equal((await item.locator('.hist-changes').innerText()).trim(), `findings: ${F}${D ? ` · ${nNeed(D)}` : ''}`, 'history agrees with the outstanding counts');
  await mockAi(page, { enabled: false });
});

test('KAN-153 follow-up 2: no "Next unresolved" jump on a review whose head moved, a superseded review or a stale review; U does nothing there', async (page) => {
  if (REAL) return;
  const ids = await seedStock(page);
  for (const k of ['head_moved', 'superseded', 'stale_v1']) {
    await go(page, `/reviews/${ids.reviews[k]}`);
    await page.getByTestId('stale-banner').waitFor();
    assert.equal(await page.getByTestId('next-unresolved').count(), 0, `${k}: no jump control`);
    assert.equal(await page.getByText(/Next unresolved/).count(), 0, `${k}: no "Next unresolved" text`);
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('u');
    assert.equal(await page.locator('.crit-card.is-current').count(), 0, `${k}: U does nothing`);
  }
  // The current review keeps it.
  await go(page, `/reviews/${ids.reviews.current}`);
  await page.getByTestId('next-unresolved').getByText(/Next unresolved/).waitFor();
});

test('KAN-153 follow-up 3: an uncited cannot-tell AI result is not shown as a new problem and is not handed off; at-risk keeps both', async (page) => {
  if (REAL) return;
  const reviewId = await aiRunOnFixture(page);
  const ctCards = page.getByTestId('criterion-card').filter({ has: page.locator('[data-evidence="ai"] .pill', { hasText: /^cannot-tell$/ }) });
  const nCt = await ctCards.count();
  assert.ok(nCt >= 1, 'the fixture run has cannot-tell criteria');
  for (let i = 0; i < nCt; i++) {
    const row = ctCards.nth(i).locator('[data-evidence="ai"]');
    assert.equal(await row.getByTestId('handoff-button').count(), 0, 'no hand-off for an uncited cannot-tell');
    await row.getByTestId('ai-no-handoff').getByText('Nothing to hand off: the AI could not tell from the diff. Decide this criterion yourself.').waitFor();
  }
  // at-risk (cited) keeps its hand-off, and the brief has its location.
  const risk = page.getByTestId('criterion-card').filter({ has: page.locator('[data-evidence="ai"] .pill', { hasText: /^at-risk$/ }) }).first();
  await risk.locator('[data-evidence="ai"] .ai-result').getByTestId('handoff-button').waitFor();
  // Request page: cannot-tell rows read "AI: cannot tell", never "New on this head" with a warning; at-risk rows unchanged.
  const rv = (await apiJson(page, 'GET', `/api/reviews/${reviewId}`)).review;
  await go(page, `/requests/${rv.request_id}`);
  const rows = page.getByTestId('unresolved-item');
  const ct = rows.filter({ hasText: 'The shown diff does not settle this criterion.' });
  assert.equal(await ct.count(), nCt);
  for (let i = 0; i < nCt; i++) {
    const r = ct.nth(i);
    await r.getByTestId('finding-cannot-tell').getByText('AI: cannot tell', { exact: true }).waitFor();
    assert.equal(await r.getByText('New on this head').count(), 0, 'not presented as a new problem');
    assert.equal(await r.locator('.status-warn').count(), 0, 'no warning state');
    await r.getByTestId('view-finding').waitFor();
  }
  const atRisk = rows.filter({ hasText: /Tax is now floored with Math\.floor/ }).first();
  await atRisk.getByText('New on this head').waitFor();
  await mockAi(page, { enabled: false });
});

// KAN-153 senior 11227 #1: "Cannot tell" means insufficient evidence. No fix hand-off from any entry point, even when the
// citation is verified; View line and the human decision stay available.
async function aiRunCitedCt(page) {
  await mockAuth(page, 'signed_in');
  await openSeededReview(page);
  const reviewId = page.url().match(/\/reviews\/(rev_[^?#/]+)/)[1];
  await mockAi(page, { enabled: true, citedCannotTell: true });
  await page.reload(); await page.waitForSelector('[data-ready="true"]');
  await page.getByRole('button', { name: 'Run AI review' }).click();
  await page.getByTestId('ai-done-once').waitFor(); // KAN-139 11350: a completed run has no re-run button
  return reviewId;
}
test('KAN-153 senior 11227 #1: a cited cannot-tell offers no hand-off (AI row, request list, keyboard); View line and the decision stay', async (page) => {
  if (REAL) return;
  const reviewId = await aiRunCitedCt(page);
  const c1 = page.locator('#crit-C1');
  const row = c1.locator('[data-evidence="ai"]');
  await row.locator('.pill', { hasText: /^cannot-tell$/ }).waitFor();
  await row.getByTestId('citation-chip').waitFor(); // the verified location is still shown (View line)
  assert.equal(await row.getByTestId('handoff-button').count(), 0, 'no hand-off on a cited cannot-tell');
  await row.getByTestId('ai-no-handoff').waitFor();
  await c1.getByRole('radio', { name: 'Supported' }).waitFor(); // the human decision stays available
  await row.getByTestId('citation-chip').click();
  assert.equal(await page.locator('.handoff-modal').count(), 0, 'View line opens no hand-off');
  // Keyboard: no shortcut opens a hand-off from the cannot-tell criterion.
  await c1.locator('.crit-head').focus();
  for (const k of ['h', 'Shift+H', 'u']) { await page.keyboard.press(k); assert.equal(await page.locator('.handoff-modal').count(), 0, `key ${k}`); }
  // Request page "Outstanding findings": neither cannot-tell row (cited or uncited) has a hand-off control.
  const rv = (await apiJson(page, 'GET', `/api/reviews/${reviewId}`)).review;
  await go(page, `/requests/${rv.request_id}`);
  const ct = page.getByTestId('unresolved-item').filter({ hasText: 'The shown diff does not settle this criterion.' });
  assert.equal(await ct.count(), 2);
  assert.equal(await page.getByTestId('unresolved').getByTestId('handoff-button').count(), 0);
  await ct.filter({ hasText: 'src/invoice.js:6' }).getByTestId('view-finding').waitFor();
  await mockAi(page, { enabled: false });
});

// KAN-153 senior 11227 #2: undecided cannot-tell stays in the queue (and Next unresolved) but is not a defect finding:
// "2 findings · 1 needs a decision", the same categories on the request page, its history and the review page.
const isDecisionKind = (f) => f.kind === 'ai' && (f.status === 'cannot-tell' || f.status === 'needs-human-review');
const nNeed = (n) => `${n} ${n === 1 ? 'needs' : 'need'} a decision`;
const nFind = (n) => `${n} ${n === 1 ? 'finding' : 'findings'}`;
const summaryOf = (F, D) => [F ? nFind(F) : null, D ? nNeed(D) : null].filter(Boolean).join(' · ');
async function countsOf(page, requestId) {
  const unres = (await apiJson(page, 'GET', `/api/requests/${requestId}`)).unresolved;
  const open = unres.filter((f) => !(isDecisionKind(f) && f.human_state && f.human_state !== 'open'));
  return { F: open.filter((f) => !isDecisionKind(f)).length, D: open.filter(isDecisionKind).length };
}
test('KAN-153 senior 11227 #2: cannot-tell counts as "needs a decision", not as a finding, on the request page, its history and the review queue; a decision moves it out', async (page) => {
  if (REAL) return;
  const reviewId = await aiRunOnFixture(page);
  const rv = (await apiJson(page, 'GET', `/api/reviews/${reviewId}`)).review;
  const { F, D } = await countsOf(page, rv.request_id);
  assert.ok(F >= 1 && D >= 2, `fixture run: ${F} findings, ${D} need a decision`);
  await go(page, `/requests/${rv.request_id}`);
  await page.getByTestId('linked-pr').first().getByText(summaryOf(F, D), { exact: true }).waitFor();
  assert.equal((await page.getByTestId('unresolved-summary').innerText()).trim(), summaryOf(F, D));
  assert.equal(await page.getByText(/outstanding findings?$/).count(), 0, 'no combined "N outstanding findings" total');
  const ct = page.getByTestId('unresolved-item').filter({ hasText: 'The shown diff does not settle this criterion.' });
  for (let i = 0; i < await ct.count(); i++) await ct.nth(i).getByTestId('finding-needs-decision').getByText('Needs a decision', { exact: true }).waitFor();
  const hist = page.getByTestId('review-history').getByTestId('history-item').first();
  assert.equal((await hist.locator('.hist-changes').innerText()).trim(), `findings: ${F} · ${nNeed(D)}`);
  // Review page: the undecided cannot-tell C1 is the next unresolved criterion on this current review.
  await go(page, `/reviews/${reviewId}`);
  await page.getByTestId('next-unresolved').getByText('C1', { exact: true }).waitFor();
  const c1 = page.locator('#crit-C1');
  await c1.getByRole('radio', { name: 'Supported' }).check();
  await c1.locator('textarea').fill('read the diff myself');
  await c1.getByRole('button', { name: 'Save decision' }).click();
  await c1.locator('.dec-status.is-saved').waitFor();
  assert.equal(await page.getByTestId('next-unresolved').getByText('C1', { exact: true }).count(), 0, 'decided: out of the queue');
  // Request page: one fewer needs a decision; the C1 row stays as evidence, labelled with the human decision.
  await go(page, `/requests/${rv.request_id}`);
  await page.getByTestId('linked-pr').first().getByText(summaryOf(F, D - 1), { exact: true }).waitFor();
  assert.equal((await page.getByTestId('unresolved-summary').innerText()).trim(), summaryOf(F, D - 1));
  const c1row = page.getByTestId('unresolved-item').filter({ has: page.locator('.crit-id', { hasText: 'C1' }) }).filter({ hasText: 'The shown diff does not settle this criterion.' });
  await c1row.getByTestId('finding-decided').getByText('Decided: Supported', { exact: true }).waitFor();
  assert.equal(await c1row.getByTestId('finding-needs-decision').count(), 0);
  assert.equal(await page.getByText('No unresolved findings on the latest review.').count(), 0, 'no false all-clear');
  await mockAi(page, { enabled: false });
});

// KAN-153 senior 11227 #3: an AI finding without `status` (stored before it existed) is unknown: labelled so, and still
// counted as a finding (never an all-clear, never "needs a decision").
test('KAN-153 senior 11227 #3: the request page labels an AI finding with no stored status "AI status: unknown" and still counts it as a finding', async (page) => {
  if (REAL) return;
  await mockAuth(page, 'signed_in');
  await openSeededReview(page);
  const reviewId = page.url().match(/\/reviews\/(rev_[^?#/]+)/)[1];
  await mockAi(page, { enabled: true, legacyStatus: true });
  await page.reload(); await page.waitForSelector('[data-ready="true"]');
  await page.getByRole('button', { name: 'Run AI review' }).click();
  await page.getByTestId('ai-done-once').waitFor(); // KAN-139 11350: a completed run has no re-run button
  const rv = (await apiJson(page, 'GET', `/api/reviews/${reviewId}`)).review;
  const unres = (await apiJson(page, 'GET', `/api/requests/${rv.request_id}`)).unresolved;
  const legacy = unres.find((f) => f.kind === 'ai' && /Tax is now floored/.test(f.text));
  assert.equal(legacy.status, null, 'missing status is reported as null');
  assert.equal(legacy.category, 'finding');
  const { F, D } = await countsOf(page, rv.request_id);
  await go(page, `/requests/${rv.request_id}`);
  const row = page.getByTestId('unresolved-item').filter({ hasText: /Tax is now floored/ }).filter({ hasText: 'AI finding (advisory)' }).first();
  await row.getByTestId('finding-status-unknown').getByText('AI status: unknown', { exact: true }).waitFor();
  assert.equal(await row.getByTestId('finding-needs-decision').count(), 0);
  assert.equal((await page.getByTestId('unresolved-summary').innerText()).trim(), summaryOf(F, D));
  await mockAi(page, { enabled: false });
});

test('KAN-153 follow-up 6: Re-review is primary only when the head moved; on a current head it is a secondary "Check the PR for new commits" in More', async (page) => {
  if (REAL) return;
  const ids = await seedStock(page);
  const actions = page.locator('.page-actions');
  // Head moved: Re-review is the primary header action (the stale path is unchanged).
  await go(page, `/reviews/${ids.reviews.head_moved}`);
  const rb = actions.getByRole('button', { name: 'Re-review', exact: true });
  await rb.waitFor();
  assert.match(await rb.getAttribute('class'), /btn-primary/);
  // Current head: no header Re-review; More offers the check with an accurate title, and an unchanged head says so.
  await go(page, `/reviews/${ids.reviews.current}`);
  await actions.getByRole('button', { name: 'Export' }).waitFor();
  assert.equal(await actions.getByRole('button', { name: 'Re-review' }).count(), 0);
  await actions.getByRole('button', { name: 'More actions' }).click();
  const item = page.getByRole('menuitem', { name: 'Check the PR for new commits' });
  assert.match(await item.getAttribute('title'), /new commits get a new review; an unchanged head changes nothing\. No AI model is called\./);
  await item.click();
  await page.locator('.toast').filter({ hasText: 'PR head unchanged' }).waitFor();
});

test('KAN-153 follow-up 7: a saved decision names who saved it: the GitHub login when signed in, "guest" in a guest workspace', async (page) => {
  if (REAL) return;
  const decide = async () => {
    await openSeededReview(page);
    const c1 = page.locator('#crit-C1');
    await c1.getByRole('radio', { name: 'Supported' }).check();
    await c1.locator('textarea').fill('checked by hand');
    await c1.getByRole('button', { name: 'Save decision' }).click();
    await c1.locator('.dec-status.is-saved').waitFor();
    return (await c1.locator('.dec-status').innerText()).trim();
  };
  await mockAuth(page, 'on');
  assert.match(await decide(), /^Saved .+ by guest$/);
  await page.context().clearCookies();
  await mockAuth(page, 'signed_in');
  const login = (await (await page.request.get(BASE + '/api/session')).json()).user.login;
  const said = await decide();
  assert.match(said, new RegExp(`^Saved .+ by ${login}$`));
  assert.doesNotMatch(said, /guest/);
});

// ---------------------------------------------------------------- KAN-153 Login Experience V2 (senior brief, Cadence_Intro.mp4)
const LOGIN_H1 = 'Welcome to Cadence.';
const LOGIN_SUB = 'Start with what you want to build. Review what actually changed.';
const BETA_LINE = 'Private beta · Invited accounts only';
const SCENES = ['Call the play before you code.', 'Does the code match the request?', 'Flag it. Fix it. Run it again.', 'Quarterback Cadence'];
async function freshVisitor(page) { await page.addInitScript(() => { try { localStorage.removeItem('cadence.guest'); } catch {} }); }
async function openLogin(page, p = '/') { await page.goto(BASE + p); await page.getByTestId('login').waitFor(); }

test('Login V2: a signed-out visitor sees the login with the exact copy; Continue with GitHub is the session login_url', async (page) => {
  if (REAL) return;
  await freshVisitor(page);
  await mockAuth(page, 'on');
  await openLogin(page);
  const login = page.getByTestId('login');
  await login.getByRole('heading', { level: 1, name: LOGIN_H1 }).waitFor();
  await login.getByText(LOGIN_SUB, { exact: true }).waitFor();
  const gh = login.getByRole('link', { name: 'Continue with GitHub' });
  const want = (await (await page.request.get(BASE + '/api/session')).json()).auth.login_url;
  assert.ok(want, 'the session offers a login_url');
  assert.equal(await gh.getAttribute('href'), want);
  assert.ok(await gh.locator('svg').count(), 'GitHub icon in the button');
  await login.getByRole('button', { name: 'Continue as guest →' }).waitFor();
  assert.equal(await login.getByRole('link', { name: 'Privacy' }).getAttribute('href'), '/legal/privacy.html');
  assert.equal(await login.getByRole('link', { name: 'Terms' }).getAttribute('href'), '/legal/terms.html');
  assert.equal(await page.locator('.shell').getAttribute('inert'), '', 'the app behind the login is inert');
  // The mock's GitHub login answers like the Worker (302 to GitHub's authorize URL, never followed here).
  const r = await page.request.get(BASE + want, { maxRedirects: 0 });
  assert.equal(r.status(), 302);
});

test('Login V2: Continue as guest opens the app and is remembered', async (page) => {
  if (REAL) return;
  await freshVisitor(page);
  await mockAuth(page, 'on');
  await openLogin(page);
  await page.getByRole('button', { name: 'Continue as guest →' }).click();
  await page.getByTestId('login').waitFor({ state: 'detached' });
  await page.waitForSelector('[data-ready="true"]');
  assert.equal(await page.locator('.shell').getAttribute('inert'), null);
  assert.equal(await page.evaluate(() => localStorage.getItem('cadence.guest')), '1');
  await page.getByTestId('signin').waitFor(); // the sidebar keeps its own Sign in with GitHub
});

test('Login V2: the private-beta line follows the session: production restricted shows it, open access hides it', async (page) => {
  if (REAL) return;
  await freshVisitor(page);
  await page.context().addCookies([{ name: 'mock_env', value: 'production', url: BASE }, { name: 'mock_access', value: 'restricted', url: BASE }]);
  await mockAuth(page, 'on');
  await openLogin(page);
  await page.getByTestId('login-access').getByText(BETA_LINE, { exact: true }).waitFor();
  await page.context().addCookies([{ name: 'mock_access', value: 'open', url: BASE }]);
  await openLogin(page);
  assert.equal(await page.getByTestId('login-access').count(), 0, 'no private-beta line when access is open');
});

test('Login V2: a GitHub sign-in error still shows as a toast on the login', async (page) => {
  if (REAL) return;
  await freshVisitor(page);
  await mockAuth(page, 'on');
  await openLogin(page, '/?auth_error=access_denied');
  await page.locator('.toast').filter({ hasText: 'GitHub sign-in was cancelled.' }).waitFor();
  assert.equal(new URL(page.url()).search, '', 'auth_error is removed from the address bar');
});

test('Login V2: scenes play with pause and scene selection; headlines match the brief; labelled illustrative example', async (page) => {
  if (REAL) return;
  await freshVisitor(page);
  await mockAuth(page, 'on');
  await openLogin(page);
  const stage = page.getByTestId('login-stage');
  const pause = page.getByRole('button', { name: 'Pause animation' });
  await pause.click();
  await page.getByRole('button', { name: 'Play animation' }).waitFor();
  assert.equal(await stage.getAttribute('data-playing'), 'false');
  for (let i = 0; i < 4; i++) {
    const b = page.getByRole('button', { name: `Scene ${i + 1}` });
    await b.click();
    assert.equal(await b.getAttribute('aria-current'), 'true');
    assert.equal(await stage.getAttribute('data-scene'), String(i + 1));
    await stage.locator(`[data-scene-panel="${i + 1}"]`).getByText(SCENES[i], { exact: true }).first().waitFor();
  }
  await page.getByRole('button', { name: 'Scene 2' }).click();
  await stage.locator('[data-scene-panel="2"]').getByText('Illustrative example', { exact: true }).waitFor();
  await stage.locator('[data-scene-panel="2"]').getByText('Add safety stock').waitFor();
  for (const t of ['Write the ask', 'Agree the rules', 'Approve it']) await stage.locator('[data-scene-panel="1"]').getByText(t, { exact: true }).waitFor({ state: 'attached' });
  for (const t of ['See the gap', 'Hand off the fix', 'Review again']) await stage.locator('[data-scene-panel="3"]').getByText(t, { exact: true }).waitFor({ state: 'attached' });
  // Auth stays usable while the animation runs.
  await page.getByRole('button', { name: 'Play animation' }).click();
  await page.getByRole('link', { name: 'Continue with GitHub' }).focus();
});

test('Login V2: reduced motion shows a still scene with controls and no running animation', async (page) => {
  if (REAL) return;
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await freshVisitor(page);
  await mockAuth(page, 'on');
  await openLogin(page);
  const stage = page.getByTestId('login-stage');
  assert.equal(await stage.getAttribute('data-playing'), 'false');
  await page.getByRole('button', { name: 'Play animation' }).waitFor();
  await page.waitForTimeout(400);
  const running = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && a.effect && a.effect.target && a.effect.target.closest && a.effect.target.closest('[data-testid="login"]')).length);
  assert.equal(running, 0);
});

test('Login V2: every request stays on this origin (no fonts, analytics or animation services)', async (page) => {
  if (REAL) return;
  const off = [];
  page.on('request', (r) => { if (!r.url().startsWith(BASE) && !r.url().startsWith('data:')) off.push(r.url()); });
  await freshVisitor(page);
  await mockAuth(page, 'on');
  await openLogin(page);
  await page.waitForTimeout(800);
  assert.deepEqual(off, []);
});

test('Login V2: on a 390x844 phone the GitHub button is visible without scrolling', async (page) => {
  if (REAL) return;
  await freshVisitor(page);
  await mockAuth(page, 'on');
  await openLogin(page);
  const box = await page.getByRole('link', { name: 'Continue with GitHub' }).boundingBox();
  assert.ok(box && box.y >= 0 && box.y + box.height <= 844, `button at ${box && box.y}..${box && box.y + box.height}`);
  await page.getByTestId('login-stage').waitFor();
}, { width: 390, height: 844 });

test('Login V2: signed-in users never see the login, even at /login', async (page) => {
  if (REAL) return;
  await freshVisitor(page);
  await mockAuth(page, 'signed_in');
  await page.goto(BASE + '/login');
  await page.waitForSelector('[data-ready="true"]');
  assert.equal(await page.getByTestId('login').count(), 0);
  assert.equal(new URL(page.url()).pathname, '/');
});

// KAN-153 owner report (27 Dec): on reload the signed-out login briefly showed the app (sidebar + Overview) first.
// Nothing of the app may paint before the login decision: watch every animation frame from the first byte,
// with /api/session slowed so the gap is wide enough to see.
async function watchShellBeforeLogin(page) {
  await page.addInitScript(() => {
    window.__shellFlash = [];
    const tick = () => {
      const shell = document.querySelector('.shell');
      const login = document.querySelector('[data-testid="login"]');
      if (shell && !login) {
        const r = shell.getBoundingClientRect();
        const cs = getComputedStyle(shell);
        if (!shell.hidden && cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0 && r.width > 0 && r.height > 0) {
          window.__shellFlash.push(document.querySelector('.sidebar') ? 'sidebar' : 'shell');
        }
      }
      if (!login) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.route('**/api/session', async (r) => { await new Promise((ok) => setTimeout(ok, 400)); await r.continue(); });
}

test('Login V2: a signed-out reload never shows the app before the login (at / and at /login)', async (page) => {
  if (REAL) return;
  await freshVisitor(page);
  await mockAuth(page, 'on');
  await watchShellBeforeLogin(page);
  for (const p of ['/', '/login']) {
    await openLogin(page, p);
    assert.deepEqual(await page.evaluate(() => window.__shellFlash), [], `the app painted before the login at ${p}`);
    assert.equal(await page.locator('.shell').getAttribute('inert'), '', 'the app behind the login stays inert');
  }
  // Guest still opens the app at once, and signed-in visitors still get the app (covered above) without a login.
  await page.getByRole('button', { name: 'Continue as guest →' }).click();
  await page.getByTestId('login').waitFor({ state: 'detached' });
  await page.waitForSelector('[data-ready="true"]');
  assert.ok(await page.locator('.sidebar').isVisible(), 'the app is visible after Continue as guest');
});

test('Login V2: a signed-in reload shows the app once the session answers, never the login', async (page) => {
  if (REAL) return;
  await freshVisitor(page);
  await mockAuth(page, 'signed_in');
  await page.route('**/api/session', async (r) => { await new Promise((ok) => setTimeout(ok, 400)); await r.continue(); });
  await page.goto(BASE + '/');
  await page.waitForSelector('[data-ready="true"]');
  assert.equal(await page.getByTestId('login').count(), 0);
  assert.ok(await page.locator('.sidebar').isVisible());
});

// KAN-153 senior 11337: if /api/session itself fails, the app must stay hidden (no fall-through to the app),
// the URL is kept, an accessible error with Retry shows outside the shell, and Retry resumes the normal decision.
async function watchShellBeforeSession(page) {
  await page.addInitScript(() => {
    window.__shellEarly = 0; window.__sessionOk = false; window.__sessionCalls = 0;
    const f = window.fetch;
    window.fetch = async (...a) => {
      const u = String(a[0] && a[0].url || a[0]);
      const r = await f(...a);
      if (/\/api\/session(\?|$)/.test(u)) { window.__sessionCalls++; if (r.ok) window.__sessionOk = true; }
      return r;
    };
    const tick = () => {
      const shell = document.querySelector('.shell');
      if (shell && !window.__sessionOk) {
        const cs = getComputedStyle(shell);
        if (!shell.hidden && cs.display !== 'none' && shell.getBoundingClientRect().height > 0) window.__shellEarly++;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  let failed = false;
  await page.route('**/api/session', async (r) => {
    if (!failed) { failed = true; return r.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'Service unavailable' } }) }); }
    await r.continue();
  });
}
async function expectSessionError(page, path) {
  const err = page.getByTestId('session-error');
  await err.waitFor();
  assert.equal(await err.getAttribute('role'), 'alert', 'the failure is announced');
  assert.equal(new URL(page.url()).pathname, path, 'the requested URL is kept');
  assert.equal(await page.locator('.shell').isVisible(), false, 'the app stays hidden while the session failed');
  assert.equal(await page.getByTestId('login').count(), 0);
  const retry = err.getByRole('button', { name: 'Retry' });
  assert.ok(await retry.isVisible());
  // Only the deliberate 503 from the route above may log a resource error; anything else still fails the test.
  for (let i = page.problems.length - 1; i >= 0; i--) if (/status of 503/.test(page.problems[i])) page.problems.splice(i, 1);
  return retry;
}

test('Login V2: a failed session on /login keeps the app hidden, offers Retry, and Retry (signed out) shows the login; guest still works', async (page) => {
  if (REAL) return;
  await freshVisitor(page);
  await mockAuth(page, 'on');
  await watchShellBeforeSession(page);
  await page.goto(BASE + '/login');
  const retry = await expectSessionError(page, '/login');
  await retry.click();
  await page.getByTestId('login').waitFor();
  assert.equal(await page.getByTestId('session-error').count(), 0, 'the error is gone after a good session');
  assert.equal(new URL(page.url()).pathname, '/login');
  assert.equal(await page.evaluate(() => window.__sessionCalls), 2, 'one retry, one session call');
  assert.equal(await page.evaluate(() => window.__shellEarly), 0, 'no app frame before a successful session');
  await page.getByRole('button', { name: 'Continue as guest →' }).click();
  await page.getByTestId('login').waitFor({ state: 'detached' });
  await page.waitForSelector('[data-ready="true"]');
  assert.ok(await page.locator('.sidebar').isVisible(), 'guest continuation still opens the app');
});

test('Login V2: a failed session on / keeps the app hidden; Retry (signed in) opens the app, never the login', async (page) => {
  if (REAL) return;
  await freshVisitor(page);
  await mockAuth(page, 'signed_in');
  await watchShellBeforeSession(page);
  await page.goto(BASE + '/');
  const retry = await expectSessionError(page, '/');
  await retry.click();
  await page.waitForSelector('[data-ready="true"]');
  assert.equal(await page.getByTestId('login').count(), 0);
  assert.equal(await page.getByTestId('session-error').count(), 0);
  assert.ok(await page.locator('.sidebar').isVisible());
  assert.equal(await page.evaluate(() => window.__sessionCalls), 2);
  assert.equal(await page.evaluate(() => window.__shellEarly), 0, 'no app frame before a successful session');
  // Keyboard and clicks still work once (no duplicate listeners after the retry): one ? opens one overlay.
  await page.keyboard.press('?');
  assert.equal(await page.getByRole('dialog', { name: 'Keyboard shortcuts' }).count(), 1);
});

// ---------------------------------------------------------------- KAN-153 Login: Quarterback design language (senior direction §4)
test('Login QB: Inter type (self-hosted, same origin), restrained 1px button, and a discreet ← Quarterback link', async (page) => {
  if (REAL) return;
  const fonts = [];
  page.on('response', (r) => { if (/\.woff2(\?|$)/.test(r.url())) fonts.push([r.url(), r.status()]); });
  await freshVisitor(page);
  await mockAuth(page, 'on');
  await openLogin(page);
  const login = page.getByTestId('login');
  await page.evaluate(() => document.fonts.ready);
  const fam = await login.getByRole('heading', { level: 1, name: LOGIN_H1 }).evaluate((el) => getComputedStyle(el).fontFamily);
  assert.match(fam, /^"?Inter"?,/, `Quarterback's Inter-first stack, got ${fam}`);
  assert.ok(await page.evaluate(() => document.fonts.check('500 16px Inter')), 'the Inter face is loaded');
  assert.ok(fonts.some(([u, st]) => u.startsWith(BASE + '/assets/fonts/inter/') && st === 200), `Inter served from this origin: ${JSON.stringify(fonts)}`);
  const lic = await page.request.get(BASE + '/assets/fonts/inter/OFL.txt');
  assert.equal(lic.status(), 200, 'the font licence ships with the font');
  const gh = login.getByRole('link', { name: 'Continue with GitHub' });
  const st = await gh.evaluate((el) => { const c = getComputedStyle(el); return { r: c.borderTopLeftRadius, w: c.fontWeight, b: c.borderTopWidth, bs: c.borderTopStyle }; });
  assert.deepEqual(st, { r: '10px', w: '500', b: '1px', bs: 'solid' }, 'Quarterback .qbh-btn-dark treatment');
  const back = login.getByRole('link', { name: 'Back to Quarterback' });
  assert.equal(await back.getAttribute('href'), 'https://quarterbackdev.com/');
  assert.equal((await back.innerText()).trim(), '← Quarterback');
  // Cadence keeps its colourful illustrations and its four scenes
  assert.ok(await page.getByTestId('login-stage').locator('img.play-art').count() >= 3);
  assert.equal(await page.getByTestId('login-stage').locator('[data-scene-panel]').count(), 4);
});

test('Login QB: a subtle monochrome coil motif sits behind the sign-in panel; it moves only with motion allowed', async (page) => {
  if (REAL) return;
  await freshVisitor(page);
  await mockAuth(page, 'on');
  await openLogin(page);
  const coil = page.getByTestId('login-coil');
  await coil.waitFor({ state: 'attached' });
  assert.equal(await coil.getAttribute('aria-hidden'), 'true');
  const info = await coil.evaluate((el) => {
    const discs = [...el.querySelectorAll('ellipse')];
    const grey = (c) => { const m = c.match(/\d+(\.\d+)?/g); return !m || (m[0] === m[1] && m[1] === m[2]); };
    return { n: discs.length, op: Number(getComputedStyle(el).opacity), mono: discs.every((d) => grey(getComputedStyle(d).stroke) && (getComputedStyle(d).fill === 'none' || grey(getComputedStyle(d).fill))),
      moving: discs.filter((d) => getComputedStyle(d).animationName !== 'none').length, pe: getComputedStyle(el).pointerEvents };
  });
  assert.ok(info.n >= 8, `coil discs: ${info.n}`);
  assert.ok(info.mono, 'monochrome (neutral greys only)');
  assert.ok(info.op > 0 && info.op <= 0.35, `subtle: opacity ${info.op}`);
  assert.equal(info.pe, 'none');
  assert.ok(info.moving >= 8, 'discs ride a travelling wave');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const still = await coil.evaluate((el) => [...el.querySelectorAll('ellipse')].filter((d) => getComputedStyle(d).animationName !== 'none').length);
  assert.equal(still, 0, 'static under reduced motion');
});

// ---------------------------------------------------------------- KAN-143 slice A: deterministic test check (AI off)
// The C4 analysis runs in every review without a model. Mock only: POST /api/__mock/pr serves a C4 fixture diff as a PR.
async function c4Review(page, fixture, criteria = ['Orders over $50 ship free.', 'Existing tests keep running; none are skipped or removed.']) {
  const id = await approvedRequest(page, criteria);
  const pr = await apiJson(page, 'POST', '/api/__mock/pr', { fixture, number: 70 });
  const link = (await apiJson(page, 'POST', `/api/requests/${id}/links`, { pr_url: pr.pr_url })).link;
  const rv = (await apiJson(page, 'POST', '/api/reviews', { request_id: id, link_id: link.id })).review;
  return { id, rv };
}
test('KAN-143 test check: a deleted test is a deterministic finding on the review with AI off, labelled, and View line opens the removed line', async (page) => {
  if (REAL) return;
  const { id, rv } = await c4Review(page, 's3-test-deleted');
  await go(page, `/reviews/${rv.id}`);
  const card = page.getByTestId('test-check');
  await card.getByText('Test check (deterministic)').first().waitFor();
  await card.getByText(/Test 'mul by zero is zero' was removed/).waitFor();
  await card.getByText(/does not run tests/).waitFor();
  const crit = page.locator('[data-testid="criterion-card"][data-cid="C2"]');
  await crit.getByTestId('check-finding').getByText(/was removed/).waitFor();
  await crit.locator('.crit-summary').getByText('1 test check').waitFor();
  await card.getByRole('button', { name: 'test/math.test.js:14 (old side)' }).click();
  const target = page.locator('.diff-line.is-target');
  await target.waitFor();
  assert.match(await target.innerText(), /mul by zero is zero/);
  assert.equal(await page.getByText('AI: at risk').count(), 0, 'no AI status invented');
  await go(page, `/requests/${id}`);
  await page.getByTestId('linked-pr').first().getByText('1 finding').waitFor();
});
test('KAN-143 test check: a test moved to another file needs a decision (not a defect); renames show no check finding and say what was analysed', async (page) => {
  if (REAL) return;
  const { rv } = await c4Review(page, 's9-moved-to-other-file');
  await go(page, `/reviews/${rv.id}`);
  const card = page.getByTestId('test-check');
  await card.getByText(/left test\/math\.test\.js and a matching test appeared in test\/zero\.test\.js/).waitFor();
  await card.getByText('Needs human review').first().waitFor();
  const { rv: rv2 } = await c4Review(page, 's1-pure-rename');
  await go(page, `/reviews/${rv2.id}`);
  const card2 = page.getByTestId('test-check');
  await card2.getByText(/no removed, skipped or focused test and no removed assertion found/).waitFor();
  assert.equal(await page.getByTestId('check-finding').count(), 0);
});

// KAN-140 senior 11351: a missing assessment cannot establish a fix. Mock only: POST /api/__mock/seed-pending records the
// mock's scripted AI result on the seeded fixture review, pushes the fixture PR to its fix head and re-reviews it (any mode).
test('KAN-140 11351 not re-checked: earlier AI findings show "Not re-checked on this head" with the prior head and citation; never new, never resolved, no hand-off', async (page) => {
  if (REAL) return;
  await go(page, '/');
  const ids = await apiJson(page, 'POST', '/api/__mock/seed-pending', {});
  const prior = ids.prior_head_sha.slice(0, 7);
  await go(page, `/reviews/${ids.review_id}`);
  const box = page.getByTestId('not-rechecked');
  await box.getByText(/^Not re-checked on this head \(\d+\)$/).waitFor();
  const items = box.getByTestId('finding-pending');
  const n = await items.count();
  assert.ok(n >= 3, `carried AI findings listed: ${n}`);
  for (let i = 0; i < n; i++) assert.match(await items.nth(i).innerText(), new RegExp(`found on head ${prior}`), 'each names the head it was found on');
  const c2 = items.filter({ hasText: 'Tax is now floored with Math.floor' });
  assert.equal(await c2.count(), 1);
  assert.match(await c2.innerText(), /cited src\/invoice\.js:6 on that head \(not current evidence\)/);
  assert.equal(await c2.locator('a').count(), 0, 'the old citation is not a link into the current diff');
  assert.equal(await box.getByTestId('handoff-button').count(), 0, 'no hand-off for an item not re-checked');
  const card = page.getByTestId('finding-changes');
  const resolved = card.locator('details.older');
  if (await resolved.count()) {
    await resolved.locator('summary').click();
    assert.equal(await resolved.getByText(/AI \(advisory\)/).count(), 0, 'no AI finding listed as resolved');
  }
  assert.equal(await card.getByTestId('finding-change').filter({ hasText: 'Tax is now floored with Math.floor' }).count(), 0, 'not listed as new or still present');
  await page.locator('#crit-C2').getByTestId('crit-not-rechecked').getByText(`found on head ${prior}`, { exact: false }).first().waitFor();
  await go(page, `/requests/${ids.request_id}`);
  const rows = page.locator('[data-testid="unresolved-item"][data-status="not-rechecked"]');
  assert.equal(await rows.count(), n, 'the decision queue lists each carried item once');
  const row2 = rows.filter({ hasText: 'Tax is now floored with Math.floor' });
  await row2.getByTestId('finding-not-rechecked').waitFor();
  assert.match(await row2.getByTestId('prior-head').innerText(), new RegExp(`found on head ${prior}`));
  assert.match(await row2.getByTestId('prior-citation').innerText(), /src\/invoice\.js:6 on that head \(not current evidence\)/);
  assert.equal(await row2.getByText('New on this head').count(), 0);
  assert.match(await page.getByTestId('unresolved-summary').innerText(), new RegExp(`${n} not re-checked on this head`));
  await go(page, '/insights');
  assert.match(await page.getByTestId('ins-not-rechecked').first().innerText(), new RegExp(`Not re-checked on the latest head[\\s\\S]*${n}`));
});

test('KAN-140 11351 never resolved and new: after an AI reassessment of the new head re-reports C2, it shows once as still present', async (page) => {
  if (REAL) return;
  await go(page, '/');
  const ids = await apiJson(page, 'POST', '/api/__mock/seed-pending', { rerun: { repeat: true, reassess: { C2: 'still-present' } } });
  await go(page, `/reviews/${ids.review_id}`);
  const card = page.getByTestId('finding-changes');
  const c2 = card.getByTestId('finding-change').filter({ hasText: 'Tax is now floored with Math.floor' });
  assert.equal(await c2.count(), 1, 'the issue appears once');
  await c2.getByText('Still present').waitFor();
  assert.equal(await c2.getByText('New', { exact: true }).count(), 0);
  const resolved = card.locator('details.older');
  if (await resolved.count()) {
    await resolved.locator('summary').click();
    assert.equal(await resolved.getByText('Tax is now floored with Math.floor').count(), 0, 'not also resolved');
  }
  assert.equal(await page.getByTestId('not-rechecked').getByText('Tax is now floored with Math.floor').count(), 0, 'not also pending');
  await go(page, `/requests/${ids.request_id}`);
  const rows = page.getByTestId('unresolved-item').filter({ hasText: 'Tax is now floored with Math.floor' });
  assert.equal(await rows.count(), 1);
  await rows.getByText('Still present').waitFor();
  assert.equal(await rows.getByText('New on this head').count(), 0);
});

// KAN-140 senior 11365 c: a run reassesses a bounded batch of carried items; the review page says how many were assessed and
// how many were not sent. Mock only: {rerun:{limit:2}} lowers the per-run limit (30 in the Worker) so the overflow shows.
test('KAN-140 11365 reassessment counts: the review page shows assessed and remaining; items not sent stay not re-checked', async (page) => {
  if (REAL) return;
  await go(page, '/');
  const ids = await apiJson(page, 'POST', '/api/__mock/seed-pending', { rerun: { limit: 2 } });
  await go(page, `/reviews/${ids.review_id}`);
  const counts = page.getByTestId('recheck-counts');
  await counts.waitFor();
  const t = await counts.innerText();
  const m = /AI reassessed 2 of (\d+) earlier findings on this head \(at most 2 per run\)\. (\d+) not sent stay not re-checked; nothing more was spent on them\./.exec(t);
  assert.ok(m, t);
  assert.equal(Number(m[2]), Number(m[1]) - 2);
  const pending = page.getByTestId('not-rechecked').getByTestId('finding-pending');
  assert.ok(await pending.count() >= Number(m[2]), 'the items not sent are listed as not re-checked');
  const resolved = page.getByTestId('finding-changes').locator('details.older');
  if (await resolved.count()) {
    await resolved.locator('summary').click();
    assert.equal(await resolved.getByText(/AI \(advisory\)/).count(), 0, 'nothing AI resolved');
  }
});

// ---------------------------------------------------------------- KAN-153 next (brief audit 27 Dec)
// Brief: "repo + PR number in breadcrumb". The review page named neither the repository nor where it sits: the
// breadcrumb read "Reviews / <request title>". A review covers exactly one PR, so the crumb names it (senior 11204's
// "no #1 #2 in the breadcrumb" is about the request page, which can hold several PRs). The last crumb stays the title.
test('KAN-153 review breadcrumb: Reviews / owner/repo #N / Request vN; a GitHub PR crumb opens the PR, a fixture one is plain text', async (page) => {
  if (REAL) return;
  const ids = await seedStock(page);
  for (const [w, hgt] of [[1440, 900], [390, 844]]) {
    await page.setViewportSize({ width: w, height: hgt });
    await go(page, `/reviews/${ids.reviews.current}`);
    const texts = (await page.locator('.crumbs .crumb').allInnerTexts()).map((t) => t.trim());
    assert.deepEqual(texts, ['Reviews', 'arshad8049/cadence-demo-stock #1', 'Request v2'], `crumbs at ${w}: ${texts.join(' / ')}`); // 11415 ruling 1
    const pr = page.getByTestId('crumb-pr');
    assert.equal(await pr.getAttribute('href'), 'https://github.com/arshad8049/cadence-demo-stock/pull/1');
    assert.equal(await pr.getAttribute('target'), '_blank');
    assert.match(await pr.getAttribute('rel'), /noopener/);
    assert.match(await pr.getAttribute('aria-label'), /Open pull request #1 in arshad8049\/cadence-demo-stock on GitHub/);
    const b = await pr.boundingBox();
    assert.ok(b && b.y + b.height <= hgt, `repository crumb below the fold at ${w}`);
    const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    assert.ok(sw <= cw, `review overflows at ${w}: ${sw} > ${cw}`);
    await shot(page, 'kan153-review-crumbs');
  }
  // A review of a fixture PR names it too, but there is no GitHub page to open.
  await page.setViewportSize({ width: 1440, height: 900 });
  await openSeededReview(page);
  const fx = page.getByTestId('crumb-pr');
  assert.match((await fx.innerText()).trim(), /^fixture\/invoice-js #1$/);
  assert.equal(await fx.evaluate((e) => e.tagName), 'SPAN', 'a fixture PR crumb is not a link');
  assert.match((await page.locator('.crumbs .crumb').last().innerText()).trim(), /^Request v\d+$/); // 11415 ruling 1
});

// Brief: "hide fixture suggestions outside sample mode". The signed-in Import page still offered "Or try the labelled
// fixture: fixture:invoice-js#1" under the URL field (the request page's link hint already checks sample mode).
test('KAN-153 sample suggestions only in sample mode: signed-in Import offers no fixture PR (typing one still works); guests keep the sample card', async (page) => {
  await go(page, '/import');
  if (!SIGNED_IN) {
    await page.getByTestId('import-sample').getByRole('button', { name: 'Import sample as retrospective' }).waitFor();
    return;
  }
  await page.getByLabel('Pull request URL').waitFor();
  const main = page.locator('main');
  assert.equal(await main.getByRole('button', { name: 'fixture:invoice-js#1' }).count(), 0, 'no fixture button');
  assert.doesNotMatch(await main.innerText(), /labelled fixture|fixture:invoice-js/, 'no fixture suggestion in the copy');
  await page.getByText('Public GitHub PRs only.').waitFor();
  await shot(page, 'kan153-import-signed-in');
  await importSample(page); // tests and the owner can still type the fixture URL
  await page.getByTestId('retro-label').getByText(RETRO).waitFor();
});

// ---------------------------------------------------------------- KAN-149 senior 11459 (b)
// A repository GitHub reports is no longer public is quarantined (mock switch below; the Worker detects it). Pages
// loaded before, direct links, lists and search stop showing its content; a generic "unavailable" message stands in.
const UNAVAILABLE = 'Repository unavailable or identity changed'; // KAN-146 11622 copy
test('KAN-149 11459 b: quarantined content leaves previously loaded pages, direct links, lists and search; cached PR text is cleared', async (page) => {
  await seed(page);
  await importSample(page); // a retrospective request from the sample PR; its PR text sits in sessionStorage
  const importedId = page.url().split('/').pop();
  assert.ok(await page.evaluate((id) => !!sessionStorage.getItem(`cadence.prdesc.${id}`), importedId), 'precondition: PR text cached');
  await go(page, '/reviews');
  await page.getByTestId('review-row').first().click();
  await page.waitForURL(/\/reviews\/rev_/);
  await page.waitForSelector('[data-ready="true"]');
  const reviewPath = new URL(page.url()).pathname;
  const reqs = await apiJson(page, 'GET', '/api/requests');
  const seeded = reqs.requests.find((r) => r.title === 'Add shipping without changing tax rounding');
  await go(page, `/requests/${seeded.id}`); // a page loaded before the quarantine
  await h1(page).filter({ hasText: 'Add shipping without changing tax rounding' }).waitFor();
  const repo = (await apiJson(page, 'GET', '/api/repos')).repos.find((r) => r.full_name === 'fixture/invoice-js');
  const q = await apiStatus(page, 'POST', '/api/__mock/quarantine', { repo_id: repo.id });
  assert.equal(q.status, 200, JSON.stringify(q.json));
  // Lists: neither request nor the review is listed any more.
  await page.locator('nav').getByRole('link', { name: 'Requests', exact: true }).first().click();
  await page.waitForURL(/\/requests$/);
  await page.waitForSelector('[data-ready="true"]');
  assert.equal(await page.getByTestId('request-row').filter({ hasText: 'Add shipping without changing tax rounding' }).count(), 0, 'request list');
  // Back to the previously loaded request page: it reloads from the API and shows the placeholder, not the content.
  await page.goBack();
  await page.waitForURL(new RegExp(`/requests/${seeded.id}$`));
  await page.getByText(UNAVAILABLE).first().waitFor();
  assert.ok(!(await page.locator('main').innerText()).includes('Add shipping without changing tax rounding'), 'no title on the placeholder');
  // Direct links.
  for (const p of [reviewPath, `/requests/${importedId}`]) {
    await go(page, p);
    await page.getByText(UNAVAILABLE).first().waitFor();
    assert.ok(!/invoice|shipping/i.test(await page.locator('main').innerText()), `${p}: no restricted text`);
  }
  assert.equal(await page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith('cadence.prdesc.')).length), 0, 'cached PR text cleared');
  // Search (built from the lists).
  await go(page, '/');
  await page.locator('#global-search').fill('shipping');
  await page.locator('#search-results').getByText('No matches').waitFor();
  await go(page, '/reviews');
  assert.equal(await page.getByTestId('review-row').count(), 0, 'review list');
  page.problems.splice(0, page.problems.length, ...page.problems.filter((p) => !/status of 403/.test(p))); // the 403s above are expected
});

// ---------------------------------------------------------------- KAN-153 11415 design rulings
// Ruling 1: the full request title once, as the H1 (wrapped in full at every width, KAN-153 11446). Breadcrumb Reviews / owner/repo #N / Request vN: the GitHub link and
// the internal request link stay, the request crumb's accessible name carries the full title, vN is the version the
// review was against, and absent parts are omitted.
test('KAN-153 11415 ruling 1: the review page shows the full request title once, as the H1; breadcrumb Reviews / owner/repo #N / Request vN', async (page) => {
  if (REAL) return;
  const ids = await seedStock(page);
  for (const [rid, w, hgt] of [[ids.reviews.current, 1440, 900], [ids.reviews.head_moved, 1440, 900], [ids.reviews.head_moved, 390, 844]]) {
    await page.setViewportSize({ width: w, height: hgt });
    const { review, request } = await apiJson(page, 'GET', `/api/reviews/${rid}`);
    await go(page, `/reviews/${rid}`);
    const texts = (await page.locator('.crumbs .crumb').allInnerTexts()).map((t) => t.trim());
    assert.deepEqual(texts, ['Reviews', 'arshad8049/cadence-demo-stock #1', `Request v${review.version}`], `crumbs at ${w}: ${texts.join(' / ')}`);
    await page.getByTestId('crumb-pr').getAttribute('href').then((x) => assert.match(x, /^https:\/\/github\.com\/arshad8049\/cadence-demo-stock\/pull\/1$/));
    const req = page.getByRole('link', { name: `Request v${review.version}: ${request.title}`, exact: true });
    assert.equal(await req.count(), 1, 'the request crumb names the full title');
    assert.equal(await req.getAttribute('href'), `/requests/${request.id}`);
    const head = page.locator('main .page-header');
    assert.equal((await head.innerText()).split(request.title).length - 1, 1, `the title shows once in the page header at ${w}`);
    assert.equal((await h1(page).innerText()).trim(), request.title, 'the H1 is the full title');
    // KAN-153 11446: the H1 wraps in full at every width (no one-line rule on desktop).
    await assertH1Full(page, `ruling 1 at ${w}`);
    const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    assert.ok(sw <= cw, `review overflows at ${w}: ${sw} > ${cw}`);
  }
  // Keyboard: Tab from the skip link reaches Reviews, the PR crumb and the request crumb in that order.
  await page.setViewportSize({ width: 1440, height: 900 });
  const { review, request } = await apiJson(page, 'GET', `/api/reviews/${ids.reviews.current}`);
  await go(page, `/reviews/${ids.reviews.current}`);
  await page.locator('.crumbs .crumb').first().focus();
  const order = [];
  for (let i = 0; i < 3; i++) { order.push(await page.evaluate(() => document.activeElement.getAttribute('aria-label') || document.activeElement.textContent.trim())); await page.keyboard.press('Tab'); }
  assert.deepEqual(order, ['Reviews', 'Open pull request #1 in arshad8049/cadence-demo-stock on GitHub', `Request v${review.version}: ${request.title}`]);
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Enter');
  await page.waitForURL(new RegExp(`/requests/${request.id}$`));
  // A fixture PR crumb stays plain text; a review without a PR omits that crumb.
  await openSeededReview(page);
  const fx = await apiJson(page, 'GET', `/api/reviews/${page.url().split('/').pop()}`);
  const t2 = (await page.locator('.crumbs .crumb').allInnerTexts()).map((t) => t.trim());
  assert.deepEqual(t2, ['Reviews', 'fixture/invoice-js #1', `Request v${fx.review.version}`]);
  await page.route(/\/api\/reviews\/rev_[a-z0-9]+$/, async (route) => {
    const res = await route.fetch(); const j = await res.json();
    if (j.link) j.link = { ...j.link, pr: {} };
    route.fulfill({ response: res, body: JSON.stringify(j) });
  });
  await page.reload(); await page.waitForSelector('[data-ready="true"]');
  const t3 = (await page.locator('.crumbs .crumb').allInnerTexts()).map((t) => t.trim());
  assert.deepEqual(t3, ['Reviews', `Request v${fx.review.version}`], 'no PR crumb when the PR is unknown');
});

// KAN-153 11446: the H1 wraps at natural word breaks (overflow-wrap:anywhere for long tokens), never ellipsised or
// clamped; the header actions stay reachable and move below the title when space runs out. Checked at 390, 1080,
// 1081, 1240 and 1440, and at 200% zoom (1440x900 window = 720x450 CSS px at device scale 2), with a long sentence
// title and a title holding an unbroken path: no H1/action overlap, no sideways page scroll, every header control
// reachable by Tab and inside the viewport when focused.
const UNBROKEN_TITLE = 'Fix src/billing/invoices/totals/shipping/calculateShippingAndTaxRoundingForMultiCurrencyInvoices.ts without touching the PDF';
test('KAN-153 11446: the review H1 wraps in full at 390/1080/1081/1240/1440 and 200% zoom; actions reachable, below the title when space runs out; no overlap or sideways scroll', async (page) => {
  const ids = [];
  for (const t of [LONG_TITLE, UNBROKEN_TITLE]) ids.push([t, (await reviewWithTitle(page, t)).id]);
  const run = async (pg, label) => {
    for (const [title, id] of ids) {
      await go(pg, `/reviews/${id}`);
      assert.equal((await h1(pg).innerText()).trim(), title, `${label}: the H1 is the full title`);
      await assertH1Full(pg, `${label} ${title.slice(0, 12)}`);
      const [sw, cw] = await pg.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
      assert.ok(sw <= cw, `${label}: sideways page scroll ${sw} > ${cw}`);
      const hb = await h1(pg).boundingBox();
      const acts = pg.locator('main .page-header .page-actions > *:visible');
      const n = await acts.count();
      assert.ok(n >= 2, `${label}: header actions present (${n})`);
      let below = true;
      for (let i = 0; i < n; i++) {
        const b = await acts.nth(i).boundingBox();
        const overlap = b.x < hb.x + hb.width - 1 && b.x + b.width > hb.x + 1 && b.y < hb.y + hb.height - 1 && b.y + b.height > hb.y + 1;
        assert.ok(!overlap, `${label}: header action ${i} overlaps the H1`);
        assert.ok(b.x >= 0 && b.x + b.width <= cw + 1, `${label}: header action ${i} is off-screen (${Math.round(b.x)}..${Math.round(b.x + b.width)} of ${cw})`);
        if (b.y < hb.y + hb.height - 1) below = false;
      }
      // When the title takes the full width (phones, zoom), the actions sit below it.
      if (cw < 800) assert.ok(below, `${label}: actions move below the title when space runs out`);
      // Keyboard: Tab from the request crumb reaches every header action, each inside the viewport when focused.
      await pg.locator('.crumbs .crumb').last().focus();
      const seen = new Set();
      for (let i = 0; i < 12 && seen.size < n; i++) {
        await pg.keyboard.press('Tab');
        const f = await pg.evaluate(() => { const a = document.activeElement; const r = a.getBoundingClientRect(); const act = a.closest('.page-actions'); return { inActions: !!act, key: act ? [...act.querySelectorAll('button, a, input, summary')].indexOf(a) : -1, x0: r.left, x1: r.right, y0: r.top, y1: r.bottom, vw: innerWidth, vh: innerHeight, hidden: a.type === 'file' }; });
        if (!f.inActions) continue;
        if (!f.hidden) assert.ok(f.x0 >= 0 && f.x1 <= f.vw + 1 && f.y0 >= 0 && f.y1 <= f.vh + 1, `${label}: focused header control ${f.key} is outside the viewport`);
        seen.add(f.key);
      }
      assert.ok(seen.size >= n - 1, `${label}: Tab reached ${seen.size} of ${n} header actions`);
    }
  };
  for (const w of [390, 1080, 1081, 1240, 1440]) {
    await page.setViewportSize({ width: w, height: w < 640 ? 844 : 900 });
    await run(page, `${w}`);
  }
  // 200% zoom of a 1440x900 window: layout at 720x450 CSS px, device scale 2.
  const zctx = await browser.newContext({ viewport: { width: 720, height: 450 }, deviceScaleFactor: 2 });
  await zctx.addCookies(await page.context().cookies()); // same workspace as the reviews created above
  const z = await zctx.newPage();
  await z.addInitScript(() => { try { localStorage.setItem('cadence.guest', '1'); } catch {} });
  try { await go(z, '/'); await run(z, '200% zoom'); } finally { await zctx.close(); }
});

// Ruling 2: QB card. "Imported — unverified" always visible; "Not bound to this PR" as a second warning on mismatch;
// "Identifiers match" as plain text only on proven matches; unknown stays unknown; "Applies to old head <sha>" as
// metadata by the head (stale warning, disabled actions kept); file outcome secondary; criterion-level trust visible.
const qbPills = (qb) => qb.locator('.ev-line .pill').allInnerTexts().then((a) => a.map((t) => t.trim()));
test('KAN-153 11415 ruling 2: QB card shows Imported — unverified always, Not bound only on mismatch, Identifiers match as plain text only when proven, unknown stays unknown', async (page) => {
  const { id, review, link } = await seededReviewParts(page);
  const crit = review.items.map((i) => i.text);
  const crits = [{ id: 'C1', title: crit[0], automated: { status: 'passed', source: 'executed-check', evidence: 'CHK-1 passed' } }];
  await apiJson(page, 'POST', `/api/reviews/${id}/evidence`, { schema: 'qb-review-evidence/1', outcome: 'VERIFIED', binding: { status: 'bound', base_sha: link.pr.base_sha, head_sha: review.head_sha, run_id: 'run-11415', problems: [] }, criteria: crits });
  await page.reload(); await page.waitForSelector('[data-ready="true"]');
  let qb = page.getByTestId('qb-summary');
  assert.deepEqual(await qbPills(qb), ['Imported — unverified'], 'proven match: one warning pill');
  const match = qb.getByTestId('qb-identifiers');
  assert.equal((await match.innerText()).trim(), 'Identifiers match');
  assert.equal(await match.evaluate((e) => e.classList.contains('pill') || !!e.closest('.pill')), false, 'Identifiers match is plain text');
  await qb.getByText(/Cadence has not run these checks/).waitFor(); // never implies the run is verified
  await qb.getByTestId('qb-outcome').getByText('Reported by the file: verified').waitFor();
  assert.ok(await qb.getByTestId('qb-outcome').evaluate((e) => e.classList.contains('muted')), 'file outcome stays secondary');
  const c1 = page.getByTestId('criterion-card').nth(0).locator('[data-evidence="automated"]');
  await c1.getByText('Imported — unverified', { exact: true }).waitFor();
  await c1.getByText('Unknown', { exact: true }).waitFor();
  // Mismatch: both warnings, no match text.
  await apiJson(page, 'POST', `/api/reviews/${id}/evidence`, { schema: 'qb-review-evidence/1', binding: { status: 'bound', base_sha: link.pr.base_sha, head_sha: 'f'.repeat(40), run_id: 'r2', problems: [] }, criteria: crits });
  await page.reload(); await page.waitForSelector('[data-ready="true"]');
  qb = page.getByTestId('qb-summary');
  assert.deepEqual(await qbPills(qb), ['Imported — unverified', 'Not bound to this PR']);
  assert.equal(await qb.getByText('Identifiers match', { exact: true }).count(), 0, 'no match text on a mismatch');
  // Unknown (binding not recorded on the stored evidence): neither match nor mismatch is claimed.
  await page.route(new RegExp(`/api/reviews/${id}$`), async (route) => {
    const res = await route.fetch(); const j = await res.json();
    const q = { ...j.review.qb_evidence }; delete q.matches_link; delete q.bound; q.mismatch = [];
    j.review = { ...j.review, qb_evidence: q };
    route.fulfill({ response: res, body: JSON.stringify(j) });
  });
  await page.reload(); await page.waitForSelector('[data-ready="true"]');
  qb = page.getByTestId('qb-summary');
  assert.deepEqual(await qbPills(qb), ['Imported — unverified'], 'unknown: only the trust warning');
  assert.equal(await qb.getByTestId('qb-identifiers').count(), 0, 'unknown is never shown as a match');
  await qb.getByText(/^Binding unknown:/).waitFor();
  await page.getByTestId('criterion-card').nth(0).locator('[data-evidence="automated"]').getByText('Unknown', { exact: true }).waitFor();
});

test('KAN-153 11415 ruling 2: on a superseded review "Applies to old head <sha>" is metadata by the head, not a QB pill; the stale warning and disabled actions stay', async (page) => {
  if (REAL) return;
  const ids = await seedStock(page);
  const cur = await apiJson(page, 'GET', `/api/reviews/${ids.reviews.current}`);
  const old = await apiJson(page, 'GET', `/api/reviews/${ids.reviews.superseded}`);
  await apiJson(page, 'POST', `/api/reviews/${ids.reviews.current}/evidence`, { schema: 'qb-review-evidence/1', outcome: 'VERIFIED', binding: { status: 'bound', base_sha: cur.link.pr.base_sha, head_sha: cur.review.head_sha, run_id: 'run-old', problems: [] }, criteria: [] });
  const qbEv = (await apiJson(page, 'GET', `/api/reviews/${ids.reviews.current}`)).review.qb_evidence;
  await page.route(new RegExp(`/api/reviews/${ids.reviews.superseded}$`), async (route) => {
    const res = await route.fetch(); const j = await res.json();
    j.review = { ...j.review, qb_evidence: qbEv };
    route.fulfill({ response: res, body: JSON.stringify(j) });
  });
  for (const [w, hgt] of [[1440, 900], [390, 844]]) {
    await page.setViewportSize({ width: w, height: hgt });
    await go(page, `/reviews/${ids.reviews.superseded}`);
    const sha = old.review.head_sha.slice(0, 7);
    const qb = page.getByTestId('qb-summary');
    assert.deepEqual(await qbPills(qb), ['Imported — unverified'], 'no old-head pill in the QB card');
    assert.equal(await qb.getByText(/Applies to old head/).count(), 0, 'old head is not repeated in the QB card');
    const meta = page.getByTestId('review-head');
    assert.equal((await meta.innerText()).replace(/\s+/g, ' ').trim(), `Applies to old head ${sha}`);
    assert.equal(await meta.evaluate((e) => e.classList.contains('pill')), false, 'metadata, not a pill');
    await page.getByTestId('stale-banner').waitFor();
    assert.equal(await page.getByTestId('criterion-card').nth(0).getByRole('button', { name: 'Save decision' }).isDisabled(), true, 'actions stay disabled');
  }
  // A current review keeps the plain "head <sha>".
  await go(page, `/reviews/${ids.reviews.current}`);
  assert.equal((await page.getByTestId('review-head').innerText()).replace(/\s+/g, ' ').trim(), `head ${cur.review.head_sha.slice(0, 7)}`);
});

// ---------------------------------------------------------------- runner
(async () => {
  if (process.env.SHOTS) fs.mkdirSync(SHOT_DIR, { recursive: true });
  if (REAL) {
    BASE = process.env.CADENCE_URL.replace(/\/$/, '');
  } else {
    server = createServer({ env: 'staging' });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    BASE = `http://127.0.0.1:${server.address().port}`;
  }
  const sess = await fetch(BASE + '/api/session');
  const sj = await sess.json();
  AUTH_ON = sj.auth.github === 'on';
  SIGNED_IN = !!sj.auth.signed_in;
  const ck = (sess.headers.get('set-cookie') || '').split(';')[0];
  AI_ON = !!(await (await fetch(BASE + '/api/ai', { headers: ck ? { cookie: ck } : {} })).json()).ai.enabled;
  MODE = SIGNED_IN ? (AI_ON ? 'signed-in-ai-on' : 'signed-in-ai-off') : (AUTH_ON ? 'guest-on' : 'guest-off');
  console.log(`# mode ${MODE} (auth.github ${AUTH_ON ? 'on' : 'off'}) at ${BASE}`);
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const only = process.env.ONLY;
  let pass = 0; let fail = 0;
  for (const t of tests) {
    if (only && !t.name.includes(only)) continue;
    const viewport = t.viewport || (t.name.startsWith('390px') ? { width: 390, height: 844 } : undefined);
    const page = await newPage(viewport);
    try {
      await t.fn(page);
      await page.assertClean();
      console.log(`ok   - ${t.name}`); pass++;
    } catch (e) {
      console.log(`FAIL - ${t.name}\n       ${String(e && e.message || e).split('\n').slice(0, 6).join('\n       ')}`); fail++;
    } finally {
      await page.context().close();
    }
  }
  await browser.close();
  if (server) server.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
