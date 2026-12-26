// 純計算邏輯：日期、距離、時間表、排順序、行李建議。不碰畫面。
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

/* ---------- 日期與時間 ---------- */
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const diffDays = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);
function addMonths(d, n) {
  const [y, m, day] = d.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(day, last))).toISOString().slice(0, 10);
}
const toMin = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
function hhmm(min) {
  min = Math.round(min);
  const m = ((min % 1440) + 1440) % 1440;
  const s = String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  return min >= 1440 ? '隔天 ' + s : min < 0 ? '前一天 ' + s : s;
}
function dur(min) {
  min = Math.round(min);
  if (min < 60) return min + ' 分';
  return Math.floor(min / 60) + ' 小時' + (min % 60 ? ' ' + (min % 60) + ' 分' : '');
}
// 建立時間格式很花時間，同一個時區重複使用。時區不認得時會丟出錯誤
const fmtMemo = {};
const fmtIn = (tz, o) => fmtMemo[tz + JSON.stringify(o)] ||= new Intl.DateTimeFormat('sv-SE', { ...(tz ? { timeZone: tz } : {}), ...o });
function nowIn(tz) {
  const o = { dateStyle: 'short', timeStyle: 'short' };
  let s;
  try { s = fmtIn(tz, o).format(new Date()); } catch { s = fmtIn('', o).format(new Date()); }
  const [date, time] = s.split(' ');
  return { date, time, min: toMin(time) };
}
const dateLabel = d => {
  const x = new Date(d + 'T00:00:00Z');
  return `${x.getUTCMonth() + 1}/${x.getUTCDate()}（${'日一二三四五六'[x.getUTCDay()]}）`;
};

/* ---------- 距離與交通時間 ---------- */
const hasLoc = p => !!p && Number.isFinite(p.lat) && Number.isFinite(p.lon);
function kmBetween(a, b) {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
function estimate(a, b, mode) {
  const km = kmBetween(a, b) * 1.3;
  let min;
  if (mode === 'walk') min = km / 4.5 * 60;
  else if (mode === 'bike') min = 3 + km / 13 * 60;
  else if (mode === 'subway') min = 12 + km / 28 * 60;
  else if (mode === 'bus') min = 10 + km / 14 * 60;
  else if (mode === 'train') min = km > 150 ? 50 + km / 180 * 60 : 25 + km / 70 * 60;   // 長途當作高鐵或新幹線
  else if (mode === 'drive' || mode === 'taxi') min = (mode === 'taxi' ? 5 : 0) + (km > 50 ? 20 + km / 70 * 60 : 5 + km / 28 * 60);
  else min = km > 50 ? 40 + km / 80 * 60 : 10 + km / 22 * 60;
  return { km, min: Math.max(1, Math.round(min)) };
}
const pickMode = (a, b, wanted) => wanted && wanted !== 'auto' ? wanted : (kmBetween(a, b) * 1.3 <= 1.5 ? 'walk' : 'transit');
const legKey = (a, b, mode) => [mode, a.lat.toFixed(5), a.lon.toFixed(5), b.lat.toFixed(5), b.lon.toFixed(5)].join('|');
// 同樣兩點之間的距離、編號和估算時間只算一次，自動排程會重複問上萬次。位置或交通工具改了就重算
const legMemo = new WeakMap();
function legBase(a, b, wanted) {
  let near = legMemo.get(a);
  if (!near) legMemo.set(a, near = new WeakMap());
  const old = near.get(b);
  if (old && old.wanted === wanted && old.at[0] === a.lat && old.at[1] === a.lon && old.at[2] === b.lat && old.at[3] === b.lon) return old;
  const mode = pickMode(a, b, wanted), id = legKey(a, b, mode), road = ROAD_OF[mode];
  const r = { wanted, at: [a.lat, a.lon, b.lat, b.lon], mode, id, road, key: road ? legKey(a, b, road) : id, est: estimate(a, b, mode) };
  near.set(b, r);
  return r;
}
// known：使用者自己填的實際時間 { 路段: { min, cost } }，起點或終點換了就不適用
function makeLeg(a, b, wanted, routes, known) {
  if (!hasLoc(a) || !hasLoc(b)) return null;
  const { mode, id, road, key, est } = legBase(a, b, wanted), hit = routes && routes[key], mine = known && known[id];
  const e = hit ? { km: hit.km, min: hit.min + (mode === 'taxi' ? 5 : 0) } : { ...est };
  if (mine && mine.min) e.min = mine.min;
  return { mode, key, road, known: !!(mine && mine.min), cost: mine ? mine.cost : undefined, from: { lat: a.lat, lon: a.lon }, to: { lat: b.lat, lon: b.lon }, km: e.km, min: e.min, real: !!hit, line: hit && hit.line, tr: hit && hit.tr };
}

// 各種交通工具排名。綜合分數（越低越好）＝分鐘＋費用換算＋走太遠的負擔
const MODE_COST = { walk: 0, bike: 1, bus: 1, subway: 1, train: 2, drive: 3, taxi: 4 };
const MODE_KM = { walk: [0, 6], bike: [0, 15], subway: [0.8, 60], bus: [0.5, 50], train: [10, 1e9], taxi: [0.8, 120], drive: [0.8, 1e9] };
// car：這趟有自己開車。沒有的話，開車要多算租車、停車的時間和麻煩
function compareModes(a, b, known, routes, toTwd, sort, car) {
  const km = kmBetween(a, b) * 1.3;
  const pay = r => r.cost != null ? toTwd(r.cost) / 15 : MODE_COST[r.mode] * 5 + (r.mode === 'taxi' ? km * 3 : 0);
  const score = r => sort === 'fast' ? r.min + pay(r) / 100 : sort === 'cheap' ? pay(r) * 100 + r.min : r.min + pay(r) + (r.mode === 'walk' ? Math.max(0, km - 2) * 8 : r.mode === 'drive' && !car ? 45 : 0);
  return Object.keys(MODE_COST).map(m => makeLeg(a, b, m, routes, known)).filter(r => r && (r.known || (km >= MODE_KM[r.mode][0] && km <= MODE_KM[r.mode][1])))
    .sort((x, y) => score(x) - score(y));
}
// 門票排名：價格 70 分＋三種條件各 10 分
function rankOffers(offers, rateOf) {
  const list = offers.map(o => { const r = rateOf(o.cur); return { o, twd: r ? o.price * r : null }; }), ok = list.filter(x => x.twd !== null), min = Math.min(...ok.map(x => x.twd));
  ok.forEach(x => { x.score = Math.round(70 * (x.twd > 0 ? min / x.twd : 1) + (x.o.cancel ? 10 : 0) + (x.o.fast ? 10 : 0) + (x.o.extra ? 10 : 0)); x.more = x.twd - min; x.low = x.more < 0.5; });
  ok.sort((a, b) => b.score - a.score || a.twd - b.twd).forEach((x, i) => { x.rank = i + 1; });
  return [...ok, ...list.filter(x => x.twd === null)];
}
function cleanUrl(v) {
  v = String(v ?? '').trim();
  if (!v) return '';
  if (!/^[a-z][a-z\d+.-]*:/i.test(v)) v = 'https://' + v;
  try { const u = new URL(v); return /^https?:$/.test(u.protocol) && u.hostname.includes('.') ? u.href : ''; } catch { return ''; }
}

/* ---------- 每日時間表 ---------- */
const dayCount = t => diffDays(t.start, t.end) + 1;
const stopsOf = (t, day) => t.places.filter(p => p.day === day);
const wishOf = t => t.places.filter(p => p.day === null);
const hotelBefore = (t, date) => t.bookings.find(b => b.type === 'hotel' && b.endDate && b.date < date && date <= b.endDate);
const hotelTonight = (t, date) => t.bookings.find(b => b.type === 'hotel' && b.endDate && b.date <= date && date < b.endDate);
const exitOf = p => p.out && hasLoc(p.out) ? p.out : p;   // 搭完飛機／火車後的位置

/* ---------- 飛機與火車：時間一律是當地時間 ---------- */
const isRide = b => !!b && (b.type === 'flight' || b.type === 'train');
// 沒填抵達日期時的推測：有兩地位置就用距離和經度時差估，選最接近的日期；沒有位置就看時間是否變早。
// 機票沒選機場時，去程當成台灣到目的地、回程相反。
function guessArrive(b, t) {
  const dep = toMin(b.time), arr = toMin(b.endTime), tw = { lat: 25.08, lon: 121.23 };
  let from = b.loc, to = b.loc2;
  if (b.type === 'flight' && t && hasLoc(t) && (!hasLoc(from) || !hasLoc(to))) {
    if (b.date <= t.start) { from = hasLoc(from) ? from : tw; to = hasLoc(to) ? to : t; }
    else if (b.date >= addDays(t.end, -1)) { from = hasLoc(from) ? from : t; to = hasLoc(to) ? to : tw; }
  }
  if (!hasLoc(from) || !hasLoc(to)) return addDays(b.date, arr < dep ? 1 : 0);
  const travel = b.type === 'flight' ? 40 + kmBetween(from, to) / 800 * 60 : kmBetween(from, to) * 1.2 / 120 * 60;
  const expect = dep + travel + (to.lon - from.lon) * 4;
  const off = [0, 1, -1, 2].reduce((best, k) => Math.abs(arr + k * 1440 - expect) < Math.abs(arr + best * 1440 - expect) ? k : best, 0);
  return addDays(b.date, off);
}
function arrivalOf(b, t) {
  if (!isRide(b) || !b.date || !b.time || !b.endTime) return null;
  const date = b.arriveDate || guessArrive(b, t);
  return { date, off: diffDays(b.date, date), min: toMin(b.endTime), guess: !b.arriveDate };
}
const offTime = (off, min, date) => (off === 0 ? '' : off === 1 ? '隔天 ' : off === -1 ? '前一天 ' : dateLabel(date) + ' ') + hhmm(min);
const callPlace = b => b.type === 'flight' ? '機場' : b.type === 'train' ? '車站' : '現場';
// 前一天（或更早）出發、這天才抵達的班次；at 是入境後可以離開的時間
function landingOn(t, date) {
  return t.bookings.map(b => ({ b, a: arrivalOf(b, t) })).filter(x => x.a && x.a.date === date && x.b.date < date)
    .map(x => ({ b: x.b, min: x.a.min, guess: x.a.guess, at: x.a.min + (x.b.type === 'flight' ? 60 : 0), loc: hasLoc(x.b.loc2) ? x.b.loc2 : null }))
    .sort((x, y) => y.at - x.at)[0] || null;
}
// 隔天凌晨出發、這天晚上就要先到的班次
function earlyRides(t, date, routes, from) {
  return t.bookings.filter(b => b.type !== 'hotel' && b.time && b.date === addDays(date, 1) && toMin(b.time) - (b.lead || 0) < 0).map(b => {
    const at = 1440 + toMin(b.time) - (b.lead || 0), leg = from && hasLoc(b.loc) && kmBetween(from, b.loc) < 400 ? makeLeg(from, b.loc, 'auto', routes) : null;
    return { b, at, leg, leave: leg ? at - leg.min : at };
  }).sort((x, y) => x.leave - y.leave);
}

const DAY_LIMIT = 21.5 * 60;
/* ---------- 用餐時間 ---------- */
const mealsOn = (t, day) => !!t.meals && !(t.noMeals || {})[day];
// food：true／false 是自己勾的；沒勾過就看訂位類型和店名
const isFood = (t, p) => typeof p.food === 'boolean' ? p.food : p.bookingId ? (t.bookings.find(b => b.id === p.bookingId) || {}).type === 'food' : FOOD_RE.test(p.name);
const mealGap = (r, m) => { const a = r.begin, b = a + Math.max(1, r.stop.stay || 0); return b <= m.from ? m.from - b + 1 : a >= m.to ? a - m.to + 1 : 0; };   // 離那段用餐時間多久，0 代表重疊
// live：今天頁的回報 { rec: { 地點編號: { in, out, lateIn, lateOut, skip } }, now }，只影響算出來的時間，不改計畫
function schedule(t, day, routes, order, live) {
  const rec = (live && live.rec) || {}, stops = (order || stopsOf(t, day)).filter(s => !(rec[s.id] || {}).skip), date = addDays(t.start, day);
  const first = hotelBefore(t, date), last = hotelTonight(t, date), landed = landingOn(t, date);
  const chosen = t.dayStart && t.dayStart[day];
  const startAt = landed ? Math.max(landed.at, chosen ? toMin(chosen) : 0) : toMin(chosen || '09:00');
  const booked = s => s.bookingId && t.bookings.find(b => b.id === s.bookingId);
  // 走一遍行程；meals 是這次要留的用餐時間。位置：出發前（meals）、同一站中間（inside）、最後一站之後（tail）、回住宿後（after）
  const walk = meals => {
    const rows = [], todo = meals.slice(), missed = [], tail = [], after = [];
    let prev = landed ? landed.loc : first && first.loc && hasLoc(first.loc) ? first.loc : null, free = startAt, idle = 0;
    stops.forEach((s, i) => {
      const leg = prev ? makeLeg(prev, s, s.mode, routes, s.known) : null, legMin = leg ? leg.min : 0, did = rec[s.id] || {}, b = booked(s);
      const need = s.fixed ? toMin(s.fixed) - (s.lead || 0) : null, arr = b && s.fixed ? arrivalOf(b, t) : null;
      const calc = extra => {
        let leave = free;
        if (need !== null) leave = i === 0 && !landed ? need - legMin : Math.max(free, need - legMin);
        if (i && (rec[stops[i - 1].id] || {}).out != null) leave = free;   // 已經離開上一站
        leave += did.lateIn || 0;
        if (did.in != null) leave = did.in - legMin;
        const arrive = leave + legMin, begin = need !== null ? Math.max(arrive, toMin(s.fixed)) : arrive;
        // 有抵達時間的班次，之後的行程從抵達地的當地時間接著算
        let depart = (arr ? arr.off * 1440 + arr.min + begin - toMin(s.fixed) : begin + (s.stay || 0) + extra) + (s.after || 0) + (did.lateOut || 0);
        if (did.out != null) depart = did.out;
        else if (did.in != null && !arr) depart = Math.max(depart, live.now);   // 還沒離開，後面跟著順延
        return { leave, arrive, begin, depart };
      };
      const before = [], inside = [];
      let x = calc(0);
      while (todo.length) {
        const m = todo[0], latest = m.to - MEAL_MIN;
        if (free <= latest && x.depart <= latest) break;   // 這一站結束後再吃還來得及
        todo.shift();
        if (free > latest) continue;   // 這天開始得晚，那一餐已經過了
        const at = Math.max(free, m.from), wait = at - free, set = did.in != null ? did.in : need;   // set：不能改的時間
        const inner = need === null && !b && did.out == null && x.begin <= latest;
        if (set !== null ? at + MEAL_MIN <= set - legMin : wait <= 30 || (!inner && wait <= 90)) { before.push(at); if (set === null) idle += wait; free = at + MEAL_MIN; }
        else if (inner) inside.push(x.begin >= m.from ? x.begin : m.from + 30);   // 在這一站停留很久：中途吃，停留時間往後延
        else if (!isRide(b)) missed.push(m);
        x = calc(inside.length * MEAL_MIN);
      }
      rows.push({ stop: s, leg, ...x, need, arr, free, meals: before, inside, late: need !== null ? Math.max(0, x.arrive - need) : 0, gap: i ? x.leave - free : 0 });
      free = arr && arr.off < 0 ? Math.max(x.depart, startAt) : x.depart; prev = exitOf(s);
    });
    const end = rows[rows.length - 1], night = !!(end && end.arr && end.arr.off > 0);   // 最後一站是過夜班次
    const leg = !night && last && last.loc && hasLoc(last.loc) && prev && end && hasLoc(prev) && kmBetween(prev, last.loc) > 0.05 ? makeLeg(prev, last.loc, 'auto', routes) : null;
    if (end && !night && !(isRide(booked(end.stop)) && day === dayCount(t) - 1)) for (const m of todo) {
      const latest = m.to - MEAL_MIN, home = free + (leg ? leg.min : 0), at = Math.max(free, m.from), wait = at - free;
      if (free > latest) continue;
      if (!after.length && (wait <= 30 || (home > latest && wait <= 90))) { tail.push(at); idle += wait; free = at + MEAL_MIN; }
      else if (home <= latest) after.push(Math.max(home, m.from));
    }
    return { rows, prev, free, tail, after, missed, idle, night, end, back: leg ? { hotel: last, leg, arrive: free + leg.min } : null, late: rows.reduce((a, r) => a + r.late, 0) };
  };
  let w = walk([]); const missed = [];
  if (mealsOn(t, day)) {
    const use = [];
    for (const m of MEALS) {
      if (w.rows.some(r => isFood(t, r.stop) && mealGap(r, m) === 0)) continue;   // 那段時間已經有餐廳
      const y = walk([...use, m]);
      if (y.missed.length || y.late > w.late) missed.push(m.name); else { use.push(m); w = y; }   // 不為了吃飯讓預約遲到
    }
  }
  const { rows, prev, free, back, night, end: tail } = w;
  const base = last && last.loc && hasLoc(last.loc) ? last.loc : prev && hasLoc(prev) ? prev : null;
  const early = earlyRides(t, date, routes, base).map(e => {
    const direct = prev && hasLoc(prev) && hasLoc(e.b.loc) && kmBetween(prev, e.b.loc) < 400 ? makeLeg(prev, e.b.loc, 'auto', routes).min : 0;
    return { ...e, tight: rows.length > 0 && !night && free + direct > e.at };
  });
  const legs = rows.map(r => r.leg).concat(back ? back.leg : null).filter(Boolean);
  return {
    date, startAt, rows, back, first, legs, landed, early, night,
    limit: night ? tail.begin : Math.min(DAY_LIMIT, early.length ? early[0].leave : DAY_LIMIT),
    checkout: first && first.endDate === date ? first : null,
    travel: legs.reduce((a, l) => a + l.min, 0), km: legs.reduce((a, l) => a + l.km, 0),
    end: back ? back.arrive : night ? tail.begin : free, lateSum: w.late, gapSum: w.idle + rows.reduce((a, r) => a + r.gap, 0),
    tailMeals: w.tail, afterMeals: w.after, missed,
  };
}

/* ---------- 自動排順序 ---------- */
// 公休日、適合時段、鎖定
const closedOn = (p, date) => (p.closed || []).includes(new Date(date + 'T00:00:00Z').getUTCDay());
const slotGap = (p, min) => { const s = SLOTS[p.slot]; return !s ? 0 : min < s[1] ? s[1] - min : min >= s[2] ? min - s[2] + 1 : 0; };
const isLocked = (t, day) => !!(t.locked || {})[day];
const wantOf = p => WANTS[p.want] ? p.want : 'want';

const costOf = (t, day, order) => costFrom(t, day, schedule(t, day, null, order));
const costFrom = (t, day, s) => {   // s：已經算好的時間表
  const slot = s.rows.reduce((a, r) => a + Math.min(180, slotGap(r.stop, r.begin)), 0);
  const food = mealsOn(t, day) ? s.rows.reduce((a, r) => a + (isFood(t, r.stop) && !r.stop.fixed ? Math.min(180, ...MEALS.map(m => mealGap(r, m))) : 0), 0) : 0;   // 餐廳盡量排在用餐時間
  return s.travel + 90 * s.missed.length + 0.4 * (slot + food) + 0.2 * s.gapSum + 20 * s.lateSum + 3 * Math.max(0, s.end - s.limit);
};
function improve(order, cost) {
  let best = order, bc = cost(order), again = true;
  while (again) {
    again = false;
    for (let i = 0; i < best.length; i++) for (let j = 0; j < best.length; j++) {
      if (i === j) continue;
      const moved = best.slice(); moved.splice(j, 0, moved.splice(i, 1)[0]);
      const tries = [moved];
      if (i < j) tries.push([...best.slice(0, i), ...best.slice(i, j + 1).reverse(), ...best.slice(j + 1)]);
      for (const o of tries) { const c = cost(o); if (c < bc - 1e-6) { best = o; bc = c; again = true; } }
    }
  }
  return [best, bc];
}
function bestOrder(t, day) {
  const now = stopsOf(t, day), cost = o => costOf(t, day, o);
  if (now.length < 2) return now;
  let best = now, bc = cost(now);
  const consider = o => { const c = cost(o); if (c < bc - 1e-6) { best = o; bc = c; } };
  if (now.length <= 7) {
    const walk = (done, rest) => {
      if (!rest.length) return consider(done);
      rest.forEach((x, i) => walk([...done, x], [...rest.slice(0, i), ...rest.slice(i + 1)]));
    };
    walk([], now);
    return best;
  }
  const seeds = [now, now.slice().sort((a, b) => (a.fixed ? toMin(a.fixed) : 720) - (b.fixed ? toMin(b.fixed) : 720))];
  for (let k = 1; k < Math.min(now.length, 6); k++) seeds.push([...now.slice(k), ...now.slice(0, k)]);
  seeds.forEach(s => consider(improve(s, cost)[0]));
  return best;
}
function setOrder(t, day, ordered) {
  t.places = t.places.filter(p => !ordered.includes(p)).concat(ordered);
  ordered.forEach(p => { p.day = day; });
}
// 只移動 fresh 裡的地點，其他地點維持原本的先後
function settle(t, day, fresh) {
  let order = stopsOf(t, day), cost = costOf(t, day, order), again = true;
  while (again) {
    again = false;
    for (const p of order.filter(x => fresh.has(x))) {
      const rest = order.filter(x => x !== p);
      for (let i = 0; i <= rest.length; i++) {
        const o = [...rest.slice(0, i), p, ...rest.slice(i)], c = costOf(t, day, o);
        if (c < cost - 1e-6) { order = o; cost = c; again = true; }
      }
    }
  }
  return order;
}
/* ---------- 分區 ---------- */
const NEAR = 1.5;   // 公里，這個距離內算同一區
const isNear = (a, b) => hasLoc(a) && hasLoc(b) && kmBetween(a, b) <= NEAR;
const nearCount = (order, p) => order.filter(x => x !== p && !x.out && isNear(x, p)).length;
// 把相近的地點合成一區。每區的份量不超過一天；區數比天數多時，再合併最近的兩區。
function areaGroups(items, days) {
  const load = x => (x.stay || 0) + 20, sum = items.reduce((a, x) => a + load(x), 0), soft = Math.min(600, Math.max(240, sum / days * 1.3));
  let g = items.map(x => ({ list: [x], load: load(x) }));
  const d = items.map(a => items.map(b => kmBetween(a, b)));
  for (;;) {
    let best = null;
    for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) {
      const km = d[i][j], all = g[i].load + g[j].load;
      if (all > 600 || (best && km >= best.km) || !(km <= 1 || (all <= soft && (km <= 2.5 || g.length > days)))) continue;
      best = { i, j, km };
    }
    if (!best) return g.map(x => x.list);
    const { i, j } = best, ni = g[i].list.length, nj = g[j].list.length;
    for (let k = 0; k < g.length; k++) d[i][k] = d[k][i] = (ni * d[i][k] + nj * d[j][k]) / (ni + nj);
    d[i][i] = 0; d.splice(j, 1); d.forEach(r => r.splice(j, 1));
    g[i] = { list: [...g[i].list, ...g[j].list], load: g[i].load + g[j].load }; g.splice(j, 1);
  }
}
// 在某一天的既有順序中，找出插入 p 最順的位置。strict：不能排太晚、不能害預約遲到
function bestSpot(t, day, cur, p, strict = true) {
  const now = schedule(t, day, null, cur), base = costFrom(t, day, now), { lateSum: was, missed: gone } = now;
  let best = null;
  for (let i = 0; i <= cur.length; i++) {
    const o = [...cur.slice(0, i), p, ...cur.slice(i)], s = schedule(t, day, null, o);
    if (strict && (s.end > s.limit || s.lateSum > was || (!p.fixed && s.missed.length > gone.length))) continue;
    const c = costFrom(t, day, s) - base;
    if (!best || c < best.c) best = { c, o };
  }
  return best;
}
const dayLoad = list => list.reduce((a, s) => a + (s.stay || 0), 0);
// 份量盡量平均，而且不要讓某天整天空著
const fairLoad = (t, items, free) => (dayLoad(items.filter(p => p.day === null)) + free.reduce((a, d) => a + dayLoad(stopsOf(t, d)), 0)) / Math.max(1, free.length);
const heavy = (list, fair) => { const n = dayLoad(list); return 0.12 * n + 0.5 * Math.max(0, n - fair) - (list.some(x => !x.bookingId) ? 45 : 0); };
// 一區一區排：先找能放進最多個的那天，再比交通時間。放不下的才拆到別天
function assignAreas(t, items, free) {
  const okDays = p => free.filter(d => !closedOn(p, addDays(t.start, d))).length;
  const groups = areaGroups(items, free.length).map(list => ({ list, ok: Math.min(...list.map(okDays)), load: dayLoad(list) })).sort((a, b) => a.ok - b.ok || b.load - a.load), fair = fairLoad(t, items, free);
  for (const g of groups) {
    let rest = g.list;
    while (rest.length) {
      let best = null;
      for (const d of free) {
        const old = stopsOf(t, d), done = [];
        let cur = old;
        for (const p of rest) {
          if (closedOn(p, addDays(t.start, d))) continue;
          const s = bestSpot(t, d, cur, p);
          if (s) { cur = s.o; done.push(p); }
        }
        const c = costOf(t, d, cur) - costOf(t, d, old) + heavy(cur, fair) - heavy(old, fair) - 40 * Math.min(2, done.filter(p => nearCount(old, p)).length);
        if (done.length && (!best || done.length > best.done.length || (done.length === best.done.length && c < best.c))) best = { d, o: cur, done, c };
      }
      if (!best) break;
      setOrder(t, best.d, best.o);
      rest = rest.filter(p => !best.done.includes(p));
    }
  }
}
// 收尾：某個地點換到另一天明顯更順時就換過去
function polish(t, items, free) {
  const fair = fairLoad(t, [], free);
  for (let pass = 0, again = true; again && pass < 3; pass++) {
    again = false;
    for (const p of items) {
      if (p.day === null) continue;
      const cur = stopsOf(t, p.day), without = cur.filter(x => x !== p);
      const now = costOf(t, p.day, cur) - costOf(t, p.day, without) + heavy(cur, fair) - heavy(without, fair) - 80 * Math.min(4, nearCount(without, p));
      let best = null;
      for (const d of free) {
        if (d === p.day || closedOn(p, addDays(t.start, d))) continue;
        const list = stopsOf(t, d), s = bestSpot(t, d, list, p);
        if (!s) continue;
        const c = s.c + heavy(s.o, fair) - heavy(list, fair) - 80 * Math.min(4, nearCount(list, p));
        if (c < now - 3 && (!best || c < best.c)) best = { c, d, o: s.o };
      }
      if (best) { setOrder(t, best.d, best.o); again = true; }
    }
  }
}
const freeDays = (t, from) => Array.from({ length: dayCount(t) }, (_, d) => d).filter(d => d >= from && !isLocked(t, d));
function whyNot(t, p, from) {
  if (!hasLoc(p)) return '還沒設定位置，請先補上';
  const n = dayCount(t), free = freeDays(t, from);
  if (!free.length) return from > 0 ? '剩下的日子都鎖定了' : '每一天都鎖定了';
  const open = free.filter(d => !closedOn(p, addDays(t.start, d)));
  if (!open.length) return free.length < n ? '可以排的日子都遇到公休日' : '旅程的每一天都是公休日';
  const fits = (d, o, was) => { const s = schedule(t, d, null, o); return { late: s.lateSum > was, long: s.end > s.limit }; };
  if (open.every(d => fits(d, [p], 0).long)) return `停留 ${dur(p.stay)}加上路程，一天之內排不下`;
  const noMeal = open.some(d => { const cur = stopsOf(t, d); return mealsOn(t, d) && !p.fixed && Array.from({ length: cur.length + 1 }, (_, i) => schedule(t, d, null, [...cur.slice(0, i), p, ...cur.slice(i)])).some(s => s.end <= s.limit && s.missed.length); });
  const late = open.some(d => { const cur = stopsOf(t, d), was = schedule(t, d, null, cur).lateSum; return Array.from({ length: cur.length + 1 }, (_, i) => fits(d, [...cur.slice(0, i), p, ...cur.slice(i)], was)).some(f => f.late && !f.long); });
  return late ? '排進去會讓有固定時間的行程遲到' : noMeal ? '排進去會沒有時間吃飯' : `${open.length < n ? '可以去的日子' : '每一天'}都排滿了，請先移走一些地點或縮短停留`;
}
// 把想去清單分到每一天：先必去、再想去，備案不排。相近的地點盡量同一天。
// 鎖定的天和 from 以前的天不動；其他天只插入新地點，不改原本的先後順序。
function planAll(t, from = 0) {
  const free = freeDays(t, from), had = Object.fromEntries(free.map(d => [d, stopsOf(t, d).length])), wish = wishOf(t);
  if (free.length) {
    for (const k of ['must', 'want']) assignAreas(t, wish.filter(p => wantOf(p) === k && hasLoc(p)), free);
    polish(t, wish, free);
  }
  const fresh = new Set(wish.filter(p => p.day !== null));
  for (const d of free) if (stopsOf(t, d).some(p => fresh.has(p))) setOrder(t, d, had[d] < 2 ? bestOrder(t, d) : settle(t, d, fresh));
  const left = wishOf(t);
  return { placed: fresh.size, missed: left.filter(p => wantOf(p) === 'must').map(p => ({ id: p.id, name: p.name, why: whyNot(t, p, from) })), backup: left.filter(p => wantOf(p) === 'backup').length, left: left.filter(p => wantOf(p) === 'want').length };
}
// 相近卻排在不同天的組數、總路程
function spread(t) {
  const list = t.places.filter(p => p.day !== null && !p.bookingId && hasLoc(p));
  let split = 0, km = 0;
  list.forEach((a, i) => list.slice(i + 1).forEach(b => { if (a.day !== b.day && isNear(a, b)) split++; }));
  for (let d = 0; d < dayCount(t); d++) km += schedule(t, d, null).km;
  return { split, km };
}
// 依區域重新排全部，只算出結果，不改原本的旅程。
// 不動：訂位、有固定時間的地點、沒有位置的地點、鎖定的天、from 以前的天。
function regionPlan(t0, from = 0) {
  const free = freeDays(t0, from), old = Object.fromEntries(t0.places.map(p => [p.id, p.day]));
  const canMove = p => !p.bookingId && !p.fixed && hasLoc(p) && (p.day === null ? wantOf(p) !== 'backup' : free.includes(p.day));
  if (!free.length) return null;
  const run = mode => {
    const t = JSON.parse(JSON.stringify(t0)), move = t.places.filter(canMove);
    if (mode === 'tight') {   // 行程很滿：不清空，只把個別地點換到更順的天，再補清單裡的
      const mine = move.filter(p => p.day !== null), wish = move.filter(p => p.day === null);
      polish(t, mine, free);
      for (const k of ['must', 'want', 'backup']) { const items = wish.filter(p => wantOf(p) === k); if (items.length) assignAreas(t, items, free); }
      for (const d of free) setOrder(t, d, bestOrder(t, d));
      return { t, dropped: [] };
    }
    move.forEach(p => { p.day = null; });
    const must = move.filter(p => wantOf(p) === 'must'), rest = move.filter(p => wantOf(p) !== 'must'), mine = rest.filter(p => old[p.id] !== null), wish = rest.filter(p => old[p.id] === null);
    for (const items of mode === 'all' ? [must, rest] : [must, mine, wish]) if (items.length) assignAreas(t, items, free);
    polish(t, move, free);
    for (const d of free) setOrder(t, d, bestOrder(t, d));
    return { t, dropped: move.filter(p => p.day === null && old[p.id] !== null) };
  };
  let r = run('all');
  if (r.dropped.length) r = run('mineFirst');   // 原本排好的優先，不能被清單裡的擠掉
  if (r.dropped.length) r = run('tight');
  const { t } = r, moved = t.places.filter(p => p.day !== old[p.id]);
  return {
    t, old, moved, free, before: spread(t0), after: spread(t), added: moved.filter(p => old[p.id] === null).length,
    out: t.places.filter(p => p.day === null && (old[p.id] !== null || wantOf(p) === 'must')).map(p => ({ name: p.name, was: old[p.id], why: whyNot(t, p, from) })),
  };
}
// 「移到…」的選單：每一天離這個地點多近、增加多少交通時間
function moveChoices(t, p, from = 0) {
  const list = Array.from({ length: dayCount(t) }, (_, d) => {
    const stops = stopsOf(t, d).filter(x => x !== p), spots = stops.filter(x => hasLoc(x) && !x.out), s = bestSpot(t, d, stops, p);
    return { d, stops, km: hasLoc(p) && spots.length ? Math.min(...spots.map(x => kmBetween(x, p))) : null, closed: closedOn(p, addDays(t.start, d)), locked: isLocked(t, d), past: d < from, fits: !!s, cost: s ? s.c : Infinity };
  });
  const good = list.filter(x => x.km !== null && x.fits && !x.closed && !x.locked && !x.past).sort((a, b) => a.cost - b.cost || a.km - b.km);
  if (good.length) good[0].best = true;
  return list;
}
// 趕不上預約時，找出還沒去的地點裡跳過哪一個最有用。after 是目前已到的站
function suggestSkip(t, day, routes, live, after) {
  const s = schedule(t, day, routes, null, live), at = s.rows[after] ? s.rows[after].stop.id : null;
  const lateOf = x => x.rows.slice(x.rows.findIndex(r => r.stop.id === at) + 1).reduce((a, r) => a + r.late, 0);
  const j = s.rows.findIndex((r, i) => i > after && r.late > 0), now = lateOf(s);
  if (j < 0) return null;
  const rank = { backup: 0, want: 1, must: 2 };
  const best = s.rows.slice(after + 1, j).map(r => r.stop).filter(p => !p.fixed && !p.bookingId)
    .map(p => ({ p, late: lateOf(schedule(t, day, routes, null, { ...live, rec: { ...live.rec, [p.id]: { ...live.rec[p.id], skip: true } } })) }))
    .filter(x => x.late < now)
    .sort((a, b) => (a.late > 0) - (b.late > 0) || (a.late > 0 ? a.late - b.late : 0) || rank[wantOf(a.p)] - rank[wantOf(b.p)] || a.p.stay - b.p.stay)[0];
  return { row: s.rows[j], skip: best ? best.p : null, still: best ? best.late : now };
}

/* ---------- 訂位 → 行程 ---------- */
function syncBooking(t, b) {
  const old = t.places.find(p => p.bookingId === b.id), tk = (t.tickets || []).find(x => x.bookingId === b.id);
  const day = b.date ? diffDays(t.start, b.date) : -1;
  if (day < 0 || day >= dayCount(t)) { t.places = t.places.filter(p => p.bookingId !== b.id); return false; }
  const type = BOOKING_TYPES[b.type], hotel = b.type === 'hotel';
  let stay = type.stay;
  if (tk && old) stay = old.stay;   // 從景點買票建立的訂位，沿用原本的停留時間
  if (!hotel && b.time && b.endTime) stay = (toMin(b.endTime) - toMin(b.time) + 1440) % 1440;
  const s = old || { id: tk ? tk.placeId : uid(), mode: 'auto', note: '', want: 'want', closed: [], slot: '' };
  const sameDay = old && old.day === day, sameTime = old && old.fixed === (hotel ? '' : b.time || '');
  Object.assign(s, {
    bookingId: b.id, name: b.title, day, fixed: hotel ? '' : b.time || '', lead: b.time && !hotel ? b.lead || 0 : 0,
    after: b.type === 'flight' && b.date !== t.end ? 60 : 0,   // 入境、領行李
    stay, lat: b.loc ? b.loc.lat : null, lon: b.loc ? b.loc.lon : null, address: b.loc ? b.loc.address : '', out: b.loc2 || null,
  });
  if (sameDay && sameTime) return true;
  t.places = t.places.filter(p => p !== s);
  const list = stopsOf(t, day);
  let at = list.length;
  if (s.fixed) {
    const i = list.findIndex(p => p.fixed && toMin(p.fixed) > toMin(s.fixed)), startAt = toMin((t.dayStart && t.dayStart[day]) || '09:00');
    if (i >= 0) at = i;
    if (toMin(s.fixed) - s.lead <= startAt && !list.some(p => p.fixed && toMin(p.fixed) <= toMin(s.fixed))) at = 0;   // 一早的班次排第一
  }
  list.splice(at, 0, s);
  setOrder(t, day, list);
  return true;
}
function resyncTrip(t) {
  const n = dayCount(t);
  t.places.forEach(p => { if (!p.bookingId && p.day !== null && p.day >= n) p.day = null; });
  for (const x of [t.locked || {}, t.noMeals || {}]) for (const d of Object.keys(x)) if (+d >= n) delete x[d];
  t.bookings.forEach(b => syncBooking(t, b));
}

/* ---------- 三方合併：base 是共同的起點 ---------- */
class Conflict extends Error { constructor(m) { super(m || '另一個分頁改過同一筆資料，為了不蓋掉它，這次沒有儲存。'); } }
function merge3(base, mine, theirs) {
  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b), isObj = x => x && typeof x === 'object' && !Array.isArray(x);
  if (eq(mine, theirs) || eq(mine, base)) return theirs;
  if (eq(theirs, base)) return mine;
  if (Array.isArray(mine) && Array.isArray(theirs)) {
    const b = Array.isArray(base) ? base : [];
    if (![...b, ...mine, ...theirs].every(x => isObj(x) && x.id)) throw new Conflict();
    const get = (l, id) => l.find(x => x.id === id), all = b.filter(x => get(mine, x.id) && get(theirs, x.id)).map(x => x.id);
    const seq = l => l.filter(x => all.includes(x.id)).map(x => x.id), moved = l => !eq(seq(l), all);
    if (moved(mine) && moved(theirs) && !eq(seq(mine), seq(theirs))) throw new Conflict();
    const [lead, other] = moved(mine) ? [mine, theirs] : [theirs, mine], ids = lead.map(x => x.id);
    other.forEach((x, i) => { if (!ids.includes(x.id)) ids.splice(i ? ids.indexOf(other[i - 1].id) + 1 : 0, 0, x.id); });
    return ids.map(id => {
      const B = get(b, id), M = get(mine, id), T = get(theirs, id);
      if (M && T) return merge3(B || {}, M, T);
      if (!B) return M || T;
      if (!eq(M || T, B)) throw new Conflict();   // 一邊刪除、另一邊修改
      return null;
    }).filter(Boolean);
  }
  if (isObj(mine) && isObj(theirs)) {
    const out = {};
    for (const k of new Set([...Object.keys(theirs), ...Object.keys(mine)])) { const v = merge3(isObj(base) ? base[k] : undefined, mine[k], theirs[k]); if (v !== undefined) out[k] = v; }
    return out;
  }
  throw new Conflict();
}

/* ---------- 行李、待辦、護照 ---------- */
function packingFor(t, wx) {
  const n = dayCount(t), sets = Math.min(n, 7), c = COUNTRIES[t.country] || COUNTRIES.XX;
  const list = [
    ['證件', '護照'], ['證件', '機票與訂房資料'], ['證件', '信用卡與現金'], ['證件', '護照影本與大頭照'],
    ['衣物', `上衣 ${sets} 件`], ['衣物', `內衣褲 ${sets} 套`], ['衣物', `襪子 ${sets} 雙`], ['衣物', `褲子或裙子 ${Math.max(1, Math.ceil(sets / 2))} 件`], ['衣物', '好走的鞋子'],
    ['電子', '手機與充電器'], ['電子', '行動電源（放隨身行李）'],
    ['盥洗', '牙刷牙膏'], ['盥洗', '保養與清潔用品'], ['藥品', '個人藥品'], ['藥品', '感冒藥、腸胃藥、OK 繃'],
  ];
  if (n > 7) list.push(['衣物', '洗衣袋與洗衣精']);
  if (c.plug && !c.plug.startsWith('A')) list.push(['電子', `轉接頭（${c.plug} 型）`]);
  if (wx) {
    if (wx.min < 10) list.push(['天氣', '厚外套'], ['天氣', '發熱衣'], ['天氣', '圍巾與手套']);
    else if (wx.min < 18) list.push(['天氣', '薄外套']);
    if (wx.max >= 27) list.push(['天氣', '防曬乳'], ['天氣', '帽子與太陽眼鏡']);
    if (wx.rain) list.push(['天氣', '雨傘或雨衣']);
    if (wx.snow) list.push(['天氣', '防滑防水的鞋子']);
  }
  return list.map(([cat, text]) => ({ id: uid(), cat, text, done: false }));
}
const todoTemplate = t => [
  [60, '檢查護照效期'], [45, '確認簽證與入境規定'], [30, '訂機票和住宿'], [14, '買旅遊保險'], [7, '準備網卡或漫遊'], [7, '換外幣'], [3, '確認信用卡可在海外使用'], [1, '線上報到'], [1, '打包行李'],
].map(([before, text]) => ({ id: uid(), text, due: [addDays(t.start, -before), nowIn('Asia/Taipei').date].sort()[1], done: false }));
function passportState(t, expiry) {
  if (!expiry) return { level: 'none', text: '還沒填效期' };
  if (expiry < t.end) return { level: 'bad', text: '旅程結束前就過期，必須換發' };
  if (expiry < addMonths(t.end, 6)) return { level: 'bad', text: '回國日起算不足 6 個月，許多國家會拒絕入境' };
  return { level: 'ok', text: '回國日起算還有 6 個月以上' };
}

/* ---------- 匯入資料整理 ---------- */
function cleanTrip(x) {
  const isDate = d => /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(Date.parse(d));
  if (!x || typeof x !== 'object' || !isDate(x.start) || !isDate(x.end) || x.end < x.start || diffDays(x.start, x.end) > 89) throw new Error('旅程日期不正確');
  const str = v => v == null ? '' : String(v), num = v => v === null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);
  const time = v => /^\d{2}:\d{2}$/.test(v) ? v : '', arr = v => Array.isArray(v) ? v.filter(i => i && typeof i === 'object') : [];
  const id = v => /^[\w-]{1,40}$/.test(v) ? v : uid();
  const loc = v => v && num(v.lat) !== null && num(v.lon) !== null ? { name: str(v.name), address: str(v.address), lat: num(v.lat), lon: num(v.lon) } : null;
  const n = diffDays(x.start, x.end) + 1, s = x.safety || {};
  const cur = v => /^[A-Z]{3}$/.test(v) ? v : 'TWD';
  const dayStart = {};
  for (let d = 0; d < n; d++) if (x.dayStart && time(x.dayStart[d])) dayStart[d] = x.dayStart[d];
  const noMeals = {};
  for (let d = 0; d < n; d++) if (x.noMeals && x.noMeals[d]) noMeals[d] = true;
  const locked = {}, live = {}, isObj = v => v && typeof v === 'object' && !Array.isArray(v);
  for (let d = 0; d < n; d++) if (x.locked && x.locked[d]) locked[d] = true;
  if (isObj(x.live)) for (const [d, rec] of Object.entries(x.live)) {
    if (!isDate(d) || !isObj(rec)) continue;
    live[d] = {};
    for (const [k, r] of Object.entries(rec)) {
      if (!/^[\w-]{1,40}$/.test(k) || k === '__proto__' || !isObj(r)) continue;
      const o = live[d][k] = {};
      for (const f of ['in', 'out', 'lateIn', 'lateOut']) if (num(r[f]) !== null) o[f] = num(r[f]);
      if (r.skip) o.skip = true;
    }
  }
  return {
    id: id(x.id), name: str(x.name) || '未命名旅程', country: Object.hasOwn(COUNTRIES, x.country) ? x.country : 'XX', city: str(x.city), lat: num(x.lat), lon: num(x.lon),
    tz: str(x.tz) || 'UTC', cur: cur(x.cur), start: x.start, end: x.end, budget: num(x.budget) || 0, dayStart, locked, live, meals: x.meals === true, noMeals,
    people: arr(x.people).map(p => ({ id: id(p.id), name: str(p.name), passport: isDate(p.passport) ? p.passport : '' })),
    places: arr(x.places).map(p => ({
      id: id(p.id), name: str(p.name), address: str(p.address), note: str(p.note), url: cleanUrl(p.url), food: typeof p.food === 'boolean' ? p.food : null, lat: num(p.lat), lon: num(p.lon),
      day: Number.isInteger(p.day) && p.day >= 0 && p.day < n ? p.day : null, stay: num(p.stay) || 0, fixed: time(p.fixed), lead: num(p.lead) || 0,
      want: Object.hasOwn(WANTS, p.want) ? p.want : 'want', slot: Object.hasOwn(SLOTS, p.slot) ? p.slot : '', closed: Array.isArray(p.closed) ? [...new Set(p.closed)].filter(d => Number.isInteger(d) && d >= 0 && d < 7) : [],
      known: Object.fromEntries(Object.entries(p.known && typeof p.known === 'object' ? p.known : {}).filter(([k, v]) => /^[a-z]+(\|-?\d+\.\d+){4}$/.test(k) && v && typeof v === 'object').map(([k, v]) => [k, { ...(num(v.min) > 0 ? { min: num(v.min) } : {}), ...(num(v.cost) !== null && num(v.cost) >= 0 ? { cost: num(v.cost) } : {}) }])),
      mode: ['auto', ...Object.keys(MODES)].includes(p.mode) ? p.mode : 'auto', out: loc(p.out), ...(p.bookingId ? { bookingId: str(p.bookingId) } : {}),
    })),
    bookings: arr(x.bookings).map(b => ({
      id: id(b.id), type: Object.hasOwn(BOOKING_TYPES, b.type) ? b.type : 'other', title: str(b.title), code: str(b.code), date: isDate(b.date) ? b.date : '', time: time(b.time),
      endDate: isDate(b.endDate) ? b.endDate : '', ...(isRide(b) ? { arriveDate: isDate(b.arriveDate) ? b.arriveDate : '' } : {}), endTime: time(b.endTime), lead: num(b.lead) || 0, loc: loc(b.loc), loc2: loc(b.loc2), localAddress: str(b.localAddress), phone: str(b.phone), note: str(b.note), url: cleanUrl(b.url),
    })),
    tickets: arr(x.tickets).map(k => ({
      id: id(k.id), placeId: str(k.placeId), name: str(k.name), bookingId: str(k.bookingId), offerId: str(k.offerId),
      offers: arr(k.offers).filter(o => num(o.price) !== null && num(o.price) >= 0).map(o => ({ id: id(o.id), site: str(o.site), url: cleanUrl(o.url), price: num(o.price), cur: cur(o.cur), cancel: !!o.cancel, fast: !!o.fast, extra: !!o.extra, note: str(o.note), at: isDate(o.at) ? o.at : '' })),
    })).filter(k => /^[\w-]{1,40}$/.test(k.placeId)),
    packing: arr(x.packing).map(p => ({ id: id(p.id), cat: str(p.cat) || '其他', text: str(p.text), done: !!p.done })),
    todos: arr(x.todos).map(p => ({ id: id(p.id), text: str(p.text), due: isDate(p.due) ? p.due : '', done: !!p.done })),
    expenses: arr(x.expenses).map(e => ({ id: id(e.id), amount: num(e.amount) || 0, cur: cur(e.cur), twd: num(e.twd) || 0, cat: EXPENSE_CATS.includes(e.cat) ? e.cat : '其他', date: isDate(e.date) ? e.date : x.start, note: str(e.note), payer: e.payer ? id(e.payer) : '', split: Array.isArray(e.split) ? e.split.map(str).filter(v => /^[\w-]{1,40}$/.test(v)) : [] })),
    settles: arr(x.settles).map(s => ({ id: id(s.id), from: id(s.from), to: id(s.to), twd: num(s.twd) || 0, date: isDate(s.date) ? s.date : x.start })),
    phrases: arr(x.phrases).map(p => ({ id: id(p.id), zh: str(p.zh), local: str(p.local), lang: Object.hasOwn(LANGS, p.lang) ? p.lang : 'en' })),
    notes: arr(x.notes).map(n => ({ id: id(n.id), date: isDate(n.date) ? n.date : x.start, text: str(n.text), photos: Array.isArray(n.photos) ? n.photos.map(str) : [] })),
    safety: { blood: str(s.blood), allergy: str(s.allergy), meds: str(s.meds), insurance: str(s.insurance), contacts: arr(s.contacts).map(c => ({ id: id(c.id), name: str(c.name), phone: str(c.phone) })) },
  };
}
