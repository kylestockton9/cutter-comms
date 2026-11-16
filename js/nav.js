/* Shared navigation bar for every page of the Cutter Comms Toolkit. */
(function () {
  const PAGES = [
    ['index.html', 'Home'],
    ['hf.html', 'HF'],
    ['vhf.html', 'VHF'],
    ['uhf.html', 'UHF LOS'],
    ['satcom.html', 'SATCOM'],
    ['plan.html', 'Comms plan'],
    ['learn.html', 'Learn']
  ];
  const here = (location.pathname.split('/').pop() || 'index.html').toLowerCase();
  const css = document.createElement('style');
  css.textContent = `
    .cc-nav { display: flex; gap: 4px; flex-wrap: wrap; align-items: center; padding: 8px 24px; background: #0a1626; border-bottom: 1px solid #1e3654; position: sticky; top: 0; z-index: 1000; }
    .cc-nav b { color: #8aa0ba; font: 600 11px system-ui, sans-serif; letter-spacing: .14em; text-transform: uppercase; margin-right: 12px; }
    .cc-nav a { color: #e6eef8; text-decoration: none; font: 13px system-ui, -apple-system, "Segoe UI", sans-serif; padding: 6px 12px; border-radius: 8px; border: 1px solid transparent; }
    .cc-nav a:hover { border-color: #35608f; background: #12243c; }
    .cc-nav a[aria-current="page"] { border-color: #5fd4ff; background: #132c47; }
    .cc-nav a:focus-visible { outline: 2px solid #5fd4ff; outline-offset: 1px; }
    @media (max-width: 560px) { .cc-nav { padding: 8px 12px; } .cc-nav b { display: none; } }
    @media print { .cc-nav { display: none; } }`;
  document.head.appendChild(css);
  const nav = document.createElement('nav');
  nav.className = 'cc-nav';
  nav.setAttribute('aria-label', 'Toolkit pages');
  nav.innerHTML = '<b>Cutter Comms Toolkit</b>' + PAGES.map(([href, name]) =>
    `<a href="${href}"${href === here ? ' aria-current="page"' : ''}>${name}</a>`).join('');
  const header = document.querySelector('header');
  if (header) header.parentNode.insertBefore(nav, header); else document.body.prepend(nav);
})();
