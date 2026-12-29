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
     halftone-dotted discs (mint rim, blue body, violet base). Each disc is pre-rendered once; a frame is only drawImage calls.
     KAN-164 owner direction 11488 (supersedes the endless travelling wave and the 2026-12-10 always-animating rule): the coil
     draws one football play, then holds. 0–1s the rings fan out and the three markers line up · 1–2.5s the routes weave
     down through the rings with a slight turn of the coil · 2.5–3.5s two routes land with checks, the third stops one ring
     early and its dashed amber target appears · 3.5–4.5s one chalk stroke circles the empty spot.
     Owner 2026-12-29 (after 11490): no Replay button; once the play has landed the coil keeps rolling (a gentle travelling
     wave around the registered pose) and the routes come alive: a pulse of light runs down each route and bursts like a
     small supernova on the two checked endpoints, while the third pulse stops short and fizzles amber at the empty target.
     One rAF loop drives all of it; it pauses while off screen or in a hidden tab and resumes where it was. Under reduced
     motion (at load or toggled) or qb-motion-off only the finished frame is drawn, with no pulses. The route layers are
     SVG in src/home-hero.html, generated for the final fanned pose below (discs evenly spaced over the box); their markup
     is the finished play, so without this script the play still reads. ── */
  const coil = document.querySelector('[data-qbh-coil]');
  if (coil && coil.getContext) {
    const ctx = coil.getContext('2d');
    const N = 14;
    const playEl = document.querySelector('[data-qbh-play]');
    const pop = playEl && playEl.querySelector('[data-qbh-pin-pop]');
    const q = (sel) => (playEl ? Array.from(playEl.querySelectorAll(sel)) : []);
    const routes = q('.qbh-play-r'), marks = q('.qbh-play-m'), ends = q('.qbh-play-end'), ticks = q('.qbh-play-tick');
    const miss = q('.qbh-play-miss'), chalk = q('.qbh-play-chalk'), stub = q('.qbh-play-stub');
    const tracks = q('.qbh-play-track'), fxG = playEl && playEl.querySelector('.qbh-play-fx');
    let sprites = [], dpr = 1, cw = 0, ch = 0, sw = 0, sh = 0, raf2 = 0, onScreen = true, builtW = 0;
    let elapsed = 0, lastT = 0, finished = false;
    const END = 4500;
    const lerp = (a, b, k) => a + (b - a) * k;
    const rgb = (a, b, k) => 'rgb(' + a.map((v, i) => Math.round(lerp(v, b[i], k))).join(',') + ')';
    // owner 2026-12-26: Cadence landing colours, subtle. The blue body stays; the rim leans to Cadence mint (--l-mint) and the
    // base to Cadence lavender (--l-lavender). No dotted lines around the coil (owner, later the same day). Every coil colour is
    // on the next line; test/unit/kan67-mono.test.js allowlists exactly that line (the rest use rgb()/rgba() helpers).
    const MINT = [178, 238, 218], SKY = [84, 184, 236], BLUE = [64, 72, 255], VIOLET = [96, 60, 236], DEEP = [40, 12, 150], LAV = [181, 160, 255];
    const rgba = (c, a) => 'rgba(' + c.join(',') + ',' + a.toFixed(3) + ')';
    const clamp = (v) => Math.max(0, Math.min(1, v));
    const ease = (t) => { t = clamp(t); return t * t * (3 - 2 * t); };
    const outBack = (t) => { t = clamp(t); const c = 1.6; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };
    const span = (t, a, b) => clamp((t - a) / (b - a));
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
    // one frame of the play at time t (ms); t >= END is the held, finished frame the SVG markup was generated for
    const draw = (t) => {
      ctx.clearRect(0, 0, cw, ch);
      const travel = ch - sh, cx = cw / 2;
      const fy = ch - sh * 0.32, floor = ctx.createRadialGradient(cx, fy, 0, cx, fy, sw * 0.5);
      floor.addColorStop(0, rgba(LAV, 0.16)); floor.addColorStop(1, rgba(LAV, 0));
      ctx.save(); ctx.translate(cx, fy); ctx.scale(1, 0.28); ctx.translate(-cx, -fy); ctx.fillStyle = floor; ctx.fillRect(0, fy - sw * 0.5, cw, sw); ctx.restore();
      for (let i = 0; i < N; i++) {
        // 0–1s: the rings fan out from a tight stack at the top, the lower rings a beat later
        const f = ease(span(t, i * 22, 700 + i * 22));
        const y = travel * (i / (N - 1)) * f;
        // 1–2.5s: a slight turn, a lateral sway that runs down the coil and settles to the registered pose
        const turn = Math.sin(Math.PI * span(t, 900, 2500)) * (1 - span(t, 1700, 2500));
        const dx = Math.sin(i * 0.55 - t * 0.004) * 7 * dpr * turn;
        // after the play: the coil keeps rolling, a travelling wave of about half a ring's spacing around the pose
        const roll = t > END ? ease(span(t, END, END + 1400)) * (travel / (N - 1)) * 0.5 * Math.sin((t - END) * 0.0017 - i * 0.48) : 0;
        ctx.drawImage(sprites[i], (cw - sw) / 2 + dx, y + roll, sw, sh);
      }
    };
    // the SVG layers at time t: markers line up, routes draw (each part in its share of 1–2.5s), endpoints, target, chalk
    const svgAt = (t) => {
      marks.forEach((m, k) => { const v = outBack(span(t, 250 + k * 180, 650 + k * 180)); m.style.opacity = clamp(v * 2).toFixed(3); m.style.transformBox = 'fill-box'; m.style.transformOrigin = 'center'; m.style.transform = `scale(${Math.max(0, v).toFixed(3)})`; });
      const rt = span(t, 1000, 2500);
      routes.forEach((r) => {
        const k = +r.dataset.r, t0 = +r.dataset.t0, t1 = +r.dataset.t1;
        const own = clamp((clamp(rt * (1 + k * 0.06) - k * 0.03) - t0) / Math.max(0.0001, t1 - t0));
        // in front of the rings the route draws on; behind them (dashed) it fades in over the same share of time
        if (r.classList.contains('is-back')) r.style.opacity = (0.6 * own).toFixed(3);
        else r.style.strokeDashoffset = (1 - own).toFixed(4);
      });
      ends.forEach((e, k) => { const v = outBack(span(t, 2500 + k * 160, 2900 + k * 160)); e.style.transformBox = 'fill-box'; e.style.transformOrigin = 'center'; e.style.transform = `scale(${Math.max(0, v).toFixed(3)})`; e.style.opacity = clamp(v * 2).toFixed(3); });
      ticks.forEach((k2, k) => { k2.style.strokeDashoffset = (1 - span(t, 2800 + k * 160, 3100 + k * 160)).toFixed(4); });
      stub.forEach((s) => { s.style.opacity = span(t, 2450, 2650).toFixed(3); });
      miss.forEach((m) => { m.style.opacity = span(t, 2900, 3300).toFixed(3); });
      chalk.forEach((c) => { c.style.strokeDashoffset = (1 - ease(span(t, 3500, 4300))).toFixed(4); });
      // the slight turn of the whole drawing, routes included, so the layers stay registered with the discs
      if (pop) pop.style.rotate = (Math.sin(Math.PI * span(t, 900, 2500)) * -2.2).toFixed(3) + 'deg';
    };
    /* The supernova: SVG built once into the empty .qbh-play-fx group (decorative, aria-hidden with its SVG). A comet is a
       copy of a route's full track drawn as one short bright dash that slides along it; a burst is a ring plus eight rays
       that expand and fade at a checked endpoint; the fizzle is an amber ring and falling sparks at the empty target. */
    const NS = 'http://www.w3.org/2000/svg';
    const mk = (tag, cls, attrs, parent) => { const e = document.createElementNS(NS, tag); e.setAttribute('class', cls); for (const k in attrs) e.setAttribute(k, attrs[k]); e.style.opacity = '0'; (parent || fxG).appendChild(e); return e; };
    const fx = { comets: [], bursts: [], fizz: null, built: false };
    const buildFx = () => {
      if (fx.built || !fxG || !tracks.length) return;
      fx.built = true;
      tracks.forEach((tr, k) => { const c = mk('path', 'qbh-play-comet' + (k === 2 ? ' is-short' : ''), { d: tr.getAttribute('d') }); fx.comets.push({ el: c, len: tr.getTotalLength() }); });
      const burstAt = (x, y, cls, rays) => {
        const g = mk('g', cls, {});
        const ring = mk('circle', cls + '-ring', { cx: x, cy: y, r: 8 }, g); ring.style.opacity = '';
        const lines = [];
        for (let i = 0; i < rays; i++) { const l = mk('line', cls + '-ray', {}, g); l.style.opacity = ''; lines.push({ el: l, a: (i / rays) * Math.PI * 2 + 0.2 }); }
        return { g, ring, lines, x: +x, y: +y };
      };
      ends.forEach((e) => { const c = e.querySelector('circle'); fx.bursts.push(burstAt(c.getAttribute('cx'), c.getAttribute('cy'), 'qbh-play-burst', 8)); });
      if (miss[0]) fx.fizz = burstAt(miss[0].getAttribute('cx'), miss[0].getAttribute('cy'), 'qbh-play-fizz', 6);
    };
    const burst = (b, age, size, fall) => {
      const e = clamp(age / 800);
      if (age < 0 || e >= 1) { b.g.style.opacity = '0'; return; }
      const o = 1 - e, k = 1 - Math.pow(1 - e, 3);
      b.g.style.opacity = o.toFixed(3);
      b.ring.setAttribute('r', (8 + size * k).toFixed(2));
      b.lines.forEach(({ el, a }) => {
        const r0 = 10 + size * 0.35 * k, r1 = 13 + size * k, dy = fall * e * e;
        el.setAttribute('x1', (b.x + Math.cos(a) * r0).toFixed(2)); el.setAttribute('y1', (b.y + Math.sin(a) * r0 + dy).toFixed(2));
        el.setAttribute('x2', (b.x + Math.cos(a) * r1).toFixed(2)); el.setAttribute('y2', (b.y + Math.sin(a) * r1 + dy).toFixed(2));
      });
    };
    const CYCLE = 3600, TRAVEL = 1500;
    const fxAt = (t) => {
      buildFx();
      if (!fx.built) return;
      // the landings of the play itself burst once (2.5–3.3s)
      let land = [t - 2500, t - 2660], fizz = t - 2950;
      fx.comets.forEach((c) => { c.el.style.opacity = '0'; });
      if (t > END + 400) {
        const local = (t - END - 400) % CYCLE;
        fx.comets.forEach((c, k) => {
          const p = (local - k * 420) / TRAVEL;
          if (p <= 0 || p >= 1) return;
          const tail = c.len * 0.16, pos = ease(p) * c.len;
          c.el.style.strokeDasharray = tail.toFixed(1) + ' ' + (c.len + tail).toFixed(1);
          c.el.style.strokeDashoffset = (tail - pos).toFixed(1);
          c.el.style.opacity = (Math.min(1, p * 8) * (1 - span(p, 0.9, 1) * 0.6)).toFixed(3);
        });
        const arrive = (k) => local - k * 420 - TRAVEL;
        land = [arrive(0), arrive(1)]; fizz = arrive(2);
      }
      fx.bursts.forEach((b, k) => burst(b, land[k], 36, 0));
      if (fx.fizz) burst(fx.fizz, fizz, 16, 18);
    };
    const fxClear = () => { if (!fx.built) return; fx.comets.forEach((c) => { c.el.style.opacity = '0'; }); fx.bursts.concat(fx.fizz ? [fx.fizz] : []).forEach((b) => { b.g.style.opacity = '0'; }); };
    const finish = () => {
      [...routes, ...marks, ...ends, ...ticks, ...miss, ...chalk, ...stub].forEach((e) => { e.removeAttribute('style'); });
      if (pop) pop.style.removeProperty('rotate');
    };
    const still = () => reduced() || document.documentElement.classList.contains('qb-motion-off');
    const running = () => onScreen && !document.hidden && !still();
    // one frame of everything at elapsed time t: the play until END, then the rolling coil and the pulses
    const frame = (t) => {
      draw(t);
      if (t < END) { finished = false; svgAt(t); } else if (!finished) { finished = true; finish(); }
      fxAt(t);
    };
    const loop = (now) => {
      raf2 = 0;
      elapsed += lastT ? Math.min(64, now - lastT) : 16;
      // keep the clock small on a long visit: the rolling and the pulses repeat every 61.2s (17 x 3.6s)
      if (elapsed > END + 61200 + 400) elapsed -= 61200;
      lastT = now;
      frame(elapsed);
      if (running()) raf2 = requestAnimationFrame(loop); else lastT = 0;
    };
    const start = () => {
      if (!sprites.length && !build()) return;
      if (still()) { if (raf2) cancelAnimationFrame(raf2); raf2 = 0; lastT = 0; draw(END); finish(); finished = true; fxClear(); return; }
      if (running()) { if (!raf2) { lastT = 0; frame(elapsed); raf2 = requestAnimationFrame(loop); } }
      else { if (raf2) cancelAnimationFrame(raf2); raf2 = 0; lastT = 0; frame(elapsed); }
    };
    let rs = 0;
    // Rebuild only when the drawing's width changes: a phone's URL bar resizing the window height redraws nothing
    window.addEventListener('resize', () => { clearTimeout(rs); rs = setTimeout(() => { if (coil.getBoundingClientRect().width !== builtW) sprites = []; start(); }, 150); }, { passive: true });
    document.addEventListener('visibilitychange', start);
    if (motionQuery.addEventListener) motionQuery.addEventListener('change', start);
    if ('MutationObserver' in window) new MutationObserver(start).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    if ('IntersectionObserver' in window) new IntersectionObserver((es) => { onScreen = es[0].isIntersecting; start(); }).observe(coil);
    // capture hook (evidence tooling): paint the frame at t ms and hold it until the next start()
    window.qbHeroPlay = { at: (t) => { elapsed = t; if (raf2) cancelAnimationFrame(raf2); raf2 = 0; if (!sprites.length) build(); frame(elapsed); }, done: () => elapsed >= END, END };
    start();
  }
})();
