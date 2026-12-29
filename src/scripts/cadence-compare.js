/* KAN-164 section 2: the two-view comparison toggle (homepage only). Without JavaScript both views show, stacked or
   side by side. Here the toggle appears and, below 960px, one view shows at a time (default "With Quarterback"); both
   views share one grid cell, so the height never jumps. At 960px and up both stay visible side by side (CSS). */
(function () {
  'use strict';
  const root = document.querySelector('[data-cpl-compare]');
  if (!root) return;
  const bar = root.querySelector('[data-cpl-toggle]');
  const btns = Array.from(root.querySelectorAll('[data-cpl-show]'));
  const views = Array.from(root.querySelectorAll('[data-cpl-view]'));
  const wide = window.matchMedia ? window.matchMedia('(min-width: 960px)') : { matches: true };
  function show(which) {
    btns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.cplShow === which)));
    views.forEach((v) => { const on = v.dataset.cplView === which; v.classList.toggle('is-shown', on); sync(v, on); });
  }
  // hidden views stay out of the accessibility tree and tab order only while one view shows at a time
  function sync(v, on) { if (wide.matches || on) v.removeAttribute('aria-hidden'); else v.setAttribute('aria-hidden', 'true'); }
  function mode() { views.forEach((v) => sync(v, v.classList.contains('is-shown'))); }
  bar.hidden = false;
  root.classList.add('is-toggled');
  btns.forEach((b) => b.addEventListener('click', () => show(b.dataset.cplShow)));
  if (wide.addEventListener) wide.addEventListener('change', mode); else if (wide.addListener) wide.addListener(mode);
  show('qb');
})();
