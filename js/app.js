/* HF Frequency Guide — UI, live data and rendering. */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const cssVar = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const H = 3600000;

  // ---------- Presets ----------
  // Typical starting values only; users set their own installed power/antenna.
  const CUTTERS = [
    { id: 'wmsl', name: "418' National Security Cutter (WMSL)", power: 1000, ant: 'twin35', noise: 'ship' },
    { id: 'wmsm', name: "360' Offshore Patrol Cutter (WMSM)", power: 1000, ant: 'whip35', noise: 'ship' },
    { id: 'wmec270', name: "270' Medium Endurance Cutter (WMEC)", power: 1000, ant: 'whip35', noise: 'ship' },
    { id: 'wmec210', name: "210' Medium Endurance Cutter (WMEC)", power: 1000, ant: 'whip35', noise: 'ship' },
    { id: 'wagb', name: 'Polar / heavy icebreaker (WAGB)', power: 1000, ant: 'whip35', noise: 'shipBusy' },
    { id: 'wlb', name: "225' Seagoing Buoy Tender (WLB)", power: 400, ant: 'whip35', noise: 'ship' },
    { id: 'wlm', name: "175' Coastal Buoy Tender (WLM)", power: 150, ant: 'whip23', noise: 'ship' },
    { id: 'wpc', name: "154' Fast Response Cutter (WPC)", power: 150, ant: 'whip23', noise: 'ship' },
    { id: 'wpb', name: "87' Coastal Patrol Boat (WPB)", power: 150, ant: 'whip23', noise: 'shipBusy' },
    { id: 'custom', name: 'Custom', power: 400, ant: 'whip35', noise: 'ship' }
  ];
  // "Another cutter" and "Not listed" take a typed or map-picked position.
  // Shore stations are the Coast Guard HF sites listed in the Navigation Center's
  // HF DSC station list; positions are approximate.
  const FAR = [
    { id: 'other', name: 'Another cutter or unlisted station: enter position below', power: 1000, ant: 'whip35' },
    { id: 'nmn', name: 'COMMCOM Chesapeake, VA (NMN)', lat: 36.73, lon: -76.01, shore: true },
    { id: 'nmf', name: 'Boston, MA (NMF)', lat: 42.14, lon: -70.69, shore: true },
    { id: 'nma', name: 'Miami, FL (NMA)', lat: 25.62, lon: -80.38, shore: true },
    { id: 'nmg', name: 'New Orleans, LA (NMG)', lat: 29.88, lon: -89.95, shore: true },
    { id: 'nmc', name: 'Point Reyes, CA (NMC)', lat: 37.93, lon: -122.73, shore: true },
    { id: 'nmo', name: 'Honolulu, HI (NMO)', lat: 21.43, lon: -158.15, shore: true },
    { id: 'noj', name: 'Kodiak, AK (NOJ)', lat: 57.78, lon: -152.50, shore: true },
    { id: 'nrv', name: 'Guam (NRV)', lat: 13.58, lon: 144.84, shore: true }
  ];

  // ---------- State ----------
  const store = {
    get(k, d) { try { const v = localStorage.getItem('hfprop.' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('hfprop.' + k, JSON.stringify(v)); } catch (e) { /* private mode */ } }
  };
  const st = Object.assign({
    cls: 'wmec270', power: 1000, ant: 'whip35', noise: 'ship',
    latA: '36 00.0N', lonA: '064 00.0W', far: 'nmn', latB: '', lonB: '', powerB: 4000, antB: 'shore',
    mode: 'ssb', unit: 'khz', tsA: false, hvA: false, tsB: false, hvB: false
  }, store.get('cfg', {}));
  st.manOn = false;
  if (!FAR.some(x => x.id === st.far)) st.far = 'other';
  let offset = 0, openF = null, pick = 'A', sceneF = null;
  let sw = store.get('sw', null);       // live space weather bundle
  const wxCache = {};                    // key "lat,lon" -> hourly bundle

  // ---------- Parsing / formatting ----------
  function parseCoord(s, isLat) {
    s = String(s).trim().toUpperCase();
    if (!s) return NaN;
    const hemi = (s.match(/[NSEW]/) || [''])[0];
    const neg = /^-/.test(s) || hemi === 'S' || hemi === 'W';
    const n = (s.replace(/[NSEW]/g, ' ').match(/\d+(\.\d+)?/g) || []).map(Number);
    if (!n.length) return NaN;
    const v = n[0] + (n[1] || 0) / 60 + (n[2] || 0) / 3600;
    if (v > (isLat ? 90 : 180) || (n[1] || 0) >= 60) return NaN;
    return neg ? -v : v;
  }
  function fmtCoord(v, isLat) {
    const a = Math.abs(v), d = Math.floor(a), m = (a - d) * 60;
    return String(d).padStart(isLat ? 2 : 3, '0') + ' ' + m.toFixed(1).padStart(4, '0') + (isLat ? (v >= 0 ? 'N' : 'S') : (v >= 0 ? 'E' : 'W'));
  }
  const p2 = n => String(n).padStart(2, '0');
  const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const dtg = ms => { const d = new Date(ms); return p2(d.getUTCDate()) + p2(d.getUTCHours()) + p2(d.getUTCMinutes()) + 'Z ' + MON[d.getUTCMonth()] + ' ' + String(d.getUTCFullYear()).slice(2); };
  const hhZ = ms => p2(new Date(ms).getUTCHours()) + '00Z';
  // Frequency in the unit the user picked (kHz or MHz)
  const fqNum = f => st.unit === 'mhz' ? (Math.round(f * 100) / 100).toFixed(f % 1 && (f * 10) % 1 ? 2 : 1) : String(Math.round(f * 1000));
  const fqUnit = () => st.unit === 'mhz' ? 'MHz' : 'kHz';
  const fq = f => fqNum(f) + ' ' + fqUnit();
  const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const zTime = ms => { const d = new Date(ms); return p2(d.getUTCHours()) + p2(d.getUTCMinutes()) + 'Z'; };
  const GRADE = { good: ['✓', 'Good'], fair: ['~', 'Fair'], poor: ['!', 'Poor'], closed: ['✕', 'Closed'] };
  const pill = g => `<span class="pill ${g}"><b>${GRADE[g][0]}</b>${GRADE[g][1]}</span>`;

  // ---------- Live data ----------
  const SWPC = 'https://services.swpc.noaa.gov/';
  async function getJSON(url) {
    const c = new AbortController(), t = setTimeout(() => c.abort(), 15000);
    try { const r = await fetch(url, { signal: c.signal, cache: 'no-store' }); if (!r.ok) throw new Error(r.status); return await r.json(); }
    finally { clearTimeout(t); }
  }
  const utc = s => Date.parse(/Z$/.test(s) ? s : s + 'Z');
  async function loadSpaceWx() {
    const jobs = {
      kp: getJSON(SWPC + 'products/noaa-planetary-k-index-forecast.json'),
      f107: getJSON(SWPC + 'json/f107_cm_flux.json'),
      fc: getJSON(SWPC + 'json/45-day-forecast.json'),
      xray: getJSON(SWPC + 'json/goes/primary/xrays-6-hour.json'),
      prot: getJSON(SWPC + 'json/goes/primary/integral-protons-6-hour.json'),
      scales: getJSON(SWPC + 'products/noaa-scales.json'),
      flare: getJSON(SWPC + 'json/goes/primary/xray-flares-latest.json'),
      essn: getJSON('https://prop.kc2g.com/api/latest_run.json')
    };
    const r = {};
    await Promise.all(Object.keys(jobs).map(k => jobs[k].then(v => { r[k] = v; }, () => { r[k] = null; })));
    if (!r.kp && !r.f107) throw new Error('offline');
    const next = { at: Date.now(), kp: [], f107: null, f90: null, fday: {}, xray: null, xmax: null, prot: null, scales: null };
    const prev = sw || {};
    if (r.kp) next.kp = r.kp.map(x => ({ t: utc(x.time_tag), kp: +x.kp, obs: x.observed === 'observed' })).filter(x => isFinite(x.kp)); else next.kp = prev.kp || [];
    if (r.f107 && r.f107.length) {
      const s = r.f107.slice().sort((a, b) => utc(b.time_tag) - utc(a.time_tag));
      next.f107 = +s[0].flux;
      const m = s.find(x => x.ninety_day_mean); next.f90 = m ? +m.ninety_day_mean : next.f107;
    } else { next.f107 = prev.f107; next.f90 = prev.f90; }
    if (r.fc) { const arr = Object.values(r.fc).find(Array.isArray) || []; arr.forEach(x => { if (x.metric === 'f107') next.fday[String(x.time).slice(0, 10)] = +x.value; }); } else next.fday = prev.fday || {};
    if (r.xray) { const l = r.xray.filter(x => x.energy === '0.1-0.8nm' && x.flux > 0); if (l.length) { next.xray = l[l.length - 1].flux; next.xmax = Math.max(...l.map(x => x.flux)); } }
    if (next.xray === null && r.flare && r.flare[0] && r.flare[0].current_class) {
      const m = /^([ABCMX])([\d.]+)/.exec(r.flare[0].current_class);
      if (m) next.xray = next.xmax = +m[2] * { A: 1e-8, B: 1e-7, C: 1e-6, M: 1e-5, X: 1e-4 }[m[1]];
    }
    if (r.prot) { const l = r.prot.filter(x => x.energy === '>=10 MeV'); if (l.length) next.prot = l[l.length - 1].flux; }
    if (r.scales) next.scales = r.scales;
    if (r.essn && isFinite(+r.essn.essn)) { next.essn = +r.essn.essn; next.essnAt = Date.now(); }
    else if (isFinite(prev.essn)) { next.essn = prev.essn; next.essnAt = prev.essnAt; }
    sw = next; store.set('sw', sw);
  }
  // Space weather at an arbitrary time (observed now, forecast later)
  function swAt(ms) {
    const now = Date.now(), ahead = (ms - now) / H;
    let f = 110, kp = 2, src = 'default', daily = null;
    if (st.manOn) { f = +st.manF || 110; kp = +st.manK || 0; src = 'manual'; }
    else if (sw && sw.f107) {
      src = 'live';
      const day = new Date(ms).toISOString().slice(0, 10);
      daily = ahead > 12 && sw.fday[day] ? sw.fday[day] : sw.f107;
      f = sw.f90 || daily;      // the CCIR maps are driven by the smoothed (about 3-month) solar level
      const bins = sw.kp.filter(x => x.t <= ms);
      if (bins.length) kp = bins[bins.length - 1].kp;
    }
    const live = !st.manOn && sw && Math.abs(ahead) < 1 && now - sw.at < 2 * H;
    // Effective sunspot number fitted to today's worldwide ionosonde soundings, when fresh.
    // It fades back to the smoothed value for forecast hours.
    const r12 = HF.ssnFromF107(f);
    let ssn = r12, eff = false;
    if (!st.manOn && sw && isFinite(sw.essn) && now - sw.essnAt < 6 * H) {
      const w = Math.exp(-Math.max(0, ahead) / 36);
      ssn = r12 + (Math.max(0, sw.essn) - r12) * w; eff = true;
    }
    if (daily === null) daily = f;
    return {
      f107: f, daily, ssn, r12, eff, kp, src, sig: eff && ahead < 6 ? 0.13 : 0.16,
      xray: live && sw.xray ? sw.xray : 0,
      protons: !st.manOn && sw && sw.prot && ahead < 24 && now - sw.at < 6 * H ? sw.prot : 0
    };
  }
  const xClass = f => { if (!f) return '—'; const e = Math.floor(Math.log10(f)), L = { '-8': 'A', '-7': 'B', '-6': 'C', '-5': 'M', '-4': 'X' }[e] || (e < -8 ? 'A' : 'X'); return L + (f / Math.pow(10, e)).toFixed(1); };

  // Weather (thunderstorms, precipitation, wind) at a rounded position
  const wxKey = p => Math.round(p.lat) + ',' + Math.round(p.lon);
  async function loadWx(p) {
    const k = wxKey(p);
    if (wxCache[k] && Date.now() - wxCache[k].at < H) return;
    wxCache[k] = { at: Date.now(), pending: true };
    try {
      const [la, lo] = k.split(',');
      const j = await getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${la}&longitude=${lo}&hourly=weather_code,cape,precipitation,wind_speed_10m&forecast_days=4&wind_speed_unit=kn&timezone=UTC`);
      wxCache[k] = { at: Date.now(), t0: utc(j.hourly.time[0] + ':00'), h: j.hourly };
    } catch (e) { wxCache[k] = { at: Date.now() - H + 120000, failed: true }; }
    render();
  }
  function wxAt(p, ms) {
    const c = wxCache[wxKey(p)];
    if (!c || !c.h) return null;
    const i = Math.floor((ms - c.t0) / H);
    if (i < 0 || i >= c.h.time.length) return null;
    const code = c.h.weather_code[i];
    return { thunder: code >= 95, code, cape: c.h.cape[i] || 0, precip: c.h.precipitation[i] || 0, wind: c.h.wind_speed_10m[i] || 0 };
  }

  // ---------- Build ends ----------
  function ends(ms) {
    const far = FAR.find(x => x.id === st.far) || FAR[0];
    const A = { lat: parseCoord(st.latA, true), lon: parseCoord(st.lonA, false), power: Math.max(1, +st.power || 1), ant: st.ant, noise: st.noise, label: 'your ship' };
    const B = { lat: parseCoord(st.latB, true), lon: parseCoord(st.lonB, false), power: Math.max(1, +st.powerB || 1), ant: st.antB, noise: st.antB === 'shore' ? 'shore' : 'ship', label: st.antB === 'shore' ? 'the shore station' : 'the other station', ship: st.antB !== 'shore' };
    // Weather never uses a typed position. The ship's end (and an unlisted far end) comes from
    // the tick-boxes; only a preset shore station, whose position is public, is looked up.
    const manual = (ts, hv) => ({ manual: true, thunder: !!ts, cape: 0, precip: hv ? 6 : 0, wind: hv ? 35 : 0 });
    A.wx = manual(st.tsA, st.hvA);
    if (far.shore) { B.wxSite = { lat: far.lat, lon: far.lon }; B.wx = ms ? wxAt(B.wxSite, ms) : null; }
    else B.wx = manual(st.tsB, st.hvB);
    return { A, B, ok: [A.lat, A.lon, B.lat, B.lon].every(isFinite) };
  }
  // The whole HF band is always checked: every 0.5 MHz for the recommendation,
  // every 1 MHz in the table.
  const BAND = []; for (let f = 2; f <= 30; f += 0.5) BAND.push(f);

  // ---------- Render ----------
  let map, mA, mB, line, night;
  function render() {
    store.set('cfg', st);
    const now = Date.now(), ms = now + offset * H;
    const dl = new Date(ms);
    let tz = ''; try { tz = (new Intl.DateTimeFormat(undefined, { timeZoneName: 'short' }).formatToParts(dl).find(x => x.type === 'timeZoneName') || {}).value || ''; } catch (e) { /* no Intl */ }
    const h12 = dl.getHours() % 12 || 12, ap = dl.getHours() < 12 ? 'AM' : 'PM';
    $('dtg').innerHTML = `<div><div class="big">${DAY[dl.getDay()]} ${dl.getDate()} ${MON[dl.getMonth()][0] + MON[dl.getMonth()].slice(1).toLowerCase()}, ${h12}:${p2(dl.getMinutes())} ${ap}</div><small>${esc(tz)} local time · ${offset ? 'forecast, ' + offset + ' h out' : 'now'}</small></div>
      <div class="z"><div class="big">${zTime(ms)}</div><small>${p2(dl.getUTCDate())} ${MON[dl.getUTCMonth()]} ${dl.getUTCFullYear()} Zulu</small></div>`;
    renderSw(ms);
    const { A, B, ok } = ends(ms);
    ['latA', 'lonA', 'latB', 'lonB'].forEach(id => $(id).classList.toggle('invalid', !isFinite(parseCoord($(id).value, id[1] === 'a' && id[0] === 'l' && id[2] === 't'))));
    if (!ok) { $('hero').innerHTML = '<div class="s">Enter both positions to get a prediction.</div>'; $('trio').innerHTML = $('drivers').innerHTML = $('sched').innerHTML = $('rows').innerHTML = ''; return; }
    if (B.wxSite) loadWx(B.wxSite);

    const s = swAt(ms), path = HF.pathModes(A, B, ms, s), sum = HF.summary(path, A, B, s, st.mode);
    const grid = BAND.map(f => HF.evalFreq(path, A, B, f, s, st.mode));
    const list = grid.filter(r => Number.isInteger(r.f)).map(r => Object.assign(r, { k: r.f * 1000 }));
    const rank = r => r.rel + (r.rel > 0.5 ? 0.02 * (1 - Math.abs(r.f - sum.fot) / 30) : 0);
    const best = grid.slice().sort((a, b) => rank(b) - rank(a))[0];

    $('pathInfo').textContent = `${HF.nm(path.d)} nm · bearing ${Math.round(path.brg).toString().padStart(3, '0')}°T`;
    if (best.rel < 0.2) $('hero').innerHTML = `<div class="k">Best frequency ${offset ? 'at ' + zTime(ms) : 'now'}</div><div class="v">No reliable frequency</div><div class="s">Nothing from 2 to 30 MHz is predicted to close this circuit at this hour with this power and antenna. ${fq(best.f)} comes closest at ${Math.round(best.rel * 100)}%.</div>`;
    else $('hero').innerHTML = `<div class="k">Best frequency ${offset ? 'at ' + zTime(ms) : 'now'}</div><div class="v">${fqNum(best.f)} <small>${fqUnit()}</small></div><div class="s">${pill(best.grade)} &nbsp;${Math.round(best.rel * 100)}% reliable · ${modeName(best)} · ${Math.round(best.snr)} dB SNR${sum.luf ? `<br>Usable frequencies: ${fq(sum.luf)} to ${fq(sum.huf)}` : ''}</div>`;
    const tile = (k, v, sub) => `<div class="tile"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${sub}</div></div>`;
    $('trio').innerHTML =
      tile('LUF', sum.luf ? fqNum(sum.luf) : '—', 'lowest usable, ' + fqUnit()) +
      tile('FOT', fqNum(sum.fot), '85% of MUF, ' + fqUnit()) +
      tile('MUF', fqNum(sum.muf), 'maximum, ' + fqUnit());
    $('drivers').innerHTML = drivers(path, sum, s, A, B, ms).map(x => `<p>${esc(x)}</p>`).join('');

    // 24-hour grid (also feeds the schedule)
    const t0 = Math.floor(ms / H) * H, hours = [];
    for (let h = 0; h < 24; h++) {
      const t = t0 + h * H, e = ends(t), sh = swAt(t), p = HF.pathModes(e.A, e.B, t, sh);
      const cells = []; for (let f = 2; f <= 30; f++) cells.push(HF.evalFreq(p, e.A, e.B, f, sh, st.mode));
      const muf = Math.max(...p.modes.filter(m => m.kind !== 'GW').map(m => m.muf));
      const rk = r => r.rel + (r.rel > 0.5 ? 0.02 * (1 - Math.abs(r.f - 0.85 * muf) / 30) : 0);
      const all = BAND.map(f => Number.isInteger(f) ? cells[f - 2] : HF.evalFreq(p, e.A, e.B, f, sh, st.mode));
      const cand = all.slice().sort((a, b) => rk(b) - rk(a))[0];
      hours.push({ t, cells, cand, muf, all });
    }
    renderSched(hours);
    renderRows(list, path, A, B, s);
    renderHeat(hours, ms);
    renderMap(A, B, path);

    // Animated side view of one frequency (the best one unless the user picked another)
    const sf = sceneF === null ? best.f : sceneF;
    let sr = grid.find(r => r.f === sf) || HF.evalFreq(path, A, B, sf, s, st.mode);
    $('sceneF').value = sf; $('sceneBest').hidden = sceneF === null;
    renderScene(sr, path, A, B, sum);
  }

  function renderScene(r, path, A, B, sum) {
    // Which sky path to draw when ground wave is not carrying it
    const sky = r.m.kind !== 'GW' ? r : (r.all.filter(x => x.m.kind !== 'GW').sort((a, b) => b.rel - a.rel)[0] || null);
    let kind, text;
    const abs = x => x.L.dabs + x.L.flare + x.L.pca + x.L.aur;
    if (r.m.kind === 'GW' && r.rel >= 0.2) { kind = 'gw'; text = "Ground wave: the signal follows the sea surface the whole way. It doesn't need the ionosphere, so it works day and night."; }
    else if (!sky || sky.pm < 0.5) { kind = 'escape'; text = `Above the MUF (${fq(sky ? sky.m.muf : sum.muf)}): the ionosphere is too thin to bend this frequency back down, so the signal goes on out into space.`; }
    else if (sky.rel < 0.2 && abs(sky) >= 20) { kind = 'absorbed'; text = `Absorbed: the sunlit D layer takes about ${Math.round(abs(sky))} dB out of this frequency, so almost nothing comes back down.`; }
    else if (sky.rel < 0.2) { kind = 'weak'; text = `The signal does come back down, but it is ${Math.round(sky.req - sky.snr)} dB too weak to read over the noise at the receiver.`; }
    else { kind = 'ok'; text = `The ${sky.m.kind} layer bends the signal back down to the other station in ${sky.m.n} hop${sky.m.n > 1 ? 's' : ''}.${abs(sky) >= 10 ? ' It loses about ' + Math.round(abs(sky)) + ' dB in the D layer on the way.' : ''}`; }
    const m = sky ? sky.m : r.m;
    $('sceneCap').innerHTML = `<b>${fq(r.f)}</b> ${pill(r.grade)} <span>${esc(text)}</span>`;
    if (window.HFScene) HFScene.update({
      kind, grade: r.grade, rel: r.rel, label: fq(r.f), layer: m.kind === 'E' ? 'E' : 'F2', hops: Math.max(1, Math.min(m.n || 1, 6)),
      absorb: sky ? abs(sky) : 0, dayA: HF.cosZen(A.lat, A.lon, path.sun) > -0.05, dayB: HF.cosZen(B.lat, B.lon, path.sun) > -0.05,
      farShip: !!B.ship || B.noise === 'ship', dist: HF.nm(path.d) + ' nm'
    });
  }
  const modeName = r => r.m.kind === 'GW' ? 'ground wave' : `${r.m.n}-hop ${r.m.kind}`;

  function renderSw(ms) {
    const s = swAt(ms), fut = offset > 0, t = [];
    const tile = (k, v, sub, lvl) => `<div class="tile"><div class="k">${k}</div><div class="v">${v}</div><div class="s"><span class="dot ${lvl || ''}"></span>${sub}</div></div>`;
    t.push(tile('Solar flux', Math.round(s.daily), `90-day mean ${Math.round(s.f107)}`, s.f107 >= 120 ? 'good' : s.f107 >= 90 ? 'warn' : 'bad'));
    t.push(tile('Sunspot no.', Math.round(s.ssn), s.eff ? 'effective, from ionosondes' : 'smoothed, from flux', s.eff ? 'good' : ''));
    t.push(tile('Kp' + (fut && !st.manOn ? ' (forecast)' : ''), s.kp.toFixed(1), s.kp >= 5 ? 'storm' : s.kp >= 4 ? 'unsettled' : 'quiet', s.kp >= 5 ? 'bad' : s.kp >= 4 ? 'warn' : 'good'));
    if (!st.manOn && sw) {
      const x = sw.xray, pr = sw.prot;
      t.push(tile('X-ray now', xClass(x), x >= 1e-5 ? 'flare: daylight fadeout' : 'no flare', x >= 1e-5 ? 'bad' : x >= 5e-6 ? 'warn' : 'good'));
      t.push(tile('Protons', pr == null ? '—' : pr < 10 ? pr.toFixed(1) : Math.round(pr), pr >= 10 ? 'polar absorption' : 'normal (pfu ≥10 MeV)', pr >= 10 ? 'bad' : 'good'));
      const sc = sw.scales && sw.scales['0'];
      if (sc) t.push(tile('NOAA scales', `R${sc.R.Scale || 0} S${sc.S.Scale || 0} G${sc.G.Scale || 0}`, 'radio · solar · geomag', (+sc.R.Scale || +sc.S.Scale || +sc.G.Scale) ? 'warn' : 'good'));
    }
    $('swTiles').innerHTML = t.join('');
    const age = sw ? Math.round((Date.now() - sw.at) / 60000) : null;
    $('swAge').textContent = st.manOn ? 'Manual values' : sw ? (age < 2 ? 'NOAA SWPC, just updated' : `NOAA SWPC, ${age < 120 ? age + ' min' : Math.round(age / 60) + ' h'} old`) : 'No live data';
    const b = [];
    if (!st.manOn && !sw) b.push(['bad', 'Could not reach NOAA and there is no saved data. Using average conditions (solar flux 110, Kp 2) until the connection comes back.']);
    else if (!st.manOn && age > 360) b.push(['', `Space weather data is ${Math.round(age / 60)} hours old, so the page may be offline. Predictions use the last values received.`]);
    if (!st.manOn && sw && sw.scales) {
      const d = sw.scales[String(Math.min(3, Math.max(1, Math.ceil((offset + 1) / 24))))];
      if (d && d.R && (+d.R.MinorProb >= 30 || +d.R.MajorProb >= 10)) b.push(['', `Flare outlook for that day: ${d.R.MinorProb}% chance of an R1 to R2 radio blackout and ${d.R.MajorProb}% chance of R3 or stronger. A flare knocks out the lower frequencies on the sunlit side for a few minutes to an hour, so have a higher frequency ready.`]);
      if (d && d.S && +d.S.Prob >= 15) b.push(['', `${d.S.Prob}% chance of a solar radiation storm that day, which would hurt polar paths.`]);
    }
    if (fut && !st.manOn) b.push(['', "Forecast time: this uses NOAA's predicted Kp and solar flux. Flares can't be predicted hour by hour, so none is assumed."]);
    $('swBanners').innerHTML = b.map(([c, m]) => `<div class="banner ${c}">${esc(m)}</div>`).join('');
  }

  function drivers(path, sum, s, A, B, ms) {
    const out = [], f2 = sum.f2, pts = f2.pts, lit = pts.filter(p => p.cz > 0).length / pts.length;
    const light = lit >= 1 ? 'entirely in daylight' : lit <= 0 ? 'entirely in darkness' : 'partly in daylight and partly in darkness';
    let a = `The path is ${light}. `;
    if (lit >= 0.5) a += `Sunlight builds up the F2 layer, which raises the MUF to ${fq(sum.muf)}. It also creates the D layer, which absorbs the low frequencies${sum.luf ? ` below about ${fq(sum.luf)}` : ''}. Work the upper part of the usable range.`;
    else a += `With no sunlight the F2 layer thins out, and the MUF is down to ${fq(sum.muf)}. The D layer is gone, so low frequencies get through with little loss. Work lower than you would in daylight.`;
    out.push(a);
    if (path.d < 500) out.push(`Short range (${HF.nm(path.d)} nm): on the lower bands, ground wave over seawater does most of the work. Past ground-wave range the signal has to go nearly straight up and back down (NVIS). That takes a frequency below about ${fq(f2.ctl.io.fo)} right now and an antenna that radiates upward, and a vertical whip puts almost nothing straight up.`);
    else if (f2.n > 1) out.push(`At ${HF.nm(path.d)} nm the signal needs ${f2.n} hops off the F2 layer. Every extra hop goes through the D layer two more times, so in daylight the low frequencies fade fast as distance grows.`);
    if (s.ssn < 40) out.push(`Solar activity is low (flux ${Math.round(s.f107)}), so the upper HF bands will rarely open. Plan on staying below about ${fq(Math.ceil(sum.muf))}.`);
    else if (s.ssn > 110) out.push(`Solar activity is high (flux ${Math.round(s.f107)}), which keeps the upper HF bands open longer and out to greater range.`);
    if (s.kp >= 5) out.push(`A geomagnetic storm is in progress (Kp ${s.kp.toFixed(1)}). Expect a lower MUF than usual at middle and high latitudes, along with flutter and heavy absorption on paths near the auroral zone. Lower frequencies and relay stations at lower latitudes hold up better.`);
    if (s.xray >= 1e-5) out.push(`A solar flare (${xClass(s.xray)}) is in progress. The lowest frequencies are being absorbed on the sunlit side of the earth. Move up in frequency or wait it out.`);
    if (s.protons >= 10) out.push('A solar proton event is in progress. Paths that cross polar latitudes are being heavily absorbed.');
    for (const e of [A, B]) {
      if (!e.wx) continue;
      if (e.wx.thunder) out.push(`${e.wx.manual ? 'Thunderstorms are checked for' : 'The forecast shows thunderstorms near'} ${e.label}. Lightning static raises the noise there, mostly below 10 MHz.`);
      if ((e.wx.precip >= 4 || e.wx.wind >= 34) && e.noise !== 'shore') out.push(e.wx.manual ? `Heavy rain or high wind is checked for ${e.label}. Expect extra receiver noise there from precipitation static on the antenna.` : `Heavy weather near ${e.label} (${Math.round(e.wx.wind)} kt wind, ${e.wx.precip.toFixed(1)} mm/h precipitation). Expect extra receiver noise from precipitation static.`);
    }
    if (B.wxSite && !B.wx) out.push('The weather forecast for the shore station is not loaded for this time, so no thunderstorm noise is counted at that end.');
    return out;
  }

  function renderSched(hours) {
    // Stay on a frequency while it remains good; only shift when it degrades.
    const blocks = []; let cur = null;
    for (const h of hours) {
      let pickR = h.cand;
      if (cur !== null) { const keep = h.all.find(r => r.f === cur); if (keep && keep.rel >= 0.8) pickR = keep; }
      const key = pickR && pickR.rel >= 0.2 ? pickR.f : 0, last = blocks[blocks.length - 1];
      cur = key || null;
      if (last && last.key === key) { last.end = h.t + H; last.rel = Math.min(last.rel, pickR.rel); }
      else blocks.push({ key, start: h.t, end: h.t + H, rel: pickR ? pickR.rel : 0 });
    }
    $('sched').innerHTML = '<li style="display:block;color:var(--muted);font-size:12.5px">Plan for the next 24 hours (Zulu). Stay on each frequency until the next change:</li>' +
      blocks.map(b => `<li><span class="t">${b.end - b.start >= 24 * H ? 'All 24 hours' : hhZ(b.start) + '–' + hhZ(b.end)}</span><span class="f">${b.key ? fq(b.key) : '—'}</span><span>${b.key ? pill(b.rel >= 0.8 ? 'good' : b.rel >= 0.5 ? 'fair' : 'poor') : pill('closed') + ' nothing in the HF band is reliable'}</span></li>`).join('');
  }

  const ICON = { good: '✓', warn: '!', bad: '✕', info: '•' };
  function renderRows(list, path, A, B, s) {
    $('rows').innerHTML = list.map(r => {
      const open = openF === r.k;
      let h = `<tr class="f${open ? ' open' : ''}" data-k="${r.k}" tabindex="0" aria-expanded="${open}">
        <td class="num fq">${fq(r.f)}</td><td>${pill(r.grade)}</td>
        <td class="hide-sm"><div class="bar" title="${Math.round(r.rel * 100)}%"><i style="width:${Math.round(r.rel * 100)}%"></i></div></td>
        <td class="num">${r.pm < 0.3 && r.m.kind !== 'GW' ? '—' : Math.round(r.snr) + ' dB'}</td><td class="hide-sm">${modeName(r)}</td><td><span class="chev">›</span></td></tr>`;
      if (open) h += `<tr class="why-row"><td colspan="6"><ul class="reasons">${HF.explain(r, path, A, B, s).map(x => `<li><span class="ic ${x.t}">${ICON[x.t]}</span><span>${esc(x.s)}</span></li>`).join('')}</ul></td></tr>`;
      return h;
    }).join('');
  }

  function renderHeat(hours, ms) {
    const W = 760, Ht = 330, L = 44, T = 8, Bm = 30, cw = (W - L - 8) / 24, ch = (Ht - T - Bm) / 29;
    const col = r => r >= 0.8 ? 'var(--r3)' : r >= 0.5 ? 'var(--r2)' : r >= 0.2 ? 'var(--r1)' : 'var(--r0)';
    const y = f => T + (30 - f) * ch;
    let s = '';
    hours.forEach((h, i) => h.cells.forEach(c => {
      s += `<rect class="cell" x="${(L + i * cw + 0.5).toFixed(1)}" y="${(y(c.f) + 0.5).toFixed(1)}" width="${(cw - 1).toFixed(1)}" height="${(ch - 1).toFixed(1)}" fill="${col(c.rel)}" data-i="${i}" data-f="${c.f}"/>`;
    }));
    for (let f = 5; f <= 30; f += 5) s += `<text x="${L - 6}" y="${(y(f) + ch / 2 + 4).toFixed(1)}" text-anchor="end">${f}</text>`;
    s += `<text x="${L - 6}" y="${(y(2) + ch / 2 + 4).toFixed(1)}" text-anchor="end">2</text>`;
    hours.forEach((h, i) => { if (i % 3 === 0) s += `<text x="${(L + i * cw + cw / 2).toFixed(1)}" y="${Ht - 8}" text-anchor="middle">${hhZ(h.t).slice(0, 2)}Z</text>`; });
    const pts = hours.map((h, i) => `${(L + i * cw + cw / 2).toFixed(1)},${(y(Math.min(30.5, Math.max(1.5, h.muf))) + ch).toFixed(1)}`).join(' ');
    s += `<polyline points="${pts}" fill="none" stroke="var(--panel)" stroke-width="5" stroke-linejoin="round"/><polyline points="${pts}" fill="none" stroke="var(--text)" stroke-width="2" stroke-linejoin="round"/>`;
    const sel = Math.floor(ms / H) * H === hours[0].t ? 0 : -1;
    if (sel >= 0) s += `<rect x="${L}" y="${T}" width="${cw.toFixed(1)}" height="${(29 * ch).toFixed(1)}" fill="none" stroke="var(--stripe)" stroke-width="2" pointer-events="none"/>`;
    const svg = $('heat'); svg.innerHTML = s; svg._hours = hours;
  }
  (function heatEvents() {
    const svg = $('heat'), tip = $('tip');
    svg.addEventListener('mousemove', e => {
      const c = e.target.closest('.cell'); if (!c || !svg._hours) { tip.style.display = 'none'; return; }
      const h = svg._hours[+c.dataset.i], r = h.cells[+c.dataset.f - 2];
      tip.innerHTML = `<b>${hhZ(h.t)} · ${r.f} MHz</b><br>${Math.round(r.rel * 100)}% · ${GRADE[r.grade][1]} · ${modeName(r)}<br>MUF ${h.muf.toFixed(1)} MHz`;
      tip.style.display = 'block';
      const box = $('heatWrap').getBoundingClientRect();
      tip.style.left = Math.min(box.width - tip.offsetWidth - 4, Math.max(0, e.clientX - box.left + 12)) + 'px';
      tip.style.top = Math.max(0, e.clientY - box.top - tip.offsetHeight - 10) + 'px';
    });
    svg.addEventListener('mouseleave', () => { tip.style.display = 'none'; });
    svg.addEventListener('click', e => {
      const c = e.target.closest('.cell'); if (!c) return;
      offset = Math.min(72, offset + (+c.dataset.i)); $('off').value = offset; render();
    });
  })();

  function renderMap(A, B, path) {
    if (!window.L || !window.CC_BASEMAP) { $('map').style.display = 'none'; $('mapNote').textContent = 'The map is not available offline. Type the positions in box 2.'; $('pickA').hidden = $('pickB').hidden = true; return; }
    if (!map) {
      map = L.map('map', { worldCopyJump: true, attributionControl: true, minZoom: 1, maxZoom: 8 }).setView([30, -60], 3);
      CC_BASEMAP(map);
      const ic = c => L.divIcon({ className: '', html: `<div class="pin ${c}"></div>`, iconSize: [16, 16], iconAnchor: [8, 8] });
      mA = L.marker([0, 0], { icon: ic('') }).addTo(map); mB = L.marker([0, 0], { icon: ic('b') }).addTo(map);
      line = L.polyline([], { color: cssVar('--signal'), weight: 2.5 }).addTo(map);
      night = L.polygon([], { weight: 1, interactive: false }).addTo(map);
      const paint = () => {
        line.setStyle({ color: cssVar('--signal') });
        night.setStyle({ color: cssVar('--shade-edge'), fillColor: cssVar('--shade'), fillOpacity: +cssVar('--shade-op') });
        // the dark shading would dim the path line, so at night the line goes on top
        (document.documentElement.getAttribute('data-theme') === 'night' ? line : night).bringToFront();
      };
      paint(); window.addEventListener('cc-theme', paint);
      map.on('click', e => {
        const lat = e.latlng.lat, lon = ((e.latlng.lng + 540) % 360) - 180;
        if (pick === 'A') { st.latA = fmtCoord(lat, true); st.lonA = fmtCoord(lon, false); }
        else { st.latB = fmtCoord(lat, true); st.lonB = fmtCoord(lon, false); st.far = 'other'; }
        syncInputs(); render();
      });
      map._fit = true;
    }
    // Great circle, unwrapped so it does not jump across the antimeridian
    const pts = []; let prev = null;
    for (let i = 0; i <= 64; i++) { const p = HF.interp(A, B, i / 64); let lon = p.lon; if (prev !== null) { while (lon - prev > 180) lon -= 360; while (lon - prev < -180) lon += 360; } prev = lon; pts.push([p.lat, lon]); }
    line.setLatLngs(pts); mA.setLatLng(pts[0]); mB.setLatLng(pts[pts.length - 1]);
    const sun = path.sun, poly = [], dec = Math.abs(sun.dec) < 0.5 ? 0.5 * (sun.dec < 0 ? -1 : 1) : sun.dec;
    for (let lon = -540; lon <= 540; lon += 3) poly.push([Math.atan(-Math.cos((lon - sun.lon) * Math.PI / 180) / Math.tan(dec * Math.PI / 180)) * 180 / Math.PI, lon]);
    const pole = dec > 0 ? -90 : 90; poly.push([pole, 540], [pole, -540]);
    night.setLatLngs(poly);
    const key = [A.lat, A.lon, B.lat, B.lon].map(v => v.toFixed(2)).join();
    if (map._key !== key) { map._key = key; map.fitBounds(L.latLngBounds(pts).pad(0.35), { maxZoom: 6 }); }
  }

  // ---------- Inputs ----------
  function fill(sel, items, val) { sel.innerHTML = items.map(([v, n]) => `<option value="${v}">${esc(n)}</option>`).join(''); sel.value = val; }
  function syncInputs() {
    $('cls').value = st.cls; $('pwr').value = st.power; $('ant').value = st.ant; $('nz').value = st.noise;
    $('latA').value = st.latA; $('lonA').value = st.lonA; $('far').value = st.far; $('latB').value = st.latB; $('lonB').value = st.lonB;
    $('pwrB').value = st.powerB; $('antB').value = st.antB; $('mode').value = st.mode;
    for (const k of ['tsA', 'hvA', 'tsB', 'hvB']) $(k).checked = !!st[k];
    const shore = !!(FAR.find(x => x.id === st.far) || {}).shore; $('wxBman').hidden = shore; $('wxBauto').hidden = !shore;
    document.querySelectorAll('[data-unit]').forEach(b => b.setAttribute('aria-pressed', b.dataset.unit === st.unit));
  }
  function applyFar() {
    const f = FAR.find(x => x.id === st.far) || FAR[0];
    if (f.lat !== undefined) { st.latB = fmtCoord(f.lat, true); st.lonB = fmtCoord(f.lon, false); }
    else if (!isFinite(parseCoord(st.latB, true)) || !isFinite(parseCoord(st.lonB, false))) { st.latB = '35 00.0N'; st.lonB = '070 00.0W'; }
    st.powerB = f.power || 4000; st.antB = f.ant || 'shore';
  }
  function init() {
    const ants = Object.keys(HF.ANT).map(k => [k, HF.ANT[k].name]);
    fill($('cls'), CUTTERS.map(c => [c.id, c.name]), st.cls);
    fill($('ant'), ants.filter(a => a[0] !== 'shore'), st.ant);
    fill($('antB'), ants, st.antB);
    fill($('nz'), Object.keys(HF.NOISE_ENV).filter(k => k !== 'shore').map(k => [k, HF.NOISE_ENV[k].name]), st.noise);
    const opt = f => `<option value="${f.id}">${esc(f.name)}</option>`;
    $('far').innerHTML = FAR.filter(f => !f.shore).map(opt).join('') + '<optgroup label="Coast Guard shore stations">' + FAR.filter(f => f.shore).map(opt).join('') + '</optgroup>';
    $('far').value = st.far;
    fill($('mode'), Object.keys(HF.MODES).map(k => [k, HF.MODES[k].name]), st.mode);
    if (!st.latB) applyFar();
    syncInputs();

    const bind = (id, key, ev, fn) => $(id).addEventListener(ev || 'input', e => { st[key] = e.target.type === 'checkbox' ? e.target.checked : e.target.value; if (fn) fn(); syncSoft(); render(); });
    const syncSoft = () => {};
    bind('cls', 'cls', 'change', () => { const c = CUTTERS.find(x => x.id === st.cls); if (c.id !== 'custom') { st.power = c.power; st.ant = c.ant; st.noise = c.noise; } syncInputs(); });
    const custom = () => { st.cls = 'custom'; $('cls').value = 'custom'; };
    bind('pwr', 'power', 'input', custom); bind('ant', 'ant', 'change', custom); bind('nz', 'noise', 'change');
    bind('latA', 'latA'); bind('lonA', 'lonA'); bind('latB', 'latB'); bind('lonB', 'lonB');
    bind('far', 'far', 'change', () => { applyFar(); syncInputs(); });
    bind('pwrB', 'powerB'); bind('antB', 'antB', 'change');
    bind('mode', 'mode', 'change');
    for (const k of ['tsA', 'hvA', 'tsB', 'hvB']) bind(k, k, 'change');
    document.querySelectorAll('[data-unit]').forEach(b => b.addEventListener('click', () => { st.unit = b.dataset.unit; syncInputs(); render(); }));
    $('sceneF').addEventListener('input', e => { sceneF = +e.target.value; render(); });
    $('sceneBest').addEventListener('click', () => { sceneF = null; render(); });
    $('off').addEventListener('input', e => { offset = +e.target.value; render(); });
    $('now').addEventListener('click', () => { offset = 0; $('off').value = 0; render(); });
    document.querySelectorAll('[data-add]').forEach(b => b.addEventListener('click', () => { offset = Math.min(72, offset + (+b.dataset.add)); $('off').value = offset; render(); }));
    const setPick = p => { pick = p; $('pickA').setAttribute('aria-pressed', p === 'A'); $('pickB').setAttribute('aria-pressed', p === 'B'); };
    $('pickA').addEventListener('click', () => setPick('A')); $('pickB').addEventListener('click', () => setPick('B'));
    const toggle = tr => { const k = +tr.dataset.k; openF = openF === k ? null : k; if (openF !== null) sceneF = k / 1000; render(); };
    $('rows').addEventListener('click', e => { const tr = e.target.closest('tr.f'); if (tr) toggle(tr); });
    $('rows').addEventListener('keydown', e => { const tr = e.target.closest('tr.f'); if (tr && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggle(tr); } });

    render();
    const refresh = () => loadSpaceWx().then(render, render);
    refresh();
    setInterval(refresh, 10 * 60000);
    setInterval(() => { if (!offset) render(); }, 5 * 60000);
  }
  init();
})();
