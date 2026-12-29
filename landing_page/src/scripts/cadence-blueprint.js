/* KAN-164 Cadence AI-review story. One progress value P from native page scroll paints the whole scene (paint is a pure
   function of P), so scrolling back retraces every state and loading halfway down lands on the right frame. Nothing
   intercepts the wheel or touch, nothing loops. Six planes register in one 960x500 space (grid −90, request −45, patch 0,
   hunk +30, slip +55, finding +90); connectors are drawn in a separate screen-space SVG from anchors measured once per
   layout and projected with the same chain the browser applies (perspective 1400px · camera tilt · translateZ).
   Beats: 0–.14 request · .14–.29 contract + approval · .29–.44 patch · .44–.69 AI comparison (C3 longest) · .69–.84 finding ·
   .84–1 revision B. Enhanced only at 900x620 and up, with motion allowed (OS setting and qb-motion-off) and when every layer
   fits; otherwise the section stays the normal-flow read and no scroll work is attached. */
(function () {
  'use strict';
  const root = document.querySelector('[data-cadence-story]');
  if (!root || typeof window.DOMMatrix !== 'function' || !window.matchMedia) return;
  const $ = (q) => root.querySelector(q), $$ = (q) => Array.from(root.querySelectorAll(q));
  const html = document.documentElement;
  const track = $('.cbp-track'), frame = $('.cbp-frame'), stage = $('.cbp-stage'), stack = $('.cbp-stack');
  const overlay = $('.cbp-overlay'), head = $('.cbp-head'), captions = $('.cbp-captions');
  const caps = $$('.cbp-cap'), rail = $$('[data-cbp-step]');
  const plane = {}; $$('[data-cbp-plane]').forEach((el) => { plane[el.dataset.cbpKey] = { el, z: +el.dataset.cbpPlane }; });
  const prompt = $('.cbp-prompt'), obs = $$('.cbp-ob'), contract = $('.cbp-contract'), rows = $$('.cbp-row');
  const draft = $('.cbp-draft'), approved = $('.cbp-approved'), approve = $('.cbp-approve');
  const verdicts = rows.map((r) => r.querySelector('.cbp-v'));
  const patch = $('.cbp-patch'), diff = $('.cbp-diff'), ret = $('.cbp-diff .cbp-ret');
  const line = (n) => diff.querySelector(`.cbp-ln[data-line="${n}"]`);
  const slip = $('.cbp-slip'), finding = $('.cbp-finding'), cite = $('.cbp-cite');
  const hunk = $('.cbp-hunk'), retcode = $('.cbp-retcode'), hstat = $('.cbp-hstat');
  const path = {}, end = {};
  overlay.querySelectorAll('.cbp-path').forEach((e) => { path[e.dataset.k] = e; });
  overlay.querySelectorAll('.cbp-end').forEach((e) => { end[e.dataset.k] = e; });
  const header = document.querySelector('.qbh-header');
  const D = 1400;                                   // perspective, as in the CSS
  const Z = { grid: -90, req: -45, patch: 0, hunk: 30, slip: 55, find: 90 };
  const BEATS = [0, 0.14, 0.29, 0.44, 0.69, 0.84];
  const JUMP = [0.07, 0.285, 0.42, 0.62, 0.76, 0.945];   // where each step reads best
  const FINDING_P = JUMP[4];
  const clamp = (v) => Math.max(0, Math.min(1, v));
  let P = 0;
  const S = (a, b) => { const t = clamp((P - a) / (b - a)); return t * t * (3 - 2 * t); };   // smoothstep over [a, b] at P

  const motionQ = window.matchMedia('(prefers-reduced-motion: reduce)');
  const wide = window.matchMedia('(min-width: 900px)');
  const tall = window.matchMedia('(min-height: 620px)');
  let mode = 'flow', raf = 0, near = true, attached = false;
  let W = 960, H = 500, u = 1, C = { x: 0, y: 0 }, top = 0, trackH = 1, frameH = 0, trackY = 0, last = {};
  let A = null;                                    // anchors, stage px, measured with every transform at identity
  const touched = [stack, prompt, contract, patch, slip, finding, hunk, approve, draft, approved, ret, retcode, hstat, ...rows, ...obs, ...verdicts, ...Object.values(plane).map((p) => p.el)];

  /* ── Layout: measure the flat scene once ── */
  function layout() {
    touched.forEach((e) => { e.removeAttribute('style'); });
    const R = stage.getBoundingClientRect();
    W = R.width; H = R.height; u = W / 960;
    const box = (el) => { const b = el.getBoundingClientRect(); return { x: b.left - R.left, y: b.top - R.top, w: b.width, h: b.height }; };
    // the lifted block sits exactly over lines 17–19 of the diff, on its own plane
    const b17 = box(line(17)), src17 = box(line(17).querySelector('.cbp-src'));
    hunk.style.left = b17.x.toFixed(2) + 'px'; hunk.style.top = b17.y.toFixed(2) + 'px'; hunk.style.width = b17.w.toFixed(2) + 'px';
    const rowH = b17.h, gut = src17.x - b17.x;
    const obA = obs.map((o) => { const rs = o.getClientRects(), r = rs[rs.length - 1]; return { x: r.left - R.left + 3 * u, y: r.bottom - R.top + 1.5 * u }; });
    const pb = box(prompt), cb = box(contract);
    const rowB = rows.map(box);
    const src = (n) => box(line(n).querySelector('.cbp-src'));
    const ln = (n) => box(line(n)), s13 = ln(13), s14 = ln(14);
    const fb = box(finding), cib = box(cite);
    A = {
      p0: { x: pb.x, y: pb.y }, ob: obA,
      rowL: rowB.map((b) => ({ x: b.x - 2 * u, y: b.y + b.h / 2 })),
      rowR: rowB.map((b) => ({ x: cb.x + cb.w + 1, y: b.y + b.h / 2 })),
      l13: { x: s13.x + 1, y: s13.y + s13.h / 2 }, l14: { x: s14.x + 1, y: s14.y + s14.h / 2 },
      blk: { x: b17.x, y: b17.y, w: b17.w, row: rowH, gut },
      cite: { x: cib.x + cib.w / 2, y: cib.y - 3 * u },
      find: fb, patch: box(patch), contract: cb, prompt: pb, slip: box(slip),
    };
    const O = overlay.getBoundingClientRect();
    overlay.setAttribute('viewBox', `0 0 ${O.width.toFixed(2)} ${O.height.toFixed(2)}`);
    C = { x: R.left - O.left + W / 2, y: R.top - O.top + H / 2 };
    top = header ? header.offsetHeight : 0;
    trackH = track.offsetHeight; frameH = frame.offsetHeight;
    trackY = track.getBoundingClientRect().top + window.scrollY;
  }

  // the first layout check that fails, or '' when every layer fits
  function fitIssue() {
    if (u < 0.82) return 'scale';   // 12.5-unit code stays at 10px or more; never a shrunken desktop
    for (const el of [prompt, contract, patch, slip, finding, diff, ...retcode.querySelectorAll('.cbp-ln')]) if (el.scrollWidth > el.clientWidth + 1) return 'width:' + el.className;
    for (const el of [prompt, contract, patch, slip]) if (el.scrollHeight > el.clientHeight + 1) return 'height:' + el.className;
    const gap = 4 * u;
    if (A.prompt.y + A.prompt.h > A.contract.y - gap) return 'prompt/contract';
    if (A.contract.y + A.contract.h > H - gap) return 'contract/sheet';
    if (A.blk.y + 4 * A.blk.row + 6 * u > A.find.y) return 'finding/code ' + ((A.blk.y + 4 * A.blk.row) / u).toFixed(1) + '>' + (A.find.y / u).toFixed(1);      // never covers lines 17–19 (with the inserted row)
    if (A.patch.y + A.patch.h > A.find.y + 2 * gap) return 'patch/finding';
    if (A.find.y + A.find.h > H + 90 * u) return 'finding/space ' + ((A.find.y + A.find.h) / u).toFixed(1);               // inside the space reserved under the sheet
    if (A.slip.y + A.slip.h > H + 60 * u) return 'slip/space';   // the slip floats; it is gone before the finding arrives
    const fr = frame.getBoundingClientRect(), hd = head.getBoundingClientRect();
    const stH = H + 88 * u, capH = Math.max(...caps.map((c) => c.offsetHeight));
    if (hd.height > 64) return 'head';
    if (hd.height + stH + capH + 40 > fr.height) return 'frame';
    if (frameH > window.innerHeight - top + 2) return 'viewport';
    if (captions.scrollWidth > captions.clientWidth + 2) return 'captions';
    return '';
  }
  let issue = '';
  const fits = () => { issue = fitIssue(); return !issue; };

  /* ── Projection: perspective · tilt · translateZ, as the browser applies it to a plane ── */
  let tiltStr = '';
  function project(pt, z) {
    const m = new DOMMatrix(`${tiltStr} translateZ(${z}px)`);
    const r = m.transformPoint(new DOMPoint(pt.x - W / 2, pt.y - H / 2, 0, 1));
    const f = D / (D - r.z);
    return { x: C.x + r.x * f, y: C.y + r.y * f };
  }
  const f1 = (v) => v.toFixed(1);
  // a connector from a to b, leaving a horizontally (side = +1 rightwards, −1 leftwards)
  function curve(a, b, k) {
    const dx = (b.x - a.x) * (k || 0.5);
    return `M${f1(a.x)} ${f1(a.y)}C${f1(a.x + dx)} ${f1(a.y)} ${f1(b.x - dx)} ${f1(b.y)} ${f1(b.x)} ${f1(b.y)}`;
  }
  function draw(k, d, drawn, alpha) {
    const p = path[k], e = end[k];
    p.setAttribute('d', d.d);
    p.style.strokeDashoffset = (1 - drawn).toFixed(4);
    const vis = drawn > 0.001 ? alpha : 0;
    p.style.opacity = vis.toFixed(3);
    e.setAttribute('cx', f1(d.b.x)); e.setAttribute('cy', f1(d.b.y));
    e.style.opacity = (drawn > 0.96 ? vis : 0).toFixed(3);
    last[k] = { a: d.a, b: d.b, shown: vis > 0.001 && drawn > 0.001 };
  }

  /* ── Paint one frame from p ── */
  function paint(p) {
    P = p;
    // camera: about 11° of yaw at the start, settling near 2° for reading; a little more for the re-review
    const settle = S(0, 0.36);
    const yaw = 11 - 9 * settle + 2 * S(0.84, 0.94);
    const pitch = 4 - 3 * settle;
    tiltStr = `rotateX(${(-pitch).toFixed(3)}deg) rotateY(${(-yaw).toFixed(3)}deg) scale(0.96)`;
    stack.style.transform = tiltStr;
    const lift = S(0.54, 0.58);
    const z = { ...Z, hunk: Z.hunk * lift };
    for (const k in plane) plane[k].el.style.transform = `translateZ(${(z[k] * u).toFixed(2)}px)`;

    // 1 · the request: three obligations underlined in sequence
    const ob = obs.map((_, i) => S(0.02 + 0.03 * i, 0.05 + 0.03 * i));
    obs.forEach((o, i) => o.style.setProperty('--ob', ob[i].toFixed(3)));
    root.querySelectorAll('.cbp-obn').forEach((n, i) => { n.style.opacity = ob[i].toFixed(3); });
    // the sheet starts large and centred, rises above the contract, then the pair slides left for the patch
    const big = 1 - S(0.12, 0.17), slide = S(0.29, 0.36);
    const pdx = (300 + (253 - 300) * big) * (1 - slide), pdy = 124 * big, ps = 1 + 0.3 * big;
    prompt.style.transform = `translate(${(pdx * u).toFixed(2)}px, ${(pdy * u).toFixed(2)}px) scale(${ps.toFixed(4)})`;
    const cdx = 300 * (1 - slide);
    contract.style.transform = `translateX(${(cdx * u).toFixed(2)}px)`;
    contract.style.opacity = S(0.165, 0.185).toFixed(3);
    // 2 · AI drafts the contract: rows pull out of the request one by one, then the developer approves v1
    const rw = [0, 1, 2].map((i) => S(0.18 + 0.02 * i, 0.21 + 0.02 * i));
    rows.forEach((r, i) => { r.style.opacity = rw[i].toFixed(3); r.style.transform = `translateY(${(-14 * (1 - rw[i]) * u).toFixed(2)}px)`; });
    const press = S(0.25, 0.262) * (1 - S(0.27, 0.28));
    approve.style.setProperty('--press', press.toFixed(3));
    approve.style.opacity = (S(0.2, 0.23) * (1 - S(0.275, 0.29))).toFixed(3);
    const ok = S(0.265, 0.28);
    draft.style.opacity = (1 - ok).toFixed(3); approved.style.opacity = ok.toFixed(3);
    // 3 · the patch arrives on the right
    const pin = S(0.31, 0.37), pdxp = 60 * (1 - S(0.31, 0.4));
    const faint = S(0.85, 0.88);
    patch.style.opacity = (pin * (1 - 0.62 * faint)).toFixed(3);
    patch.style.transform = `translateX(${(pdxp * u).toFixed(2)}px)`;
    patch.style.setProperty('--cbp-add', S(0.36, 0.42).toFixed(3));
    // 4 · AI compares: C1 → L13, C2 → L14 (blue); C3 → L17–19 (amber), the longest beat
    const c1 = S(0.45, 0.49), c2 = S(0.49, 0.53), c3 = S(0.55, 0.6);
    const done12 = 1 - 0.7 * S(0.55, 0.58), gone12 = 1 - S(0.66, 0.69);
    verdicts[0].style.opacity = S(0.485, 0.5).toFixed(3);
    verdicts[1].style.opacity = S(0.525, 0.54).toFixed(3);
    verdicts[2].style.opacity = S(0.6, 0.62).toFixed(3);
    const isB = P >= 0.885;
    rows[2].classList.toggle('is-risk', P >= 0.55 && P < 0.885);
    rows[2].classList.toggle('is-done', isB);
    verdicts[2].classList.toggle('is-b', P >= 0.9);
    const sl = S(0.46, 0.49);
    slip.style.opacity = (sl * (1 - S(0.62, 0.66))).toFixed(3);
    slip.style.transform = `translateY(${(16 * (1 - sl) * u).toFixed(2)}px)`;
    // the return block lifts off the patch, leaving a ghost outline; amber bracket; a dashed row opens after "total"
    plane.hunk.el.style.opacity = S(0.535, 0.545).toFixed(3);
    ret.style.opacity = (1 - 0.72 * lift).toFixed(3);
    ret.style.setProperty('--ghost', lift.toFixed(3));
    const brk = S(0.57, 0.61) * (1 - S(0.86, 0.89));
    const ins = S(0.6, 0.64), fix = S(0.87, 0.91);
    hunk.style.setProperty('--lift', lift.toFixed(3));
    hunk.style.setProperty('--brk', brk.toFixed(3));
    hunk.style.setProperty('--ins', ins.toFixed(3));
    hunk.style.setProperty('--fix', fix.toFixed(3));
    hunk.classList.toggle('is-b', isB);
    // 5 · the finding lifts in front, below the lines it cites
    const fin = S(0.66, 0.71), fout = S(0.84, 0.87);
    const fo = fin * (1 - fout);
    finding.style.opacity = fo.toFixed(3);
    finding.style.transform = `translateY(${((24 * (1 - fin) + 12 * fout) * u).toFixed(2)}px)`;
    plane.find.el.inert = fo < 0.6;
    // 6 · revision B, with its status, then the way back to the finding
    const hs = S(0.9, 0.94);
    hstat.style.opacity = hs.toFixed(3);
    hstat.inert = hs < 0.6;

    // ── connectors (screen space) ──
    const T = (pt, dx, dy, s, o) => ({ x: (o ? o.x + (pt.x - o.x) * s : pt.x) + dx * u, y: (o ? o.y + (pt.y - o.y) * s : pt.y) + dy * u });
    const off = 0.27, retract = 1 - S(off, 0.3);
    for (let i = 0; i < 3; i++) {
      const a = project(T(A.ob[i], pdx, pdy, ps, A.p0), z.req * u);
      const b = project(T(A.rowL[i], cdx, -14 * (1 - rw[i]), 1), z.req * u);
      const dx = Math.min(a.x, b.x) - 26 * u;
      draw('o' + (i + 1), { a, b, d: `M${f1(a.x)} ${f1(a.y)}C${f1(dx)} ${f1(a.y)} ${f1(dx)} ${f1(b.y)} ${f1(b.x)} ${f1(b.y)}` },
        S(0.18 + 0.02 * i, 0.215 + 0.02 * i) * retract, 1);
    }
    const r1 = project(T(A.rowR[0], cdx, 0), z.req * u), r2 = project(T(A.rowR[1], cdx, 0), z.req * u), r3 = project(T(A.rowR[2], cdx, 0), z.req * u);
    const e13 = project(T(A.l13, pdxp, 0), z.patch * u), e14 = project(T(A.l14, pdxp, 0), z.patch * u);
    draw('c1', { a: r1, b: e13, d: curve(r1, e13) }, c1, done12 * gone12);
    draw('c2', { a: r2, b: e14, d: curve(r2, e14) }, c2, done12 * gone12);
    // C3 ends at the bracket around the whole return object, then (revision B) at the added line
    const bk = A.blk, rows3 = 3 + ins;
    const bl = { x: bk.x - 6 * u, y: bk.y + rows3 * bk.row / 2 };
    const nl = { x: bk.x + 1, y: bk.y + 2.5 * bk.row };
    const mv = S(0.87, 0.91);
    const tgt = project({ x: bl.x + (nl.x - bl.x) * mv, y: bl.y + (nl.y - bl.y) * mv }, z.hunk * u);
    path.c3.classList.toggle('cbp-mintl', mv > 0.5); path.c3.classList.toggle('cbp-amber', mv <= 0.5);
    end.c3.classList.toggle('cbp-mintl', mv > 0.5); end.c3.classList.toggle('cbp-amber', mv <= 0.5);
    draw('c3', { a: r3, b: tgt, d: curve(r3, tgt, mv > 0 ? 0.35 : 0.5) }, c3, 1);
    // the finding's citation points back at the bracket's lower right corner
    const ca = project(T(A.cite, 0, 24 * (1 - fin) + 12 * fout), z.find * u);
    const cx = Math.min(bk.x + bk.w - 8 * u, Math.max(bk.x + 8 * u, A.cite.x));
    const cb = project({ x: cx, y: bk.y + rows3 * bk.row + 4 * u }, z.hunk * u);
    draw('lead', { a: ca, b: cb, d: `M${f1(ca.x)} ${f1(ca.y)}C${f1(ca.x)} ${f1(ca.y - (ca.y - cb.y) * 0.5)} ${f1(cb.x)} ${f1(cb.y + (ca.y - cb.y) * 0.5)} ${f1(cb.x)} ${f1(cb.y)}` },
      S(0.7, 0.73) * (1 - S(0.84, 0.86)), 1);

    const i = BEATS.reduce((n, b, k) => (P >= b ? k : n), 0);
    caps.forEach((cap, n) => cap.classList.toggle('is-on', n === i));
    rail.forEach((a, n) => { if (n === i) a.setAttribute('aria-current', 'step'); else a.removeAttribute('aria-current'); });
  }

  /* ── Scroll: passive, one frame per dirty burst, nothing while off screen ── */
  let sy = window.scrollY;
  const progress = () => clamp((top - (trackY - sy)) / Math.max(1, trackH - frameH));
  const live = () => { sy = window.scrollY; return progress(); };
  const frameNow = () => { raf = 0; if (mode === '3d') paint(progress()); };
  const onScroll = () => { sy = window.scrollY; if (mode === '3d' && near && !raf) raf = requestAnimationFrame(frameNow); };
  function attach(on) {
    if (on === attached) return;
    attached = on;
    if (on) window.addEventListener('scroll', onScroll, { passive: true });
    else window.removeEventListener('scroll', onScroll);
  }
  function clear() {
    root.classList.remove('is-3d');
    root.style.removeProperty('--cbp-top');
    touched.forEach((e) => { e.removeAttribute('style'); });
    [rows[2]].forEach((r) => r.classList.remove('is-risk', 'is-done'));
    verdicts[2].classList.remove('is-b');
    hunk.classList.remove('is-b');
    plane.find.el.inert = false; hstat.inert = false;
    caps.forEach((c, n) => c.classList.toggle('is-on', n === 0));
    rail.forEach((a) => a.removeAttribute('aria-current'));
  }
  // Resize keeps the reader's place: the progress is remembered when the 3D view is left (or re-measured) and put back
  // when it returns, as long as the reader is still inside the story section.
  let keepP = null;
  function decide() {
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    const prev = mode;
    if (prev === '3d') { const q = live(); keepP = q > 0.001 && q < 0.999 ? q : null; }
    else if (keepP != null) { const r = root.getBoundingClientRect(); if (!(r.top < window.innerHeight && r.bottom > 0)) keepP = null; }
    const allowed = wide.matches && tall.matches && !motionQ.matches && !html.classList.contains('qb-motion-off');
    mode = 'flow';
    if (allowed) {
      root.style.setProperty('--cbp-top', (header ? header.offsetHeight : 0) + 'px');
      root.classList.add('is-3d');
      layout();
      if (fits()) mode = '3d'; else clear();
    } else clear();
    attach(mode === '3d');
    // leaving the 3D view mid-story: keep the reader at the same share of the flat read, so the place survives a resize
    if (prev === '3d' && mode !== '3d' && keepP != null) { const r = root.getBoundingClientRect(); scrollNow(Math.round(window.scrollY + r.top - (header ? header.offsetHeight : 0) + keepP * Math.max(0, r.height - window.innerHeight))); }
    if (mode === '3d') { restore(); if (pending == null && keepP != null && Math.abs(live() - keepP) > 0.002) scrollNow(yFor(keepP)); paint(live()); }
  }

  /* ── Jumps: the step rail, "See the AI review ↓" (#ai-review), "Original finding ↑" and "Replay from the request ↑".
     In the 3D view each goes to the scroll offset where that beat reads best (instantly; native scrolling afterwards).
     In the flow read the links are ordinary anchors. ── */
  const yFor = (p) => Math.round(trackY - top + p * Math.max(1, trackH - frameH));
  // 'instant' overrides the page's CSS smooth scrolling, so the jump and the frame painted after it agree
  const scrollNow = (y) => { try { window.scrollTo({ top: y, left: window.scrollX, behavior: 'instant' }); } catch (e) { window.scrollTo(window.scrollX, y); } };
  function jump(p, focusEl) {
    scrollNow(yFor(p));
    paint(live());
    if (focusEl) focusEl.focus({ preventScroll: true });
  }
  // capture phase: in the 3D view this runs before the site's per-link smooth-scroll handler (interactions.js), which
  // would scroll to the element's place inside the sticky frame instead of to the beat
  document.addEventListener('click', (e) => {
    if (mode !== '3d' || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest && e.target.closest('a[href^="#"]');
    if (!a) return;
    const href = a.getAttribute('href');
    let p = null, target = null;
    if (a.hasAttribute('data-cbp-step')) { p = JUMP[+a.dataset.cbpStep]; target = null; }
    else if (href === '#ai-review') { p = FINDING_P; target = finding; }
    else if (href === '#cadence' && root.contains(a)) { p = 0; target = null; }
    if (p == null) return;
    e.preventDefault(); e.stopPropagation();
    if (href !== location.hash) history.pushState(null, '', href);
    jump(p, target);
  }, true);
  window.addEventListener('hashchange', () => { if (mode === '3d' && location.hash === '#ai-review') jump(FINDING_P, finding); });

  /* ── Reload / Back halfway through, or a direct link to #ai-review: the browser restores or jumps before the 600svh track
     exists, so the story would land on another frame. The progress (or the finding's) is put back once the final layout is
     known (until load has settled). ── */
  const KEY = 'qb-cadence-story';
  const nav = (performance.getEntriesByType && performance.getEntriesByType('navigation')[0]) || {};
  let pending = null, settled = false, pendingFocus = false;
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) || 'null');
    if (saved && saved.path === location.pathname && (nav.type === 'reload' || nav.type === 'back_forward')) pending = saved.p;
  } catch (e) { pending = null; }
  if (location.hash === '#ai-review' && nav.type !== 'back_forward') { pending = FINDING_P; pendingFocus = true; }
  // In the 3D view the browser's own fragment scroll (after load, smooth) would aim at the finding's place inside the sticky
  // frame; the id is held back until load has settled, then put back and the beat is shown instead.
  let heldId = false;
  function restore() {
    if (pending == null || mode !== '3d') return;
    if (pendingFocus && !settled && finding.id) { finding.removeAttribute('id'); heldId = true; }
    if (Math.abs(live() - pending) > 0.005) scrollNow(yFor(pending));
    if (settled) {
      pending = null;
      if (heldId) { finding.id = 'ai-review'; heldId = false; }
      if (pendingFocus) { pendingFocus = false; paint(live()); finding.focus({ preventScroll: true }); }
    }
  }
  function remember() {
    try {
      const p = mode === '3d' ? live() : 0;
      if (p > 0.001 && p < 0.999) sessionStorage.setItem(KEY, JSON.stringify({ path: location.pathname, p: +p.toFixed(4) }));
      else sessionStorage.removeItem(KEY);
    } catch (e) { /* storage unavailable: the browser's own restoration stands */ }
  }
  window.addEventListener('pagehide', remember);
  window.addEventListener('load', () => { requestAnimationFrame(() => requestAnimationFrame(() => { settled = true; restore(); pending = null; if (heldId) { finding.id = 'ai-review'; heldId = false; } })); });
  /* KAN-164 11494 QA: a direct link to a section after the story (#inspect, #result, #qbi-memory …) could land short in
     Chromium: the browser's smooth fragment scroll is aimed before this story's 600svh track exists. Once load has settled,
     the target is put back under the header (instantly), unless the visitor has already scrolled somewhere else. */
  const frag = location.hash.length > 1 && location.hash !== '#ai-review' && nav.type !== 'back_forward' ? document.getElementById(decodeURIComponent(location.hash.slice(1))) : null;
  if (frag && !root.contains(frag) && (root.compareDocumentPosition(frag) & Node.DOCUMENT_POSITION_FOLLOWING)) {
    let touched = false;
    const mine = () => { touched = true; };
    ['wheel', 'touchstart', 'keydown'].forEach((t) => window.addEventListener(t, mine, { once: true, passive: true }));
    window.addEventListener('load', () => { setTimeout(() => {
      if (touched) return;
      const want = parseFloat(getComputedStyle(frag).scrollMarginTop) || (header ? header.offsetHeight : 0);
      const off = frag.getBoundingClientRect().top - want;
      if (Math.abs(off) > 24) scrollNow(Math.round(window.scrollY + off));
    }, 120); });
  }

  if ('IntersectionObserver' in window) new IntersectionObserver((es) => { near = es[es.length - 1].isIntersecting; onScroll(); }, { rootMargin: '20% 0px' }).observe(root);
  let rr = 0;
  const redo = () => { if (!rr) rr = requestAnimationFrame(() => { rr = 0; decide(); }); };
  window.addEventListener('resize', redo, { passive: true });
  window.addEventListener('orientationchange', redo, { passive: true });
  window.addEventListener('load', redo);
  [motionQ, wide, tall].forEach((m) => (m.addEventListener ? m.addEventListener('change', redo) : m.addListener(redo)));
  if ('MutationObserver' in window) {
    let off = html.classList.contains('qb-motion-off');
    new MutationObserver(() => { const now = html.classList.contains('qb-motion-off'); if (now !== off) { off = now; redo(); } }).observe(html, { attributes: true, attributeFilter: ['class'] });
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) remember(); else onScroll(); });
  if ('ResizeObserver' in window) new ResizeObserver(redo).observe(document.body);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(redo);
  decide();

  window.qbCadenceStory = {
    mode: () => mode,
    progress: () => (mode === '3d' ? live() : 1),
    paint, layout, decide,
    endpoints: () => Object.fromEntries(Object.entries(last).map(([k, v]) => [k, { x: v.b.x, y: v.b.y, from: { x: v.a.x, y: v.a.y }, shown: v.shown }])),
    beats: () => BEATS.slice(),
    beat: (n) => JUMP[n],
    go: (p) => { if (mode === '3d') jump(p); },
    fitIssue: () => issue,
  };
})();
