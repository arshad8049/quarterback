/* KAN-120 (ruling 10989): long supporting evidence collapses on phones only.
   Each block is a native <details data-qb-collapse open>: desktop and no-JavaScript visitors get it expanded, and
   CSS hides its <summary> from 768px up so desktop looks unchanged. Below 768px this script closes the blocks; crossing
   to desktop reopens them. A fragment or in-page link that points inside a closed block opens it first. No scroll
   locking, no animation. Exported for test/unit/site-mobile-collapse.test.js. */
(function (factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else if (typeof window !== 'undefined' && typeof document !== 'undefined') api.init(window, document);
})(function () {
  'use strict';
  const QUERY = '(max-width: 767px)';

  // Open every collapsible block that contains el (the target of a link or the URL fragment)
  function reveal(el) {
    for (let n = el; n; n = n.parentElement) if (n.tagName === 'DETAILS' && !n.open) n.open = true;
  }
  function revealId(doc, id) {
    const el = id && doc.getElementById(id);
    if (el) reveal(el);
  }

  function init(win, doc) {
    const list = Array.from(doc.querySelectorAll('details[data-qb-collapse]'));
    if (!list.length || !win.matchMedia) return null;
    const mq = win.matchMedia(QUERY);
    let small = mq.matches;
    const apply = (e) => {
      small = e && typeof e.matches === 'boolean' ? e.matches : mq.matches;
      list.forEach((d) => {
        d.open = !small;
        // A summary that stays visible on desktop (a heading used as the summary) is not a control there
        const s = d.querySelector && d.querySelector(':scope > summary');
        if (s && d.classList && d.classList.contains('qb-collapse-head')) { if (small) s.removeAttribute('tabindex'); else s.setAttribute('tabindex', '-1'); }
      });
    };
    apply();
    if (mq.addEventListener) mq.addEventListener('change', apply);
    else if (mq.addListener) mq.addListener(apply);
    const fromHash = () => { const h = (win.location && win.location.hash) || ''; if (h.length > 1) revealId(doc, decodeURIComponent(h.slice(1))); };
    fromHash();
    win.addEventListener('hashchange', fromHash);
    // Capture phase: runs before interactions.js scrolls to and focuses the target
    doc.addEventListener('click', (e) => {
      const t = e.target && e.target.closest ? e.target : null;
      if (!t) return;
      const a = t.closest('a[href^="#"]');
      if (a) revealId(doc, a.getAttribute('href').slice(1));
      // Desktop keeps every block expanded: its summary does not toggle there
      const s = !small && t.closest('summary');
      if (s && list.indexOf(s.parentElement) !== -1) e.preventDefault();
    }, true);
    return { mq, list, apply };
  }

  return { QUERY, init, reveal };
});
