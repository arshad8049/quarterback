/* KAN-67 slice 1 (senior brief 10995; motion values from the measured reference spec): the homepage hero workflow
   illustration and the real-run story. Exported for test/unit/kan67-slice1.test.js (modeFor, nextIndex).

   Workflow illustration ([data-wf]): the markup's final state is the default, so it reads without JavaScript. When
   motion is allowed, .wf-pre is added just before the figure enters the viewport (its top at ~88%), then .wf-in plays
   the reveal once: opacity 0 -> 1 and a 16px rise over 520ms, 75ms apart, the patch and evidence cards separating
   last. It never runs offscreen (IntersectionObserver) and is shown at once under reduced motion.

   Real-run story ([data-rs]): three modes, chosen by modeFor():
     static  no JavaScript, or reduced motion: the five stages are a plain stacked list; no pin, no smooth scroll.
     tabs    a wide fine pointer: tabs (aria-selected, roving tabindex, arrow keys, Home/End) beside one panel that
             crossfades. When the stage fits the viewport it is a CSS position:sticky stage in a bounded track
             (adds 1.2 viewports of scroll at most); scrolling or a tab moves between steps. No scroll locking.
     swipe   touch at ANY width ((hover: none), (pointer: coarse), so a >=768px landscape phone or tablet too) and
             narrow windows: normal document flow, a native scroll-snap row plus the numbered step buttons. */
(function (factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else if (typeof window !== 'undefined' && typeof document !== 'undefined') api.init(window, document);
})(function () {
  'use strict';

  const TOUCH = '(hover: none), (pointer: coarse)';
  const WIDE = '(min-width: 1024px)';
  const REDUCED = '(prefers-reduced-motion: reduce)';
  const EXTRA_SCROLL = 1.2; // viewports of scroll added by the sticky stage (spec: at most 1.5)

  function modeFor({ reduced, touch, wide }) {
    if (reduced) return 'static';
    if (touch || !wide) return 'swipe';
    return 'tabs';
  }

  function nextIndex(key, i, n) {
    switch (key) {
      case 'ArrowRight': case 'ArrowDown': return (i + 1) % n;
      case 'ArrowLeft': case 'ArrowUp': return (i - 1 + n) % n;
      case 'Home': return 0;
      case 'End': return n - 1;
      default: return null;
    }
  }

  const onChange = (q, f) => (q.addEventListener ? q.addEventListener('change', f) : q.addListener && q.addListener(f));

  function initWorkflow(win, doc, motion) {
    const fig = doc.querySelector('[data-wf]');
    if (!fig || !('IntersectionObserver' in win)) return;
    const show = () => { fig.classList.remove('wf-pre'); fig.classList.add('wf-in'); };
    if (motion.matches) return; // reduced motion: the final state, as shipped
    fig.classList.add('wf-pre');
    const io = new win.IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      // one frame so the hidden starting state is painted before the transition starts
      win.requestAnimationFrame(() => fig.classList.add('wf-in'));
    }, { rootMargin: '0px 0px -12% 0px', threshold: 0 });
    io.observe(fig);
    onChange(motion, (e) => { if (e.matches) { io.disconnect(); show(); } });
  }

  function initStory(win, doc, motion) {
    const root = doc.querySelector('[data-rs]');
    if (!root) return;
    const tablist = root.querySelector('[data-rs-tabs]');
    const list = root.querySelector('[data-rs-stages]');
    const track = root.querySelector('[data-rs-track]');
    const pin = root.querySelector('[data-rs-pin]');
    const tabs = Array.from(tablist.querySelectorAll('[role="tab"]'));
    const panels = Array.from(list.querySelectorAll('[data-rs-stage]'));
    const n = panels.length;
    const touch = win.matchMedia(TOUCH);
    const wide = win.matchMedia(WIDE);
    const header = doc.querySelector('.qbh-header');
    let mode = 'static', active = 0, pinned = false, ticking = false, io = null;

    const stickyTop = () => (header ? header.offsetHeight : 0) + 24;
    const travel = () => Math.max(1, track.offsetHeight - pin.offsetHeight);

    function select(i, { focus = false, scroll = false } = {}) {
      active = i;
      tabs.forEach((t, k) => {
        const on = k === i;
        t.setAttribute('aria-selected', String(on));
        t.tabIndex = on ? 0 : -1;
      });
      panels.forEach((p, k) => p.classList.toggle('is-active', k === i));
      if (focus) tabs[i].focus();
      if (!scroll) return;
      const behavior = motion.matches ? 'auto' : 'smooth';
      if (mode === 'swipe') {
        list.scrollTo({ left: panels[i].offsetLeft - list.offsetLeft - parseFloat(win.getComputedStyle(list).paddingLeft || 0), behavior });
      } else if (pinned) {
        const y = win.scrollY + track.getBoundingClientRect().top - stickyTop() + travel() * (i + 0.5) / n;
        win.scrollTo({ top: Math.max(0, y), behavior });
      }
    }

    // Pinned stage: the step follows the scroll position inside the bounded track (one frame per scroll burst).
    function compute() {
      ticking = false;
      if (!pinned) return;
      const t = Math.min(0.9999, Math.max(0, (stickyTop() - track.getBoundingClientRect().top) / travel()));
      const i = Math.floor(t * n);
      if (i !== active) select(i);
    }
    const onScroll = () => { if (!ticking) { ticking = true; win.requestAnimationFrame(compute); } };

    function setPinned(on) {
      if (on === pinned) return;
      pinned = on;
      root.classList.toggle('rs--pinned', on);
      if (on) {
        track.style.height = '';
        track.style.height = Math.round(pin.offsetHeight + win.innerHeight * EXTRA_SCROLL) + 'px';
        win.addEventListener('scroll', onScroll, { passive: true });
        compute();
      } else {
        track.style.height = '';
        win.removeEventListener('scroll', onScroll);
      }
    }
    const fits = () => pin.offsetHeight <= win.innerHeight - stickyTop() - 16;

    function apply() {
      const next = modeFor({ reduced: motion.matches, touch: touch.matches, wide: wide.matches });
      setPinned(false);
      if (io) { io.disconnect(); io = null; }
      mode = next;
      root.classList.toggle('rs--tabs', mode === 'tabs');
      root.classList.toggle('rs--swipe', mode === 'swipe');
      if (mode === 'static') {
        tablist.hidden = true;
        list.removeAttribute('role');
        panels.forEach((p) => { p.removeAttribute('role'); p.removeAttribute('aria-labelledby'); p.classList.remove('is-active'); });
        return;
      }
      tablist.hidden = false;
      list.setAttribute('role', 'presentation');
      panels.forEach((p, k) => { p.setAttribute('role', 'tabpanel'); p.setAttribute('aria-labelledby', tabs[k].id); });
      select(active);
      if (mode === 'tabs') {
        if (fits()) setPinned(true);
      } else if ('IntersectionObserver' in win) {
        // swipe: the card that is mostly in view is the selected step
        io = new win.IntersectionObserver((entries) => {
          entries.forEach((e) => { if (e.isIntersecting && e.intersectionRatio >= 0.6) { const i = panels.indexOf(e.target); if (i !== active) select(i); } });
        }, { root: list, threshold: [0.6] });
        panels.forEach((p) => io.observe(p));
      }
    }

    tabs.forEach((t, i) => {
      t.addEventListener('click', () => select(i, { scroll: true }));
      t.addEventListener('keydown', (e) => {
        const j = nextIndex(e.key, i, n);
        if (j === null) return;
        e.preventDefault();
        select(j, { focus: true, scroll: true });
      });
    });
    [motion, touch, wide].forEach((q) => onChange(q, apply));
    let rs = 0;
    win.addEventListener('resize', () => { clearTimeout(rs); rs = setTimeout(() => { if (mode === 'tabs') apply(); }, 150); }, { passive: true });
    apply();
    // Fonts change panel heights: re-check whether the sticky stage fits once they have loaded
    if (doc.fonts && doc.fonts.ready) doc.fonts.ready.then(() => { if (mode === 'tabs') apply(); });
  }

  function init(win, doc) {
    if (!win.matchMedia) return;
    const motion = win.matchMedia(REDUCED);
    initWorkflow(win, doc, motion);
    initStory(win, doc, motion);
  }

  return { init, modeFor, nextIndex };
});
