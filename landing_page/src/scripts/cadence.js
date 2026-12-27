// Homepage Cadence section (owner direction 2026-12-25): the play diagram draws itself once when the section scrolls
// into view, then the flag settles beside the missing requirement (CSS in home.css, Login V2 timing). With reduced
// motion, no IntersectionObserver or no JS, the final state shows and nothing animates.
(function () {
  var sec = document.getElementById('cadence');
  if (!sec || !('IntersectionObserver' in window)) return;
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  sec.classList.add('is-armed');
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      if (!e.isIntersecting) return;
      sec.classList.add('is-in');
      io.unobserve(sec);
    });
  }, { threshold: 0.35 });
  io.observe(sec);
})();
