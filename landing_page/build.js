// Run: node build.js
// Assembles the section files in src/ into two pages:
//   index.html      — the homepage, written for a non-technical visitor
//   developers.html — the technical page (served at /developers)
// {{ORBIT}} in a section is replaced by src/orbit.svg.html (the decorative hero orbit).
// src/styles/signup.css (KAN-67) is loaded last on both pages: the signup form's colours and states.
// #top is the page wrapper: the footer's Back to top link targets it (focusable with tabindex=-1; src/scripts/top.js).
const fs = require('fs');

const SITE = 'https://quarterbackdev.com';
const ORBIT = fs.readFileSync('src/orbit.svg.html', 'utf8').trim();

const PAGES = [
  {
    file: 'index.html',
    path: '/',
    // KAN-154 homepage V3 (KAN-158): Cadence leads; the technical run follows under "Under the hood of Quarterback"
    // KAN-162 Option B (preview): home-atx-strip, the atx/founders directory row, sits between the hero and the Cadence story
    title: 'Quarterback Cadence | Review GitHub pull requests against requirements',
    description: 'Write down what a change should do. Link a public GitHub pull request and compare its diff with your approved requirements in Cadence.',
    sections: ['home-nav', 'home-hero', 'home-atx-strip', 'home-cadence-blueprint', 'home-cadence', 'home-logos', 'home-under-hood', 'home-blueprint', 'home-inspect', 'home-result', 'home-progress', 'home-final', 'beta-cta', 'footer'],
    ogImage: 'og-cadence.png',
    ogAlt: 'Quarterback Cadence shows an approved requirement beside a pull request.',
    // Cadence is a web app: no CLI-only operating-system requirement in the homepage's structured data
    jsonLd: (d, url) => ({
      '@context': 'https://schema.org',
      '@type': 'WebApplication',
      name: 'Quarterback Cadence',
      description: d,
      url,
      applicationCategory: 'DeveloperApplication',
      browserRequirements: 'Requires a modern web browser',
      author: { '@type': 'Organization', name: 'Velora', url: 'https://velorallc.netlify.app/' },
    }),
    // Homepage design (2026-11-09): warm-white shell, Inter, its own stylesheet
    shell: 'class="qbh"',
    themeColor: '#f7f7f7',
    preloads: ['src/fonts/inter/inter-latin-wght.woff2'],
    styles: ['src/styles/fonts.css', 'src/styles/main.css', 'src/styles/home.css', 'src/styles/home-v3.css', 'src/styles/cadence-blueprint.css', 'src/styles/atx-strip.css', 'src/styles/results.css', 'src/styles/evidence.css', 'src/styles/blueprint.css', 'src/styles/footer.css', 'src/styles/signup.css'],
    // collapse.js (KAN-120): closes the long evidence <details> below 768px before the other scripts measure
    scripts: ['src/scripts/collapse.js', 'src/scripts/evidence.js', 'src/scripts/blueprint.js', 'src/scripts/top.js', 'src/scripts/cadence-blueprint.js', 'src/scripts/hero-tiles.js', 'src/scripts/atx-strip.js'],
  },
  {
    file: 'developers.html',
    path: '/developers',
    title: 'Quarterback for developers: check AI-written code against requirements you approve',
    description: 'Claude Code in an isolated sandbox, your tests and executable contract checks on the captured change, evidence and a reviewable patch. Stated scope, a real run, dated progress and evidence with its limits.',
    sections: ['nav', 'hero', 'example', 'steps', 'supported', 'progress', 'evidence', 'beta-cta', 'footer'],
    shell: `style="width: 100%; background: #0B0B0B; color: #F5F5F5; font-family: 'IBM Plex Sans', 'Helvetica Neue', sans-serif; -webkit-font-smoothing: antialiased;"`,
    themeColor: '#0B0B0B',
    // KAN-67 v2: the footer (wordmark + Back to top) is set in Inter, as on the homepage
    preloads: ['src/fonts/font-25.woff2', 'src/fonts/font-21.woff2', 'src/fonts/inter/inter-latin-wght.woff2'],
    styles: ['src/styles/fonts.css', 'src/styles/main.css', 'src/styles/footer.css', 'src/styles/signup.css'],
    scripts: ['src/scripts/collapse.js', 'src/scripts/top.js'],
  },
];

const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

function build(page) {
  let body = '';
  page.sections.forEach((s, i) => {
    const content = fs.readFileSync(`src/${s}.html`, 'utf8').trim().replace('{{ORBIT}}', ORBIT);
    body += `\n\n  <!-- ============================================================ -->\n`;
    body += `  <!-- SECTION: ${s.toUpperCase()} → edit: src/${s}.html -->\n`;
    body += `  <!-- ============================================================ -->\n`;
    if (i === 1) body += '  <main id="main" tabindex="-1">\n';
    if (s === 'footer') body += '  </main>\n';
    // Every line is indented, so <pre> blocks are written on one line with &#10; for breaks
    body += '  ' + content.split('\n').join('\n  ') + '\n';
  });
  const url = SITE + page.path;
  const t = esc(page.title), d = esc(page.description);
  const ogImage = `${SITE}/${page.ogImage || 'og-image.png'}`;
  const ogAlt = esc(page.ogAlt || 'Quarterback: review AI-written code with evidence. Early beta.');
  // Default structured data: the original block, byte for byte (developers.html stays unchanged)
  const ld = page.jsonLd
    ? JSON.stringify(page.jsonLd(page.description, url), null, 2).split('\n').join('\n  ')
    : `{
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    "name": "Quarterback",
    "description": "${d}",
    "url": "${url}",
    "applicationCategory": "DeveloperApplication",
    "operatingSystem": "Ubuntu 24.04",
    "author": { "@type": "Organization", "name": "Velora", "url": "https://velorallc.netlify.app/" }
  }`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="theme-color" content="${page.themeColor}">
  <title>${t}</title>
  <meta name="description" content="${d}">
  <link rel="canonical" href="${url}">

  <link rel="icon" type="image/svg+xml" href="./favicon.svg">
  <link rel="icon" type="image/png" href="./favicon.png">
  <link rel="apple-touch-icon" href="./apple-touch-icon.png">

  <meta property="og:type"         content="website">
  <meta property="og:site_name"    content="Quarterback">
  <meta property="og:url"          content="${url}">
  <meta property="og:title"        content="${t}">
  <meta property="og:description"  content="${d}">
  <meta property="og:image"        content="${ogImage}">
  <meta property="og:image:width"  content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt"    content="${ogAlt}">
  <meta name="twitter:card"        content="summary_large_image">
  <meta name="twitter:title"       content="${t}">
  <meta name="twitter:description" content="${d}">
  <meta name="twitter:image"       content="${ogImage}">
  <meta name="referrer" content="strict-origin-when-cross-origin">

  <script type="application/ld+json">
  ${ld}
  </script>

${page.preloads.map((f) => `  <link rel="preload" href="./${f}" as="font" type="font/woff2" crossorigin>`).join('\n')}
${page.styles.map((f) => `  <link rel="stylesheet" href="./${f}">`).join('\n')}
</head>
<body>
<a class="qb-skip" href="#main">Skip to content</a>
<div id="top" tabindex="-1" ${page.shell}>${body}
</div>

<script src="./src/scripts/interactions.js" defer></script>
${(page.scripts || []).map((f) => `<script src="./${f}" defer></script>\n`).join('')}</body>
</html>
`;
}

for (const page of PAGES) {
  const html = build(page);
  fs.writeFileSync(page.file, html);
  console.log(`Built ${page.file} (${html.length} chars)`);
}
