/* KAN-164 11488: the phone finding view inside the story (#cadence), under 768px in the flow read.
   - The finding plane moves to the top of the stack (CSS order does the same without JavaScript), so the visual and the reading
     order agree: the finding, Request / Patch / Fix, Send to myself, then "Show the full example".
   - Request / Patch / Fix is a tablist (roving tabindex, arrow keys, Home, End). Without JavaScript all three panels show.
   - "Show the full example" reveals the other five steps. A link to a step that is collapsed (#cbp-s1 … #cbp-s6) expands it.
   - Send to myself: on the user's tap, the native share sheet with this page's own address ending #ai-review (the preview
     shares the preview, production the public homepage). Cancelling leaves everything as it was. Nothing here claims the
     link was delivered, collects an address or assumes devices sync. Copy link and a selectable field are the fallback.
   No network, no timers, no storage. Desktop (768px and up) and the 3D view never see any of this. */
(function () {
  'use strict';
  const TITLE = 'Cadence · AI review example';
  const api = {
    // the address to share: this page, whatever host serves it, at the finding
    shareUrl: (loc) => loc.origin + loc.pathname + '#ai-review',
    // 'shared' | 'cancelled' | 'failed' | 'unavailable'; never says the link arrived anywhere
    async share(nav, url) {
      if (!nav || typeof nav.share !== 'function') return 'unavailable';
      try { await nav.share({ title: TITLE, url }); return 'shared'; } catch (e) { return e && e.name === 'AbortError' ? 'cancelled' : 'failed'; }
    },
    async copy(nav, url) {
      try {
        if (!nav || !nav.clipboard || typeof nav.clipboard.writeText !== 'function') return 'failed';
        await nav.clipboard.writeText(url);
        return 'copied';
      } catch (e) { return 'failed'; }
    },
    // the status line for each outcome ('' = say nothing)
    message: (r) => ({ copied: 'Link copied.', failed: 'Select the link above and copy it.' }[r] || ''),
  };
  window.qbCadenceFinding = api;

  const root = document.querySelector('[data-cadence-story]');
  const mob = root && root.querySelector('[data-cbp-mob]');
  if (!mob || !window.matchMedia) return;
  const stack = root.querySelector('.cbp-stack'), find = root.querySelector('.cbp-p-find');
  const home = find.nextElementSibling;           // where the plane goes back to at 768px and up
  const phone = window.matchMedia('(max-width: 767px)');

  /* ── Request / Patch / Fix ── */
  const tablist = mob.querySelector('[data-cbp-tabs]');
  const tabs = Array.from(tablist.querySelectorAll('[data-cbp-tab]'));
  const pans = tabs.map((t) => mob.querySelector(`[data-cbp-pan="${t.dataset.cbpTab}"]`));
  tablist.setAttribute('role', 'tablist');
  tablist.setAttribute('aria-label', 'Where C3 comes from');
  tabs.forEach((t, i) => {
    t.setAttribute('role', 'tab');
    t.setAttribute('aria-controls', pans[i].id);
    pans[i].setAttribute('role', 'tabpanel');
    pans[i].setAttribute('aria-labelledby', t.id);
    pans[i].tabIndex = 0;
  });
  function select(n, focus) {
    tabs.forEach((t, i) => {
      const on = i === n;
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
      pans[i].hidden = !on;
    });
    if (focus) tabs[n].focus();
  }
  tabs.forEach((t, i) => t.addEventListener('click', () => select(i, false)));
  tablist.addEventListener('keydown', (e) => {
    const i = tabs.indexOf(document.activeElement);
    if (i < 0) return;
    const n = { ArrowRight: (i + 1) % tabs.length, ArrowLeft: (i + tabs.length - 1) % tabs.length, Home: 0, End: tabs.length - 1 }[e.key];
    if (n == null) return;
    e.preventDefault();
    select(n, true);
  });
  tablist.hidden = false;
  mob.classList.add('is-tabbed');
  select(1, false);   // Patch first: the lines the finding is about

  /* ── Send to myself / Copy link ── */
  const shareBtn = mob.querySelector('[data-cbp-share]'), copyBtn = mob.querySelector('[data-cbp-copy]');
  const field = mob.querySelector('[data-cbp-url]'), status = mob.querySelector('[data-cbp-send-st]');
  const head = mob.querySelector('[data-cbp-send-h]');
  const url = api.shareUrl(location);
  field.value = url;
  const say = (r) => { status.textContent = api.message(r); if (r === 'failed') { field.focus(); field.select(); } };
  if (typeof navigator.share === 'function') { shareBtn.hidden = false; head.hidden = true; }
  copyBtn.hidden = false;
  shareBtn.addEventListener('click', async () => {
    status.textContent = '';
    const r = await api.share(navigator, url);
    if (r === 'failed' || r === 'unavailable') say('failed');     // cancelled or shared: stay in place, say nothing
  });
  copyBtn.addEventListener('click', async () => { say(await api.copy(navigator, url)); });
  field.addEventListener('focus', () => field.select());

  /* ── The rest of the example, on request ── */
  const more = mob.querySelector('[data-cbp-more]');
  let open = false;
  function setOpen(v) {
    open = v;
    more.setAttribute('aria-expanded', v ? 'true' : 'false');
    more.textContent = v ? 'Hide the full example' : 'Show the full example';
    root.classList.toggle('is-short', phone.matches && !root.classList.contains('is-3d') && !v);
  }
  more.addEventListener('click', () => setOpen(!open));
  // a link to a step that is collapsed opens the example and goes there
  function reveal() {
    const id = location.hash.slice(1);
    const el = id && document.getElementById(id);
    if (!el || !root.contains(el) || find.contains(el) || !root.classList.contains('is-short')) return;
    setOpen(true);
    el.scrollIntoView({ block: 'start' });
  }

  /* ── Phone or not ── */
  function apply() {
    const on = phone.matches && !root.classList.contains('is-3d');
    if (on && stack.firstElementChild !== find) stack.insertBefore(find, stack.firstElementChild);
    if (!on && find.nextElementSibling !== home) stack.insertBefore(find, home);
    more.hidden = !on;
    setOpen(open);
    if (on) reveal();
  }
  (phone.addEventListener ? phone.addEventListener('change', apply) : phone.addListener(apply));
  window.addEventListener('hashchange', reveal);
  apply();
})();

/* KAN-164 owner direction 11496: cause and effect inside the actual code example. Selecting a requirement in the contract
   (click, Enter or Space on its row) lights the exact lines it is about: C1 → line 13, C2 → line 14 (blue); C3 → the
   return object, lines 17–19 of revision A, and its missing field (amber); then revision B's added line 19 fills the gap
   (mint) without implying a test pass or approval. In the 3D view the selection jumps to that requirement's comparison
   beat instead (the scroll-driven scene already draws the connector). Rows get button semantics only when this script
   runs; without JavaScript the contract is plain text with its per-row results. */
(function () {
  'use strict';
  const root = document.querySelector('[data-cadence-story]');
  if (!root) return;
  const rows = Array.from(root.querySelectorAll('.cbp-contract .cbp-row'));
  const diff = root.querySelector('.cbp-diff'), revB = root.querySelector('.cbp-retcode');
  if (!rows.length || !diff) return;
  const BEAT = { 1: 0.48, 2: 0.52, 3: 0.62 };
  const LINES = { 1: ['13'], 2: ['14'], 3: ['17', '18', '19'] };
  const motionOK = () => !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) && !document.documentElement.classList.contains('qb-motion-off');
  const clear = () => {
    root.querySelectorAll('.is-sel-a, .is-sel-b, .is-sel-c').forEach((e) => e.classList.remove('is-sel-a', 'is-sel-b', 'is-sel-c'));
    rows.forEach((r) => r.setAttribute('aria-pressed', 'false'));
  };
  const select = (row) => {
    const c = row.dataset.c, was = row.getAttribute('aria-pressed') === 'true';
    const api = window.qbCadenceStory;
    if (api && api.mode() === '3d') { api.go(BEAT[c]); return; }
    clear();
    if (was) return;
    row.setAttribute('aria-pressed', 'true');
    const cls = c === '3' ? 'is-sel-a' : 'is-sel-c';
    LINES[c].forEach((n) => { const ln = diff.querySelector('.cbp-ln[data-line="' + n + '"]'); if (ln) ln.classList.add(cls); });
    // revision B fills the gap: amber, then mint after a beat (a CSS animation; immediate under reduced motion)
    if (c === '3' && revB) { const gap = revB.querySelector('.cbp-ins'); if (gap) gap.classList.add('is-sel-b'); }
    const first = diff.querySelector('.' + cls);
    if (first && first.scrollIntoView) { const r = first.getBoundingClientRect(); if (r.top < 80 || r.bottom > window.innerHeight) first.scrollIntoView({ block: 'center', behavior: motionOK() ? 'smooth' : 'auto' }); }
  };
  rows.forEach((row) => {
    row.setAttribute('role', 'button');
    row.setAttribute('tabindex', '0');
    row.setAttribute('aria-pressed', 'false');
    row.setAttribute('aria-label', (row.querySelector('.cbp-id') || {}).textContent + ': ' + (row.querySelector('.cbp-txt') || {}).textContent + ' Show the lines it is about.');
    row.classList.add('is-selectable');
    row.addEventListener('click', () => select(row));
    row.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(row); } });
  });
  window.qbCadenceSelect = { select: (c) => { const r = rows.find((x) => x.dataset.c === String(c)); if (r) select(r); }, clear };
})();

