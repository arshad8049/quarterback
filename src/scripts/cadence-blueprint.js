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
  const req = $('.cbp-req'), diff = $('.cbp-diff'), captions = $('.cbp-captions');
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
  let W = 960, H = 500, k = 1, C = { x: 0, y: 0 }, top = 0, trackH = 1, frameH = 0, last = [];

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
    setR('gutter', { x: code.x + 2, y: code.y + 4, w: gw, h: code.h - 8 });
    setR('hit', hit); setR('blk', blkB, gap * 0.4); setR('note', note, gap * 0.4);
    // dashed guides and request lines follow the measured boxes
    const lines = Array.from(req.querySelectorAll('.cbp-label, .cbp-title, .cbp-brief')).map(box);
    shape('req-lines').setAttribute('d', lines.map((b) => `M${u(b.x)} ${u(b.y + b.h / 2)}H${u(b.x + Math.min(b.w, rq.w * 0.7))}`).join(''));
    shape('c3-guide').setAttribute('d', `M0 ${u(row.y + row.h / 2)}H${u(row.x - gap)}`);
    shape('hit-guide').setAttribute('d', `M${u(hit.x + hit.w + gap)} ${u(hit.y + hit.h / 2)}H960`);
    shape('note-guide').setAttribute('d', `M${u(note.x + note.w + gap)} ${u(note.y + note.h / 2)}H960`);
    // anchors: past the C3 row, in the gutter left of line 17, beside the reviewer note
    const A = [
      { x: row.x + row.w + gap, y: row.y + row.h / 2 },
      { x: code.x - gap, y: hit.y + hit.h / 2 },
      { x: note.x - gap, y: note.y + Math.min(note.h / 2, 22 * W / 960) },
    ];
    setC('c3-dot', A[0].x, A[0].y); setC('hit-dot', A[1].x, A[1].y); setC('note-dot', A[2].x, A[2].y);
    MARK.forEach((m, i) => { m.at = A[i]; m.el.style.left = (A[i].x / W * 100).toFixed(3) + '%'; m.el.style.top = (A[i].y / H * 100).toFixed(3) + '%'; });
    // screen-space overlay: CSS px, origin at its own top left
    const O = overlay.getBoundingClientRect(), Sb = stage.getBoundingClientRect();
    overlay.setAttribute('viewBox', `0 0 ${O.width.toFixed(2)} ${O.height.toFixed(2)}`);
    C = { x: Sb.left - O.left + Sb.width / 2, y: Sb.top - O.top + Sb.height / 2 };
    top = header ? header.offsetHeight : 0;
    trackH = track.offsetHeight; frameH = frame.offsetHeight;
  }

  function fits() {
    if (W / 960 < 0.82) return false;   // 12.5-unit code stays at 10px or more; never a shrunken desktop
    for (const el of [req, diff]) if (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1) return false;
    if (Array.from(root.querySelectorAll('.cbp-bar p')).some((p) => p.scrollWidth > p.clientWidth + 1)) return false;
    const fr = frame.getBoundingClientRect(), st = stage.getBoundingClientRect();
    const capH = Math.max(...caps.map((c) => c.offsetHeight));
    if (st.height + capH + 48 > fr.height) return false;
    return frameH <= window.innerHeight - top + 2 && captions.scrollWidth <= captions.clientWidth + 2;
  }

  /* ── Projection: the same chain the browser applies to a plane ── */
  let tiltStr = '';
  function project(pt, z) {
    const m = new DOMMatrix(`${tiltStr} translateZ(${z}px)`);
    const r = m.transformPoint(new DOMPoint(pt.x - W / 2, pt.y - H / 2, 0, 1));
    const f = D / (D - r.z);
    return { x: C.x + r.x * f, y: C.y + r.y * f };
  }

  /* ── Paint one frame from p ── */
  function paint(p) {
    P = p;
    const tilt = S(.15, .3) * (1 - S(.85, 1));
    const spread = S(.3, .5) * (1 - S(.85, 1));
    const dim = S(.7, .75) * (1 - S(.85, .9));
    tiltStr = `rotateX(${(-5 * tilt).toFixed(3)}deg) rotateY(${(-29 * tilt).toFixed(3)}deg) scale(${(1 - (1 - .88) * tilt).toFixed(4)})`;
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
    const [a, b, c] = last, dx = Math.max(40, Math.abs(b.x - a.x) * 0.5);
    trace.setAttribute('d', `M${a.x.toFixed(1)} ${a.y.toFixed(1)}C${(a.x + dx).toFixed(1)} ${a.y.toFixed(1)} ${(b.x - dx).toFixed(1)} ${b.y.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}C${(b.x - 36).toFixed(1)} ${(b.y + (c.y - b.y) * 0.4).toFixed(1)} ${(c.x - 36).toFixed(1)} ${(c.y - (c.y - b.y) * 0.3).toFixed(1)} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`);
    trace.style.strokeDashoffset = (1 - drawn).toFixed(4);
    trace.style.opacity = drawn > 0.001 ? '1' : '0';
    const shown = [drawn > 0.001, drawn > 0.55, drawn > 0.985];
    ends.forEach((e, i) => { e.setAttribute('cx', last[i].x.toFixed(1)); e.setAttribute('cy', last[i].y.toFixed(1)); e.style.opacity = shown[i] ? '1' : '0'; });
    const i = p < .15 ? 0 : p < .3 ? 1 : p < .5 ? 2 : p < .7 ? 3 : p < .85 ? 4 : 5;
    caps.forEach((cap, n) => cap.classList.toggle('is-on', n === i));
  }

  /* ── Scroll: passive, one frame per dirty burst, nothing while off screen ── */
  const progress = () => clamp((top - track.getBoundingClientRect().top) / Math.max(1, trackH - frameH));
  const frameNow = () => { raf = 0; if (mode === '3d') paint(progress()); };
  const onScroll = () => { if (mode === '3d' && near && !raf) raf = requestAnimationFrame(frameNow); };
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
    clear(); mode = 'flow';
    const allowed = wide.matches && tall.matches && !motionQ.matches && !html.classList.contains('qb-motion-off');
    if (allowed) {
      root.style.setProperty('--cbp-top', (header ? header.offsetHeight : 0) + 'px');
      root.classList.add('is-3d');
      layout();
      if (fits()) mode = '3d'; else clear();
    }
    attach(mode === '3d');
    if (mode === '3d') paint(progress());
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
  document.addEventListener('visibilitychange', () => { if (!document.hidden) onScroll(); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(redo);
  decide();

  window.qbCadenceStory = {
    mode: () => mode,
    progress: () => (mode === '3d' ? progress() : 1),
    paint, layout, decide,
    endpoints: () => last.map((e) => ({ x: e.x, y: e.y })),
    markers: () => MARK.map((m) => m.el),
  };
})();
