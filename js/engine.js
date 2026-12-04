/* HF propagation engine — simplified, physics-based point-to-point model.
 * Not VOACAP: it uses a compact empirical ionosphere instead of the CCIR/URSI
 * coefficient maps. Expect MUF within roughly +/-20% on undisturbed days.
 * Works in the browser (window.HF) and in node (module.exports).
 */
(function (root) {
  'use strict';
  const RE = 6371, D2R = Math.PI / 180, R2D = 180 / Math.PI;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const log10 = Math.log10;
  const dbSum = (...v) => 10 * log10(v.reduce((s, x) => s + Math.pow(10, x / 10), 0));

  // Normal CDF
  function phi(z) {
    const t = 1 / (1 + 0.2316419 * Math.abs(z));
    const d = 0.3989423 * Math.exp(-z * z / 2);
    const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
    return z > 0 ? 1 - p : p;
  }

  // ---------- Sun ----------
  function sunPos(ms) {
    const n = ms / 86400000 - 10957.5;
    const L = (280.460 + 0.9856474 * n) % 360, g = ((357.528 + 0.9856003 * n) % 360) * D2R;
    const lam = (L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * D2R;
    const eps = (23.439 - 4e-7 * n) * D2R;
    const dec = Math.asin(Math.sin(eps) * Math.sin(lam));
    const ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam)) * R2D;
    const gmst = (280.46061837 + 360.98564736629 * n) % 360;
    let lon = ((ra - gmst) % 360 + 540) % 360 - 180;
    return { dec: dec * R2D, lon };
  }
  function cosZen(lat, lon, sun) {
    return Math.sin(lat * D2R) * Math.sin(sun.dec * D2R) +
      Math.cos(lat * D2R) * Math.cos(sun.dec * D2R) * Math.cos((lon - sun.lon) * D2R);
  }

  // ---------- Geometry ----------
  function distKm(a, b) {
    const p1 = a.lat * D2R, p2 = b.lat * D2R, dl = (b.lon - a.lon) * D2R;
    const h = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
    return 2 * RE * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  function bearing(a, b) {
    const p1 = a.lat * D2R, p2 = b.lat * D2R, dl = (b.lon - a.lon) * D2R;
    const y = Math.sin(dl) * Math.cos(p2);
    const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
    return (Math.atan2(y, x) * R2D + 360) % 360;
  }
  function interp(a, b, f) {
    const d = distKm(a, b) / RE;
    if (d < 1e-9) return { lat: a.lat, lon: a.lon };
    const p1 = a.lat * D2R, l1 = a.lon * D2R, p2 = b.lat * D2R, l2 = b.lon * D2R;
    const A = Math.sin((1 - f) * d) / Math.sin(d), B = Math.sin(f * d) / Math.sin(d);
    const x = A * Math.cos(p1) * Math.cos(l1) + B * Math.cos(p2) * Math.cos(l2);
    const y = A * Math.cos(p1) * Math.sin(l1) + B * Math.cos(p2) * Math.sin(l2);
    const z = A * Math.sin(p1) + B * Math.sin(p2);
    return { lat: Math.atan2(z, Math.hypot(x, y)) * R2D, lon: Math.atan2(y, x) * R2D };
  }
  // Geomagnetic (dipole) latitude
  const POLE = { lat: 80.8, lon: -72.7 };
  function magLat(lat, lon) {
    return Math.asin(clamp(Math.sin(lat * D2R) * Math.sin(POLE.lat * D2R) +
      Math.cos(lat * D2R) * Math.cos(POLE.lat * D2R) * Math.cos((lon - POLE.lon) * D2R), -1, 1)) * R2D;
  }
  // One hop of ground length d (km) off a layer at virtual height h (km)
  function hop(d, h) {
    const th = d / (2 * RE);
    const elev = Math.atan2(Math.cos(th) - RE / (RE + h), Math.sin(th));
    const sinPhi = RE * Math.cos(elev) / (RE + h);
    return {
      elev: elev * R2D,
      sec: 1 / Math.sqrt(Math.max(1e-6, 1 - sinPhi * sinPhi)),
      slant: 2 * Math.sqrt(RE * RE + (RE + h) ** 2 - 2 * RE * (RE + h) * Math.cos(th))
    };
  }
  const secAt = (elevDeg, h) => {
    const s = RE * Math.cos(elevDeg * D2R) / (RE + h);
    return 1 / Math.sqrt(Math.max(1e-6, 1 - s * s));
  };

  // ---------- Solar indices ----------
  // Smoothed sunspot number (classic V1 scale used by the CCIR maps) from 10.7 cm flux
  function ssnFromF107(f) {
    const disc = 0.728 * 0.728 - 4 * 0.00089 * (63.7 - f);
    return Math.max(0, (-0.728 + Math.sqrt(Math.max(disc, 0))) / (2 * 0.00089));
  }
  const f107FromSsn = r => 63.7 + 0.728 * r + 0.00089 * r * r;

  // ---------- Reference data: IGRF field + CCIR numerical maps ----------
  const REF = (typeof module !== 'undefined' && module.exports) ? require('./refdata.js') : root.HF_REF;
  const CCIR = REF.ccir.map(b64 => {
    let bytes;
    if (typeof Buffer !== 'undefined') bytes = Uint8Array.from(Buffer.from(b64, 'base64'));
    else { const bin = atob(b64); bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i); }
    return new Float32Array(bytes.buffer);
  });
  // IGRF-14 main field at 300 km: dip, modified dip latitude, gyrofrequency
  const magCache = new Map();
  function field(lat, lon, ms) {
    const key = lat.toFixed(1) + ',' + lon.toFixed(1);
    const hit = magCache.get(key); if (hit) return hit;
    const G = REF.igrf, dt = 1970 + ms / 31557600000 - G.epoch;
    const th = (90 - lat) * D2R, ct = Math.cos(th), st = Math.max(Math.sin(th), 1e-6), ph = lon * D2R;
    const P = [], dP = [];
    for (let n = 0; n <= 13; n++) { P.push(new Float64Array(15)); dP.push(new Float64Array(15)); }
    P[0][0] = 1;
    let Br = 0, Bt = 0, Bp = 0, ar = 6371.2 / 6671.2, arn = ar * ar;
    for (let n = 1; n <= 13; n++) {
      arn *= ar;
      for (let m = 0; m <= n; m++) {
        if (n === m) {
          const k = n === 1 ? 1 : Math.sqrt((2 * n - 1) / (2 * n));
          P[n][n] = k * st * P[n - 1][n - 1]; dP[n][n] = k * (st * dP[n - 1][n - 1] + ct * P[n - 1][n - 1]);
        } else {
          const den = Math.sqrt(n * n - m * m), k2 = n >= 2 ? Math.sqrt((n - 1) * (n - 1) - m * m) : 0;
          const pm2 = n >= 2 ? P[n - 2][m] : 0, dm2 = n >= 2 ? dP[n - 2][m] : 0;
          P[n][m] = ((2 * n - 1) * ct * P[n - 1][m] - k2 * pm2) / den;
          dP[n][m] = ((2 * n - 1) * (ct * dP[n - 1][m] - st * P[n - 1][m]) - k2 * dm2) / den;
        }
        const i = n * 14 + m, sv = n <= 8 ? dt : 0;
        const g = G.g[i] + G.gs[i] * sv, h = G.h[i] + G.hs[i] * sv;
        const cm = Math.cos(m * ph), sm = Math.sin(m * ph);
        Br += (n + 1) * arn * (g * cm + h * sm) * P[n][m];
        Bt -= arn * (g * cm + h * sm) * dP[n][m];
        Bp += arn * m * (g * sm - h * cm) * P[n][m] / st;
      }
    }
    const hor = Math.hypot(Bt, Bp), dip = Math.atan2(-Br, hor);
    const out = {
      dip: dip * R2D,
      modip: Math.asin(dip / Math.sqrt(dip * dip + Math.max(Math.cos(lat * D2R), 1e-6))) * R2D,
      fH: 2.8e-5 * Math.hypot(Br, hor)
    };
    if (magCache.size > 20000) magCache.clear();
    magCache.set(key, out);
    return out;
  }
  // CCIR numerical map evaluation (port of IRI GAMMA1)
  const QF = [11, 11, 8, 4, 1, 0, 0, 0, 0], QM = [6, 7, 5, 2, 1, 0, 0];
  function gamma1(modip, lat, lon, hour, iharm, nq, k1, m, mm, arr, off) {
    const hou = (15 * hour - 180) * D2R, s = [0, Math.sin(hou)], c = [0, Math.cos(hou)];
    for (let i = 2; i <= iharm; i++) { c[i] = c[1] * c[i - 1] - s[1] * s[i - 1]; s[i] = c[1] * s[i - 1] + s[1] * c[i - 1]; }
    const coef = new Float64Array(m + 1);
    for (let i = 1; i <= m; i++) {
      const mi = off + (i - 1) * mm; let v = arr[mi];
      for (let j = 1; j <= iharm; j++) v += arr[mi + 2 * j - 1] * s[j] + arr[mi + 2 * j] * c[j];
      coef[i] = v;
    }
    let sum = coef[1], ss = Math.sin(modip * D2R), s3 = ss; const xs = [0, 1];
    for (let j = 1; j <= nq[0]; j++) { sum += coef[1 + j] * ss; xs[j + 1] = ss; ss *= s3; }
    xs[nq[0] + 2] = ss;
    let np = nq[0] + 1; ss = Math.cos(lat * D2R); s3 = ss;
    for (let j = 2; j <= k1; j++) {
      const s0 = lon * (j - 1) * D2R, s1 = Math.cos(s0), s2 = Math.sin(s0);
      for (let l = 1; l <= nq[j - 1] + 1; l++) { np++; sum += coef[np] * xs[l] * ss * s1; np++; sum += coef[np] * xs[l] * ss * s2; }
      ss *= s3;
    }
    return sum;
  }
  // foF2 and M(3000)F2 at sunspot numbers 0 and 100 (interpolated between mid-months)
  const mapCache = new Map();
  function ccirPoint(lat, lon, ms) {
    const key = lat.toFixed(1) + ',' + lon.toFixed(1) + ',' + Math.round(ms / 6e5);
    const hit = mapCache.get(key); if (hit) return hit;
    const d = new Date(ms), ut = d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600;
    const mag = field(lat, lon, ms), x = d.getUTCMonth() + (d.getUTCDate() - 15.5) / 30.5;
    const mA = Math.floor(x), w = x - mA, out = { f0: 0, f100: 0, m0: 0, m100: 0, mag };
    for (const [mi, wt] of [[(mA + 12) % 12, 1 - w], [(mA + 13) % 12, w]]) {
      const a = CCIR[mi];
      out.f0 += wt * gamma1(mag.modip, lat, lon, ut, 6, QF, 9, 76, 13, a, 0);
      out.f100 += wt * gamma1(mag.modip, lat, lon, ut, 6, QF, 9, 76, 13, a, 988);
      out.m0 += wt * gamma1(mag.modip, lat, lon, ut, 4, QM, 7, 49, 9, a, 1976);
      out.m100 += wt * gamma1(mag.modip, lat, lon, ut, 4, QM, 7, 49, 9, a, 2417);
    }
    if (mapCache.size > 20000) mapCache.clear();
    mapCache.set(key, out);
    return out;
  }
  // foE, ITU-R P.1239
  function foE(lat, sun, cz, f107) {
    const al = Math.abs(lat), cl = Math.cos(al * D2R), chi = Math.acos(clamp(cz, -1, 1)) * R2D;
    const A = 1 + 0.0094 * (f107 - 66);
    const N = Math.min(Math.abs(lat - sun.dec), 80);
    const m = al < 32 ? -1.93 + 1.92 * cl : 0.11 - 0.49 * cl;
    const B = Math.pow(Math.cos(N * D2R), m);
    const C = al < 32 ? 23 + 116 * cl : 92 + 35 * cl;
    const p = al > 12 ? 1.31 : 1.20;
    let D;
    if (chi <= 73) D = Math.pow(Math.cos(chi * D2R), p);
    else if (chi < 90) D = Math.pow(Math.cos((chi - 6.27e-13 * Math.pow(chi - 50, 8)) * D2R), p);
    else D = Math.pow(0.072, p) * Math.exp(25.2 - 0.28 * chi);
    const f4 = Math.max(A * B * C * D, 0.004 * (1 + 0.021 * f107) ** 2);
    return Math.pow(f4, 0.25);
  }
  // F2-layer parameters at a point. sw.iono (optional) supplies the real-time
  // correction: an effective sunspot number and a local scale factor.
  function f2At(lat, lon, ms, sw, sun) {
    const c = ccirPoint(lat, lon, ms), ml = magLat(lat, lon), aml = Math.abs(ml);
    let R = sw.ssn, k = 1, w = 0;
    if (sw.iono) { const a = sw.iono(lat, lon, ms); if (a) { R = a.R; k = a.k; w = a.w; } }
    const Rc = clamp(R, 0, 150);
    const stormRaw = 1 - clamp(0.06 * (sw.kp - 3), 0, 0.35) * clamp((aml - 20) / 30, 0, 1);
    const storm = 1 - (1 - stormRaw) * (1 - w);
    const fo = Math.max(1, (c.f0 + (c.f100 - c.f0) * Rc / 100) * k * storm);
    const m3 = clamp(c.m0 + (c.m100 - c.m0) * clamp(sw.ssn, 0, 150) / 100, 2.2, 4.2);
    const cz = cosZen(lat, lon, sun), fe = foE(lat, sun, cz, sw.f107 || f107FromSsn(sw.ssn));
    const x = Math.max(fo / fe, 2);
    const B = m3 - 0.124 + (m3 * m3 - 4) * (0.0215 + 0.005 * Math.sin(7.854 / x - 1.9635));
    const dmax = clamp(4780 + (12610 + 2140 / (x * x) - 49720 / Math.pow(x, 4) + 688900 / Math.pow(x, 6)) * (1 / B - 0.303), 2000, 4000);
    return { fo, m3, foE: fe, x, B, dmax, fH: c.mag.fH, hr: clamp(1490 / m3 - 176, 200, 500), storm, cz, ml, R: Rc, k };
  }
  const cdF = Z => 0.74 - 0.591 * Z - 0.424 * Z ** 2 - 0.090 * Z ** 3 + 0.088 * Z ** 4 + 0.181 * Z ** 5 + 0.096 * Z ** 6;
  // ITU-R P.533 basic MUF for one F2 hop of ground length D (km)
  function mufF2(io, D) {
    const d = Math.min(D, io.dmax);
    return (1 + (cdF(1 - 2 * d / io.dmax) / cdF(1 - 6000 / io.dmax)) * (io.B - 1)) * io.fo + (io.fH / 2) * (1 - d / io.dmax);
  }

  // ---------- Ground wave over seawater (spherical-earth residue series) ----------
  const cx = {
    mul: (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]],
    div: (a, b) => { const d = b[0] * b[0] + b[1] * b[1]; return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d]; },
    sub: (a, b) => [a[0] - b[0], a[1] - b[1]], add: (a, b) => [a[0] + b[0], a[1] + b[1]],
    sc: (a, k) => [a[0] * k, a[1] * k], abs: a => Math.hypot(a[0], a[1]),
    sqrt: a => { const r = Math.hypot(a[0], a[1]), t = Math.atan2(a[1], a[0]) / 2, m = Math.sqrt(r); return [m * Math.cos(t), m * Math.sin(t)]; },
    exp: a => { const e = Math.exp(a[0]); return [e * Math.cos(a[1]), e * Math.sin(a[1])]; }
  };
  function airy(z) {       // returns [Ai(z), Ai'(z)] for complex z, |z| < ~8
    const z3 = cx.mul(z, cx.mul(z, z));
    let a = [1, 0], f = [1, 0], b = z, g = z, c = cx.sc(cx.mul(z, z), 0.5), fp = c, d = [1, 0], gp = [1, 0];
    for (let k = 1; k < 60; k++) {
      a = cx.sc(cx.mul(a, z3), 1 / ((3 * k - 1) * (3 * k))); f = cx.add(f, a);
      b = cx.sc(cx.mul(b, z3), 1 / ((3 * k) * (3 * k + 1))); g = cx.add(g, b);
      d = cx.sc(cx.mul(d, z3), 1 / ((3 * k - 2) * (3 * k))); gp = cx.add(gp, d);
      if (k >= 2) { c = cx.sc(cx.mul(c, z3), 1 / ((3 * k - 3) * (3 * k - 1))); fp = cx.add(fp, c); }
    }
    const c1 = 0.355028053887817, c2 = 0.258819403792807;
    return [cx.sub(cx.sc(f, c1), cx.sc(g, c2)), cx.sub(cx.sc(fp, c1), cx.sc(gp, c2))];
  }
  const OM = [-0.5, Math.sqrt(3) / 2], AIP0 = [1.018793, 3.248198, 4.820099, 6.163307, 7.372177];
  const gwCache = new Map();
  function gwRoots(f) {
    const key = f.toFixed(3); const hit = gwCache.get(key); if (hit) return hit;
    const ae = 6371 * 4 / 3, k = 2 * Math.PI * f / 0.299792458;          // rad/km
    const scale = Math.cbrt(k * ae / 2);
    const eps = [80, 18000 * 5 / f];                                     // seawater, 5 S/m
    const delta = cx.div(cx.sqrt(cx.sub(eps, [1, 0])), eps);
    const q = cx.mul([0, scale], delta);
    const roots = AIP0.map(a0 => {
      let t = [a0 * 0.5, a0 * Math.sqrt(3) / 2];
      for (let j = 1; j <= 24; j++) {
        const qj = cx.sc(q, j / 24);
        for (let it = 0; it < 8; it++) {
          const [ai, aip] = airy(cx.mul(OM, t));
          const F = cx.sub(cx.mul(OM, aip), cx.mul(qj, ai));
          const dF = cx.sub(cx.mul(t, ai), cx.mul(cx.mul(qj, OM), aip));
          t = cx.sub(t, cx.div(F, dF));
        }
      }
      return t;
    });
    const out = { roots, q, q2: cx.mul(q, q), xk: scale / ae, k, d2: delta[0] * delta[0] + delta[1] * delta[1] };
    gwCache.set(key, out);
    return out;
  }
  // Field attenuation relative to inverse-distance (dB, <= 0)
  function gwAtten(f, d) {
    const g = gwRoots(f), x = g.xk * d;
    const p = g.k * d / 2 * g.d2, flat = (2 + 0.3 * p) / (2 + p + 0.6 * p * p);
    let sum = [0, 0];
    for (const t of g.roots) sum = cx.add(sum, cx.div(cx.exp(cx.mul([0, x], t)), cx.sub(t, g.q2)));
    const res = Math.sqrt(Math.PI * x) * cx.abs(sum);
    const a = 20 * log10(Math.min(flat, 1)), b = 20 * log10(Math.max(res, 1e-12));
    const w = clamp((x - 0.5) / 0.4, 0, 1);
    return Math.min(0, a * (1 - w) + b * w);
  }

  // ---------- Antennas ----------
  const ANT = {
    whip35: { name: '35-ft whip', fq: 7.0, kind: 'vert' },
    whip23: { name: '23-ft whip + coupler', fq: 10.7, kind: 'vert' },
    twin35: { name: 'Twin 35-ft whips', fq: 6.0, kind: 'vert' },
    wire:   { name: 'Fan / long-wire', fq: 3.5, kind: 'wire' },
    nvis:   { name: 'NVIS (tilted whip / loop)', fq: 7.0, kind: 'nvis' },
    shore:  { name: 'Shore station array', fq: 2.0, kind: 'shore' }
  };
  function antEff(id, f) { const a = ANT[id]; return f < a.fq ? -18 * log10(a.fq / f) : 0; }
  function antPat(id, elev) {
    const k = ANT[id].kind, e = elev * D2R;
    if (k === 'vert') return Math.max(3 + 20 * log10(Math.max(Math.cos(e), 0.05)), -10);
    if (k === 'wire') return elev < 10 ? -2 : 0;
    if (k === 'nvis') return 2 + 20 * log10(Math.max(Math.sin(e), 0.1));
    return Math.max(8 - 0.12 * Math.max(0, elev - 25), 0);
  }
  const antGw = id => ({ vert: 0, wire: -4, nvis: -9, shore: -3 }[ANT[id].kind]);

  // ---------- Noise (dB above kT0B) ----------
  const NOISE_ENV = {
    shipBusy:  { name: 'Ship: high noise (machinery, radars, many emitters)', c: 76.8, d: 27.7 },
    ship:      { name: 'Ship: typical noise at sea', c: 72.5, d: 27.7 },
    shipQuiet: { name: 'Ship: low noise (decreased emissions)', c: 67.2, d: 27.7 },
    shore:     { name: 'Shore receiver site (quiet, rural)', c: 53.6, d: 28.6 }
  };
  function noise(end, f, sun) {
    const env = NOISE_ENV[end.noise] || NOISE_ENV.ship, wx = end.wx || {};
    const pstatic = (wx.precip >= 4 || wx.wind >= 34) && end.noise !== 'shore';
    const man = env.c - env.d * log10(f) + (pstatic ? 6 : 0);
    const al = Math.abs(end.lat), cz = cosZen(end.lat, end.lon, sun);
    const day = clamp((cz + 0.1) / 0.3, 0, 1);
    const summer = Math.sign(end.lat || 1) * sun.dec / 23.44;
    const a1 = clamp(78 - 0.55 * Math.max(0, al - 10), 45, 78) + 8 + (al > 15 ? 6 * summer : 0);
    let atm = a1 - 36 * log10(f) - day * 28 / (1 + (f / 6) ** 2);
    const storm = wx.thunder ? 18 : (wx.cape >= 1500 && wx.precip > 0.2 ? 8 : 0);
    atm += storm * clamp(1.4 - f / 25, 0.3, 1);
    const gal = f > 8 ? 52 - 23 * log10(f) : -99;
    const fa = dbSum(man, atm, gal);
    const dom = man >= atm && man >= gal ? 'man' : (atm >= gal ? 'atm' : 'gal');
    return { fa, man, atm, gal, dom, storm, pstatic, day };
  }

  // ---------- Modes ----------
  const MODES = {
    ssb:  { name: 'SSB voice', bw: 2700, req: 12 },
    ale:  { name: 'ALE linking', bw: 3000, req: 3 },
    data: { name: 'HF data modem', bw: 3000, req: 16 },
    dsc:  { name: 'DSC / NBDP (FSK)', bw: 300, req: 8 }
  };

  // Frequency-independent path description at one instant.
  function pathModes(A, B, ms, sw) {
    const d = Math.max(distKm(A, B), 1), sun = sunPos(ms), out = [];
    const f107 = sw.f107 || f107FromSsn(sw.ssn);
    const mk = (kind, n, h) => {
      const g = hop(d / n, h);
      return { kind, n, elev: g.elev, slant: g.slant * n, secD: secAt(g.elev, 100), sec: g.sec };
    };
    // D-region crossing points (2 per hop). Absorption index after IONCAP: driven by foE.
    const dpts = n => {
      const pts = [];
      for (let i = 0; i < n; i++) for (const q of [0.25, 0.75]) {
        const p = interp(A, B, (i + q) / n), cz = cosZen(p.lat, p.lon, sun), ml = magLat(p.lat, p.lon);
        const I = Math.max(0.1, -0.04 + Math.exp(-2.937 + 0.8445 * foE(p.lat, sun, cz, f107)));
        pts.push({ cz, ml, I, fH: field(p.lat, p.lon, ms).fH });
      }
      return pts;
    };
    const mids = n => { const a = []; for (let i = 0; i < n; i++) { const p = interp(A, B, (i + 0.5) / n); a.push({ p, io: f2At(p.lat, p.lon, ms, sw, sun) }); } return a; };
    // F2: lowest-order mode the geometry allows, plus the next order
    let n0 = 1; const cache = {};
    for (; n0 < 12; n0++) {
      const c = cache[n0] = mids(n0);
      if (c.every(x => d / n0 <= x.io.dmax && hop(d / n0, x.io.hr).elev >= 3)) break;
    }
    for (const n of [n0, n0 + 1]) {
      const c = cache[n] || mids(n);
      let muf = Infinity, ctl = null, hAvg = 0;
      for (const x of c) {
        const m = mufF2(x.io, d / n);
        hAvg += x.io.hr / n;
        if (m < muf) { muf = m; ctl = { p: x.p, io: x.io, lt: ((ms / 3600000 + x.p.lon / 15) % 24 + 24) % 24, dark: x.io.cz < -0.1 }; }
      }
      const m = mk('F2', n, hAvg);
      // E-layer screening: below this the ray never reaches the F2 layer
      let ecut = 0;
      for (const q of [0.1, 0.9]) {
        const p = interp(A, B, q);
        ecut = Math.max(ecut, 1.05 * foE(p.lat, sun, cosZen(p.lat, p.lon, sun), f107) * secAt(m.elev, 110));
      }
      out.push(Object.assign(m, { muf, ctl, ecut, pts: dpts(n) }));
    }
    // E layer (daytime, shorter paths)
    if (d <= 4000) {
      const n = d <= 2000 ? 1 : 2;
      let muf = Infinity;
      for (let i = 0; i < n; i++) {
        const p = interp(A, B, (i + 0.5) / n);
        muf = Math.min(muf, foE(p.lat, sun, cosZen(p.lat, p.lon, sun), f107) * hop(d / n, 110).sec);
      }
      if (muf > 2) out.push(Object.assign(mk('E', n, 110), { muf, ecut: 0, pts: dpts(n) }));
    }
    if (d <= 1500) out.push({ kind: 'GW', n: 0, elev: 0, d });
    return { d, sun, modes: out, brg: bearing(A, B), sig: sw.sig || 0.18 };
  }

  function lossAt(m, f, sw, d) {
    if (m.kind === 'GW') {
      const E = 109.5 - 20 * log10(d) + gwAtten(f, d);
      return { total: 142 + 20 * log10(f) - E, dabs: 0, flare: 0, pca: 0, aur: 0 };
    }
    const fs = 32.45 + 20 * log10(f) + 20 * log10(m.slant);
    let dabs = 0, flare = 0, pca = 0, aur = 0;
    const haf = sw.xray >= 2e-6 ? 10 * log10(sw.xray) + 65 : 0;
    for (const p of m.pts) {
      dabs += 0.5 * 677.2 * m.secD * p.I / (Math.pow(f + p.fH, 1.98) + 10.2);
      if (haf > 0 && p.cz > 0) {
        const c = Math.pow(p.cz, 0.75);
        flare += m.secD * Math.max(0, Math.pow(haf * c / f, 1.5) - Math.pow(5 * c / f, 1.5));
      }
      const aml = Math.abs(p.ml), fsc = Math.pow(30 / f, 1.5);
      if (sw.protons >= 10) {
        const cut = 65 - 2 * Math.min(sw.kp, 6);
        pca += m.secD * (p.cz > 0 ? 0.115 : 0.02) * Math.sqrt(sw.protons) * fsc * clamp((aml - cut + 3) / 6, 0, 1);
      }
      aur += m.secD * 0.04 * sw.kp * sw.kp * Math.exp(-(((aml - (67 - 1.3 * sw.kp)) / 4.5) ** 2)) * fsc;
    }
    const gnd = 2 * (m.n - 1), sys = 9;
    return { total: fs + dabs + flare + pca + aur + gnd + sys, fs, dabs, flare, pca, aur, gnd };
  }

  // Evaluate one frequency on a prepared path. Two-way circuit: graded on the weaker direction.
  function evalFreq(path, A, B, f, sw, modeId) {
    const md = MODES[modeId] || MODES.ssb, nb = 10 * log10(md.bw) - 204;
    const nA = noise(A, f, path.sun), nB = noise(B, f, path.sun);
    let best = null;
    const all = [];
    for (const m of path.modes) {
      const L = lossAt(m, f, sw, path.d);
      let sAB, sBA, pm = 1, txA, txB;
      if (m.kind === 'GW') {
        txA = { eff: antEff(A.ant, f), pat: antGw(A.ant) }; txB = { eff: antEff(B.ant, f), pat: antGw(B.ant) };
        sAB = 10 * log10(A.power) + txA.eff + txA.pat + antGw(B.ant) - L.total - (nB.fa + nb);
        sBA = 10 * log10(B.power) + txB.eff + txB.pat + antGw(A.ant) - L.total - (nA.fa + nb);
      } else {
        txA = { eff: antEff(A.ant, f), pat: antPat(A.ant, m.elev) }; txB = { eff: antEff(B.ant, f), pat: antPat(B.ant, m.elev) };
        sAB = 10 * log10(A.power) + txA.eff + txA.pat + txB.pat - L.total - (nB.fa + nb);
        sBA = 10 * log10(B.power) + txB.eff + txB.pat + txA.pat - L.total - (nA.fa + nb);
        pm = phi(Math.log(m.muf / f) / (m.kind === 'E' ? 0.08 : path.sig));
        if (m.kind === 'F2' && f < m.ecut) pm *= phi(Math.log(f / m.ecut) / 0.1);
      }
      const snr = Math.min(sAB, sBA);
      const rel = pm * phi((snr - md.req) / (m.kind === 'GW' ? 5 : 7));
      const r = { m, L, sAB, sBA, snr, pm, rel, txA, txB, weak: sAB <= sBA ? 'AB' : 'BA' };
      all.push(r);
      if (!best || r.rel > best.rel || (r.rel === best.rel && r.snr > best.snr)) best = r;
    }
    const grade = best.rel >= 0.8 ? 'good' : best.rel >= 0.5 ? 'fair' : best.rel >= 0.2 ? 'poor' : 'closed';
    return Object.assign({ f, grade, nA, nB, req: md.req, all }, best);
  }

  // Path summary: MUF / FOT / LUF
  function summary(path, A, B, sw, modeId) {
    const sky = path.modes.filter(m => m.kind !== 'GW');
    const f2 = sky.filter(m => m.kind === 'F2')[0];
    const muf = Math.max(...sky.map(m => m.muf));
    let luf = null, huf = null;
    for (let f = 2; f <= 30; f += 0.25) {
      const r = evalFreq(path, A, B, f, sw, modeId);
      if (r.rel >= 0.5) { if (luf === null) luf = f; huf = f; }
    }
    return { muf, fot: 0.85 * muf, luf, huf, f2 };
  }

  const fmtF = f => (f >= 10 ? f.toFixed(1) : f.toFixed(2)).replace(/\.?0+$/, '') + ' MHz';
  const nm = km => Math.round(km / 1.852);

  // Plain-language reasons for one frequency result.
  function explain(r, path, A, B, sw) {
    const out = [], m = r.m, f = r.f, d = path.d;
    const rxEnd = r.weak === 'AB' ? B : A, rxN = r.weak === 'AB' ? r.nB : r.nA;
    const txEnd = r.weak === 'AB' ? A : B, tx = r.weak === 'AB' ? r.txA : r.txB;
    const f2 = r.all.filter(x => x.m.kind === 'F2')[0];
    const tag = (t, s) => out.push({ t, s });

    if (m.kind === 'GW') {
      tag(r.rel >= 0.5 ? 'good' : 'bad', `Ground wave: at ${nm(d)} nm the signal follows the sea surface. It does not use the ionosphere, so the time of day and solar activity have no effect. Seawater is the best surface for a ground wave. The loss increases with distance and with frequency.`);
    } else {
      const ratio = f / m.muf, lay = m.kind === 'E' ? 'E layer' : 'F2 layer';
      const hops = `${m.n}-hop ${m.kind}, takeoff angle ${m.elev.toFixed(0)}°`;
      if (ratio > 1.0) {
        let s = `Above the MUF. At this time the path can refract frequencies up to approximately ${fmtF(m.muf)}. ${fmtF(f)} is ${Math.round((ratio - 1) * 100)}% higher, so most of the signal goes through the ${lay} into space (${hops}).`;
        if (m.ctl) s += ` The limit is at the point where the local time is ${String(Math.floor(m.ctl.lt)).padStart(2, '0')}${String(Math.floor(m.ctl.lt % 1 * 60)).padStart(2, '0')} and the critical frequency of the layer (foF2) is ${m.ctl.io.fo.toFixed(1)} MHz` + (m.ctl.dark ? '. It is dark there, and the layer becomes less dense during the night.' : '.');
        tag('bad', s);
      } else if (ratio > 0.9) {
        tag('warn', `Very near the MUF (${fmtF(m.muf)}). The path is open on approximately ${Math.round(r.pm * 100)}% of days at this hour. The signal is strong when the path is open, but it will stop at times as the layer changes (${hops}).`);
      } else if (ratio > 0.55) {
        tag('good', `In the best range: ${Math.round(ratio * 100)}% of the MUF of ${fmtF(m.muf)}. The frequency is high enough to keep absorption and noise low. It is low enough for the ${lay} to send it back reliably (${hops}).`);
      } else {
        tag('info', `Much lower than the MUF (${fmtF(m.muf)}), so the ${lay} sends it back easily (${hops}). But a lower frequency has more absorption and more noise.`);
      }
      if (m.kind === 'F2' && f < m.ecut)
        tag('bad', `The daytime E layer blocks this path. Below approximately ${fmtF(m.ecut)}, the E layer at 110 km sends this low-angle ray back, and the ray does not get to the F2 layer.`);
      const sunUp = m.pts.filter(p => p.cz > 0).length / m.pts.length;
      if (r.L.dabs >= 25) tag('bad', `High D-layer absorption: approximately ${Math.round(r.L.dabs)} dB. ${sunUp >= 1 ? 'The full path is in daylight' : 'Part of the path is in daylight'}. Sunlight ionises the D layer (60 km to 90 km), which absorbs HF energy. Absorption decreases approximately with the square of the frequency, so higher frequencies have much less loss.`);
      else if (r.L.dabs >= 10) tag('warn', `Moderate D-layer absorption (${Math.round(r.L.dabs)} dB) from the sunlit part of the path. A higher frequency has less loss.`);
      else if (sunUp === 0) tag('good', `Almost no absorption (${Math.round(r.L.dabs)} dB). The path is in darkness, so there is no D layer.`);
      else tag('good', `Low D-layer absorption (${Math.round(r.L.dabs)} dB) at this frequency.`);
      if (r.L.flare >= 1) tag('bad', `A solar flare is in progress. X-rays add approximately ${Math.round(r.L.flare)} dB of absorption on the sunlit side (shortwave fade). The effect is largest on lower frequencies. It usually stops approximately one hour after the flare.`);
      if (r.L.pca >= 1) tag('bad', `Polar cap absorption: solar protons add approximately ${Math.round(r.L.pca)} dB where the path goes across high latitudes. This can continue for days.`);
      if (r.L.aur >= 3) tag('bad', `Auroral absorption: approximately ${Math.round(r.L.aur)} dB where the path goes across the auroral zone (Kp ${sw.kp.toFixed(1)}). A path nearer to the equator does not have this loss.`);
      if (m.ctl && m.ctl.io.storm < 0.95 && ratio > 0.8) tag('warn', `A geomagnetic storm (Kp ${sw.kp.toFixed(1)}) decreased the critical frequency of the F2 layer by approximately ${Math.round((1 - m.ctl.io.storm) * 100)}%. This decreases the MUF.`);
    }
    // Antenna
    const an = ANT[txEnd.ant].name;
    if (tx.eff <= -5) tag('warn', `Antenna efficiency: the ${an} is electrically short at ${fmtF(f)}. It radiates approximately ${Math.round(-tx.eff)} dB less than the transmitter output.`);
    if (m.kind !== 'GW' && tx.pat <= -5) tag('warn', m.elev > 45
      ? `Antenna pattern: this ${nm(d)} nm path needs a steep takeoff angle of ${m.elev.toFixed(0)}°. The ${an} radiates almost no energy at that angle (approximately ${Math.round(-tx.pat)} dB less). A wire antenna or an NVIS antenna radiates up much better.`
      : `Antenna pattern: the ${an} radiates little energy at the takeoff angle of ${m.elev.toFixed(0)}° that this path needs (approximately ${Math.round(-tx.pat)} dB less). A vertical whip is better for low angles.`);
    // Noise
    const who = rxEnd.label || 'the receiver', nf = Math.round(rxN.fa);
    if (rxN.storm) tag('bad', `Thunderstorms near ${who} increase the static by approximately ${rxN.storm} dB at the lower HF frequencies.`);
    if (rxN.pstatic) tag('warn', `Heavy precipitation or high wind at ${who}: precipitation static on the antenna adds approximately 6 dB of noise.`);
    if (rxN.dom === 'atm' && !rxN.storm && f < 8) tag(r.snr < r.req + 6 ? 'warn' : 'info', `Atmospheric static is the largest noise source at ${who} (${nf} dB above thermal noise)` + (rxN.day < 0.5 ? '. At night, lightning static from storms thousands of miles away arrives on the low bands.' : '.'));
    else if (rxN.dom === 'man') tag(r.snr < r.req + 6 ? 'warn' : 'info', `Local man-made noise is the largest noise source at ${who} (${nf} dB above thermal noise)` + (rxEnd.noise !== 'shore' ? '. The sources are shipboard machinery, power systems and other emitters.' : '.'));
    // Conclusion
    const margin = r.snr - r.req;
    if (m.kind !== 'GW' && r.pm < 0.3) {
      tag('bad', `Conclusion: at this frequency the path is open on only approximately ${Math.round(r.pm * 100)}% of days at this hour. More power will not help, because the signal does not come back to the earth. Use a lower frequency.`);
      return out;
    }
    tag(margin >= 6 ? 'good' : margin >= 0 ? 'warn' : 'bad',
      `Signal-to-noise ratio: ${Math.round(r.snr)} dB. The necessary value is ${r.req} dB (margin ${margin >= 0 ? '+' : ''}${Math.round(margin)} dB). The weaker direction is ${txEnd.label || 'transmitter'} → ${who}.`);
    if (r.grade === 'closed' && m.kind !== 'GW' && f2 && f > f2.m.muf && d < 2500)
      tag('info', `You are in the skip zone for ${fmtF(f)}. The distance is too long for the ground wave, and too short for the ionosphere to send this frequency back.`);
    return out;
  }

  const api = {
    sunPos, cosZen, distKm, bearing, interp, magLat, hop, ssnFromF107, f107FromSsn, field, ccirPoint, f2At, mufF2, foE, gwAtten, gwRoots,
    ANT, NOISE_ENV, MODES, pathModes, lossAt, evalFreq, summary, explain, noise, fmtF, nm, antEff
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.HF = api;
})(typeof window !== 'undefined' ? window : globalThis);
