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
    title: 'Quarterback: review AI-written code with evidence',
    description: 'Approve the requirements. Quarterback runs Claude Code, checks the change, and gives you a patch to review. Supervised demos.',
    sections: ['home-nav', 'home-hero', 'home-logos', 'home-cadence', 'home-blueprint', 'home-inspect', 'home-result', 'home-progress', 'beta-cta', 'footer'],
    // Homepage design (2026-11-09): warm-white shell, Inter, its own stylesheet
    shell: 'class="qbh"',
    themeColor: '#f7f7f7',
    preloads: ['src/fonts/inter/inter-latin-wght.woff2'],
    styles: ['src/styles/fonts.css', 'src/styles/main.css', 'src/styles/home.css', 'src/styles/results.css', 'src/styles/evidence.css', 'src/styles/blueprint.css', 'src/styles/footer.css', 'src/styles/signup.css'],
    // collapse.js (KAN-120): closes the long evidence <details> below 768px before the other scripts measure
    scripts: ['src/scripts/collapse.js', 'src/scripts/evidence.js', 'src/scripts/blueprint.js', 'src/scripts/top.js', 'src/scripts/cadence.js'],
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
  <meta property="og:image"        content="${SITE}/og-image.png">
  <meta property="og:image:width"  content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt"    content="Quarterback: review AI-written code with evidence. Early beta.">
  <meta name="twitter:card"        content="summary_large_image">
  <meta name="twitter:title"       content="${t}">
  <meta name="twitter:description" content="${d}">
  <meta name="twitter:image"       content="${SITE}/og-image.png">
  <meta name="referrer" content="strict-origin-when-cross-origin">

  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    "name": "Quarterback",
    "description": "${d}",
    "url": "${url}",
    "applicationCategory": "DeveloperApplication",
    "operatingSystem": "Ubuntu 24.04",
    "author": { "@type": "Organization", "name": "Velora", "url": "https://velorallc.netlify.app/" }
  }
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
