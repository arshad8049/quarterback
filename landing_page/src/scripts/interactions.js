(function () {
  'use strict';

  /* ── Motion: honour prefers-reduced-motion at load AND when it changes mid-session ── */
  const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  // Read .matches only at load and inside its change event. Chromium updates a MediaQueryList's cached
  // state whenever .matches is read, so polling it from a pointer or rAF loop can swallow the change
  // event and leave motion on after the user turns it off.
  let motionReduced = motionQuery.matches;
  const reduced = () => motionReduced;
  // KAN-120 (ruling 10989): below 768px the hero coil is a still poster and the logo strip a static grid.
  // Read .matches only at load and in its change event, as for motionQuery above.
  const phoneQuery = window.matchMedia('(max-width: 767px)');
  let phone = phoneQuery.matches;
  const onQuery = (q, f) => (q.addEventListener ? q.addEventListener('change', f) : q.addListener && q.addListener(f));
  onQuery(phoneQuery, (e) => { phone = e.matches; });
  const orbits = Array.from(document.querySelectorAll('.qb-orbit')).filter((o) => !o.closest('[data-qbh-hero]'));
  let driftOn = false;
  const drift = () => {
    // Slow vertical drift of the hero orbit while scrolling: transform only, one frame per event
    const y = Math.min(window.scrollY, 900) * 0.18;
    orbits.forEach((o) => { o.style.transform = 'translate3d(0,' + y.toFixed(1) + 'px,0)'; });
  };
  let ticking = false;
  const onScrollDrift = () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => { ticking = false; drift(); });
  };
  function applyMotion(e) {
    motionReduced = e && typeof e.matches === 'boolean' ? e.matches : motionQuery.matches;
    const off = motionReduced;
    document.documentElement.classList.toggle('qb-motion-off', off);
    // SVG SMIL animations ignore CSS: pause and resume them explicitly
    orbits.forEach((o) => { if (o.pauseAnimations) (off ? o.pauseAnimations() : o.unpauseAnimations()); });
    if (off && driftOn) { window.removeEventListener('scroll', onScrollDrift); driftOn = false; orbits.forEach((o) => { o.style.transform = ''; }); }
    if (!off && !driftOn && orbits.length) { window.addEventListener('scroll', onScrollDrift, { passive: true }); driftOn = true; drift(); }
    if (off) document.querySelectorAll('.qb-reveal').forEach((el) => el.classList.add('qb-visible'));
  }
  applyMotion();
  if (motionQuery.addEventListener) motionQuery.addEventListener('change', applyMotion);
  else if (motionQuery.addListener) motionQuery.addListener(applyMotion);

  /* ── Scroll reveal (content is visible without JavaScript: see .qb-js in the CSS) ── */
  document.documentElement.classList.add('qb-js');
  const reveals = document.querySelectorAll('.qb-reveal');
  if ('IntersectionObserver' in window && !reduced()) {
    const obs = new IntersectionObserver((entries) => {
      entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('qb-visible'); obs.unobserve(e.target); } });
    }, { threshold: 0, rootMargin: '0px 0px -15% 0px' });
    reveals.forEach((el) => obs.observe(el));
  } else {
    reveals.forEach((el) => el.classList.add('qb-visible'));
  }


  /* ── Homepage pointer (revision 4, 2026-11-10). One rAF loop drives two things:
     1. a soft copper light that follows a fine pointer anywhere on the page (owner decision 2026-11-10;
        it replaces the hero-only light). It is drawn under text, never over it: one fixed disc for the
        warm-white page, and one clipped disc inside each dark surface. It fades out when the pointer
        leaves the window.
     2. the hero image wrapper, which follows the pointer over the hero by at most 10px across and 6px
        down, with no rotation; the headline does not move.
     Time-based damping of ~120ms; only transform and opacity are written; passive listeners; layout is
     read before anything is written in a frame. The loop stops when settled. Everything is off on touch
     and coarse pointers, under reduced motion (at load or toggled mid-session) and on hidden tabs. ── */
  const qbhRoot = document.querySelector('.qbh');
  const hero = document.querySelector('[data-qbh-hero]');
  if (qbhRoot) {
    const fine = window.matchMedia('(hover: hover) and (pointer: fine)');
    const move = hero && hero.querySelector('[data-qbh-art-move]');
    const disc = (cls) => { const d = document.createElement('div'); d.className = 'qbh-glow ' + cls; d.setAttribute('aria-hidden', 'true'); return d; };
    const pageDisc = disc('qbh-glow-light');
    qbhRoot.appendChild(pageDisc);
    // Dark surfaces each get a clipped disc of their own, so the light reads on them without covering text
    const surfaces = Array.from(document.querySelectorAll('.qbh-hero, .qbh-sec-ink, .qbh-panel, .qbh-result-card, .qbh .qbx-form-card')).map((el) => {
      const clip = document.createElement('div');
      clip.className = 'qbh-glow-clip'; clip.setAttribute('aria-hidden', 'true');
      const d = disc('qbh-glow-dark'); clip.appendChild(d); el.appendChild(clip);
      return { el, d, x: 0, y: 0, on: false };
    });
    let heroInView = true, raf = 0, last = 0, placed = false, measure = true;
    const tgt = { gx: 0, gy: 0, op: 0, ax: 0, ay: 0 };
    const cur = { gx: 0, gy: 0, op: 0, ax: 0, ay: 0 };
    const active = () => fine.matches && !reduced() && !document.hidden;
    const frame = (t) => {
      raf = 0;
      const dt = last ? Math.min(t - last, 64) : 16; last = t;
      const k = 1 - Math.exp(-dt / 120);
      let moving = false;
      for (const key in tgt) {
        const d = tgt[key] - cur[key];
        const eps = key === 'gx' || key === 'gy' ? 0.2 : 0.002;
        if (Math.abs(d) > eps) { cur[key] += d * k; moving = true; } else cur[key] = tgt[key];
      }
      // Read: surface positions (only after a scroll, resize or pointer move), then write transforms
      if (measure) {
        measure = false;
        const vh = window.innerHeight;
        surfaces.forEach((s) => { const r = s.el.getBoundingClientRect(); s.on = r.bottom > -320 && r.top < vh + 320 && r.width > 0; s.x = r.left; s.y = r.top; });
      }
      const o = cur.op.toFixed(3);
      pageDisc.style.transform = 'translate3d(' + cur.gx.toFixed(1) + 'px,' + cur.gy.toFixed(1) + 'px,0)';
      pageDisc.style.opacity = o;
      surfaces.forEach((s) => {
        if (!s.on) { if (s.d.style.opacity !== '0') s.d.style.opacity = '0'; return; }
        s.d.style.transform = 'translate3d(' + (cur.gx - s.x).toFixed(1) + 'px,' + (cur.gy - s.y).toFixed(1) + 'px,0)';
        s.d.style.opacity = o;
      });
      if (move) {
        move.style.setProperty('--ax', (cur.ax * 10).toFixed(2) + 'px');
        move.style.setProperty('--ay', (cur.ay * 6).toFixed(2) + 'px');
      }
      if (moving && active()) raf = requestAnimationFrame(frame); else last = 0;
    };
    const kick = () => { if (!raf && active()) raf = requestAnimationFrame(frame); };
    const clear = () => {
      if (raf) cancelAnimationFrame(raf); raf = 0; last = 0; placed = false;
      Object.assign(tgt, { op: 0, ax: 0, ay: 0 }); Object.assign(cur, { op: 0, ax: 0, ay: 0 });
      pageDisc.removeAttribute('style'); surfaces.forEach((s) => s.d.removeAttribute('style'));
      if (move) move.removeAttribute('style');
    };
    const clamp = (v) => Math.max(-1, Math.min(1, v));
    window.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse' || !active()) return;
      tgt.gx = e.clientX; tgt.gy = e.clientY; tgt.op = 1; measure = true;
      // First move after a reset: start the light under the pointer instead of sliding in from a corner
      if (!placed) { cur.gx = tgt.gx; cur.gy = tgt.gy; placed = true; }
      if (move && heroInView) {
        const h = hero.getBoundingClientRect();
        const inHero = e.clientX >= h.left && e.clientX <= h.right && e.clientY >= h.top && e.clientY <= h.bottom;
        tgt.ax = inHero ? clamp(((e.clientX - h.left) / h.width - 0.5) * 2) : 0;
        tgt.ay = inHero ? clamp(((e.clientY - h.top) / h.height - 0.5) * 2) : 0;
      }
      kick();
    }, { passive: true });
    // Content moves under a still pointer while scrolling: re-measure the surfaces in the next frame
    const remeasure = () => { if (cur.op > 0 || tgt.op > 0) { measure = true; kick(); } };
    window.addEventListener('scroll', remeasure, { passive: true });
    window.addEventListener('resize', remeasure, { passive: true });
    // Fade out when the pointer leaves the window or the window loses focus
    const fadeOut = () => { tgt.op = 0; tgt.ax = 0; tgt.ay = 0; kick(); };
    document.addEventListener('mouseout', (e) => { if (!e.relatedTarget) fadeOut(); }, { passive: true });
    window.addEventListener('blur', fadeOut);
    // Hero coil (2026-11-10): magnifies toward the viewer as the hero scrolls away. Scroll-linked, so it also runs on
    // touch; off under reduced motion (at load or toggled). One rAF per scroll burst; reads layout, then writes.
    // Owner 2026-12-10: it runs on phones too, and the value eases toward its scroll target (time constant POP_MS),
    // so momentum scrolling and coarse scroll events on touch screens still read as one smooth motion.
    const pop = hero && hero.querySelector('[data-qbh-pin-pop]');
    if (pop) {
      const POP_MS = 110;
      let popRaf = 0, popCur = -1, popLast = 0;
      const popUpdate = (now) => {
        popRaf = 0;
        if (reduced()) { pop.style.removeProperty('--pop'); popCur = -1; return; }
        const r = hero.getBoundingClientRect();
        const target = Math.max(0, Math.min(1, -r.top / Math.max(1, r.height * 0.8)));
        const dt = popLast ? Math.min(64, now - popLast) : 16;
        popLast = now;
        popCur = popCur < 0 ? target : popCur + (target - popCur) * (1 - Math.exp(-dt / POP_MS));
        if (Math.abs(target - popCur) < 0.001) { popCur = target; popLast = 0; } else popRaf = requestAnimationFrame(popUpdate);
        pop.style.setProperty('--pop', popCur.toFixed(4));
      };
      const popKick = () => { if (!popRaf) popRaf = requestAnimationFrame(popUpdate); };
      window.addEventListener('scroll', popKick, { passive: true });
      window.addEventListener('resize', popKick, { passive: true });
      if (motionQuery.addEventListener) motionQuery.addEventListener('change', popKick);
      onQuery(phoneQuery, popKick);
      popKick();
    }
    const sync = () => { if (!active()) clear(); };
    if (hero && 'IntersectionObserver' in window) new IntersectionObserver((es) => {
      heroInView = es[0].isIntersecting;
      if (!heroInView) { tgt.ax = 0; tgt.ay = 0; cur.ax = 0; cur.ay = 0; if (move) move.removeAttribute('style'); }
    }).observe(hero);
    document.addEventListener('visibilitychange', sync);
    [motionQuery, fine].forEach((q) => (q.addEventListener ? q.addEventListener('change', sync) : q.addListener && q.addListener(sync)));
    sync();
  }

  /* ── Logo strip (revision 5): a slow right-to-left loop over two identical sets. The second set is
     aria-hidden and inert. Hover and keyboard focus pause it (owner 2026-12-10: no Pause button); it also pauses off
     screen. Under reduced motion (at load or toggled) it stays a static, wrapped row. ── */
  const strip = document.querySelector('[data-qbh-marquee]');
  if (strip) {
    const track = strip.querySelector('.qbh-marquee-track');
    const set = track.querySelector('.qbh-marquee-set');
    const copy = set.cloneNode(true);
    copy.setAttribute('aria-hidden', 'true');
    copy.setAttribute('inert', '');
    copy.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
    copy.querySelectorAll('[aria-labelledby]').forEach((el) => el.removeAttribute('aria-labelledby'));
    copy.querySelectorAll('img').forEach((img) => { img.alt = ''; });
    track.appendChild(copy);
    const syncStrip = () => {
      const on = !reduced() && !phone;   // phones: a static grid, no marquee (KAN-120)
      strip.classList.toggle('is-animated', on);
    };
    if ('IntersectionObserver' in window) new IntersectionObserver((es) => { strip.classList.toggle('is-offscreen', !es[0].isIntersecting); }).observe(strip);
    if (motionQuery.addEventListener) motionQuery.addEventListener('change', syncStrip);
    else if (motionQuery.addListener) motionQuery.addListener(syncStrip);
    onQuery(phoneQuery, syncStrip);
    syncStrip();
  }

  /* ── One real run: at 900px and up with motion allowed, the panels move into one sticky stage.
     The active step is the one at the viewport's vertical centre, measured from real positions.
     The stage is used only if it fits the viewport below the header; otherwise, on small screens,
     under reduced motion and without JavaScript, each panel stays under its own step. ── */
  const story = document.querySelector('[data-qbh-story]');
  if (story) {
    const stage = story.querySelector('[data-qbh-stage]');
    const holder = stage.querySelector('[data-qbh-stage-panels]');
    const steps = Array.from(story.querySelectorAll('.qbh-step'));
    const panels = steps.map((st) => st.querySelector('[data-panel]'));
    const buttons = Array.from(stage.querySelectorAll('[data-goto]'));
    const wide = window.matchMedia('(min-width: 900px)');
    const header = document.querySelector('.qbh-header');
    const headerH = () => (header ? header.offsetHeight : 0);
    let staged = false, active = -1, ticking = false;
    const setActive = (i) => {
      if (i === active) return; active = i;
      steps.forEach((st, k) => st.classList.toggle('is-active', k === i));
      panels.forEach((p, k) => p.classList.toggle('is-active', k === i));
      buttons.forEach((b, k) => (k === i ? b.setAttribute('aria-current', 'step') : b.removeAttribute('aria-current')));
    };
    const compute = () => {
      ticking = false;
      if (!staged) return;
      // Pinned track: progress through the story's extra height picks the step.
      const r = story.getBoundingClientRect();
      const travel = Math.max(1, story.offsetHeight - (window.innerHeight - headerH()));
      const t = Math.min(0.9999, Math.max(0, (headerH() - r.top) / travel));
      setActive(Math.floor(t * steps.length));
    };
    const onScroll = () => { if (!ticking) { ticking = true; requestAnimationFrame(compute); } };
    const list = story.querySelector('.qbh-steps');
    const content = (el) => Array.from(el.children).reduce((h, c) => h + c.offsetHeight, 0);
    const fits = () => {
      const room = window.innerHeight - headerH() - 48;
      return holder.offsetHeight + 60 <= room && content(list) + 20 * (steps.length - 1) <= room;
    };
    const enter = () => {
      staged = true; active = -1;
      panels.forEach((p) => holder.appendChild(p));
      story.style.setProperty('--qbh-n', String(steps.length));
      stage.hidden = false; story.classList.add('is-staged');
      window.addEventListener('scroll', onScroll, { passive: true });
      compute();
    };
    const leave = () => {
      staged = false; active = -1;
      window.removeEventListener('scroll', onScroll);
      story.classList.remove('is-staged', 'is-compact'); stage.hidden = true;
      panels.forEach((p, k) => { p.classList.remove('is-active'); steps[k].appendChild(p); });
      steps.forEach((st) => st.classList.remove('is-active'));
    };
    const decide = () => {
      const want = wide.matches;
      if (want && !staged) enter();
      if (staged) {
        story.classList.remove('is-compact');
        if (!fits()) story.classList.add('is-compact');
        if (!want || !fits()) leave();
      }
      if (staged) compute();
    };
    buttons.forEach((b, i) => b.addEventListener('click', () => {
      const travel = Math.max(1, story.offsetHeight - (window.innerHeight - headerH()));
      const y = window.scrollY + story.getBoundingClientRect().top - headerH() + travel * (i + 0.5) / steps.length;
      window.scrollTo({ top: Math.max(0, y), behavior: reduced() ? 'auto' : 'smooth' });
      setActive(i);
    }));
    let resizeT = 0;
    window.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(decide, 120); }, { passive: true });
    [motionQuery, wide].forEach((q) => (q.addEventListener ? q.addEventListener('change', decide) : q.addListener && q.addListener(decide)));
    decide();
    // Recompute once fonts and images have settled, since both change step heights
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(decide);
    window.addEventListener('load', decide);
  }

  /* ── Homepage header: border after scrolling; menu toggle below 900px ── */
  const qhHeader = document.querySelector('.qbh-header');
  if (qhHeader) {
    const onScrollH = () => qhHeader.classList.toggle('is-scrolled', window.scrollY > 8);
    window.addEventListener('scroll', onScrollH, { passive: true }); onScrollH();
    const qnav = qhHeader.querySelector('.qbh-nav');
    const qtoggle = qhHeader.querySelector('.qbh-nav-toggle');
    const setOpenH = (open) => {
      qnav.classList.toggle('is-open', open);
      qtoggle.setAttribute('aria-expanded', String(open));
      qtoggle.setAttribute('aria-label', open ? 'Close navigation menu' : 'Open navigation menu');
    };
    qtoggle.addEventListener('click', () => setOpenH(!qnav.classList.contains('is-open')));
    qnav.querySelectorAll('.qbh-link').forEach((l) => l.addEventListener('click', () => setOpenH(false)));
    // Escape closes from anywhere (Safari does not focus a tapped or clicked button, so focus may be outside the nav)
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && qnav.classList.contains('is-open')) { setOpenH(false); qtoggle.focus(); } });
    qnav.addEventListener('focusout', (e) => { if (qnav.classList.contains('is-open') && e.relatedTarget && !qnav.contains(e.relatedTarget)) setOpenH(false); });
    // A tap outside the open menu closes it (no scroll lock: the page behind stays scrollable)
    document.addEventListener('click', (e) => { if (qnav.classList.contains('is-open') && !qnav.contains(e.target)) setOpenH(false); });
  }

  /* ── Sticky nav background after scrolling ── */
  const nav = document.querySelector('.qb-nav');
  if (nav) {
    const onScroll = () => nav.classList.toggle('qb-nav--scrolled', window.scrollY > 40);
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  /* ── In-page links: move focus to the target so keyboard users continue from there ── */
  document.querySelectorAll('a[href^="#"]').forEach((link) => {
    link.addEventListener('click', (e) => {
      const id = link.getAttribute('href').slice(1);
      const target = id && document.getElementById(id);
      if (!target) return;
      e.preventDefault();
      target.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' });
      if (!target.hasAttribute('tabindex') && !target.matches('a[href], button, input, select, textarea')) target.setAttribute('tabindex', '-1');
      target.focus({ preventScroll: true });
      history.replaceState(null, '', '#' + id);
    });
  });

  /* ── Hamburger nav toggle ── */
  const navToggle = document.querySelector('.qb-nav-toggle');
  const navEl = document.querySelector('.qb-nav');
  if (navToggle && navEl) {
    const setOpen = (isOpen) => {
      navEl.classList.toggle('qb-nav-open', isOpen);
      navToggle.setAttribute('aria-expanded', String(isOpen));
      navToggle.setAttribute('aria-label', isOpen ? 'Close navigation menu' : 'Open navigation menu');
      // KAN-120: no scroll lock while the menu is open; Escape, a link, tabbing out or a tap outside closes it
    };
    navToggle.addEventListener('click', () => setOpen(!navEl.classList.contains('qb-nav-open')));
    navEl.querySelectorAll('.qb-nav-link, .qb-cta-btn').forEach((link) => {
      link.addEventListener('click', () => setOpen(false));
    });
    // Keyboard: Escape closes and returns to the button; tabbing out of the menu closes it, so
    // focus never lands on page links hidden behind the open panel
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && navEl.classList.contains('qb-nav-open')) { setOpen(false); navToggle.focus(); }
    });
    navEl.addEventListener('focusout', (e) => {
      if (navEl.classList.contains('qb-nav-open') && e.relatedTarget && !navEl.contains(e.relatedTarget)) setOpen(false);
    });
    document.addEventListener('click', (e) => { if (navEl.classList.contains('qb-nav-open') && !navEl.contains(e.target)) setOpen(false); });
  }

  /* ── Beta form submission (KAN-67 signup states; colours live in src/styles/signup.css) ──
       idle     "Send me the setup guide"
       pending  spinner + "Sending…"; only the button is disabled and a second submit is ignored
       success  check + "Registered", ONLY when the server answers registered:true. Registered is not proof that the
                email arrived: the note below says what happened to the welcome email (unchanged QB-35 wording).
       error    back to the idle label and enabled; what was typed is kept; the message says what to do.
     #form-feedback (role=status, in the form) and #form-status (outside it) are the existing live regions. ── */
  const betaForm = document.getElementById('beta-form');
  // Where sign-ups go, by the host serving this page. Unknown hosts fail closed: the form is
  // disabled, never silently pointed at production. The preview (GitHub Pages) uses staging,
  // whose database and email are separate and which never sends real email.
  const SIGNUP_API = {
    'quarterbackdev.com': '',
    'www.quarterbackdev.com': '',
    'quarterback.velorallc.workers.dev': '',
    'quarterback-staging.velorallc.workers.dev': '',
    'arshad8049.github.io': 'https://quarterback-staging.velorallc.workers.dev',
    'localhost': '',
    '127.0.0.1': '',
  };
  const signupBase = Object.prototype.hasOwnProperty.call(SIGNUP_API, location.hostname) ? SIGNUP_API[location.hostname] : null;
  if (betaForm && signupBase === null) {
    betaForm.querySelectorAll('input, button').forEach((el) => { el.disabled = true; });
    const fb = document.getElementById('form-feedback');
    if (fb) fb.innerHTML = 'This copy of the page can’t take sign-ups. Please use the form on <a href="https://quarterbackdev.com/#beta">quarterbackdev.com</a>.';
  }
  if (betaForm && signupBase !== null) {
    const btn = betaForm.querySelector('button[type="submit"]');
    const label = (btn && btn.querySelector('[data-label]')) || btn;
    const originalText = label.textContent;
    // The privacy note under the button; a retry puts it back in place of the previous error message
    const note0 = document.getElementById('form-feedback');
    const noteHTML = note0 ? note0.innerHTML : '';
    const announce = (msg) => { const status = document.getElementById('form-status'); if (status) status.textContent = msg; };
    const setState = (state, text) => {
      btn.dataset.state = state;
      label.textContent = text;
      if (state === 'pending') btn.setAttribute('aria-busy', 'true'); else btn.removeAttribute('aria-busy');
      btn.disabled = state === 'pending' || state === 'success';
    };
    let pending = false;
    betaForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (pending || btn.dataset.state === 'success') return;   // no duplicate submission
      pending = true;
      const emailVal = betaForm.querySelector('[name="email"]').value.trim();
      const agentVal = (betaForm.querySelector('[name="agent"]') || {}).value || '';
      setState('pending', 'Sending…');
      if (note0) { note0.innerHTML = noteHTML; note0.removeAttribute('data-tone'); }
      announce('Sending…');

      // QB-35: the server says what actually happened (registered; welcome email sent or
      // pending retry; invalid input; rate limited): show exactly that.
      let res = null, data = null;
      try {
        res = await fetch(signupBase + '/api/beta-access', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: emailVal, agent: agentVal.slice(0, 80) }),
        });
        try { data = await res.json(); } catch (_) {}
      } catch (_) {}
      pending = false;

      if (res && res.ok && data && data.registered) {
        const NOTES = {
          sent: 'confirmation email sent',
          simulated: 'saved in the test environment (preview): no email is sent',
          not_sent: 'you are registered; we could not send a confirmation email, and we will contact you directly',
        };
        const note = data.duplicate ? 'you were already on the list'
          : NOTES[data.welcome_email] || 'you are registered; the confirmation email is delayed and will be retried';
        setState('success', 'Registered');
        betaForm.querySelectorAll('input').forEach((el) => { el.readOnly = true; });
        const fb = document.getElementById('form-feedback');
        // The note is shown here; #form-status announces it once, so this copy is not a second live region
        if (fb) { fb.removeAttribute('role'); fb.setAttribute('data-tone', 'done'); fb.textContent = 'Request received: ' + note + '.'; }
        // KAN-67: announce the outcome; #form-status is outside the form, so it survives any change to the form
        const status = document.getElementById('form-status');
        if (status) status.textContent = 'Request received: ' + note + '.';
        return;
      }

      // Recoverable: idle label back, button usable, the typed input untouched. #form-feedback (role=status)
      // announces the message, so #form-status is cleared rather than read twice.
      setState('error', originalText);
      announce('');
      const fb = document.getElementById('form-feedback');
      if (fb) fb.setAttribute('data-tone', 'error');
      if (fb && res && res.status === 400) { fb.textContent = 'Please check the email address (and keep the agent field under 80 characters).'; return; }
      if (fb && res && res.status === 429) { fb.textContent = 'Too many attempts from this network. Please try again in an hour.'; return; }
      // Fallback: show inline message with direct email link, no OS dialog
      if (fb) {
        fb.innerHTML = 'Something went wrong on our end. Email us directly at <a href="mailto:ashaik8.us@gmail.com?subject=QB%20Beta%20Access&body=Email%3A%20' + encodeURIComponent(emailVal) + '">ashaik8.us@gmail.com</a> and we\'ll get you in.';
      }
    });
  }


  /* ── Hero coil (owner decision 2026-11-10): an original generative drawing, no background. A stack of
     halftone-dotted discs (mint rim, blue body, violet base) rides a slow travelling wave, so the discs bunch and spread
     like a coil. Each disc is pre-rendered once; a frame is only drawImage calls.
     KAN-164 owner direction 11494 (supersedes the 11488/11492 one-pass play, the rolling half-ring wave and the route
     pulses): the original loop is back, unchanged in compression, expansion, travelling depth and tempo (0.00055 rad/ms,
     0.2 rad of phase per ring, about 11.4 s a cycle, scale 0.9–1.0). A light seam moves around the curved surface so the
     turn has a visible reference: on each disc the dots inside a narrow band are drawn again, brighter, where the band
     crosses the front of the cylinder, and faint where it passes behind (the next disc then covers it). The band leans a
     little per ring, so the seam reads as a helix turning on an upright cylinder. The bare coil leads (no route overlay;
     the detached three-route diagram was later deleted, owner 11496). It runs while on screen in a visible tab with motion
     allowed; the discreet Pause/Play motion button (aria-pressed) stops and resumes it; under reduced motion or qb-motion-off
     one still frame is drawn and the button is hidden. ── */
  const coil = document.querySelector('[data-qbh-coil]');
  if (coil && coil.getContext) {
    const ctx = coil.getContext('2d');
    const N = 14;
    const toggle = document.querySelector('[data-qbh-motion]');
    let sprites = [], dpr = 1, cw = 0, ch = 0, sw = 0, sh = 0, raf2 = 0, onScreen = true, t0 = 0, builtW = 0, paused = false, held = 2600;
    const lerp = (a, b, k) => a + (b - a) * k;
    const rgb = (a, b, k) => 'rgb(' + a.map((v, i) => Math.round(lerp(v, b[i], k))).join(',') + ')';
    // owner 2026-12-26: Cadence landing colours, subtle. The blue body stays; the rim leans to Cadence mint (--l-mint) and the
    // base to Cadence lavender (--l-lavender). No dotted lines around the coil (owner, later the same day). Every coil colour is
    // on the next line; test/unit/kan67-mono.test.js allowlists exactly that line (the rest use rgb()/rgba() helpers).
    const MINT = [178, 238, 218], SKY = [84, 184, 236], BLUE = [64, 72, 255], VIOLET = [96, 60, 236], DEEP = [40, 12, 150], LAV = [181, 160, 255];
    const rgba = (c, a) => 'rgba(' + c.join(',') + ',' + a.toFixed(3) + ')';
    const build = () => {
      const r = coil.getBoundingClientRect();
      if (!r.width) return false;
      builtW = r.width;
      dpr = Math.min(2, window.devicePixelRatio || 1);
      cw = Math.round(r.width * dpr); ch = Math.round(r.height * dpr);
      coil.width = cw; coil.height = ch;
      sw = Math.round(cw * 0.92); sh = Math.round(sw * 0.6);
      const cell = Math.max(3, Math.round(3.4 * dpr));
      const pc = document.createElement('canvas'); pc.width = pc.height = cell;
      const pg = pc.getContext('2d'); pg.fillStyle = rgba(DEEP, 1); pg.beginPath(); pg.arc(cell / 2, cell / 2, cell * 0.34, 0, Math.PI * 2); pg.fill();
      sprites = [];
      for (let i = 0; i < N; i++) {
        const k = i / (N - 1); // 0 = back layer, 1 = front layer
        const c = document.createElement('canvas'); c.width = sw; c.height = sh;
        const g = c.getContext('2d');
        const lg = g.createLinearGradient(0, 0, 0, sh);
        lg.addColorStop(0, rgb(SKY, MINT, 0.5 + k * 0.5));
        lg.addColorStop(0.16, rgb(BLUE, SKY, 0.3 + k * 0.7));
        lg.addColorStop(0.55, rgb(DEEP, BLUE, 0.2 + k * 0.6));
        lg.addColorStop(1, rgb(DEEP, VIOLET, k));
        g.fillStyle = lg; g.beginPath(); g.ellipse(sw / 2, sh / 2, sw / 2 - 2, sh / 2 - 2, 0, 0, Math.PI * 2); g.fill();
        const hl = g.createRadialGradient(sw / 2, sh * 0.16, 0, sw / 2, sh * 0.16, sw * 0.5);
        hl.addColorStop(0, rgba(MINT, 0.25 + k * 0.5)); hl.addColorStop(1, rgba(MINT, 0));
        g.fillStyle = hl; g.fill();
        g.globalCompositeOperation = 'destination-in'; g.fillStyle = g.createPattern(pc, 'repeat'); g.fillRect(0, 0, sw, sh);
        // Solid rim on top of the dots: mint along the upper edge, lavender-violet along the lower, so every disc reads
        g.globalCompositeOperation = 'source-over';
        const rim = g.createLinearGradient(0, 0, 0, sh);
        rim.addColorStop(0, rgb(SKY, MINT, 0.4 + k * 0.6)); rim.addColorStop(0.5, rgb(BLUE, SKY, k)); rim.addColorStop(1, rgb(VIOLET, LAV, 0.25 + k * 0.35));
        g.strokeStyle = rim; g.lineWidth = Math.max(1.5, 1.6 * dpr);
        g.beginPath(); g.ellipse(sw / 2, sh / 2, sw / 2 - 2, sh / 2 - 2, 0, 0, Math.PI * 2); g.stroke();
        // inner ring: a thin concentric line at 62% that gives each disc a machined face (the play's markers sit on it)
        g.strokeStyle = rgba(MINT, 0.12 + k * 0.22); g.lineWidth = Math.max(1, 0.8 * dpr);
        g.beginPath(); g.ellipse(sw / 2, sh / 2, sw * 0.31, sh * 0.31, 0, 0, Math.PI * 2); g.stroke();
        sprites.push(c);
      }
      return true;
    };
    const SEAM = 0.00031;   // rad/ms: one turn of the seam in about 20 s, slower than the wave so the two read apart
    const draw = (t) => {
      ctx.clearRect(0, 0, cw, ch);
      const travel = ch - sh, cx = cw / 2;
      const ys = [];
      for (let i = 0; i < N; i++) ys.push(travel * (0.5 - 0.5 * Math.cos(t * 0.00055 - i * 0.2)));
      // floor: a soft lavender glow under the stack
      const fy = ch - sh * 0.32, floor = ctx.createRadialGradient(cx, fy, 0, cx, fy, sw * 0.5);
      floor.addColorStop(0, rgba(LAV, 0.16)); floor.addColorStop(1, rgba(LAV, 0));
      ctx.save(); ctx.translate(cx, fy); ctx.scale(1, 0.28); ctx.translate(-cx, -fy); ctx.fillStyle = floor; ctx.fillRect(0, fy - sw * 0.5, cw, sw); ctx.restore();
      for (let i = 0; i < N; i++) {
        const s = 0.9 + 0.1 * Math.sin(t * 0.00055 - i * 0.2);
        const w = sw * s, h = sh * s, x = (cw - w) / 2, y = ys[i] + (sh - h) / 2;
        ctx.drawImage(sprites[i], x, y, w, h);
        // the seam: the same dots again inside a narrow band, lighter where it faces the viewer, faint behind
        const a = t * SEAM + i * 0.07, front = Math.cos(a);
        const bx = cx + (w / 2 - 4 * dpr) * Math.sin(a), bw = Math.max(6, w * 0.07 * (0.45 + 0.55 * Math.abs(front)));
        ctx.save();
        ctx.beginPath(); ctx.rect(bx - bw / 2, y, bw, h); ctx.clip();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = front > 0 ? 0.25 + 0.6 * front : 0.12 * (1 + front);
        ctx.drawImage(sprites[i], x, y, w, h);
        ctx.restore();
      }
    };
    const loop = (t) => { raf2 = 0; if (!t0) t0 = t - held; held = t - t0; draw(held); if (running()) raf2 = requestAnimationFrame(loop); };
    const still = () => reduced() || document.documentElement.classList.contains('qb-motion-off');
    const running = () => onScreen && !document.hidden && !still() && !paused;
    const start = () => {
      if (!sprites.length && !build()) return;
      if (toggle) toggle.hidden = still();
      if (running()) { if (!raf2) { t0 = 0; raf2 = requestAnimationFrame(loop); } }
      // The still (reduced motion, paused, off screen, hidden tab): the frame where it stopped (the opening frame when still)
      else { if (raf2) cancelAnimationFrame(raf2); raf2 = 0; draw(still() ? 2600 : held); }
    };
    if (toggle) toggle.addEventListener('click', () => {
      paused = !paused;
      toggle.setAttribute('aria-pressed', String(paused));
      toggle.querySelector('[data-qbh-motion-label]').textContent = paused ? 'Play motion' : 'Pause motion';
      start();
    });
    let rs = 0;
    // Rebuild only when the drawing's width changes: a phone's URL bar resizing the window height redraws nothing
    window.addEventListener('resize', () => { clearTimeout(rs); rs = setTimeout(() => { if (coil.getBoundingClientRect().width !== builtW) sprites = []; start(); }, 150); }, { passive: true });
    document.addEventListener('visibilitychange', start);
    if (motionQuery.addEventListener) motionQuery.addEventListener('change', start);
    if ('MutationObserver' in window) new MutationObserver(start).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    if ('IntersectionObserver' in window) new IntersectionObserver((es) => { onScreen = es[0].isIntersecting; start(); }).observe(coil);
    // capture hook (evidence tooling): paint the frame at t ms of the cycle
    window.qbHeroCoil = { at: (t) => { if (raf2) cancelAnimationFrame(raf2); raf2 = 0; if (!sprites.length) build(); held = t; draw(t); }, paused: () => paused };
    start();
  }
})();
