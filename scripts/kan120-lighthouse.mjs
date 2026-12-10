#!/usr/bin/env node
/**
 * KAN-120 Lighthouse runs (senior ruling 10989): mobile preset (Lighthouse's default form factor, simulated
 * throttling), N cold runs per page (default 3, each with a fresh Chrome profile), every run's JSON kept,
 * medians summarised. Lighthouse and Chrome are NOT repo dependencies: pass their locations.
 *
 *   CHROME_PATH=<chrome> node scripts/kan120-lighthouse.mjs --lh <dir>/node_modules/lighthouse --root landing_page --out <dir>
 *   CHROME_PATH=<chrome> node scripts/kan120-lighthouse.mjs --lh <dir>/node_modules/lighthouse --url https://quarterbackdev.com --out <dir>
 *
 * Options: --pages /,/developers   --runs 3   --chrome <path> (instead of CHROME_PATH)
 * --root serves the directory on 127.0.0.1 (random port; / -> index.html, /developers -> developers.html):
 * a LAB measurement of the files, with no CDN, compression or caching, so it is not the live site.
 * Thresholds on the medians: Performance >= 90; Accessibility, Best Practices, SEO >= 95; LCP <= 2.5 s; CLS <= 0.1.
 * INP is NOT measured (Lighthouse navigation mode has no interactions; record interaction traces separately).
 * Writes <out>/<page>/run-<n>.json, <out>/summary.json and <out>/summary.md. Exit 1 if a median misses a threshold.
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';

const argv = process.argv.slice(2);
const args = {};
for (let i = 0; i < argv.length; i++) {
  if (!argv[i].startsWith('--')) continue;
  const k = argv[i].slice(2); const n = argv[i + 1];
  if (n === undefined || n.startsWith('--')) args[k] = true; else { args[k] = n; i++; }
}
const CHROME = args.chrome || process.env.CHROME_PATH;
if (!args.lh || !args.out || (!args.root && !args.url) || !CHROME) {
  console.error('usage: CHROME_PATH=<chrome> node scripts/kan120-lighthouse.mjs --lh <path to lighthouse package> (--root landing_page | --url https://host) --out <dir> [--pages /,/developers] [--runs 3]');
  process.exit(2);
}
const redact = (s) => String(s).replace(/(^|[\s"'(=:]|file:\/\/)\/(Users|home)\/[^/\s"']+/g, '$1~').replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '<email>');
const LH = path.resolve(args.lh);
const LH_CLI = path.join(LH, JSON.parse(fs.readFileSync(path.join(LH, 'package.json'), 'utf8')).bin.lighthouse);
const LH_VERSION = JSON.parse(fs.readFileSync(path.join(LH, 'package.json'), 'utf8')).version;
const OUT = path.resolve(args.out);
const PAGES = String(args.pages || '/,/developers').split(',');
const RUNS = parseInt(args.runs || '3', 10);
const CATEGORIES = ['performance', 'accessibility', 'best-practices', 'seo'];
const T = { performance: 90, accessibility: 95, 'best-practices': 95, seo: 95, lcpMs: 2500, cls: 0.1 };

const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml', '.mp4': 'video/mp4', '.webm': 'video/webm' };
function serve(rootDir) {
  const root = path.resolve(rootDir);
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p === '/') p = '/index.html'; else if (p === '/developers' || p === '/developers/') p = '/developers.html';
    const file = path.join(root, path.normalize(p));
    if (!file.startsWith(root + path.sep)) { res.writeHead(403); return res.end(); }
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) { res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('not found'); }
      res.writeHead(200, { 'content-type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'content-length': st.size, 'cache-control': 'no-store' });
      fs.createReadStream(file).pipe(res);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) })));
}

const median = (xs) => { const v = xs.filter((x) => typeof x === 'number').sort((a, b) => a - b); if (!v.length) return null; const m = Math.floor(v.length / 2); return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
const git = (a) => { try { return execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; } };

// async spawn: the static server lives in this process, so the event loop must stay free
async function runOnce(url, file) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'kan120-lh-'));
  try {
    const r = await new Promise((resolve) => {
      const ch = spawn(process.execPath, [LH_CLI, url, '--output=json', `--output-path=${file}`, `--only-categories=${CATEGORIES.join(',')}`, '--quiet',
        `--chrome-flags=--headless=new --no-first-run --no-default-browser-check --user-data-dir=${profile}`], { env: { ...process.env, CHROME_PATH: CHROME } });
      let stderr = ''; ch.stderr.on('data', (d) => { stderr += d; });
      const timer = setTimeout(() => ch.kill('SIGTERM'), 240000);
      ch.on('close', (status) => { clearTimeout(timer); resolve({ status, stderr }); });
    });
    if (r.status !== 0) throw new Error(`lighthouse exited ${r.status}: ${redact((r.stderr || '').slice(-800))}`);
  } finally { fs.rmSync(profile, { recursive: true, force: true }); }
  const lhr = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, redact(JSON.stringify(lhr)));
  const a = lhr.audits;
  const num = (k) => (a[k] && typeof a[k].numericValue === 'number' ? a[k].numericValue : null);
  return {
    scores: Object.fromEntries(CATEGORIES.map((c) => [c, lhr.categories[c] && lhr.categories[c].score !== null ? Math.round(lhr.categories[c].score * 100) : null])),
    lcpMs: num('largest-contentful-paint'), cls: num('cumulative-layout-shift'), fcpMs: num('first-contentful-paint'), tbtMs: num('total-blocking-time'),
    speedIndexMs: num('speed-index'), ttiMs: num('interactive'), totalByteWeight: num('total-byte-weight'),
    lcpElement: (() => { try { return a['largest-contentful-paint-element'].details.items[0].items[0].node.snippet.slice(0, 120); } catch { return null; } })(),
    failingAudits: Object.values(a).filter((x) => x.score !== null && x.score < 0.9 && ['binary', 'numeric', 'metricSavings'].includes(x.scoreDisplayMode) && !/^(metrics|screenshot|final-screenshot|main-thread-tasks)$/.test(x.id)).map((x) => x.id).slice(0, 25),
    runtimeError: lhr.runtimeError ? lhr.runtimeError.code : null, runWarnings: (lhr.runWarnings || []).map(redact),
    meta: { lighthouseVersion: lhr.lighthouseVersion, userAgent: lhr.environment && lhr.environment.hostUserAgent, benchmarkIndex: lhr.environment && lhr.environment.benchmarkIndex, fetchTime: lhr.fetchTime, finalUrl: lhr.finalDisplayedUrl || lhr.finalUrl,
      settings: { formFactor: lhr.configSettings.formFactor, throttlingMethod: lhr.configSettings.throttlingMethod, throttling: lhr.configSettings.throttling, screenEmulation: lhr.configSettings.screenEmulation, emulatedUserAgent: lhr.configSettings.emulatedUserAgent, onlyCategories: lhr.configSettings.onlyCategories } },
  };
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const server = args.root ? await serve(args.root) : null;
  const base = server ? server.base : String(args.url).replace(/\/$/, '');
  const chromeVersion = (() => { try { return execFileSync(CHROME, ['--version'], { encoding: 'utf8' }).trim(); } catch { return 'unknown'; } })();
  const commit = git(['rev-parse', 'HEAD']);
  const dirty = git(['status', '--porcelain', '--', args.root || 'landing_page']);
  const pages = [];
  try {
    for (const p of PAGES) {
      const slug = p === '/' ? 'home' : p.replace(/^\//, '').replace(/[^\w-]+/g, '_');
      fs.mkdirSync(path.join(OUT, slug), { recursive: true });
      const runs = [];
      for (let i = 1; i <= RUNS; i++) {
        const file = path.join(OUT, slug, `run-${i}.json`);
        process.stderr.write(`  ${p} run ${i}/${RUNS}\n`);
        runs.push(await runOnce(base + p, file));
      }
      const med = {
        scores: Object.fromEntries(CATEGORIES.map((c) => [c, median(runs.map((r) => r.scores[c]))])),
        lcpMs: median(runs.map((r) => r.lcpMs)), cls: median(runs.map((r) => r.cls)), fcpMs: median(runs.map((r) => r.fcpMs)), tbtMs: median(runs.map((r) => r.tbtMs)),
        speedIndexMs: median(runs.map((r) => r.speedIndexMs)), totalByteWeight: median(runs.map((r) => r.totalByteWeight)),
      };
      const misses = [];
      for (const c of CATEGORIES) if (med.scores[c] === null || med.scores[c] < T[c]) misses.push(`${c} ${med.scores[c]} < ${T[c]}`);
      if (med.lcpMs === null || med.lcpMs > T.lcpMs) misses.push(`LCP ${Math.round(med.lcpMs)} ms > ${T.lcpMs}`);
      if (med.cls === null || med.cls > T.cls) misses.push(`CLS ${med.cls} > ${T.cls}`);
      pages.push({ page: p, url: redact(base + p), runs, median: med, misses });
    }
  } finally { if (server) await server.close(); }

  const meta = {
    date: new Date().toISOString(), target: server ? `local static server over ${args.root} (LAB: no CDN, compression or caching)` : base,
    lighthouse: LH_VERSION, chrome: chromeVersion, node: process.version, commit, landingPageDirty: !!dirty,
    runsPerPage: RUNS, cold: 'fresh Chrome profile per run (--user-data-dir in a new temp dir)',
    settings: pages[0] && pages[0].runs[0] ? pages[0].runs[0].meta.settings : null, categories: CATEGORIES, thresholds: T,
    inp: 'NOT MEASURED (Lighthouse navigation mode has no user interactions; record interaction traces separately)',
  };
  const summary = { meta, pages: pages.map((p) => ({ page: p.page, url: p.url, median: p.median, misses: p.misses, runs: p.runs.map((r) => ({ scores: r.scores, lcpMs: r.lcpMs, cls: r.cls, fcpMs: r.fcpMs, tbtMs: r.tbtMs, speedIndexMs: r.speedIndexMs, totalByteWeight: r.totalByteWeight, lcpElement: r.lcpElement, failingAudits: r.failingAudits, runtimeError: r.runtimeError, runWarnings: r.runWarnings, benchmarkIndex: r.meta.benchmarkIndex })) })) };
  fs.writeFileSync(path.join(OUT, 'summary.json'), redact(JSON.stringify(summary, null, 2)));
  const f = (x, d = 0) => (x === null || x === undefined ? 'n/a' : Number(x).toFixed(d));
  const lines = [`# KAN-120 Lighthouse (mobile)`, '', `- date: ${meta.date}`, `- target: ${redact(meta.target)}`, `- Lighthouse ${LH_VERSION}; ${chromeVersion}; Node ${process.version}`, `- commit: ${commit}${dirty ? ' (landing_page has uncommitted changes)' : ''}`,
    `- settings: formFactor ${meta.settings && meta.settings.formFactor}, throttling ${meta.settings && meta.settings.throttlingMethod} ${meta.settings ? JSON.stringify(meta.settings.throttling) : ''}, screen ${meta.settings ? JSON.stringify(meta.settings.screenEmulation) : ''}`,
    `- ${RUNS} cold runs per page (${meta.cold}); INP: ${meta.inp}`, '',
    'page | run | perf | a11y | best-practices | seo | LCP ms | CLS | FCP ms | TBT ms | SI ms | bytes', '--- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | ---'];
  for (const p of pages) {
    p.runs.forEach((r, i) => lines.push(`${p.page} | ${i + 1} | ${r.scores.performance} | ${r.scores.accessibility} | ${r.scores['best-practices']} | ${r.scores.seo} | ${f(r.lcpMs)} | ${f(r.cls, 3)} | ${f(r.fcpMs)} | ${f(r.tbtMs)} | ${f(r.speedIndexMs)} | ${f(r.totalByteWeight)}`));
    const m = p.median;
    lines.push(`**${p.page}** | **median** | **${m.scores.performance}** | **${m.scores.accessibility}** | **${m.scores['best-practices']}** | **${m.scores.seo}** | **${f(m.lcpMs)}** | **${f(m.cls, 3)}** | **${f(m.fcpMs)}** | **${f(m.tbtMs)}** | **${f(m.speedIndexMs)}** | **${f(m.totalByteWeight)}**`);
  }
  lines.push('', ...pages.map((p) => `- ${p.page}: ${p.misses.length ? 'MISSES ' + p.misses.join('; ') : 'meets all thresholds'}${p.runs[0].failingAudits.length ? `; audits below 0.9 (run 1): ${p.runs[0].failingAudits.join(', ')}` : ''}`));
  const md = redact(lines.join('\n') + '\n');
  fs.writeFileSync(path.join(OUT, 'summary.md'), md);
  console.log(md);
  process.exitCode = pages.some((p) => p.misses.length) ? 1 : 0;
}
main().catch((e) => { console.error(redact(e.stack || e)); process.exit(2); });
