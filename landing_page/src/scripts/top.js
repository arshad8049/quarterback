/* KAN-67 v2: Back to top (footer, both pages). The link is a real #top link (the page wrapper, tabindex="-1"),
   so it works without JavaScript. Here: smooth scroll only when reduced motion is not requested, focus moves to
   #top so the next Tab starts at the header again, and no #top is left in the address bar. */
(function () {
  'use strict';
  const top = document.getElementById('top');
  if (!top) return;
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let reduced = motion.matches;
  const onChange = (e) => { reduced = e.matches; };
  if (motion.addEventListener) motion.addEventListener('change', onChange); else if (motion.addListener) motion.addListener(onChange);
  document.querySelectorAll('a[href="#top"]').forEach((link) => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      top.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
      top.focus({ preventScroll: true });
      history.replaceState(null, '', location.pathname + location.search);
    });
  });
})();
