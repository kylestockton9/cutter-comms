/* Animated side view for the VHF / UHF pages: the curve of the earth between the
 * two antennas and whether the signal clears it. Distances are to scale; heights are
 * exaggerated so the curve is visible.
 * window.LOSScene.update({ D, xmax (nm), h1, h2 (m), aeKm, grade, lossDb, hz1, hz (nm),
 *   far: 'tower'|'ship'|'boat'|'helo'|'plane', duct, f })
 */
(function () {
  'use strict';
  const cv = document.getElementById('scene');
  if (!cv) return;
  const ctx = cv.getContext('2d'), NM = 1.852;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Page colours come from the stylesheet; PIC holds the sky, sea and paint, by day and by night.
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const PICS = {
    day: { skyTop: '#C3DBED', skyLow: '#EEF5FA', sea: '#2F6690', seaEdge: '#0B3A66', seaText: '#FFFFFF', white: '#FFFFFF', deck: '#A3B0BC', stack: '#7F8E9C', line: '#5A6772', shore: '#8C9A86', blue: '#0B3A66',
      halo: 'rgba(255,255,255,.85)', shadow: 'rgba(20,33,46,.16)', sight: 'rgba(20,33,46,.45)', bounce: 'rgba(20,33,46,.5)', duct: 'rgba(168,106,0,.3)' },
    night: { skyTop: '#0A121C', skyLow: '#1C3046', sea: '#0F2C47', seaEdge: '#4A7BA8', seaText: '#C6D3DF', white: '#D3DAE0', deck: '#8593A0', stack: '#66747F', line: '#94A3B0', shore: '#3B4A48', blue: '#0B3A66',
      halo: 'rgba(10,18,28,.85)', shadow: 'rgba(0,0,0,.4)', sight: 'rgba(220,227,233,.45)', bounce: 'rgba(220,227,233,.4)', duct: 'rgba(224,169,58,.25)' }
  };
  let INK, STRIPE, COL, PIC;
  function colours() {
    PIC = document.documentElement.getAttribute('data-theme') === 'night' ? PICS.night : PICS.day;
    INK = css('--text'); STRIPE = css('--stripe');
    COL = { good: css('--signal'), fair: css('--warn-ink'), poor: css('--poor'), closed: css('--bad') };
  }
  colours();
  const FACE = 'Bahnschrift, "DIN Alternate", "Roboto Condensed", "Arial Narrow", sans-serif';
  let W = 0, H = 0, st = null, M = null, path = null;

  function resize() {
    const r = cv.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = Math.max(280, r.width); H = Math.max(220, r.height);
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    build(); if (reduced) draw(0);
  }

  // Real-unit geometry -> screen. x in km, heights in m; surface drops away from the ship.
  function build() {
    path = null; M = null;
    if (!st) return;
    const ae = st.aeKm * 1000, Dk = st.D * NM, xk = st.xmax * NM;
    const surf = x => -(x * 1000) * (x * 1000) / (2 * ae);
    const yB = surf(Dk) + st.h2, top = Math.max(st.h1, yB, 10), bot = surf(xk);
    const span = (top - bot) || 1, y1 = top + span * .28, y0 = bot - span * .1;
    const L = Math.min(70, W * .1), R = Math.min(46, W * .07), T = 20, B = 44;
    const X = x => L + x / xk * (W - L - R), Y = y => T + (y1 - y) / (y1 - y0) * (H - T - B);
    const A = { x: X(0), y: Y(st.h1) }, Bp = { x: X(Dk), y: Y(yB) };
    const d1 = Math.sqrt(2 * st.aeKm * st.h1 / 1000), d2 = Math.sqrt(2 * st.aeKm * st.h2 / 1000);
    const clear = Dk <= d1 + d2;
    M = { X, Y, surf, A, Bp, Dk, xk, d1, d2, clear, L, R, T, B };
    const pts = [];
    if (clear) { for (let i = 0; i <= 40; i++) pts.push({ x: A.x + (Bp.x - A.x) * i / 40, y: A.y + (Bp.y - A.y) * i / 40, w: 0 }); }
    else {
      const t1 = { x: X(d1), y: Y(surf(d1)) }, x2 = Dk - d2;
      for (let i = 0; i <= 20; i++) pts.push({ x: A.x + (t1.x - A.x) * i / 20, y: A.y + (t1.y - A.y) * i / 20, w: 0 });
      for (let i = 1; i <= 30; i++) { const x = d1 + (x2 - d1) * i / 30; pts.push({ x: X(x), y: Y(surf(x)) - 3, w: i / 30 }); }
      const t2 = pts[pts.length - 1];
      for (let i = 1; i <= 16; i++) pts.push({ x: t2.x + (Bp.x - t2.x) * i / 16, y: t2.y + (Bp.y - t2.y) * i / 16, w: 1 });
    }
    let len = 0; const cum = [0];
    for (let i = 1; i < pts.length; i++) { len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y); cum.push(len); }
    path = { pts, cum, len };
  }
  function at(s) {
    const d = s * path.len; let i = 1;
    while (i < path.cum.length - 1 && path.cum[i] < d) i++;
    const a = path.pts[i - 1], b = path.pts[i], f = (d - path.cum[i - 1]) / Math.max(1e-6, path.cum[i] - path.cum[i - 1]);
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, w: a.w + (b.w - a.w) * f };
  }

  function label(text, x, y, colour, align) {
    ctx.font = '600 13px ' + FACE; ctx.textAlign = align || 'left';
    if (align === 'center') { const w = ctx.measureText(text).width / 2 + 6; x = Math.max(w, Math.min(W - w, x)); }   // keep it inside the picture
    ctx.lineWidth = 4; ctx.strokeStyle = PIC.halo; ctx.strokeText(text, x, y);
    ctx.fillStyle = colour; ctx.fillText(text, x, y);
  }
  function ship(x, y, k, dir, mastTo) {
    ctx.save(); ctx.translate(x, y); ctx.scale(k * dir, k);
    ctx.fillStyle = PIC.deck; ctx.fillRect(-58, -38, 92, 16); ctx.fillRect(-12, -54, 42, 16);
    ctx.fillStyle = PIC.stack; ctx.fillRect(-46, -52, 16, 14);
    ctx.fillStyle = PIC.blue; ctx.fillRect(-6, -50, 34, 5);
    const hull = new Path2D(); hull.moveTo(-102, -22); hull.lineTo(110, -26); hull.quadraticCurveTo(100, -6, 84, 10); hull.lineTo(-94, 10); hull.closePath();
    ctx.fillStyle = PIC.white; ctx.fill(hull); ctx.strokeStyle = PIC.line; ctx.lineWidth = 2.5; ctx.stroke(hull);
    ctx.save(); ctx.clip(hull);
    ctx.fillStyle = STRIPE; ctx.beginPath(); ctx.moveTo(60, -28); ctx.lineTo(76, -28); ctx.lineTo(58, 12); ctx.lineTo(42, 12); ctx.fill();
    ctx.fillStyle = PIC.blue; ctx.beginPath(); ctx.moveTo(80, -28); ctx.lineTo(85, -28); ctx.lineTo(67, 12); ctx.lineTo(62, 12); ctx.fill();
    ctx.restore(); ctx.restore();
    ctx.strokeStyle = PIC.line; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x + 3 * dir, y - 50 * k); ctx.lineTo(x + 3 * dir, Math.min(mastTo, y - 62 * k)); ctx.stroke();
  }
  function boat(x, y, k, dir, mastTo) {
    ctx.save(); ctx.translate(x, y); ctx.scale(k * dir, k);
    ctx.fillStyle = '#ff7a3d'; ctx.beginPath(); ctx.moveTo(-40, -10); ctx.lineTo(44, -12); ctx.quadraticCurveTo(40, 0, 30, 6); ctx.lineTo(-36, 6); ctx.closePath(); ctx.fill();
    ctx.fillStyle = PIC.deck; ctx.fillRect(-12, -26, 26, 15); ctx.fillStyle = PIC.blue; ctx.fillRect(-8, -23, 18, 5);
    ctx.restore();
    ctx.strokeStyle = PIC.line; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(x, y - 26 * k); ctx.lineTo(x, Math.min(mastTo, y - 34 * k)); ctx.stroke();
  }
  function tower(x, y, top) {
    ctx.fillStyle = PIC.shore; ctx.beginPath(); ctx.moveTo(x - 60, y + 6); ctx.quadraticCurveTo(x - 6, y - 16, x + 46, y + 6); ctx.fill();
    const t = Math.min(top, y - 34);
    ctx.strokeStyle = PIC.line; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x - 8, y - 4); ctx.lineTo(x, t); ctx.lineTo(x + 8, y - 4); ctx.stroke();
    ctx.lineWidth = 1.1; ctx.beginPath();
    const n = Math.max(3, Math.round((y - t) / 14));
    for (let i = 0; i < n; i++) { const a = y - 4 - (y - 4 - t) * i / n, b = y - 4 - (y - 4 - t) * (i + 1) / n, w0 = 8 * (1 - i / n), w1 = 8 * (1 - (i + 1) / n); ctx.moveTo(x - w0, a); ctx.lineTo(x + w1, b); ctx.moveTo(x + w0, a); ctx.lineTo(x - w1, b); }
    ctx.stroke();
    ctx.fillStyle = STRIPE; ctx.beginPath(); ctx.arc(x, t, 3, 0, 6.3); ctx.fill();
  }
  function plane(x, y, t) {
    ctx.save(); ctx.translate(x, y + Math.sin(t * 1.3) * 1.5);
    ctx.fillStyle = PIC.white; ctx.strokeStyle = PIC.line; ctx.lineWidth = 1; ctx.beginPath(); ctx.ellipse(0, 0, 26, 5, 0, 0, 6.3); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(4, 0); ctx.lineTo(14, 13); ctx.lineTo(4, 13); ctx.lineTo(-8, 0); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(20, -1); ctx.lineTo(28, -13); ctx.lineTo(22, -13); ctx.lineTo(12, -1); ctx.fill(); ctx.stroke();
    ctx.fillStyle = STRIPE; ctx.fillRect(-12, -3, 5, 6);
    ctx.restore();
  }
  function helo(x, y, t) {
    ctx.save(); ctx.translate(x, y + Math.sin(t * 1.6) * 1.5);
    ctx.fillStyle = PIC.white; ctx.strokeStyle = PIC.line; ctx.lineWidth = 1; ctx.beginPath(); ctx.ellipse(-2, 0, 15, 8, 0, 0, 6.3); ctx.fill(); ctx.stroke();
    for (const b of [[8, -3, 26, 4], [31, -11, 3, 10]]) { ctx.fillRect(...b); ctx.strokeRect(...b); }
    ctx.fillStyle = STRIPE; ctx.fillRect(6, -6, 5, 12);
    ctx.fillStyle = PIC.blue; ctx.beginPath(); ctx.ellipse(-9, -1, 5, 4, 0, 0, 6.3); ctx.fill();
    ctx.strokeStyle = PIC.line; ctx.lineWidth = 1.6; const w = reduced ? 26 : 26 * Math.abs(Math.cos(t * 18));
    ctx.beginPath(); ctx.moveTo(-2 - w, -11); ctx.lineTo(-2 + w, -11); ctx.moveTo(-2, -8); ctx.lineTo(-2, -11); ctx.stroke();
    ctx.restore();
  }

  function draw(now) {
    const t = now / 1000;
    const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, PIC.skyTop); g.addColorStop(1, PIC.skyLow);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    if (!st || !M || !path) return;
    const { X, Y, surf, A, Bp, Dk, xk, d1, clear } = M, col = COL[st.grade] || COL.good;

    // Shadow zone: everything below your antenna's line to the horizon, beyond the horizon
    if (d1 < xk) {
      const slope = (surf(d1) - st.h1) / d1;
      ctx.beginPath(); ctx.moveTo(X(d1), Y(surf(d1)));
      ctx.lineTo(X(xk), Y(st.h1 + slope * xk));
      for (let i = 40; i >= 0; i--) { const x = d1 + (xk - d1) * i / 40; ctx.lineTo(X(x), Y(surf(x))); }
      ctx.closePath(); ctx.fillStyle = PIC.shadow; ctx.fill();
      ctx.strokeStyle = PIC.sight; ctx.lineWidth = 1; ctx.setLineDash([5, 6]);
      ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(X(xk), Y(st.h1 + slope * xk)); ctx.stroke(); ctx.setLineDash([]);
    }
    // Duct: a shallow layer that traps the signal against the sea
    if (st.duct) {
      ctx.beginPath();
      for (let i = 0; i <= 60; i++) { const x = xk * i / 60; ctx.lineTo(X(x), Y(surf(x)) - 16); }
      for (let i = 60; i >= 0; i--) { const x = xk * i / 60; ctx.lineTo(X(x), Y(surf(x))); }
      ctx.closePath(); ctx.fillStyle = PIC.duct; ctx.fill();
    }
    // Sea
    ctx.beginPath(); ctx.moveTo(0, H);
    ctx.lineTo(0, Y(surf(0)));
    for (let i = 0; i <= 80; i++) { const x = xk * i / 80; ctx.lineTo(X(x), Y(surf(x))); }
    ctx.lineTo(W, Y(surf(xk))); ctx.lineTo(W, H); ctx.closePath(); ctx.fillStyle = PIC.sea; ctx.fill();
    ctx.strokeStyle = PIC.seaEdge; ctx.lineWidth = 1.5; ctx.beginPath();
    ctx.moveTo(0, Y(surf(0))); for (let i = 0; i <= 80; i++) { const x = xk * i / 80; ctx.lineTo(X(x), Y(surf(x))); } ctx.lineTo(W, Y(surf(xk))); ctx.stroke();

    if (st.duct) label('duct: signal trapped along the surface', 12, H - 30, css('--warn-ink'));
    // Distance ticks and horizon markers
    ctx.font = '13px ' + FACE; ctx.textAlign = 'center'; ctx.fillStyle = PIC.seaText;
    const stepNm = st.xmax > 200 ? 50 : st.xmax > 80 ? 20 : st.xmax > 40 ? 10 : 5;
    for (let d = stepNm; d < st.xmax; d += stepNm) { const x = X(d * NM), y = Y(surf(d * NM)); ctx.fillRect(x - .5, y, 1, 6); ctx.fillText(d + ' nm', x, y + 19); }
    const mark = (nm, text, colour) => {
      if (nm >= st.xmax) return;
      const x = X(nm * NM), y = Y(surf(nm * NM));
      ctx.strokeStyle = colour; ctx.lineWidth = 1.5; ctx.setLineDash([3, 5]); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, M.T + 4); ctx.stroke(); ctx.setLineDash([]);
      if (x + 150 > W) label(text, x - 5, M.T + 14, colour, 'right'); else label(text, x + 5, M.T + 14, colour);
    };
    mark(st.hz, `radio horizon ${st.hz.toFixed(1)} nm`, INK);
    if (d1 < xk * .8) {
      const sx = d1 + (xk - d1) * .72, slope = (surf(d1) - st.h1) / d1;
      label('shadow zone', X(sx), (Y(st.h1 + slope * sx) + Y(surf(sx))) / 2 + 4, INK, 'center');
    }

    // Stations
    const k = Math.max(.26, Math.min(.4, W / 1800)), seaA = Y(surf(0)), seaB = Y(surf(Dk));
    ship(A.x - 4, seaA + 2, k, 1, A.y);
    if (st.far === 'plane') plane(Bp.x, Bp.y, t);
    else if (st.far === 'helo') helo(Bp.x, Bp.y, t);
    else if (st.far === 'tower') tower(Bp.x, seaB + 2, Bp.y);
    else if (st.far === 'boat') boat(Bp.x, seaB + 2, k * 1.1, -1, Bp.y);
    else ship(Bp.x + 4, seaB + 2, k, -1, Bp.y);
    if (st.far === 'plane' || st.far === 'helo') {
      // Sea reflection: second path that makes the signal fade in and out
      const xr = Dk * st.h1 / (st.h1 + st.h2), r = { x: X(xr), y: Y(surf(xr)) };
      if (clear) { ctx.strokeStyle = PIC.bounce; ctx.lineWidth = 1.2; ctx.setLineDash([4, 5]); ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.lineTo(r.x, r.y); ctx.lineTo(Bp.x, Bp.y); ctx.stroke(); ctx.setLineDash([]); }
    }
    ctx.fillStyle = INK;
    ctx.beginPath(); ctx.arc(A.x, A.y, 3.5, 0, 6.3); ctx.fill(); ctx.beginPath(); ctx.arc(Bp.x, Bp.y, 3.5, 0, 6.3); ctx.fill();

    // The signal
    const n = path.pts.length, lossy = Math.min(.85, Math.max(0, st.lossDb) / 45);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.lineWidth = 2.5; ctx.strokeStyle = col;
    for (let i = 1; i < n; i++) {
      ctx.globalAlpha = Math.max(.1, .92 * (1 - lossy * path.pts[i].w));
      ctx.beginPath(); ctx.moveTo(path.pts[i - 1].x, path.pts[i - 1].y); ctx.lineTo(path.pts[i].x, path.pts[i].y); ctx.stroke();
    }
    const count = Math.max(3, Math.round(path.len / 95));
    for (let j = 0; j < count; j++) {
      const s = reduced ? (j + .5) / count : ((t * 80 / path.len) + j / count) % 1, p = at(s), al = Math.max(.08, 1 - lossy * p.w);
      ctx.globalAlpha = al * .35; ctx.fillStyle = col; ctx.beginPath(); ctx.arc(p.x, p.y, 8, 0, 6.3); ctx.fill();
      ctx.globalAlpha = al; ctx.fillStyle = PIC.white; ctx.beginPath(); ctx.arc(p.x, p.y, 3, 0, 6.3); ctx.fill();
    }
    ctx.globalAlpha = 1;
    const mid = path.pts[Math.floor(n / 2)];
    if (clear) label(st.lossDb > 1 ? 'line of sight, but grazing the sea' : 'clear line of sight', mid.x, mid.y - 12, col, 'center');
    else label('a weak signal bends around the curve of the earth', mid.x, mid.y - 14, col, 'center');
    ctx.font = '13px ' + FACE; ctx.textAlign = 'right'; ctx.fillStyle = PIC.seaText;
    ctx.fillText('distances to scale · heights exaggerated', W - 10, H - 8);
  }

  function frame(now) { draw(now); requestAnimationFrame(frame); }
  window.addEventListener('cc-theme', () => { colours(); draw(performance.now()); });
  window.LOSScene = { update(s) { st = s; build(); if (reduced) draw(0); } };
  new ResizeObserver(resize).observe(cv);
  resize();
  if (!reduced) requestAnimationFrame(frame);
})();
