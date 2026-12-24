/* Animated side view for the HF page: ship, far station, the D / E / F2 layers
 * and what one frequency does between them. Not to scale.
 * window.HFScene.update({ kind: 'ok'|'weak'|'absorbed'|'escape'|'gw', grade, rel, label,
 *   layer: 'F2'|'E', hops, absorb (dB), dayA, dayB, farShip, dist })
 */
(function () {
  'use strict';
  const cv = document.getElementById('scene');
  if (!cv) return;
  const ctx = cv.getContext('2d');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  // The picture shows the day and night ends of the path, so the sky stays dark and these
  // are lighter versions of the page's status colours, readable on it.
  const COL = { good: '#8CCBFA', fair: '#F2C14E', poor: '#F59A56', closed: '#FF8F82' };
  const FACE = 'Bahnschrift, "DIN Alternate", "Roboto Condensed", "Arial Narrow", sans-serif';
  let W = 0, H = 0, st = null, stars = [], G = null, path = null;

  function resize() {
    const r = cv.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = Math.max(280, r.width); H = Math.max(220, r.height);
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    let seed = 11; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    stars = Array.from({ length: Math.round(W * H / 2400) }, () => ({ x: rnd() * W, y: rnd() * H * .8, r: rnd() * 1.1 + .3, p: rnd() * 6.28 }));
    // Curved earth: big circle whose top sits near the bottom of the canvas
    // sized so both stations stay in view at any canvas width
    const half = W / 2 - Math.min(80, W * .13), sag = Math.min(54, H * .15);
    const Rp = (half * half + sag * sag) / (2 * sag), cx = W / 2, sea = H - 40 - sag, cy = sea + Rp;
    const th = Math.asin(half / Rp);
    const S = sea - 26;                                   // sky height available
    G = { Rp, cx, cy, th, sea, hD: S * .2, hE: S * .34, hF: S * .62, band: S * .13 };
    build();
    if (reduced) draw(0);
  }
  const pt = (theta, h) => ({ x: G.cx + (G.Rp + h) * Math.sin(theta), y: G.cy - (G.Rp + h) * Math.cos(theta) });

  // Build the polyline the signal follows for the current state
  function build() {
    path = null;
    if (!st || !G) return;
    const pts = [], h = st.layer === 'E' ? G.hE : G.hF, a0 = 14;
    const quad = (P0, C, P2, n, from, to) => { for (let i = from; i <= to; i++) { const t = i / n, u = 1 - t; pts.push({ x: u * u * P0.x + 2 * u * t * C.x + t * t * P2.x, y: u * u * P0.y + 2 * u * t * C.y + t * t * P2.y }); } };
    if (st.kind === 'gw') {
      for (let i = 0; i <= 80; i++) { const t = -G.th + 2 * G.th * i / 80; pts.push(pt(t, a0 + Math.sin(i * .9) * 3)); }
    } else {
      const n = st.kind === 'escape' || st.kind === 'absorbed' ? Math.max(1, st.hops) : st.hops, span = 2 * G.th / n;
      const hop = i => {
        const t0 = -G.th + i * span, P0 = pt(t0, a0), P2 = pt(t0 + span, a0), A = pt(t0 + span / 2, h);
        return { P0, P2, A, C: { x: 2 * A.x - (P0.x + P2.x) / 2, y: 2 * A.y - (P0.y + P2.y) / 2 } };
      };
      if (st.kind === 'escape') {
        const k = hop(0), dx = k.C.x - k.P0.x, dy = k.C.y - k.P0.y, len = Math.hypot(dx, dy);
        const far = (k.P0.y + 30) / (-dy / len);            // run on until above the canvas
        for (let i = 0; i <= 60; i++) { const d = far * i / 60, bend = Math.min(1, d / len) * 18; pts.push({ x: k.P0.x + dx / len * d + bend, y: k.P0.y + dy / len * d }); }
      } else if (st.kind === 'absorbed') {
        const k = hop(0); quad(k.P0, k.C, k.P2, 40, 0, 20);
        // keep only the part below the top of the D layer
        const lim = G.Rp + G.hD + 6; let cut = pts.length;
        for (let i = 0; i < pts.length; i++) if (Math.hypot(pts[i].x - G.cx, pts[i].y - G.cy) > lim) { cut = i + 1; break; }
        pts.length = Math.max(4, cut);
      } else {
        for (let i = 0; i < n; i++) { const k = hop(i); quad(k.P0, k.C, k.P2, 36, i ? 1 : 0, 36); }
      }
    }
    let len = 0; const cum = [0];
    for (let i = 1; i < pts.length; i++) { len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y); cum.push(len); }
    path = { pts, cum, len };
  }
  function at(s) {
    const d = s * path.len; let i = 1;
    while (i < path.cum.length - 1 && path.cum[i] < d) i++;
    const a = path.pts[i - 1], b = path.pts[i], f = (d - path.cum[i - 1]) / Math.max(1e-6, path.cum[i] - path.cum[i - 1]);
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
  }

  function ship(x, y, rot, k, dir) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(rot); ctx.scale(k * dir, k);
    ctx.fillStyle = '#dfe6ee'; ctx.fillRect(-58, -38, 92, 16); ctx.fillRect(-12, -54, 42, 16);
    ctx.fillStyle = '#c9d2dc'; ctx.fillRect(-46, -52, 16, 14);
    ctx.fillStyle = '#16304d'; ctx.fillRect(-6, -50, 34, 5);
    ctx.strokeStyle = '#dfe6ee'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(8, -54); ctx.lineTo(8, -96); ctx.stroke();
    ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-4, -74); ctx.lineTo(20, -74); ctx.stroke();
    const hull = new Path2D(); hull.moveTo(-102, -22); hull.lineTo(110, -26); hull.quadraticCurveTo(100, -6, 84, 10); hull.lineTo(-94, 10); hull.closePath();
    ctx.fillStyle = '#f4f7fa'; ctx.fill(hull);
    ctx.save(); ctx.clip(hull);
    ctx.fillStyle = '#D9381E'; ctx.beginPath(); ctx.moveTo(60, -28); ctx.lineTo(76, -28); ctx.lineTo(58, 12); ctx.lineTo(42, 12); ctx.fill();
    ctx.fillStyle = '#0B3A66'; ctx.beginPath(); ctx.moveTo(80, -28); ctx.lineTo(85, -28); ctx.lineTo(67, 12); ctx.lineTo(62, 12); ctx.fill();
    ctx.restore(); ctx.restore();
  }
  function tower(x, y, rot, k) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(rot); ctx.scale(k, k);
    ctx.fillStyle = '#22384f'; ctx.beginPath(); ctx.moveTo(-70, 8); ctx.quadraticCurveTo(-10, -16, 70, 8); ctx.fill();   // shore
    ctx.fillStyle = '#dfe6ee'; ctx.fillRect(-34, -18, 30, 16); ctx.fillStyle = '#16304d'; ctx.fillRect(-29, -13, 8, 6);
    ctx.strokeStyle = '#dfe6ee'; ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.moveTo(10, -4); ctx.lineTo(20, -92); ctx.lineTo(30, -4); ctx.stroke();
    ctx.lineWidth = 1.4; ctx.beginPath();
    for (let i = 0; i < 5; i++) { const y0 = -8 - i * 17, w = 9 - i * 1.7; ctx.moveTo(20 - w, y0); ctx.lineTo(20 + w, y0 - 17 * .55); ctx.moveTo(20 + w, y0); ctx.lineTo(20 - w, y0 - 17 * .55); }
    ctx.stroke();
    ctx.fillStyle = '#D9381E'; ctx.beginPath(); ctx.arc(20, -94, 3, 0, 6.3); ctx.fill();
    ctx.restore();
  }
  function arcBand(h, width, colour, a0, a1) {
    if (a0 <= 0 && a1 <= 0) return;
    const g = ctx.createLinearGradient(0, 0, W, 0);
    g.addColorStop(0, colour.replace('A', a0.toFixed(3))); g.addColorStop(1, colour.replace('A', a1.toFixed(3)));
    ctx.strokeStyle = g; ctx.lineWidth = width; ctx.lineCap = 'butt';
    ctx.beginPath(); ctx.arc(G.cx, G.cy, G.Rp + h, -Math.PI / 2 - G.th * 1.6, -Math.PI / 2 + G.th * 1.6); ctx.stroke();
  }
  function label(text, x, y, colour, align) {
    ctx.font = '600 14px ' + FACE; ctx.textAlign = align || 'left';
    if (align === 'center') { const w = ctx.measureText(text).width / 2 + 6; x = Math.max(w, Math.min(W - w, x)); }   // keep it inside the picture
    ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(8,26,44,.85)'; ctx.strokeText(text, x, y);
    ctx.fillStyle = colour; ctx.fillText(text, x, y);
  }

  function draw(now) {
    if (!G) return;
    const t = now / 1000, dA = st && st.dayA ? 1 : 0, dB = st && st.dayB ? 1 : 0;
    // Sky: night base, daylight washed in from whichever end is sunlit
    ctx.fillStyle = '#081A2C'; ctx.fillRect(0, 0, W, H);
    const day = ctx.createLinearGradient(0, 0, W, 0);
    day.addColorStop(0, `rgba(40,110,180,${.55 * dA})`); day.addColorStop(1, `rgba(40,110,180,${.55 * dB})`);
    ctx.fillStyle = day; ctx.fillRect(0, 0, W, H);
    const fade = ctx.createLinearGradient(0, 0, 0, H); fade.addColorStop(0, 'rgba(8,26,44,.75)'); fade.addColorStop(.75, 'rgba(8,26,44,0)');
    ctx.fillStyle = fade; ctx.fillRect(0, 0, W, H);
    for (const s of stars) {
      const d = dA + (dB - dA) * (s.x / W), a = (1 - d) * (.45 + .4 * Math.sin(t * 1.3 + s.p));
      if (a <= 0.02) continue;
      ctx.fillStyle = `rgba(255,255,255,${a})`; ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 6.3); ctx.fill();
    }
    // Sun on a sunlit side, otherwise a moon
    if (dA || dB) {
      const sx = dA && dB ? W * .5 : dA ? W * .2 : W * .8, sy = 34;
      const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, 60); g.addColorStop(0, 'rgba(255,210,122,.55)'); g.addColorStop(1, 'rgba(255,210,122,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(sx, sy, 60, 0, 6.3); ctx.fill();
      ctx.fillStyle = '#ffd27a'; ctx.beginPath(); ctx.arc(sx, sy, 11, 0, 6.3); ctx.fill();
    } else {
      ctx.fillStyle = '#dfe6ee'; ctx.beginPath(); ctx.arc(W * .5, 32, 10, 0, 6.3); ctx.fill();
      ctx.fillStyle = '#081A2C'; ctx.beginPath(); ctx.arc(W * .5 + 5, 29, 9, 0, 6.3); ctx.fill();
    }
    // Ionosphere: F2 always there (thinner at night), E and D only in daylight
    arcBand(G.hF, G.band, 'rgba(140,203,250,A)', dA ? .30 : .13, dB ? .30 : .13);
    arcBand(G.hE, G.band * .45, 'rgba(160,200,255,A)', dA * .2, dB * .2);
    arcBand(G.hD, G.band * .6, 'rgba(226,88,62,A)', dA * .26, dB * .26);
    const lx = W - 10, ly = h => pt(G.th * 1.18, h).y + 4;
    label('F2 layer', lx, ly(G.hF), '#D3EAFC', 'right');
    if (dA || dB) { label('E layer', lx, ly(G.hE), '#c7d8f2', 'right'); label('D layer (absorbs)', lx, ly(G.hD), '#ffb09e', 'right'); }

    // Sea
    ctx.fillStyle = '#0F3A5F'; ctx.beginPath(); ctx.arc(G.cx, G.cy, G.Rp, 0, 6.3); ctx.fill();
    ctx.strokeStyle = 'rgba(140,203,250,.35)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(G.cx, G.cy, G.Rp, -Math.PI / 2 - G.th * 1.6, -Math.PI / 2 + G.th * 1.6); ctx.stroke();
    const k = Math.max(.3, Math.min(.46, W / 1500));
    const a = pt(-G.th, 0), b = pt(G.th, 0), bob = reduced ? 0 : Math.sin(t * 1.1) * 1.2;
    ship(a.x - 6, a.y + bob + 2, -G.th + (reduced ? 0 : Math.sin(t * .9) * .02), k, 1);
    if (st && st.farShip) ship(b.x + 6, b.y - bob + 2, G.th, k, -1); else tower(b.x, b.y + 2, G.th, k * 1.05);
    if (st) { ctx.font = '14px ' + FACE; ctx.textAlign = 'center'; ctx.fillStyle = '#C6D3DF'; ctx.fillText(st.dist + ' · not to scale', G.cx, H - 12); }

    // The signal
    if (!st || !path || path.pts.length < 2) return;
    const col = COL[st.grade] || COL.good, n = path.pts.length;
    const lossy = st.kind === 'absorbed' ? 1 : Math.min(.8, st.absorb / 45);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.lineWidth = 2.5;
    for (let i = 1; i < n; i++) {
      const f = i / (n - 1);
      ctx.globalAlpha = Math.max(.06, (st.kind === 'weak' ? .55 : .9) * (1 - lossy * f));
      ctx.strokeStyle = col; ctx.beginPath(); ctx.moveTo(path.pts[i - 1].x, path.pts[i - 1].y); ctx.lineTo(path.pts[i].x, path.pts[i].y); ctx.stroke();
    }
    const count = Math.max(3, Math.round(path.len / 90));
    for (let j = 0; j < count; j++) {
      const s = reduced ? (j + .5) / count : ((t * 70 / path.len) + j / count) % 1, p = at(s);
      const al = Math.max(0, (st.kind === 'weak' ? .7 : 1) * (1 - lossy * s));
      ctx.globalAlpha = al * .35; ctx.fillStyle = col; ctx.beginPath(); ctx.arc(p.x, p.y, 8, 0, 6.3); ctx.fill();
      ctx.globalAlpha = al; ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(p.x, p.y, 3, 0, 6.3); ctx.fill();
    }
    ctx.globalAlpha = 1;
    // Callout
    const end = path.pts[n - 1], mid = path.pts[Math.floor(n / (st.hops > 1 || st.kind === 'gw' ? 2 * Math.max(1, st.hops) : 2))];
    if (st.kind === 'escape') label('goes out into space', Math.min(W - 12, end.x + 14), 22, COL.closed, end.x > W * .6 ? 'right' : 'left');
    else if (st.kind === 'absorbed') {
      ctx.strokeStyle = COL.closed; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo(end.x - 6, end.y - 6); ctx.lineTo(end.x + 6, end.y + 6); ctx.moveTo(end.x + 6, end.y - 6); ctx.lineTo(end.x - 6, end.y + 6); ctx.stroke();
      label('absorbed in the D layer', end.x + 14, end.y + 4, COL.closed);
    } else if (st.kind === 'gw') label('ground wave follows the sea', G.cx, pt(0, 34).y, col, 'center');
    else label(st.kind === 'weak' ? 'comes back, but too weak to read' : `bent back by the ${st.layer} layer`, mid.x, mid.y - 14, col, 'center');
    label(st.label, a.x - 6, pt(-G.th, 0).y - 62 * (k / .46) - 8, '#fff', 'center');
  }

  function frame(now) { draw(now); requestAnimationFrame(frame); }
  window.HFScene = { update(s) { st = s; build(); if (reduced) draw(0); } };
  new ResizeObserver(resize).observe(cv);
  resize();
  if (!reduced) requestAnimationFrame(frame);
})();
