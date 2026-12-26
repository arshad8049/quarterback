/* KAN-157 Cadence story: one progress value from native page scroll paints the whole scene, so scrolling back retraces the
   same states and loading halfway down lands on the right frame. Nothing intercepts the wheel or touch, nothing loops.
   The six planes register in one 960x500 space; the connector is drawn in a separate screen-space SVG from points projected
   with the same matrices the browser uses (perspective 1400px · tilt · translateZ), measured once per layout.
   The view is enhanced only at 900x620 and up, with motion allowed (OS setting and qb-motion-off) and when every layer fits;
   otherwise the section stays the normal-flow read and no scroll work is attached. Independent of blueprint.js. */
(function () {
  'use strict';
  const root = document.querySelector('[data-cadence-story]');
  if (!root || typeof window.DOMMatrix !== 'function' || !window.matchMedia) return;
  const $ = (q) => root.querySelector(q);
  const html = document.documentElement;
  const track = $('.cbp-track'), frame = $('.cbp-frame'), stage = $('.cbp-stage'), stack = $('.cbp-stack'), ui = $('.cbp-ui');
  const overlay = $('.cbp-overlay'), trace = $('.cbp-trace'), ends = Array.from(overlay.querySelectorAll('.cbp-end'));
  const tags = ['c3', 'l17'].map((t) => overlay.querySelector(`[data-cbp-tag="${t}"]`));   // blueprint callouts, screen space
  const head = $('.cbp-head'), req = $('.cbp-req'), diff = $('.cbp-diff'), captions = $('.cbp-captions');
  const caps = Array.from(root.querySelectorAll('.cbp-cap'));
  const planes = Array.from(root.querySelectorAll('[data-cbp-plane]')).map((el) => ({ el, z: +el.dataset.cbpPlane, deco: el.classList.contains('cbp-deco') }));
  const MARK = [['c3', -110], ['l17', 110], ['note', 220]].map(([k, z]) => ({ el: $(`[data-cbp-mark="${k}"]`), z, at: { x: 0, y: 0 } }));
  const shape = (k) => root.querySelector(`[data-cbp-shape="${k}"]`);
  const header = document.querySelector('.qbh-header');
  const D = 1400;   // perspective, as in the CSS
  const clamp = (v) => Math.max(0, Math.min(1, v));
  let P = 0;
  // smoothstep over the window [a, b] at the current progress
  const S = (a, b) => { const t = clamp((P - a) / (b - a)); return t * t * (3 - 2 * t); };

  const motionQ = window.matchMedia('(prefers-reduced-motion: reduce)');
  const wide = window.matchMedia('(min-width: 900px)');
  const tall = window.matchMedia('(min-height: 620px)');
  let mode = 'flow', raf = 0, near = true, attached = false;
  let W = 960, H = 500, k = 1, C = { x: 0, y: 0 }, top = 0, trackH = 1, frameH = 0, trackY = 0, last = [], WAY = [];

  /* ── Layout: measure the flat scene once, register the decorative shapes against the real UI ── */
  function layout() {
    stack.style.transform = '';
    planes.forEach((p) => { p.el.style.transform = ''; });
    const R = ui.getBoundingClientRect();
    W = R.width; H = R.height; k = Math.min(1, W / 960);
    const q = 960 / W;   // CSS px → scene units
    const box = (el) => { const b = el.getBoundingClientRect(); return { x: b.left - R.left, y: b.top - R.top, w: b.width, h: b.height }; };
    const u = (v) => +(v * q).toFixed(2);
    const setR = (k2, b, pad) => { const e = shape(k2); if (!e) return; pad = pad || 0; e.setAttribute('x', u(b.x - pad)); e.setAttribute('y', u(b.y - pad)); e.setAttribute('width', u(b.w + 2 * pad)); e.setAttribute('height', u(b.h + 2 * pad)); };
    const setC = (k2, x, y) => { const e = shape(k2); if (e) { e.setAttribute('cx', u(x)); e.setAttribute('cy', u(y)); } };
    const gap = W / 960 * 10;
    const rq = box(req), row = box($('.cbp-row.is-c3')), code = box($('.cbp-code[data-py="before"]')), hit = box($('.cbp-ln.is-hit'));
    const blk = [hit, ...Array.from(root.querySelectorAll('.cbp-ln.is-blk')).map(box)];
    const blkB = { x: hit.x, y: hit.y, w: hit.w, h: blk[blk.length - 1].y + blk[blk.length - 1].h - hit.y };
    const note = box($('.cbp-note'));
    const gw = parseFloat(getComputedStyle($('.cbp-ln.is-hit'), '::before').width) || 0;
    setR('req', rq); setR('req-c3', row, gap * 0.4); setR('c3-row', row, gap * 0.4);
    // Front planes (+110, +220): outlines are drawn where, at full spread, they land on the code and the note they name, so
    // they never cross the request pane. Parallel planes map onto each other as axis-aligned boxes under the projection.
    const onPlane = (b, z, pad) => {
      pad = pad || 0;
      const a = unproject(project({ x: b.x - pad, y: b.y - pad }, 0, PEAK, { x: 0, y: 0 }), z * k, PEAK);
      const c = unproject(project({ x: b.x + b.w + pad, y: b.y + b.h + pad }, 0, PEAK, { x: 0, y: 0 }), z * k, PEAK);
      return { x: a.x, y: a.y, w: c.x - a.x, h: c.y - a.y };
    };
    setR('gutter', onPlane({ x: code.x + 2, y: blkB.y, w: gw, h: blkB.h }, 110));   // the gutter beside the return block
    setR('hit', onPlane(hit, 110)); setR('blk', onPlane(blkB, 110, gap * 0.4)); setR('note', onPlane(note, 220, gap * 0.4));
    // dashed guides and request lines follow the measured boxes
    const lines = Array.from(req.querySelectorAll('.cbp-label, .cbp-title, .cbp-brief')).map(box);
    shape('req-lines').setAttribute('d', lines.map((b) => `M${u(b.x)} ${u(b.y + b.h / 2)}H${u(b.x + Math.min(b.w, rq.w * 0.7))}`).join(''));
    shape('c3-guide').setAttribute('d', `M0 ${u(row.y + row.h / 2)}H${u(row.x - gap)}`);
    const hg = onPlane({ x: hit.x + hit.w + gap, y: hit.y + hit.h / 2, w: 0, h: 0 }, 110), ng = onPlane({ x: note.x + note.w + gap, y: note.y + note.h / 2, w: 0, h: 0 }, 220);
    shape('hit-guide').setAttribute('d', `M${u(hg.x)} ${u(hg.y)}H960`);
    shape('note-guide').setAttribute('d', `M${u(ng.x)} ${u(ng.y)}H960`);
    // Each marker sits on its own plane where, at full depth, it lands on the real interface: just past the C3 row, the
    // empty right end of line 17 and the gap above the reviewer note. So the evidence path touches what it names.
    W = R.width; H = R.height; k = Math.min(1, W / 960);
    const T = [
      { x: row.x + row.w + gap, y: row.y + row.h / 2 },
      { x: hit.x + hit.w - 2 * gap, y: hit.y + hit.h / 2 },
      { x: note.x + note.w - 4 * gap, y: note.y - 0.6 * gap },
    ];
    const A = T.map((t, i) => unproject(project(t, 0, PEAK, { x: 0, y: 0 }), MARK[i].z * k, PEAK));
    // the band: the empty strip between the code panel and the reviewer note, on the flat interface (z = 0). A straight
    // line on that plane stays straight under the projection, so the trace can run along it without touching either.
    const band = (code.y + code.h + note.y) / 2;
    WAY = [{ x: code.x + gap, y: band }, { x: Math.min(T[1].x, T[2].x) - 6 * gap, y: band }];
    // blueprint dimension (owner 2026-12-26): a bracket beside the return block, on its plane where it lands at full spread
        const bk = onPlane({ x: code.x + code.w + gap * 0.9, y: blkB.y, w: 0, h: blkB.h }, 110);
    shape('dim-blk').setAttribute('d', `M${u(bk.x)} ${u(bk.y)}V${u(bk.y + bk.h)}M${u(bk.x - gap * 0.5)} ${u(bk.y)}H${u(bk.x + gap * 0.5)}M${u(bk.x - gap * 0.5)} ${u(bk.y + bk.h)}H${u(bk.x + gap * 0.5)}`);
    setC('c3-dot', A[0].x, A[0].y); setC('hit-dot', A[1].x, A[1].y); setC('note-dot', A[2].x, A[2].y);
    MARK.forEach((m, i) => { m.at = A[i]; m.el.style.left = (A[i].x / W * 100).toFixed(3) + '%'; m.el.style.top = (A[i].y / H * 100).toFixed(3) + '%'; });
    // screen-space overlay: CSS px, origin at its own top left
    const O = overlay.getBoundingClientRect(), Sb = stage.getBoundingClientRect();
    overlay.setAttribute('viewBox', `0 0 ${O.width.toFixed(2)} ${O.height.toFixed(2)}`);
    C = { x: Sb.left - O.left + Sb.width / 2, y: Sb.top - O.top + Sb.height / 2 };
    top = header ? header.offsetHeight : 0;
    trackH = track.offsetHeight; frameH = frame.offsetHeight;
    trackY = track.getBoundingClientRect().top + window.scrollY;   // document offset: per-frame progress reads only scrollY
  }

  function fits() {
    if (W / 960 < 0.82) return false;   // 13.5-unit code stays at 11px or more; never a shrunken desktop
    for (const el of [req, diff]) if (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1) return false;
    if (Array.from(root.querySelectorAll('.cbp-bar p')).some((p) => p.scrollWidth > p.clientWidth + 1)) return false;
    const fr = frame.getBoundingClientRect(), st = stage.getBoundingClientRect(), hd = head.getBoundingClientRect();
    const capH = Math.max(...caps.map((c) => c.offsetHeight));
    if (hd.height + st.height + capH + 56 > fr.height) return false;
    return frameH <= window.innerHeight - top + 2 && captions.scrollWidth <= captions.clientWidth + 2;
  }

  /* ── Projection: the same chain the browser applies to a plane (perspective · tilt · translateZ) ── */
  let tiltStr = '';
  const tiltOf = (t) => `rotateX(${(-5 * t).toFixed(3)}deg) rotateY(${(-29 * t).toFixed(3)}deg) scale(${(1 - (1 - .88) * t).toFixed(4)})`;
  const PEAK = tiltOf(1);
  function project(pt, z, tilt, origin) {
    const o = origin || C;
    const m = new DOMMatrix(`${tilt || tiltStr} translateZ(${z}px)`);
    const r = m.transformPoint(new DOMPoint(pt.x - W / 2, pt.y - H / 2, 0, 1));
    const f = D / (D - r.z);
    return { x: o.x + r.x * f, y: o.y + r.y * f };
  }
  // the plane point (stage px) that projects to screen offset s (relative to the stage centre) on the plane at depth z
  function unproject(s, z, tilt) {
    const m = new DOMMatrix(`${tilt} translateZ(${z}px)`);
    const a1 = D * m.m11 + s.x * m.m13, b1 = D * m.m21 + s.x * m.m23, c1 = s.x * D - s.x * m.m43 - D * m.m41;
    const a2 = D * m.m12 + s.y * m.m13, b2 = D * m.m22 + s.y * m.m23, c2 = s.y * D - s.y * m.m43 - D * m.m42;
    const det = a1 * b2 - a2 * b1;
    return { x: (c1 * b2 - c2 * b1) / det + W / 2, y: (a1 * c2 - a2 * c1) / det + H / 2 };
  }

  /* ── Paint one frame from p ── */
  function paint(p) {
    P = p;
    const tilt = S(.15, .3) * (1 - S(.85, 1));
    const spread = S(.3, .5) * (1 - S(.85, 1));
    const dim = S(.7, .75) * (1 - S(.85, .9));
    tiltStr = tiltOf(tilt);   // rotateX(-5deg) rotateY(-29deg) scale(.88) at the peak
    stack.style.transform = tiltStr;
    planes.forEach((pl) => {
      pl.el.style.transform = `translateZ(${(pl.z * k * spread).toFixed(2)}px)`;
      if (!pl.deco) return;
      const back = pl.z <= -220 ? 1 - 0.65 * dim : 1;
      pl.el.style.opacity = (spread * back).toFixed(3);
    });
    root.style.setProperty('--cbp-diff', (0.35 + 0.65 * S(.15, .3)).toFixed(3));
    root.style.setProperty('--cbp-note', (0.3 + 0.7 * S(.6, .7)).toFixed(3));
    ui.classList.toggle('is-noted', p >= .7);
    // the evidence path: C3 → line 17 → reviewer note, drawn by S(.5, .7), retracted as the planes collapse
    const drawn = S(.5, .7) * (1 - S(.85, .95));
    last = MARK.map((m) => project(m.at, m.z * k * spread));
    // C3 → up into the band under the code → along it → up to line 17 → down to the note's top edge
    const [a, b, c] = last, [w1, w2] = WAY.map((w) => project(w, 0)), f = (v) => v.toFixed(1);
    trace.setAttribute('d', `M${f(a.x)} ${f(a.y)}C${f(a.x + (w1.x - a.x) * 0.5)} ${f(a.y)} ${f(w1.x - (w1.x - a.x) * 0.5)} ${f(w1.y)} ${f(w1.x)} ${f(w1.y)}L${f(w2.x)} ${f(w2.y)}C${f(w2.x + (b.x - w2.x) * 0.6)} ${f(w2.y)} ${f(b.x)} ${f(w2.y + (b.y - w2.y) * 0.5)} ${f(b.x)} ${f(b.y)}C${f(b.x)} ${f(b.y + (c.y - b.y) * 0.6)} ${f(c.x + (b.x - c.x) * 0.35)} ${f(c.y)} ${f(c.x)} ${f(c.y)}`);
    trace.style.strokeDashoffset = (1 - drawn).toFixed(4);
    trace.style.opacity = drawn > 0.001 ? '1' : '0';
    const shown = [drawn > 0.001, drawn > 0.55, drawn > 0.985];
    ends.forEach((e, i) => { e.setAttribute('cx', last[i].x.toFixed(1)); e.setAttribute('cy', last[i].y.toFixed(1)); e.style.opacity = shown[i] ? '1' : '0'; });
    // callouts beside the markers they name: under C3 and above line 17's marker; shown with the planes
    const at = [[a.x - 4, a.y + 22, 'end'], [b.x + 12, b.y - 12, 'end']];
    tags.forEach((t, n) => { t.setAttribute('x', f(at[n][0])); t.setAttribute('y', f(at[n][1])); t.setAttribute('text-anchor', at[n][2]); t.style.opacity = (spread * 0.9).toFixed(3); });
    const i = p < .15 ? 0 : p < .3 ? 1 : p < .5 ? 2 : p < .7 ? 3 : p < .85 ? 4 : 5;
    caps.forEach((cap, n) => cap.classList.toggle('is-on', n === i));
  }

  /* ── Scroll: passive, one frame per dirty burst, nothing while off screen ── */
  // no layout read per frame: the track's document offset and size are measured in layout()
  // scrollY is read in the scroll event (layout is clean there) and reused by the frame, so a frame never forces layout
  let sy = window.scrollY;
  const progress = () => clamp((top - (trackY - sy)) / Math.max(1, trackH - frameH));
  const live = () => { sy = window.scrollY; return progress(); };   // outside a frame: layout, restore, the test API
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
    ui.classList.remove('is-noted');
    root.style.removeProperty('--cbp-top'); root.style.removeProperty('--cbp-diff'); root.style.removeProperty('--cbp-note');
    stack.style.transform = '';
    planes.forEach((p) => { p.el.style.transform = ''; p.el.style.opacity = ''; });
    caps.forEach((c, n) => c.classList.toggle('is-on', n === 0));
  }
  function decide() {
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    const allowed = wide.matches && tall.matches && !motionQ.matches && !html.classList.contains('qb-motion-off');
    mode = 'flow';
    if (allowed) {
      // keep the 500svh track while measuring again, so the page never shortens under the reader
      root.style.setProperty('--cbp-top', (header ? header.offsetHeight : 0) + 'px');
      root.classList.add('is-3d');
      ui.classList.remove('is-noted');
      layout();
      if (fits()) mode = '3d'; else clear();
    } else clear();
    attach(mode === '3d');
    if (mode === '3d') { restore(); paint(live()); }
  }

  /* ── Reload / Back halfway through: the browser restores the scroll offset before the 500svh track exists, so the
     story would land on another frame. The progress is remembered when the page is hidden and, on a reload or history
     visit, the same progress is put back once the final layout is known (until load has settled). ── */
  const KEY = 'qb-cadence-story';
  const nav = (performance.getEntriesByType && performance.getEntriesByType('navigation')[0]) || {};
  let pending = null, settled = false;
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) || 'null');
    if (saved && saved.path === location.pathname && (nav.type === 'reload' || nav.type === 'back_forward')) pending = saved.p;
  } catch (e) { pending = null; }
  function restore() {
    if (pending == null || mode !== '3d') return;
    const y = Math.round(trackY - top + pending * Math.max(1, trackH - frameH));
    if (Math.abs(live() - pending) > 0.005) {
      const se = document.scrollingElement || html, sb = html.style.scrollBehavior;
      html.style.scrollBehavior = 'auto'; se.scrollTop = y; html.style.scrollBehavior = sb;
    }
    if (settled) pending = null;
  }
  function remember() {
    try {
      const p = mode === '3d' ? live() : 0;
      if (p > 0.001 && p < 0.999) sessionStorage.setItem(KEY, JSON.stringify({ path: location.pathname, p: +p.toFixed(4) }));
      else sessionStorage.removeItem(KEY);
    } catch (e) { /* storage unavailable: the browser's own restoration stands */ }
  }
  window.addEventListener('pagehide', remember);
  window.addEventListener('load', () => { requestAnimationFrame(() => requestAnimationFrame(() => { settled = true; restore(); pending = null; })); });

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
  // content above the story can change height after load (images, fonts): measure again
  if ('ResizeObserver' in window) new ResizeObserver(redo).observe(document.body);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(redo);
  decide();

  window.qbCadenceStory = {
    mode: () => mode,
    progress: () => (mode === '3d' ? live() : 1),
    paint, layout, decide,
    endpoints: () => last.map((e) => ({ x: e.x, y: e.y })),
    markers: () => MARK.map((m) => m.el),
  };
})();
