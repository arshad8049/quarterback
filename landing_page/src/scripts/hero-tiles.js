/* Owner 2026-12-26: the Cadence card tiles revolve slowly around the hero coil, so the eye moves across the hero and back to
   the copy on the left. Seven decorative tiles (aria-hidden, no pointer input) on a flattened ring around the coil: a tile in
   the front half passes over the coil (z-index 4), one in the back half passes behind it (2) and dims. Tiles stay upright so
   they read. One requestAnimationFrame loop, only while the hero is on screen, the tab is visible and the layout is wide
   (900px and up); under reduced motion or qb-motion-off the ring is drawn once and holds still. Without this script the
   tiles stay hidden (CSS). Independent of interactions.js (the coil itself). */
(function () {
  'use strict';
  const hero = document.querySelector('[data-qbh-hero]');
  const box = hero && hero.querySelector('.qbh-coil-hints');
  const coil = hero && hero.querySelector('canvas.qbh-coil');   // by class: interactions.js owns the coil's data hook
  if (!box || !coil || !window.matchMedia) return;
  const tiles = Array.from(box.querySelectorAll('.qbh-hint-tile'));
  const html = document.documentElement;
  const motionQ = window.matchMedia('(prefers-reduced-motion: reduce)');
  const wide = window.matchMedia('(min-width: 900px)');
  const PERIOD = 36000;        // one revolution, ms: calm, not a spinner
  const MAX_OPACITY = 0.82;    // front of the ring
  const MIN_OPACITY = 0.22;    // back of the ring
  const SIZE = 40;
  let cx = 0, cy = 0, rx = 0, ry = 0, raf = 0, onScreen = true, t0 = 0;
  const still = () => motionQ.matches || html.classList.contains('qb-motion-off');

  function measure() {
    const h = hero.getBoundingClientRect(), c = coil.getBoundingClientRect();
    cx = c.left - h.left + c.width / 2;
    cy = c.top - h.top + c.height * 0.52;
    // the ring stays inside the hero and clear of the copy column on narrower desktops
    const copy = hero.querySelector('.qbh-hero-copy').getBoundingClientRect();
    rx = Math.max(c.width * 0.55, Math.min(c.width * 0.72, h.width - cx - SIZE, cx - (copy.right - h.left) - SIZE));
    ry = c.height * 0.14;
  }
  function place(t) {
    const n = tiles.length;
    for (let i = 0; i < n; i++) {
      const a = (t / PERIOD) * Math.PI * 2 + (i * Math.PI * 2) / n;
      const d = (Math.sin(a) + 1) / 2;   // 0 = back of the ring, 1 = front
      const x = cx + rx * Math.cos(a) - SIZE / 2, y = cy + ry * Math.sin(a) - SIZE / 2;
      const el = tiles[i];
      el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) scale(${(0.7 + 0.36 * d).toFixed(3)}) rotate(${(Math.cos(a) * 5).toFixed(1)}deg)`;
      el.style.opacity = (MIN_OPACITY + (MAX_OPACITY - MIN_OPACITY) * d).toFixed(3);
      el.style.zIndex = d > 0.5 ? '4' : '2';
    }
  }
  const loop = (t) => { raf = 0; if (!t0) t0 = t; place(t - t0); if (running()) raf = requestAnimationFrame(loop); };
  const running = () => onScreen && !document.hidden && wide.matches && !still();
  function start() {
    box.classList.toggle('is-on', wide.matches);
    if (!wide.matches) { if (raf) cancelAnimationFrame(raf); raf = 0; return; }
    measure();
    if (running()) { if (!raf) raf = requestAnimationFrame(loop); }
    else { if (raf) cancelAnimationFrame(raf); raf = 0; place(PERIOD * 0.08); }
  }
  let rs = 0;
  window.addEventListener('resize', () => { clearTimeout(rs); rs = setTimeout(start, 120); }, { passive: true });
  document.addEventListener('visibilitychange', start);
  [motionQ, wide].forEach((m) => (m.addEventListener ? m.addEventListener('change', start) : m.addListener(start)));
  if ('MutationObserver' in window) new MutationObserver(start).observe(html, { attributes: true, attributeFilter: ['class'] });
  if ('IntersectionObserver' in window) new IntersectionObserver((es) => { onScreen = es[es.length - 1].isIntersecting; start(); }).observe(hero);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(start);
  window.addEventListener('load', start);
  start();
})();
