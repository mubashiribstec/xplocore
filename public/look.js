/* Runs before the first picture of the page, so a dark page does not flash white while loading. See src/lib/look.ts. */
(function () {
  try {
    var look = localStorage.getItem('xplocore_look');
    if (look === 'DARK' || (look === 'SYSTEM' && matchMedia('(prefers-color-scheme: dark)').matches)) document.documentElement.dataset.mode = 'dark';
  } catch (e) { /* storage switched off: the page starts light */ }
})();
