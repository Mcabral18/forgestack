// Applies the saved theme before the first paint (no flash). A separate file, not inline, so
// the CSP can stay `script-src 'self'`. The value is a UI preference, never a credential.
(function () {
  var theme = 'system';
  try {
    theme = localStorage.getItem('fs-theme') || 'system';
    if (theme !== 'light' && theme !== 'dark') theme = 'system';
  } catch {
    // Storage blocked: follow the system.
  }
  var dark =
    theme === 'dark' ||
    (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
})();
