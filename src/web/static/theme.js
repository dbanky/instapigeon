// Applied before the page paints, so a picked theme never flashes the other one.
// No stored choice: the system setting decides (see style.css).
(() => {
  try {
    const picked = localStorage.getItem('theme');
    if (picked === 'light' || picked === 'dark') document.documentElement.dataset.theme = picked;
  } catch { /* private mode: the system setting stays in charge */ }
})();
