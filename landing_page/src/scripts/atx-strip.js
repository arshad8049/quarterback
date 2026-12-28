/* KAN-162 Option B (preview): slide the atx/founders strip's rule and source line into place once, the first time the row
   scrolls into view. The row is complete and static without this script. Nothing happens under reduced motion or
   qb-motion-off, or when the row is already on screen at load (so nothing moves at first paint and there is no layout
   shift: transform only). One IntersectionObserver, disconnected after the first entry; no scroll or wheel listeners. */
(function () {
  'use strict';
  const strip = document.querySelector('[data-qbh-atx-strip]');
  if (!strip || !('IntersectionObserver' in window)) return;
  const html = document.documentElement;
  const motionQ = window.matchMedia('(prefers-reduced-motion: reduce)');
  const still = () => motionQ.matches || html.classList.contains('qb-motion-off');
  if (still()) return;
  const r = strip.getBoundingClientRect();
  if (r.top < window.innerHeight && r.bottom > 0) return;
  strip.classList.add('is-armed');
  const io = new IntersectionObserver((entries) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    io.disconnect();
    if (still()) { strip.classList.remove('is-armed'); return; }
    strip.classList.add('is-in');
  }, { threshold: 0.6 });
  io.observe(strip);
})();
