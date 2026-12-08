/*
 * Applies the saved light/dark theme before the first paint, so a light-theme
 * visitor never sees a dark flash. Loaded in <head> without defer; the CSP
 * forbids inline scripts, hence this tiny separate file. The toggle lives in site.js.
 */
// Scripts are on: lay the header out as site.js will leave it, so nothing moves when it runs (no layout shift).
// `js` keeps room for the controls site.js reveals; `has-menu` folds the header into [MENU] on small screens right
// away. If site.js never confirms the menu works (`menu-ready`), the fold is undone at `load`: the header is then
// the plain, script-free one, as before.
(function () {
  var root = document.documentElement;
  root.classList.add('js', 'has-menu');
  window.addEventListener('load', function () {
    if (!root.classList.contains('menu-ready')) root.classList.remove('has-menu');
  });
})();
try {
  if (window.localStorage.getItem('theme') === 'light') document.documentElement.dataset.theme = 'light';
} catch { /* storage blocked: keep the default dark theme */ }
