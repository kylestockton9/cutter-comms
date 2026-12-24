/* PACE communications plan: editable table, autosave, CSV / printable sheet export. */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);

  // Warning that has to be dismissed before the page can be used. It shows on every load,
  // and again if the browser brings the page back from its back/forward cache.
  function warn() {
    const d = $('caution');
    if (!d || typeof d.showModal !== 'function' || d.open) return;
    d.showModal();
    d.querySelector('.ok').focus();
  }
  document.querySelectorAll('#caution button').forEach(b => b.addEventListener('click', () => $('caution').close()));
  window.addEventListener('pageshow', e => { if (e.persisted) warn(); });
  warn();

  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const COLS = ['net', 'p', 'a', 'c', 'e', 'rem'];
  const HEAD = ['Net or purpose', 'Primary', 'Alternate', 'Contingency', 'Emergency', 'Remarks'];
  const COMMON = ['Command and control', 'Tactical and operations', 'Boat operations', 'Air to surface', 'Distress and safety', 'Data and message traffic'];
  const blank = () => ({ net: '', p: '', a: '', c: '', e: '', rem: '' });
  const KEY = 'cc.pace';

  let plan = { meta: {}, rows: [] };
  try { const s = JSON.parse(localStorage.getItem(KEY) || 'null'); if (s && Array.isArray(s.rows)) plan = s; } catch (e) { /* start blank */ }
  if (!plan.rows.length) plan.rows = Array.from({ length: 6 }, blank);
  plan.meta = plan.meta || {};

  let saveT;
  function save() {
    clearTimeout(saveT);
    saveT = setTimeout(() => {
      try { localStorage.setItem(KEY, JSON.stringify(plan)); $('saved').textContent = 'Saved in this browser'; }
      catch (e) { $('saved').textContent = 'Could not save in this browser'; }
    }, 250);
  }

  function renderRows() {
    $('rows').innerHTML = plan.rows.map((r, i) => '<tr>' + COLS.map((c, j) =>
      `<td class="${c}"><textarea data-i="${i}" data-c="${c}" aria-label="${HEAD[j]}, row ${i + 1}" placeholder="${c === 'net' ? 'Net name' : ''}">${esc(r[c])}</textarea></td>`).join('') +
      `<td><button class="del" type="button" data-del="${i}" aria-label="Remove row ${i + 1}" title="Remove row">✕</button></td></tr>`).join('');
  }
  function renderMeta() { document.querySelectorAll('[data-meta]').forEach(el => { el.value = plan.meta[el.dataset.meta] || ''; }); }

  $('rows').addEventListener('input', e => { const t = e.target; if (t.dataset.c) { plan.rows[+t.dataset.i][t.dataset.c] = t.value; save(); } });
  $('rows').addEventListener('click', e => {
    const b = e.target.closest('[data-del]'); if (!b) return;
    const r = plan.rows[+b.dataset.del];
    if (COLS.some(c => r[c].trim()) && !confirm('Remove this row and everything typed in it?')) return;
    plan.rows.splice(+b.dataset.del, 1); if (!plan.rows.length) plan.rows.push(blank());
    renderRows(); save();
  });
  document.querySelectorAll('[data-meta]').forEach(el => el.addEventListener('input', () => { plan.meta[el.dataset.meta] = el.value; save(); }));
  $('add').addEventListener('click', () => { plan.rows.push(blank()); renderRows(); save(); const t = $('rows').querySelectorAll('tr:last-child textarea')[0]; if (t) t.focus(); });
  $('common').addEventListener('click', () => {
    const have = new Set(plan.rows.map(r => r.net.trim().toLowerCase()));
    for (const name of COMMON) {
      if (have.has(name.toLowerCase())) continue;
      const empty = plan.rows.find(r => !COLS.some(c => r[c].trim()));
      if (empty) empty.net = name; else plan.rows.push(Object.assign(blank(), { net: name }));
    }
    renderRows(); save();
  });
  $('clear').addEventListener('click', () => {
    if (!confirm("Clear the whole plan? This can't be undone.")) return;
    plan = { meta: {}, rows: Array.from({ length: 6 }, blank) }; renderRows(); renderMeta(); save();
  });

  // ---------- Export ----------
  const filled = () => plan.rows.filter(r => COLS.some(c => r[c].trim()));
  const stamp = () => { const d = new Date(), p = n => String(n).padStart(2, '0'); return d.getUTCFullYear() + p(d.getUTCMonth() + 1) + p(d.getUTCDate()) + '-' + p(d.getUTCHours()) + p(d.getUTCMinutes()) + 'Z'; };
  const fileBase = () => 'PACE-plan-' + ((plan.meta.unit || '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'cutter') + '-' + stamp();
  function download(name, text, type) {
    const a = document.createElement('a'), url = URL.createObjectURL(new Blob([text], { type }));
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  function csv() {
    // Quote every cell; neutralise leading = + - @ so a spreadsheet never runs a cell as a formula.
    const q = v => { let s = String(v == null ? '' : v).replace(/\r?\n/g, '\n'); if (/^[=+\-@\t]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
    const m = plan.meta, L = [];
    if (m.mark) L.push([q(m.mark)]);
    L.push([q('COMMUNICATIONS PLAN (PACE)')]);
    for (const [k, label] of [['unit', 'Unit or cutter'], ['op', 'Operation or mission'], ['from', 'Effective from'], ['to', 'Effective to'], ['by', 'Prepared by']]) L.push([q(label), q(m[k] || '')]);
    L.push([]); L.push(HEAD.map(q));
    for (const r of filled()) L.push(COLS.map(c => q(r[c])));
    L.push([]); L.push([q('Lost-comms procedure'), q(m.lost || '')]); L.push([q('Schedules and notes'), q(m.notes || '')]);
    if (m.mark) L.push([q(m.mark)]);
    return '﻿' + L.map(r => r.join(',')).join('\r\n') + '\r\n';
  }
  function sheet() {
    const m = plan.meta, rows = filled(), nl = s => esc(s).replace(/\n/g, '<br>');
    const body = rows.length ? rows.map(r => '<tr>' + COLS.map(c => `<td class="${c}">${nl(r[c])}</td>`).join('') + '</tr>').join('')
      : Array.from({ length: 6 }, () => '<tr class="blank">' + COLS.map(() => '<td></td>').join('') + '</tr>').join('');
    const mark = m.mark ? `<div class="mark">${esc(m.mark)}</div>` : '';
    const field = (l, v) => `<div><span>${l}</span><b>${esc(v || '')}&nbsp;</b></div>`;
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>PACE plan${m.unit ? ' — ' + esc(m.unit) : ''}</title>
<style>
@page { size: landscape; margin: 12mm; }
* { box-sizing: border-box; }
body { font: 12.5px/1.4 "Segoe UI", system-ui, Arial, sans-serif; color: #0b1a2c; margin: 24px; }
.mark { text-align: center; font-weight: 700; letter-spacing: .08em; margin: 4px 0; }
.top { display: flex; align-items: center; gap: 12px; border-bottom: 3px solid #0b1a2c; padding-bottom: 8px; margin-bottom: 10px; }
.stripe { display: flex; gap: 3px; transform: skewX(-26deg); height: 30px; }
.stripe i { display: block; height: 100%; } .stripe i:nth-child(1) { width: 12px; background: #ff5a36; } .stripe i:nth-child(2) { width: 4px; background: #9aa7b6; } .stripe i:nth-child(3) { width: 5px; background: #2f6fd6; }
h1 { font-size: 20px; margin: 0; letter-spacing: .02em; }
.meta { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; margin-bottom: 12px; }
.meta div { border: 1px solid #9aa7b6; border-radius: 4px; padding: 4px 8px; min-height: 40px; }
.meta span { display: block; font-size: 9.5px; text-transform: uppercase; letter-spacing: .1em; color: #51627a; }
table { width: 100%; border-collapse: collapse; table-layout: fixed; }
th, td { border: 1px solid #51627a; padding: 6px 8px; vertical-align: top; text-align: left; word-wrap: break-word; }
th { font-size: 11px; text-transform: uppercase; letter-spacing: .08em; color: #fff; background: #0b1a2c; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
th.p { background: #17633a; } th.a { background: #17557e; } th.c { background: #8a6400; } th.e { background: #9b2222; }
td.net { font-weight: 700; background: #eef2f7; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
tr.blank td { height: 54px; }
tr { break-inside: avoid; }
.notes { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 12px; }
.notes div { border: 1px solid #51627a; padding: 6px 8px; min-height: 80px; break-inside: avoid; }
.notes span { display: block; font-size: 9.5px; text-transform: uppercase; letter-spacing: .1em; color: #51627a; margin-bottom: 3px; }
.foot { margin-top: 8px; font-size: 10px; color: #51627a; display: flex; justify-content: space-between; }
</style></head><body>
${mark}
<div class="top"><div class="stripe"><i></i><i></i><i></i></div><h1>Communications Plan — PACE</h1></div>
<div class="meta">${field('Unit or cutter', m.unit)}${field('Operation or mission', m.op)}${field('Effective from', m.from)}${field('Effective to', m.to)}${field('Prepared by', m.by)}</div>
<table><colgroup><col style="width:15%"><col style="width:18%"><col style="width:18%"><col style="width:18%"><col style="width:18%"><col style="width:13%"></colgroup>
<thead><tr><th>Net or purpose</th><th class="p">P — Primary</th><th class="a">A — Alternate</th><th class="c">C — Contingency</th><th class="e">E — Emergency</th><th>Remarks</th></tr></thead>
<tbody>${body}</tbody></table>
<div class="notes"><div><span>Lost-comms procedure</span>${nl(m.lost || '')}</div><div><span>Schedules and notes</span>${nl(m.notes || '')}</div></div>
<div class="foot"><span>Generated ${new Date().toISOString().slice(0, 16).replace('T', ' ')}Z</span><span>Unofficial planning form</span></div>
${mark}
</body></html>`;
  }
  $('dlCsv').addEventListener('click', () => download(fileBase() + '.csv', csv(), 'text/csv;charset=utf-8'));
  $('dlHtml').addEventListener('click', () => download(fileBase() + '.html', sheet(), 'text/html;charset=utf-8'));
  // The desktop app has no print preview, so it writes a PDF and opens that.
  const desktop = window.ccDesktop && typeof window.ccDesktop.savePdf === 'function';
  if (desktop) $('print').textContent = 'Save as a PDF and open it';
  $('print').addEventListener('click', () => {
    if (desktop) {
      $('saved').textContent = 'Making the PDF…';
      window.ccDesktop.savePdf(sheet(), fileBase()).then(
        r => { $('saved').textContent = r && r.saved ? 'PDF saved: ' + r.saved : 'PDF not saved'; },
        () => { $('saved').textContent = 'Could not make the PDF'; });
      return;
    }
    const old = $('printFrame'); if (old) old.remove();
    const f = document.createElement('iframe');
    f.id = 'printFrame'; f.setAttribute('aria-hidden', 'true');
    f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
    f.onload = () => { try { f.contentWindow.focus(); f.contentWindow.print(); } catch (e) { download(fileBase() + '.html', sheet(), 'text/html;charset=utf-8'); } };
    f.srcdoc = sheet(); document.body.appendChild(f);
  });
  window.PACE_TEST = { csv, sheet };

  renderRows(); renderMeta();
})();
