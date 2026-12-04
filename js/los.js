/* Line-of-sight range calculator shared by the VHF and UHF pages.
 * Smooth-sea path loss follows ITU-R P.526 (spherical-earth diffraction with
 * Fresnel-clearance interpolation inside the horizon). The effective earth
 * radius comes from the refractivity gradient in the lowest few hundred metres
 * of the atmosphere, taken from the weather model at the ship's position.
 */
(function () {
  'use strict';
  const CFG = window.LOS_CFG, $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const FT = 0.3048, NM = 1.852, log10 = Math.log10, clamp = (x, a, b) => Math.max(a, Math.min(b, x));

  // Typical starting values only (antenna height above the waterline, feet).
  const OWN = [
    ['wmsl', "418' National Security Cutter (WMSL)", 120], ['wmsm', "360' Offshore Patrol Cutter (WMSM)", 110],
    ['wmec270', "270' Medium Endurance Cutter (WMEC)", 100], ['wmec210', "210' Medium Endurance Cutter (WMEC)", 85],
    ['wagb', 'Polar / heavy icebreaker (WAGB)', 130], ['wlb', "225' Seagoing Buoy Tender (WLB)", 80],
    ['wlm', "175' Coastal Buoy Tender (WLM)", 60], ['wpc', "154' Fast Response Cutter (WPC)", 55],
    ['wpb', "87' Coastal Patrol Boat (WPB)", 40], ['custom', 'Custom', 60]
  ];
  const ATM = {
    std: ['Standard atmosphere (default)', -39], sub: ['Sub-refractive (decreased range)', 20],
    sup: ['Super-refractive (increased range)', -110], duct: ['Surface duct (trapping)', -200]
  };

  const store = {
    get(d) { try { return Object.assign(d, JSON.parse(localStorage.getItem('cc.' + CFG.key) || '{}')); } catch (e) { return d; } },
    set(v) { try { localStorage.setItem('cc.' + CFG.key, JSON.stringify(v)); } catch (e) { /* private mode */ } }
  };
  const far0 = CFG.far[0];
  const st = store.get({
    cls: 'wmec270', h1: 100, p1: CFG.power[0], g1: CFG.gain, l1: CFG.line,
    far: far0.id, h2: far0.h, p2: far0.p, g2: far0.g,
    ch: CFG.chans[0].id, f: CFG.chans[0].f, sens: CFG.chans[0].sens, dist: 20, fade: 20,
    atm: 'std', lat: '', lon: ''
  });
  // Standard atmosphere became the default; reset any earlier saved 'live' choice once.
  if (st.v !== 2) { st.atm = 'std'; st.v = 2; }
  if (!st.lat) { try { const c = JSON.parse(localStorage.getItem('hfprop.cfg') || '{}'); st.lat = c.latA || '36 00.0N'; st.lon = c.lonA || '074 00.0W'; } catch (e) { st.lat = '36 00.0N'; st.lon = '074 00.0W'; } }
  let wx = null, wxKey = '', wxState = 'idle';

  function parseCoord(s, isLat) {
    s = String(s).trim().toUpperCase(); if (!s) return NaN;
    const hemi = (s.match(/[NSEW]/) || [''])[0], neg = /^-/.test(s) || hemi === 'S' || hemi === 'W';
    const n = (s.replace(/[NSEW]/g, ' ').match(/\d+(\.\d+)?/g) || []).map(Number);
    if (!n.length) return NaN;
    const v = n[0] + (n[1] || 0) / 60 + (n[2] || 0) / 3600;
    return v > (isLat ? 90 : 180) ? NaN : (neg ? -v : v);
  }

  // ---------- Atmosphere ----------
  const refr = (P, Tc, RH) => { const T = Tc + 273.15, e = RH / 100 * 6.112 * Math.exp(17.62 * Tc / (Tc + 243.12)); return 77.6 * P / T + 3.73e5 * e / (T * T); };
  // Weather is fetched for a whole fixed region (60 deg of longitude by 30 deg of
  // latitude, every 5 deg), identical for every user in that region, and the nearest
  // point is picked here in the browser. The request never contains the ship's position.
  const regionOf = (lat, lon) => ({
    lat0: Math.min(60, Math.floor((lat + 90) / 30) * 30 - 90),
    lon0: Math.min(120, Math.floor((((lon + 180) % 360 + 360) % 360) / 60) * 60 - 180)
  });
  const regionCache = {};
  async function loadWx() {
    const lat = parseCoord(st.lat, true), lon = parseCoord(st.lon, false);
    if (!isFinite(lat) || !isFinite(lon)) return;
    const rg = regionOf(lat, lon), key = rg.lat0 + ',' + rg.lon0;
    const use = pts => {
      // nearest point that is at sea level; fall back to nearest of any kind
      const d2 = q => { const dl = ((q.lon - lon + 540) % 360) - 180; return (q.lat - lat) ** 2 + (dl * Math.cos(lat * Math.PI / 180)) ** 2; };
      const sea = pts.filter(q => q.elev <= 10 && q.prof), pool = sea.length ? sea : pts.filter(q => q.prof);
      if (!pool.length) { wx = null; wxState = 'failed'; return; }
      const q = pool.reduce((a, b) => d2(b) < d2(a) ? b : a), pr = q.prof;
      const grad = (pr[1].n - pr[0].n) / (pr[1].z - pr[0].z) * 1000;
      wx = { grad, temp: q.temp, rh: q.rh, time: q.time, lat: q.lat, lon: q.lon }; wxState = 'ok';
    };
    wxKey = key;
    const hit = regionCache[key];
    if (hit && hit.pts && Date.now() - hit.at < 3600000) { use(hit.pts); render(); return; }
    if (hit && hit.loading) return;
    regionCache[key] = { loading: true }; wx = null; wxState = 'loading'; render();
    const la = [], lo = [];
    for (let a = rg.lat0; a <= rg.lat0 + 30; a += 5) for (let o = rg.lon0; o <= rg.lon0 + 60; o += 5) { la.push(Math.max(-85, Math.min(85, a))); lo.push(o >= 180 ? 179.9 : o); }
    const lv = [1000, 975, 950, 925];
    const vars = ['temperature_2m', 'relative_humidity_2m', 'surface_pressure'].concat(...lv.map(p => [`temperature_${p}hPa`, `relative_humidity_${p}hPa`, `geopotential_height_${p}hPa`]));
    try {
      const c = new AbortController(), t = setTimeout(() => c.abort(), 25000);
      const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${la.join(',')}&longitude=${lo.join(',')}&hourly=${vars.join(',')}&forecast_hours=1&timezone=UTC`, { signal: c.signal });
      clearTimeout(t);
      const j = await r.json();
      if (!Array.isArray(j)) throw new Error('grid');
      const pts = j.map((g, i) => {
        const h = g.hourly, elev = g.elevation || 0, out = { lat: la[i], lon: lo[i], elev, temp: h.temperature_2m[0], rh: h.relative_humidity_2m[0], time: h.time[0], prof: null };
        if (out.temp == null || out.rh == null || h.surface_pressure[0] == null) return out;
        const prof = [{ z: elev + 2, n: refr(h.surface_pressure[0], out.temp, out.rh) }];
        for (const p of lv) { const z = h[`geopotential_height_${p}hPa`][0], T = h[`temperature_${p}hPa`][0], RH = h[`relative_humidity_${p}hPa`][0]; if (z != null && T != null && RH != null && z > elev + 60) prof.push({ z, n: refr(p, T, RH) }); }
        if (prof.length >= 2) out.prof = prof;
        return out;
      });
      regionCache[key] = { at: Date.now(), pts };
      if (wxKey === key) use(pts);
    } catch (e) { delete regionCache[key]; if (wxKey === key) { wx = null; wxState = 'failed'; } }
    render();
  }
  function atmosphere() {
    let grad, src;
    if (st.atm === 'live') { if (wx) { grad = wx.grad; src = 'live'; } else { grad = -39; src = wxState === 'loading' ? 'loading' : 'fallback'; } }
    else { grad = ATM[st.atm][1]; src = 'manual'; }
    const duct = grad <= -157;
    const k = duct ? 6 : clamp(157 / (157 + grad), 0.6, 6);
    const kind = duct ? 'duct' : grad <= -79 ? 'sup' : grad > 0 ? 'sub' : 'std';
    return { grad, k, duct, kind, src };
  }

  // ---------- Propagation (ITU-R P.526 smooth earth, seawater) ----------
  function diffraction(dKm, h1, h2, f, ae) {
    const sig = 5, eps = 80, s2 = (18000 * sig / f) ** 2;
    const K = 0.36 * Math.pow(ae * f, -1 / 3) * Math.pow((eps - 1) ** 2 + s2, -0.25) * Math.sqrt(eps * eps + s2);
    const K2 = K * K, beta = (1 + 1.6 * K2 + 0.67 * K2 * K2) / (1 + 4.5 * K2 + 1.53 * K2 * K2);
    const X = 2.188 * beta * Math.cbrt(f) * Math.pow(ae, -2 / 3) * dKm;
    const F = X >= 1.6 ? 11 + 10 * log10(X) - 17.6 * X : -20 * log10(X) - 5.6488 * Math.pow(X, 1.425);
    const G = h => {
      const B = beta * 9.575e-3 * beta * Math.pow(f, 2 / 3) * Math.pow(ae, -1 / 3) * h;
      const g = B > 2 ? 17.6 * Math.sqrt(B - 1.1) - 5 * log10(B - 1.1) - 8 : 20 * log10(B + 0.1 * B ** 3);
      return Math.max(g, 2 + 20 * log10(K));
    };
    return -(F + G(h1) + G(h2));     // dB of loss beyond free space
  }
  function pathLoss(dKm, h1, h2, f, k) {
    const ae = 6371 * k, lam = 299.792458 / f;                           // km, m
    const fs = 32.45 + 20 * log10(f) + 20 * log10(Math.max(dKm, 0.01));
    const dlos = Math.sqrt(2 * ae) * (Math.sqrt(h1 / 1000) + Math.sqrt(h2 / 1000));
    let A;
    if (dKm >= dlos) A = Math.max(0, diffraction(dKm, h1, h2, f, ae));
    else {
      const d = dKm * 1000, a = ae * 1000;
      const c = (h1 - h2) / (h1 + h2), m = d * d / (4 * a * (h1 + h2));
      const b = 2 * Math.sqrt((m + 1) / (3 * m)) * Math.cos(Math.PI / 3 + Math.acos(clamp(1.5 * c * Math.sqrt(3 * m / Math.pow(m + 1, 3)), -1, 1)) / 3);
      const d1 = d / 2 * (1 + b), d2 = d - d1;
      const clr = ((h1 - d1 * d1 / (2 * a)) * d2 + (h2 - d2 * d2 / (2 * a)) * d1) / d;
      const req = 0.552 * Math.sqrt(d1 * d2 * lam / d);
      if (clr > req) A = 0;
      else {
        const aem = 0.5 * Math.pow(dKm / (Math.sqrt(h1 / 1000) + Math.sqrt(h2 / 1000)), 2);
        A = Math.max(0, diffraction(dKm, h1, h2, f, aem)) * (1 - clr / req);
      }
    }
    return { total: fs + A, fs, A, dlos };
  }
  const dBm = w => 10 * log10(Math.max(w, 0.001) * 1000);
  // Margin above receiver sensitivity on the weaker direction
  function margin(dNm, o) {
    const L = pathLoss(dNm * NM, o.h1, o.h2, o.f, o.k);
    const gains = o.g1 + o.g2 - 2 * o.line;
    return { m: dBm(Math.min(o.p1, o.p2)) + gains - L.total - o.sens, L };
  }
  function maxRange(o, need) {
    let last = 0;
    for (let d = 0.25; d <= 500; d += d < 20 ? 0.25 : 1) { if (margin(d, o).m >= need) last = d; else if (d > last + 30) break; }
    return last;
  }

  // ---------- Render ----------
  const horizonNm = (hM, k) => Math.sqrt(2 * 6371 * k * hM / 1000) / NM;
  const pill = (g, t) => `<span class="pill ${g}"><b>${{ good: '✓', fair: '~', poor: '!', closed: '✕' }[g]}</b>${t}</span>`;
  function opts() {
    const a = atmosphere();
    return {
      h1: Math.max(1, +st.h1 || 1) * FT, h2: Math.max(1, +st.h2 || 1) * FT, f: clamp(+st.f || CFG.chans[0].f, CFG.band[0], CFG.band[1]),
      p1: Math.max(0.01, +st.p1 || 1), p2: Math.max(0.01, +st.p2 || 1), g1: +st.g1 || 0, g2: +st.g2 || 0, line: +st.l1 || 0,
      sens: +st.sens || -110, k: a.k, atm: a
    };
  }
  function render() {
    store.set(st);
    const o = opts(), a = o.atm, need = +st.fade || 0, dist = Math.max(0.1, +st.dist || 0.1);
    const hz1 = horizonNm(o.h1, o.k), hz2 = horizonNm(o.h2, o.k), hz = hz1 + hz2, geo = horizonNm(o.h1, 1) + horizonNm(o.h2, 1);
    const rel = maxRange(o, need), edge = maxRange(o, 0), at = margin(dist, o);
    const g = at.m >= need + 6 ? 'good' : at.m >= need ? 'fair' : at.m >= 0 ? 'poor' : 'closed';
    const word = { good: 'Strong', fair: 'Satisfactory', poor: 'Marginal', closed: 'Out of range' }[g];

    $('hero').innerHTML = `<div class="k">Reliable two-way range</div><div class="v">${rel >= 500 ? '500+' : rel.toFixed(rel < 20 ? 1 : 0)} <small>nm</small></div>
      <div class="s">The maximum distance between the two stations for communication with a margin of ${need} dB</div>`;
    const where = dist > hz ? `${(dist - hz).toFixed(1)} nm farther than the radio horizon` : `${(hz - dist).toFixed(1)} nm inside the radio horizon`;
    const spare = at.m - need;
    $('heroAt').className = 'hero at ' + g;
    $('heroAt').innerHTML = `<div class="k">At the distance for the check</div><div class="v">${dist} <small>nm</small> ${pill(g, word)}</div>
      <div class="s"><b>${at.m >= 0 ? '+' : ''}${Math.round(at.m)} dB</b> above receiver sensitivity (${spare >= 0 ? Math.round(spare) + ' dB more than the margin that you set' : Math.round(-spare) + ' dB less than the margin that you set'}) · ${where}</div>`;
    const tile = (k, v, s) => `<div class="tile"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${s}</div></div>`;
    $('trio').innerHTML = tile('Radio horizon', hz.toFixed(1), 'nm, both antennas') + tile('Maximum range', edge.toFixed(edge < 20 ? 1 : 0), 'nm, with no margin') + tile('Earth factor', 'k ' + a.k.toFixed(2), a.duct ? 'ducting' : (a.grad).toFixed(0) + ' N/km');

    // Atmosphere card
    const srcTxt = { live: wx ? `Regional weather download, ${wx.time.slice(11)}Z` : '', loading: 'Weather download in progress…', fallback: 'Weather not available. The page uses the standard atmosphere', manual: st.atm === 'std' ? 'Standard atmosphere' : 'Manual setting' }[a.src];
    const kindTxt = { std: 'Normal refraction', sup: 'Super-refraction: increased range', duct: 'Surface duct: ranges much farther than the horizon are possible', sub: 'Sub-refraction: decreased range' }[a.kind];
    $('atmInfo').innerHTML = `<span class="dot ${a.kind === 'std' ? 'good' : a.kind === 'sub' ? 'bad' : 'warn'}"></span>${esc(kindTxt)} · ${esc(srcTxt)}` + (wx && a.src === 'live' ? ` · ${wx.temp.toFixed(0)}°C, ${wx.rh}% humidity` : '');

    $('why').innerHTML = reasons(o, a, { hz1, hz2, hz, geo, rel, edge, at, dist, need }).map(([t, s]) => `<li><span class="ic ${t}">${{ good: '✓', warn: '!', bad: '✕', info: '•' }[t]}</span><span>${esc(s)}</span></li>`).join('');

    // Range to each kind of station
    $('rows').innerHTML = CFG.far.map(f => {
      const oo = Object.assign({}, o, { h2: f.h * FT, p2: f.p, g2: f.g });
      const r = maxRange(oo, need), hzn = hz1 + horizonNm(oo.h2, o.k), sel = f.id === st.far;
      return `<tr class="f${sel ? ' open' : ''}" data-far="${f.id}" tabindex="0"><td class="fq">${esc(f.name)}<small>${f.h.toLocaleString()} ft · ${f.p} W</small></td>
        <td class="num">${r >= 500 ? '500+' : r.toFixed(r < 20 ? 1 : 0)} nm</td><td class="num hide-sm">${hzn.toFixed(0)} nm</td>
        <td class="hide-sm"><div class="bar"><i style="width:${Math.min(100, r / Math.max(hzn, 1) * 100 / 1.3).toFixed(0)}%"></i></div></td></tr>`;
    }).join('');
    chart(o, { hz, rel, dist, need });

    // Animated side view
    const kindOf = () => {
      const id = st.far, ft = +st.h2 || 0;
      if (/^fw/.test(id)) return 'plane'; if (/^helo/.test(id)) return 'helo';
      if (id === 'tower' || id === 'shore') return 'tower'; if (id === 'cutter' || id === 'wpb') return 'ship';
      if (id === 'boat' || id === 'low' || id === 'hh') return 'boat';
      return ft >= 3000 ? 'plane' : ft >= 400 ? 'helo' : ft >= 150 ? 'tower' : ft >= 30 ? 'ship' : 'boat';
    };
    const smax = Math.max(20, Math.ceil(hz * 2 / 5) * 5);
    $('distS').max = smax; $('distS').value = Math.min(dist, smax);
    $('sceneCap').innerHTML = `<b>${dist} nm</b> ${pill(g, word)} <span>${esc(dist > hz
      ? `${(dist - hz).toFixed(1)} nm farther than the radio horizon. The earth blocks the direct path. Only a weak signal bends around the curve of the earth, and it loses ${Math.round(at.L.A)} dB more than the usual loss with distance.`
      : at.L.A > 1 ? `Inside the radio horizon, but the path is very near the sea surface. The sea blocks part of the signal (${Math.round(at.L.A)} dB more loss).`
      : 'Clear line of sight: there is only distance between the two antennas.')}</span>`;
    if (window.LOSScene) LOSScene.update({ D: dist, xmax: Math.max(hz * 1.5, dist * 1.12, 10), h1: o.h1, h2: o.h2, aeKm: 6371 * o.k, grade: g, lossDb: at.L.A, hz1, hz, far: kindOf(), duct: a.duct, f: o.f });
  }

  function reasons(o, a, r) {
    const out = [], ft = m => Math.round(m / FT).toLocaleString();
    out.push(['info', `The radio horizon is ${r.hz.toFixed(1)} nm. Your antenna at ${ft(o.h1)} ft has a horizon of ${r.hz1.toFixed(1)} nm, and the other antenna at ${ft(o.h2)} ft has a horizon of ${r.hz2.toFixed(1)} nm. At ${CFG.name} the signal moves in an almost straight line. Thus antenna height has a much larger effect on range than power.`]);
    if (a.kind === 'std') out.push(['info', `The atmosphere bends the signal by a normal quantity (k = ${a.k.toFixed(2)}). This puts the radio horizon approximately ${Math.round((r.hz / r.geo - 1) * 100)}% farther than the visual horizon of ${r.geo.toFixed(1)} nm.`]);
    if (a.kind === 'sup') out.push(['good', `Super-refraction: moist, cool air below warmer, drier air bends the signal down more than usual (k = ${a.k.toFixed(2)}). The radio horizon is now ${r.hz.toFixed(1)} nm, and the visual horizon is ${r.geo.toFixed(1)} nm. This condition can change in a few hours.`]);
    if (a.kind === 'duct') out.push(['warn', 'Surface duct: the refractivity gradient is steep enough to hold the signal near the sea. Ranges of several times the normal horizon are possible, but they are not reliable. Distant stations on the same channel can cause interference. Do not make plans that use a duct.']);
    if (a.kind === 'sub') out.push(['bad', `Sub-refraction: the signal bends away from the surface (k = ${a.k.toFixed(2)}). The radio horizon decreases to ${r.hz.toFixed(1)} nm. The range will be less than usual.`]);
    if (r.dist > r.hz) out.push([r.at.m >= r.need ? 'warn' : 'bad', `${r.dist} nm is ${(r.dist - r.hz).toFixed(1)} nm farther than the radio horizon. The signal gets there only by diffraction around the curve of the earth. The diffraction loss is ${Math.round(r.at.L.A)} dB, and it increases quickly with each added mile.`]);
    else if (r.at.L.A > 1) out.push(['warn', `${r.dist} nm is inside the radio horizon, but the path is very near the sea surface. The sea blocks part of the signal: ${Math.round(r.at.L.A)} dB more loss. A higher antenna at one end removes this loss.`]);
    else out.push(['good', `${r.dist} nm is a clear line-of-sight path. The only loss is the free-space loss (${Math.round(r.at.L.fs)} dB).`]);
    const weak = o.p1 <= o.p2 ? 'Your transmitter' : 'The transmitter of the other station';
    if (o.p1 !== o.p2) out.push(['info', `${weak} (${Math.min(o.p1, o.p2)} W) sets the limit. The station with more power hears the other station less clearly than the other station hears it.`]);
    const o2 = Object.assign({}, o, { p1: o.p1 * 2, p2: o.p2 * 2 }), o3 = Object.assign({}, o, { h1: o.h1 * 2 });
    out.push(['info', `If you double the power at the two ends, the range increases by approximately ${(maxRange(o2, r.need) - r.rel).toFixed(1)} nm. If you double your antenna height, the range increases by approximately ${(maxRange(o3, r.need) - r.rel).toFixed(1)} nm.`]);
    if (o.h2 > 150) out.push(['info', 'With an aircraft, the direct signal and its reflection from the sea add together. The signal strength will increase and decrease as the range or altitude changes, also at distances much less than the predicted range.']);
    out.push(['info', CFG.note]);
    return out;
  }

  function chart(o, r) {
    const W = 760, Ht = 300, L = 48, R = 12, T = 12, Bm = 38, xmax = Math.max(r.hz * 1.6, r.dist * 1.25, 10), y0 = -20, y1 = 80;
    const X = d => L + d / xmax * (W - L - R), Y = m => T + (y1 - clamp(m, y0, y1)) / (y1 - y0) * (Ht - T - Bm);
    let s = '', pts = [];
    for (let m = y0; m <= y1; m += 20) s += `<line x1="${L}" x2="${W - R}" y1="${Y(m)}" y2="${Y(m)}" stroke="var(--line)" stroke-width="1"/><text x="${L - 8}" y="${Y(m) + 5}" text-anchor="end">${m > 0 ? '+' : ''}${m}</text>`;
    const step = xmax > 200 ? 50 : xmax > 80 ? 20 : xmax > 40 ? 10 : 5;
    for (let d = 0; d <= xmax; d += step) s += `<text x="${X(d)}" y="${Ht - Bm + 18}" text-anchor="middle">${d}</text>`;
    s += `<text x="${(L + W - R) / 2}" y="${Ht - 4}" text-anchor="middle">Distance, nm</text>`;
    s += `<rect x="${L}" y="${Y(0)}" width="${W - L - R}" height="${Y(y0) - Y(0)}" fill="var(--bad)" opacity=".08"/>`;
    s += `<line x1="${L}" x2="${W - R}" y1="${Y(r.need)}" y2="${Y(r.need)}" stroke="var(--warn)" stroke-width="1.5" stroke-dasharray="6 5"/><text x="${W - R - 4}" y="${Y(r.need) - 6}" text-anchor="end">reliable (+${r.need} dB)</text>`;
    s += `<text x="${W - R - 4}" y="${Y(0) + 16}" text-anchor="end">below receiver sensitivity</text>`;
    if (r.hz < xmax) s += `<line x1="${X(r.hz)}" x2="${X(r.hz)}" y1="${T}" y2="${Ht - Bm}" stroke="var(--muted)" stroke-width="1.5" stroke-dasharray="3 5"/><text x="${X(r.hz) + 6}" y="${T + 12}">radio horizon</text>`;
    for (let i = 1; i <= 240; i++) { const d = xmax * i / 240; pts.push([d, margin(d, o).m]); }
    s += `<polyline points="${pts.map(p => X(p[0]).toFixed(1) + ',' + Y(p[1]).toFixed(1)).join(' ')}" fill="none" stroke="var(--signal)" stroke-width="2.5" stroke-linejoin="round"/>`;
    const md = margin(r.dist, o).m;
    s += `<circle cx="${X(r.dist)}" cy="${Y(md)}" r="6" fill="var(--stripe)" stroke="#fff" stroke-width="2"/>`;
    s += `<line id="xh" x1="0" x2="0" y1="${T}" y2="${Ht - Bm}" stroke="#fff" stroke-width="1" opacity="0"/><rect id="hit" x="${L}" y="${T}" width="${W - L - R}" height="${Ht - T - Bm}" fill="transparent"/>`;
    const svg = $('chart'); svg.innerHTML = s; svg._f = { xmax, L, R, W, o };
  }
  function chartEvents() {
    const svg = $('chart'), tip = $('tip');
    svg.addEventListener('mousemove', e => {
      const f = svg._f; if (!f) return;
      const box = svg.getBoundingClientRect(), x = (e.clientX - box.left) / box.width * f.W;
      if (x < f.L || x > f.W - f.R) { tip.style.display = 'none'; $('xh').setAttribute('opacity', 0); return; }
      const d = (x - f.L) / (f.W - f.L - f.R) * f.xmax, m = margin(Math.max(d, 0.05), f.o);
      $('xh').setAttribute('x1', x); $('xh').setAttribute('x2', x); $('xh').setAttribute('opacity', .5);
      tip.innerHTML = `<b>${d.toFixed(1)} nm</b><br>${m.m >= 0 ? '+' : ''}${m.m.toFixed(0)} dB above sensitivity<br>path loss ${m.L.total.toFixed(0)} dB`;
      tip.style.display = 'block';
      const wrap = $('chartWrap').getBoundingClientRect();
      tip.style.left = Math.min(wrap.width - tip.offsetWidth - 4, Math.max(0, e.clientX - wrap.left + 12)) + 'px';
      tip.style.top = Math.max(0, e.clientY - wrap.top - tip.offsetHeight - 10) + 'px';
    });
    svg.addEventListener('mouseleave', () => { tip.style.display = 'none'; const x = $('xh'); if (x) x.setAttribute('opacity', 0); });
    svg.addEventListener('click', e => {
      const f = svg._f, box = svg.getBoundingClientRect(), x = (e.clientX - box.left) / box.width * f.W;
      if (x < f.L) return;
      st.dist = Math.max(0.5, Math.round((x - f.L) / (f.W - f.L - f.R) * f.xmax * 2) / 2); $('dist').value = st.dist; render();
    });
  }

  // ---------- Inputs ----------
  function fill(sel, items, val) { sel.innerHTML = items.map(([v, n]) => `<option value="${v}">${esc(n)}</option>`).join(''); sel.value = val; }
  function sync() {
    for (const [id, k] of [['cls', 'cls'], ['h1', 'h1'], ['p1', 'p1'], ['g1', 'g1'], ['l1', 'l1'], ['far', 'far'], ['h2', 'h2'], ['p2', 'p2'], ['g2', 'g2'], ['ch', 'ch'], ['f', 'f'], ['sens', 'sens'], ['dist', 'dist'], ['fade', 'fade'], ['atm', 'atm'], ['lat', 'lat'], ['lon', 'lon']]) $(id).value = st[k];
    $('posRow').hidden = st.atm !== 'live';
  }
  function init() {
    fill($('cls'), OWN.map(c => [c[0], c[1]]), st.cls);
    fill($('far'), CFG.far.map(f => [f.id, f.name]).concat([['custom', 'Custom']]), st.far);
    fill($('ch'), CFG.chans.map(c => [c.id, c.name]).concat([['custom', 'Other frequency…']]), st.ch);
    fill($('atm'), Object.keys(ATM).map(k => [k, ATM[k][0]]).concat([['live', 'Regional weather download (optional)']]), st.atm);
    sync();
    const on = (id, key, fn) => $(id).addEventListener($(id).tagName === 'SELECT' ? 'change' : 'input', e => { st[key] = e.target.value; if (fn) fn(); render(); });
    on('cls', 'cls', () => { const c = OWN.find(x => x[0] === st.cls); if (c[0] !== 'custom') st.h1 = c[2]; sync(); });
    on('h1', 'h1', () => { st.cls = 'custom'; $('cls').value = 'custom'; });
    on('p1', 'p1'); on('g1', 'g1'); on('l1', 'l1');
    const setFar = () => { const f = CFG.far.find(x => x.id === st.far); if (f) { st.h2 = f.h; st.p2 = f.p; st.g2 = f.g; } sync(); };
    on('far', 'far', setFar);
    const custFar = () => { st.far = 'custom'; $('far').value = 'custom'; };
    on('h2', 'h2', custFar); on('p2', 'p2', custFar); on('g2', 'g2', custFar);
    on('ch', 'ch', () => { const c = CFG.chans.find(x => x.id === st.ch); if (c) { st.f = c.f; st.sens = c.sens; } sync(); });
    on('f', 'f', () => { st.ch = 'custom'; $('ch').value = 'custom'; });
    on('sens', 'sens'); on('dist', 'dist'); on('fade', 'fade');
    $('distS').addEventListener('input', e => { st.dist = +e.target.value; $('dist').value = st.dist; render(); });
    on('atm', 'atm', () => { $('posRow').hidden = st.atm !== 'live'; if (st.atm === 'live') loadWx(); });
    let deb; const pos = () => { clearTimeout(deb); deb = setTimeout(loadWx, 700); };
    on('lat', 'lat', pos); on('lon', 'lon', pos);
    const pick = tr => { st.far = tr.dataset.far; setFar(); render(); };
    $('rows').addEventListener('click', e => { const tr = e.target.closest('tr.f'); if (tr) pick(tr); });
    $('rows').addEventListener('keydown', e => { const tr = e.target.closest('tr.f'); if (tr && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); pick(tr); } });
    chartEvents();
    render();
    if (st.atm === 'live') loadWx();
  }
  init();
})();
