(function () {
  'use strict';

  /* ── Motion: honour prefers-reduced-motion at load AND when it changes mid-session ── */
  const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  // Read .matches only at load and inside its change event. Chromium updates a MediaQueryList's cached
  // state whenever .matches is read, so polling it from a pointer or rAF loop can swallow the change
  // event and leave motion on after the user turns it off.
  let motionReduced = motionQuery.matches;
  const reduced = () => motionReduced;
  // KAN-120 (ruling 10989): on phones the logo strip is a static grid.
  // Read .matches only at load and in its change event, as for motionQuery above.
  // KAN-67 slice 1: touch screens of any width (a >=768px landscape phone or tablet) count as phones here too.
  const phoneQuery = window.matchMedia('(max-width: 767px), (hover: none), (pointer: coarse)');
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
    }, { threshold: 0, rootMargin: '0px 0px -12% 0px' });
    reveals.forEach((el) => obs.observe(el));
  } else {
    reveals.forEach((el) => el.classList.add('qb-visible'));
  }


  /* ── Logo strip (revision 5): a slow right-to-left loop over two identical sets. The second set is
     aria-hidden and inert. A visible Pause button, hover and keyboard focus pause it; it also pauses off
     screen. Under reduced motion (at load or toggled) it stays a static, wrapped row. ── */
  const strip = document.querySelector('[data-qbh-marquee]');
  if (strip) {
    const track = strip.querySelector('.qbh-marquee-track');
    const set = track.querySelector('.qbh-marquee-set');
    const btn = strip.querySelector('[data-qbh-marquee-btn]');
    const copy = set.cloneNode(true);
    copy.setAttribute('aria-hidden', 'true');
    copy.setAttribute('inert', '');
    copy.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
    copy.querySelectorAll('[aria-labelledby]').forEach((el) => el.removeAttribute('aria-labelledby'));
    copy.querySelectorAll('img').forEach((img) => { img.alt = ''; });
    track.appendChild(copy);
    let paused = false;
    const syncStrip = () => {
      const on = !reduced() && !phone;   // phones: a static grid, no marquee (KAN-120)
      strip.classList.toggle('is-animated', on);
      btn.hidden = !on;
    };
    btn.addEventListener('click', () => {
      paused = !paused;
      strip.classList.toggle('is-paused', paused);
      btn.textContent = paused ? 'Play' : 'Pause';
      btn.setAttribute('aria-label', paused ? 'Play the logo strip' : 'Pause the logo strip');
    });
    if ('IntersectionObserver' in window) new IntersectionObserver((es) => { strip.classList.toggle('is-offscreen', !es[0].isIntersecting); }).observe(strip);
    if (motionQuery.addEventListener) motionQuery.addEventListener('change', syncStrip);
    else if (motionQuery.addListener) motionQuery.addListener(syncStrip);
    onQuery(phoneQuery, syncStrip);
    syncStrip();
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
    qnav.querySelectorAll('.qbh-links a').forEach((l) => l.addEventListener('click', () => setOpenH(false)));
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

  /* ── In-page links: move focus to the target so keyboard users continue from there. A target inside a closed
     <details> opens first. Back to top (#top, the page wrapper) leaves no #top in the address bar. ── */
  document.querySelectorAll('a[href^="#"]').forEach((link) => {
    link.addEventListener('click', (e) => {
      const id = link.getAttribute('href').slice(1);
      const target = id && document.getElementById(id);
      if (!target) return;
      e.preventDefault();
      for (let n = target; n; n = n.parentElement) if (n.tagName === 'DETAILS' && !n.open) n.open = true;
      target.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' });
      if (!target.hasAttribute('tabindex') && !target.matches('a[href], button, input, select, textarea')) target.setAttribute('tabindex', '-1');
      target.focus({ preventScroll: true });
      history.replaceState(null, '', id === 'top' ? location.pathname + location.search : '#' + id);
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

  /* ── Beta form submission ──
     KAN-67 slice 1 button states (data-state on the button; the CSS draws them):
       idle     "Send me the setup guide"
       pending  spinner + "Sending…"; the button is disabled and a second submit is ignored (other controls stay usable)
       success  check + "Registered", ONLY when the server answers registered:true. Registered is not proof that the
                email arrived: the note below says what happened to the welcome email (unchanged QB-35 wording).
       error    back to the idle label and enabled; what was typed is kept; the message says what to do.
     #form-feedback (in the form) and #form-status (outside it) are the live regions. ── */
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
      if (note0) note0.innerHTML = noteHTML;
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
        // The note is shown here (the live region announces it once, from #form-status)
        if (fb) { fb.removeAttribute('role'); fb.classList.add('qbx-done'); fb.textContent = 'Request received: ' + note + '.'; }
        // KAN-67: announce the outcome; #form-status is outside the form, so it survives any change to the form
        const status = document.getElementById('form-status');
        if (status) status.textContent = 'Request received: ' + note + '.';
        return;
      }

      setState('error', originalText);
      announce('');
      const fb = document.getElementById('form-feedback');
      if (fb && res && res.status === 400) { fb.textContent = 'Please check the email address (and keep the agent field under 80 characters).'; return; }
      if (fb && res && res.status === 429) { fb.textContent = 'Too many attempts from this network. Please try again in an hour.'; return; }
      // Fallback: show inline message with direct email link, no OS dialog
      if (fb) {
        fb.innerHTML = 'Something went wrong on our end. Email us directly at <a href="mailto:ashaik8.us@gmail.com?subject=QB%20Beta%20Access&body=Email%3A%20' + encodeURIComponent(emailVal) + '">ashaik8.us@gmail.com</a> and we\'ll get you in.';
      }
    });
  }


})();
