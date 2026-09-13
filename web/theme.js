// Runs before CSS/first paint; preference belongs to the whole app, not a content page.
(() => {
  const key = 'otaku-life-theme-v1', choices = ['system', 'light', 'dark'];
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const read = () => { try { const saved = localStorage.getItem(key); return choices.includes(saved) ? saved : 'system'; } catch { return 'system'; } };
  let preference = read();
  const apply = () => {
    const resolved = preference === 'system' ? (media.matches ? 'dark' : 'light') : preference;
    document.documentElement.dataset.theme = resolved;
    document.documentElement.dataset.themePreference = preference;
    document.querySelectorAll('[data-theme-select]').forEach(select => { select.value = preference; });
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', resolved === 'dark' ? '#0c1320' : '#f4f6fa');
  };
  apply();
  document.addEventListener('DOMContentLoaded', apply, { once: true });
  document.addEventListener('change', event => {
    if (!event.target.matches('[data-theme-select]') || !choices.includes(event.target.value)) return;
    preference = event.target.value;
    try { localStorage.setItem(key, preference); } catch { /* Current-tab theme still works when storage is unavailable. */ }
    apply();
  });
  media.addEventListener('change', () => { if (preference === 'system') apply(); });
  window.addEventListener('storage', event => { if (event.key === key || event.key === null) { preference = read(); apply(); } });
})();
