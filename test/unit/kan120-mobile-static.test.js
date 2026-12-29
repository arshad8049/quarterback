/**
 * KAN-120 (mobile-optimized website), source-level requirements from the senior's ruling (comment 10989).
 * No browser: this pins what can be read from src/, the stylesheets, the scripts and the built pages.
 * The rendered behaviour (fold, tap targets, overflow, rAF activity, Lighthouse) is measured by
 * scripts/kan120-mobile-audit.mjs and scripts/kan120-lighthouse.mjs, not here.
 *
 *   - viewport meta: viewport-fit=cover, zoom not disabled (no maximum-scale, no user-scalable=no);
 *     theme-color meta present on both built pages;
 *   - a mobile breakpoint whose edge sits between 767 and 768 CSS px (max-width: 767px, or
 *     min-width: 768px mobile-first);
 *   - mobile-only rules for: equal/full-width hero CTAs, a static logo grid (marquee animation none),
 *     and safe-area padding with env(safe-area-inset-*);
 *   - every 100vh has a dvh/svh companion in the same rule (or inline style);
 *   - every CSS animation is switched off under prefers-reduced-motion: reduce;
 *   - long supporting evidence uses native <details>/<summary>; eligibility, limitations and the next
 *     step (the #beta form) stay outside any <details>;
 *   - each nav keeps an anchor to #beta outside the collapsible menu (visible on mobile without opening it);
 *   - the hero coil's animation is gated on prefers-reduced-motion (owner 2026-12-10: it animates on phones too);
 *   - the committed pages equal a fresh `node build.js`.
 * CSS and HTML are parsed (a small tokenizer below), media queries are evaluated at 320, 767 and
 * 1280 px, so the assertions hold for any equivalent implementation rather than one exact spelling.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const acorn = require('acorn');

const SITE_DIR = path.join(__dirname, '..', '..', 'landing_page');
const read = (f) => fs.readFileSync(path.join(SITE_DIR, f), 'utf8');

/* ───────────────────────── HTML: a small tree builder ───────────────────────── */
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const RAW = new Set(['script', 'style']);

function parseHtml(src) {
  const root = { tag: '#root', attrs: {}, children: [], parent: null };
  let cur = root;
  const re = /<!--[\s\S]*?-->|<!doctype[^>]*>|<\/([a-zA-Z][\w-]*)\s*>|<([a-zA-Z][\w-]*)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|([^<]+|<)/gi;
  let m;
  while ((m = re.exec(src))) {
    if (m[1]) {
      const tag = m[1].toLowerCase();
      let n = cur;
      while (n && n.tag !== tag) n = n.parent;
      if (n && n.parent) cur = n.parent;
    } else if (m[2]) {
      const tag = m[2].toLowerCase();
      const attrs = {};
      const ar = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
      let a;
      while ((a = ar.exec(m[3] || ''))) attrs[a[1].toLowerCase()] = a[2] ?? a[3] ?? a[4] ?? '';
      const node = { tag, attrs, children: [], parent: cur };
      cur.children.push(node);
      if (RAW.has(tag)) {
        const end = src.toLowerCase().indexOf(`</${tag}`, re.lastIndex);
        const stop = end < 0 ? src.length : end;
        node.children.push({ tag: '#text', text: src.slice(re.lastIndex, stop), parent: node });
        re.lastIndex = stop;
      } else if (!VOID.has(tag) && !m[4]) cur = node;
    } else if (m[5] !== undefined) {
      cur.children.push({ tag: '#text', text: m[0], parent: cur });
    }
  }
  return root;
}
const walk = (n, f) => { f(n); (n.children || []).forEach((c) => walk(c, f)); };
const all = (root, pred) => { const out = []; walk(root, (n) => { if (n.tag !== '#text' && n.tag !== '#root' && pred(n)) out.push(n); }); return out; };
const classes = (n) => (n.attrs && n.attrs.class ? n.attrs.class.split(/\s+/).filter(Boolean) : []);
const textOf = (n) => { let t = ''; walk(n, (x) => { if (x.tag === '#text' && !RAW.has(x.parent && x.parent.tag)) t += x.text; }); return t.replace(/\s+/g, ' ').trim(); };
const ancestors = (n) => { const out = []; for (let p = n.parent; p; p = p.parent) out.push(p); return out; };
const isInside = (n, a) => ancestors(n).includes(a);
const hrefIsBeta = (n) => n.tag === 'a' && /(^|\/)#beta$|^\.?\/?#beta$/.test(n.attrs.href || '');

/* ───────────────────────── CSS: rules with their media context ───────────────────────── */
function parseCss(source) {
  const src = source.replace(/\/\*[\s\S]*?\*\//g, '');
  let i = 0;
  const raw = () => { // after '{': return the inner text up to the matching '}'
    let depth = 1; const start = i;
    while (i < src.length && depth) {
      const c = src[i];
      if (c === '"' || c === "'") { const j = src.indexOf(c, i + 1); i = j < 0 ? src.length : j + 1; continue; }
      if (c === '{') depth++; else if (c === '}') depth--;
      i++;
    }
    return src.slice(start, i - 1);
  };
  const decls = (body) => {
    const out = []; let depth = 0, buf = '';
    for (const c of body + ';') {
      if (c === '(') depth++; else if (c === ')') depth--;
      if (c === ';' && depth === 0) {
        const k = buf.indexOf(':');
        if (k > 0) {
          let value = buf.slice(k + 1).trim(); const important = /!important\s*$/i.test(value);
          value = value.replace(/!important\s*$/i, '').trim();
          out.push({ prop: buf.slice(0, k).trim().toLowerCase(), value, important });
        }
        buf = '';
      } else buf += c;
    }
    return out;
  };
  const block = () => {
    const out = []; let buf = '';
    while (i < src.length) {
      const c = src[i];
      if (c === '"' || c === "'") { const j = src.indexOf(c, i + 1); buf += src.slice(i, j + 1); i = j + 1; continue; }
      if (c === '{') {
        i++; const pre = buf.trim(); buf = '';
        const at = pre.match(/^@([\w-]+)\s*([\s\S]*)$/);
        if (at && /^(media|supports|layer|container)$/i.test(at[1])) out.push({ type: 'at', name: at[1].toLowerCase(), prelude: at[2].trim(), children: block() });
        else if (at) out.push({ type: 'at', name: at[1].toLowerCase(), prelude: at[2].trim(), body: raw() });
        else out.push({ type: 'rule', selector: pre, decls: decls(raw()) });
        continue;
      }
      if (c === '}') { i++; return out; }
      if (c === ';' && buf.trim().startsWith('@')) { buf = ''; i++; continue; }
      buf += c; i++;
    }
    return out;
  };
  return block();
}
function flatten(nodes, media = [], supports = [], out = []) {
  for (const n of nodes) {
    if (n.type === 'rule') out.push({ selector: n.selector, decls: n.decls, media, supports });
    else if (n.type === 'at' && n.name === 'media') flatten(n.children, [...media, n.prelude], supports, out);
    else if (n.type === 'at' && n.name === 'supports') flatten(n.children, media, [...supports, n.prelude], out);
    else if (n.type === 'at' && n.children) flatten(n.children, media, supports, out);
  }
  return out;
}
const toPx = (v, unit) => (unit === 'em' || unit === 'rem' ? v * 16 : v);
/** Evaluate a media prelude at a given width. env: { rm: reduced motion, h: height }. Touch device: no hover, coarse pointer. */
function mediaMatches(prelude, w, env = {}) {
  const h = env.h ?? 800;
  return prelude.split(',').some((part) => {
    let p = part.trim().toLowerCase();
    let negate = false;
    if (p.startsWith('not ')) { negate = true; p = p.slice(4); }
    p = p.replace(/^only\s+/, '');
    const terms = p.split(/\s+and\s+/);
    const ok = terms.every((t) => {
      t = t.trim();
      if (t === 'screen' || t === 'all' || t === '') return true;
      if (t === 'print') return false;
      let m;
      if ((m = t.match(/^\(\s*(max|min)-(width|height)\s*:\s*([\d.]+)(px|em|rem)\s*\)$/))) {
        const v = toPx(parseFloat(m[3]), m[4]); const x = m[2] === 'width' ? w : h;
        return m[1] === 'max' ? x <= v : x >= v;
      }
      if ((m = t.match(/^\(\s*(width|height)\s*(<=|>=|<|>)\s*([\d.]+)(px|em|rem)\s*\)$/))) {
        const v = toPx(parseFloat(m[3]), m[4]); const x = m[1] === 'width' ? w : h;
        return { '<': x < v, '<=': x <= v, '>': x > v, '>=': x >= v }[m[2]];
      }
      if ((m = t.match(/^\(\s*prefers-reduced-motion\s*:\s*(reduce|no-preference)\s*\)$/))) return (m[1] === 'reduce') === !!env.rm;
      if (/^\(\s*prefers-reduced-motion\s*\)$/.test(t)) return !!env.rm;
      if (/^\(\s*hover\s*:\s*hover\s*\)$/.test(t) || /^\(\s*pointer\s*:\s*fine\s*\)$/.test(t)) return !!env.desktop;
      if (/^\(\s*hover\s*:\s*none\s*\)$/.test(t) || /^\(\s*pointer\s*:\s*coarse\s*\)$/.test(t)) return !env.desktop;
      if (/^\(\s*orientation\s*:/.test(t)) return true;
      return false; // unknown features never count as "applies"
    });
    return negate ? !ok : ok;
  });
}
const appliesAt = (rule, w, env = {}) => rule.media.every((m) => mediaMatches(m, w, { desktop: w >= 1024, ...env }));
const onMobile = (r) => appliesAt(r, 320) && appliesAt(r, 767);
const onDesktop = (r) => appliesAt(r, 1280);
/** A rule that is effective across the whole mobile range: mobile-only, or base with a desktop override. */
function hasMobileRule(rules, selRe, declPred, overridePred = () => true) {
  return rules.some((r) => {
    if (!selRe.test(r.selector) || !r.decls.some(declPred) || !onMobile(r)) return false;
    if (!onDesktop(r)) return true;
    return rules.some((d) => d !== r && selRe.test(d.selector) && onDesktop(d) && !appliesAt(d, 767) && d.decls.some(overridePred));
  });
}

/* ───────────────────────── pages and their sources ───────────────────────── */
function buildConfig() {
  const src = read('build.js');
  const pages = [];
  const re = /\{\s*file:\s*'([^']+)'[\s\S]*?sections:\s*\[([^\]]*)\][\s\S]*?styles:\s*\[([^\]]*)\]/g;
  let m;
  while ((m = re.exec(src))) {
    const list = (s) => [...s.matchAll(/'([^']+)'/g)].map((x) => x[1]);
    pages.push({ file: m[1], sections: list(m[2]), styles: list(m[3]) });
  }
  return pages;
}
const PAGES = buildConfig();
const pageRules = (page) => page.styles.flatMap((f) => flatten(parseCss(read(f))));
const pageSource = (page) => parseHtml(page.sections.map((s) => read(`src/${s}.html`)).join('\n'));

test('build.js lists the two pages this test reads', () => {
  assert.deepEqual(PAGES.map((p) => p.file).sort(), ['developers.html', 'index.html']);
});

/* ───────────────────────── head: viewport and theme-color ───────────────────────── */
for (const file of ['index.html', 'developers.html']) {
  const metas = all(parseHtml(read(file)), (n) => n.tag === 'meta');
  test(`${file}: viewport meta has viewport-fit=cover and does not disable zoom`, () => {
    const vp = metas.filter((n) => (n.attrs.name || '').toLowerCase() === 'viewport');
    assert.equal(vp.length, 1, 'exactly one viewport meta');
    const content = Object.fromEntries((vp[0].attrs.content || '').split(',').map((kv) => kv.split('=').map((s) => s.trim().toLowerCase())));
    assert.equal(content.width, 'device-width');
    assert.equal(content['viewport-fit'], 'cover', 'viewport-fit=cover');
    assert.ok(!('maximum-scale' in content) || parseFloat(content['maximum-scale']) >= 5, 'maximum-scale must not block zoom');
    assert.ok(!['no', '0'].includes(content['user-scalable']), 'user-scalable=no disables zoom');
  });
  test(`${file}: theme-color meta present`, () => {
    const tc = metas.filter((n) => (n.attrs.name || '').toLowerCase() === 'theme-color');
    assert.ok(tc.length >= 1, 'no <meta name="theme-color">');
    for (const t of tc) assert.match(t.attrs.content || '', /^(#[0-9a-f]{3,8}|rgb|hsl|[a-z]+)/i);
  });
  test(`${file}: theme-color is neutral (owner 2026-12-09: white and charcoal)`, () => {
    const tc = metas.filter((n) => (n.attrs.name || '').toLowerCase() === 'theme-color');
    for (const t of tc) assert.match(t.attrs.content || '', file === 'index.html' ? /^#(f7f7f7|fafafa)$/i : /^#0b0b0b$/i);
  });
}

/* ───────────────────────── CSS ───────────────────────── */
for (const page of PAGES) {
  const rules = pageRules(page);
  const preludes = page.styles.flatMap((f) => { const out = []; const visit = (ns) => ns.forEach((n) => { if (n.type === 'at' && n.name === 'media') { out.push(n.prelude); visit(n.children); } else if (n.children) visit(n.children); }); visit(parseCss(read(f))); return out; });

  test(`${page.file}: a mobile breakpoint has its edge between 767 and 768 CSS px`, () => {
    const edge = preludes.filter((p) => /width/.test(p) && mediaMatches(p, 767) !== mediaMatches(p, 768));
    assert.ok(edge.length > 0, `no (max-width: 767px) / (min-width: 768px) breakpoint; width breakpoints seen: ${[...new Set(preludes.filter((p) => /width/.test(p)))].join(' | ')}`);
  });

  test(`${page.file}: hero CTAs are equal or full width on mobile`, () => {
    const tree = pageSource(page);
    const h1 = all(tree, (n) => n.tag === 'h1')[0];
    assert.ok(h1, 'hero h1');
    const hero = ancestors(h1).find((a) => a.tag === 'section' || classes(a).some((c) => /hero/.test(c) && !/copy|cols|layout/.test(c))) || h1.parent;
    // KAN-155 (homepage V3): the homepage hero's primary CTA opens Cadence; /developers keeps #beta. Same width rule.
    // KAN-164 11488 supersedes it: the homepage hero's one action goes to the finding (#ai-review); Open Cadence is in the nav
    const primary = page.file === 'index.html' ? (n) => n.tag === 'a' && n.attrs.href === '#ai-review' && classes(n).includes('qbh-btn') : hrefIsBeta;
    const cta = all(hero, primary)[0];
    assert.ok(cta, page.file === 'index.html' ? 'hero has its one action to the finding' : 'hero has a primary CTA to #beta');
    const group = cta.parent;
    const names = [...classes(cta), ...classes(group)].map((c) => c.replace(/[-\\^$.*+?()[\]{}|]/g, '\\$&'));
    assert.ok(names.length, 'the hero CTA or its group has a class to style');
    const selRe = new RegExp(`\\.(${names.join('|')})(?![\\w-])`);
    const fills = (d) => (/^(width|inline-size|flex-basis)$/.test(d.prop) && /^100%$/.test(d.value)) || (d.prop === 'flex' && /^1(\s|$)/.test(d.value)) || (d.prop === 'flex-grow' && d.value === '1')
      || (d.prop === 'grid-template-columns' && /1fr/.test(d.value)) || (d.prop === 'flex-direction' && /^column/.test(d.value)) || (d.prop === 'display' && /^(grid|block)$/.test(d.value));
    assert.ok(hasMobileRule(rules, selRe, fills), `no mobile rule on ${selRe} giving the CTAs equal/full width`);
  });

  test(`${page.file}: safe-area padding uses env(safe-area-inset-*)`, () => {
    const safe = rules.filter((r) => r.decls.some((d) => /^(padding|margin|inset|top|right|bottom|left|scroll-padding)/.test(d.prop) && /env\(\s*safe-area-inset-/.test(d.value)));
    assert.ok(safe.length > 0, 'no padding/margin/inset declaration uses env(safe-area-inset-*)');
  });

  test(`${page.file}: every 100vh has a dvh/svh companion`, () => {
    const bare = [];
    for (const r of rules) {
      r.decls.forEach((d, k) => {
        if (!/(^|[^\w.])100vh\b/.test(d.value)) return;
        const companion = r.decls.slice(k + 1).some((e) => e.prop === d.prop && /\d(dvh|svh|lvh)\b/.test(e.value));
        const supported = rules.some((s) => s !== r && s.selector === r.selector && s.supports.some((p) => /dvh|svh/.test(p)) && s.decls.some((e) => e.prop === d.prop && /\d(dvh|svh)\b/.test(e.value)));
        if (!companion && !supported) bare.push(`${r.selector} { ${d.prop}: ${d.value} }`);
      });
    }
    for (const n of all(pageSource(page), (x) => /100vh/.test(x.attrs.style || ''))) {
      const decl = (n.attrs.style || '').split(';').map((s) => s.trim());
      decl.forEach((d, k) => { if (/100vh/.test(d) && !decl.slice(k + 1).some((e) => e.split(':')[0].trim() === d.split(':')[0].trim() && /\d(dvh|svh)/.test(e))) bare.push(`<${n.tag} style> ${d}`); });
    }
    assert.deepEqual(bare, [], 'bare 100vh without a dvh/svh companion');
  });

  test(`${page.file}: every CSS animation is off under prefers-reduced-motion`, () => {
    const isReduced = (r) => r.media.some((m) => /prefers-reduced-motion\s*:\s*reduce/.test(m));
    const lastClasses = (sel) => sel.split(',').map((s) => { const last = s.trim().split(/\s*[\s>+~]\s*/).pop(); return (last.match(/\.[\w-]+/g) || []); });
    const stops = (d) => (/^animation(-name)?$/.test(d.prop) && /^none\b/.test(d.value)) || (d.prop === 'animation-play-state' && d.value === 'paused')
      || (/^animation(-duration)?$/.test(d.prop) && /^(0s|0ms|0\.0*1ms|1ms)\b/.test(d.value));
    const off = rules.filter((r) => isReduced(r) && r.decls.some(stops));
    const universal = off.some((r) => r.selector.split(',').some((s) => /^(?:(?:html|body|:root)\s+)?\*(::?[\w-]+)?$/.test(s.trim())));
    const missing = [];
    if (!universal) {
      for (const r of rules) {
        if (isReduced(r)) continue;
        if (!r.decls.some((d) => (d.prop === 'animation' && !/^none\b/.test(d.value)) || (d.prop === 'animation-name' && d.value !== 'none'))) continue;
        for (const [k, cls] of lastClasses(r.selector).entries()) {
          const one = r.selector.split(',')[k].trim();
          const covered = off.some((o) => o.selector.split(',').some((s) => s.trim() === one || (cls.length && lastClasses(s)[0].some((c) => cls.includes(c)))));
          if (!covered) missing.push(one);
        }
      }
    }
    assert.deepEqual(missing, [], 'animations with no prefers-reduced-motion: reduce override');
  });
}

test('index.html: the logo strip is a static grid on mobile (marquee animation none)', () => {
  const home = PAGES.find((p) => p.file === 'index.html');
  const rules = pageRules(home);
  const stops = (d) => (/^animation(-name)?$/.test(d.prop) && /^none\b/.test(d.value));
  assert.ok(hasMobileRule(rules, /marquee/, stops, (d) => /^animation/.test(d.prop) && !/^none/.test(d.value)), 'no mobile rule sets the marquee animation to none');
});

/* ───────────────────────── markup ───────────────────────── */
test('developers: the long evidence table is collapsed in <details>/<summary>', () => {
  const tree = parseHtml(read('src/evidence.html'));
  const section = all(tree, (n) => n.attrs.id === 'evidence')[0];
  assert.ok(section, '#evidence section');
  const details = all(section, (n) => n.tag === 'details');
  assert.ok(details.length > 0, '#evidence has no <details>');
  for (const d of details) {
    const first = d.children.find((c) => c.tag !== '#text');
    assert.equal(first && first.tag, 'summary', '<summary> is the first child of each <details>');
    assert.ok(textOf(first).length > 0, 'summary has visible text');
  }
});

test('developers: every evidence row keeps its claim, result and Limits outside <details> (ruling 10989: limitations stay visible)', () => {
  const tree = parseHtml(read('src/evidence.html'));
  const section = all(tree, (n) => n.attrs.id === 'evidence')[0];
  const rows = all(section, (n) => n.tag === 'tr').filter((r) => all(r, (c) => c.tag === 'td').length > 0);
  assert.ok(rows.length > 0, 'evidence rows');
  const insideDetails = (root, target) => {
    const walk = (n, inD) => { if (n === target) return inD; for (const c of n.children || []) { const r = walk(c, inD || n.tag === 'details'); if (r !== undefined) return r; } return undefined; };
    return walk(root, false);
  };
  for (const r of rows) {
    const cells = all(r, (c) => c.tag === 'td' || c.tag === 'th'); // the claim may be a row header <th>
    for (const cell of [cells[0], cells[1], cells[cells.length - 1]]) {
      assert.equal(insideDetails(section, cell), false, `a claim/result/Limits cell is inside <details>: ${textOf(cell).slice(0, 60)}`);
      assert.equal(all(cell, (c) => c.tag === 'details').length, 0, `a claim/result/Limits cell contains <details>: ${textOf(cell).slice(0, 60)}`);
    }
  }
});
// KAN-164 11496 retired the homepage history list: the earlier evidence lives in research.html#homepage-record; on the homepage
// the only long supporting detail of the update (its source and limits) is collapsed in <details>/<summary>
test('home: the update\'s source and limits are collapsed in <details>/<summary>; no earlier-evidence list on the homepage', () => {
  assert.doesNotMatch(read('src/home-progress.html').replace(/<!--[\s\S]*?-->/g, ''), /Earlier evidence/i);
  const tree = parseHtml(read('src/home-result.html'));
  const sum = all(tree, (n) => n.tag === 'summary' && /^source and limits$/i.test(textOf(n)))[0];
  assert.ok(sum, '"Source and limits" summary');
  assert.ok(ancestors(sum).some((a) => a.tag === 'details'));
});

test('eligibility, limitations and the next step (#beta form) stay outside <details>', () => {
  // KAN-164 11496: the homepage update is #progress (#result is an anchor inside it)
  const checks = [['src/beta-cta.html', 'beta'], ['src/supported.html', 'supported'], ['src/home-result.html', 'progress']];
  for (const [file, id] of checks) {
    const tree = parseHtml(read(file));
    const section = all(tree, (n) => n.attrs.id === id)[0];
    assert.ok(section, `#${id} in ${file}`);
    assert.ok(!ancestors(section).some((a) => a.tag === 'details'), `#${id} is inside <details>`);
    const keep = all(section, (n) => /^h[1-6]$/.test(n.tag) || n.tag === 'form');
    assert.ok(keep.length > 0, `#${id} has a heading or form`);
    for (const k of keep) assert.ok(!ancestors(k).some((a) => a.tag === 'details'), `#${id} <${k.tag}> is inside <details>`);
  }
});

// Owner direction 2026-12-25 (Launch Cadence): the homepage nav's primary CTA is "Open Cadence ↗"; its demo link moves into
// the menu (test/unit/home-cadence.test.js). /developers keeps #beta outside its menu.
for (const file of ['src/nav.html']) {
  test(`${file}: an anchor to #beta stays outside the collapsible menu`, () => {
    const tree = parseHtml(read(file));
    const nav = all(tree, (n) => n.tag === 'nav' || n.tag === 'header')[0];
    assert.ok(nav, 'nav/header');
    const toggle = all(nav, (n) => n.tag === 'button' && ('aria-expanded' in n.attrs || 'aria-controls' in n.attrs))[0];
    let menu = null;
    if (toggle && toggle.attrs['aria-controls']) menu = all(nav, (n) => n.attrs.id === toggle.attrs['aria-controls'])[0];
    if (!menu && toggle) {
      const sibs = toggle.parent.children.filter((c) => c.tag !== '#text');
      menu = sibs.slice(sibs.indexOf(toggle) + 1).find((c) => classes(c).some((x) => /links|menu/.test(x))) || null;
    }
    const beta = all(nav, hrefIsBeta);
    assert.ok(beta.length > 0, 'the nav links to #beta');
    const outside = beta.filter((a) => !menu || !isInside(a, menu));
    assert.ok(outside.length > 0, 'every #beta anchor is inside the collapsible menu, so it is hidden on mobile until the menu opens');
  });
}

/* ───────────────────────── scripts: the hero coil ───────────────────────── */
test('the hero coil animation is gated on prefers-reduced-motion (owner 2026-12-10: it also runs on phones)', () => {
  const dir = path.join(SITE_DIR, 'src', 'scripts');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => ({ f, src: fs.readFileSync(path.join(dir, f), 'utf8') }));
  const host = files.find((x) => /data-qbh-coil/.test(x.src));
  assert.ok(host, 'a script draws [data-qbh-coil]');
  const src = host.src;
  const ast = acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'script', allowReturnOutsideFunction: true });
  const nodes = [];
  (function visit(n, parent) {
    if (!n || typeof n.type !== 'string') return;
    n.parentNode = parent; nodes.push(n);
    for (const k of Object.keys(n)) {
      if (k === 'parentNode') continue;
      const v = n[k];
      if (Array.isArray(v)) v.forEach((c) => visit(c, n)); else if (v && typeof v.type === 'string') visit(v, n);
    }
  })(ast, null);
  const strArg = (call) => { const a = call.arguments && call.arguments[0]; return a && (a.type === 'Literal' ? String(a.value) : a.type === 'TemplateLiteral' ? a.quasis.map((q) => q.value.cooked).join('') : ''); };
  const isMM = (n) => n.type === 'CallExpression' && ((n.callee.type === 'MemberExpression' && n.callee.property.name === 'matchMedia') || (n.callee.type === 'Identifier' && n.callee.name === 'matchMedia'));
  const mmCalls = nodes.filter(isMM);
  const widthQ = (q) => /\(\s*(max|min)-width\s*:|\(\s*width\s*[<>]/.test(q);
  const motionQ = (q) => /prefers-reduced-motion\s*:\s*reduce/.test(q);
  assert.ok(mmCalls.some((c) => motionQ(strArg(c))), "matchMedia('(prefers-reduced-motion: reduce)')");

  // The coil block: the statement guarded by the variable that holds querySelector('[data-qbh-coil]')
  const decl = nodes.find((n) => n.type === 'VariableDeclarator' && n.init && /data-qbh-coil/.test(src.slice(n.init.start, n.init.end)));
  assert.ok(decl, 'the coil element is held in a variable');
  const coilName = decl.id.name;
  const usesCoil = (n) => nodes.some((x) => x.type === 'Identifier' && x.name === coilName && x.start >= n.start && x.end <= n.end);
  const block = nodes.find((n) => n.type === 'IfStatement' && usesCoil(n.test) && n.start > decl.start) || decl.parentNode.parentNode;
  assert.ok(block && block.type !== 'Program', 'found the coil block');
  const inBlock = (x) => x.start >= block.start && x.end <= block.end;

  // A variable declared from matchMedia(q) — directly or through a helper — is "a q query".
  const holders = (pred) => {
    const names = new Set();
    for (const c of mmCalls.filter((c) => pred(strArg(c)))) {
      let p = c.parentNode;
      while (p && !(p.type === 'VariableDeclarator' || p.type === 'AssignmentExpression') && !/Statement|Declaration$/.test(p.type)) p = p.parentNode;
      if (p && p.type === 'VariableDeclarator' && p.id.type === 'Identifier') names.add(p.id.name);
      if (p && p.type === 'AssignmentExpression' && p.left.type === 'Identifier') names.add(p.left.name);
    }
    // one level of helpers: const reduced = () => motionReduced / motionQuery.matches
    for (const n of nodes) {
      if (n.type !== 'VariableDeclarator' || !n.init || !/Function/.test(n.init.type)) continue;
      const body = n.init.body;
      if (nodes.some((x) => x.type === 'Identifier' && names.has(x.name) && x.start >= body.start && x.end <= body.end)) names.add(n.id.name);
    }
    return names;
  };
  const referenced = (names) => nodes.some((x) => inBlock(x) && x.type === 'Identifier' && names.has(x.name));
  const direct = (pred) => mmCalls.some((c) => inBlock(c) && pred(strArg(c)));

  const motionNames = holders(motionQ);
  for (const n of nodes) { // motionReduced = motionQuery.matches / e.matches inside a change listener on that query
    if (n.type === 'VariableDeclarator' && n.init && n.id.type === 'Identifier' && nodes.some((x) => x.type === 'Identifier' && motionNames.has(x.name) && x.start >= n.init.start && x.end <= n.init.end)) motionNames.add(n.id.name);
  }
  for (const n of nodes) {
    if (n.type !== 'VariableDeclarator' || !n.init || !/Function/.test(n.init.type)) continue;
    const body = n.init.body;
    if (nodes.some((x) => x.type === 'Identifier' && motionNames.has(x.name) && x.start >= body.start && x.end <= body.end)) motionNames.add(n.id.name);
  }
  assert.ok(direct(motionQ) || referenced(motionNames), 'the coil block does not consult prefers-reduced-motion');
  // Owner direction 2026-12-10 overrides ruling 10989 here: the coil animates on phones too (no still poster, no Play
  // button); only prefers-reduced-motion stops it. See test/unit/kan67-phone-motion.test.js.
  void widthQ; void holders;
});

/* ───────────────────────── build ───────────────────────── */
test('the committed pages equal a fresh build', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-kan120-build-'));
  try {
    fs.cpSync(path.join(SITE_DIR, 'src'), path.join(tmp, 'src'), { recursive: true });
    fs.copyFileSync(path.join(SITE_DIR, 'build.js'), path.join(tmp, 'build.js'));
    execFileSync(process.execPath, ['build.js'], { cwd: tmp, stdio: 'ignore' });
    for (const file of ['index.html', 'developers.html']) {
      assert.equal(fs.readFileSync(path.join(tmp, file), 'utf8'), read(file), `${file} is stale: run node build.js`);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
