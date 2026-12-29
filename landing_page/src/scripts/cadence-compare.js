/* KAN-164 section 2: the two-view comparison toggle (homepage only). Without JavaScript both views show, stacked or
   side by side. Here the toggle appears and, below 960px, one view shows at a time (default "With Quarterback"); both
   views share one grid cell, so the height never jumps. At 960px and up both stay visible side by side (CSS).
   KAN-164 11488 (phones, under 768px): the comparison and the CLI detail collapse behind "Show …" buttons
   (aria-expanded, native buttons). Their labels and the CLI scope sentence stay visible. A direct link into either
   (#compare, #cmp-qb, #cmp-agent, #cli-body) opens it. Tablet and desktop: always expanded, buttons hidden. Without
   JavaScript nothing collapses. */
(function () {
  'use strict';
  const mq = (q, d) => (window.matchMedia ? window.matchMedia(q) : { matches: d });
  const root = document.querySelector('[data-cpl-compare]');
  if (root) {
    const bar = root.querySelector('[data-cpl-toggle]');
    const btns = Array.from(root.querySelectorAll('[data-cpl-show]'));
    const views = Array.from(root.querySelectorAll('[data-cpl-view]'));
    const wide = mq('(min-width: 960px)', true);
    const show = (which) => {
      btns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.cplShow === which)));
      views.forEach((v) => { const on = v.dataset.cplView === which; v.classList.toggle('is-shown', on); sync(v, on); });
    };
    // hidden views stay out of the accessibility tree and tab order only while one view shows at a time
    const sync = (v, on) => { if (wide.matches || on) v.removeAttribute('aria-hidden'); else v.setAttribute('aria-hidden', 'true'); };
    const mode = () => { views.forEach((v) => sync(v, v.classList.contains('is-shown'))); };
    bar.hidden = false;
    root.classList.add('is-toggled');
    btns.forEach((b) => b.addEventListener('click', () => show(b.dataset.cplShow)));
    if (wide.addEventListener) wide.addEventListener('change', mode); else if (wide.addListener) wide.addListener(mode);
    show('qb');
  }

  // ── phones: expandable comparison and CLI detail ──
  const phone = mq('(max-width: 767px)', false);
  const mores = Array.from(document.querySelectorAll('.cpl [data-cpl-more]'));
  const bodies = (b) => b.getAttribute('aria-controls').split(/\s+/).map((id) => document.getElementById(id)).filter(Boolean);
  const set = (b, open) => {
    b.setAttribute('aria-expanded', String(open));
    bodies(b).forEach((el) => { el.hidden = !open; });
  };
  const owns = (b, el) => bodies(b).some((x) => x.contains(el)) || b.closest('.cpl-compare, .cpl-cli').contains(el);
  const target = () => { const id = decodeURIComponent(location.hash.slice(1)); return id ? document.getElementById(id) : null; };
  const apply = () => {
    const t = target();
    mores.forEach((b) => {
      b.hidden = !phone.matches;
      set(b, !phone.matches || !!(t && owns(b, t)));
    });
  };
  mores.forEach((b) => b.addEventListener('click', () => set(b, b.getAttribute('aria-expanded') !== 'true')));
  window.addEventListener('hashchange', () => { const t = target(); if (t) mores.forEach((b) => { if (owns(b, t)) set(b, true); }); });
  if (phone.addEventListener) phone.addEventListener('change', apply); else if (phone.addListener) phone.addListener(apply);
  apply();
})();
