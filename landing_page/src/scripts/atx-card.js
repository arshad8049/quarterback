/* KAN-162 (owner 2026-12-27: Option A + a subtle hover reveal). The atx/founders card under the hero link is shown by CSS
   alone (hover with a fine pointer, keyboard focus-visible) and is in the page without this script. This script only makes
   it dismissible (WCAG 1.4.13): Escape hides the card while the pointer or focus stays where it is; it shows again after
   the pointer leaves the link and card, or focus leaves the link. It never moves focus and makes no requests. */
(function () {
  'use strict';
  const wrap = document.querySelector('.qbh-atx-wrap');
  const link = wrap && wrap.querySelector('.qbh-atx');
  if (!wrap || !link) return;
  const reset = () => wrap.classList.remove('is-dismissed');
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || wrap.classList.contains('is-dismissed')) return;
    if (document.activeElement === link || wrap.matches(':hover')) wrap.classList.add('is-dismissed');
  });
  wrap.addEventListener('mouseleave', reset);
  link.addEventListener('blur', reset);
})();
