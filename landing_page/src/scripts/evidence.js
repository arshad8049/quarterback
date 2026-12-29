/* KAN-67 visual experiment (preview only): "Open the run" and "Explore the evidence" (#inspect). No dependencies.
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

  /* ── Explore the evidence (#inspect). KAN-67 orbit, restored by KAN-164 owner revision 11496 with flat Cadence planets.
     Wide screens (900px and up): the tilted ring with the title and the record being read in its middle. Below 900px: a
     compact ring with the selected planet in front and large, the controls under it in thumb reach, then the record.
     Reading: hover (mouse), keyboard focus or a selection (click, tap, Previous/Next, the list) holds the ring; Pause holds
     it too. A selection brings its planet to the front and stays until Play. Selecting the planet already selected opens
     its details (the dialog on the wide ring, in place under the compact one). Reduced motion (or no JS): the still grid. ── */
  if (insp) {
    const list = insp.querySelector('[data-qbi-cards]');
    const cards = Array.from(list.children);
    const N = cards.length;
    const stage = insp.querySelector('.qbi-stage');
    const head = insp.querySelector('.qbi-head'), wrap = insp.querySelector('.qbh-wrap');
    const ctl = insp.querySelector('[data-qbi-controls]');
    const [prev, next, pauseBtn] = ['prev', 'next', 'pause'].map((n) => ctl.querySelector('[data-qbi-' + n + ']'));
    const pauseLabel = pauseBtn.querySelector('[data-qbi-pause-label]');
    const picks = Array.from(insp.querySelectorAll('[data-qbi-pick]'));
    const TURN = 58000, STOP_MS = 250, RESUME_MS = 2500, SEEK_MS = 600;   // one revolution; ease to rest and back
    const TAU = Math.PI * 2;
    let mode = '', compact = false, phase = Math.PI / 2, speed = 1, hover = -1, focus = -1, visible = false;
    let rx = 0, ry = 0, front = -1, tilt = 0, touching = false, resumeT = 0, seek = null, selected = -1, userPaused = false, shown = -2;
    let arcTable = null;   // cumulative arc length of the wide ellipse, so planets are evenly spaced along the track

    // The readout: name, "Recorded run" or "Later change", one sentence, and the button to the details
    const read = document.createElement('div');
    read.className = 'qbi-read';
    read.innerHTML = '<p class="qbi-read-t"></p><p class="qbi-read-k"></p><p class="qbi-read-s"></p>'
      + '<button type="button" class="qbi-btn qbi-read-btn" aria-expanded="false">Dates, files and links</button><div class="qbi-read-more" hidden></div>';
    const [rT, rK, rS] = ['t', 'k', 's'].map((k) => read.querySelector('.qbi-read-' + k));
    const rBtn = read.querySelector('.qbi-read-btn'), rMore = read.querySelector('.qbi-read-more');
    const field = (c, q) => c.querySelector(q);
    const showMore = (i) => {
      rMore.textContent = '';
      Array.from(field(cards[i], '.qbi-more').children).forEach((el) => { if (el.tagName !== 'SUMMARY') rMore.appendChild(el.cloneNode(true)); });
    };
    const fill = (i) => {
      if (i === shown) return;
      shown = i;
      const c = cards[i];
      rT.textContent = field(c, 'h4').textContent;
      rK.textContent = field(c, '.qbi-label').textContent;
      rS.innerHTML = field(c, '.qbi-sum').innerHTML;
      rBtn.setAttribute('aria-label', 'Dates, files and links: ' + rT.textContent);
      if (!rMore.hidden) showMore(i);
    };

    // Details open in one modal dialog on the wide ring: focus moves in, Escape or Close returns it to the opener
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
    const details = (i, from) => {
      if (compact) {
        const open = rMore.hidden;
        if (open) showMore(i);
        rMore.hidden = !open; rBtn.setAttribute('aria-expanded', String(open));
        return;
      }
      const c = cards[i];
      opener = from || null; body.textContent = '';
      ['.qbi-pic', 'h4', '.qbi-label', '.qbi-sum', '.qbi-more'].forEach((q) => { const el = field(c, q); if (el) body.appendChild(el.cloneNode(true)); });
      const more = body.querySelector('.qbi-more'); if (more) more.open = true;
      body.querySelector('h4').id = 'qbi-dialog-h';
      dlg.showModal();
    };
    rBtn.addEventListener('click', () => details(selected >= 0 ? selected : shown, rBtn));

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
    // Planet i sits at u = phase/2π + i/N along the track; the front of the ring is the bottom (angle π/2, u = 1/4)
    const angleOf = (i) => { const u = frac(phase / TAU + i / N); return compact ? u * TAU : angleAt(u); };
    // The track is tilted by --qbi-tilt (CSS) and each planet is turned back by the same angle, so symbols stay upright.
    // Depth d (0 back, 1 front): size and opacity grow toward the front and the front planet is on top. No shadow.
    const place = () => {
      let best = -2, f = 0;
      cards.forEach((c, i) => {
        const a = angleOf(i);
        const x = Math.cos(a) * rx, y = Math.sin(a) * ry, d = (Math.sin(a) + 1) / 2;
        if (Math.sin(a) > best) { best = Math.sin(a); f = i; }
        const readNow = i === hover || i === focus || i === selected;   // a planet being read is never dimmed
        const sc = compact ? 0.6 + 0.4 * d : 0.82 + 0.18 * d;
        const op = compact ? 0.08 + 0.92 * clamp01((d - 0.6) / 0.3) : 0.88 + 0.12 * d;   // depth is mostly size: a faded ink planet would read grey
        c.style.transform = 'translate(-50%, -50%) translate3d(' + x.toFixed(2) + 'px,' + y.toFixed(2) + 'px,' + ((d - 0.5) * 40).toFixed(2) + 'px) rotateZ(' + (-tilt) + 'deg) scale(' + sc.toFixed(4) + ')';
        c.style.opacity = readNow ? '1' : op.toFixed(3);
        c.style.zIndex = readNow ? '200' : String(Math.round(d * 100));
        c.style.setProperty('--qbi-d', d.toFixed(3));
      });
      front = f;
      fill(hover >= 0 ? hover : focus >= 0 ? focus : selected >= 0 ? selected : front);
    };
    // Radii that keep the tilted ellipse (and the upright planets) inside the stage
    const size = () => {
      const tile = cards[0];
      tilt = parseFloat(getComputedStyle(list).getPropertyValue('--qbi-tilt')) || 0;
      const t = Math.abs(tilt) * Math.PI / 180, s = Math.sin(t), c = Math.cos(t);
      if (compact) {
        // Phone ring: the front planet's two neighbours end at the stage edge; planets further round fade right back
        const NEAR = Math.abs(Math.cos(Math.PI / 2 + TAU / N)), sN = 0.6 + 0.4 * (Math.sin(Math.PI / 2 + TAU / N) + 1) / 2;
        rx = Math.max(0, (stage.clientWidth / 2 - (tile.offsetWidth * sN) / 2 - 2) / NEAR);
        ry = Math.max(0, (stage.clientHeight - tile.offsetHeight) / 2 - 10);
        arcTable = null;
        return;
      }
      const W = Math.max(0, (stage.clientWidth - tile.offsetWidth) / 2 - 8);
      const H = Math.max(0, (stage.clientHeight - tile.offsetHeight) / 2 - 8);
      let b = H;
      let a = Math.sqrt(Math.max(0, W * W - b * b * s * s)) / c;
      const yExt = Math.sqrt(a * a * s * s + b * b * c * c);
      if (yExt > H && yExt > 0) { a *= H / yExt; b *= H / yExt; }
      rx = a; ry = b;
      buildArc();
    };
    const paused = () => userPaused || selected >= 0;
    const held = () => paused() || hover >= 0 || focus >= 0 || dlg.open || touching;
    const syncPause = () => {
      const p = paused();
      pauseBtn.setAttribute('aria-pressed', String(p));
      pauseLabel.textContent = p ? 'Play' : 'Pause';
      cards.forEach((c, i) => c.classList.toggle('is-selected', i === selected));
      picks.forEach((a, i) => { if (i === selected) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); });
    };
    // Bring planet i to the front (shortest way round)
    const toFront = (i) => {
      const goal = TAU * (0.25 - i / N);
      const delta = ((goal - phase) % TAU + TAU * 1.5) % TAU - TAU / 2;
      seek = { from: phase, to: phase + delta, t: 0 };
      kick();
    };
    const select = (i) => {
      if (selected !== i) { rMore.hidden = true; rBtn.setAttribute('aria-expanded', 'false'); }
      selected = i; syncPause();
      if (mode === 'orbit') toFront(i);
      kick();
    };
    const step = (dir) => {
      const base = seek ? seek.to : phase;
      const at = selected >= 0 ? selected : Math.round(frac(0.25 - base / TAU) * N) % N;
      select(((at + dir) % N + N) % N);
    };
    const buttons = cards.map((c, i) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'qbi-open';
      b.setAttribute('aria-label', field(c, 'h4').textContent + ', ' + field(c, '.qbi-label').textContent);
      b.addEventListener('click', () => { if (selected === i && front === i && !seek) details(i, b); else select(i); });
      return b;
    });
    // One continuous phase: pausing only eases the speed to 0, resuming eases it back, so a planet never jumps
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
      // Keyboard focus holds the ring and turns it so the focused planet comes to the front; a tap or click does not
      c.addEventListener('focusin', (e) => {
        if (lastTouch && !e.target.matches(':focus-visible')) return;
        focus = i;
        if (mode === 'orbit' && e.target.matches(':focus-visible') && i !== front) toFront(i);
        kick();
      });
      c.addEventListener('focusout', () => { if (focus === i) { focus = -1; kick(); } });
    });

    // Touch and pen: a press holds the ring, a tap selects the planet (its button), a horizontal drag turns the ring;
    // the ring resumes a moment after the finger lifts unless a planet is selected. Vertical moves stay page scrolling.
    let drag = null, dragged = false, lastTouch = false;
    document.addEventListener('pointerdown', (e) => { lastTouch = e.pointerType !== 'mouse'; }, { passive: true, capture: true });
    document.addEventListener('keydown', () => { lastTouch = false; }, { capture: true });
    const release = () => { clearTimeout(resumeT); resumeT = setTimeout(() => { touching = false; kick(); }, RESUME_MS); };
    stage.addEventListener('pointerdown', (e) => {
      if (mode !== 'orbit' || e.pointerType === 'mouse') return;
      clearTimeout(resumeT); touching = true; dragged = false;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, phase };
      kick();
    }, { passive: true });
    stage.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!dragged && Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) { dragged = true; seek = null; }
      if (dragged) { phase = drag.phase - dx / Math.max(60, rx); place(); }
    }, { passive: true });
    const lift = (e) => { if (drag && e.pointerId === drag.id) { drag = null; release(); } };
    stage.addEventListener('pointerup', lift);
    stage.addEventListener('pointercancel', lift);
    // A drag is not a tap: do not select the planet it ended on
    stage.addEventListener('click', (e) => { if (dragged) { e.preventDefault(); e.stopPropagation(); dragged = false; } }, true);

    prev.setAttribute('aria-label', 'Previous record'); next.setAttribute('aria-label', 'Next record');
    prev.addEventListener('click', () => step(-1));
    next.addEventListener('click', () => step(1));
    pauseBtn.addEventListener('click', () => {
      if (paused()) { userPaused = false; selected = -1; rMore.hidden = true; rBtn.setAttribute('aria-expanded', 'false'); }
      else userPaused = true;
      syncPause(); kick();
    });
    // The list: in the orbit a link selects its planet (no jump); in the grid it is an ordinary link to the card
    picks.forEach((a, i) => a.addEventListener('click', (e) => {
      if (mode !== 'orbit') return;
      e.preventDefault();
      select(i);
      if (compact) read.scrollIntoView({ block: 'nearest' });
    }));

    const decide = () => {
      const want = reduced ? 'grid' : 'orbit';
      const small = want === 'orbit' && !wide.matches;   // the grid (reduced motion) is never the compact ring
      if (want !== mode || small !== compact) {
        mode = want; compact = small;
        insp.classList.toggle('is-orbit', mode === 'orbit');
        insp.classList.toggle('is-compact', compact);
        cards.forEach((c, i) => { if (mode === 'grid') buttons[i].remove(); else c.appendChild(buttons[i]); });
        if (mode === 'grid' && dlg.open) dlg.close();
        // wide ring: the title and the readout in the middle of the ring; compact: title above, readout under the controls
        if (mode === 'orbit' && !compact) { stage.append(head, read); wrap.insertBefore(ctl, stage); }
        else if (mode === 'orbit') { wrap.insertBefore(head, wrap.firstChild); stage.after(ctl); ctl.after(read); }
        else { wrap.insertBefore(head, wrap.firstChild); stage.before(ctl); read.remove(); }
        ctl.hidden = mode === 'grid';
        hover = focus = -1; front = -1; shown = -2; seek = null; rMore.hidden = true; rBtn.setAttribute('aria-expanded', 'false');
        cards.forEach((c) => { c.removeAttribute('style'); });
        syncPause();
        if (mode === 'orbit') { size(); place(); if (selected >= 0) toFront(selected); kick(); }
        return;
      }
      if (mode === 'orbit') { size(); place(); kick(); }
    };
    if ('IntersectionObserver' in window) new IntersectionObserver((es) => { visible = es[0].isIntersecting; kick(); }).observe(stage);
    else visible = true;
    let rt2 = 0;
    window.addEventListener('resize', () => { clearTimeout(rt2); rt2 = setTimeout(decide, 120); }, { passive: true });
    // Re-measure whenever the stage or a planet changes size (Safari can run this before the stylesheet lays out the stage)
    const remeasure = () => { if (mode === 'orbit') { size(); place(); } };
    if ('ResizeObserver' in window) { const ro = new ResizeObserver(remeasure); ro.observe(stage); ro.observe(cards[0]); }
    window.addEventListener('load', remeasure);
    on(wide, decide);
    on(motionQ, (e) => { reduced = e.matches; decide(); });
    decide();
    // A direct link to a record (#qbi-memory …) selects it in the orbit; in the grid the browser scrolls to the card
    // The browser scrolls to the planet's spot on the moving ring, so in the orbit the view is re-aimed at the ring itself
    // (the wide ring from the section top, the compact one from the stage top, under the sticky header)
    const aim = () => {
      const el = compact ? stage : insp;
      const y = window.scrollY + el.getBoundingClientRect().top - headerH() - (compact ? 8 : 0);
      window.scrollTo({ top: Math.max(0, Math.round(y)), behavior: 'instant' });
    };
    const fromHash = (e) => {
      const i = cards.findIndex((c) => '#' + c.id === location.hash);
      if (i < 0 || mode !== 'orbit') return;
      select(i);
      if (e) aim();
    };
    fromHash();
    window.addEventListener('hashchange', fromHash);
    if (cards.some((c) => '#' + c.id === location.hash)) {
      let moved = false;
      ['wheel', 'touchstart', 'keydown'].forEach((t) => window.addEventListener(t, () => { moved = true; }, { once: true, passive: true }));
      window.addEventListener('load', () => setTimeout(() => { if (!moved && mode === 'orbit') aim(); }, 300));
    }
  }
})();
