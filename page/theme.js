// Site theme: default dark, toggle to light, persisted across pages.
// The CSS defines dark variables on :root and light ones under html[data-theme="light"].
(() => {
  const KEY = 'demoengine-theme';
  const root = document.documentElement;
  const stored = (() => {
    try { return localStorage.getItem(KEY); } catch { return null; }
  })();
  if (stored === 'light') root.dataset.theme = 'light';
  else root.dataset.theme = 'dark';

  const apply = (theme) => {
    root.dataset.theme = theme;
    const btn = document.querySelector('.theme');
    if (btn) {
      const next = theme === 'dark' ? 'light' : 'dark';
      btn.textContent = next === 'light' ? 'Light theme' : 'Dark theme';
      btn.setAttribute('aria-label', `Switch to ${next} theme`);
    }
  };
  apply(root.dataset.theme);

  const wire = () => {
    const btn = document.querySelector('.theme');
    if (!btn) return;
    apply(root.dataset.theme);
    btn.addEventListener('click', () => {
      const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem(KEY, next); } catch { /* storage unavailable */ }
      apply(next);
    });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire);
  else wire();
})();
