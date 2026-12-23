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
const AI_DISABLED = 'Not enabled on staging — paid inference awaiting owner approval';
const RETRO = 'Retrospective — written after the change';
const FIXTURE_TIP = 'Illustrates the finding format; no model was called';

let BASE; let browser; let server;
const tests = [];
const test = (name, fn) => tests.push({ name, fn });

async function newPage(viewport = { width: 1440, height: 900 }) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  const problems = [];
  page.on('console', (m) => { if (m.type() === 'error' || /Content Security Policy/i.test(m.text())) problems.push(`console ${m.type()}: ${m.text()}`); });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('dialog', async (d) => { problems.push(`native dialog used: ${d.type()} ${d.message()}`); await d.dismiss(); });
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
async function seed(page) {
  await go(page, '/');
  await page.getByRole('button', { name: 'Load fixture demo' }).click();
  await page.getByText('Add shipping without changing tax rounding').first().waitFor();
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
  await page.getByText('Guest workspace').first().waitFor();
  const nav = page.getByRole('navigation', { name: 'Main' });
  for (const n of ['Overview', 'Requests', 'Reviews', 'Repositories', 'Settings']) await nav.getByRole('link', { name: n }).waitFor();
  await page.getByRole('link', { name: /Start a review/ }).first().waitFor();
  await page.getByRole('link', { name: /Import a PR/ }).first().waitFor();
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  for (const d of ["default-src 'self'", "img-src 'self' data:", "style-src 'self'", "script-src 'self'", "connect-src 'self'"]) assert.ok(csp.includes(d), 'CSP missing ' + d);
  const inline = await page.evaluate(() => [...document.querySelectorAll('script:not([src]), style, [style]')].length);
  assert.equal(inline, 0, 'no inline scripts/styles');
  await shot(page, 'overview-empty');
});

test('routes: nav clicks and deep-link reloads', async (page) => {
  await go(page, '/');
  const nav = page.getByRole('navigation', { name: 'Main' });
  const map = [['Requests', '/requests', 'Requests'], ['Reviews', '/reviews', 'Reviews'], ['Repositories', '/repositories', 'Repositories'], ['Settings', '/settings', 'Settings'], ['Overview', '/', 'Overview']];
  for (const [label, url, title] of map) {
    await nav.getByRole('link', { name: label }).click();
    await page.waitForURL(BASE + url);
    await h1(page).filter({ hasText: title }).waitFor();
    assert.equal(await nav.getByRole('link', { name: label }).getAttribute('aria-current'), 'page');
  }
  const deep = [['/', 'Overview'], ['/requests', 'Requests'], ['/requests/new', 'Start a review'], ['/reviews', 'Reviews'], ['/repositories', 'Repositories'], ['/settings', 'Settings'], ['/import', 'Import a PR']];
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
  await timeline.getByText(/sha256:[0-9a-f]{8}/).first().waitFor();
  await page.getByText('Export includes one row per invoice').first().waitFor();
  // Link refused before approval
  const linkBox = page.getByTestId('link-pr');
  await linkBox.getByText('Approve a version before linking a PR').waitFor();
  assert.equal(await linkBox.getByLabel('Pull request URL').isDisabled(), true);
  assert.equal(await linkBox.getByRole('button', { name: 'Link PR' }).isDisabled(), true);
  await shot(page, 'request-draft');
  // Approve
  await page.getByRole('button', { name: 'Approve v1' }).click();
  await timeline.getByText('Approved').first().waitFor();
  assert.equal(await linkBox.getByLabel('Pull request URL').isDisabled(), false);
  // Link the fixture PR
  await linkBox.getByLabel('Pull request URL').fill('fixture:invoice-js#1');
  await linkBox.getByRole('button', { name: 'Link PR' }).click();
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
    await card.locator('[data-evidence="ai"]').getByText(AI_DISABLED).waitFor();
    await card.locator('[data-evidence="rule"]').getByText('Rules').first().waitFor();
    await card.locator('[data-evidence="human"]').getByText('Your decision').first().waitFor();
  }
  assert.equal(await page.locator('[data-verdict], .verdict').count(), 0, 'no merged verdict');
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
  await shot(page, 'review-stale');
});

test('fixture demo: labelled seed, fixture finding pill, highlighted lines, export', async (page) => {
  await go(page, '/');
  await page.getByText(/fixture data/i).first().waitFor();
  await seed(page);
  await page.getByTestId('count-requests').getByText('1').waitFor();
  await page.getByTestId('activity').getByText(/Fixture (demo loaded|scenario seeded)/).waitFor();
  await shot(page, 'overview');
  await go(page, '/requests');
  await page.getByTestId('request-row').first().getByText('Fixture').waitFor();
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
  const href = await page.getByRole('link', { name: 'Export' }).getAttribute('href');
  assert.match(href, /^\/api\/reviews\/rev_[a-z2-7]{12}\/export$/);
  await page.getByRole('button', { name: 'Attach QB evidence' }).waitFor();
  await shot(page, 'review');
});

test('retrospective import is labelled everywhere; PR description kept separate', async (page) => {
  await go(page, '/import');
  await page.getByText(RETRO).first().waitFor();
  await shot(page, 'import');
  await page.getByLabel('Pull request URL').fill('fixture:invoice-js#1');
  await page.getByRole('button', { name: 'Import as retrospective' }).click();
  await page.waitForURL(/\/requests\/req_/);
  await page.waitForSelector('[data-ready="true"]');
  await page.getByTestId('retro-label').getByText(RETRO).waitFor();
  const box = page.locator('details', { hasText: "PR description (author's, not pre-change intent)" });
  await box.waitFor();
  assert.equal(await box.evaluate((d) => d.open), false, 'collapsed by default');
  await shot(page, 'request-retro');
  await go(page, '/requests');
  await page.getByTestId('request-row').first().getByText(RETRO).waitFor();
});

test('retrospective loop: add criteria, approve, re-link, review; unbound QB evidence stays Unknown', async (page) => {
  await go(page, '/import');
  await page.getByLabel('Pull request URL').fill('fixture:invoice-js#1');
  await page.getByRole('button', { name: 'Import as retrospective' }).click();
  await page.waitForURL(/\/requests\/req_/);
  await page.waitForSelector('[data-ready="true"]');
  const reqUrl = page.url();
  assert.equal(await page.getByTestId('linked-pr').first().getByRole('button', { name: 'Start review' }).isDisabled(), true, 'no criteria yet');
  await page.getByRole('link', { name: /Edit/ }).first().click();
  await page.getByLabel('Criterion C1', { exact: true }).fill('Shipping is added after tax.');
  await page.getByRole('button', { name: 'Save version 2' }).click();
  await page.waitForURL(reqUrl);
  await page.getByRole('button', { name: 'Approve v2' }).click();
  const linkBox = page.getByTestId('link-pr');
  await page.waitForFunction(() => { const i = document.querySelector('[data-testid="link-pr"] input'); return i && !i.disabled && i.value === 'fixture:invoice-js#1'; });
  await linkBox.getByRole('button', { name: 'Link PR' }).click();
  const v2link = page.getByTestId('linked-pr').filter({ hasText: 'Bound to v2' });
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

test('repositories: add and remove', async (page) => {
  if (REAL) {
    // No external network in tests: the real Worker validates new repos on api.github.com, so only exercise remove.
    await seed(page);
    await go(page, '/repositories');
    const fx = page.getByTestId('repo-row').filter({ hasText: 'fixture/invoice-js' });
    await fx.getByText('Fixture', { exact: true }).waitFor();
    await fx.getByRole('button', { name: /Remove/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
    await fx.waitFor({ state: 'detached' });
    await page.getByText(/No repositories yet/).waitFor();
    return;
  }
  await go(page, '/repositories');
  await page.getByText(/No repositories yet/).waitFor();
  await page.getByLabel('Repository').fill('octocat/hello-world');
  await page.getByRole('button', { name: 'Add repository' }).click();
  const row = page.getByTestId('repo-row').filter({ hasText: 'octocat/hello-world' });
  await row.waitFor();
  await shot(page, 'repositories');
  await row.getByRole('button', { name: /Remove/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await row.waitFor({ state: 'detached' });
});

test('settings: usage card, typed-confirmation reset in an in-page modal', async (page) => {
  await seed(page);
  await go(page, '/settings');
  await page.getByText('AI review: disabled — awaiting spending caps (KAN-132)').waitFor();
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
  await page.getByRole('button', { name: /theme/i }).first().click();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
  await page.reload(); await page.waitForSelector('[data-ready="true"]');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light');
  await shot(page, 'requests-light');
});

test('390px: no horizontal overflow on every screen; sidebar collapses to a menu', async (page) => {
  await seed(page);
  const reqId = await page.evaluate(async () => (await (await fetch('/api/requests')).json()).requests[0].id);
  const revId = await page.evaluate(async () => (await (await fetch('/api/reviews')).json()).reviews[0].id);
  const routes = ['/', '/requests', '/requests/new', `/requests/${reqId}`, '/reviews', `/reviews/${revId}`, '/repositories', '/settings', '/import'];
  const names = ['overview', 'requests', 'request-new', 'request', 'reviews', 'review', 'repositories', 'settings', 'import'];
  for (let i = 0; i < routes.length; i++) {
    await go(page, routes[i]);
    const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    assert.ok(sw <= cw, `${routes[i]} overflows: scrollWidth ${sw} > ${cw}`);
    await shot(page, names[i]);
  }
  const nav = page.getByRole('navigation', { name: 'Main' });
  assert.equal(await nav.isVisible(), false, 'sidebar hidden at 390px');
  await page.getByRole('button', { name: 'Open menu' }).click();
  await nav.waitFor({ state: 'visible' });
  await shot(page, 'menu-open');
  await nav.getByRole('link', { name: 'Requests' }).click();
  await page.waitForURL(BASE + '/requests');
  await nav.waitFor({ state: 'hidden' });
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
