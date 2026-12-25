/* Day / Night theme. Loaded in <head> before the stylesheet so the page never flashes the wrong one.
 * A saved choice wins; without one the page follows the system setting. Pages restyle in place:
 * anything drawn with colours read in JavaScript listens for the 'cc-theme' event on window. */
(function () {
  'use strict';
  const KEY = 'cc-theme', root = document.documentElement;
  const dark = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : null;
  let picked = null, printing = false;
  const valid = v => v === 'day' || v === 'night' ? v : null;
  try { picked = valid(localStorage.getItem(KEY)); } catch (e) { /* storage blocked */ }
  const get = () => picked || (dark && dark.matches ? 'night' : 'day');
  function apply() {
    root.setAttribute('data-theme', printing ? 'day' : get());
    window.dispatchEvent(new Event('cc-theme'));
  }
  window.CC_THEME = {
    get,
    set(v) { picked = valid(v); try { localStorage.setItem(KEY, picked); } catch (e) { /* lasts for this page only */ } apply(); }
  };
  apply();
  if (dark && dark.addEventListener) dark.addEventListener('change', () => { if (!picked) apply(); });
  // The system setting can settle after this script has run without a change event; check again once loaded.
  const sync = () => { if (!printing && root.getAttribute('data-theme') !== get()) apply(); };
  document.addEventListener('DOMContentLoaded', sync); window.addEventListener('load', sync);
  window.addEventListener('storage', e => { if (e.key === KEY) { picked = valid(e.newValue); apply(); } });
  // A page brought back from the back/forward cache may have missed a change made on another page.
  window.addEventListener('pageshow', e => { if (!e.persisted) return; try { picked = valid(localStorage.getItem(KEY)) || picked; } catch (err) { /* keep */ } apply(); });
  // Paper always gets the day colours.
  window.addEventListener('beforeprint', () => { printing = true; apply(); });
  window.addEventListener('afterprint', () => { printing = false; apply(); });
})();
