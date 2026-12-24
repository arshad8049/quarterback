// Runs before first paint so a saved light theme does not flash dark.
(function () {
  try {
    var t = localStorage.getItem('cadence.theme');
    if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
  } catch (e) { /* storage blocked: keep dark */ }
})();
