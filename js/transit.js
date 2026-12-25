// 自動查大眾運輸班次（Transitous，志工經營的免費服務，不需金鑰）。
// 一次只查一段、間隔至少 1.5 秒、結果存起來重複使用、每天有上限，避免造成對方負擔。
const TR_URL = 'https://api.transitous.org/api/v5/plan', TR_GAP = 1500, TR_DAILY = 200;
const TR_FETCH = { referrerPolicy: 'no-referrer-when-downgrade' };   // Transitous 靠 Referer 辨識網站和聯絡方式，不可改成 no-referrer
const TR_MODES = { transit: '', subway: 'SUBWAY,TRAM', bus: 'BUS,COACH', train: 'RAIL' };
const TR_NAMES = { SUBWAY: '地鐵', TRAM: '電車', BUS: '公車', COACH: '客運', FERRY: '渡輪', HIGHSPEED_RAIL: '高速鐵路', FUNICULAR: '纜車', AERIAL_LIFT: '纜車', AIRPLANE: '飛機' };
const trips = load('tp-transit', { e: {}, day: '', n: 0 });
if (!trips.e || typeof trips.e !== 'object') Object.assign(trips, { e: {}, day: '', n: 0 });
const trState = { busy: false, last: 0, until: 0, fails: 0, msg: '', extra: [] };

/* ---------- 當地時間換算 ---------- */
function zoned(date, min, tz) {
  const want = Date.parse(date + 'T00:00:00Z') + min * 6e4;
  const off = ms => { try { return Date.parse(new Intl.DateTimeFormat('sv-SE', { timeZone: tz, dateStyle: 'short', timeStyle: 'medium' }).format(ms).replace(' ', 'T') + 'Z') - Math.floor(ms / 1000) * 1000; } catch { return 0; } };
  return want - off(want - off(want));
}
const clockAt = (ms, tz) => { try { return new Intl.DateTimeFormat('sv-SE', { timeZone: tz, timeStyle: 'short' }).format(ms); } catch { return new Date(ms).toISOString().slice(11, 16); } };
const legTz = (t, a) => inTaiwan(a) ? 'Asia/Taipei' : t.tz;

/* ---------- 整理查到的結果 ---------- */
function decodeLine(s, precision) {
  const out = [], k = 10 ** precision; let i = 0, la = 0, lo = 0;
  const next = () => { let r = 0, m = 1, b; do { b = s.charCodeAt(i++) - 63; r += (b & 31) * m; m *= 32; } while (b >= 32 && i < s.length); return r % 2 ? -(r + 1) / 2 : r / 2; };
  while (i < s.length) { la += next(); lo += next(); out.push([la / k, lo / k]); }
  return out;
}
const lineName = l => {
  const tidy = s => String(s || '').normalize('NFKC').trim(), ok = s => /[\p{L}\p{N}]/u.test(s) && !/^\d{5,}$/.test(s);
  return [l.routeLongName, l.displayName, l.routeShortName].map(tidy).find(ok) || [tidy(l.agencyName), TR_NAMES[l.mode] || '火車'].filter(Boolean).join(' ');
};
const spotOf = s => Number.isFinite(s.lat) && Number.isFinite(s.lon) ? [+s.lat.toFixed(5), +s.lon.toFixed(5)] : null;
function packTrip(i, shift) {
  const at = s => Date.parse(s) + shift, line = i.legs.flatMap(l => l.legGeometry && l.legGeometry.points ? decodeLine(l.legGeometry.points, l.legGeometry.precision || 6) : []), step = Math.max(1, Math.ceil(line.length / 80));
  return {
    d: at(i.startTime), a: at(i.endTime), x: i.transfers || 0,
    l: i.legs.filter(l => l.mode !== 'WALK').map(l => ({ n: lineName(l).slice(0, 40), f: String(l.from.name || '').slice(0, 40), t: String(l.to.name || '').slice(0, 40), d: at(l.startTime), a: at(l.endTime), p: spotOf(l.from), q: spotOf(l.to), c: /^[0-9a-f]{6}$/i.test(l.routeColor || '') ? '#' + l.routeColor : '' })),
    g: line.filter((p, k) => k % step === 0 || k === line.length - 1).map(p => p.map(v => +v.toFixed(5))),
  };
}
// 選一班：最早到（或最晚出發）優先，每多轉一次車當作多花 6 分鐘
function pickTrip(its, by, ms) {
  const cost = i => (by === 'a' ? -i.d : i.a) + i.x * 36e4;
  return its.filter(i => by === 'a' ? i.a <= ms : i.d >= ms).sort((a, b) => cost(a) - cost(b))[0] || null;
}
const trKey = (q) => [legKey(q.a, q.b, q.mode), q.date, q.by + (q.by === 'a' ? q.ms : Math.floor(q.ms / 72e5)), 2].join('@');   // 2：含車站位置的格式
// 已經查過的：回傳 { hit, fresh }
function lookTrip(q) {
  const e = trips.e[trKey(q)];
  if (!e) return { fresh: false };
  const old = Date.now() - e.at > (q.date === nowIn(legTz(q.t, q.a)).date ? 3 * 36e5 : 7 * 864e5);
  if (!e.its.length) return { none: true, fresh: !old && Math.abs(q.ms - e.from) < 18e5 };
  const inside = q.by === 'a' || (q.ms >= e.from && q.ms <= e.until), hit = inside ? pickTrip(e.its, q.by, q.ms) : null;
  return { hit, guess: e.guess, fresh: !old && (!!hit || q.by === 'a') };
}
function putTrip(q, r) {
  const id = legKey(q.a, q.b, q.mode), min = Math.max(1, Math.round((q.by === 'a' ? q.ms - r.hit.d : r.hit.a - q.ms) / 6e4)), was = routes[id];
  const tr = { date: q.date, dep: r.hit.d, arr: r.hit.a, x: r.hit.x, legs: r.hit.l, guess: r.guess || '', tz: legTz(q.t, q.a), wait: q.by === 'a' ? 0 : Math.round((r.hit.d - q.ms) / 6e4) };
  if (was && was.min === min && was.tr && was.tr.dep === tr.dep && was.tr.date === tr.date && (!tr.legs[0].p || (was.tr.legs[0] || {}).p)) return false;
  routes[id] = { km: estimate(q.a, q.b, q.mode).km, min, line: r.hit.g.length > 1 ? r.hit.g : undefined, tr };
  return true;
}
// 用查過的班次更新這天的時間，回傳下一段需要上網查的（沒有就是 null）
function planTransit(t, day) {
  for (let pass = 0; pass < 20; pass++) {
    const s = schedule(t, day, routes);
    if (s.date < nowIn(t.tz).date) return null;
    const list = s.rows.map((r, i) => ({ leg: r.leg, need: r.need, free: i === 0 && r.need !== null && !s.landed ? null : r.free }));
    if (s.back) list.push({ leg: s.back.leg, need: null, free: s.end - s.back.leg.min });
    let changed = false;
    for (const { leg, need, free } of list) {
      if (!leg || !Object.hasOwn(TR_MODES, leg.mode) || leg.known) continue;
      const tz = legTz(t, leg.from), q = { t, a: leg.from, b: leg.to, mode: leg.mode, date: s.date }, tries = [];
      if (need !== null) tries.push({ ...q, by: 'a', ms: zoned(s.date, need, tz) });
      if (free !== null) tries.push({ ...q, by: 'd', ms: zoned(s.date, free, tz) });
      for (const [i, x] of tries.entries()) {
        const r = lookTrip(x), late = x.by === 'a' && free !== null && (!r.hit || r.hit.d < zoned(s.date, free, tz));
        if (r.hit && !late) changed = putTrip(x, r) || changed;
        if (!r.fresh) return x;
        if (r.hit && !late) break;
        const id = legKey(x.a, x.b, x.mode);
        if (i === tries.length - 1 && routes[id] && routes[id].tr) { delete routes[id]; changed = true; }   // 這個時間沒有車，不留舊的班次
      }
      if (changed) break;   // 這段的時間變了，後面的出發時間要重算
    }
    if (!changed) return null;
  }
  return null;
}

/* ---------- 上網查 ---------- */
class Busy extends Error {}
// 班次和找位置共用同一個間隔與每日上限
async function takeTurn() {
  const at = Math.max(Date.now(), trState.last + TR_GAP), today = nowIn('Asia/Taipei').date;
  trState.last = at;
  if (at > Date.now()) await new Promise(r => setTimeout(r, at - Date.now()));
  if (trips.day !== today) { trips.day = today; trips.n = 0; }
  if (trips.n >= TR_DAILY) throw new Busy('limit');
  trips.n++;
}
async function askTrip(q, date, modes) {
  await takeTurn();
  const at = p => `${+p.lat.toFixed(5)},${+p.lon.toFixed(5)}`, shift = diffDays(date, q.date) * 864e5, ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 20000);
  try {
    const r = await fetch(`${TR_URL}?${new URLSearchParams({ fromPlace: at(q.a), toPlace: at(q.b), time: new Date(q.ms - shift).toISOString(), numItineraries: 5, language: COUNTRIES[q.t.country].lang || 'en', ...(q.by === 'a' ? { arriveBy: true } : {}), ...(modes ? { transitModes: modes } : {}) })}`, { ...TR_FETCH, signal: ctl.signal });
    if (r.status === 400 && /timetable window/.test(await r.clone().text())) return null;   // 班表還沒公布到那天
    if (!r.ok) throw new Busy('HTTP ' + r.status);
    const j = await r.json();
    return (j.itineraries || []).map(i => packTrip(i, shift)).filter(i => i.l.length && Number.isFinite(i.d) && Number.isFinite(i.a));
  } finally { clearTimeout(timer); }
}
async function fetchTrip(q) {
  let date = q.date, its = await askTrip(q, date, TR_MODES[q.mode]);
  if (!its) {   // 改用下週同一個星期幾推估
    const now = nowIn('Asia/Taipei').date; date = addDays(q.date, -7 * Math.max(1, Math.floor((diffDays(now, q.date) - 1) / 7)));
    its = await askTrip(q, date, TR_MODES[q.mode]) || [];
  }
  if (!its.length && q.mode === 'subway') its = await askTrip(q, date, 'SUBWAY,TRAM,RAIL') || [];   // 有些城市把地鐵歸在鐵路
  its = its.sort((a, b) => a.d - b.d).slice(0, 12);
  trips.e[trKey(q)] = { at: Date.now(), from: q.ms, until: its.length ? its[its.length - 1].d : q.ms, guess: date === q.date ? '' : date, its };
  const keys = Object.keys(trips.e).sort((a, b) => trips.e[a].at - trips.e[b].at);
  keys.slice(0, Math.max(0, keys.length - 150)).forEach(k => delete trips.e[k]);
  store('tp-transit', trips);
}
const dayOnScreen = t => ui.tab === 'plan' && !ui.all ? ui.day : ui.tab === 'today' ? diffDays(t.start, nowOn(t).date) : -1;
const nextTrip = () => {
  const t = trip(); if (!t) return null;
  while (trState.extra.length) { const q = trState.extra[0]; if (q.t.id === t.id && !lookTrip(q).fresh) return q; trState.extra.shift(); }
  const d = dayOnScreen(t);
  return d >= 0 && d < dayCount(t) ? planTransit(t, d) : null;
};
function showTransit() { softRender(); redrawDay(); if (ui.compare && $('#sheet').open && $('#sheet .compare')) refreshCompare(); }
async function runTransit() {
  if (trState.busy || !navigator.onLine || Date.now() < trState.until) return;
  let q = nextTrip();
  if (!q) return;
  trState.busy = true; trState.msg = '';
  redrawDay();
  try {
    for (let n = 0; q && n < 40; n++) {
      await fetchTrip(q);
      trState.fails = 0;
      const more = nextTrip();
      if (more && trKey(more) === trKey(q) && more.ms === q.ms) { trState.extra.shift(); break; }   // 同一段查了還是不行就停
      q = more; if (q) showTransit();
    }
  } catch (e) {
    const limit = e.message === 'limit';
    trState.until = Date.now() + (limit ? 36e5 : Math.min(600, 60 * 2 ** trState.fails++) * 1000);
    trState.msg = limit ? '今天自動查的次數已用完，先用估算的時間。' : '班次服務現在沒有回應，先用估算的時間，稍後會再試。';
    if (!limit) setTimeout(runTransit, trState.until - Date.now() + 500);
  } finally { trState.busy = false; }
  showTransit();
}

/* ---------- 用店名找位置：名稱很像、而且不會和別家分店搞混才採用 ---------- */
const SAME_CHAR = Object.fromEntries('豊豐沢澤浅淺渋澀涩澀宫宮国國园園广廣东東桥橋场場馆館楼樓门門龙龍竜龍寿壽庁廳关關関關横橫条條湾灣台臺岛島辺邊边邊桜櫻樱櫻鉄鐵铁鐵県縣县縣観觀观觀駅站区區庙廟旧舊华華万萬总總総總'.match(/../g).map(x => [...x]));
async function locateName(name, t) {
  const flat = s => [...sameName(s)].map(c => SAME_CHAR[c] || c).join(''), bare = s => flat(s.replace(/[（(][^）)]*[）)]/g, '')) || flat(s), want = bare(name);
  await takeTurn();
  const list = await getJSON('https://api.transitous.org/api/v1/geocode?' + new URLSearchParams({ text: name.replace(/[（(][^）)]*[）)]/g, ' ').trim() || name, language: 'zh', place: `${t.lat},${t.lon}`, placeBias: 3 }), 20000, TR_FETCH);
  const like = n => { const a = bare(n), [s, l] = a.length < want.length ? [a, want] : [want, a]; return a === want ? 2 : s.length > 2 && l.includes(s) && s.length / l.length >= .75 ? 1 : 0; };
  const hits = (Array.isArray(list) ? list : []).filter(x => x.type !== 'ADDRESS' && Number.isFinite(x.lat) && Number.isFinite(x.lon)).map(x => ({ x, s: like(String(x.name || '')), km: kmBetween(t, x) })).filter(h => h.s && h.km < 150);
  const top = Math.max(0, ...hits.map(h => h.s)), best = hits.filter(h => h.s === top).sort((a, b) => a.km - b.km);
  if (!best.length || best.some(h => kmBetween(h.x, best[0].x) > 1 && h.km < Math.max(30, best[0].km * 3))) return null;
  const x = best[0].x;
  return { lat: +x.lat.toFixed(6), lon: +x.lon.toFixed(6), address: [x.name, ...(x.areas || []).filter(a => a.default || a.matched).map(a => a.name)].filter((v, i, l) => v && l.indexOf(v) === i).join('，').slice(0, 300) };
}
// 一個一個找；each 回傳 false 就停。回傳沒做完的原因
async function locateAll(items, t, each) {
  if (!hasLoc(t)) return '請先在「旅程設定」選主要城市。';
  if (!navigator.onLine) return '目前離線，之後再補位置。';
  for (const [i, x] of items.entries()) {
    let r;
    try { r = await locateName(x.name, t); } catch (e) { return e.message === 'limit' ? '今天自動查的次數已用完，剩下的明天再找。' : '找位置的服務現在沒有回應，剩下的稍後再補。'; }
    x.tried = true;
    if (each(x, r, i) === false) return '';
  }
  return '';
}
async function previewLocate(g) {
  const t = trip(), todo = g.list.filter(x => !hasLoc(x) && !x.dup && !/^未命名地點/.test(x.name)).slice(0, 60), on = () => ui.gimp === g && $('#sheet').open && $('#locmsg');
  if (!todo.length) return;
  let n = 0; const say = s => { if (on()) $('#locmsg').textContent = s; };
  say(`正在自動找位置 0／${todo.length}，也可以先加入，之後會繼續找。`);
  const why = await locateAll(todo, t, (x, r, i) => {
    if (!on()) return false;
    if (r) { Object.assign(x, r); n++; const el = $(`#sheet [data-wait="${g.list.indexOf(x)}"]`); if (el) { el.className = 'okay'; el.textContent = `位置：${r.address}`; } }
    say(`正在自動找位置 ${i + 1}／${todo.length}，也可以先加入，之後會繼續找。`);
  });
  say(`找到 ${n} 個位置${todo.length > n ? `，${todo.length - n} 個要之後自己補` : ''}。${why}`);
}
const locTried = new Set();
async function fixLater(ids) {   // 背景補位置，最後一次存檔，可以復原
  const t = trip(), items = ids.map(id => byId(t.places, id)).filter(Boolean).map(p => ({ id: p.id, name: p.name })), got = [];
  const why = await locateAll(items, t, (x, r) => { locTried.add(x.id); if (r) got.push([x, r]); });
  const live = got.filter(([x]) => { const p = trip() && trip().id === t.id && byId(trip().places, x.id); return p && !hasLoc(p) && p.name === x.name; });
  if (live.length) mutate(() => live.forEach(([x, r]) => { const p = need(trip().places, x.id); p.lat = r.lat; p.lon = r.lon; p.address ||= r.address; }), `已自動補上 ${live.length} 個位置${why ? `。${why}` : ''}`, true);
  else toast(why || '沒有找到能確定的位置，請自己補');
  return live.length;
}
ACT.fixLoc = async () => {
  const ids = waiting(trip()).map(p => p.id).filter(id => !locTried.has(id)).slice(0, 60);
  if (!ids.length || !navigator.onLine || ui.fixing) return ui.fixing ? toast('正在找位置，請稍等') : fixByHand();
  ui.fixing = true; toast(`正在自動找 ${ids.length} 個位置，大約 ${Math.ceil(ids.length * 2)} 秒`);
  try { await fixLater(ids); } finally { ui.fixing = false; }
};

/* ---------- 在地圖上看其中一段 ---------- */
// 把整段路線切成走路和每一班車；車站位置沒有資料時整段一起畫
function legParts(leg) {
  const line = leg.line && leg.line.length > 1 ? leg.line : [[leg.from.lat, leg.from.lon], [leg.to.lat, leg.to.lon]], rides = leg.tr && !leg.known ? leg.tr.legs : [];
  if (!rides.length || !leg.line || rides.some(r => !r.p || !r.q)) return [{ pts: line, walk: leg.mode === 'walk', rough: !leg.line }];
  const near = (p, from) => { let best = from, d = Infinity; for (let i = from; i < line.length; i++) { const k = kmBetween({ lat: p[0], lon: p[1] }, { lat: line[i][0], lon: line[i][1] }); if (k < d) { d = k; best = i; } } return best; };
  const parts = []; let at = 0, last = null;
  for (const r of rides) {
    const a = near(r.p, at), b = near(r.q, a);
    parts.push({ pts: [...(last ? [last] : []), ...line.slice(at, a + 1), r.p], walk: true }, { pts: [r.p, ...line.slice(a + 1, b), r.q], color: r.c });
    at = b; last = r.q;
  }
  parts.push({ pts: [last, ...line.slice(at + 1)], walk: true });
  return parts.filter(p => p.pts.length > 1);
}
const pickedLeg = s => { const id = ui.leg && ui.leg.day === ui.day ? ui.leg.id : ''; if (!id) return null; const r = s.rows.find(x => x.stop.id === id); return id === 'back' ? s.back && s.back.leg : r && r.leg; };
function drawLeg(t, leg, color) {
  const pts = [];
  for (const p of legParts(leg)) {
    pts.push(...p.pts);
    if (p.walk || p.rough) { L.polyline(p.pts, { color: '#fff', weight: 8, opacity: .9 }).addTo(layer); L.polyline(p.pts, { color: '#16324A', weight: 5, dashArray: '1 9' }).addTo(layer); }
    else { L.polyline(p.pts, { color: '#fff', weight: 11, opacity: .95 }).addTo(layer); L.polyline(p.pts, { color: '#16222C', weight: 8 }).addTo(layer); L.polyline(p.pts, { color: p.color || color, weight: 6 }).addTo(layer); }
  }
  return pts;
}
// 地圖定位好之後才放標籤：先放朝外的方向，會疊到就換邊，真的放不下就點圓點再顯示
function legLabels(leg) {
  const tr = leg.tr && !leg.known ? leg.tr : null, slim = mapEl.clientWidth < 600, used = [], w = slim ? 114 : 152, h = slim ? 38 : 58;
  if (!tr) return;
  const boxOf = (o, d) => { const x = d === 'left' ? o.x - w - 10 : d === 'right' ? o.x + 10 : o.x - w / 2, y = d === 'top' ? o.y - h - 10 : d === 'bottom' ? o.y + 10 : o.y - h / 2; return [x, y, x + w, y + h]; };
  const free = b => b[0] >= 0 && b[1] >= 0 && b[2] <= mapEl.clientWidth && b[3] <= mapEl.clientHeight && used.every(u => b[0] >= u[2] || b[2] <= u[0] || b[1] >= u[3] || b[3] <= u[1]);
  const label = (at, text, dir) => {
    const o = map.latLngToContainerPoint(at), d = [dir, 'bottom', 'top', 'left', 'right'].find(x => free(boxOf(o, x)));
    if (d) used.push(boxOf(o, d));
    L.circleMarker(at, { radius: 6, color: '#16222C', weight: 2, fillColor: '#fff', fillOpacity: 1 }).addTo(layer).bindTooltip(text, { permanent: !!d, direction: d || 'auto', className: 'station', offset: { left: [-8, 0], right: [8, 0], top: [0, -8], bottom: [0, 8] }[d] || [0, 0] });
  };
  const side = (p, q) => slim ? (p[0] >= q[0] ? 'top' : 'bottom') : p[1] <= q[1] ? 'left' : 'right', line = n => slim ? '' : `<br>${esc(n)}`;
  if (tr) tr.legs.forEach((r, i) => {
    if (!r.p || !r.q) return;
    const next = tr.legs[i + 1], swap = next && next.p && kmBetween({ lat: r.q[0], lon: r.q[1] }, { lat: next.p[0], lon: next.p[1] }) < .4, prev = tr.legs[i - 1], joined = prev && prev.q && kmBetween({ lat: prev.q[0], lon: prev.q[1] }, { lat: r.p[0], lon: r.p[1] }) < .4;
    if (!joined) label(r.p, `<b>${clockAt(r.d, tr.tz)} 上車</b><br>${esc(r.f)}${line(r.n)}`, side(r.p, r.q));
    label(r.q, swap ? `<b>${clockAt(next.d, tr.tz)} 轉車</b><br>${esc(r.t)}${line(next.n)}` : `<b>${clockAt(r.a, tr.tz)} 下車</b><br>${esc(r.t)}`, side(r.q, r.p));
  });
}
ACT.legMap = el => {
  const id = el.dataset.id, same = ui.leg && ui.leg.day === ui.day && ui.leg.id === id, y = el.getBoundingClientRect().top;
  ui.leg = same ? null : { day: ui.day, id };
  render();
  // 展開後讓點的那一段留在原處，也不要被上面的地圖蓋住
  const now = $(`.tl [data-act=legMap][data-id="${CSS.escape(id)}"]`), box = $('.mapwrap'), top = matchMedia('(min-width:960px)').matches || same ? 0 : box.offsetHeight + 8;
  if (now) scrollBy(0, now.getBoundingClientRect().top - Math.max(Math.min(y, innerHeight - 80 - now.closest('.leg').offsetHeight), top));
};
ACT.legOff = () => { ui.leg = null; render(); };

/* ---------- 顯示 ---------- */
// 行程頁用的短版：線名、第一段上車到最後一段下車的時間
const trShort = (tr, date) => !tr || tr.date !== date ? '' : `${tr.legs.map(l => esc(l.n)).join(' → ')}，<span class="nw">${clockAt(tr.legs[0].d, tr.tz)}–${clockAt(tr.legs[tr.legs.length - 1].a, tr.tz)}</span>${tr.wait > 60 ? `，要等 ${dur(tr.wait)}` : ''}${tr.guess ? '（推估）' : ''}`;
const trText = (tr, date) => !tr || tr.date !== date ? '' : `${tr.legs.map(l => `${esc(l.n)} ${clockAt(l.d, tr.tz)} ${esc(l.f)} → ${clockAt(l.a, tr.tz)} ${esc(l.t)}`).join('，再轉 ')}${tr.wait > 60 ? `。要等 ${dur(tr.wait)} 才有車` : ''}${tr.guess ? `。那天的班表還沒公布，用 ${dateLabel(tr.guess)} 的推估` : ''}`;
const trStatus = () => trState.busy ? '正在查班次，查到會自動填入…' : trState.msg || (navigator.onLine ? '' : '目前離線，沒查過的班次先用估算。');
const trCredit = '班次資料來自 <a href="https://transitous.org/sources/" target="_blank" rel="noopener">Transitous</a>，可能不完整，出發前請再確認一次。';

// 比較視窗：地鐵、公車、火車各查一次
function queueCompare() {
  const t = trip(), { id, from } = ui.compare, p = need(t.places, id), s = p.day === null ? null : schedule(t, p.day, routes), r = s && s.rows.find(x => x.stop.id === id);
  if (!r || !r.leg || s.date < nowIn(t.tz).date) return;
  const ms = zoned(s.date, r.leave, legTz(t, from));
  trState.extra = compareModes(from, p, p.known, routes, c => c, 'all').filter(x => !x.known && x.mode !== p.mode && Object.hasOwn(TR_MODES, x.mode)).map(x => ({ t, a: { lat: from.lat, lon: from.lon }, b: { lat: p.lat, lon: p.lon }, mode: x.mode, date: s.date, by: 'd', ms }));
  ui.compare.qs = trState.extra.slice();
  runTransit();
}
const compareView = compareSheet;
compareSheet = (id, from) => {
  const fresh = !ui.compare || ui.compare.id !== id || !$('#sheet').open || !$('#sheet .compare'), qs = fresh ? null : ui.compare.qs;
  (qs || []).forEach(q => { const r = lookTrip(q); if (r.hit) putTrip(q, r); });
  compareView(id, from);
  ui.compare.qs = qs;
  $('#sheet .compare').insertAdjacentHTML('beforeend', `<p class="hint">${trStatus()} ${trCredit}</p>`);
  if (fresh) queueCompare();
};
const refreshCompare = () => compareSheet(ui.compare.id, ui.compare.from);
addEventListener('online', () => { trState.until = 0; runTransit(); });
