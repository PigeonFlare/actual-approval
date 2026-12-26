// Runs before first paint so the page never flashes the wrong theme.
(function () {
  var saved = null;
  try { saved = localStorage.getItem('aa-theme'); } catch (e) { /* Storage can be blocked. */ }
  if (saved === 'light' || saved === 'dark') document.documentElement.dataset.theme = saved;
})();
