/* Shared navigation bar for every page of the Cutter Comms Toolkit. */
(function () {
  const PAGES = [
    ['index.html', 'Home'],
    ['hf.html', 'HF'],
    ['los.html', 'VHF / UHF'],
    ['satcom.html', 'SATCOM'],
    ['plan.html', 'Comms plan'],
    ['learn.html', 'Learn']
  ];
  const here = (location.pathname.split('/').pop() || 'index.html').toLowerCase();
  const css = document.createElement('style');
  css.textContent = `
    .cc-nav { display: flex; gap: 0 4px; flex-wrap: wrap; align-items: stretch; padding: 0 24px; background: var(--nav, #0B3A66); position: sticky; top: 0; z-index: 1000; font: 15px/1.2 Bahnschrift, "DIN Alternate", "DIN Condensed", "Avenir Next Condensed", "Roboto Condensed", "Arial Narrow", sans-serif; }
    .cc-nav b { align-self: center; color: var(--on-fill, #fff); font-weight: 600; margin-right: 20px; }
    .cc-nav a { color: var(--on-fill, #fff); text-decoration: none; padding: 12px 10px 9px; border-bottom: 3px solid transparent; }
    .cc-nav a:hover { background: var(--nav-hover, #082C4E); }
    .cc-nav a[aria-current="page"] { border-bottom-color: var(--on-fill, #fff); }
    .cc-nav a:focus-visible { outline: 2px solid #fff; outline-offset: -4px; }
    .cc-theme { display: flex; align-self: center; margin: 6px 0 6px auto; border: 1px solid var(--nav-edge, #8FA9C2); border-radius: 2px; }
    .cc-theme button { padding: 4px 10px; border: 0; background: none; color: var(--on-fill, #fff); font: 14px/1.3 Bahnschrift, "DIN Alternate", "DIN Condensed", "Avenir Next Condensed", "Roboto Condensed", "Arial Narrow", sans-serif; cursor: pointer; }
    .cc-theme button:hover { background: var(--nav-hover, #082C4E); }
    .cc-theme button[aria-pressed="true"] { background: var(--nav-on, #fff); color: var(--nav-on-text, #0B3A66); }
    .cc-theme button:focus-visible { position: relative; outline: 2px solid #fff; outline-offset: 2px; }
    @media (max-width: 560px) { .cc-nav { padding: 0 6px; } .cc-theme { margin-right: 10px; } .cc-nav b { display: none; } }
    @media print { .cc-nav { display: none; } }`;
  document.head.appendChild(css);
  const nav = document.createElement('nav');
  nav.className = 'cc-nav';
  nav.setAttribute('aria-label', 'Toolkit pages');
  nav.innerHTML = '<b>Cutter Comms Toolkit</b>' + PAGES.map(([href, name]) =>
    `<a href="${href}"${href === here ? ' aria-current="page"' : ''}>${name}</a>`).join('');
  // Day / Night switch (js/theme.js holds the choice)
  if (window.CC_THEME) {
    const sw = document.createElement('div');
    sw.className = 'cc-theme'; sw.setAttribute('role', 'group'); sw.setAttribute('aria-label', 'Colour theme');
    sw.innerHTML = '<button type="button" data-set="day">Day</button><button type="button" data-set="night">Night</button>';
    const mark = () => sw.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.set === CC_THEME.get())));
    sw.addEventListener('click', e => { const b = e.target.closest('button'); if (b) CC_THEME.set(b.dataset.set); });
    window.addEventListener('cc-theme', mark);
    mark(); nav.appendChild(sw);
  }
  const header = document.querySelector('header');
  if (header) header.parentNode.insertBefore(nav, header); else document.body.prepend(nav);
})();
