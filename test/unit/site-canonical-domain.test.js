/**
 * The site moved to https://quarterbackdev.com (same Cloudflare Worker). Search engines and link
 * previews must point at the domain, not the workers.dev host:
 *   - built index.html and developers.html: canonical, og:url, og:image, twitter:image and the
 *     JSON-LD "url" use https://quarterbackdev.com, and none of those tags mention velorallc.workers.dev;
 *   - robots.txt and sitemap.xml point at the domain;
 *   - the committed pages equal a fresh `node build.js` (src/ + build.js are the source of truth);
 *   - KAN-37 (disclosed in #52): every page's canonical is a URL the sitemap lists, with no .html
 *     suffix (Cloudflare 307-redirects /page.html to /page). Pre-fix: privacy.html's canonical was
 *     /privacy.html while the sitemap listed /privacy.
 * Out of scope here (kept on purpose): SIGNUP_API's workers.dev entry, staging/preview URLs and
 * _worker.js DEFAULT_SITE (production sets SITE_URL).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const SITE_DIR = path.join(__dirname, '..', '..', 'landing_page');
const DOMAIN = 'https://quarterbackdev.com';
const read = (f) => fs.readFileSync(path.join(SITE_DIR, f), 'utf8');

const PAGES = [
  { file: 'index.html', url: `${DOMAIN}/` },
  { file: 'developers.html', url: `${DOMAIN}/developers` },
];

function metaTags(html) {
  const tags = {
    canonical: (html.match(/<link rel="canonical" href="([^"]*)">/) || [])[1],
    ogUrl: (html.match(/<meta property="og:url"\s+content="([^"]*)">/) || [])[1],
    ogImage: (html.match(/<meta property="og:image"\s+content="([^"]*)">/) || [])[1],
    twitterImage: (html.match(/<meta name="twitter:image"\s+content="([^"]*)">/) || [])[1],
  };
  const ld = (html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/) || [])[1];
  tags.jsonLdUrl = ld ? JSON.parse(ld).url : undefined;
  return tags;
}

for (const { file, url } of PAGES) {
  test(`${file}: canonical, og:url, og:image, twitter:image and JSON-LD url use ${DOMAIN}`, () => {
    const t = metaTags(read(file));
    assert.equal(t.canonical, url);
    assert.equal(t.ogUrl, url);
    // KAN-158: the homepage has its own Cadence share image; /developers keeps og-image.png. Both on the domain.
    const img = file === 'index.html' ? 'og-cadence.png' : 'og-image.png';
    assert.equal(t.ogImage, `${DOMAIN}/${img}`);
    assert.equal(t.twitterImage, `${DOMAIN}/${img}`);
    assert.equal(t.jsonLdUrl, url);
    for (const [k, v] of Object.entries(t)) assert.doesNotMatch(v, /velorallc\.workers\.dev/, k);
  });
}

test('robots.txt and sitemap.xml point at the domain', () => {
  assert.match(read('robots.txt'), /^Sitemap: https:\/\/quarterbackdev\.com\/sitemap\.xml$/m);
  const sitemap = read('sitemap.xml');
  const locs = [...sitemap.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]);
  assert.ok(locs.length > 0);
  for (const l of locs) assert.ok(l.startsWith(`${DOMAIN}/`), l);
  assert.doesNotMatch(sitemap, /velorallc\.workers\.dev/);
});

test('every page canonical is listed in the sitemap and is not a redirecting .html URL', () => {
  const locs = new Set([...read('sitemap.xml').matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]));
  const pages = ['index.html', 'developers.html', 'research.html', 'engineering.html', 'privacy.html'];
  let checked = 0;
  for (const file of pages) {
    const canonical = (read(file).match(/<link rel="canonical" href="([^"]*)">/) || [])[1];
    if (!canonical) continue;
    checked++;
    assert.doesNotMatch(canonical, /\.html$/, `${file}: canonical ${canonical} redirects (307) on Cloudflare`);
    assert.ok(locs.has(canonical), `${file}: canonical ${canonical} is not in sitemap.xml`);
  }
  assert.equal(read('privacy.html').match(/<link rel="canonical" href="([^"]*)">/)[1], `${DOMAIN}/privacy`);
  assert.ok(checked >= 4, `only ${checked} canonicals found`);
});

test('the committed pages equal a fresh build', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-site-build-'));
  try {
    fs.cpSync(path.join(SITE_DIR, 'src'), path.join(tmp, 'src'), { recursive: true });
    fs.copyFileSync(path.join(SITE_DIR, 'build.js'), path.join(tmp, 'build.js'));
    execFileSync(process.execPath, ['build.js'], { cwd: tmp, stdio: 'ignore' });
    for (const { file } of PAGES) {
      assert.equal(fs.readFileSync(path.join(tmp, file), 'utf8'), read(file), `${file} is stale: run node build.js`);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
