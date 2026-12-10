#!/usr/bin/env node
/**
 * KAN-120 mobile audit (senior ruling 10989). Measures the rendered pages in Chromium and WebKit with
 * playwright-core, which is NOT a repo dependency: pass the package directory with --pw.
 *
 *   node scripts/kan120-mobile-audit.mjs --pw <dir>/node_modules/playwright-core --root landing_page --out <dir>
 *   node scripts/kan120-mobile-audit.mjs --pw <dir>/node_modules/playwright-core --url https://quarterbackdev.com --out <dir>
 *
 * Options: --engines chromium,webkit   --pages /,/developers   --baseline <previous --out dir> (desktop diff)
 *          --diff-tolerance 0.05       --quick (375x667 + 1280x800 only)
 *
 * --root serves the directory on 127.0.0.1 (random port): / -> index.html, /developers -> developers.html,
 * other files by path. Per case it writes metrics.json, viewport.png, full.png (and text200.png on the
 * text-resize cases) under <out>/<engine>/<page>/<case>/, then results.json, summary.md and summary.txt.
 * Exit code: 0 all hard rules pass, 1 a hard rule failed, 2 the harness itself failed.
 *
 * Hard rules (fail the run) vs reported only:
 *   all cases      viewport meta (viewport-fit=cover, zoom allowed), theme-color, no page-level horizontal
 *                  overflow (documentElement.scrollWidth > width, at load and while scrolling; a horizontal pan
 *                  with no layout overflow is reported as "panN"), no scroll lock, env(safe-area-inset-*) in the CSSOM, no bare 100vh rule
 *   touch cases    standalone targets >= 44x44 CSS px (inline prose links reported, exempt; WCAG 2.5.8),
 *                  smallest essential text >= 12px
 *   width < 768    hero CTAs equal width, a visible nav anchor to #beta without opening the menu, static
 *                  logo grid (home), coil ANIMATING (home: canvas frames over 1.5 s; owner 2026-12-10 replaced the
 *                  static-on-mobile rule of ruling 10989, senior accepted it as a design-rule change), no pinned
 *                  sequence (sticky element taller than half the viewport), long evidence in closed
 *                  <details> with #beta outside it, body text >= 16px, form controls >= 16px
 *   375x667        product name, short explanation and primary CTA visible and unclipped without scrolling
 *   reduced motion no running CSS/WAAPI animation, SMIL paused, coil not animating, idle rAF, reveals shown
 *   reported       secondary text < 14px, inline links, 200% text resize (an approximation: every element's
 *                  computed font-size doubled; a manual check is still required), hover-reveal CSS rules,
 *                  coil poster size, desktop screenshot diff vs --baseline (fails only above --diff-tolerance),
 *                  transfer sizes. INP is not measured here.
 *   open findings  (never a pass; do not change the exit code) wcag-2.2.2-pause-stop-hide: continuous automatic
 *                  motion with no page-level way to pause, stop or hide it. A hover or focus hold is not a pause
 *                  control, and reduced-motion support alone does not close it. Printed every run, with COVERAGE_GAPS.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

/* ───────────── args ───────────── */
const argv = process.argv.slice(2);
const args = {};
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (!a.startsWith('--')) continue;
  const k = a.slice(2);
  const next = argv[i + 1];
  if (next === undefined || next.startsWith('--')) args[k] = true; else { args[k] = next; i++; }
}
if (!args.pw || !args.out || (!args.root && !args.url)) {
  console.error('usage: node scripts/kan120-mobile-audit.mjs --pw <path to playwright-core> (--root landing_page | --url https://host) --out <dir> [--engines chromium,webkit] [--pages /,/developers] [--baseline <dir>] [--diff-tolerance 0.05] [--quick]');
  process.exit(2);
}
const require = createRequire(import.meta.url);
const pw = require(path.resolve(args.pw));
const pwVersion = (() => { try { return JSON.parse(fs.readFileSync(path.join(path.resolve(args.pw), 'package.json'), 'utf8')).version; } catch { return 'unknown'; } })();
const OUT = path.resolve(args.out);
const ENGINES = String(args.engines || 'chromium,webkit').split(',');
const PAGES = String(args.pages || '/,/developers').split(',');
const DIFF_TOL = parseFloat(args['diff-tolerance'] || '0.05');
const redact = (s) => String(s).replace(/(^|[\s"'(=:]|file:\/\/)\/(Users|home)\/[^/\s"']+/g, '$1~').replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '<email>');

/* ───────────── cases ───────────── */
const VIEWPORTS = [
  { id: '320x568', w: 320, h: 568, touch: true },
  { id: '375x667', w: 375, h: 667, touch: true, fold: true },
  { id: '390x844', w: 390, h: 844, touch: true },
  { id: '412x915', w: 412, h: 915, touch: true },
  { id: '568x320-landscape', w: 568, h: 320, touch: true },
  { id: '667x375-landscape', w: 667, h: 375, touch: true },
  { id: '844x390-landscape', w: 844, h: 390, touch: true },
  { id: '767x1024', w: 767, h: 1024, touch: true },
  { id: '768x1024', w: 768, h: 1024, touch: true },
  { id: '769x1024', w: 769, h: 1024, touch: true },
  { id: '1280x800', w: 1280, h: 800, desktop: true },
  { id: '1440x900', w: 1440, h: 900, desktop: true },
];
const RM_IDS = ['375x667', '1280x800'];
const TEXT200_IDS = ['320x568', '375x667'];
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';

/* ───────────── static server ───────────── */
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif', '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml', '.mp4': 'video/mp4', '.webm': 'video/webm' };
function serve(rootDir) {
  const root = path.resolve(rootDir);
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p === '/') p = '/index.html';
    else if (p === '/developers' || p === '/developers/') p = '/developers.html';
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

/* ───────────── in-page instrumentation (before any page script) ───────────── */
const INIT = () => {
  const w = window;
  const s = (w.__k120 = { on: false, raf: 0, coil: 0, canvas: 0 });
  const raf = w.requestAnimationFrame.bind(w);
  w.requestAnimationFrame = function (cb) { if (s.on) s.raf++; return raf(cb); };
  const P = w.CanvasRenderingContext2D && w.CanvasRenderingContext2D.prototype;
  if (P) {
    const clear = P.clearRect;
    P.clearRect = function (...a) {
      try { if (s.on && this.canvas && this.canvas.isConnected) { s.canvas++; if (this.canvas.matches('[data-qbh-coil]')) s.coil++; } } catch {}
      return clear.apply(this, a);
    };
  }
};

/* ───────────── in-page measurement ───────────── */
function MEASURE({ w, h, pagePath }) {
  const out = {};
  const desc = (el) => { if (!el || !el.tagName) return String(el); let s = el.tagName.toLowerCase(); if (el.id) s += '#' + el.id; const c = (el.getAttribute('class') || '').trim().split(/\s+/).filter(Boolean).slice(0, 3); if (c.length) s += '.' + c.join('.'); const t = (el.textContent || el.getAttribute('aria-label') || el.getAttribute('alt') || '').replace(/\s+/g, ' ').trim().slice(0, 40); return t ? `${s} "${t}"` : s; };
  const cs = (el) => getComputedStyle(el);
  const hiddenByTree = (el) => !!el.closest('[aria-hidden="true"], [inert]');
  const rendered = (el) => { const r = el.getBoundingClientRect(); if (r.width < 0.5 || r.height < 0.5) return false; for (let e = el; e; e = e.parentElement) { const s = cs(e); if (s.display === 'none' || s.visibility === 'hidden' || s.visibility === 'collapse' || parseFloat(s.opacity) === 0 && e === el) return false; } return true; };
  const inClosedDetails = (el) => { const d = el.closest('details:not([open])'); if (!d) return false; const sum = d.querySelector(':scope > summary'); return !(sum && (sum === el || sum.contains(el))); };
  const visibleNow = (el) => {
    if (!el) return { ok: false, why: 'missing' };
    if (!rendered(el) || inClosedDetails(el)) return { ok: false, why: 'not rendered', el: desc(el) };
    const r = el.getBoundingClientRect();
    const vh = window.innerHeight;
    const inView = r.top >= -0.5 && r.left >= -0.5 && r.bottom <= vh + 0.5 && r.right <= w + 0.5;
    // clipped by an overflow ancestor
    let clipped = null;
    for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      const s = cs(a); if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
      const ar = a.getBoundingClientRect();
      if (r.left < ar.left - 0.5 || r.right > ar.right + 0.5 || r.top < ar.top - 0.5 || r.bottom > ar.bottom + 0.5) { clipped = desc(a); break; }
    }
    // obscured: hit-test the centre and the inner corners
    const pts = [[r.left + r.width / 2, r.top + r.height / 2], [r.left + 2, r.top + 2], [r.right - 2, r.bottom - 2]];
    const covered = pts.filter(([x, y]) => { if (x < 0 || y < 0 || x > w || y > vh) return false; const hit = document.elementFromPoint(x, y); return hit && !(el.contains(hit) || hit.contains(el)); }).map(([x, y]) => desc(document.elementFromPoint(x, y)));
    return { ok: inView && !clipped && covered.length === 0, inView, clipped, covered, rect: { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right) }, el: desc(el) };
  };

  /* head */
  const vp = document.querySelector('meta[name="viewport"]');
  const vpc = vp ? vp.getAttribute('content') || '' : '';
  out.viewportMeta = { content: vpc, viewportFitCover: /viewport-fit\s*=\s*cover/i.test(vpc), zoomDisabled: /user-scalable\s*=\s*(no|0)\b/i.test(vpc) || /maximum-scale\s*=\s*(0?\.\d+|[1-4](\.\d+)?)\b/i.test(vpc) };
  const tc = document.querySelector('meta[name="theme-color"]');
  out.themeColor = tc ? tc.getAttribute('content') : null;

  /* CSSOM scan: safe-area, bare 100vh, hover-reveal rules */
  const cssTexts = [];
  const walkRules = (rules, media) => { for (const r of rules) { if (r.cssRules && r.cssRules.length && !(r instanceof CSSStyleRule)) walkRules(r.cssRules, r.conditionText || r.media && r.media.mediaText || media); else if (r instanceof CSSStyleRule) cssTexts.push({ text: r.cssText, sel: r.selectorText, media, style: r.style }); } };
  let unreadable = 0;
  for (const sh of document.styleSheets) { try { walkRules(sh.cssRules, ''); } catch { unreadable++; } }
  out.css = {
    sheets: document.styleSheets.length, unreadable,
    safeAreaRules: cssTexts.filter((r) => /env\(\s*safe-area-inset-/.test(r.text)).map((r) => r.sel).slice(0, 20),
    bare100vh: cssTexts.filter((r) => /(^|[^\w.])100vh\b/.test(r.text)).map((r) => `${r.media ? '@media ' + r.media + ' ' : ''}${r.sel}`).slice(0, 20),
    dvhRules: cssTexts.filter((r) => /\d(dvh|svh)\b/.test(r.text)).length,
    hoverReveal: cssTexts.filter((r) => /:hover\b[^,]*\s[^,]*$/.test(r.sel) && (/(display|visibility|opacity)\s*:/.test(r.text))).map((r) => r.sel).slice(0, 15),
  };

  /* overflow (layout viewport is w CSS px wide) */
  const de = document.documentElement;
  const before = window.scrollX;
  window.scrollTo({ left: 10000, top: window.scrollY, behavior: 'instant' });
  const scrollX = window.scrollX;
  window.scrollTo({ left: before, top: window.scrollY, behavior: 'instant' });
  const offenders = [];
  for (const el of document.body.querySelectorAll('*')) {
    if (offenders.length >= 12) break;
    const r = el.getBoundingClientRect();
    if (r.width && r.right > w + 1 && !hiddenByTree(el) && cs(el).position !== 'fixed') {
      // skip elements inside a horizontal scroller that is itself within the viewport (e.g. a snap row)
      let scroller = null; for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) { const s = cs(a); if (/(auto|scroll|hidden|clip)/.test(s.overflowX)) { scroller = a; break; } }
      if (scroller && scroller.getBoundingClientRect().right <= w + 1) continue;
      offenders.push({ el: desc(el), right: Math.round(r.right) });
    }
  }
  out.overflow = { width: w, docScrollWidth: de.scrollWidth, bodyScrollWidth: document.body.scrollWidth, scrollXAfterAttempt: scrollX, visualViewport: window.visualViewport ? { scale: visualViewport.scale, width: visualViewport.width } : null, pageOverflow: de.scrollWidth > w + 1, maskedByOverflowHidden: document.body.scrollWidth > w + 1 && !(de.scrollWidth > w + 1), offenders };

  /* scroll lock */
  const ho = cs(de).overflowY, bo = cs(document.body).overflowY;
  out.scrollLock = { htmlOverflowY: ho, bodyOverflowY: bo, locked: /hidden|clip/.test(ho) || /hidden|clip/.test(bo), touchActionBody: cs(document.body).touchAction };

  /* fold: product name, short explanation, primary CTA */
  const h1 = document.querySelector('h1');
  let hero = h1; while (hero && hero !== document.body && !hero.querySelector('a[href$="#beta"]')) hero = hero.parentElement;
  const primary = hero && hero.querySelector('a[href$="#beta"]');
  let lead = null;
  if (h1 && hero) for (const p of hero.querySelectorAll('p')) { if ((h1.compareDocumentPosition(p) & Node.DOCUMENT_POSITION_FOLLOWING) && p.textContent.trim().length > 30) { lead = p; break; } }
  const nav = document.querySelector('nav');
  const nameEls = [...document.querySelectorAll('header *, nav *')].filter((e) => (e.children.length === 0 && /^\s*quarterback\s*$/i.test(e.textContent)) || (e.tagName === 'IMG' && /quarterback/i.test(e.alt)));
  const productName = nameEls.find((e) => rendered(e)) || nameEls[0] || null;
  out.fold = { innerHeight: window.innerHeight, productName: visibleNow(productName), h1: visibleNow(h1), lead: visibleNow(lead), primaryCta: visibleNow(primary) };
  out.fold.ok = out.fold.productName.ok && out.fold.lead.ok && out.fold.primaryCta.ok;

  /* hero CTAs */
  if (primary) {
    const group = primary.parentElement;
    const ctas = [...group.children].filter((e) => e.matches('a, button') && rendered(e));
    const widths = ctas.map((e) => Math.round(e.getBoundingClientRect().width * 10) / 10);
    const gr = group.getBoundingClientRect(); const gs = cs(group);
    const inner = gr.width - parseFloat(gs.paddingLeft) - parseFloat(gs.paddingRight);
    out.heroCtas = { group: desc(group), ctas: ctas.map(desc), widths, equal: widths.length < 2 || Math.max(...widths) - Math.min(...widths) <= 1, fullWidth: widths.every((x) => x >= inner - 1) };
  } else out.heroCtas = { group: null, ctas: [], widths: [], equal: false, fullWidth: false };

  /* nav anchor to #beta visible without opening the menu */
  const navBeta = nav ? [...nav.querySelectorAll('a[href$="#beta"]')] : [];
  const navVis = navBeta.map(visibleNow);
  out.navBeta = { count: navBeta.length, visible: navVis.some((v) => v.ok), detail: navVis };

  /* logo strip (home) */
  const strip = document.querySelector('[data-qbh-marquee]');
  if (strip) {
    const track = strip.querySelector('.qbh-marquee-track') || strip;
    const anims = track.getAnimations ? track.getAnimations().filter((a) => a.playState === 'running') : [];
    out.logos = { isAnimated: strip.classList.contains('is-animated'), runningAnimations: anims.length, trackTransform: cs(track).transform, pauseButtonVisible: !!(strip.querySelector('[data-qbh-marquee-btn]') && rendered(strip.querySelector('[data-qbh-marquee-btn]'))), stripOverflow: strip.scrollWidth > strip.clientWidth + 1 };
    out.logos.static = !out.logos.isAnimated && anims.length === 0;
  }

  /* page-level motion controls (WCAG 2.2.2): a rendered button or switch named pause / stop / hide / reduce motion */
  out.motionControls = [...document.querySelectorAll('button, [role="button"], [role="switch"], input[type="checkbox"]')]
    .filter((el) => rendered(el) && /\b(pause|stop|hide|reduce motion|motion off|animations? off)\b/i.test(`${el.getAttribute('aria-label') || ''} ${el.textContent || ''}`)).length;

  /* coil poster (home) */
  const coil = document.querySelector('[data-qbh-coil]');
  if (coil) { const r = coil.getBoundingClientRect(); out.coil = { rendered: rendered(coil), cssWidth: Math.round(r.width), cssHeight: Math.round(r.height), shareOfViewportHeight: Math.round((r.height / window.innerHeight) * 100) / 100 }; }

  /* details / summary and what must stay visible */
  const details = [...document.querySelectorAll('details')];
  out.details = { count: details.length, open: details.filter((d) => d.open).length, summaries: details.map((d) => { const s = d.querySelector(':scope > summary'); return s ? s.textContent.replace(/\s+/g, ' ').trim().slice(0, 50) : '(no summary)'; }) };
  const isHome = !/developers/.test(pagePath);
  if (isHome) {
    const label = [...document.querySelectorAll('h2, h3, h4, summary, p, span')].find((e) => /^\s*earlier evidence\s*$/i.test(e.textContent));
    const d = label && label.closest('details');
    out.details.evidence = { target: 'Earlier evidence', inDetails: !!d, closedByDefault: !!d && !d.open };
  } else {
    const ev = document.getElementById('evidence');
    const d = ev ? [...ev.querySelectorAll('details')] : [];
    // Owner/junior decision under senior ruling 10989 ("keep eligibility/limitations visible"): the
    // evidence table is NOT collapsed whole, because its Limits column is a limitation. Long supporting
    // detail inside it (method and sources) collapses; every row's claim, result and Limits stay visible.
    const rows = ev ? [...ev.querySelectorAll('tbody tr')] : [];
    const limitsHidden = rows.filter((r) => { const c = r.cells[r.cells.length - 1]; return !c || inClosedDetails(c) || !c.getClientRects().length; }).length;
    out.details.evidence = { target: '#evidence', inDetails: d.length > 0, closedByDefault: d.some((x) => !x.open), detailsInSection: d.length, rows: rows.length, limitsHidden };
    if (limitsHidden) out.details.evidence.inDetails = false; // a hidden limitation fails the rule
  }
  const beta = document.getElementById('beta');
  const form = beta && beta.querySelector('form');
  out.details.betaVisible = !!(beta && !beta.closest('details') && (!form || !inClosedDetails(form)));
  out.details.ok = out.details.evidence.inDetails && out.details.evidence.closedByDefault && out.details.betaVisible;

  /* touch targets */
  const SEL = 'a[href], button, summary, input:not([type="hidden"]), select, textarea, [role="button"], [role="link"], [role="tab"], [tabindex]:not([tabindex="-1"])';
  const targets = { standaloneFail: [], standalonePass: 0, inline: [], skipped: 0 };
  for (const el of document.querySelectorAll(SEL)) {
    if (hiddenByTree(el) || !rendered(el) || inClosedDetails(el)) { targets.skipped++; continue; }
    const r = el.getBoundingClientRect();
    if (r.bottom + window.scrollY < 0 || r.right < -50) { targets.skipped++; continue; } // off-screen until focused (skip link)
    let cont = null;
    if (el.tagName === 'A' && cs(el).display === 'inline') cont = el.parentElement && el.parentElement.closest('p, li, dd, dt, td, th, figcaption, blockquote');
    if (cont) {
      let own = 0; const tw = document.createTreeWalker(cont, NodeFilter.SHOW_TEXT);
      for (let n = tw.nextNode(); n; n = tw.nextNode()) if (!el.contains(n)) own += n.textContent.replace(/\s+/g, '').length;
      if (own >= 2) { targets.inline.push({ el: desc(el), w: Math.round(r.width), h: Math.round(r.height), in: cont.tagName.toLowerCase() }); continue; }
    }
    let box = { l: r.left, t: r.top, r: r.right, b: r.bottom };
    if (el.labels && el.labels.length) for (const lb of el.labels) { const q = lb.getBoundingClientRect(); if (q.width) box = { l: Math.min(box.l, q.left), t: Math.min(box.t, q.top), r: Math.max(box.r, q.right), b: Math.max(box.b, q.bottom) }; }
    const tw2 = box.r - box.l, th2 = box.b - box.t;
    if (tw2 >= 43.5 && th2 >= 43.5) targets.standalonePass++;
    else targets.standaloneFail.push({ el: desc(el), w: Math.round(tw2 * 10) / 10, h: Math.round(th2 * 10) / 10 });
  }
  out.targets = targets;

  /* text sizes */
  const hist = {}; const small = []; let minEssential = Infinity, minEl = null; const body = {}; const controls = [];
  const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = tw.nextNode(); n; n = tw.nextNode()) {
    const txt = n.textContent.replace(/\s+/g, ' ').trim(); if (!txt) continue;
    const el = n.parentElement; if (!el || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|OPTION)$/.test(el.tagName) || hiddenByTree(el) || inClosedDetails(el) || !rendered(el)) continue;
    const s = cs(el); if (s.clip === 'rect(0px, 0px, 0px, 0px)' || (s.position === 'absolute' && el.getBoundingClientRect().width <= 1)) continue;
    const fs = Math.round(parseFloat(s.fontSize) * 10) / 10;
    hist[fs] = (hist[fs] || 0) + txt.length;
    if (fs < minEssential) { minEssential = fs; minEl = `${desc(el)} [${fs}px]`; }
    if (fs < 14 && small.length < 25) small.push(`${desc(el)} [${fs}px]`);
    if (el.closest('p, li, dd') && !el.closest('nav, footer, figcaption, small, pre, code, table, label')) body[fs] = (body[fs] || 0) + txt.length;
  }
  for (const c of document.querySelectorAll('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), textarea, select')) if (rendered(c)) controls.push({ el: desc(c), px: parseFloat(cs(c).fontSize) });
  const bodyTotal = Object.values(body).reduce((a, b) => a + b, 0);
  const dominant = Object.entries(body).sort((a, b) => b[1] - a[1])[0];
  out.fonts = {
    smallestEssential: minEssential === Infinity ? null : minEssential, smallestEl: minEl,
    bodyDominant: dominant ? parseFloat(dominant[0]) : null,
    bodyShareBelow16: bodyTotal ? Math.round((Object.entries(body).filter(([k]) => parseFloat(k) < 16).reduce((a, [, v]) => a + v, 0) / bodyTotal) * 100) / 100 : 0,
    controls, controlsMin: controls.length ? Math.min(...controls.map((c) => c.px)) : null,
    secondaryBelow14: small, histogram: hist,
  };
  return out;
}

/* motion window: counters are on for `ms`, then animations are listed */
async function motionWindow(page, ms) {
  await page.evaluate(() => { const s = window.__k120; if (s) { s.raf = 0; s.coil = 0; s.canvas = 0; s.on = true; } });
  await page.waitForTimeout(ms);
  return page.evaluate(() => {
    const s = window.__k120 || { raf: -1, coil: -1, canvas: -1 }; s.on = false;
    const desc = (el) => { if (!el || !el.tagName) return ''; let d = el.tagName.toLowerCase(); const c = (el.getAttribute('class') || '').trim().split(/\s+/).filter(Boolean).slice(0, 2); if (c.length) d += '.' + c.join('.'); return d; };
    const running = (document.getAnimations ? document.getAnimations() : []).filter((a) => a.playState === 'running')
      .map((a) => ({ name: a.animationName || a.transitionProperty || a.constructor.name, target: desc(a.effect && a.effect.target), infinite: !!(a.effect && a.effect.getTiming && a.effect.getTiming().iterations === Infinity) }));
    const smil = [...document.querySelectorAll('svg')].filter((svg) => svg.querySelector('animate, animateTransform, animateMotion') && !(svg.ownerSVGElement) && typeof svg.animationsPaused === 'function' && !svg.animationsPaused() && svg.getBoundingClientRect().width > 0).map(desc);
    const reveals = [...document.querySelectorAll('.qb-reveal')];
    return { windowMs: 0, raf: s.raf, coilFrames: s.coil, canvasFrames: s.canvas, running, runningCount: running.length, infiniteRunning: running.filter((r) => r.infinite).length, smilUnpaused: smil, revealsHidden: reveals.filter((r) => !r.classList.contains('qb-visible') && parseFloat(getComputedStyle(r).opacity) < 0.99).length };
  }).then((r) => ({ ...r, windowMs: ms }));
}

/* scroll through the page: lazy content, reveals, pinned sequences, overflow while scrolling */
async function scrollThrough(page, w) {
  return page.evaluate(async (w) => {
    const sleep = (t) => new Promise((r) => setTimeout(r, t));
    const desc = (el) => { let d = el.tagName.toLowerCase(); if (el.id) d += '#' + el.id; const c = (el.getAttribute('class') || '').trim().split(/\s+/).filter(Boolean).slice(0, 2); if (c.length) d += '.' + c.join('.'); return d; };
    const pinned = new Map(); let maxScrollWidth = 0; let steps = 0;
    const vh = window.innerHeight;
    const total = () => document.documentElement.scrollHeight;
    for (let y = 0; y < total() && steps < 400; y += Math.round(vh * 0.8)) {
      window.scrollTo({ left: 0, top: y, behavior: 'instant' }); steps++; await sleep(70);
      maxScrollWidth = Math.max(maxScrollWidth, document.documentElement.scrollWidth);
      for (const el of document.querySelectorAll('body *')) {
        const s = getComputedStyle(el);
        // a pinned sequence = a sticky (scroll-pinned) block taller than half the viewport; fixed decoration is ignored
        if (s.position !== 'sticky' || el.closest('[aria-hidden="true"]')) continue;
        const r = el.getBoundingClientRect();
        if (r.height > vh * 0.5 && r.top <= vh * 0.25 && r.bottom > 0) pinned.set(desc(el), Math.round(r.height));
      }
    }
    window.scrollTo({ left: 0, top: total(), behavior: 'instant' }); await sleep(250);
    const reachedBottom = window.scrollY + vh >= total() - 2;
    const docHeight = total();
    window.scrollTo({ left: 0, top: 0, behavior: 'instant' }); await sleep(250);
    return { steps, docHeight, reachedBottom, scrolled: docHeight <= vh || reachedBottom, maxScrollWidth, overflowWhileScrolling: maxScrollWidth > w + 1, pinned: [...pinned].map(([el, h]) => ({ el, h })) };
  }, w);
}

/* approximate 200% text resize: every element's computed font-size doubled (not browser text zoom) */
async function text200(page, w) {
  return page.evaluate(async (w) => {
    const els = [...document.querySelectorAll('body, body *')];
    const sizes = els.map((e) => parseFloat(getComputedStyle(e).fontSize));
    els.forEach((e, i) => e.style.setProperty('font-size', sizes[i] * 2 + 'px', 'important'));
    await new Promise((r) => setTimeout(r, 400));
    const lost = [];
    for (const el of document.querySelectorAll('body *')) {
      if (lost.length >= 20) break;
      if (el.closest('[aria-hidden="true"]')) continue;
      const s = getComputedStyle(el);
      if (!/(hidden|clip)/.test(s.overflowX + s.overflowY) || s.display === 'none') continue;
      if (!el.textContent.trim() || (s.position === 'absolute' && el.getBoundingClientRect().width <= 1)) continue;
      if (el.scrollHeight > el.clientHeight + 2 && /(hidden|clip)/.test(s.overflowY) || el.scrollWidth > el.clientWidth + 2 && /(hidden|clip)/.test(s.overflowX)) {
        let c = el.tagName.toLowerCase(); const cl = (el.getAttribute('class') || '').split(/\s+/).filter(Boolean).slice(0, 2); if (cl.length) c += '.' + cl.join('.');
        lost.push({ el: c, scroll: `${el.scrollWidth}x${el.scrollHeight}`, box: `${el.clientWidth}x${el.clientHeight}` });
      }
    }
    return { method: 'computed font-size x2 on every element (approximation; manual 200% text-resize check still required)', docScrollWidth: document.documentElement.scrollWidth, pageOverflow: document.documentElement.scrollWidth > w + 1, clippedContainers: lost };
  }, w);
}

/* ───────────── rules ───────────── */
function evaluate(c, m) {
  const fails = [];
  const F = (rule, detail) => fails.push({ rule, detail });
  const small = c.vp.w < 768;
  if (!m.viewportMeta.viewportFitCover) F('viewport-fit=cover', m.viewportMeta.content);
  if (m.viewportMeta.zoomDisabled) F('zoom-allowed', m.viewportMeta.content);
  if (!m.themeColor) F('theme-color', 'missing');
  if (m.overflow.pageOverflow || (m.scroll && m.scroll.overflowWhileScrolling)) F('no-horizontal-overflow', `doc ${m.overflow.docScrollWidth}px > ${c.vp.w}px; scrollX ${m.overflow.scrollXAfterAttempt}`);
  if (m.scrollLock.locked || (m.scroll && !m.scroll.scrolled)) F('no-scroll-lock', `${m.scrollLock.htmlOverflowY}/${m.scrollLock.bodyOverflowY}`);
  if (!m.css.safeAreaRules.length) F('safe-area-padding', 'no env(safe-area-inset-*) in the CSSOM');
  if (m.css.bare100vh.length) F('dvh-not-bare-100vh', m.css.bare100vh.join('; '));
  if (c.vp.touch) {
    if (m.targets.standaloneFail.length) F('targets-44', `${m.targets.standaloneFail.length} standalone targets under 44x44`);
    if (m.fonts.smallestEssential !== null && m.fonts.smallestEssential < 12) F('text-min-12', m.fonts.smallestEl);
  }
  if (small) {
    if (!m.heroCtas.equal) F('cta-equal-width', m.heroCtas.widths.join(' / '));
    if (!m.navBeta.visible) F('nav-beta-visible', `${m.navBeta.count} #beta anchor(s) in nav, none visible without opening the menu`);
    if (m.logos && !m.logos.static) F('logo-grid-static', `is-animated=${m.logos.isAnimated}, running=${m.logos.runningAnimations}`);
    // owner 2026-12-10 (senior accepted as a design-rule change, replacing coil-static-mobile of 10989): on phones the coil animates
    if (!c.rm && m.coil && m.coil.rendered && m.motion && m.motion.coilFrames <= 1) F('coil-animates-mobile', `coil frames ${m.motion.coilFrames}, rAF ${m.motion.raf} in ${m.motion.windowMs} ms`);
    if (m.scroll && m.scroll.pinned.length) F('no-pinned-sequence', m.scroll.pinned.map((p) => `${p.el} ${p.h}px`).join('; '));
    if (!m.details.ok) F('evidence-in-details', JSON.stringify(m.details.evidence) + ` betaVisible=${m.details.betaVisible}`);
    if (m.fonts.bodyDominant !== null && m.fonts.bodyDominant < 16) F('body-text-16', `dominant ${m.fonts.bodyDominant}px`);
    if (m.fonts.controlsMin !== null && m.fonts.controlsMin < 16) F('input-text-16', `${m.fonts.controlsMin}px`);
  }
  if (c.vp.fold && !m.fold.ok) F('fold-375x667', ['productName', 'lead', 'primaryCta'].filter((k) => !m.fold[k].ok).map((k) => `${k}: ${m.fold[k].why || (m.fold[k].inView ? '' : 'below fold ' + JSON.stringify(m.fold[k].rect)) + (m.fold[k].clipped ? ' clipped by ' + m.fold[k].clipped : '') + (m.fold[k].covered && m.fold[k].covered.length ? ' covered by ' + m.fold[k].covered[0] : '')}`).join('; '));
  if (c.rm && m.motion) {
    const mo = m.motion;
    if (mo.runningCount || mo.smilUnpaused.length || mo.coilFrames > 1 || mo.raf > 2 || mo.revealsHidden) F('reduced-motion-off', `running ${mo.runningCount} (${mo.running.map((r) => r.name + '@' + r.target).slice(0, 4).join(', ')}), SMIL ${mo.smilUnpaused.length}, coil ${mo.coilFrames}, rAF ${mo.raf}, hidden reveals ${mo.revealsHidden}`);
  }
  if (m.desktopDiff && m.desktopDiff.ratio !== null && m.desktopDiff.ratio > DIFF_TOL) F('desktop-diff', `viewport diff ${m.desktopDiff.ratio} > ${DIFF_TOL}`);
  return fails;
}

/* ───────────── open findings: reported every run, never a pass, never a design-rule failure ───────────── */
const COVERAGE_GAPS = [
  'no real phone tested (emulated viewports only)',
  'no actual 200% text resize (computed font-size doubling is an approximation)',
  'WebKit not run (installed Playwright WebKit does not match this playwright-core)',
];
function openFindings(c, m) {
  const open = [];
  const O = (rule, detail) => open.push({ rule, detail });
  const mo = m.motion || {};
  const moving = (mo.coilFrames > 1) || (mo.infiniteRunning > 0);
  if (!c.rm && moving && !m.motionControls) {
    O('wcag-2.2.2-pause-stop-hide', `continuous motion (coil frames ${mo.coilFrames}, infinite animations ${mo.infiniteRunning}) and no page-level pause/stop/hide control; a hover or focus hold is not a pause control, and reduced-motion support alone does not close it. OPEN, not an accessibility pass`);
  }
  return open;
}

/* ───────────── image diff (in a Chromium page) ───────────── */
async function diffImages(page, a, b) {
  const toUrl = (f) => 'data:image/png;base64,' + fs.readFileSync(f).toString('base64');
  return page.evaluate(async ([ua, ub]) => {
    const load = (u) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = u; });
    const [A, B] = await Promise.all([load(ua), load(ub)]);
    const W = Math.min(A.width, B.width), H = Math.min(A.height, B.height);
    const px = (img) => { const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d'); g.drawImage(img, 0, 0); return g.getImageData(0, 0, W, H).data; };
    const da = px(A), db = px(B); let diff = 0;
    for (let i = 0; i < da.length; i += 4) if (Math.max(Math.abs(da[i] - db[i]), Math.abs(da[i + 1] - db[i + 1]), Math.abs(da[i + 2] - db[i + 2])) > 24) diff++;
    return { ratio: Math.round((diff / (W * H)) * 10000) / 10000, sizeA: `${A.width}x${A.height}`, sizeB: `${B.width}x${B.height}` };
  }, [toUrl(a), toUrl(b)]);
}

/* ───────────── run ───────────── */
async function runCase(browser, engine, base, pagePath, vp, rm) {
  const slug = pagePath === '/' ? 'home' : pagePath.replace(/^\//, '').replace(/[^\w-]+/g, '_');
  const id = vp.id + (rm ? '-reduced-motion' : '');
  const dir = path.join(OUT, engine, slug, id);
  fs.mkdirSync(dir, { recursive: true });
  const opts = { viewport: { width: vp.w, height: vp.h }, deviceScaleFactor: vp.desktop ? 1 : 2, reducedMotion: rm ? 'reduce' : 'no-preference', bypassCSP: true, ignoreHTTPSErrors: false };
  if (!vp.desktop) Object.assign(opts, { userAgent: IPHONE_UA, isMobile: true, hasTouch: true });
  let ctx; const notes = [];
  try { ctx = await browser.newContext(opts); } catch (e) { notes.push(`isMobile unsupported on ${engine}: ${e.message.split('\n')[0]}`); delete opts.isMobile; ctx = await browser.newContext(opts); }
  await ctx.addInitScript(INIT);
  const page = await ctx.newPage();
  const transfer = { responses: 0, bodyBytes: 0, byType: {} };
  page.on('response', async (r) => {
    try { const b = await r.body(); transfer.responses++; transfer.bodyBytes += b.length; const t = (r.headers()['content-type'] || 'other').split(';')[0]; transfer.byType[t] = (transfer.byType[t] || 0) + b.length; } catch {}
  });
  const consoleErrors = [];
  page.on('pageerror', (e) => consoleErrors.push(redact(e.message).slice(0, 200)));
  const url = base + pagePath;
  const t0 = Date.now();
  await page.goto(url, { waitUntil: 'load', timeout: 60000 });
  await page.evaluate(() => document.fonts && document.fonts.ready);
  await page.waitForTimeout(700);
  const m = await page.evaluate(MEASURE, { w: vp.w, h: vp.h, pagePath });
  m.loadMs = Date.now() - t0;
  const initialTransfer = { ...transfer, byType: { ...transfer.byType } };
  await page.screenshot({ path: path.join(dir, 'viewport.png') });
  if (vp.desktop) await page.screenshot({ path: path.join(dir, 'viewport-masked.png'), animations: 'disabled', caret: 'hide', mask: [page.locator('[data-qbh-coil], video, canvas')] });

  // motion: bring the coil (or the top of the page) on screen, let scroll handlers settle, then count
  await page.evaluate(() => { const c = document.querySelector('[data-qbh-coil]'); if (c) c.scrollIntoView({ block: 'center', behavior: 'instant' }); });
  await page.waitForTimeout(500);
  m.motion = await motionWindow(page, 1500);
  await page.evaluate(() => window.scrollTo({ left: 0, top: 0, behavior: 'instant' }));

  m.scroll = await scrollThrough(page, vp.w);
  await page.waitForTimeout(300);
  const nav = await page.evaluate(() => performance.getEntriesByType('navigation').concat(performance.getEntriesByType('resource')).reduce((a, e) => ({ transfer: a.transfer + (e.transferSize || 0), encoded: a.encoded + (e.encodedBodySize || 0), decoded: a.decoded + (e.decodedBodySize || 0), n: a.n + 1 }), { transfer: 0, encoded: 0, decoded: 0, n: 0 }));
  m.transfer = { initialBodyBytes: initialTransfer.bodyBytes, initialResponses: initialTransfer.responses, afterScrollBodyBytes: transfer.bodyBytes, afterScrollResponses: transfer.responses, byType: transfer.byType, resourceTiming: nav, note: 'bodyBytes = decoded bodies seen by the browser; resourceTiming.transfer = wire bytes incl. headers (local server sends no compression)' };
  await page.screenshot({ path: path.join(dir, 'full.png'), fullPage: true });
  if (TEXT200_IDS.includes(vp.id) && !rm) {
    m.text200 = await text200(page, vp.w);
    await page.screenshot({ path: path.join(dir, 'text200.png') });
  }
  m.consoleErrors = consoleErrors;
  m.notes = notes;
  await ctx.close();
  const c = { engine, page: pagePath, slug, vp, rm, id, dir };
  return { c, m };
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const server = args.root ? await serve(args.root) : null;
  const base = server ? server.base : String(args.url).replace(/\/$/, '');
  const vps = args.quick ? VIEWPORTS.filter((v) => ['375x667', '1280x800'].includes(v.id)) : VIEWPORTS;
  const results = []; const versions = {};
  try {
    await Promise.all(ENGINES.map(async (engine) => {
      const bt = pw[engine];
      if (!bt) throw new Error(`unknown engine ${engine}`);
      const browser = await bt.launch({ headless: true });
      versions[engine] = browser.version();
      try {
        for (const p of PAGES) {
          for (const vp of vps) results.push(await runCase(browser, engine, base, p, vp, false));
          for (const vp of vps.filter((v) => RM_IDS.includes(v.id))) results.push(await runCase(browser, engine, base, p, vp, true));
          process.stderr.write(`  ${engine} ${p} done\n`);
        }
      } finally { await browser.close(); }
    }));
    // desktop diff against a previous run
    if (args.baseline) {
      const b = await pw.chromium.launch({ headless: true }); const pg = await b.newPage();
      for (const r of results.filter((r) => r.c.vp.desktop && !r.c.rm)) {
        const rel = path.relative(OUT, path.join(r.c.dir, 'viewport-masked.png'));
        const old = path.join(path.resolve(args.baseline), rel);
        r.m.desktopDiff = fs.existsSync(old) ? { against: rel, ...(await diffImages(pg, path.join(r.c.dir, 'viewport-masked.png'), old)), tolerance: DIFF_TOL } : { against: rel, ratio: null, note: 'no baseline image' };
        const fullOld = path.join(path.resolve(args.baseline), path.relative(OUT, path.join(r.c.dir, 'full.png')));
        if (fs.existsSync(fullOld)) r.m.desktopDiff.fullPage = await diffImages(pg, path.join(r.c.dir, 'full.png'), fullOld);
      }
      await b.close();
    }
  } finally { if (server) await server.close(); }

  for (const r of results) {
    r.fails = evaluate(r.c, r.m);
    r.open = openFindings(r.c, r.m);
    fs.writeFileSync(path.join(r.c.dir, 'metrics.json'), redact(JSON.stringify({ case: { engine: r.c.engine, page: r.c.page, viewport: r.c.vp, reducedMotion: r.c.rm }, fails: r.fails, metrics: r.m }, null, 2)));
  }
  results.sort((a, b) => (a.c.engine + a.c.slug).localeCompare(b.c.engine + b.c.slug) || VIEWPORTS.indexOf(a.c.vp) - VIEWPORTS.indexOf(b.c.vp) || (a.c.rm - b.c.rm));

  const meta = { tool: 'scripts/kan120-mobile-audit.mjs', date: new Date().toISOString(), target: server ? `local static server over ${args.root} (lab)` : base, playwrightCore: pwVersion, browsers: versions, userAgentMobile: IPHONE_UA, diffTolerance: DIFF_TOL, notes: ['INP is not measured by this tool.', '200% text resize is approximated (computed font-size doubled per element); a manual check is required.', 'Hover-only interactions are reported from CSS (:hover rules that change display/visibility/opacity); a manual check is required.'] };
  const row = (r) => {
    const m = r.m;
    return {
      engine: r.c.engine, page: r.c.page, case: r.c.id,
      overflow: m.overflow.pageOverflow || m.scroll.overflowWhileScrolling ? `YES ${Math.max(m.overflow.docScrollWidth, m.scroll.maxScrollWidth)}` : m.overflow.maskedByOverflowHidden ? `masked(${m.overflow.bodyScrollWidth})` : m.overflow.scrollXAfterAttempt > 0 ? `pan${m.overflow.scrollXAfterAttempt}` : 'no',
      targetsFail: m.targets.standaloneFail.length, inline: m.targets.inline.length,
      minFont: m.fonts.smallestEssential, bodyPx: m.fonts.bodyDominant,
      fold: r.c.vp.fold ? (m.fold.ok ? 'ok' : 'FAIL') : '-',
      ctaEq: r.c.vp.w < 768 ? (m.heroCtas.equal ? 'ok' : 'FAIL') : '-',
      navBeta: m.navBeta.visible ? 'ok' : 'no',
      logos: m.logos ? (m.logos.static ? 'static' : 'moving') : '-',
      coil: m.coil ? `${m.motion.coilFrames}f/${m.motion.raf}raf` : '-',
      anims: `${m.motion.runningCount}${m.motion.smilUnpaused.length ? '+smil' + m.motion.smilUnpaused.length : ''}`,
      kb: Math.round(m.transfer.afterScrollBodyBytes / 1024),
      hard: r.fails.length ? r.fails.map((f) => f.rule).join(',') : 'PASS',
      open: r.open.length ? r.open.map((f) => f.rule).join(',') : '-',
    };
  };
  const rows = results.map(row);
  const cols = Object.keys(rows[0] || {});
  const table = [cols.join(' | '), cols.map(() => '---').join(' | '), ...rows.map((x) => cols.map((k) => String(x[k])).join(' | '))].join('\n');
  const failing = results.filter((r) => r.fails.length);
  const byRule = {};
  for (const r of failing) for (const f of r.fails) byRule[f.rule] = (byRule[f.rule] || 0) + 1;
  const openByRule = {};
  for (const r of results) for (const f of r.open) openByRule[f.rule] = (openByRule[f.rule] || 0) + 1;
  const openFindingsNote = `Open findings (NOT an accessibility pass; they do not change the exit code): ${JSON.stringify(openByRule)}. Coverage gaps: ${COVERAGE_GAPS.join('; ')}.`;
  const summary = { meta, cases: results.length, failingCases: failing.length, failuresByRule: byRule, openFindings: openByRule, coverageGaps: COVERAGE_GAPS, rows };
  fs.writeFileSync(path.join(OUT, 'results.json'), redact(JSON.stringify({ meta, results: results.map((r) => ({ engine: r.c.engine, page: r.c.page, case: r.c.id, reducedMotion: r.c.rm, viewport: r.c.vp, fails: r.fails, open: r.open, metrics: r.m })) }, null, 2)));
  fs.writeFileSync(path.join(OUT, 'summary.json'), redact(JSON.stringify(summary, null, 2)));
  const md = `# KAN-120 mobile audit\n\n- date: ${meta.date}\n- target: ${redact(meta.target)}\n- playwright-core ${pwVersion}; ${Object.entries(versions).map(([k, v]) => `${k} ${v}`).join(', ')}\n- ${meta.notes.join('\n- ')}\n\ncoil = coil canvas frames / rAF callbacks requested during a 1.5 s idle window with the coil on screen; anims = running animations at the end of that window.\n\n${table}\n\nHard failures by rule: ${JSON.stringify(byRule)}\n\n${openFindingsNote}\n`;
  fs.writeFileSync(path.join(OUT, 'summary.md'), redact(md));
  console.log(redact(table));
  console.log(`\n${results.length} cases, ${failing.length} with hard failures. By rule: ${JSON.stringify(byRule)}`);
  console.log(openFindingsNote);
  console.log(`Output: ${redact(OUT)}`);
  process.exitCode = failing.length ? 1 : 0;
}

main().catch((e) => { console.error(redact(e.stack || e)); process.exit(2); });
