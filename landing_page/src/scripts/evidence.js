/* KAN-67 visual experiment (preview only): "Open the run" and "Inspect the evidence". No dependencies.
   One requestAnimationFrame loop for both; it stops when neither section needs a frame, off screen and on hidden tabs.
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

    /* Optional recording: loaded only near the viewport, muted, with a Pause button. The text poster stays underneath,
       so a missing file, a decode error or blocked playback leaves the explanation as it was. */
    const src = P.frame.dataset.qboVideo;
    if (src && !reduced && 'IntersectionObserver' in window) {
      const io = new IntersectionObserver((es) => {
        if (!es[0].isIntersecting) return;
        io.disconnect();
        const v = document.createElement('video');
        const b = document.createElement('button');
        v.className = 'qbo-video'; v.muted = true; v.playsInline = true; v.setAttribute('playsinline', ''); v.loop = true; v.setAttribute('aria-hidden', 'true'); v.style.opacity = '0';
        b.type = 'button'; b.className = 'qbh-marquee-btn qbo-video-btn'; b.textContent = 'Pause'; b.setAttribute('aria-label', 'Pause the recording'); b.hidden = true;
        let userPaused = false;
        const drop = () => { v.remove(); b.remove(); };
        v.addEventListener('error', drop);
        v.addEventListener('playing', () => { v.style.opacity = '1'; b.hidden = false; });
        b.addEventListener('click', () => {
          userPaused = !userPaused;
          if (userPaused) v.pause(); else v.play().catch(drop);
          b.textContent = userPaused ? 'Play' : 'Pause'; b.setAttribute('aria-label', (userPaused ? 'Play' : 'Pause') + ' the recording');
        });
        P.frame.append(v, b);
        new IntersectionObserver((x) => { if (!x[0].isIntersecting) v.pause(); else if (!userPaused && v.isConnected) v.play().catch(drop); }).observe(P.frame);
        on(motionQ, (e) => { if (e.matches) drop(); });
        v.src = src;
      }, { rootMargin: '50% 0px' });
      io.observe(P.frame);
    }
  }

  /* ── Inspect the evidence ── */
  if (insp) {
    // One orbit with every card (records of run 0e9eede7 and changes merged after it; each card says which).
    // Wide screens: the tilted ring with the changing word in its middle. Below 900px: a compact ring that keeps
    // turning, sized to the stage and clipped by it. Reduced motion (or no JS): the static grid.
    const list = insp.querySelector('[data-qbi-cards]');
    const cards = Array.from(list.children);
    const N = cards.length;
    const live = insp.querySelector('.qbi-live');
    const stage = insp.querySelector('.qbi-stage');
    const head = insp.querySelector('.qbi-h'), headBox = insp.querySelector('.qbi-head');
    const words = Array.from(insp.querySelectorAll('[data-w]'));
    const ctl = insp.querySelector('[data-qbi-controls]'), note = insp.querySelector('.qbi-note');
    const [prev, next, play] = ['prev', 'next', 'play'].map((n) => ctl.querySelector('[data-qbi-' + n + ']'));
    const TURN = 58000, STOP_MS = 250, RESUME_MS = 2500, SEEK_MS = 600;   // one revolution; ease to rest and back
    const TAU = Math.PI * 2;
    let mode = '', compact = false, phase = Math.PI / 2, speed = 1, hover = -1, focus = -1, userPaused = false, visible = false;
    let rx = 0, ry = 0, word = -1, front = -1, tilt = 0, touching = false, resumeT = 0, seek = null;
    let arcTable = null;   // cumulative arc length of the wide ellipse, so cards are evenly spaced along the track

    // Details open in one modal dialog: focus moves in, Escape or Close returns it to the card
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
    dlg.addEventListener('close', () => { if (opener) opener.focus({ preventScroll: true }); kick(); });
    const buttons = cards.map((c) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'qbi-open'; b.setAttribute('aria-haspopup', 'dialog');
      // the card face is a picture only, so the button carries the card's name and kind
      b.setAttribute('aria-label', 'Open details: ' + c.querySelector('h4').textContent + ' \u2014 ' + (c.dataset.cat === 'run' ? 'run 0e9eede7 record' : 'merged after the run'));
      b.addEventListener('click', () => {
        opener = b; body.textContent = '';
        ['.qbi-pic', 'h4', '.qbi-kind', '.qbi-file', '.qbi-crop', '.qbi-detail'].forEach((q) => {
          if (q === '.qbi-crop' && c.dataset.cat === 'progress') return;
          const el = c.querySelector(q); if (el) body.appendChild(el.cloneNode(true));
        });
        body.querySelector('h4').id = 'qbi-dialog-h';
        dlg.showModal();
      });
      return b;
    });

    const setWord = (i) => { if (i === word) return; word = i; words.forEach((w, n) => w.classList.toggle('is-on', n === i)); };
    const wordOf = (i) => +cards[i].dataset.word;
    const frac = (v) => v - Math.floor(v);
    // Arc-length fraction u (0..1) to the ellipse angle, from a table built when the radii change
    const buildArc = () => {
      const S = 720, t = new Float64Array(S + 1);
      for (let k = 1; k <= S; k++) {
        const a0 = ((k - 1) / S) * TAU, a1 = (k / S) * TAU;
        t[k] = t[k - 1] + Math.hypot(rx * (Math.cos(a1) - Math.cos(a0)), ry * (Math.sin(a1) - Math.sin(a0)));
      }
      arcTable = t;
    };
    const angleAt = (u) => {
      if (!arcTable) return u * TAU;
      const S = arcTable.length - 1, goal = u * arcTable[S];
      let lo = 0, hi = S;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (arcTable[m] < goal) lo = m; else hi = m; }
      const span = arcTable[hi] - arcTable[lo] || 1;
      return ((lo + (goal - arcTable[lo]) / span) / S) * TAU;
    };
    // Card i sits at u = phase/2π + i/N along the track; the front of the ring is the bottom (angle π/2, u = 1/4)
    const angleOf = (i) => { const u = frac(phase / TAU + i / N); return compact ? u * TAU : angleAt(u); };
    // The track is tilted by --qbi-tilt (CSS) and each card is turned back by the same angle, so faces stay upright.
    // Depth d (0 back, 1 front): scale and opacity grow toward the front, the shadow deepens, the front card is on top.
    // The compact ring uses a deeper range so the front card reads at full size on a phone.
    const place = () => {
      let best = -2, f = 0;
      cards.forEach((c, i) => {
        const a = angleOf(i);
        const x = Math.cos(a) * rx, y = Math.sin(a) * ry, d = (Math.sin(a) + 1) / 2;
        if (Math.sin(a) > best) { best = Math.sin(a); f = i; }
        const read = i === hover || i === focus;   // a card being read is never dimmed
        const sc = compact ? 0.62 + 0.38 * d : 0.9 + 0.1 * d;
        const op = compact ? 0.06 + 0.94 * clamp01((d - 0.6) / 0.3) : 0.75 + 0.25 * d;
        c.style.transform = 'translate(-50%, -50%) translate3d(' + x.toFixed(2) + 'px,' + y.toFixed(2) + 'px,' + ((d - 0.5) * 40).toFixed(2) + 'px) rotateZ(' + (-tilt) + 'deg) scale(' + sc.toFixed(4) + ')';
        c.style.opacity = read ? '1' : op.toFixed(3);
        c.style.zIndex = read ? '200' : String(Math.round(d * 100));
        c.style.setProperty('--qbi-d', d.toFixed(3));
      });
      if (f !== front) { front = f; cards.forEach((c, i) => c.classList.toggle('is-front', i === f)); }
      setWord(wordOf(hover >= 0 ? hover : focus >= 0 ? focus : front));
    };
    // Radii that keep the tilted ellipse (and the upright tiles) inside the stage
    const size = () => {
      const tile = cards[0];
      tilt = parseFloat(getComputedStyle(list).getPropertyValue('--qbi-tilt')) || 0;
      const t = Math.abs(tilt) * Math.PI / 180, s = Math.sin(t), c = Math.cos(t);
      if (compact) {
        // Phone ring: the front card's two neighbours end at the stage edge (the full width inside the gutters); cards
        // further round sit past it, faded right back and clipped by the stage
        const NEAR = Math.abs(Math.cos(Math.PI / 2 + TAU / N)), sN = 0.62 + 0.38 * (Math.sin(Math.PI / 2 + TAU / N) + 1) / 2;
        rx = Math.max(0, (stage.clientWidth / 2 - (tile.offsetWidth * sN) / 2 - 2) / NEAR);
        ry = Math.max(0, (stage.clientHeight - tile.offsetHeight) / 2 - 18);   // room for the front card's shadow
        arcTable = null;
        return;
      }
      const W = Math.max(0, (stage.clientWidth - tile.offsetWidth) / 2 - 8);
      const H = Math.max(0, (stage.clientHeight - tile.offsetHeight) / 2 - 8);
      let b = H * 0.92;
      let a = Math.sqrt(Math.max(0, W * W - b * b * s * s)) / c;
      const yExt = Math.sqrt(a * a * s * s + b * b * c * c);
      if (yExt > H && yExt > 0) { a *= H / yExt; b *= H / yExt; }
      rx = a; ry = b;
      buildArc();
    };
    const held = () => userPaused || hover >= 0 || focus >= 0 || dlg.open || touching;
    // Bring card i to the front (shortest way round), or turn the ring by one card
    const toFront = (i) => {
      const goal = TAU * (0.25 - i / N);
      const delta = ((goal - phase) % TAU + TAU * 1.5) % TAU - TAU / 2;
      seek = { from: phase, to: phase + delta, t: 0 };
      kick();
    };
    const step = (dir) => {
      const base = seek ? seek.to : phase;
      // the card nearest the front, then the next one along the ring
      const u = frac(0.25 - base / TAU);
      toFront(((Math.round(u * N) + dir) % N + N) % N);
    };
    // One continuous phase: pausing only eases the speed to 0, resuming eases it back, so a card never jumps
    parts.push((dt) => {
      if (mode !== 'orbit' || !visible) return false;
      if (seek) {
        seek.t = Math.min(1, seek.t + dt / SEEK_MS);
        const e = seek.t * seek.t * (3 - 2 * seek.t);
        phase = seek.from + (seek.to - seek.from) * e;
        if (seek.t >= 1) { phase = ((seek.to % TAU) + TAU) % TAU; seek = null; }
        speed = 0; place();
        return true;
      }
      const goal = held() ? 0 : 1, stepS = dt / STOP_MS;
      speed = goal > speed ? Math.min(goal, speed + stepS) : Math.max(goal, speed - stepS);
      phase = (phase + (dt / TURN) * TAU * speed) % TAU;
      place();
      return speed > 0 || goal > 0;
    });
    cards.forEach((c, i) => {
      c.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') { hover = i; kick(); } });
      c.addEventListener('pointerleave', () => { if (hover === i) { hover = -1; kick(); } });
      // Keyboard focus holds the ring and turns it so the focused card comes to the front; a tap or click does not
      c.addEventListener('focusin', (e) => {
        if (lastTouch && !e.target.matches(':focus-visible')) return;
        focus = i;
        if (mode === 'orbit' && e.target.matches(':focus-visible') && i !== front) toFront(i);
        kick();
      });
      c.addEventListener('focusout', () => { if (focus === i) { focus = -1; kick(); } });
    });

    // Touch and pen: a press holds the ring, a tap opens the card (its button), a horizontal drag turns the ring;
    // the ring resumes a moment after the finger lifts. Vertical moves stay page scrolling (touch-action: pan-y).
    let drag = null, dragged = false, lastTouch = false;
    document.addEventListener('pointerdown', (e) => { lastTouch = e.pointerType !== 'mouse'; }, { passive: true, capture: true });
    document.addEventListener('keydown', () => { lastTouch = false; }, { capture: true });
    const release = () => { clearTimeout(resumeT); resumeT = setTimeout(() => { touching = false; kick(); }, RESUME_MS); };
    stage.addEventListener('pointerdown', (e) => {
      if (mode !== 'orbit' || e.pointerType === 'mouse') return;
      clearTimeout(resumeT); touching = true; seek = null; dragged = false;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, phase };
      kick();
    }, { passive: true });
    stage.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!dragged && Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) dragged = true;
      if (dragged) { phase = drag.phase - dx / Math.max(60, rx); place(); }
    }, { passive: true });
    const lift = (e) => { if (drag && e.pointerId === drag.id) { drag = null; release(); } };
    stage.addEventListener('pointerup', lift);
    stage.addEventListener('pointercancel', lift);
    // A drag is not a tap: do not open the card it ended on
    stage.addEventListener('click', (e) => { if (dragged) { e.preventDefault(); e.stopPropagation(); dragged = false; } }, true);

    play.addEventListener('click', () => {
      userPaused = !userPaused;
      play.textContent = userPaused ? 'Play' : 'Pause';
      play.setAttribute('aria-label', userPaused ? 'Play the orbit' : 'Pause the orbit');
      kick();
    });
    play.setAttribute('aria-label', 'Pause the orbit');
    prev.setAttribute('aria-label', 'Previous card'); next.setAttribute('aria-label', 'Next card');
    prev.addEventListener('click', () => step(-1));
    next.addEventListener('click', () => step(1));

    const decide = () => {
      const want = reduced ? 'grid' : 'orbit';
      const small = want === 'orbit' && !wide.matches;   // the grid (reduced motion) is never the compact ring
      if (want !== mode || small !== compact) {
        mode = want; compact = small;
        insp.classList.toggle('is-orbit', mode === 'orbit');
        insp.classList.toggle('is-compact', compact);
        cards.forEach((c, i) => { if (mode === 'grid') buttons[i].remove(); else c.appendChild(buttons[i]); });
        if (mode === 'grid' && dlg.open) dlg.close();
        (mode === 'orbit' && !compact ? stage : head).appendChild(live);   // the changing word sits in the middle of the wide ring
        if (compact) { stage.after(ctl); ctl.after(note); } else { headBox.after(ctl); stage.before(note); }   // on a phone the buttons and the note sit under the ring
        ctl.hidden = mode === 'grid';
        hover = focus = -1; front = -1; word = -1; seek = null;
        cards.forEach((c) => { c.removeAttribute('style'); c.classList.remove('is-front'); });
        if (mode === 'orbit') { size(); place(); kick(); }
        return;
      }
      if (mode === 'orbit') { size(); place(); kick(); }
    };
    if ('IntersectionObserver' in window) new IntersectionObserver((es) => { visible = es[0].isIntersecting; kick(); }).observe(stage);
    else visible = true;
    let rt2 = 0;
    window.addEventListener('resize', () => { clearTimeout(rt2); rt2 = setTimeout(decide, 120); }, { passive: true });
    // Re-measure whenever the stage or a tile changes size. Safari can run this deferred script before the stylesheet
    // has laid out the stage, and a radius measured then (stage still at its unstyled height) would stay wrong until a
    // window resize (live site, 2026-11-28: tiles ~1600px off-screen). Also re-measure once the page has loaded.
    const remeasure = () => { if (mode === 'orbit') { size(); place(); } };
    if ('ResizeObserver' in window) { const ro = new ResizeObserver(remeasure); ro.observe(stage); ro.observe(cards[0]); }
    window.addEventListener('load', remeasure);
    on(wide, decide);
    on(motionQ, (e) => { reduced = e.matches; decide(); });
    decide();
  }
})();
