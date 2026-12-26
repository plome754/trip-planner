// 對外服務：地點搜尋、路線、天氣、匯率。全部免費、不需金鑰，失敗時由畫面顯示原因。
async function getJSON(url, ms = 12000, opt = {}) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { ...opt, signal: ctl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(timer); }
}

/* ---------- 地點搜尋（Nominatim，限制每秒一次） ---------- */
let geoLast = 0;
async function nominatim(path, params) {
  const wait = geoLast + 1100 - Date.now();
  geoLast = Math.max(Date.now(), geoLast + 1100);
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  return getJSON(`https://nominatim.openstreetmap.org/${path}?${new URLSearchParams({ format: 'jsonv2', ...params })}`);
}
// 支援直接貼座標或 Google 地圖的完整網址
function parseCoords(q) {
  const m = q.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) || q.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/) || q.match(/^\s*(-?\d+(?:\.\d+)?)\s*[,，]\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (!m) return null;
  const lat = +m[1], lon = +m[2];
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const n = q.match(/\/place\/([^/@]+)/);
  let name = '';
  try { name = n ? decodeURIComponent(n[1].replace(/\+/g, ' ')) : ''; } catch { /* 名稱解不開就留白 */ }
  return { name, address: '', lat, lon };
}
async function searchPlaces(q, near) {
  const c = parseCoords(q);
  if (c) return [c];
  const p = { q, limit: 6, 'accept-language': 'zh-TW,zh-Hant,zh-HK,zh,en' };
  if (hasLoc(near)) p.viewbox = [near.lon - 1, near.lat + 1, near.lon + 1, near.lat - 1].join(',');
  const list = await nominatim('search', p);
  return list.map(r => ({
    name: r.name || r.display_name.split(',')[0], address: r.display_name, lat: +r.lat, lon: +r.lon,
    osm: r.osm_type ? r.osm_type[0].toUpperCase() + r.osm_id : '',
  }));
}
async function localAddress(osm, lang) {
  if (!osm) return '';
  const r = await nominatim('lookup', { osm_ids: osm, 'accept-language': lang });
  return r[0] ? r[0].display_name : '';
}

/* ---------- 路線（OSRM） ---------- */
const failedLegs = new Set();
let routeBusy = false;
async function fetchRoutes(legs, routes, onDone) {
  if (routeBusy) return;
  const todo = legs.filter(l => l.road && !l.real && !routes[l.key] && !failedLegs.has(l.key) && l.km < 400);
  if (!todo.length) return;
  routeBusy = true;
  for (const l of todo) {
    const [srv, prof] = { walk: ['routed-foot', 'foot'], bike: ['routed-bike', 'driving'], drive: ['routed-car', 'driving'] }[l.road];
    try {
      const j = await getJSON(`https://routing.openstreetmap.de/${srv}/route/v1/${prof}/${l.from.lon},${l.from.lat};${l.to.lon},${l.to.lat}?overview=simplified&geometries=geojson`);
      const r = j.routes[0];
      routes[l.key] = { km: r.distance / 1000, min: Math.max(1, Math.round(r.duration / 60)), line: r.geometry.coordinates.map(([x, y]) => [y, x]) };
    } catch { failedLegs.add(l.key); setTimeout(() => failedLegs.delete(l.key), 3e5); }   // 5 分鐘後可以再試
  }
  const keys = Object.keys(routes);
  keys.slice(0, Math.max(0, keys.length - 250)).forEach(k => delete routes[k]);
  routeBusy = false;
  onDone();
}

/* ---------- 天氣（Open-Meteo） ---------- */
// 16 天內用預報；更遠的日期用去年同期實際天氣，畫面上會標明。
const DAILY = 'weather_code,temperature_2m_max,temperature_2m_min';
async function fetchWeather(lat, lon, start, end, today) {
  const out = {}, add = (j, shift, kind) => j.daily.time.forEach((d, i) => {
    if (j.daily.temperature_2m_max[i] == null) return;
    out[shift ? addDays(d, shift) : d] = {
      code: j.daily.weather_code[i], max: Math.round(j.daily.temperature_2m_max[i]), min: Math.round(j.daily.temperature_2m_min[i]),
      rain: j.daily.precipitation_probability_max ? j.daily.precipitation_probability_max[i] : null, kind,
    };
  });
  const at = `latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}&timezone=auto`, horizon = addDays(today, 14);
  if (end >= today && start <= horizon) add(await getJSON(`https://api.open-meteo.com/v1/forecast?${at}&daily=${DAILY},precipitation_probability_max&forecast_days=16`), 0, 'forecast');
  if (end > horizon && diffDays(today, start) < 360) {
    const s = start > horizon ? start : horizon;
    const e = addDays(end, -364);
    if (e < addDays(today, -6)) {
      const past = await getJSON(`https://archive-api.open-meteo.com/v1/archive?${at}&daily=${DAILY}&start_date=${addDays(s, -364)}&end_date=${e}`);
      const keep = { ...out };
      add(past, 364, 'lastyear');
      Object.assign(out, keep);
    }
  }
  return out;
}
async function fetchTz(lat, lon) {
  const j = await getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}&timezone=auto&current=temperature_2m`);
  return j.timezone;
}

/* ---------- 匯率 ---------- */
async function fetchRates() {
  const j = await getJSON('https://open.er-api.com/v6/latest/TWD');
  if (j.result !== 'success') throw new Error('rate');
  return { at: j.time_last_update_unix * 1000, fetched: Date.now(), rates: j.rates };
}

/* ---------- Google 地圖連結 ---------- */
function gmap(to, mode, from) {
  const p = new URLSearchParams({ api: 1, destination: `${to.lat},${to.lon}`, travelmode: { walk: 'walking', bike: 'bicycling', drive: 'driving', taxi: 'driving' }[mode] || 'transit' });
  if (from) p.set('origin', `${from.lat},${from.lon}`);
  return 'https://www.google.com/maps/dir/?' + p;
}
