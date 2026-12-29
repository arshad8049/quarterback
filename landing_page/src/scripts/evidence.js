/* KAN-67 visual experiment (preview only): "Open the run" and "Inspect the evidence". No dependencies.
   One requestAnimationFrame loop for "Open the run"; it stops when it needs no frame, off screen and on hidden tabs.
   KAN-164 11494: "Inspect the evidence" is a still two-path diagram (no orbit, no frame loop).
   Without this file both sections are complete, static and readable. */
(function () {
  'use strict';
  const run = document.querySelector('.qbo');
  const insp = document.querySelector('[data-qbi]');
  if (!run && !insp) return;

  const motionQ = window.matchMedia('(prefers-reduced-motion: reduce)');
  // As in interactions.js: read .matches at load and in the change event only, never from a loop
  let reduced = motionQ.matches;
  const wide = window.matchMedia('(min-width: 900px)');
  const on = (q, f) => (q.addEventListener ? q.addEventListener('change', f) : q.addListener(f));
  const header = document.querySelector('.qbh-header');
  const headerH = () => (header ? header.offsetHeight : 0);
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const ease = (p, a, b) => { const t = clamp01((p - a) / (b - a)); return t * t * (3 - 2 * t); };

  /* ── One frame loop ── */
  let raf = 0, last = 0;
  const parts = [];
  const tick = (t) => {
    raf = 0;
    const dt = last ? Math.min(64, t - last) : 16; last = t;
    let more = false;
    parts.forEach((f) => { more = f(dt) || more; });
    if (more && !document.hidden) raf = requestAnimationFrame(tick); else last = 0;
  };
  const kick = () => { if (!raf && !document.hidden) raf = requestAnimationFrame(tick); };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { if (raf) cancelAnimationFrame(raf); raf = 0; last = 0; } else { dirty = true; kick(); }
  });
  let dirty = true;

  /* ── Open the run: page scroll drives one progress value. Nothing intercepts the wheel. ── */
  if (run) {
    const track = run.querySelector('[data-qbo]');
    const panel = (n) => run.querySelector('[data-qbo-panel="' + n + '"]');
    const P = { frame: panel('frame'), checklist: panel('checklist'), run: panel('run'), checks: panel('checks'), patch: panel('patch') };
    const links = {}; run.querySelectorAll('[data-qbo-link]').forEach((l) => { links[l.dataset.qboLink] = l; });
    const rail = Array.from(run.querySelectorAll('[data-qbo-rail] a'));
    const names = ['frame', 'checklist', 'run', 'checks', 'patch'];
    const STOPS = [0, 0.45, 0.6, 0.75, 1];          // where a step is fully shown
    const STARTS = [0, 0.2, 0.49, 0.62, 0.83];      // where it becomes the current step
    let live = false, near = true, shown = -1;

    const travel = () => Math.max(1, track.offsetHeight - (window.innerHeight - headerH()));
    const show = (el, v) => {
      el.style.setProperty('--v', v.toFixed(3));
      if (v < 0.02) el.setAttribute('data-off', ''); else el.removeAttribute('data-off');
    };
    const paint = () => {
      const p = clamp01((headerH() - track.getBoundingClientRect().top) / travel());
      const out = 1 - ease(p, 0.76, 0.86);
      P.frame.style.setProperty('--r', ease(p, 0.2, 0.45).toFixed(3));
      const c = ease(p, 0.3, 0.45) * out, r = ease(p, 0.45, 0.58), k = ease(p, 0.56, 0.72) * out;
      show(P.checklist, c); show(P.run, r); show(P.checks, k); show(P.patch, ease(p, 0.84, 0.95));
      P.patch.style.setProperty('--f', ease(p, 0.9, 0.99).toFixed(3));
      links.a.style.setProperty('--v', c.toFixed(3));
      links.b.style.setProperty('--v', (ease(p, 0.62, 0.75) * Math.max(out, ease(p, 0.84, 0.95))).toFixed(3));
      links.c.style.setProperty('--v', (ease(p, 0.62, 0.75) * out).toFixed(3));
      let i = 0; STARTS.forEach((s, n) => { if (p >= s) i = n; });
      if (i !== shown) { shown = i; rail.forEach((a, n) => (n === i ? a.setAttribute('aria-current', 'step') : a.removeAttribute('aria-current'))); }
    };
    const goTo = (i, smooth) => {
      const y = window.scrollY + track.getBoundingClientRect().top - headerH() + travel() * STOPS[i];
      window.scrollTo({ top: Math.max(0, y), behavior: smooth && !reduced ? 'smooth' : 'instant' });
    };
    const clear = () => {
      live = false; shown = -1; run.classList.remove('is-live');
      names.forEach((n) => { P[n].removeAttribute('style'); P[n].removeAttribute('data-off'); });
      Object.keys(links).forEach((k) => links[k].removeAttribute('style'));
      rail.forEach((a) => a.removeAttribute('aria-current'));
    };
    const fits = () => names.every((n) => P[n].scrollHeight <= P[n].clientHeight + 1 && Array.from(P[n].querySelectorAll('.qbo-term, .qbo-rows')).every((e) => e.scrollHeight <= e.clientHeight + 1 && e.scrollWidth <= e.clientWidth + 1))
      && run.querySelector('.qbo-side').offsetHeight <= window.innerHeight - headerH() - 40;
    const decide = () => {
      clear();
      if (!wide.matches || reduced) return;
      live = true; run.classList.add('is-live');
      if (!fits()) { clear(); return; }
      dirty = true; kick();
    };
    // Scroll links: while pinned, go to the step; otherwise they are ordinary in-page links
    run.querySelector('[data-qbo-rail]').addEventListener('click', (e) => {
      const i = rail.indexOf(e.target.closest('a'));
      if (!live || i < 0) return;
      e.preventDefault(); e.stopPropagation();
      goTo(i, true);
    }, true);
    // A panel that is hidden now is out of the tab order, so the next stop would be skipped: make each
    // panel reachable by bringing its step into view when focus arrives on the step before it and Tab is pressed
    run.addEventListener('keydown', (e) => {
      if (!live || e.key !== 'Tab') return;
      const f = Array.from(run.querySelectorAll('.qbo-canvas a, .qbo-canvas pre'));
      const order = f.indexOf(document.activeElement);
      const from = order >= 0 ? order : (document.activeElement === rail[rail.length - 1] && !e.shiftKey ? -1 : null);
      if (from === null) return;
      const next = f[from + (e.shiftKey ? -1 : 1)];
      if (!next) return;
      goTo(names.indexOf(next.closest('[data-qbo-panel]').dataset.qboPanel), false);
      paint();
      next.focus({ preventScroll: true });
      if (document.activeElement === next) e.preventDefault();   // never trap Tab if the panel could not take focus
    });
    parts.push(() => { if (live && near && dirty) paint(); dirty = false; return false; });
    const mark = () => { if (live && near) { dirty = true; kick(); } };
    window.addEventListener('scroll', mark, { passive: true });
    if ('IntersectionObserver' in window) new IntersectionObserver((es) => { near = es[0].isIntersecting; mark(); }, { rootMargin: '25% 0px' }).observe(run);
    let rt = 0;
    window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(decide, 120); }, { passive: true });
    on(wide, decide);
    on(motionQ, (e) => { reduced = e.matches; decide(); });
    decide();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(decide);
    window.addEventListener('load', decide);

    /* Optional recording: loaded only near the viewport, muted, without controls (owner 2026-12-10: no Pause button on the page); it pauses off screen. The text poster stays underneath,
       so a missing file, a decode error or blocked playback leaves the explanation as it was. */
    const src = P.frame.dataset.qboVideo;
    if (src && !reduced && 'IntersectionObserver' in window) {
      const io = new IntersectionObserver((es) => {
        if (!es[0].isIntersecting) return;
        io.disconnect();
        const v = document.createElement('video');
        v.className = 'qbo-video'; v.muted = true; v.playsInline = true; v.setAttribute('playsinline', ''); v.loop = true; v.setAttribute('aria-hidden', 'true'); v.style.opacity = '0';
        const drop = () => { v.remove(); };
        v.addEventListener('error', drop);
        v.addEventListener('playing', () => { v.style.opacity = '1'; });
        P.frame.append(v);
        new IntersectionObserver((x) => { if (!x[0].isIntersecting) v.pause(); else if (v.isConnected) v.play().catch(drop); }).observe(P.frame);
        on(motionQ, (e) => { if (e.matches) drop(); });
        v.src = src;
      }, { rootMargin: '50% 0px' });
      io.observe(P.frame);
    }
  }

  /* ── Inspect the evidence (KAN-164 owner direction 11494): the two-path play diagram ──
     The markup is complete without this script (every record is a native <details>). From 768px a click on a stop opens
     its record in one modal dialog (focus moves in; Escape, Close or the backdrop return it to the stop); under 768px the
     record opens in place. The routes trace once when the diagram first comes on screen, only with motion allowed.
     Hover highlighting is CSS; this script mirrors it for keyboard focus in browsers without :has(). Nothing moves. */
  if (insp) {
    const html = document.documentElement;
    const tablet = window.matchMedia('(min-width: 768px)');
    const stops = Array.from(insp.querySelectorAll('.qbi-stop'));
    const dlg = document.createElement('dialog');
    dlg.className = 'qbi-dialog'; dlg.setAttribute('aria-labelledby', 'qbi-dialog-h');
    const body = document.createElement('div');
    const close = document.createElement('button');
    close.type = 'button'; close.className = 'qbh-btn qbh-btn-dark'; close.textContent = 'Close';
    dlg.append(body, close);
    insp.appendChild(dlg);
    let opener = null;
    close.addEventListener('click', () => dlg.close());
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
    dlg.addEventListener('close', () => { if (opener) opener.focus({ preventScroll: true }); });
    stops.forEach((li) => {
      const hit = li.querySelector('.qbi-hit'), rec = li.querySelector('.qbi-rec'), lane = li.closest('.qbi-lane');
      hit.setAttribute('aria-haspopup', 'dialog');
      const syncPopup = () => { if (tablet.matches) hit.setAttribute('aria-haspopup', 'dialog'); else hit.removeAttribute('aria-haspopup'); };
      syncPopup(); on(tablet, syncPopup);
      hit.addEventListener('click', (e) => {
        if (!tablet.matches || typeof dlg.showModal !== 'function') return;   // phones (and old browsers): open in place
        e.preventDefault();
        rec.open = false;
        opener = hit; body.textContent = '';
        body.appendChild(hit.querySelector('.qbi-sym').cloneNode(true));
        li.querySelectorAll('.qbi-body > *').forEach((el) => { if (!(el.matches('.qbi-crop') && li.dataset.cat === 'progress')) body.appendChild(el.cloneNode(true)); });
        body.querySelector('h4').id = 'qbi-dialog-h';
        dlg.showModal();
      });
      const hl = (onOff) => { lane.classList.toggle('is-hl-' + li.dataset.i, onOff); };
      hit.addEventListener('focus', () => hl(true));
      hit.addEventListener('blur', () => hl(false));
    });
    on(tablet, () => { if (!tablet.matches && dlg.open) dlg.close(); });
    // A direct link to one stop (#qbi-patch, ...) opens its record in place
    const openHash = () => { const li = location.hash.length > 1 && insp.querySelector('.qbi-stop#' + CSS.escape(location.hash.slice(1))); if (li) li.querySelector('.qbi-rec').open = true; };
    if (window.CSS && CSS.escape) { openHash(); window.addEventListener('hashchange', openHash); }
    // Trace once on entry
    const still = () => reduced || html.classList.contains('qb-motion-off');
    if (!still() && 'IntersectionObserver' in window) {
      const play = insp.querySelector('.qbi-play');
      const r = play.getBoundingClientRect();
      if (r.top > window.innerHeight * 0.85) {   // only when it is still below the fold: a reload mid-page stays drawn
        insp.classList.add('is-armed');
        const io = new IntersectionObserver((es) => {
          if (!es[0].isIntersecting) return;
          io.disconnect();
          requestAnimationFrame(() => insp.classList.add('is-drawn'));
        }, { threshold: 0.25 });
        io.observe(play);
      }
    }
    on(motionQ, (e) => { reduced = e.matches; if (reduced) insp.classList.add('is-drawn'); });
  }
})();
